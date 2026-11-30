import fs from 'fs';
import path from 'path';
import { safePublicFetch } from './crawler.ts';
import { LocalBrainDatabase, type PluginRow } from './db.ts';

export const APP_VERSION = '1.2.0';

export type PluginPermission = 'filing-rules' | 'card-templates' | 'domain-tags';

export interface DeclarativePluginManifest {
  id: string;
  name: string;
  version: string;
  minAppVersion: string;
  author?: string;
  description: string;
  permissions: PluginPermission[];
  filingRules?: Array<{
    pattern: string;
    targetFolder: string;
    domainId: string;
    matchType?: 'keyword' | 'prefix' | 'regex';
  }>;
  cardTemplates?: Array<{
    name: string;
    heading: string;
    promptHint: string;
  }>;
}

const ALLOWED_PERMISSIONS = new Set<PluginPermission>([
  'filing-rules',
  'card-templates',
  'domain-tags',
]);

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.replace(/^v/, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function validatePluginManifest(raw: unknown): {
  manifest: DeclarativePluginManifest;
  compatible: boolean;
  compatibilityNote: string;
} {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Plugin manifest must be a JSON object.');
  }
  const obj = raw as Record<string, unknown>;
  const id = String(obj.id ?? '').trim();
  const name = String(obj.name ?? '').trim();
  const version = String(obj.version ?? '').trim();
  const minAppVersion = String(obj.minAppVersion ?? '1.0.0').trim();
  const description = String(obj.description ?? '').trim();

  if (!/^[a-z0-9][a-z0-9-_]{2,48}$/.test(id)) {
    throw new Error('Manifest "id" must be 3-49 lowercase alphanumeric/hyphen characters.');
  }
  if (!name) throw new Error('Manifest "name" is required.');
  if (!/^\d+\.\d+\.\d+/.test(version)) {
    throw new Error('Manifest "version" must be semantic version (e.g., 1.0.0).');
  }

  // Strictly block arbitrary code/executable fields in declarative manifests
  if ('script' in obj || 'main' in obj || 'eval' in obj || 'entrypoint' in obj) {
    throw new Error('Only declarative JSON manifests are permitted; executable scripts are blocked.');
  }

  const rawPerms = Array.isArray(obj.permissions) ? obj.permissions : [];
  const permissions: PluginPermission[] = [];
  for (const p of rawPerms) {
    const perm = String(p) as PluginPermission;
    if (!ALLOWED_PERMISSIONS.has(perm)) {
      throw new Error(`Unsupported plugin permission requested: "${perm}".`);
    }
    permissions.push(perm);
  }

  const filingRules = Array.isArray(obj.filingRules)
    ? obj.filingRules
        .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
        .map((r) => ({
          pattern: String(r.pattern ?? '').trim(),
          targetFolder: String(r.targetFolder ?? 'Inbox').trim(),
          domainId: String(r.domainId ?? 'projects').trim(),
          matchType: (['keyword', 'prefix', 'regex'].includes(String(r.matchType))
            ? String(r.matchType)
            : 'keyword') as 'keyword' | 'prefix' | 'regex',
        }))
        .filter((r) => r.pattern.length > 0 && !r.targetFolder.includes('..'))
    : [];

  const cardTemplates = Array.isArray(obj.cardTemplates)
    ? obj.cardTemplates
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
        .map((c) => ({
          name: String(c.name ?? 'Card').trim(),
          heading: String(c.heading ?? 'Summary').trim(),
          promptHint: String(c.promptHint ?? '').trim(),
        }))
    : [];

  const compatible = compareSemver(APP_VERSION, minAppVersion) >= 0;
  const compatibilityNote = compatible
    ? `Compatible (requires >= ${minAppVersion}, running ${APP_VERSION})`
    : `Incompatible: requires Second Brain OS >= ${minAppVersion} (current ${APP_VERSION})`;

  return {
    manifest: {
      id,
      name,
      version,
      minAppVersion,
      author: typeof obj.author === 'string' ? obj.author.trim() : undefined,
      description,
      permissions,
      filingRules,
      cardTemplates,
    },
    compatible,
    compatibilityNote,
  };
}

export class PluginManager {
  private readonly db: LocalBrainDatabase;

  constructor(db: LocalBrainDatabase) {
    this.db = db;
    this.seedShippedExamplePlugin();
  }

