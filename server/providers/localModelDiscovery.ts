import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface DiscoveredRunningRuntime {
  name: string;
  baseUrl: string;
  models: Array<{
    id: string;
    label: string;
    notes: string;
  }>;
}

export interface DiscoveredDiskModel {
  id: string;
  displayName: string;
  runtimeName: string;
  format: 'ollama-manifest' | 'gguf' | 'safetensors' | 'huggingface' | 'gpt4all' | 'jan';
  sizeBytes?: number;
  notes: string;
  suggestedBaseUrl?: string;
  locationLabel: string;
}

export interface LocalModelDiscoveryResult {
  runningRuntimes: DiscoveredRunningRuntime[];
  ollamaDiskModels: DiscoveredDiskModel[];
  otherDiskModels: DiscoveredDiskModel[];
  scannedLocations: string[];
}

export interface LocalModelDiscoveryOptions {
  customBaseUrl?: string;
  customApiKey?: string;
  extraRuntimeEndpoints?: Array<{ name: string; baseUrl: string }>;
  skipDefaultProbes?: boolean;
  ollamaModelDirs?: string[];
  extraModelDirs?: string[];
  hfHubDirs?: string[];
}

interface ProbeRuntimeCandidate {
  name: string;
  baseUrl: string;
}

const DEFAULT_LOCAL_RUNTIMES: ProbeRuntimeCandidate[] = [
  { name: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1' },
  { name: 'Jan', baseUrl: 'http://127.0.0.1:1337/v1' },
  { name: 'llama.cpp / LocalAI', baseUrl: 'http://127.0.0.1:8080/v1' },
  { name: 'llama-server', baseUrl: 'http://127.0.0.1:8081/v1' },
  { name: 'vLLM', baseUrl: 'http://127.0.0.1:8000/v1' },
  { name: 'KoboldCpp', baseUrl: 'http://127.0.0.1:5001/v1' },
  { name: 'Text Gen WebUI', baseUrl: 'http://127.0.0.1:5000/v1' },
  { name: 'GPT4All API', baseUrl: 'http://127.0.0.1:4891/v1' },
  { name: 'Foundry Local', baseUrl: 'http://127.0.0.1:5272/v1' },
];

const MAX_MANIFEST_BYTES = 256 * 1024;
const MAX_SCAN_DEPTH = 4;
const MAX_ENTRIES_PER_ROOT = 300;
const PROBE_TIMEOUT_MS = 850;

export function formatModelBytes(bytes?: number): string | null {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) {
    return null;
  }
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) {
    return `${gb.toFixed(1)} GB`;
  }
  const mb = Math.max(1, Math.round(bytes / (1024 * 1024)));
  return `${mb} MB`;
}

export function isSafeEndpointUrl(rawUrl: string): {
  ok: boolean;
  normalized?: string;
  reason?: string;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, reason: 'Endpoint URL is empty.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'Invalid endpoint URL.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Endpoint URL must use http or https.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === '169.254.169.254' ||
    host.startsWith('169.254.') ||
    host === 'metadata.google.internal' ||
    host === 'metadata'
  ) {
    return { ok: false, reason: 'Link-local metadata addresses are not permitted.' };
  }
  return {
    ok: true,
    normalized: parsed.toString().replace(/\/+$/, ''),
  };
}

function canonicalProbeKey(urlStr: string): string {
  try {
    const u = new URL(urlStr);
    const host = u.hostname === 'localhost' || u.hostname === '::1' ? '127.0.0.1' : u.hostname.toLowerCase();
    const port = u.port || (u.protocol === 'https:' ? '443' : '80');
    const cleanPath = u.pathname.replace(/\/+$/, '');
    return `${u.protocol}//${host}:${port}${cleanPath}`;
  } catch {
    return urlStr.replace(/\/+$/, '').toLowerCase();
  }
}

function safeLstat(targetPath: string): fs.Stats | null {
  try {
    return fs.lstatSync(targetPath);
  } catch {
    return null;
  }
}

