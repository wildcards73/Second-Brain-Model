import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { LocalBrainDatabase } from './db.ts';

export const STARTER_FOLDERS = ['Inbox', 'Projects', 'Reference', 'Sources'] as const;

export interface ParsedMarkdownNote {
  frontmatter: Record<string, unknown>;
  body: string;
  headings: string[];
  title: string;
}

export interface VaultStatus {
  vaultPath: string;
  isSampleVault: boolean;
  exists: boolean;
  autoCreateFolders: boolean;
  folders: string[];
  totalFiles: number;
  searchableFiles: number;
  nonSearchableFiles: number;
}

export interface QuickNoteResult {
  docId: string;
  relativePath: string;
  folder: string;
  domainId: string;
  title: string;
  filedBy: 'explicit' | 'rule' | 'local-match' | 'inbox';
  matchedRulePattern?: string;
  previousPath?: string;
  duplicatePrevented?: boolean;
}

export interface SaveNoteResult {
  relativePath: string;
  contentHash: string;
  conflictPath?: string;
}

const SEARCHABLE_EXTENSIONS = new Set([
  '.md',
  '.markdown',
  '.txt',
  '.csv',
  '.json',
  '.yaml',
  '.yml',
  '.py',
  '.ts',
  '.tsx',
  '.js',
  '.srt',
  '.vtt',
]);

export function sha256(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16);
}

export function slugifyFileName(raw: string): string {
  const cleaned = raw
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 72);
  return cleaned || `Note-${Date.now()}`;
}

export function resolveVaultPath(vaultRoot: string, relativePath: string): string {
  const normalizedRoot = path.resolve(vaultRoot);
  const cleanedRel = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const resolved = path.resolve(normalizedRoot, cleanedRel);
  if (resolved !== normalizedRoot && !resolved.startsWith(normalizedRoot + path.sep)) {
    throw new Error(`Path escapes configured vault boundary: ${relativePath}`);
  }
  let current = normalizedRoot;
  for (const part of path.relative(normalizedRoot, resolved).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    try {
      if (fs.lstatSync(current).isSymbolicLink()) {
        throw new Error(`Vault path contains a symbolic link or junction: ${relativePath}`);
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
  }
  return resolved;
}

export function parseMarkdownNote(rawText: string, fallbackFileName: string): ParsedMarkdownNote {
  const normalized = rawText.replace(/\r\n/g, '\n');
  let frontmatter: Record<string, unknown> = {};
  let body = normalized;

  if (normalized.startsWith('---\n')) {
    const endIdx = normalized.indexOf('\n---\n', 4);
    if (endIdx !== -1) {
      const yamlBlock = normalized.slice(4, endIdx);
      body = normalized.slice(endIdx + 5);
      frontmatter = parseSimpleYaml(yamlBlock);
    }
  }

  const headings: string[] = [];
  for (const line of body.split('\n')) {
    const m = line.match(/^#{1,4}\s+(.+)$/);
    if (m && m[1]) {
      headings.push(m[1].trim());
    }
  }

  const baseTitle = path.basename(fallbackFileName, path.extname(fallbackFileName));
  const title =
    (typeof frontmatter.title === 'string' && frontmatter.title.trim()) ||
    headings[0] ||
    baseTitle;

  return { frontmatter, body: body.trimStart(), headings, title };
}

function parseSimpleYaml(block: string): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const lines = block.split('\n');
  let currentArrayKey: string | null = null;

  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const arrayItem = line.match(/^\s*-\s+(.+)$/);
    if (arrayItem && currentArrayKey) {
      const existing = Array.isArray(result[currentArrayKey])
        ? (result[currentArrayKey] as unknown[])
        : [];
      existing.push(unquoteYaml(arrayItem[1].trim()));
      result[currentArrayKey] = existing;
      continue;
    }

    currentArrayKey = null;
    const kv = line.match(/^([A-Za-z0-9_.-]+):\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1].trim();
    const rawVal = kv[2].trim();

    if (rawVal === '') {
      result[key] = [];
      currentArrayKey = key;
    } else if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
      const inner = rawVal.slice(1, -1).trim();
      result[key] = inner
        ? inner.split(',').map((item) => unquoteYaml(item.trim())).filter(Boolean)
        : [];
    } else if (rawVal === 'true' || rawVal === 'false') {
      result[key] = rawVal === 'true';
    } else {
      result[key] = unquoteYaml(rawVal);
    }
  }

  return result;
}

function unquoteYaml(val: string): string {
  if (
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("'") && val.endsWith("'"))
  ) {
    return val.slice(1, -1).replace(/\\"/g, '"');
  }
  return val;
}

export function serializeMarkdownNote(meta: {
  id: string;
  title: string;
  domainId: string;
  tags: string[];
  links?: string[];
  summary?: string;
  annotations?: string;
  sourceId?: string | null;
  sourceUrl?: string;
  createdAt?: string;
  updatedAt: string;
  body: string;
}): string {
  const esc = (v: string) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const lines: string[] = [
    '---',
    `id: ${esc(meta.id)}`,
    `title: ${esc(meta.title)}`,
    `domainId: ${esc(meta.domainId)}`,
    `tags: [${meta.tags.map((t) => esc(t)).join(', ')}]`,
  ];
  if (meta.links && meta.links.length > 0) {
    lines.push(`links: [${meta.links.map((l) => esc(l)).join(', ')}]`);
  }
  if (meta.summary) {
    lines.push(`summary: ${esc(meta.summary)}`);
  }
  if (meta.sourceId) {
    lines.push(`sourceId: ${esc(meta.sourceId)}`);
  }
  if (meta.sourceUrl) {
    lines.push(`sourceUrl: ${esc(meta.sourceUrl)}`);
  }
  if (meta.createdAt) {
    lines.push(`createdAt: ${esc(meta.createdAt)}`);
  }
  lines.push(`updatedAt: ${esc(meta.updatedAt)}`);
  lines.push('---', '');

  let fullBody = meta.body.trim();
  if (meta.annotations && meta.annotations.trim() && !fullBody.includes('## My Annotations')) {
    fullBody = `${fullBody}\n\n## My Annotations\n\n${meta.annotations.trim()}`;
  }

  return `${lines.join('\n')}${fullBody}\n`;
}

export function folderToDomainId(folder: string): string {
  const norm = folder.replace(/\\/g, '/').toLowerCase();
  if (norm.includes('gamemind')) return 'ai-tech';
  if (norm.includes('gamedev') || norm.startsWith('projects')) return 'projects';
  if (norm.includes('blender')) return 'creativity';
  if (norm.includes('python') || norm.startsWith('reference')) return 'learning';
  if (norm.startsWith('sources')) return 'learning';
  if (norm.startsWith('inbox')) return 'ideas';
  return 'projects';
}

export class VaultManager {
  private readonly db: LocalBrainDatabase;
  private readonly recentNoteTokens = new Map<string, QuickNoteResult>();

