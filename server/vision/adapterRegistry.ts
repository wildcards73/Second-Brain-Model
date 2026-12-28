import { VISION_MODES, VISION_OPERATIONS, VISION_PROTOCOL_VERSION, VISION_SOURCE_KINDS,
  type AdapterManifest, type VisionOperation } from '../../src/types/vision.ts';

export const PLANNED_ADAPTERS = [
  { adapterId: 'blender', label: 'Blender', stage: 'initial' },
  { adapterId: 'unity', label: 'Unity', stage: 'initial' },
  { adapterId: 'unreal', label: 'Unreal Engine', stage: 'future' },
  { adapterId: 'roblox', label: 'Roblox Studio', stage: 'future' },
  { adapterId: 'android-studio', label: 'Android Studio', stage: 'future' },
] as const;

const adapterIdPattern = /^[a-z][a-z0-9-]{0,47}$/;
const versionPattern = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
function exactList<T extends string>(value: unknown, allowed: readonly T[]): value is T[] {
  return Array.isArray(value) && value.length > 0 && value.length <= allowed.length &&
    value.every(item => typeof item === 'string' && (allowed as readonly string[]).includes(item)) &&
    new Set(value).size === value.length;
}
export function parseAdapterManifest(input: unknown): AdapterManifest {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid adapter manifest');
  const m = input as Record<string, unknown>;
  const keys = ['adapterId', 'adapterVersion', 'protocolVersion', 'modes', 'sourceKinds', 'operations'];
  if (Object.keys(m).length !== keys.length || keys.some(k => !Object.hasOwn(m, k)) ||
    typeof m.adapterId !== 'string' || !adapterIdPattern.test(m.adapterId) ||
    typeof m.adapterVersion !== 'string' || !versionPattern.test(m.adapterVersion) ||
    m.protocolVersion !== VISION_PROTOCOL_VERSION || !exactList(m.modes, VISION_MODES) ||
    !exactList(m.sourceKinds, VISION_SOURCE_KINDS) || !exactList(m.operations, VISION_OPERATIONS)) {
    throw new Error('Invalid or unsupported adapter manifest');
  }
  return { adapterId: m.adapterId, adapterVersion: m.adapterVersion, protocolVersion: VISION_PROTOCOL_VERSION,
    modes: [...m.modes], sourceKinds: [...m.sourceKinds], operations: [...m.operations] };
}

// Only locally trusted application code may populate this registry. A manifest
// from a client is not registration, pairing, or proof of installed capabilities.
export class AdapterRegistry {
  private readonly trusted = new Map<string, { manifest: AdapterManifest; generation: symbol }>();

  registerTrusted(input: unknown): void {
    const manifest = parseAdapterManifest(input);
    if (this.trusted.has(manifest.adapterId)) throw new Error('Adapter already registered');
    this.trusted.set(manifest.adapterId, { manifest, generation: Symbol(manifest.adapterId) });
  }

  unregisterTrusted(adapterId: string): void { this.trusted.delete(adapterId); }

  negotiate(input: unknown): AdapterManifest {
    const remote = parseAdapterManifest(input);
    const local = this.trusted.get(remote.adapterId)?.manifest;
    if (!local || local.adapterVersion !== remote.adapterVersion) throw new Error('Unapproved adapter or version');
    if (remote.modes.some(mode => !local.modes.includes(mode)) ||
      remote.sourceKinds.some(kind => !local.sourceKinds.includes(kind)) ||
      remote.operations.some(operation => !local.operations.includes(operation))) {
      throw new Error('Unapproved adapter capability');
    }
    return remote;
  }

  // An unregister/re-register cycle must invalidate older session grants.
  registrationGeneration(adapterId: string): symbol | undefined {
    return this.trusted.get(adapterId)?.generation;
  }

  // This intersection is capability information only; user grant checks remain mandatory.
  supports(manifest: AdapterManifest, operation: VisionOperation): boolean {
    try { return this.negotiate(manifest).operations.includes(operation); }
    catch { return false; }
  }
}
