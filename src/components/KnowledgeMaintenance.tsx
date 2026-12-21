import React, { useEffect, useState } from 'react';
import { ArrowLeft, CalendarClock, RefreshCw, CheckCircle2, AlertTriangle, ClipboardCopy } from 'lucide-react';
import type { MaintenanceApprovalDraft } from '../types/approvals';
import { apiFetch } from '../utils/securityClient';
import type { MaintenanceDetail, MaintenanceNote, MaintenanceOverview, MaintenancePreview, MaintenanceSource } from '../types/maintenance';

const button = 'rounded-lg border border-cyan-500/35 bg-[#0b1930] text-cyan-100 px-3 py-2 text-xs font-medium hover:border-cyan-300 disabled:opacity-40 disabled:cursor-not-allowed';
const input = 'rounded-lg border border-cyan-500/25 bg-[#040d1b] px-3 py-2 text-sm text-slate-100';
const box = 'rounded-xl border border-cyan-500/20 bg-[#071321] p-4';
const date = (value: string | null) => value ? new Date(value).toLocaleString() : 'Never';
const labels = { unreviewed: 'Not reviewed', due: 'Review due', changed: 'Note changed', current: 'Reviewed' };
async function request<T>(url: string, body?: object): Promise<T> {
  const res = await apiFetch('/api/maintenance' + url, body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {});
  const value = await res.json();
  if (!res.ok) throw new Error(value.error || 'Maintenance request failed.');
  return value as T;
}