  constructor(db: LocalBrainDatabase) {
    this.db = db;
    this.ensureBootstrapped();
  }

  private getSampleVaultRoot(): string {
    return path.join(this.db.dataDir, 'sample-vault');
  }

  private getBlankVaultRoot(): string {
    return path.join(this.db.dataDir, 'my-brain-vault');
  }

  getActiveVaultConfig(): { vaultPath: string; isSampleVault: boolean; autoCreateFolders: boolean } {
    const envVault = process.env.SECOND_BRAIN_VAULT_PATH?.trim();
    const configured = this.db.getConfig('vaultPath') || envVault;
    const autoCreate = this.db.getConfig('autoCreateFolders') === 'true';

    if (configured && fs.existsSync(configured)) {
      const mode = this.db.getConfig('vaultMode');
      const isSample =
        mode === 'sample' ||
        path.resolve(configured) === path.resolve(this.getSampleVaultRoot());
      return { vaultPath: path.resolve(configured), isSampleVault: isSample, autoCreateFolders: autoCreate };
    }

    const sampleRoot = this.getSampleVaultRoot();
    return { vaultPath: sampleRoot, isSampleVault: true, autoCreateFolders: autoCreate };
  }

  private ensureBootstrapped(): void {
    const envVault = process.env.SECOND_BRAIN_VAULT_PATH?.trim();
    const configured = this.db.getConfig('vaultPath');

    if (envVault && !configured) {
      fs.mkdirSync(envVault, { recursive: true });
      this.initializeStarterFolders(envVault);
      this.db.setConfig('vaultPath', path.resolve(envVault));
      this.db.setConfig('vaultMode', 'local');
    } else if (!configured) {
      const sampleRoot = this.getSampleVaultRoot();
      this.seedFictionalSampleVault(sampleRoot);
      this.db.setConfig('vaultPath', sampleRoot);
      this.db.setConfig('vaultMode', 'sample');
    }

    const { vaultPath } = this.getActiveVaultConfig();
    if (this.db.listVaultDocs().length === 0 && fs.existsSync(vaultPath)) {
      this.rebuildIndex();
    }
  }

  initializeStarterFolders(targetDir: string): void {
    for (const folder of STARTER_FOLDERS) {
      fs.mkdirSync(path.join(targetDir, folder), { recursive: true });
    }
  }

