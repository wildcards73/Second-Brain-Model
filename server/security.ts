import crypto from 'node:crypto';
import type { ChatMessageRow, LocalBrainDatabase } from './db.ts';
import type {
  MfaStatusInfo,
  SecurityPolicy,
  SecurityStatusInfo,
} from '../src/types/brain.ts';

export const ENVELOPE_PREFIX = 'sbenc:v1:';
export const DEFAULT_LOCAL_ONLY_TAGS = ['private', 'confidential', 'local-only', 'secret'];
export const DEFAULT_IDLE_TIMEOUT_MINUTES = 15;

interface WrappedDekPayload {
  saltHex: string;
  ivHex: string;
  tagHex: string;
  ciphertextBase64: string;
}

interface StoredSecurityConfig {
  version: number;
  passwordHash: string | null;
  wrappedDek: WrappedDekPayload | null;
  idleTimeoutMinutes: number;
  mfa: {
    enabled: boolean;
    method: 'none' | 'totp' | 'webauthn';
    totpEnrolled: boolean;
    totpSecretEncrypted: string | null;
    recoveryCodesRemaining: number;
  };
  updatedAt: string;
}

interface ActiveSessionRecord {
  token: string;
  createdAt: number;
  lastActivityAt: number;
}

export interface PrivacyEvaluationInput {
  providerLocality: 'local' | 'remote';
  providerName?: string;
  actionLabel: string;
  domains?: Array<{ id?: string; name?: string; privateLocalOnly?: boolean }>;
  nodes?: Array<{
    id?: string;
    title?: string;
    domainId?: string;
    tags?: string[];
    privateLocalOnly?: boolean;
  }>;
  domainIds?: string[];
  nodeIds?: string[];
  tags?: string[];
  vaultDocIds?: string[];
  textSamples?: string[];
}

export interface PrivacyEvaluationResult {
  allowed: boolean;
  reason?: string;
  details?: string;
  matchedRules: string[];
}

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;

export function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, 64, SCRYPT_PARAMS);
  return `scrypt:${SCRYPT_PARAMS.N}:${SCRYPT_PARAMS.r}:${SCRYPT_PARAMS.p}:${salt.toString('hex')}:${derived.toString('hex')}`;
}

