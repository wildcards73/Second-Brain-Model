import { SCENE_INSPECTION_LIMITS as L, type SceneInspectCommand, type SceneInspectionSnapshot, type SceneObservation, type SceneObjectObservation, type Vec3 } from '../../src/types/sceneInspection.ts';

type Row = Record<string,unknown>;
function exact(raw:unknown,keys:string[]):Row {
  if (!raw||typeof raw!=='object'||Array.isArray(raw)) throw new Error('Invalid inspection object');
  const obj=raw as Row;
  if(Object.keys(obj).length!==keys.length||keys.some(k=>!Object.hasOwn(obj,k)))throw new Error('Unexpected inspection field');
  return obj;
}
function label(v:unknown):string {
  if(typeof v!=='string'||!v.length||v.length>160||/[\x00-\x1f\x7f]/.test(v))throw new Error('Invalid scene label');
  return v;
}
function nullableLabel(v:unknown):string|null {return v===null?null:label(v);}
function enumLabel(v:unknown):string {
  if(typeof v!=='string'||!/^[A-Z0-9_]{1,48}$/.test(v))throw new Error('Invalid scene type');
  return v;
}
function finite(v:unknown):number {
  if(typeof v!=='number'||!Number.isFinite(v)||Math.abs(v)>1e12)throw new Error('Invalid scene number');
  return v;
}
function integer(v:unknown,min=0,max=1e9):number {
  if(typeof v!=='number'||!Number.isSafeInteger(v)||v<min||v>max)throw new Error('Invalid scene count');
  return v;
}
function vec(v:unknown,n:number):number[] {
  if(!Array.isArray(v)||v.length!==n)throw new Error('Invalid scene vector');
  return v.map(finite);
}
function vec3(v:unknown):Vec3{return vec(v,3) as Vec3;}
function list<T>(raw:unknown,count:number,max:number,parse:(v:unknown)=>T):T[]{
  if(!Array.isArray(raw)||raw.length!==Math.min(count,max))throw new Error('Invalid or incomplete bounded list');
  return raw.map(parse);
}
function parseRow(raw:unknown):SceneObjectObservation {
  const r=exact(raw,['name','type','parent','selected','location','rotationMode','rotation','scale','worldLocation','collectionCount','collections','materialCount','materials','modifierCount','modifiers','mesh','armature','camera','light']);
  const type=enumLabel(r.type),mode=enumLabel(r.rotationMode);
  if(!['XYZ','XZY','YXZ','YZX','ZXY','ZYX','QUATERNION','AXIS_ANGLE'].includes(mode)||typeof r.selected!=='boolean')throw new Error('Invalid object transform or selection');
  const collectionCount=integer(r.collectionCount),materialCount=integer(r.materialCount),modifierCount=integer(r.modifierCount);
  const mesh=r.mesh===null?null:(()=>{const x=exact(r.mesh,['vertices','edges','polygons']);return {vertices:integer(x.vertices),edges:integer(x.edges),polygons:integer(x.polygons)};})();
  const armature=r.armature===null?null:(()=>{const x=exact(r.armature,['boneCount','bones']);const boneCount=integer(x.boneCount);
    return {boneCount,bones:list(x.bones,boneCount,L.bones,b=>{const y=exact(b,['name','parent']);return {name:label(y.name),parent:nullableLabel(y.parent)};})};})();
  const camera=r.camera===null?null:(()=>{const x=exact(r.camera,['type','lens','orthoScale','clipStart','clipEnd']);return {type:enumLabel(x.type),lens:finite(x.lens),orthoScale:finite(x.orthoScale),clipStart:finite(x.clipStart),clipEnd:finite(x.clipEnd)};})();
  const light=r.light===null?null:(()=>{const x=exact(r.light,['type','energy','color']);return {type:enumLabel(x.type),energy:finite(x.energy),color:vec3(x.color)};})();
  if((type==='MESH')!==Boolean(mesh)||(type==='ARMATURE')!==Boolean(armature)||(type==='CAMERA')!==Boolean(camera)||(type==='LIGHT')!==Boolean(light))throw new Error('Object data does not match its type');
  return {name:label(r.name),type,parent:nullableLabel(r.parent),selected:r.selected,location:vec3(r.location),
    rotationMode:mode,rotation:vec(r.rotation,['QUATERNION','AXIS_ANGLE'].includes(mode)?4:3),scale:vec3(r.scale),worldLocation:vec3(r.worldLocation),
    collectionCount,collections:list(r.collections,collectionCount,L.entries,label),
    materialCount,materials:list(r.materials,materialCount,L.entries,nullableLabel),
    modifierCount,modifiers:list(r.modifiers,modifierCount,L.entries,m=>{const x=exact(m,['name','type']);return {name:label(x.name),type:enumLabel(x.type)};}),
    mesh,armature,camera,light};
}
export function parseSceneObservation(raw:unknown):SceneObservation {
  const r=exact(raw,['sceneName','viewLayer','activeCamera','frame','totalObjects','objects']);
  const totalObjects=integer(r.totalObjects);
  return {sceneName:label(r.sceneName),viewLayer:label(r.viewLayer),activeCamera:nullableLabel(r.activeCamera),
    frame:integer(r.frame,-1e9),totalObjects,objects:list(r.objects,totalObjects,L.objects,parseRow)};
}
export function acceptSceneInspection(raw:unknown,command:SceneInspectCommand,issuedAt:number,now:number):SceneInspectionSnapshot|null {
  const wire=JSON.stringify(raw);
  if(typeof wire!=='string'||Buffer.byteLength(wire)>L.bytes)throw new Error('Inspection payload too large');
  const status=(raw as {status?:unknown}|null)?.status;
  const result=exact(raw,['protocolVersion','commandId','sessionId','identity','status',...(status==='inspected'?['inspectedAtMs','observation']:['code'])]);
  const i=exact(result.identity,['adapterId','instanceId','projectId','revision','mode']);
  if(result.protocolVersion!==1||result.commandId!==command.commandId||result.sessionId!==command.sessionId||
    Object.entries(command.identity).some(([k,v])=>i[k]!==v)||now>=command.deadlineMs)throw new Error('Stale or mismatched inspection result');
  if(status==='failed'){
    if(!['unavailable','unsupported','cancelled','inspection-failed'].includes(result.code as string))throw new Error('Invalid inspection failure');
    return null;
  }
  if(status!=='inspected')throw new Error('Invalid inspection status');
  const inspectedAtMs=integer(result.inspectedAtMs,issuedAt,now+1000);
  return {id:command.commandId,inspectedAtMs,observation:parseSceneObservation(result.observation)};
}
