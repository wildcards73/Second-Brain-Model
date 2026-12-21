import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createSecondBrainApp} from '../server/appFactory.ts';
import {HomeDashboardView} from '../src/components/HomeDashboard';
import type {HomeSummary} from '../src/types/home';

test('Home reads saved local task, maintenance and note summaries without gateway or source requests',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sb-home-'));
  const previous={...process.env};
  delete process.env.SECOND_BRAIN_MASTER_PASSWORD;delete process.env.SECOND_BRAIN_VAULT_PATH;
  let sourceCalls=0;
  const {app,db,vault,security,hermesControl}=createSecondBrainApp({dataDir:dir,envFilePath:path.join(dir,'.env'),maintenanceSourceReaderForTest:async()=>{sourceCalls++;throw Error('Offline');}});
  const server=app.listen(0,'127.0.0.1');
  await new Promise<void>(r=>server.once('listening',r));
  const addr=server.address();assert(addr&&typeof addr!=='string');
  const base='http://127.0.0.1:'+addr.port;
  let token:string|undefined;
  const originalFetch=globalThis.fetch;
  let networkCalls=0;
  globalThis.fetch=async(input,init)=>{
    const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
    if (!url.startsWith(base+'/')) {networkCalls++;throw Error('Unexpected outbound network call');}
    return originalFetch(input,init);
  };
  const api=async(route:string,body?:object,origin=base)=>{
    const response=await fetch(base+'/api/'+route,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',Origin:origin,...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})});
    return {status:response.status,data:await response.json(),cache:response.headers.get('cache-control')};
  };
  try {
    vault.switchToBlankVault();
    const empty=await api('home/summary');assert.equal(empty.status,200);assert.equal(empty.cache,'no-store');
    assert.equal(empty.data.maintenance.total,0);assert.equal(empty.data.tasks.activeCount,0);
    const note=vault.saveQuickNote({title:'Local technical note',text:'Body secret marker. https://example.com/page',explicitFolder:'Sources'});
    const file=path.join(vault.getActiveVaultConfig().vaultPath,note.relativePath),before=fs.readFileSync(file,'utf8');
    const overview=await api('maintenance');
    assert.equal((await api('maintenance/'+note.docId+'/settings',{vaultId:overview.data.vaultId,contentHash:overview.data.notes[0].contentHash,days:null,queued:true})).status,200);
    const now=new Date().toISOString();
    const insert=(id:string,status:string,prompt:string)=>db.db.prepare('INSERT INTO hermes_tasks (id,status,payload,created_at,updated_at) VALUES(?,?,?,?,?)').run(id,status,security.encryptTextIfActive(JSON.stringify({id,status,prompt,profileLabel:'Local Research',createdAt:now,updatedAt:now,output:'Private output marker',approvals:status==='waiting_for_approval'?[{requestId:'request-1',generation:2,description:'Inspect proposed local action'}]:[],history:[],sessionId:'test'})),now,now);
    insert('fixture-active','waiting_for_approval','Review local notes\nFull prompt marker');
    insert('fixture-queued','queued','Next task');
    insert('fixture-completed','completed','Previous task');
    const taskRows=db.db.prepare('SELECT * FROM hermes_tasks ORDER BY id').all();
    const result=await api('home/summary');assert.equal(result.status,200,JSON.stringify(result.data));
    const summary=result.data as HomeSummary;
    assert.equal(summary.tasks?.activeCount,1);assert.equal(summary.tasks?.attentionCount,1);assert.equal(summary.tasks?.queuedCount,1);
    assert.equal(summary.tasks?.active[0].id,'fixture-active');assert.equal(summary.tasks?.active[0].title,'Review local notes');
    assert.equal(summary.tasks?.recent[0].id,'fixture-completed');
    assert.equal(summary.maintenance.total,1);assert.equal(summary.maintenance.queued,1);assert.equal(summary.maintenance.needsReview,1);
    assert.equal(summary.maintenance.items[0].id,note.docId);assert.equal(summary.recentNotes[0].path,note.relativePath);
    assert(!JSON.stringify(summary).includes('Body secret marker'));assert(!JSON.stringify(summary).includes('Private output marker'));assert(!JSON.stringify(summary).includes('Full prompt marker'));
    assert.deepEqual(db.db.prepare('SELECT * FROM hermes_tasks ORDER BY id').all(),taskRows);
    assert.equal(fs.readFileSync(file,'utf8'),before);
    const inbox=await api('approvals/summary');assert.equal(inbox.status,200);assert.equal(inbox.cache,'no-store');
    assert.equal(inbox.data.hermes.length,1);assert.deepEqual(inbox.data.hermes[0].approvals,[{requestId:'request-1',generation:2,description:'Inspect proposed local action'}]);
    assert.equal(inbox.data.maintenance[0].id,note.docId);assert.deepEqual(inbox.data.maintenanceHistory,[]);
    assert(!JSON.stringify(inbox.data).includes('Body secret marker'));assert(!JSON.stringify(inbox.data).includes('Private output marker'));assert(!JSON.stringify(inbox.data).includes('Full prompt marker'));
    assert.equal((await api('approvals/summary',undefined,'https://untrusted.invalid')).status,403);
    const proxied=await fetch(base+'/api/approvals/summary',{headers:{'x-forwarded-for':'192.0.2.1'}});assert.equal(proxied.status,403);
    const payload={vaultId:overview.data.vaultId,contentHash:overview.data.notes[0].contentHash,findings:'Local review update',sources:[]};
    const preview=await api('maintenance/'+note.docId+'/preview',payload);assert.equal(preview.status,200);
    assert.equal(fs.readFileSync(file,'utf8'),before);
    assert.equal((await api('maintenance/'+note.docId+'/approve',{...payload,...preview.data,confirmed:false})).status,400);
    assert.equal((await api('maintenance/'+note.docId+'/approve',{...payload,...preview.data,confirmed:true})).status,200);
    const recorded=await api('approvals/summary');assert.deepEqual(recorded.data.maintenance,[]);
    assert.equal(recorded.data.maintenanceHistory[0].id,note.docId);assert.equal(recorded.data.maintenanceHistory[0].outcome,'appended');
    assert(!JSON.stringify(recorded.data).includes('Local review update'));
    assert.deepEqual(db.db.prepare('SELECT * FROM hermes_tasks ORDER BY id').all(),taskRows);
    assert.equal(sourceCalls,0);assert.equal(networkCalls,0);
    assert.equal((await api('home/summary',undefined,'https://untrusted.invalid')).status,403);
    // Password/session requirements apply just as for the individual workspaces.
    token=security.setupMasterPassword({password:'local-demo-password'}).token;
    assert.equal((await api('home/summary')).status,200);
    security.lock();assert.equal((await api('home/summary')).status,401);assert.equal((await api('approvals/summary')).status,401);
    assert.equal(networkCalls,0);
  } finally {
    globalThis.fetch=originalFetch;hermesControl.stopResearchWatchdog();await new Promise<void>(r=>server.close(()=>r()));db.db.close();
    fs.rmSync(dir,{recursive:true,force:true});process.env=previous;
  }
});