function isContainedWithin(rootResolved: string, candidatePath: string): boolean {
  const resolved = path.resolve(candidatePath);
  return resolved === rootResolved || resolved.startsWith(rootResolved + path.sep);
}

function splitEnvDirs(raw?: string): string[] {
  if (!raw || !raw.trim()) return [];
  return raw
    .split(path.delimiter)
    .map((s) => s.trim())
    .filter(Boolean);
}

function dedupePaths(candidates: Array<{ dir: string; label: string; runtimeName: string; suggestedBaseUrl?: string }>): Array<{
  dir: string;
  label: string;
  runtimeName: string;
  suggestedBaseUrl?: string;
}> {
  const seen = new Set<string>();
  const out: Array<{ dir: string; label: string; runtimeName: string; suggestedBaseUrl?: string }> = [];
  for (const item of candidates) {
    if (!item.dir) continue;
    const resolved = path.resolve(item.dir);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    out.push({ ...item, dir: resolved });
  }
  return out;
}

export function getCandidateOllamaDirs(overrideDirs?: string[]): Array<{ dir: string; label: string }> {
  if (overrideDirs && overrideDirs.length > 0) {
    return overrideDirs.map((d, idx) => ({
      dir: path.resolve(d),
      label: `OLLAMA_MODELS (${idx + 1})`,
    }));
  }
  const home = os.homedir();
  const localAppData = process.env.LOCALAPPDATA || '';
  const userProfile = process.env.USERPROFILE || '';
  const envDirs = splitEnvDirs(process.env.OLLAMA_MODELS);
  const rawList: Array<{ dir: string; label: string }> = [
    ...envDirs.map((dir) => ({ dir, label: 'OLLAMA_MODELS' })),
    { dir: path.join(home, '.ollama', 'models'), label: '~/.ollama/models' },
    ...(userProfile ? [{ dir: path.join(userProfile, '.ollama', 'models'), label: '%USERPROFILE%/.ollama/models' }] : []),
    ...(localAppData ? [{ dir: path.join(localAppData, 'Ollama', 'models'), label: '%LOCALAPPDATA%/Ollama/models' }] : []),
    { dir: '/usr/share/ollama/.ollama/models', label: '/usr/share/ollama/.ollama/models' },
  ];

  const seen = new Set<string>();
  const deduped: Array<{ dir: string; label: string }> = [];
  for (const entry of rawList) {
    if (!entry.dir) continue;
    const resolved = path.resolve(entry.dir);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    deduped.push({ dir: resolved, label: entry.label });
  }
  return deduped;
}

