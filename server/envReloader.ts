import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';

export const MANAGEABLE_ENV_KEYS = [
  'GEMINI_API_KEY',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'CUSTOM_AI_API_KEY',
  'HERMES_API_KEY',
  'HERMES_API_BASE_URL',
  'HERMES_REQUEST_TIMEOUT_MS',
  'YOUTUBE_API_KEY',
  'OLLAMA_BASE_URL',
  'CUSTOM_AI_BASE_URL',
  'CUSTOM_AI_MODEL',
] as const;

export type ManageableEnvKey = (typeof MANAGEABLE_ENV_KEYS)[number];

export type ApiKeyProviderId = 'gemini' | 'openai' | 'anthropic' | 'hermes';

export const API_KEY_PROVIDER_MAP: Record<ApiKeyProviderId, ManageableEnvKey> = {
  gemini: 'GEMINI_API_KEY',
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  hermes: 'HERMES_API_KEY',
};

export interface ProviderKeyStatusEntry {
  providerId: ApiKeyProviderId;
  envVar: ManageableEnvKey;
  configured: boolean;
  maskedHint: string | null;
}

const lastMtimeByPath = new Map<string, number>();
const loadedKeysByPath = new Map<string, Set<string>>();

export function maskSecretHint(value: string | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed || trimmed === 'MY_GEMINI_API_KEY') {
    return null;
  }
  if (trimmed.length >= 8) {
    return `••••${trimmed.slice(-4)}`;
  }
  return '••••';
}

export function getProviderKeyStatuses(): Record<ApiKeyProviderId, ProviderKeyStatusEntry> {
  return {
    gemini: {
      providerId: 'gemini',
      envVar: 'GEMINI_API_KEY',
      configured: Boolean(maskSecretHint(process.env.GEMINI_API_KEY)),
      maskedHint: maskSecretHint(process.env.GEMINI_API_KEY),
    },
    openai: {
      providerId: 'openai',
      envVar: 'OPENAI_API_KEY',
      configured: Boolean(maskSecretHint(process.env.OPENAI_API_KEY)),
      maskedHint: maskSecretHint(process.env.OPENAI_API_KEY),
    },
    anthropic: {
      providerId: 'anthropic',
      envVar: 'ANTHROPIC_API_KEY',
      configured: Boolean(maskSecretHint(process.env.ANTHROPIC_API_KEY)),
      maskedHint: maskSecretHint(process.env.ANTHROPIC_API_KEY),
    },
    hermes: {
      providerId: 'hermes',
      envVar: 'HERMES_API_KEY',
      configured: Boolean(maskSecretHint(process.env.HERMES_API_KEY)),
      maskedHint: maskSecretHint(process.env.HERMES_API_KEY),
    },
  };
}

/**
 * Safely hot-reloads allowlisted local `.env` variables when the `.env` file on disk
 * changes while the server is already running (e.g. via configure-keys.bat / configure-keys.ps1).
 * Never overwrites or deletes pre-existing platform environment variables unless previously loaded from this `.env`.
 */
export function reloadLocalEnvIfChanged(envFilePath?: string): boolean {
  const targetPath = path.resolve(envFilePath || path.join(process.cwd(), '.env'));
  if (!fs.existsSync(targetPath)) {
    const prevLoaded = loadedKeysByPath.get(targetPath);
    if (prevLoaded && prevLoaded.size > 0) {
      for (const k of prevLoaded) {
        delete process.env[k];
      }
      prevLoaded.clear();
      lastMtimeByPath.delete(targetPath);
      return true;
    }
    return false;
  }

  let stat: fs.Stats;
  try {
    stat = fs.statSync(targetPath);
  } catch {
    return false;
  }

  const prevMtime = lastMtimeByPath.get(targetPath);
  if (prevMtime !== undefined && stat.mtimeMs === prevMtime) {
    return false;
  }

  const raw = fs.readFileSync(targetPath, 'utf8');
  const parsed = dotenv.parse(raw);
  const managedSet = new Set<string>(MANAGEABLE_ENV_KEYS);
  const prevLoaded = loadedKeysByPath.get(targetPath) ?? new Set<string>();
  const nextLoaded = new Set<string>();

  for (const key of managedSet) {
    const val = parsed[key]?.trim();
    if (val) {
      process.env[key] = val;
      nextLoaded.add(key);
    } else if (prevLoaded.has(key)) {
      delete process.env[key];
    }
  }

  loadedKeysByPath.set(targetPath, nextLoaded);
  lastMtimeByPath.set(targetPath, stat.mtimeMs);
  return true;
}

export function updateEnvFileText(
  existingContent: string,
  updates: Record<string, string | null>
): string {
  const lines = existingContent ? existingContent.split(/\r?\n/) : [];
  const handled = new Set<string>();

  const nextLines = lines.map((line) => {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    if (!match) return line;
    const key = match[1];
    if (!(key in updates)) return line;
    handled.add(key);
    const val = updates[key];
    return `${key}=${val === null ? '' : val}`;
  });

  for (const [key, val] of Object.entries(updates)) {
    if (handled.has(key)) continue;
    nextLines.push(`${key}=${val === null ? '' : val}`);
  }

  return `${nextLines.join('\n').replace(/\n+$/, '')}\n`;
}

export function persistLocalEnvKeys(
  updates: Partial<Record<ManageableEnvKey, string | null>>,
  envFilePath?: string
): void {
  const managedSet = new Set<string>(MANAGEABLE_ENV_KEYS);
  const sanitizedUpdates: Record<string, string | null> = {};

  for (const [key, rawValue] of Object.entries(updates)) {
    if (!managedSet.has(key)) {
      throw new Error(`Unsupported environment variable "${key}".`);
    }
    if (rawValue === null) {
      sanitizedUpdates[key] = null;
      continue;
    }
    if (typeof rawValue !== 'string') {
      throw new Error(`Invalid credential format for ${key}.`);
    }
    if (/[\r\n\0]/.test(rawValue)) {
      throw new Error(`Credential for ${key} contains invalid control characters.`);
    }
    const trimmed = rawValue.trim();
    sanitizedUpdates[key] = trimmed.length > 0 ? trimmed : null;
  }

  const targetPath = path.resolve(envFilePath || path.join(process.cwd(), '.env'));
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const existing = fs.existsSync(targetPath) ? fs.readFileSync(targetPath, 'utf8') : '';
  const nextContent = updateEnvFileText(existing, sanitizedUpdates);

  fs.writeFileSync(targetPath, nextContent, { encoding: 'utf8', mode: 0o600 });
  try {
    fs.chmodSync(targetPath, 0o600);
  } catch {
    // Windows filesystems ignore POSIX chmod silently
  }

  const prevLoaded = loadedKeysByPath.get(targetPath) ?? new Set<string>();
  for (const [key, val] of Object.entries(sanitizedUpdates)) {
    if (val) {
      process.env[key] = val;
      prevLoaded.add(key);
    } else {
      delete process.env[key];
      prevLoaded.delete(key);
    }
  }
  loadedKeysByPath.set(targetPath, prevLoaded);
  try {
    lastMtimeByPath.set(targetPath, fs.statSync(targetPath).mtimeMs);
  } catch {
    // Ignore stat error
  }
}