const noop=()=>{};
test('Home renders real snapshot data with direct workspace actions and truthful loading/empty states',()=>{
  const baseProps={onNavigate:noop,onCreateNote:noop,onOpenTask:noop,onOpenMaintenance:noop,onOpenNote:noop,onRefresh:noop};
  const snapshot:HomeSummary={
    asOf:'2026-12-20T12:00:00Z',sample:false,
    tasks:{activeCount:1,queuedCount:0,attentionCount:1,active:[{id:'task-1',title:'Check research',profileLabel:'Research Agent',status:'waiting_for_approval',updatedAt:'2026-12-20T12:00:00Z'}],queued:[],recent:[]},
    reviews:{available:true,moreCandidates:false,items:[{taskId:'review-1',proposalCount:2,updatedAt:'2026-12-20T12:00:00Z'}]},
    maintenance:{total:1,needsReview:1,queued:1,reviewed:0,items:[{id:'note-1',title:'Reference note',path:'Sources/reference.md',updatedAt:'2026-12-20T12:00:00Z',status:'due',queued:true,sourceAttention:false}]},
    recentNotes:[{id:'note-1',title:'Reference note',path:'Sources/reference.md',updatedAt:'2026-12-20T12:00:00Z'}],
  };
  const render=(data:HomeSummary|null,error='',loading=false)=>renderToStaticMarkup(React.createElement(HomeDashboardView,{...baseProps,snapshot:data,error,loading}));
  const html=render(snapshot);
  for(const text of ['Needs your attention','Knowledge Organizer review','2 recommendations available','Check research','Research Agent','Reference note','Recent notes','Refresh Home','Open Approvals','New note','Task Center','Ask &amp; Chat'])assert.ok(html.includes(text),text);
  assert.doesNotMatch(html,/Approve review|Start next|Confirm &amp; apply/);
  assert.match(render(null,'',true),/Loading local dashboard/);
  assert.doesNotMatch(render(null,'Unavailable'),/No pending decisions/);
  assert.match(render(null,'Unavailable'),/Unavailable/);
  const sample=render({...snapshot,sample:true,tasks:null,reviews:{available:false,moreCandidates:false,items:[]},recentNotes:[]});
  assert.match(sample,/Switch to My Brain/);assert.doesNotMatch(sample,/Check research|Reference note/);
});
