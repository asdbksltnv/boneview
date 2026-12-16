// Generic osteosynthesis templates, built parametrically in millimetres.
// Dimensions are typical published values for common generic implant types (see README, "Implant templates").
// They are not any manufacturer's design. Check the actual implant's technical data before relying on a size.
import * as T from './vendor/three.module.min.js';

const steps=(a,b,s)=>Array.from({length:Math.floor((b-a)/s)+1},(_,i)=>+(a+i*s).toFixed(1));

// Plate frame: x along the plate, y across, z away from the bone. The bone side is z = 0.
export const PLATES={
 tubular35:{name:'One-third tubular plate 3.5',short:'1/3 tubular 3.5',width:9,thick:1,spacing:12,holes:[2,12],def:6,slot:[6.5,4],screw:'cortex35',curve:8},
 lcdcp35:{name:'Limited-contact compression plate 3.5',short:'LC compression 3.5',width:11,thick:4,spacing:13,holes:[2,16],def:7,slot:[7,4],screw:'cortex35'},
 recon35:{name:'Reconstruction plate 3.5',short:'Reconstruction 3.5',width:10,thick:2.8,spacing:12,holes:[4,22],def:8,slot:[5,4],screw:'cortex35',notched:true},
 lcdcp45:{name:'Narrow limited-contact compression plate 4.5',short:'LC compression 4.5 narrow',width:13.5,thick:4.6,spacing:18,holes:[4,16],def:8,slot:[9,5],screw:'cortex45'}
};
// Screw frame: the head top is at z = 0 and the shaft runs along −z. Nominal length is the overall length.
export const SCREWS={
 cortex35:{name:'Cortex screw 3.5',short:'Cortex 3.5',d:3.5,core:2.4,head:6,headH:2.6,pitch:1.25,lengths:[...steps(10,60,2),...steps(65,110,5)],def:30},
 cortex45:{name:'Cortex screw 4.5',short:'Cortex 4.5',d:4.5,core:3,head:8,headH:4.2,pitch:1.75,lengths:[...steps(14,70,2),...steps(75,110,5)],def:40},
 cancellous40:{name:'Cancellous screw 4.0, fully threaded',short:'Cancellous 4.0',d:4,core:1.9,head:6,headH:2.6,pitch:1.75,lengths:steps(10,60,2),def:30},
 cancellous65s:{name:'Cancellous screw 6.5, 16 mm thread',short:'Cancellous 6.5/16',d:6.5,core:3,head:8,headH:4.2,pitch:2.75,thread:16,shank:4.5,lengths:steps(30,120,5),def:60},
 cancellous65l:{name:'Cancellous screw 6.5, 32 mm thread',short:'Cancellous 6.5/32',d:6.5,core:3,head:8,headH:4.2,pitch:2.75,thread:32,shank:4.5,lengths:steps(40,120,5),def:70}
};

export function plateLength(spec,holes){
 const p=PLATES[spec];return (holes-1)*p.spacing+2*Math.max(6,p.width*.6);
}
export function holeX(spec,holes,i){return (i-(holes-1)/2)*PLATES[spec].spacing}
// Contour: bone-side offsets along z, sampled every 2 mm from one end to the other.
export const STATION=2;
export function contourAt(contour,length,x){
 if(!contour||!contour.length)return 0;
 const f=T.MathUtils.clamp((x+length/2)/STATION,0,contour.length-1),i=Math.floor(f),j=Math.min(i+1,contour.length-1);
 return contour[i]+(contour[j]-contour[i])*(f-i);
}
// Surface normal of the contoured plate at x (plate frame), pointing away from the bone.
export function plateNormal(contour,length,x){
 const s=(contourAt(contour,length,x+1)-contourAt(contour,length,x-1))/2;
 return new T.Vector3(-s,0,1).normalize();
}
export function nearestLength(spec,mm){
 const L=SCREWS[spec].lengths;return L.find(l=>l>=mm-1e-6)??L[L.length-1];
}
export function stepLength(spec,length,dir){
 const L=SCREWS[spec].lengths;let i=L.findIndex(l=>l>=length-1e-6);if(i<0)i=L.length-1;
 if(L[i]!==length&&dir<0)return L[i-1]??L[0];
 return L[T.MathUtils.clamp(i+dir,0,L.length-1)];
}

