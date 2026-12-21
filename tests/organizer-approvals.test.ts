import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {createSecondBrainApp} from '../server/appFactory.ts';
import {vaultHash} from '../server/researchStorage.ts';
import {parseMarkdownNote} from '../server/vaultManager.ts';
import {parseOrganizerChanges} from '../server/organizerChanges.ts';
import {verifyReview} from '../server/organizerReview.ts';
import {organizerInstructions} from '../server/researchGuard.ts';
import {defaultResearchControls} from '../src/types/research.ts';
import {ORGANIZER_PROPOSAL_FORMAT,ORGANIZER_REVIEW_TEMPLATE} from '../src/utils/organizerPrompt.ts';
import type {OrganizerChange} from '../src/types/organizerChanges.ts';

const block=(changes:OrganizerChange[])=>'\n```organizer-changes\n'+JSON.stringify({changes})+'\n```\n';
const jsonBlock=(value:unknown)=>'\n```json\n'+JSON.stringify(value)+'\n```\n';
test('strict Organizer proposals never interpret free-form text or unknown operation types',()=>{
  assert.throws(()=>parseOrganizerChanges('Move all notes to Ideas.'));
  assert.throws(()=>parseOrganizerChanges('```organizer-changes\n{"changes":[{"type":"delete","noteId":"note-x","reason":"guess"}]}\n```'));
  const x:OrganizerChange={type:'tag',noteId:'note-x',tag:'test',reason:'Fictional'};
  assert.deepEqual(parseOrganizerChanges(block([x])),[x]);
  assert.throws(()=>parseOrganizerChanges(block([x])+block([x])));
  assert.throws(()=>parseOrganizerChanges('```organizer-changes\n{"changes":[{"type":"tag","noteId":"note-x","tag":"test","reason":"guess","path":"outside"}]}\n```'));
});

test('Ranked Organizer proposals accept only optional integer priority and preserve decision indices',()=>{
  const move:OrganizerChange={type:'move',noteId:'note-a',folder:'Reference',reason:'Reference material',priority:6};
  const tag:OrganizerChange={type:'tag',noteId:'note-b',tag:'technical-reference',reason:'Classification',priority:1};
  assert.deepEqual(parseOrganizerChanges(block([move,tag])),[move,tag]);
  assert.deepEqual(parseOrganizerChanges(jsonBlock([move,tag])),[move,tag]);
  for(const priority of [0,21,1.5,'high','1',null,{}]) assert.throws(()=>parseOrganizerChanges(jsonBlock([{...tag,priority}])));
  assert.throws(()=>parseOrganizerChanges(jsonBlock([{...move,force:true}])));
});

