import {useEffect,useState} from 'react';
import {Check,ClipboardCheck,RotateCcw,RefreshCw,AlertTriangle} from 'lucide-react';
import {apiFetch} from '../utils/securityClient';
import type {OrganizerBatch,OrganizerChangesResponse,OrganizerFilePreview,OrganizerPreview,OrganizerProposal} from '../types/organizerChanges';

const button='inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed';
const normal=button+' border-cyan-500/30 bg-[#0b1930] text-cyan-100 hover:border-cyan-300';
const primary=button+' border-cyan-300/60 bg-cyan-500/25 text-white hover:bg-cyan-500/40';
const warning=button+' border-amber-500/40 bg-amber-500/10 text-amber-200';
const label=(p:OrganizerProposal)=>p.type==='move'?'Move to '+p.folder:p.type==='domain'?'Assign domain '+p.domainId:p.type==='tag'?'Add #'+p.tag.replace(/^#/,''):'Link to '+(p.targetTitle||p.targetNoteId);
const display=(s:string[])=>s.length?s.join(', '):'None';

function NoteDiff({file:f}:{file:OrganizerFilePreview}){
  const rows=[
    ['Path',f.before.relativePath,f.after.relativePath],
    ['Domain',f.before.domainId,f.after.domainId],
    ['Tags',display(f.before.tags),display(f.after.tags)],
    ['Links',display(f.before.links),display(f.after.links)],
  ].filter(([,a,b])=>a!==b);
  return <div className="rounded-lg border border-slate-700/60 bg-[#071323] p-3">
    <div className="text-sm font-semibold text-white break-words">{f.title}</div>
    <div className="text-[10px] text-slate-400 break-all mt-1">{f.noteId}</div>
    <div className="mt-2 space-y-2">{rows.map(([name,a,b])=><div key={name}>
      <div className="text-[10px] text-slate-400 uppercase tracking-wide">{name}</div>
      <div className="grid sm:grid-cols-2 gap-2 mt-1 text-xs break-all"><div className="rounded bg-slate-900/70 p-2"><span className="block text-[10px] text-slate-400">Before</span>{a}</div><div className="rounded bg-emerald-500/10 text-emerald-200 p-2"><span className="block text-[10px] text-emerald-300/70">After</span>{b}</div></div>
    </div>)}</div>
  </div>;
}

export function OrganizerChangesPanel({taskId,onVaultChanged,onDecisionChanged}:{taskId:string;onVaultChanged?:(batch:OrganizerBatch)=>void;onDecisionChanged?:()=>void}){
  const [data,setData]=useState<OrganizerChangesResponse|null>(null);
  const [selected,setSelected]=useState<number[]>([]);
  const [preview,setPreview]=useState<OrganizerPreview|null>(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const base='/api/hermes/organizer-changes/'+encodeURIComponent(taskId);
  const request=async<T,>(suffix='',body?:object):Promise<T>=>{
    const res=await apiFetch(base+suffix,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:undefined);
    const json=await res.json();if(!res.ok)throw new Error(json.error||'Request failed.');return json;
  };
  const load=async()=>{setBusy(true);setError('');setPreview(null);try{setData(await request<OrganizerChangesResponse>());setSelected([]);}catch(e){setError(e instanceof Error?e.message:'Unable to load changes.');}finally{setBusy(false);}};
  useEffect(()=>{let cancelled=false;setData(null);setSelected([]);setPreview(null);setError('');setBusy(true);void request<OrganizerChangesResponse>().then(next=>{if(!cancelled)setData(next);}).catch(e=>{if(!cancelled)setError(e instanceof Error?e.message:'Unable to load changes.');}).finally(()=>{if(!cancelled)setBusy(false);});return()=>{cancelled=true;};},[taskId]);
  const toggle=(i:number)=>{setSelected(prev=>prev.includes(i)?prev.filter(v=>v!==i):[...prev,i]);setPreview(null);setError('');};
  const createPreview=async(indices=selected)=>{setBusy(true);setError('');setPreview(null);try{setPreview(await request<OrganizerPreview>('/preview',{selected:indices}));}catch(e){setError(e instanceof Error?e.message:'Preview failed.');}finally{setBusy(false);}};
  const apply=async()=>{
    if(!preview||!window.confirm(preview.selected.length?'Apply exactly the selected changes to your local vault? All unchecked recommendations will be rejected. An undo snapshot is saved.':'Reject all recommendations for this review? No note will change.'))return;
    setBusy(true);setError('');try{
      const batch=await request<OrganizerBatch>('/apply',{selected:preview.selected,token:preview.token,confirmed:true});
      setData(prev=>({...prev!,batch}));setPreview(null);if(batch.status==='applied')onVaultChanged?.(batch);
    }catch(e){setError(e instanceof Error?e.message:'Application failed.');try{setData(await request<OrganizerChangesResponse>());}catch{};setPreview(null);}finally{setBusy(false);onDecisionChanged?.();}
  };
  const undo=async()=>{
    if(!window.confirm('Restore the exact pre-approval files? Undo will be refused if any affected file has changed.'))return;
    setBusy(true);setError('');try{const batch=await request<OrganizerBatch>('/undo',{confirmed:true});setData(prev=>({...prev!,batch}));onVaultChanged?.(batch);}
    catch(e){setError(e instanceof Error?e.message:'Undo failed.');try{setData(await request<OrganizerChangesResponse>());}catch{}}finally{setBusy(false);onDecisionChanged?.();}
  };
  const batch=data?.batch,proposals=data?.proposals??[];
  const recovery=!!batch&&['applying','undoing','recovery_required'].includes(batch.status);
  return <section className="rounded-xl border border-cyan-500/30 bg-[#040d1b] p-4 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-semibold text-white flex items-center gap-2"><ClipboardCheck className="size-4 text-cyan-300"/> Review &amp; Approve Changes</h4><button className={normal} onClick={()=>void load()} disabled={busy}><RefreshCw className="size-3"/> Refresh</button></div>
    {error&&<div role="alert" className="rounded border border-rose-500/30 bg-rose-500/10 p-2 text-xs text-rose-200">{error}</div>}
    {!data&&busy&&<p className="text-xs text-slate-400">Loading verified recommendations…</p>}
    {data?.unavailable&&<p className="text-xs text-amber-200">{data.unavailable}</p>}
    {batch?<div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs"><strong className={recovery?'text-amber-200':'text-emerald-200'}>{batch.status.replaceAll('_',' ')}</strong><span className="text-slate-400">{new Date(batch.updatedAt).toLocaleString()}</span><span className="text-slate-200">{batch.selected.length} approved · {batch.rejected.length} rejected</span></div>
      {recovery&&<div className="flex gap-2 text-xs text-amber-200"><AlertTriangle className="size-4 shrink-0"/>The batch was interrupted. Recovery restores originals only when known file contents match. No new reviews can be applied until resolved.</div>}
      {proposals.length>0&&<details className="text-xs text-slate-200"><summary className="cursor-pointer text-cyan-200">Individual decisions</summary><div className="mt-2 space-y-1">{proposals.map(p=><div key={p.index} className="flex justify-between items-start gap-2"><span className="break-words">{label(p)} · {p.title}</span><span className={batch.selected.includes(p.index)?'text-emerald-200 shrink-0':'text-slate-400 shrink-0'}>{batch.selected.includes(p.index)?'Approved':'Rejected'}</span></div>)}</div></details>}
      {batch.files.map(f=><NoteDiff key={f.noteId} file={f}/>)}
      {batch.newFolders.length>0&&<p className="text-xs text-slate-300">Folders in approved batch: {batch.newFolders.join(', ')}</p>}
      {(batch.status==='applied'||recovery)&&<button className={warning} disabled={busy} onClick={()=>void undo()}><RotateCcw className="size-3.5"/> {recovery?'Recover original files':'Undo approved batch'}</button>}
    </div>:data&&!data.unavailable?<>
      {proposals.length===0?<p className="text-xs text-slate-300">No actionable changes proposed.</p>:<>
        <div className="flex flex-wrap justify-between gap-2 items-center"><p className="text-xs text-slate-300">Choose individual recommendations. Nothing is selected automatically.</p><span className="text-xs text-cyan-200">{selected.length} selected / {proposals.length}</span></div>
        <div className="space-y-2">{proposals.map(p=><label key={p.index} className={'flex gap-3 items-start rounded-lg border p-3 '+(p.blocked?'border-amber-500/20 bg-amber-500/5':selected.includes(p.index)?'border-cyan-400/50 bg-cyan-500/10':'border-slate-700/60 bg-[#071323] cursor-pointer')}>
          <input type="checkbox" className="accent-cyan-400 mt-1" checked={selected.includes(p.index)} disabled={busy||!!p.blocked} onChange={()=>toggle(p.index)}/>
          <div className="min-w-0"><div className="text-xs font-semibold text-white break-words">{label(p)}</div><div className="text-xs text-cyan-200 mt-1 break-words">{p.title}{p.priority!==undefined&&<span className="text-slate-400"> · Suggested priority {p.priority}</span>}</div><p className="text-xs text-slate-300 mt-1 break-words">{p.reason}</p>{p.blocked&&<div className="text-xs text-amber-200 mt-1">{p.blocked}</div>}</div>
        </label>)}</div>
        <div className="flex flex-wrap gap-2"><button className={primary} disabled={busy||!selected.length} onClick={()=>void createPreview()}>Preview {selected.length} selected</button><button className={normal} disabled={busy} onClick={()=>{setSelected([]);void createPreview([]);}}>Reject all</button></div>
        {preview&&<div className="border-t border-cyan-500/25 pt-3 space-y-3">
          <div className="text-xs text-slate-300">{preview.selected.length?preview.files.length+' note(s) will change. Unselected recommendations will be recorded as rejected.':'All recommendations will be rejected. No vault files will change.'}</div>
          {preview.newFolders.length>0&&<p className="text-xs text-cyan-200">Folders to create: {preview.newFolders.join(', ')}</p>}
          {preview.files.map(f=><NoteDiff key={f.noteId} file={f}/>)}
          <button className={primary} disabled={busy} onClick={()=>void apply()}><Check className="size-3.5"/>{preview.selected.length?'Confirm & apply':'Confirm rejection'}</button>
        </div>}
      </>}
    </>:null}
  </section>;
}