export function discoverOllamaDiskModels(overrideDirs?: string[]): {
  models: DiscoveredDiskModel[];
  scannedLocations: string[];
} {
  const candidates = getCandidateOllamaDirs(overrideDirs);
  const models: DiscoveredDiskModel[] = [];
  const scannedLocations: string[] = [];
  const seenIds = new Set<string>();

  for (const candidate of candidates) {
    const rootStat = safeLstat(candidate.dir);
    if (!rootStat || rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
      continue;
    }

    const manifestsRoot = path.join(candidate.dir, 'manifests');
    const manStat = safeLstat(manifestsRoot);
    if (!manStat || manStat.isSymbolicLink() || !manStat.isDirectory()) {
      continue;
    }

    scannedLocations.push(candidate.label);
    const manifestsRootResolved = path.resolve(manifestsRoot);
    let visited = 0;

    const walk = (currentDir: string, depth: number) => {
      if (depth > 5 || visited >= MAX_ENTRIES_PER_ROOT) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(currentDir, { withFileTypes: true });
      } catch {
        return;
      }

      for (const entry of entries) {
        if (visited >= MAX_ENTRIES_PER_ROOT) break;
        visited++;

        const fullPath = path.join(currentDir, entry.name);
        if (!isContainedWithin(manifestsRootResolved, fullPath)) continue;
        const st = safeLstat(fullPath);
        if (!st || st.isSymbolicLink()) continue;

        if (st.isDirectory()) {
          walk(fullPath, depth + 1);
          continue;
        }

        if (!st.isFile() || entry.name.startsWith('.')) continue;

        // Typical Ollama manifest relative path:
        // registry.ollama.ai/library/<model>/<tag>
        // or <registry>/<namespace>/<model>/<tag>
        const rel = path.relative(manifestsRootResolved, fullPath);
        const parts = rel.split(path.sep).filter(Boolean);
        if (parts.length < 3) continue;

        const tag = parts[parts.length - 1];
        const modelName = parts[parts.length - 2];
        const namespace = parts.length >= 4 ? parts[parts.length - 3] : 'library';
        const registry = parts.length >= 4 ? parts[0] : '';

        let modelId =
          namespace === 'library'
            ? `${modelName}:${tag}`
            : registry && registry !== 'registry.ollama.ai'
              ? `${registry}/${namespace}/${modelName}:${tag}`
              : `${namespace}/${modelName}:${tag}`;

        if (parts.length >= 5) {
          // e.g. registry.ollama.ai/hf.co/user/repo/quant
          const middle = parts.slice(1, parts.length - 1).join('/');
          modelId = `${middle}:${tag}`;
        }

        if (seenIds.has(modelId)) continue;

        let sizeBytes: number | undefined;
        if (st.size > 0 && st.size <= MAX_MANIFEST_BYTES) {
          try {
            const raw = fs.readFileSync(fullPath, 'utf8');
            const parsed = JSON.parse(raw) as {
              config?: { size?: number };
              layers?: Array<{ size?: number }>;
            };
            const configSize = typeof parsed.config?.size === 'number' ? parsed.config.size : 0;
            const layersSize = Array.isArray(parsed.layers)
              ? parsed.layers.reduce((acc, l) => acc + (typeof l?.size === 'number' ? l.size : 0), 0)
              : 0;
            if (configSize + layersSize > 0) {
              sizeBytes = configSize + layersSize;
            }
          } catch {
            // Keep model even if manifest size parsing fails
          }
        }

        seenIds.add(modelId);
        const sizeLabel = formatModelBytes(sizeBytes);
        models.push({
          id: modelId,
          displayName: modelId,
          runtimeName: 'Ollama (Disk)',
          format: 'ollama-manifest',
          sizeBytes,
          notes: sizeLabel
            ? `Ollama on disk · ${sizeLabel} · Start Ollama to run`
            : 'Ollama on disk · Start Ollama to run',
          locationLabel: candidate.label,
        });
      }
    };

    walk(manifestsRootResolved, 0);
  }

  return { models, scannedLocations };
}