function outline(spec,holes){
 const p=PLATES[spec],L=plateLength(spec,holes),w=p.width/2,r=w,pts=[];
 const half=x=>{
  if(!p.notched)return w;
  const x0=holeX(spec,holes,0),c=Math.cos(Math.PI*(x-x0)/p.spacing);return w*(.8+.2*c*c);
 };
 // Straight sides sampled every 0.5 mm so the plate can be contoured; rounded ends.
 const n=Math.ceil((L-2*r)/.5);
 for(let i=0;i<=n;i++){const x=-L/2+r+(L-2*r)*i/n;pts.push(new T.Vector2(x,-half(x)))}
 for(let i=1;i<12;i++){const a=-Math.PI/2+Math.PI*i/12;pts.push(new T.Vector2(L/2-r+r*Math.cos(a),r*Math.sin(a)*(half(L/2-r)/w)))}
 for(let i=0;i<=n;i++){const x=L/2-r-(L-2*r)*i/n;pts.push(new T.Vector2(x,half(x)))}
 for(let i=1;i<12;i++){const a=Math.PI/2+Math.PI*i/12;pts.push(new T.Vector2(-L/2+r+r*Math.cos(a),r*Math.sin(a)*(half(-L/2+r)/w)))}
 const shape=new T.Shape(pts);
 for(let i=0;i<holes;i++){
  const cx=holeX(spec,holes,i),[sl,sw]=p.slot,a=(sl-sw)/2,b=sw/2,hole=new T.Path();
  hole.moveTo(cx-a,-b);hole.lineTo(cx+a,-b);hole.absarc(cx+a,0,b,-Math.PI/2,Math.PI/2,false);
  hole.lineTo(cx-a,b);hole.absarc(cx-a,0,b,Math.PI/2,Math.PI*1.5,false);
  shape.holes.push(hole);
 }
 return {shape,L};
}

export function plateGeometry(spec,holes,contour){
 const p=PLATES[spec],{shape,L}=outline(spec,holes);
 const g=new T.ExtrudeGeometry(shape,{depth:p.thick,bevelEnabled:false,curveSegments:6});
 const pos=g.attributes.position;
 for(let i=0;i<pos.count;i++){
  let x=pos.getX(i),y=pos.getY(i),z=pos.getZ(i);
  if(p.curve){            // one-third tubular: concave towards the bone
   const R=p.curve,phi=y/R;y=(R+z)*Math.sin(phi);z=(R+z)*Math.cos(phi)-R+p.width*p.width/(8*R);
  }
  z+=contourAt(contour,L,x);
  pos.setXYZ(i,x,y,z);
 }
 g.computeVertexNormals();g.computeBoundingSphere();
 return g;
}

export function screwGeometry(spec,length){
 const s=SCREWS[spec],seg=16,rows=6;
 const H=s.headH,rc=s.core/2,ro=s.d/2,tip=Math.min(2.5,length*.15);
 const threadStart=s.thread?length-s.thread:H;
 const rows_n=Math.max(4,Math.ceil((length-H)/s.pitch*rows));
 const pos=[],idx=[];
 // Shaft with an asymmetric (buttress-like) thread, as a single surface of revolution plus helix.
 for(let k=0;k<=rows_n;k++){
  const d=H+(length-H)*k/rows_n;          // depth below the head top
  for(let j=0;j<=seg;j++){
   const th=2*Math.PI*j/seg;let r;
   if(d<threadStart)r=s.shank?s.shank/2:rc;
   else{
    const ph=((d/s.pitch+th/(2*Math.PI))%1+1)%1;
    const f=ph<.12?ph/.12:ph<.3?1:ph<.75?1-(ph-.3)/.45:0;
    r=rc+(ro-rc)*f;
   }
   if(d>length-tip)r*=T.MathUtils.lerp(1,.35,(d-(length-tip))/tip);
   pos.push(r*Math.cos(th),r*Math.sin(th),-d);
  }
 }
 for(let k=0;k<rows_n;k++)for(let j=0;j<seg;j++){
  const a=k*(seg+1)+j,b=a+seg+1;idx.push(a,b,a+1,a+1,b,b+1);
 }
 const shaft=new T.BufferGeometry();
 shaft.setAttribute('position',new T.Float32BufferAttribute(pos,3));shaft.setIndex(idx);shaft.computeVertexNormals();
 // Head: flat top, spherical underside.
 const hr=s.head/2,prof=[new T.Vector2(0,0),new T.Vector2(hr*.82,0),new T.Vector2(hr,-H*.22)];
 for(let i=1;i<=6;i++){const a=i/6*Math.PI/2;prof.push(new T.Vector2(Math.max(rc,hr*Math.cos(a)),-H*.22-(H*.78)*Math.sin(a)))}
 const head=new T.LatheGeometry(prof.reverse(),24);head.rotateX(Math.PI/2);
 return {shaft,head,hex:s.head*.22,H};
}

