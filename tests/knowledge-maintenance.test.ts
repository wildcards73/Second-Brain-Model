import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSecondBrainApp } from '../server/appFactory.ts';
import { freshness, maintenanceUrls } from '../server/knowledgeMaintenance.ts';

test('freshness derives from review date and content, never mere edit time',()=>{
  const r={interval_days:null,queued:0,reviewed_at:'2026-01-01T00:00:00.000Z',reviewed_hash:'original'};
  assert.equal(freshness(undefined,'original',30).status,'unreviewed');
  assert.equal(freshness(r,'original',30,Date.parse('2026-01-30T23:59:59.000Z')).status,'current');
  assert.equal(freshness(r,'original',30,Date.parse('2026-01-31T00:00:00.000Z')).status,'due');
  assert.equal(freshness(r,'updated',30,Date.parse('2026-01-02T00:00:00.000Z')).status,'changed');
  assert.deepEqual(maintenanceUrls('[Source](https://example.com/doc#section). https://example.com/doc https://user:pw@example.com/private https://example.com/?token=abc'),['https://example.com/doc']);
});

test('offline queue, approved append, source baselines, failed checks, vault isolation and privacy',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sb-maintenance-'));
  const old={...process.env};
  delete process.env.SECOND_BRAIN_MASTER_PASSWORD;delete process.env.SECOND_BRAIN_VAULT_PATH;
  let calls=0, sourceText:string|null='First version of official documentation.';
  const services=createSecondBrainApp({dataDir:path.join(dir,'data'),envFilePath:path.join(dir,'.env'),maintenanceSourceReaderForTest:async url=>{
    assert.equal(url,'https://example.com/doc');calls++;if(sourceText===null)throw new Error('Offline');return sourceText;
  }});
  const {db,vault,security}=services;
  const server=services.app.listen(0,'127.0.0.1');
  await new Promise<void>(resolve=>server.once('listening',resolve));
  const addr=server.address();assert(addr&&typeof addr!=='string');
  const base='http://127.0.0.1:'+addr.port;
  let token:string|undefined;
  const api=async(route='',body?:object,origin=base)=>{
    const res=await fetch(base+'/api/maintenance'+route,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',Origin:origin,...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})});
    return {status:res.status,data:await res.json()};
  };
  try {
    vault.switchToBlankVault();
    const firstRoot=vault.getActiveVaultConfig().vaultPath;
    const saved=vault.saveQuickNote({title:'Technical reference',text:'Original facts. Source: https://example.com/doc',explicitFolder:'Sources'});
    const id='/'+saved.docId, file=path.join(firstRoot,saved.relativePath);
    const raw=fs.readFileSync(file,'utf8').replace('\n---\n','\ncustomField: "preserve"\n---\n').replaceAll('\n','\r\n');
    fs.writeFileSync(file,raw);vault.refreshIndex();
    let result=await api();assert.equal(result.status,200);assert.equal(result.data.notes.length,1);
    const vaultId=result.data.vaultId;
    const ident={vaultId,contentHash:result.data.notes[0].contentHash};
    assert.equal(result.data.defaultDays,30);assert.equal(result.data.notes[0].status,'unreviewed');assert.equal(calls,0);
    assert.equal((await api('/preferences',{vaultId,days:7})).status,200);
    assert.equal((await api('/preferences',{vaultId,days:0})).status,400);
    result=await api(id+'/settings',{...ident,days:null,queued:true});
    assert.equal(result.data.note.queued,true);assert.equal(result.data.note.intervalDays,7);assert.equal(calls,0);
    assert.equal((await api(id+'/check',{...ident,url:'https://other.example/doc',confirmed:true})).status,400);
    assert.equal((await api(id+'/check',{...ident,url:'https://example.com/doc',confirmed:false})).status,400);
    result=await api(id+'/check',{...ident,url:'https://example.com/doc',confirmed:true});
    assert.equal(result.data.source.status,'baseline');assert.equal(calls,1);
    const firstSuccess=result.data.source.successfulAt;
    sourceText=null;
    result=await api(id+'/check',{...ident,url:'https://example.com/doc',confirmed:true});
    assert.equal(result.data.source.status,'unavailable');assert.equal(result.data.source.successfulAt,firstSuccess);
    sourceText='Second version, updated.';
    result=await api(id+'/check',{...ident,url:'https://example.com/doc',confirmed:true});
    assert.equal(result.data.source.status,'changed');
    assert.equal((await api()).data.notes[0].sourceAttention,true);
    assert.equal((await api(id+'/check',{...ident,url:'https://example.com/doc',confirmed:true})).data.source.status,'changed');
    assert.equal((await api(id)).data.note.reviewedAt,null);
    assert.equal(fs.readFileSync(file,'utf8'),raw);
    // Reject private policy and cross origin without disabling local review.
    security.updatePolicy({blockAllCloudAi:true});
    assert.equal((await api(id)).data.networkAllowed,false);
    assert.equal((await api(id+'/check',{...ident,url:'https://example.com/doc',confirmed:true})).status,400);
    assert.equal(calls,4);
    assert.equal((await api(id+'/settings',{...ident,days:14,queued:true},'http://evil.example')).status,403);
    const payload={...ident,findings:'Verified update to the original information.',sources:['https://example.com/doc']};
    result=await api(id+'/preview',payload);assert.equal(result.status,200);const preview=result.data;
    assert.match(preview.append,/Knowledge review/);assert.match(preview.append,/Verified update/);assert.equal(fs.readFileSync(file,'utf8'),raw);
    assert.equal((await api(id+'/approve',{...payload,...preview,confirmed:false})).status,400);
    assert.equal((await api(id+'/approve',{...payload,...preview,findings:'Tampered',confirmed:true})).status,400);
    result=await api(id+'/approve',{...payload,...preview,confirmed:true});
    assert.equal(result.status,200,JSON.stringify(result.data));
    assert.equal(result.data.note.status,'current');assert.equal(result.data.note.queued,false);assert.equal(result.data.history[0].outcome,'appended');
    assert.equal(result.data.sources[0].status,'unchanged');assert.equal(result.data.note.sourceAttention,false);
    assert.equal(fs.readFileSync(file,'utf8'),raw+preview.append);
    assert.equal((await api(id+'/approve',{...payload,...preview,confirmed:true})).status,400);
    // An external modification invalidates the preview, even before an index refresh.
    const beforeEdit=result.data.note.contentHash;
    const empty={vaultId,contentHash:beforeEdit,findings:'',sources:[]};
    const draft=(await api(id+'/preview',empty)).data;
    fs.appendFileSync(file,'External edit.');
    assert.equal((await api(id+'/approve',{...empty,...draft,confirmed:true})).status,400);
    vault.refreshIndex();
    assert.equal((await api()).data.notes[0].status,'changed');
    const newHash=(await api()).data.notes[0].contentHash;
    const manual={vaultId,contentHash:newHash,findings:'',sources:[]};
    const manualPreview=(await api(id+'/preview',manual)).data;
    const edited=fs.readFileSync(file,'utf8');
    assert.equal((await api(id+'/approve',{...manual,...manualPreview,confirmed:true})).status,200);
    assert.equal(fs.readFileSync(file,'utf8'),edited);
    assert.equal((await api(id+'/approve',{...manual,...manualPreview,confirmed:true})).status,400);
    // A changed citation can be acknowledged without appending text.
    security.updatePolicy({blockAllCloudAi:false});
    sourceText='Third version.';
    const reviewOnly={vaultId,contentHash:newHash,findings:'',sources:['https://example.com/doc']};
    assert.equal((await api(id+'/check',{...reviewOnly,url:'https://example.com/doc',confirmed:true})).data.source.status,'changed');
    const pending=(await api(id+'/preview',reviewOnly)).data;
    sourceText='Fourth version.';
    await api(id+'/check',{...reviewOnly,url:'https://example.com/doc',confirmed:true});
    assert.equal((await api(id+'/approve',{...reviewOnly,...pending,confirmed:true})).status,400);
    const currentPreview=(await api(id+'/preview',reviewOnly)).data;
    assert.equal(currentPreview.append,'');assert.deepEqual(currentPreview.acknowledgedSources,['https://example.com/doc']);
    result=await api(id+'/approve',{...reviewOnly,...currentPreview,confirmed:true});
    assert.equal(result.status,200);assert.equal(result.data.note.sourceAttention,false);assert.equal(fs.readFileSync(file,'utf8'),edited);
    // Another vault with the same note ID must not inherit review state.
    const secondRoot=path.join(dir,'other');vault.openOrCreateVault(secondRoot,'create');
    fs.copyFileSync(file,path.join(secondRoot,'Sources','copy.md'));vault.refreshIndex();
    result=await api();assert.equal(result.data.defaultDays,30);assert.equal(result.data.notes[0].id,saved.docId);assert.equal(result.data.notes[0].status,'unreviewed');
    assert.equal((await api(id+'/settings',{...manual,days:30,queued:true})).status,400);
    vault.openOrCreateVault(firstRoot,'open');
    assert.equal((await api()).data.notes[0].status,'current');
    // A configured password is enforced by the existing API gate.
    token=security.setupMasterPassword({password:'test-password-123'}).token;
    assert.equal((await api()).status,200);security.lock();
    assert.equal((await api()).status,401);
  }finally{
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    db.db.close();fs.rmSync(dir,{recursive:true,force:true});process.env=old;
  }
});
