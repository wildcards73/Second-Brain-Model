import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { AdapterRegistry, PLANNED_ADAPTERS, parseAdapterManifest } from './adapterRegistry.ts';
import { CaptureLedger, VISION_LIMITS, type ImageValidator, type VerifiedCapture } from './protocol.ts';
import { SCENE_INSPECTION_LIMITS as INSPECT_LIMITS, type SceneInspectCommand, type SceneInspectionSnapshot } from '../../src/types/sceneInspection.ts';
import { acceptSceneInspection } from './sceneInspection.ts';
import type { CameraCaptureProvenance, SceneAnalysisEvidence } from '../../src/types/imageAnalysis.ts';
import type { AdapterManifest, CaptureCommand, VisionIdentity, VisionSource } from '../../src/types/vision.ts';

export const BLENDER_CAMERA_MANIFEST: AdapterManifest = {
  adapterId: 'blender', adapterVersion: '1.0.0', protocolVersion: 1,
  modes: ['editor'], sourceKinds: ['camera'], operations: ['capture'],
};
export const BLENDER_INSPECTION_MANIFEST: AdapterManifest = {
  ...BLENDER_CAMERA_MANIFEST, adapterVersion:'1.1.0', operations:['capture','inspect'],
};
const CAMERA: VisionSource = { id: 'scene-camera', kind: 'camera', label: 'Active scene camera' };
const digest = (value: string) => createHash('sha256').update(value).digest();
const matches = (value: unknown, hash: Buffer) => typeof value === 'string' &&
  value.length <= 128 && timingSafeEqual(digest(value), hash);
const opaque = /^[a-zA-Z0-9_-]{1,96}$/;
type Scope = { owner: string; valid: () => boolean };
type Pairing = { scope: Scope; code: Buffer; expiresAt: number; attempts: number };
type Frame = Extract<VerifiedCapture, {status: 'captured'}>;
type Active = { inspectionEnabled:boolean; sessionId:string; inspectCount:number; lastInspectAt:number; inspectionCommand?:SceneInspectCommand; inspectionDelivered:boolean; inspection?:SceneInspectionSnapshot; scope: Scope; token: Buffer; identity: VisionIdentity; ledger: CaptureLedger;
  expiresAt: number; command?: CaptureCommand; delivered: boolean; frame?: Frame; message: string };
function identity(input: unknown): VisionIdentity {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid application identity');
  const v = input as Record<string, unknown>;
  if (Object.keys(v).length !== 5 || v.adapterId !== 'blender' || v.mode !== 'editor' ||
    !['instanceId','projectId','revision'].every(k => typeof v[k] === 'string' && opaque.test(v[k] as string))) {
    throw new Error('Invalid application identity');
  }
  return { adapterId: 'blender', mode: 'editor', instanceId: v.instanceId as string,
    projectId: v.projectId as string, revision: v.revision as string };
}
function same(a: VisionIdentity, b: VisionIdentity) {
  return a.adapterId === b.adapterId && a.mode === b.mode && a.instanceId === b.instanceId &&
    a.projectId === b.projectId && a.revision === b.revision;
}