function getCandidateModelDirs(extraDirs?: string[]): Array<{
  dir: string;
  label: string;
  runtimeName: string;
  suggestedBaseUrl?: string;
}> {
  const home = os.homedir();
  const appData = process.env.APPDATA || '';
  const localAppData = process.env.LOCALAPPDATA || '';
  const userProfile = process.env.USERPROFILE || '';
  const envLocalDirs = splitEnvDirs(process.env.LOCAL_MODELS_DIR);

  const candidates: Array<{
    dir: string;
    label: string;
    runtimeName: string;
    suggestedBaseUrl?: string;
  }> = [
    ...(extraDirs ?? []).map((dir, i) => ({
      dir,
      label: `LOCAL_MODELS_DIR (${i + 1})`,
      runtimeName: 'Local GGUF',
      suggestedBaseUrl: 'http://127.0.0.1:8080/v1',
    })),
    ...envLocalDirs.map((dir) => ({
      dir,
      label: 'LOCAL_MODELS_DIR',
      runtimeName: 'Local GGUF',
      suggestedBaseUrl: 'http://127.0.0.1:8080/v1',
    })),
    {
      dir: path.join(home, '.lmstudio', 'models'),
      label: '~/.lmstudio/models',
      runtimeName: 'LM Studio',
      suggestedBaseUrl: 'http://127.0.0.1:1234/v1',
    },
    {
      dir: path.join(home, '.cache', 'lm-studio', 'models'),
      label: '~/.cache/lm-studio/models',
      runtimeName: 'LM Studio',
      suggestedBaseUrl: 'http://127.0.0.1:1234/v1',
    },
    ...(userProfile
      ? [
          {
            dir: path.join(userProfile, '.lmstudio', 'models'),
            label: '%USERPROFILE%/.lmstudio/models',
            runtimeName: 'LM Studio',
            suggestedBaseUrl: 'http://127.0.0.1:1234/v1',
          },
        ]
      : []),
    {
      dir: path.join(home, 'jan', 'models'),
      label: '~/jan/models',
      runtimeName: 'Jan',
      suggestedBaseUrl: 'http://127.0.0.1:1337/v1',
    },
    {
      dir: path.join(home, '.local', 'share', 'Jan', 'data', 'models'),
      label: '~/.local/share/Jan/data/models',
      runtimeName: 'Jan',
      suggestedBaseUrl: 'http://127.0.0.1:1337/v1',
    },
    {
      dir: path.join(home, 'Library', 'Application Support', 'Jan', 'data', 'models'),
      label: 'Jan AppSupport',
      runtimeName: 'Jan',
      suggestedBaseUrl: 'http://127.0.0.1:1337/v1',
    },
    ...(appData
      ? [
          {
            dir: path.join(appData, 'Jan', 'data', 'models'),
            label: '%APPDATA%/Jan/data/models',
            runtimeName: 'Jan',
            suggestedBaseUrl: 'http://127.0.0.1:1337/v1',
          },
          {
            dir: path.join(appData, 'Msty', 'models'),
            label: '%APPDATA%/Msty/models',
            runtimeName: 'Msty',
            suggestedBaseUrl: 'http://127.0.0.1:10000/v1',
          },
          {
            dir: path.join(appData, 'anythingllm-desktop', 'storage', 'models'),
            label: '%APPDATA%/anythingllm/models',
            runtimeName: 'AnythingLLM',
            suggestedBaseUrl: 'http://127.0.0.1:1234/v1',
          },
        ]
      : []),
    {
      dir: path.join(home, '.cache', 'gpt4all'),
      label: '~/.cache/gpt4all',
      runtimeName: 'GPT4All',
      suggestedBaseUrl: 'http://127.0.0.1:4891/v1',
    },
    {
      dir: path.join(home, '.local', 'share', 'nomic.ai', 'GPT4All'),
      label: '~/.local/share/nomic.ai/GPT4All',
      runtimeName: 'GPT4All',
      suggestedBaseUrl: 'http://127.0.0.1:4891/v1',
    },
    ...(localAppData
      ? [
          {
            dir: path.join(localAppData, 'nomic.ai', 'GPT4All'),
            label: '%LOCALAPPDATA%/nomic.ai/GPT4All',
            runtimeName: 'GPT4All',
            suggestedBaseUrl: 'http://127.0.0.1:4891/v1',
          },
        ]
      : []),
    {
      dir: path.join(home, 'models'),
      label: '~/models',
      runtimeName: 'Local GGUF',
      suggestedBaseUrl: 'http://127.0.0.1:8080/v1',
    },
    {
      dir: path.join(home, 'llama.cpp', 'models'),
      label: '~/llama.cpp/models',
      runtimeName: 'llama.cpp',
      suggestedBaseUrl: 'http://127.0.0.1:8080/v1',
    },
    {
      dir: path.join(home, '.cache', 'llama.cpp'),
      label: '~/.cache/llama.cpp',
      runtimeName: 'llama.cpp',
      suggestedBaseUrl: 'http://127.0.0.1:8080/v1',
    },
    {
      dir: path.join(home, '.local', 'share', 'llama.cpp'),
      label: '~/.local/share/llama.cpp',
      runtimeName: 'llama.cpp',
      suggestedBaseUrl: 'http://127.0.0.1:8080/v1',
    },
    {
      dir: path.join(home, '.config', 'Msty', 'models'),
      label: '~/.config/Msty/models',
      runtimeName: 'Msty',
      suggestedBaseUrl: 'http://127.0.0.1:10000/v1',
    },
  ];

  return dedupePaths(candidates);
}

