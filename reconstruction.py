"""CT geometry, synthetic phantom and local mesh preparation. Units in millimetres."""
from dataclasses import dataclass
from pathlib import Path
import os
import io
import struct
import numpy as np
import pydicom
from pydicom.uid import CTImageStorage
from scipy import ndimage as ndi
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree
from PIL import Image
from vtkmodules.vtkCommonDataModel import vtkImageData, vtkPolyData, vtkCellArray
from vtkmodules.vtkCommonCore import vtkPoints
from vtkmodules.vtkFiltersCore import (vtkFlyingEdges3D, vtkDecimatePro, vtkQuadricDecimation,
    vtkCleanPolyData, vtkWindowedSincPolyDataFilter, vtkPolyDataNormals)
from vtkmodules.util.numpy_support import numpy_to_vtk, vtk_to_numpy, numpy_to_vtkIdTypeArray

def _ram_gb():
    try: return os.sysconf('SC_PHYS_PAGES')*os.sysconf('SC_PAGE_SIZE')/2**30
    except (ValueError,OSError,AttributeError): return 8
# Memory guard: threshold crossings before surface extraction. Measured on an M4 at about
# 0.35 GB of peak memory per million crossings, so allow roughly a quarter of physical RAM.
MAX_CROSSINGS=int(min(24e6,max(4e6,_ram_gb()*.6e6)))
# Detailed Mac mesh budget. An M4 renders 3 M triangles in Chrome comfortably; less RAM gets a smaller budget.
MAC_TRIANGLES=3_000_000 if _ram_gb()>=12 else 1_200_000

class Problem(Exception):
    pass

def mul(a,b):
    """Exact float64 matrix product without BLAS.
    Apple Accelerate raises spurious divide/overflow FP flags for small products on recent macOS,
    which would hide genuine numerical faults in slice ordering and geometry."""
    a,b=np.asarray(a,'d'),np.asarray(b,'d')
    return np.einsum('...j,j...->...',a,b) if b.ndim==1 else np.einsum('...j,jk->...k',a,b)

@dataclass
class Volume:
    data: np.ndarray    # slice, row, column
    spacing: tuple      # column, row, slice
    basis: np.ndarray   # columns are the DICOM directions in LPS

def phantom():
    """A procedural knee-shaped test object. No patient data or anatomical atlas."""
    rng = np.random.default_rng(77)
    shape = (264,160,192)
    z,y,x = [((np.arange(n,dtype='f')-(n-1)/2)*.65).reshape(
        tuple(n if a==i else 1 for a in range(3))) for i,n in enumerate(shape)]
    def ell(cx,cy,cz,a,b,c,p=2):
        return ((abs((x-cx)/a)**p+abs((y-cy)/b)**p+abs((z-cz)/c)**p)**(1/p)-1)*np.minimum(a,min(b,c))
    def union(a,b,k):
        return np.minimum(a,b)-np.maximum(k-abs(a-b),0)**2/(4*k)
    def shaft(cx,cy,cz,rx,ry,sign):
        return np.maximum((np.sqrt(((x-cx)/rx)**2+((y-cy)/ry)**2)-1)*rx,(cz-z)*sign)
    f=shaft(-2-.10*z,2-.023*z,32,13+.0039*(z-79)**2,14+.003*(z-77)**2,1)
    f=union(f,ell(-3,-3,32,32,23,22),12)
    for s in [-1,1]:
        f=union(f,ell(-2+s*20,6,18,16,26,18,2.32),6)
        f=union(f,ell(-2+s*18,-10,21,18,19,18,2.2),7)
    f=union(f,ell(-2,-17,26,19,8,15),6)
    f=-union(-f,ell(-2,21,5,9,22,18),3)
    t=shaft(-2-.015*z,-4-.03*z,-32,12+.003*(z+76)**2,14+.0035*(z+74)**2,-1)
    t=union(t,ell(-2,0,-23,32,23,17),9)
    for s in [-1,1]:
        t=union(t,ell(-2+s*16,2,-15,18,23-2*s,11,2.8),6)
        t=union(t,ell(-2+s*4,3,-6,3,6,5),3)
        t=-union(-t,ell(-2+s*19,4,6,18,20,12),2)
    t=union(t,ell(-2,-19,-35,8,7,14),7)
    fib=union(shaft(34-.015*z,14,-30,5,6,-1),ell(36,15,-20,8,9,11),6)
    pat=ell(0,-34+(z-17)*.09,18,17+.15*(z-18),8.5,20,2.15)
    dist=np.minimum.reduce([f,t,fib,pat])
    def noise(sigma):
        a=ndi.gaussian_filter(rng.standard_normal(shape,dtype=np.float32),sigma)
        return a/a.std()
    dist+=.17*noise(3.3)+.075*noise(.94)
    marrow=145+72*noise(.85)
    thickness=1.55+np.clip((abs(z)-38)/15,0,3)
    hu=np.where(dist<0,np.where(dist>-thickness,975,marrow),35).astype('f')
    hu=ndi.gaussian_filter(hu,.66)+rng.normal(0,10,shape).astype('f')
    return Volume(hu,(.65,)*3,np.eye(3))