const metal=new T.MeshStandardMaterial({color:0xc4ccd4,metalness:.35,roughness:.38,side:T.DoubleSide});
const plateMat=new T.MeshStandardMaterial({color:0x9db4cc,metalness:.35,roughness:.42,side:T.DoubleSide});
const hexMat=new T.MeshBasicMaterial({color:0x2b3540});hexMat.userData.keep=true;
export const materials={metal,plateMat};

// Build the 3D object of an implant record. Returns a Group in the implant's local frame.
export function implantObject(it,custom){
 if(it.type==='cup'||it.type==='stem'){const g=it.type==='cup'?cupObject(it):stemObject(it);g.userData.id=it.id;for(const c of g.children)c.renderOrder=1;return g}
 const g=new T.Group();g.userData.id=it.id;
 if(it.type==='plate'){
  const m=new T.Mesh(plateGeometry(it.spec,it.holes,it.contour),plateMat.clone());g.add(m);
 }else if(it.type==='screw'){
  const {shaft,head,hex,H}=screwGeometry(it.spec,it.length),mat=metal.clone();
  g.add(new T.Mesh(shaft,mat),new T.Mesh(head,mat));
  const h=new T.Mesh(new T.CircleGeometry(hex,6),hexMat);h.position.z=.03;g.add(h);
 }else if(custom){
  g.add(new T.Mesh(custom,metal.clone()));
 }
 for(const c of g.children)c.renderOrder=1;
 return g;
}
export function describe(it){
 if(it.type==='cup')return 'Cup '+it.size+' mm · liner '+(it.head||headForCup(it.size))+' · incl '+Math.round(it.incl)+'° / antev '+Math.round(it.antev)+'°'+(it.side?' ('+it.side+')':'');
 if(it.type==='stem'){const s=STEMS[it.spec];return (s?s.short:it.spec)+' '+it.size+' · '+(it.offset==='high'?'high':'std')+' offset · head '+(it.head||32)+' '+((it.headOffset||0)>=0?'+':'')+(it.headOffset||0)}
 if(it.type==='plate'){const p=PLATES[it.spec];return p?p.short+' · '+it.holes+' holes · '+Math.round(plateLength(it.spec,it.holes))+' mm':it.spec}
 if(it.type==='screw'){const s=SCREWS[it.spec];return (s?s.short:it.spec)+' × '+it.length+' mm'+(it.auto?' (auto)':'')}
 return it.spec.replace(/\.stl$/i,'');
}

// ---------------------------------------------------------------- hip arthroplasty (generic)
// Cups: hemispherical shells, outer diameter 40–70 mm in 2 mm steps (typical shell ranges 42–68 mm).
// Frame: centre of rotation at the origin, opening along +z, dome towards −z.
export const CUP_SIZES=steps(40,70,2);
export const HEADS=[28,32,36,40];
export const HEAD_OFFSETS=[-3.5,0,3.5,7];
export const headForCup=size=>size<46?28:size<52?32:36;
// Stems: generic size ranges interpolated across sizes (lengths ~110–160 mm, standard offsets ~36–44 mm, high offset
// about +7 mm horizontally, neck-shaft angle 130–132°). Representative shapes, not any manufacturer's stem.
// Frame: z along the stem towards proximal, x towards the head (medial). The origin is the point on the stem axis
// at the height of the head centre with a +0 head, so the +0 head centre is (offset, 0, 0).
export const STEMS={
 taper:{name:'Cementless tapered wedge stem',short:'Tapered stem',sizes:12,len:[110,160],off:[36,43.5],high:7,ccd:132,
  wd:[7,14],lat:[7,10],td:[6,10],tp:[12,17],flare:2.4},
 cemented:{name:'Cemented polished taper stem',short:'Cemented stem',sizes:8,len:[125,160],off:[37.5,44],high:6,ccd:130,
  wd:[6,9],lat:[6,8],td:[5,7],tp:[10,13],flare:1.6}
};
export function stemDims(spec,size,offset){
 const s=STEMS[spec],t=s.sizes>1?(size-1)/(s.sizes-1):0,lerp=([a,b])=>a+(b-a)*t;
 const ccd=s.ccd*Math.PI/180,u=new T.Vector3(Math.sin(Math.PI-ccd),0,Math.cos(Math.PI-ccd));
 const off=lerp(s.off)+(offset==='high'?s.high:0),neck=28+(offset==='high'?s.high/u.x*.35:0);
 const base=new T.Vector3(off,0,0).addScaledVector(u,-neck);            // neck base on the body
 const top=base.z+12,L=lerp(s.len);
 return {L,off,u,base,top,tip:top-L,wd:lerp(s.wd),lat:lerp(s.lat),td:lerp(s.td),tp:lerp(s.tp),flare:s.flare,ccd:s.ccd};
}
// Body width (mm, medial–lateral) at height z in the stem frame, for canal sizing.
export function stemWidth(spec,size,z){
 const d=stemDims(spec,size,'std'),t=T.MathUtils.clamp((z-d.tip)/(d.top-d.tip),0,1);
 return (d.wd/2+(d.base.x+3-d.wd/2)*t**d.flare)+(d.wd/2+(d.lat-d.wd/2)*t);
}
export function headCentre(it){
 const d=stemDims(it.spec,it.size,it.offset);return new T.Vector3(d.off,0,0).addScaledVector(d.u,it.headOffset||0);
}

