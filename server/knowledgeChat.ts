import {roadmapStart} from '../src/types/documentQuestionPlan.ts';
import {learningModes} from '../src/types/learning.ts';
import {isFollowUp} from '../src/types/knowledgeContext.ts';
import type {AnalysisImageMime} from '../src/types/imageAnalysis.ts';
import fs from 'node:fs';
import {z} from 'zod';
import type {LocalBrainDatabase} from './db.ts';
import {parseMarkdownNote,resolveVaultPath,sha256,type VaultManager} from './vaultManager.ts';
import {vaultHash} from './researchStorage.ts';
import {savedDocuments} from './savedDocuments.ts';
import {askDocument,selectPassages} from './documentQuestions.ts';
import {suggestedVisual} from '../src/types/documentQuestionPlan.ts';
import {validateImage} from './imageAnalysis.ts';

const target=z.object({id:z.string(),vaultId:z.string(),contentHash:z.string()});
const request=z.object({
  question:z.string().trim().min(1).max(1000),
  targets:z.array(target).max(3).default([]),
  learning:z.enum(learningModes).default('adaptive'),
  mode:z.enum(['auto','visual','text']),
  picture:z.object({id:z.string(),index:z.number().int().min(1).max(200)}).optional(),
  previous:z.object({question:z.string().max(1000),answer:z.string().max(8000)}).optional()
});
type Extractor=(bytes:Buffer,ext:string,inventory:boolean,index?:number)=>Promise<{
  text:string;pageTexts?:string[];visuals:string[];image?:{data:string;mimeType:AnalysisImageMime}
}>;

