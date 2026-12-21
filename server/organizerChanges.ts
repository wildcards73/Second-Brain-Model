import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {Express,Request,Response} from 'express';
import {z} from 'zod';
import type {LocalBrainDatabase} from './db.ts';
import type {SecurityManager} from './security.ts';
import {parseMarkdownNote,resolveVaultPath,sha256,type VaultManager} from './vaultManager.ts';
import {vaultHash} from './researchStorage.ts';
import {verifyReview,reviewNoteLimit,reviewNoteReadCount} from './organizerReview.ts';
import type {installSecondBrainMcp} from './secondBrainMcp.ts';
import type {HermesTask} from '../src/types/hermes.ts';
import type {HomeReviewSummary} from '../src/types/home.ts';
import type {OrganizerChange,OrganizerProposal,OrganizerNoteState,OrganizerFilePreview,OrganizerPreview,OrganizerBatch,OrganizerChangesResponse} from '../src/types/organizerChanges.ts';

const safeId = z.string().min(1).max(200).regex(/^[A-Za-z0-9_-]+$/);
const common={noteId:safeId,reason:z.string().trim().min(1).max(500),priority:z.number().int().min(1).max(20).optional()};
const schema=z.discriminatedUnion('type',[
  z.object({...common,type:z.literal('move'),folder:z.string().min(1).max(180)}).strict(),
  z.object({...common,type:z.literal('domain'),domainId:safeId}).strict(),
  z.object({...common,type:z.literal('tag'),tag:z.string().regex(/^#?[\p{L}\p{N}][\p{L}\p{N}_-]{0,63}$/u)}).strict(),
  z.object({...common,type:z.literal('link'),targetNoteId:safeId}).strict(),
]);
const outputSchema=z.object({changes:z.array(schema).max(20)}).strict();
export function parseOrganizerChanges(output:string):OrganizerChange[] {
  const blocks=[...output.matchAll(/^\s*```organizer-changes[ \t]*\r?\n([\s\S]*?)^\s*```[ \t]*\r?$/gm)];
  // Older local models sometimes emit exactly the supported proposal array
  // inside a standard JSON fence. Only accept one such block, never guess
  // from prose, and never fall back if the dedicated format is ambiguous.
  const dedicated=/^[ \t]*```organizer-changes(?:[ \t]|\r?$)/m.test(output);
  const generic=blocks.length===0&&!dedicated?[...output.matchAll(/^[ \t]*```json[ \t]*\r?\n([\s\S]*?)^[ \t]*```[ \t]*\r?$/gm)]:[];
  const chosen=blocks.length===1?blocks[0]:blocks.length===0&&generic.length===1?generic[0]:undefined;
  if(!chosen) throw new Error('No single structured proposal block. Use the updated review template and start a fresh Organizer review. Free-form reports stay recommendations only.');
  try {
    const parsed=JSON.parse(chosen[1]);
    const changes=outputSchema.parse(Array.isArray(parsed)?{changes:parsed}:parsed).changes;
    // Preserve indices for the originally supported format so existing
    // approval journals remain readable. Alternate formats were previously
    // ineligible; collapse repeated/reversed bidirectional pairs in those.
    if(blocks.length===1&&!Array.isArray(parsed))return changes;
    const linked=new Set<string>();
    return changes.filter(change=>{
      if(change.type!=='link')return true;
      const pair=[change.noteId,change.targetNoteId].sort().join(':');
      if(linked.has(pair))return false;
      linked.add(pair);return true;
    });
  }
  catch {throw new Error('The Organizer proposal block is invalid or contains unsupported changes. Start a fresh review.');}
}
type Context=ReturnType<typeof installSecondBrainMcp>;
type Task=HermesTask & {organizerVaultHash?:string};
type FilePlan=OrganizerFilePreview & {beforeRaw:string;afterRaw:string};
type Plan={selected:number[];rejected:number[];files:FilePlan[];newFolders:string[]};
type Journal={task_id:string;vault_hash:string;status:OrganizerBatch['status'];payload:string;created_at:string;updated_at:string};
const fullHash=(s:string)=>crypto.createHash('sha256').update(s,'utf8').digest('hex');
const array=(s:unknown):string[]=>Array.isArray(s)&&s.every(x=>typeof x==='string')?s:[];
const normalizeTag=(s:string)=>s.replace(/^#/,'').toLowerCase();
const unique=(values:string[])=>[...new Set(values)];
const canon=(s:string)=>s.replaceAll('\\','/').toLowerCase();
const strictFolder=(folder:string)=>{
  if(folder!==folder.trim()||folder.includes('\\')||folder.length>180)throw new Error('Use a vault-relative folder such as Ideas/MCP.');
  const segments=folder.split('/');
  if(segments.length>8||segments.some(s=>!s||s!==s.trim()||s.length>64||! /^[\p{L}\p{N}_-][\p{L}\p{N} _-]*$/u.test(s)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(s)))
    throw new Error('Invalid destination folder. Absolute, hidden, reserved and traversal paths are not permitted.');
  return folder;
};
function readRaw(abs:string):string {
  const stat=fs.lstatSync(abs);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size>256*1024)throw new Error('Note is not an eligible local Markdown file.');
  const bytes=fs.readFileSync(abs);const raw=bytes.toString('utf8');
  if(!Buffer.from(raw,'utf8').equals(bytes))throw new Error('Non-UTF-8 notes require manual editing.');
  return raw;
}
function exists(abs:string) {try {fs.lstatSync(abs);return true;}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return false;throw e;}}
function state(raw:string,rel:string):OrganizerNoteState {
  const fm=parseMarkdownNote(raw,rel).frontmatter;
  return {relativePath:rel,domainId:typeof fm.domainId==='string'?fm.domainId:'',tags:array(fm.tags),links:array(fm.links),contentHash:fullHash(raw)};
}
// Patch only safe simple top-level keys. Never serialize the complete note:
// preserve body, line endings, unrelated YAML, comments and custom metadata.
function editHeader(raw:string,fields:Record<string,string|string[]>):string {
  const match=raw.match(/^---(\r?\n)([\s\S]*?)\r?\n---(\r?\n)/);
  if(!match)throw new Error('A note without supported frontmatter needs manual editing.');
  const nl=match[1];
  if(match[3]!==nl || (nl==='\r\n' && /(?<!\r)\n/.test(match[2])) || (nl==='\n' && match[2].includes('\r\n')))throw new Error('Mixed metadata line endings require manual editing.');
  const lines=match[2].split(/\r?\n/);
  if(lines.some(line=>line.includes('\r')))throw new Error('Unsupported frontmatter line endings.');
  for(const [key,value] of Object.entries(fields)){
    const hits=lines.flatMap((line,i)=>line.startsWith(key+':')?[i]:[]);
    if(hits.length>1)throw new Error('Duplicate metadata field; edit manually.');
    const next=key+': '+(Array.isArray(value)?'['+value.map(v=>JSON.stringify(v)).join(', ')+']':JSON.stringify(value));
    if(hits.length){
      const i=hits[0],old=lines[i].slice(key.length+1).trim();
      // Do not rewrite a multiline, commented, custom, or complex YAML value.
      const simpleArray=/^\[\s*(?:(?:"[A-Za-z0-9_# .-]+"|'[A-Za-z0-9_# .-]+'|[A-Za-z0-9_#.-]+)\s*(?:,\s*(?:"[A-Za-z0-9_# .-]+"|'[A-Za-z0-9_# .-]+'|[A-Za-z0-9_#.-]+)\s*)*)?\]$/;
      const simpleScalar=/^(?:"[A-Za-z0-9_-]+"|'[A-Za-z0-9_-]+'|[A-Za-z0-9_-]+)$/;
      if(!(Array.isArray(value)?simpleArray:simpleScalar).test(old)||(/^\s+\S/.test(lines[i+1]||'')&&!/^\s*#/.test(lines[i+1]||'')))throw new Error('Complex metadata requires manual editing; no fields were changed.');
      lines[i]=next;
    }else lines.push(next);
  }
  return '---'+nl+lines.join(nl)+nl+'---'+match[3]+raw.slice(match[0].length);
}
function replaceExact(abs:string,before:string,after:string){
  if(readRaw(abs)!==before)throw new Error('Note changed on disk; refresh and review again.');
  const tmp=path.join(path.dirname(abs),'.organizer-'+crypto.randomUUID()+'.tmp');
  try {
    fs.writeFileSync(tmp,after,{encoding:'utf8',flag:'wx',mode:fs.statSync(abs).mode&0o777});
    if(readRaw(abs)!==before)throw new Error('Note changed during application.');
    fs.renameSync(tmp,abs);
  } finally {if(exists(tmp))fs.unlinkSync(tmp);}
}
function writeNew(abs:string,raw:string){fs.writeFileSync(abs,raw,{encoding:'utf8',flag:'wx'});}
function filePreview(f:FilePlan):OrganizerFilePreview {const {beforeRaw:_b,afterRaw:_a,...pub}=f;return pub;}
const normalizeSelection=z.array(z.number().int().min(0).max(19)).max(20).refine(a=>new Set(a).size===a.length,'Duplicate selection');
const activeSql="status NOT IN ('queued','completed','failed','cancelled','interrupted')";

export function installOrganizerApprovals(app:Express,db:LocalBrainDatabase,vault:VaultManager,security:SecurityManager,context:Context) {
  const journal=(id:string)=>db.db.prepare('SELECT * FROM organizer_change_batches WHERE task_id=?').get(id) as Journal|undefined;
  const unpack=(j:Journal):Plan=>JSON.parse(security.decryptTextIfEncrypted(j.payload));
  const publicBatch=(j:Journal):OrganizerBatch=>{const p=unpack(j);return {status:j.status,selected:p.selected,rejected:p.rejected,files:p.files.map(filePreview),newFolders:p.newFolders,createdAt:j.created_at,updatedAt:j.updated_at};};
  const requireIdle=()=>{
    if(security.isLocked())throw new Error('Unlock Second Brain first.');
    if(vault.getActiveVaultConfig().isSampleVault)throw new Error('Select your personal vault before approving changes.');
    if(db.db.prepare('SELECT 1 FROM hermes_tasks WHERE '+activeSql+' LIMIT 1').get())throw new Error('Finish active Hermes tasks before changing the vault.');
    if(db.db.prepare("SELECT 1 FROM organizer_change_batches WHERE vault_hash=? AND status IN ('applying','undoing','recovery_required') LIMIT 1").get(vaultHash(vault)))throw new Error('Resolve the incomplete organization batch before approving another.');
  };
  const getTask=(id:string):Task=>{
    const row=db.db.prepare('SELECT status,payload FROM hermes_tasks WHERE id=?').get(id) as {status:string;payload:string}|undefined;
    if(!row||row.status!=='completed')throw new Error('Only completed verified Organizer reviews can propose changes.');
    const task=JSON.parse(security.decryptTextIfEncrypted(row.payload)) as Task;
    if(task.toolScope!=='profile_organizer'||task.outputTruncated||task.organizerVaultHash!==vaultHash(vault)||!task.output||verifyReview(db,id,task.output).status!=='verified')throw new Error('This review does not have eligible evidence for the current vault.');
    return task;
  };
  const receiptHash=(taskId:string,id:string)=>{
    const r=db.db.prepare("SELECT detail FROM hermes_organizer_receipts WHERE task_id=? AND tool='get_note' AND note_id=?").get(taskId,id) as {detail:string}|undefined;
    if(!r||!/^body:[a-f0-9]{16}$/.test(r.detail))throw new Error('This note lacks a verified full-read content hash. Run a fresh review.');
    return r.detail.slice(5);
  };
  const eligible=(taskId:string,id:string)=>{
    const hash=receiptHash(taskId,id),doc=db.getVaultDocById(id);
    if(!doc||doc.content_hash!==hash||!context().read(doc))throw new Error('Note changed, is private, or is no longer accessible. Start a fresh review.');
    const rel=doc.relative_path;
    const raw=readRaw(resolveVaultPath(vault.getActiveVaultConfig().vaultPath,rel));
    const fm=parseMarkdownNote(raw,rel).frontmatter;
    if(sha256(raw)!==hash||fm.id!==id||typeof fm.domainId!=='string'||!fm.domainId)throw new Error('Note changed or lacks a stable Markdown ID/domain. Start a fresh review or edit manually.');
    return {raw,rel,doc};
  };
  const domainExists=(domainId:string)=>{
    const raw=db.getConfig('brainWorkspace:my-brain');
    return !!raw&&Array.isArray(JSON.parse(security.decryptTextIfEncrypted(raw)).domains)&&JSON.parse(security.decryptTextIfEncrypted(raw)).domains.some((d:{id:string})=>d.id===domainId);
  };
  function proposed(taskId:string):OrganizerProposal[]{
    const task=getTask(taskId);
    // Reviews from older versions could exceed the selected read budget.
    // Do not make them actionable just because their JSON now parses. Existing
    // recorded decisions and undo are independent of this new admission check.
    const limit=reviewNoteLimit(task.research?.maxSources);
    if(reviewNoteReadCount(db,taskId)>limit)throw new Error(`This review exceeded its ${limit}-note budget. Start a fresh Organizer review before approving changes.`);
    const changes=parseOrganizerChanges(task.output!);
    return changes.map((c,index)=>{
      let title=c.noteId,targetTitle:string|undefined,blocked:string|undefined;
      try {
        const source=eligible(taskId,c.noteId);
        title=source.doc.title;
        if(c.type==='move')strictFolder(c.folder);
        if(c.type==='domain'&&!domainExists(c.domainId))throw new Error('Destination domain does not exist in the personal knowledge map.');
        if(c.type==='link'){
          if(c.targetNoteId===c.noteId)throw new Error('Cannot link a note to itself.');
          targetTitle=eligible(taskId,c.targetNoteId).doc.title;
        }
      }catch(e){blocked=e instanceof Error?e.message:'Cannot verify proposal.';}
      return {...c,index,title,targetTitle,blocked};
    });
  }
  function buildPlan(id:string,selection:number[]):Plan {
    requireIdle();if(journal(id))throw new Error('This review already has a recorded decision. Start a fresh review.');
    const proposals=proposed(id);const selected=normalizeSelection.parse(selection).sort((a,b)=>a-b);
    if(selected.some(i=>i>=proposals.length))throw new Error('Invalid recommendation selection.');
    const root=vault.getActiveVaultConfig().vaultPath;
    const edit=new Map<string,{noteId:string;title:string;raw:string;rel:string;nextRel:string;fields:Record<string,string|string[]>;metadata:OrganizerNoteState}>();
    const get=(id2:string)=>{
      let found=edit.get(id2);if(!found){const e=eligible(id,id2);found={noteId:id2,title:e.doc.title,raw:e.raw,rel:e.rel,nextRel:e.rel,fields:{},metadata:state(e.raw,e.rel)};edit.set(id2,found);}return found;
    };
    for(const i of selected){
      const c=proposals[i];if(c.blocked)throw new Error(c.blocked);const f=get(c.noteId);
      if(c.type==='move'){
        const next=strictFolder(c.folder)+'/'+path.posix.basename(f.rel);
        if(f.nextRel!==f.rel&&f.nextRel!==next)throw new Error('Select only one destination per note.');
        f.nextRel=next;
      }else if(c.type==='domain'){
        if(f.fields.domainId&&f.fields.domainId!==c.domainId)throw new Error('Select only one domain per note.');
        f.fields.domainId=c.domainId;f.metadata.domainId=c.domainId;
      }else if(c.type==='tag'){
        if(!f.metadata.tags.some(t=>normalizeTag(t)===normalizeTag(c.tag))){f.metadata.tags=unique([...f.metadata.tags,normalizeTag(c.tag)]);f.fields.tags=f.metadata.tags;}
      }else {
        const target=get(c.targetNoteId);
        for(const [source,dest] of [[f,target],[target,f]]){
          const link='vault-'+dest.noteId;
          if(!source.metadata.links.includes(link)){source.metadata.links=unique([...source.metadata.links,link]);source.fields.links=source.metadata.links;}
        }
      }
    }
    if(edit.size>12)throw new Error('Approve at most 12 distinct notes in one review.');
    const files:FilePlan[]=[],newFolders=new Set<string>(),targets=new Set<string>();
    const ctx=context();
    for(const f of edit.values()){
      if(!ctx.safe(f.metadata.domainId,f.metadata.tags,f.raw,f.noteId)||ctx.isHiddenPath(f.nextRel))throw new Error('A proposed change conflicts with current privacy settings.');
      const abs=resolveVaultPath(root,f.nextRel);
      if(f.nextRel!==f.rel&&(canon(f.nextRel)===canon(f.rel)||exists(abs)||db.getVaultDocByPath(f.nextRel)))throw new Error('Destination already exists or differs only by letter case. No overwrite or automatic rename is permitted.');
      if(targets.has(canon(f.nextRel)))throw new Error('Multiple notes target the same destination.');
      targets.add(canon(f.nextRel));
      if(f.nextRel!==f.rel){
        const parts=path.posix.dirname(f.nextRel).split('/');
        for(let k=1;k<=parts.length;k++){const dir=parts.slice(0,k).join('/');const dirAbs=resolveVaultPath(root,dir);if(!exists(dirAbs))newFolders.add(dir);else if(!fs.statSync(dirAbs).isDirectory())throw new Error('Destination folder is not a directory.');}
      }
      const next=Object.keys(f.fields).length?editHeader(f.raw,f.fields):f.raw;
      if(f.nextRel!==f.rel||next!==f.raw)files.push({noteId:f.noteId,title:f.title,before:state(f.raw,f.rel),after:state(next,f.nextRel),beforeRaw:f.raw,afterRaw:next});
    }
    if(selected.length&&!files.length)throw new Error('Selected recommendations are already present; no changes are necessary.');
    return {selected,rejected:proposals.map(p=>p.index).filter(i=>!selected.includes(i)),files,newFolders:[...newFolders].sort((a,b)=>a.split('/').length-b.split('/').length||a.localeCompare(b))};
  }
  const preview=(id:string,p:Plan):OrganizerPreview=>({token:fullHash(JSON.stringify({id,vault:vaultHash(vault),selected:p.selected,rejected:p.rejected,files:p.files.map(filePreview),newFolders:p.newFolders})),selected:p.selected,files:p.files.map(filePreview),newFolders:p.newFolders});
  const audit=(action:string,ok:boolean)=>db.recordSecurityAuditEvent({eventType:'organizer_changes',severity:ok?'info':'warn',summary:'Organizer approval '+action+(ok?': success':': interrupted or failed')});
  const setStatus=(id:string,status:Journal['status'])=>db.db.prepare('UPDATE organizer_change_batches SET status=?,updated_at=? WHERE task_id=?').run(status,new Date().toISOString(),id);
  function checkAfter(p:Plan,root:string) {
    for(const f of p.files){
      const after=resolveVaultPath(root,f.after.relativePath),before=resolveVaultPath(root,f.before.relativePath);
      if(readRaw(after)!==f.afterRaw||(before!==after&&exists(before)))throw new Error('A note or its original location changed since application. Undo refused; inspect the vault.');
    }
  }
  function restore(p:Plan,root:string){
    // Check every file before recovering anything. Never replace unrelated
    // content or a destination taken by another note after the review.
    for(const f of p.files){
      const a=resolveVaultPath(root,f.before.relativePath),b=resolveVaultPath(root,f.after.relativePath);
      if(a===b){const now=readRaw(a);if(now!==f.beforeRaw&&now!==f.afterRaw)throw new Error('Recovery blocked by a modified note.');}
      else if((exists(a)&&readRaw(a)!==f.beforeRaw)||(exists(b)&&readRaw(b)!==f.afterRaw)||(!exists(a)&&!exists(b)))throw new Error('Recovery blocked by a changed or missing path.');
    }
    for(const f of [...p.files].reverse()){
      const a=resolveVaultPath(root,f.before.relativePath),b=resolveVaultPath(root,f.after.relativePath);
      if(a===b){if(readRaw(a)!==f.beforeRaw)replaceExact(a,f.afterRaw,f.beforeRaw);}
      else {
        if(!exists(a)){fs.mkdirSync(path.dirname(a),{recursive:true});writeNew(a,f.beforeRaw);}
        if(exists(b)){if(readRaw(b)!==f.afterRaw)throw new Error('Recovery destination changed.');fs.unlinkSync(b);}
      }
    }
    for(const rel of [...p.newFolders].reverse()){
      const dir=resolveVaultPath(root,rel);if(exists(dir)&&fs.statSync(dir).isDirectory()&&!fs.readdirSync(dir).length)fs.rmdirSync(dir);
    }
    vault.refreshIndex();
    for(const f of p.files){const d=db.getVaultDocById(f.noteId);if(!d||d.relative_path!==f.before.relativePath||d.content_hash!==sha256(f.beforeRaw))throw new Error('Recovery index readback did not match the original note.');}
  }
  function apply(id:string,p:Plan){
    const root=vault.getActiveVaultConfig().vaultPath,now=new Date().toISOString();
    db.db.prepare('INSERT INTO organizer_change_batches(task_id,vault_hash,status,payload,created_at,updated_at) VALUES(?,?,?,?,?,?)').run(id,vaultHash(vault),p.selected.length?'applying':'rejected',security.encryptTextIfActive(JSON.stringify(p)),now,now);
    if(!p.selected.length)return;
    try {
      for(const dir of p.newFolders)fs.mkdirSync(resolveVaultPath(root,dir));
      for(const f of p.files){
        const a=resolveVaultPath(root,f.before.relativePath),b=resolveVaultPath(root,f.after.relativePath);
        if(readRaw(a)!==f.beforeRaw)throw new Error('Note changed before application.');
        if(a===b)replaceExact(a,f.beforeRaw,f.afterRaw);
        else {writeNew(b,f.afterRaw);if(readRaw(a)!==f.beforeRaw||readRaw(b)!==f.afterRaw)throw new Error('File changed during move.');fs.unlinkSync(a);}
      }
      checkAfter(p,root);vault.refreshIndex();
      for(const f of p.files){const d=db.getVaultDocById(f.noteId);if(!d||d.relative_path!==f.after.relativePath||d.content_hash!==sha256(f.afterRaw))throw new Error('Index readback did not match the approved changes.');}
      setStatus(id,'applied');audit('applied',true);
    }catch(err){
      try {restore(p,root);setStatus(id,'rolled_back');}
      catch {setStatus(id,'recovery_required');}
      audit('apply',false);throw new Error('Application interrupted. Check the recorded batch and recovery status before retrying.');
    }
  }
  function undo(id:string){
    if(security.isLocked())throw new Error('Unlock Second Brain first.');
    if(db.db.prepare('SELECT 1 FROM hermes_tasks WHERE '+activeSql+' LIMIT 1').get())throw new Error('Finish active Hermes tasks before undo.');
    const j=journal(id);if(!j||j.vault_hash!==vaultHash(vault)||!['applying','applied','undoing','recovery_required'].includes(j.status))throw new Error('No recoverable batch in this vault.');
    const p=unpack(j),root=vault.getActiveVaultConfig().vaultPath;
    if(j.status==='applied')checkAfter(p,root);
    setStatus(id,'undoing');
    try {restore(p,root);setStatus(id,'undone');audit('undo',true);}
    catch {setStatus(id,'recovery_required');audit('undo',false);throw new Error('Undo interrupted or blocked. Original snapshots are preserved in change history. Inspect the vault before retrying.');}
  }
  const guard=(req:Request,res:Response)=>{
    const host=req.headers.host;
    if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress||'')||!host||!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)||req.headers['x-forwarded-for']||req.headers['x-forwarded-host']||req.headers['sec-fetch-site']==='cross-site'||(req.method==='POST'&&req.headers.origin!=='http://'+host&&req.headers.origin!=='https://'+host)||(!security.isConfigured()&&req.headers.authorization)){
      res.status(403).json({error:'Organization approvals require the local Second Brain UI, not MCP credentials.'});return false;
    }
    res.setHeader('Cache-Control','no-store');return true;
  };
  const endpoint=(fn:(req:Request,res:Response)=>unknown)=>(req:Request,res:Response)=>{
    if(!guard(req,res))return;
    try{if(security.isLocked())throw new Error('Unlock Second Brain first.');fn(req,res);}
    catch(e){res.status(409).json({error:e instanceof Error?e.message:'Organization action failed.'});}
  };
  // Home only advertises reviews with actionable proposals that still pass
  // the current vault, receipt, privacy and note-hash checks. No preview/apply.
  const dashboardReviews = (): HomeReviewSummary => {
    if (security.isLocked() || vault.getActiveVaultConfig().isSampleVault)
      return { items: [], moreCandidates: false, available: false };
    const rows = db.db.prepare(`SELECT t.id, t.updated_at FROM hermes_tasks t
      WHERE t.status='completed'
      AND EXISTS (SELECT 1 FROM hermes_organizer_receipts r WHERE r.task_id=t.id)
      AND NOT EXISTS (SELECT 1 FROM organizer_change_batches b WHERE b.task_id=t.id)
      ORDER BY t.updated_at DESC, t.id DESC LIMIT 31`).all() as {id:string;updated_at:string}[];
    const items = rows.slice(0,30).flatMap(row=>{
      try {
        const proposalCount = proposed(row.id).filter(change=>!change.blocked).length;
        return proposalCount ? [{taskId:row.id, proposalCount, updatedAt:row.updated_at}] : [];
      } catch { return []; }
    });
    const recoveryCount=(db.db.prepare("SELECT COUNT(*) AS n FROM organizer_change_batches WHERE vault_hash=? AND status IN ('applying','undoing','recovery_required')").get(vaultHash(vault)) as {n:number}).n;
    return { items, moreCandidates:rows.length>30, available:true, recoveryCount };
  };
  const base='/api/hermes/organizer-changes/:id';
  app.get(base,endpoint((req,res)=>{
    const id=req.params.id,j=journal(id);
    if(j){if(j.vault_hash!==vaultHash(vault))throw new Error('Switch to the reviewed vault to inspect its decision history.');let proposals:OrganizerProposal[]=[];try{const t=getTask(id);proposals=parseOrganizerChanges(t.output!).map((c,index)=>({...c,index,title:db.getVaultDocById(c.noteId)?.title||c.noteId}));}catch{};return res.json({proposals,batch:publicBatch(j)} satisfies OrganizerChangesResponse);}
    try{return res.json({proposals:proposed(id)} satisfies OrganizerChangesResponse);}
    catch(e){return res.json({proposals:[],unavailable:e instanceof Error?e.message:'No eligible proposals.'} satisfies OrganizerChangesResponse);}
  }));
  app.post(base+'/preview',endpoint((req,res)=>res.json(preview(req.params.id,buildPlan(req.params.id,normalizeSelection.parse(req.body?.selected))))));
  app.post(base+'/apply',endpoint((req,res)=>{
    if(req.body?.confirmed!==true)throw new Error('Explicit approval of the preview is required.');
    const id=req.params.id,p=buildPlan(id,normalizeSelection.parse(req.body.selected)),expected=preview(id,p);
    if(req.body.token!==expected.token)throw new Error('The proposed changes or vault changed after preview. Preview again.');
    apply(id,p);res.json(publicBatch(journal(id)!));
  }));
  app.post(base+'/undo',endpoint((req,res)=>{
    if(req.body?.confirmed!==true)throw new Error('Explicit undo confirmation is required.');
    undo(req.params.id);res.json(publicBatch(journal(req.params.id)!));
  }));
  const decisionHistory = (): import('../src/types/approvals').ApprovalSummary['organizer']['history'] => {
    if (security.isLocked() || vault.getActiveVaultConfig().isSampleVault) return [];
    return db.db.prepare(`SELECT task_id AS taskId, status, updated_at AS updatedAt FROM organizer_change_batches
      WHERE vault_hash=? ORDER BY CASE WHEN status IN ('applying','undoing','recovery_required') THEN 0 ELSE 1 END, updated_at DESC LIMIT 100`)
      .all(vaultHash(vault)) as unknown as import('../src/types/approvals').ApprovalSummary['organizer']['history'];
  };
  return { dashboardReviews, decisionHistory };
}