const shellMat=new T.MeshStandardMaterial({color:0xb9c3cc,metalness:.45,roughness:.35,side:T.DoubleSide});
const linerMat=new T.MeshStandardMaterial({color:0xf3f1ea,roughness:.6,side:T.DoubleSide});
const headMat=new T.MeshStandardMaterial({color:0xe9e6df,metalness:.1,roughness:.25});
function dome(r,seg=40){
 const pts=[];for(let i=0;i<=16;i++){const a=i/16*Math.PI/2;pts.push(new T.Vector2(r*Math.sin(a),-r*Math.cos(a)))}
 return new T.LatheGeometry(pts,seg).rotateX(Math.PI/2);
}
export function cupObject(it){
 const g=new T.Group(),R=it.size/2,r=(it.head||headForCup(it.size))/2;
 g.add(new T.Mesh(dome(R),shellMat.clone()),new T.Mesh(dome(r),linerMat.clone()),
  new T.Mesh(new T.RingGeometry(r,R,48),linerMat.clone()));
 return g;
}
function stemBody(d){
 const K=48,S=28,pos=[],idx=[];
 for(let k=0;k<=K;k++){
  const t=k/K,z=d.tip+(d.top-d.tip)*t;
  const med=d.wd/2+(d.base.x+3-d.wd/2)*t**d.flare,lat=-(d.wd/2+(d.lat-d.wd/2)*t);
  const cx=(med+lat)/2,hw=(med-lat)/2,ht=(d.td+(d.tp-d.td)*t)/2*(k===0?.55:1);
  for(let j=0;j<S;j++){
   const a=2*Math.PI*j/S,c=Math.cos(a),s=Math.sin(a);
   pos.push(cx+hw*Math.sign(c)*Math.abs(c)**.5,ht*Math.sign(s)*Math.abs(s)**.5,z);
  }
 }
 for(let k=0;k<K;k++)for(let j=0;j<S;j++){const a=k*S+j,b=k*S+(j+1)%S;idx.push(a,a+S,b,b,a+S,b+S)}
 const tip=pos.length/3,top=tip+1;
 pos.push(d.wd*.1,0,d.tip-1.5);
 let cx=0;for(let j=0;j<S;j++)cx+=pos[(K*S+j)*3];pos.push(cx/S,0,d.top);
 for(let j=0;j<S;j++){idx.push(tip,(j+1)%S,j);idx.push(top,K*S+j,K*S+(j+1)%S)}
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setIndex(idx);g.computeVertexNormals();
 return g;
}
export function stemObject(it){
 const d=stemDims(it.spec,it.size,it.offset),g=new T.Group(),mat=metal.clone();
 g.add(new T.Mesh(stemBody(d),mat));
 const H=headCentre(it),R=(it.head||32)/2,end=H.clone().addScaledVector(d.u,-R*.3),len=end.distanceTo(d.base);
 const neck=new T.Mesh(new T.CylinderGeometry(5.2,6.2,len,20),mat);
 neck.position.copy(d.base).lerp(end,.5);neck.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),d.u);g.add(neck);
 const head=new T.Mesh(new T.SphereGeometry(R,32,20),headMat.clone());head.position.copy(H);g.add(head);
 return g;
}