export function knowledgeChat(db:LocalBrainDatabase,vault:VaultManager,hidden:(path:string)=>boolean,extract:Extractor){
  const originals=savedDocuments(db,vault,hidden);
  function catalog(){
    const vaultId=vaultHash(vault);
    const docs=new Set(originals.list().map(d=>d.id));
    return db.listVaultDocs().filter(d=>d.searchable&&d.file_type==='markdown'&&/\.md$/i.test(d.relative_path)&&!hidden(d.relative_path))
      .map(d=>({id:d.id,title:d.title,path:d.relative_path,contentHash:d.content_hash,vaultId,document:docs.has(d.id)}));
  }
  type Item=ReturnType<typeof catalog>[number];
  function note(item:Item){
    const path=resolveVaultPath(vault.getActiveVaultConfig().vaultPath,item.path);
    const stat=fs.lstatSync(path);
    if(!stat.isFile()||stat.size>1500000)throw new Error('Source unavailable or too large.');
    const raw=fs.readFileSync(path,'utf8');
    if(sha256(raw)!==item.contentHash)throw new Error('Source changed. Refresh the index and review again.');
    return parseMarkdownNote(raw,item.path).body;
  }
  function find(question:string,items:Item[]){
    const terms=(question.toLowerCase().match(/[\p{L}\p{N}]+/gu)||[])
      .filter(t=>!/^(what|which|where|when|why|how|is|the|a|an|it|and|on|in|of|to|my|do|i|tell|about|me|does|this|are|thing|first|frist|please|compare|with|from|show|can|you|would|should|need|learn|be)$/.test(t));
    if(roadmapStart(question)){
      const named=items.filter(i=>/\broad\s*maps?\b/i.test(i.title));
      const keywords=terms.filter(t=>!/^(top|items?|three|steps?|topics?|roadmaps?|\d+)$/.test(t));
      const exact=named.filter(i=>keywords.every(t=>i.title.toLowerCase().split(/[^\p{L}\p{N}]+/u).includes(t)));
      if(exact.length===1)return exact;
    }
    const ids=new Set(db.searchFts(terms.join(' '),60).map(h=>h.docId));
    const byId=new Map(items.map(i=>[i.id,i]));
    const matches=[...ids].map(id=>byId.get(id)).filter((i):i is Item=>!!i);
    const titleHits=(i:Item)=>terms.filter(t=>i.title.toLowerCase().includes(t)).length;
    return matches.sort((a,b)=>titleHits(b)-titleHits(a)).slice(0,3);
  }
  async function run(body:Record<string,unknown>,send:boolean,guard:()=>void,signal:AbortSignal){
    const parsed=request.safeParse(body);
    if(!parsed.success)throw new Error('Enter a question and choose up to three sources.');
    const {question,targets,mode,learning,picture,previous}=parsed.data;
    if(!targets.length&&(previous||isFollowUp(question)))
      throw new Error('Choose a source or name the roadmap or topic to continue. No prior source was selected.');
    const items=catalog();
    const selected=targets.length?targets.map(t=>{
      const item=items.find(i=>i.id===t.id&&i.vaultId===t.vaultId&&i.contentHash===t.contentHash);
      if(!item)throw new Error('Source changed or unavailable. Refresh sources.');
      return item;
    }):find(question,items);
    if(!selected.length)throw new Error('No matching indexed notes. Choose sources manually or try a topic keyword.');
    if(new Set(selected.map(s=>s.id)).size!==selected.length)throw new Error('Choose distinct sources.');
    const check=()=>{
      guard();
      if(signal.aborted)throw new Error('Cancelled.');
      for(const s of selected){
        const row=db.getVaultDocById(s.id);
        if(!row?.searchable||row.relative_path!==s.path||row.content_hash!==s.contentHash||hidden(s.path))
          throw new Error('Source changed or unavailable.');
        if(s.document)originals.load(s);else note(s);
      }
    };
    const sources=[];
    for(const item of selected){
      guard();
      if(signal.aborted)throw new Error('Cancelled.');
      if(!item.document){
        sources.push({item,pages:[note(item)],visuals:[] as string[],pdf:false});
        continue;
      }
      const {bytes,ext}=originals.load(item);
      const data=await extract(bytes,ext,true);
      sources.push({item,pages:ext==='pdf'?data.pageTexts??[]:[data.text],visuals:data.visuals,pdf:ext==='pdf'});
    }
    check();
    const query=question+(previous?' '+previous.question:'');
    const choices=sources.map(s=>({...s,index:suggestedVisual(query,s.pages,s.pdf,s.visuals.length,mode)}));
    const visual=picture?choices.find(s=>s.item.id===picture.id):choices.find(s=>s.index);
    const index=picture?.index??visual?.index??0;
    if(picture&&(!visual||!visual.visuals[index-1]||mode==='text'))throw new Error('Choose an available picture or page.');
    if(mode==='visual'&&!index)throw new Error('Choose a document with a PDF page or Word picture.');
    const ranked=choices.map(s=>{
      const preferred=s===visual&&s.pdf?index:undefined;
      const result=selectPassages(s.pages,query,undefined,preferred);
      return {...result,passages:result.passages.map(p=>({...p,title:s.item.title,sourceId:s.item.id}))};
    });
    // Round-robin preserves a place for each source in the eight-excerpt budget.
    const all=Array.from({length:8},(_,i)=>ranked.flatMap(r=>r.passages.slice(i,i+1))).flat();
    const passages=all.slice(0,8).map((p,i)=>({...p,id:'S'+(i+1)}));
    if(!passages.length&&!index)throw new Error('No selectable text. Try Visual + Text.');
    const partial=ranked.some(r=>r.partial)||all.length>8;
    const plan={sources:choices.map(s=>({...s.item,visuals:s.visuals,pdf:s.pdf})),passages,partial,
      picture:visual?{id:visual.item.id,index}:undefined};
    const fingerprint=sha256(JSON.stringify({question,mode,learning,previous,plan}));
    if(!send)return {...plan,fingerprint};
    if(body.fingerprint!==fingerprint||body.visualIndex!==(index||undefined))
      throw new Error('Evidence changed. Review the sources again.');
    const renderer=visual?{pdf:visual.pdf,count:visual.visuals.length,async render(n:number){
      const {bytes,ext}=originals.load(visual.item);
      const {image}=await extract(bytes,ext,true,n);
      if(!image)throw new Error('Could not render the selected image.');
      validateImage(image.mimeType,Buffer.from(image.data,'base64'));
      return 'data:'+image.mimeType+';base64,'+image.data;
    }}:undefined;
    return askDocument(db,visual?.pages??[],{...body,question,learning,onlyPage:undefined},check,signal,renderer,
      {passages,partial,previous,visualTitle:visual?.item.title});
  }
  return {catalog,run};
}
