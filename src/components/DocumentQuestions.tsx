import {LearningPreference,useLearningPreference} from './LearningPreference';
import {learningNames} from '../types/learning';
import {suggestedVisual,type QuestionMode} from '../types/documentQuestionPlan';
import React,{useEffect,useState} from 'react';
import {apiFetch} from '../utils/securityClient';

export type Passage={id:string;page:number;start:number;text:string;visual?:boolean};
type Result={model:string;count:number;partial:boolean;answer:string;citations:Passage[]};
type Inventory={visionModels:string[];models:string[];preferred:string;endpoint:string};
type Props={target:{id:string;contentHash:string;vaultId:string};page:number;pdf:boolean;pages:string[];visuals:string[];position:number;onSource:(p:Passage)=>void};
const button='rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-2 text-xs font-semibold text-cyan-100 hover:bg-cyan-500/25 disabled:opacity-40';
const field='min-w-0 rounded-lg border border-slate-700 bg-[#040d1b] p-2 text-sm text-white';
async function request<T>(route:string,body:object,signal?:AbortSignal):Promise<T>{
  const response=await apiFetch('/api/documents/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal});
  const data=await response.json();
  if(!response.ok)throw new Error(data.error||'Local document question failed.');
  return data;
}

export function DocumentQuestions({target,page,pdf,pages,visuals,position,onSource}:Props){
  const preference=useLearningPreference();
  const [inventory,setInventory]=useState<Inventory>();
  const [model,setModel]=useState('');
  const [question,setQuestion]=useState('');
  const [single,setSingle]=useState(false);
  const [mode,setMode]=useState<QuestionMode>('auto');
  const [override,setOverride]=useState(0);
  const suggested=suggestedVisual(question,pages,pdf,visuals.length,mode,single?page+1:undefined,position+1);
  const index=suggested&&!single&&override?override:suggested;
  const models=(index?inventory?.visionModels:inventory?.models)??[];
  const selected=models.includes(model)?model:models.length===1?models[0]:'';
  const evidence=index?'Image of '+visuals[index-1]+' and up to 8 original text passages':'Up to 8 original text passages';
  const [refresh,setRefresh]=useState(0);
  const [loading,setLoading]=useState(true);
  const [running,setRunning]=useState<AbortController>();
  const [error,setError]=useState('');
  const [reply,setReply]=useState<(Result & {scope:string;question:string})>();
  useEffect(()=>{
    const controller=new AbortController();
    setLoading(true);setError('');setInventory(undefined);setModel('');
    request<Inventory>('models',{},controller.signal).then(data=>{
      if(!controller.signal.aborted){setInventory(data);setModel(data.preferred);}
    }).catch(e=>{if(!controller.signal.aborted)setError(e.message);})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[refresh]);
  useEffect(()=>()=>running?.abort(),[running]);
  async function ask(){
    if(!inventory||!selected||!question.trim()||running)return;
    const scope=learningNames[preference.learning]+' · '+(index?'Visual + Text · '+visuals[index-1]:single?'Page '+(page+1):'Document text');
    if(!window.confirm('Send this question to '+selected+' at '+inventory.endpoint+'?\n'+evidence+'.\nOriginal content may include material removed from the edited note. Verify LM Studio is running locally without forwarding.'))return;
    const ctrl=new AbortController();
    setRunning(ctrl);setError('');setReply(undefined);
    try{
      const result=await request<Result>('ask',{target,mode,learning:preference.learning,visualIndex:index||undefined,visualConfirmed:!!index,model:selected,endpoint:inventory.endpoint,onlyPage:single?page+1:undefined,question:question.trim(),confirmed:true},ctrl.signal);
      if(!ctrl.signal.aborted)setReply({...result,question,scope});
    }catch(e){if(!ctrl.signal.aborted)setError((e as Error).message);}
    finally{setRunning(undefined);}
  }
  return <div className="rounded-xl border border-cyan-500/25 bg-[#040d1b] p-4 space-y-3">
    <div className="flex gap-2 items-center flex-wrap">
      <h4 className="font-semibold text-white mr-auto">Ask this document</h4>
      {inventory && <select className={field+' max-w-full'} aria-label="Local language model" value={selected} disabled={!!running} onChange={e=>setModel(e.target.value)}>
        {!selected && <option value="">Choose local model</option>}
        {models.map(id=><option key={id}>{id}</option>)}
      </select>}
      <button className={button} disabled={loading||!!running} onClick={()=>setRefresh(x=>x+1)}>{loading?'Checking LM Studio…':'Refresh models'}</button>
    </div>
    <div className="flex flex-wrap gap-2 items-center">
      <label className="text-xs">Evidence <select className={field} value={mode} disabled={!!running}
        onChange={e=>{setMode(e.target.value as QuestionMode);setOverride(0);}}>
        <option value="auto">Auto</option><option value="text">Text only</option>
        <option value="visual" disabled={!visuals.length}>Visual + Text</option>
      </select></label>
      {!!index&&!single&&<select aria-label="Image to send" className={field+' max-w-full'} value={override} disabled={!!running} onChange={e=>setOverride(Number(e.target.value))}>
        <option value={0}>Suggested · {visuals[suggested-1]}</option>
        {visuals.map((v,i)=><option key={i} value={i+1}>{v}</option>)}
      </select>}
    </div>
    <LearningPreference preference={preference} disabled={!!running}/>
    <p className="text-xs text-slate-300" aria-live="polite">{evidence} · Temporary answer</p>
    {!!index&&inventory&&!models.length&&<p className="text-xs text-amber-200">Load a vision model in LM Studio and refresh, or choose Text only.</p>}
    <textarea className={field+' w-full'} rows={2} maxLength={1000} disabled={!!running} value={question} onChange={e=>setQuestion(e.target.value)}
      aria-label="Document question" placeholder="What does the document say about…?"/>
    <div className="flex flex-wrap gap-3 items-center">
      {pdf && <label className="text-xs"><input type="checkbox" checked={single} disabled={!!running} onChange={e=>setSingle(e.target.checked)}/> Page {page+1} only</label>}
      {running?<><span role="status">Reading evidence with the local model…</span><button className={button} onClick={()=>running.abort()}>Cancel</button></>:
        <button className={button} disabled={!selected||!question.trim()} onClick={ask}>Ask locally</button>}
    </div>
    {error && <p role="alert" className="text-amber-200">{error}</p>}
    {reply && <div className="border-t border-slate-700 pt-3 space-y-2">
      <p className="text-xs text-slate-400">{reply.scope} · {reply.model} · {reply.count} passage(s){reply.partial?' · Partial coverage':''}</p>
      <p className="font-semibold break-words">{reply.question}</p>
      <p className="whitespace-pre-wrap break-words text-white">{reply.answer}</p>
      {!!reply.citations.length && <p className="text-xs text-slate-400">Select a source to check the answer against the original document.</p>}
      {reply.citations.map(p=><button key={p.id} className={button+' block text-left w-full'} onClick={()=>onSource(p)}>
        [{p.id}] {p.visual?visuals[p.page-1]+' · View image':(pdf?'Page '+p.page:'Document text')+' · '+p.text.slice(0,135)}{p.text.length>135?'…':''}
      </button>)}
    </div>}
  </div>;
}
