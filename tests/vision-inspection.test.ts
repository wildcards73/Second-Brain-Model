import test from 'node:test';
import assert from 'node:assert/strict';
import { VisionSessionBroker, BLENDER_CAMERA_MANIFEST, BLENDER_INSPECTION_MANIFEST } from '../server/vision/sessionBroker.ts';
import { parseSceneObservation } from '../server/vision/sceneInspection.ts';
import type { SceneObjectObservation, SceneObservation, SceneInspectCommand } from '../src/types/sceneInspection.ts';

const owner='browser-owner',identity={adapterId:'blender',instanceId:'i',projectId:'p',revision:'r',mode:'editor'};
const baseObject:SceneObjectObservation={name:'Cube',type:'MESH',parent:null,selected:true,
  location:[1,2,3],rotationMode:'XYZ',rotation:[0,0,0],scale:[2,2,2],worldLocation:[1,2,3],
  collectionCount:1,collections:['Collection'],materialCount:1,materials:['Material'],modifierCount:0,modifiers:[],
  mesh:{vertices:8,edges:12,polygons:6},armature:null,camera:null,light:null};
const scene:SceneObservation={sceneName:'Scene',viewLayer:'ViewLayer',activeCamera:'Camera',frame:1,totalObjects:4,objects:[
  baseObject,
  {...baseObject,name:'Camera',type:'CAMERA',selected:false,mesh:null,camera:{type:'PERSP',lens:50,orthoScale:6,clipStart:0.1,clipEnd:100}},
  {...baseObject,name:'Light',type:'LIGHT',selected:false,mesh:null,light:{type:'POINT',energy:1000,color:[1,1,1]}},
  {...baseObject,name:'Rig',type:'ARMATURE',mesh:null,armature:{boneCount:2,bones:[{name:'Root',parent:null},{name:'Head',parent:'Root'}]}},
]};
function setup(manifest=BLENDER_INSPECTION_MANIFEST){
  let now=100_000,valid=true;
  const broker=new VisionSessionBroker(()=>{throw new Error('Inspection must not decode an image');},()=>now);
  const pair=()=>broker.pair(broker.begin({owner,valid:()=>valid}).code,manifest,identity);
  const reply=(command:SceneInspectCommand,observation:unknown=scene)=>({protocolVersion:1,commandId:command.commandId,sessionId:command.sessionId,
    identity:command.identity,status:'inspected',inspectedAtMs:now,observation});
  return {broker,pair,reply,advance:(ms:number)=>{now+=ms;},invalidate:()=>{valid=false;}};
}
test('camera-only bridge remains compatible but cannot request inspection',()=>{
  const {broker,pair}=setup(BLENDER_CAMERA_MANIFEST);const {token}=pair();
  assert.equal(broker.status(owner).inspectionEnabled,false);
  assert.throws(()=>broker.requestInspection(owner));
  assert.throws(()=>broker.pollInspection(token,identity));
  assert.equal(broker.request(owner).commandId.length,36);
});
test('inspection is separately negotiated, one delivered command, owner-bound and defensive',()=>{
  const {broker,pair,reply}=setup();const {token}=pair();
  assert.equal(broker.status(owner).inspectionEnabled,true);
  assert.throws(()=>broker.requestInspection('other'));
  const {commandId}=broker.requestInspection(owner);
  assert.throws(()=>broker.request(owner));
  assert.throws(()=>broker.requestInspection(owner));
  assert.equal(broker.poll(token,identity).command,null); // wrong button cannot consume
  assert.throws(()=>broker.pollInspection('wrong',identity));
  assert.throws(()=>broker.submitInspection(token,identity,{}));
  const c=broker.pollInspection(token,identity).command!;
  assert.equal(c.commandId,commandId);
  assert.equal(broker.pollInspection(token,identity).command,null);
  assert.throws(()=>broker.sceneInspection(owner,commandId));
  assert.throws(()=>broker.submitInspection('wrong',identity,reply(c)));
  broker.submitInspection(token,identity,reply(c));
  assert.equal(broker.status(owner).inspection?.id,commandId);
  assert.equal(broker.status(owner).frame,undefined);
  assert.throws(()=>broker.sceneInspection('other',commandId));
  const snapshot=broker.sceneInspection(owner,commandId);
  assert.deepEqual(snapshot.observation,scene);
  snapshot.observation.objects[0].name='tampered';
  assert.equal(broker.sceneInspection(owner,commandId).observation.objects[0].name,'Cube');
  assert.throws(()=>broker.submitInspection(token,identity,reply(c)));
  broker.stop(owner);assert.throws(()=>broker.sceneInspection(owner,commandId));
});
test('strict schema denies undeclared data, nonfinite transforms, count mismatch and forged type data',()=>{
  assert.deepEqual(parseSceneObservation(scene),scene);
  for(const row of [
    {...baseObject,execute:'arbitrary command'},
    {...baseObject,location:[1,2,Infinity]},
    {...baseObject,rotationMode:'QUATERNION'},
    {...baseObject,materials:[],materialCount:1},
    {...baseObject,type:'CAMERA'},
    {...baseObject,name:'bad\u0000label'},
  ])assert.throws(()=>parseSceneObservation({...scene,totalObjects:1,objects:[row]}));
  assert.throws(()=>parseSceneObservation({...scene,totalObjects:5}));
  assert.throws(()=>parseSceneObservation({...scene,objects:Array(65).fill(baseObject),totalObjects:65}));
  const partial=parseSceneObservation({...scene,objects:Array(64).fill(baseObject),totalObjects:100});
  assert.equal(partial.objects.length,64);
});
test('stale or invalid inspection results cannot create a snapshot; lock and new request revoke data',()=>{
  const a=setup();const t=a.pair().token;a.broker.requestInspection(owner);
  const c=a.broker.pollInspection(t,identity).command!;
  assert.throws(()=>a.broker.submitInspection(t,identity,{...a.reply(c),commandId:'forged'}));
  assert.equal(a.broker.hasGrant(),false);
  const b=setup();const u=b.pair().token;b.broker.requestInspection(owner);
  const d=b.broker.pollInspection(u,identity).command!;b.advance(30_000);
  assert.throws(()=>b.broker.submitInspection(u,identity,b.reply(d)));
  assert.equal(b.broker.status(owner).inspection,undefined);
  const k=setup();const v=k.pair().token;k.broker.requestInspection(owner);
  const e=k.broker.pollInspection(v,identity).command!;
  k.broker.submitInspection(v,identity,k.reply(e));
  k.advance(1000);k.broker.requestInspection(owner);
  assert.throws(()=>k.broker.sceneInspection(owner,e.commandId));
  k.invalidate();assert.throws(()=>k.broker.pollInspection(v,identity));assert.equal(k.broker.hasGrant(),false);
});
test('bounded inspection count, one shared pending slot, failed results never become data',()=>{
  const {broker,pair,advance}=setup();const {token}=pair();
  broker.request(owner);assert.throws(()=>broker.requestInspection(owner));
  advance(30_000);
  for(let n=0;n<10;n++){
    broker.requestInspection(owner);
    const c=broker.pollInspection(token,identity).command!;
    broker.submitInspection(token,identity,{protocolVersion:1,commandId:c.commandId,sessionId:c.sessionId,
      identity:c.identity,status:'failed',code:'inspection-failed'});
    assert.equal(broker.status(owner).inspection,undefined);
    assert.throws(()=>broker.requestInspection(owner));advance(1000);
  }
  assert.throws(()=>broker.requestInspection(owner));
  assert.equal(broker.request(owner).commandId.length,36);
});
test('inspection manifest cannot claim mutation capability',()=>{
  const {broker,pair}=setup({...BLENDER_INSPECTION_MANIFEST,operations:['capture','inspect','modify-object']});
  assert.throws(()=>pair());assert.equal(broker.hasGrant(),false);
});