  seedFictionalSampleVault(sampleRoot: string): void {
    this.initializeStarterFolders(sampleRoot);
    fs.mkdirSync(path.join(sampleRoot, 'Projects', 'GameMind'), { recursive: true });
    fs.mkdirSync(path.join(sampleRoot, 'Projects', 'GameDev'), { recursive: true });
    fs.mkdirSync(path.join(sampleRoot, 'Reference', 'Blender'), { recursive: true });
    fs.mkdirSync(path.join(sampleRoot, 'Reference', 'Python'), { recursive: true });
    fs.mkdirSync(path.join(sampleRoot, 'Sources', 'Web'), { recursive: true });
    fs.mkdirSync(path.join(sampleRoot, 'Sources', 'YouTube'), { recursive: true });

    const files: Array<{ rel: string; content: string }> = [
      {
        rel: 'Projects/GameMind/GameMind Architecture Decisions.md',
        content: serializeMarkdownNote({
          id: 'sample-gamemind-decisions',
          title: 'GameMind Architecture Decisions',
          domainId: 'ai-tech',
          tags: ['gamemind', 'agent-design', 'decisions', 'rtx-5060'],
          links: ['sample-combat-feel'],
          summary: 'Two dated architecture decisions for GameMind NPC utility planning on 8 GB VRAM.',
          createdAt: '2026-09-14T10:00:00.000Z',
          updatedAt: '2026-10-28T16:30:00.000Z',
          body: `# GameMind Architecture Decisions

## Decision 1 (2026-09-14): Deterministic Behavior Tree + Local Memory Cache

Date: 2026-09-14
Status: Accepted

GameMind agents will execute combat and exploration loops using a deterministic utility-scored behavior tree paired with an in-memory blackboard cache. Pure LLM planning per tick introduces unacceptable frame-time spikes above 16.6 ms.

## Decision 2 (2026-10-28): Offload Asynchronous Critique to Local 4B Quantized Model

Date: 2026-10-28
Status: Active

Post-encounter dialogue reflection and designer telemetry queries run asynchronously through Ollama \`qwen3:4b\` on the RTX 5060 Laptop GPU (8 GB VRAM), keeping total model footprint under 3.8 GB so the game viewport retains full GPU budget.`,
        }),
      },
      {
        rel: 'Projects/GameDev/Combat Feel & Frame Timing.md',
        content: serializeMarkdownNote({
          id: 'sample-combat-feel',
          title: 'Combat Feel & Frame Timing',
          domainId: 'projects',
          tags: ['gamedev', 'combat', 'hitstop', 'gameplay-research'],
          links: ['sample-gamemind-decisions'],
          summary: 'Hitstop windows, input buffering, and animation cancel frames for responsive melee combat.',
          createdAt: '2026-10-02T09:00:00.000Z',
          updatedAt: '2026-11-01T14:20:00.000Z',
          body: `# Combat Feel & Frame Timing

## Input Buffering Window

Buffer dodge and parry inputs for 140 ms prior to recovery end so heavy attack chains feel forgiving at 60 FPS.

## Hitstop Calibration

Apply 3 frames (50 ms) of hitstop on light strikes and 6 frames (100 ms) on poise-breaking finishers without freezing camera shake.`,
        }),
      },
      {
        rel: 'Reference/Blender/Blender Cycles Denoising Notes.md',
        content: serializeMarkdownNote({
          id: 'sample-blender-cycles',
          title: 'Blender Cycles Denoising Notes',
          domainId: 'creativity',
          tags: ['blender', 'cycles', 'optix', 'rendering'],
          summary: 'OptiX denoiser albedo + normal pass settings for fast game asset bake previews.',
          createdAt: '2026-10-10T11:15:00.000Z',
          updatedAt: '2026-10-10T11:15:00.000Z',
          body: `# Blender Cycles Denoising Notes

## OptiX Viewport Setup on RTX 5060

Enable OptiX viewport denoising with \`Albedo and Normal\` passes starting at sample 4. Keeps hard-surface normal map bakes crisp without smearing micro-bevels.`,
        }),
      },
      {
        rel: 'Reference/Python/Asyncio Worker Queues in Python.md',
        content: serializeMarkdownNote({
          id: 'sample-python-asyncio',
          title: 'Asyncio Worker Queues in Python',
          domainId: 'learning',
          tags: ['python', 'asyncio', 'concurrency'],
          summary: 'Bounded asyncio.Queue producer-consumer pattern with graceful task cancellation.',
          createdAt: '2026-10-18T18:00:00.000Z',
          updatedAt: '2026-10-18T18:00:00.000Z',
          body: `# Asyncio Worker Queues in Python

## Bounded Queue Pattern

Use \`asyncio.Queue(maxsize=16)\` with \`queue.join()\` and sentinel shutdown tokens so background asset-validation scripts never leak orphaned coroutines.`,
        }),
      },
      {
        rel: 'Sources/Web/Gameplay Systems Article (Rev 2).md',
        content: serializeMarkdownNote({
          id: 'sample-web-gameplay-card',
          title: 'Enemy Telegraphing & Readability Study (Web Source)',
          domainId: 'projects',
          tags: ['gameplay-research', 'web-source', 'telegraphing'],
          sourceId: 'src-sample-web-1',
          sourceUrl: 'https://example-gamedev-notes.invalid/telegraphing-study',
          summary: 'Revision 2 of crawled gameplay article comparing audio cues and silhouette contrast.',
          createdAt: '2026-10-20T09:00:00.000Z',
          updatedAt: '2026-11-12T08:30:00.000Z',
          body: `# Enemy Telegraphing & Readability Study

Source: https://example-gamedev-notes.invalid/telegraphing-study
Section: Silhouette & Audio Lead-In (Revision 2)

## Documented Finding

Unblockable enemy attacks require at least 420 ms of silhouette windup plus a distinct high-frequency audio chime to stay fair in crowded arenas. (Updated in Revision 2: raised from 350 ms after blind playtest feedback.)`,
        }),
      },
      {
        rel: 'Sources/YouTube/Boss Phase Design Breakdown.md',
        content: serializeMarkdownNote({
          id: 'sample-yt-boss-card',
          title: 'Boss Phase Design Breakdown — Creator & Viewer Review',
          domainId: 'projects',
          tags: ['youtube', 'gameplay-research', 'boss-design'],
          sourceId: 'src-sample-yt-1',
          sourceUrl: 'https://www.youtube.com/watch?v=sampleBoss01',
          summary: 'Timestamped boss phase build tactics alongside attributed viewer poise feedback.',
          createdAt: '2026-11-05T12:00:00.000Z',
          updatedAt: '2026-11-05T12:00:00.000Z',
          body: `# Boss Phase Design Breakdown — Creator & Viewer Review

Video: https://www.youtube.com/watch?v=sampleBoss01

## Creator Transcript Highlights

- [00:42] Phase 1 teaches parry rhythm with single-hit overhead swings.
- [02:15] Phase 2 introduces frost ground AoE; creator recommends medium-roll build with Frost Charm.
- [04:10] Condition: Stagger meter resets if player stays outside 6 meters for more than 4 seconds.

## Viewer Comments (Separate Feedback)

- Viewer @DexFrameRunner: "In patch 1.04 the Phase 2 stagger window actually drops from 2.2s to 1.6s on Hard difficulty—heavy hammer build still breaks poise reliably."
- Viewer @SynthMancer: "Audio cue at 02:15 happens 180ms before the floor decal appears, so dodging on sound is more reliable than watching the snow texture."`,
        }),
      },
      {
        rel: 'Inbox/Quick Idea - Shader Rim Highlighting.md',
        content: serializeMarkdownNote({
          id: 'sample-inbox-rim',
          title: 'Shader Rim Highlighting for Interactive Props',
          domainId: 'ideas',
          tags: ['blender', 'shaders', 'inbox'],
          summary: 'Fresnel rim pulse when player reticle enters 3.5m interaction radius.',
          createdAt: '2026-11-20T15:10:00.000Z',
          updatedAt: '2026-11-20T15:10:00.000Z',
          body: `# Shader Rim Highlighting for Interactive Props

Test subtle cyan Fresnel rim highlight driven by distance-to-player float uniform instead of full outline post-processing.`,
        }),
      },
    ];

    for (const file of files) {
      const fullPath = resolveVaultPath(sampleRoot, file.rel);
      if (!fs.existsSync(fullPath)) {
        fs.mkdirSync(path.dirname(fullPath), { recursive: true });
        fs.writeFileSync(fullPath, file.content, 'utf8');
      }
    }

    // Seed matching Source records (including 2-revision webpage & YouTube transcript + comments)
    if (!this.db.getSourceById('src-sample-web-1')) {
      this.db.upsertSource({
        id: 'src-sample-web-1',
        kind: 'web',
        url: 'https://example-gamedev-notes.invalid/telegraphing-study',
        canonical_url: 'https://example-gamedev-notes.invalid/telegraphing-study',
        title: 'Enemy Telegraphing & Readability Study (Sample Web Source)',
        author: 'Gameplay Systems Digest (Fictional Sample)',
        created_at: '2026-10-20T09:00:00.000Z',
        last_updated_at: '2026-11-12T08:30:00.000Z',
        last_checked_at: '2026-11-24T09:00:00.000Z',
        status: 'Changes found',
        raw_text:
          'Revision 2: Unblockable enemy attacks require at least 420 ms of silhouette windup plus a distinct high-frequency audio chime to stay fair in crowded arenas. Frame-rate scaling must decouple windup timers from monitor refresh.',
        sections_json: JSON.stringify([
          {
            heading: 'Silhouette & Audio Lead-In',
            text: 'Revision 2 raises recommended unblockable windup from 350 ms to 420 ms based on arena playtests, paired with a crisp high-frequency audio cue.',
          },
          {
            heading: 'Camera Framing in Crowds',
            text: 'Keep off-screen attack indicators subtle at screen edges without blocking central player character visibility.',
          },
        ]),
        comments_json: '[]',
        transcript_segments_json: '[]',
        pending_diff_json: JSON.stringify({
          previousSummary: 'Revision 1 recommended 350 ms unblockable windup.',
          nextSummary: 'Revision 2 raises recommended unblockable windup to 420 ms and mandates audio cue pairing.',
          previousText: 'Unblockable enemy attacks require 350 ms of silhouette windup.',
          nextText: 'Unblockable enemy attacks require at least 420 ms of silhouette windup plus a distinct high-frequency audio chime to stay fair in crowded arenas.',
          detectedAt: '2026-11-12T08:30:00.000Z',
        }),
        cards_json: JSON.stringify([
          {
            id: 'card-web-1',
            title: '420ms Unblockable Windup Baseline',
            sectionHeading: 'Silhouette & Audio Lead-In',
            passage:
              'Unblockable enemy attacks require at least 420 ms of silhouette windup plus a distinct high-frequency audio chime.',
            annotations: 'Check against GameMind heavy knight windup table.',
            createdAt: '2026-10-20T09:00:00.000Z',
            lastUpdatedAt: '2026-11-12T08:30:00.000Z',
          },
        ]),
      });
    }

    if (!this.db.getSourceById('src-sample-yt-1')) {
      this.db.upsertSource({
        id: 'src-sample-yt-1',
        kind: 'youtube',
        url: 'https://www.youtube.com/watch?v=sampleBoss01',
        canonical_url: 'https://www.youtube.com/watch?v=sampleBoss01',
        title: 'Boss Phase Design Breakdown (Sample YouTube Source)',
        author: 'ArenaCraft Studio (Fictional Sample)',
        created_at: '2026-11-05T12:00:00.000Z',
        last_updated_at: '2026-11-05T12:00:00.000Z',
        last_checked_at: '2026-11-24T09:00:00.000Z',
        status: 'Unchanged',
        raw_text:
          '[00:42] Phase 1 teaches parry rhythm with single-hit overhead swings. [02:15] Phase 2 introduces frost ground AoE; creator recommends medium-roll build with Frost Charm. [04:10] Condition: Stagger meter resets if player stays outside 6 meters for more than 4 seconds.',
        sections_json: '[]',
        transcript_segments_json: JSON.stringify([
          {
            seconds: 42,
            timestamp: '00:42',
            text: 'Phase 1 teaches parry rhythm with single-hit overhead swings.',
            category: 'Tactic',
          },
          {
            seconds: 135,
            timestamp: '02:15',
            text: 'Phase 2 introduces frost ground AoE; creator recommends medium-roll build with Frost Charm.',
            category: 'Build',
          },
          {
            seconds: 250,
            timestamp: '04:10',
            text: 'Condition: Stagger meter resets if player stays outside 6 meters for more than 4 seconds.',
            category: 'Condition',
          },
        ]),
        comments_json: JSON.stringify([
          {
            id: 'cmt-1',
            author: '@DexFrameRunner',
            role: 'viewer',
            text: 'In patch 1.04 the Phase 2 stagger window actually drops from 2.2s to 1.6s on Hard difficulty—heavy hammer build still breaks poise reliably.',
            likes: 142,
            replies: [
              {
                id: 'cmt-1-r1',
                author: '@KiteTester',
                text: 'Confirmed on PC build: two charged R2 hits still stagger before the frost nova.',
              },
            ],
          },
          {
            id: 'cmt-2',
            author: '@SynthMancer',
            role: 'viewer',
            text: 'Audio cue at 02:15 happens 180ms before the floor decal appears, so dodging on sound is more reliable than watching the snow texture.',
            likes: 89,
            replies: [],
          },
        ]),
        pending_diff_json: null,
        cards_json: JSON.stringify([
          {
            id: 'card-yt-1',
            title: 'Phase 2 Frost AoE Build & Sound Cue',
            sectionHeading: '02:15 · Build & Timing',
            timestampSeconds: 135,
            timestampLabel: '02:15',
            passage:
              'Creator recommends medium-roll Frost Charm build at 02:15; viewer @SynthMancer notes audio cue precedes floor decal by 180ms.',
            annotations: 'Test 180ms audio lead in GameDev prototype.',
            createdAt: '2026-11-05T12:00:00.000Z',
            lastUpdatedAt: '2026-11-05T12:00:00.000Z',
          },
        ]),
      });
    }

    // Seed starter user rule if empty
    if (this.db.listFilingRules().length === 0) {
      this.db.upsertFilingRule({
        id: 'rule-gamemind-default',
        pattern: 'GameMind',
        targetFolder: 'Projects/GameMind',
        domainId: 'ai-tech',
        matchType: 'keyword',
        enabled: true,
      });
    }
  }