def scan(folder):
    groups={}
    for path in Path(folder).rglob('*'):
        if path.is_symlink() or not path.is_file() or path.name.startswith('.'):
            continue
        try:
            d=pydicom.dcmread(path,stop_before_pixels=True,specific_tags=[
                'SeriesInstanceUID','StudyInstanceUID','Modality','SeriesNumber',
                'SOPClassUID','ImageType','NumberOfFrames','Rows','Columns'])
            if (d.Modality!='CT' or d.SOPClassUID!=CTImageStorage or
                int(d.get('NumberOfFrames',1))!=1 or 'LOCALIZER' in d.get('ImageType',[])):
                continue
            key=(str(d.StudyInstanceUID),str(d.SeriesInstanceUID))
            if not all(key): continue
            num=int(d.SeriesNumber) if d.get('SeriesNumber') is not None else '?'
            label=f"CT {num}  ·  {int(d.Columns)} × {int(d.Rows)}"
            groups.setdefault(key,(label,[]))[1].append(path)
        except (OSError, ValueError, TypeError, AttributeError, pydicom.errors.InvalidDicomError,EOFError):
            continue
    out=sorted([g for g in groups.values() if len(g[1])>=3],key=lambda g:-len(g[1]))
    if not out:
        raise Problem('No classic CT series with at least three slices. Choose an unzipped folder of single-frame DICOM files.')
    return out

def geometry(headers):
    first=headers[0]
    def arr(ds,name,n):
        a=np.asarray(getattr(ds,name,[]),dtype=float)
        if a.shape!=(n,) or not np.isfinite(a).all(): raise Problem('Missing or invalid DICOM geometry.')
        return a
    iop=arr(first,'ImageOrientationPatient',6)
    col,row=iop.reshape(2,3)
    normal=np.cross(col,row)
    axes=np.stack((col,row,normal),axis=1)
    if not np.allclose(mul(axes.T,axes),np.eye(3),atol=1e-4):
        raise Problem('Invalid patient orientation.')
    spacing=arr(first,'PixelSpacing',2)
    if np.min(spacing)<=0: raise Problem('Invalid pixel spacing.')
    def identity(d):
        return tuple(str(d.get(t,'')) for t in ('StudyInstanceUID','SeriesInstanceUID',
            'FrameOfReferenceUID','PatientID','Rows','Columns'))
    points=[]
    for ds in headers:
        if (identity(ds)!=identity(first) or ds.get('AnatomicalOrientationType','BIPED')!='BIPED'
            or not np.allclose(arr(ds,'PixelSpacing',2),spacing,atol=1e-5)
            or not np.allclose(arr(ds,'ImageOrientationPatient',6),iop,atol=1e-4)):
            raise Problem('Mixed geometry, series or reference frames. Choose one consistent CT stack.')
        if (ds.get('RescaleType','HU').strip().upper()!='HU' or
            ds.get('PhotometricInterpretation') not in ('MONOCHROME1','MONOCHROME2') or
            ds.get('MultiEnergyCTAcquisition')=='YES' or ds.get('Modality')!='CT'
            or ds.get('SOPClassUID')!=CTImageStorage or int(ds.get('NumberOfFrames',1))!=1
            or 'RescaleSlope' not in ds or 'RescaleIntercept' not in ds):
            raise Problem('Expected a conventional single-frame CT series with HU rescaling.')
        points.append(arr(ds,'ImagePositionPatient',3))
    points=np.array(points)
    order=np.argsort(mul(points,normal),kind='stable')
    delta=np.diff(points[order],axis=0)
    gaps=mul(delta,normal)
    dz=float(np.median(gaps))
    if dz<=.01 or np.any(gaps<=.01) or np.max(abs(gaps-dz))>max(.01,.01*dz):
        raise Problem('Duplicate or unevenly spaced slices. Check for missing images or mixed phases.')
    if np.max(np.linalg.norm(mul(points[order]-points[order[0]],axes[:,:2]),axis=1))>.1:
        raise Problem('This stack is sheared or tilted. Resample to an orthogonal grid first.')
    return order,(float(spacing[1]),float(spacing[0]),dz),axes

