import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { createSecondBrainApp } from '../server/appFactory.ts';
import { BLENDER_CAMERA_MANIFEST } from '../server/vision/sessionBroker.ts';

test('Vision HTTP: browser ownership, adapter isolation, verified capture, vault/lock revocation',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sb-vision-'));
  const old={...process.env};
  delete process.env.SECOND_BRAIN_MASTER_PASSWORD;delete process.env.SECOND_BRAIN_VAULT_PATH;
  const {app,db,vault,security}=createSecondBrainApp({dataDir:path.join(dir,'data'),envFilePath:path.join(dir,'.env')});
  const server=app.listen(0,'127.0.0.1');
  await new Promise<void>(resolve=>server.once('listening',resolve));
  const addr=server.address();assert(addr&&typeof addr!=='string');
  const base='http://127.0.0.1:'+addr.port;
  const client=randomUUID();
  let auth:string|undefined;
  const request=async(route:string,body?:object,headers:Record<string,string>={})=>{
    const r=await fetch(base+route,{method:body?'POST':'GET',headers:{...(body?{'Content-Type':'application/json'}:{}),...headers},...(body?{body:JSON.stringify(body)}:{})});
    return {status:r.status,headers:r.headers,data:await r.json()};
  };
  const ui=(route:string,body?:object,headers:Record<string,string>={})=>request('/api/vision/'+route,body,{'X-Vision-Client':client,Origin:base,...(auth?{Authorization:'Bearer '+auth}:{}),...headers});
  const identity={adapterId:'blender',instanceId:'i1',projectId:'p1',revision:'r1',mode:'editor'};
  let token='';
  const bridge=(route:string,body:object,headers:Record<string,string>={})=>request('/vision-bridge/'+route,body,{...(token?{Authorization:'Bearer '+token}:{}),...headers});
  const pair=async()=>{
    const p=await ui('pairing',{});assert.equal(p.status,200,JSON.stringify(p.data));
    const r=await bridge('pair',{code:p.data.code,manifest:BLENDER_CAMERA_MANIFEST,identity});assert.equal(r.status,200,JSON.stringify(r.data));token=r.data.token;
  };
  try {
    vault.switchToSampleVault();
    assert.equal((await ui('pairing',{})).status,400);
    vault.switchToBlankVault();
    assert.equal((await ui('pairing',{}, {Origin:'http://evil.invalid'})).status,403);
    assert.equal((await ui('pairing',{}, {'X-Forwarded-For':'127.0.0.1'})).status,403);
    assert.equal((await bridge('pair',{}, {Origin:base})).status,403);
    await pair();
    const s=await ui('status');assert.equal(s.headers.get('cache-control'),'no-store');assert.equal(s.data.state,'connected');
    assert.equal((await ui('capture',{}, {'X-Vision-Client':randomUUID()})).status,400);
    assert.equal((await bridge('poll',{identity},{Authorization:'Bearer '+'0'.repeat(64)})).status,403);
    assert.equal((await ui('capture',{})).status,200);
    const c=(await bridge('poll',{identity})).data.command;
    assert.equal(c.kind,'capture');
    const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+M7XcAAAAASUVORK5CYII=','base64');
    const result={protocolVersion:1,commandId:c.commandId,sessionId:c.sessionId,identity:c.identity,sourceId:c.sourceId,
      status:'captured',mime:'image/png',width:1,height:1,capturedAtMs:Date.now(),data:bytes.toString('base64'),sha256:createHash('sha256').update(bytes).digest('hex')};
    assert.equal((await bridge('result',{identity,result})).status,200);
    assert.equal((await ui('frame/'+c.commandId)).data.data,result.data);
    assert.equal((await ui('frame/'+c.commandId,undefined,{'X-Vision-Client':randomUUID()})).status,400);
    assert.equal((await ui('stop',{})).status,200);
    assert.equal((await bridge('poll',{identity})).status,403);
    await pair();
    await request('/api/vault/sample',{});
    assert.equal((await bridge('poll',{identity})).status,403);
    vault.switchToBlankVault();
    auth=security.setupMasterPassword({password:'vision-test-password-123'}).token;
    await pair();
    await request('/api/security/lock',{}, {Origin:base,Authorization:'Bearer '+auth});
    assert.equal((await bridge('poll',{identity})).status,403);
    assert.equal((await ui('status')).status,401);
  }finally{
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    db.db.close();fs.rmSync(dir,{recursive:true,force:true});process.env=old;
  }
});
