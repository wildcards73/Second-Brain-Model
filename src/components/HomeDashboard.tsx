import React, { useEffect, useState } from 'react';
import { ArrowRight, Archive, CalendarClock, CheckCircle2, FilePlus2, FileText, Globe, ListTodo, MessageSquare, RefreshCw, ShieldCheck, AlertCircle, Clock3 } from 'lucide-react';
import type { ApprovalFocus } from '../types/approvals';
import type { HomeSummary, HomeTask } from '../types/home';
import type { CenterTab } from '../types/brain';
import { apiFetch } from '../utils/securityClient';

const panel = 'min-w-0 rounded-xl border border-cyan-500/20 bg-[#071321] p-4 space-y-3';
const link = 'inline-flex items-center gap-1.5 text-xs font-medium text-cyan-200 hover:text-white focus-visible:outline focus-visible:outline-cyan-300';
const row = 'flex w-full min-w-0 items-center justify-between gap-3 rounded-lg border border-slate-700/60 bg-[#040e1d] px-3 py-2.5 text-left hover:border-cyan-400/50 focus-visible:outline focus-visible:outline-cyan-300';
const time = (value:string) => new Date(value).toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const statusText = (status:string) => status.replaceAll('_',' ');
const attention = (task:HomeTask) => ['waiting_for_approval','waiting_for_clarification','unknown'].includes(task.status);

interface HomeDashboardProps {
  onNavigate: (page:CenterTab)=>void;
  onCreateNote: ()=>void;
  onOpenTask: (id:string)=>void;
  onOpenApprovals?: (focus?:ApprovalFocus)=>void;
  stagedApprovals?: number;
  onOpenMaintenance: (id?:string)=>void;
  onOpenNote: (path:string)=>void;
  revision: string;
}

function TaskRow({task,onOpen}:{task:HomeTask;onOpen:()=>void}) {
  return <button type="button" className={row} onClick={onOpen}>
    <span className="min-w-0">
      <span className="block text-sm font-medium text-slate-100 truncate">{task.title}</span>
      <span className="block text-xs text-slate-400 truncate mt-1">{task.profileLabel} · {time(task.updatedAt)}</span>
    </span>
    <span className={'shrink-0 text-xs capitalize '+(attention(task)?'text-amber-300':task.status==='running'?'text-cyan-200':task.status==='completed'?'text-emerald-300':'text-slate-400')}>{statusText(task.status)}</span>
  </button>;
}