def load(paths):
    headers=[pydicom.dcmread(p,stop_before_pixels=True) for p in paths]
    order,spacing,basis=geometry(headers)
    shape=(len(order),int(headers[0].Rows),int(headers[0].Columns))
    if min(shape)<2 or np.prod(shape)>180_000_000:
        raise Problem('Select a smaller stack (up to 180 million voxels) with at least two rows and columns.')
    data=np.empty(shape,'f')
    for j,i in enumerate(order):
        d=pydicom.dcmread(paths[i])
        if d.SOPInstanceUID!=headers[i].SOPInstanceUID:
            raise Problem('Files changed during import. Reopen the folder.')
        try: raw=d.pixel_array
        except Exception as e:
            raise Problem('Cannot decode pixel data. Try exporting uncompressed DICOM CT.') from e
        m,b=float(d.RescaleSlope),float(d.RescaleIntercept)
        if m==0 or not np.isfinite([m,b]).all() or raw.shape!=shape[1:]:
            raise Problem('Invalid pixel array or HU calibration.')
        data[j]=raw.astype('f')*m+b
        if 'PixelPaddingValue' in d:
            lo,hi=sorted([int(d.PixelPaddingValue),int(d.get('PixelPaddingRangeLimit',d.PixelPaddingValue))])
            data[j][(raw>=lo)&(raw<=hi)]=-2048
    return Volume(data,spacing,basis)

def preview(v,index,threshold):
    hu=v.data[index]
    gray=np.clip((hu+400)*.14,0,255).astype('uint8')
    rgb=np.repeat(gray[:,:,None],3,axis=2)
    if threshold is not None:
        mask=hu>=threshold
        rgb[mask]=rgb[mask]*.45+np.array([26,224,194])*.55
    image=Image.fromarray(rgb)
    dx,dy,_=v.spacing
    scale=512/max(image.width*dx,image.height*dy)
    image=image.resize((max(1,round(image.width*dx*scale)),max(1,round(image.height*dy*scale))))
    buf=io.BytesIO()
    image.save(buf,'PNG')
    return buf.getvalue()

def simplify(poly,budget):
    """Reduce to the triangle budget with quadric error decimation, which keeps the surface closed.
    The previous DecimatePro setting split the surface (about one open edge per triangle on a real CT)."""
    if poly.GetNumberOfCells()<=budget: return poly
    merged=vtkCleanPolyData()
    merged.SetInputData(poly)
    merged.Update()
    quad=vtkQuadricDecimation()
    quad.SetInputConnection(merged.GetOutputPort())
    quad.SetTargetReduction(1-budget/merged.GetOutput().GetNumberOfCells())
    quad.VolumePreservationOn()
    quad.Update()
    if quad.GetOutput().GetNumberOfCells()<=budget*1.05: return quad.GetOutput()
    dec=vtkDecimatePro()
    dec.SetInputData(poly)
    dec.SetTargetReduction(1-budget/poly.GetNumberOfCells())
    dec.PreserveTopologyOff()
    dec.SplittingOn()
    dec.BoundaryVertexDeletionOn()
    dec.Update()
    return dec.GetOutput()

def encode(poly,v,density):
    normals=vtkPolyDataNormals()
    normals.SetInputData(poly)
    normals.SplittingOff()
    normals.ConsistencyOn()
    normals.ComputePointNormalsOn()
    normals.Update()
    mesh=normals.GetOutput()
    pts=vtk_to_numpy(mesh.GetPoints().GetData())
    n=vtk_to_numpy(mesh.GetPointData().GetNormals())
    idx=vtk_to_numpy(mesh.GetPolys().GetConnectivityArray()).astype('<u4')
    # Sample the surrounding threshold mask along the outer normal for soft cavity shading.
    occlusion=np.zeros(len(pts),dtype='f')
    for field,sigma,stride in density:
        coords=((pts+n*(sigma*.7))/(np.array(v.spacing)*stride)).T[::-1]
        occlusion+=ndi.map_coordinates(field,coords,order=1,mode='nearest')*.5
    light=np.clip(1.15-occlusion*1.26,.38,1)
    # LPS -> right-handed WebXR, +X left, +Y superior, +Z anterior.
    transform=display_transform(v)
    vertices=np.empty((len(pts),7),'<f4')
    vertices[:,:3]=mul(pts.astype('d'),transform)
    vertices[:,3:6]=mul(n.astype('d'),transform)
    vertices[:,6]=light
    if not np.isfinite(vertices).all(): raise Problem('Surface geometry contains invalid values.')
    return vertices,idx.reshape(-1,3)

def pack(vertices,faces):
    return struct.pack('<II',len(vertices),faces.size)+np.ascontiguousarray(vertices,'<f4').tobytes()+faces.astype('<u4').tobytes()

def unpack(buf):
    """Read-only (vertices n×7, faces m×3) views of a packed mesh. Raises Problem for malformed data."""
    if len(buf)<8: raise Problem('Damaged mesh file.')
    nv,ni=struct.unpack('<II',buf[:8])
    if ni%3 or len(buf)!=8+28*nv+4*ni: raise Problem('Damaged mesh file.')
    vertices=np.frombuffer(buf,'<f4',nv*7,8).reshape(-1,7)
    faces=np.frombuffer(buf,'<u4',ni,8+28*nv).reshape(-1,3)
    if len(faces) and faces.max()>=nv: raise Problem('Damaged mesh file.')
    return vertices,faces

