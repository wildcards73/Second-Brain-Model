import React,{useEffect,useRef,useState} from 'react';
import {GraduationCap} from 'lucide-react';
import {apiFetch} from '../utils/securityClient';
import type {HermesTask,HermesProfiles} from '../types/hermes';
import {StudyPanel} from './LearningAgent';
import {InteractiveLab} from './InteractiveLab';

type Props={openTask:(id:string)=>void;connections:()=>void};
type Row=Pick<HermesTask,'id'|'prompt'|'status'|'updatedAt'|'profileLabel'|'profileId'>&{legacy:boolean;parent?:string};
type Lessons={vault:string;items:Row[];turns:HermesTask[]};
const btn='rounded-lg border border-cyan-600/50 bg-cyan-950 px-3 py-2 text-sm text-cyan-100 hover:bg-cyan-800 disabled:opacity-40';
const field='w-full rounded-lg border border-slate-600 bg-slate-950 p-2 text-white';
const tabs=['Tutor chat','My courses','Interactive Lab'] as const;
async function request<T>(path:string,body?:object):Promise<T>{
  const response=await apiFetch('/api/hermes/'+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{cache:'no-store'});
  const data=await response.json();
  if(!response.ok)throw Error(data.error||'Could not load tutor data.');
  return data;
}

export function LearningWorkspace(props:Props){
  const [tab,setTab]=useState<typeof tabs[number]>('Tutor chat');
  const [draft,setDraft]=useState('');
  const [reset,setReset]=useState(0);
  function study(goal:string,question:string){
    if(draft.trim()&&!window.confirm('Replace your unsent tutor message with the lesson question?'))return;
    setDraft(('My goal is '+goal+'. Help me work through this question, one step at a time. '+question).slice(0,4000));
    setReset(n=>n+1);setTab('Tutor chat');
  }
  return <div className="h-full min-w-0 overflow-y-auto p-4 text-sm text-slate-200 lg:p-6">
    <div className="mx-auto max-w-6xl space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-xl font-semibold text-white"><GraduationCap className="text-cyan-300"/>Learning</h2>
        <nav aria-label="Learning sections" className="flex flex-wrap gap-2">{tabs.map(t=>
          <button key={t} className={tab===t?btn+' ring-1 ring-cyan-300':btn} aria-pressed={tab===t} onClick={()=>setTab(t)}>{t}</button>)}</nav>
      </header>
      <div hidden={tab!=='Tutor chat'}><TutorChat key={reset} {...props} draft={draft} setDraft={setDraft} visible={tab==='Tutor chat'}/></div>
      {tab==='My courses'&&<StudyPanel onStudy={study}/>}
      <div hidden={tab!=='Interactive Lab'}><InteractiveLab expanded/></div>
    </div>
  </div>;
}

