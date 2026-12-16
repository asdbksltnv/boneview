import * as T from './vendor/three.module.min.js';
import * as IM from './implants.js';
const $=id=>document.getElementById(id);
const icons={
  headset:'M3 8Q4 5 7 5H17Q20 5 21 8L22 15Q22 19 17 19L14 17Q12 15 10 17L7 19Q2 19 2 15ZM7 11v2m10-2v2',
  folder:'M2 7V5Q2 4 4 4H9L12 7H20Q22 7 22 9V18Q22 20 20 20H4Q2 20 2 18ZM2 10H22',
  monitor:'M3 4H21V17H3ZM12 17V21M7 21H17',
  reset:'M3 10A9 9 0 1 1 5 18M3 4V10H9',
  minus:'M5 12H19',plus:'M5 12H19M12 5V19',
  layers:'M2 7L12 2L22 7L12 12ZM2 12L12 17L22 12M2 17L12 22L22 17',
  lock:'M5 10H19V21H5ZM8 10V7A4 4 0 0 1 16 7V10M12 14V17',
  flip:'M4 8H20L16 4M20 16H4L8 20',
  scissors:'M6 9A3 3 0 1 0 6 3A3 3 0 0 0 6 9ZM6 21A3 3 0 1 0 6 15A3 3 0 0 0 6 21ZM8.5 7.5L20 19M8.5 16.5L20 5',
  target:'M12 21A9 9 0 1 0 12 3A9 9 0 0 0 12 21ZM12 15A3 3 0 1 0 12 9A3 3 0 0 0 12 15Z',
  cut:'M3 12H21M7 8V4H17V8M7 16V20H17V16',
  eye:'M2 12Q7 4 12 4T22 12Q17 20 12 20T2 12ZM12 15A3 3 0 1 0 12 9A3 3 0 0 0 12 15Z',
  eraser:'M7 21L3 17L14 6L20 12L11 21ZM9 11L15 17M11 21H21',
  save:'M4 4H17L20 7V20H4ZM8 4V9H15V4M8 20V14H16V20',
  plate:'M3 9H21V15H3ZM7 12h.01M12 12h.01M17 12h.01',
  screw:'M8 3H16V6H8ZM10 6V19L12 22L14 19V6M10 9L14 11M10 13L14 15M10 17L14 19',
  cup:'M3 10H21A9 9 0 0 1 3 10ZM8 10A4 4 0 0 0 16 10',
  stem:'M15 2.5A3 3 0 1 1 15 8.5A3 3 0 1 1 15 2.5M13 7.5L8.5 11.5L10 21.5H12.5L13.5 11'
};
for(const el of document.querySelectorAll('[data-icon]')){
 const size=el.tagName==='SPAN'?13:17;
 el.insertAdjacentHTML('afterbegin','<svg width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[el.dataset.icon]+'"/></svg>');
}
const guest=location.port==='8766';
let key=guest?'':location.hash.slice(1)||sessionStorage.getItem('boneview')||'';
if(!guest&&key){sessionStorage.setItem('boneview',key);history.replaceState(null,'','/')}
let version=-1, mirrored=false, linked=false, isVR=false, streaming=false, sending=false, frameID=-1, ready=false;
$('panel').hidden=$('connect').hidden=guest;
$('mirror').hidden=$('vr').hidden=$('leave').hidden=!guest;
$('workspace').textContent=guest?'Quest 3S':'CT workspace';
$('login').oncancel=e=>e.preventDefault();

async function api(path,d={},binary=false){
 const jpeg=d instanceof Blob;
 const res=await fetch('/api/'+path,{method:'POST',headers:{'X-BoneView':key,'X-Version':String(version),
 'Content-Type':jpeg?'image/jpeg':'application/json'},body:jpeg?d:JSON.stringify(d),signal:AbortSignal.timeout(15000)});
 if(!res.ok){
  if(res.status===401&&guest&&key)endPair();
  if(res.status===409&&guest){key='';replaced=true;version=-1;modelFrame=-1;dispose();$('status').textContent='Paused';$('stats').textContent=''}
  throw Error((await res.json()).error||'Connection refused.');
 }
 return binary?res:res.json();
}
// Messages also appear on the VR palette: the page itself is not visible in an immersive session.
let vrNote='',vrNoteAt=0;
function note(text){vrNote=text||'';vrNoteAt=performance.now()}
function message(e){const t=e?.message||e||'';$('message').textContent=t;$('message').hidden=!t;if(t)note(t)}
let replaced=false;
$('message').onclick=()=>{message('');if(guest&&replaced){replaced=false;connectGuest()}};
function range(el){el.style.setProperty('--pos',100*(el.value-el.min)/(el.max-el.min)+'%')}
for(const el of document.querySelectorAll('input[type=range]')){el.addEventListener('input',()=>range(el));range(el)}
let renderer;
try{renderer=new T.WebGLRenderer({canvas:$('view'),antialias:true,alpha:true})}
catch(e){$('task').textContent='WebGL 2 is unavailable. Enable graphics acceleration and restart your browser.';throw e}
renderer.xr.enabled=true;
renderer.xr.setReferenceSpaceType('local');
renderer.localClippingEnabled=true;
renderer.setPixelRatio(Math.min(devicePixelRatio,2));
const scene=new T.Scene(), camera=new T.PerspectiveCamera(36,1,.01,30);
const root=new T.Group(),clip=new T.Plane();
scene.add(root);
const ambient=new T.HemisphereLight(0xfff8ef,0x92aecf,1.13);
scene.add(ambient);
for(const [x,y,z,color,power] of [[-4,6,5,0xfff1d9,1.95],[3,2,-3,0xabddff,2.5],[3,-1,2,0xc7e5ff,.48]]){
 let light=new T.DirectionalLight(color,power);light.position.set(x,y,z);scene.add(light);
}
const material=new T.MeshStandardMaterial({color:0xffefda,vertexColors:true,roughness:.72,side:T.DoubleSide});
// See-through bone, so implants inside it (stems, screws, cups in the socket) stay visible.
let xray=false;
function setXray(on){xray=on;material.transparent=on;material.opacity=on?.38:1;material.depthWrite=!on;material.needsUpdate=true;dirty=true;
 const box=document.getElementById('xray');if(box)box.checked=on}
let mesh,box,scale=1,zoom=1,cut=false,direction=1,dirty=true,vrSize=1,modelFrame=-1,remote={};
const origin=new T.Vector3();
const q=new T.Quaternion(),vx=new T.Vector3(1,0,0),vy=new T.Vector3(0,1,0),Z=new T.Vector3(0,0,1);
function resize(){
 if(isVR||renderer.xr.isPresenting)return;
 const {clientWidth:w,clientHeight:h}=$('stage');
 renderer.setSize(w,h,false);
 camera.aspect=w/h;
 camera.updateProjectionMatrix();dirty=true;
}
new ResizeObserver(resize).observe($('stage'));
function orient(i){
 root.rotation.set(i===2?Math.PI/2:0,i===1?-Math.PI/2:0,0);
 for(const el of document.querySelectorAll('[data-angle]'))el.classList.toggle('active',+el.dataset.angle===i);
 dirty=true;
}
for(const el of document.querySelectorAll('[data-angle]'))el.onclick=()=>orient(+el.dataset.angle);
function rotate(dx,dy){
 root.quaternion.premultiply(q.setFromAxisAngle(vy,dx)).premultiply(q.setFromAxisAngle(vx,dy));
 document.querySelector('[data-angle].active')?.classList.remove('active');
 dirty=true;
}
function setCut(on){
 cut=on;$('cutbox').hidden=!on;$('cut').classList.toggle('active',on);
 material.clippingPlanes=on?[clip]:[];material.needsUpdate=true;dirty=true;
}
$('cut').onclick=()=>setCut(!cut);
$('axis').onchange=$('depth').oninput=()=>dirty=true;
$('flip').onclick=()=>{direction*=-1;dirty=true};
function updateCut(){
 if(!cut||!mesh)return;
 const a=$('axis').value;
 const v=new T.Vector3();v[a]=-direction;
 const p=new T.Vector3();p[a]=T.MathUtils.lerp(box.min[a],box.max[a],$('depth').value/100);
 root.updateMatrixWorld();
 clip.setFromNormalAndCoplanarPoint(v.applyQuaternion(root.quaternion),p.applyMatrix4(root.matrixWorld));
}
function reset(){
 orient(0);zoom=1;vrSize=1;setCut(false);direction=1;
 $('depth').value=50;range($('depth'));
 root.position.set(0,0,isVR?-.85:0);
 camera.position.set(0,0,isVR?0:2.35);camera.quaternion.identity();
}
reset();
function dispose(){
 if(mesh){root.remove(mesh);mesh.geometry.dispose();mesh=null}
 if(proxy){proxy.geometry.dispose();proxy=null}
 dirty=true;
}
function showMesh(buf,keep=false){
 dispose();
 const [nv,ni]=new Uint32Array(buf,0,2);
 const src=new Float32Array(buf,8,nv*7),idx=new Uint32Array(buf,8+nv*28,ni);
 const pos=new Float32Array(nv*3),norm=new Float32Array(nv*3),color=new Float32Array(nv*3);
 for(let i=0;i<nv;i++)for(let j=0;j<3;j++){
  pos[i*3+j]=src[i*7+j];norm[i*3+j]=src[i*7+3+j];color[i*3+j]=src[i*7+6]**1.5;
 }
 const geo=new T.BufferGeometry();
 for(const [name,a] of Object.entries({position:pos,normal:norm,color}))geo.setAttribute(name,new T.BufferAttribute(a,3));
 geo.setIndex(new T.BufferAttribute(idx,1));
 // Edits and rebuilds of the same model keep the original centre and scale so the model does not jump.
 if(!keep){geo.computeBoundingBox();geo.boundingBox.getCenter(origin)}
 geo.translate(-origin.x,-origin.y,-origin.z);geo.computeBoundingBox();geo.computeBoundingSphere();box=geo.boundingBox;
 const size=box.getSize(new T.Vector3());
 mesh=new T.Mesh(geo,material);root.add(mesh);
 if(!keep){scale=1/Math.max(size.x,size.y,size.z);reset()}
 return (ni/3).toLocaleString('en-US')+' triangles';
}
function compass(){
 const ctx=$('compass').getContext('2d');
 ctx.clearRect(0,0,240,240);
 ctx.font='bold 23px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
 const axes=[[1,0,0,'L','#ff9894'],[-1,0,0,'R','#ff9894'],[0,1,0,'S','#6be1c3'],[0,-1,0,'I','#6be1c3'],[0,0,1,'A','#90c5ff'],[0,0,-1,'P','#90c5ff']].map(([x,y,z,l,c])=>({p:new T.Vector3(x,y,z).applyQuaternion(root.quaternion),l,c})).sort((a,b)=>a.p.z-b.p.z);
 for(const {p,l,c} of axes){
  if(p.z<-.95)continue;
  ctx.globalAlpha=p.z<-.2?.4:1;ctx.strokeStyle=ctx.fillStyle=c;ctx.lineWidth=3;
  ctx.beginPath();ctx.moveTo(120,120);ctx.lineTo(120+p.x*59,120-p.y*59);ctx.stroke();
  if(p.z>.95){ctx.fillStyle='#1d3347';ctx.beginPath();ctx.arc(120,120,19,0,Math.PI*2);ctx.fill();ctx.fillStyle=c}
  ctx.fillText(l,120+p.x*80,120-p.y*80);
 }
}
function adjust(dx,dy,dz){
 if(mirrored){api('move',{dx,dy,zoom:dz}).catch(message);return}
 if(dx||dy)rotate(dx*.008,dy*.008);
 zoom=T.MathUtils.clamp(zoom*Math.exp(dz*.003),.25,5);dirty=true;
}
$('plus').onclick=()=>adjust(0,0,62);$('minus').onclick=()=>adjust(0,0,-62);
$('home').onclick=reset;
const raycaster=new T.Raycaster();
// ---------------------------------------------------------------- picking
// Shared by the Mac view and VR: hits on the visible (unclipped) surface, points in mesh millimetres.
// The Mac picks against the lighter Quest mesh (same frame, ~1 mm from the detailed surface):
// raycasting 3 M triangles in JavaScript takes ~200 ms, the proxy ~10 ms.
let proxy=null;
function hitInfo(ray){
 if(!mesh)return null;
 root.updateMatrixWorld();
 const target=proxy||mesh;
 if(proxy){proxy.matrix.copy(mesh.matrix);proxy.matrixWorld.copy(mesh.matrixWorld)}
 raycaster.ray.copy(ray);updateCut();
 const hit=raycaster.intersectObject(target).find(h=>!cut||clip.distanceToPoint(h.point)>=0);
 if(!hit)return null;
 const p=mesh.worldToLocal(hit.point.clone()),n=hit.face.normal.clone();
 const d=ray.direction.clone().transformDirection(mesh.matrixWorld.clone().invert());
 if(n.dot(d)>0)n.negate();
 return {p,n};
}
function hitModel(ray){return hitInfo(ray)?.p??null}
// Nearest surface vertex and its normal (hand tracking has no ray).
function surfaceNear(local){
 const g=mesh.geometry,pos=g.attributes.position.array,nor=g.attributes.normal.array;
 let best=Infinity,j=-1;
 for(let i=0;i<pos.length;i+=3){const dx=pos[i]-local.x,dy=pos[i+1]-local.y,dz=pos[i+2]-local.z,d=dx*dx+dy*dy+dz*dz;if(d<best){best=d;j=i}}
 return j<0?null:{p:new T.Vector3(pos[j],pos[j+1],pos[j+2]),n:new T.Vector3(nor[j],nor[j+1],nor[j+2]).normalize(),d:Math.sqrt(best)};
}
// Triangles of the model near a point, as a double-sided mesh for local ray casts (implant fitting).
function nearby(center,radius){
 const src=(proxy||mesh).geometry,pos=src.attributes.position.array,idx=src.index.array;
 const n=Math.min(src.drawRange.count,idx.length),r2=radius*radius,out=[];
 for(let t=0;t<n;t+=3){
  const a=idx[t]*3,b=idx[t+1]*3,c=idx[t+2]*3;
  const x=(pos[a]+pos[b]+pos[c])/3-center.x,y=(pos[a+1]+pos[b+1]+pos[c+1])/3-center.y,z=(pos[a+2]+pos[b+2]+pos[c+2])/3-center.z;
  if(x*x+y*y+z*z<=r2)out.push(idx[t],idx[t+1],idx[t+2]);
 }
 const g=new T.BufferGeometry();g.setAttribute('position',src.attributes.position);g.setIndex(out);
 g.boundingSphere=new T.Sphere(center.clone(),radius+1);
 return new T.Mesh(g,new T.MeshBasicMaterial({side:T.DoubleSide}));
}
async function loadProxy(token){
 try{
  const buf=await (await api('mesh',{lod:1},true)).arrayBuffer();
  if(key!==token||!mesh)return;
  const [nv,ni]=new Uint32Array(buf,0,2),src=new Float32Array(buf,8,nv*7);
  const pos=new Float32Array(nv*3);
  for(let i=0;i<nv;i++){pos[i*3]=src[i*7]-origin.x;pos[i*3+1]=src[i*7+1]-origin.y;pos[i*3+2]=src[i*7+2]-origin.z}
  const g=new T.BufferGeometry();g.setAttribute('position',new T.BufferAttribute(pos,3));
  g.setIndex(new T.BufferAttribute(new Uint32Array(buf,8+nv*28,ni),1));g.computeBoundingSphere();g.computeBoundingBox();
  proxy?.geometry.dispose();proxy=new T.Mesh(g);proxy.matrixAutoUpdate=false;
 }catch(e){proxy=null}
}
const toDisplay=local=>local.clone().add(origin).toArray().map(x=>+x.toFixed(2));
const toLocal=a=>new T.Vector3(...a).sub(origin);
// ---------------------------------------------------------------- editing
// Edits are queued on the Mac, so strokes sent while another edit is applied are never lost. Until the Mac
// reports a stroke as applied, it stays erased in the local preview.
let pendingErase=[];
function sendEdit(d,local){
 return api('edit',d).then(r=>{if(local)pendingErase.push({...local,n:r.edits,t:performance.now()});pollSoon();return r}).catch(message);
}
function partEdit(mode,local,tolerance){
 const d={op:mode,p:toDisplay(local)};
 if(tolerance)d.tolerance=tolerance;
 return sendEdit(d);
}
// Immediate local preview of the eraser: drop triangles whose centre lies inside the brush.
function eraseLocal(points,r){
 if(!mesh||!points.length)return;
 const g=mesh.geometry,pos=g.attributes.position.array,idx=g.index.array,r2=r*r;
 const n=Math.min(g.drawRange.count,idx.length);let w=0;
 for(let t=0;t<n;t+=3){
  const a=idx[t]*3,b=idx[t+1]*3,c=idx[t+2]*3;
  const x=(pos[a]+pos[b]+pos[c])/3,y=(pos[a+1]+pos[b+1]+pos[c+1])/3,z=(pos[a+2]+pos[b+2]+pos[c+2])/3;
  let hit=false;
  for(const p of points){const dx=x-p.x,dy=y-p.y,dz=z-p.z;if(dx*dx+dy*dy+dz*dz<=r2){hit=true;break}}
  if(!hit){if(w!==t){idx[w]=idx[t];idx[w+1]=idx[t+1];idx[w+2]=idx[t+2]}w+=3}
 }
 if(w!==n){g.setDrawRange(0,w);g.index.needsUpdate=true;dirty=true}
}
// A painted stroke: the eraser removes surface, the area tool measures it.
class Stroke{
 constructor(r,kind='erase'){this.r=r;this.kind=kind;this.pts=[]}
 add(local){
  const last=this.pts[this.pts.length-1];
  if(last&&last.distanceTo(local)<this.r/3)return;
  this.pts.push(local.clone());
  if(this.kind==='erase'){eraseLocal([local],this.r);if(this.pts.length>=580)this.flush()}
  else{addPending(local,this.r);if(this.pts.length>=590)this.flush()}
 }
 flush(){
  if(!this.pts.length)return;
  const local=this.pts,pts=local.map(toDisplay);this.pts=[];
  if(this.kind==='erase')sendEdit({op:'erase',r:this.r,pts},{pts:local,r:this.r});
  else{clearPending();sendMeasure('area',pts,this.r)}
 }
}
const brushMesh=new T.Mesh(new T.SphereGeometry(1,24,16),new T.MeshBasicMaterial({color:0x61e1c6,transparent:true,opacity:.28,depthWrite:false}));
brushMesh.visible=false;brushMesh.renderOrder=2;root.add(brushMesh);
function showBrush(local,r){brushMesh.visible=!!local;if(local){brushMesh.position.copy(local);brushMesh.scale.setScalar(r)}dirty=true}
// ---------------------------------------------------------------- measurements
const MCOLOR={distance:'#ffd166',path:'#61e1c6',angle:'#ff9e7a',lines:'#ff9e7a',area:'#7ab8ff',part:'#c49bff',hu:'#ffffff'};
const MNAME={distance:'Distance',path:'Surface path',angle:'Angle',lines:'Line angle',area:'Area',part:'Part size',hu:'HU probe'};
const MPOINTS={distance:2,path:2,angle:3,lines:4,part:1,hu:1};
let measures=[],mrev=-1,implants=[],irev=-1,implantSeq=0,implantWrites=0;   // local implant changes / requests in flight
const marks=new T.Group(),pendingGroup=new T.Group();root.add(marks,pendingGroup);
const dot=new T.SphereGeometry(1,12,8);
const sized=[];          // objects kept at a constant on-screen / in-headset size: [object, kind]
function label(text,color){
 const cv=document.createElement('canvas'),c=cv.getContext('2d'),f=44;
 c.font='600 '+f+'px -apple-system,sans-serif';const w=Math.min(1600,Math.ceil(c.measureText(text).width)+40);
 cv.width=w;cv.height=f+28;
 c.fillStyle='#0d1219e6';c.beginPath();c.roundRect(0,0,w,f+28,18);c.fill();
 c.fillStyle=color;c.font='600 '+f+'px -apple-system,sans-serif';c.textBaseline='middle';c.fillText(text,20,(f+28)/2+2);
 const tex=new T.CanvasTexture(cv);tex.colorSpace=T.SRGBColorSpace;
 const s=new T.Sprite(new T.SpriteMaterial({map:tex,depthTest:false,transparent:true}));
 s.center.set(.5,-.35);s.renderOrder=12;s.userData.aspect=w/(f+28);return s;
}
function line(points,color){
 const l=new T.Line(new T.BufferGeometry().setFromPoints(points),new T.LineBasicMaterial({color,depthTest:false,transparent:true,opacity:.95}));
 l.renderOrder=11;l.frustumCulled=false;return l;
}
function marker(p,color,group,big=1){
 const m=new T.Mesh(dot,new T.MeshBasicMaterial({color,depthTest:false,transparent:true}));
 m.position.copy(p);m.renderOrder=11;m.userData.big=big;group.add(m);sized.push(m);return m;
}
function clearGroup(g){
 // Area overlays share the model's vertex buffer: disposing their geometry would drop it from the GPU.
 for(const o of [...g.children]){g.remove(o);if(o.geometry&&o.geometry!==dot&&!o.userData.shared)o.geometry.dispose();o.material?.map?.dispose();o.material?.dispose?.()}
 for(let i=sized.length-1;i>=0;i--)if(!sized[i].parent)sized.splice(i,1);
}
// Painted area highlight built from this device's own mesh.
function areaOverlay(pts,r,color){
 const g=mesh.geometry,pos=g.attributes.position.array,idx=g.index.array,r2=r*r,out=[];
 const n=Math.min(g.drawRange.count,idx.length),lo=new T.Vector3(Infinity,Infinity,Infinity),hi=lo.clone().negate();
 for(const p of pts){lo.min(p);hi.max(p)}lo.subScalar(r);hi.addScalar(r);
 for(let t=0;t<n;t+=3){
  const a=idx[t]*3,b=idx[t+1]*3,c=idx[t+2]*3,x=(pos[a]+pos[b]+pos[c])/3,y=(pos[a+1]+pos[b+1]+pos[c+1])/3,z=(pos[a+2]+pos[b+2]+pos[c+2])/3;
  if(x<lo.x||y<lo.y||z<lo.z||x>hi.x||y>hi.y||z>hi.z)continue;
  for(const p of pts){const dx=x-p.x,dy=y-p.y,dz=z-p.z;if(dx*dx+dy*dy+dz*dz<=r2){out.push(idx[t],idx[t+1],idx[t+2]);break}}
 }
 const og=new T.BufferGeometry();og.setAttribute('position',g.attributes.position);og.setIndex(out);
 const m=new T.Mesh(og,new T.MeshBasicMaterial({color,transparent:true,opacity:.45,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2}));
 m.renderOrder=3;m.userData.shared=true;return m;
}
function drawMeasures(){
 clearGroup(marks);
 if(!mesh)return;
 for(const m of measures){
  const color=MCOLOR[m.kind]||'#fff',P=m.pts.map(toLocal);
  let anchor=P[P.length-1];
  if(m.kind==='area'){marks.add(areaOverlay(P,m.r,color));anchor=P[Math.floor(P.length/2)]}
  else for(const p of P)marker(p,color,marks);
  if(m.kind==='distance'){marks.add(line(P,color));anchor=P[0].clone().lerp(P[1],.5)}
  if(m.kind==='path'){marks.add(line(m.path.map(toLocal),color));anchor=toLocal(m.path[Math.floor(m.path.length/2)])}
  if(m.kind==='angle'){marks.add(line(P,color));anchor=P[1]}
  if(m.kind==='lines'){marks.add(line(P.slice(0,2),color),line(P.slice(2),color));anchor=P[1].clone().lerp(P[2],.5)}
  const v=m.value??0,text={path:'≈ '+v.toFixed(1)+' mm',angle:v.toFixed(1)+'°',lines:v.toFixed(1)+'°',area:m.text.split(' (')[0],
   part:v.toFixed(2)+' cm³',hu:Math.round(v)+' HU'}[m.kind]||m.text;          // short in 3D; full text in the lists
  const s=label(text,color);s.position.copy(anchor);marks.add(s);sized.push(s);
 }
 dirty=true;
}
let pendingKind=null,pendingPts=[];
function addPending(p,r){pendingPts.push(p.clone());marker(p,'#61e1c6',pendingGroup,r?.5:1.4);dirty=true}
function clearPending(){pendingPts=[];clearGroup(pendingGroup);dirty=true}
function sendMeasure(kind,pts,r){
 const d={action:'add',kind,pts};if(r)d.r=r;
 note('Measuring…');
 return api('measure',d).then(pollSoon).catch(message);
}
// Point tools collect their points, then ask the Mac to measure on the detailed mesh.
function measurePoint(kind,local){
 if(pendingKind!==kind){clearPending();pendingKind=kind}
 addPending(local);
 if(pendingPts.length>=MPOINTS[kind]){sendMeasure(kind,pendingPts.map(toDisplay));clearPending()}
 else note(MNAME[kind]+': point '+(pendingPts.length+1)+' of '+MPOINTS[kind]);
}
// Labels and markers keep a constant apparent size whatever the model scale.
function sizeMarks(){
 const s=root.scale.x||1,h=isVR?.016:.04*(camera.position.z/2.35),r=isVR?.0025:.0055;
 for(const o of sized){
  if(o.isSprite)o.scale.set(h*o.userData.aspect/s,h/s,1);
  else o.scale.setScalar(r*(o.userData.big||1)/s);
 }
}
// ---------------------------------------------------------------- implants
const implantGroup=new T.Group();root.add(implantGroup);
const implantObjs=new Map(),customGeo=new Map();let selected=null;
const newId=()=>Math.random().toString(36).slice(2,10);
const byId=id=>implants.find(x=>x.id===id);
function implantMatrix(it){return new T.Matrix4().compose(toLocal(it.pos),new T.Quaternion(...it.quat),new T.Vector3(1,1,1))}
async function customGeometry(name){
 if(customGeo.has(name))return customGeo.get(name);
 customGeo.set(name,null);
 try{
  const buf=await (await api('implant-mesh',{name},true)).arrayBuffer();
  const [nv]=new Uint32Array(buf,0,2),src=new Float32Array(buf,8,nv*7),pos=new Float32Array(nv*3),nor=new Float32Array(nv*3);
  for(let i=0;i<nv;i++)for(let j=0;j<3;j++){pos[i*3+j]=src[i*7+j];nor[i*3+j]=src[i*7+3+j]}
  const g=new T.BufferGeometry();g.setAttribute('position',new T.BufferAttribute(pos,3));g.setAttribute('normal',new T.BufferAttribute(nor,3));
  g.computeBoundingSphere();customGeo.set(name,g);drawImplants();
 }catch(e){message(e)}
 return null;
}
function disposeImplant(o){
 o.traverse(c=>{if(c.geometry&&!customGeo.has(o.userData.spec))c.geometry.dispose();if(c.material&&!c.material.userData.keep)c.material.dispose()});
}
function drawImplants(){
 const want=new Set(implants.map(x=>x.id));
 for(const [id,o] of implantObjs)if(!want.has(id)){implantGroup.remove(o);disposeImplant(o);implantObjs.delete(id)}
 for(const it of implants){
  const keyStr=JSON.stringify([it.spec,it.holes,it.length,it.contour,it.type,it.size,it.head,it.offset,it.headOffset]);
  let o=implantObjs.get(it.id);
  if(!o||o.userData.key!==keyStr||(it.type==='custom'&&!o.children.length&&customGeo.get(it.spec))){
   if(o){implantGroup.remove(o);disposeImplant(o)}
   const geo=it.type==='custom'?customGeo.get(it.spec)??(customGeometry(it.spec),null):null;
   o=IM.implantObject(it,geo);o.userData.key=keyStr;o.userData.spec=it.spec;implantGroup.add(o);implantObjs.set(it.id,o);
  }
  if(!grabbedIds.has(it.id)){o.position.copy(toLocal(it.pos));o.quaternion.set(...it.quat)}
  const on=it.id===selected||(selected&&it.parent===selected);
  o.traverse(c=>{if(c.material?.emissive)c.material.emissive.setHex(on?0x1f4a40:0)});
 }
 dirty=true;
}
// Implant changes are shown at once and sent to the Mac. A status reply that was requested before the change, or that
// arrives while a change is still being sent, would carry the old list: it is ignored and the next poll fetches it again.
function implantRequest(d){implantSeq++;implantWrites++;return api('implant',d).finally(()=>{implantWrites--;implantSeq++}).then(pollSoon).catch(message)}
function sendImplants(items){
 for(const it of items){const i=implants.findIndex(x=>x.id===it.id);if(i<0)implants.push(it);else implants[i]=it}
 drawImplants();showSelection();
 return implantRequest({action:'set',items});
}
function deleteImplants(ids){
 implants=implants.filter(x=>!ids.includes(x.id)&&!ids.includes(x.parent));
 if(ids.includes(selected))selected=null;
 drawImplants();showSelection();
 return implantRequest({action:'delete',ids});
}
// Main direction of the bone near a point (largest spread of nearby surface): plates run along it.
function principal(p,radius=30){
 const pos=mesh.geometry.attributes.position.array,r2=radius*radius,pts=[];
 const step=Math.max(1,Math.floor(pos.length/3/80000))*3;
 for(let i=0;i<pos.length;i+=step){const dx=pos[i]-p.x,dy=pos[i+1]-p.y,dz=pos[i+2]-p.z;if(dx*dx+dy*dy+dz*dz<r2)pts.push(dx,dy,dz)}
 const n=pts.length/3;if(n<10)return new T.Vector3(0,1,0);
 const m=[0,0,0];for(let i=0;i<pts.length;i+=3){m[0]+=pts[i];m[1]+=pts[i+1];m[2]+=pts[i+2]}
 m[0]/=n;m[1]/=n;m[2]/=n;
 const C=[0,0,0,0,0,0,0,0,0];
 for(let i=0;i<pts.length;i+=3){const a=[pts[i]-m[0],pts[i+1]-m[1],pts[i+2]-m[2]];for(let r=0;r<3;r++)for(let c=0;c<3;c++)C[r*3+c]+=a[r]*a[c]}
 let v=new T.Vector3(.3,1,.2);
 for(let k=0;k<40;k++){v.set(C[0]*v.x+C[1]*v.y+C[2]*v.z,C[3]*v.x+C[4]*v.y+C[5]*v.z,C[6]*v.x+C[7]*v.y+C[8]*v.z).normalize()}
 return v;
}
function frameAt(p,n){
 const z=n.clone().normalize(),x=principal(p);
 x.addScaledVector(z,-x.dot(z));
 if(x.lengthSq()<1e-4){x.set(0,1,0).addScaledVector(z,-z.y);if(x.lengthSq()<1e-4)x.set(1,0,0).addScaledVector(z,-z.x)}
 x.normalize();
 return new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(x,z.clone().cross(x),z));
}
const plateTop=p=>p.thick+(p.curve?p.width*p.width/(8*p.curve):0);
// Bend the plate to follow the bone beneath it: cast rays down through each 2 mm station.
function fitPlate(it){
 const p=IM.PLATES[it.spec],L=IM.plateLength(it.spec,it.holes),N=Math.round(L/IM.STATION)+1;
 const M=implantMatrix(it),q=new T.Quaternion(...it.quat),down=Z.clone().applyQuaternion(q).negate();
 const sub=nearby(toLocal(it.pos),L/2+50),c=new Array(N).fill(NaN);
 const order=[];const mid=Math.floor(N/2);for(let k=0;k<N;k++)order.push(mid+(k%2?1:-1)*Math.ceil(k/2));
 let ref=0;
 for(const k of order){
  if(k<0||k>=N)continue;
  const x=Math.min(L/2,-L/2+k*IM.STATION);let best=null;
  for(const y of [-p.width*.4,0,p.width*.4]){
   raycaster.ray.set(new T.Vector3(x,y,40).applyMatrix4(M),down);
   let z=null;
   for(const h of raycaster.intersectObject(sub)){if(h.face.normal.dot(down)<0){const v=40-h.distance;if(z===null||Math.abs(v-ref)<Math.abs(z-ref))z=v}}
   if(z!==null)best=best===null?z:Math.max(best,z);
  }
  if(best!==null&&Math.abs(best)<=40){c[k]=best;ref=best}
 }
 sub.geometry.dispose();
 if(c.every(Number.isNaN))return false;
 for(let k=0;k<N;k++)if(Number.isNaN(c[k])){let a=k,b=k;while(a>=0&&Number.isNaN(c[a]))a--;while(b<N&&Number.isNaN(c[b]))b++;c[k]=a<0?c[b]:b>=N?c[a]:c[a]+(c[b]-c[a])*(k-a)/(b-a)}
 for(let pass=0;pass<2;pass++){const o=c.slice();for(let k=1;k<N-1;k++)c[k]=(o[k-1]+2*o[k]+o[k+1])/4}
 it.contour=c.map(v=>+v.toFixed(2));
 return true;
}
// Bicortical length along the screw axis: from the head top to where the ray leaves the far cortex
// (marrow gaps under 25 mm are crossed), plus 1.5 mm, rounded up to the next standard length.
function autoLength(it){
 const head=toLocal(it.pos),dir=Z.clone().applyQuaternion(new T.Quaternion(...it.quat)).negate();
 const sub=nearby(head,140);
 raycaster.ray.set(head.clone().addScaledVector(dir,-2),dir);
 const hits=raycaster.intersectObject(sub).map(h=>({t:h.distance-2,enter:h.face.normal.dot(dir)<0}));
 sub.geometry.dispose();
 let started=false,last=null;
 for(let i=0;i<hits.length;i++){
  const h=hits[i];
  if(!started){started=true;if(h.enter)continue}
  if(!h.enter){last=h.t;const next=hits.slice(i+1).find(x=>x.enter);if(!next||next.t-h.t>25)break}
 }
 if(last===null)return false;
 it.length=IM.nearestLength(it.spec,last+1.5);it.auto=true;return true;
}
function screwForHole(plate,i,prev){
 const p=IM.PLATES[plate.spec],L=IM.plateLength(plate.spec,plate.holes),x=IM.holeX(plate.spec,plate.holes,i);
 const pq=new T.Quaternion(...plate.quat),M=implantMatrix(plate);
 const nLocal=IM.plateNormal(plate.contour,L,x),normal=nLocal.clone().applyQuaternion(pq);
 const top=new T.Vector3(x,0,IM.contourAt(plate.contour,L,x)+plateTop(p)).applyMatrix4(M);
 const spec=prev?.spec||p.screw,s=IM.SCREWS[spec];
 const qq=pq.clone().premultiply(new T.Quaternion().setFromUnitVectors(Z.clone().applyQuaternion(pq),normal));
 const it={id:prev?.id||newId(),type:'screw',spec,length:prev?.length||s.def,pos:toDisplay(top.addScaledVector(normal,s.headH*.35)),
  quat:qq.toArray(),parent:plate.id,hole:i,auto:prev?.auto??true};
 if(it.auto)autoLength(it);
 return it;
}
// After a plate moved, changed holes or was bent, its screws follow (and are re-measured).
function withScrews(plate){
 const kids=implants.filter(x=>x.parent===plate.id);
 const gone=kids.filter(k=>k.hole>=plate.holes).map(k=>k.id);
 if(gone.length){implants=implants.filter(x=>!gone.includes(x.id));implantRequest({action:'delete',ids:gone})}
 return [plate,...kids.filter(k=>k.hole<plate.holes).map(k=>screwForHole(plate,k.hole,k))];
}
function placePlate(local,n,spec,holes){
 const it={id:newId(),type:'plate',spec,holes,pos:toDisplay(local),quat:frameAt(local,n).toArray()};
 if(!fitPlate(it))it.contour=[];
 selected=it.id;sendImplants([it]);note(IM.describe(it)+' placed');
}
function placeScrew(local,n,spec,length){
 const s=IM.SCREWS[spec],it={id:newId(),type:'screw',spec,length,auto:false,
  pos:toDisplay(local.clone().addScaledVector(n,s.headH)),quat:new T.Quaternion().setFromUnitVectors(Z,n).toArray()};
 if(autoLength(it))note('Screw length measured: '+it.length+' mm');
 selected=it.id;sendImplants([it]);
}
function placeCustom(local,n,name){
 const it={id:newId(),type:'custom',spec:name,pos:toDisplay(local),quat:frameAt(local,n).toArray()};
 selected=it.id;sendImplants([it]);
}
// ---------------------------------------------------------------- hip arthroplasty templating
// Vertices of the bone within a radius of a local point, as a flat array (subsampled on very large models).
function gather(c,radius,max=12000){
 const pos=mesh.geometry.attributes.position.array,r2=radius*radius,out=[];
 for(let i=0;i<pos.length;i+=3){const dx=pos[i]-c.x,dy=pos[i+1]-c.y,dz=pos[i+2]-c.z;if(dx*dx+dy*dy+dz*dz<r2)out.push(pos[i],pos[i+1],pos[i+2])}
 if(out.length/3<=max)return out;
 const step=Math.ceil(out.length/3/max),s=[];for(let i=0;i<out.length;i+=3*step)s.push(out[i],out[i+1],out[i+2]);return s;
}
// Vertex neighbours of the bone mesh (compressed rows), built once per mesh, for walking along its surface.
const adjacency=new WeakMap();
function neighbours(g){
 if(adjacency.has(g))return adjacency.get(g);
 const I=g.index.array,n=g.attributes.position.count,deg=new Uint32Array(n+1);
 for(let t=0;t<I.length;t++)deg[I[t]+1]+=2;
 for(let i=0;i<n;i++)deg[i+1]+=deg[i];
 const fillAt=deg.slice(0,n),list=new Uint32Array(deg[n]);
 for(let t=0;t<I.length;t+=3)for(let k=0;k<3;k++){const a=I[t+k];list[fillAt[a]++]=I[t+(k+1)%3];list[fillAt[a]++]=I[t+(k+2)%3]}
 const out={start:deg,list};adjacency.set(g,out);return out;
}
// Points reachable from a vertex along the connected surface, within a distance, that pass a test.
function reach(from,maxDist,test){
 const g=mesh.geometry,P=g.attributes.position,N=g.attributes.normal,{start,list}=neighbours(g);
 const seen=new Uint8Array(P.count),queue=[from],out=[],v=new T.Vector3(),n=new T.Vector3(),o=new T.Vector3().fromBufferAttribute(P,from),m2=maxDist*maxDist;
 seen[from]=1;
 for(let h=0;h<queue.length;h++){
  const i=queue[h];v.fromBufferAttribute(P,i);out.push(v.x,v.y,v.z);
  for(let k=start[i];k<start[i+1];k++){const j=list[k];if(seen[j])continue;seen[j]=1;
   v.fromBufferAttribute(P,j);if(v.distanceToSquared(o)>m2)continue;n.fromBufferAttribute(N,j);if(test(v,n))queue.push(j)}
 }
 return out;
}
// Round joint surface near a picked point (acetabular socket or femoral head). The fit only uses the surface that is
// connected to the picked point and faces the same way, so concentric layers nearby (inner cortex, the socket wall
// across the joint space, the pelvic cortex behind it) do not pull it. `toward` points from the surface to the viewer
// or hand: a socket has its centre on that side, a femoral head inside the bone.
function jointSphere(local,toward){
 const P=mesh.geometry.attributes.position,N=mesh.geometry.attributes.normal,v=new T.Vector3();
 let bi=0,bd=Infinity;for(let i=0;i<P.count;i++){const d=v.fromBufferAttribute(P,i).distanceToSquared(local);if(d<bd){bd=d;bi=i}}
 const n0=new T.Vector3().fromBufferAttribute(N,bi).normalize(),p0=new T.Vector3().fromBufferAttribute(P,bi);
 let fit=IM.fitSphere(reach(bi,18,(p,m)=>m.dot(n0)>.5*m.length()));
 for(let k=0;k<6&&fit;k++){
  const c=new T.Vector3(...fit.c);if(!(fit.r>8&&fit.r<45)||c.distanceTo(p0)>fit.r+8)return null;
  const r=c.distanceTo(p0),s0=Math.sign(n0.dot(p0.clone().sub(c)))||1,band=Math.max(1.5,r*.08);
  const pts=reach(bi,1.5*r,(p,m)=>{const rad=p.clone().sub(c),d=rad.length();return Math.abs(d-r)<band&&s0*m.dot(rad)>.7*m.length()*d});
  if(pts.length<60)return null;
  fit=IM.fitSphere(pts);
 }
 if(!fit||!(fit.r>8&&fit.r<40)||fit.rms>fit.r*.1)return null;
 const c=new T.Vector3(...fit.c);
 return {c,r:fit.r,socket:c.clone().sub(local).dot(toward)>0};
}
// Side of the body for a point: socket opening or head direction when clear, else which half of the model it is in.
function sideAt(local,hint){return Math.abs(hint?.x||0)>.35?(hint.x>0?'L':'R'):(local.x>=0?'L':'R')}
function cupPlace(local,toward){
 const f=jointSphere(local,toward);let c,size,how;
 if(f&&f.socket){c=f.c;size=IM.evenUp(2*f.r);how='fitted to the socket'}
 else if(f){c=f.c;size=IM.evenUp(2*f.r+6);how='sized from the femoral head (about 6 mm over its diameter); check it against the socket'}
 else{c=local.clone();size=52;how='no round socket found here: placed at the point'}
 const open=f?(f.socket?f.c.clone().sub(local):local.clone().sub(f.c)).normalize():toward.clone().normalize();
 const side=sideAt(c,open),incl=+$('cupIncl').value||40,antev=+$('cupAntev').value||15;
 const it={id:newId(),type:'cup',spec:'cup',size,head:IM.headForCup(size),incl,antev,side,pos:toDisplay(c),quat:IM.cupQuat(incl,antev,side).toArray()};
 if(f)it.native=toDisplay(f.c),it.nativeD=+(2*f.r).toFixed(1);
 selected=it.id;sendImplants([it]);note('Cup '+size+' mm, '+how);
 return it;
}
// Cross-section of the bone surface by the plane through p normal to d, within a radius: 2-D points (u,v) on the
// cut contours (triangle edges crossing the plane), independent of how coarsely the mesh was simplified.
function section(p,d,radius){
 const P=mesh.geometry.attributes.position.array,I=mesh.geometry.index.array,u=new T.Vector3(1,0,0);if(Math.abs(d.x)>.9)u.set(0,1,0);
 u.addScaledVector(d,-u.dot(d)).normalize();const w=d.clone().cross(u),out=[],r2=radius*radius,h=[0,0,0],q=[[0,0,0],[0,0,0],[0,0,0]];
 for(let t=0;t<I.length;t+=3){
  let near=false;
  for(let k=0;k<3;k++){const j=I[t+k]*3,x=P[j]-p.x,y=P[j+1]-p.y,z=P[j+2]-p.z;q[k][0]=x;q[k][1]=y;q[k][2]=z;h[k]=x*d.x+y*d.y+z*d.z;if(x*x+y*y+z*z<r2)near=true}
  if(!near)continue;
  for(let k=0;k<3;k++){const a=h[k],b=h[(k+1)%3];if((a<0)!==(b<0)){const f=a/(a-b),A=q[k],B=q[(k+1)%3];
   const x=A[0]+(B[0]-A[0])*f,y=A[1]+(B[1]-A[1])*f,z=A[2]+(B[2]-A[2])*f;out.push(x*u.x+y*u.y+z*u.z,x*w.x+y*w.y+z*w.z)}}
 }
 return {pts:out,u,w};
}
// Canal centre and inner diameter at a level of the shaft, from a circle fit to the cross-section.
function canalAt(p,d){
 const {pts,u,w}=section(p,d,30),f=IM.fitCircle(pts);if(!f||f.r>35)return null;
 const r=[];for(let i=0;i<pts.length;i+=2)r.push(Math.hypot(pts[i]-f.c[0],pts[i+1]-f.c[1]));r.sort((a,b)=>a-b);
 const outer=r[Math.floor(r.length*.9)],inner=r.filter(x=>x<outer*.8);
 const D=inner.length>8?2*inner[Math.floor(inner.length/2)]:Math.max(8,2*outer-10);
 return {c:p.clone().addScaledVector(u,f.c[0]).addScaledVector(w,f.c[1]),D,outer};
}
// Stem from two picks: the femoral head (native centre of rotation) and the shaft below the lesser trochanter.
function stemPlace(head,shaft,spec){
 // Shaft axis: start from the main direction of the bone there, then through the canal centres 20 mm above and below.
 let d=principal(shaft,45);if(head.c.clone().sub(shaft).dot(d)<0)d.negate();
 let mid=canalAt(shaft,d);
 for(let k=0;k<3&&mid;k++){
  const a=canalAt(mid.c.clone().addScaledVector(d,-20),d),b=canalAt(mid.c.clone().addScaledVector(d,20),d);
  if(!a||!b)break;const e=b.c.clone().sub(a.c).normalize();if(e.dot(d)<.7)break;d=e;mid=canalAt(mid.c,d);
 }
 const canal=mid;if(!canal)return message('Could not find the femoral canal there. Point at the shaft below the lesser trochanter.');
 const C=canal.c,foot=C.clone().addScaledVector(d,head.c.clone().sub(C).dot(d)),x=head.c.clone().sub(foot);
 const native=x.length();if(native<15||native>80)return message('The head and shaft picks do not look like one femur. Pick the femoral head first, then the shaft.');
 x.normalize();
 const level=C.clone().sub(foot).dot(d),S=IM.STEMS[spec];let size=1;
 for(let s=S.sizes;s>=1;s--)if(IM.stemWidth(spec,s,level)<=canal.D+1){size=s;break}
 const off=o=>IM.stemDims(spec,size,o).off,offset=Math.abs(off('high')-native)<Math.abs(off('std')-native)?'high':'std';
 const q=new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(x,d.clone().cross(x),d));
 const it={id:newId(),type:'stem',spec,size,offset,headOffset:0,head:head.socket?IM.headForCup(IM.evenUp(2*head.r)):Math.min(40,IM.HEADS.reduce((p,h)=>Math.abs(h-2*head.r)<Math.abs(p-2*head.r)?h:p,32)),
  version:0,side:sideAt(foot,x),pos:toDisplay(foot),quat:q.toArray(),native:toDisplay(head.c),nativeD:+(2*head.r).toFixed(1),
  canal:+canal.D.toFixed(1),ref:toDisplay(C)};
 if(it.head>36)it.head=36;
 selected=it.id;sendImplants([it]);note(IM.describe(it)+' · canal '+canal.D.toFixed(0)+' mm · '+hipReport(it));
 return it;
}
let stemHead=null;          // first pick of a stem placement
function stemPick(local,toward,spec){
 if(!stemHead){
  const f=jointSphere(local,toward);
  if(!f)return message('No round femoral head found there. Point at the femoral head (or the centre of the socket).'),false;
  stemHead=f;marker(f.c,'#61e1c6',pendingGroup,2);dirty=true;
  note('Head '+(2*f.r).toFixed(0)+' mm found. Now point at the femoral shaft below the lesser trochanter.');
  return false;
 }
 const h=stemHead;stemHead=null;clearGroup(pendingGroup);stemPlace(h,local,spec);return true;
}
// Head centre of a stem in local coordinates, and changes against the native head.
function cupFromAxis(c){
 const a=Z.clone().applyQuaternion(new T.Quaternion(...c.quat));
 c.side=a.x>=0?'L':'R';c.antev=Math.round(Math.asin(T.MathUtils.clamp(a.z,-1,1))*180/Math.PI);
 c.incl=Math.round(Math.atan2(Math.abs(a.x),-a.y)*180/Math.PI);c.quat=IM.cupQuat(c.incl,c.antev,c.side).toArray();
}
function stemHeadLocal(it){return IM.headCentre(it).applyQuaternion(new T.Quaternion(...it.quat)).add(toLocal(it.pos))}
function hipReport(it){
 const out=[],q=new T.Quaternion(...it.quat),pos=toLocal(it.pos);
 if(it.type==='stem'){
  const H=stemHeadLocal(it),d=Z.clone().applyQuaternion(q);
  if(it.native){
   const N=toLocal(it.native),flat=P=>{const v=P.clone().sub(pos);return v.addScaledVector(d,-v.dot(d)).length()};
   const leg=H.clone().sub(N).dot(d),off=flat(H)-flat(N);
   out.push('leg '+(leg>=0?'+':'')+leg.toFixed(1)+' mm','offset '+(off>=0?'+':'')+off.toFixed(1)+' mm');
  }
  if(it.version)out.push('version '+(it.version>0?'+':'')+it.version+'°');
  const cup=implants.filter(x=>x.type==='cup').map(x=>[x,toLocal(x.pos).distanceTo(H)]).sort((a,b)=>a[1]-b[1])[0];
  if(cup&&cup[1]<60)out.push('head to cup centre '+cup[1].toFixed(1)+' mm');
 }else if(it.type==='cup'&&it.nativeD)out.push('round surface '+it.nativeD.toFixed(0)+' mm');
 return out.join(' · ');
}
// Cup and stem adjustments shared by the Mac panel and the VR palette. Returns true when handled.
function hipAction(act,cur){
 const q0=new T.Quaternion(...cur.quat),ax=Z.clone().applyQuaternion(q0);
 const move=mm=>{cur.pos=toDisplay(toLocal(cur.pos).addScaledVector(ax,mm))};
 if(cur.type==='cup'){
  const re=()=>{cur.quat=IM.cupQuat(cur.incl,cur.antev,cur.side).toArray()};
  if(act==='incl-'||act==='incl+'){cur.incl=T.MathUtils.clamp(cur.incl+(act==='incl+'?5:-5),0,80);re()}
  else if(act==='antev-'||act==='antev+'){cur.antev=T.MathUtils.clamp(cur.antev+(act==='antev+'?5:-5),-30,60);re()}
  else if(act==='size-'||act==='size+'){cur.size=T.MathUtils.clamp(cur.size+(act==='size+'?2:-2),IM.CUP_SIZES[0],IM.CUP_SIZES.at(-1));if(cur.head>cur.size-12)cur.head=IM.headForCup(cur.size)}
  else if(act==='head'){const ok=IM.HEADS.filter(h=>h<=cur.size-12);cur.head=ok[(ok.indexOf(cur.head)+1)%ok.length]||28}
  else if(act==='z-'||act==='z+')move(act==='z+'?1:-1);        // along the cup axis: out of / into the socket
  else if(act==='side'){cur.side=cur.side==='L'?'R':'L';re()}
  else if(act==='fit'){
   const f=jointSphere(toLocal(cur.pos).addScaledVector(ax,-cur.size/2),ax);
   if(!f)return message('No round socket found around the cup.'),true;
   cur.pos=toDisplay(f.c);if(f.socket)cur.size=IM.evenUp(2*f.r);note('Cup re-centred on the round surface');
  }else return false;
  sendImplants([cur]);return true;
 }
 if(cur.type==='stem'){
  const n=IM.STEMS[cur.spec].sizes;
  if(act==='size-'||act==='size+')cur.size=T.MathUtils.clamp(cur.size+(act==='size+'?1:-1),1,n);
  else if(act==='z-'||act==='z+')move(act==='z+'?1:-1);        // raise / sink along the canal
  else if(act==='offset')cur.offset=cur.offset==='high'?'std':'high';
  else if(act==='neck')cur.headOffset=IM.HEAD_OFFSETS[(IM.HEAD_OFFSETS.indexOf(cur.headOffset)+1)%IM.HEAD_OFFSETS.length];
  else if(act==='head')cur.head=IM.HEADS[(IM.HEADS.indexOf(cur.head)+1)%IM.HEADS.length];
  else if(act==='type'){const k=Object.keys(IM.STEMS);cur.spec=k[(k.indexOf(cur.spec)+1)%k.length];cur.size=Math.min(cur.size,IM.STEMS[cur.spec].sizes)}
  else if(act==='ver-'||act==='ver+'){
   // Anteversion turns the neck towards anterior (+Z in the display frame), whichever the side.
   const y=new T.Vector3(0,1,0).applyQuaternion(q0),sgn=(y.z>=0?1:-1)*(act==='ver+'?1:-1);
   cur.quat=new T.Quaternion().setFromAxisAngle(ax,sgn*5*Math.PI/180).multiply(q0).toArray();cur.version=(cur.version||0)+(act==='ver+'?5:-5);
  }else if(act==='auto'){
   if(!cur.canal||!cur.ref)return message('Place the stem again to size it to the canal.'),true;
   const level=toLocal(cur.ref).sub(toLocal(cur.pos)).dot(ax);let s=1;
   for(let k=n;k>=1;k--)if(IM.stemWidth(cur.spec,k,level)<=cur.canal+1){s=k;break}
   cur.size=s;note('Largest size that fits the '+cur.canal.toFixed(0)+' mm canal: '+s);
  }else if(act==='rot-'||act==='rot+')return hipAction(act==='rot+'?'ver+':'ver-',cur);
  else return false;
  sendImplants([cur]);return true;
 }
 return false;
}
// Selected-implant actions shared by the Mac panel and the VR palette.
function implantAction(act){
 const it=byId(selected);if(!it)return message('Select an implant first.');
 const cur={...it,quat:[...it.quat],pos:[...it.pos]},q0=new T.Quaternion(...cur.quat);
 if(act!=='delete'&&hipAction(act,cur))return;
 const axis=v=>v.clone().applyQuaternion(q0);
 const move=(v,mm)=>{cur.pos=toDisplay(toLocal(cur.pos).addScaledVector(axis(v),mm))};
 const turn=(v,deg)=>{cur.quat=new T.Quaternion().setFromAxisAngle(axis(v),deg*Math.PI/180).multiply(q0).toArray()};
 if(act==='delete')return deleteImplants([it.id]);
 const plate=it.type==='plate';
 if(act==='rot-'||act==='rot+')turn(Z,act==='rot+'?-15:15);
 else if(act==='x-'||act==='x+'){if(it.type!=='screw')move(vx,(act==='x+'?1:-1)*(plate||it.type==='custom'?2:1));else turn(vy,act==='x+'?5:-5)}
 else if(act==='y-'||act==='y+'){if(it.type!=='screw')move(vy,(act==='y+'?1:-1)*(plate||it.type==='custom'?2:1));else turn(vx,act==='y+'?-5:5)}
 else if(act==='z-'||act==='z+')move(Z,act==='z+'?1:-1);
 else if(act==='size-'||act==='size+'){
  const d=act==='size+'?1:-1;
  if(plate){const r=IM.PLATES[cur.spec].holes;cur.holes=T.MathUtils.clamp(cur.holes+d,r[0],r[1])}
  else if(it.type==='screw'){cur.length=IM.stepLength(cur.spec,cur.length,d);cur.auto=false}
 }
 else if(act==='auto'){
  if(plate){const kids=implants.filter(x=>x.parent===it.id).map(k=>({...k}));kids.forEach(autoLength);return sendImplants(kids)}
  if(it.type!=='screw')return;
  if(!autoLength(cur))return message('No bone found along the screw axis.');
 }
 else if(act==='screws'){
  if(!plate)return message('Select a plate.');
  const have=new Map(implants.filter(x=>x.parent===it.id).map(k=>[k.hole,k]));
  const items=[it];for(let i=0;i<it.holes;i++)items.push(screwForHole(it,i,have.get(i)));
  note(it.holes+' screws, lengths measured through the bone');
  return sendImplants(items);
 }
 else if(act!=='fit')return;
 if(plate){
  // Moving along or around the bone re-bends the plate; In/Out keeps the shape and lifts or lowers it.
  if(act!=='z-'&&act!=='z+'&&!fitPlate(cur)&&act==='fit')message('No bone under the plate to fit to.');
  if(act==='fit')note('Plate bent to the bone');
  return sendImplants(withScrews(cur));
 }
 return sendImplants([cur]);
}
// ---------------------------------------------------------------- Mac pointer tools
let pickMode=null;
const HINT='Remove separate pieces such as the table, the other limb or loose fragments. Erase paints away surface with a brush. Use Section to choose a plane, then apply it as a cut.';
const MHINT='Choose a tool, then click points on the model. Values are approximate and depend on threshold, smoothing and simplification.';
function localDir(world){return world.clone().transformDirection(new T.Matrix4().copy(mesh.matrixWorld).invert())}
function setPick(mode,stay=false){
 pickMode=pickMode===mode&&!stay?null:mode;
 if(pickMode!=='placeStem'&&stemHead){stemHead=null;clearGroup(pendingGroup)}
 $('pickRemove').classList.toggle('active',pickMode==='remove');$('pickKeep').classList.toggle('active',pickMode==='keep');
 $('eraser').classList.toggle('active',pickMode==='erase');
 for(const b of document.querySelectorAll('[data-measure]'))b.classList.toggle('active',pickMode==='m:'+b.dataset.measure);
 for(const id of ['placePlate','placeScrew','placeCustom','placeCup','placeStem'])$(id).classList.toggle('active',pickMode===id);
 $('view').classList.toggle('picking',!!pickMode);brushMesh.visible=false;dirty=true;
 if(!pickMode?.startsWith('m:'))clearPending();
 $('editHint').textContent=pickMode==='erase'?'Drag over the model to erase with the brush. Right-drag pans, scroll zooms. Press Esc to finish.':
  pickMode==='remove'||pickMode==='keep'?'Click the part to '+(pickMode==='remove'?'delete':'keep')+'. Drag still rotates. Press Esc to cancel.':HINT;
 const m=pickMode?.startsWith('m:')?pickMode.slice(2):null;
 $('measureHint').textContent=!m?MHINT:m==='area'?'Drag over the surface to paint the area (brush size from Edit model). Esc to finish.':
  'Click '+MPOINTS[m]+(MPOINTS[m]>1?' points':' point')+' on the model'+(m==='lines'?' (two per line)':m==='angle'?' (the middle one is the vertex)':'')+'. Esc to cancel.';
 $('implantHint').textContent=pickMode==='placeCup'?'Click inside the acetabular socket (or on the femoral head). The cup is sized and centred from the round surface there. Esc to cancel.':
  pickMode==='placeStem'?(stemHead?'Now click the femoral shaft, below the lesser trochanter.':'Click the femoral head first, then the shaft below the lesser trochanter. Esc to cancel.'):
  pickMode?.startsWith('place')?'Click the bone where the implant should go. Plates follow the bone direction and bend to its surface.':
  'Generic templates built from typical published dimensions, not a manufacturer\'s implant. Click an implant to select it.';
}
function rayFromEvent(e){
 const r=$('view').getBoundingClientRect();
 raycaster.setFromCamera(new T.Vector2((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1),camera);
 return raycaster.ray.clone();
}
function pickImplant(ray){
 raycaster.ray.copy(ray);
 const h=raycaster.intersectObjects(implantGroup.children,true)[0];
 let o=h?.object;while(o&&!o.userData.id)o=o.parent;
 return o?.userData.id??null;
}
function click(e){
 const ray=rayFromEvent(e);
 if(!pickMode){const id=pickImplant(ray);if(id){selected=id;drawImplants();showSelection()}return}
 const info=hitInfo(ray);
 if(!info){message('No part under the pointer. Click directly on the model.');return}
 const mode=pickMode;
 if(mode==='remove'||mode==='keep'){setPick(null);partEdit(mode,info.p);return}
 if(mode.startsWith('m:')){measurePoint(mode.slice(2),info.p);return}
 if(mode==='placeStem'){if(stemPick(info.p,localDir(ray.direction).negate(),$('stemSpec').value))setPick(null);else setPick('placeStem',true);return}
 setPick(null);
 if(mode==='placeCup'){cupPlace(info.p,localDir(ray.direction).negate());return}
 if(mode==='placePlate')placePlate(info.p,info.n,$('plateSpec').value,+$('plateHoles').value);
 else if(mode==='placeScrew')placeScrew(info.p,info.n,$('screwSpec').value,+$('screwLength').value);
 else if(mode==='placeCustom')placeCustom(info.p,info.n,$('customSpec').value);
}
addEventListener('keydown',e=>{if(e.key==='Escape'&&pickMode){if(stroke){stroke.flush();stroke=null}setPick(null)}});
let stroke=null,lastBrush=0;
const painting=()=>pickMode==='erase'||pickMode==='m:area';
for(const el of [$('view'),$('stream')]){
 let prev=null,start=null;
 el.oncontextmenu=e=>e.preventDefault();
 el.onpointerdown=e=>{
  el.setPointerCapture(e.pointerId);prev=[e.clientX,e.clientY];start=prev;
  if(el===$('view')&&painting()&&e.button===0&&!e.shiftKey){
   stroke=new Stroke(+$('brush').value,pickMode==='erase'?'erase':'area');if(stroke.kind==='area')clearPending();
   const p=hitModel(rayFromEvent(e));if(p){stroke.add(p);showBrush(p,stroke.r)}
  }
 };
 el.onpointerup=e=>{
  if(stroke){stroke.flush();stroke=null}
  else if(el===$('view')&&!painting()&&start&&Math.hypot(e.clientX-start[0],e.clientY-start[1])<5&&e.button===0)click(e);
  start=null;
 };
 el.onpointermove=e=>{
  if(el===$('view')&&painting()&&performance.now()-lastBrush>30){
   lastBrush=performance.now();
   const p=hitModel(rayFromEvent(e)),r=+$('brush').value;showBrush(p,r);
   if(stroke&&p)stroke.add(p);
  }
  if(!prev||stroke)return;
  if(!mirrored&&(e.buttons===2||e.shiftKey)){
   const factor=2*camera.position.z*Math.tan(camera.fov*Math.PI/360)/el.clientHeight;
   root.position.x+=(e.clientX-prev[0])*factor;root.position.y-=(e.clientY-prev[1])*factor;dirty=true;
  }else adjust(e.clientX-prev[0],e.clientY-prev[1],0);prev=[e.clientX,e.clientY]};
 el.onlostpointercapture=el.onpointercancel=()=>{prev=null;if(stroke){stroke.flush();stroke=null}};
 el.onwheel=e=>{e.preventDefault();adjust(0,0,T.MathUtils.clamp(-e.deltaY,-100,100))};
}
$('view').onpointerleave=()=>{if(!stroke)showBrush(null)};
let lastFrame=0,queuedFrame=false;
function render(t,frame){
 if(isVR){
  if(!frame)return;
  vrControls(frame,Math.min(.04,(t-lastFrame)/1000));lastFrame=t;
  root.scale.setScalar(scale*.48*vrSize);
 }else{
  if(!dirty||mirrored)return;
  root.scale.setScalar(scale*1.02*Math.min(1,camera.aspect)*zoom);
  $('zoom').value=Math.round(zoom*100)+'%';compass();dirty=false;
 }
 sizeMarks();updateCut();renderer.render(scene,camera);
 if(!guest&&streaming&&mesh&&sending)queuedFrame=true;
 if(!guest&&streaming&&mesh&&!sending){
  sending=true;
  const v=version;
  renderer.domElement.toBlob(async blob=>{
   try{if(blob&&streaming&&v===version)await api('frame',blob)}
   catch(e){message(e)}finally{sending=false;if(streaming&&queuedFrame)dirty=true;queuedFrame=false}
  },'image/jpeg',.92);
 }
}
renderer.setAnimationLoop(render);
const holds=new Map(),grabs=new Map();
let lastReset=false,lastCut=false,duo=null,hovering=false,isAR=false,arReady=false;
// Tracked hands and controllers are drawn as small spheres (no external models; works offline).
const MAXJ=64,jointMesh=new T.InstancedMesh(new T.SphereGeometry(1,12,8),
 new T.MeshStandardMaterial({color:0xdfe9f2,roughness:.45,transparent:true,opacity:.92}),MAXJ);
jointMesh.frustumCulled=false;jointMesh.count=0;jointMesh.visible=false;scene.add(jointMesh);
const jm=new T.Matrix4(),jp=new T.Vector3(),jq=new T.Quaternion(),js=new T.Vector3(),ONE=new T.Vector3(1,1,1);
function nearModel(p,margin=.04){
 if(!mesh)return false;
 root.updateMatrixWorld();
 const c=mesh.geometry.boundingSphere.center.clone().applyMatrix4(mesh.matrixWorld);
 return p.distanceTo(c)<mesh.geometry.boundingSphere.radius*root.scale.x+margin;
}
function pulse(input,strength=.5,ms=35){input.gamepad?.hapticActuators?.[0]?.pulse?.(strength,ms)}
function poseVec(pose){const o=pose.transform.position;return new T.Vector3(o.x,o.y,o.z)}
// ---------------------------------------------------------------- VR tool palette
// Tabbed palette on the left hand or controller. "Hide" (or the left controller's Y button) collapses it
// to a single Tools button; X cycles the tabs.
const BRUSHES=[2,5,10,20],AXES=['z','x','y'],AXIS_NAME={z:'coronal',x:'sagittal',y:'axial'};
const SPECKS=[0,3,10,30],DETAILS=['light','balanced','fine'],DETAIL_NAME={light:'Light',balanced:'Balanced',fine:'Fine'};
const PLATE_IDS=Object.keys(IM.PLATES),SCREW_IDS=Object.keys(IM.SCREWS);
let vrTool='move',vrBrush=5,vrPage='edit',collapsed=false,pinned=false,gazeOpen=true,gazeAway=0,vrStem='taper';
let vrPlate='tubular35',vrHoles=IM.PLATES.tubular35.def,vrScrew='cortex35',vrLength=IM.SCREWS.cortex35.def;
let vrHU=null,vrSpecks=null,vrDetail=null,armed=null,armedAt=0,filePage=0,library=[],libraryRev=-1;
const PW=.30,PH=.03,PG=.006,PX=4000;
const TABS=[['tab:edit','Edit'],['tab:measure','Measure'],['tab:implant','Implant'],['tab:hip','Hip'],['tab:scan','Scan'],['tab:files','Files'],['pin','Pin'],['hide','Hide ▾']];
const PAGE_TABS=TABS.filter(t=>t[0].startsWith('tab:'));
const PAGES={
 edit:[[['move','Move'],['erase','Eraser'],['brush'],['undo','Undo']],
  [['remove','Remove part'],['keep','Keep only'],['section'],['cut','Apply cut']],
  [['depth-','Depth −'],['depth+','Depth +'],['reset','Reset view'],['status']]],
 measure:[[['m:distance','Distance'],['m:path','Surface path'],['m:angle','Angle'],['m:lines','Line angle']],
  [['m:area','Area'],['m:part','Part size'],['m:hu','HU probe'],['move','Move']],
  [['m:undo','Undo last'],['m:clear','Clear all'],['brush'],['m:cancel','Cancel']],
  [['m:result',null,4]]],
 implant:[[['i:plate',null,2],['i:holes-','Holes −'],['i:holes+','Holes +']],
  [['i:screw',null,2],['i:len-','Length −'],['i:len+','Length +']],
  [['place-plate','Place plate'],['place-screw','Place screw'],['select','Select'],['move','Move']],
  [['i:rot-','Turn −15°'],['i:rot+','Turn +15°'],['i:fit','Fit to bone'],['i:screws','Screws in holes']],
  [['i:size-','Size −'],['i:size+','Size +'],['i:auto','Auto length'],['i:delete','Delete']],
  [['i:info',null,4]]],
 hip:[[['place-cup',null,2],['h:size-','Size −'],['h:size+','Size +']],
  [['place-stem',null,2],['h:type','Stem type'],['h:head','Head Ø']],
  [['h:a-'],['h:a+'],['h:b-'],['h:b+']],
  [['h:c'],['h:d'],['h:fit'],['xray','See-through']],
  [['select','Select'],['move','Move'],['h:auto','Auto size'],['i:delete','Delete']],
  [['h:info',null,4]]],
 scan:[[['hu:value',null,4]],
  [['hu-50','−50'],['hu-10','−10'],['hu+10','+10'],['hu+50','+50']],
  [['specks'],['detail'],['rebuild','Rebuild',2]],
  [['scan:status',null,4]]],
 files:[[['save','Save model',2],['f:prev','◀ Newer'],['f:next','Older ▶']],
  [['f:0',null,4]],[['f:1',null,4]],[['f:2',null,4]],[['f:3',null,4]],
  [['f:status',null,4]]]
};
const INFO=new Set(['status','m:result','i:info','h:info','hu:value','scan:status','f:status']);
const palette=new T.Group();palette.visible=false;scene.add(palette);
const buttons=[];
function makeButton(id,w,group){
 const cv=document.createElement('canvas');cv.width=Math.round(w*PX);cv.height=Math.round(PH*PX);
 const tex=new T.CanvasTexture(cv);tex.colorSpace=T.SRGBColorSpace;
 const m=new T.Mesh(new T.PlaneGeometry(w,PH),new T.MeshBasicMaterial({map:tex,transparent:true,depthTest:false}));
 m.renderOrder=20;m.userData={id,w,cv,tex,state:'',group};palette.add(m);buttons.push(m);return m;
}
function layoutRow(row,y,group){
 const units=row.reduce((a,b)=>a+(b[2]||1),0);let x=-PW/2;const u=(PW-(row.length-1)*PG)/units;
 for(const [id,,span=1] of row){const w=u*span+(span-1)*PG,b=makeButton(id,w,group);b.position.set(x+w/2,y,0);x+=w+PG}
}
const tabW=(PW-(TABS.length-1)*PG)/TABS.length;
const tabButtons=TABS.map(([id],i)=>{const b=makeButton(id,tabW,'tabs');b.position.x=-PW/2+tabW/2+i*(tabW+PG);return b});
for(const [page,rows] of Object.entries(PAGES))rows.forEach((row,r)=>layoutRow(row,(rows.length-1-r)*(PH+PG)+PH/2,page));
const expand=makeButton('expand',.09,'collapsed');expand.position.set(0,PH/2,0);
// Folded: Hide pressed (stays folded), or following the hand while the wearer looks elsewhere (opens again
// when they look at the left hand or point the laser at it). Pinned palettes stay open where they were left.
const folded=()=>collapsed||(!pinned&&!gazeOpen);
let shownFolded=null;
function layoutPalette(){
 const rows=PAGES[vrPage].length,f=folded();shownFolded=f;
 for(const b of tabButtons)b.position.y=rows*(PH+PG)+PH/2+.004;
 for(const b of buttons)b.visible=f?b.userData.group==='collapsed':b.userData.group==='tabs'||b.userData.group===vrPage;
 for(const b of buttons)b.userData.state='';
 expand.material.opacity=f&&!collapsed?.6:1;
}
layoutPalette();
const busyText=()=>remote.busy||(remote.saving?remote.saving+'…':remote.measuring?'Measuring…':remote.editing?'Applying edits…':remote.refining?'Optimizing the model…':'');
const recent=()=>vrNote&&performance.now()-vrNoteAt<6000?vrNote:'';
function fileEntry(i){const m=library[filePage*4+i];if(!m)return '';return m.id===armed&&performance.now()-armedAt<4000?'Tap again to load “'+m.name+'”':m.name+'  ·  '+m.created.replace('T',' ').slice(0,16)}
function labelOf(id){
 const sel=byId(selected);
 switch(id){
  case 'brush':return 'Brush '+vrBrush+' mm';
  case 'section':return 'Section: '+(cut?AXIS_NAME[$('axis').value]:'off');
  case 'status':return busyText()||recent()||(remote.edits||0)+' edits';
  case 'm:result':{const p=pendingKind&&pendingPts.length?MNAME[pendingKind]+': point '+(pendingPts.length+1)+' of '+MPOINTS[pendingKind]:'';
   return busyText()||p||recent()||(measures.length?measures[measures.length-1].text:'Choose a tool, then pick points with the trigger or a pinch')}
  case 'i:plate':return IM.PLATES[vrPlate].short+' · '+vrHoles+' holes';
  case 'i:screw':return IM.SCREWS[vrScrew].short+' · '+vrLength+' mm';
  case 'i:info':return recent()||(sel?'Selected: '+IM.describe(sel):'Place a plate or screw, or Select one. Grip near an implant to move it.');
  case 'hu:value':return remote.volume===false?'Rebuild needs the CT volume (this is a saved model)':'Threshold '+remote.hu+' HU'+(vrHU!==null&&vrHU!==remote.hu?'  →  '+vrHU+' HU':'');
  case 'specks':{const s=vrSpecks??remote.specks;return 'Clean-up '+(s?s+' mm³':'off')}
  case 'detail':return 'Detail '+DETAIL_NAME[vrDetail??remote.detail];
  case 'scan:status':return busyText()||recent()||'Edits are kept when rebuilding';
  case 'f:status':return busyText()||recent()||remote.saved||(library.length?'Page '+(filePage+1)+' of '+Math.ceil(library.length/4):'No saved models yet');
  case 'expand':return 'Tools ▸'+(busyText()?' ·':'');
  case 'pin':return pinned?'Unpin':'Pin';
  case 'xray':return 'See-through';
  case 'place-cup':return vrTool==='place-cup'?'Cup: point at the socket':'Place cup';
  case 'place-stem':return stemHead?'Stem: now the shaft':vrTool==='place-stem'?'Stem: point at the head':'Place stem · '+IM.STEMS[vrStem].short.replace(' stem','');
  case 'h:type':return sel?.type==='stem'?IM.STEMS[sel.spec].short.replace(' stem',''):'Stem type';
  case 'h:head':return sel?.type==='cup'||sel?.type==='stem'?'Head '+sel.head+' mm':'Head Ø';
  case 'h:a-':case 'h:a+':{const m=id.endsWith('+')?'+':'−';return sel?.type==='cup'?'Incl '+m+'5°':sel?.type==='stem'?'Version '+m+'5°':'—'}
  case 'h:b-':return sel?.type==='cup'?'Antev −5°':sel?.type==='stem'?'Sink 1 mm':'—';
  case 'h:b+':return sel?.type==='cup'?'Antev +5°':sel?.type==='stem'?'Raise 1 mm':'—';
  case 'h:c':return sel?.type==='cup'?'Deeper 1 mm':sel?.type==='stem'?(sel.offset==='high'?'High offset':'Std offset'):'—';
  case 'h:d':return sel?.type==='cup'?'Shallower 1 mm':sel?.type==='stem'?'Neck '+((sel.headOffset||0)>=0?'+':'')+(sel.headOffset||0):'—';
  case 'h:fit':return sel?.type==='cup'?'Re-centre':'—';
  case 'h:info':{if(busyText())return busyText();if(recent())return recent();
   if(sel?.type==='cup'||sel?.type==='stem')return hipText(sel);
   return 'Place cup: point into the socket. Place stem: femoral head, then the shaft.'}
 }
 if(id.startsWith('f:')&&id.length===3)return fileEntry(+id[2]);
 return [...TABS,...Object.values(PAGES).flat(2)].find(x=>x[0]===id)?.[1]||id;
}
function isActive(id){
 return id===vrTool||(id==='xray'&&xray)||(id==='pin'&&pinned)||(id==='section'&&cut)||id==='tab:'+vrPage||(id==='i:plate'&&vrTool==='place-plate')||(id==='i:screw'&&vrTool==='place-screw');
}
function drawButtons(hovered){
 for(const b of buttons){
  if(!b.visible)continue;
  const {id,cv,w}=b.userData,text=labelOf(id),info=INFO.has(id)||text==='—'||(id.startsWith('f:')&&id.length===3&&!fileEntry(+id[2])),active=isActive(id);
  const key=text+active+(b===hovered);
  if(b.userData.state===key)continue;
  b.userData.state=key;
  const c=cv.getContext('2d'),W=cv.width,H=cv.height;c.clearRect(0,0,W,H);
  c.fillStyle=info?'#0d1219dd':active?'#61e1c6':b===hovered?'#2f4a60':'#18232fee';
  c.beginPath();c.roundRect(3,3,W-6,H-6,22);c.fill();
  let f=id.startsWith('tab:')||id==='hide'?28:34;c.font='600 '+f+'px -apple-system,sans-serif';
  while(f>16&&c.measureText(text).width>W-24){f-=2;c.font='600 '+f+'px -apple-system,sans-serif'}
  let t=text;while(t.length>4&&c.measureText(t).width>W-24)t=t.slice(0,-2);if(t!==text)t=t.slice(0,-1)+'…';
  c.fillStyle=active?'#062620':info?'#a9bccd':'#e8f1f7';c.textAlign='center';c.textBaseline='middle';c.fillText(t,W/2,H/2+2);
  b.userData.tex.needsUpdate=true;
 }
}
async function refreshLibrary(){
 try{library=(await api('models')).models;libraryRev=remote.library;filePage=Math.min(filePage,Math.max(0,Math.ceil(library.length/4)-1))}catch(e){message(e)}
 if(!guest)drawLibrary();
}
function press(id){
 if(INFO.has(id))return;
 if(id.startsWith('tab:')){vrPage=id.slice(4);layoutPalette();if(vrPage==='files')refreshLibrary();return}
 if(id==='hide'){collapsed=true;layoutPalette();return}
 if(id==='expand'){collapsed=false;gazeOpen=true;gazeAway=0;layoutPalette();return}
 if(id==='pin'){pinned=!pinned;gazeOpen=true;gazeAway=0;layoutPalette();note(pinned?'Palette pinned here. Unpin to bring it back to your hand.':'Palette follows your left hand');return}
 const tools=['move','erase','remove','keep','cut','m:distance','m:path','m:angle','m:lines','m:area','m:part','m:hu','place-plate','place-screw','place-cup','place-stem','select'];
 if(tools.includes(id)){vrTool=id;if(id!=='place-stem'&&stemHead){stemHead=null;clearGroup(pendingGroup)}if(id==='cut'&&!cut)setCut(true);if(!id.startsWith('m:'))clearPending();else if(pendingKind!==id.slice(2))clearPending();return}
 const sel=byId(selected);
 switch(id){
  case 'brush':vrBrush=BRUSHES[(BRUSHES.indexOf(vrBrush)+1)%BRUSHES.length];break;
  case 'undo':if(remote.edits)sendEdit({op:'undo'});break;
  case 'section':
   if(!cut){$('axis').value='z';setCut(true)}
   else{const i=AXES.indexOf($('axis').value);if(i===AXES.length-1)setCut(false);else{$('axis').value=AXES[i+1];dirty=true}}
   break;
  case 'depth-':case 'depth+':if(!cut)setCut(true);$('depth').value=T.MathUtils.clamp(+$('depth').value+(id==='depth+'?5:-5),0,100);range($('depth'));break;
  case 'reset':reset();break;
  case 'm:undo':if(measures.length)api('measure',{action:'delete',id:measures[measures.length-1].id}).then(pollSoon).catch(message);break;
  case 'm:clear':api('measure',{action:'clear'}).then(pollSoon).catch(message);break;
  case 'm:cancel':clearPending();vrTool='move';break;
  case 'i:plate':vrPlate=PLATE_IDS[(PLATE_IDS.indexOf(vrPlate)+1)%PLATE_IDS.length];vrHoles=IM.PLATES[vrPlate].def;vrScrew=IM.PLATES[vrPlate].screw;vrLength=IM.SCREWS[vrScrew].def;vrTool='place-plate';break;
  case 'i:holes-':case 'i:holes+':{const r=IM.PLATES[vrPlate].holes;vrHoles=T.MathUtils.clamp(vrHoles+(id==='i:holes+'?1:-1),r[0],r[1]);
   if(sel?.type==='plate'&&sel.spec===vrPlate){implantAction(id==='i:holes+'?'size+':'size-')}break}
  case 'i:screw':vrScrew=SCREW_IDS[(SCREW_IDS.indexOf(vrScrew)+1)%SCREW_IDS.length];vrLength=IM.SCREWS[vrScrew].def;vrTool='place-screw';break;
  case 'i:len-':case 'i:len+':vrLength=IM.stepLength(vrScrew,vrLength,id==='i:len+'?1:-1);
   if(sel?.type==='screw')implantAction(id==='i:len+'?'size+':'size-');break;
  case 'i:rot-':case 'i:rot+':implantAction(id.slice(2));break;
  case 'i:fit':implantAction('fit');break;
  case 'i:screws':implantAction('screws');break;
  case 'i:size-':case 'i:size+':implantAction(id.slice(2));break;
  case 'i:auto':implantAction('auto');break;
  case 'i:delete':implantAction('delete');break;
  case 'xray':setXray(!xray);break;
  case 'h:size-':case 'h:size+':if(sel?.type==='cup'||sel?.type==='stem')implantAction(id.slice(2));else note('Select a cup or stem first');break;
  case 'h:type':{const k=Object.keys(IM.STEMS);vrStem=k[(k.indexOf(vrStem)+1)%k.length];if(sel?.type==='stem')implantAction('type');break}
  case 'h:head':if(sel?.type==='cup'||sel?.type==='stem')implantAction('head');break;
  case 'h:a-':case 'h:a+':if(sel?.type==='cup')implantAction(id==='h:a+'?'incl+':'incl-');else if(sel?.type==='stem')implantAction(id==='h:a+'?'ver+':'ver-');break;
  case 'h:b-':case 'h:b+':if(sel?.type==='cup')implantAction(id==='h:b+'?'antev+':'antev-');else if(sel?.type==='stem')implantAction(id==='h:b+'?'z+':'z-');break;
  case 'h:c':if(sel?.type==='cup')implantAction('z-');else if(sel?.type==='stem')implantAction('offset');break;
  case 'h:d':if(sel?.type==='cup')implantAction('z+');else if(sel?.type==='stem')implantAction('neck');break;
  case 'h:fit':if(sel?.type==='cup')implantAction('fit');break;
  case 'h:auto':if(sel?.type==='stem')implantAction('auto');else note('Select a stem first');break;
  case 'hu-50':case 'hu-10':case 'hu+10':case 'hu+50':
   if(remote.volume===false)return;
   vrHU=T.MathUtils.clamp((vrHU??remote.hu)+Number(id.slice(2)),80,1800);break;
  case 'specks':vrSpecks=SPECKS[(SPECKS.indexOf(vrSpecks??remote.specks)+1)%SPECKS.length];break;
  case 'detail':vrDetail=DETAILS[(DETAILS.indexOf(vrDetail??remote.detail)+1)%DETAILS.length];break;
  case 'rebuild':
   if(remote.volume===false){note('Rebuild needs the CT volume');break}
   api('build',{hu:vrHU??remote.hu,specks:vrSpecks??remote.specks,detail:vrDetail??remote.detail,table:remote.table})
    .then(()=>{vrHU=vrSpecks=vrDetail=null;note('Rebuilding — edits will be re-applied');pollSoon()}).catch(message);
   break;
  case 'save':saveModel('');break;
  case 'f:prev':filePage=Math.max(0,filePage-1);break;
  case 'f:next':if((filePage+1)*4<library.length)filePage++;break;
  default:
   if(id.startsWith('f:')){
    const m=library[filePage*4+(+id[2])];if(!m)break;
    if(armed===m.id&&performance.now()-armedAt<4000){armed=null;loadModel(m.id,m.name)}
    else{armed=m.id;armedAt=performance.now()}
   }
 }
}
// Laser pointer on the right controller: always shown in VR. It stops at the palette, turns mint over a button and
// puts a cursor dot where it lands. Buttons are picked by the nearest one within 8 mm (gaps between buttons count),
// and the current button is kept until the beam is clearly off it, so a slightly shaky hand still presses the right one.
const laser=new T.Mesh(new T.CylinderGeometry(.0011,.0011,1,8,1,true).rotateX(-Math.PI/2).translate(0,0,-.5),
 new T.MeshBasicMaterial({color:0xdfe9f2,transparent:true,opacity:.35,depthWrite:false}));
laser.visible=false;laser.frustumCulled=false;laser.renderOrder=19;scene.add(laser);
const cursor=new T.Mesh(new T.CircleGeometry(.0045,20),new T.MeshBasicMaterial({color:0x61e1c6,depthTest:false,transparent:true}));
cursor.visible=false;cursor.renderOrder=22;scene.add(cursor);
const NEG_Z=new T.Vector3(0,0,-1),hoverOf=new Map(),paletteHold=new Set();
const _inv=new T.Matrix4(),_o=new T.Vector3(),_d=new T.Vector3();
function paletteHit(ray,pressable,prev){
 _inv.copy(palette.matrixWorld).invert();
 _o.copy(ray.origin).applyMatrix4(_inv);_d.copy(ray.direction).transformDirection(_inv);
 if(Math.abs(_d.z)<1e-4)return null;
 const t=-_o.z/_d.z;if(t<=0||t>3)return null;
 const p=_o.clone().addScaledVector(_d,t);
 let lo=Infinity,hi=-Infinity,bottom=Infinity,top=-Infinity;
 for(const b of buttons)if(b.visible){lo=Math.min(lo,b.position.x-b.userData.w/2);hi=Math.max(hi,b.position.x+b.userData.w/2);bottom=Math.min(bottom,b.position.y-PH/2);top=Math.max(top,b.position.y+PH/2)}
 const m=folded()&&!collapsed?.04:.012,onPalette=p.x>lo-m&&p.x<hi+m&&p.y>bottom-m&&p.y<top+m;
 if(!onPalette)return null;
 let button=null,bd=Infinity;
 for(const b of pressable){
  const d=Math.hypot(Math.max(0,Math.abs(p.x-b.position.x)-b.userData.w/2),Math.max(0,Math.abs(p.y-b.position.y)-PH/2))-(b===prev?.006:0);
  if(d<bd){bd=d;button=b}
 }
 if(bd>.008)button=null;
 return {button,dist:t,point:p.applyMatrix4(palette.matrixWorld)};
}
// Where the open palette sits for a hand position (the wearer opens it by looking there).
function gazeTarget(anchor){
 const q=palette.quaternion,rows=PAGES[vrPage].length+1;
 return anchor.clone().addScaledVector(new T.Vector3(1,0,0).applyQuaternion(q),-(PW/2+.03)).add(new T.Vector3(0,.02,0))
  .addScaledVector(new T.Vector3(0,1,0).applyQuaternion(q),rows*(PH+PG)/2);
}
const edges=new Map();               // input -> previous trigger/pinch state, for press detection
const buttonEdges=new Map();         // input -> previous X/Y state (left controller)
let vrStroke=null;
// Grabbing an implant with the grip (or a pinch next to it) moves it, and a plate's screws with it.
const igrabs=new Map(),grabbedIds=new Set();
function implantAt(world){
 root.updateMatrixWorld();let best=null,bestR=Infinity;
 for(const [id,o] of implantObjs){
  const g=o.children[0]?.geometry;if(!g)continue;if(!g.boundingSphere)g.computeBoundingSphere();
  const c=g.boundingSphere.center.clone().applyMatrix4(o.matrixWorld),r=g.boundingSphere.radius*root.scale.x;
  if(world.distanceTo(c)<r+.012&&r<bestR){best=id;bestR=r}
 }
 return best;
}
function grabImplant(input,m){
 let g=igrabs.get(input);
 if(!g){
  let id=implantAt(new T.Vector3().setFromMatrixPosition(m));if(!id)return false;
  if(byId(id)?.parent&&byId(byId(id).parent))id=byId(id).parent;     // a screw in a plate moves with its plate
  const it=byId(id),ids=[id,...(it.type==='plate'?implants.filter(x=>x.parent===id).map(x=>x.id):[])];
  const inv=m.clone().invert();g={ids,rel:new Map()};
  for(const i of ids){const o=implantObjs.get(i);if(o){g.rel.set(i,inv.clone().multiply(o.matrixWorld));grabbedIds.add(i)}}
  igrabs.set(input,g);selected=id;drawImplants();pulse(input);
 }
 const rootInv=root.matrixWorld.clone().invert();
 for(const [i,rel] of g.rel){
  const o=implantObjs.get(i);if(!o)continue;
  rootInv.clone().multiply(m.clone().multiply(rel)).decompose(jp,jq,js);o.position.copy(jp);o.quaternion.copy(jq);
 }
 return true;
}
function releaseImplant(input){
 const g=igrabs.get(input);if(!g)return;
 igrabs.delete(input);
 const items=[];
 for(const i of g.ids){grabbedIds.delete(i);const o=implantObjs.get(i),it=byId(i);if(o&&it)items.push({...it,pos:toDisplay(o.position),quat:o.quaternion.toArray()})}
 const plate=items.find(x=>x.type==='plate');
 if(plate){fitPlate(plate);implants=implants.map(x=>x.id===plate.id?plate:x);sendImplants(withScrews(plate))}
 else{for(const s of items){if(s.type==='screw'&&s.auto)autoLength(s);if(s.type==='cup')cupFromAxis(s)}sendImplants(items)}
}
// Trigger or pinch with the selected tool, at a point (hands) or along a ray (controllers).
function toolPress(input,point,ray){
 if(!mesh)return;
 const local=ray&&!input.hand?hitModel(ray):point&&nearModel(point)?mesh.worldToLocal(point.clone()):null;
 if(vrTool==='cut'){applyCutNow();pulse(input);return}
 if(vrTool==='select'){
  let id=null;
  if(ray&&!input.hand)id=pickImplant(ray);else if(point)id=implantAt(point);
  selected=id;drawImplants();if(id){note('Selected: '+IM.describe(byId(id)));pulse(input)}return;
 }
 if(!local)return;
 if(vrTool==='remove'||vrTool==='keep'){partEdit(vrTool,local,input.hand?25:8);pulse(input);return}
 if(vrTool.startsWith('m:')){measurePoint(vrTool.slice(2),input.hand?surfaceNear(local).p:local);pulse(input);return}
 if(vrTool==='place-cup'||vrTool==='place-stem'){
  const info=ray&&!input.hand?hitInfo(ray):surfaceNear(local);if(!info)return;
  const toward=ray&&!input.hand?localDir(ray.direction).negate():mesh.worldToLocal(point.clone()).sub(info.p);
  if(vrTool==='place-cup'){cupPlace(info.p,toward);vrTool='select'}
  else if(stemPick(info.p,toward,vrStem))vrTool='select';
  pulse(input);return;
 }
 if(vrTool==='place-plate'||vrTool==='place-screw'){
  const info=ray&&!input.hand?hitInfo(ray):surfaceNear(local);if(!info)return;
  if(vrTool==='place-plate')placePlate(info.p,info.n,vrPlate,vrHoles);else placeScrew(info.p,info.n,vrScrew,vrLength);
  vrTool='select';pulse(input);
 }
}
function vrControls(frame,dt){
 const ref=renderer.xr.getReferenceSpace();
 const dead=x=>Math.abs(x||0)>.16?x:0;
 let resetPressed=false,sectionPressed=false,joints=0,hover=false,hovered=null,brushAt=null,beam=null;
 const active=[],gripping=new Set();
 const addJoint=(pos,quat,r)=>{if(joints<MAXJ){jm.compose(pos,quat,js.setScalar(r));jointMesh.setMatrixAt(joints++,jm)}};
 const viewer=frame.getViewerPose(ref),head=viewer?poseVec(viewer):new T.Vector3();
 const sources=[...frame.session.inputSources];
 // Palette follows the left hand or controller and faces the viewer.
 const left=sources.find(s=>s.handedness==='left');
 let anchor=null;
 if(left){const pose=left.hand?frame.getJointPose(left.hand.get('wrist'),ref):frame.getPose(left.gripSpace||left.targetRaySpace,ref);if(pose)anchor=poseVec(pose)}
 palette.visible=(!!anchor||pinned)&&!!mesh;
 if(palette.visible){
  if(!pinned){
   // Beside the hand, on its outer side, so the open palette sits off to the left of the model instead of in front of it.
   palette.position.copy(anchor);palette.lookAt(head);
   const side=_o.set(1,0,0).applyQuaternion(palette.quaternion),f=folded();
   palette.position.addScaledVector(side,f?-.03:-(PW/2+.03)).add(js.set(0,f?.05:.02,0));
  }
  palette.lookAt(head);palette.updateMatrixWorld();
  if(!pinned&&viewer&&!collapsed){
   // Open while the wearer looks at the left hand (or the open palette); fold after looking away for 0.6 s.
   const o=viewer.transform.orientation,fwd=_d.set(0,0,-1).applyQuaternion(jq.set(o.x,o.y,o.z,o.w));
   const centre=gazeTarget(anchor),a1=fwd.angleTo(centre.sub(head)),a2=fwd.angleTo(anchor.clone().sub(head));
   const busy=[...hoverOf.values()].some(Boolean)||paletteHold.size>0;
   if(a1<.52||a2<.4||busy){gazeAway=0;if(!gazeOpen&&(a1<.52||a2<.35)){gazeOpen=true}}
   else if(a1>.7&&a2>.55&&(gazeAway+=dt)>.6)gazeOpen=false;
   if(folded()!==shownFolded)layoutPalette();
  }
 }
 const pressable=buttons.filter(b=>b.visible&&!INFO.has(b.userData.id));
 const painting=vrTool==='erase'||vrTool==='m:area',r=vrBrush;
 for(const input of sources){
  const was=edges.get(input)||false;
  let pressing=false,point=null,ray=null,gripM=null;
  if(input.hand){
   const get=name=>frame.getJointPose(input.hand.get(name),ref);
   for(const space of input.hand.values()){
    const p=frame.getJointPose(space,ref);
    if(p){const o=p.transform.orientation;addJoint(poseVec(p),jq.set(o.x,o.y,o.z,o.w),Math.max(.004,(p.radius||.008)*.9))}
   }
   const tip=get('index-finger-tip'),thumb=get('thumb-tip'),wrist=get('wrist');
   if(!tip||!thumb||!wrist)continue;
   const a=poseVec(tip),b=poseVec(thumb);point=a.clone().add(b).multiplyScalar(.5);
   // Poke the palette with the other hand's index finger.
   if(palette.visible&&input.handedness!=='left'){
    for(const btn of pressable){const l=btn.worldToLocal(a.clone());if(Math.abs(l.x)<btn.userData.w/2&&Math.abs(l.y)<PH/2&&Math.abs(l.z)<.02){hovered=btn;break}}
    const poking=hovered!==null;
    if(poking&&!was)press(hovered.userData.id);
    edges.set(input,poking);
    if(poking)continue;
   }
   if(nearModel(a,.01))hover=true;
   pressing=a.distanceTo(b)<((was||grabs.has(input)||igrabs.has(input))?.04:.022);
   if(vrTool==='move'||vrTool==='select'){
    const o=wrist.transform.orientation;gripM=pressing?new T.Matrix4().compose(point,new T.Quaternion(o.x,o.y,o.z,o.w),ONE):null;
    if(gripM&&(igrabs.has(input)||(!was&&!grabs.has(input)&&implantAt(point)))){grabImplant(input,gripM);gripping.add(input)}
    else if(pressing&&(grabs.has(input)||nearModel(point)))active.push({input,point,m:gripM});
   }else if(painting){
    point=a;                                     // hands paint at the index fingertip
    if(input.handedness!=='left'||!sources.some(s=>s.handedness==='right'))brushAt=a;
   }
  }else{
   const pad=input.gamepad;
   if(!pad)continue;
   const x=dead(pad.axes[2]),y=dead(pad.axes[3]);
   const pose=frame.getPose(input.gripSpace||input.targetRaySpace,ref);
   const rp=frame.getPose(input.targetRaySpace,ref);
   if(rp){const m=new T.Matrix4().fromArray(rp.transform.matrix);ray=new T.Ray(new T.Vector3().setFromMatrixPosition(m),new T.Vector3(0,0,-1).transformDirection(m))}
   if(pose){
    const o=pose.transform.orientation,pos=poseVec(pose);
    addJoint(pos,jq.set(o.x,o.y,o.z,o.w),.022);
    if(nearModel(pos,.01))hover=true;
    if(pad.buttons[1]?.pressed){
     gripM=new T.Matrix4().fromArray(pose.transform.matrix);
     if(igrabs.has(input)||(!grabs.has(input)&&implantAt(pos))){grabImplant(input,gripM);gripping.add(input)}
     else active.push({input,point:pos,m:gripM});
    }
   }
   pressing=!!pad.buttons[0]?.pressed;
   // Point the laser at the palette and pull the trigger. A trigger pull that starts on the palette never acts on
   // the model, even if the beam slides off while it is held.
   if(ray&&input.handedness!=='left'){
    const hit=palette.visible?paletteHit(ray,pressable,hoverOf.get(input)):null,btn=hit?.button||null;
    if(btn!==(hoverOf.get(input)||null)){hoverOf.set(input,btn);if(btn)pulse(input,.12,10)}
    beam={ray,hit};
    if(hit&&!gazeOpen&&!pinned&&!collapsed){gazeOpen=true;gazeAway=0;layoutPalette()}
    if(!pressing)paletteHold.delete(input);
    if(hit){
     if(btn)hovered=btn;
     if(pressing&&!was){paletteHold.add(input);if(btn){press(btn.userData.id);pulse(input,.6,30)}}
    }
    if(hit||paletteHold.has(input)){edges.set(input,pressing);holds.delete(input);continue}
   }
   if(ray)point=ray.origin.clone().addScaledVector(ray.direction,.035);
   if(painting&&input.handedness!=='left')brushAt=point;
   if(input.handedness==='right'){
    if(!duo)vrSize=T.MathUtils.clamp(vrSize*Math.exp(-y*dt*1.4),.22,4);
    root.rotateY(x*dt*1.6);
    resetPressed=!!pad.buttons[4]?.pressed;
    sectionPressed=!!pad.buttons[5]?.pressed;
   }else{
    root.position.x+=x*dt*.45;
    if(cut){$('depth').value=T.MathUtils.clamp(+$('depth').value-y*dt*80,0,100);range($('depth'))}
    else root.position.y-=y*dt*.45;
    // Left controller: Y collapses or expands the palette, X switches tabs.
    const bx=!!pad.buttons[4]?.pressed,by=!!pad.buttons[5]?.pressed,prev=buttonEdges.get(input)||[false,false];
    if(by&&!prev[1]){collapsed=!collapsed;if(!collapsed){gazeOpen=true;gazeAway=0}layoutPalette()}
    if(bx&&!prev[0]&&!collapsed){const i=PAGE_TABS.findIndex(t=>t[0]==='tab:'+vrPage);press(PAGE_TABS[(i+1)%PAGE_TABS.length][0])}
    buttonEdges.set(input,[bx,by]);
   }
   // Move tool: trigger rotates the model in place.
   if(vrTool==='move'&&pose&&pressing&&!pad.buttons[1]?.pressed){
    const now=poseVec(pose),prev=holds.get(input);
    if(prev){const d=now.clone().sub(prev);rotate(5*d.x,-5*d.y)}
    holds.set(input,now);
   }else holds.delete(input);
  }
  edges.set(input,pressing);
  if(vrTool==='move'||!mesh)continue;
  // Painting tools (eraser, area) act while held; the others act once per trigger pull or pinch.
  if(painting){
   if(pressing&&point){
    vrStroke=vrStroke||new Stroke(vrBrush,vrTool==='erase'?'erase':'area');
    if(vrStroke.kind==='area'&&!vrStroke.pts.length&&pendingKind!=='area'){clearPending();pendingKind='area'}
    const local=mesh.worldToLocal(point.clone());
    if(nearModel(point,vrBrush*root.scale.x))vrStroke.add(local);     // brush radius: model mm × metres per mm
   }else if(!pressing&&was&&vrStroke){vrStroke.flush();vrStroke=null}
  }else if(pressing&&!was)toolPress(input,point,ray);
 }
 for(const input of [...igrabs.keys()])if(!gripping.has(input))releaseImplant(input);
 laser.visible=!!beam;cursor.visible=!!beam?.hit;
 if(beam){
  const over=!!beam.hit?.button;
  laser.position.copy(beam.ray.origin);laser.quaternion.setFromUnitVectors(NEG_Z,beam.ray.direction);
  laser.scale.set(1,1,beam.hit?beam.hit.dist:1.5);
  laser.material.color.setHex(over?0x61e1c6:0xdfe9f2);laser.material.opacity=over?.95:beam.hit?.6:.35;
  if(beam.hit){cursor.position.copy(beam.hit.point);cursor.quaternion.copy(palette.quaternion);cursor.material.color.setHex(over?0x61e1c6:0x94a6b9)}
 }
 if(palette.visible)drawButtons(hovered);
 // Brush preview at the tool tip, sized in model millimetres.
 if(painting&&brushAt&&mesh){brushMesh.visible=true;brushMesh.position.copy(mesh.worldToLocal(brushAt.clone()));brushMesh.scale.setScalar(r)}
 else if(isVR)brushMesh.visible=false;
 for(const k of [...grabs.keys()])if(!active.some(g=>g.input===k))grabs.delete(k);
 if(active.length===1){
  const g=active[0];duo=null;
  if(!grabs.get(g.input)){root.updateMatrix();grabs.set(g.input,g.m.clone().invert().multiply(root.matrix));pulse(g.input)}
  jm.multiplyMatrices(g.m,grabs.get(g.input)).decompose(jp,jq,js);
  root.position.copy(jp);root.quaternion.copy(jq);
 }else if(active.length>=2){
  // Two hands: move, turn and resize around the midpoint.
  const [a,b]=active,v=b.point.clone().sub(a.point),mid=a.point.clone().add(b.point).multiplyScalar(.5);
  if(!duo){
   duo={v0:v.clone().normalize(),d0:Math.max(.02,v.length()),mid0:mid,pos0:root.position.clone(),q0:root.quaternion.clone(),size0:vrSize};
   for(const g of active){if(!grabs.has(g.input))pulse(g.input);grabs.set(g.input,null)}
  }
  const rot=new T.Quaternion().setFromUnitVectors(duo.v0,v.clone().normalize());
  vrSize=T.MathUtils.clamp(duo.size0*v.length()/duo.d0,.22,4);
  const k=vrSize/duo.size0;
  root.quaternion.copy(rot).multiply(duo.q0);
  root.position.copy(duo.pos0).sub(duo.mid0).applyQuaternion(rot).multiplyScalar(k).add(mid);
 }else duo=null;
 jointMesh.count=joints;jointMesh.instanceMatrix.needsUpdate=true;jointMesh.visible=joints>0;
 hover=hover||active.length>0;
 if(hover!==hovering){hovering=hover;material.emissive.setHex(hover?0x1d2b24:0)}
 if(sectionPressed&&!lastCut)setCut(!cut);
 lastCut=sectionPressed;
 if(resetPressed&&!lastReset)reset();
 lastReset=resetPressed;
}
async function enterXR(mode){
 try{
  const session=await navigator.xr.requestSession(mode,{optionalFeatures:['hand-tracking','local-floor']});
  const section=cut;setMirror(false);isVR=true;isAR=mode==='immersive-ar';
  scene.background=isAR?null:new T.Color(0x101c29);
  session.addEventListener('end',()=>{isVR=isAR=false;holds.clear();grabs.clear();edges.clear();duo=null;jointMesh.visible=false;
   for(const input of [...igrabs.keys()])releaseImplant(input);
   palette.visible=laser.visible=cursor.visible=brushMesh.visible=false;pinned=false;gazeOpen=true;gazeAway=0;layoutPalette();hoverOf.clear();paletteHold.clear();if(vrStroke){vrStroke.flush();vrStroke=null}
   hovering=false;material.emissive.setHex(0);scene.background=null;reset();requestAnimationFrame(resize)},{once:true});
  try{await renderer.xr.setSession(session);reset();setCut(section)}catch(e){await session.end();throw e}
 }catch(e){message('Unable to start '+(mode==='immersive-ar'?'passthrough':'VR')+'. Open in Quest Browser and allow immersive sessions. '+e.message)}
}
$('vr').onclick=()=>enterXR('immersive-vr');
$('ar').onclick=()=>enterXR('immersive-ar');
if(guest){
 $('vr').disabled=$('ar').disabled=true;
 navigator.xr?.isSessionSupported('immersive-vr').then(ok=>{ready=ok;if(!ok)$('vr').textContent='VR unavailable'}).catch(()=>{});
 navigator.xr?.isSessionSupported('immersive-ar').then(ok=>{arReady=ok;$('ar').hidden=!ok}).catch(()=>{});
}
let streamURL='',mirrorEpoch=0;
function setMirror(on){
 mirrored=on;const epoch=++mirrorEpoch;
 $('stream').hidden=!on;$('view').hidden=on;
 for(const id of ['views','tools','compass','caption'])$(id).hidden=on;
 $('cutbox').hidden=on||!cut;
 $('mirror').textContent=on?'Local 3D':'Mac render';
 $('help').textContent=on?'Mac render · 2D   /   Drag to rotate · Scroll to zoom':'Drag to rotate  ·  Shift-drag to pan  ·  Scroll to zoom';
 if(on){frameID=-1;$('task').textContent='Waiting for the active Mac tab';$('loader').hidden=false;readFrames(epoch)}
 else{
  if(guest&&key)api('stop').catch(()=>{});
  if(streamURL)URL.revokeObjectURL(streamURL);
  $('stream').removeAttribute('src');$('loader').hidden=true;dirty=true;
 }
}
async function readFrames(epoch){
 if(!mirrored||epoch!==mirrorEpoch)return;
 try{
  const r=await api('stream',{last:frameID},true);
  if(r.headers.get('Content-Type')==='image/jpeg'){
   const blob=await r.blob();
   if(!mirrored||epoch!==mirrorEpoch)return;
   frameID=Number(r.headers.get('X-Frame'));
   if(streamURL)URL.revokeObjectURL(streamURL);
   $('stream').src=streamURL=URL.createObjectURL(blob);$('loader').hidden=true;
  }
 }catch(e){message(e)}
 if(epoch===mirrorEpoch)setTimeout(()=>readFrames(epoch),70);
}
$('mirror').onclick=()=>setMirror(!mirrored);
function endPair(){
 key='';version=-1;modelFrame=-1;mrev=irev=-1;dispose();setMirror(false);renderer.xr.getSession()?.end();
 $('status').textContent='Reconnecting';$('pass').value='';$('stats').textContent='';
 setTimeout(connectGuest,800);
}
let connecting=false;
async function connectGuest(){
 // Automatic connection: retry until the Mac has a model. Falls back to a code only if the Mac turned it off.
 if(connecting||key||replaced)return;
 connecting=true;$('status').textContent='Connecting to Mac';
 try{
  while(!key){
   try{key=(await api('pair',{})).token;break}
   catch(e){
    // Automatic connection is off: show the code dialog but keep checking, so switching it back on connects.
    if(/code/i.test(e.message)){if(!$('login').open)$('login').showModal();$('status').textContent='Code needed'}
    $('loader').hidden=false;$('task').textContent=e.message.startsWith('Waiting')?e.message:'Looking for BoneView on the Mac…';
   }
   await new Promise(r=>setTimeout(r,$('login').open?3000:1500));
  }
  if($('login').open)$('login').close();message('');pollSoon();
 }finally{connecting=false}
}
if(guest)connectGuest();
$('leave').onclick=async()=>{try{await api('leave')}finally{key='';version=-1;modelFrame=-1;dispose();$('status').textContent='Left';$('stats').textContent='';
 $('task').textContent='Disconnected. Reload the page to connect again.';$('loader').hidden=false}};
$('pair').onsubmit=async e=>{
 e.preventDefault();
 try{key=(await api('pair',{pin:$('pass').value})).token;$('login').close();$('pairError').textContent='';message('');pollSoon()}
 catch(e){$('pairError').textContent=e.message}
};
$('connect').onclick=()=>$('setup').showModal();
$('close').onclick=()=>$('setup').close();
$('usb').onclick=async()=>{
 $('usbResult').textContent='Checking USB…';
 try{await api('usb');$('usbResult').textContent='USB forwarding is active.'}catch(e){$('usbResult').textContent=e.message}
};
$('code').onclick=async()=>{
 try{$('pin').textContent=(await api('code')).pin;$('expiry').textContent='One use · expires in 3 minutes'}
 catch(e){$('usbResult').textContent=e.message}
};
function clearCode(){$('pin').textContent=$('expiry').textContent='';$('revoke').hidden=!linked}
$('revoke').onclick=async()=>{await api('revoke');clearCode();pollSoon()};
let sliceURL='',requestNo=0,sliceTimer;
let hasVolume=false;
function showSlice(){
 const id=++requestNo;clearTimeout(sliceTimer);
 if(!hasVolume)return;
 $('sliceBadge').textContent=(+$('sliceNo').value+1)+' / '+(+$('sliceNo').max+1);
 sliceTimer=setTimeout(async()=>{
  if(!hasVolume||id!==requestNo)return;
  try{
   const r=await api('slice',{i:+$('sliceNo').value,hu:$('mask').checked?+$('hu').value:null},true);
   const blob=await r.blob();
   if(id!==requestNo)return;
   if(sliceURL)URL.revokeObjectURL(sliceURL);
   $('slice').src=sliceURL=URL.createObjectURL(blob);$('slice').hidden=false;
  }catch(e){if(id===requestNo&&hasVolume&&!/Unavailable/.test(e.message))message(e)}     // a model without CT was just loaded
 },65);
}
$('sliceNo').oninput=$('mask').onchange=showSlice;
$('hu').oninput=()=>{$('value').value=$('hu').value+' HU';showSlice()};
async function action(op,d={}){
 message('');if(op!=='edit')clearCode();
 try{const r=await api(op,d);pollSoon();return r}catch(e){message(e)}
}
for(const id of ['open','demo','clear'])$(id).onclick=()=>action(id);
$('pickRemove').onclick=()=>setPick('remove');$('pickKeep').onclick=()=>setPick('keep');$('eraser').onclick=()=>setPick('erase');
$('undo').onclick=()=>action('edit',{op:'undo'});$('restore').onclick=()=>action('edit',{op:'restore'});
function applyCutNow(){
 if(!cut||!mesh){message('Turn on Section and position the plane first.');return false}
 const a=$('axis').value,n=new T.Vector3(),p=new T.Vector3();
 n[a]=-direction;p[a]=T.MathUtils.lerp(box.min[a],box.max[a],$('depth').value/100);
 sendEdit({op:'cut',n:n.toArray(),p:p.add(origin).toArray()}).then(()=>setCut(false));
 return true;
}
$('applyCut').onclick=applyCutNow;
$('auto').onchange=()=>action('auto',{on:$('auto').checked});
$('series').onchange=()=>action('select',{index:+$('series').value});
$('build').onclick=()=>action('build',{hu:+$('hu').value,detail:$('detail').value,specks:+$('specks').value,table:$('table').checked,keep:$('keepEdits').checked});
// ---------------------------------------------------------------- Mac panel: measure, implants, library
for(const b of document.querySelectorAll('[data-measure]'))b.onclick=()=>setPick('m:'+b.dataset.measure);
$('clearMeasures').onclick=()=>action('measure',{action:'clear'});
function drawMeasureList(){
 $('measures').replaceChildren(...measures.map(m=>{
  const li=document.createElement('li'),sw=document.createElement('span'),t=document.createElement('span'),x=document.createElement('button');
  sw.className='swatch';sw.style.background=MCOLOR[m.kind];t.className='grow';
  t.innerHTML='';t.append(MNAME[m.kind]);const s=document.createElement('small');s.textContent=m.text;t.append(s);
  x.className='x';x.textContent='✕';x.title='Delete measurement';x.onclick=()=>action('measure',{action:'delete',id:m.id});
  if(m.kind==='hu'&&m.slice!=null)li.onclick=e=>{if(e.target!==x){$('sliceNo').value=m.slice;range($('sliceNo'));showSlice()}};
  li.append(sw,t,x);return li;
 }));
}
const fill=(sel,entries)=>sel.replaceChildren(...entries.map(([v,t])=>new Option(t,v)));
fill($('plateSpec'),Object.entries(IM.PLATES).map(([k,p])=>[k,p.name+' ('+p.width+' × '+p.thick+' mm, '+p.spacing+' mm spacing)']));
fill($('screwSpec'),Object.entries(IM.SCREWS).map(([k,s])=>[k,s.name+' (core '+s.core+', head '+s.head+' mm)']));
function plateHoles(){const p=IM.PLATES[$('plateSpec').value];fill($('plateHoles'),Array.from({length:p.holes[1]-p.holes[0]+1},(_,i)=>{const n=p.holes[0]+i;return [n,n+' holes · '+Math.round(IM.plateLength($('plateSpec').value,n))+' mm']}));$('plateHoles').value=p.def}
function screwLengths(){const s=IM.SCREWS[$('screwSpec').value];fill($('screwLength'),s.lengths.map(l=>[l,l+' mm']));$('screwLength').value=s.def}
$('plateSpec').onchange=()=>{plateHoles();$('screwSpec').value=IM.PLATES[$('plateSpec').value].screw;screwLengths()};
$('screwSpec').onchange=screwLengths;plateHoles();screwLengths();
fill($('stemSpec'),Object.entries(IM.STEMS).map(([k,s])=>[k,s.name+' ('+s.sizes+' sizes)']));
$('placeCup').onclick=()=>setPick('placeCup');$('placeStem').onclick=()=>setPick('placeStem');
$('xray').onchange=()=>setXray($('xray').checked);
$('placePlate').onclick=()=>setPick('placePlate');$('placeScrew').onclick=()=>setPick('placeScrew');$('placeCustom').onclick=()=>setPick('placeCustom');
for(const b of document.querySelectorAll('[data-it]'))b.onclick=()=>implantAction(b.dataset.it);
$('deselect').onclick=()=>{selected=null;drawImplants();showSelection()};
$('clearImplants').onclick=()=>{if(implants.length&&confirm('Remove all implant templates from this model?')){implants=[];selected=null;drawImplants();showSelection();implantRequest({action:'clear'})}};
const SHOW={plate:'rot- rot+ x- x+ y- y+ z- z+ fit screws size- size+ auto delete',screw:'rot- rot+ x- x+ y- y+ z- z+ size- size+ auto delete',
 custom:'rot- rot+ x- x+ y- y+ z- z+ delete',cup:'incl- incl+ antev- antev+ x- x+ y- y+ z- z+ size- size+ head fit side delete',
 stem:'rot- rot+ x- x+ y- y+ z- z+ size- size+ offset neck head auto type delete'};
const LABELS={
 plate:{'size-':'− hole','size+':'+ hole',auto:'Auto lengths'},
 screw:{'x-':'Tilt ◀','x+':'Tilt ▶','y-':'Tilt ▼','y+':'Tilt ▲','size-':'− length','size+':'+ length',auto:'Auto length'},
 cup:{'x-':'◀ 1 mm','x+':'▶ 1 mm','y-':'▼ 1 mm','y+':'▲ 1 mm','z-':'Deeper 1 mm','z+':'Shallower 1 mm','size-':'− 2 mm','size+':'+ 2 mm',fit:'Re-centre'},
 stem:{'rot-':'Version −5°','rot+':'Version +5°','x-':'◀ 1 mm','x+':'▶ 1 mm','y-':'▼ 1 mm','y+':'▲ 1 mm','z-':'Sink 1 mm','z+':'Raise 1 mm','size-':'− size','size+':'+ size',auto:'Auto size'}
};
const BASE={'rot-':'⟲ 15°','rot+':'⟳ 15°','x-':'◀ 2 mm','x+':'▶ 2 mm','y-':'▼ 2 mm','y+':'▲ 2 mm','z-':'In 1 mm','z+':'Out 1 mm',fit:'Fit to bone','size-':'− size','size+':'+ size',auto:'Auto length'};
const hipText=it=>{const r=(it.type==='cup'||it.type==='stem')&&hipReport(it);return IM.describe(it)+(r?' · '+r:'')};
function showSelection(){
 if(guest)return;
 const it=byId(selected);$('selBox').hidden=!it;
 if(it){
  $('selName').textContent=hipText(it);
  const show=new Set(SHOW[it.type].split(' ')),lab=LABELS[it.type]||{};
  for(const b of document.querySelectorAll('[data-it]')){const a=b.dataset.it;b.hidden=!show.has(a);if(a in BASE)b.textContent=lab[a]||BASE[a]}
  if(it.type==='stem'){document.querySelector('[data-it="offset"]').textContent=it.offset==='high'?'High offset':'Std offset';
   document.querySelector('[data-it="neck"]').textContent='Neck '+((it.headOffset||0)>=0?'+':'')+(it.headOffset||0)}
  document.querySelector('[data-it="head"]').textContent='Head '+(it.head||'')+' mm';
 }
 const plates=implants.filter(x=>x.type!=='screw'||!x.parent);
 $('implantList').replaceChildren(...plates.map(p=>{
  const li=document.createElement('li'),t=document.createElement('span');t.className='grow';t.append(hipText(p));
  const kids=implants.filter(x=>x.parent===p.id).sort((a,b)=>a.hole-b.hole);
  if(kids.length){const s=document.createElement('small');s.textContent=kids.length+' screws: '+kids.map(k=>k.length).join(', ')+' mm';t.append(s)}
  li.classList.toggle('sel',p.id===selected||byId(selected)?.parent===p.id);li.style.cursor='pointer';
  li.onclick=()=>{selected=p.id;drawImplants();showSelection()};li.append(t);return li;
 }));
}
async function loadCustomList(){
 try{const m=(await api('implant-models')).models;$('customBox').hidden=!m.length;fill($('customSpec'),m.map(n=>[n,n.replace(/\.stl$/i,'')]))}catch(e){}
}
function saveModel(name){
 return api('save',{name}).then(r=>{note('Saving “'+r.name+'”…');if(!guest)$('saveState').textContent='Saving “'+r.name+'” after all edits are applied…';pollSoon()}).catch(message);
}
function loadModel(id,name){
 note('Loading “'+name+'”…');
 return api('load',{id}).then(pollSoon).catch(message);
}
$('save').onclick=()=>{saveModel($('saveName').value.trim());$('saveName').value=''};
$('saveName').onkeydown=e=>{if(e.key==='Enter')$('save').click()};
function drawLibrary(){
 $('savedCount').textContent=library.length?library.length+' saved':'';
 $('library').replaceChildren(...library.map(m=>{
  const li=document.createElement('li'),t=document.createElement('span'),open=document.createElement('button'),del=document.createElement('button');
  t.className='grow';t.append(m.name);const s=document.createElement('small');
  s.textContent=m.created.replace('T',' ').slice(0,16)+' · '+(m.triangles/1e6>=.1?(m.triangles/1e6).toFixed(1)+' M':Math.round(m.triangles/1e3)+'k')+' triangles · '+m.mb+' MB'+
   (m.edits?' · '+m.edits+' edits':'')+(m.measures?' · '+m.measures+' measurements':'')+(m.implants?' · '+m.implants+' implants':'');
  t.append(s);open.textContent='Open';open.onclick=()=>loadModel(m.id,m.name);
  del.className='x';del.textContent='✕';del.title='Move to Trash';
  del.onclick=()=>{if(confirm('Move “'+m.name+'” to the Trash?'))action('delete-model',{id:m.id}).then(refreshLibrary)};
  li.append(t,open,del);return li;
 }));
}
function updatePanel(s){
 hasVolume=!!s.shape;
 $('series').hidden=!s.groups.length;
 $('series').replaceChildren(new Option('Choose a CT series…','-1'),...s.groups.map((g,i)=>new Option((i+1)+'. '+g,i)));
 $('series').options[0].disabled=true;$('series').value=s.index;
 $('demo').hidden=s.demo&&!!s.shape;
 $('volume').textContent=s.shape?s.shape[0]+' slices  ·  '+s.spacing.map(n=>+n.toFixed(3)).join(' × ')+' mm':s.source==='saved'?'Saved model (no CT volume: threshold and HU probe unavailable)':s.groups.length?'Select one series to reconstruct.':'No volume loaded';
 $('editCount').textContent=s.edits?s.edits+(s.edits>1?' edits':' edit'):'';
 if(!s.shape){
  requestNo++;$('slice').hidden=true;$('slice').removeAttribute('src');$('sliceBadge').textContent='';
  if(sliceURL)URL.revokeObjectURL(sliceURL);
  return;
 }
 $('hu').value=s.hu;range($('hu'));$('value').value=s.hu+' HU';$('detail').value=s.detail;
 $('specks').value=s.specks;$('table').checked=s.table;
 $('report').textContent=s.report.length?'Removed before meshing: '+s.report.join(' · '):'';
 if(+$('sliceNo').max!==s.shape[0]-1||!s.model||version===-1){
  $('sliceNo').max=s.shape[0]-1;$('sliceNo').value=Math.floor(s.shape[0]/2);range($('sliceNo'));
 }
 showSlice();
}
let pollTimer,busyPoll=false,lastError='',offline=false,lastSaving='';
function pollSoon(){clearTimeout(pollTimer);pollTimer=setTimeout(poll,30)}
async function poll(){
 if(busyPoll)return;
 busyPoll=true;
 try{
  if(!key){if(!guest)$('task').textContent='Open the private link printed by the Mac launcher.';return}

  const token=key,seq=implantSeq,s=await api('state',{mrev,irev});
  if(key!==token)return;
  if(offline){offline=false;message('')}
  if(!guest){
   for(const id of ['clear','demo','open','series'])$(id).disabled=!!s.busy;
   for(const id of ['hu','detail','build','sliceNo','mask','specks','table','keepEdits'])$(id).disabled=!!s.busy||!s.shape;
   for(const id of ['pickRemove','pickKeep','applyCut','restore','eraser','brush','save','placePlate','placeScrew','placeCustom'])$(id).disabled=!!s.busy||!s.model;
   for(const b of document.querySelectorAll('[data-measure]'))b.disabled=!!s.busy||!s.model||(b.dataset.measure==='hu'&&!s.volume);
   $('undo').disabled=!!s.busy||!s.edits;
   if(s.busy&&pickMode)setPick(null);
   $('auto').checked=s.auto;$('manual').hidden=s.auto;$('usbState').textContent=s.usb;
   $('connect').disabled=!!s.busy||!s.model;
   if(s.linked!==linked){linked=s.linked;clearCode();$('linked').hidden=!linked;$('steps').hidden=linked;$('revoke').hidden=!linked}
   for(const ev of s.events)adjust(...ev);
   $('saveState').textContent=s.saving?s.saving+'…':s.saved;
  }
  if(s.error!==lastError){if(s.error)message(s.error);lastError=s.error}
  if(s.saved&&s.saving!==lastSaving&&!s.saving)note(s.saved);
  lastSaving=s.saving;
  $('status').textContent=s.streaming?'Mac rendering':guest?'Mac paired':linked?'Quest paired':'Mac online';
  if(!mirrored){
   $('loader').hidden=!s.busy;
   if(s.busy)$('task').textContent=s.busy;
  }
  if(s.version!==version){
   if(!guest)updatePanel(s);
   const keep=!!(s.model&&mesh&&s.frame===modelFrame);
   if(!s.model)dispose();
   $('kind').textContent=s.source==='demo'?'SYNTHETIC DEMO':s.source==='saved'?'SAVED MODEL':'DICOM CT';
   $('title').textContent=s.model?s.title||'Bone surface':'No model';
   if(!keep){$('stats').textContent='';selected=null}
   if(s.model){
    if(!keep){$('loader').hidden=false;$('task').textContent='Loading surface'}
    const buf=await (await api('mesh',{},true)).arrayBuffer();
    if(key!==token)return;
    $('stats').textContent=(s.volume?s.hu+' HU  ·  ':'')+showMesh(buf,keep)+(s.edits?'  ·  edited':'');$('loader').hidden=true;
    if(!guest)loadProxy(token);
    // Strokes the Mac has not applied yet stay erased locally.
    pendingErase=pendingErase.filter(e=>e.n>s.applied&&performance.now()-e.t<30000);
    for(const e of pendingErase)eraseLocal(e.pts,e.r);
    if(stroke?.kind==='erase')eraseLocal(stroke.pts,stroke.r);
    if(vrStroke?.kind==='erase')eraseLocal(vrStroke.pts,vrStroke.r);
    modelFrame=s.frame;
    s.measures??=measures;s.implants??=implants;      // redraw against the new surface and origin
   }
   version=s.version;
  }
  if(s.measures){measures=s.measures;mrev=s.mrev;drawMeasures();if(!guest)drawMeasureList()}
  if(s.implants&&(seq!==implantSeq||implantWrites))irev=-1;          // stale: refetch on the next poll
  else if(s.implants){implants=s.implants;irev=s.irev;if(selected&&!byId(selected))selected=null;drawImplants();showSelection()}
  $('vr').disabled=!ready||!mesh;$('ar').disabled=!arReady||!mesh;
  remote=s;
  if(s.library!==libraryRev&&(!guest||vrPage==='files'))refreshLibrary();
  $('refining').hidden=!s.refining;
 }catch(e){
  offline=true;message(e);
  if(guest&&key&&!replaced)endPair();
 }finally{
  busyPoll=false;clearTimeout(pollTimer);pollTimer=setTimeout(poll,streaming&&!guest?100:guest?950:440);
 }
}
poll();
if(!guest)loadCustomList();
// Test hook for simulated XR input (only with ?selftest in the address).
if(new URLSearchParams(location.search).has('selftest'))window.__bv={
 enter(){isVR=true;reset();root.scale.setScalar(scale*.48*vrSize);root.updateMatrixWorld(true)},
 tick(frame){vrControls(frame,1/72);root.scale.setScalar(scale*.48*vrSize);root.updateMatrixWorld(true)},
 info:()=>({tool:vrTool,brush:vrBrush,cut,axis:$('axis').value,pos:root.position.toArray(),size:vrSize,palette:palette.visible,brush3d:brushMesh.visible,laser:laser.visible,cursor:cursor.visible,laserLength:laser.scale.z,
  page:vrPage,collapsed,folded:folded(),pinned,xray,stemHead:!!stemHead,palettePos:palette.position.toArray(),selected,implants:implants.length,measures:measures.length,pending:pendingPts.length,hu:vrHU,library:library.length}),
 buttons:()=>buttons.filter(b=>b.visible).map(b=>({id:b.userData.id,p:b.getWorldPosition(new T.Vector3()).toArray(),label:labelOf(b.userData.id)})),
 surfacePoint(i){const p=mesh.geometry.attributes.position;return new T.Vector3().fromBufferAttribute(p,i%p.count).applyMatrix4(mesh.matrixWorld).toArray()},
 centre:()=>mesh.geometry.boundingSphere.center.clone().applyMatrix4(mesh.matrixWorld).toArray(),
 implantWorld:id=>implantObjs.get(id)?.getWorldPosition(new T.Vector3()).toArray(),
 paletteLocal:(x,y)=>new T.Vector3(x,y,0).applyMatrix4(palette.matrixWorld).toArray(),button:id=>{const b=buttons.find(b=>b.visible&&b.userData.id===id);return b&&{x:b.position.x,y:b.position.y,w:b.userData.w,h:PH}},
 implantAt:w=>implantAt(new T.Vector3(...w)),
 paletteCentre:()=>new T.Vector3(0,(PAGES[vrPage].length+1)*(PH+PG)/2,0).applyMatrix4(palette.matrixWorld).toArray(),
 hipReport:id=>hipReport(byId(id)),stemHead:id=>stemHeadLocal(byId(id)).applyMatrix4(mesh.matrixWorld).toArray(),
 origin:()=>origin.toArray(),
 nearestVertex(l){const P=mesh.geometry.attributes.position,N=mesh.geometry.attributes.normal,t=new T.Vector3(...l),v=new T.Vector3();let bi=0,bd=Infinity;
  for(let i=0;i<P.count;i++){const d=v.fromBufferAttribute(P,i).distanceToSquared(t);if(d<bd){bd=d;bi=i}}
  const n=new T.Vector3().fromBufferAttribute(N,bi).transformDirection(mesh.matrixWorld);
  return {p:v.fromBufferAttribute(P,bi).applyMatrix4(mesh.matrixWorld).toArray(),n:n.toArray(),d:Math.sqrt(bd)}},
 local:w=>mesh.worldToLocal(new T.Vector3(...w)).toArray(),world:l=>new T.Vector3(...l).applyMatrix4(mesh.matrixWorld).toArray(),grabbing:()=>[...igrabs.keys()].length,
 look(t,from=[0,0,0],fov=36){camera.fov=fov;camera.updateProjectionMatrix();camera.position.set(...from);camera.lookAt(new T.Vector3(...t));sizeMarks();renderer.render(scene,camera)},
 implantsData:()=>JSON.parse(JSON.stringify(implants)),
 Matrix4:T.Matrix4,Vector3:T.Vector3,Quaternion:T.Quaternion
};