def reencode(poly,ref):
    """Encode a mesh already in the display frame (a re-simplified saved model): fresh normals,
    cavity shading copied from the nearest vertex of the reference mesh."""
    normals=vtkPolyDataNormals()
    normals.SetInputData(poly)
    normals.SplittingOff()
    normals.ConsistencyOn()
    normals.ComputePointNormalsOn()
    normals.Update()
    mesh=normals.GetOutput()
    pts=vtk_to_numpy(mesh.GetPoints().GetData())
    n=vtk_to_numpy(mesh.GetPointData().GetNormals())
    idx=vtk_to_numpy(mesh.GetPolys().GetConnectivityArray()).astype('<u4').reshape(-1,3)
    _,j=cKDTree(ref[:,:3]).query(pts)
    vertices=np.empty((len(pts),7),'<f4')
    vertices[:,:3]=pts
    vertices[:,3:6]=n
    vertices[:,6]=ref[j,6]
    return vertices,idx

# ---------------------------------------------------------------- voxel clean-up
def table_axes(v):
    """Data axes (row/column) that map to patient left-right and anterior-posterior, or None."""
    lr=ap=None
    for a in (1,2):                       # data axis a <-> basis column 2-a (LPS)
        d=abs(v.basis[:,2-a])
        if d[0]>.9: lr=a
        if d[1]>.9: ap=a
    return (lr,ap) if lr and ap and lr!=ap else None

def clean(v,hu,specks=3,table=True):
    """Suppress noise specks and the scanner table below the threshold, and fill tiny enclosed pores.
    Bone uses 26-connectivity, so a removed component never touches kept bone and the kept surface is unchanged.
    (6-connectivity was measured to strip 7% of large-bone volume on a sharp-kernel CT and is not used.)"""
    if not specks and not table: return v.data,[]
    lab,n=ndi.label(v.data>=hu,np.ones((3,3,3),bool))
    vox=float(np.prod(v.spacing))
    sizes=np.bincount(lab.ravel(),minlength=n+1)*vox
    drop=np.zeros(n+1,bool)
    report=[]
    if table:
        axes=table_axes(v)
        if axes is None: report.append('table check skipped (non-axial stack)')
        else:
            lr,ap=axes
            fov=[None,v.data.shape[1]*v.spacing[1],v.data.shape[2]*v.spacing[0]]
            sp=[None,v.spacing[1],v.spacing[0]]
            for i,sl in enumerate(ndi.find_objects(lab),1):
                if sl is None or sizes[i]<specks: continue      # specks are reported as specks
                w=(sl[lr].stop-sl[lr].start)*sp[lr]
                h=(sl[ap].stop-sl[ap].start)*sp[ap]
                c=(sl[ap].stop+sl[ap].start)/2*sp[ap]
                edge=sl[lr].start==0 or sl[lr].stop==v.data.shape[lr]
                # Small pieces count only near the side border (table edge slivers within 10 mm).
                if sizes[i]<100:
                    if min(sl[lr].start,v.data.shape[lr]-sl[lr].stop)*sp[lr]>10: continue
                    edge=True
                # A thin plate or rail in the front or back quarter of the field of view that is
                # either wide or runs into the left/right image border.
                if h<=.2*fov[ap] and abs(c-fov[ap]/2)>=.25*fov[ap] and (w>=.6*fov[lr] or edge):
                    drop[i]=True
            if drop.any(): report.append(f'scanner table {sizes[drop].sum()/1000:.1f} cm³ in {int(drop.sum())} parts')
    if specks:
        small=(sizes<specks); small[0]=False; small&=~drop
        if small.any(): report.append(f'{int(small.sum()):,} specks < {specks:g} mm³ ({sizes[small].sum()/1000:.1f} cm³)')
        drop|=small
    drop[0]=False
    data=v.data
    if drop.any():
        data=data.copy()
        data[drop[lab]]=hu-1
    del lab
    if specks:
        # Fill tiny enclosed pores. Background uses 6-connectivity (dual of the 26-connected bone), so a
        # pore never touches outside air and the outer surface is unchanged.
        holes,m=ndi.label(data<hu)
        hs=np.bincount(holes.ravel(),minlength=m+1)*vox
        border=np.unique(np.concatenate([holes[[0,-1]].ravel(),holes[:,[0,-1]].ravel(),holes[:,:,[0,-1]].ravel()]))
        fill=hs<specks
        fill[0]=False
        fill[border]=False
        if fill.any():
            if data is v.data: data=data.copy()
            data[fill[holes]]=hu+1
            report.append(f'{int(fill.sum()):,} pores < {specks:g} mm³ filled')
    return data,report

# ---------------------------------------------------------------- mesh editing
def components(vertices,faces):
    n=len(vertices)
    e=np.concatenate([faces[:,[0,1]],faces[:,[1,2]]])
    g=coo_matrix((np.ones(len(e),bool),(e[:,0],e[:,1])),shape=(n,n))
    return connected_components(g,directed=False)[1]