  openOrCreateVault(requestedPath: string, mode: 'open' | 'create'): VaultStatus {
    const trimmed = requestedPath.trim();
    if (!trimmed) {
      throw new Error('A vault folder path is required.');
    }
    const targetPath = path.resolve(trimmed);

    if (mode === 'create') {
      fs.mkdirSync(targetPath, { recursive: true });
      this.initializeStarterFolders(targetPath);
    } else {
      if (!fs.existsSync(targetPath) || !fs.statSync(targetPath).isDirectory()) {
        throw new Error(`Folder does not exist on this computer: ${targetPath}`);
      }
      // Preserve existing layout, filenames, metadata, and notes!
    }

    this.db.setConfig('vaultPath', targetPath);
    this.db.setConfig('vaultMode', 'local');
    if (path.resolve(targetPath) !== path.resolve(this.getSampleVaultRoot())) {
      this.db.setConfig('personalVaultPath', targetPath);
    }
    this.rebuildIndex();
    return this.getVaultStatus();
  }

  switchToBlankVault(reset = false): VaultStatus {
    const blankRoot = path.resolve(this.getBlankVaultRoot());
    const sampleRoot = path.resolve(this.getSampleVaultRoot());

    if (reset) {
      fs.rmSync(blankRoot, { recursive: true, force: true });
      fs.mkdirSync(blankRoot, { recursive: true });
      this.initializeStarterFolders(blankRoot);
      this.db.clearSourcesAndFilingRules();
      this.db.setConfig('personalVaultPath', blankRoot);
      this.db.setConfig('vaultPath', blankRoot);
      this.db.setConfig('vaultMode', 'blank');
      this.rebuildIndex();
      return this.getVaultStatus();
    }

    const savedPersonal = this.db.getConfig('personalVaultPath')?.trim();
    const targetPath =
      savedPersonal &&
      path.resolve(savedPersonal) !== sampleRoot &&
      fs.existsSync(savedPersonal) &&
      fs.statSync(savedPersonal).isDirectory()
        ? path.resolve(savedPersonal)
        : blankRoot;

    if (targetPath === blankRoot) {
      fs.mkdirSync(blankRoot, { recursive: true });
      this.initializeStarterFolders(blankRoot);
    }

    this.db.deleteSampleSeeds();
    this.db.setConfig('vaultPath', targetPath);
    this.db.setConfig('vaultMode', targetPath === blankRoot ? 'blank' : 'local');
    this.rebuildIndex();
    return this.getVaultStatus();
  }

  switchToSampleVault(reset = false): VaultStatus {
    const sampleRoot = this.getSampleVaultRoot();
    if (reset) {
      fs.rmSync(sampleRoot, { recursive: true, force: true });
      this.db.deleteSampleSeeds();
    }
    this.seedFictionalSampleVault(sampleRoot);
    this.db.setConfig('vaultPath', sampleRoot);
    this.db.setConfig('vaultMode', 'sample');
    this.rebuildIndex();
    return this.getVaultStatus();
  }

  setAutoCreateFolders(enabled: boolean): void {
    this.db.setConfig('autoCreateFolders', enabled ? 'true' : 'false');
  }

