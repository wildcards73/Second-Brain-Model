import {LearningAgent} from './LearningAgent';
import {LearningPreference,useLearningPreference} from './LearningPreference';
import {learningIntent,learningNames,type LearningMode} from '../types/learning';
import {nextStep,contextIndex} from '../types/knowledgeContext';
import {contextSources} from '../types/knowledgeContext';
import React,{useEffect,useRef,useState} from 'react';
import {apiFetch} from '../utils/securityClient';
import type {QuestionMode} from '../types/documentQuestionPlan';

type Item={id:string;vaultId:string;contentHash:string;title:string;path:string;document:boolean};
type Source=Item & {pdf:boolean;visuals:string[]};
type Passage={id:string;sourceId:string;text:string;page:number;visual?:boolean};
type Picture={id:string;index:number};
type Plan={sources:Source[];passages:Passage[];picture?:Picture;partial:boolean;fingerprint:string};
type Inventory={preferred:string;models:string[];visionModels:string[];endpoint:string};
type Reply={clarify?:boolean;model:string;answer:string;citations:Passage[]};
type Evidence=Pick<Plan,'sources'|'picture'|'partial'> & {count:number};
type Turn=Reply & {replyTo?:number|null;learning:LearningMode;question:string;plan:Evidence};
type Saved={id:string;revision:number};
type Summary=Saved & {title:string;updated:string;count:number};
type Chat={title:string;learning:LearningMode;turns:Turn[]};
const button='rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-2 text-xs font-semibold text-cyan-100 hover:bg-cyan-500/25 disabled:opacity-40';
const field='min-w-0 max-w-full rounded-lg border border-slate-700 bg-[#040d1b] p-2 text-sm text-white';
const card='rounded-xl border border-cyan-500/25 bg-[#071528] p-4 space-y-3';
async function post<T>(route:string,body:object,signal:AbortSignal):Promise<T>{
  const res=await apiFetch('/api/documents/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal});
  if(!res.headers.get('content-type')?.includes('application/json'))throw new Error('Restart the updated Second Brain server.');
  const data=await res.json();
  if(!res.ok)throw new Error(data.error||'Local request failed.');
  return data;
}
function identity({id,vaultId,contentHash}:Item){return {id,vaultId,contentHash};}
function label(plan:Evidence|Plan,p:Passage){
  const item=plan.sources.find(s=>s.id===(p.visual?plan.picture?.id:p.sourceId));
  return '['+p.id+'] '+item?.title+(p.visual||item?.pdf?' · '+item?.visuals[p.page-1]:'');
}

export function KnowledgeChat({close}:{close:()=>void}){
  const preference=useLearningPreference();
  const {learning}=preference;
  const defaultMode=useRef(learning);
  const [vault,setVault]=useState('');
  const [encrypted,setEncrypted]=useState(false);
  const [saved,setSaved]=useState<Saved>();
  const [title,setTitle]=useState('');
  const [dirty,setDirty]=useState(false);
  const [panel,setPanel]=useState<'save'|'list'>();
  const [search,setSearch]=useState('');
  const [history,setHistory]=useState<Summary[]>([]);
  useEffect(()=>{if(!saved)defaultMode.current=learning;},[saved,learning]);
  const [items,setItems]=useState<Item[]>([]);
  const [pins,setPins]=useState<Item[]>([]);
  const [filter,setFilter]=useState('');
  const [question,setQuestion]=useState('');
  const [mode,setMode]=useState<QuestionMode>('auto');
  const [plan,setPlan]=useState<Plan>();
  const [inventory,setInventory]=useState<Inventory>();
  const [model,setModel]=useState('');
  const [turns,setTurns]=useState<Turn[]>([]);
  const [context,setContext]=useState('auto');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState('');
  const [image,setImage]=useState('');
  const dialog=useRef<HTMLDialogElement>(null);
  const current=useRef<AbortController|null>(null);
  const picker=useRef<HTMLDetailsElement>(null);
  const scroll=useRef<HTMLDivElement>(null);
  useEffect(()=>{if(panel)scroll.current?.scrollTo(0,0);},[panel]);
  const end=useRef<HTMLDivElement>(null);
  const last=turns.at(-1);
  const priorIndex=contextIndex(turns,question,context,pins.length>0);
  const prior=turns[priorIndex];
  const follow=!!prior;
  const active=follow&&prior?contextSources(question,prior.plan.sources,prior.citations,prior.plan.picture?.id):pins;
  const models=(plan?.picture?inventory?.visionModels:inventory?.models)??[];
  const selected=models.includes(model)?model:models.length===1?models[0]:'';
  async function run(status:string,action:(signal:AbortSignal)=>Promise<void>){
    if(current.current)return;
    const ctrl=new AbortController();
    current.current=ctrl;setBusy(status);setError('');
    try{await action(ctrl.signal);}
    catch(e){if(!ctrl.signal.aborted)setError((e as Error).message);}
    finally{if(current.current===ctrl){current.current=null;setBusy('');}}
  }
  function mayLeave(){
    return !(dirty||(!saved&&turns.length)||question.trim())||window.confirm('Leave this chat and discard unsaved changes?');
  }
  function historyRequest<T>(body:object,signal:AbortSignal){
    return post<T>('history',{vault,...body},signal);
  }
  function list(query:string){
    setSearch(query);setHistory([]);setPanel('list');
    void run('Opening history',async signal=>{
      const result=await historyRequest<{items:Summary[]}>({action:'list',query},signal);
      if(!signal.aborted)setHistory(result.items);
    });
  }
  function openChat(id:string){
    if(!mayLeave())return;
    void run('Resuming chat',async signal=>{
      const result=await historyRequest<Saved & {chat:Chat}>({action:'open',id},signal);
      if(signal.aborted)return;
      reset();
      setSaved({id,revision:result.revision});setTitle(result.chat.title);
      setTurns(result.chat.turns);preference.restore(result.chat.learning);
    });
  }
  function remove(item:Summary){
    if(!window.confirm('Delete “'+item.title+'” and all its saved exchanges from this vault?'))return;
    void run('Deleting chat',async signal=>{
      await historyRequest({action:'delete',id:item.id,revision:item.revision,confirmed:true},signal);
      if(signal.aborted)return;
      if(saved?.id===item.id)reset();
      setHistory(rows=>rows.filter(row=>row.id!==item.id));
    });
  }
  async function persist(entries:Turn[],name:string,signal:AbortSignal,copy=false){
    setDirty(true);
    const result=await historyRequest<Saved>({action:'save',current:copy?undefined:saved,confirmed:true,
      chat:{title:name,learning,turns:entries}},signal);
    if(signal.aborted)return;
    setSaved(result);setTitle(name);setDirty(false);setPanel(undefined);
  }
  function reset(){
    setSaved(undefined);setDirty(false);setTitle('');setPanel(undefined);setSearch('');setHistory([]);
    preference.restore(defaultMode.current);setMode('auto');
    setPins([]);setTurns([]);setContext('auto');setPlan(undefined);setQuestion('');setError('');setFilter('');setImage('');
  }
  function refresh(){
    reset();setVault('');setItems([]);setInventory(undefined);
    void run('Checking local sources',async signal=>{
      const list=await post<{items:Item[];vault:string;protected:boolean}>('catalog',{},signal);
      if(signal.aborted)return;
      setItems(list.items);setVault(list.vault);setEncrypted(list.protected);
    });
  }
  const [probe,setProbe]=useState(0);
  useEffect(()=>{
    if(!vault)return;
    const ctrl=new AbortController();
    post<Inventory>('models',{},ctrl.signal).then(data=>{
      if(!ctrl.signal.aborted){setInventory(data);setModel(data.preferred);}
    }).catch(()=>{if(!ctrl.signal.aborted)setInventory(undefined);});
    return ()=>ctrl.abort();
  },[vault,probe]);
  useEffect(()=>{refresh();return ()=>{current.current?.abort();current.current=null;};},[]);
  useEffect(()=>{if(!panel)end.current?.scrollIntoView({block:'nearest'});},[turns,plan,error]);
  function view(plan:Evidence|Plan){
    const pic=plan.picture;
    const source=plan.sources.find(s=>s.id===pic?.id);
    if(!pic||!source)return;
    void run('Opening original',async signal=>{
      const data=await post<{mimeType:string;data:string}>('page',{target:identity(source),index:pic.index},signal);
      if(!signal.aborted){setImage('data:'+data.mimeType+';base64,'+data.data);dialog.current?.showModal();}
    });
  }
  function input(){
    return {question:question.trim(),mode,learning,targets:active.map(identity),
      previous:follow&&prior?{question:prior.question,answer:prior.answer}:undefined};
  }
  function preview(picture?:Picture){
    if(!question.trim()||busy)return;
    setPlan(undefined);
    void run('Finding local evidence',async signal=>{
      const reuse=follow&&active.some(s=>s.id===prior?.plan.picture?.id)&&mode!=='text'&&!/\b(?:page|p\.?)\s*\d+\b/i.test(question)?prior?.plan.picture:undefined;
      const data=await post<Plan>('knowledge-preview',{...input(),picture:picture??reuse},signal);
      if(!signal.aborted)setPlan(data);
    });
  }
  function send(){
    if(!plan||!inventory||!selected)return;
    const {picture,fingerprint}=plan;
    void run('Asking '+selected,async signal=>{
      const reply=await post<Reply>('knowledge-ask',{...input(),picture,fingerprint,model:selected,endpoint:inventory.endpoint,
        confirmed:true,visualConfirmed:!!picture,visualIndex:picture?.index},signal);
      if(signal.aborted)return;
      const evidence={sources:plan.sources,picture,partial:plan.partial,count:plan.passages.length};
      const next=[...turns,{...reply,plan:evidence,question,learning,replyTo:follow?priorIndex:null}];
      setTurns(next);
      if(follow)setPins([]);
      setQuestion('');setPlan(undefined);setContext(reply.clarify?'continue':'auto');
      if(saved)await persist(next,title,signal);
    });
  }
  const options=plan?.sources.flatMap(s=>s.visuals.map((name,i)=>({name:s.title+' · '+name,id:s.id,index:i+1})))??[];
  return <section className="h-full flex flex-col min-h-0 text-slate-200 text-sm bg-[#040c1a]">
    <div className="flex items-center flex-wrap gap-2 border-b border-cyan-500/20 p-3">
      <button className={button} onClick={()=>{if(mayLeave())close();}}>← Ask &amp; Chat</button>
      <h3 className="font-semibold text-white mr-auto">Knowledge Chat · Local</h3>
      <button className={button} disabled={!!busy||!vault} onClick={()=>panel==='list'?setPanel(undefined):list('')}>History</button>
      {!!last&&<button className={button} disabled={!!busy} onClick={()=>setPanel(panel==='save'?undefined:'save')}>
        {saved?(dirty?'Save changes':'Rename'):'Save chat'}</button>}
      <button className={button} disabled={!!busy} onClick={()=>{if(mayLeave())refresh();}}>New chat</button>
    </div>
    <div ref={scroll} className="overflow-auto flex-1 min-h-0">
      <div className="max-w-4xl mx-auto p-4 space-y-4">
        <div className="flex flex-wrap gap-2 items-center text-xs text-slate-300">
          {panel&&error&&<p role="alert" className="text-amber-200">{error}</p>}<strong className="text-white break-all">{saved?title:'Temporary chat'}</strong>
          {saved&&(dirty?'Unsaved changes · Save changes or save a copy':'Saved locally · New answers autosave')}
          {!inventory&&vault&&<button className={button} onClick={()=>setProbe(x=>x+1)}>Refresh local models</button>}
        </div>
        {panel==='list'&&<div className={card}>
          <form className="flex gap-2 flex-wrap" onSubmit={e=>{e.preventDefault();list(search);}}>
            <input className={field+' flex-1'} maxLength={200} aria-label="Search saved chats" value={search}
              placeholder="Search titles, questions and answers" onChange={e=>setSearch(e.target.value)}/>
            <button className={button} disabled={!!busy}>Search</button>
            <button type="button" className={button} onClick={()=>setPanel(undefined)}>Close</button>
          </form>
          <div className="max-h-72 overflow-y-auto divide-y divide-slate-700">
            {!busy&&!history.length&&<p>No matching chats in this vault.</p>}
            {history.map(h=><div key={h.id} className="flex items-center gap-2 py-2">
              <button className="flex-1 min-w-0 break-words text-left text-cyan-200" disabled={!!busy} onClick={()=>openChat(h.id)}>
                {h.title}<span className="block text-xs text-slate-400">{h.count} exchanges · {new Date(h.updated).toLocaleString()}</span>
              </button>
              <button className={button} disabled={!!busy} onClick={()=>remove(h)}>Delete</button>
            </div>)}
          </div>
        </div>}
        {panel==='save'&&<form key={saved?.id||'temporary'} className={card} onSubmit={e=>{
          e.preventDefault();
          const name=String(new FormData(e.currentTarget).get('name')).trim();
          const copy=(e.nativeEvent as SubmitEvent).submitter?.getAttribute('value')==='copy';
          if(name)void run('Saving chat',signal=>persist(turns,name,signal,copy));
        }}>
          <label className="block">Chat title
            <input name="name" className={field+' block w-full'} required maxLength={120} defaultValue={title||turns[0]?.question.slice(0,120)}/>
          </label>
          <p className="text-xs text-amber-200">Saves questions, answers, learning preference, source references and cited text locally, including private excerpts. Images stay in the original files. Future answers autosave. {encrypted?'Password protection is active.':'Without a master password chat data is stored unencrypted.'}</p>
          <button className={button} disabled={!!busy}>Save locally</button>
          {saved&&<button className={button+' ml-2'} value="copy" disabled={!!busy}>Save a copy</button>}
          <button className={button+' ml-2'} type="button" onClick={()=>setPanel(undefined)}>Cancel</button>
        </form>}
        {saved&&<p className="text-xs text-slate-400">Text citations are saved snapshots. Visuals and follow-ups require matching originals.</p>}
        {!last&&<div className={card}>
          <h4 className="font-semibold text-lg text-white">Ask across your notes and documents</h4>
          <p>Search indexed Markdown and saved imports, or attach up to three sources. Review excerpts and one optional image before sending to LM Studio.</p>
          <p className="text-xs text-slate-400">Temporary until you choose Save chat · No Hermes or cloud fallback</p>
        </div>}
        {turns.map((turn,i)=><article key={i} className={card+' break-words'}>
          <h4 className="font-semibold text-cyan-200">{i+1}. {turn.question}</h4>
          {typeof turn.replyTo==='number'&&turn.replyTo<i&&<p className="text-xs text-slate-400">Reply to #{turn.replyTo+1} · {turns[turn.replyTo]?.question}</p>}
          <p className="whitespace-pre-wrap">{turn.answer}</p>
          <p className="text-xs text-slate-400">{turn.model} · {learningNames[turn.learning]} · {turn.plan.count} excerpts{turn.plan.partial?' · Partial coverage':''}</p>
          {turn.citations.map(p=>p.visual?<button className={button} key={p.id} disabled={!!busy} onClick={()=>view(turn.plan)}>{label(turn.plan,p)} · View image</button>:
            <details key={p.id}><summary className="text-cyan-200 cursor-pointer">{label(turn.plan,p)}</summary>
              <p className="whitespace-pre-wrap p-2">{p.text}</p></details>)}
          {!turn.clarify&&turn.citations.length>0&&<LearningAgent key={JSON.stringify([saved?.id,i,turn.question,turn.answer])} seed={{vault,question:turn.question,answer:turn.answer,
            refs:turn.citations.map(p=>{
              const item=turn.plan.sources.find(s=>s.id===turn.plan.picture?.id);
              return {id:p.id,label:label(turn.plan,p),text:p.text,
                image:p.visual&&item?{target:identity(item),index:p.page}:undefined};
            })}}/>}
        </article>)}
        {last&&!question&&last.citations.length>0&&(learningIntent(last.question)||nextStep(last.question))&&
          <div className="flex flex-wrap gap-2">
            {['Review prerequisites','Continue along the main path'].map(prompt=>
              <button className={button} disabled={!!busy} key={prompt} onClick={()=>{
                setQuestion(prompt);setContext('continue');setPlan(undefined);
              }}>{prompt}</button>)}
          </div>}
        {turns.length>=100&&<p>100 exchanges reached. Save this chat and start another.</p>}
        <fieldset disabled={!!busy||turns.length>=100||!!panel} className="space-y-3 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <label>Evidence <select className={field} value={mode} onChange={e=>{setMode(e.target.value as QuestionMode);setPlan(undefined);}}>
              <option value="auto">Auto</option><option value="text">Text only</option><option value="visual">Visual + Text</option>
            </select></label>
            {last&&<label>Context <select aria-label="Conversation context" className={field+' max-w-[min(19rem,65vw)]'} value={context} onChange={e=>{
              setContext(e.target.value);setPlan(undefined);setPins([]);
            }}>
              <option value="auto">Auto</option><option value="continue">Follow up</option><option value="new">New topic</option>
              {turns.length>1&&<optgroup label="Reply to an earlier question">
                {turns.slice(0,-1).map((turn,i)=><option key={i} value={'turn-'+i}>{i+1}. {turn.question.slice(0,72)}</option>)}
              </optgroup>}
            </select></label>}
          </div>
          <LearningPreference preference={saved?{...preference,choose:value=>{
            if(value==='adaptive'||value==='guided'||value==='main'){preference.restore(value);setDirty(true);}
          }}:preference} onChange={()=>{setPlan(undefined);}}/>
          {follow&&<p className="text-cyan-200" role="status">Following up on #{priorIndex+1} “{prior?.question}” · {active.map(s=>s.title).join(', ')}. Choose New topic to search independently.</p>}
          {follow&&priorIndex<turns.length-1&&<p className="text-xs text-slate-300">Using an earlier question. Select Follow up to use the latest answer instead.</p>}
          <details ref={picker}>
            <summary className="cursor-pointer text-cyan-200">{follow?'Follow-up sources':'Attach sources'} · {active.length?active.map(s=>s.title).join(', '):'Automatic search'}</summary>
            <input aria-label="Filter sources" className={field+' w-full my-2'} value={filter} placeholder="Search titles and paths" onChange={e=>setFilter(e.target.value)}/>
            <div className="max-h-44 overflow-auto">
              {items.filter(i=>(i.title+' '+i.path).toLowerCase().includes(filter.toLowerCase())).map(i=>{
                const checked=active.some(s=>s.id===i.id);
                return <label className="block p-1 break-all" key={i.id}><input type="checkbox" checked={checked} disabled={follow||(!checked&&pins.length>=3)}
                  onChange={()=>{setPins(checked?pins.filter(s=>s.id!==i.id):[...pins,i]);setPlan(undefined);}}/> {i.title} · {i.path}</label>;
              })}
            </div>
          </details>
          <textarea aria-label="Knowledge question" className={field+' w-full'} rows={3} maxLength={1000} value={question}
            placeholder="Ask a question… Enter reviews sources" onChange={e=>{setQuestion(e.target.value);setPlan(undefined);}}
            onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();preview();}}}/>
          {!plan?<button className={button} disabled={!question.trim()||!inventory} onClick={()=>preview()}>Review sources</button>:
            <div className={card+' break-words'}>
              <h4 className="font-semibold text-white">Review before sending · {plan.passages.length} excerpts{plan.partial?' · Partial coverage':''}</h4>
              {follow&&<p className="text-cyan-200">Context · #{priorIndex+1} {prior.question}</p>}
              {plan.sources.map(s=><p key={s.id}>{s.path} · {s.document?'Original document':'Note'}</p>)}
              <details><summary className="cursor-pointer text-cyan-200">Inspect exact excerpts</summary>
                {plan.passages.map(p=><p key={p.id} className="my-2 whitespace-pre-wrap"><b>{label(plan,p)}</b>{'\n'}{p.text}</p>)}
              </details>
              {mode!=='text'&&!!options.length&&<div className="flex gap-2 flex-wrap">
                <select className={field} aria-label="Visual source" value={options.findIndex(o=>o.id===plan.picture?.id&&o.index===plan.picture.index)}
                  onChange={e=>{const o=options[Number(e.target.value)];if(o)preview({id:o.id,index:o.index});}}>
                  {!plan.picture&&<option value={-1}>Text suggested · add a visual</option>}
                  {options.map((o,i)=><option key={i} value={i}>{o.name}</option>)}
                </select>
                {plan.picture&&<button className={button} onClick={()=>view(plan)}>View image</button>}
              </div>}
              {!active.length&&<button className={button} onClick={()=>{setPins(plan.sources);setPlan(undefined);if(picker.current)picker.current.open=true;}}>Pin these sources to edit selection</button>}
              <p className="text-xs text-amber-200">Sends this question, titles and excerpts{plan.picture?', one full image':''}{follow?', and the selected exchange':''} to {inventory?.endpoint}. Original files may include text removed during review. Verify forwarding is disabled.</p>
              {!models.length?<p>Load a local vision model and refresh, or select Text only.</p>:
                <div className="flex gap-2 flex-wrap"><select aria-label="Local model" className={field} value={selected} onChange={e=>setModel(e.target.value)}>
                  {!selected&&<option value="">Choose model</option>}{models.map(m=><option key={m}>{m}</option>)}
                </select><button className={button} disabled={!selected} onClick={send}>Confirm &amp; ask locally</button></div>}
            </div>}
        </fieldset>
        {!inventory&&vault&&<p className="text-xs text-amber-200">Saved chats are available. Load a model in LM Studio and refresh local models to ask questions.</p>}
        {busy&&<p role="status">{busy}… <button className={button} onClick={()=>current.current?.abort()}>Cancel</button></p>}
        {!panel&&error&&<p role="alert" className="text-amber-200">{error}</p>}
        <div ref={end}/>
      </div>
    </div>
    <dialog ref={dialog} className="m-auto max-w-[95vw] max-h-[90vh] bg-slate-950 p-3 backdrop:bg-black/75" onClose={()=>setImage('')}>
      <button className={button+' sticky top-0 bg-slate-900'} onClick={()=>dialog.current?.close()}>Close image</button>
      {image&&<img className="max-w-full" alt="Original visual evidence" src={image}/>}
    </dialog>
  </section>;
}
