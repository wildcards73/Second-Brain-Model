import { createHash, randomUUID } from 'node:crypto';
import { VISION_MODES, VISION_PROTOCOL_VERSION, VISION_SOURCE_KINDS,
  type AdapterManifest, type CaptureCommand, type CaptureResult, type VisionIdentity,
  type VisionMime, type VisionSource } from '../../src/types/vision.ts';
import type { AdapterRegistry } from './adapterRegistry.ts';

export const VISION_LIMITS = Object.freeze({
  maxBytes: 5 * 1024 * 1024, maxWidth: 1280, maxHeight: 1280, maxPixels: 1280 * 720,
  maxCommands: 10, sessionMs: 15 * 60_000, commandMs: 30_000, minIntervalMs: 1_000,
});
const idPattern = /^[a-zA-Z0-9_-]{1,96}$/;
const hashPattern = /^[a-f0-9]{64}$/;
const base64Pattern = /^[A-Za-z0-9+/]+={0,2}$/;
const mimes: readonly VisionMime[] = ['image/png', 'image/jpeg', 'image/webp'];
const failureCodes = ['unavailable', 'unsupported', 'cancelled', 'capture-failed'];
type JsonObject = Record<string, unknown>;

function exact(input: unknown, fields: string[]): JsonObject {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid protocol object');
  const obj = input as JsonObject;
  if (Object.keys(obj).length !== fields.length || fields.some(k => !Object.hasOwn(obj, k))) {
    throw new Error('Unexpected or missing protocol fields');
  }
  return obj;
}
function id(value: unknown): string {
  if (typeof value !== 'string' || !idPattern.test(value)) throw new Error('Invalid opaque identifier');
  return value;
}
function integer(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error('Invalid bounded integer');
  }
  return value;
}
function parseIdentity(input: unknown): VisionIdentity {
  const v = exact(input, ['adapterId', 'instanceId', 'projectId', 'revision', 'mode']);
  if (!VISION_MODES.includes(v.mode as VisionIdentity['mode'])) throw new Error('Invalid application mode');
  return { adapterId: id(v.adapterId), instanceId: id(v.instanceId), projectId: id(v.projectId),
    revision: id(v.revision), mode: v.mode as VisionIdentity['mode'] };
}
function sameIdentity(a: VisionIdentity, b: VisionIdentity): boolean {
  return a.adapterId === b.adapterId && a.instanceId === b.instanceId &&
    a.projectId === b.projectId && a.revision === b.revision && a.mode === b.mode;
}
function parseSource(input: unknown): VisionSource {
  const v = exact(input, ['id', 'kind', 'label']);
  if (!VISION_SOURCE_KINDS.includes(v.kind as VisionSource['kind']) ||
    typeof v.label !== 'string' || v.label.length < 1 || v.label.length > 120 ||
    /[\x00-\x1f\x7f]/.test(v.label)) throw new Error('Invalid source');
  return { id: id(v.id), kind: v.kind as VisionSource['kind'], label: v.label };
}
const baseFields = ['protocolVersion', 'commandId', 'sessionId', 'identity', 'sourceId'];
export function parseCaptureResult(input: unknown): CaptureResult {
  const status = (input as {status?: unknown} | null)?.status;
  if (status !== 'captured' && status !== 'failed') throw new Error('Invalid capture status');
  const extra = status === 'captured'
    ? ['capturedAtMs', 'mime', 'width', 'height', 'data', 'sha256'] : ['code'];
  const r = exact(input, [...baseFields, 'status', ...extra]);
  if (r.protocolVersion !== VISION_PROTOCOL_VERSION) throw new Error('Unsupported protocol version');
  const base = { protocolVersion: VISION_PROTOCOL_VERSION, commandId: id(r.commandId),
    sessionId: id(r.sessionId), identity: parseIdentity(r.identity), sourceId: id(r.sourceId) };
  if (status === 'failed') {
    if (!failureCodes.includes(r.code as string)) throw new Error('Invalid failure code');
    return { ...base, status, code: r.code as Extract<CaptureResult, {status:'failed'}>['code'] };
  }
  if (!mimes.includes(r.mime as VisionMime) || typeof r.sha256 !== 'string' || !hashPattern.test(r.sha256) ||
    typeof r.data !== 'string' || r.data.length < 4 ||
    r.data.length > 4 * Math.ceil(VISION_LIMITS.maxBytes / 3)) throw new Error('Invalid or oversized frame metadata');
  return { ...base, status, capturedAtMs: integer(r.capturedAtMs, 0, Number.MAX_SAFE_INTEGER),
    mime: r.mime as VisionMime, width: integer(r.width, 1, VISION_LIMITS.maxWidth),
    height: integer(r.height, 1, VISION_LIMITS.maxHeight), data: r.data, sha256: r.sha256 };
}

// Wire parsing is not image decoding. Phase 1 must supply the existing
// imageAnalysis validator (or an equally strict validator) before saving or inference.
export type ImageValidator = (mime: VisionMime, bytes: Buffer) => { width: number; height: number };
export type VerifiedCapture = { status: 'captured'; bytes: Buffer; mime: VisionMime; sha256: string;
  width: number; height: number; capturedAtMs: number; identity: VisionIdentity; sourceId: string;
  commandId: string; sessionId: string } | { status: 'failed'; code: Extract<CaptureResult, {status:'failed'}>['code'] };

