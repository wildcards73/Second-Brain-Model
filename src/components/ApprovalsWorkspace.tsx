import React, {useEffect, useState} from 'react';
import {ArrowRight, ClipboardCheck, RefreshCw, AlertCircle, History, ShieldCheck} from 'lucide-react';
import type {ApprovalFocus, ApprovalSummary, MaintenanceApprovalDraft} from '../types/approvals';
import type {OrganizerBatch} from '../types/organizerChanges';
import {apiFetch} from '../utils/securityClient';
import {OrganizerChangesPanel} from './OrganizerChangesPanel';

const panel='min-w-0 rounded-xl border border-cyan-500/20 bg-[#071321] p-4 space-y-3';
const button='rounded-lg border border-cyan-500/35 bg-[#0b1930] text-cyan-100 px-3 py-2 text-xs font-medium hover:border-cyan-300 disabled:opacity-40 disabled:cursor-not-allowed';
const row='block w-full min-w-0 rounded-lg border border-slate-700 bg-[#040d1b] p-3 text-left hover:border-cyan-400/60 focus-visible:outline focus-visible:outline-cyan-300';
const date=(value:string)=>new Date(value).toLocaleString();
const label=(status:string)=>status.replaceAll('_',' ');
const recovery=(status:string)=>['applying','undoing','recovery_required'].includes(status);
export interface ApprovalsProps {
  initialFocus: ApprovalFocus | null;
  drafts: MaintenanceApprovalDraft[];
  onDiscardDraft:(id:string)=>void;
  onOpenTask:(id:string)=>void;
  onOpenMaintenance:(id?:string, draft?:MaintenanceApprovalDraft)=>void;
  onVaultChanged:()=>void;
  onOrganizerVaultChanged:(batch:OrganizerBatch)=>void;
}
async function request<T>(url:string, body?:object, signal?:AbortSignal):Promise<T>{
  const res=await apiFetch(url,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{signal});
  const value=await res.json();
  if(!res.ok)throw new Error(value.error||'Request failed.');
  return value as T;
}
export function ApprovalsWorkspace(props:ApprovalsProps){
  const [snapshot,setSnapshot]=useState<ApprovalSummary|null>(null);
  const [focus,setFocus]=useState<ApprovalFocus|null>(props.initialFocus);
  const [tab,setTab]=useState<'pending'|'history'>('pending');
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [revision,setRevision]=useState(0);
  const refresh=()=>setRevision(n=>n+1);
  useEffect(()=>{
    const controller=new AbortController();
    setLoading(true);
    void request<ApprovalSummary>('/api/approvals/summary',undefined,controller.signal).then(next=>{
      if(!controller.signal.aborted)setSnapshot(next);
    }).catch(e=>{if(!controller.signal.aborted){setSnapshot(null);setError(e instanceof Error?e.message:'Unable to load approvals.');}})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[revision]);
  const act=async(fn:()=>Promise<void>)=>{
    setBusy(true);setError('');setNotice('');
    try{await fn();}catch(e){setError(e instanceof Error?e.message:'Action failed.');}
    finally{setBusy(false);refresh();}
  };
  const drafts=snapshot&&!snapshot.sample?props.drafts.filter(d=>d.vaultId===snapshot.vaultId):[];
  const hermes=snapshot?.hermes??[];
  const reviews=snapshot?.organizer.items??[];
  const history=snapshot?.organizer.history??[];
  const recoveries=history.filter(h=>recovery(h.status));
  const draft=drafts.find(d=>focus?.kind==='maintenance'&&focus.id===d.id);
  const task=hermes.find(t=>focus?.kind==='hermes'&&focus.id===t.id);
  const count=hermes.length+reviews.length+drafts.length+recoveries.length;
  const choose=(kind:ApprovalFocus['kind'],id:string)=>{setFocus({kind,id});setError('');setNotice('');};
  return <div className="h-full min-h-0 min-w-0 overflow-y-auto overflow-x-hidden bg-[#040d1a] p-4 lg:p-5 space-y-4 text-slate-200">
    <header className="flex flex-wrap justify-between gap-3 items-center">
      <div><h2 className="flex items-center gap-2 text-lg font-semibold text-white"><ClipboardCheck className="size-5 text-cyan-300"/>Approvals</h2><p className="text-xs text-slate-400 mt-1">Review proposed changes and agent requests before they are applied.</p></div>
      <button className={button} disabled={loading||busy} onClick={()=>{setError('');refresh();}}><RefreshCw className="inline size-3.5 mr-1.5"/>Refresh</button>
    </header>
    <div className="flex items-start gap-2 text-xs text-slate-300 rounded-lg border border-cyan-500/20 p-3"><ShieldCheck className="size-4 shrink-0 text-emerald-300"/>Nothing is approved automatically. This is a local snapshot{snapshot?' · '+date(snapshot.asOf):''}. Open Task Center to monitor live runs.</div>
    {error&&<div role="alert" className="rounded-lg border border-rose-500/40 bg-rose-950/35 p-3 text-sm text-rose-200">{error}</div>}
    {notice&&<div role="status" className="rounded-lg border border-emerald-500/35 p-3 text-sm text-emerald-200">{notice}</div>}
    {loading&&!snapshot&&<p role="status" className="text-sm text-slate-400">Loading saved decisions…</p>}
    {snapshot?.sample?<section className={panel}>Switch to My Brain to view local approvals.</section>:snapshot&&<>
      <div className="flex flex-wrap gap-2 border-b border-slate-700 pb-2">
        <button className={button+(tab==='pending'?' !border-cyan-300 !bg-cyan-950':'')} aria-pressed={tab==='pending'} onClick={()=>setTab('pending')}>Needs attention · {count}</button>
        <button className={button+(tab==='history'?' !border-cyan-300 !bg-cyan-950':'')} aria-pressed={tab==='history'} onClick={()=>setTab('history')}><History className="inline size-3.5 mr-1"/>Decision history</button>
      </div>
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(240px,0.8fr)_minmax(0,1.4fr)] items-start gap-3">
        <section className={panel}>
          {tab==='pending'?<>
            <h3 className="text-sm font-semibold text-white">Pending decisions</h3>
            {!count&&<p className="text-sm text-slate-400">No pending decisions in this snapshot.</p>}
            {recoveries.map(h=><button key={h.taskId} className={row} disabled={busy} onClick={()=>choose('organizer',h.taskId)}><span className="block text-sm text-amber-200">Organizer · {label(h.status)}</span><span className="text-xs text-slate-400">{date(h.updatedAt)}</span></button>)}
            {hermes.map(t=><button key={t.id} className={row} disabled={busy} onClick={()=>choose('hermes',t.id)}><span className="block text-sm text-white break-words">{t.title}</span><span className="block text-xs text-amber-200 mt-1">{t.profileLabel} · {label(t.status)}</span></button>)}
            {reviews.map(r=><button key={r.taskId} className={row} disabled={busy} onClick={()=>choose('organizer',r.taskId)}><span className="block text-sm text-white">Knowledge Organizer review</span><span className="block text-xs text-amber-200 mt-1">{r.proposalCount} actionable recommendation(s) · {date(r.updatedAt)}</span></button>)}
            {!snapshot.organizer.available&&<p className="text-xs text-slate-400">Organizer summary unavailable. Inspect the original task.</p>}
            {snapshot.organizer.moreCandidates&&<p className="text-xs text-slate-400">Only the latest 30 undecided Organizer reviews were checked; older reviews remain in Task Center.</p>}
            {drafts.map(d=><button key={d.id} className={row} disabled={busy} onClick={()=>choose('maintenance',d.id)}><span className="block text-sm text-white break-words">{d.title}</span><span className="block text-xs text-cyan-200 mt-1">Maintenance · {Date.now()-Date.parse(d.preview.at)>15*60*1000?'Preview expired':'Review preview ready'}</span></button>)}
            <div className="border-t border-slate-700 pt-3 space-y-2"><h3 className="text-sm text-white font-medium">Queued maintenance reviews</h3><p className="text-xs text-slate-400">Not ready for approval until you preview the review.</p>
              {snapshot.maintenance.filter(n=>!drafts.some(d=>d.id===n.id)).map(n=><button key={n.id} className={row} onClick={()=>props.onOpenMaintenance(n.id)}><span className="block text-sm text-white break-words">{n.title}</span><span className="text-xs text-slate-400 break-all">{n.path}</span></button>)}
              {!snapshot.maintenance.length&&<p className="text-xs text-slate-400">No queued maintenance reviews.</p>}
              <button className={button} onClick={()=>props.onOpenMaintenance()}>Open Maintenance <ArrowRight className="inline size-3.5"/></button>
            </div>
          </>:<>
            <h3 className="text-sm text-white font-semibold">Organizer decisions</h3>
            {!history.length&&<p className="text-xs text-slate-400">No recorded batches in this vault.</p>}
            {history.map(h=><button key={h.taskId} className={row} disabled={busy} onClick={()=>choose('organizer',h.taskId)}><span className="block text-sm capitalize text-white">{label(h.status)}</span><span className="text-xs text-slate-400">{date(h.updatedAt)}</span></button>)}
            <h3 className="text-sm text-white font-semibold border-t border-slate-700 pt-3">Maintenance reviews</h3>
            {!snapshot.maintenanceHistory.length&&<p className="text-xs text-slate-400">No recorded reviews.</p>}
            {snapshot.maintenanceHistory.map((h,i)=><button key={h.id+':'+i} className={row} onClick={()=>props.onOpenMaintenance(h.id)}><span className="block text-sm text-white break-words">{h.title}</span><span className="text-xs text-slate-400">{h.outcome==='appended'?'Findings appended':'Manual review recorded'} · {date(h.at)}</span></button>)}
            <p className="text-xs text-slate-400">Latest 100 local records of each kind. Hermes approve/deny decisions are kept in the original run activity.</p>
          </>}
        </section>
        <div className="min-w-0 space-y-3">
          {focus?.kind==='organizer'?<><div className="flex justify-end"><button className={button} onClick={()=>props.onOpenTask(focus.id)}>View original task <ArrowRight className="inline size-3.5"/></button></div><OrganizerChangesPanel key={focus.id} taskId={focus.id} onVaultChanged={props.onOrganizerVaultChanged} onDecisionChanged={refresh}/></>:
            focus?.kind==='hermes'?<section className={panel}>
              <h3 className="text-sm text-white font-semibold">{task?.title??'Hermes request'}</h3>
              {task?<><p className="text-xs text-slate-400">{task.profileLabel} · {label(task.status)}</p>
                {task.approvals.map(a=><div key={a.requestId+':'+a.generation} className="rounded-lg border border-amber-500/30 p-3 space-y-3">
                  <p className="text-sm whitespace-pre-wrap break-words">{a.description}</p>
                  <div className="flex gap-2 flex-wrap">
                    <button className={button+' !border-emerald-500/55'} disabled={busy||loading} onClick={()=>{if(window.confirm('Allow this specific action once?\n\n'+a.description))void act(async()=>{await request('/api/hermes/tasks/'+encodeURIComponent(task.id)+'/approval',{choice:'once',requestId:a.requestId,generation:a.generation,confirmed:true});setNotice('One-time approval submitted to Hermes.');});}}>Approve once</button>
                    <button className={button+' !border-rose-500/55'} disabled={busy||loading} onClick={()=>{if(window.confirm('Deny this specific tool action?'))void act(async()=>{await request('/api/hermes/tasks/'+encodeURIComponent(task.id)+'/approval',{choice:'deny',requestId:a.requestId,generation:a.generation,confirmed:true});setNotice('Denial submitted to Hermes.');});}}>Deny</button>
                  </div>
                </div>)}
                {!task.approvals.length&&<p className="text-sm text-amber-200">No safely displayable tool request is available. Inspect the full action in Task Center or Hermes.</p>}
              </>:<p className="text-sm text-slate-400">This request is no longer present in the latest saved snapshot.</p>}
              <button className={button} onClick={()=>props.onOpenTask(focus.id)}>Open Task Center <ArrowRight className="inline size-3.5"/></button>
            </section>:focus?.kind==='maintenance'&&draft?<section className={panel}>
              <h3 className="text-sm text-white font-semibold break-words">{draft.title}</h3>
              <p className="text-xs text-slate-400 break-all">{draft.path} · Previewed {date(draft.preview.at)}</p>
              <pre className="text-xs text-cyan-100 whitespace-pre-wrap break-words max-h-80 overflow-auto rounded-lg border border-slate-700 p-3">{draft.preview.append||'No Markdown changes. Record the manual review date and clear the queue.'}</pre>
              {!!draft.preview.acknowledgedSources.length&&<div className="text-xs text-slate-300 break-all">Acknowledge checked source baselines:<ul className="list-disc ml-4">{draft.preview.acknowledgedSources.map(url=><li key={url}>{url}</li>)}</ul></div>}
              <p className="text-xs text-slate-400">Previews are temporary and expire after 15 minutes. The server rechecks the note and reviewed sources at approval.</p>
              <div className="flex flex-wrap gap-2">
                <button className={button+' !border-emerald-500/55'} disabled={busy||loading||Date.now()-Date.parse(draft.preview.at)>15*60*1000} onClick={()=>{if(window.confirm('Approve this exact review preview? This records verification and appends only the displayed findings.'))void act(async()=>{await request('/api/maintenance/'+encodeURIComponent(draft.id)+'/approve',{vaultId:draft.vaultId,contentHash:draft.contentHash,findings:draft.findings,sources:draft.sources,...draft.preview,confirmed:true});props.onDiscardDraft(draft.id);props.onVaultChanged();setNotice('Maintenance review recorded.');});}}>Confirm review</button>
                <button className={button} disabled={busy} onClick={()=>props.onOpenMaintenance(draft.id,draft)}>Edit &amp; preview again</button>
                <button className={button+' !border-rose-500/55'} disabled={busy} onClick={()=>{if(window.confirm('Discard this temporary preview? The note and review queue will not change.'))props.onDiscardDraft(draft.id);}}>Discard preview</button>
              </div>
            </section>:<section className={panel}><AlertCircle className="size-5 text-cyan-300"/><p className="text-sm text-slate-400">Select a pending decision or recorded batch to inspect it. Maintenance previews can be sent here from the Maintenance workspace.</p></section>}
        </div>
      </div>
    </>}
  </div>;
}
