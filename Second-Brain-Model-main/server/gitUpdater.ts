import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';

export interface GitCommitSummary {
  hash: string;
  shortHash: string;
  subject: string;
  committedAt?: string;
}

export interface GitUpdateStatus {
  gitAvailable: boolean;
  gitBinaryPath?: string;
  gitVersion?: string;
  updateMode: 'git' | 'github-archive';
  isGitRepo: boolean;
  isConnected: boolean;
  projectRoot: string;
  remoteName: string;
  remoteUrl?: string;
  branch?: string;
  currentCommit?: GitCommitSummary;
  dirtyFilesCount: number;
  dirtyFiles: string[];
  aheadCount: number;
  behindCount: number;
  distBuilt: boolean;
  envProtected: boolean;
  dataDirProtected: boolean;
  canAutoRestart: boolean;
}

export interface GitCheckUpdatesResult {
  status: GitUpdateStatus;
  upToDate: boolean;
  aheadCount: number;
  behindCount: number;
  incomingCommits: Array<{ hash: string; subject: string }>;
  changedFiles: string[];
}

export interface GitPullUpdatesResult {
  status: GitUpdateStatus;
  previousCommit?: string;
  currentCommit?: string;
  pulledCommits: Array<{ hash: string; subject: string }>;
  changedFiles: string[];
  stashed: boolean;
  ranInstall: boolean;
  ranBuild: boolean;
  restartRecommended: boolean;
  reloadRecommended: boolean;
}

interface ArchiveUpdaterState {
  repoUrl: string;
  owner: string;
  repo: string;
  branch: string;
  lastCommitSha?: string;
  lastCommitSubject?: string;
  lastCommitAt?: string;
  updatedAt: string;
}

const REMOTE_NAME_RE = /^[A-Za-z0-9._-]{1,40}$/;
const BRANCH_NAME_RE = /^[A-Za-z0-9._/-]{1,80}$/;
const GITHUB_SEGMENT_RE = /^[A-Za-z0-9_.-]{1,100}$/;
const UPDATER_STATE_FILE = '.second-brain-updater.json';
const MAX_ARCHIVE_BYTES = 80 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 6000;

export function validateGitRemoteName(raw: string): string {
  const clean = String(raw || 'origin').trim();
  if (!REMOTE_NAME_RE.test(clean) || clean.startsWith('-')) {
    throw new Error(`Invalid git remote name: "${clean}"`);
  }
  return clean;
}

export function validateGitBranchName(raw: string): string {
  const clean = String(raw || 'main').trim();
  if (
    !BRANCH_NAME_RE.test(clean) ||
    clean.startsWith('-') ||
    clean.startsWith('/') ||
    clean.endsWith('/') ||
    clean.endsWith('.lock') ||
    clean.includes('..') ||
    clean.includes('//') ||
    clean.includes('@{')
  ) {
    throw new Error(`Invalid git branch name: "${clean}"`);
  }
  return clean;
}

export function validateGitHubRepoUrl(
  rawUrl: string,
  options?: { allowLocalDirForTest?: boolean }
): { normalizedUrl: string; owner: string; repo: string } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || trimmed.startsWith('-')) {
    throw new Error('A valid HTTPS GitHub repository URL is required.');
  }

  if (options?.allowLocalDirForTest && fs.existsSync(trimmed)) {
    const resolved = path.resolve(trimmed);
    return {
      normalizedUrl: resolved,
      owner: 'local',
      repo: path.basename(resolved),
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid GitHub repository URL. Example: https://github.com/owner/repo');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS GitHub repository URLs (https://github.com/...) are permitted.');
  }
  if (parsed.hostname.toLowerCase() !== 'github.com') {
    throw new Error('Repository host must be github.com.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Do not embed credentials or tokens in the repository URL.');
  }
  if (parsed.search || parsed.hash) {
    throw new Error('Repository URL must not include query parameters or fragments.');
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '').replace(/\.git$/i, '');
  const parts = cleanPath.split('/').filter(Boolean);
  if (parts.length !== 2) {
    throw new Error('GitHub URL must be in the format https://github.com/<owner>/<repo>.');
  }
  const [owner, repo] = parts;
  if (!GITHUB_SEGMENT_RE.test(owner) || !GITHUB_SEGMENT_RE.test(repo) || owner === '..' || repo === '..') {
    throw new Error('Invalid GitHub owner or repository name.');
  }

  return {
    normalizedUrl: `https://github.com/${owner}/${repo}.git`,
    owner,
    repo,
  };
}

