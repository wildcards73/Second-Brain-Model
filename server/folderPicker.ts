import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

export interface NativeFolderPickResult {
  available: boolean;
  cancelled: boolean;
  path?: string;
  reason?: string;
}

export interface DirectoryEntryInfo {
  name: string;
  fullPath: string;
}

export interface BrowseDirectoriesResult {
  currentDir: string;
  parentDir: string | null;
  roots: Array<{ label: string; fullPath: string }>;
  directories: DirectoryEntryInfo[];
}

function execFilePromise(
  command: string,
  args: string[],
  env?: NodeJS.ProcessEnv,
  timeoutMs = 120000
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        env: env ? { ...process.env, ...env } : process.env,
        timeout: timeoutMs,
        windowsHide: false,
        maxBuffer: 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (error) {
          const errWithCode = error as NodeJS.ErrnoException & { code?: string | number };
          if (errWithCode.code === 'ENOENT') {
            reject(errWithCode);
            return;
          }
          // Non-zero exit from cancel buttons (e.g. zenity/osascript returns 1 on cancel)
          resolve({
            stdout: String(stdout ?? ''),
            stderr: String(stderr ?? ''),
            exitCode: typeof errWithCode.code === 'number' ? errWithCode.code : 1,
          });
          return;
        }
        resolve({
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? ''),
          exitCode: 0,
        });
      }
    );
  });
}

function resolveDefaultStartDir(initialDir?: string): string {
  if (initialDir && initialDir.trim()) {
    const resolved = path.resolve(initialDir.trim());
    if (fs.existsSync(resolved)) {
      try {
        if (fs.statSync(resolved).isDirectory()) return resolved;
      } catch {
        // fallback below
      }
    }
  }
  const home = os.homedir();
  const docs = path.join(home, 'Documents');
  if (fs.existsSync(docs)) return docs;
  return home;
}

export async function pickFolderWithOsDialog(options: {
  mode: 'open' | 'create';
  initialDir?: string;
}): Promise<NativeFolderPickResult> {
  const startDir = resolveDefaultStartDir(options.initialDir);
  const mode = options.mode === 'create' ? 'create' : 'open';

  if (process.platform === 'win32') {
    const psScript = [
      '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
      'Add-Type -AssemblyName System.Windows.Forms',
      '[System.Windows.Forms.Application]::EnableVisualStyles()',
      '$owner = New-Object System.Windows.Forms.Form',
      '$owner.TopMost = $true',
      "$owner.FormBorderStyle = 'None'",
      '$owner.Opacity = 0',
      '$owner.ShowInTaskbar = $false',
      "$owner.StartPosition = 'Manual'",
      '$owner.Location = New-Object System.Drawing.Point(-32000, -32000)',
      '$owner.Size = New-Object System.Drawing.Size(1, 1)',
      '$dialog = New-Object System.Windows.Forms.FolderBrowserDialog',
      '$dialog.ShowNewFolderButton = $true',
      '$dialog.UseDescriptionForTitle = $true',
      "if ($env:SB_PICK_MODE -eq 'create') {",
      "  $dialog.Description = 'Choose or create a folder for your Starter Vault (Inbox, Projects, Reference, Sources)'",
      '} else {',
      "  $dialog.Description = 'Choose an existing folder for your Second Brain Markdown Vault'",
      '}',
      'if ($env:SB_INITIAL_DIR -and (Test-Path -LiteralPath $env:SB_INITIAL_DIR)) {',
      '  $dialog.SelectedPath = $env:SB_INITIAL_DIR',
      '}',
      '$res = $dialog.ShowDialog($owner)',
      'if ($res -eq [System.Windows.Forms.DialogResult]::OK -and $dialog.SelectedPath) {',
      '  Write-Output $dialog.SelectedPath',
      '}',
      '$dialog.Dispose()',
      '$owner.Dispose()',
    ].join('; ');

    try {
      const out = await execFilePromise('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-STA',
        '-Command',
        psScript,
      ], {
        SB_PICK_MODE: mode,
        SB_INITIAL_DIR: startDir,
      });
      const picked = out.stdout.trim().split(/\r?\n/).pop()?.trim() || '';
      if (!picked) {
        return { available: true, cancelled: true };
      }
      return { available: true, cancelled: false, path: path.resolve(picked) };
    } catch (err) {
      return {
        available: false,
        cancelled: false,
        reason: err instanceof Error ? err.message : 'Windows Explorer dialog unavailable.',
      };
    }
  }

  if (process.platform === 'darwin') {
    const prompt =
      mode === 'create'
        ? 'Choose or create a folder for your Starter Vault'
        : 'Choose an existing folder for your Second Brain Markdown Vault';
    const script = `POSIX path of (choose folder with prompt "${prompt}" default location (POSIX file "${startDir.replace(/"/g, '\\"')}"))`;
    try {
      const out = await execFilePromise('osascript', ['-e', script]);
      const picked = out.stdout.trim();
      if (out.exitCode !== 0 || !picked) {
        return { available: true, cancelled: true };
      }
      return { available: true, cancelled: false, path: path.resolve(picked) };
    } catch (err) {
      return {
        available: false,
        cancelled: false,
        reason: err instanceof Error ? err.message : 'macOS Finder dialog unavailable.',
      };
    }
  }

  // Linux / Unix desktop
  if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    return {
      available: false,
      cancelled: false,
      reason: 'Headless environment detected — using built-in folder browser.',
    };
  }

  const title =
    mode === 'create'
      ? 'Choose or Create Starter Vault Folder'
      : 'Choose Existing Vault Folder';
  try {
    const out = await execFilePromise('zenity', [
      '--file-selection',
      '--directory',
      `--title=${title}`,
      `--filename=${startDir.endsWith('/') ? startDir : `${startDir}/`}`,
    ]);
    const picked = out.stdout.trim();
    if (out.exitCode !== 0 || !picked) {
      return { available: true, cancelled: true };
    }
    return { available: true, cancelled: false, path: path.resolve(picked) };
  } catch {
    try {
      const out = await execFilePromise('kdialog', ['--getexistingdirectory', startDir]);
      const picked = out.stdout.trim();
      if (out.exitCode !== 0 || !picked) {
        return { available: true, cancelled: true };
      }
      return { available: true, cancelled: false, path: path.resolve(picked) };
    } catch {
      return {
        available: false,
        cancelled: false,
        reason: 'Desktop folder picker (zenity/kdialog) unavailable — using built-in folder browser.',
      };
    }
  }
}

