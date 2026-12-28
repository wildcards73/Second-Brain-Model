import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { AdapterRegistry, PLANNED_ADAPTERS, parseAdapterManifest } from '../server/vision/adapterRegistry.ts';
import { CaptureLedger, VISION_LIMITS, parseCaptureResult } from '../server/vision/protocol.ts';
import { VISION_DEFAULT_PERMISSIONS, type AdapterManifest, type CaptureCommand,
  type CaptureSuccess, type VisionIdentity } from '../src/types/vision.ts';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+M7XcAAAAASUVORK5CYII=', 'base64');
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const manifest: AdapterManifest = {adapterId:'mock-screen', adapterVersion:'1.0.0', protocolVersion:1,
  modes:['emulator'], sourceKinds:['screen'], operations:['capture']};
const identity: VisionIdentity = {adapterId:manifest.adapterId, instanceId:'instance1', projectId:'project1', revision:'r1', mode:'emulator'};

function setup() {
  const registry = new AdapterRegistry();
  registry.registerTrusted(manifest);
  let now = 100_000;
  let validated = 0;
  const ledger = new CaptureLedger({registry, authenticatedIdentity:identity, negotiatedManifest:manifest,
    sessionId:'session1', authorizedSources:[{id:'screen1',kind:'screen',label:'Test app screen'}],
    clock:()=>now, validateImage:(mime,bytes)=>{
      // Strict fixture callback proves validation is mandatory. Production will
      // inject the existing image validator rather than trust adapter dimensions.
      validated++; assert.equal(mime,'image/png'); assert.deepEqual(bytes,png);
      return {width:1,height:1};
    }});
  const issue=()=>ledger.issue(identity,'screen1',720,1280);
  const reply=(c:CaptureCommand, overrides:Partial<CaptureSuccess>={}):CaptureSuccess=>({
    protocolVersion:1, commandId:c.commandId, sessionId:c.sessionId, identity:c.identity, sourceId:c.sourceId,
    status:'captured', capturedAtMs:now, mime:'image/png', width:1, height:1,
    data:png.toString('base64'), sha256:hash(png), ...overrides});
  return {registry,ledger,issue,reply,advance:(ms:number)=>{now+=ms;},validated:()=>validated};
}