export function sanitizeRemoteUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  try {
    const parsed = new URL(trimmed);
    parsed.username = '';
    parsed.password = '';
    return parsed.toString();
  } catch {
    return trimmed.replace(/\/\/[^@/]+@/g, '//');
  }
}

function ensureLocalIgnoreEntries(projectRoot: string): void {
  const gitignorePath = path.join(projectRoot, '.gitignore');
  const required = [
    '.env*',
    '!.env.example',
    'node_modules/',
    'dist/',
    '.second-brain-data/',
    UPDATER_STATE_FILE,
  ];
  let existing = '';
  if (fs.existsSync(gitignorePath)) {
    existing = fs.readFileSync(gitignorePath, 'utf8');
  }
  const existingLines = new Set(existing.split(/\r?\n/).map((l) => l.trim()));
  const missing = required.filter((line) => !existingLines.has(line));
  if (missing.length > 0) {
    const prefix = existing && !existing.endsWith('\n') ? '\n' : '';
    fs.writeFileSync(gitignorePath, `${existing}${prefix}${missing.join('\n')}\n`, 'utf8');
  }
}

function resolveWindowsGitCandidates(): string[] {
  const candidates: string[] = ['git'];
  if (process.platform !== 'win32') return candidates;

  const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
  const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const localAppData = process.env.LOCALAPPDATA || '';
  const userProfile = process.env.USERPROFILE || '';

  const fixedPaths = [
    path.join(programFiles, 'Git', 'cmd', 'git.exe'),
    path.join(programFiles, 'Git', 'bin', 'git.exe'),
    path.join(programFilesX86, 'Git', 'cmd', 'git.exe'),
    localAppData ? path.join(localAppData, 'Programs', 'Git', 'cmd', 'git.exe') : '',
    userProfile ? path.join(userProfile, 'scoop', 'shims', 'git.exe') : '',
  ].filter(Boolean);

  for (const p of fixedPaths) {
    if (fs.existsSync(p)) candidates.push(p);
  }

  // Check GitHub Desktop bundled git if installed
  if (localAppData) {
    const ghDesktopRoot = path.join(localAppData, 'GitHubDesktop');
    if (fs.existsSync(ghDesktopRoot)) {
      try {
        for (const entry of fs.readdirSync(ghDesktopRoot)) {
          if (entry.startsWith('app-')) {
            const candidate = path.join(
              ghDesktopRoot,
              entry,
              'resources',
              'app',
              'git',
              'cmd',
              'git.exe'
            );
            if (fs.existsSync(candidate)) candidates.push(candidate);
          }
        }
      } catch {
        // ignore directory read failures
      }
    }
  }

  return Array.from(new Set(candidates));
}

function isProtectedLocalPath(relPosixPath: string): boolean {
  const clean = relPosixPath.replace(/^\/+/, '');
  if (!clean) return true;
  const parts = clean.split('/');
  const top = parts[0];
  if (
    top === '.git' ||
    top === '.second-brain-data' ||
    top === 'node_modules' ||
    top === 'dist' ||
    clean === UPDATER_STATE_FILE
  ) {
    return true;
  }
  if (clean.startsWith('.env') && clean !== '.env.example') {
    return true;
  }
  return false;
}

function isFrontendBuildRelevant(filePath: string): boolean {
  return (
    filePath.startsWith('src/') ||
    filePath.startsWith('public/') ||
    filePath === 'index.html' ||
    filePath === 'package.json' ||
    filePath === 'vite.config.ts' ||
    filePath === 'tsconfig.json'
  );
}

export class GitUpdaterService {
  private readonly projectRoot: string;
  private readonly allowLocalDirForTest: boolean;
  private readonly forceNoGitForTest: boolean;
  private readonly archiveApiBaseForTest?: string;
  private readonly archiveCodeloadBaseForTest?: string;

  constructor(options?: {
    projectRoot?: string;
    allowLocalDirForTest?: boolean;
    forceNoGitForTest?: boolean;
    archiveApiBaseForTest?: string;
    archiveCodeloadBaseForTest?: string;
  }) {
    this.projectRoot = path.resolve(options?.projectRoot || process.cwd());
    this.allowLocalDirForTest = Boolean(options?.allowLocalDirForTest);
    this.forceNoGitForTest = Boolean(options?.forceNoGitForTest);
    this.archiveApiBaseForTest = options?.archiveApiBaseForTest;
    this.archiveCodeloadBaseForTest = options?.archiveCodeloadBaseForTest;
  }

