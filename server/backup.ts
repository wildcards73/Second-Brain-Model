import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';
import { LocalBrainDatabase } from './db.ts';
import { resolveVaultPath, VaultManager } from './vaultManager.ts';

const SECRET_KEY_PATTERN = /(GEMINI_API_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|CUSTOM_AI_API_KEY|YOUTUBE_API_KEY|sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,})/g;

function scrubSecrets(text: string): string {
  return text.replace(SECRET_KEY_PATTERN, '[REDACTED_CREDENTIAL]');
}

export class BackupManager {
  private readonly db: LocalBrainDatabase;
  private readonly vault: VaultManager;

  constructor(db: LocalBrainDatabase, vault: VaultManager) {
    this.db = db;
    this.vault = vault;
  }

  async createBackupZip(): Promise<{ buffer: Buffer; fileName: string; fileCount: number }> {
    const { vaultPath } = this.vault.getActiveVaultConfig();
    const zip = new JSZip();
    const vaultFolder = zip.folder('vault')!;
    let fileCount = 0;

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
            const buf = fs.readFileSync(full);
            vaultFolder.file(rel, buf);
            fileCount += 1;
          }
        }
      };
      walk(vaultPath, '');
    }

    const metaFolder = zip.folder('metadata')!;
    const rules = this.db.listFilingRules();
    const sources = this.db.listSources();
    const plugins = this.db.listPlugins();
    const sessions = this.db.listChatSessions().map((s) => ({
      ...s,
      messages: this.db.listChatMessages(s.id),
    }));

    metaFolder.file(
      'backup-manifest.json',
      JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          version: '1.2.0',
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

    const dateStamp = new Date().toISOString().slice(0, 10);
    return {
      buffer,
      fileName: `second-brain-backup-${dateStamp}.zip`,
      fileCount,
    };
  }

  async restoreBackupZip(params: {
    zipBase64: string;
    targetVaultPath?: string;
  }): Promise<{ restoredFiles: number; vaultPath: string }> {
    const cleanBase64 = params.zipBase64.includes(',')
      ? params.zipBase64.split(',')[1]
      : params.zipBase64;
    const buf = Buffer.from(cleanBase64, 'base64');
    const zip = await JSZip.loadAsync(buf);

    const destVault = params.targetVaultPath?.trim()
      ? path.resolve(params.targetVaultPath.trim())
      : this.vault.getActiveVaultConfig().vaultPath;

    // Validate and decompress the complete archive before modifying the vault.
    const readArray = async (name: string): Promise<any[]> => {
      const file = zip.file(`metadata/${name}.json`);
      if (!file) return [];
      const value = JSON.parse(await file.async('string'));
      if (!Array.isArray(value) || value.some((item) => !item || typeof item !== 'object' || Array.isArray(item))) {
        throw new Error(`Invalid backup metadata: ${name}`);
      }
      return value;
    };
    const [rules, sources, plugins, sessions] = await Promise.all([
      readArray('filing-rules'), readArray('sources'), readArray('plugins'), readArray('chat-sessions'),
    ]);
    const requireStrings = (items: any[], keys: string[], label: string) => {
      if (items.some((item) => keys.some((key) => typeof item[key] !== 'string'))) throw new Error(`Invalid backup metadata: ${label}`);
    };
    requireStrings(rules, ['id', 'pattern', 'target_folder', 'domain_id', 'match_type'], 'filing-rules');
    requireStrings(sources, ['id', 'kind', 'url', 'canonical_url', 'title'], 'sources');
    requireStrings(plugins, ['id', 'name', 'version'], 'plugins');
    requireStrings(sessions, ['id', 'title', 'provider_id', 'model_id', 'created_at', 'updated_at'], 'chat-sessions');
    for (const session of sessions) {
      if (typeof session.id !== 'string' || !Array.isArray(session.messages) || session.messages.some((m: any) => !m || typeof m.id !== 'string' || typeof m.content !== 'string')) {
        throw new Error('Invalid backup chat session.');
      }
      requireStrings(session.messages, ['id', 'role', 'content', 'provider_id', 'model_id', 'citations_json', 'created_at'], 'chat messages');
    }
    const pending: Array<{ target: string; content: Buffer }> = [];
    let totalBytes = 0;
    const entries = Object.values(zip.files);

    for (const entry of entries) {
      if (entry.dir) continue;
      const entryName = entry.name.replace(/\\/g, '/');

      if (entryName.startsWith('vault/')) {
        const rel = entryName.slice('vault/'.length);
        if (!rel || rel.split('/').includes('..') || path.isAbsolute(rel) || entry.unsafeOriginalName !== entry.name) throw new Error(`Invalid backup path: ${entryName}`);
        const targetAbs = resolveVaultPath(destVault, rel);
        const content = await entry.async('nodebuffer');
        totalBytes += content.length;
        if (totalBytes > 250 * 1024 * 1024 || pending.length >= 10000) throw new Error('Backup exceeds restore limits.');
        if (fs.existsSync(targetAbs)) throw new Error(`Restore would overwrite an existing file: ${rel}. Choose an empty destination.`);
        pending.push({ target: targetAbs, content });
      }
    }

    fs.mkdirSync(destVault, { recursive: true });
    this.vault.initializeStarterFolders(destVault);
    for (const item of pending) {
      resolveVaultPath(destVault, path.relative(destVault, item.target));
      fs.mkdirSync(path.dirname(item.target), { recursive: true });
      fs.writeFileSync(item.target, item.content, { flag: 'wx' });
    }

    // Restore filing rules, sources, and plugins safely
    {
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
    }

    {
      for (const s of sources) {
        this.db.upsertSource(s as unknown as Parameters<LocalBrainDatabase['upsertSource']>[0]);
      }
    }

    {
      for (const p of plugins) {
        this.db.upsertPlugin(p as unknown as Parameters<LocalBrainDatabase['upsertPlugin']>[0]);
      }
    }

    for (const session of sessions) {
      this.db.db.prepare('INSERT OR IGNORE INTO chat_sessions (id, title, provider_id, model_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(session.id, session.title, session.provider_id, session.model_id, session.created_at, session.updated_at);
      const insert = this.db.db.prepare('INSERT OR IGNORE INTO chat_messages (id, session_id, role, content, provider_id, model_id, citations_json, sections_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
      for (const m of session.messages) insert.run(m.id, session.id, m.role, m.content, m.provider_id, m.model_id, m.citations_json, m.sections_json ?? '{}', m.created_at);
    }

    this.vault.openOrCreateVault(destVault, 'open');
    return { restoredFiles: pending.length, vaultPath: destVault };
  }
}
