import crypto from 'node:crypto';
import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';
import { LocalBrainDatabase } from './db.ts';
import type { SecurityManager } from './security.ts';
import { resolveVaultPath, VaultManager } from './vaultManager.ts';

const SECRET_KEY_PATTERN = /(GEMINI_API_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|CUSTOM_AI_API_KEY|HERMES_API_KEY|YOUTUBE_API_KEY|SECOND_BRAIN_MASTER_PASSWORD|sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,})/g;

function scrubSecrets(text: string): string {
  return text.replace(SECRET_KEY_PATTERN, '[REDACTED_CREDENTIAL]');
}

interface EncryptedBackupEnvelope {
  format: 'second-brain-encrypted-backup-v1';
  kdf: 'scrypt';
  kdfParams: { N: number; r: number; p: number };
  cipher: 'aes-256-gcm';
  saltHex: string;
  ivHex: string;
  tagHex: string;
  ciphertextBase64: string;
}

export class BackupManager {
  private readonly db: LocalBrainDatabase;
  private readonly vault: VaultManager;
  private readonly security?: SecurityManager;

  constructor(db: LocalBrainDatabase, vault: VaultManager, security?: SecurityManager) {
    this.db = db;
    this.vault = vault;
    this.security = security;
  }

  async createBackupZip(options?: {
    encrypt?: boolean;
    password?: string;
  }): Promise<{ buffer: Buffer; fileName: string; fileCount: number; encrypted: boolean }> {
    const { vaultPath } = this.vault.getActiveVaultConfig();
    const shouldEncrypt = Boolean(
      options?.encrypt || (typeof options?.password === 'string' && options.password.length > 0)
    );
    const password = typeof options?.password === 'string' ? options.password : '';

    if (shouldEncrypt && password.trim().length < 6) {
      const err = new Error(
        'Backup encryption password must be at least 6 characters long.'
      ) as Error & { status?: number };
      err.status = 400;
      throw err;
    }

    const vaultEntries: Array<{ rel: string; data: Buffer }> = [];
    if (fs.existsSync(vaultPath)) {
      const walk = (dir: string, relBase: string) => {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.name.startsWith('.') || entry.name === '.env') continue;
          const full = path.join(dir, entry.name);
          const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
          if (entry.isDirectory()) {
            walk(full, rel);
          } else if (entry.isFile()) {
            vaultEntries.push({ rel, data: fs.readFileSync(full) });
          }
        }
      };
      walk(vaultPath, '');
    }

    const fileCount = vaultEntries.length;
    const rules = this.db.listFilingRules();
    const sources = this.db.listSources();
    const plugins = this.db.listPlugins();
    const sessions = this.db.listChatSessions().map((s) => ({
      ...s,
      messages: this.db.listChatMessages(s.id).map((m) =>
        this.security ? this.security.decryptChatMessageRow(m) : m
      ),
    }));

    const zip = new JSZip();
    const dateStamp = new Date().toISOString().slice(0, 10);

    if (shouldEncrypt) {
      const payloadJson = JSON.stringify({
        vaultFiles: vaultEntries.map((item) => ({
          rel: item.rel,
          dataBase64: item.data.toString('base64'),
        })),
        metadata: {
          rules: JSON.parse(scrubSecrets(JSON.stringify(rules))),
          sources: JSON.parse(scrubSecrets(JSON.stringify(sources))),
          plugins: JSON.parse(scrubSecrets(JSON.stringify(plugins))),
          sessions: JSON.parse(scrubSecrets(JSON.stringify(sessions))),
        },
      });

      const salt = crypto.randomBytes(16);
      const kdfParams = { N: 16384, r: 8, p: 1 };
      const key = crypto.scryptSync(password, salt, 32, kdfParams);
      let envelope: EncryptedBackupEnvelope;
      try {
        const iv = crypto.randomBytes(12);
        const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
        const ciphertext = Buffer.concat([
          cipher.update(payloadJson, 'utf8'),
          cipher.final(),
        ]);
        const tag = cipher.getAuthTag();
        envelope = {
          format: 'second-brain-encrypted-backup-v1',
          kdf: 'scrypt',
          kdfParams,
          cipher: 'aes-256-gcm',
          saltHex: salt.toString('hex'),
          ivHex: iv.toString('hex'),
          tagHex: tag.toString('hex'),
          ciphertextBase64: ciphertext.toString('base64'),
        };
      } finally {
        key.fill(0);
      }

      zip.file('sb-encrypted-payload.json', JSON.stringify(envelope, null, 2));
      zip.folder('metadata')!.file(
        'backup-manifest.json',
        JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            version: '1.3.0',
            encrypted: true,
            cipher: 'AES-256-GCM',
            kdf: 'scrypt',
            note: 'Encrypted backup archive. Hidden files including .env are excluded. Restore requires the backup password.',
            fileCount,
          },
          null,
          2
        )
      );

      const buffer = await zip.generateAsync({
        type: 'nodebuffer',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 },
      });

      this.db.recordSecurityAuditEvent({
        eventType: 'encrypted_backup_exported',
        severity: 'info',
        summary: `Exported AES-256-GCM encrypted backup (${fileCount} vault files)`,
      });

      return {
        buffer,
        fileName: `second-brain-encrypted-backup-${dateStamp}.zip`,
        fileCount,
        encrypted: true,
      };
    }

    const vaultFolder = zip.folder('vault')!;
    for (const entry of vaultEntries) {
      vaultFolder.file(entry.rel, entry.data);
    }

    const metaFolder = zip.folder('metadata')!;
    metaFolder.file(
      'backup-manifest.json',
      JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          version: '1.2.0',
          encrypted: false,
          note: 'Hidden files, including .env, are excluded. Vault files are copied unchanged and may contain credentials. Internal links remain vault-relative.',
          fileCount,
        },
        null,
        2
      )
    );
    metaFolder.file('filing-rules.json', scrubSecrets(JSON.stringify(rules, null, 2)));
    metaFolder.file('sources.json', scrubSecrets(JSON.stringify(sources, null, 2)));
    metaFolder.file('plugins.json', scrubSecrets(JSON.stringify(plugins, null, 2)));
    metaFolder.file('chat-sessions.json', scrubSecrets(JSON.stringify(sessions, null, 2)));

    const buffer = await zip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });

    return {
      buffer,
      fileName: `second-brain-backup-${dateStamp}.zip`,
      fileCount,
      encrypted: false,
    };
  }

  async restoreBackupZip(params: {
    zipBase64: string;
    targetVaultPath?: string;
    password?: string;
  }): Promise<{ restoredFiles: number; vaultPath: string; encrypted: boolean }> {
    const cleanBase64 = params.zipBase64.includes(',')
      ? params.zipBase64.split(',')[1]
      : params.zipBase64;
    const buf = Buffer.from(cleanBase64, 'base64');
    const zip = await JSZip.loadAsync(buf);

    const destVault = params.targetVaultPath?.trim()
      ? path.resolve(params.targetVaultPath.trim())
      : this.vault.getActiveVaultConfig().vaultPath;

    const encryptedFile = zip.file('sb-encrypted-payload.json');
    let rules: any[] = [];
    let sources: any[] = [];
    let plugins: any[] = [];
    let sessions: any[] = [];
    const pending: Array<{ target: string; content: Buffer }> = [];
    let totalBytes = 0;
    let wasEncrypted = false;

    if (encryptedFile) {
      wasEncrypted = true;
      const password = typeof params.password === 'string' ? params.password : '';
      if (!password) {
        const err = new Error('Password required to restore this encrypted backup.') as Error & {
          status?: number;
          errorCode?: string;
        };
        err.status = 401;
        err.errorCode = 'BACKUP_PASSWORD_REQUIRED';
        throw err;
      }

      const envelope = JSON.parse(await encryptedFile.async('string')) as EncryptedBackupEnvelope;
      if (
        envelope.format !== 'second-brain-encrypted-backup-v1' ||
        envelope.cipher !== 'aes-256-gcm' ||
        !envelope.saltHex ||
        !envelope.ivHex ||
        !envelope.tagHex ||
        !envelope.ciphertextBase64
      ) {
        throw new Error('Invalid encrypted backup payload format.');
      }

      const salt = Buffer.from(envelope.saltHex, 'hex');
      const iv = Buffer.from(envelope.ivHex, 'hex');
      const tag = Buffer.from(envelope.tagHex, 'hex');
      const ciphertext = Buffer.from(envelope.ciphertextBase64, 'base64');
      const key = crypto.scryptSync(password, salt, 32, envelope.kdfParams || { N: 16384, r: 8, p: 1 });
      let decryptedJson: string;
      try {
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAuthTag(tag);
        decryptedJson = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString(
          'utf8'
        );
      } catch {
        const err = new Error(
          'Incorrect backup password or corrupted encrypted backup.'
        ) as Error & { status?: number; errorCode?: string };
        err.status = 401;
        err.errorCode = 'BACKUP_DECRYPT_FAILED';
        throw err;
      } finally {
        key.fill(0);
      }

      const decoded = JSON.parse(decryptedJson) as {
        vaultFiles?: Array<{ rel: string; dataBase64: string }>;
        metadata?: {
          rules?: any[];
          sources?: any[];
          plugins?: any[];
          sessions?: any[];
        };
      };

      rules = Array.isArray(decoded.metadata?.rules) ? decoded.metadata!.rules : [];
      sources = Array.isArray(decoded.metadata?.sources) ? decoded.metadata!.sources : [];
      plugins = Array.isArray(decoded.metadata?.plugins) ? decoded.metadata!.plugins : [];
      sessions = Array.isArray(decoded.metadata?.sessions) ? decoded.metadata!.sessions : [];

      for (const vf of decoded.vaultFiles ?? []) {
        const rel = String(vf.rel ?? '').replace(/\\/g, '/');
        if (!rel || rel.split('/').includes('..') || path.isAbsolute(rel)) {
          throw new Error(`Invalid backup path: ${rel}`);
        }
        const targetAbs = resolveVaultPath(destVault, rel);
        const content = Buffer.from(String(vf.dataBase64 || ''), 'base64');
        totalBytes += content.length;
        if (totalBytes > 250 * 1024 * 1024 || pending.length >= 10000) {
          throw new Error('Backup exceeds restore limits.');
        }
        if (fs.existsSync(targetAbs)) {
          throw new Error(
            `Restore would overwrite an existing file: ${rel}. Choose an empty destination.`
          );
        }
        pending.push({ target: targetAbs, content });
      }
    } else {
      const readArray = async (name: string): Promise<any[]> => {
        const file = zip.file(`metadata/${name}.json`);
        if (!file) return [];
        const value = JSON.parse(await file.async('string'));
        if (
          !Array.isArray(value) ||
          value.some((item) => !item || typeof item !== 'object' || Array.isArray(item))
        ) {
          throw new Error(`Invalid backup metadata: ${name}`);
        }
        return value;
      };
      [rules, sources, plugins, sessions] = await Promise.all([
        readArray('filing-rules'),
        readArray('sources'),
        readArray('plugins'),
        readArray('chat-sessions'),
      ]);

      const entries = Object.values(zip.files);
      for (const entry of entries) {
        if (entry.dir) continue;
        const entryName = entry.name.replace(/\\/g, '/');

        if (entryName.startsWith('vault/')) {
          const rel = entryName.slice('vault/'.length);
          if (
            !rel ||
            rel.split('/').includes('..') ||
            path.isAbsolute(rel) ||
            entry.unsafeOriginalName !== entry.name
          ) {
            throw new Error(`Invalid backup path: ${entryName}`);
          }
          const targetAbs = resolveVaultPath(destVault, rel);
          const content = await entry.async('nodebuffer');
          totalBytes += content.length;
          if (totalBytes > 250 * 1024 * 1024 || pending.length >= 10000) {
            throw new Error('Backup exceeds restore limits.');
          }
          if (fs.existsSync(targetAbs)) {
            throw new Error(
              `Restore would overwrite an existing file: ${rel}. Choose an empty destination.`
            );
          }
          pending.push({ target: targetAbs, content });
        }
      }
    }

    const requireStrings = (items: any[], keys: string[], label: string) => {
      if (items.some((item) => keys.some((key) => typeof item[key] !== 'string'))) {
        throw new Error(`Invalid backup metadata: ${label}`);
      }
    };
    requireStrings(rules, ['id', 'pattern', 'target_folder', 'domain_id', 'match_type'], 'filing-rules');
    requireStrings(sources, ['id', 'kind', 'url', 'canonical_url', 'title'], 'sources');
    requireStrings(plugins, ['id', 'name', 'version'], 'plugins');
    requireStrings(sessions, ['id', 'title', 'provider_id', 'model_id', 'created_at', 'updated_at'], 'chat-sessions');
    for (const session of sessions) {
      if (
        typeof session.id !== 'string' ||
        !Array.isArray(session.messages) ||
        session.messages.some(
          (m: any) => !m || typeof m.id !== 'string' || typeof m.content !== 'string'
        )
      ) {
        throw new Error('Invalid backup chat session.');
      }
      requireStrings(
        session.messages,
        ['id', 'role', 'content', 'provider_id', 'model_id', 'citations_json', 'created_at'],
        'chat messages'
      );
    }

    fs.mkdirSync(destVault, { recursive: true });
    this.vault.initializeStarterFolders(destVault);
    for (const item of pending) {
      resolveVaultPath(destVault, path.relative(destVault, item.target));
      fs.mkdirSync(path.dirname(item.target), { recursive: true });
      fs.writeFileSync(item.target, item.content, { flag: 'wx' });
    }

    for (const r of rules) {
      this.db.upsertFilingRule({
        id: r.id,
        pattern: r.pattern,
        targetFolder: r.target_folder,
        domainId: r.domain_id,
        matchType: r.match_type,
        enabled: r.enabled === 1,
        sourcePluginId: r.source_plugin_id,
      });
    }

    for (const s of sources) {
      this.db.upsertSource(s as unknown as Parameters<LocalBrainDatabase['upsertSource']>[0]);
    }

    for (const p of plugins) {
      this.db.upsertPlugin(p as unknown as Parameters<LocalBrainDatabase['upsertPlugin']>[0]);
    }

    for (const session of sessions) {
      this.db.db
        .prepare(
          'INSERT OR IGNORE INTO chat_sessions (id, title, provider_id, model_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
        )
        .run(
          session.id,
          session.title,
          session.provider_id,
          session.model_id,
          session.created_at,
          session.updated_at
        );
      const insert = this.db.db.prepare(
        'INSERT OR IGNORE INTO chat_messages (id, session_id, role, content, provider_id, model_id, citations_json, sections_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      for (const m of session.messages) {
        const content = this.security ? this.security.encryptTextIfActive(m.content) : m.content;
        const citations = this.security
          ? this.security.encryptTextIfActive(m.citations_json)
          : m.citations_json;
        const sections = this.security
          ? this.security.encryptTextIfActive(m.sections_json ?? '{}')
          : m.sections_json ?? '{}';
        insert.run(
          m.id,
          session.id,
          m.role,
          content,
          m.provider_id,
          m.model_id,
          citations,
          sections,
          m.created_at
        );
      }
    }

    this.vault.openOrCreateVault(destVault, 'open');
    if (wasEncrypted) {
      this.db.recordSecurityAuditEvent({
        eventType: 'encrypted_backup_restored',
        severity: 'info',
        summary: `Restored encrypted backup (${pending.length} vault files)`,
      });
    }
    return { restoredFiles: pending.length, vaultPath: destVault, encrypted: wasEncrypted };
  }
}