// ---------------------------------------------------------------- fitting helpers (pure maths, flat [x,y,z,…] arrays)
function solve(A,b){                       // small dense Gaussian elimination with partial pivoting
 const n=b.length,M=A.map((r,i)=>[...r,b[i]]);
 for(let c=0;c<n;c++){
  let p=c;for(let r=c+1;r<n;r++)if(Math.abs(M[r][c])>Math.abs(M[p][c]))p=r;
  if(Math.abs(M[p][c])<1e-12)return null;[M[c],M[p]]=[M[p],M[c]];
  for(let r=0;r<n;r++)if(r!==c){const f=M[r][c]/M[c][c];for(let k=c;k<=n;k++)M[r][k]-=f*M[c][k]}
 }
 return M.map((r,i)=>r[n]/r[i]);
}
// Least-squares sphere through points: x²+y²+z²+Dx+Ey+Fz+G=0, centred first for conditioning.
export function fitSphere(p){
 const n=p.length/3;if(n<10)return null;
 let mx=0,my=0,mz=0;for(let i=0;i<p.length;i+=3){mx+=p[i];my+=p[i+1];mz+=p[i+2]}mx/=n;my/=n;mz/=n;
 const A=[[0,0,0,0],[0,0,0,0],[0,0,0,0],[0,0,0,0]],b=[0,0,0,0];
 for(let i=0;i<p.length;i+=3){
  const r=[p[i]-mx,p[i+1]-my,p[i+2]-mz,1],w=-(r[0]*r[0]+r[1]*r[1]+r[2]*r[2]);
  for(let j=0;j<4;j++){b[j]+=r[j]*w;for(let k=0;k<4;k++)A[j][k]+=r[j]*r[k]}
 }
 const s=solve(A,b);if(!s)return null;
 const c=[-s[0]/2,-s[1]/2,-s[2]/2],r2=c[0]*c[0]+c[1]*c[1]+c[2]*c[2]-s[3];if(!(r2>0))return null;
 const r=Math.sqrt(r2);let e=0;
 for(let i=0;i<p.length;i+=3){const d=Math.hypot(p[i]-mx-c[0],p[i+1]-my-c[1],p[i+2]-mz-c[2])-r;e+=d*d}
 return {c:[c[0]+mx,c[1]+my,c[2]+mz],r,rms:Math.sqrt(e/n)};
}
// Least-squares circle through 2-D points [u,v,…].
export function fitCircle(p){
 const n=p.length/2;if(n<8)return null;
 let mu=0,mv=0;for(let i=0;i<p.length;i+=2){mu+=p[i];mv+=p[i+1]}mu/=n;mv/=n;
 const A=[[0,0,0],[0,0,0],[0,0,0]],b=[0,0,0];
 for(let i=0;i<p.length;i+=2){const r=[p[i]-mu,p[i+1]-mv,1],w=-(r[0]*r[0]+r[1]*r[1]);for(let j=0;j<3;j++){b[j]+=r[j]*w;for(let k=0;k<3;k++)A[j][k]+=r[j]*r[k]}}
 const s=solve(A,b);if(!s)return null;
 const c=[-s[0]/2,-s[1]/2],r2=c[0]*c[0]+c[1]*c[1]-s[2];if(!(r2>0))return null;
 return {c:[c[0]+mu,c[1]+mv],r:Math.sqrt(r2)};
}
// Cup orientation from radiographic inclination / anteversion (Murray). Display frame: +X patient left,
// +Y superior, +Z anterior. The cup opens laterally, inferiorly and anteriorly.
export function cupAxis(incl,antev,side){
 const I=incl*Math.PI/180,A=antev*Math.PI/180,lat=side==='L'?1:-1;
 return new T.Vector3(lat*Math.sin(I)*Math.cos(A),-Math.cos(I)*Math.cos(A),Math.sin(A)).normalize();
}
export function cupQuat(incl,antev,side){
 const z=cupAxis(incl,antev,side),x=new T.Vector3(0,1,0).cross(z);
 if(x.lengthSq()<1e-6)x.set(1,0,0);x.normalize();
 return new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(x,z.clone().cross(x),z));
}
export function evenUp(mm){return T.MathUtils.clamp(2*Math.ceil(mm/2),CUP_SIZES[0],CUP_SIZES[CUP_SIZES.length-1])}
