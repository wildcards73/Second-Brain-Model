import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';

export interface GitCommitSummary {
  hash: string;
  shortHash: string;
  subject: string;
  committedAt?: string;
}

export interface GitUpdateStatus {
  gitAvailable: boolean;
  gitVersion?: string;
  isGitRepo: boolean;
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
}

const REMOTE_NAME_RE = /^[A-Za-z0-9._-]{1,40}$/;
const BRANCH_NAME_RE = /^[A-Za-z0-9._/-]{1,80}$/;
const GITHUB_SEGMENT_RE = /^[A-Za-z0-9_.-]{1,100}$/;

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
    // Strip userinfo from scp-like SSH remotes or malformed strings
    return trimmed.replace(/\/\/[^@/]+@/g, '//');
  }
}

function ensureLocalIgnoreEntries(projectRoot: string): void {
  const gitignorePath = path.join(projectRoot, '.gitignore');
  const required = ['.env*', '!.env.example', 'node_modules/', 'dist/', '.second-brain-data/'];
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

export class GitUpdaterService {
  private readonly projectRoot: string;
  private readonly allowLocalDirForTest: boolean;

  constructor(options?: { projectRoot?: string; allowLocalDirForTest?: boolean }) {
    this.projectRoot = path.resolve(options?.projectRoot || process.cwd());
    this.allowLocalDirForTest = Boolean(options?.allowLocalDirForTest);
  }

  private runGit(args: string[], timeoutMs = 20000): string {
    return execFileSync('git', args, {
      cwd: this.projectRoot,
      encoding: 'utf8',
      timeout: timeoutMs,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  }

  private runNpm(args: string[], timeoutMs = 120000): string {
    const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    return execFileSync(npmBin, args, {
      cwd: this.projectRoot,
      encoding: 'utf8',
      timeout: timeoutMs,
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

  getStatus(remoteName = 'origin'): GitUpdateStatus {
    const safeRemote = validateGitRemoteName(remoteName);
    const distBuilt = fs.existsSync(path.join(this.projectRoot, 'dist', 'index.html'));
    const gitignorePath = path.join(this.projectRoot, '.gitignore');
    const gitignoreContent = fs.existsSync(gitignorePath)
      ? fs.readFileSync(gitignorePath, 'utf8')
      : '';
    const envProtected = gitignoreContent.includes('.env*');
    const dataDirProtected = gitignoreContent.includes('.second-brain-data');

    let gitAvailable = false;
    let gitVersion: string | undefined;
    try {
      gitVersion = this.runGit(['--version'], 5000);
      gitAvailable = true;
    } catch {
      return {
        gitAvailable: false,
        isGitRepo: false,
        projectRoot: this.projectRoot,
        remoteName: safeRemote,
        dirtyFilesCount: 0,
        dirtyFiles: [],
        aheadCount: 0,
        behindCount: 0,
        distBuilt,
        envProtected,
        dataDirProtected,
      };
    }

    const dotGitExists = fs.existsSync(path.join(this.projectRoot, '.git'));
    if (!dotGitExists) {
      return {
        gitAvailable,
        gitVersion,
        isGitRepo: false,
        projectRoot: this.projectRoot,
        remoteName: safeRemote,
        dirtyFilesCount: 0,
        dirtyFiles: [],
        aheadCount: 0,
        behindCount: 0,
        distBuilt,
        envProtected,
        dataDirProtected,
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
      gitAvailable,
      gitVersion,
      isGitRepo: true,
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
    };
  }

  connectRepo(params: { repoUrl: string; branch?: string; remoteName?: string }): GitUpdateStatus {
    const safeRemote = validateGitRemoteName(params.remoteName || 'origin');
    const safeBranch = validateGitBranchName(params.branch || 'main');
    const validated = validateGitHubRepoUrl(params.repoUrl, {
      allowLocalDirForTest: this.allowLocalDirForTest,
    });

    const preStatus = this.getStatus(safeRemote);
    if (!preStatus.gitAvailable) {
      throw new Error('Git CLI is not installed on this machine. Install Git from https://git-scm.com/ to pull updates.');
    }

    ensureLocalIgnoreEntries(this.projectRoot);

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

  checkForUpdates(params?: { remoteName?: string; branch?: string }): GitCheckUpdatesResult {
    const safeRemote = validateGitRemoteName(params?.remoteName || 'origin');
    const currentStatus = this.getStatus(safeRemote);

    if (!currentStatus.gitAvailable) {
      throw new Error('Git CLI is not installed on this machine.');
    }
    if (!currentStatus.isGitRepo) {
      throw new Error('This folder is not connected to a Git repository yet. Paste your GitHub repo URL above to connect it.');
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

  pullUpdates(params?: {
    remoteName?: string;
    branch?: string;
    stashLocalChanges?: boolean;
    autoInstallAndBuild?: boolean;
  }): GitPullUpdatesResult {
    const safeRemote = validateGitRemoteName(params?.remoteName || 'origin');
    const preStatus = this.getStatus(safeRemote);

    if (!preStatus.gitAvailable) {
      throw new Error('Git CLI is not installed on this machine.');
    }
    if (!preStatus.isGitRepo || !preStatus.remoteUrl) {
      throw new Error('Connect a GitHub repository remote before pulling updates.');
    }

    ensureLocalIgnoreEntries(this.projectRoot);
    const safeBranch = validateGitBranchName(params?.branch || preStatus.branch || 'main');
    const previousCommit = preStatus.currentCommit?.hash;

    let stashed = false;
    if (preStatus.dirtyFilesCount > 0) {
      if (!params?.stashLocalChanges) {
        const err = new Error(
          `You have ${preStatus.dirtyFilesCount} uncommitted local file change(s). Enable "Stash local edits before pulling" or commit them first.`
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
      postStatus.distBuilt &&
      changedFiles.some((f) => f.startsWith('src/') || f === 'index.html' || f === 'package.json');

    if (shouldRebuild) {
      this.runNpm(['run', 'build'], 120000);
      ranBuild = true;
    }

    const restartRecommended = changedFiles.some(
      (f) => f === 'server.ts' || f.startsWith('server/') || f === 'package.json'
    );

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
    };
  }
}