  seedShippedExamplePlugin(): void {
    const existing = this.db.listPlugins();
    if (existing.some((p) => p.id === 'gamemind-rules-plugin')) return;

    const bundledPath = path.resolve(process.cwd(), 'plugins', 'gamemind-rules-plugin', 'manifest.json');
    if (!fs.existsSync(bundledPath)) return;

    try {
      const raw = JSON.parse(fs.readFileSync(bundledPath, 'utf8'));
      this.installFromManifest(raw, 'local://plugins/gamemind-rules-plugin', true);
    } catch {
      // Ignore malformed bundled manifest
    }
  }

  async previewFromGitHubOrJson(input: {
    githubUrl?: string;
    manifestJson?: unknown;
  }): Promise<{
    manifest: DeclarativePluginManifest;
    compatible: boolean;
    compatibilityNote: string;
    sourceUrl: string;
  }> {
    if (input.manifestJson) {
      const validated = validatePluginManifest(input.manifestJson);
      return { ...validated, sourceUrl: input.githubUrl?.trim() || 'local-manifest' };
    }

    const rawUrl = (input.githubUrl ?? '').trim();
    if (!rawUrl) {
      throw new Error('Provide a public GitHub repository URL or declarative manifest JSON.');
    }

    let manifestUrl = rawUrl;
    const parsed = new URL(rawUrl);
    if (parsed.hostname === 'github.com') {
      const parts = parsed.pathname.replace(/^\/+|\/+$/g, '').split('/');
      if (parts.length < 2) {
        throw new Error('Expected GitHub repository URL like https://github.com/owner/repo');
      }
      const [owner, repo] = parts;
      const branch = parts[2] === 'tree' && parts[3] ? parts[3] : 'main';
      manifestUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/manifest.json`;
    } else if (parsed.hostname !== 'raw.githubusercontent.com') {
      throw new Error('Only public github.com or raw.githubusercontent.com URLs are supported.');
    }

    const { response } = await safePublicFetch(manifestUrl, { timeoutMs: 6000 });
    if (!response.ok) {
      throw new Error(`Could not fetch manifest.json (HTTP ${response.status}) from ${manifestUrl}.`);
    }
    const json = await response.json();
    const validated = validatePluginManifest(json);
    return { ...validated, sourceUrl: rawUrl };
  }

  installFromManifest(
    rawManifest: unknown,
    sourceUrl = 'local-manifest',
    pinned = true
  ): PluginRow {
    const { manifest, compatible, compatibilityNote } = validatePluginManifest(rawManifest);
    if (!compatible) {
      throw new Error(compatibilityNote);
    }

    const row: PluginRow = {
      id: manifest.id,
      name: manifest.name,
      version: manifest.version,
      min_app_version: manifest.minAppVersion,
      source_url: sourceUrl,
      manifest_json: JSON.stringify(manifest),
      permissions_json: JSON.stringify(manifest.permissions),
      enabled: 1,
      pinned: pinned ? 1 : 0,
      installed_at: new Date().toISOString(),
    };

    this.db.upsertPlugin(row);
    this.syncPluginFilingRules(manifest, true);
    return row;
  }

  togglePlugin(pluginId: string, enabled: boolean): void {
    const plugin = this.db.listPlugins().find((p) => p.id === pluginId);
    if (!plugin) throw new Error(`Plugin not found: ${pluginId}`);
    this.db.setPluginEnabled(pluginId, enabled);
    const manifest = JSON.parse(plugin.manifest_json) as DeclarativePluginManifest;
    this.syncPluginFilingRules(manifest, enabled);
  }

  removePlugin(pluginId: string): void {
    // Deletes plugin & its declarative filing rules ONLY; user Markdown notes in vault are never touched!
    this.db.deletePlugin(pluginId);
  }

  private syncPluginFilingRules(manifest: DeclarativePluginManifest, enabled: boolean): void {
    if (!manifest.permissions.includes('filing-rules')) return;
    (manifest.filingRules ?? []).forEach((rule, idx) => {
      this.db.upsertFilingRule({
        id: `plugin-${manifest.id}-rule-${idx}`,
        pattern: rule.pattern,
        targetFolder: rule.targetFolder,
        domainId: rule.domainId,
        matchType: rule.matchType ?? 'keyword',
        enabled,
        sourcePluginId: manifest.id,
      });
    });
  }
}
