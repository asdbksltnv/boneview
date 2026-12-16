"""Offline smoke and regression tests. No external scans or headset required."""
from pathlib import Path
import tempfile
import unittest
import time
import struct
import numpy as np
from pydicom import dcmread
from pydicom.dataset import FileDataset,FileMetaDataset
from pydicom.uid import ExplicitVRLittleEndian,CTImageStorage,generate_uid
from reconstruction import (scan,load,geometry,build,preview,Problem,Volume,clean,prepare,components,mul,simplify,
    drop_islands,to_image,display_transform,make_poly,poly_arrays)
import reconstruction
from app import Session,clean_implant

def write_phantom(folder):
    study,series,frame=[generate_uid() for _ in range(3)]
    y,x=np.indices((64,80))
    paths=[]
    for i in range(24):
        meta=FileMetaDataset()
        meta.MediaStorageSOPClassUID=CTImageStorage
        meta.TransferSyntaxUID=ExplicitVRLittleEndian
        meta.MediaStorageSOPInstanceUID=generate_uid()
        path=Path(folder)/f'{23-i:03d}.dcm'
        d=FileDataset(str(path),{},file_meta=meta,preamble=b'\0'*128)
        d.SOPClassUID=CTImageStorage
        d.SOPInstanceUID=meta.MediaStorageSOPInstanceUID
        d.StudyInstanceUID,d.SeriesInstanceUID,d.FrameOfReferenceUID=study,series,frame
        d.PatientID='SYNTHETIC'
        d.SeriesNumber=3
        d.Modality='CT'
        d.ImageType=['ORIGINAL','PRIMARY','AXIAL']
        d.Rows=64
        d.Columns=80
        d.BitsStored=d.BitsAllocated=16
        d.HighBit=15
        d.SamplesPerPixel=1
        d.PhotometricInterpretation='MONOCHROME2'
        d.PixelRepresentation=1
        d.RescaleSlope=2
        d.RescaleIntercept=-1000
        d.PixelSpacing=[.8,.5]
        d.ImagePositionPatient=[10,20,i*1.5]
        d.ImageOrientationPatient=[0,1,0,-1,0,0]
        raw=np.where(((x-40)/24)**2+((y-32)/10)**2+((i-12)/8)**2<1,1000,500+i)
        d.PixelData=raw.astype('<i2').tobytes()
        d.save_as(path,enforce_file_format=True)
        paths.append(path)
    return paths

