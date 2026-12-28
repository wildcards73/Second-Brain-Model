import React from 'react';
import type { SceneInspectionSnapshot, SceneObjectObservation } from '../types/sceneInspection';
const format=(v:number)=>Number(v.toPrecision(7)).toString();
const vec=(v:number[])=>v.map(format).join(', ');
const number=(v:number)=>v.toLocaleString();
function Field({label,value}:{label:string;value:React.ReactNode}){
  return <div className="min-w-0"><dt className="text-xs text-slate-400">{label}</dt><dd className="text-sm text-slate-200 break-words">{value}</dd></div>;
}
function Names({items,total}:{items:(string|null)[];total:number}){
  return <>{items.length?items.map((s,i)=><span key={i}>{i?', ':''}{s??'(empty slot)'}</span>):'None'}{total>items.length?' · '+number(total-items.length)+' more not included':''}</>;
}
function ObjectDetails({object:o}:{object:SceneObjectObservation}){
  return <details className="rounded-lg border border-slate-700/60 bg-[#040d1b] p-3">
    <summary className="cursor-pointer text-sm text-cyan-100 break-words"><span className="font-semibold">{o.name}</span> · {o.type}{o.selected?' · Selected':''}</summary>
    <dl className="mt-3 grid gap-3 sm:grid-cols-2">
      <Field label="Parent" value={o.parent??'None'}/>
      <Field label="Collections" value={<Names items={o.collections} total={o.collectionCount}/>}/>
      <Field label="Location (local channels)" value={vec(o.location)}/>
      <Field label="World location" value={vec(o.worldLocation)}/>
      <Field label={'Rotation ('+o.rotationMode+(o.rotationMode==='QUATERNION'?' · W, X, Y, Z':o.rotationMode==='AXIS_ANGLE'?' · angle rad, X, Y, Z':' · radians')+')'} value={vec(o.rotation)}/>
      <Field label="Scale (local channels)" value={vec(o.scale)}/>
      <Field label={'Material slots ('+number(o.materialCount)+')'} value={<Names items={o.materials} total={o.materialCount}/>}/>
      <Field label={'Modifiers ('+number(o.modifierCount)+')'} value={<Names items={o.modifiers.map(m=>m.name+' ('+m.type+')')} total={o.modifierCount}/>}/>
      {o.mesh&&<><Field label="Base mesh vertices" value={number(o.mesh.vertices)}/><Field label="Base mesh edges" value={number(o.mesh.edges)}/><Field label="Base mesh polygons" value={number(o.mesh.polygons)}/></>}
      {o.armature&&<><Field label="Armature bones" value={number(o.armature.boneCount)}/><Field label="Bone names and parents" value={<Names items={o.armature.bones.map(b=>b.name+(b.parent?' → '+b.parent:''))} total={o.armature.boneCount}/>}/></>}
      {o.camera&&<><Field label="Camera projection" value={o.camera.type}/><Field label="Focal length (mm)" value={format(o.camera.lens)}/><Field label="Orthographic scale" value={format(o.camera.orthoScale)}/><Field label="Clipping range" value={format(o.camera.clipStart)+' – '+format(o.camera.clipEnd)}/></>}
      {o.light&&<><Field label="Light type" value={o.light.type}/><Field label="Energy (Blender value)" value={format(o.light.energy)}/><Field label="Light RGB" value={vec(o.light.color)}/></>}
    </dl>
  </details>;
}
export function SceneInspectionPanel({snapshot}:{snapshot:SceneInspectionSnapshot}){
  const s=snapshot.observation;
  return <div className="space-y-3">
    <div className="flex flex-wrap justify-between gap-2 text-xs text-slate-400"><span>Inspected {new Date(snapshot.inspectedAtMs).toLocaleString()} · Frame {s.frame}</span><span>{s.objects.length} of {number(s.totalObjects)} objects</span></div>
    <dl className="grid gap-3 sm:grid-cols-2">
      <Field label="Scene" value={s.sceneName}/><Field label="View layer" value={s.viewLayer}/><Field label="Active camera" value={s.activeCamera??'None'}/>
    </dl>
    {s.totalObjects>s.objects.length&&<p className="text-xs text-amber-200">Partial snapshot: only the first {s.objects.length} scene objects are included. Names and per-object lists are bounded.</p>}
    <p className="text-xs text-slate-400">Object-mode base mesh counts, not evaluated modifier geometry. Selection is for the inspected view layer. Scene and camera snapshots are independent; inspect again after changes. Numeric display is rounded.</p>
    <div className="space-y-2 max-h-[65vh] overflow-y-auto">{s.objects.map((o,i)=><ObjectDetails key={i} object={o}/>)}</div>
    {!s.objects.length&&<p className="text-sm text-slate-400">No objects in this scene.</p>}
  </div>;
}