def nested(vertices,faces,label,picked):
    """The picked component plus the cavity shells inside it.
    Cavity shells face inward, so their signed volume has the opposite sign to the enclosing surface."""
    fl=label[faces[:,0]]
    p=vertices[faces,:3].astype('d')
    signed=np.bincount(fl,np.einsum('ij,ij->i',p[:,0],np.cross(p[:,1],p[:,2])),minlength=label.max()+1)
    ids=np.unique(fl)
    lo=np.full((label.max()+1,3),np.inf)
    hi=np.full((label.max()+1,3),-np.inf)
    xyz=vertices[:,:3].astype('d')
    for k in range(3):
        np.minimum.at(lo[:,k],label,xyz[:,k])
        np.maximum.at(hi[:,k],label,xyz[:,k])
    inside=(lo[ids]>=lo[picked]).all(1)&(hi[ids]<=hi[picked]).all(1)
    cavity=np.sign(signed[ids])==-np.sign(signed[picked])
    return np.union1d([picked],ids[inside&cavity])

def compact(vertices,faces):
    used,inv=np.unique(faces,return_inverse=True)
    return vertices[used],inv.reshape(-1,3).astype('<u4')

def open_pieces(faces,label,n):
    """Boolean per component label: True if the piece has a boundary (an edge used in one direction only)."""
    he=np.concatenate([faces[:,[0,1]],faces[:,[1,2]],faces[:,[2,0]]]).astype(np.int64)
    fwd=he[:,0]*n+he[:,1]
    rev=he[:,1]*n+he[:,0]
    border=~np.isin(rev,fwd)
    out=np.zeros(label.max()+1 if len(label) else 1,bool)
    out[np.tile(label[faces[:,0]],3)[border]]=True
    return out

def drop_debris(vertices,faces,min_area=10.):
    """Remove open surface scraps smaller than min_area mm², left behind by the eraser or a section cut
    (for example the far side of a thin wall). Closed pieces (real fragments, cavity shells) are always kept."""
    if not len(faces): return vertices,faces
    label=components(vertices,faces)
    fl=label[faces[:,0]]
    p=vertices[faces,:3].astype('d')
    area=np.bincount(fl,np.linalg.norm(np.cross(p[:,1]-p[:,0],p[:,2]-p[:,0]),axis=1)/2,minlength=label.max()+1)
    small=area<min_area
    if not small[fl].any(): return vertices,faces
    sel=small[fl]
    opened=open_pieces(faces[sel],label,len(vertices))
    drop=small&np.pad(opened,(0,len(small)-len(opened)))
    keep=~drop[fl]
    if keep.all() or not keep.any(): return vertices,faces
    return compact(vertices,faces[keep])

def piece_volumes(vertices,faces,label):
    """Signed enclosed volume of each surface piece (mm³). Cavity shells come out negative."""
    p=vertices[faces,:3].astype('d')
    return np.bincount(label[faces[:,0]],np.einsum('ij,ij->i',p[:,0],np.cross(p[:,1],p[:,2]))/6,minlength=label.max()+1)

def poly_arrays(poly):
    return (vtk_to_numpy(poly.GetPoints().GetData()).astype('f'),
            vtk_to_numpy(poly.GetPolys().GetConnectivityArray()).reshape(-1,3).astype('<u4'))

def make_poly(points,faces):
    poly=vtkPolyData()
    pts=vtkPoints()
    pts.SetData(numpy_to_vtk(np.ascontiguousarray(points,'f'),deep=True))
    poly.SetPoints(pts)
    cells=vtkCellArray()
    cells.SetData(numpy_to_vtkIdTypeArray(np.arange(0,faces.size+1,3,dtype=np.int64),deep=True),
                  numpy_to_vtkIdTypeArray(faces.ravel().astype(np.int64),deep=True))
    poly.SetPolys(cells)
    return poly

def drop_islands(poly,specks):
    """Remove surface islands enclosing less than the speck size: noise dots that touch bone only at a voxel corner.
    Bone voxels are not changed; pieces of the speck size or larger, including small fragments, are kept."""
    points,faces=poly_arrays(poly)
    if not specks or not len(faces): return poly,0
    label=components(points,faces)
    vol=np.abs(piece_volumes(points,faces,label))
    tiny=vol<specks
    keep=~tiny[label[faces[:,0]]]
    if keep.all(): return poly,0
    points,faces=compact(points,faces[keep])
    return make_poly(points,faces),int(np.count_nonzero(tiny[np.unique(label)]))

