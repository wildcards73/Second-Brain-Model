import type { VisionIdentity } from './vision.ts';

// Typed, read-only observation. Names are display labels, not executable IDs.
export const SCENE_INSPECTION_LIMITS = Object.freeze({
  objects:64, entries:16, bones:32, bytes:1024*1024, commands:10, deadlineMs:30_000, minIntervalMs:1000,
});
export interface SceneInspectCommand {
  protocolVersion:1; kind:'inspect'; commandId:string; sessionId:string;
  identity:VisionIdentity; deadlineMs:number;
}
export type Vec3 = [number,number,number];
export interface SceneObjectObservation {
  name:string; type:string; parent:string|null; selected:boolean;
  location:Vec3; rotationMode:string; rotation:number[]; scale:Vec3;
  worldLocation:Vec3;
  collectionCount:number; collections:string[];
  materialCount:number; materials:(string|null)[];
  modifierCount:number; modifiers:{name:string;type:string}[];
  mesh:{vertices:number;edges:number;polygons:number}|null;
  armature:{boneCount:number;bones:{name:string;parent:string|null}[]}|null;
  camera:{type:string;lens:number;orthoScale:number;clipStart:number;clipEnd:number}|null;
  light:{type:string;energy:number;color:Vec3}|null;
}
export interface SceneObservation {
  sceneName:string; viewLayer:string; activeCamera:string|null; frame:number;
  totalObjects:number; objects:SceneObjectObservation[];
}
export interface SceneInspectionSnapshot {
  id:string; inspectedAtMs:number; observation:SceneObservation;
}
