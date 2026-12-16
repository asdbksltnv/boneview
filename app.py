"""Loopback-only workstation and separately paired headset endpoint."""
import argparse
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import sys
import threading
import time
import webbrowser
from http.server import ThreadingHTTPServer,BaseHTTPRequestHandler
from urllib.parse import urlsplit
import math
import re
import numpy as np
from reconstruction import Problem,phantom,scan,load,prepare,preview,Surface,Measurer,hu_probe,read_stl,unpack

ROOT=Path(__file__).resolve().parent
MAC=8765
QUEST=8766
HOST='127.0.0.1'
static={'/':'index.html','/ui.css':'ui.css','/viewer.js':'viewer.js',
        '/implants.js':'implants.js',
        '/vendor/three.module.min.js':'vendor/three.module.min.js',
        '/vendor/three.core.min.js':'vendor/three.core.min.js'}
lock=threading.RLock()
clock=time.monotonic

def find_adb():
    candidates=[str(ROOT/'platform-tools/adb'),shutil.which('adb'),str(Path.home()/'Library/Android/sdk/platform-tools/adb'),
                '/opt/homebrew/bin/adb','/usr/local/bin/adb']
    return next((x for x in candidates if x and os.path.isfile(x) and os.access(x,os.X_OK)),None)

usb_state='Checking USB'

def usb(quiet=False):
    """Forward headset port 8766 to this Mac over USB. Returns a short status."""
    global usb_state
    adb=find_adb()
    if not adb: raise Problem('ADB is missing. Install Android SDK Platform-Tools and try again.')
    try:
        devices=subprocess.check_output([adb,'devices'],timeout=10,stderr=subprocess.DEVNULL).decode().splitlines()[1:]
        entries=[line.split() for line in devices if line.strip()]
        if not entries: usb_state='No headset on USB'
        elif len(entries)>1: usb_state='Several USB devices: connect only the Quest'
        elif entries[0][1]=='unauthorized': usb_state='Allow USB debugging in the headset'
        elif entries[0][1]!='device': usb_state='Headset not ready ('+entries[0][1]+')'
        else:
            port='tcp:'+str(QUEST)
            mapped=subprocess.run([adb,'reverse','--list'],timeout=10,capture_output=True,text=True).stdout
            if f'{port} {port}' not in mapped:
                subprocess.run([adb,'reverse',port,port],check=True,timeout=10,capture_output=True)
            usb_state='USB connected'
            return usb_state
    except (OSError,subprocess.SubprocessError,IndexError) as exc:
        usb_state='USB setup failed'
        if not quiet: raise Problem('USB setup failed. Check Developer Mode, cable and debugging approval.') from exc
        return usb_state
    if not quiet: raise Problem(usb_state+'.')
    return usb_state

def usb_watch():
    """Keep the USB forward in place so a plugged-in headset connects without manual steps."""
    global usb_state
    while True:
        try: usb(quiet=True)
        except Problem: usb_state='ADB missing'
        time.sleep(3)

def picker():
    if sys.platform=='darwin':
        p=subprocess.run(['osascript','-e','POSIX path of (choose folder with prompt "Choose a CT DICOM folder for BoneView")'],
                         text=True,capture_output=True)
        if p.returncode:
            if '-128' in p.stderr: return None
            raise Problem('Could not open the macOS picker. Launch with --folder instead.')
        return p.stdout.rstrip('\n')
    from tkinter import Tk,filedialog
    win=Tk()
    win.withdraw()
    folder=filedialog.askdirectory()
    win.destroy()
    return folder

SAVE_DIR=ROOT/'Saved models'
IMPLANT_DIR=ROOT/'Implant models'
MEASURE_POINTS={'distance':2,'path':2,'angle':3,'lines':4,'part':1,'hu':1}
ID=re.compile(r'^[A-Za-z0-9_-]{1,24}$')
SPEC=re.compile(r'^[\w .,()+-]{1,60}$')

def finite(x,limit=1e5):
    x=float(x)
    if not math.isfinite(x) or abs(x)>limit: raise ValueError()
    return x

def vec(a,n=3):
    a=[finite(x) for x in a]
    if len(a)!=n: raise ValueError()
    return a