export function HomeDashboardView({snapshot,loading,error,onRefresh,onNavigate,onCreateNote,onOpenTask,onOpenApprovals,stagedApprovals=0,onOpenMaintenance,onOpenNote}: Omit<HomeDashboardProps,'revision'> & {
  snapshot: HomeSummary | null; loading: boolean; error: string; onRefresh:()=>void;
}) {
  const tasks=snapshot?.tasks;
  const reviews=snapshot?.reviews;
  const decisions=(tasks?.attentionCount??0)+(reviews?.items.length??0)+(reviews?.recoveryCount??0)+stagedApprovals;
  const activeTasks = tasks?.active ?? [];
  const reviewItems = reviews?.items ?? [];
  const displayCount=(value:number|undefined)=>value===undefined?'—':String(value);
  const actions = [
    {label:'New note', icon:FilePlus2, description:'Capture something locally', action:onCreateNote, primary:true},
    {label:'Task Center', icon:ListTodo, description:'Research or organize', action:()=>onNavigate('tasks')},
    {label:'Ask & Chat', icon:MessageSquare, description:'Query your knowledge', action:()=>onNavigate('ask-chat')},
    {label:'Add a source', icon:Globe, description:'Web & YouTube', action:()=>onNavigate('sources-web')},
  ];
  return <div className="home-viewport h-full min-w-0 min-h-0 overflow-y-auto overflow-x-hidden p-4 lg:p-5 space-y-4 bg-[#040d1a] text-slate-200">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2 text-xs text-slate-400 min-w-0"><ShieldCheck className="size-4 text-emerald-300 shrink-0"/>
        <span>{snapshot?.sample?'Simulation vault':snapshot?'Local vault snapshot':'Local workspace'}{snapshot ? ' · '+time(snapshot.asOf):''}{loading&&snapshot?' · Refreshing…':''}</span>
      </div>
      <button type="button" onClick={onRefresh} disabled={loading} className="inline-flex items-center gap-2 rounded-lg px-3 py-2 border border-cyan-500/30 bg-[#0b1930] text-xs text-cyan-100 hover:border-cyan-300 disabled:opacity-50"><RefreshCw className={'size-3.5 '+(loading?'animate-spin':'')}/>Refresh Home</button>
    </div>
    <section aria-label="Start here" className="home-actions grid grid-cols-1 sm:grid-cols-2 gap-2.5">
      {actions.map(action=><button key={action.label} onClick={action.action} type="button" className={'min-w-0 flex items-center gap-3 rounded-xl border px-3.5 py-3.5 text-left transition-colors focus-visible:outline focus-visible:outline-cyan-300 '+(action.primary?'border-cyan-400/55 bg-cyan-500/15 hover:bg-cyan-500/25':'border-cyan-500/20 bg-[#07192b] hover:border-cyan-400/50')}>
        <span className={'rounded-lg p-2.5 shrink-0 '+(action.primary?'bg-cyan-400/15':'bg-cyan-950/60')}><action.icon className="size-5 text-cyan-200"/></span>
        <span className="min-w-0"><span className="block text-sm font-semibold text-white">{action.label}</span><span className="block text-xs mt-1 text-slate-400">{action.description}</span></span>
        <ArrowRight className="ml-auto size-4 text-cyan-200 shrink-0"/>
      </button>)}
    </section>
    {error && <div role="alert" className="flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-950/30 p-3 text-sm text-amber-100"><AlertCircle className="size-4 shrink-0 mt-0.5"/><span>{error}{snapshot?' Showing the previous snapshot.':''}</span></div>}
    {loading&&!snapshot && <p role="status" className="text-sm text-slate-400">Loading local dashboard…</p>}
    {snapshot?.sample && <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-4 text-sm text-amber-100">You're in Simulation. Switch to My Brain to see your personal notes, maintenance and agent activity.</div>}
    {!snapshot?.sample && <>
      <section aria-label="Workspace summary" className="home-metrics grid grid-cols-2 gap-2.5">
        {[
          {label:'Indexed Markdown',value:snapshot?.maintenance.total,icon:FileText,action:()=>onNavigate('vault-search'),color:'text-slate-100'},
          {label:'Needs review',value:snapshot?.maintenance.needsReview,icon:CalendarClock,action:()=>onOpenMaintenance(),color:'text-amber-200'},
          {label:'Queued tasks',value:tasks?.queuedCount,icon:ListTodo,action:()=>onNavigate('tasks'),color:'text-cyan-200'},
          {label:'Active tasks',value:tasks?.activeCount,icon:Clock3,action:()=>onNavigate('tasks'),color:'text-cyan-200'},
        ].map(metric=><button type="button" key={metric.label} onClick={metric.action} className="min-w-0 rounded-xl border border-cyan-500/20 bg-[#071321] p-3.5 text-left hover:border-cyan-400/50 focus-visible:outline focus-visible:outline-cyan-300">
          <span className="flex items-center gap-2 text-xs text-slate-400"><metric.icon className="size-4 shrink-0 text-cyan-300"/>{metric.label}</span>
          <span className={'block text-2xl font-semibold tabular-nums mt-2 '+metric.color}>{displayCount(metric.value)}</span>
        </button>)}
      </section>
      <div className="home-columns grid grid-cols-1 gap-3 items-start">
        <div className="min-w-0 space-y-3">
          <section className={panel} aria-label="Needs your attention">
            <div className="flex items-center justify-between gap-2"><h2 className="flex items-center gap-2 text-sm font-semibold text-white"><AlertCircle className="size-4 text-amber-300"/>Needs your attention</h2>{snapshot&&<span className="text-xs text-amber-200">{decisions} {decisions===1?'item':'items'}</span>}</div>
            {!snapshot ? <p className="text-xs text-slate-400">Awaiting local summary.</p> : <>
              {activeTasks.filter(attention).map(task=><TaskRow key={task.id} task={task} onOpen={()=>onOpenApprovals?onOpenApprovals({kind:'hermes',id:task.id}):onOpenTask(task.id)}/>)}
              {reviewItems.slice(0,5).map(review=><button type="button" key={review.taskId} className={row} onClick={()=>onOpenApprovals?onOpenApprovals({kind:'organizer',id:review.taskId}):onOpenTask(review.taskId)}>
                <span className="min-w-0"><span className="block text-sm font-medium text-white">Knowledge Organizer review</span><span className="block text-xs text-slate-400 mt-1">{review.proposalCount} {review.proposalCount===1?'recommendation':'recommendations'} available · {time(review.updatedAt)}</span></span>
                <span className="flex items-center gap-1 text-xs text-amber-200 shrink-0">Review <ArrowRight className="size-3.5"/></span>
              </button>)}
              {(reviews?.recoveryCount??0)>0&&<button type="button" className={row} onClick={()=>onNavigate('approvals')}><span className="text-sm font-medium text-amber-200">Organizer recovery needed</span><span className="text-xs text-amber-200">{reviews?.recoveryCount}</span></button>}
              {stagedApprovals>0&&<button type="button" className={row} onClick={()=>onNavigate('approvals')}><span className="text-sm font-medium text-white">Maintenance previews</span><span className="text-xs text-amber-200">{stagedApprovals} ready to inspect</span></button>}
              {!decisions&&<p className="flex items-start gap-2 text-sm text-slate-400"><CheckCircle2 className="size-4 shrink-0 text-emerald-300 mt-0.5"/>No pending decisions in the checked snapshot.</p>}
              {!reviews?.available&&<p className="text-xs text-slate-400">Organizer proposal summary is unavailable here. Use Task Center.</p>}
              {reviews?.moreCandidates&&<p className="text-xs text-slate-400">Only the latest 30 undecided reviews were checked. Older reviews remain in Task Center.</p>}
              {reviewItems.length>5&&<button className={link} type="button" onClick={()=>onNavigate('approvals')}>See other reviews in Approvals <ArrowRight className="size-3.5"/></button>}
            </>}
            <button className={link} type="button" onClick={()=>onNavigate('approvals')}>Open Approvals <ArrowRight className="size-3.5"/></button>
          </section>
          <section className={panel} aria-label="Knowledge maintenance">
            <div className="flex justify-between gap-2 items-center"><h2 className="flex items-center gap-2 text-sm font-semibold text-white"><Archive className="size-4 text-cyan-300"/>Knowledge maintenance</h2><button type="button" className={link} onClick={()=>onOpenMaintenance()}>Open <ArrowRight className="size-3.5"/></button></div>
            {snapshot ? <>
              <p className="text-xs text-slate-400">{snapshot.maintenance.needsReview} need review · {snapshot.maintenance.queued} queued · {snapshot.maintenance.reviewed} current</p>
              {snapshot.maintenance.items.map(note=><button className={row} type="button" key={note.id} onClick={()=>onOpenMaintenance(note.id)}>
                <span className="min-w-0"><span className="block truncate text-sm font-medium text-slate-100">{note.title}</span><span className="block truncate text-xs text-slate-400 mt-1">{note.path}</span></span>
                <span className="text-xs text-amber-200 shrink-0">{note.queued?'Queued':note.sourceAttention?'Source needs attention':note.status==='unreviewed'?'Not reviewed':note.status==='current'?'Reviewed':note.status==='changed'?'Note changed':'Review due'}</span>
              </button>)}
              {!snapshot.maintenance.items.length&&<p className="text-sm text-slate-400">No notes need maintenance right now.</p>}
            </> : <p className="text-xs text-slate-400">Awaiting local summary.</p>}
          </section>
        </div>
        <div className="min-w-0 space-y-3">
          <section className={panel} aria-label="Agent activity">
            <div className="flex justify-between gap-2 items-center"><h2 className="flex items-center gap-2 font-semibold text-sm text-white"><ListTodo className="size-4 text-cyan-300"/>Agent activity</h2><button type="button" onClick={()=>onNavigate('tasks')} className={link}>All tasks <ArrowRight className="size-3.5"/></button></div>
            {tasks ? <>
              {activeTasks.map(task=><TaskRow task={task} key={task.id} onOpen={()=>onOpenTask(task.id)}/>)}
              {tasks.queued.map(task=><TaskRow task={task} key={task.id} onOpen={()=>onOpenTask(task.id)}/>)}
              {!activeTasks.length&&!tasks.queued.length&&<p className="text-sm text-slate-400">No active or queued tasks.</p>}
              {!!tasks.recent.length&&<><p className="pt-2 border-t border-slate-700/50 text-xs font-medium text-slate-400">Recent history</p>{tasks.recent.map(task=><TaskRow task={task} key={task.id} onOpen={()=>onOpenTask(task.id)}/>)}</>}
              <p className="text-[11px] text-slate-500">Saved task states across your Hermes profiles, not a live connection. Open Task Center for monitoring.</p>
            </>:<p className="text-xs text-slate-400">Awaiting local summary.</p>}
          </section>
          <section className={panel} aria-label="Recent notes">
            <div className="flex justify-between gap-2 items-center"><h2 className="flex items-center gap-2 text-sm font-semibold text-white"><FileText className="size-4 text-cyan-300"/>Recent notes</h2><button type="button" className={link} onClick={()=>onNavigate('vault-search')}>All notes <ArrowRight className="size-3.5"/></button></div>
            {snapshot ? <>
              {snapshot.recentNotes.map(note=><button type="button" className={row} key={note.id} onClick={()=>onOpenNote(note.path)}><span className="min-w-0"><span className="block text-sm font-medium text-slate-100 truncate">{note.title}</span><span className="block text-xs text-slate-400 truncate mt-1">{note.path}</span></span><span className="shrink-0 text-xs text-slate-400">{time(note.updatedAt)}</span></button>)}
              {!snapshot.recentNotes.length&&<div className="space-y-2"><p className="text-sm text-slate-400">Your vault has no indexed notes yet.</p><button type="button" className={link} onClick={onCreateNote}>Create a note <ArrowRight className="size-3.5"/></button></div>}
            </>:<p className="text-xs text-slate-400">Awaiting local summary.</p>}
          </section>
        </div>
      </div>
    </>}
  </div>;
}

export function HomeDashboard(props:HomeDashboardProps) {
  const [snapshot,setSnapshot]=useState<HomeSummary|null>(null);
  const [error,setError]=useState('');
  const [loading,setLoading]=useState(true);
  const [refreshCounter,setRefreshCounter]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    setLoading(true);setError('');
    void (async()=>{
      try {
        const response=await apiFetch('/api/home/summary',{signal:controller.signal});
        if(!response.ok)throw new Error('Local dashboard unavailable. Retry or open the individual page.');
        const data=await response.json() as HomeSummary;
        if(!data || !data.maintenance || !data.reviews || !Array.isArray(data.recentNotes))throw new Error('Local dashboard response is incomplete.');
        if(!controller.signal.aborted)setSnapshot(data);
      }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Local dashboard unavailable.');}
      finally {if(!controller.signal.aborted)setLoading(false);}
    })();
    return ()=>controller.abort();
  },[props.revision,refreshCounter]);
  return <HomeDashboardView {...props} snapshot={snapshot} error={error} loading={loading} onRefresh={()=>setRefreshCounter(n=>n+1)}/>;
}