def edit(vertices,faces,op):
    """Apply one edit (coordinates in the frame of the vertices, mm). Unmatched picks leave the mesh unchanged."""
    kind=op['op']
    xyz=vertices[:,:3]
    if kind=='erase':
        pts=np.asarray(op['pts'],'d').reshape(-1,3)
        r=float(op['r'])
        lo,hi=pts.min(0)-r,pts.max(0)+r
        centroid=xyz[faces].astype('d').mean(1)
        near=np.nonzero(((centroid>=lo)&(centroid<=hi)).all(1))[0]
        keep=np.ones(len(faces),bool)
        if len(near):
            d,_=cKDTree(pts).query(centroid[near],distance_upper_bound=r)
            keep[near[d<=r]]=False
        return compact(vertices,faces[keep]) if not keep.all() else (vertices,faces)
    p=np.asarray(op['p'],'d')
    if kind=='cut':
        n=np.asarray(op['n'],'d'); n/=np.linalg.norm(n)
        centroid=xyz[faces].astype('d').mean(1)
        keep=np.einsum('ij,j->i',centroid-p,n)>=0
    else:
        used=np.unique(faces)
        dist,j=cKDTree(xyz[used]).query(p)
        if dist>op.get('tolerance',6): return vertices,faces
        label=components(vertices,faces)
        part=np.isin(label[faces[:,0]],nested(vertices,faces,label,label[used[j]]))
        keep=~part if kind=='remove' else part
    return compact(vertices,faces[keep])

def display_transform(v):
    """Row-vector transform from image millimetres (VTK frame) to the display frame: +X left, +Y superior, +Z anterior."""
    return mul(np.array([[1,0,0],[0,0,1],[0,-1,0]]),v.basis).T

def to_image(op,T):
    """Express an edit given in display coordinates in image coordinates (T is orthonormal)."""
    out=dict(op)
    for key in ('p','n'):
        if key in op: out[key]=mul(np.asarray(op[key],'d'),T.T)
    if 'pts' in op: out['pts']=mul(np.asarray(op['pts'],'d').reshape(-1,3),T.T)
    return out

BUDGETS={'light':90000,'balanced':230000,'fine':450000}

class Surface:
    """Editable reconstruction.
    apply(): fast edits on the current Mac and Quest meshes (about a second).
    refine(): the same edits on the full-resolution surface, then simplified again, so the triangle budget
    freed by removed parts goes to what remains (sharper result, slower)."""
    def __init__(self,meshes,report,full=None,v=None,density=None,quality='balanced'):
        self.meshes=meshes
        self.report=report
        self.full=full
        self.v=v
        self.density=density
        self.quality=quality
    def apply(self,ops=()):
        out=[]
        for vertices,faces in self.meshes:
            for op in ops: vertices,faces=edit(vertices,faces,op)
            if not len(faces): raise Problem('That edit would remove the whole model.')
            out.append(pack(vertices,faces))
        return tuple(out) if len(out)==2 else (out[0],out[0])
    @classmethod
    def saved(cls,mac,quest,quality='balanced'):
        """An editable surface from a saved model (packed meshes in the display frame)."""
        meshes=[tuple(np.array(a) for a in unpack(mac))]
        if quest!=mac: meshes.append(tuple(np.array(a) for a in unpack(quest)))
        return cls(meshes,[],quality=quality if quality in BUDGETS else 'balanced')
    def refine(self,ops):
        if not ops: return self.apply(ops)
        if self.full is None:
            # Saved model: the detailed mesh is the source. Edit it, clean it, and simplify the Quest mesh again
            # so the budget freed by removed parts goes to what remains.
            vertices,faces=self.meshes[0]
            for op in ops: vertices,faces=edit(vertices,faces,op)
            if not len(faces): raise Problem('That edit would remove the whole model.')
            vertices,faces=drop_debris(vertices,faces)
            out=[pack(vertices,faces)]
            quest=simplify(make_poly(vertices[:,:3],faces),BUDGETS[self.quality])
            out.append(pack(*reencode(quest,vertices)) if quest.GetNumberOfCells()<len(faces) else out[0])
            return tuple(out)
        T=display_transform(self.v)
        points,faces=self.full
        for op in ops: points,faces=edit(points,faces,to_image(op,T))
        if not len(faces): raise Problem('That edit would remove the whole model.')
        points,faces=drop_debris(points,faces)
        mac=simplify(make_poly(points,faces),MAC_TRIANGLES)
        meshes=[encode(mac,self.v,self.density)]
        quest=simplify(mac,BUDGETS[self.quality])
        if quest is not mac: meshes.append(encode(quest,self.v,self.density))
        return Surface(meshes,self.report).apply()

def build(v,hu,quality,progress=lambda msg:None,specks=3,table=True):
    """Encoded (Mac, Quest) meshes. See prepare() for the editable form."""
    return prepare(v,hu,quality,progress,specks,table).apply()