function TutorChat({openTask,connections,draft,setDraft,visible}:Props&{draft:string;setDraft:(v:string)=>void;visible:boolean}){
  const [data,setData]=useState<Lessons>();
  const [profiles,setProfiles]=useState<HermesProfiles['profiles']>([]);
  const [profile,setProfile]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [warning,setWarning]=useState('');
  const [filter,setFilter]=useState('');
  const generation=useRef(0);
  const end=useRef<HTMLDivElement>(null);
  const turns=data?.turns??[];
  const last=turns.at(-1);
  const target=last?.profileId??profile;
  const tutor=profiles.find(p=>p.id===target);
  const waiting=!!last&&['submitting','running','stopping'].includes(last.status);
  const canReply=!last||(last.status==='completed'&&!last.outputTruncated&&!!last.output?.trim());
  const queued=last?.status==='queued';
  const contextCount=Math.min(3,turns.length-(queued?1:0));
  const rows=data?.items??[];
  const byId=new Map(rows.map(row=>[row.id,row]));
  function topic(row:Row){
    let current=row;
    for(let count=0;current.parent&&count<rows.length;count++){
      const parent=byId.get(current.parent);
      if(!parent)break;
      current=parent;
    }
    return current.prompt;
  }
  const query=filter.trim().toLowerCase();
  const children=new Set(rows.filter(r=>r.status==='completed').map(r=>r.parent));
  const recent=rows.filter(r=>query?r.prompt.toLowerCase().includes(query):!children.has(r.id));

  async function run(work:()=>Promise<void>){
    setBusy(true);setError('');setWarning('');
    try{await work();}catch(e){setError(e instanceof Error?e.message:'Unable to update tutor chat.');}
    finally{setBusy(false);}
  }
  async function load(id?:string){
    const seq=++generation.current;
    const result=await request<Lessons>('lessons'+(id?'?id='+encodeURIComponent(id):''));
    if(seq!==generation.current)return;
    if(data&&result.vault!==data.vault)throw Error('Vault changed. Reopen Learning.');
    setData(result);
  }
  function refresh(){
    void run(async()=>{
      await load(last?.id);
      const list=await request<HermesProfiles>('profiles');
      const options=list.profiles.filter(p=>p.purpose==='learning'&&p.keyConfigured);
      setProfiles(options);setProfile(old=>options.some(p=>p.id===old)?old:options[0]?.id||'');
    });
  }
  useEffect(()=>{refresh();return ()=>{generation.current++;};},[]);
  useEffect(()=>{if(visible)end.current?.scrollIntoView({block:'nearest'});},[visible,last?.id,last?.status]);
  useEffect(()=>{
    if(!waiting||!last||!visible||busy)return;
    let stopped=false;
    let timer:ReturnType<typeof setTimeout>;
    async function poll(){
      try{
        const result=await request<{connectionWarning?:string}>('tasks?detailId='+encodeURIComponent(last!.id));
        if(stopped)return;
        setWarning(result.connectionWarning||'');
        await load(last!.id);
      }catch(e){if(!stopped)setWarning(e instanceof Error?e.message:'Check Task Center for run status.');}
      if(!stopped)timer=setTimeout(poll,3500);
    }
    timer=setTimeout(poll,2500);
    return ()=>{stopped=true;clearTimeout(timer);};
  },[last?.id,waiting,visible,busy]);
  function choose(id?:string){
    if(draft.trim()&&!window.confirm('Discard the unsent message and switch lessons?'))return;
    void run(async()=>{await load(id);setDraft('');});
  }
  function send(){
    if(!data||!tutor||busy||(!queued&&(!draft.trim()||!canReply)))return;
    const message=queued?last!.prompt:draft.trim();
    if(!window.confirm('Check your answer or send to '+tutor.label+'? A recognized incorrect list lookup gets a local retry. Otherwise the request includes tutor instructions, your message and '+contextCount+' earlier exchange(s), shortened if long. Task history is saved locally. Hermes may retain sessions or execute unreported tools. Verify LM Studio, no cloud fallback and no MCP connections.\n\n'+message))return;
    void run(async()=>{
      const task=queued?last!:await request<HermesTask>('tasks',{prompt:message,toolScope:'tutor',profileId:tutor.id,lessonVault:data.vault,tutorParentId:last?.id});
      setDraft('');
      setData(old=>old?{...old,turns:queued?old.turns:[...old.turns,task]}:old);
      try{await request('tasks/'+task.id+'/start',{confirmed:true});}
      finally{await load(task.id);}
    });
  }
  return <div className="space-y-3">
    {error&&<p role="alert" className="text-amber-200">{error}</p>}
    {warning&&<p role="status" className="text-amber-200">{warning}</p>}
    <div className="grid min-w-0 gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]">
      <aside className="space-y-3 rounded-xl border border-cyan-900 bg-[#071528] p-3">
        <div className="flex justify-between gap-2"><button className={btn} disabled={busy} onClick={()=>choose()}>New lesson</button>
          <button className={btn} disabled={busy} onClick={refresh}>Refresh</button></div>
        <input className={field} aria-label="Find a lesson" placeholder="Find a question…" value={filter} onChange={e=>setFilter(e.target.value)}/>
        <p className="text-xs text-slate-400">{filter?'Matching exchanges':'Recent lessons · Select to resume'}</p>
        <div className="max-h-60 space-y-2 overflow-auto lg:max-h-[50vh]">{recent.map(row=>
          <button key={row.id} disabled={busy} className={'block w-full rounded-lg border p-2 text-left '+(last?.id===row.id?'border-cyan-400 bg-cyan-950':'border-slate-700 hover:border-cyan-600')} onClick={()=>choose(row.id)}>
            <span className="line-clamp-2 break-words">{topic(row)}</span>
            {row.parent&&<span className="block truncate text-xs text-cyan-200">{row.prompt}</span>}
            <span className="text-xs text-slate-400">{new Date(row.updatedAt).toLocaleString()} · {row.status}{row.legacy?' · Earlier task':''}</span>
          </button>)}</div>
        {data&&!recent.length&&<p>No matching lessons.</p>}
      </aside>
      <section className="min-w-0 space-y-3 rounded-xl border border-cyan-900 bg-[#071528] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold text-cyan-200">{last?last.profileLabel:'Standard Tutor'}</h3>
          {last&&<button className={btn} onClick={()=>openTask(last.id)}>Open in Task Center</button>}
        </div>
        {!last&&profiles.length>1&&<select className={field} value={profile} aria-label="Standard Tutor profile" onChange={e=>setProfile(e.target.value)}>{profiles.map(p=><option key={p.id} value={p.id}>{p.label}</option>)}</select>}
        {data&&!tutor&&!busy&&<button className={btn} onClick={connections}>Check Standard Tutor connection</button>}
        <div className="max-h-[48vh] space-y-4 overflow-auto break-words">
          {!last&&<div className="py-5"><h4 className="text-lg font-medium">What would you like to learn?</h4>
            <p className="mt-2 text-slate-400">Choose an earlier Standard Tutor task to answer its question, or start a new lesson here.</p></div>}
          {turns.map(t=><article key={t.id} className="space-y-2">
            <p className="ml-auto w-fit max-w-[90%] whitespace-pre-wrap rounded-xl bg-cyan-950 px-4 py-3">{t.prompt}</p>
            <p className="text-xs font-semibold text-cyan-300">{t.localAssessment?'Local answer check':'Tutor'} · {t.status}</p>
            <p className="whitespace-pre-wrap leading-relaxed">{t.output||t.error||(t.status==='running'?'Waiting for Hermes…':'')}</p>
            {t.id!==last?.id&&<button disabled={busy} className={btn} onClick={()=>choose(t.id)}>Reply from here</button>}
          </article>)}
          <div ref={end}/>
        </div>
        {canReply&&<textarea className={field} rows={3} maxLength={4000} disabled={busy} placeholder={last?'Answer the tutor or ask a follow-up…':'Describe your goal and experience…'} aria-label="Tutor message" value={draft} onChange={e=>setDraft(e.target.value)}/>}
        <p className="text-xs text-slate-400">Stored in Task Center. Each reply checks permissions in a fresh session and includes up to three prior exchanges. No automatic vault access.</p>
        {(canReply||queued)?<button className={btn} disabled={!data||!tutor||busy||(!queued&&!draft.trim())} onClick={send}>{queued?'Start queued message':last?'Send reply':'Start lesson'}</button>:
          <p>{waiting?'You can return while this runs.':'Open Task Center to review this turn or choose a completed lesson.'}</p>}
      </section>
    </div>
  </div>;
}