export function listDirectoriesForBrowser(options: {
  requestedDir?: string;
  currentVaultPath?: string;
}): BrowseDirectoriesResult {
  const targetDir = resolveDefaultStartDir(options.requestedDir);
  const resolved = path.resolve(targetDir);
  const parent = path.dirname(resolved);
  const parentDir = parent !== resolved ? parent : null;

  const directories: DirectoryEntryInfo[] = [];
  try {
    const entries = fs.readdirSync(resolved, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith('.')) continue;
      if (entry.name === 'node_modules' || entry.name === '$RECYCLE.BIN' || entry.name === 'System Volume Information') {
        continue;
      }
      directories.push({
        name: entry.name,
        fullPath: path.join(resolved, entry.name),
      });
    }
  } catch {
    // Gracefully return empty list if directory cannot be read
  }

  directories.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

  const home = os.homedir();
  const candidates: Array<{ label: string; fullPath: string }> = [
    { label: 'Home', fullPath: home },
    { label: 'Desktop', fullPath: path.join(home, 'Desktop') },
    { label: 'Documents', fullPath: path.join(home, 'Documents') },
    { label: 'Workspace', fullPath: process.cwd() },
  ];

  if (options.currentVaultPath) {
    candidates.push({ label: 'Active Vault', fullPath: options.currentVaultPath });
  }

  if (process.platform === 'win32') {
    for (const letter of ['C', 'D', 'E', 'F']) {
      const driveRoot = `${letter}:\\`;
      if (fs.existsSync(driveRoot)) {
        candidates.push({ label: `${letter}:`, fullPath: driveRoot });
      }
    }
  }

  const seenRoots = new Set<string>();
  const roots = candidates.filter((c) => {
    const norm = path.resolve(c.fullPath);
    if (seenRoots.has(norm) || !fs.existsSync(norm)) return false;
    seenRoots.add(norm);
    return true;
  });

  return {
    currentDir: resolved,
    parentDir,
    roots,
    directories,
  };
}

export function createSubdirectoryInBrowser(parentDir: string, folderName: string): string {
  const cleanName = String(folderName ?? '').trim();
  if (!cleanName) {
    throw new Error('Folder name is required.');
  }
  if (
    cleanName === '.' ||
    cleanName === '..' ||
    cleanName.includes('/') ||
    cleanName.includes('\\') ||
    /[<>:"|?*\x00-\x1f]/.test(cleanName)
  ) {
    throw new Error('Folder name contains invalid path characters.');
  }

  const resolvedParent = path.resolve(String(parentDir ?? '').trim());
  if (!fs.existsSync(resolvedParent) || !fs.statSync(resolvedParent).isDirectory()) {
    throw new Error('Parent folder does not exist.');
  }

  const nextPath = path.join(resolvedParent, cleanName);
  const rel = path.relative(resolvedParent, nextPath);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('Invalid folder path.');
  }

  if (!fs.existsSync(nextPath)) {
    fs.mkdirSync(nextPath, { recursive: false });
  }
  return nextPath;
}
