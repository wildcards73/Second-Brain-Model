import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { VisionSessionBroker, BLENDER_CAMERA_MANIFEST } from '../server/vision/sessionBroker.ts';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+M7XcAAAAASUVORK5CYII=','base64');
const identity={adapterId:'blender',instanceId:'instance',projectId:'project',revision:'revision',mode:'editor'};
const owner='browser-one';
function setup(){
  let now=100_000,valid=true,calls=0;
  const broker=new VisionSessionBroker((mime,bytes)=>{calls++;assert.equal(mime,'image/png');assert.deepEqual(bytes,png);return {width:1,height:1};},()=>now);
  const begin=()=>broker.begin({owner,valid:()=>valid});
  const pair=()=>broker.pair(begin().code,BLENDER_CAMERA_MANIFEST,identity);
  const request=()=>broker.request(owner);
  const response=(command:NonNullable<ReturnType<typeof broker.poll>['command']>)=>({
    protocolVersion:1,commandId:command.commandId,sessionId:command.sessionId,
    identity:command.identity,sourceId:command.sourceId,status:'captured',
    mime:'image/png',width:1,height:1,capturedAtMs:now,data:png.toString('base64'),
    sha256:createHash('sha256').update(png).digest('hex')});
  return {broker,begin,pair,request,response,advance:(ms:number)=>now+=ms,invalidate:()=>{valid=false;},calls:()=>calls};
}
test('pairing requires a short-lived one-use code; no adapter can promote itself',()=>{
  const {broker,begin,advance}=setup();
  assert.throws(()=>broker.pair('fake',BLENDER_CAMERA_MANIFEST,identity));
  const p=begin();
  assert.throws(()=>begin());
  assert.throws(()=>broker.pair(p.code,{...BLENDER_CAMERA_MANIFEST, operations:['capture','modify-object']},identity));
  assert.throws(()=>broker.pair(p.code,BLENDER_CAMERA_MANIFEST,identity));
  const p2=begin();advance(120_000);
  assert.throws(()=>broker.pair(p2.code,BLENDER_CAMERA_MANIFEST,identity));
  const p3=begin();for(let n=0;n<5;n++)assert.throws(()=>broker.pair('wrong',BLENDER_CAMERA_MANIFEST,identity));
  assert.throws(()=>broker.pair(p3.code,BLENDER_CAMERA_MANIFEST,identity));
});
test('only owning browser can issue or retrieve; only paired adapter can poll or submit',()=>{
  const {broker,pair,request,response,calls}=setup();
  const {token}=pair();
  assert.equal(broker.status(owner).state,'connected');
  assert.equal(broker.status('other').state,'idle');
  assert.throws(()=>broker.request('other'));
  assert.throws(()=>broker.poll('wrong',identity));
  assert.equal(broker.poll(token,identity).command,null);
  const id=request().commandId;
  const command=broker.poll(token,identity).command!;
  assert.equal(command.commandId,id);
  assert.equal(broker.poll(token,identity).command,null);
  assert.throws(()=>broker.submit('wrong',identity,response(command)));
  assert.throws(()=>broker.frame(owner,id));
  broker.submit(token,identity,response(command));
  assert.equal(calls(),1);
  assert.equal(broker.status(owner).frame?.id,id);
  assert.equal(broker.frame(owner,id).data,png.toString('base64'));
  assert.throws(()=>broker.frame('other',id));
  broker.stop('other');assert.equal(broker.status(owner).state,'connected');
  assert.throws(()=>broker.submit(token,identity,response(command)));
  broker.stop(owner);assert.equal(broker.status(owner).state,'idle');
  assert.throws(()=>broker.frame(owner,id));
});
test('expired security scope, project identity changes, and session expiry revoke access',()=>{
  const a=setup();const t=a.pair().token;a.request();a.invalidate();
  assert.throws(()=>a.broker.poll(t,identity));assert.equal(a.broker.hasGrant(),false);
  const b=setup();const u=b.pair().token;
  assert.throws(()=>b.broker.poll(u,{...identity,projectId:'other'}));assert.equal(b.broker.hasGrant(),false);
  const c=setup();const v=c.pair().token;c.advance(15*60_000);
  assert.throws(()=>c.broker.poll(v,identity));assert.equal(c.broker.hasGrant(),false);
});
test('undelivered, late, and digest-tampered results never create preview',()=>{
  const a=setup();const t=a.pair().token;a.request();
  assert.throws(()=>a.broker.submit(t,identity,{}));
  const cmd=a.broker.poll(t,identity).command!;
  assert.throws(()=>a.broker.submit(t,identity,{...a.response(cmd),sha256:'0'.repeat(64)}));
  assert.equal(a.broker.status(owner).frame,undefined);assert.equal(a.broker.hasGrant(),false);
  const b=setup();const u=b.pair().token;b.request();const late=b.broker.poll(u,identity).command!;
  b.advance(30_000);assert.throws(()=>b.broker.submit(u,identity,b.response(late)));
  assert.equal(b.broker.status(owner).frame,undefined);
});
test('failed capture is not a frame; a new request clears previous image; disconnect revokes',()=>{
  const {broker,pair,request,response,advance}=setup();const {token}=pair();
  request();const cmd=broker.poll(token,identity).command!;
  broker.submit(token,identity,response(cmd));
  advance(1000);request();assert.equal(broker.status(owner).frame,undefined);
  const c=broker.poll(token,identity).command!;
  broker.submit(token,identity,{protocolVersion:1,commandId:c.commandId,sessionId:c.sessionId,
    identity:c.identity,sourceId:c.sourceId,status:'failed',code:'capture-failed'});
  assert.equal(broker.status(owner).frame,undefined);
  broker.disconnect(token,identity);assert.equal(broker.hasGrant(),false);
});

test('internal capture receipt is server-owned, defensive, and revoked with its frame',()=>{
  const {broker,pair,request,response,advance}=setup();const {token}=pair();
  request();const c=broker.poll(token,identity).command!;
  assert.throws(()=>broker.captureProvenance(owner,c.commandId));
  broker.submit(token,identity,response(c));
  const receipt=broker.captureProvenance(owner,c.commandId);
  assert.equal(receipt.commandId,c.commandId);
  assert.equal(receipt.sessionId,c.sessionId);
  assert.equal(receipt.projectId,identity.projectId);
  assert.equal(receipt.sha256,createHash('sha256').update(png).digest('hex'));
  receipt.projectId='forged';
  assert.equal(broker.captureProvenance(owner,c.commandId).projectId,identity.projectId);
  assert.throws(()=>broker.captureProvenance('other',c.commandId));
  advance(1000);request();
  assert.throws(()=>broker.captureProvenance(owner,c.commandId));
});