class Reconstruction(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.files=write_phantom(self.tmp.name)
    def test_series(self):
        groups=scan(self.tmp.name)
        self.assertEqual(len(groups),1)
        v=load(sorted(groups[0][1]))
        np.testing.assert_allclose(v.data[:,0,0],2*np.arange(24))
        self.assertEqual(v.data[12,32,40],1000)
        self.assertEqual(v.spacing,(.5,.8,1.5))
        self.assertTrue(preview(v,12,350).startswith(b'\x89PNG'))
        a,b=build(v,350,'light')
        self.assertEqual(a,b)
        count,n=struct.unpack('<II',a[:8])
        vertices=np.frombuffer(a,'<f4',count*7,8).reshape(-1,7)
        self.assertTrue(np.isfinite(vertices).all())
        self.assertTrue(n>100)
        self.assertEqual(len(a),8+28*count+4*n)
        # Rotated IOP puts the longer image dimension on the A/P axis.
        np.testing.assert_allclose(np.ptp(vertices[:,:3],axis=0),[16,24,24],atol=2)
        self.assertTrue(np.median(np.sum((vertices[:,:3]-vertices[:,:3].mean(0))*vertices[:,3:6],axis=1))>0)
        with self.assertRaises(Problem):build(v,1500,'light')
    def test_reject(self):
        headers=[dcmread(p,stop_before_pixels=True) for p in self.files]
        for bad in (headers[:3]+headers[4:],headers+[headers[-1]]):
            with self.assertRaises(Problem):geometry(bad)
        headers[3].ImagePositionPatient[0]+=1
        with self.assertRaises(Problem):geometry(headers)
        headers[3].ImagePositionPatient[0]-=1
        headers[2].PatientID='OTHER'
        with self.assertRaises(Problem):geometry(headers)
    def test_auto_connect(self):
        s=Session()
        with self.assertRaises(Problem):s.api('pair',{},True,'',b'')      # no model yet
        s.models=(b'mac',b'quest')
        g=s.api('pair',{},True,'',b'')['token']
        self.assertEqual(s.api('mesh',{},True,g,b'')[1],b'quest')
        for op in ('open','slice','clear','build','code','auto','revoke','frame','delete-model'):
            with self.assertRaises(Problem):s.api(op,{},True,g,b'')
        s.api('revoke',{},False,s.key,b'')                                  # Stop sharing also turns auto off
        self.assertIsNone(s.api('mesh',{},True,g,b''))
        with self.assertRaises(Problem):s.api('pair',{},True,'',b'')
        s.api('auto',{'on':True},False,s.key,b'')
        self.assertTrue(s.api('pair',{},True,'',b'')['token'])
        with self.assertRaises(ValueError):s.api('auto',{'on':'yes'},False,s.key,b'')
        # A second headset tab takes over; the first is told so and does not steal it back.
        first=s.api('pair',{},True,'',b'')['token']
        second=s.api('pair',{},True,'',b'')['token']
        self.assertEqual(s.api('mesh',{},True,second,b'')[1],b'quest')
        from app import Replaced
        with self.assertRaises(Replaced):s.api('state',{},True,first,b'')
    def test_code_attempts_not_used_by_auto_checks(self):
        s=Session(); s.auto=False; s.models=(b'mac',b'quest')
        pin=s.api('code',{},False,s.key,b'')
        for _ in range(10):
            with self.assertRaises(Problem):s.api('pair',{},True,'',b'')
        self.assertTrue(s.api('pair',pin,True,'',b'')['token'])
    def test_access(self):
        s=Session()
        s.auto=False
        s.models=(b'mac',b'quest')
        self.assertIsNone(s.api('mesh',{},True,'',b''))
        with self.assertRaises(Problem):s.api('pair',{},True,'',b'')
        pin=s.api('code',{},False,s.key,b'')
        g=s.api('pair',pin,True,'',b'')['token']
        with self.assertRaises(Problem):s.api('pair',pin,True,'',b'')
        self.assertEqual(s.api('mesh',{},True,g,b'')[1],b'quest')
        for op in ('open','slice','clear','build','code'):
            with self.assertRaises(Problem):s.api(op,{},True,g,b'')
        s.api('revoke',{},False,s.key,b'')
        self.assertIsNone(s.api('mesh',{},True,g,b''))

def synthetic_volume():
    """1 mm voxels: a bone, a 27 mm³ fragment, single-voxel specks and a posterior scanner table."""
    z,y,x=np.indices((40,80,100))
    data=np.full(z.shape,-50,'f')
    data[((z-20)/15)**2+((y-35)/20)**2+((x-50)/25)**2<1]=1200
    data[19:22,34:37,84:87]=900                      # small fragment, separate from the bone
    for p in [(5,5,5),(35,60,10),(10,62,92),(30,10,90)]: data[p]=800
    data[:,70:76,2:98]=600                            # table plate
    data[:,72:75,0:2]=600                             # side rail touching the image border
    data[10:12,66:68,98:100]=600                      # 8 mm³ table-edge sliver at the right border
    data[25:27,66:68,92:94]=600                       # 8 mm³ sliver 6 mm from the border
    data[20,35,50]=0                                  # 1 mm³ pore inside the bone
    data[18:23,33:38,40:45]=100                       # 125 mm³ cavity, must stay
    return Volume(data,(1.,1.,1.),np.eye(3))

class Cleanup(unittest.TestCase):
    def test_clean(self):
        v=synthetic_volume()
        data,report=clean(v,350,3,True)
        self.assertTrue((data[:,70:76,2:98]<350).all() and (data[:,72:75,0:2]<350).all())
        self.assertTrue((data[10:12,66:68,98:100]<350).all(),'border sliver in the table zone')
        self.assertTrue((clean(v,350,0,True)[0][19:22,34:37,84:87]==900).all(),'table removal must not touch fragments')
        self.assertEqual(data[20,35,50],351)
        self.assertTrue((data[18:23,33:38,40:45]==100).all(),'large cavity must stay')
        self.assertTrue((data[19:22,34:37,84:87]==900).all(),'fragment must be preserved')
        self.assertLess(data[5,5,5],350)
        kept=v.data>=350
        kept[:,70:76,2:98]=False
        kept[:,72:75,0:2]=False
        kept[10:12,66:68,98:100]=False
        kept[25:27,66:68,92:94]=False
        kept[20,35,50]=True
        for p in [(5,5,5),(35,60,10),(10,62,92),(30,10,90)]: kept[p]=False
        np.testing.assert_array_equal(data>=350,kept)
        unchanged=kept.copy(); unchanged[20,35,50]=False
        np.testing.assert_array_equal(data[unchanged],v.data[unchanged])
        self.assertTrue(any('table' in r for r in report) and any('4 specks' in r for r in report)
                        and any('1 pores' in r for r in report))
        self.assertTrue((clean(v,350,0,False)[0]==v.data).all())
        # Fragment is removed only when the user asks for a coarser speck size.
        self.assertTrue((clean(v,350,30,False)[0][19:22,34:37,84:87]<350).all())
    def test_table_requires_axial_axes(self):
        v=synthetic_volume()
        v.basis=np.array([[0,0,1],[1,0,0],[0,1,0]],float)   # sagittal-style stack
        data,report=clean(v,350,0,True)
        self.assertTrue((data==v.data).all())
        self.assertIn('table check skipped (non-axial stack)',report)
    def test_mul_matches_matmul(self):
        a=np.random.default_rng(3).standard_normal((50,3))
        with np.errstate(all='ignore'):
            np.testing.assert_allclose(mul(a,np.eye(3)[[2,0,1]]),a@np.eye(3)[[2,0,1]])
            np.testing.assert_allclose(mul(a,np.array([1.,2,3])),a@np.array([1.,2,3]))

def parts(mesh):
    count,n=struct.unpack('<II',mesh[:8])
    vertices=np.frombuffer(mesh,'<f4',count*7,8).reshape(-1,7)
    faces=np.frombuffer(mesh,'<u4',n,8+28*count).reshape(-1,3)
    labels=components(vertices,faces)
    return vertices,len(np.unique(labels[faces[:,0]]))

def open_edges(poly):
    from vtkmodules.vtkFiltersCore import vtkFeatureEdges
    fe=vtkFeatureEdges(); fe.SetInputData(poly)
    fe.BoundaryEdgesOn(); fe.NonManifoldEdgesOn(); fe.FeatureEdgesOff(); fe.ManifoldEdgesOff(); fe.Update()
    return fe.GetOutput().GetNumberOfCells()

class Simplify(unittest.TestCase):
    def test_closed_and_fragment_kept(self):
        from vtkmodules.vtkCommonDataModel import vtkImageData
        from vtkmodules.vtkFiltersCore import vtkFlyingEdges3D
        from vtkmodules.util.numpy_support import numpy_to_vtk,vtk_to_numpy
        v=synthetic_volume(); data,_=clean(v,350,3,True)
        img=vtkImageData(); img.SetDimensions(*data.shape[::-1]); img.SetSpacing(*v.spacing)
        img.GetPointData().SetScalars(numpy_to_vtk(np.ascontiguousarray(data).ravel(),deep=True))
        iso=vtkFlyingEdges3D(); iso.SetInputData(img); iso.SetValue(0,350); iso.Update()
        src=iso.GetOutput(); budget=src.GetNumberOfCells()//20     # heavy reduction, as for the Quest mesh
        out=simplify(src,budget)
        self.assertLessEqual(out.GetNumberOfCells(),budget*1.05)
        self.assertLessEqual(open_edges(out),open_edges(src),'decimation must not tear the surface')
        p=vtk_to_numpy(out.GetPoints().GetData()); f=vtk_to_numpy(out.GetPolys().GetConnectivityArray()).reshape(-1,3)
        lab=components(p,f)
        self.assertEqual(len(np.unique(lab[f[:,0]])),3,'bone, cavity and the 27 mm³ fragment survive')
        self.assertTrue(((p[:,0]>83)&(p[:,0]<88)).any())

class Surfaces(unittest.TestCase):
    def test_islands(self):
        from vtkmodules.vtkCommonDataModel import vtkImageData
        from vtkmodules.vtkFiltersCore import vtkFlyingEdges3D
        from vtkmodules.util.numpy_support import numpy_to_vtk
        data=np.full((32,32,32),-50,'f'); data[8:20,8:20,8:20]=1200
        data[20,20,20]=1200                       # touches the cube only at a corner: a separate surface dot
        data[24:28,4:8,24:28]=1200                # 64 mm³ fragment, must stay
        img=vtkImageData(); img.SetDimensions(32,32,32); img.SetSpacing(1,1,1)
        img.GetPointData().SetScalars(numpy_to_vtk(data.ravel(),deep=True))
        iso=vtkFlyingEdges3D(); iso.SetInputData(img); iso.SetValue(0,350); iso.Update()
        p,f=poly_arrays(iso.GetOutput())
        self.assertEqual(len(np.unique(components(p,f)[f[:,0]])),3)
        out,n=drop_islands(iso.GetOutput(),3)
        p,f=poly_arrays(out)
        self.assertEqual((n,len(np.unique(components(p,f)[f[:,0]]))),(1,2))
        self.assertEqual(drop_islands(iso.GetOutput(),0)[1],0)
    def test_frames(self):
        v=synthetic_volume(); v.basis=np.array([[0,0,1],[1,0,0],[0,1,0]],float)
        T=display_transform(v); p=np.array([3.,-7,11])
        np.testing.assert_allclose(mul(to_image({'op':'cut','p':p,'n':p},T)['p'],T),p)

class Editing(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.surface=prepare(synthetic_volume(),350,'light')
    def test_edits(self):
        base,_=self.surface.apply()
        vertices,n=parts(base)
        self.assertEqual(n,3)     # bone, its inner cavity shell, fragment
        fragment=[85,20,-35]      # display frame: X=left, Y=superior, Z=anterior (LPS y → −Z)
        bone=[25,20,-35]
        removed=parts(self.surface.apply([{'op':'remove','p':fragment}])[0])
        self.assertEqual(removed[1],2)
        self.assertLess(removed[0][:,0].max(),80)
        kept=parts(self.surface.apply([{'op':'keep','p':fragment}])[0])
        self.assertEqual(kept[1],1)
        self.assertGreater(kept[0][:,0].min(),80)
        # Removing a bone takes its cavity shell with it; keeping it keeps the cavity.
        only=parts(self.surface.apply([{'op':'remove','p':bone}])[0])
        self.assertEqual(only[1],1)
        self.assertGreater(only[0][:,0].min(),80)
        self.assertEqual(parts(self.surface.apply([{'op':'keep','p':bone}])[0])[1],2)
        cut=parts(self.surface.apply([{'op':'cut','p':[50,0,0],'n':[1,0,0]}])[0])[0]
        self.assertGreater(cut[:,0].min(),48)
        # A pick far from any surface changes nothing.
        self.assertEqual(self.surface.apply([{'op':'remove','p':[500,500,500]}])[0],base)
        with self.assertRaises(Problem):
            self.surface.apply([{'op':'keep','p':fragment},{'op':'remove','p':fragment}])
    def test_erase(self):
        base=parts(self.surface.apply()[0])[0]
        p=[25,20,-35]; r=4
        out=self.surface.apply([{'op':'erase','pts':[p],'r':r}])[0]
        count,n=struct.unpack('<II',out[:8])
        vertices=np.frombuffer(out,'<f4',count*7,8).reshape(-1,7); faces=np.frombuffer(out,'<u4',n,8+28*count).reshape(-1,3)
        self.assertLess(n,struct.unpack('<II',self.surface.apply()[0][:8])[1])
        self.assertGreater(np.linalg.norm(vertices[faces,:3].mean(1)-p,axis=1).min(),r-1e-3)
        # Strokes far away change nothing.
        self.assertEqual(self.surface.apply([{'op':'erase','pts':[[500,500,500]],'r':5}])[0],self.surface.apply()[0])
    def test_refine_sharper(self):
        saved=dict(reconstruction.BUDGETS)
        reconstruction.BUDGETS['light']=1500
        try:
            s=prepare(synthetic_volume(),350,'light')
            keep=[{'op':'keep','p':[85,20,-35]}]          # keep only the small fragment
            fast=struct.unpack('<II',s.apply(keep)[1][:8])[1]
            refined=s.refine(keep)
            sharp=struct.unpack('<II',refined[1][:8])[1]
            self.assertGreater(sharp,fast,'freed budget must go to the remaining part')
            self.assertEqual(parts(refined[1])[1],1)
            # Refined erase matches the fast erase on the detailed mesh region.
            e=[{'op':'erase','pts':[[25,20,-35]],'r':4}]
            v,_=parts(s.refine(e)[0])
            self.assertGreater(np.linalg.norm(v[:,:3]-[25,20,-35],axis=1).min(),3)
        finally:
            reconstruction.BUDGETS.clear(); reconstruction.BUDGETS.update(saved)
    def test_session_edit(self):
        s=Session(save_dir=tempfile.mkdtemp())
        s.surface=self.surface
        s.models=self.surface.apply()
        s.api('edit',{'op':'remove','p':[85,20,-35]},False,s.key,b'')
        self.assertTrue(s.wait_idle(60))
        self.assertEqual((len(s.ops),len(s.applied)),(1,1))
        self.assertEqual(parts(s.models[0])[1],2)
        s.api('edit',{'op':'undo'},False,s.key,b'')
        self.assertTrue(s.wait_idle(60))
        self.assertEqual(s.models,self.surface.apply())
        for bad in ({'op':'cut','p':[0,0,0],'n':[0,0,0]},{'op':'remove','p':[float('nan'),0,0]},{'op':'remove','p':[1,2]}):
            with self.assertRaises((ValueError,Problem)):s.api('edit',bad,False,s.key,b'')
        for bad in ({'op':'erase','pts':[],'r':5},{'op':'erase','pts':[[0,0,0]],'r':500},{'op':'erase','pts':'x','r':5}):
            with self.assertRaises((ValueError,Problem,TypeError)):s.api('edit',bad,False,s.key,b'')
        # The paired headset may edit (VR tools); edits reach both meshes.
        g=s.api('pair',{},True,'',b'')['token']
        s.api('edit',{'op':'erase','pts':[[25,20,-35]],'r':4},True,g,b'')
        self.assertTrue(s.wait_idle(60))
        self.assertEqual(len(s.ops),1)
        self.assertLess(struct.unpack('<II',s.models[1][:8])[1],struct.unpack('<II',self.surface.apply()[1][:8])[1])
        s.api('edit',{'op':'restore'},True,g,b'')
        self.assertTrue(s.wait_idle(60))
        self.assertEqual(s.ops,[])
    def test_rapid_edits_are_not_dropped(self):
        """Strokes sent while an earlier edit is still being applied are queued, not rejected (VR eraser)."""
        s=Session(save_dir=tempfile.mkdtemp())
        s.surface=self.surface
        s.models=self.surface.apply()
        g=s.api('pair',{},True,'',b'')['token']
        for x in (15,25,35):
            s.api('edit',{'op':'erase','pts':[[x,20,-35]],'r':3},True,g,b'')
        self.assertTrue(s.wait_idle(60))
        self.assertEqual(len(s.applied),3)
        v,_=parts(s.models[0])
        for x in (15,25,35):
            self.assertGreater(np.linalg.norm(v[:,:3]-[x,20,-35],axis=1).min(),2)

class Debris(unittest.TestCase):
    def test_open_scraps_removed_closed_fragments_kept(self):
        s=prepare(synthetic_volume(),350,'light')
        v,f=reconstruction.unpack(s.apply()[0])
        # A small open patch: three triangles of a separate square, plus the closed fragment that must stay.
        patch=np.array([[200,0,0],[201,0,0],[201,1,0],[200,1,0]],'f')
        pv=np.zeros((4,7),'f'); pv[:,:3]=patch
        vertices=np.concatenate([v,pv]); faces=np.concatenate([f,np.array([[0,1,2],[0,2,3]],'u4')+len(v)])
        out_v,out_f=reconstruction.drop_debris(vertices,faces)
        self.assertLess(out_v[:,0].max(),150,'open scrap removed')
        self.assertEqual(len(np.unique(components(out_v,out_f)[out_f[:,0]])),3,'bone, cavity and fragment stay')

class Library(unittest.TestCase):
    def test_save_load_and_refine_saved(self):
        tmp=tempfile.mkdtemp()
        s=Session(save_dir=tmp)
        surface=prepare(synthetic_volume(),350,'light')
        s.surface,s.models,s.vol,s.source=surface,surface.apply(),synthetic_volume(),'demo'
        s.api('edit',{'op':'remove','p':[85,20,-35]},False,s.key,b'')
        s.implants=[{'id':'p1','type':'plate','spec':'tubular35','holes':6,'pos':[1,2,3],'quat':[0,0,0,1]}]
        g=s.api('pair',{},True,'',b'')['token']
        name=s.api('save',{'name':'Test/../model'},True,g,b'')['name']        # saving from the headset
        self.assertNotIn('/',name)
        self.assertTrue(s.wait_idle(60))
        for _ in range(200):
            if not s.saving: break
            time.sleep(.05)
        self.assertEqual(s.error,'')
        listed=s.api('models',{},True,g,b'')['models']
        self.assertEqual(len(listed),1)
        self.assertEqual(listed[0]['edits'],1)
        self.assertEqual(listed[0]['implants'],1)
        saved_mac=s.models[0]
        s.api('load',{'id':listed[0]['id']},True,g,b'')                          # loading from the headset
        for _ in range(200):
            if not s.busy: break
            time.sleep(.05)
        self.assertEqual((s.source,s.ops,len(s.implants)),('saved',[],1))
        self.assertEqual(s.models[0],saved_mac)
        self.assertEqual(parts(s.models[0])[1],2)
        # Editing a saved model still works and re-simplifies the Quest mesh from the detailed mesh.
        s.api('edit',{'op':'cut','p':[50,0,0],'n':[1,0,0]},False,s.key,b'')
        self.assertTrue(s.wait_idle(60))
        self.assertGreater(reconstruction.unpack(s.models[1])[0][:,0].min(),45)
        with self.assertRaises(Problem): s.api('build',{'hu':400},False,s.key,b'')   # no CT volume for saved models
        for bad in ('..','../x','.saving-x','nope'):
            with self.assertRaises(Problem): s.api('load',{'id':bad},True,g,b'')
        with self.assertRaises(Problem): s.api('delete-model',{'id':listed[0]['id']},True,g,b'')
    def test_rebuild_keeps_edits(self):
        s=Session(save_dir=tempfile.mkdtemp())
        s.vol=synthetic_volume(); s.source='ct'
        s.work('build',{'hu':350,'detail':'light'})
        s.api('edit',{'op':'remove','p':[85,20,-35]},False,s.key,b'')
        self.assertTrue(s.wait_idle(60))
        frame=s.frame
        g=s.api('pair',{},True,'',b'')['token']
        s.api('build',{'hu':500},True,g,b'')                                   # threshold change from the headset
        for _ in range(400):
            if not s.busy: break
            time.sleep(.05)
        self.assertTrue(s.wait_idle(60))
        self.assertEqual((s.hu,len(s.applied),s.frame,s.error),(500,1,frame,''))
        self.assertEqual(parts(s.models[0])[1],2,'fragment stays removed at the new threshold')
        self.assertTrue(s.guest,'a rebuild keeps the headset connected')

class Measuring(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.vol=synthetic_volume()
        cls.surface=prepare(cls.vol,350,'light')
    def session(self):
        s=Session(save_dir=tempfile.mkdtemp())
        s.surface,s.models,s.vol,s.source=self.surface,self.surface.apply(),self.vol,'ct'
        return s
    def measure(self,s,d,guest=False,key=None):
        before=len(s.measures)
        s.api('measure',{'action':'add',**d},guest,key or s.key,b'')
        for _ in range(400):
            if not s.measuring: break
            time.sleep(.05)
        self.assertEqual(s.error,'')
        self.assertEqual(len(s.measures),before+1)
        return s.measures[-1]
    def test_measurements(self):
        s=self.session()
        m=reconstruction.Measurer(s.models[0])
        # Ellipsoid bone: semi-axes 25 (L-R), 20 (A-P), 15 (S-I) mm around display (50,20,-35).
        a=m.xyz[m.snap([25,20,-35])]; b=m.xyz[m.snap([75,20,-35])]
        d=self.measure(s,{'kind':'distance','pts':[a.tolist(),b.tolist()]})
        self.assertAlmostEqual(d['value'],np.linalg.norm(a-b),1)
        top=m.xyz[m.snap([50,35,-35])]
        p=self.measure(s,{'kind':'path','pts':[a.tolist(),top.tolist()]})
        # Over the ellipse from the side to the top: quarter perimeter of the 25×15 ellipse ≈ 31.7 mm.
        self.assertGreater(p['value'],np.linalg.norm(a-top))
        self.assertLess(abs(p['value']-31.7),2.5)
        ang=self.measure(s,{'kind':'angle','pts':[a.tolist(),top.tolist(),b.tolist()]})
        self.assertLess(abs(ang['value']-np.degrees(2*np.arctan2(25,15))),3)      # ≈ 118°
        part=self.measure(s,{'kind':'part','pts':[[25,20,-35]]})
        # Ellipsoid volume 4/3·π·25·20·15 ≈ 31.4 cm³ minus the 125 mm³ cavity.
        self.assertLess(abs(part['value']-(4/3*np.pi*25*20*15-125)/1000),1.5)
        area=self.measure(s,{'kind':'area','pts':[top.tolist()],'r':5})
        self.assertLess(abs(area['value']-np.pi*25),12)
        hu=self.measure(s,{'kind':'hu','pts':[[50,20,-35]]})
        self.assertEqual(hu['value'],0)                    # the 1 mm pore placed at the centre
        hu=self.measure(s,{'kind':'hu','pts':[[60,20,-35]]})
        self.assertGreater(hu['value'],900)
        g=s.api('pair',{},True,'',b'')['token']
        self.measure(s,{'kind':'distance','pts':[a.tolist(),b.tolist()]},True,g)    # the headset can measure
        # Picks in quick succession are queued, not refused.
        n=len(s.measures)
        for _ in range(3): s.api('measure',{'action':'add','kind':'path','pts':[a.tolist(),top.tolist()]},True,g,b'')
        for _ in range(400):
            if not s.measuring: break
            time.sleep(.05)
        self.assertEqual(len(s.measures),n+3)
        s.api('measure',{'action':'delete','id':d['id']},True,g,b'')
        self.assertNotIn(d['id'],[x['id'] for x in s.measures])
        for bad in ({'kind':'angle','pts':[[0,0,0]]},{'kind':'area','pts':[[0,0,0]],'r':999},{'kind':'x','pts':[]}):
            with self.assertRaises((ValueError,Problem)):s.api('measure',{'action':'add',**bad},False,s.key,b'')
    def test_lines_angle(self):
        s=self.session()
        m=reconstruction.Measurer(s.models[0])
        P=[m.xyz[m.snap(p)].tolist() for p in ([25,20,-35],[75,20,-35],[50,20,-15],[50,35,-35])]
        r=self.measure(s,{'kind':'lines','pts':P})
        self.assertTrue(0<=r['value']<=90)

class Implants(unittest.TestCase):
    def test_validation_and_stl(self):
        tmp=tempfile.mkdtemp()
        s=Session(save_dir=tmp,implant_dir=tmp)
        s.models=(b'm',b'm')
        g=s.api('pair',{},True,'',b'')['token']
        item={'id':'a1','type':'plate','spec':'tubular35','holes':6,'pos':[0,0,0],'quat':[0,0,0,2],'contour':[0.5]*30}
        s.api('implant',{'action':'set','item':item},True,g,b'')
        s.api('implant',{'action':'set','item':{'id':'s1','type':'screw','spec':'cortex35','length':30,'pos':[0,0,0],
               'quat':[0,0,0,1],'parent':'a1','hole':0}},False,s.key,b'')
        self.assertAlmostEqual(s.implants[0]['quat'][3],1)
        s.api('implant',{'action':'delete','ids':['a1']},False,s.key,b'')
        self.assertEqual(s.implants,[],'screws go with their plate')
        for bad in ({'id':'../x','type':'plate','spec':'a','pos':[0,0,0],'quat':[0,0,0,1]},
                    {'id':'a','type':'bomb','spec':'a','pos':[0,0,0],'quat':[0,0,0,1]},
                    {'id':'a','type':'plate','spec':'a','pos':[0,0,float('inf')],'quat':[0,0,0,1]},
                    {'id':'a','type':'plate','spec':'a','holes':99,'pos':[0,0,0],'quat':[0,0,0,1]}):
            with self.assertRaises((ValueError,Problem,KeyError)):s.api('implant',{'action':'set','item':bad},False,s.key,b'')
        # A binary STL triangle and an ASCII STL are read and centred.
        tri=np.array([[0,0,0],[10,0,0],[0,20,0]],'<f4')
        Path(tmp,'plate.stl').write_bytes(b'\0'*80+struct.pack('<I',1)+np.zeros(3,'<f4').tobytes()+tri.tobytes()+b'\0\0')
        Path(tmp,'screw.STL').write_text('solid s\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 4 0 0\nvertex 0 4 0\nendloop\nendfacet\nendsolid s\n')
        self.assertEqual(s.api('implant-models',{},True,g,b'')['models'],['plate.stl','screw.STL'])
        v,f=reconstruction.unpack(s.api('implant-mesh',{'name':'plate.stl'},True,g,b'')[1])
        np.testing.assert_allclose(v[:,:3].min(0)+v[:,:3].max(0),0,atol=1e-5)
        self.assertEqual(len(f),1)
        with self.assertRaises(Problem): s.api('implant-mesh',{'name':'../app.py'},True,g,b'')

    def test_hip_templates(self):
        """Cups and stems are validated and clamped, and survive a save/load round trip unchanged."""
        cup={'id':'c1','type':'cup','spec':'cup','size':54,'head':36,'incl':95,'antev':15,'side':'R',
             'pos':[1,2,3],'quat':[0,0,0,1],'native':[1,2,3],'nativeD':47}
        stem={'id':'t1','type':'stem','spec':'taper','size':7,'offset':'high','headOffset':3.5,'head':36,'version':-5,
              'side':'R','pos':[0,0,0],'quat':[0,0,0,1],'native':[1,2,3],'nativeD':47,'canal':15.2,'ref':[0,-60,0]}
        c=clean_implant(cup);t=clean_implant(stem)
        self.assertEqual(c['incl'],90.,'inclination clamped')
        self.assertEqual((t['offset'],t['headOffset'],t['canal'],t['ref']),('high',3.5,15.2,[0,-60,0]))
        self.assertEqual(clean_implant(c),c);self.assertEqual(clean_implant(t),t)
        for bad in ({**stem,'spec':'unknown'},{**stem,'size':13},{**cup,'size':'x'},{**cup,'native':[0,0]}):
            with self.assertRaises((ValueError,KeyError,TypeError)):clean_implant(bad)
        self.assertNotIn('side',clean_implant({**cup,'side':'X'}))
        tmp=tempfile.mkdtemp()
        s=Session(save_dir=tmp)
        surface=prepare(synthetic_volume(),350,'light')
        s.surface,s.models,s.vol,s.source=surface,surface.apply(),synthetic_volume(),'demo'
        s.api('implant',{'action':'set','items':[cup,stem]},False,s.key,b'')
        s.api('save',{'name':'Hip'},False,s.key,b'')
        for _ in range(400):
            if not s.saving: break
            time.sleep(.05)
        listed=s.api('models',{},False,s.key,b'')['models']
        s.api('load',{'id':listed[0]['id']},False,s.key,b'')
        for _ in range(400):
            if not s.busy: break
            time.sleep(.05)
        self.assertEqual(s.error,'')
        self.assertEqual(sorted(x['type'] for x in s.implants),['cup','stem'])
        self.assertEqual(next(x for x in s.implants if x['type']=='stem'),t)

if __name__=='__main__':unittest.main()