def prepare(v,hu,quality,progress=lambda msg:None,specks=3,table=True):
    if not v.data.min()<hu<v.data.max(): raise Problem('Threshold outside this volume. Choose a different HU value.')
    progress('Removing noise and scanner table' if table else 'Removing noise')
    data,report=clean(v,hu,specks,table)
    progress('Extracting the surface')
    # Guard against extremely noisy scans before allocating the surface.
    crossings=0
    for start in range(0,len(data),16):
        mask=data[start:start+17]>=hu
        crossings+=sum(np.count_nonzero(np.diff(mask,axis=i)) for i in range(3))
    if crossings>MAX_CROSSINGS: raise Problem('Surface too complex. Raise the threshold or choose a smaller field of view.')
    img=vtkImageData()
    img.SetDimensions(*data.shape[::-1])
    img.SetSpacing(*v.spacing)
    img.GetPointData().SetScalars(numpy_to_vtk(data.ravel(),deep=False))
    iso=vtkFlyingEdges3D()
    iso.SetInputData(img)
    iso.SetValue(0,hu)
    iso.ComputeNormalsOff()
    iso.ComputeScalarsOff()
    iso.Update()
    poly,islands=drop_islands(iso.GetOutput(),specks)
    if not poly.GetNumberOfCells(): raise Problem('No surface at this threshold.')
    if islands: report.append(f'{islands:,} surface islands < {specks:g} mm³')
    progress('Smoothing the surface')
    smooth=vtkWindowedSincPolyDataFilter()
    smooth.SetInputData(poly)
    smooth.SetNumberOfIterations(12)
    smooth.SetPassBand(.13)
    smooth.BoundarySmoothingOff()
    smooth.NormalizeCoordinatesOn()
    smooth.Update()
    progress('Preparing detailed Mac geometry')
    mac=simplify(smooth.GetOutput(),MAC_TRIANGLES)
    progress('Computing cavity shading')
    stride=max(1,int(np.ceil((data.size/4e6)**(1/3))))
    small=(data[::stride,::stride,::stride]>=hu).astype('f')
    density=[(ndi.gaussian_filter(small,s/np.array(v.spacing[::-1])/stride),s,stride) for s in (2.6,8)]
    meshes=[encode(mac,v,density)]
    progress('Optimizing for Quest')
    quest=simplify(mac,BUDGETS[quality])
    if quest is not mac: meshes.append(encode(quest,v,density))
    return Surface(meshes,report,poly_arrays(smooth.GetOutput()),v,density,quality)

# ---------------------------------------------------------------- measurement
class Measurer:
    """Measurements on a packed mesh in the display frame (millimetres). Spatial indexes are built on first use."""
    def __init__(self,mesh):
        self.vertices,self.faces=unpack(mesh)
        self.xyz=self.vertices[:,:3].astype('d')
        self._tree=self._graph=self._label=None
    @property
    def tree(self):
        if self._tree is None: self._tree=cKDTree(self.xyz)
        return self._tree
    @property
    def label(self):
        if self._label is None: self._label=components(self.vertices,self.faces)
        return self._label
    def graph(self):
        if self._graph is None:
            from scipy.sparse import csr_matrix
            f=self.faces.astype(np.int64)
            e=np.concatenate([f[:,[0,1]],f[:,[1,2]],f[:,[2,0]]])
            n=len(self.xyz)
            g=csr_matrix((np.ones(len(e)),(e[:,0],e[:,1])),shape=(n,n))
            g.sum_duplicates()
            rows=np.repeat(np.arange(n),np.diff(g.indptr))
            g.data=np.linalg.norm(self.xyz[rows]-self.xyz[g.indices],axis=1)+1e-9
            self._graph=g
        return self._graph
    def snap(self,p):
        """Nearest surface vertex to a picked point (picks come from the lighter Quest mesh or a fingertip)."""
        d,j=self.tree.query(np.asarray(p,'d'))
        if d>30: raise Problem('Point is not on the model. Pick directly on the surface.')
        return int(j)
    def path(self,a,b):
        """Approximate geodesic: shortest path along mesh edges, then relaxed on the surface to remove the
        zig-zag of the edge graph. Returns (length mm, polyline)."""
        from scipy.sparse.csgraph import dijkstra
        ia,ib=self.snap(a),self.snap(b)
        if ia==ib: return 0.,self.xyz[[ia]]
        straight=np.linalg.norm(self.xyz[ia]-self.xyz[ib])
        dist,pred=dijkstra(self.graph(),directed=False,indices=ia,return_predecessors=True,limit=max(60.,straight*4))
        if not np.isfinite(dist[ib]):
            raise Problem('No path along the surface between these points (separate pieces, or the route is too long).')
        idx=[ib]
        while idx[-1]!=ia: idx.append(pred[idx[-1]])
        pts=self.xyz[idx[::-1]].copy()
        normals=self.vertices[:,3:6].astype('d')
        for _ in range(40):
            if len(pts)<3: break
            inner=pts[1:-1]*.5+(pts[:-2]+pts[2:])*.25
            _,j=self.tree.query(inner)
            n=normals[j]/np.maximum(np.linalg.norm(normals[j],axis=1),1e-9)[:,None]
            inner-=np.einsum('ij,ij->i',inner-self.xyz[j],n)[:,None]*n
            pts[1:-1]=inner
        length=float(np.linalg.norm(np.diff(pts,axis=0),axis=1).sum())
        if len(pts)>300: pts=pts[np.linspace(0,len(pts)-1,300).round().astype(int)]
        return length,pts
    def area(self,pts,r):
        """Surface area of the triangles whose centre lies within r of the painted stroke."""
        pts=np.asarray(pts,'d').reshape(-1,3)
        p=self.xyz[self.faces]
        centroid=p.mean(1)
        lo,hi=pts.min(0)-r,pts.max(0)+r
        near=np.nonzero(((centroid>=lo)&(centroid<=hi)).all(1))[0]
        if not len(near): return 0.,0
        d,_=cKDTree(pts).query(centroid[near],distance_upper_bound=r)
        sel=near[d<=r]
        q=p[sel]
        return float(np.linalg.norm(np.cross(q[:,1]-q[:,0],q[:,2]-q[:,0]),axis=1).sum()/2),len(sel)
    def part(self,p):
        """Area, enclosed volume and size of the separate piece at p (cavity shells inside it included)."""
        j=self.snap(p)
        label=self.label
        ids=nested(self.vertices,self.faces,label,label[j])
        fl=label[self.faces[:,0]]
        sel=np.isin(fl,ids)
        f=self.faces[sel]
        q=self.xyz[f]
        area=float(np.linalg.norm(np.cross(q[:,1]-q[:,0],q[:,2]-q[:,0]),axis=1).sum()/2)
        volume=abs(float(np.einsum('ij,ij->i',q[:,0],np.cross(q[:,1],q[:,2])).sum()/6))
        closed=not open_pieces(f,label,len(self.xyz))[ids].any()
        outer=self.xyz[np.unique(self.faces[fl==label[j]])]
        size=np.ptp(outer,axis=0)
        return dict(area=area,volume=volume,closed=closed,size=[float(size[0]),float(size[2]),float(size[1])],
                    triangles=int(sel.sum()))