  listFolders(vaultRoot?: string): string[] {
    const root = vaultRoot || this.getActiveVaultConfig().vaultPath;
    if (!fs.existsSync(root)) return [];
    const folders = new Set<string>();

    const walk = (dir: string, relBase: string) => {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name.startsWith('.')) continue;
        if (entry.isDirectory()) {
          const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
          folders.add(rel);
          walk(path.join(dir, entry.name), rel);
        }
      }
    };

    walk(root, '');
    return Array.from(folders).sort((a, b) => a.localeCompare(b));
  }

  getVaultStatus(): VaultStatus {
    const cfg = this.getActiveVaultConfig();
    const docs = this.db.listVaultDocs();
    return {
      vaultPath: cfg.vaultPath,
      isSampleVault: cfg.isSampleVault,
      exists: fs.existsSync(cfg.vaultPath),
      autoCreateFolders: cfg.autoCreateFolders,
      folders: this.listFolders(cfg.vaultPath),
      totalFiles: docs.length,
      searchableFiles: docs.filter((d) => d.searchable === 1).length,
      nonSearchableFiles: docs.filter((d) => d.searchable === 0).length,
    };
  }

  rebuildIndex(): { indexed: number; nonSearchable: number; removed: number } {
    this.db.clearVaultIndex();
    const res = this.refreshIndex();
    return { indexed: res.addedOrUpdated, nonSearchable: res.nonSearchable, removed: res.removed };
  }

  refreshIndex(): { addedOrUpdated: number; nonSearchable: number; removed: number; total: number } {
    const { vaultPath } = this.getActiveVaultConfig();
    if (!fs.existsSync(vaultPath)) {
      return { addedOrUpdated: 0, nonSearchable: 0, removed: 0, total: 0 };
    }

    const seenPaths = new Set<string>();
    let addedOrUpdated = 0;
    let nonSearchable = 0;

    const existingDocs = this.db.listVaultDocs();
    const existingByPath = new Map(existingDocs.map((d) => [d.relative_path, d]));
    const existingByHash = new Map<string, string>();
    for (const d of existingDocs) {
      if (d.content_hash) existingByHash.set(d.content_hash, d.id);
    }

    const walk = (dir: string, relBase: string) => {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name.startsWith('.')) continue;
        const fullPath = path.join(dir, entry.name);
        const relPath = relBase ? `${relBase}/${entry.name}` : entry.name;

        if (entry.isDirectory()) {
          walk(fullPath, relPath);
          continue;
        }

        if (!entry.isFile()) continue;
        seenPaths.add(relPath);

        const stat = fs.statSync(fullPath);
        const ext = path.extname(entry.name).toLowerCase();
        const isText = SEARCHABLE_EXTENSIONS.has(ext);
        const folder = relPath.includes('/') ? relPath.slice(0, relPath.lastIndexOf('/')) : 'Root';

        if (!isText) {
          nonSearchable += 1;
          const prev = existingByPath.get(relPath);
          const id = prev?.id || `file-${sha256(relPath)}`;
          this.db.upsertVaultDoc({
            id,
            relativePath: relPath,
            title: entry.name,
            domainId: folderToDomainId(folder),
            folder,
            summary: `Non-text file (${ext || 'binary'}, ${stat.size} bytes) — preserved in vault (metadata only).`,
            tags: [ext.replace('.', '') || 'binary', 'non-searchable'],
            links: [],
            annotations: '',
            sourceId: null,
            fileType: ext.replace('.', '') || 'binary',
            searchable: false,
            mtimeMs: stat.mtimeMs,
            contentHash: `${stat.size}-${Math.round(stat.mtimeMs)}`,
            createdAt: prev?.created_at || new Date(stat.birthtimeMs || stat.mtimeMs).toISOString(),
            updatedAt: new Date(stat.mtimeMs).toISOString(),
            headings: '',
            body: '',
          });
          continue;
        }

        const raw = fs.readFileSync(fullPath, 'utf8');
        const hash = sha256(raw);
        const prev = existingByPath.get(relPath);
        if (prev && prev.content_hash === hash && Math.abs(prev.mtime_ms - stat.mtimeMs) < 5) {
          continue;
        }

        const parsed = parseMarkdownNote(raw, entry.name);
        const fm = parsed.frontmatter;
        const frontmatterId = typeof fm.id === 'string' && fm.id.trim() ? fm.id.trim() : null;
        // Preserve ID across external renames when frontmatter ID or hash matches
        const id =
          prev?.id ||
          frontmatterId ||
          existingByHash.get(hash) ||
          `note-${sha256(relPath + ':' + Date.now())}`;

        const domainId =
          typeof fm.domainId === 'string' && fm.domainId.trim()
            ? fm.domainId.trim()
            : folderToDomainId(folder);
        const tags = Array.isArray(fm.tags)
          ? fm.tags.map((t) => String(t).trim()).filter(Boolean)
          : [];
        const links = Array.isArray(fm.links)
          ? fm.links.map((l) => String(l).trim()).filter(Boolean)
          : [];
        const summary =
          typeof fm.summary === 'string' && fm.summary.trim()
            ? fm.summary.trim()
            : parsed.body
                .replace(/^#+\s+/gm, '')
                .replace(/\s+/g, ' ')
                .trim()
                .slice(0, 160);

        const annotationsMatch = parsed.body.match(/##\s+My Annotations\s*\n+([\s\S]*)$/i);
        const annotations = annotationsMatch ? annotationsMatch[1].trim() : '';

        this.db.upsertVaultDoc({
          id,
          relativePath: relPath,
          title: parsed.title,
          domainId,
          folder,
          summary,
          tags,
          links,
          annotations,
          sourceId: typeof fm.sourceId === 'string' ? fm.sourceId : null,
          fileType: ext === '.md' || ext === '.markdown' ? 'markdown' : ext.replace('.', '') || 'text',
          searchable: true,
          mtimeMs: stat.mtimeMs,
          contentHash: hash,
          createdAt:
            (typeof fm.createdAt === 'string' && fm.createdAt) ||
            prev?.created_at ||
            new Date(stat.birthtimeMs || stat.mtimeMs).toISOString(),
          updatedAt:
            (typeof fm.updatedAt === 'string' && fm.updatedAt) ||
            new Date(stat.mtimeMs).toISOString(),
          headings: parsed.headings.join('\n'),
          body: parsed.body,
        });
        addedOrUpdated += 1;
      }
    };

    walk(vaultPath, '');

    let removed = 0;
    for (const existing of existingDocs) {
      if (!seenPaths.has(existing.relative_path) && this.db.getVaultDocById(existing.id)?.relative_path === existing.relative_path) {
        // A stable frontmatter ID may already have been indexed at its new path.
        // Do not delete that relocated row (or its FTS entry).
        this.db.deleteVaultDocById(existing.id);
        removed += 1;
      }
    }

    return {
      addedOrUpdated,
      nonSearchable,
      removed,
      total: seenPaths.size,
    };
  }

  resolveFilingDestination(params: {
    text: string;
    title?: string;
    explicitFolder?: string;
    allowAutoCreate?: boolean;
  }): {
    folder: string;
    domainId: string;
    filedBy: 'explicit' | 'rule' | 'local-match' | 'inbox';
    matchedRulePattern?: string;
  } {
    const { vaultPath, autoCreateFolders } = this.getActiveVaultConfig();
    const allowCreate = params.allowAutoCreate ?? autoCreateFolders;
    const combined = `${params.title || ''} ${params.text}`.trim();
    const combinedLower = combined.toLowerCase();

    // 1. Explicit folder selected by user
    if (params.explicitFolder && params.explicitFolder.trim() && params.explicitFolder !== 'auto') {
      const cleanFolder = params.explicitFolder.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
      const fullDir = resolveVaultPath(vaultPath, cleanFolder);
      if (fs.existsSync(fullDir) || allowCreate) {
        return {
          folder: cleanFolder,
          domainId: folderToDomainId(cleanFolder),
          filedBy: 'explicit',
        };
      }
    }

    // 2. Filing rules created by user or enabled plugins (e.g. GameMind -> Projects/GameMind)
    const rules = this.db.listFilingRules(true);
    for (const rule of rules) {
      const pattern = rule.pattern.trim();
      if (!pattern) continue;
      let matched = false;
      if (rule.match_type === 'regex') {
        try {
          matched = new RegExp(pattern, 'i').test(combined);
        } catch {
          matched = false;
        }
      } else if (rule.match_type === 'prefix') {
        matched = combinedLower.startsWith(pattern.toLowerCase());
      } else {
        matched = combinedLower.includes(pattern.toLowerCase());
      }
      if (matched) {
        return {
          folder: rule.target_folder.replace(/\\/g, '/'),
          domainId: rule.domain_id || folderToDomainId(rule.target_folder),
          filedBy: 'rule',
          matchedRulePattern: rule.pattern,
        };
      }
    }

    // 3. Confident local match against existing folders (do not invent new folders unless enabled)
    const folders = this.listFolders(vaultPath).filter((f) => f !== 'Inbox');
    let bestFolder: string | null = null;
    let bestScore = 0;

    for (const folder of folders) {
      const leaf = folder.split('/').pop()?.toLowerCase() ?? '';
      if (leaf.length >= 3 && combinedLower.includes(leaf)) {
        const score = leaf.length + (folder.includes('/') ? 4 : 1);
        if (score > bestScore) {
          bestScore = score;
          bestFolder = folder;
        }
      }
    }

    if (bestFolder && bestScore >= 5) {
      return {
        folder: bestFolder,
        domainId: folderToDomainId(bestFolder),
        filedBy: 'local-match',
      };
    }

    // Optional automatic subfolder creation if enabled and text starts with "#Project: Name" or "[Topic]"
    if (allowCreate) {
      const bracketMatch = combined.match(/^\[([A-Za-z0-9 _-]{3,28})\]/);
      if (bracketMatch && bracketMatch[1]) {
        const cleanTopic = slugifyFileName(bracketMatch[1]);
        const newFolder = `Projects/${cleanTopic}`;
        return {
          folder: newFolder,
          domainId: 'projects',
          filedBy: 'local-match',
        };
      }
    }

    // 4. Fallback to Inbox when destination is uncertain
    return {
      folder: 'Inbox',
      domainId: 'ideas',
      filedBy: 'inbox',
    };
  }

  saveQuickNote(params: {
    text: string;
    title?: string;
    explicitFolder?: string;
    tags?: string[];
    clientNoteToken?: string;
  }): QuickNoteResult {
    const trimmed = params.text.trim();
    if (!trimmed) {
      throw new Error('Quick Note text cannot be empty.');
    }

    // Prevent duplicate notes from rapid Enter presses
    if (params.clientNoteToken && this.recentNoteTokens.has(params.clientNoteToken)) {
      return {
        ...this.recentNoteTokens.get(params.clientNoteToken)!,
        duplicatePrevented: true,
      };
    }

    const { vaultPath } = this.getActiveVaultConfig();
    const firstLine = trimmed.split('\n')[0].replace(/^#+\s*/, '').trim();
    const title = params.title?.trim() || firstLine.slice(0, 64) || 'Quick Note';
    const filing = this.resolveFilingDestination({
      text: trimmed,
      title,
      explicitFolder: params.explicitFolder,
    });

    const targetDir = resolveVaultPath(vaultPath, filing.folder);
    fs.mkdirSync(targetDir, { recursive: true });

    const baseSlug = slugifyFileName(title);
    let candidateRel = `${filing.folder}/${baseSlug}.md`;
    let counter = 2;
    while (fs.existsSync(resolveVaultPath(vaultPath, candidateRel))) {
      candidateRel = `${filing.folder}/${baseSlug} (${counter}).md`;
      counter += 1;
    }

    const nowIso = new Date().toISOString();
    const docId = `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const extractedTags = Array.from(
      new Set([
        ...(params.tags ?? []),
        ...(trimmed.match(/#[a-zA-Z0-9_-]+/g)?.map((t) => t.slice(1).toLowerCase()) ?? []),
      ])
    ).slice(0, 8);

    const markdown = serializeMarkdownNote({
      id: docId,
      title,
      domainId: filing.domainId,
      tags: extractedTags.length > 0 ? extractedTags : ['quick-note'],
      summary: trimmed.replace(/\s+/g, ' ').slice(0, 150),
      createdAt: nowIso,
      updatedAt: nowIso,
      body: `# ${title}\n\n${trimmed}`,
    });

    const absPath = resolveVaultPath(vaultPath, candidateRel);
    fs.writeFileSync(absPath, markdown, 'utf8');
    const stat = fs.statSync(absPath);

    this.db.upsertVaultDoc({
      id: docId,
      relativePath: candidateRel,
      title,
      domainId: filing.domainId,
      folder: filing.folder,
      summary: trimmed.replace(/\s+/g, ' ').slice(0, 150),
      tags: extractedTags.length > 0 ? extractedTags : ['quick-note'],
      links: [],
      annotations: '',
      sourceId: null,
      fileType: 'markdown',
      searchable: true,
      mtimeMs: stat.mtimeMs,
      contentHash: sha256(markdown),
      createdAt: nowIso,
      updatedAt: nowIso,
      headings: title,
      body: `# ${title}\n\n${trimmed}`,
    });

    const result: QuickNoteResult = {
      docId,
      relativePath: candidateRel,
      folder: filing.folder,
      domainId: filing.domainId,
      title,
      filedBy: filing.filedBy,
      matchedRulePattern: filing.matchedRulePattern,
    };

    if (params.clientNoteToken) {
      this.recentNoteTokens.set(params.clientNoteToken, result);
      if (this.recentNoteTokens.size > 100) {
        const firstKey = this.recentNoteTokens.keys().next().value;
        if (firstKey) this.recentNoteTokens.delete(firstKey);
      }
    }

    return result;
  }

  moveNote(params: {
    relativePath: string;
    targetFolder: string;
    createRulePattern?: string;
  }): { oldPath: string; newPath: string; folder: string; domainId: string; ruleCreated?: boolean } {
    const { vaultPath } = this.getActiveVaultConfig();
    const cleanRel = params.relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
    const cleanFolder = params.targetFolder.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') || 'Inbox';

    const srcAbs = resolveVaultPath(vaultPath, cleanRel);
    if (!fs.existsSync(srcAbs)) {
      throw new Error(`Note not found: ${cleanRel}`);
    }

    const destDirAbs = resolveVaultPath(vaultPath, cleanFolder);
    fs.mkdirSync(destDirAbs, { recursive: true });

    const fileName = path.basename(cleanRel);
    let destRel = `${cleanFolder}/${fileName}`;
    if (destRel === cleanRel) {
      return {
        oldPath: cleanRel,
        newPath: destRel,
        folder: cleanFolder,
        domainId: folderToDomainId(cleanFolder),
      };
    }

    const ext = path.extname(fileName);
    const base = path.basename(fileName, ext);
    let counter = 2;
    while (fs.existsSync(resolveVaultPath(vaultPath, destRel))) {
      destRel = `${cleanFolder}/${base} (${counter})${ext}`;
      counter += 1;
    }

    const destAbs = resolveVaultPath(vaultPath, destRel);
    fs.renameSync(srcAbs, destAbs);

    const domainId = folderToDomainId(cleanFolder);
    let ruleCreated = false;
    if (params.createRulePattern && params.createRulePattern.trim()) {
      this.db.upsertFilingRule({
        id: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        pattern: params.createRulePattern.trim(),
        targetFolder: cleanFolder,
        domainId,
        matchType: 'keyword',
        enabled: true,
      });
      ruleCreated = true;
    }

    this.refreshIndex();
    return {
      oldPath: cleanRel,
      newPath: destRel,
      folder: cleanFolder,
      domainId,
      ruleCreated,
    };
  }

  assignNoteToSubDomain(params: {
    relativePath: string;
    targetFolder: string;
    subDomainId: string;
    targetHubId?: string;
    pruneUnnecessaryHubLinks?: boolean;
    createRulePattern?: string;
  }): { oldPath: string; newPath: string; folder: string; domainId: string; ruleCreated?: boolean } {
    const { vaultPath } = this.getActiveVaultConfig();
    const cleanRel = params.relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
    const cleanFolder =
      params.targetFolder.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') || 'Projects';
    const subDomainId = params.subDomainId.trim();

    const srcAbs = resolveVaultPath(vaultPath, cleanRel);
    if (!fs.existsSync(srcAbs)) {
      throw new Error(`Note not found: ${cleanRel}`);
    }

    const destDirAbs = resolveVaultPath(vaultPath, cleanFolder);
    fs.mkdirSync(destDirAbs, { recursive: true });

    const fileName = path.basename(cleanRel);
    let destRel = `${cleanFolder}/${fileName}`;
    if (destRel !== cleanRel) {
      const ext = path.extname(fileName);
      const base = path.basename(fileName, ext);
      let counter = 2;
      while (fs.existsSync(resolveVaultPath(vaultPath, destRel))) {
        destRel = `${cleanFolder}/${base} (${counter})${ext}`;
        counter += 1;
      }
      const destAbs = resolveVaultPath(vaultPath, destRel);
      fs.renameSync(srcAbs, destAbs);
    }

    const finalAbs = resolveVaultPath(vaultPath, destRel);
    const ext = path.extname(finalAbs).toLowerCase();
    if (ext === '.md' || ext === '.markdown') {
      const raw = fs.readFileSync(finalAbs, 'utf8');
      const existingDoc = this.db.getVaultDocByPath(cleanRel);
      const parsed = parseMarkdownNote(raw, destRel);
      const fm = parsed.frontmatter;
      const tags = Array.isArray(fm.tags)
        ? fm.tags.map((t) => String(t).trim()).filter(Boolean)
        : existingDoc
          ? (JSON.parse(existingDoc.tags_json || '[]') as string[])
          : [];
      const rawLinks = Array.isArray(fm.links)
        ? fm.links.map((l) => String(l).trim()).filter(Boolean)
        : existingDoc
          ? (JSON.parse(existingDoc.links_json || '[]') as string[])
          : [];
      const targetHubId = (params.targetHubId || `hub-${subDomainId}`).trim();
      const shouldPrune = params.pruneUnnecessaryHubLinks !== false;
      const links = shouldPrune
        ? Array.from(
            new Set([
              ...rawLinks.filter((l) => l !== 'you' && !l.startsWith('hub-')),
              ...(rawLinks.some((l) => l === 'you' || l.startsWith('hub-')) || params.targetHubId
                ? [targetHubId]
                : []),
            ])
          )
        : rawLinks;
      const updatedMarkdown = serializeMarkdownNote({
        id:
          (typeof fm.id === 'string' && fm.id.trim()) ||
          existingDoc?.id ||
          `note-${sha256(destRel)}`,
        title: parsed.title,
        domainId: subDomainId,
        tags,
        links,
        summary:
          (typeof fm.summary === 'string' && fm.summary.trim()) || existingDoc?.summary || undefined,
        sourceId:
          (typeof fm.sourceId === 'string' && fm.sourceId.trim()) ||
          existingDoc?.source_id ||
          null,
        sourceUrl: typeof fm.sourceUrl === 'string' ? fm.sourceUrl : undefined,
        createdAt:
          (typeof fm.createdAt === 'string' && fm.createdAt) || existingDoc?.created_at || undefined,
        updatedAt: new Date().toISOString(),
        body: parsed.body,
      });
      fs.writeFileSync(finalAbs, updatedMarkdown, 'utf8');
    }

    let ruleCreated = false;
    if (params.createRulePattern && params.createRulePattern.trim()) {
      this.db.upsertFilingRule({
        id: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        pattern: params.createRulePattern.trim(),
        targetFolder: cleanFolder,
        domainId: subDomainId,
        matchType: 'keyword',
        enabled: true,
      });
      ruleCreated = true;
    }

    this.refreshIndex();
    return {
      oldPath: cleanRel,
      newPath: destRel,
      folder: cleanFolder,
      domainId: subDomainId,
      ruleCreated,
    };
  }

  updateNoteTagsAndLinks(params: {
    relativePath: string;
    tags?: string[];
    addLinkIds?: string[];
    removeLinkIds?: string[];
  }): { relativePath: string; tags: string[]; links: string[] } {
    const { vaultPath } = this.getActiveVaultConfig();
    const cleanRel = params.relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!cleanRel) {
      throw new Error('relativePath is required.');
    }

    const absPath = resolveVaultPath(vaultPath, cleanRel);
    if (!fs.existsSync(absPath)) {
      throw new Error(`Note not found: ${cleanRel}`);
    }

    const existingDoc = this.db.getVaultDocByPath(cleanRel);
    const ext = path.extname(absPath).toLowerCase();
    if (ext !== '.md' && ext !== '.markdown') {
      const existingTags = existingDoc
        ? (JSON.parse(existingDoc.tags_json || '[]') as string[])
        : [];
      const existingLinks = existingDoc
        ? (JSON.parse(existingDoc.links_json || '[]') as string[])
        : [];
      return {
        relativePath: cleanRel,
        tags: existingTags,
        links: existingLinks,
      };
    }

    const raw = fs.readFileSync(absPath, 'utf8');
    const parsed = parseMarkdownNote(raw, cleanRel);
    const fm = parsed.frontmatter;

    const currentTags = Array.isArray(fm.tags)
      ? fm.tags.map((t) => String(t).trim()).filter(Boolean)
      : existingDoc
        ? (JSON.parse(existingDoc.tags_json || '[]') as string[])
        : [];

    const nextTags = Array.isArray(params.tags)
      ? Array.from(new Set(params.tags.map((t) => String(t).trim()).filter(Boolean)))
      : currentTags;

    const currentLinks = Array.isArray(fm.links)
      ? fm.links.map((l) => String(l).trim()).filter(Boolean)
      : existingDoc
        ? (JSON.parse(existingDoc.links_json || '[]') as string[])
        : [];

    const removeSet = new Set(
      Array.isArray(params.removeLinkIds)
        ? params.removeLinkIds.map((l) => String(l).trim()).filter(Boolean)
        : []
    );

    const safeAddLinks = Array.isArray(params.addLinkIds)
      ? params.addLinkIds
          .map((l) => String(l).trim())
          .filter((l) => Boolean(l) && l !== 'you' && !l.startsWith('hub-'))
      : [];

    const nextLinks = Array.from(
      new Set([...currentLinks.filter((l) => !removeSet.has(l)), ...safeAddLinks])
    );

    const updatedMarkdown = serializeMarkdownNote({
      id:
        (typeof fm.id === 'string' && fm.id.trim()) ||
        existingDoc?.id ||
        `note-${sha256(cleanRel)}`,
      title: parsed.title,
      domainId:
        (typeof fm.domainId === 'string' && fm.domainId.trim()) ||
        existingDoc?.domain_id ||
        folderToDomainId(cleanRel),
      tags: nextTags,
      links: nextLinks,
      summary:
        (typeof fm.summary === 'string' && fm.summary.trim()) || existingDoc?.summary || undefined,
      sourceId:
        (typeof fm.sourceId === 'string' && fm.sourceId.trim()) ||
        existingDoc?.source_id ||
        null,
      sourceUrl: typeof fm.sourceUrl === 'string' ? fm.sourceUrl : undefined,
      createdAt:
        (typeof fm.createdAt === 'string' && fm.createdAt) || existingDoc?.created_at || undefined,
      updatedAt: new Date().toISOString(),
      body: parsed.body,
    });

    fs.writeFileSync(absPath, updatedMarkdown, 'utf8');
    this.refreshIndex();

    return {
      relativePath: cleanRel,
      tags: nextTags,
      links: nextLinks,
    };
  }

  readNote(relativePath: string): {
    docId: string;
    relativePath: string;
    title: string;
    domainId: string;
    folder: string;
    tags: string[];
    summary: string;
    body: string;
    rawContent: string;
    contentHash: string;
    searchable: boolean;
    updatedAt: string;
  } {
    const { vaultPath } = this.getActiveVaultConfig();
    const cleanRel = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
    const absPath = resolveVaultPath(vaultPath, cleanRel);
    if (!fs.existsSync(absPath)) {
      throw new Error(`File not found in vault: ${cleanRel}`);
    }

    const doc = this.db.getVaultDocByPath(cleanRel);
    const ext = path.extname(cleanRel).toLowerCase();
    const searchable = SEARCHABLE_EXTENSIONS.has(ext);
    if (!searchable) {
      const stat = fs.statSync(absPath);
      return {
        docId: doc?.id || `file-${sha256(cleanRel)}`,
        relativePath: cleanRel,
        title: path.basename(cleanRel),
        domainId: doc?.domain_id || folderToDomainId(cleanRel),
        folder: doc?.folder || path.dirname(cleanRel),
        tags: doc ? JSON.parse(doc.tags_json || '[]') : [],
        summary: doc?.summary || `Binary/non-text file (${stat.size} bytes)`,
        body: `This file (${path.basename(cleanRel)}) is preserved in the vault as metadata-only and is not full-text searchable.`,
        rawContent: '',
        contentHash: doc?.content_hash || '',
        searchable: false,
        updatedAt: new Date(stat.mtimeMs).toISOString(),
      };
    }

    const rawContent = fs.readFileSync(absPath, 'utf8');
    const parsed = parseMarkdownNote(rawContent, cleanRel);
    return {
      docId: doc?.id || `note-${sha256(cleanRel)}`,
      relativePath: cleanRel,
      title: parsed.title,
      domainId: doc?.domain_id || folderToDomainId(cleanRel),
      folder: doc?.folder || path.dirname(cleanRel),
      tags: doc ? JSON.parse(doc.tags_json || '[]') : [],
      summary: doc?.summary || '',
      body: parsed.body,
      rawContent,
      contentHash: sha256(rawContent),
      searchable: true,
      updatedAt: doc?.updated_at || new Date().toISOString(),
    };
  }

  saveNoteWithConflictCheck(params: {
    relativePath: string;
    title: string;
    domainId: string;
    tags: string[];
    summary: string;
    body: string;
    annotations?: string;
    sourceId?: string | null;
    expectedHash?: string;
  }): SaveNoteResult {
    const { vaultPath } = this.getActiveVaultConfig();
    const cleanRel = params.relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
    const absPath = resolveVaultPath(vaultPath, cleanRel);

    let conflictPath: string | undefined;
    if (fs.existsSync(absPath) && params.expectedHash) {
      const onDisk = fs.readFileSync(absPath, 'utf8');
      const diskHash = sha256(onDisk);
      if (diskHash !== params.expectedHash) {
        const dir = path.dirname(cleanRel);
        const ext = path.extname(cleanRel) || '.md';
        const base = path.basename(cleanRel, ext);
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        conflictPath = `${dir === '.' ? '' : dir + '/'}conflict-${stamp}-${base}${ext}`;
        const conflictAbs = resolveVaultPath(vaultPath, conflictPath);
        // Preserve the external Obsidian/Notepad edit alongside the app version
        fs.writeFileSync(conflictAbs, onDisk, 'utf8');
      }
    }

    const existingDoc = this.db.getVaultDocByPath(cleanRel);
    const nowIso = new Date().toISOString();
    const markdown = serializeMarkdownNote({
      id: existingDoc?.id || `note-${sha256(cleanRel)}`,
      title: params.title.trim() || path.basename(cleanRel, '.md'),
      domainId: params.domainId || 'projects',
      tags: params.tags,
      summary: params.summary,
      annotations: params.annotations,
      sourceId: params.sourceId !== undefined ? params.sourceId : (existingDoc?.source_id ?? null),
      createdAt: existingDoc?.created_at || nowIso,
      updatedAt: nowIso,
      body: params.body,
    });

    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, markdown, 'utf8');
    this.refreshIndex();

    return {
      relativePath: cleanRel,
      contentHash: sha256(markdown),
      conflictPath,
    };
  }
}
