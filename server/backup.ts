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
          note: 'Credentials are never included in Second Brain OS backups. Internal links remain vault-relative.',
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

    fs.mkdirSync(destVault, { recursive: true });
    this.vault.initializeStarterFolders(destVault);

    let restoredFiles = 0;
    const entries = Object.values(zip.files);

    for (const entry of entries) {
      if (entry.dir) continue;
      const entryName = entry.name.replace(/\\/g, '/');

      if (entryName.startsWith('vault/')) {
        const rel = entryName.slice('vault/'.length);
        if (!rel || rel.includes('..') || path.isAbsolute(rel)) {
          continue;
        }
        const targetAbs = resolveVaultPath(destVault, rel);
        fs.mkdirSync(path.dirname(targetAbs), { recursive: true });
        const content = await entry.async('nodebuffer');
        fs.writeFileSync(targetAbs, content);
        restoredFiles += 1;
      }
    }

    // Restore filing rules, sources, and plugins safely
    const rulesFile = zip.file('metadata/filing-rules.json');
    if (rulesFile) {
      const rules = JSON.parse(await rulesFile.async('string')) as Array<{
        id: string;
        pattern: string;
        target_folder: string;
        domain_id: string;
        match_type: 'keyword' | 'prefix' | 'regex';
        enabled: number;
        source_plugin_id: string | null;
      }>;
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

    const sourcesFile = zip.file('metadata/sources.json');
    if (sourcesFile) {
      const sources = JSON.parse(await sourcesFile.async('string')) as Array<Record<string, unknown>>;
      for (const s of sources) {
        this.db.upsertSource(s as unknown as Parameters<LocalBrainDatabase['upsertSource']>[0]);
      }
    }

    const pluginsFile = zip.file('metadata/plugins.json');
    if (pluginsFile) {
      const plugins = JSON.parse(await pluginsFile.async('string')) as Array<Record<string, unknown>>;
      for (const p of plugins) {
        this.db.upsertPlugin(p as unknown as Parameters<LocalBrainDatabase['upsertPlugin']>[0]);
      }
    }

    this.vault.openOrCreateVault(destVault, 'open');
    return { restoredFiles, vaultPath: destVault };
  }
}