def hu_probe(v,p,radius=3.):
    """HU at a display-frame point (trilinear) and the peak HU within radius mm. Also returns the source slice."""
    T=display_transform(v)
    img=mul(np.asarray(p,'d'),T.T)                                  # image millimetres (x=column, y=row, z=slice)
    ijk=img/np.array(v.spacing)                                     # column, row, slice
    idx=ijk[::-1]                                                   # slice, row, column
    shape=np.array(v.data.shape)
    if (idx<-.5).any() or (idx>shape-.5).any(): raise Problem('That point is outside the CT volume.')
    value=float(ndi.map_coordinates(v.data,idx.reshape(3,1),order=1,mode='nearest')[0])
    sp=np.array(v.spacing)[::-1]
    lo=np.maximum(0,np.floor(idx-radius/sp)).astype(int)
    hi=np.minimum(shape,np.ceil(idx+radius/sp)+1).astype(int)
    box=v.data[lo[0]:hi[0],lo[1]:hi[1],lo[2]:hi[2]]
    g=np.stack(np.meshgrid(*[np.arange(a,b) for a,b in zip(lo,hi)],indexing='ij'),-1)
    inside=(((g-idx)*sp)**2).sum(-1)<=radius**2
    peak=float(box[inside].max()) if inside.any() else value
    return dict(hu=value,peak=peak,slice=int(np.clip(round(idx[0]),0,shape[0]-1)))

# ---------------------------------------------------------------- implant models (STL)
MAX_STL_TRIANGLES=2_000_000

def read_stl(path):
    """A packed mesh from a binary or ASCII STL in millimetres, centred on its bounding box."""
    raw=Path(path).read_bytes()
    tris=None
    if len(raw)>=84:
        n=struct.unpack('<I',raw[80:84])[0]
        if n and len(raw)==84+50*n:
            if n>MAX_STL_TRIANGLES: raise Problem('Implant model has too many triangles (2 million maximum).')
            rec=np.frombuffer(raw,np.dtype([('n','<f4',3),('v','<f4',(3,3)),('a','<u2')]),n,84)
            tris=rec['v'].astype('d')
    if tris is None:
        import re
        text=raw[:200_000_000].decode('ascii','ignore')
        if 'facet' not in text: raise Problem('Not an STL file.')
        nums=re.findall(r'vertex\s+(\S+)\s+(\S+)\s+(\S+)',text)
        if not nums or len(nums)%3 or len(nums)//3>MAX_STL_TRIANGLES: raise Problem('Unreadable STL file.')
        tris=np.array(nums,'d').reshape(-1,3,3)
    if not len(tris) or not np.isfinite(tris).all(): raise Problem('Unreadable STL file.')
    tris-=(tris.reshape(-1,3).min(0)+tris.reshape(-1,3).max(0))/2
    normal=np.cross(tris[:,1]-tris[:,0],tris[:,2]-tris[:,0])
    normal/=np.maximum(np.linalg.norm(normal,axis=1),1e-12)[:,None]
    vertices=np.empty((len(tris)*3,7),'<f4')
    vertices[:,:3]=tris.reshape(-1,3)
    vertices[:,3:6]=np.repeat(normal,3,axis=0)
    vertices[:,6]=1
    return pack(vertices,np.arange(len(vertices),dtype='<u4').reshape(-1,3))