export function verifyPasswordScrypt(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const saltHex = parts[4];
  const expectedHex = parts[5];
  if (!Number.isFinite(N) || !Number.isFinite(r) || !Number.isFinite(p) || !saltHex || !expectedHex) {
    return false;
  }
  const salt = Buffer.from(saltHex, 'hex');
  const expected = Buffer.from(expectedHex, 'hex');
  if (salt.length === 0 || expected.length === 0) return false;
  const derived = crypto.scryptSync(password, salt, expected.length, { N, r, p });
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

function constantTimeCompareStrings(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hb = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function wrapDekWithPassword(dek: Buffer, password: string): WrappedDekPayload {
  const salt = crypto.randomBytes(16);
  const kek = crypto.scryptSync(password, salt, 32, SCRYPT_PARAMS);
  try {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', kek, iv);
    const ciphertext = Buffer.concat([cipher.update(dek), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      saltHex: salt.toString('hex'),
      ivHex: iv.toString('hex'),
      tagHex: tag.toString('hex'),
      ciphertextBase64: ciphertext.toString('base64'),
    };
  } finally {
    kek.fill(0);
  }
}

export function unwrapDekWithPassword(wrapped: WrappedDekPayload, password: string): Buffer {
  const salt = Buffer.from(wrapped.saltHex, 'hex');
  const iv = Buffer.from(wrapped.ivHex, 'hex');
  const tag = Buffer.from(wrapped.tagHex, 'hex');
  const ciphertext = Buffer.from(wrapped.ciphertextBase64, 'base64');
  const kek = crypto.scryptSync(password, salt, 32, SCRYPT_PARAMS);
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', kek, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } finally {
    kek.fill(0);
  }
}

export function encryptStringWithKey(dek: Buffer, plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', dek, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENVELOPE_PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${ciphertext.toString('base64')}`;
}

export function decryptStringWithKey(dek: Buffer | null, stored: string): string {
  if (!stored.startsWith(ENVELOPE_PREFIX)) {
    return stored;
  }
  if (!dek) {
    throw new Error('Second Brain OS is locked; encryption key unavailable.');
  }
  const body = stored.slice(ENVELOPE_PREFIX.length);
  const parts = body.split(':');
  if (parts.length !== 3) {
    throw new Error('Corrupted encrypted record format.');
  }
  const iv = Buffer.from(parts[0], 'hex');
  const tag = Buffer.from(parts[1], 'hex');
  const ciphertext = Buffer.from(parts[2], 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', dek, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

export function isEncryptedEnvelope(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith(ENVELOPE_PREFIX);
}

export function redactSensitiveText(input: string): string {
  if (!input) return input;
  return input
    .replace(/-----BEGIN [A-Z0-9 ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]+PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]')
    .replace(/\b(sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|ghp_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b/g, '[REDACTED_TOKEN]')
    .replace(/\bBearer\s+[A-Za-z0-9._-]{16,}\b/gi, 'Bearer [REDACTED_TOKEN]')
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, '[REDACTED_SSN]');
}

function normalizePrivacyTag(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^#+/, '')
    .replace(/\s+/g, '-');
}

function defaultPolicy(): SecurityPolicy {
  return {
    localOnlyTags: [...DEFAULT_LOCAL_ONLY_TAGS],
    localOnlyDomainIds: [],
    localOnlyNodeIds: [],
    blockAllCloudAi: false,
    redactSecretsBeforeCloud: true,
    requireMasterPasswordForBackups: true,
  };
}

function defaultStoredConfig(): StoredSecurityConfig {
  return {
    version: 1,
    passwordHash: null,
    wrappedDek: null,
    idleTimeoutMinutes: DEFAULT_IDLE_TIMEOUT_MINUTES,
    mfa: {
      enabled: false,
      method: 'none',
      totpEnrolled: false,
      totpSecretEncrypted: null,
      recoveryCodesRemaining: 0,
    },
    updatedAt: new Date().toISOString(),
  };
}

export class SecurityManager {
  private readonly db: LocalBrainDatabase;
  private activeDek: Buffer | null = null;
  private readonly sessions = new Map<string, ActiveSessionRecord>();
  private failedAttempts = 0;
  private lockoutUntil = 0;

  constructor(db: LocalBrainDatabase) {
    this.db = db;
  }

  private getEnvMasterPassword(): string | null {
    const raw = process.env.SECOND_BRAIN_MASTER_PASSWORD;
    if (typeof raw === 'string' && raw.trim().length > 0) {
      return raw.trim();
    }
    return null;
  }

  private loadConfig(): StoredSecurityConfig {
    const raw = this.db.getConfig('securityConfig');
    if (!raw) return defaultStoredConfig();
    try {
      const parsed = JSON.parse(raw) as Partial<StoredSecurityConfig>;
      const base = defaultStoredConfig();
      return {
        ...base,
        ...parsed,
        mfa: {
          ...base.mfa,
          ...(parsed.mfa ?? {}),
        },
      };
    } catch {
      return defaultStoredConfig();
    }
  }

  private saveConfig(cfg: StoredSecurityConfig): void {
    this.db.setConfig(
      'securityConfig',
      JSON.stringify({
        ...cfg,
        updatedAt: new Date().toISOString(),
      })
    );
  }

  getPolicy(): SecurityPolicy {
    const raw = this.db.getConfig('securityPolicy');
    const base = defaultPolicy();
    if (!raw) return base;
    try {
      const parsed = JSON.parse(raw) as Partial<SecurityPolicy>;
      const tags = Array.isArray(parsed.localOnlyTags)
        ? Array.from(
            new Set(parsed.localOnlyTags.map((t) => normalizePrivacyTag(String(t))).filter(Boolean))
          )
        : base.localOnlyTags;
      return {
        localOnlyTags: tags.length > 0 ? tags : base.localOnlyTags,
        localOnlyDomainIds: Array.isArray(parsed.localOnlyDomainIds)
          ? Array.from(new Set(parsed.localOnlyDomainIds.map((d) => String(d).trim()).filter(Boolean)))
          : [],
        localOnlyNodeIds: Array.isArray(parsed.localOnlyNodeIds)
          ? Array.from(new Set(parsed.localOnlyNodeIds.map((n) => String(n).trim()).filter(Boolean)))
          : [],
        blockAllCloudAi: Boolean(parsed.blockAllCloudAi),
        redactSecretsBeforeCloud: parsed.redactSecretsBeforeCloud !== false,
        requireMasterPasswordForBackups: parsed.requireMasterPasswordForBackups !== false,
      };
    } catch {
      return base;
    }
  }

  updatePolicy(updates: Partial<SecurityPolicy>): SecurityPolicy {
    const current = this.getPolicy();
    const next: SecurityPolicy = {
      localOnlyTags: Array.isArray(updates.localOnlyTags)
        ? Array.from(
            new Set(
              updates.localOnlyTags.map((t) => normalizePrivacyTag(String(t))).filter(Boolean)
            )
          )
        : current.localOnlyTags,
      localOnlyDomainIds: Array.isArray(updates.localOnlyDomainIds)
        ? Array.from(
            new Set(updates.localOnlyDomainIds.map((d) => String(d).trim()).filter(Boolean))
          )
        : current.localOnlyDomainIds,
      localOnlyNodeIds: Array.isArray(updates.localOnlyNodeIds)
        ? Array.from(
            new Set(updates.localOnlyNodeIds.map((n) => String(n).trim()).filter(Boolean))
          )
        : current.localOnlyNodeIds,
      blockAllCloudAi:
        typeof updates.blockAllCloudAi === 'boolean'
          ? updates.blockAllCloudAi
          : current.blockAllCloudAi,
      redactSecretsBeforeCloud:
        typeof updates.redactSecretsBeforeCloud === 'boolean'
          ? updates.redactSecretsBeforeCloud
          : current.redactSecretsBeforeCloud,
      requireMasterPasswordForBackups:
        typeof updates.requireMasterPasswordForBackups === 'boolean'
          ? updates.requireMasterPasswordForBackups
          : current.requireMasterPasswordForBackups,
    };
    this.db.setConfig('securityPolicy', JSON.stringify(next));
    this.db.recordSecurityAuditEvent({
      eventType: 'policy_updated',
      severity: 'info',
      summary: 'Updated Local-Only AI privacy locks and security policy',
      details: `cloudBlocked=${next.blockAllCloudAi}, lockedDomains=${next.localOnlyDomainIds.length}, lockedNodes=${next.localOnlyNodeIds.length}, tags=${next.localOnlyTags.join(',')}`,
    });
    return next;
  }

  syncPrivacyFlagsFromWorkspace(state: {
    domains?: Array<{ id?: string; privateLocalOnly?: boolean }>;
    nodes?: Array<{ id?: string; privateLocalOnly?: boolean }>;
  }): void {
    if (!Array.isArray(state.domains) && !Array.isArray(state.nodes)) return;
    const current = this.getPolicy();
    const nextDomainIds = Array.isArray(state.domains)
      ? Array.from(
          new Set(
            state.domains
              .filter((d) => Boolean(d?.privateLocalOnly) && typeof d?.id === 'string')
              .map((d) => String(d.id).trim())
          )
        )
      : current.localOnlyDomainIds;

    const nextNodeIds = Array.isArray(state.nodes)
      ? Array.from(
          new Set(
            state.nodes
              .filter((n) => Boolean(n?.privateLocalOnly) && typeof n?.id === 'string')
              .map((n) => String(n.id).trim())
          )
        )
      : current.localOnlyNodeIds;

    if (
      JSON.stringify(nextDomainIds) !== JSON.stringify(current.localOnlyDomainIds) ||
      JSON.stringify(nextNodeIds) !== JSON.stringify(current.localOnlyNodeIds)
    ) {
      this.db.setConfig(
        'securityPolicy',
        JSON.stringify({
          ...current,
          localOnlyDomainIds: nextDomainIds,
          localOnlyNodeIds: nextNodeIds,
        })
      );
    }
  }

  isConfigured(): boolean {
    if (this.getEnvMasterPassword()) return true;
    const cfg = this.loadConfig();
    return Boolean(cfg.passwordHash);
  }

  isUnlocked(): boolean {
    if (!this.isConfigured()) return true;
    this.pruneExpiredSessions();
    return this.activeDek !== null && this.sessions.size > 0;
  }

  isLocked(): boolean {
    return this.isConfigured() && !this.isUnlocked();
  }

  getStatus(authHeader?: string): SecurityStatusInfo {
    this.pruneExpiredSessions();
    const cfg = this.loadConfig();
    const configured = this.isConfigured();
    const locked = this.isLocked();
    const now = Date.now();
    const lockoutRemainingSeconds =
      this.lockoutUntil > now ? Math.ceil((this.lockoutUntil - now) / 1000) : 0;

    let remainingIdleSeconds: number | null = null;
    if (configured && !locked && cfg.idleTimeoutMinutes > 0) {
      const token = this.extractBearerToken(authHeader);
      const sess = token ? this.sessions.get(token) : undefined;
      if (sess) {
        const deadline = sess.lastActivityAt + cfg.idleTimeoutMinutes * 60_000;
        remainingIdleSeconds = Math.max(0, Math.floor((deadline - now) / 1000));
      }
    }

    const mfa: MfaStatusInfo = {
      enabled: cfg.mfa.enabled,
      method: cfg.mfa.method,
      totpEnrolled: cfg.mfa.totpEnrolled,
      recoveryCodesRemaining: cfg.mfa.recoveryCodesRemaining,
      readyForFutureEnrollment: true,
      supportedFutureMethods: ['totp', 'webauthn'],
    };

    return {
      configured,
      locked,
      envOverrideActive: Boolean(this.getEnvMasterPassword()),
      encryptedAtRest: Boolean(cfg.wrappedDek),
      idleTimeoutMinutes: cfg.idleTimeoutMinutes,
      remainingIdleSeconds,
      failedAttempts: this.failedAttempts,
      lockoutRemainingSeconds,
      policy: this.getPolicy(),
      mfa,
    };
  }

  private extractBearerToken(authHeader?: string): string | null {
    if (!authHeader || typeof authHeader !== 'string') return null;
    const match = authHeader.match(/^Bearer\s+([A-Za-z0-9._-]+)$/i);
    return match ? match[1] : null;
  }

  private pruneExpiredSessions(): void {
    const cfg = this.loadConfig();
    if (cfg.idleTimeoutMinutes <= 0) return;
    const maxIdleMs = cfg.idleTimeoutMinutes * 60_000;
    const now = Date.now();
    for (const [token, sess] of this.sessions.entries()) {
      if (now - sess.lastActivityAt > maxIdleMs) {
        this.sessions.delete(token);
      }
    }
    if (this.sessions.size === 0 && this.activeDek !== null) {
      this.clearDekAndLock('idle-timeout');
    }
  }

  validateSession(authHeader?: string, touch = true): boolean {
    if (!this.isConfigured()) return true;
    this.pruneExpiredSessions();
    const token = this.extractBearerToken(authHeader);
    if (!token) return false;
    const sess = this.sessions.get(token);
    if (!sess || this.activeDek === null) return false;
    if (touch) sess.lastActivityAt = Date.now();
    return true;
  }

  private issueSession(): string {
    const token = crypto.randomBytes(32).toString('hex');
    const now = Date.now();
    this.sessions.set(token, { token, createdAt: now, lastActivityAt: now });
    return token;
  }

  setupMasterPassword(params: {
    password: string;
    idleTimeoutMinutes?: number;
  }): { token: string; status: SecurityStatusInfo } {
    if (this.getEnvMasterPassword()) {
      const err = new Error(
        'Master Password is managed via SECOND_BRAIN_MASTER_PASSWORD in .env.'
      ) as Error & { status?: number };
      err.status = 409;
      throw err;
    }
    const existing = this.loadConfig();
    if (existing.passwordHash) {
      const err = new Error(
        'Master Password is already configured. Unlock and use Change Password instead.'
      ) as Error & { status?: number };
      err.status = 409;
      throw err;
    }

    const password = String(params.password ?? '');
    if (password.length < 8) {
      const err = new Error('Master Password must be at least 8 characters long.') as Error & {
        status?: number;
      };
      err.status = 400;
      throw err;
    }

    const timeout = Number.isFinite(params.idleTimeoutMinutes)
      ? Math.max(0, Math.min(240, Math.round(Number(params.idleTimeoutMinutes))))
      : DEFAULT_IDLE_TIMEOUT_MINUTES;

    const dek = crypto.randomBytes(32);
    const wrappedDek = wrapDekWithPassword(dek, password);
    const passwordHash = hashPasswordScrypt(password);

    const nextCfg: StoredSecurityConfig = {
      ...existing,
      passwordHash,
      wrappedDek,
      idleTimeoutMinutes: timeout,
      updatedAt: new Date().toISOString(),
    };
    this.saveConfig(nextCfg);

    if (this.activeDek) {
      this.activeDek.fill(0);
    }
    this.activeDek = dek;
    this.failedAttempts = 0;
    this.lockoutUntil = 0;
    const token = this.issueSession();

    this.migrateAtRestData();
    this.db.recordSecurityAuditEvent({
      eventType: 'master_password_setup',
      severity: 'info',
      summary: 'Master Password protection and AES-256-GCM at-rest encryption enabled',
      details: `idleTimeoutMinutes=${timeout}`,
    });

    return { token, status: this.getStatus(`Bearer ${token}`) };
  }

  unlock(password: string): {
    unlocked: boolean;
    requiresMfa: boolean;
    token?: string;
    status: SecurityStatusInfo;
  } {
    if (!this.isConfigured()) {
      const token = this.issueSession();
      return { unlocked: true, requiresMfa: false, token, status: this.getStatus(`Bearer ${token}`) };
    }

    const now = Date.now();
    if (this.lockoutUntil > now) {
      const waitSec = Math.ceil((this.lockoutUntil - now) / 1000);
      const err = new Error(
        `Too many failed unlock attempts. Try again in ${waitSec}s.`
      ) as Error & { status?: number; retryAfterSec?: number };
      err.status = 429;
      err.retryAfterSec = waitSec;
      throw err;
    }

    const candidate = String(password ?? '');
    const envPass = this.getEnvMasterPassword();
    const cfg = this.loadConfig();

    let verified = false;
    if (envPass) {
      verified = constantTimeCompareStrings(candidate, envPass);
    } else if (cfg.passwordHash) {
      verified = verifyPasswordScrypt(candidate, cfg.passwordHash);
    }

    if (!verified) {
      this.failedAttempts += 1;
      let retryAfterSec = 0;
      if (this.failedAttempts >= 5) {
        retryAfterSec = Math.min(300, 15 * 2 ** Math.min(4, this.failedAttempts - 5));
        this.lockoutUntil = now + retryAfterSec * 1000;
      }
      this.db.recordSecurityAuditEvent({
        eventType: 'unlock_failed',
        severity: this.failedAttempts >= 5 ? 'critical' : 'warn',
        summary: `Failed Master Password unlock attempt (${this.failedAttempts})`,
        details: retryAfterSec > 0 ? `Cooldown active: ${retryAfterSec}s` : null,
      });
      const err = new Error(
        retryAfterSec > 0
          ? `Incorrect Master Password. Temporarily locked for ${retryAfterSec}s.`
          : 'Incorrect Master Password.'
      ) as Error & { status?: number; retryAfterSec?: number };
      err.status = retryAfterSec > 0 ? 429 : 401;
      if (retryAfterSec > 0) err.retryAfterSec = retryAfterSec;
      throw err;
    }

    let dek: Buffer;
    if (cfg.wrappedDek) {
      try {
        dek = unwrapDekWithPassword(cfg.wrappedDek, candidate);
      } catch {
        if (envPass) {
          dek = crypto.randomBytes(32);
          cfg.wrappedDek = wrapDekWithPassword(dek, candidate);
          this.saveConfig(cfg);
        } else {
          const err = new Error('Unable to unwrap encryption key with supplied password.') as Error & {
            status?: number;
          };
          err.status = 401;
          throw err;
        }
      }
    } else {
      dek = crypto.randomBytes(32);
      cfg.wrappedDek = wrapDekWithPassword(dek, candidate);
      this.saveConfig(cfg);
    }

    if (this.activeDek) {
      this.activeDek.fill(0);
    }
    this.activeDek = dek;
    this.failedAttempts = 0;
    this.lockoutUntil = 0;
    const token = this.issueSession();
    this.migrateAtRestData();

    this.db.recordSecurityAuditEvent({
      eventType: 'session_unlocked',
      severity: 'info',
      summary: 'Vault session unlocked',
    });

    return {
      unlocked: true,
      requiresMfa: false,
      token,
      status: this.getStatus(`Bearer ${token}`),
    };
  }

  lock(reason: 'manual' | 'idle-timeout' = 'manual'): SecurityStatusInfo {
    this.clearDekAndLock(reason);
    return this.getStatus();
  }

  private clearDekAndLock(reason: 'manual' | 'idle-timeout'): void {
    const hadSession = this.sessions.size > 0 || this.activeDek !== null;
    if (this.activeDek) {
      this.activeDek.fill(0);
      this.activeDek = null;
    }
    this.sessions.clear();
    if (hadSession) {
      this.db.recordSecurityAuditEvent({
        eventType: reason === 'idle-timeout' ? 'session_idle_locked' : 'session_locked',
        severity: 'info',
        summary:
          reason === 'idle-timeout'
            ? 'Session auto-locked after idle timeout'
            : 'Session locked manually',
      });
    }
  }

  changeMasterPassword(params: {
    currentPassword: string;
    newPassword: string;
    idleTimeoutMinutes?: number;
  }): SecurityStatusInfo {
    if (this.getEnvMasterPassword()) {
      const err = new Error(
        'Master Password is controlled by SECOND_BRAIN_MASTER_PASSWORD in .env.'
      ) as Error & { status?: number };
      err.status = 409;
      throw err;
    }
    const cfg = this.loadConfig();
    if (!cfg.passwordHash) {
      const err = new Error('Master Password is not configured yet.') as Error & { status?: number };
      err.status = 400;
      throw err;
    }
    if (!verifyPasswordScrypt(String(params.currentPassword ?? ''), cfg.passwordHash)) {
      this.db.recordSecurityAuditEvent({
        eventType: 'password_change_failed',
        severity: 'warn',
        summary: 'Incorrect current password provided during Master Password change',
      });
      const err = new Error('Current Master Password is incorrect.') as Error & { status?: number };
      err.status = 401;
      throw err;
    }
    const nextPassword = String(params.newPassword ?? '');
    if (nextPassword.length < 8) {
      const err = new Error('New Master Password must be at least 8 characters long.') as Error & {
        status?: number;
      };
      err.status = 400;
      throw err;
    }

    const dek =
      this.activeDek ??
      (cfg.wrappedDek
        ? unwrapDekWithPassword(cfg.wrappedDek, String(params.currentPassword))
        : crypto.randomBytes(32));

    cfg.passwordHash = hashPasswordScrypt(nextPassword);
    cfg.wrappedDek = wrapDekWithPassword(dek, nextPassword);
    if (Number.isFinite(params.idleTimeoutMinutes)) {
      cfg.idleTimeoutMinutes = Math.max(
        0,
        Math.min(240, Math.round(Number(params.idleTimeoutMinutes)))
      );
    }
    this.saveConfig(cfg);

    this.db.recordSecurityAuditEvent({
      eventType: 'master_password_changed',
      severity: 'info',
      summary: 'Master Password changed and DEK re-wrapped cleanly',
    });

    return this.getStatus();
  }

  updateIdleTimeout(idleTimeoutMinutes: number, authHeader?: string): SecurityStatusInfo {
    const cfg = this.loadConfig();
    cfg.idleTimeoutMinutes = Math.max(0, Math.min(240, Math.round(Number(idleTimeoutMinutes))));
    this.saveConfig(cfg);
    return this.getStatus(authHeader);
  }

  verifyActivePassword(password: string): boolean {
    const envPass = this.getEnvMasterPassword();
    if (envPass) return constantTimeCompareStrings(String(password ?? ''), envPass);
    const cfg = this.loadConfig();
    if (!cfg.passwordHash) return false;
    return verifyPasswordScrypt(String(password ?? ''), cfg.passwordHash);
  }

  encryptTextIfActive(plaintext: string): string {
    if (!this.isConfigured() || !this.activeDek) {
      return plaintext;
    }
    if (isEncryptedEnvelope(plaintext)) return plaintext;
    return encryptStringWithKey(this.activeDek, plaintext);
  }

  decryptTextIfEncrypted(stored: string): string {
    if (!isEncryptedEnvelope(stored)) {
      return stored;
    }
    return decryptStringWithKey(this.activeDek, stored);
  }

  decryptChatMessageRow(row: ChatMessageRow): ChatMessageRow {
    return {
      ...row,
      content: this.decryptTextIfEncrypted(row.content),
      citations_json: this.decryptTextIfEncrypted(row.citations_json),
      sections_json: this.decryptTextIfEncrypted(row.sections_json),
    };
  }

  migrateAtRestData(): void {
    if (!this.activeDek) return;

    for (const mode of ['my-brain', 'simulation']) {
      const key = `brainWorkspace:${mode}`;
      const raw = this.db.getConfig(key);
      if (raw && !isEncryptedEnvelope(raw)) {
        this.db.setConfig(key, encryptStringWithKey(this.activeDek, raw));
      }
    }

    // Tasks contain prompts and agent output; apply the same at-rest protection
    // as chat messages when encryption is enabled or the vault is unlocked.
    const taskRows = this.db.db.prepare('SELECT id, payload FROM hermes_tasks').all() as Array<{ id: string; payload: string }>;
    for (const row of taskRows) {
      if (!isEncryptedEnvelope(row.payload)) {
        this.db.db.prepare('UPDATE hermes_tasks SET payload = ? WHERE id = ?')
          .run(encryptStringWithKey(this.activeDek, row.payload), row.id);
      }
    }

    const plans = this.db.db.prepare('SELECT id, payload FROM learning_plans').all() as Array<{id:string;payload:string}>;
    for (const row of plans) {
      if (!isEncryptedEnvelope(row.payload)) this.db.db.prepare('UPDATE learning_plans SET payload=? WHERE id=?').run(encryptStringWithKey(this.activeDek,row.payload),row.id);
    }

    const chats = this.db.db.prepare('SELECT id, payload FROM knowledge_chats').all() as Array<{id:string;payload:string}>;
    for (const row of chats) {
      if (!isEncryptedEnvelope(row.payload)) this.db.db.prepare('UPDATE knowledge_chats SET payload=? WHERE id=?').run(encryptStringWithKey(this.activeDek,row.payload),row.id);
    }

    const organizerBatches = this.db.db.prepare('SELECT task_id, payload FROM organizer_change_batches').all() as Array<{task_id:string;payload:string}>;
    for (const row of organizerBatches) {
      if (!isEncryptedEnvelope(row.payload)) this.db.db.prepare('UPDATE organizer_change_batches SET payload=? WHERE task_id=?').run(encryptStringWithKey(this.activeDek,row.payload),row.task_id);
    }

    for (const msg of this.db.listAllChatMessagesRaw()) {
      const needsContent = !isEncryptedEnvelope(msg.content);
      const needsCitations = !isEncryptedEnvelope(msg.citations_json);
      const needsSections = !isEncryptedEnvelope(msg.sections_json);
      if (needsContent || needsCitations || needsSections) {
        this.db.updateChatMessageCipherFields(
          msg.id,
          needsContent ? encryptStringWithKey(this.activeDek, msg.content) : msg.content,
          needsCitations
            ? encryptStringWithKey(this.activeDek, msg.citations_json)
            : msg.citations_json,
          needsSections
            ? encryptStringWithKey(this.activeDek, msg.sections_json)
            : msg.sections_json
        );
      }
    }
  }

  readStoredWorkspacesForInspection(): Array<{
    domains?: Array<{ id?: string; name?: string; privateLocalOnly?: boolean }>;
    nodes?: Array<{
      id?: string;
      title?: string;
      domainId?: string;
      tags?: string[];
      privateLocalOnly?: boolean;
    }>;
  }> {
    const results: Array<{
      domains?: Array<{ id?: string; name?: string; privateLocalOnly?: boolean }>;
      nodes?: Array<{
        id?: string;
        title?: string;
        domainId?: string;
        tags?: string[];
        privateLocalOnly?: boolean;
      }>;
    }> = [];
    for (const mode of ['my-brain', 'simulation']) {
      const raw = this.db.getConfig(`brainWorkspace:${mode}`);
      if (!raw) continue;
      try {
        const plain = this.decryptTextIfEncrypted(raw);
        const parsed = JSON.parse(plain);
        if (parsed && typeof parsed === 'object') {
          results.push(parsed);
        }
      } catch {
        // Skip unreadable/locked snapshot
      }
    }
    return results;
  }

  evaluateLocalOnlyPrivacyLock(input: PrivacyEvaluationInput): PrivacyEvaluationResult {
    if (input.providerLocality !== 'remote') {
      return { allowed: true, matchedRules: [] };
    }

    const policy = this.getPolicy();
    const matchedRules: string[] = [];

    if (policy.blockAllCloudAi) {
      matchedRules.push('Strict Local-Only AI Mode');
      const reason = `Local-Only AI Privacy Lock active: Strict Local-Only AI Mode blocks outbound calls to ${input.providerName || 'cloud AI'} during ${input.actionLabel}.`;
      this.db.recordSecurityAuditEvent({
        eventType: 'cloud_ai_blocked',
        severity: 'warn',
        summary: `Blocked cloud AI call (${input.actionLabel}) under Strict Local-Only AI Mode`,
        details: input.providerName || 'remote',
      });
      return {
        allowed: false,
        reason,
        details: 'Global blockAllCloudAi policy is enabled.',
        matchedRules,
      };
    }

    const lockedDomainIds = new Set(policy.localOnlyDomainIds);
    const lockedNodeIds = new Set(policy.localOnlyNodeIds);
    const domainNameMap = new Map<string, string>();

    const workspaces = this.readStoredWorkspacesForInspection();
    for (const ws of workspaces) {
      for (const d of ws.domains ?? []) {
        if (d?.id) {
          if (d.name) domainNameMap.set(d.id, d.name);
          if (d.privateLocalOnly) lockedDomainIds.add(d.id);
        }
      }
      for (const n of ws.nodes ?? []) {
        if (n?.id && n.privateLocalOnly) {
          lockedNodeIds.add(n.id);
        }
      }
    }

    for (const d of input.domains ?? []) {
      if (d?.id) {
        if (d.name) domainNameMap.set(d.id, d.name);
        if (d.privateLocalOnly) lockedDomainIds.add(d.id);
      }
    }
    for (const n of input.nodes ?? []) {
      if (n?.id && n.privateLocalOnly) {
        lockedNodeIds.add(n.id);
      }
    }

    const lockedTagSet = new Set(policy.localOnlyTags.map(normalizePrivacyTag).filter(Boolean));
    const involvedDomainIds = new Set((input.domainIds ?? []).filter(Boolean));
    const involvedNodeIds = new Set((input.nodeIds ?? []).filter(Boolean));
    const involvedTags = new Set((input.tags ?? []).map(normalizePrivacyTag).filter(Boolean));

    for (const n of input.nodes ?? []) {
      if (n.id) involvedNodeIds.add(n.id);
      if (n.domainId) involvedDomainIds.add(n.domainId);
      for (const t of n.tags ?? []) {
        const norm = normalizePrivacyTag(String(t));
        if (norm) involvedTags.add(norm);
      }
    }

    for (const ws of workspaces) {
      for (const n of ws.nodes ?? []) {
        if (n.id && involvedNodeIds.has(n.id)) {
          if (n.domainId) involvedDomainIds.add(n.domainId);
          for (const t of n.tags ?? []) {
            const norm = normalizePrivacyTag(String(t));
            if (norm) involvedTags.add(norm);
          }
        }
      }
    }

    for (const docId of input.vaultDocIds ?? []) {
      const doc = this.db.getVaultDocById(docId);
      if (!doc) continue;
      if (doc.domain_id) involvedDomainIds.add(doc.domain_id);
      try {
        const docTags = JSON.parse(doc.tags_json || '[]') as string[];
        for (const t of docTags) {
          const norm = normalizePrivacyTag(String(t));
          if (norm) involvedTags.add(norm);
        }
      } catch {
        // ignore
      }
    }

    for (const text of input.textSamples ?? []) {
      if (!text) continue;
      const hashMatches = text.match(/#([A-Za-z0-9_-]{2,40})/g) ?? [];
      for (const hm of hashMatches) {
        involvedTags.add(normalizePrivacyTag(hm));
      }
    }

    for (const domId of involvedDomainIds) {
      if (lockedDomainIds.has(domId)) {
        matchedRules.push(`Domain: ${domainNameMap.get(domId) || domId}`);
      }
    }

    for (const nid of involvedNodeIds) {
      if (lockedNodeIds.has(nid)) {
        const title =
          input.nodes?.find((n) => n.id === nid)?.title ||
          workspaces.flatMap((w) => w.nodes ?? []).find((n) => n.id === nid)?.title ||
          nid;
        matchedRules.push(`Node: ${title}`);
      }
    }

    for (const tag of involvedTags) {
      if (lockedTagSet.has(tag)) {
        matchedRules.push(`Tag: #${tag}`);
      }
    }

    if (matchedRules.length > 0) {
      const reason = `Local-Only AI Privacy Lock active (${matchedRules.join(', ')}). Outbound ${input.providerName || 'cloud AI'} execution blocked during ${input.actionLabel}; switch to a Local LLM (Ollama or local runtime).`;
      this.db.recordSecurityAuditEvent({
        eventType: 'cloud_ai_blocked',
        severity: 'warn',
        summary: `Blocked cloud AI call (${input.actionLabel}) via Local-Only Privacy Lock`,
        details: matchedRules.join(' | '),
      });
      return {
        allowed: false,
        reason,
        details: matchedRules.join(' · '),
        matchedRules,
      };
    }

    return { allowed: true, matchedRules: [] };
  }
}