/** One explicitly paired camera. No persistence, inference, agent or mutation APIs. */
export class VisionSessionBroker {
  private readonly registry = new AdapterRegistry();
  private readonly inspectionRegistry = new AdapterRegistry();
  private pairing?: Pairing;
  private active?: Active;
  private readonly clock: () => number;
  private readonly validateImage: ImageValidator;
  constructor(validateImage: ImageValidator, clock = Date.now) {
    this.clock = clock;
    this.validateImage = validateImage;
    this.registry.registerTrusted(BLENDER_CAMERA_MANIFEST);
    this.inspectionRegistry.registerTrusted(BLENDER_INSPECTION_MANIFEST);
  }
  revoke() {
    this.active?.ledger.revoke();
    this.active?.frame?.bytes.fill(0);
    this.active = undefined;
    this.pairing = undefined;
  }
  hasGrant() { return Boolean(this.pairing || this.active); }
  sweep() {
    const now = this.clock();
    const valid = (scope: Scope) => { try { return scope.valid(); } catch { return false; } };
    if (this.pairing && (now >= this.pairing.expiresAt || !valid(this.pairing.scope))) this.pairing = undefined;
    if (this.active && (now >= this.active.expiresAt || !valid(this.active.scope))) this.revoke();
    if (this.active?.command && now >= this.active.command.deadlineMs) {
      this.active.command = undefined;
      this.active.message = 'Capture timed out. Request another frame.';
    }
    if(this.active?.inspectionCommand && now>=this.active.inspectionCommand.deadlineMs){
      this.active.inspectionCommand=undefined;this.active.message='Inspection timed out. Request another inspection.';
    }
  }
  begin(scope: Scope) {
    this.sweep();
    if (!scope.valid()) throw new Error('Local personal vault required');
    if (this.active || this.pairing) throw new Error('Stop the existing pairing or connection first');
    const code = randomBytes(16).toString('hex');
    const expiresAt = this.clock() + 120_000;
    this.pairing = { scope, code: digest(code), expiresAt, attempts: 0 };
    return {code, expiresAt};
  }
  pair(code: unknown, manifest: unknown, rawIdentity: unknown) {
    this.sweep();
    const p = this.pairing;
    if (!p) throw new Error('No active pairing');
    if (++p.attempts > 5 || !matches(code, p.code)) {
      if (p.attempts >= 5) this.pairing = undefined;
      throw new Error('Pairing denied');
    }
    // Consume the code even if the manifest or identity is invalid.
    this.pairing = undefined;
    const i = identity(rawIdentity);
    const parsed=parseAdapterManifest(manifest);
    const registry=parsed.adapterVersion===BLENDER_INSPECTION_MANIFEST.adapterVersion?this.inspectionRegistry:this.registry;
    const m = registry.negotiate(parsed);
    const sessionId = randomUUID();
    const ledger = new CaptureLedger({registry, authenticatedIdentity:i,
      negotiatedManifest:m, sessionId, authorizedSources:[CAMERA], validateImage:this.validateImage, clock:this.clock});
    const token = randomBytes(32).toString('hex');
    const expiresAt = this.clock() + VISION_LIMITS.sessionMs;
    this.active = {inspectionEnabled:m.operations.includes('inspect'),sessionId,inspectCount:0,lastInspectAt:-Infinity,inspectionDelivered:false,scope:p.scope, token:digest(token), identity:i, ledger, expiresAt, delivered:false, message:'Camera connected'};
    return {token, expiresAt};
  }
  private adapter(token: unknown, rawIdentity: unknown): Active {
    this.sweep();
    const a = this.active;
    if (!a || !matches(token,a.token)) throw new Error('Connection expired or unauthorized');
    try {
      if (!same(a.identity,identity(rawIdentity))) throw new Error('Application context changed');
    } catch (e) { this.revoke(); throw e; }
    return a;
  }
  private owned(owner: string): Active {
    this.sweep();
    if (!this.active || this.active.scope.owner !== owner) throw new Error('No owned connection');
    return this.active;
  }
  status(owner: string) {
    this.sweep();
    const a = this.active?.scope.owner === owner ? this.active : undefined;
    const p = this.pairing?.scope.owner === owner ? this.pairing : undefined;
    return {adapters: PLANNED_ADAPTERS.map(x=>({...x, available:x.adapterId==='blender'})),
      state: a ? 'connected' : p ? 'pairing' : 'idle',
      occupied: Boolean(this.active || this.pairing),
      expiresAt: a?.expiresAt ?? p?.expiresAt, pending: Boolean(a?.command), inspectionEnabled:Boolean(a?.inspectionEnabled), inspectionPending:Boolean(a?.inspectionCommand),
      inspection:a?.inspection?{id:a.inspection.id,inspectedAtMs:a.inspection.inspectedAtMs}:undefined,
      message: a?.message, frame: a?.frame ? {id:a.frame.commandId, mime:a.frame.mime,
        width:a.frame.width, height:a.frame.height, capturedAtMs:a.frame.capturedAtMs, sha256:a.frame.sha256} : undefined};
  }
  request(owner: string) {
    const a = this.owned(owner);
    if(a.inspectionCommand)throw new Error('Inspection already pending');
    a.command = a.ledger.issue(a.identity,CAMERA.id,1280,720);
    a.delivered = false;
    a.frame?.bytes.fill(0); a.frame = undefined;
    a.message = 'Requested. Click Capture requested frame in Blender.';
    return {commandId:a.command.commandId};
  }
  poll(token: unknown, rawIdentity: unknown) {
    const a = this.adapter(token,rawIdentity);
    if (!a.command || a.delivered) return {command:null};
    a.delivered = true;
    return {command:{...a.command, identity:{...a.command.identity}}};
  }
  submit(token: unknown, rawIdentity: unknown, result: unknown) {
    const a = this.adapter(token,rawIdentity);
    if (!a.command || !a.delivered) throw new Error('No delivered capture command');
    try {
      const verified = a.ledger.accept(a.identity,result);
      a.command = undefined;
      if (verified.status === 'captured') { a.frame = verified; a.message = 'Verified camera frame'; }
      else a.message = 'Blender capture failed: ' + verified.code;
    } catch (e) {
      // A malformed response must not become a preview or retry.
      this.revoke();
      throw e;
    }
    return {accepted:true};
  }
  requestInspection(owner:string){
    const a=this.owned(owner),now=this.clock();
    if(!a.inspectionEnabled||a.command||a.inspectionCommand||a.inspectCount>=INSPECT_LIMITS.commands||
      now-a.lastInspectAt<INSPECT_LIMITS.minIntervalMs)throw new Error('Inspection unavailable, busy or budget exceeded');
    a.inspectionCommand={protocolVersion:1,kind:'inspect',commandId:randomUUID(),sessionId:a.sessionId,
      identity:{...a.identity},deadlineMs:Math.min(now+INSPECT_LIMITS.deadlineMs,a.expiresAt)};
    a.inspectionDelivered=false;a.inspectCount++;a.lastInspectAt=now;a.inspection=undefined;
    a.message='Inspection requested. Click Inspect requested scene in Blender.';
    return {commandId:a.inspectionCommand.commandId};
  }
  pollInspection(token:unknown,rawIdentity:unknown){
    const a=this.adapter(token,rawIdentity);
    if(!a.inspectionEnabled)throw new Error('Inspection not negotiated');
    if(!a.inspectionCommand||a.inspectionDelivered)return {command:null};
    a.inspectionDelivered=true;
    return {command:{...a.inspectionCommand,identity:{...a.inspectionCommand.identity}}};
  }
  submitInspection(token:unknown,rawIdentity:unknown,result:unknown){
    const a=this.adapter(token,rawIdentity);
    if(!a.inspectionEnabled||!a.inspectionCommand||!a.inspectionDelivered)throw new Error('No delivered inspection command');
    try{
      const snapshot=acceptSceneInspection(result,a.inspectionCommand,a.lastInspectAt,this.clock());
      a.inspectionCommand=undefined;
      if(snapshot){a.inspection=snapshot;a.message='Scene inspection received and validated';}
      else a.message='Blender inspection failed. Check Object Mode.';
    }catch(e){this.revoke();throw e;}
    return {accepted:true};
  }
  sceneInspection(owner:string,id:string):SceneInspectionSnapshot{
    const a=this.owned(owner);
    if(!a.inspection||a.inspection.id!==id)throw new Error('Inspection no longer available');
    return structuredClone(a.inspection);
  }
  // Both IDs must be live in the same owned, negotiated session.
  sceneAnalysisEvidence(owner:string,captureId:string,inspectionId:string):SceneAnalysisEvidence {
    this.captureProvenance(owner,captureId);
    const snapshot=this.sceneInspection(owner,inspectionId);
    const serialized=JSON.stringify(snapshot.observation);
    // Bound model context separately from the more generous inspection transport.
    if(Buffer.byteLength(serialized)>16*1024)throw new Error('Scene inventory exceeds the combined analysis budget. Use image-only analysis.');
    return {snapshot,receipt:{inspectionId:snapshot.id,inspectedAtMs:snapshot.inspectedAtMs,
      frame:snapshot.observation.frame,totalObjects:snapshot.observation.totalObjects,
      includedObjects:snapshot.observation.objects.length,sha256:digest(serialized).toString('hex')}};
  }
  captureProvenance(owner: string, id: string): CameraCaptureProvenance {
    const a = this.owned(owner);
    const f = a.frame;
    if (!f || f.commandId !== id) throw new Error('Frame no longer available');
    return {adapterId:f.identity.adapterId,instanceId:f.identity.instanceId,projectId:f.identity.projectId,
      revision:f.identity.revision,mode:f.identity.mode,sessionId:f.sessionId,commandId:f.commandId,
      sourceId:f.sourceId,capturedAtMs:f.capturedAtMs,width:f.width,height:f.height,sha256:f.sha256};
  }
  frame(owner: string, id: string) {
    const a = this.owned(owner);
    if (!a.frame || a.frame.commandId !== id) throw new Error('Frame no longer available');
    const f = a.frame;
    return {id:f.commandId, mime:f.mime, data:f.bytes.toString('base64')};
  }
  stop(owner: string) {
    this.sweep();
    if (this.active?.scope.owner === owner || this.pairing?.scope.owner === owner) this.revoke();
  }
  disconnect(token: unknown, rawIdentity: unknown) {
    this.adapter(token,rawIdentity);
    this.revoke();
  }
}
