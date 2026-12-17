import fs from 'node:fs';
import crypto from 'node:crypto';
import type { LocalBrainDatabase } from './db.ts';
import type { SecurityManager } from './security.ts';
import { resolveVaultPath, sha256, type VaultManager } from './vaultManager.ts';
import type { ResearchStorageVerification } from '../src/types/research.ts';

interface Receipt { task_id: string; note_id: string; vault_hash: string; content_hash: string; kind: 'written' | 'reused'; saved_at: string; verified_at: string | null }
export const vaultHash = (vault: VaultManager) => crypto.createHash('sha256').update(vault.getActiveVaultConfig().vaultPath).digest('hex');

export function assertStorageReady(db: LocalBrainDatabase, security: SecurityManager, vault?: VaultManager) {
  const c = JSON.parse(db.getConfig('secondBrainMcpConfig') || '{}');
  if (!vault || vault.getActiveVaultConfig().isSampleVault || !c.enabled || c.readOnly || !c.tokenHash
      || !['get_note', 'search_knowledge', 'create_note', 'update_note'].every(t => c.allowedTools?.includes(t))
      || security.getPolicy().blockAllCloudAi || security.isLocked()) {
    throw new Error('Required vault storage needs an unlocked local vault and enabled Second Brain MCP search, read, create, and update permissions.');
  }
}

export function storageReceipt(db: LocalBrainDatabase, taskId: string): Receipt | undefined {
  return db.db.prepare('SELECT * FROM hermes_storage_receipts WHERE task_id=?').get(taskId) as unknown as Receipt | undefined;
}

// The task identifier is correlation only, not authentication. MCP bearer auth
// and privacy checks must still pass before any caller reaches these functions.
export function assertStorageTask(db: LocalBrainDatabase, security: SecurityManager, vault: VaultManager, taskId?: string, noteId?: string) {
  if (!taskId) return;
  const row = db.db.prepare("SELECT payload FROM hermes_tasks WHERE id=? AND status IN ('submitting','running','waiting_for_approval','waiting_for_clarification')").get(taskId) as { payload: string } | undefined;
  const task = row && JSON.parse(security.decryptTextIfEncrypted(row.payload));
  if (!task?.research?.requireStorage || task.storageVaultHash !== vaultHash(vault) || vault.getActiveVaultConfig().isSampleVault) throw new Error('Research task reference is not active or eligible.');
  const prior = storageReceipt(db, taskId);
  if (prior && (prior.vault_hash !== vaultHash(vault) || (noteId && noteId !== prior.note_id))) throw new Error('Use the same research note and vault for this task.');
}
export function recordStorage(db: LocalBrainDatabase, vault: VaultManager, taskId: string, noteId: string, hash: string, kind: Receipt['kind']) {
  db.db.prepare(`INSERT INTO hermes_storage_receipts VALUES (?, ?, ?, ?, ?, ?, NULL)
    ON CONFLICT(task_id) DO UPDATE SET content_hash=excluded.content_hash, kind=excluded.kind, saved_at=excluded.saved_at, verified_at=NULL`)
    .run(taskId, noteId, vaultHash(vault), hash, kind, new Date().toISOString());
}
export function confirmStorageRead(db: LocalBrainDatabase, vault: VaultManager, taskId: string, noteId: string, hash: string) {
  db.db.prepare('UPDATE hermes_storage_receipts SET verified_at=? WHERE task_id=? AND note_id=? AND vault_hash=? AND content_hash=?')
    .run(new Date().toISOString(), taskId, noteId, vaultHash(vault), hash);
}
export function verifyStorage(db: LocalBrainDatabase, vault: VaultManager | undefined, taskId: string): ResearchStorageVerification {
  const r = storageReceipt(db, taskId);
  if (!r) return { status: 'missing' };
  const info = { noteId: r.note_id, contentHash: r.content_hash, kind: r.kind, savedAt: r.saved_at, verifiedAt: r.verified_at || undefined };
  try {
    const doc = db.getVaultDocById(r.note_id);
    const file = vault && doc && resolveVaultPath(vault.getActiveVaultConfig().vaultPath, doc.relative_path);
    const stat = file && fs.statSync(file);
    if (vault && r.vault_hash === vaultHash(vault) && file && stat && stat.isFile() && stat.size <= 256 * 1024 && doc?.content_hash === r.content_hash
      && sha256(fs.readFileSync(file, 'utf8')) === r.content_hash) {
      return { ...info, status: r.verified_at ? 'verified' : 'awaiting_readback' };
    }
  } catch { /* No live matching vault document. */ }
  return { ...info, status: 'changed' };
}
