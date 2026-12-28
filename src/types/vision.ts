// Phase 0: wire contracts only. These declarations never grant application access.
export const VISION_PROTOCOL_VERSION = 1 as const;
export const VISION_SOURCE_KINDS = ['viewport', 'camera', 'game-view', 'screen', 'preview'] as const;
export const VISION_MODES = ['editor', 'play', 'runtime', 'emulator', 'device'] as const;
export const VISION_OPERATIONS = ['capture', 'inspect', 'move-camera', 'create-object', 'modify-object',
  'delete-object', 'edit-script', 'save-project', 'execute', 'build', 'deploy', 'publish'] as const;
export type VisionSourceKind = typeof VISION_SOURCE_KINDS[number];
export type VisionMode = typeof VISION_MODES[number];
export type VisionOperation = typeof VISION_OPERATIONS[number];
export type VisionMime = 'image/png' | 'image/jpeg' | 'image/webp';

export interface AdapterManifest {
  adapterId: string;
  adapterVersion: string;
  protocolVersion: typeof VISION_PROTOCOL_VERSION;
  modes: VisionMode[];
  sourceKinds: VisionSourceKind[];
  operations: VisionOperation[];
}

export interface VisionSource {
  id: string;
  kind: VisionSourceKind;
  label: string;
}

export interface VisionIdentity {
  adapterId: string;
  instanceId: string;
  projectId: string;
  revision: string;
  mode: VisionMode;
}

export interface CaptureCommand {
  protocolVersion: typeof VISION_PROTOCOL_VERSION;
  kind: 'capture';
  commandId: string;
  sessionId: string;
  identity: VisionIdentity;
  sourceId: string;
  width: number;
  height: number;
  deadlineMs: number;
}

export interface CaptureResultBase {
  protocolVersion: typeof VISION_PROTOCOL_VERSION;
  commandId: string;
  sessionId: string;
  identity: VisionIdentity;
  sourceId: string;
}

export interface CaptureSuccess extends CaptureResultBase {
  status: 'captured';
  capturedAtMs: number;
  mime: VisionMime;
  width: number;
  height: number;
  data: string;
  // Claimed SHA-256; the server must independently recompute it.
  sha256: string;
}

export interface CaptureFailure extends CaptureResultBase {
  status: 'failed';
  code: 'unavailable' | 'unsupported' | 'cancelled' | 'capture-failed';
}
export type CaptureResult = CaptureSuccess | CaptureFailure;

// Future UI settings. Not accepted as execution grants by the Phase 0 broker.
export type VisionInteractionMode = 'observe' | 'per-action' | 'supervised-task' | 'bounded-autonomous';
export interface VisionPermissionPreferences {
  mode: VisionInteractionMode;
  operations: VisionOperation[];
}
export const VISION_DEFAULT_PERMISSIONS: VisionPermissionPreferences = {
  mode: 'observe', operations: [],
};