test('Generic review template and custom objectives both require an actionable proposal block',()=>{
  assert(ORGANIZER_REVIEW_TEMPLATE.includes(ORGANIZER_PROPOSAL_FORMAT));
  assert.match(ORGANIZER_REVIEW_TEMPLATE,/```organizer-changes\n\{"changes":\[/);
  assert.match(ORGANIZER_REVIEW_TEMPLATE,/One link adds BOTH directions/);
  assert.match(ORGANIZER_REVIEW_TEMPLATE,/missing folder can be created/);
  assert.match(ORGANIZER_REVIEW_TEMPLATE,/integer 1–20/);
  for(const objective of [ORGANIZER_REVIEW_TEMPLATE,'Review my notes.']){
    const prompt=organizerInstructions(defaultResearchControls(),objective,'test-task');
    assert(prompt.endsWith(ORGANIZER_PROPOSAL_FORMAT));
    assert.equal(prompt.split(ORGANIZER_PROPOSAL_FORMAT).length,2);
    assert.match(prompt,/organizerTaskId":"test-task"/);
    assert.match(prompt,/refuses additional distinct get_note/);
  }
});

test('Alternate fenced JSON proposals handle local model formatting without guessing from prose',()=>{
  const link:OrganizerChange={type:'link',noteId:'note-a',targetNoteId:'note-b',reason:'Related'};
  const reverse:OrganizerChange={...link,noteId:'note-b',targetNoteId:'note-a'};
  const tag:OrganizerChange={type:'tag',noteId:'note-a',tag:'reference',reason:'Classify'};
  const report='## PROPOSED CHANGES (JSON — READ ONLY PROPOSAL)'+jsonBlock([link,reverse,tag])+'\nStatus: no changes applied.';
  assert.deepEqual(parseOrganizerChanges(report),[link,tag]);
  assert.deepEqual(parseOrganizerChanges(jsonBlock({changes:[tag]})),[tag]);
  assert.deepEqual(parseOrganizerChanges(jsonBlock([])),[]);
  assert.deepEqual(parseOrganizerChanges(jsonBlock({changes:[link]}).replaceAll('\n','\r\n')),[link]);
  assert.deepEqual(parseOrganizerChanges('\n```organizer-changes\n'+JSON.stringify([link,reverse])+'\n```\n'),[link]);
  // Preserve indices of existing canonical review journals.
  assert.deepEqual(parseOrganizerChanges(block([link,reverse])),[link,reverse]);
  assert.throws(()=>parseOrganizerChanges(JSON.stringify([tag])));
  assert.throws(()=>parseOrganizerChanges(jsonBlock([tag])+jsonBlock([link])));
  assert.throws(()=>parseOrganizerChanges(jsonBlock({notes:[{id:'note-a'}]})));
  assert.throws(()=>parseOrganizerChanges(jsonBlock([{...tag,path:'outside'}])));
  assert.throws(()=>parseOrganizerChanges(jsonBlock([{...tag,type:'delete'}])));
  assert.throws(()=>parseOrganizerChanges(jsonBlock(Array(21).fill(link))));
  assert.throws(()=>parseOrganizerChanges('\n```organizer-changes\ninvalid\n```\n'+jsonBlock([tag])));
  assert.throws(()=>parseOrganizerChanges(jsonBlock([tag])+'\n```organizer-changes\nunclosed'));
});

test('Local Organizer approval requires actual full-read hash receipts, previews selected changes, verifies moves and links, and safely undoes exact files',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sb-organizer-apply-'));
  const old={...process.env};delete process.env.SECOND_BRAIN_MASTER_PASSWORD;delete process.env.SECOND_BRAIN_VAULT_PATH;
  const {app,db,vault,security,hermesControl}=createSecondBrainApp({dataDir:dir,envFilePath:path.join(dir,'.env')});
  const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));const addr=server.address();assert(addr&&typeof addr!=='string');
  const base='http://127.0.0.1:'+addr.port;
  const api=async(route:string,body?:object,headers:Record<string,string>={},method=body?'POST':'GET')=>{
    const res=await fetch(base+'/api/'+route,{method,headers:{'Content-Type':'application/json',Origin:base,...headers},...(body?{body:JSON.stringify(body)}:{})});
    return {status:res.status,data:await res.json()};
  };
  let client:Client|undefined;
  try {
    vault.switchToBlankVault();
    const root=vault.getActiveVaultConfig().vaultPath;
    db.setConfig('brainWorkspace:my-brain',JSON.stringify({domains:[{id:'ideas'},{id:'ai-tech'},{id:'private',privateLocalOnly:true}],nodes:[]}));
    const a=vault.saveQuickNote({title:'Fictional A',text:'Body A',explicitFolder:'Inbox',tags:['original']});
    const b=vault.saveQuickNote({title:'Fictional B',text:'Body B',explicitFolder:'Inbox',tags:['original']});
    const c=vault.saveQuickNote({title:'Unreviewed',text:'Body C',explicitFolder:'Inbox'});
    const d=vault.saveQuickNote({title:'Long note',text:'Long fictional content. '.repeat(1500),explicitFolder:'Inbox'});
    const aPath=path.join(root,a.relativePath),bPath=path.join(root,b.relativePath),dest=path.join(root,'Ideas','MCP',path.basename(aPath));
    const custom=fs.readFileSync(aPath,'utf8').replace('\n---\n','\ncustomField: "untouched"\n# metadata comment\n---\n').replace(/\n/g,'\r\n');
    fs.writeFileSync(aPath,custom);vault.refreshIndex();const rawB=fs.readFileSync(bPath,'utf8');
    const generated=await api('mcp/organizer/rotate-token',{});assert.equal(generated.status,200);
    const orgToken=generated.data.token;
    assert.equal((await api('mcp/config',{enabled:true,readOnly:false,allowedTools:['get_system_status','list_folders','search_knowledge','get_note','create_note','update_note']},{},'PUT')).status,200);
    client=new Client({name:'organizer-approvals-test',version:'1'});
    await client.connect(new StreamableHTTPClientTransport(new URL(base+'/mcp/organizer'),{requestInit:{headers:{Authorization:'Bearer '+orgToken}}}));
    const call=async(name:string,args:Record<string,unknown>={})=>client!.callTool({name,arguments:args});
    assert.equal((await client.listTools()).tools.length,5);
    assert((await call('create_note',{title:'No',text:'No'})).isError);
    // Reproduce the four-note Quick handoff: inventory is unlimited by the
    // body budget, truncated reads count, and a fourth distinct read is denied.
    const budgetId=crypto.randomUUID(), budgetAt=new Date().toISOString();
    const budgetOutput='Reviewed '+a.docId+block([{type:'tag',noteId:a.docId,tag:'ranked',reason:'Classification',priority:1}]);
    const budgetPayload={id:budgetId,toolScope:'profile_organizer',organizerVaultHash:vaultHash(vault),sessionId:'budget-test',startedAt:budgetAt,research:{maxMinutes:5,maxSources:3},output:budgetOutput,status:'running',createdAt:budgetAt,updatedAt:budgetAt};
    db.db.prepare('INSERT INTO hermes_tasks (id,status,payload,created_at,updated_at) VALUES(?,?,?,?,?)').run(budgetId,'running',security.encryptTextIfActive(JSON.stringify(budgetPayload)),budgetAt,budgetAt);
    assert(!(await call('get_system_status',{organizerTaskId:budgetId})).isError);
    assert(!(await call('list_notes',{limit:10})).isError);
    assert(!(await call('get_note',{id:a.docId})).isError);
    assert(!(await call('get_note',{id:b.docId})).isError);
    const longRead=await call('get_note',{id:d.docId});assert(!longRead.isError);
    assert.equal(JSON.parse((longRead.content as {text:string}[])[0].text).truncated,true);
    const refused=await call('get_note',{id:c.docId});assert(refused.isError);assert.match(JSON.stringify(refused.content),/note budget reached/i);assert(!JSON.stringify(refused.content).includes('Body C'));
    assert(!(await call('get_note',{id:a.docId})).isError); // repeat reads don't consume slots
    assert(!(await call('list_notes',{limit:10})).isError);
    const budgetEvidence=verifyReview(db,budgetId,budgetOutput);assert.equal(budgetEvidence.status,'verified');assert.equal(budgetEvidence.inventoryNoteCount,4);assert.equal(budgetEvidence.readNoteIds.length,3);assert.deepEqual(budgetEvidence.truncatedNoteIds,[d.docId]);assert.equal(budgetEvidence.noteBudgetBlocked,true);
    db.db.prepare('UPDATE hermes_tasks SET status=?,payload=? WHERE id=?').run('completed',security.encryptTextIfActive(JSON.stringify({...budgetPayload,status:'completed'})),budgetId);
    const budgetRoute='hermes/organizer-changes/'+budgetId;
    assert.equal((await api(budgetRoute)).data.proposals[0].priority,1);
    const budgetPreview=await api(budgetRoute+'/preview',{selected:[]});assert.equal(budgetPreview.status,200);
    assert.equal((await api(budgetRoute+'/apply',{selected:[],token:budgetPreview.data.token,confirmed:true})).data.status,'rejected');
    // Outside a bound review the dedicated credential's existing standalone
    // read-only behavior remains unchanged.
    assert(!(await call('get_note',{id:c.docId})).isError);
    const newReview=async(changes:OrganizerChange[],includeB=true,alternate=false)=>{
      const id=crypto.randomUUID(),now=new Date().toISOString(),output='Reviewed '+a.docId+(includeB?' and '+b.docId:'')+(alternate?jsonBlock(changes):block(changes));
      const payload={id,toolScope:'profile_organizer',organizerVaultHash:vaultHash(vault),sessionId:'local-test',startedAt:now,research:{maxMinutes:5,maxSources:3},output,status:'running',createdAt:now,updatedAt:now};
      db.db.prepare('INSERT INTO hermes_tasks (id,status,payload,created_at,updated_at) VALUES(?,?,?,?,?)').run(id,'running',security.encryptTextIfActive(JSON.stringify(payload)),now,now);
      assert(!(await call('get_system_status',{organizerTaskId:id})).isError);
      assert(!(await call('list_notes',{limit:10})).isError);
      assert(!(await call('get_note',{id:a.docId})).isError);
      if(includeB)assert(!(await call('get_note',{id:b.docId})).isError);
      assert.equal(verifyReview(db,id,output).status,'verified');
      db.db.prepare('UPDATE hermes_tasks SET status=?,payload=? WHERE id=?').run('completed',security.encryptTextIfActive(JSON.stringify({...payload,status:'completed'})),id);
      return 'hermes/organizer-changes/'+id;
    };
    const changes:OrganizerChange[]=[
      {type:'move',noteId:a.docId,folder:'Ideas/MCP',reason:'Reference folder',priority:1},
      {type:'domain',noteId:a.docId,domainId:'ai-tech',reason:'Technical notes'},
      {type:'tag',noteId:a.docId,tag:'technical-reference',reason:'Classification'},
      {type:'link',noteId:a.docId,targetNoteId:b.docId,reason:'Related reference'},
      {type:'tag',noteId:a.docId,tag:'rejected-tag',reason:'Do not select'},
      {type:'link',noteId:a.docId,targetNoteId:c.docId,reason:'Not read'},
      {type:'move',noteId:a.docId,folder:'../outside',reason:'Invalid path'},
    ];
    const route=await newReview(changes);
    const proposals=await api(route);assert.equal(proposals.status,200);assert.equal(proposals.data.proposals.length,7);assert(proposals.data.proposals[5].blocked);assert(proposals.data.proposals[6].blocked);
    assert(!proposals.data.proposals[0].blocked);
    const pendingHome=await api('home/summary');assert.equal(pendingHome.status,200);
    const pendingApprovals=await api('approvals/summary');assert.equal(pendingApprovals.status,200);
    assert.deepEqual(pendingApprovals.data.organizer.items,pendingHome.data.reviews.items);
    assert(pendingApprovals.data.organizer.history.some((h:any)=>h.status==='rejected'));
    assert.equal((await api('approvals/summary',undefined,{Authorization:'Bearer '+orgToken})).status,403);
    assert.deepEqual(pendingHome.data.reviews.items.map((review:{taskId:string;proposalCount:number})=>[review.taskId,review.proposalCount]),[[route.split('/').at(-1),5]]);
    assert.equal((await api('home/summary',undefined,{Authorization:'Bearer '+orgToken})).data.reviews.available,false);

    assert.equal(fs.readFileSync(aPath,'utf8'),custom);
    assert.equal((await api(route+'/preview',{selected:[5]})).status,409);
    assert.equal((await api(route+'/preview',{selected:[6]})).status,409);
    assert.equal((await api(route+'/preview',{selected:[0,0]})).status,409);
    assert.equal((await api(route+'/preview',{selected:[0]},{Authorization:'Bearer '+orgToken})).status,403);
    assert.equal((await api(route+'/preview',{selected:[0]},{Origin:'https://evil.invalid'})).status,403);
    const selected=[0,1,2,3];
    const preview=await api(route+'/preview',{selected});assert.equal(preview.status,200,JSON.stringify(preview.data));
    assert.equal(preview.data.files.length,2);assert.equal(preview.data.files[0].after.relativePath,'Ideas/MCP/'+path.basename(aPath));
    assert(!JSON.stringify(preview.data).includes('Body A'));assert(!fs.existsSync(dest));assert.equal(fs.readFileSync(aPath,'utf8'),custom);
    assert.equal((await api(route+'/apply',{selected,token:preview.data.token})).status,409);
    assert.equal((await api(route+'/apply',{selected,token:'forged',confirmed:true})).status,409);
    fs.appendFileSync(aPath,'\nChanged after preview');
    assert.equal((await api(route+'/apply',{selected,token:preview.data.token,confirmed:true})).status,409);
    fs.writeFileSync(aPath,custom);vault.refreshIndex();
    fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,'Existing destination');
    assert.equal((await api(route+'/preview',{selected})).status,409);
    assert.equal(fs.readFileSync(dest,'utf8'),'Existing destination');fs.unlinkSync(dest);fs.rmdirSync(path.dirname(dest));fs.rmdirSync(path.dirname(path.dirname(dest)));
    const preview2=await api(route+'/preview',{selected});assert.equal(preview2.status,200,JSON.stringify(preview2.data));
    const result=await api(route+'/apply',{selected,token:preview2.data.token,confirmed:true});assert.equal(result.status,200,JSON.stringify(result.data));assert.equal(result.data.status,'applied');
    assert.deepEqual(result.data.rejected,[4,5,6]);assert(!fs.existsSync(aPath));assert(fs.existsSync(dest));
    const changed=fs.readFileSync(dest,'utf8');const changedB=fs.readFileSync(bPath,'utf8');
    assert.equal(parseMarkdownNote(changed,a.relativePath).body,parseMarkdownNote(custom,a.relativePath).body);
    assert(changed.includes('customField: "untouched"\r\n# metadata comment\r\n'));
    assert(changed.includes('technical-reference'));assert(!changed.includes('rejected-tag'));
    assert.equal(db.getVaultDocById(a.docId)?.domain_id,'ai-tech');assert.equal(db.getVaultDocById(a.docId)?.relative_path,'Ideas/MCP/'+path.basename(aPath));
    assert(JSON.parse(db.getVaultDocById(a.docId)!.links_json).includes('vault-'+b.docId));
    assert(JSON.parse(db.getVaultDocById(b.docId)!.links_json).includes('vault-'+a.docId));
    assert.equal((await api(route)).data.batch.status,'applied');
    const approved=await api('approvals/summary');
    assert(approved.data.organizer.history.some((h:any)=>h.taskId===route.split('/').at(-1)&&h.status==='applied'));
    assert(!approved.data.organizer.items.some((h:any)=>h.taskId===route.split('/').at(-1)));
    assert(!JSON.stringify(approved.data).includes('Body A'));
    assert.equal((await api(route+'/apply',{selected,token:preview2.data.token,confirmed:true})).status,409);
    // Never allow undo to overwrite an external edit.
    fs.appendFileSync(bPath,'\nExternal change');assert.equal((await api(route+'/undo',{confirmed:true})).status,409);assert(fs.existsSync(dest));fs.writeFileSync(bPath,changedB);
    assert.equal((await api(route+'/undo',{confirmed:true})).data.status,'undone');
    assert((await api('approvals/summary')).data.organizer.history.some((h:any)=>h.taskId===route.split('/').at(-1)&&h.status==='undone'));
    assert.equal(fs.readFileSync(aPath,'utf8'),custom);assert.equal(fs.readFileSync(bPath,'utf8'),rawB);assert(!fs.existsSync(dest));assert(!fs.existsSync(path.dirname(dest)));
    assert.equal(db.getVaultDocById(a.docId)?.relative_path,a.relativePath);assert.equal(db.getVaultDocById(a.docId)?.domain_id,'ideas');
    // Legacy over-budget reviews stay advisory even if their ranked JSON is valid.
    const legacyRoute=await newReview([{type:'tag',noteId:a.docId,tag:'ranked',reason:'Legacy report',priority:1}]);
    const legacyId=legacyRoute.split('/').at(-1)!;
    const legacyRow=db.db.prepare('SELECT payload FROM hermes_tasks WHERE id=?').get(legacyId) as {payload:string};
    const legacyPayload=JSON.parse(security.decryptTextIfEncrypted(legacyRow.payload));legacyPayload.research.maxSources=1;
    db.db.prepare('UPDATE hermes_tasks SET payload=? WHERE id=?').run(security.encryptTextIfActive(JSON.stringify(legacyPayload)),legacyId);
    assert.match((await api(legacyRoute)).data.unavailable,/exceeded its 1-note budget/);
    assert.equal((await api(legacyRoute+'/preview',{selected:[0]})).status,409);
    // A generic local-model JSON array yields selectable proposals but uses
    // exactly the same verified read receipts, preview and approval checks.
    const alternateRoute=await newReview([
      {type:'link',noteId:a.docId,targetNoteId:b.docId,reason:'Related notes'},
      {type:'link',noteId:b.docId,targetNoteId:a.docId,reason:'Reverse suggestion'},
      {type:'link',noteId:a.docId,targetNoteId:c.docId,reason:'Unreviewed note'},
    ],true,true);
    const alternateProposals=await api(alternateRoute);assert.equal(alternateProposals.status,200);
    assert.equal(alternateProposals.data.proposals.length,2);assert(!alternateProposals.data.proposals[0].blocked);assert(alternateProposals.data.proposals[1].blocked);
    assert.equal((await api(alternateRoute+'/preview',{selected:[1]})).status,409);
    const alternatePreview=await api(alternateRoute+'/preview',{selected:[0]});assert.equal(alternatePreview.status,200);assert.equal(alternatePreview.data.files.length,2);
    assert.equal(fs.readFileSync(aPath,'utf8'),custom);
    assert.equal((await api(alternateRoute+'/apply',{selected:[0],token:alternatePreview.data.token,confirmed:true})).data.status,'applied');
    assert(JSON.parse(db.getVaultDocById(a.docId)!.links_json).includes('vault-'+b.docId));
    assert(JSON.parse(db.getVaultDocById(b.docId)!.links_json).includes('vault-'+a.docId));
    assert.equal((await api(alternateRoute+'/undo',{confirmed:true})).data.status,'undone');
    assert.equal(fs.readFileSync(aPath,'utf8'),custom);assert.equal(fs.readFileSync(bPath,'utf8'),rawB);
    // Legacy report without content hashes, stale proposal and privacy change are blocked.
    const rejectRoute=await newReview([{type:'tag',noteId:a.docId,tag:'never',reason:'Rejected'}]);
    const rejectedPreview=await api(rejectRoute+'/preview',{selected:[]});assert.equal(rejectedPreview.status,200);
    assert.equal((await api(rejectRoute+'/apply',{selected:[],token:rejectedPreview.data.token,confirmed:true})).data.status,'rejected');assert.equal(fs.readFileSync(aPath,'utf8'),custom);
    const privateRoute=await newReview([{type:'domain',noteId:a.docId,domainId:'private',reason:'Never expose private domain'}]);
    assert.equal((await api(privateRoute+'/preview',{selected:[0]})).status,409);
    const noHashRoute=await newReview([{type:'tag',noteId:a.docId,tag:'never',reason:'Legacy evidence'}]);
    db.db.prepare("UPDATE hermes_organizer_receipts SET detail='body' WHERE task_id=? AND tool='get_note'").run(noHashRoute.split('/').at(-1)!);
    assert((await api(noHashRoute)).data.proposals[0].blocked);
    const rollbackRoute=await newReview([{type:'tag',noteId:a.docId,tag:'rollback',reason:'I/O failure'}]);
    const rollbackPreview=await api(rollbackRoute+'/preview',{selected:[0]});assert.equal(rollbackPreview.status,200);
    const originalRefresh=vault.refreshIndex.bind(vault);let once=true;
    vault.refreshIndex=()=>{if(once){once=false;throw new Error('Simulated index failure');}return originalRefresh();};
    try{assert.equal((await api(rollbackRoute+'/apply',{selected:[0],token:rollbackPreview.data.token,confirmed:true})).status,409);}finally{vault.refreshIndex=originalRefresh;}
    assert.equal((await api(rollbackRoute)).data.batch.status,'rolled_back');assert.equal(fs.readFileSync(aPath,'utf8'),custom);
    const decidedHome=await api('home/summary');
    assert(!decidedHome.data.reviews.items.some((review:{taskId:string})=>review.taskId===route.split('/').at(-1)));
    // Existing at-rest encryption protects approval snapshots after password setup.
    security.setupMasterPassword({password:'local example password'});
    const stored=db.db.prepare('SELECT payload FROM organizer_change_batches WHERE task_id=?').get(route.split('/').at(-1)!) as {payload:string};
    assert(!stored.payload.includes('Body A'));security.lock();
    assert.equal((await api(route)).status,401);
    const unlocked=security.unlock('local example password');assert.equal((await api(route,undefined,{Authorization:'Bearer '+unlocked.token})).data.batch.status,'undone');
  }finally{
    hermesControl.stopResearchWatchdog();await client?.close();await new Promise<void>(r=>server.close(()=>r()));db.db.close();fs.rmSync(dir,{recursive:true,force:true});for(const key of Object.keys(process.env))if(!(key in old))delete process.env[key];Object.assign(process.env,old);
  }
});