test('catalogue is informational; no planned app is registered by default',()=>{
  assert.deepEqual(PLANNED_ADAPTERS.map(a=>a.adapterId),['blender','unity','unreal','roblox','android-studio']);
  const registry=new AdapterRegistry();
  assert.throws(()=>registry.negotiate({...manifest,adapterId:'blender'}),/Unapproved/);
  assert.deepEqual(VISION_DEFAULT_PERMISSIONS,{mode:'observe',operations:[]});
});
test('registry rejects unknown versions, undeclared operations and untrusted extra fields',()=>{
  const {registry}=setup();
  assert.throws(()=>registry.negotiate({...manifest,adapterVersion:'2.0.0'}),/Unapproved/);
  assert.throws(()=>registry.negotiate({...manifest,protocolVersion:2}),/unsupported/);
  assert.throws(()=>registry.negotiate({...manifest,operations:['capture','execute']}),/capability/);
  assert.throws(()=>parseAdapterManifest({...manifest, url:'http://example.com'}),/Invalid/);
  assert.throws(()=>parseAdapterManifest({...manifest,operations:['capture','capture']}),/Invalid/);
  assert.throws(()=>parseAdapterManifest({...manifest,adapterId:'../evil'}),/Invalid/);
  assert.throws(()=>registry.registerTrusted(manifest),/already/);
  assert.equal(registry.supports(manifest,'modify-object'),false);
});
test('registry owns a defensive copy of manifest arrays',()=>{
  const registry=new AdapterRegistry();
  const input:AdapterManifest={...manifest,operations:['capture']};
  registry.registerTrusted(input); input.operations.push('execute');
  assert.throws(()=>registry.negotiate(input),/capability/);
  registry.negotiate(manifest).operations.push('execute');
  assert.equal(registry.supports(manifest,'execute'),false);
});
test('flat-screen adapter works without camera metadata; verifies bytes and digest, accepts once',()=>{
  const {ledger,issue,reply,validated}=setup();
  const c=issue();
  assert.equal(c.height,1280);
  const got=ledger.accept(identity,reply(c));
  assert.equal(got.status,'captured');
  if(got.status==='captured'){
    assert.deepEqual(got.bytes,png); assert.equal(got.sha256,hash(png));
    assert.equal(got.identity.projectId,identity.projectId);
  }
  assert.equal(validated(),1);
  assert.throws(()=>ledger.accept(identity,reply(c)),/Stale/);
});
test('source, instance, project, session, revision and command mismatch are denied',()=>{
  const {ledger,issue,reply}=setup(); const c=issue();
  for(const overrides of [{sourceId:'other'}, {sessionId:'other'}, {commandId:'other'},
    {identity:{...identity,instanceId:'other'}},{identity:{...identity,projectId:'other'}},
    {identity:{...identity,revision:'r2'}}]){
    assert.throws(()=>ledger.accept(identity,reply(c,overrides)),/mismatched/);
  }
  assert.equal(ledger.accept(identity,reply(c)).status,'captured');
});
test('wrong source, bounds, interval and pending queue are denied',()=>{
  const {ledger,issue,reply,advance}=setup();
  assert.throws(()=>ledger.issue(identity,'other',720,1280),/authorized/);
  assert.throws(()=>ledger.issue(identity,'screen1',1281,720),/bounded/);
  assert.throws(()=>ledger.issue(identity,'screen1',1280,1280),/pixel budget/);
  const c=issue(); assert.throws(issue,/pending/);
  ledger.accept(identity,reply(c)); assert.throws(issue,/budget/);
  advance(1000); assert.equal(issue().kind,'capture');
});
test('late capture, expired session, revoked registry and identity change fail closed',()=>{
  let f=setup(); let c=f.issue(); f.advance(VISION_LIMITS.commandMs);
  assert.throws(()=>f.ledger.accept(identity,f.reply(c)),/Stale/);
  f=setup(); c=f.issue(); f.advance(VISION_LIMITS.sessionMs);
  assert.throws(()=>f.ledger.accept(identity,f.reply(c)),/expired/);
  f=setup(); c=f.issue(); f.registry.unregisterTrusted(manifest.adapterId);
  assert.throws(()=>f.ledger.accept(identity,f.reply(c)),/revoked/);
  f=setup(); c=f.issue();
  assert.throws(()=>f.ledger.accept({...identity,revision:'r2'},f.reply(c)),/changed/);
  assert.throws(()=>f.ledger.accept(identity,f.reply(c)),/revoked/);
});
test('unregister then re-register does not revive an old session',()=>{
  const f=setup(); const c=f.issue();
  f.registry.unregisterTrusted(manifest.adapterId); f.registry.registerTrusted(manifest);
  assert.throws(()=>f.ledger.accept(identity,f.reply(c)),/revoked/);
});
test('explicit stop eliminates pending capture; errors never become images',()=>{
  let f=setup(); let c=f.issue(); f.ledger.revoke();
  assert.throws(()=>f.ledger.accept(identity,f.reply(c)),/revoked/);
  f=setup(); c=f.issue();
  const failed={protocolVersion:1,commandId:c.commandId,sessionId:c.sessionId,identity:c.identity,
    sourceId:c.sourceId,status:'failed',code:'unavailable'};
  assert.deepEqual(f.ledger.accept(identity,failed),{status:'failed',code:'unavailable'});
  assert.equal(f.validated(),0);
  assert.throws(()=>f.ledger.accept(identity,failed),/Stale/);
});
test('rejects tampered hashes, noncanonical base64, oversize, extra fields and mismatched dimensions',()=>{
  let f=setup(); let c=f.issue();
  assert.throws(()=>f.ledger.accept(identity,f.reply(c,{sha256:'0'.repeat(64)})),/digest/);
  assert.throws(()=>f.ledger.accept(identity,f.reply(c)),/Stale/);
  f=setup(); c=f.issue();
  assert.throws(()=>f.ledger.accept(identity,f.reply(c,{data:'YQ=A'})),/content/);
  f=setup(); c=f.issue();
  assert.throws(()=>f.ledger.accept(identity,f.reply(c,{data:'A'.repeat(4*Math.ceil(VISION_LIMITS.maxBytes/3)+4)})),/oversized/);
  assert.throws(()=>parseCaptureResult({...f.reply(c),script:'print(1)'}),/fields/);
  f=setup(); c=f.issue();
  assert.throws(()=>f.ledger.accept(identity,f.reply(c,{width:2})),/dimensions/);
});
test('capture budget is bounded even for failed requests; caller cannot mutate pending command',()=>{
  const {ledger,issue,reply,advance}=setup();
  for(let i=0;i<VISION_LIMITS.maxCommands;i++){
    const c=issue(); const r=reply(c);
    c.identity.projectId='tampered'; c.sourceId='tampered';
    assert.equal(ledger.accept(identity,{...r,identity:{...identity}}).status,'captured');
    advance(VISION_LIMITS.minIntervalMs);
  }
  assert.throws(issue,/budget/);
});