def clean_implant(it):
    """Validate an implant placed by the Mac or the headset (display-frame millimetres)."""
    if not isinstance(it,dict) or it.get('type') not in ('plate','screw','custom','cup','stem'): raise ValueError()
    out={'id':str(it['id']),'type':it['type'],'spec':str(it['spec']),'pos':vec(it['pos']),'quat':vec(it['quat'],4)}
    if not ID.match(out['id']) or not SPEC.match(out['spec']): raise ValueError()
    norm=math.sqrt(sum(x*x for x in out['quat']))
    if norm<1e-6: raise ValueError()
    out['quat']=[x/norm for x in out['quat']]
    if 'holes' in it:
        out['holes']=int(it['holes'])
        if not 2<=out['holes']<=24: raise ValueError()
    if 'length' in it: out['length']=min(200.,max(4.,finite(it['length'])))
    if 'contour' in it:
        c=it['contour']
        if not isinstance(c,list) or len(c)>400: raise ValueError()
        out['contour']=[round(min(40.,max(-40.,finite(x))),2) for x in c]
    if 'parent' in it and it['parent'] is not None:
        out['parent']=str(it['parent'])
        if not ID.match(out['parent']): raise ValueError()
    if 'hole' in it and it['hole'] is not None: out['hole']=int(it['hole'])
    if 'auto' in it: out['auto']=bool(it['auto'])
    if out['type']=='cup':
        out['size']=min(80.,max(30.,finite(it['size'])))
        out['incl']=min(90.,max(-90.,finite(it.get('incl',40))))
        out['antev']=min(90.,max(-90.,finite(it.get('antev',15))))
    if out['type']=='stem':
        if out['spec'] not in ('taper','cemented'): raise ValueError()
        out['size']=int(it['size'])
        if not 1<=out['size']<=12: raise ValueError()
        out['offset']='high' if it.get('offset')=='high' else 'std'
        out['headOffset']=min(15.,max(-10.,finite(it.get('headOffset',0))))
        out['version']=min(90.,max(-90.,finite(it.get('version',0))))
        if it.get('canal') is not None: out['canal']=min(40.,max(0.,finite(it['canal'])))
        if it.get('ref') is not None: out['ref']=vec(it['ref'])
    if out['type'] in ('cup','stem'):
        if 'head' in it: out['head']=min(60.,max(20.,finite(it['head'])))
        if it.get('side') in ('L','R'): out['side']=it['side']
        if it.get('native') is not None: out['native']=vec(it['native'])
        if it.get('nativeD') is not None: out['nativeD']=min(80.,max(0.,finite(it['nativeD'])))
        if it.get('axis') is not None: out['axis']=vec(it['axis'])
    return out

def clean_measure(m):
    """Validate a measurement read back from a saved model."""
    if not isinstance(m,dict) or m.get('kind') not in (*MEASURE_POINTS,'area'): raise ValueError()
    out={'id':str(m['id']),'kind':m['kind'],'text':str(m.get('text',''))[:160],
         'pts':[vec(p) for p in m['pts']][:600]}
    if not ID.match(out['id']) or not out['pts']: raise ValueError()
    if 'r' in m: out['r']=min(60.,max(.5,finite(m['r'])))
    if 'path' in m: out['path']=[vec(p) for p in m['path']][:400]
    if 'value' in m: out['value']=finite(m['value'],1e9)
    return out

def safe_name(name):
    name=re.sub(r'[^\w .,()+-]','',str(name)).strip(' .')[:60]
    return name

class Replaced(Problem):
    """A newer headset tab took over this connection."""

