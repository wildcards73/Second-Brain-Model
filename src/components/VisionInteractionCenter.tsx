import React, { useEffect, useRef, useState } from 'react';
import { Camera, ShieldCheck, Link2, Square, Download } from 'lucide-react';
import { apiFetch } from '../utils/securityClient';
import { ImageAnalysisPanel } from './ImageAnalysisPanel';
import { SceneInspectionPanel } from './SceneInspectionPanel';
import type { SceneInspectionSnapshot } from '../types/sceneInspection';
import type { AnalysisImageMime } from '../types/imageAnalysis';

type Status = { adapters:{adapterId:string;label:string;available:boolean}[];
  state:'idle'|'pairing'|'connected'; occupied:boolean; pending:boolean; expiresAt?:number;
  inspectionEnabled:boolean; inspectionPending:boolean; inspection?:{id:string;inspectedAtMs:number};
  message?:string; frame?:{id:string;mime:string;width:number;height:number;capturedAtMs:number;sha256:string} };
type Frame = {id:string;mime:AnalysisImageMime;data:string};
const button = 'inline-flex items-center gap-2 rounded-lg border border-cyan-500/35 bg-[#0b1930] px-3 py-2 text-xs font-semibold text-cyan-100 hover:border-cyan-300 disabled:opacity-40';
const panel = 'rounded-xl border border-cyan-500/25 bg-[#071321] p-4 space-y-3';