// One bounded ledger per already authenticated, explicitly authorized session.
// No routes, credentials, model requests, mutation commands or storage in Phase 0.
// The owner of the ledger must invalidate it on lock, disconnect and vault change.
export class CaptureLedger {
  private readonly identity: VisionIdentity;
  private readonly manifest: AdapterManifest;
  private readonly sources = new Map<string, VisionSource>();
  private readonly registry: AdapterRegistry;
  private readonly generation: symbol | undefined;
  private readonly sessionId: string;
  private readonly expiresAt: number;
  private readonly validateImage: ImageValidator;
  private readonly clock: () => number;
  private pending?: CaptureCommand;
  private count = 0;
  private lastIssued = -Infinity;
  private revoked = false;

  constructor(options: { registry: AdapterRegistry; authenticatedIdentity: VisionIdentity;
    negotiatedManifest: AdapterManifest; sessionId: string; authorizedSources: readonly VisionSource[];
    validateImage: ImageValidator; clock?: () => number }) {
    this.registry = options.registry;
    this.manifest = this.registry.negotiate(options.negotiatedManifest);
    this.generation = this.registry.registrationGeneration(this.manifest.adapterId);
    this.identity = parseIdentity(options.authenticatedIdentity);
    this.sessionId = id(options.sessionId);
    this.validateImage = options.validateImage;
    this.clock = options.clock ?? Date.now;
    this.expiresAt = this.clock() + VISION_LIMITS.sessionMs;
    if (typeof this.validateImage !== 'function' || this.manifest.adapterId !== this.identity.adapterId ||
      !this.manifest.modes.includes(this.identity.mode) || !this.manifest.operations.includes('capture') ||
      !Array.isArray(options.authorizedSources) || options.authorizedSources.length < 1 ||
      options.authorizedSources.length > 32) throw new Error('Invalid capture session');
    for (const raw of options.authorizedSources) {
      const source = parseSource(raw);
      if (!this.manifest.sourceKinds.includes(source.kind) || this.sources.has(source.id)) {
        throw new Error('Unauthorized or duplicate source');
      }
      this.sources.set(source.id, source);
    }
  }

  private assertActive(currentIdentity: VisionIdentity, now: number): void {
    if (this.revoked || now >= this.expiresAt ||
      !sameIdentity(this.identity, parseIdentity(currentIdentity)) ||
      this.registry.registrationGeneration(this.manifest.adapterId) !== this.generation ||
      !this.registry.supports(this.manifest, 'capture')) {
      this.revoke();
      throw new Error('Capture session expired, changed or revoked');
    }
  }
  issue(currentIdentity: VisionIdentity, sourceId: string, width: number, height: number): CaptureCommand {
    const now = this.clock();
    this.assertActive(currentIdentity, now);
    if (this.pending && now >= this.pending.deadlineMs) this.pending = undefined;
    if (this.pending) throw new Error('Capture already pending');
    if (!this.sources.has(id(sourceId))) throw new Error('Source not authorized');
    integer(width, 1, VISION_LIMITS.maxWidth); integer(height, 1, VISION_LIMITS.maxHeight);
    if (width * height > VISION_LIMITS.maxPixels) throw new Error('Capture pixel budget exceeded');
    if (this.count >= VISION_LIMITS.maxCommands || now - this.lastIssued < VISION_LIMITS.minIntervalMs) {
      throw new Error('Capture budget exceeded');
    }
    const command: CaptureCommand = { protocolVersion: VISION_PROTOCOL_VERSION, kind: 'capture',
      commandId: randomUUID(), sessionId: this.sessionId, identity: { ...this.identity }, sourceId,
      width, height, deadlineMs: Math.min(now + VISION_LIMITS.commandMs, this.expiresAt) };
    this.pending = command; this.count++; this.lastIssued = now;
    return { ...command, identity: { ...command.identity } };
  }
  accept(currentIdentity: VisionIdentity, input: unknown): VerifiedCapture {
    const now = this.clock();
    this.assertActive(currentIdentity, now);
    const r = parseCaptureResult(input);
    const p = this.pending;
    if (!p || now >= p.deadlineMs || p.commandId !== r.commandId || p.sessionId !== r.sessionId ||
      !sameIdentity(p.identity, r.identity) || p.sourceId !== r.sourceId) throw new Error('Stale or mismatched capture result');
    // Consume even if a matching result has invalid content. No retry/replay of this command.
    this.pending = undefined;
    if (r.status === 'failed') return { status: 'failed', code: r.code };
    if (r.capturedAtMs < this.lastIssued || r.capturedAtMs > now + 1000 ||
      r.width > p.width || r.height > p.height || r.data.length % 4 !== 0 ||
      !base64Pattern.test(r.data)) throw new Error('Invalid capture content');
    const bytes = Buffer.from(r.data, 'base64');
    if (bytes.length < 1 || bytes.length > VISION_LIMITS.maxBytes || bytes.toString('base64') !== r.data) {
      throw new Error('Invalid or oversized capture bytes');
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (sha256 !== r.sha256) throw new Error('Capture digest mismatch');
    const dimensions = this.validateImage(r.mime, bytes);
    if (dimensions.width !== r.width || dimensions.height !== r.height) throw new Error('Capture dimensions mismatch');
    return { status: 'captured', bytes, mime: r.mime, sha256, width: r.width, height: r.height,
      capturedAtMs: r.capturedAtMs, identity: { ...p.identity }, sourceId: p.sourceId,
      commandId: p.commandId, sessionId: p.sessionId };
  }
  revoke(): void { this.revoked = true; this.pending = undefined; }
}