class Session:
    def __init__(self,save_dir=None,implant_dir=None):
        self.save_dir=Path(save_dir or SAVE_DIR)
        self.implant_dir=Path(implant_dir or IMPLANT_DIR)
        self.key=secrets.token_urlsafe(32)
        self.version=0
        self.vol=None
        self.models=None
        self.groups=[]
        self.selection=-1
        self.hu=350
        self.detail='balanced'
        self.specks=3
        self.table=True
        self.surface=None
        self.ops=[]             # the edit list the user asked for (applied in the background)
        self.applied=[]         # the edit list the current models show
        self.surface_id=0
        self.frame=0            # changes only when a different volume or saved model is shown (rebuilds keep it)
        self.source='none'      # demo | ct | saved | none
        self.title=''
        self.measures=[]
        self.mrev=0
        self.implants=[]
        self.irev=0
        self.measuring=''
        self.saving=''
        self.saved=''
        self.library=0
        self.auto=True          # connect the USB headset without a pairing code
        self.replaced=[]        # tokens superseded by a newer headset tab (they must not reconnect by themselves)
        self.refining=False     # full-resolution re-simplification after edits runs in the background
        self.wanted=None        # latest edit list waiting for refinement
        self.editing=False
        self.wake=threading.Event()
        self.edit_wake=threading.Event()
        self._measurer=(None,None)
        self.mqueue=[]          # measurements wait their turn instead of being refused
        self.measure_wake=threading.Event()
        self._stl={}
        threading.Thread(target=self.refiner,daemon=True).start()
        threading.Thread(target=self.editor,daemon=True).start()
        threading.Thread(target=self.measurer_loop,daemon=True).start()
        self.busy=''
        self.error=''
        self.clear_link()

    def clear_link(self):
        self.pin=self.guest=''
        self.until=self.stream=self.last_seen=0
        self.attempts=0
        self.frame_bytes=b''
        self.frame_id=0
        self.events=[]

    def new_frame(self,source,title):
        """A different model: edits, measurements and implants of the previous one do not apply."""
        self.vol=self.models=self.surface=None
        self.ops,self.applied=[],[]
        self.wanted=None
        self.measures,self.implants=[],[]
        self.mqueue=[]
        self.mrev+=1
        self.irev+=1
        self.frame+=1
        self.source,self.title=source,title
        self.version+=1

    def start(self,action,d,unlink=True):
        if self.busy: raise Problem('Wait for the current task to finish.')
        self.busy='Preparing volume'
        self.error=''
        if unlink: self.clear_link()
        threading.Thread(target=self.work,args=(action,d),daemon=True).start()

    def work(self,action,d):
        try:
            if action=='open':
                self.busy='Choose a CT folder on your Mac'
                folder=d.get('_folder') or picker()
                if not folder: return
                self.busy='Reading CT series'
                groups=scan(folder)
                with lock:
                    self.new_frame('none','')
                    self.groups=groups
                    self.selection=-1
                if len(groups)>1: return
                action='select'
                d={'index':0}
            if action=='load':
                self.busy='Loading saved model'
                meta,mac,quest=self.read_saved(d['id'])
                surface=Surface.saved(mac,quest,meta.get('detail','balanced'))
                with lock:
                    self.new_frame('saved',meta['name'])
                    self.groups=[]
                    self.selection=-1
                    self.hu=int(meta.get('hu',350))
                    self.detail=surface.quality
                    self.specks=meta.get('specks',3)
                    self.table=bool(meta.get('table',True))
                    self.measures=meta['measures']
                    self.implants=meta['implants']
                    self.surface,self.models=surface,(mac,quest)
                    self.surface_id+=1
                    self.version+=1
                return
            if action in ('demo','select'):
                with lock:
                    self.new_frame('demo' if action=='demo' else 'ct','Knee model' if action=='demo' else 'Bone surface')
                    self.selection=-1 if action=='demo' else int(d['index'])
                    if action=='demo': self.groups=[]
                self.busy='Generating synthetic knee' if action=='demo' else 'Checking slice geometry and reading CT pixels'
                v=phantom() if action=='demo' else load(self.groups[self.selection][1])
                with lock:
                    self.vol=v
                    self.hu=350
                    self.detail='balanced'
                    self.specks=3
                    self.table=True
                    self.version+=1
            if self.vol is None: raise Problem('Rebuilding needs the CT volume. Open the series again.')
            hu=int(d.get('hu',self.hu))
            detail=d.get('detail',self.detail)
            specks=d.get('specks',self.specks)
            table=d.get('table',self.table)
            keep=d.get('keep',True)
            if (not 80<=hu<=1800 or detail not in ('light','balanced','fine')
                or specks not in (0,3,10,30) or not isinstance(table,bool) or not isinstance(keep,bool)):
                raise Problem('Invalid reconstruction settings.')
            def progress(msg): self.busy=msg
            surface=prepare(self.vol,hu,detail,progress,specks,table)
            with lock: ops=list(self.ops) if keep and action=='build' else []
            models=None
            if ops:
                # Edits are in display millimetres, which do not depend on the threshold: replay them on the new surface.
                progress(f'Re-applying {len(ops)} edit{"s"*(len(ops)>1)} to the new surface')
                try: models=surface.refine(ops)
                except Problem:
                    ops=[]
                    self.error='The edits could not be re-applied at this threshold. Showing the unedited surface; Undo is not available for them.'
            if models is None: models=surface.apply()
            with lock:
                self.hu,self.detail,self.specks,self.table=hu,detail,specks,table
                self.surface,self.models,self.applied=surface,models,ops
                if not ops: self.ops=[]
                elif self.ops!=ops: self.edit_wake.set()       # edits made while rebuilding
                self.surface_id+=1
                self.version+=1
        except Problem as exc: self.error=str(exc)
        except Exception as exc:
            self.error=f'Could not process this series ({type(exc).__name__}). Check the input or try another CT.'
        finally: self.busy=''

    # ------------------------------------------------------------ editing
    def editor(self):
        """Apply the newest edit list to the current meshes. Requests never wait for each other and are never
        dropped: an eraser stroke sent while another edit is being applied is included in the next pass."""
        while True:
            self.edit_wake.wait()
            with lock:
                self.edit_wake.clear()
                surface,ops=self.surface,list(self.ops)
                if surface is None or ops==self.applied:
                    self.editing=False
                    continue
                self.editing=True
            err=''
            try: models=surface.apply(ops)
            except Problem as exc: models,err=None,str(exc)
            except Exception as exc: models,err=None,f'Edit failed ({type(exc).__name__}).'
            with lock:
                if surface is self.surface:
                    if models is None:
                        if self.ops==ops: self.ops=list(self.applied)
                        self.error=err
                    else:
                        self.models,self.applied=models,ops
                        self.version+=1
                        self.wanted=(surface,ops)
                        self.wake.set()
                if self.surface is not None and self.ops!=self.applied: self.edit_wake.set()
                else: self.editing=False

    def refiner(self):
        """Re-simplify edited surfaces from full resolution and drop scraps. Only the newest edit list is applied."""
        while True:
            self.wake.wait()
            with lock:
                self.wake.clear()
                job,self.wanted=self.wanted,None
                self.refining=job is not None
            if not job: continue
            surface,ops=job
            try: models=surface.refine(ops) if ops else surface.apply()
            except Exception: models=None
            with lock:
                if models and surface is self.surface and ops==self.applied and self.wanted is None:
                    self.models=models
                    self.version+=1
                self.refining=self.wanted is not None

    def idle(self):
        return not (self.busy or self.editing or self.refining or self.wanted or self.ops!=self.applied)

    def wait_idle(self,timeout=300):
        end=clock()+timeout
        while clock()<end:
            with lock:
                if self.idle(): return True
            time.sleep(.05)
        return False

    def edit_request(self,d):
        """Edits from the Mac or the paired headset."""
        if not self.surface or not self.models: raise Problem('Finish the reconstruction first.')
        kind=d.get('op')
        if kind=='undo': ops=self.ops[:-1]
        elif kind=='restore': ops=[]
        elif kind in ('cut','remove','keep','erase'):
            if kind=='erase':
                pts=d['pts']
                if not isinstance(pts,list) or not 1<=len(pts)<=600: raise ValueError()
                r=float(d['r'])
                if not .5<=r<=60: raise ValueError()
                e={'op':'erase','pts':[vec(p) for p in pts],'r':r}
            else:
                e={'op':kind,'p':vec(d['p'])}
                if kind=='cut':
                    e['n']=vec(d['n'])
                    if math.hypot(*e['n'])<1e-6: raise ValueError()
                elif 'tolerance' in d:
                    e['tolerance']=min(30.,max(1.,float(d['tolerance'])))
            if len(self.ops)>=300: raise Problem('Edit limit reached. Save the model, load it and continue editing.')
            ops=self.ops+[e]
        else: raise Problem('Unavailable.')
        self.ops=ops
        self.editing=True
        self.error=''
        self.edit_wake.set()
        return {'edits':len(ops)}

    # ------------------------------------------------------------ measurement
    def measurer(self):
        mesh=self.models[0]
        if self._measurer[0] is not mesh: self._measurer=(mesh,Measurer(mesh))
        return self._measurer[1]

    def measure_request(self,d):
        action=d.get('action')
        if action=='clear':
            self.measures=[]
        elif action=='delete':
            self.measures=[m for m in self.measures if m['id']!=d.get('id')]
        elif action=='add':
            if not self.models: raise Problem('Finish the reconstruction first.')
            kind=d.get('kind')
            pts=d.get('pts')
            if not isinstance(pts,list): raise ValueError()
            if kind=='area':
                if not 1<=len(pts)<=600: raise ValueError()
                r=float(d['r'])
                if not .5<=r<=60: raise ValueError()
            elif kind in MEASURE_POINTS:
                if len(pts)!=MEASURE_POINTS[kind]: raise ValueError()
                r=0
            else: raise Problem('Unavailable.')
            if kind=='hu' and (self.vol is None or self.source=='saved'):
                raise Problem('HU probe needs the CT volume. Open the series, not a saved model.')
            if len(self.measures)+len(self.mqueue)>=100: raise Problem('Measurement limit reached. Clear some measurements.')
            if len(self.mqueue)>=20: raise Problem('Too many measurements waiting. Try again in a moment.')
            pts=[vec(p) for p in pts]
            self.mqueue.append((kind,pts,r,self.frame))
            self.measuring='Measuring'
            self.measure_wake.set()
            return {}
        else: raise Problem('Unavailable.')
        self.mrev+=1
        return {}

    def measurer_loop(self):
        while True:
            self.measure_wake.wait()
            with lock:
                self.measure_wake.clear()
                job=self.mqueue.pop(0) if self.mqueue else None
            if job and job[3]==self.frame and self.models: self.measure(*job[:3])
            with lock:
                if self.mqueue: self.measure_wake.set()
                else: self.measuring=''

    def measure(self,kind,pts,r):
        try:
            with lock:
                m=self.measurer()
                vol=self.vol
                frame=self.frame
            P=np.asarray(pts,'d')
            out={'id':secrets.token_hex(4),'kind':kind}
            if kind in ('distance','angle','lines','path','part'):
                P=m.xyz[[m.snap(p) for p in P]]
            if kind=='distance':
                value=float(np.linalg.norm(P[1]-P[0]))
                out['text']=f'{value:.1f} mm'
            elif kind=='path':
                value,path=m.path(P[0],P[1])
                out['path']=np.round(path,2).tolist()
                out['text']=f'≈ {value:.1f} mm along the surface (straight {np.linalg.norm(P[1]-P[0]):.1f} mm)'
            elif kind=='angle':
                a,b=P[0]-P[1],P[2]-P[1]
                if min(np.linalg.norm(a),np.linalg.norm(b))<1e-6: raise Problem('Pick three different points.')
                value=float(np.degrees(np.arccos(np.clip(a@b/np.linalg.norm(a)/np.linalg.norm(b),-1,1))))
                out['text']=f'{value:.1f}°'
            elif kind=='lines':
                a,b=P[1]-P[0],P[3]-P[2]
                if min(np.linalg.norm(a),np.linalg.norm(b))<1e-6: raise Problem('Each line needs two different points.')
                value=float(np.degrees(np.arccos(np.clip(abs(a@b)/np.linalg.norm(a)/np.linalg.norm(b),0,1))))
                out['text']=f'{value:.1f}° between lines'
            elif kind=='area':
                value,n=m.area(P,r)
                if not n: raise Problem('Paint directly on the surface to measure an area.')
                out['r']=r
                out['text']=f'{value:.0f} mm² ({value/100:.2f} cm²)'
            elif kind=='part':
                info=m.part(P[0])
                value=info['volume']/1000
                s=info['size']
                out['text']=(f'Volume {value:.2f} cm³{"" if info["closed"] else " (open surface, approximate)"} · '
                             f'area {info["area"]/100:.1f} cm² · {s[0]:.0f} × {s[1]:.0f} × {s[2]:.0f} mm (L–R × A–P × S–I)')
            elif kind=='hu':
                info=hu_probe(vol,P[0])
                value=info['hu']
                out['slice']=info['slice']
                out['text']=f'{info["hu"]:.0f} HU · peak {info["peak"]:.0f} HU within 3 mm'
            out['value']=round(float(value),3)
            out['pts']=np.round(P,2).tolist()
            with lock:
                if frame==self.frame:
                    self.measures=self.measures+[out]
                    self.mrev+=1
        except Problem as exc: self.error=str(exc)
        except Exception as exc: self.error=f'Measurement failed ({type(exc).__name__}).'

    def implant_request(self,d):
        action=d.get('action')
        if not self.models: raise Problem('Finish the reconstruction first.')
        if action=='set':
            batch=d['items'] if 'items' in d else [d['item']]          # a plate and its screws move together
            if not isinstance(batch,list) or not 1<=len(batch)<=40: raise ValueError()
            new=[clean_implant(x) for x in batch]
            ids={x['id'] for x in new}
            items=[x for x in self.implants if x['id'] not in ids]
            if len(items)+len(new)>200: raise Problem('Implant limit reached.')
            self.implants=items+new
        elif action=='delete':
            gone={str(x) for x in d.get('ids',[])}
            self.implants=[x for x in self.implants if x['id'] not in gone and x.get('parent') not in gone]
        elif action=='clear': self.implants=[]
        else: raise Problem('Unavailable.')
        self.irev+=1
        return {}

    def implant_models(self):
        if not self.implant_dir.is_dir(): return []
        return sorted(p.name for p in self.implant_dir.iterdir()
                      if p.suffix.lower()=='.stl' and p.is_file() and not p.is_symlink() and not p.name.startswith('.'))[:200]

    def implant_mesh(self,name):
        if name not in self.implant_models(): raise Problem('Implant model not found.')
        path=self.implant_dir/name
        if path.stat().st_size>120_000_000: raise Problem('Implant model file is too large (120 MB maximum).')
        stamp=(path.stat().st_mtime,path.stat().st_size)
        if self._stl.get(name,(None,))[0]!=stamp: self._stl[name]=(stamp,read_stl(path))
        return self._stl[name][1]

    # ------------------------------------------------------------ saved models
    def save_request(self,name):
        if not self.models: raise Problem('Finish the reconstruction first.')
        if self.saving: raise Problem('Already saving. Wait a moment.')
        base='Knee demo' if self.source=='demo' else re.sub(r' \d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d( \(\d+\))?$','',self.title or 'Model')
        name=safe_name(name) or safe_name(base+time.strftime(' %Y-%m-%d %H.%M.%S'))
        self.saving='Finishing edits before saving'
        self.saved=''
        threading.Thread(target=self.save,args=(name,),daemon=True).start()
        return {'name':name}

    def save(self,name):
        """Save the optimized model: waits until every queued edit is applied and the full-resolution refinement
        (re-simplification and scrap removal) has finished, then writes into its own folder atomically."""
        try:
            if not self.wait_idle(): raise Problem('Saving timed out while edits were still being applied.')
            with lock:
                if not self.models: raise Problem('Nothing to save.')
                mac,quest=self.models
                meta=dict(format=1,app='BoneView',name=name,created=time.strftime('%Y-%m-%dT%H:%M:%S'),
                          source={'demo':'Synthetic demo','ct':'DICOM CT','saved':'Saved model'}.get(self.source,'Model'),
                          series=(self.groups[self.selection][0] if self.source=='ct' and self.selection>=0 else ''),
                          hu=self.hu,detail=self.detail,specks=self.specks,table=self.table,edits=len(self.applied),
                          triangles=[len(unpack(mac)[1]),len(unpack(quest)[1])],
                          measures=list(self.measures),implants=list(self.implants))
            self.saving='Writing files'
            self.save_dir.mkdir(exist_ok=True)
            folder=self.save_dir/name
            n=2
            while folder.exists():
                folder=self.save_dir/f'{name} ({n})'
                n+=1
            tmp=self.save_dir/('.saving-'+secrets.token_hex(6))
            tmp.mkdir()
            try:
                (tmp/'mac.bin').write_bytes(mac)
                (tmp/'quest.bin').write_bytes(quest if quest is not mac else mac)
                (tmp/'model.json').write_text(json.dumps(meta,indent=1))
                os.replace(tmp,folder)
            except BaseException:
                shutil.rmtree(tmp,ignore_errors=True)
                raise
            with lock:
                self.saved=f'Saved “{folder.name}”'
                self.library+=1
        except Problem as exc: self.error=str(exc)
        except OSError as exc: self.error=f'Could not save the model ({exc.strerror or type(exc).__name__}).'
        finally: self.saving=''

    def saved_folder(self,ident):
        ident=str(ident)
        if not ident or ident.startswith('.') or '/' in ident or '\\' in ident or ident!=ident.strip(): raise Problem('Saved model not found.')
        folder=self.save_dir/ident
        if not folder.is_dir() or folder.is_symlink() or folder.parent!=self.save_dir: raise Problem('Saved model not found.')
        return folder

    def list_saved(self):
        out=[]
        if not self.save_dir.is_dir(): return out
        for folder in self.save_dir.iterdir():
            if folder.name.startswith('.') or not folder.is_dir() or folder.is_symlink(): continue
            try:
                meta=json.loads((folder/'model.json').read_text()[:5_000_000])
                size=sum((folder/f).stat().st_size for f in ('mac.bin','quest.bin'))
                out.append(dict(id=folder.name,name=str(meta.get('name',folder.name))[:80],created=str(meta.get('created',''))[:19],
                    source=str(meta.get('source',''))[:40],hu=meta.get('hu'),edits=int(meta.get('edits',0)),
                    triangles=meta.get('triangles',[0,0])[0],measures=len(meta.get('measures',[])),
                    implants=len(meta.get('implants',[])),mb=round(size/2**20,1)))
            except (OSError,ValueError,TypeError,AttributeError): continue
        return sorted(out,key=lambda m:m['created'],reverse=True)

    def read_saved(self,ident):
        folder=self.saved_folder(ident)
        try:
            meta=json.loads((folder/'model.json').read_text())
            mac=(folder/'mac.bin').read_bytes()
            quest=(folder/'quest.bin').read_bytes()
        except (OSError,ValueError) as exc: raise Problem('This saved model is incomplete or damaged.') from exc
        unpack(mac); unpack(quest)
        if quest==mac: quest=mac
        meta['name']=str(meta.get('name',folder.name))[:80]
        def valid(items,check):
            out=[]
            for x in items if isinstance(items,list) else []:
                try: out.append(check(x))
                except (ValueError,KeyError,TypeError,OverflowError): pass
            return out
        meta['measures']=valid(meta.get('measures'),clean_measure)
        meta['implants']=valid(meta.get('implants'),clean_implant)
        if meta.get('specks') not in (0,3,10,30): meta['specks']=3
        return meta,mac,quest

    def delete_saved(self,ident):
        folder=self.saved_folder(ident)
        trash=Path.home()/'.Trash'
        if sys.platform=='darwin' and trash.is_dir():
            shutil.move(str(folder),str(trash/f'BoneView {folder.name} {time.strftime("%H.%M.%S")}'))
        else: shutil.rmtree(folder)
        self.library+=1

    # ------------------------------------------------------------ requests
    def api(self,op,d,guest,key,body):
        now=clock()
        if self.guest and now-self.last_seen>35: self.clear_link()
        if guest and op=='pair':
            if self.auto and 'pin' not in d:
                # Automatic connection: the port is loopback-only and reaches the headset through USB forwarding.
                if self.busy or not self.models: raise Problem('Waiting for the Mac to finish the model.')
            else:
                if 'pin' not in d: raise Problem('Automatic connection is off. Enter the code shown on the Mac.')
                if not self.pin or now>self.until or self.attempts>=6: raise Problem('Request a new code on the Mac.')
                self.attempts+=1
                if not secrets.compare_digest(self.pin,str(d.get('pin',''))): raise Problem('Incorrect pairing code.')
            if self.guest: self.replaced=(self.replaced+[self.guest])[-8:]
            self.guest=secrets.token_urlsafe(32)
            self.pin=''
            self.last_seen=now
            return dict(token=self.guest)
        if guest and key and key in self.replaced:
            raise Replaced('BoneView is open in another headset tab. Tap here to use it in this tab.')
        expected=self.guest if guest else self.key
        if not expected or not secrets.compare_digest(expected,key): return None
        if guest: self.last_seen=now
        if op=='state':
            info=dict(version=self.version,model=bool(self.models),hu=self.hu,detail=self.detail,specks=self.specks,
                      table=self.table,demo=self.source=='demo',source=self.source,title=self.title,volume=self.vol is not None,
                      streaming=self.stream>now,surface=self.surface_id,frame=self.frame,edits=len(self.ops),
                      applied=len(self.applied),editing=self.editing,refining=self.refining,busy=self.busy,error=self.error,
                      measuring=self.measuring,saving=self.saving,saved=self.saved,library=self.library,
                      mrev=self.mrev,irev=self.irev)
            if d.get('mrev')!=self.mrev: info['measures']=self.measures
            if d.get('irev')!=self.irev: info['implants']=self.implants
            if not guest:
                info.update(linked=bool(self.guest),auto=self.auto,usb=usb_state,
                    groups=[name+f'  ·  {len(paths)} slices' for name,paths in self.groups],
                    index=self.selection,shape=list(self.vol.data.shape) if self.vol else None,
                    spacing=self.vol.spacing if self.vol else None,events=self.events,
                    report=self.surface.report if self.surface and self.models else [])
                self.events=[]
            return info
        if op=='mesh' and self.models: return ('application/octet-stream',self.models[1 if guest or d.get('lod')==1 else 0])
        # Shared by the Mac and the paired headset: editing, rebuilding at another threshold, measuring,
        # implant templating, saving and loading saved models. Opening folders, clearing and sharing stay on the Mac.
        if op=='edit': return self.edit_request(d)
        if op=='measure': return self.measure_request(d)
        if op=='implant': return self.implant_request(d)
        if op=='implant-models': return {'models':self.implant_models()}
        if op=='implant-mesh': return ('application/octet-stream',self.implant_mesh(str(d.get('name',''))))
        if op=='save': return self.save_request(d.get('name',''))
        if op=='models': return {'models':self.list_saved()}
        if op=='load':
            self.saved_folder(d.get('id'))
            self.start('load',{'id':d['id']},unlink=False)
            return {}
        if op=='build':
            if self.vol is None: raise Problem('Rebuilding needs the CT volume. Open the series again.')
            if guest: d={k:d[k] for k in ('hu','detail','specks','table') if k in d}|{'keep':True}
            self.start('build',d,unlink=False)
            return {}
        if guest:
            if op=='stream':
                self.stream=now+2
                if self.frame_bytes and self.frame_id!=int(d.get('last',-1)):
                    return ('image/jpeg',self.frame_bytes,{'X-Frame':str(self.frame_id)})
                return {}
            if op=='move' and self.stream>now:
                self.events=(self.events+[[max(-100,min(100,float(d.get(k,0)))) for k in ('dx','dy','zoom')]])[-40:]
                return {}
            if op=='stop':
                self.stream=0
                self.frame_bytes=b''
                return {}
            if op=='leave':
                self.clear_link()
                return {}
            raise Problem('Unavailable.')
        if op=='slice' and self.vol:
            i=max(0,min(len(self.vol.data)-1,int(d['i'])))
            return ('image/png',preview(self.vol,i,d.get('hu')))
        if op in ('open','select','demo'):
            if op=='select' and not 0<=int(d['index'])<len(self.groups): raise Problem('Choose a series.')
            if op=='open': d={}
            self.start(op,d)
        elif op=='delete-model': self.delete_saved(d.get('id'))
        elif op=='clear':
            if self.busy: raise Problem('Wait for the current task to finish.')
            self.clear_link()
            self.new_frame('none','')
            self.groups=[]
            self.selection=-1
            self.error=''
        elif op=='usb': usb()
        elif op=='code':
            if self.busy or not self.models: raise Problem('Finish the reconstruction first.')
            self.clear_link()
            self.pin=f'{secrets.randbelow(1000000):06d}'
            self.until=now+180
            return dict(pin=self.pin)
        elif op=='revoke':
            self.clear_link()
            self.auto=False
        elif op=='auto':
            if not isinstance(d.get('on'),bool): raise ValueError()
            self.auto=d['on']
            if not self.auto: self.clear_link()
        elif op=='frame':
            if self.stream>now and int(d['version'])==self.version and body.startswith(b'\xff\xd8'):
                self.frame_bytes=body
                self.frame_id+=1
        else: raise Problem('Unavailable.')
        return {}

