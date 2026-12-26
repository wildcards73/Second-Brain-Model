import {DocumentQuestions,type Passage} from './DocumentQuestions';
import React,{useState,useRef,useEffect} from 'react';
import { ArrowLeft, Copy, Search } from 'lucide-react';
import {apiFetch} from '../utils/securityClient';

type Item={id:string;vaultId:string;contentHash:string;title:string;path:string};
type Source={name:string;ext:string;digest:string;reviewed:string;pages:string[];visuals:string[]};
const action='inline-flex items-center justify-center gap-2 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-2 text-xs font-semibold text-cyan-100 hover:bg-cyan-500/25 disabled:opacity-40';
const input='min-w-0 rounded-lg border border-slate-700 bg-[#040d1b] p-2 text-sm text-white';
async function read<T>(route:string,body:object):Promise<T>{
  const response=await apiFetch('/api/documents/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await response.json();
  if(!response.ok)throw new Error(data.error||'Unable to open the original.');
  return data;
}

export function SavedDocuments({onOpenVaultNote}:{onOpenVaultNote?:(path:string)=>void}){
  const [list,setList]=useState<Item[]|null>(null);
  const [active,setActive]=useState<{target:Item;source:Source}|null>(null);
  const [query,setQuery]=useState('');
  const [position,setPosition]=useState(0);
  const [image,setImage]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [copied,setCopied]=useState('');
  const [asking,setAsking]=useState(false);
  const [citation,setCitation]=useState<Passage>();
  const highlight=useRef<HTMLElement>(null);
  useEffect(()=>{if(citation)highlight.current?.scrollIntoView({block:'center'});},[citation]);
  const [zoom,setZoom]=useState(false);
  async function run(fn:()=>Promise<void>){
    setBusy(true);setError('');setCopied('');
    try {await fn();} catch(e){setError((e as Error).message);}
    finally{setBusy(false);}
  }
  const refresh=()=>run(async()=>{
    setList(null);setQuery('');
    setList((await read<{items:Item[]}>('list',{})).items);
  });
  const open=(target:Item)=>run(async()=>{
    const source=await read<Source>('open',{target});
    setQuery('');setPosition(0);setImage('');setActive({target,source});
  });
  const source=active?.source;
  const pdf=source?.ext==='pdf';
  const page=pdf?position:0;
  const navigate=(index:number)=>{setCitation(undefined);setPosition(index);setImage('');setError('');setCopied('');setZoom(false);};
  const render=(index=position)=>run(async()=>{
    const result=await read<{mimeType:string;data:string}>('page',{target:active?.target,index:index+1});
    setImage('data:'+result.mimeType+';base64,'+result.data);
  });
  const needle=query.trim().toLowerCase();
  const matches=needle && source?source.pages.flatMap((text,i)=>{
    const at=text.toLowerCase().indexOf(needle);
    return at<0?[]:[{i,quote:text.slice(Math.max(0,at-65),at+needle.length+105)}];
  }):[];
  const copy=(i:number,quote='')=>run(async()=>{
    if(!source)return;
    const label=source.name+(pdf?', p. '+(i+1):', document text');
    await navigator.clipboard.writeText((quote?'“'+quote+'” — ':'')+label+' · SHA-256 '+source.digest);
    setCopied('Copied citation for '+label);
  });
  return <section className="space-y-3 border-t border-slate-700 pt-4">
    {!active && <>
      <button type="button" className={action} disabled={busy} onClick={refresh}>{list?'Refresh saved documents':'Browse saved documents'}</button>
      {list && <>
        <input className={input+' w-full'} aria-label="Filter saved documents" placeholder="Filter by title or path" value={query} onChange={e=>setQuery(e.target.value)}/>
        {!list.length && <p>No imported documents found in this vault.</p>}
        <div className="max-h-80 overflow-y-auto divide-y divide-slate-800">
          {list.filter(item=>(item.title+' '+item.path).toLowerCase().includes(needle)).map(item=>
            <button key={item.id} type="button" disabled={busy} className="block w-full text-left py-3 hover:bg-cyan-500/10 break-all" onClick={()=>open(item)}>
              <span className="block font-medium text-cyan-100">{item.title}</span><span className="text-xs text-slate-400">{item.path}</span>
            </button>)}
        </div>
      </>}
    </>}
    {active && source && <>
      <div className="flex items-center flex-wrap gap-3">
        <button type="button" disabled={busy} className={action} onClick={()=>{setAsking(false);setActive(null);setQuery('');navigate(0);}}><ArrowLeft size={14}/>Saved documents</button>
        <h3 className="font-semibold text-white break-all">{source.name}</h3>
        {onOpenVaultNote && <button type="button" className={action} onClick={()=>onOpenVaultNote(active.target.path)}>Open note</button>}
      </div>
      <button className={action} aria-expanded={asking} onClick={()=>setAsking(prev=>!prev)}>{asking?'Close question panel':'Ask This Document'}</button>
      {asking && <DocumentQuestions target={active.target} page={page} pdf={pdf} pages={source.pages} visuals={source.visuals} position={position} onSource={p=>{
        if(busy)return;
        if(p.visual){navigate(p.page-1);setQuery('');void render(p.page-1);return;}
        navigate(pdf?p.page-1:0);setQuery('');setCitation({...p});
      }}/>}
      <details><summary className="cursor-pointer text-cyan-200">Reviewed note and visual findings</summary>
        <pre className="whitespace-pre-wrap break-words max-h-60 overflow-auto p-3 text-xs">{source.reviewed}</pre>
      </details>
      <div className="flex gap-2 items-center"><Search size={17}/><input type="search" className={input+' flex-1'} maxLength={150} value={query}
        aria-label="Search original text" placeholder="Search original text" onChange={e=>{setQuery(e.target.value);setCopied('');}}/></div>
      {needle && <div className="max-h-56 overflow-y-auto divide-y divide-slate-800">
        {!matches.length && <p>No match in the original text. Scanned pages may have no text layer.</p>}
        {matches.map(({i,quote})=><div key={i} className="py-2 flex flex-wrap gap-2 items-center">
          <button type="button" disabled={busy} className="min-w-0 flex-1 text-left text-xs break-words hover:text-white" onClick={()=>{navigate(i);setQuery('');}}>
            <span className="block text-cyan-300">{pdf?'Page '+(i+1):'Document text'}</span>{quote}
          </button>
          <button type="button" disabled={busy} className={action} onClick={()=>copy(i,quote)}><Copy size={14}/>Copy excerpt</button>
        </div>)}
      </div>}
      <div className="flex flex-wrap gap-2 items-center">
        {!!source.visuals.length && <>
          <button className={action} disabled={busy||position===0} onClick={()=>navigate(position-1)}>Previous</button>
          <select className={input+' max-w-full'} aria-label="Source page or picture" value={position} disabled={busy} onChange={e=>navigate(Number(e.target.value))}>
            {source.visuals.map((label,i)=><option key={i} value={i}>{label} of {source.visuals.length}</option>)}
          </select>
          <button className={action} disabled={busy||position+1>=source.visuals.length} onClick={()=>navigate(position+1)}>Next</button>
          <button className={action} disabled={busy} onClick={()=>image?setImage(''):render()}>{image?'Hide visual':pdf?'View page':'View picture'}</button>
        </>}
        <button className={action} disabled={busy} onClick={()=>copy(page)}><Copy size={14}/>Copy citation</button>
      </div>
      {image && <div className="overflow-auto max-h-[65vh]"><button type="button" onClick={()=>setZoom(!zoom)} className={zoom?'w-max cursor-zoom-out':'w-full cursor-zoom-in'}>
        <img onLoad={e=>e.currentTarget.scrollIntoView({block:'start'})} alt={source.visuals[position]} src={image} className={zoom?'max-w-none':'max-w-full mx-auto'}/></button></div>}
      <h4 className="font-semibold text-white">Original text{pdf?' · Page '+(page+1):''}</h4>
      <pre className="max-h-96 overflow-auto bg-[#040d1b] rounded-lg p-4 whitespace-pre-wrap break-words font-sans leading-relaxed">{citation && source.pages[page]?.slice(citation.start,citation.start+citation.text.length)===citation.text
        ? <>{source.pages[page].slice(0,citation.start)}<mark ref={highlight} className="bg-amber-200 text-slate-950">{citation.text}</mark>{source.pages[page].slice(citation.start+citation.text.length)}</>
        : source.pages[page]||'No selectable text. Open the visual to inspect it.'}</pre>
      <p className="text-xs text-slate-400 break-all">Original verified on open · SHA-256 {source.digest}</p>
    </>}
    {busy && <p role="status">Reading locally…</p>}
    {copied && <p role="status" className="text-emerald-300">{copied}</p>}
    {error && <p role="alert" className="text-amber-200">{error}</p>}
  </section>;
}