export function KnowledgeMaintenance({ onBack, onVaultChanged, initialNoteId, initialDraft, onStageApproval }: { onBack: () => void; onVaultChanged?: () => void; initialNoteId?: string | null; initialDraft?: MaintenanceApprovalDraft | null; onStageApproval?: (draft:MaintenanceApprovalDraft)=>void }) {
  const [overview,setOverview]=useState<MaintenanceOverview|null>(null);
  const [detail,setDetail]=useState<MaintenanceDetail|null>(null);
  const [filter,setFilter]=useState<'all'|'due'|'queued'|'current'>('due');
  const [query,setQuery]=useState('');
  const [page,setPage]=useState(0);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [findings,setFindings]=useState('');
  const [citations,setCitations]=useState<string[]>([]);
  const [preview,setPreview]=useState<MaintenancePreview|null>(null);
  const [excerpt,setExcerpt]=useState<{url:string;text:string|null}|null>(null);
  const [days,setDays]=useState(30);
  const resetDraft=()=>{setFindings('');setCitations([]);setPreview(null);setExcerpt(null);};
  const refresh=async()=>{
    const next=await request<MaintenanceOverview>('');
    setOverview(next);setDays(next.defaultDays);setPage(0);return next;
  };
  const run=async(action:()=>Promise<unknown>)=>{
    setBusy(true);setError('');setNotice('');
    try{await action();}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}
  };
  useEffect(()=>{void run(async()=>{
    const next=await refresh();
    if (initialNoteId) {
      if (!next.notes.some(note=>note.id===initialNoteId)) { setNotice('That note is no longer available in the current maintenance index.'); return; }
      setFilter('all');
      const d=await open(initialNoteId);
      if(initialDraft?.id===d.note.id && initialDraft.vaultId===next.vaultId && initialDraft.contentHash===d.note.contentHash){
        setFindings(initialDraft.findings);setCitations(initialDraft.sources.filter(url=>d.sources.some(s=>s.url===url)));
        setNotice('Draft restored. Preview again before approval.');
      }
    }
  });},[]);
  const base=(n:MaintenanceNote)=>({vaultId:overview?.vaultId,contentHash:n.contentHash});
  const endpoint=detail?'/'+encodeURIComponent(detail.note.id):'';
  const open=async(id:string)=>{const d=await request<MaintenanceDetail>('/'+encodeURIComponent(id));setDetail(d);resetDraft();return d;};
  const changeSettings=async(days:number|null,queued:boolean)=>{
    if(!detail)return;
    const d=await request<MaintenanceDetail>(endpoint+'/settings',{...base(detail.note),days,queued});
    setDetail(d);await refresh();setNotice(queued?'Queued for local review. Nothing was submitted to Hermes.':'Review settings saved.');
  };
  const check=async(source:MaintenanceSource)=>{
    if(!detail || !window.confirm('Check this one public source?\n'+source.url+'\nIts URL will be requested over the internet. No note text will be sent and no vault changes will be made.'))return;
    await run(async()=>{
      const result=await request<{source:MaintenanceSource;excerpt:string|null}>(endpoint+'/check',{...base(detail.note),url:source.url,confirmed:true});
      setDetail(d=>d?{...d,sources:d.sources.map(s=>s.url===source.url?result.source:s)}:d);
      setExcerpt({url:source.url,text:result.excerpt});setPreview(null);const next=await refresh();setDetail(d=>d?{...d,note:next.notes.find(n=>n.id===d.note.id)??d.note}:d);
      setNotice(result.source.status==='unavailable'?'Source unavailable. The last successful check and review date were preserved.':'Source checked. Compare the excerpt against your note before recording a review.');
    });
  };
  const copyResearch=async()=>{
    if(!detail)return;
    const urls=citations.length?citations:detail.sources.map(s=>s.url).slice(0,3);
    const prompt='Review these cited sources for changed or conflicting information. Consult only the listed pages (maximum '+urls.length+'). Report source URL, date, changed findings, and uncertainties. Return recommendations only; do not create or modify notes or files. Do not claim verification without actually checking a source.\n'+urls.join('\n');
    await navigator.clipboard.writeText(prompt);
    setNotice('Research instructions copied. Paste into a General task with a suitable read-only web research profile (not the storage-required Research workflow). Review the result here. No task was submitted.');
  };
  const notes=overview?.notes??[];
  const needsReview=(n:MaintenanceNote)=>n.status!=='current'||n.sourceAttention;
  const visible=notes.filter(n=>(filter==='all'||(filter==='due'&&needsReview(n))||(filter==='queued'&&n.queued)||(filter==='current'&&!needsReview(n)))&&[n.title,n.path].some(x=>x.toLowerCase().includes(query.toLowerCase())));
  const previewBody=()=>({...base(detail!.note),findings,sources:citations});
  return <div className="h-full min-h-0 min-w-0 overflow-y-auto overflow-x-hidden bg-[#040c1a]/60 p-4 space-y-4 text-slate-200 maintenance-viewport">
    <header className="flex flex-wrap justify-between items-center gap-3">
      <div className="flex items-center gap-3">
        <button className={button} aria-label="Back to Notes & Search" onClick={onBack} disabled={busy}><ArrowLeft className="w-4 h-4"/></button>
        <CalendarClock className="text-cyan-300 w-6 h-6"/>
        <div><h2 className="text-lg font-semibold text-white">Knowledge maintenance</h2><p className="text-xs text-slate-400">Local review queue and source freshness</p></div>
      </div>
      <button className={button} disabled={busy} onClick={()=>void run(async()=>{const response=await apiFetch('/api/vault/refresh-index',{method:'POST'});if(!response.ok)throw new Error('Index refresh failed.');const next=await refresh();if(detail&&next.vaultId===overview?.vaultId&&next.notes.some(n=>n.id===detail.note.id)){await open(detail.note.id);}else{setDetail(null);resetDraft();}})}><RefreshCw className="inline w-3.5 h-3.5 mr-1.5"/>Refresh index &amp; list</button>
    </header>
    {error&&<div role="alert" className="rounded-lg border border-red-500/40 bg-red-950/35 p-3 text-xs text-red-200"><AlertTriangle className="inline w-4 h-4 mr-2"/>{error}</div>}
    {notice&&<div role="status" className="rounded-lg border border-cyan-500/30 bg-cyan-950/20 p-3 text-xs text-cyan-100">{notice}</div>}
    {overview?.sample ? <section className={box}>Open or create your local vault in Vault &amp; Storage settings to begin maintaining notes.</section> : overview && <>
      <section className="grid grid-cols-2 gap-3 maintenance-summary">
        {[['Needs review',notes.filter(needsReview).length,'due'],['Queued',notes.filter(n=>n.queued).length,'queued'],['Reviewed',notes.filter(n=>!needsReview(n)).length,'current'],['Total notes',notes.length,'all']].map(([label,count,f])=><button key={String(f)} onClick={()=>{setFilter(f as typeof filter);setPage(0);}} aria-pressed={filter===f} className={box+' text-left hover:border-cyan-400 '+(filter===f?'!border-cyan-400/70':'')}><span className="text-xs text-slate-400">{label}</span><div className="text-2xl font-mono text-cyan-100 mt-1">{count}</div></button>)}
      </section>
      <section className={box+' flex flex-wrap items-center gap-3'}>
        <label htmlFor="maintenance-default" className="text-xs font-medium">Default review interval</label>
        <input id="maintenance-default" type="number" min={1} max={365} value={days} onChange={e=>setDays(Number(e.target.value))} className={input+' w-20'}/><span className="text-xs text-slate-400">days</span>
        <button className={button} disabled={busy||days<1||days>365||!Number.isInteger(days)||days===overview.defaultDays} onClick={()=>void run(async()=>{await request('/preferences',{vaultId:overview.vaultId,days});await refresh();if(detail)await open(detail.note.id);})}>Save interval</button>
        <p className="text-xs text-slate-400 flex-1">Edits do not count as reviews. Due dates and the queue work without internet or AI.</p>
      </section>
      <div className="grid grid-cols-1 min-w-0 gap-4 maintenance-columns">
        <section className={box+' min-w-0 space-y-3'}>
          <input aria-label="Filter notes" placeholder="Filter notes..." value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}} className={input+' w-full'}/>
          <p className="text-xs text-slate-400">{visible.length} matching indexed Markdown notes</p>
          {visible.length===0&&<div className="text-sm text-slate-400 py-6 text-center">No notes in this view.</div>}
          {visible.slice(page*30,page*30+30).map(n=><button key={n.id} disabled={busy} onClick={()=>void run(()=>open(n.id))} className={'block w-full text-left rounded-lg border p-3 space-y-1 hover:border-cyan-400 '+(detail?.note.id===n.id?'border-cyan-400 bg-cyan-950/40':'border-slate-700 bg-[#051020]')}>
            <div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-sm text-white break-words">{n.title}</strong><span className={'text-xs '+(!needsReview(n)?'text-emerald-300':'text-amber-300')}>{labels[n.status]}{n.sourceAttention?' · Source needs attention':''}{n.queued?' · Queued':''}</span></div>
            <div className="text-xs text-slate-400 break-all">{n.path}</div>
            <div className="text-[11px] text-slate-400">Last reviewed: {date(n.reviewedAt)}{n.dueAt?' · Due '+new Date(n.dueAt).toLocaleDateString():''}</div>
          </button>)}
          {visible.length>30&&<div className="flex justify-between"><button className={button} disabled={page===0} onClick={()=>setPage(p=>p-1)}>Previous</button><span className="text-xs self-center">{page+1} / {Math.ceil(visible.length/30)}</span><button className={button} disabled={(page+1)*30>=visible.length} onClick={()=>setPage(p=>p+1)}>Next</button></div>}
        </section>
        {detail?<section className={box+' space-y-4 min-w-0'}>
          <div className="flex flex-wrap justify-between gap-2 items-start"><div><h3 className="font-semibold text-white text-base break-words">{detail.note.title}</h3><p className="text-xs text-slate-400">Last edited: {date(detail.note.updatedAt)} · Last reviewed: {date(detail.note.reviewedAt)}</p></div>
          <button className={button} disabled={busy} onClick={()=>void run(()=>changeSettings(detail.note.customInterval?detail.note.intervalDays:null,!detail.note.queued))}>{detail.note.queued?'Remove from queue':'Queue review'}</button></div>
          <div className="flex gap-2 items-center flex-wrap"><label htmlFor="note-review-days" className="text-xs text-slate-300">Review interval</label><select id="note-review-days" disabled={busy} value={detail.note.customInterval?String(detail.note.intervalDays):'default'} onChange={e=>void run(()=>changeSettings(e.target.value==='default'?null:Number(e.target.value),detail.note.queued))} className={input}>
            <option value="default">Vault default ({overview.defaultDays} days)</option>{[...new Set([7,14,30,60,90,180,365,detail.note.intervalDays])].sort((a,b)=>a-b).map(d=><option key={d} value={d}>{d} days</option>)}</select></div>
          <details className="rounded-lg border border-slate-700 p-3" open><summary className="text-xs font-semibold cursor-pointer">Current note</summary><pre className="text-xs whitespace-pre-wrap break-words max-h-64 overflow-auto mt-2 text-slate-300">{detail.body}</pre></details>
          <div className="space-y-2"><h4 className="text-sm font-semibold text-white">Cited sources</h4><p className="text-xs text-slate-400">A first check establishes a fingerprint of readable page text (up to 32,000 characters for HTML), not proof of accuracy. Changes are flagged until acknowledged. Online checks are optional.</p>
            {!detail.networkAllowed&&<p className="text-xs text-amber-300">External checks are blocked by the current privacy policy. Local review is still available.</p>}
            {detail.sources.length===0&&<p className="text-xs text-slate-400">No supported public citations found (credentialed and query URLs are excluded).</p>}
            {detail.sources.map(s=><div key={s.url} className="rounded-lg border border-slate-700 p-3 space-y-1">
              <div className="flex flex-wrap items-start justify-between gap-2"><label className="text-xs flex items-start gap-2 min-w-0 flex-1"><input type="checkbox" checked={citations.includes(s.url)} disabled={busy} onChange={e=>{setCitations(v=>e.target.checked?[...v,s.url]:v.filter(url=>url!==s.url));setPreview(null);}}/><span className="break-all">{s.url}</span></label><button className={button} disabled={busy||!detail.networkAllowed} onClick={()=>void check(s)}>Check source</button></div>
              <p className="text-xs text-slate-400">{s.status.replace('_',' ')} · Last successful check: {date(s.successfulAt)} · Attempt: {date(s.checkedAt)}</p>
            </div>)}
            {detail.sources.length>0&&<button className={button} disabled={busy||!detail.networkAllowed||citations.length>10} onClick={()=>void run(copyResearch)}><ClipboardCopy className="inline w-3.5 h-3.5 mr-1.5"/>Copy research instructions</button>}
            {excerpt&&<div className="space-y-1 border border-slate-700 rounded-lg p-3"><h5 className="text-xs font-semibold">Latest source excerpt</h5><p className="text-xs text-slate-400 break-all">{excerpt.url}</p><pre className="whitespace-pre-wrap break-words text-xs max-h-56 overflow-auto">{excerpt.text??'Source unavailable.'}</pre></div>}
          </div>
          <div className="space-y-2 border-t border-cyan-500/20 pt-4"><h4 className="text-sm font-semibold text-white">Record review</h4><p className="text-xs text-slate-400">Enter verified findings, or leave blank to record a manual review without changing the note. The original note is preserved; updates are appended only after approval. Select checked citations above to acknowledge changes, including when no note update is needed.</p>
            <textarea aria-label="Verified findings" className={input+' w-full min-h-28'} value={findings} maxLength={12000} disabled={busy} placeholder="Updated facts, discrepancies, or limitations..." onChange={e=>{setFindings(e.target.value);setPreview(null);}}/>
            <button className={button} disabled={busy||citations.length>10} onClick={()=>void run(async()=>setPreview(await request<MaintenancePreview>(endpoint+'/preview',previewBody())))}>Preview review</button>
            {preview&&<div className="rounded-lg border border-cyan-500/35 bg-[#040d1b] p-3 space-y-2"><h5 className="text-xs font-semibold">Approval preview</h5>{onStageApproval&&<p className="text-xs text-slate-400">Send the preview to Approvals to confirm it. Temporary previews expire after 15 minutes and are cleared on browser reload, lock or vault switch.</p>}<pre className="text-xs whitespace-pre-wrap break-words max-h-56 overflow-auto text-cyan-100">{preview.append||'No Markdown changes. Record manual review date and clear the queue.'}</pre>{preview.acknowledgedSources.length>0&&<div className="text-xs text-slate-300 break-all">Acknowledge checked source baselines:<ul className="list-disc ml-4">{preview.acknowledgedSources.map(url=><li key={url}>{url}</li>)}</ul></div>}<div className="flex gap-2"><button className={button+' !border-emerald-500/60 !text-emerald-200'} disabled={busy} onClick={()=>{if(onStageApproval){onStageApproval({id:detail.note.id,title:detail.note.title,path:detail.note.path,vaultId:overview.vaultId,contentHash:detail.note.contentHash,findings,sources:citations,preview});return;}if(window.confirm('Approve this review? This records your verification and appends only the displayed findings.'))void run(async()=>{const result=await request<MaintenanceDetail>(endpoint+'/approve',{...previewBody(),...preview,confirmed:true});setDetail(result);resetDraft();await refresh();onVaultChanged?.();setNotice('Review recorded. Original note content preserved.');});}}><CheckCircle2 className="inline w-4 h-4 mr-1"/>{onStageApproval?'Send to Approvals':'Approve review'}</button><button className={button} disabled={busy} onClick={()=>setPreview(null)}>Cancel</button></div></div>}
          </div>
          <div className="border-t border-cyan-500/20 pt-3 space-y-1"><h4 className="text-sm font-semibold text-white">Review history</h4>{detail.history.length===0?<p className="text-xs text-slate-400">No reviews recorded.</p>:detail.history.map((h,i)=><p key={i} className="text-xs text-slate-400">{date(h.at)} · {h.outcome==='appended'?'Approved findings appended':'Manual review recorded'}</p>)}</div>
        </section>:<div className={box+' flex items-center justify-center text-sm text-slate-400 min-h-48'}>Select a note to review its freshness, sources and history.</div>}
      </div>
    </>}
  </div>;
}