function getCandidateHfHubDirs(overrideDirs?: string[]): Array<{ dir: string; label: string }> {
  if (overrideDirs && overrideDirs.length > 0) {
    return overrideDirs.map((d, idx) => ({ dir: path.resolve(d), label: `HF_HOME (${idx + 1})` }));
  }
  const home = os.homedir();
  const hfHome = process.env.HF_HOME?.trim();
  const raw: Array<{ dir: string; label: string }> = [];
  if (hfHome) {
    raw.push({ dir: path.join(hfHome, 'hub'), label: '$HF_HOME/hub' });
    raw.push({ dir: hfHome, label: '$HF_HOME' });
  }
  raw.push({ dir: path.join(home, '.cache', 'huggingface', 'hub'), label: '~/.cache/huggingface/hub' });

  const seen = new Set<string>();
  const out: Array<{ dir: string; label: string }> = [];
  for (const r of raw) {
    const resolved = path.resolve(r.dir);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    out.push({ dir: resolved, label: r.label });
  }
  return out;
}

function normalizeShardBaseName(fileName: string): {
  baseId: string;
  isSecondaryShard: boolean;
} {
  // Match multi-part shards like foo-00001-of-00004.gguf or bar.safetensors-00002-of-00005
  const ggufShard = fileName.match(/^(.+?)-(\d{4,5})-of-(\d{4,5})\.(gguf|ggml|safetensors)$/i);
  if (ggufShard) {
    const partNum = Number.parseInt(ggufShard[2], 10);
    return {
      baseId: ggufShard[1],
      isSecondaryShard: partNum > 1,
    };
  }
  return {
    baseId: fileName.replace(/\.(gguf|ggml|bin|safetensors)$/i, ''),
    isSecondaryShard: false,
  };
}

function isIgnoredProjectorOrPartial(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.part') || lower.endsWith('.tmp') || lower.endsWith('.download')) {
    return true;
  }
  if (/^mmproj[-_.]/i.test(lower) || /[-_.]mmproj/i.test(lower)) {
    return true;
  }
  if (/^vocab[-_.]/i.test(lower) || lower === 'tokenizer.bin') {
    return true;
  }
  return false;
}