session=Session()

class Handler(BaseHTTPRequestHandler):
    protocol_version='HTTP/1.1'
    def log_message(self,*args): pass
    def send_data(self,mime,data,extra=None,status=200):
        self.send_response(status)
        for k,v in {'Content-Type':mime,'Content-Length':str(len(data)),
            'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
            'Cross-Origin-Resource-Policy':'same-origin','X-Frame-Options':'DENY',
            'Content-Security-Policy':"default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
            **(extra or {})}.items(): self.send_header(k,v)
        self.end_headers()
        try: self.wfile.write(data)
        except (BrokenPipeError,ConnectionResetError): pass
    def answer(self,d,status=200):
        self.send_data('application/json',json.dumps(d).encode(),status=status)
    def valid(self):
        host=self.headers.get('Host','')
        port=self.server.server_port
        return host in (f'localhost:{port}',f'127.0.0.1:{port}') and self.headers.get('Origin','http://'+host)=='http://'+host
    def do_GET(self):
        path=urlsplit(self.path).path
        if not self.valid() or path not in static: return self.answer({},404)
        file=ROOT/'web'/static[path]
        self.send_data({'.js':'text/javascript','.css':'text/css','.html':'text/html; charset=utf-8'}[file.suffix],file.read_bytes())
    def do_POST(self):
        op=self.path.removeprefix('/api/')
        guest=self.server.server_port==QUEST
        if not self.valid() or 'X-BoneView' not in self.headers or not self.path.startswith('/api/'):
            self.close_connection=True
            return self.answer({},403)
        try:
            size=int(self.headers['Content-Length'])
            isframe=op=='frame' and not guest
            if not 0<=size<=(8_000_000 if isframe else 65536 if op in ('edit','measure','implant') else 4096):
                self.close_connection=True
                return self.answer({},413)
            body=self.rfile.read(size)
            d={'version':self.headers.get('X-Version')} if isframe else json.loads(body)
            if not isinstance(d,dict): raise ValueError()
            with lock: result=session.api(op,d,guest,self.headers['X-BoneView'],body)
            if result is None: return self.answer({'error':'Session ended. Pair again or reopen the Mac launch link.'},401)
            if isinstance(result,tuple): return self.send_data(*result)
            self.answer(result)
        except Replaced as e: self.answer({'error':str(e)},409)
        except Problem as e: self.answer({'error':str(e)},400)
        except (ValueError,KeyError,TypeError,OverflowError): self.answer({'error':'Invalid request.'},400)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--folder')
    parser.add_argument('--no-browser',action='store_true')
    args=parser.parse_args()
    try: servers=[ThreadingHTTPServer((HOST,p),Handler) for p in (MAC,QUEST)]
    except OSError as exc:
        if exc.errno!=48 and 'in use' not in str(exc): raise
        sys.exit(f'Port {MAC} or {QUEST} is already in use. BoneView may already be running: close that Terminal window '
                 f'(or press Ctrl+C there) and try again. To see what holds the port: lsof -nP -iTCP:{MAC} -iTCP:{QUEST}')
    for server in servers:
        threading.Thread(target=server.serve_forever,daemon=True).start()
    url=f'http://127.0.0.1:{MAC}/#'+session.key
    print('BoneView • Private Mac launch link (keep on this computer)\n'+url,flush=True)
    print('Press Ctrl+C to stop. For visualization only.',flush=True)
    threading.Thread(target=usb_watch,daemon=True).start()
    if args.folder: session.start('open',{'_folder':args.folder})
    else: session.start('demo',{})
    if not args.no_browser: webbrowser.open(url)
    try: threading.Event().wait()
    except KeyboardInterrupt:
        for server in servers: server.shutdown()
if __name__=='__main__': main()