  private detectGitBinary(): { gitBinary: string; version: string } | null {
    if (this.forceNoGitForTest) return null;
    for (const candidate of resolveWindowsGitCandidates()) {
      try {
        const version = execFileSync(candidate, ['--version'], {
          cwd: this.projectRoot,
          encoding: 'utf8',
          timeout: 5000,
          stdio: ['ignore', 'pipe', 'pipe'],
        }).trim();
        if (version) {
          return { gitBinary: candidate, version };
        }
      } catch {
        // try next candidate
      }
    }
    return null;
  }

  private runGit(args: string[], timeoutMs = 20000): string {
    const detected = this.detectGitBinary();
    if (!detected) {
      throw new Error('Git CLI is not installed on this machine.');
    }
    return execFileSync(detected.gitBinary, args, {
      cwd: this.projectRoot,
      encoding: 'utf8',
      timeout: timeoutMs,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  }

  private runNpm(args: string[], timeoutMs = 120000): string {
    const nodeDir = path.dirname(process.execPath);
    const npmCliCandidates = [
      path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
      path.resolve(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    ];
    const npmCli = npmCliCandidates.find((p) => fs.existsSync(p));
    if (npmCli) {
      return execFileSync(process.execPath, [npmCli, ...args], {
        cwd: this.projectRoot,
        encoding: 'utf8',
        timeout: timeoutMs,
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
    }
    return execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, {
      cwd: this.projectRoot,
      encoding: 'utf8',
      timeout: timeoutMs,
      shell: process.platform === 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  }

  private hasHeadCommit(): boolean {
    try {
      this.runGit(['rev-parse', '--verify', 'HEAD'], 5000);
      return true;
    } catch {
      return false;
    }
  }

  private getUpdaterStatePath(): string {
    return path.join(this.projectRoot, UPDATER_STATE_FILE);
  }

  private readArchiveState(): ArchiveUpdaterState | null {
    const p = this.getUpdaterStatePath();
    if (!fs.existsSync(p)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as ArchiveUpdaterState;
      if (parsed && parsed.owner && parsed.repo && parsed.branch) {
        return parsed;
      }
    } catch {
      // ignore corrupted state file
    }
    return null;
  }

  private writeArchiveState(state: ArchiveUpdaterState): void {
    fs.writeFileSync(this.getUpdaterStatePath(), `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  }

  private getApiBase(): string {
    return this.archiveApiBaseForTest || 'https://api.github.com';
  }

  private getCodeloadBase(): string {
    return this.archiveCodeloadBaseForTest || 'https://codeload.github.com';
  }

  private async fetchGitHubJson<T>(url: string): Promise<T> {
    const res = await fetch(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'SecondBrainOS-Updater/1.0',
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      throw new Error(`GitHub returned HTTP ${res.status} while querying repository updates.`);
    }
    return (await res.json()) as T;
  }

  getStatus(remoteName = 'origin'): GitUpdateStatus {
    const safeRemote = validateGitRemoteName(remoteName);
    const distBuilt = fs.existsSync(path.join(this.projectRoot, 'dist', 'index.html'));
    const gitignorePath = path.join(this.projectRoot, '.gitignore');
    const gitignoreContent = fs.existsSync(gitignorePath)
      ? fs.readFileSync(gitignorePath, 'utf8')
      : '';
    const envProtected = gitignoreContent.includes('.env*');
    const dataDirProtected = gitignoreContent.includes('.second-brain-data');
    const canAutoRestart = process.env.SECOND_BRAIN_AUTO_RESTART === '1';

    const detectedGit = this.detectGitBinary();
    const archiveState = this.readArchiveState();

    if (!detectedGit) {
      const remoteUrl = archiveState?.repoUrl;
      const currentCommit: GitCommitSummary | undefined = archiveState?.lastCommitSha
        ? {
            hash: archiveState.lastCommitSha,
            shortHash: archiveState.lastCommitSha.slice(0, 7),
            subject: archiveState.lastCommitSubject || 'Synced via GitHub HTTPS archive',
            committedAt: archiveState.lastCommitAt,
          }
        : undefined;

      return {
        gitAvailable: false,
        updateMode: 'github-archive',
        isGitRepo: false,
        isConnected: Boolean(remoteUrl),
        projectRoot: this.projectRoot,
        remoteName: safeRemote,
        remoteUrl,
        branch: archiveState?.branch || 'main',
        currentCommit,
        dirtyFilesCount: 0,
        dirtyFiles: [],
        aheadCount: 0,
        behindCount: 0,
        distBuilt,
        envProtected,
        dataDirProtected,
        canAutoRestart,
      };
    }

    const dotGitExists = fs.existsSync(path.join(this.projectRoot, '.git'));
    if (!dotGitExists) {
      const remoteUrl = archiveState?.repoUrl;
      return {
        gitAvailable: true,
        gitBinaryPath: detectedGit.gitBinary,
        gitVersion: detectedGit.version,
        updateMode: archiveState ? 'github-archive' : 'git',
        isGitRepo: false,
        isConnected: Boolean(remoteUrl),
        projectRoot: this.projectRoot,
        remoteName: safeRemote,
        remoteUrl,
        branch: archiveState?.branch,
        dirtyFilesCount: 0,
        dirtyFiles: [],
        aheadCount: 0,
        behindCount: 0,
        distBuilt,
        envProtected,
        dataDirProtected,
        canAutoRestart,
      };
    }

    let branch: string | undefined;
    try {
      branch = this.runGit(['symbolic-ref', '--short', 'HEAD'], 5000);
    } catch {
      try {
        branch = this.runGit(['rev-parse', '--abbrev-ref', 'HEAD'], 5000);
      } catch {
        branch = undefined;
      }
    }

    let currentCommit: GitCommitSummary | undefined;
    if (this.hasHeadCommit()) {
      try {
        const logLine = this.runGit(['log', '-1', '--format=%H|%h|%s|%cI'], 5000);
        const [hash, shortHash, subject, committedAt] = logLine.split('|');
        if (hash) {
          currentCommit = { hash, shortHash, subject, committedAt };
        }
      } catch {
        // ignore
      }
    }

    let remoteUrl: string | undefined;
    try {
      const rawRemote = this.runGit(['remote', 'get-url', safeRemote], 5000);
      if (rawRemote) remoteUrl = sanitizeRemoteUrl(rawRemote);
    } catch {
      remoteUrl = undefined;
    }

    let dirtyFiles: string[] = [];
    try {
      const porcelain = this.runGit(['status', '--porcelain'], 8000);
      if (porcelain) {
        dirtyFiles = porcelain
          .split(/\r?\n/)
          .map((line) => line.slice(3).trim())
          .filter(Boolean);
      }
    } catch {
      dirtyFiles = [];
    }

    let aheadCount = 0;
    let behindCount = 0;
    if (branch && this.hasHeadCommit()) {
      try {
        const counts = this.runGit(
          ['rev-list', '--left-right', '--count', `HEAD...${safeRemote}/${branch}`],
          5000
        );
        const [aheadStr, behindStr] = counts.split(/\s+/);
        aheadCount = Number(aheadStr) || 0;
        behindCount = Number(behindStr) || 0;
      } catch {
        aheadCount = 0;
        behindCount = 0;
      }
    }

    return {
      gitAvailable: true,
      gitBinaryPath: detectedGit.gitBinary,
      gitVersion: detectedGit.version,
      updateMode: 'git',
      isGitRepo: true,
      isConnected: Boolean(remoteUrl),
      projectRoot: this.projectRoot,
      remoteName: safeRemote,
      remoteUrl,
      branch,
      currentCommit,
      dirtyFilesCount: dirtyFiles.length,
      dirtyFiles: dirtyFiles.slice(0, 15),
      aheadCount,
      behindCount,
      distBuilt,
      envProtected,
      dataDirProtected,
      canAutoRestart,
    };
  }

  async connectRepo(params: {
    repoUrl: string;
    branch?: string;
    remoteName?: string;
  }): Promise<GitUpdateStatus> {
    const safeRemote = validateGitRemoteName(params.remoteName || 'origin');
    const safeBranch = validateGitBranchName(params.branch || 'main');
    const validated = validateGitHubRepoUrl(params.repoUrl, {
      allowLocalDirForTest: this.allowLocalDirForTest,
    });

    ensureLocalIgnoreEntries(this.projectRoot);
    const preStatus = this.getStatus(safeRemote);

    if (!preStatus.gitAvailable) {
      // Zero-Git HTTPS archive mode: verify repository + branch on GitHub and persist updater metadata
      const commits = await this.fetchGitHubJson<
        Array<{
          sha?: string;
          commit?: { message?: string; committer?: { date?: string } };
        }>
      >(
        `${this.getApiBase()}/repos/${encodeURIComponent(validated.owner)}/${encodeURIComponent(
          validated.repo
        )}/commits?sha=${encodeURIComponent(safeBranch)}&per_page=1`
      );
      const latest = Array.isArray(commits) ? commits[0] : undefined;
      const existing = this.readArchiveState();
      this.writeArchiveState({
        repoUrl: validated.normalizedUrl,
        owner: validated.owner,
        repo: validated.repo,
        branch: safeBranch,
        lastCommitSha: existing?.lastCommitSha,
        lastCommitSubject:
          existing?.lastCommitSubject ||
          (latest?.commit?.message ? latest.commit.message.split('\n')[0] : undefined),
        lastCommitAt: existing?.lastCommitAt,
        updatedAt: new Date().toISOString(),
      });
      return this.getStatus(safeRemote);
    }

    if (!preStatus.isGitRepo) {
      try {
        this.runGit(['init', '-b', safeBranch], 10000);
      } catch {
        this.runGit(['init'], 10000);
        this.runGit(['checkout', '-B', safeBranch], 10000);
      }
    }

    try {
      this.runGit(['remote', 'get-url', safeRemote], 5000);
      this.runGit(['remote', 'set-url', safeRemote, validated.normalizedUrl], 5000);
    } catch {
      this.runGit(['remote', 'add', safeRemote, validated.normalizedUrl], 5000);
    }

    this.runGit(['fetch', safeRemote, safeBranch], 30000);

    // If this folder started as a downloaded ZIP (0 commits so far), link HEAD to the remote branch
    // without overwriting existing working-tree files.
    if (!this.hasHeadCommit()) {
      this.runGit(['symbolic-ref', 'HEAD', `refs/heads/${safeBranch}`], 5000);
      this.runGit(['reset', '--mixed', `${safeRemote}/${safeBranch}`], 10000);
    }

    try {
      this.runGit(['branch', '--set-upstream-to', `${safeRemote}/${safeBranch}`, safeBranch], 5000);
    } catch {
      // ignore if branch is currently checked out under a different name
    }

    return this.getStatus(safeRemote);
  }

  async checkForUpdates(params?: {
    remoteName?: string;
    branch?: string;
  }): Promise<GitCheckUpdatesResult> {
    const safeRemote = validateGitRemoteName(params?.remoteName || 'origin');
    const currentStatus = this.getStatus(safeRemote);

    if (!currentStatus.gitAvailable) {
      const archiveState = this.readArchiveState();
      if (!archiveState) {
        throw new Error(
          'This folder is not connected to a GitHub repository yet. Paste your GitHub repo URL below to connect it.'
        );
      }
      const safeBranch = validateGitBranchName(params?.branch || archiveState.branch || 'main');
      const commits = await this.fetchGitHubJson<
        Array<{
          sha?: string;
          commit?: { message?: string; committer?: { date?: string } };
        }>
      >(
        `${this.getApiBase()}/repos/${encodeURIComponent(archiveState.owner)}/${encodeURIComponent(
          archiveState.repo
        )}/commits?sha=${encodeURIComponent(safeBranch)}&per_page=10`
      );

      const latestSha = commits[0]?.sha || '';
      const upToDate = Boolean(archiveState.lastCommitSha && latestSha === archiveState.lastCommitSha);
      const incomingCommits: Array<{ hash: string; subject: string }> = [];

      if (!upToDate) {
        for (const c of commits) {
          if (!c.sha) continue;
          if (archiveState.lastCommitSha && c.sha === archiveState.lastCommitSha) break;
          incomingCommits.push({
            hash: c.sha.slice(0, 7),
            subject: (c.commit?.message || '').split('\n')[0],
          });
        }
      }

      let changedFiles: string[] = [];
      if (!upToDate && archiveState.lastCommitSha && latestSha) {
        try {
          const compare = await this.fetchGitHubJson<{
            files?: Array<{ filename?: string }>;
          }>(
            `${this.getApiBase()}/repos/${encodeURIComponent(archiveState.owner)}/${encodeURIComponent(
              archiveState.repo
            )}/compare/${encodeURIComponent(archiveState.lastCommitSha)}...${encodeURIComponent(
              latestSha
            )}`
          );
          changedFiles = (compare.files ?? [])
            .map((f) => String(f.filename || ''))
            .filter(Boolean)
            .slice(0, 40);
        } catch {
          changedFiles = [];
        }
      }

      const behindCount = upToDate ? 0 : Math.max(1, incomingCommits.length);
      return {
        status: {
          ...currentStatus,
          behindCount,
        },
        upToDate,
        aheadCount: 0,
        behindCount,
        incomingCommits,
        changedFiles,
      };
    }

    if (!currentStatus.isGitRepo) {
      throw new Error(
        'This folder is not connected to a Git repository yet. Paste your GitHub repo URL above to connect it.'
      );
    }
    if (!currentStatus.remoteUrl) {
      throw new Error(`No "${safeRemote}" remote is configured. Connect your GitHub repo URL first.`);
    }

    const safeBranch = validateGitBranchName(params?.branch || currentStatus.branch || 'main');
    this.runGit(['fetch', safeRemote, safeBranch], 30000);

    const updatedStatus = this.getStatus(safeRemote);
    let incomingCommits: Array<{ hash: string; subject: string }> = [];
    let changedFiles: string[] = [];

    if (this.hasHeadCommit()) {
      try {
        const logOut = this.runGit(
          ['log', '--format=%h|%s', '-n', '15', `HEAD..${safeRemote}/${safeBranch}`],
          8000
        );
        if (logOut) {
          incomingCommits = logOut
            .split(/\r?\n/)
            .map((line) => {
              const sep = line.indexOf('|');
              return {
                hash: sep >= 0 ? line.slice(0, sep) : line,
                subject: sep >= 0 ? line.slice(sep + 1) : '',
              };
            })
            .filter((c) => Boolean(c.hash));
        }
      } catch {
        incomingCommits = [];
      }

      try {
        const diffOut = this.runGit(
          ['diff', '--name-only', `HEAD..${safeRemote}/${safeBranch}`],
          8000
        );
        if (diffOut) {
          changedFiles = diffOut.split(/\r?\n/).filter(Boolean).slice(0, 40);
        }
      } catch {
        changedFiles = [];
      }
    }

    return {
      status: updatedStatus,
      upToDate: updatedStatus.behindCount === 0,
      aheadCount: updatedStatus.aheadCount,
      behindCount: updatedStatus.behindCount,
      incomingCommits,
      changedFiles,
    };
  }

  private async pullViaGitHubArchive(params: {
    remoteName: string;
    branch?: string;
    autoInstallAndBuild: boolean;
  }): Promise<GitPullUpdatesResult> {
    const archiveState = this.readArchiveState();
    if (!archiveState) {
      throw new Error('Connect a GitHub repository URL before pulling updates.');
    }

    ensureLocalIgnoreEntries(this.projectRoot);
    const safeBranch = validateGitBranchName(params.branch || archiveState.branch || 'main');
    const previousCommit = archiveState.lastCommitSha;

    let latestCommitSha = '';
    let latestCommitSubject = `Archive sync from ${archiveState.owner}/${archiveState.repo}@${safeBranch}`;
    let latestCommitAt: string | undefined;
    let pulledCommits: Array<{ hash: string; subject: string }> = [];

    try {
      const commits = await this.fetchGitHubJson<
        Array<{
          sha?: string;
          commit?: { message?: string; committer?: { date?: string } };
        }>
      >(
        `${this.getApiBase()}/repos/${encodeURIComponent(archiveState.owner)}/${encodeURIComponent(
          archiveState.repo
        )}/commits?sha=${encodeURIComponent(safeBranch)}&per_page=10`
      );
      if (commits[0]?.sha) {
        latestCommitSha = commits[0].sha;
        latestCommitSubject =
          (commits[0].commit?.message || '').split('\n')[0] || latestCommitSubject;
        latestCommitAt = commits[0].commit?.committer?.date;
      }
      for (const c of commits) {
        if (!c.sha) continue;
        if (previousCommit && c.sha === previousCommit) break;
        pulledCommits.push({
          hash: c.sha.slice(0, 7),
          subject: (c.commit?.message || '').split('\n')[0],
        });
      }
    } catch {
      // Allow direct zip download even if unauthenticated commits API rate-limits
    }

    const zipUrl = `${this.getCodeloadBase()}/${encodeURIComponent(
      archiveState.owner
    )}/${encodeURIComponent(archiveState.repo)}/zip/refs/heads/${encodeURIComponent(safeBranch)}`;

    const zipRes = await fetch(zipUrl, {
      headers: { 'User-Agent': 'SecondBrainOS-Updater/1.0' },
      signal: AbortSignal.timeout(45000),
    });
    if (!zipRes.ok) {
      throw new Error(`Failed to download GitHub archive (HTTP ${zipRes.status}).`);
    }

    const arrayBuf = await zipRes.arrayBuffer();
    if (arrayBuf.byteLength > MAX_ARCHIVE_BYTES) {
      throw new Error('Downloaded GitHub archive exceeds 80 MB safety limit.');
    }

    const zip = await JSZip.loadAsync(Buffer.from(arrayBuf));
    const entryNames = Object.keys(zip.files);
    if (entryNames.length > MAX_ARCHIVE_ENTRIES) {
      throw new Error('Downloaded GitHub archive contains too many entries.');
    }

    // Filter out malformed/traversal entries before detecting the single GitHub wrapper directory (e.g. "repo-main/")
    const cleanFileEntries: Array<{ entryName: string; rawPosix: string }> = [];
    for (const entryName of entryNames) {
      const entry = zip.files[entryName];
      if (!entry || entry.dir) continue;
      const rawPosix = entryName.replace(/\\/g, '/').replace(/^\/+/, '');
      if (!rawPosix || rawPosix.includes('\0') || /^[A-Za-z]:/.test(rawPosix)) continue;
      const rawSegments = rawPosix.split('/');
      if (rawSegments.some((seg) => seg === '..' || seg === '.')) continue;
      cleanFileEntries.push({ entryName, rawPosix });
    }

    const topDirsWithSlash = new Set(
      cleanFileEntries
        .filter((item) => item.rawPosix.includes('/'))
        .map((item) => item.rawPosix.split('/')[0])
    );
    const allInsideSubdir = cleanFileEntries.every((item) => item.rawPosix.includes('/'));
    const singleTopDir = topDirsWithSlash.size === 1 ? Array.from(topDirsWithSlash)[0] : '';
    const isGitHubWrapper =
      Boolean(singleTopDir) &&
      (allInsideSubdir ||
        singleTopDir.toLowerCase().startsWith(`${archiveState.repo.toLowerCase()}-`));
    const stripPrefix = isGitHubWrapper ? `${singleTopDir}/` : '';

    const changedFiles: string[] = [];
    let totalExtractedBytes = 0;

    for (const { entryName, rawPosix } of cleanFileEntries) {
      const entry = zip.files[entryName];
      let relPosix = rawPosix;
      if (stripPrefix) {
        if (!relPosix.startsWith(stripPrefix)) {
          continue;
        }
        relPosix = relPosix.slice(stripPrefix.length);
      }
      if (!relPosix || isProtectedLocalPath(relPosix)) continue;

      const targetPath = path.resolve(this.projectRoot, relPosix);
      if (!targetPath.startsWith(this.projectRoot + path.sep)) {
        continue;
      }

      const fileBuf = await entry.async('nodebuffer');
      totalExtractedBytes += fileBuf.byteLength;
      if (totalExtractedBytes > MAX_ARCHIVE_BYTES) {
        throw new Error('Extracted GitHub archive exceeds size safety limit.');
      }

      const existed = fs.existsSync(targetPath);
      const prevBuf = existed ? fs.readFileSync(targetPath) : null;
      if (prevBuf && prevBuf.equals(fileBuf)) {
        continue;
      }

      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, fileBuf);
      changedFiles.push(relPosix);
    }

    if (pulledCommits.length === 0 && changedFiles.length > 0) {
      pulledCommits = [
        {
          hash: latestCommitSha ? latestCommitSha.slice(0, 7) : 'archive',
          subject: latestCommitSubject,
        },
      ];
    }

    const finalSha = latestCommitSha || previousCommit || `archive-${Date.now()}`;
    this.writeArchiveState({
      repoUrl: archiveState.repoUrl,
      owner: archiveState.owner,
      repo: archiveState.repo,
      branch: safeBranch,
      lastCommitSha: finalSha,
      lastCommitSubject: latestCommitSubject,
      lastCommitAt: latestCommitAt,
      updatedAt: new Date().toISOString(),
    });

    const preDistBuilt = fs.existsSync(path.join(this.projectRoot, 'dist', 'index.html'));
    const shouldInstallDeps =
      params.autoInstallAndBuild &&
      changedFiles.some((f) => f === 'package.json' || f === 'bun.lock' || f === 'package-lock.json');

    let ranInstall = false;
    if (shouldInstallDeps) {
      this.runNpm(['install'], 120000);
      ranInstall = true;
    }

    const shouldRebuild =
      params.autoInstallAndBuild &&
      (preDistBuilt || process.env.NODE_ENV === 'production') &&
      (changedFiles.some(isFrontendBuildRelevant) || changedFiles.length > 0);

    let ranBuild = false;
    if (shouldRebuild) {
      this.runNpm(['run', 'build'], 120000);
      ranBuild = true;
    }

    const restartRecommended = changedFiles.some(
      (f) => f === 'server.ts' || f.startsWith('server/') || f === 'package.json'
    );
    const reloadRecommended =
      ranBuild || changedFiles.some(isFrontendBuildRelevant) || pulledCommits.length > 0;

    return {
      status: this.getStatus(params.remoteName),
      previousCommit,
      currentCommit: finalSha,
      pulledCommits,
      changedFiles,
      stashed: false,
      ranInstall,
      ranBuild,
      restartRecommended,
      reloadRecommended,
    };
  }

  async pullUpdates(params?: {
    remoteName?: string;
    branch?: string;
    stashLocalChanges?: boolean;
    autoInstallAndBuild?: boolean;
  }): Promise<GitPullUpdatesResult> {
    const safeRemote = validateGitRemoteName(params?.remoteName || 'origin');
    const preStatus = this.getStatus(safeRemote);

    if (!preStatus.gitAvailable) {
      return this.pullViaGitHubArchive({
        remoteName: safeRemote,
        branch: params?.branch,
        autoInstallAndBuild: params?.autoInstallAndBuild !== false,
      });
    }

    if (!preStatus.isGitRepo || !preStatus.remoteUrl) {
      if (this.readArchiveState()) {
        return this.pullViaGitHubArchive({
          remoteName: safeRemote,
          branch: params?.branch,
          autoInstallAndBuild: params?.autoInstallAndBuild !== false,
        });
      }
      throw new Error('Connect a GitHub repository remote before pulling updates.');
    }

    ensureLocalIgnoreEntries(this.projectRoot);
    const safeBranch = validateGitBranchName(params?.branch || preStatus.branch || 'main');
    const previousCommit = preStatus.currentCommit?.hash;
    const preDirtyFiles = [...preStatus.dirtyFiles];

    let stashed = false;
    if (preStatus.dirtyFilesCount > 0) {
      if (!params?.stashLocalChanges) {
        const err = new Error(
          `You have ${preStatus.dirtyFilesCount} uncommitted local file change(s). Enable "Stash local edits safely before pulling" or commit them first.`
        ) as Error & { status?: number };
        err.status = 409;
        throw err;
      }
      this.runGit(
        [
          '-c',
          'user.name=Second Brain OS',
          '-c',
          'user.email=local@second-brain.invalid',
          'stash',
          'push',
          '-u',
          '-m',
          `second-brain-auto-update-${Date.now()}`,
        ],
        15000
      );
      stashed = true;
    }

    this.runGit(['pull', '--ff-only', safeRemote, safeBranch], 45000);

    const postStatus = this.getStatus(safeRemote);
    const currentCommit = postStatus.currentCommit?.hash;

    let pulledCommits: Array<{ hash: string; subject: string }> = [];
    let changedFiles: string[] = [];
    if (previousCommit && currentCommit && previousCommit !== currentCommit) {
      try {
        const logOut = this.runGit(
          ['log', '--format=%h|%s', `${previousCommit}..${currentCommit}`],
          8000
        );
        if (logOut) {
          pulledCommits = logOut.split(/\r?\n/).map((line) => {
            const sep = line.indexOf('|');
            return {
              hash: sep >= 0 ? line.slice(0, sep) : line,
              subject: sep >= 0 ? line.slice(sep + 1) : '',
            };
          });
        }
      } catch {
        pulledCommits = [];
      }

      try {
        const diffOut = this.runGit(
          ['diff', '--name-only', `${previousCommit}..${currentCommit}`],
          8000
        );
        if (diffOut) {
          changedFiles = diffOut.split(/\r?\n/).filter(Boolean);
        }
      } catch {
        changedFiles = [];
      }
    }

    // If a ZIP-initialized folder was synced cleanly by stashing old ZIP files onto origin/<branch>,
    // working tree files actually changed even though previousCommit === currentCommit.
    if (stashed && changedFiles.length === 0 && preDirtyFiles.length > 0) {
      changedFiles = preDirtyFiles;
    }

    const shouldInstallDeps =
      params?.autoInstallAndBuild !== false &&
      changedFiles.some((f) => f === 'package.json' || f === 'bun.lock' || f === 'package-lock.json');

    let ranInstall = false;
    let ranBuild = false;
    if (shouldInstallDeps) {
      this.runNpm(['install'], 120000);
      ranInstall = true;
    }

    const shouldRebuild =
      params?.autoInstallAndBuild !== false &&
      (postStatus.distBuilt || process.env.NODE_ENV === 'production') &&
      (changedFiles.some(isFrontendBuildRelevant) || stashed);

    if (shouldRebuild) {
      this.runNpm(['run', 'build'], 120000);
      ranBuild = true;
    }

    const restartRecommended = changedFiles.some(
      (f) => f === 'server.ts' || f.startsWith('server/') || f === 'package.json'
    );
    const reloadRecommended =
      ranBuild ||
      changedFiles.some(isFrontendBuildRelevant) ||
      pulledCommits.length > 0 ||
      stashed;

    return {
      status: this.getStatus(safeRemote),
      previousCommit,
      currentCommit,
      pulledCommits,
      changedFiles,
      stashed,
      ranInstall,
      ranBuild,
      restartRecommended,
      reloadRecommended,
    };
  }
}
