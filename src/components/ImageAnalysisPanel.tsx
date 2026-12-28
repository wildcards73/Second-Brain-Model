import React,{useEffect,useState} from 'react';
import {Image as ImageIcon, Search, Upload, Eye, CheckCircle2, ShieldCheck, Loader2, ExternalLink} from 'lucide-react';
import {IMAGE_PRESETS,isWholeImageRegion,suggestedVisionModel,visionModelBlockReason,type AnalysisImage,type AnalysisImageMime,type ImageAnalysisPreview,type WebImageCandidate,type ImageFindings,type ImagePreset,type ImageAnalysisMode,type ImageRegion,type ImageRegionInput,type SavedImageNote,type SavedImageTarget,type SourceComparison,type VisionModelStatus} from '../types/imageAnalysis';
import {prepareAnalysisRegion,ImageRegionViewer} from './ImageRegionViewer';
import {apiFetch} from '../utils/securityClient';

const box='min-w-0 rounded-xl border border-cyan-500/25 bg-[#071321] p-4 space-y-3';
const button='inline-flex items-center justify-center gap-2 rounded-lg border border-cyan-500/35 bg-[#0b1930] text-cyan-100 px-3 py-2 text-xs font-semibold hover:border-cyan-300 disabled:opacity-40 disabled:cursor-not-allowed';
const input='w-full rounded-lg border border-cyan-500/25 bg-[#040d1b] px-3 py-2 text-sm text-white placeholder:text-slate-500';
const primary=button+' !bg-cyan-500/15 !border-cyan-400/60';
async function imageRequest<T>(route:string,body?:object,signal?:AbortSignal,clientId?:string):Promise<T>{
  const headers:Record<string,string>={...(body?{'Content-Type':'application/json'}:{}),...(clientId?{'X-Vision-Client':clientId}:{})};
  const res=await apiFetch('/api/images/'+route,{...(body?{method:'POST',body:JSON.stringify(body)}:{}),headers,signal,cache:'no-store'});
  const data=await res.json();
  if(!res.ok)throw new Error(data.error||'Image request failed.');
  return data as T;
}
function toBase64(file:File):Promise<string>{
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]||'');
    reader.onerror=()=>reject(new Error('Unable to read this image.'));reader.readAsDataURL(file);
  });
}
type DocumentVisual = {
  image: AnalysisImage;
  onAdd: (review:ImageFindings, preview:ImageAnalysisPreview)=>void;
  onBack: ()=>void;
};
type LiveCamera = {image:AnalysisImage;commandId:string;clientId:string;scene?:{id:string;inspectedAtMs:number};onBack:()=>void};
export function ImageAnalysisPanel({documentVisual,liveCamera,initialPageUrl='',onVaultChanged,onOpenVaultNote}:{documentVisual?:DocumentVisual;liveCamera?:LiveCamera;initialPageUrl?:string;onVaultChanged?:()=>void;onOpenVaultNote?:(path:string)=>void}){
  const request=<T,>(route:string,body?:object,signal?:AbortSignal)=>imageRequest<T>(route,body,signal,liveCamera?.clientId);
  const [source,setSource]=useState<'file'|'web'|'saved'>(initialPageUrl?'web':'file');
  const [page,setPage]=useState(initialPageUrl);
  const [direct,setDirect]=useState('');
  const [results,setResults]=useState<{pageUrl:string;candidates:WebImageCandidate[]}|null>(null);
  const [image,setImage]=useState<AnalysisImage|null>(liveCamera?.image??documentVisual?.image??null);
  const [runtime,setRuntime]=useState<VisionModelStatus|null>(null);
  const [model,setModel]=useState('');
  const [preset,setPreset]=useState<ImagePreset>(documentVisual?'document':'general');
  const [analysisMode,setAnalysisMode]=useState<ImageAnalysisMode>('direct');
  const [resolution,setResolution]=useState<'balanced'|'original'>(liveCamera?'original':'balanced');
  const [region,setRegion]=useState<ImageRegion|null>(null);
  const [analyzedRegion,setAnalyzedRegion]=useState<ImageRegionInput|undefined>();
  const [savedNotes,setSavedNotes]=useState<SavedImageNote[]>([]);
  const [target,setTarget]=useState<SavedImageTarget|undefined>();
  const [targetNetworkAllowed,setTargetNetworkAllowed]=useState(true);
  const [reviewed,setReviewed]=useState<ImageFindings|null>(null);
  const [editing,setEditing]=useState(false);
  const [comparison,setComparison]=useState<SourceComparison|null>(null);
  const [compareMode,setCompareMode]=useState<'web'|'pasted'>('web');
  const [compareUrl,setCompareUrl]=useState('');
  const [compareText,setCompareText]=useState('');
  const [focus,setFocus]=useState(liveCamera?.scene?'Compare the visible image with the reported scene objects and properties. Identify possible discrepancies and useful improvements. Attribute each observation to its source.':liveCamera?'Describe the visible scene, objects, apparent shapes, and any visible issues. Separate observation from interpretation.':'');
  const [preview,setPreview]=useState<ImageAnalysisPreview|null>(null);
  const [privateNote,setPrivateNote]=useState(true);
  const [saved,setSaved]=useState<{relativePath:string;attachmentPath:string;reanalysis?:boolean}|null>(null);
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const [runtimeError,setRuntimeError]=useState('');
  useEffect(()=>{
    const controller=new AbortController();
    void request<VisionModelStatus>('model-status',undefined,controller.signal).then(data=>{
      if(!controller.signal.aborted){setRuntime(data);setModel(suggestedVisionModel(data));}
    }).catch(e=>{if(!controller.signal.aborted)setRuntimeError(e instanceof Error?e.message:'Local runtime unavailable.');});
    return ()=>controller.abort();
  },[]);
  const run=async(label:string,fn:()=>Promise<void>)=>{
    setBusy(label);setError('');
    try{await fn();}catch(e){setError(e instanceof Error?e.message:'Action failed.');}finally{setBusy('');}
  };
  const clearFinding=()=>{setPreview(null);setSaved(null);setReviewed(null);setEditing(false);setComparison(null);setAnalyzedRegion(undefined);};
  const select=(next:AnalysisImage,nextTarget?:SavedImageTarget,networkAllowed=true)=>{
    setImage(next);setRegion(null);clearFinding();setTarget(nextTarget);setTargetNetworkAllowed(networkAllowed);
    setPrivateNote(nextTarget?!networkAllowed:!next.imageUrl);setCompareUrl(next.pageUrl||'');setCompareText('');setCompareMode(next.pageUrl&&networkAllowed?'web':'pasted');
  };
  const refreshSaved=()=>void run('Reading saved image notes…',async()=>{const r=await request<{notes:SavedImageNote[]}>('saved');setSavedNotes(r.notes);});
  const loadSaved=(note:SavedImageNote)=>void run('Opening saved original image…',async()=>{
    const r=await request<{image:AnalysisImage;target:SavedImageTarget;networkAllowed:boolean}>('saved/load',{target:{id:note.id,contentHash:note.contentHash}});
    select(r.image,r.target,r.networkAllowed);
  });
  const cleaned=():ImageFindings=>{
    if(!reviewed)throw new Error('Analyze an image first.');
    const list=(lines:string[])=>lines.map(line=>line.trim()).filter(Boolean);
    const value={...reviewed,title:reviewed.title.trim(),summary:reviewed.summary.trim(),observations:list(reviewed.observations),interpretation:list(reviewed.interpretation),limitations:list(reviewed.limitations)};
    if(!value.title||!value.summary)throw new Error('A title and summary are required.');
    if([value.observations,value.interpretation,value.limitations].some(lines=>lines.length>12||lines.some(line=>line.length>1000)))throw new Error('Each findings list may contain up to 12 lines of 1,000 characters.');
    return value;
  };
  const editField=<K extends keyof ImageFindings,>(key:K,value:ImageFindings[K])=>{
    setReviewed(prev=>prev?{...prev,[key]:value}:prev);setComparison(null);
  };
  const loadFile=(file:File)=>void run('Reading image…',async()=>{
    setImage(null);setTarget(undefined);setRegion(null);clearFinding();
    if(file.size>5*1024*1024)throw new Error('Choose an image under 5 MiB.');
    const fallback:Record<string,AnalysisImageMime>={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp'};
    const mimeType=file.type||fallback[file.name.split('.').at(-1)?.toLowerCase()||''];
    if(!['image/png','image/jpeg','image/webp'].includes(mimeType))throw new Error('Choose a PNG, JPEG or WebP image.');
    select(await request<AnalysisImage>('prepare',{image:{name:file.name,mimeType,data:await toBase64(file)}}));
  });
  const discover=()=>{if(!window.confirm('Request this one public webpage?\n'+page+'\nOnly candidate image URLs and captions will be collected. No image will be downloaded yet.'))return;
    void run('Finding images…',async()=>{setResults(null);setImage(null);setTarget(undefined);setRegion(null);clearFinding();setResults(await request('discover',{url:page,confirmed:true}));});};
  const fetchImage=(url:string,pageUrl?:string,caption?:string)=>{
    if(!window.confirm('Download only this public image?\n'+url+'\nNo AI analysis will run until you choose Analyze image.'))return;
    void run('Downloading image…',async()=>{setImage(null);setTarget(undefined);setRegion(null);clearFinding();select(await request<AnalysisImage>('fetch',{url,pageUrl,caption,confirmed:true}));});
  };
  const refreshModels=()=>void run('Checking local vision models…',async()=>{
    setRuntimeError('');
    const data=await request<VisionModelStatus>('model-status');
    if(runtime&&runtime.endpoint!==data.endpoint){setModel(suggestedVisionModel(data));clearFinding();}
    else if(!model)setModel(suggestedVisionModel(data));
    setRuntime(data);
  });
  const rememberModel=(value:string|null)=>void run(value?'Saving preferred vision model…':'Clearing preferred vision model…',async()=>{
    if(!runtime)return;
    const data=await request<{preferredModel:string|null}>('model-preference',{endpoint:runtime.endpoint,model:value,confirmed:true});
    setRuntime(prev=>prev&&prev.endpoint===runtime.endpoint?{...prev,preferredModel:data.preferredModel}:prev);
  });
  const blocked=visionModelBlockReason(runtime,model);
  const selectedModel=runtime?.models.find(item=>item.id===model);
  const analyze=()=>{
    if(!image||!runtime||blocked)return;
    if(!window.confirm('Send '+(region?'only the selected crop':'the whole image')+(resolution==='balanced'?' (downscaled if larger than 1024 px per side)':' (original detail)')+(liveCamera?.scene?' AND the current bounded scene report (object names and numeric properties; independent timestamps)':'')+' to this direct local runtime?\n'+runtime.endpoint+'\nModel: '+model+
      (selectedModel?.capability!=='vision'?'\nVision capability not verified. Confirm this is a local vision-capable model.':'')+
      '\nVerify local vision support and no cloud forwarding. '+(analysisMode==='detailed'?'One local retry may occur if the model returns incomplete JSON. ':'Direct mode makes one request. ')+'Nothing will be saved yet.'))return;
    void run(analysisMode==='direct'?'Checking model and analyzing image…':'Checking model and running detailed analysis…',async()=>{
      clearFinding();
      const crop=liveCamera?undefined:await prepareAnalysisRegion(image,region,resolution==='balanced'?1024:null);
      const sourceInput=liveCamera?{captureId:liveCamera.commandId,...(liveCamera.scene?{inspectionId:liveCamera.scene.id}:{})}:{image,region:crop,target};
      const next=await request<ImageAnalysisPreview>('analyze',{...sourceInput,preset,analysisMode,model:model.trim(),endpoint:runtime.endpoint,focus,requireModelAvailable:true,confirmed:true});
      setAnalyzedRegion(crop);setPreview(next);setReviewed(next.findings);
    });
  };
  const verify=()=>{
    if(!image||!preview||!reviewed)return;
    if(!window.confirm(compareMode==='web'?'Fetch this single public source and compare its text locally?\n'+compareUrl+'\nThe image and findings go only to your local vision server.':'Compare this pasted excerpt with the reviewed findings using your local model? No webpage will be requested.'))return;
    void run('Comparing source with local model (may retry once)…',async()=>{
      setComparison(null);
      setComparison(await request<SourceComparison>('verify',{image,preview,region:analyzedRegion,reviewedFindings:cleaned(),mode:compareMode,sourceUrl:compareUrl.trim(),sourceText:compareMode==='pasted'?compareText:undefined,confirmed:true}));
    });
  };
  const save=()=>{
    if(!image||!preview||!reviewed||!window.confirm(target?'Append these approved findings to the existing image note? Earlier analysis and current note permissions are retained.':'Save the displayed findings and a copy of the image'+(preview.scene?' plus the scene inspection receipt (not raw scene JSON)':'')+' in the active local vault?\n'+(privateNote?'The note will be marked local-only.':'The note may be retrieved by agents or cloud providers according to your existing permissions.')))return;
    void run(target?'Appending approved image reanalysis…':'Saving local image note…',async()=>{
      const result=await request<{relativePath:string;attachmentPath:string;reanalysis?:boolean}>('save',{...(liveCamera?{}:{image,region:analyzedRegion,verification:comparison||undefined}),preview,reviewedFindings:cleaned(),privateNote:liveCamera?true:privateNote,confirmed:true});
      setSaved(result);setEditing(false);onVaultChanged?.();
      if(source==='saved'){const r=await request<{notes:SavedImageNote[]}>('saved');setSavedNotes(r.notes);}
    });
  };
  return <div className="space-y-4 min-w-0">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="text-lg font-semibold text-white flex items-center gap-2"><ImageIcon className="size-5 text-cyan-300"/>Image Analysis</h2><p className="text-xs text-slate-400 mt-1">Turn screenshots, diagrams, charts and photos into searchable knowledge.</p></div>
      <span className="text-xs text-emerald-300 flex items-center gap-1"><ShieldCheck className="size-4"/>Direct local vision only</span>
    </div>
    {error&&<div role="alert" className="rounded-lg border border-rose-500/40 p-3 text-sm text-rose-200">{error}</div>}
    {busy&&<div role="status" className="rounded-lg border border-cyan-500/30 p-3 text-sm text-cyan-100 flex items-center gap-2"><Loader2 className="size-4 animate-spin"/>{busy}</div>}
    <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] gap-4 items-start">
      <section className={box}>
        {liveCamera ? <div className="space-y-2">
          <h3 className="text-sm font-semibold text-cyan-100">Verified camera source</h3>
          {liveCamera.scene&&<p className="text-xs text-amber-200">Combined image + scene review · Inspection {new Date(liveCamera.scene.inspectedAtMs).toLocaleString()}. Both original camera pixels and the bounded scene report will be sent to the selected local model only. They are not synchronized; replacing either invalidates this review.</p>}
          <p className="text-xs text-slate-300">Analyze the original camera frame locally. Replacing the frame, disconnecting or expiry invalidates this review. Saving requires approval.</p>
          <button type="button" disabled={!!busy} className={button} onClick={()=>{
            if(!preview||saved||window.confirm('Discard unsaved camera findings and return to preview?')) liveCamera.onBack();
          }}>Back to camera preview</button>
        </div> : documentVisual ? <div className="space-y-2">
          <h3 className="text-sm font-semibold text-cyan-100 break-all">{documentVisual.image.name}</h3>
          <p className="text-xs text-slate-300">Select a region for a chart or diagram, or analyze the entire visual. Review findings before adding them to your draft.</p>
          <button type="button" disabled={!!busy} className={button} onClick={()=>{
            if(!preview || window.confirm('Discard these visual findings and return to the document?')) documentVisual.onBack();
          }}>Back to document</button>
        </div> : <>
        <h3 className="text-sm font-semibold text-white">Choose a source</h3>
        <div className="grid grid-cols-3 gap-2">{(['file','web','saved'] as const).map(s=><button type="button" key={s} disabled={!!busy} aria-pressed={source===s} className={source===s?primary:button} onClick={()=>{setSource(s);setImage(null);setTarget(undefined);setRegion(null);clearFinding();if(s==='saved')refreshSaved();}}>{s==='file'?'Import image':s==='web'?'Webpage image':'Saved images'}</button>)}</div>
        {source==='file'?<label className="block rounded-lg border border-dashed border-cyan-500/40 p-4 hover:border-cyan-300 text-sm cursor-pointer text-center text-cyan-100">
          <Upload className="size-5 mx-auto mb-2"/>Select a local image
          <span className="text-xs block text-slate-400 mt-2">PNG, JPEG or WebP · 5 MiB maximum · static raster</span>
          <input type="file" aria-label="Import image" accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp" disabled={!!busy} onChange={e=>{const f=e.target.files?.[0];if(f)loadFile(f);e.target.value='';}} className="sr-only"/>
        </label>:source==='web'?<>
          <label className="block text-xs text-slate-300">Public webpage URL<input type="url" className={input+' mt-1'} value={page} disabled={!!busy} onChange={e=>{setPage(e.target.value);setResults(null);}} placeholder="https://example.com/article"/></label>
          <button type="button" className={primary} disabled={!!busy||!page.trim()} onClick={discover}><Search className="size-4"/>Find page images</button>
          {results&&<div className="border border-slate-700 rounded-lg p-2 space-y-2 max-h-72 overflow-auto">
            <p className="text-xs text-slate-400">{results.candidates.length} candidate(s) from static HTML. Images are not loaded automatically.</p>
            {results.candidates.map(candidate=><button key={candidate.url} type="button" className="block w-full rounded-lg border border-slate-700 hover:border-cyan-400 p-2 text-left" disabled={!!busy} onClick={()=>fetchImage(candidate.url,results.pageUrl,candidate.caption)}>
              <span className="block text-xs font-medium text-cyan-100 break-words">{candidate.caption||'Image without caption'}</span>
              <span className="block text-[11px] text-slate-400 break-all mt-1">{candidate.url}</span>
            </button>)}
            {!results.candidates.length&&<p className="text-xs text-slate-400">No supported static image URLs found. Use a direct image URL or import a screenshot.</p>}
          </div>}
          <label className="block text-xs text-slate-300">Or enter a direct image URL<input type="url" className={input+' mt-1'} disabled={!!busy} value={direct} onChange={e=>setDirect(e.target.value)} placeholder="https://example.com/diagram.png"/></label>
          <button type="button" className={button} disabled={!!busy||!direct.trim()} onClick={()=>fetchImage(direct)}>Load image</button>
          <p className="text-xs text-slate-500">Online retrieval is optional and requires confirmation. Query URLs, redirects, private addresses and unsupported formats are blocked.</p>
        </>:<div className="space-y-2">
          <div className="flex items-center justify-between"><p className="text-xs text-slate-400">Previously saved image notes</p><button type="button" className={button} disabled={!!busy} onClick={refreshSaved}>Refresh</button></div>
          <div className="max-h-64 space-y-2 overflow-auto">{savedNotes.map(note=><button key={note.id} type="button" disabled={!!busy} aria-pressed={target?.id===note.id} onClick={()=>loadSaved(note)} className={'w-full text-left p-2 rounded-lg border '+(target?.id===note.id?'border-cyan-400/60 bg-cyan-500/10':'border-slate-700 hover:border-cyan-400/40')}>
            <span className="block text-sm text-cyan-100 break-words">{note.title}</span><span className="block text-[11px] text-slate-400 break-all">{note.relativePath}</span>
          </button>)}</div>
          {!savedNotes.length&&<p className="text-xs text-slate-400">No saved image notes found. Save an image first or refresh the Vault index.</p>}
          <p className="text-xs text-slate-400">Open the original attachment. Approved reanalyses append to the existing note, preserving earlier results and permissions.</p>
        </div>}
        </>}
        {image&&<div className="space-y-2 rounded-lg bg-[#040d1b] p-3 border border-slate-700">
          {liveCamera?<img className="max-h-80 max-w-full mx-auto object-contain" alt="Verified camera frame under review" src={'data:'+image.mimeType+';base64,'+image.data}/>:<ImageRegionViewer key={image.name+':'+image.data.slice(-64)+':'+image.data.length} image={image} region={region} disabled={!!busy} onRegion={next=>{setRegion(next);clearFinding();}}/>}
          <p className="text-sm font-medium text-white break-all">{image.name}</p>
          {image.caption&&<p className="text-xs text-slate-300 break-words">Source caption: {image.caption}</p>}
          {image.pageUrl&&<p className="text-xs break-all text-slate-400">{image.pageUrl}</p>}
          {image.imageUrl&&<p className="text-xs break-all text-slate-400">{image.imageUrl}</p>}
        </div>}
        <div className="space-y-2 border-t border-slate-700 pt-3">
          <h3 className="text-sm font-semibold text-white">Local vision model</h3>
          {runtimeError?<p className="text-xs text-amber-200">{runtimeError}</p>:runtime?<p className="text-xs text-slate-400 break-all">{runtime.endpoint}</p>:<p className="text-xs text-slate-400">Checking local configuration…</p>}
          <label className="block text-xs text-slate-300">Vision model<select aria-label="Vision model" className={input+' mt-1'} disabled={!!busy||!runtime} value={model} onChange={e=>{setModel(e.target.value);clearFinding();}}>
            <option value="">Choose a local vision model</option>
            {model&&!runtime?.models.some(m=>m.id===model)&&<option value={model}>{model} · not listed</option>}
            {runtime?.models.map(m=><option key={m.id} value={m.id} disabled={m.capability==='not-vision'}>{m.id} · {m.capability==='not-vision'?'No vision':m.capability==='vision'?'Vision':'Capability unknown'}{m.loaded===true?' · Loaded':m.loaded===false?' · Not loaded':''}</option>)}
          </select></label>
          {model&&runtime&&<p className={'text-xs '+(blocked?'text-amber-200':selectedModel?.capability==='vision'?'text-emerald-300':'text-amber-200')} role="status">{blocked|| (selectedModel?.capability==='vision'?'Vision supported · loaded':'Listed by local runtime; vision or load status not confirmed.')}</p>}
          {!model&&runtime&&<p className="text-xs text-slate-400">{blocked}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} disabled={!!busy} onClick={refreshModels}>Refresh status</button>
            <button type="button" className={button} disabled={!!busy||!!blocked||model===runtime?.preferredModel} onClick={()=>rememberModel(model)}>Remember model</button>
            {runtime?.preferredModel&&<button type="button" className={button} disabled={!!busy} onClick={()=>rememberModel(null)}>Clear preference</button>}
          </div>
          {runtime?.preferredModel&&<p className="text-xs text-cyan-200 break-all">Preferred: {runtime.preferredModel}</p>}
          {runtime?.inventorySource==='compatible'&&<p className="text-xs text-amber-200">This server exposes model IDs only. Select your known local vision model; listing does not prove image support or loading.</p>}
          <p className="text-xs text-slate-400">Models are detected automatically when this page opens and checked before analysis. No automatic download, model-load command or cloud fallback. Hermes model settings are unchanged.</p>
          <label className="block text-xs text-slate-300">Analysis mode<select className={input+' mt-1'} value={analysisMode} disabled={!!busy} onChange={e=>{setAnalysisMode(e.target.value as ImageAnalysisMode);clearFinding();}}><option value="direct">Direct analysis (recommended)</option><option value="detailed">Detailed analysis</option></select></label>
          <p className="text-xs text-slate-400">{analysisMode==='direct'?'Concise image review with one request. No extra prompt or forced JSON required.':'More thorough structured findings; may take longer and retry incomplete JSON once.'}</p>
          <label className="block text-xs text-slate-300">Analysis preset<select className={input+' mt-1'} value={preset} disabled={!!busy} onChange={e=>{setPreset(e.target.value as ImagePreset);clearFinding();}}>{IMAGE_PRESETS.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
          {!liveCamera&&<><label className="block text-xs text-slate-300">Analysis resolution<select className={input+' mt-1'} value={resolution} disabled={!!busy} onChange={e=>{setResolution(e.target.value as 'balanced'|'original');clearFinding();}}><option value="balanced">Balanced — up to 1024 px per side</option><option value="original">Original detail</option></select></label>
          <p className="text-xs text-slate-400">Balanced reduces large model inputs, keeping your original image unchanged. Use a selected region or Original detail for small labels.</p></>}
          <label className="block text-xs text-slate-300">What should the model look for? (optional)<textarea className={input+' mt-1 min-h-20 resize-y'} disabled={!!busy} maxLength={500} value={focus} onChange={e=>{setFocus(e.target.value);clearFinding();}} placeholder="Example: Explain the diagram, extract labels and read chart values."/></label>
          <button type="button" className={primary+' w-full'} disabled={!!busy||!image||!!blocked} onClick={analyze}><Eye className="size-4"/>{liveCamera?.scene?'Analyze image + scene':region?'Analyze selected region':'Analyze whole image'}</button>
        </div>
      </section>
      <section className={box}>
        <h3 className="text-sm font-semibold text-white">Review extracted knowledge</h3>
        {!preview||!reviewed?<div className="py-14 text-center text-sm text-slate-400"><ImageIcon className="size-8 mx-auto mb-3 text-slate-600"/>Select and analyze an image to preview the information.</div>:<>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0"><h4 className="text-base font-semibold text-white break-words">{reviewed.title}</h4><p className="text-xs mt-1 text-slate-400 break-all">{preview.model} · {preview.analysisMode==='direct'?'Direct analysis':'Detailed analysis'} · {new Date(preview.at).toLocaleString()} · {preview.region&&!isWholeImageRegion(preview.region)?'Selected region':'Whole image'}{preview.region?.renderWidth?' · '+preview.region.renderWidth+'×'+preview.region.renderHeight+' model input':''}</p></div>
            {!saved&&<div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={!!busy} onClick={()=>setEditing(!editing)}>{editing?'Done editing':'Edit findings'}</button>{JSON.stringify(reviewed)!==JSON.stringify(preview.findings)&&<button type="button" className={button} disabled={!!busy} onClick={()=>{setReviewed(preview.findings);setComparison(null);}}>Restore AI draft</button>}</div>}
          </div>
          {preview.scene&&preview.capture&&<div className="rounded-lg border border-cyan-500/25 p-3 text-xs space-y-1">
            <p className="font-semibold text-cyan-200">Independent evidence sources</p>
            <p>Camera captured: {new Date(preview.capture.capturedAtMs).toLocaleString()}</p>
            <p>Scene inspected: {new Date(preview.scene.inspectedAtMs).toLocaleString()} · Frame {preview.scene.frame} · {preview.scene.includedObjects} of {preview.scene.totalObjects} objects</p>
            <p className="text-amber-200">These are separate snapshots. Model statements are not verified scene properties; compare against Structured scene inspection below.</p>
          </div>}
          {preview.region&&analyzedRegion&&<details className="rounded-lg border border-slate-700 p-2"><summary className="cursor-pointer text-xs text-cyan-200">View exact analysis copy sent to model</summary><img className="max-h-60 max-w-full mt-2 mx-auto" alt="Analyzed image copy" src={'data:image/png;base64,'+analyzedRegion.data}/></details>}
          {editing?<div className="space-y-3">
            <label className="block text-xs text-slate-300">Title<input className={input+' mt-1'} maxLength={160} disabled={!!busy} value={reviewed.title} onChange={e=>editField('title',e.target.value)}/></label>
            <label className="block text-xs text-slate-300">Summary<textarea className={input+' mt-1 min-h-24'} maxLength={2500} disabled={!!busy} value={reviewed.summary} onChange={e=>editField('summary',e.target.value)}/></label>
            <label className="block text-xs text-slate-300">Visible text<textarea className={input+' mt-1 min-h-36 font-mono text-xs'} maxLength={9000} disabled={!!busy} value={reviewed.visibleText} onChange={e=>editField('visibleText',e.target.value)}/></label>
          </div>:<>
            <p className="text-sm text-slate-200 whitespace-pre-wrap break-words">{reviewed.summary}</p>
            <div className="border border-slate-700 rounded-lg p-3 space-y-2"><h4 className="text-xs font-semibold text-cyan-200">Visible text</h4><pre className="text-xs text-slate-200 whitespace-pre-wrap break-words max-h-60 overflow-auto">{reviewed.visibleText||'No separately transcribed text.'}</pre></div>
          </>}
          {([[preview.scene?'AI observations (image / scene report)':'Visible observations','observations'],['Interpretation (not verified fact)','interpretation'],['Limitations & uncertainties','limitations']] as const).map(([title,key])=><div key={key} className="space-y-2"><h4 className="text-xs font-semibold text-cyan-200">{title}</h4>{editing?<textarea aria-label={title} className={input+' min-h-24'} disabled={!!busy} value={reviewed[key].join('\n')} onChange={e=>editField(key,e.target.value.split('\n'))} placeholder="One item per line (up to 12)"/>:reviewed[key].filter(Boolean).length?<ul className="list-disc pl-5 space-y-1 text-sm text-slate-200">{reviewed[key].filter(Boolean).map((item,i)=><li key={i} className="whitespace-pre-wrap break-words">{item}</li>)}</ul>:<p className="text-xs text-slate-400">None reported.</p>}</div>)}
          {JSON.stringify(reviewed)!==JSON.stringify(preview.findings)&&<p className="text-xs text-cyan-200">Edited findings will be saved as user-corrected extraction.</p>}
          <p className="text-xs text-amber-200">Compare against the image before saving. Vision models may misread text or invent details. {liveCamera?'The review ends when this frame, included scene report or camera session expires.':'The original signed preview expires after 15 minutes.'}</p>
          {!liveCamera&&!documentVisual&&!saved&&<details className="rounded-lg border border-cyan-500/25 p-3 space-y-3" open={comparison?true:undefined}>
            <summary className="cursor-pointer font-semibold text-sm text-white">Compare with source text (optional)</summary>
            <p className="text-xs text-slate-400">Compare current findings with one public page, or paste a relevant excerpt from a paper or other document. This is an AI-assisted check, not a guarantee of correctness.</p>
            <div className="grid grid-cols-2 gap-2">{(['web','pasted'] as const).map(mode=><button key={mode} type="button" className={compareMode===mode?primary:button} disabled={!!busy||(mode==='web'&&!!target&&!targetNetworkAllowed)} aria-pressed={compareMode===mode} onClick={()=>{setCompareMode(mode);setComparison(null);}}>{mode==='web'?'Public webpage':'Paste excerpt'}</button>)}</div>
            {!!target&&!targetNetworkAllowed&&<p className="text-xs text-amber-200">Network checks are blocked by this note's privacy state. Paste text for an offline comparison.</p>}
            <label className="block text-xs text-slate-300">{compareMode==='web'?'Public source URL':'Citation URL (optional; not fetched)'}<input className={input+' mt-1'} disabled={!!busy} type="url" value={compareUrl} onChange={e=>{setCompareUrl(e.target.value);setComparison(null);}} placeholder="https://example.com/article"/></label>
            {compareMode==='pasted'&&<label className="block text-xs text-slate-300">Source excerpt<textarea className={input+' mt-1 min-h-28'} maxLength={12000} disabled={!!busy} value={compareText} onChange={e=>{setCompareText(e.target.value);setComparison(null);}} placeholder="Paste relevant paper or page text (no network request)."/></label>}
            <button type="button" className={primary} disabled={!!busy||(compareMode==='web'?!compareUrl.trim():!compareText.trim())} onClick={verify}>Compare using local AI</button>
            {comparison&&<div className="space-y-3 border-t border-slate-700 pt-3">
              <p className="text-xs text-amber-200">Review the comparison below. Quotes were checked for presence in the excerpt, not for whether they logically prove a claim.{comparison.truncated?' The webpage text was truncated.':''}</p>
              {([['Potential support',comparison.supported],['Potential conflicts',comparison.conflicts]] as const).map(([heading,items])=><div key={heading}><h4 className="font-semibold text-xs text-cyan-200 mb-1">{heading}</h4>{items.length?<ul className="space-y-2 text-sm text-slate-200">{items.map((item,i)=><li key={i}><p>{item.claim}</p><blockquote className="my-1 border-l border-cyan-500/50 pl-2 text-xs text-slate-400 whitespace-pre-wrap">{item.evidence}</blockquote></li>)}</ul>:<p className="text-xs text-slate-400">None reported.</p>}</div>)}
              <h4 className="font-semibold text-xs text-cyan-200">Unconfirmed</h4>{comparison.unconfirmed.length?<ul className="list-disc pl-5 text-sm space-y-1 text-slate-200">{comparison.unconfirmed.map((item,i)=><li key={i}>{item}</li>)}</ul>:<p className="text-xs text-slate-400">None reported.</p>}
              <details className="rounded border border-slate-700 p-2"><summary className="cursor-pointer text-xs text-cyan-200">Read source excerpt used for comparison</summary><pre className="mt-2 text-xs whitespace-pre-wrap break-words max-h-64 overflow-auto text-slate-200">{comparison.excerpt}</pre></details>
              <button type="button" className={button} disabled={!!busy} onClick={()=>setComparison(null)}>Remove comparison</button>
              <p className="text-xs text-slate-400">The comparison will be included in the approved note. Editing findings invalidates it.</p>
            </div>}
          </details>}
          {documentVisual ? <button type="button" disabled={!!busy} className={primary}
            onClick={()=>{try{documentVisual.onAdd(cleaned(),preview);}catch(e){setError((e as Error).message);}}}>
            Add reviewed findings to document
          </button> : !saved?<div className="rounded-lg border border-cyan-500/25 p-3 space-y-2">
            {liveCamera?<p className="text-xs text-emerald-200">{preview.scene?'Approved findings, original camera image and scene inspection receipt will be saved locally in Sources. Raw scene JSON is not retained.':'Camera findings and the original snapshot will be saved as local-only visual memory in Sources.'} No cloud or agent sharing is enabled by this action.</p>:target?<p className="text-xs text-slate-300">Append an approved reanalysis without changing the note's existing permissions or earlier findings.</p>:<label className="flex items-start gap-2 text-xs text-slate-200"><input type="checkbox" checked={privateNote} disabled={!!busy} onChange={e=>setPrivateNote(e.target.checked)}/><span>Mark this note local-only under the current privacy policy. Uncheck to use ordinary vault permissions.</span></label>}
            <button type="button" className={primary} disabled={!!busy} onClick={save}><CheckCircle2 className="size-4"/>{liveCamera?'Approve & save visual memory':target?'Approve & append reanalysis':'Approve & save to Sources'}</button>
          </div>:<div role="status" className="rounded-lg border border-emerald-500/40 p-3 text-xs space-y-2">
            <p className="text-emerald-200 flex items-center gap-1.5"><CheckCircle2 className="size-4"/>{saved.reanalysis?'Approved reanalysis appended to existing note':'Saved searchable Markdown note and local image copy'}</p><p className="text-slate-400 break-all">{saved.relativePath}</p><p className="text-slate-400 break-all">{saved.attachmentPath}</p>
            {saved.reanalysis&&<p className="text-slate-400">Reload the note from Saved images before starting another revision.</p>}
            {onOpenVaultNote&&<button type="button" className={button} onClick={()=>onOpenVaultNote(saved.relativePath)}>Open saved note <ExternalLink className="size-3.5"/></button>}
          </div>}
        </>}
      </section>
    </div>
  </div>;
}