export function discoverLocalDiskModelFiles(options?: {
  extraModelDirs?: string[];
  hfHubDirs?: string[];
}): {
  models: DiscoveredDiskModel[];
  scannedLocations: string[];
} {
  const models: DiscoveredDiskModel[] = [];
  const scannedLocations: string[] = [];
  const seenKeys = new Set<string>();

  // 1. Scan GGUF / LM Studio / Jan / GPT4All / llama.cpp directories
  const modelDirs = getCandidateModelDirs(options?.extraModelDirs);
  for (const root of modelDirs) {
    const rootStat = safeLstat(root.dir);
    if (!rootStat || rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
      continue;
    }

    scannedLocations.push(root.label);
    const rootResolved = path.resolve(root.dir);
    let visited = 0;

    // Group shard sizes per directory + baseId
    const shardTotals = new Map<
      string,
      { id: string; displayName: string; totalBytes: number; format: DiscoveredDiskModel['format'] }
    >();

    const walk = (currentDir: string, depth: number) => {
      if (depth > MAX_SCAN_DEPTH || visited >= MAX_ENTRIES_PER_ROOT) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(currentDir, { withFileTypes: true });
      } catch {
        return;
      }

      for (const entry of entries) {
        if (visited >= MAX_ENTRIES_PER_ROOT) break;
        visited++;

        const fullPath = path.join(currentDir, entry.name);
        if (!isContainedWithin(rootResolved, fullPath)) continue;
        const st = safeLstat(fullPath);
        if (!st || st.isSymbolicLink()) continue;

        if (st.isDirectory()) {
          if (entry.name.startsWith('.')) continue;
          walk(fullPath, depth + 1);
          continue;
        }

        if (!st.isFile() || entry.name.startsWith('.')) continue;
        if (isIgnoredProjectorOrPartial(entry.name)) continue;

        const lower = entry.name.toLowerCase();
        const isGguf = lower.endsWith('.gguf') || lower.endsWith('.ggml');
        const isGpt4AllBin = root.runtimeName === 'GPT4All' && lower.endsWith('.bin');
        if (!isGguf && !isGpt4AllBin) continue;

        const { baseId } = normalizeShardBaseName(entry.name);
        const relDir = path.relative(rootResolved, currentDir);
        const scopedId =
          relDir && relDir !== '.'
            ? `${relDir.split(path.sep).slice(-1)[0]}/${baseId}`
            : baseId;
        const groupKey = `${currentDir}::${baseId.toLowerCase()}`;

        const existing = shardTotals.get(groupKey);
        if (existing) {
          existing.totalBytes += st.size;
        } else {
          shardTotals.set(groupKey, {
            id: baseId,
            displayName: `${baseId} (${root.runtimeName} · Disk)`,
            totalBytes: st.size,
            format: isGpt4AllBin ? 'gpt4all' : 'gguf',
          });
          // Store scopedId hint on secondary check if baseId clashes across publishers
          if (scopedId && baseId.length < 6) {
            shardTotals.get(groupKey)!.id = scopedId;
          }
        }
      }
    };

    walk(rootResolved, 0);

    for (const item of shardTotals.values()) {
      const dedupeKey = `${root.runtimeName}::${item.id.toLowerCase()}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      const sizeLabel = formatModelBytes(item.totalBytes);
      models.push({
        id: item.id,
        displayName: item.displayName,
        runtimeName: `${root.runtimeName} (Disk)`,
        format: item.format,
        sizeBytes: item.totalBytes > 0 ? item.totalBytes : undefined,
        suggestedBaseUrl: root.suggestedBaseUrl,
        notes: sizeLabel
          ? `${root.runtimeName} on disk · ${sizeLabel}`
          : `${root.runtimeName} on disk`,
        locationLabel: root.label,
      });
    }
  }

  // 2. Scan HuggingFace Hub Cache (`models--org--repo`)
  const hfDirs = getCandidateHfHubDirs(options?.hfHubDirs);
  for (const hfRoot of hfDirs) {
    const hfStat = safeLstat(hfRoot.dir);
    if (!hfStat || hfStat.isSymbolicLink() || !hfStat.isDirectory()) {
      continue;
    }

    const hfResolved = path.resolve(hfRoot.dir);
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(hfResolved, { withFileTypes: true });
    } catch {
      continue;
    }

    const hfModels = entries.filter((e) => e.name.startsWith('models--'));
    if (hfModels.length > 0) {
      scannedLocations.push(hfRoot.label);
    }

    for (const entry of hfModels.slice(0, 120)) {
      const modelDir = path.join(hfResolved, entry.name);
      if (!isContainedWithin(hfResolved, modelDir)) continue;
      const st = safeLstat(modelDir);
      if (!st || st.isSymbolicLink() || !st.isDirectory()) continue;

      const repoParts = entry.name.slice('models--'.length).split('--');
      if (repoParts.length < 2) continue;
      const modelId = `${repoParts[0]}/${repoParts.slice(1).join('--')}`;

      // Check snapshots folder for real model weights or config.json (skip incomplete empty dirs)
      const snapshotsDir = path.join(modelDir, 'snapshots');
      const snapStat = safeLstat(snapshotsDir);
      let hasWeights = false;
      let detectedGgufFiles: Array<{ name: string; size: number }> = [];
      let totalWeightBytes = 0;

      if (snapStat && !snapStat.isSymbolicLink() && snapStat.isDirectory()) {
        try {
          const revisions = fs.readdirSync(snapshotsDir, { withFileTypes: true });
          for (const rev of revisions.slice(0, 3)) {
            const revPath = path.join(snapshotsDir, rev.name);
            if (!isContainedWithin(hfResolved, revPath)) continue;
            const revStat = safeLstat(revPath);
            if (!revStat || revStat.isSymbolicLink() || !revStat.isDirectory()) continue;

            const files = fs.readdirSync(revPath, { withFileTypes: true });
            for (const f of files.slice(0, 80)) {
              const fPath = path.join(revPath, f.name);
              if (!isContainedWithin(hfResolved, fPath)) continue;
              const fStat = safeLstat(fPath);
              // Note: HF cache snapshots often contain relative symlinks into ../blobs/<sha>
              // We check fStat without traversing outside modelDir!
              let actualSize = 0;
              if (fStat && fStat.isFile()) {
                actualSize = fStat.size;
              } else if (fStat && fStat.isSymbolicLink()) {
                try {
                  const linkTarget = fs.readlinkSync(fPath);
                  const resolvedTarget = path.resolve(revPath, linkTarget);
                  if (isContainedWithin(path.resolve(modelDir), resolvedTarget)) {
                    const targetStat = safeLstat(resolvedTarget);
                    if (targetStat && targetStat.isFile() && !targetStat.isSymbolicLink()) {
                      actualSize = targetStat.size;
                    }
                  }
                } catch {
                  // Ignore broken symlink
                }
              }

              const lower = f.name.toLowerCase();
              if (lower.endsWith('.gguf') && !isIgnoredProjectorOrPartial(f.name)) {
                hasWeights = true;
                detectedGgufFiles.push({ name: f.name, size: actualSize });
                totalWeightBytes += actualSize;
              } else if (
                lower.endsWith('.safetensors') ||
                lower === 'pytorch_model.bin' ||
                lower === 'model.safetensors.index.json'
              ) {
                hasWeights = true;
                totalWeightBytes += actualSize;
              } else if (lower === 'config.json') {
                hasWeights = true;
              }
            }
          }
        } catch {
          // Ignore unreadable snapshot dir
        }
      }

      if (!hasWeights) continue;

      if (detectedGgufFiles.length > 0) {
        // Expose distinct GGUF quant files or grouped repo
        const dedupeKey = `huggingface::${modelId.toLowerCase()}`;
        if (seenKeys.has(dedupeKey)) continue;
        seenKeys.add(dedupeKey);
        const sizeLabel = formatModelBytes(totalWeightBytes);
        models.push({
          id: modelId,
          displayName: `${modelId} (HF Cache · GGUF)`,
          runtimeName: 'HuggingFace Cache',
          format: 'huggingface',
          sizeBytes: totalWeightBytes > 0 ? totalWeightBytes : undefined,
          suggestedBaseUrl: 'http://127.0.0.1:1234/v1',
          notes: sizeLabel ? `HF Cache · ${sizeLabel}` : 'HuggingFace Cache',
          locationLabel: hfRoot.label,
        });
      } else {
        const dedupeKey = `huggingface::${modelId.toLowerCase()}`;
        if (seenKeys.has(dedupeKey)) continue;
        seenKeys.add(dedupeKey);
        const sizeLabel = formatModelBytes(totalWeightBytes);
        models.push({
          id: modelId,
          displayName: `${modelId} (HF Cache)`,
          runtimeName: 'HuggingFace Cache',
          format: 'huggingface',
          sizeBytes: totalWeightBytes > 0 ? totalWeightBytes : undefined,
          suggestedBaseUrl: 'http://127.0.0.1:8000/v1',
          notes: sizeLabel ? `HF Cache · ${sizeLabel}` : 'HuggingFace Cache',
          locationLabel: hfRoot.label,
        });
      }
    }
  }

  return { models, scannedLocations };
}

async function probeOpenAiRuntime(
  candidate: ProbeRuntimeCandidate,
  apiKey?: string
): Promise<DiscoveredRunningRuntime | null> {
  const safeCheck = isSafeEndpointUrl(candidate.baseUrl);
  if (!safeCheck.ok || !safeCheck.normalized) return null;

  const baseUrl = safeCheck.normalized;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);

  try {
    const headers: Record<string, string> = {};
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const res = await fetch(`${baseUrl}/models`, {
      headers,
      signal: controller.signal,
    });
    if (!res.ok) return null;

    const json = (await res.json()) as {
      data?: Array<{ id?: string; owned_by?: string }>;
      models?: Array<{ id?: string; name?: string }>;
    };

    const rawModels: Array<{ id: string }> = [];
    if (Array.isArray(json.data)) {
      for (const m of json.data) {
        if (typeof m?.id === 'string' && m.id.trim()) {
          rawModels.push({ id: m.id.trim() });
        }
      }
    } else if (Array.isArray(json.models)) {
      for (const m of json.models) {
        const id = typeof m?.id === 'string' ? m.id.trim() : typeof m?.name === 'string' ? m.name.trim() : '';
        if (id) rawModels.push({ id });
      }
    }

    if (rawModels.length === 0) return null;

    const dedupedModels: DiscoveredRunningRuntime['models'] = [];
    const seen = new Set<string>();
    for (const m of rawModels.slice(0, 24)) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      dedupedModels.push({
        id: m.id,
        label: `${m.id} (${candidate.name})`,
        notes: `Running · ${candidate.name}`,
      });
    }

    return {
      name: candidate.name,
      baseUrl,
      models: dedupedModels,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function discoverAllLocalModels(
  options: LocalModelDiscoveryOptions = {}
): Promise<LocalModelDiscoveryResult> {
  const probeList: ProbeRuntimeCandidate[] = [];
  const seenProbeUrls = new Set<string>();

  const pushCandidate = (candidate: ProbeRuntimeCandidate) => {
    const safeCheck = isSafeEndpointUrl(candidate.baseUrl);
    if (!safeCheck.ok || !safeCheck.normalized) return;
    const key = canonicalProbeKey(safeCheck.normalized);
    if (seenProbeUrls.has(key)) return;
    seenProbeUrls.add(key);
    probeList.push({ name: candidate.name, baseUrl: safeCheck.normalized });
  };

  if (options.customBaseUrl) {
    pushCandidate({
      name: 'Configured Endpoint',
      baseUrl: options.customBaseUrl,
    });
  }

  if (options.extraRuntimeEndpoints) {
    for (const extra of options.extraRuntimeEndpoints) {
      pushCandidate(extra);
    }
  }

  if (!options.skipDefaultProbes) {
    for (const def of DEFAULT_LOCAL_RUNTIMES) {
      pushCandidate(def);
    }
  }

  const [runtimeResults, ollamaDisk, otherDisk] = await Promise.all([
    Promise.all(probeList.map((c) => probeOpenAiRuntime(c, options.customApiKey))),
    Promise.resolve(discoverOllamaDiskModels(options.ollamaModelDirs)),
    Promise.resolve(
      discoverLocalDiskModelFiles({
        extraModelDirs: options.extraModelDirs,
        hfHubDirs: options.hfHubDirs,
      })
    ),
  ]);

  const runningRuntimes = runtimeResults.filter(
    (r): r is DiscoveredRunningRuntime => r !== null
  );

  const scannedLocations = Array.from(
    new Set([
      ...runningRuntimes.map((r) => `${r.name} (${r.baseUrl})`),
      ...ollamaDisk.scannedLocations,
      ...otherDisk.scannedLocations,
    ])
  );

  return {
    runningRuntimes,
    ollamaDiskModels: ollamaDisk.models,
    otherDiskModels: otherDisk.models,
    scannedLocations,
  };
}