export function VisionInteractionCenter({simulation,onVaultChanged,onOpenVaultNote}:{simulation:boolean;onVaultChanged?:()=>void;onOpenVaultNote?:(path:string)=>void}) {
  const [client] = useState(()=>crypto.randomUUID());
  const [status,setStatus] = useState<Status|null>(null);
  const [frame,setFrame] = useState<Frame|null>(null);
  const [inspection,setInspection] = useState<SceneInspectionSnapshot|null>(null);
  const [code,setCode] = useState('');
  const [reviewId,setReviewId] = useState<string|null>(null);
  const [reviewScene,setReviewScene]=useState<Pick<SceneInspectionSnapshot,'id'|'inspectedAtMs'>|null>(null);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const owned = useRef(false);
  const running = useRef(false);
  const epoch = useRef(0);
  const frameId = useRef('');
  const inspectionId=useRef('');
  const call = async <T,>(path:string,post=false,signal?:AbortSignal):Promise<T> => {
    const r = await apiFetch('/api/vision/'+path,{method:post?'POST':'GET',
      headers:{'X-Vision-Client':client,...(post?{'Content-Type':'application/json'}:{})},
      ...(post?{body:'{}'}:{}),signal,cache:'no-store'});
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || 'Vision request failed');
    return data as T;
  };
  useEffect(()=>{
    if(simulation) return;
    const controller = new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    const update = async () => {
      const n = epoch.current;
      try {
        if (!running.current) {
          const next = await call<Status>('status',false,controller.signal);
          if(controller.signal.aborted||n!==epoch.current||running.current)return;
          setStatus(next);
          if(next.state!=='pairing')setCode('');
          if(!next.frame){frameId.current='';setFrame(null);setReviewId(null);setReviewScene(null);}
          else if(next.frame.id!==frameId.current){
            const image=await call<Frame>('frame/'+encodeURIComponent(next.frame.id),false,controller.signal);
            if(!controller.signal.aborted&&n===epoch.current&&!running.current){frameId.current=image.id;setFrame(image);}
          }
          if(!next.inspection){inspectionId.current='';setInspection(null);}
          else if(next.inspection.id!==inspectionId.current){
            const snapshot=await call<SceneInspectionSnapshot>('inspection/'+encodeURIComponent(next.inspection.id),false,controller.signal);
            if(!controller.signal.aborted&&n===epoch.current&&!running.current){inspectionId.current=snapshot.id;setInspection(snapshot);}
          }
        }
      }catch(e){
        if(!controller.signal.aborted&&n===epoch.current){setStatus(null);setFrame(null);setReviewId(null);setReviewScene(null);frameId.current='';setInspection(null);inspectionId.current='';setCode('');setError(e instanceof Error?e.message:'Connection unavailable');}
      }finally{if(!controller.signal.aborted)timer=setTimeout(update,1200);}
    };
    void update();
    return ()=>{
      controller.abort();clearTimeout(timer);
      if(owned.current) void apiFetch('/api/vision/stop',{method:'POST',headers:{'X-Vision-Client':client,'Content-Type':'application/json'},body:'{}',keepalive:true}).catch(()=>{});
    };
  },[client,simulation]);
  const action = async (path:string) => {
    if(running.current)return;
    running.current=true;epoch.current++;setBusy(true);setError('');
    try{
      if(path==='pairing'){
        owned.current=true;
        const p=await call<{code:string}>('pairing',true);setCode(p.code);
      } else {
        await call(path,true);setCode('');
        if(path==='capture'||path==='stop'){setFrame(null);setReviewId(null);setReviewScene(null);frameId.current='';}
        if(path==='inspect'||path==='stop'){setInspection(null);inspectionId.current='';}
        if(path==='stop')owned.current=false;
      }
      setStatus(await call<Status>('status'));
    }catch(e){setError(e instanceof Error?e.message:'Action failed');}
    finally{running.current=false;setBusy(false);}
  };
  if(simulation)return <div className="p-4 text-sm text-slate-300">Vision &amp; Interaction is restricted to My Brain. Switch to a personal vault to connect an application.</div>;
  const image = frame && status?.frame?.id===frame.id ? 'data:'+frame.mime+';base64,'+frame.data : null;
  const currentInspection=inspection&&status?.inspection?.id===inspection.id?inspection:null;
  const reviewing=Boolean(image&&frame&&reviewId===frame.id&&(!reviewScene||currentInspection?.id===reviewScene.id));
  return <div className="h-full overflow-y-auto p-4 space-y-4 text-slate-200">
    <div className="flex items-center gap-2 text-sm text-cyan-200"><ShieldCheck className="size-5"/> Local camera and scene snapshots · Read-only · No automatic analysis or storage</div>
    <div className="grid gap-4 xl:grid-cols-[minmax(240px,320px)_minmax(0,1fr)]">
      <section className={panel}>
        <h2 className="font-semibold text-white">Applications</h2>
        {(status?.adapters??[{adapterId:'blender',label:'Blender',available:true},{adapterId:'unity',label:'Unity',available:false},{adapterId:'unreal',label:'Unreal Engine',available:false},{adapterId:'roblox',label:'Roblox Studio',available:false},{adapterId:'android-studio',label:'Android Studio',available:false}]).map(a=>
          <div key={a.adapterId} className="flex justify-between gap-2 rounded-md border border-slate-700/50 p-2 text-sm"><span>{a.label}</span><span className="text-xs text-slate-400">{a.available?'Camera adapter':'Planned'}</span></div>)}
        <h3 className="font-semibold text-sm text-white">Blender connection</h3>
        <p role="status" className="text-sm text-slate-300">{status?.state==='connected'?'Connected':status?.state==='pairing'?'Waiting for Blender':status?'Not connected':'Checking local service…'}</p>
        <button className={button} disabled={busy||!status||status.occupied} onClick={()=>void action('pairing')}><Link2 className="size-4"/> Generate pairing code</button>
        {code&&<div className="space-y-2"><p className="text-xs text-slate-400">Paste this one-use code into the Blender Second Brain panel within two minutes.</p><input className="w-full rounded bg-[#040d1b] p-2 font-mono text-xs text-white" aria-label="Pairing code" readOnly value={code} onFocus={e=>e.target.select()}/></div>}
        <button className={button} disabled={busy||!status||status.state==='idle'} onClick={()=>void action('stop')}><Square className="size-3"/> Stop &amp; clear</button>
        <p className="text-xs text-slate-400">Install adapters/blender/second_brain_vision.py from this repository. One connection, up to 15 minutes. Object interaction is not enabled.</p>
      </section>
      <section className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold text-white">Camera preview</h2><button className={button} disabled={busy||reviewing||status?.state!=='connected'||status.pending||status.inspectionPending} onClick={()=>void action('capture')}><Camera className="size-4"/> Request frame</button></div>
        {reviewing&&frame?<ImageAnalysisPanel key={frame.id+':'+(reviewScene?.id||'image')} liveCamera={{
          image:{name:'blender-camera-'+frame.id+(frame.mime==='image/png'?'.png':frame.mime==='image/jpeg'?'.jpg':'.webp'),mimeType:frame.mime,data:frame.data},
          commandId:frame.id,clientId:client,scene:reviewScene?{id:reviewScene.id,inspectedAtMs:reviewScene.inspectedAtMs}:undefined,onBack:()=>{setReviewId(null);setReviewScene(null);}
        }} onVaultChanged={onVaultChanged} onOpenVaultNote={onOpenVaultNote}/>:<>
        <div className="min-h-52 grid place-items-center rounded-lg border border-slate-700/50 bg-[#040d1b] overflow-hidden">
          {image?<img src={image} alt="Verified Blender scene camera capture" className="max-h-[65vh] max-w-full object-contain"/>:<p className="p-5 text-sm text-slate-400 text-center">Pair Blender, request a frame, then click Capture requested frame in its Second Brain panel.</p>}
        </div>
        {status?.message&&<p className="text-sm text-cyan-100" role="status">{status.message}</p>}
        {image&&status?.frame&&<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400"><span>{status.frame.width} × {status.frame.height} · {new Date(status.frame.capturedAtMs).toLocaleTimeString()}</span><a className={button} href={image} download={'blender-camera-'+status.frame.id+(frame?.mime==='image/png'?'.png':frame?.mime==='image/jpeg'?'.jpg':'.webp')}><Download className="size-4"/> Download snapshot</a></div>}
        {image&&frame&&<div className="flex flex-wrap gap-2">
          <button className={button} disabled={busy||status?.state!=='connected'} onClick={()=>{setReviewScene(null);setReviewId(frame.id);}}>Review with local AI</button>
          {currentInspection&&<button className={button} disabled={busy||status?.state!=='connected'||status.inspectionPending||status.pending} onClick={()=>{setReviewScene({id:currentInspection.id,inspectedAtMs:currentInspection.inspectedAtMs});setReviewId(frame.id);}}>Review image + scene with local AI</button>}
        </div>}
        {image&&currentInspection&&<p className="text-xs text-amber-200">The scene report and camera frame are independent snapshots. Re-inspect and recapture after scene changes before combining them.</p>}
        <p className="text-xs text-slate-400">Preview is held in memory only. Analyze with your selected local model, review findings, and explicitly approve saving visual memory. No automatic storage.</p>
        </>}
      </section>
    </div>
    <section className={panel}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h2 className="font-semibold text-white">Structured scene inspection</h2><p className="text-xs text-slate-400 mt-1">Read actual object properties from the paired Blender scene. No model calls, automatic storage or object modification.</p></div>
        <button className={button} disabled={busy||reviewing||status?.state!=='connected'||!status.inspectionEnabled||status.pending||status.inspectionPending}
          onClick={()=>{if(window.confirm('Request a bounded read-only inventory of the current Blender scene? Object, collection, material and bone names and numeric properties will be transferred locally. Nothing is saved or sent to an AI model.'))void action('inspect');}}>Request scene inspection</button>
      </div>
      {status?.state==='connected'&&!status.inspectionEnabled&&<p className="text-xs text-amber-200">This camera-only adapter still works. Install Blender bridge version 1.1.0 and pair again to inspect scene properties.</p>}
      {status?.inspectionPending&&<p role="status" className="text-sm text-cyan-100">Click Inspect requested scene in Blender within 30 seconds.</p>}
      {!status?.inspectionPending&&inspection&&status?.inspection?.id===inspection.id?<SceneInspectionPanel snapshot={inspection}/>:!status?.inspectionPending&&<p className="text-sm text-slate-400">No scene inspection received.</p>}
    </section>
    {error&&<p role="alert" className="rounded border border-amber-400/40 p-3 text-sm text-amber-200">{error}</p>}
  </div>;
}
