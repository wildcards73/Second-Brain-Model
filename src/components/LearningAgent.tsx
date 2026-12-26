import React,{useState} from 'react';
import {apiFetch} from '../utils/securityClient';
import {assess,draftCards,finished,nextCard,type Card,type Seed} from '../types/study';
import type {StudyPlan} from '../../server/learningPlans';

type Key={id:string;revision:number};
type Summary=Key & {goal:string;count:number;due:number;completed:number;practice:number};
const btn='rounded-lg border border-cyan-600/50 bg-cyan-950 px-3 py-2 text-sm text-cyan-100 hover:bg-cyan-800 disabled:opacity-50';
const field='w-full rounded-lg border border-slate-600 bg-slate-950 p-2 text-white';
async function post(path:string,body:object){
  const res=await apiFetch('/api/documents/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await res.json();
  if(!res.ok)throw new Error(data.error||'Unable to load study data.');
  return data;
}
export function LearningAgent({seed}:{seed?:Seed}){
  const [open,setOpen]=useState(false);
  return <div>
    <button type="button" className={btn} aria-expanded={open} onClick={()=>setOpen(!open)}>
      {open?'Close study panel':seed?'Study this answer':'Learning Agent · Resume a plan'}
    </button>
    {open&&<StudyPanel seed={seed}/>}
  </div>;
}
export function StudyPanel({seed,onStudy}:{seed?:Seed;onStudy?:(goal:string,prompt:string)=>void}){
  const [vault,setVault]=useState('');
  const [encrypted,setEncrypted]=useState(false);
  const [items,setItems]=useState<Summary[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [key,setKey]=useState<Key>();
  const [plan,setPlan]=useState<StudyPlan>();
  const [draft,setDraft]=useState(()=>seed?draftCards(seed):[]);
  const [goal,setGoal]=useState(seed?.question.slice(0,120)||'');
  const [append,setAppend]=useState('');
  const [index,setIndex]=useState(-1);
  const [response,setResponse]=useState('');
  const [show,setShow]=useState(false);
  const [image,setImage]=useState('');
  const card=plan?.cards[index];
  async function run(work:()=>Promise<void>){
    setBusy(true);setError('');
    try{await work();}catch(e){setError(e instanceof Error?e.message:'Local study request failed.');}
    finally{setBusy(false);}
  }
  function select(i:number){setIndex(i);setResponse('');setShow(false);setImage('');}
  async function list(){
    const info=await post('catalog',{});
    if(seed&&info.vault!==seed.vault)throw new Error('Vault changed. Reopen Knowledge Chat.');
    const data=await post('learning',{action:'list',vault:info.vault});
    setVault(info.vault);setEncrypted(info.protected);setItems(data.items);setPlan(undefined);setKey(undefined);select(-1);
  }
  React.useEffect(()=>{void run(list);},[]);
  function request(body:object){return post('learning',{vault,...body});}
  async function resume(id:string){
    const data=await request({action:'open',id});
    setPlan(data.plan);setKey({id,revision:data.revision});select(nextCard(data.plan.cards));
  }
  async function save(next:StudyPlan,current?:Key){
    const saved=await request({action:'save',confirmed:true,current,plan:next});
    setKey(saved);setPlan(next);select(nextCard(next.cards));
  }
  async function create(){
    const ordered=[...draft].sort((a,b)=>Number(b.prerequisite)-Number(a.prerequisite));
    if(!append)return save({goal:goal.trim(),cards:ordered});
    const data=await request({action:'open',id:append});
    const previous=data.plan as StudyPlan;
    if(draft.some(d=>previous.cards.some(c=>d.answer===c.answer)))throw new Error('This plan already includes an answer. Remove the repeated card first.');
    await save({...previous,cards:[...previous.cards,...ordered]},{id:append,revision:data.revision});
  }
  function rate(status:Card['status']){
    if(plan&&key)void run(()=>save({...plan,cards:plan.cards.map((c,i)=>i===index?assess(c,status):c)},key));
  }
  function edit(i:number,change:Partial<Card>){
    setDraft(cards=>cards.map((c,j)=>i===j?{...c,...change}:c));
  }
  return <section className="my-3 space-y-3 rounded-xl border border-cyan-800 bg-[#081728] p-4 text-sm text-slate-200">
    <h4 className="font-semibold text-cyan-200">{onStudy?'My courses · Local study':'Learning Agent · Local study'}</h4>
    {error&&<p role="alert" className="text-amber-200">{error}</p>}
    {busy&&<p role="status">Updating…</p>}
    {vault&&<fieldset disabled={busy} className="min-w-0 space-y-3">
      {!plan&&seed&&<>
        <p>Review the suggested cards and check each answer against its sources. Edit the questions to fit your goal.</p>
        <select aria-label="Destination" className={field} value={append} onChange={e=>setAppend(e.target.value)}>
          <option value="">New learning plan</option>
          {items.map(s=><option key={s.id} value={s.id}>Add to {s.goal}</option>)}
        </select>
        {!append&&<label className="block">Learning goal<input className={field} maxLength={120} value={goal} onChange={e=>setGoal(e.target.value)}/></label>}
        {draft.map((d,i)=><div key={i} className="space-y-2 border-t border-slate-700 pt-3">
          <label>Question {i+1}<input className={field} value={d.prompt} maxLength={1000} onChange={e=>edit(i,{prompt:e.target.value})}/></label>
          <p className="whitespace-pre-wrap">{d.answer}</p>
          <p className="text-xs text-cyan-200">{d.refs.map(r=>r.label).join(' · ')}</p>
          <label><input type="checkbox" checked={d.prerequisite} onChange={e=>edit(i,{prerequisite:e.target.checked})}/> Review as a prerequisite</label>
          <button className={btn+' ml-2'} onClick={()=>setDraft(draft.filter((_,j)=>i!==j))}>Remove</button>
        </div>)}
        <p className="text-xs">Saves these answers and text excerpts separately from chat, even for temporary chats. Images require matching originals. {encrypted?'Encrypted with vault protection.':'Stored unencrypted on this computer.'}</p>
        <button className={btn} disabled={(!append&&!goal.trim())||!draft.length||draft.some(c=>!c.prompt.trim())} onClick={()=>run(create)}>{append?'Add cards':'Save plan locally'}</button>
      </>}
      {!plan&&!seed&&<>
        {!items.length&&<p>Open Knowledge Chat and select “Study this answer” below a cited reply to create a plan.</p>}
        {items.map(s=><button key={s.id} className={btn+' block w-full text-left'} onClick={()=>run(()=>resume(s.id))}>{s.goal} · {s.count} {s.count===1?'card':'cards'} · {s.due} due · {s.completed} complete · {s.practice} need practice</button>)}
      </>}
      {plan&&key&&<>
        <h5 className="text-lg font-semibold">{plan.goal}</h5>
        <p>{plan.cards.filter(finished).length} of {plan.cards.length} complete · {plan.cards.filter(c=>c.status==='Practice').length} need practice · {plan.cards.filter(c=>c.status==='Mastered').length} mastered</p>
        <progress className="w-full accent-cyan-400" aria-label="Plan progress" max={plan.cards.length} value={plan.cards.filter(finished).length}/>
        {onStudy&&<>
          <details className="space-y-2 rounded border border-slate-700 p-3"><summary className="cursor-pointer text-cyan-200">Assessments and progress</summary>
            <p className="text-xs text-slate-400">Your last 50 ratings per card since this update. Practice answers stay temporary.</p>
            {plan.cards.map((c,i)=><div key={i} className="border-t border-slate-800 py-2">
              <button className={btn} onClick={()=>select(i)}>{i+1}. {c.prompt}</button>
              <p>{c.status}{c.due&&!finished(c)?' · Review '+new Date(c.due).toLocaleString():''}</p>
              {c.reviews?.slice().reverse().map((r,j)=><p className="text-xs text-slate-400" key={j}>{new Date(r.at).toLocaleString()} · {r.rating}</p>)}
            </div>)}
          </details>
          <details className="space-y-2 rounded border border-slate-700 p-3"><summary className="cursor-pointer text-cyan-200">Learning resources</summary>
            {plan.cards.map((c,i)=><div key={i}><p>Lesson {i+1}</p>{c.refs.map(r=><details key={r.id}><summary className="cursor-pointer">{r.label}</summary>
            <p className="whitespace-pre-wrap">{r.image?'Reveal this card in the lesson to view the matching original.':r.text}</p></details>)}</div>)}
          </details>
          <h5 className="font-medium">Current lesson</h5>
        </>}
        <select aria-label="Review card" className={field} value={index} onChange={e=>select(Number(e.target.value))}>
          {index<0&&<option value={-1}>Plan complete · Choose a card to revisit</option>}
          {plan.cards.map((c,i)=><option value={i} key={i}>{i+1}. {c.status} · {c.prompt}</option>)}
        </select>
        {card&&<div className="space-y-3 rounded-lg border border-cyan-800/60 bg-slate-950 p-3">
          <p className="text-xs text-cyan-200">{card.prerequisite?'Prerequisite review · ':''}{finished(card)?card.status:card.due>Date.now()?'Next review '+new Date(card.due).toLocaleString()+' · Early practice available':'Due now'}</p>
          <p className="font-semibold">{card.prompt}</p>
          {onStudy&&<button className={btn} onClick={()=>onStudy(plan.goal,card.prompt)}>Draft tutor question from goal and prompt</button>}
          <textarea aria-label="Practice answer" className={field} placeholder="Try from memory. Your response is never saved." value={response} onChange={e=>setResponse(e.target.value)}/>
          {!show?<button className={btn} onClick={()=>setShow(true)}>Reveal answer</button>:<>
            <p className="whitespace-pre-wrap">{card.answer}</p>
            {card.refs.map(r=>r.image?<button className={btn} key={r.id} onClick={()=>run(async()=>{
              const data=await post('page',r.image!);setImage('data:'+data.mimeType+';base64,'+data.data);
            })}>{r.label} · View original</button>:<details key={r.id}><summary className="cursor-pointer text-cyan-200">{r.label}</summary><p className="whitespace-pre-wrap">{r.text}</p></details>)}
            {image&&<img src={image} alt="Original cited page"/>}
            <p>Check your recall. Each choice saves progress.</p>
            <div className="flex flex-wrap gap-2">
              <button className={btn} onClick={()=>rate('Practice')}>Again · 10 min</button>
              <button className={btn} onClick={()=>rate('Learning')}>Recalled · {assess(card,'Learning').interval}d</button>
              <button className={btn} onClick={()=>rate('Complete')}>Complete</button>
              <button className={btn} onClick={()=>rate('Mastered')}>Mastered</button>
            </div>
          </>}
        </div>}
        {!seed&&<button className={btn} onClick={()=>run(list)}>All plans</button>}
        <button className={btn} onClick={()=>{if(window.confirm('Delete this plan and its progress?'))void run(async()=>{
          await request({action:'delete',confirmed:true,...key});await list();
        });}}>Delete plan</button>
      </>}
    </fieldset>}
  </section>;
}
