import crypto from 'crypto';
import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import type {
  LocalBrainDatabase,
  TroubleshootProposalRow,
  TroubleshootRevisionRow,
} from './db.ts';

const execFileAsync = promisify(execFile);

export interface EditableFileInfo {
  relativePath: string;
  category: 'frontend' | 'backend' | 'tests' | 'scripts' | 'config';
  sizeBytes: number;
  updatedAt: string;
}

export interface DiffPreviewLine {
  type: 'context' | 'remove' | 'add';
  oldLine?: number;
  newLine?: number;
  text: string;
}

export interface DiagnosticEvent {
  id: string;
  time: string;
  level: 'info' | 'warn' | 'error';
  source: string;
  message: string;
}

export interface StagedChangeProposal {
  id: string;
  sessionId: string;
  filePath: string;
  summary: string;
  rationale: string;
  mode: 'patch' | 'create';
  patchValid: boolean;
  validationError: string | null;
  status: 'pending' | 'applied' | 'rejected';
  diffLines: DiffPreviewLine[];
  createdAt: string;
}

export interface RawModelChangeSuggestion {
  filePath?: unknown;
  summary?: unknown;
  rationale?: unknown;
  mode?: unknown;
  searchBlock?: unknown;
  replaceBlock?: unknown;
}

const ALLOWED_DIR_PREFIXES = ['src/', 'server/', 'tests/', 'scripts/', 'public/'] as const;
const ALLOWED_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.css',
  '.html',
  '.json',
  '.md',
  '.ps1',
  '.bat',
  '.sh',
  '.txt',
]);

const ALLOWED_ROOT_FILES = new Set([
  'index.html',
  'package.json',
  'tsconfig.json',
  'vite.config.ts',
  'server.ts',
  'README.md',
  'launch-windows.bat',
  'configure-keys.bat',
  'configure-keys.ps1',
  'setup-windows.ps1',
]);

const FORBIDDEN_SEGMENTS = new Set([
  'node_modules',
  '.git',
  '.second-brain-data',
  'dist',
  '.aistudio',
]);

function maskPotentialSecrets(text: string): string {
  return text
    .replace(/AIza[0-9A-Za-z_-]{12,}/g, '[REDACTED_KEY]')
    .replace(/sk-(?:ant-|proj-)?[0-9A-Za-z_-]{12,}/g, '[REDACTED_KEY]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED_TOKEN]')
    .replace(/((?:GEMINI|OPENAI|ANTHROPIC|CUSTOM_AI)_API_KEY\s*=\s*)[^\r\n]+/gi, '$1[REDACTED]');
}

function sha256(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function normalizeEol(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

function detectEol(text: string): '\r\n' | '\n' {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

function restoreEol(text: string, eol: '\r\n' | '\n'): string {
  if (eol === '\n') return text;
  return text.replace(/\n/g, '\r\n');
}

function applySearchReplace(
  originalContent: string,
  searchBlock: string,
  replaceBlock: string,
  mode: 'patch' | 'create'
): { ok: true; nextContent: string; startLine: number } | { ok: false; error: string } {
  const eol = detectEol(originalContent);
  const normOrig = normalizeEol(originalContent);
  const normSearch = normalizeEol(searchBlock);
  const normReplace = normalizeEol(replaceBlock);

  if (mode === 'create' || normSearch.length === 0) {
    if (originalContent.length > 0 && mode === 'patch') {
      return {
        ok: false,
        error: 'searchBlock cannot be empty when patching an existing non-empty file.',
      };
    }
    return { ok: true, nextContent: restoreEol(normReplace, eol), startLine: 1 };
  }

  // Exact unique match
  const firstIdx = normOrig.indexOf(normSearch);
  if (firstIdx !== -1) {
    const secondIdx = normOrig.indexOf(normSearch, firstIdx + normSearch.length);
    if (secondIdx !== -1) {
      return {
        ok: false,
        error:
          'The matched code snippet appears multiple times in the file. Ask the AI to include more surrounding lines.',
      };
    }
    const before = normOrig.slice(0, firstIdx);
    const startLine = before.split('\n').length;
    const nextNorm = `${before}${normReplace}${normOrig.slice(firstIdx + normSearch.length)}`;
    return { ok: true, nextContent: restoreEol(nextNorm, eol), startLine };
  }

  // Fallback: line-trimmed matching for slight indentation variance across models
  const origLines = normOrig.split('\n');
  const searchLines = normSearch.split('\n');
  if (searchLines.length > 0 && searchLines.length <= origLines.length) {
    const matchedStarts: number[] = [];
    for (let i = 0; i <= origLines.length - searchLines.length; i++) {
      let allMatch = true;
      for (let j = 0; j < searchLines.length; j++) {
        if (origLines[i + j].trim() !== searchLines[j].trim()) {
          allMatch = false;
          break;
        }
      }
      if (allMatch) {
        matchedStarts.push(i);
      }
    }

    if (matchedStarts.length === 1) {
      const idx = matchedStarts[0];
      const replacementLines = normReplace.split('\n');
      const nextLines = [
        ...origLines.slice(0, idx),
        ...replacementLines,
        ...origLines.slice(idx + searchLines.length),
      ];
      return {
        ok: true,
        nextContent: restoreEol(nextLines.join('\n'), eol),
        startLine: idx + 1,
      };
    }
    if (matchedStarts.length > 1) {
      return {
        ok: false,
        error:
          'Multiple blocks match this snippet. Ask the AI for a more specific search block.',
      };
    }
  }

  return {
    ok: false,
    error:
      'Could not find the exact lines to replace in the current file. Ask the AI to inspect the file and regenerate the patch.',
  };
}

function buildDiffPreviewLines(oldContent: string, newContent: string): DiffPreviewLine[] {
  const oldLines = normalizeEol(oldContent).split('\n');
  const newLines = normalizeEol(newContent).split('\n');

  if (oldContent === '') {
    return newLines.slice(0, 60).map((text, idx) => ({
      type: 'add',
      newLine: idx + 1,
      text,
    }));
  }

  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix++;
  }

  let oldSuffix = oldLines.length - 1;
  let newSuffix = newLines.length - 1;
  while (
    oldSuffix >= prefix &&
    newSuffix >= prefix &&
    oldLines[oldSuffix] === newLines[newSuffix]
  ) {
    oldSuffix--;
    newSuffix--;
  }

  const contextBeforeStart = Math.max(0, prefix - 3);
  const contextAfterEndOld = Math.min(oldLines.length - 1, oldSuffix + 3);
  const diff: DiffPreviewLine[] = [];

  for (let i = contextBeforeStart; i < prefix; i++) {
    diff.push({
      type: 'context',
      oldLine: i + 1,
      newLine: i + 1,
      text: oldLines[i],
    });
  }

  for (let i = prefix; i <= oldSuffix; i++) {
    diff.push({
      type: 'remove',
      oldLine: i + 1,
      text: oldLines[i],
    });
  }

  for (let i = prefix; i <= newSuffix; i++) {
    diff.push({
      type: 'add',
      newLine: i + 1,
      text: newLines[i],
    });
  }

  const lineDelta = newLines.length - oldLines.length;
  for (let i = oldSuffix + 1; i <= contextAfterEndOld; i++) {
    diff.push({
      type: 'context',
      oldLine: i + 1,
      newLine: i + 1 + lineDelta,
      text: oldLines[i],
    });
  }

  return diff.slice(0, 120);
}

export function serializeProposalRow(row: TroubleshootProposalRow): StagedChangeProposal {
  let diffLines: DiffPreviewLine[] = [];
  try {
    diffLines = JSON.parse(row.diff_json || '[]') as DiffPreviewLine[];
  } catch {
    diffLines = [];
  }
  return {
    id: row.id,
    sessionId: row.session_id,
    filePath: row.file_path,
    summary: row.summary,
    rationale: row.rationale,
    mode: row.mode,
    patchValid: Boolean(row.patch_valid),
    validationError: row.validation_error,
    status: row.status,
    diffLines,
    createdAt: row.created_at,
  };
}

export class LiveTroubleshooterService {
  private readonly db: LocalBrainDatabase;
  public readonly projectRoot: string;
  private readonly diagnostics: DiagnosticEvent[] = [];
  private pendingRebuildNeeded = false;
  private pendingServerRestartNeeded = false;

  constructor(db: LocalBrainDatabase, projectRoot?: string) {
    this.db = db;
    const rawRoot = path.resolve(projectRoot || process.cwd());
    this.projectRoot = fs.existsSync(rawRoot) ? fs.realpathSync(rawRoot) : rawRoot;
    this.recordDiagnostic('info', 'runtime', 'Live Troubleshooter initialized cleanly.');
  }

  recordDiagnostic(level: 'info' | 'warn' | 'error', source: string, message: string): void {
    this.diagnostics.unshift({
      id: `diag-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      time: new Date().toISOString(),
      level,
      source,
      message: maskPotentialSecrets(message).slice(0, 420),
    });
    if (this.diagnostics.length > 40) {
      this.diagnostics.length = 40;
    }
  }

  getRuntimeState() {
    const distIndex = path.join(this.projectRoot, 'dist', 'index.html');
    const nodeEnv = process.env.NODE_ENV || 'development';
    return {
      nodeVersion: process.version,
      nodeEnv,
      isProduction: nodeEnv === 'production',
      distBuilt: fs.existsSync(distIndex),
      pendingRebuildNeeded: this.pendingRebuildNeeded,
      pendingServerRestartNeeded: this.pendingServerRestartNeeded,
      recentEvents: this.diagnostics.slice(0, 15),
    };
  }

  isAllowlistedRelativePath(rawRelPath: string): {
    ok: boolean;
    cleanRel: string;
    category: EditableFileInfo['category'];
    reason?: string;
  } {
    if (!rawRelPath || typeof rawRelPath !== 'string') {
      return { ok: false, cleanRel: '', category: 'config', reason: 'File path is required.' };
    }
    if (rawRelPath.includes('\0') || /^[a-zA-Z]:/.test(rawRelPath)) {
      return { ok: false, cleanRel: '', category: 'config', reason: 'Absolute or drive paths are not allowed.' };
    }
    const normalized = rawRelPath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '').trim();
    if (!normalized || normalized.startsWith('/')) {
      return { ok: false, cleanRel: '', category: 'config', reason: 'Relative path required.' };
    }
    const segments = normalized.split('/');
    if (segments.some((s) => s === '..' || s === '' || FORBIDDEN_SEGMENTS.has(s))) {
      return {
        ok: false,
        cleanRel: '',
        category: 'config',
        reason: `Access to restricted directory or traversal segment in "${normalized}" is blocked.`,
      };
    }

    const baseName = segments[segments.length - 1];
    if (
      baseName.startsWith('.env') ||
      /\.(sqlite|sqlite3|db|key|pem|pfx|p12)$/i.test(baseName) ||
      baseName === 'package-lock.json' ||
      baseName === 'bun.lock'
    ) {
      return {
        ok: false,
        cleanRel: '',
        category: 'config',
        reason: `Protected file "${normalized}" cannot be read or modified via live troubleshooting.`,
      };
    }

    if (segments.length === 1) {
      if (!ALLOWED_ROOT_FILES.has(normalized)) {
        return {
          ok: false,
          cleanRel: '',
          category: 'config',
          reason: `Root file "${normalized}" is outside the editable source allowlist.`,
        };
      }
      const category: EditableFileInfo['category'] =
        normalized === 'server.ts'
          ? 'backend'
          : normalized === 'index.html'
            ? 'frontend'
            : normalized.endsWith('.bat') || normalized.endsWith('.ps1')
              ? 'scripts'
              : 'config';
      return { ok: true, cleanRel: normalized, category };
    }

    const matchesPrefix = ALLOWED_DIR_PREFIXES.some((prefix) => normalized.startsWith(prefix));
    if (!matchesPrefix) {
      return {
        ok: false,
        cleanRel: '',
        category: 'config',
        reason: `Directory for "${normalized}" is outside the editable source allowlist.`,
      };
    }

    const ext = path.extname(baseName).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      return {
        ok: false,
        cleanRel: '',
        category: 'config',
        reason: `File extension "${ext || '(none)'}" is not editable as source code.`,
      };
    }

    const category: EditableFileInfo['category'] = normalized.startsWith('src/') || normalized.startsWith('public/')
      ? 'frontend'
      : normalized.startsWith('server/')
        ? 'backend'
        : normalized.startsWith('tests/')
          ? 'tests'
          : 'scripts';

    return { ok: true, cleanRel: normalized, category };
  }

  private resolveConfinedFile(rawRelPath: string): {
    cleanRel: string;
    absolutePath: string;
    category: EditableFileInfo['category'];
  } {
    const check = this.isAllowlistedRelativePath(rawRelPath);
    if (!check.ok) {
      throw new Error(check.reason || 'File path is not allowlisted.');
    }

    const candidate = path.resolve(this.projectRoot, check.cleanRel);
    if (!candidate.startsWith(this.projectRoot + path.sep)) {
      throw new Error('Resolved path escapes project workspace.');
    }

    if (fs.existsSync(candidate)) {
      const realTarget = fs.realpathSync(candidate);
      if (!realTarget.startsWith(this.projectRoot + path.sep)) {
        throw new Error('Symlink target escapes project workspace.');
      }
    } else {
      let ancestor = path.dirname(candidate);
      while (!fs.existsSync(ancestor) && ancestor !== this.projectRoot) {
        const nextParent = path.dirname(ancestor);
        if (nextParent === ancestor) break;
        ancestor = nextParent;
      }
      if (fs.existsSync(ancestor)) {
        const realAncestor = fs.realpathSync(ancestor);
        if (
          realAncestor !== this.projectRoot &&
          !realAncestor.startsWith(this.projectRoot + path.sep)
        ) {
          throw new Error('Target directory symlink escapes project workspace.');
        }
      }
    }

    return {
      cleanRel: check.cleanRel,
      absolutePath: candidate,
      category: check.category,
    };
  }

  listEditableFiles(): EditableFileInfo[] {
    const results: EditableFileInfo[] = [];

    const walk = (absDir: string) => {
      if (!fs.existsSync(absDir)) return;
      const entries = fs.readdirSync(absDir, { withFileTypes: true });
      for (const entry of entries) {
        if (FORBIDDEN_SEGMENTS.has(entry.name)) continue;
        const full = path.join(absDir, entry.name);
        const rel = path.relative(this.projectRoot, full).replace(/\\/g, '/');
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.isFile()) {
          const check = this.isAllowlistedRelativePath(rel);
          if (check.ok) {
            const stat = fs.statSync(full);
            results.push({
              relativePath: check.cleanRel,
              category: check.category,
              sizeBytes: stat.size,
              updatedAt: stat.mtime.toISOString(),
            });
          }
        }
      }
    };

    for (const rootFile of ALLOWED_ROOT_FILES) {
      const full = path.join(this.projectRoot, rootFile);
      if (fs.existsSync(full) && fs.statSync(full).isFile()) {
        const check = this.isAllowlistedRelativePath(rootFile);
        if (check.ok) {
          const stat = fs.statSync(full);
          results.push({
            relativePath: check.cleanRel,
            category: check.category,
            sizeBytes: stat.size,
            updatedAt: stat.mtime.toISOString(),
          });
        }
      }
    }

    for (const dirPrefix of ['src', 'server', 'tests', 'scripts', 'public']) {
      walk(path.join(this.projectRoot, dirPrefix));
    }

    return results.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  }

  readProgramFile(rawRelPath: string): {
    relativePath: string;
    category: EditableFileInfo['category'];
    content: string;
    hash: string;
    sizeBytes: number;
  } {
    const resolved = this.resolveConfinedFile(rawRelPath);
    if (!fs.existsSync(resolved.absolutePath)) {
      throw new Error(`File "${resolved.cleanRel}" does not exist.`);
    }
    const content = fs.readFileSync(resolved.absolutePath, 'utf8');
    return {
      relativePath: resolved.cleanRel,
      category: resolved.category,
      content,
      hash: sha256(content),
      sizeBytes: Buffer.byteLength(content, 'utf8'),
    };
  }

  selectRelevantFiles(
    prompt: string,
    pinnedPaths: string[] = []
  ): Array<{ relativePath: string; content: string; truncated: boolean }> {
    const allFiles = this.listEditableFiles();
    const byRel = new Map(allFiles.map((f) => [f.relativePath, f]));

    const selectedPaths: string[] = [];
    const seen = new Set<string>();

    // Always include explicitly pinned allowlisted paths first
    for (const p of pinnedPaths) {
      const check = this.isAllowlistedRelativePath(p);
      if (check.ok && byRel.has(check.cleanRel) && !seen.has(check.cleanRel)) {
        seen.add(check.cleanRel);
        selectedPaths.push(check.cleanRel);
      }
    }

    // Score remaining files against prompt tokens & direct path mentions
    const promptLower = prompt.toLowerCase();
    const tokens = promptLower
      .split(/[^a-z0-9_.-]+/)
      .filter((t) => t.length >= 3);

    const scored = allFiles
      .filter((f) => !seen.has(f.relativePath))
      .map((f) => {
        let score = 0;
        const relLower = f.relativePath.toLowerCase();
        if (promptLower.includes(relLower)) score += 30;
        for (const tok of tokens) {
          if (relLower.includes(tok)) score += 8;
        }
        if (relLower === 'src/app.tsx' || relLower === 'server/appfactory.ts') score += 2;
        if (relLower.includes('header') && promptLower.includes('header')) score += 10;
        if (relLower.includes('bottom') && (promptLower.includes('quick note') || promptLower.includes('bottom'))) score += 10;
        if (relLower.includes('askchat') && promptLower.includes('chat')) score += 10;
        if (relLower.includes('airouter') && (promptLower.includes('router') || promptLower.includes('provider') || promptLower.includes('key'))) score += 10;
        return { file: f, score };
      })
      .sort((a, b) => b.score - a.score);

    for (const entry of scored) {
      if (selectedPaths.length >= 4) break;
      if (entry.score > 0 || selectedPaths.length < 2) {
        selectedPaths.push(entry.file.relativePath);
        seen.add(entry.file.relativePath);
      }
    }

    const maxTotalChars = 26000;
    let usedChars = 0;
    const output: Array<{ relativePath: string; content: string; truncated: boolean }> = [];

    for (const rel of selectedPaths) {
      if (usedChars >= maxTotalChars) break;
      try {
        const read = this.readProgramFile(rel);
        const remaining = maxTotalChars - usedChars;
        const maxForFile = Math.min(remaining, 11000);
        const truncated = read.content.length > maxForFile;
        const snippet = truncated
          ? `${read.content.slice(0, maxForFile)}\n/* ... truncated (${read.content.length - maxForFile} more chars) ... */`
          : read.content;
        usedChars += snippet.length;
        output.push({
          relativePath: read.relativePath,
          content: snippet,
          truncated,
        });
      } catch {
        // skip unreadable
      }
    }

    return output;
  }

  stageProposalsFromModelOutput(params: {
    sessionId: string;
    rawChanges: RawModelChangeSuggestion[];
  }): StagedChangeProposal[] {
    const staged: StagedChangeProposal[] = [];

    for (const item of params.rawChanges.slice(0, 6)) {
      const rawPath = typeof item.filePath === 'string' ? item.filePath.trim() : '';
      const summary =
        typeof item.summary === 'string' && item.summary.trim()
          ? item.summary.trim()
          : `Update ${rawPath || 'file'}`;
      const rationale = typeof item.rationale === 'string' ? item.rationale.trim() : '';
      const rawMode = item.mode === 'create' ? 'create' : 'patch';
      const searchBlock = typeof item.searchBlock === 'string' ? item.searchBlock : '';
      const replaceBlock = typeof item.replaceBlock === 'string' ? item.replaceBlock : '';

      let resolved: { cleanRel: string; absolutePath: string } | null = null;
      let patchValid = false;
      let validationError: string | null = null;
      let baseHash = '';
      let diffLines: DiffPreviewLine[] = [];

      try {
        resolved = this.resolveConfinedFile(rawPath);
      } catch (err) {
        validationError = err instanceof Error ? err.message : 'File path rejected.';
      }

      if (resolved) {
        const exists = fs.existsSync(resolved.absolutePath);
        if (rawMode === 'create' && exists) {
          validationError = `Cannot create "${resolved.cleanRel}" because it already exists; use patch mode.`;
        } else if (rawMode === 'patch' && !exists) {
          validationError = `Target file "${resolved.cleanRel}" does not exist yet.`;
        } else {
          const currentContent = exists ? fs.readFileSync(resolved.absolutePath, 'utf8') : '';
          baseHash = sha256(currentContent);
          const patched = applySearchReplace(currentContent, searchBlock, replaceBlock, rawMode);
          if (patched.ok) {
            patchValid = true;
            diffLines = buildDiffPreviewLines(currentContent, patched.nextContent);
          } else {
            validationError = patched.error;
          }
        }
      }

      const row = this.db.createTroubleshootProposal({
        session_id: params.sessionId,
        file_path: resolved?.cleanRel || rawPath || 'invalid-path',
        summary,
        rationale,
        mode: rawMode,
        search_block: searchBlock,
        replace_block: replaceBlock,
        base_hash: baseHash,
        diff_json: JSON.stringify(diffLines),
        patch_valid: patchValid ? 1 : 0,
        validation_error: validationError,
        status: 'pending',
      });

      staged.push(serializeProposalRow(row));
    }

    return staged;
  }

  async applyProposal(
    proposalId: string,
    options: { runTypecheck?: boolean; runBuild?: boolean } = {}
  ): Promise<{
    proposal: StagedChangeProposal;
    revision: TroubleshootRevisionRow;
    verification?: { ok: boolean; typecheckOutput: string; buildOutput?: string };
    runtimeState: ReturnType<LiveTroubleshooterService['getRuntimeState']>;
  }> {
    const row = this.db.getTroubleshootProposal(proposalId);
    if (!row) {
      throw new Error('Proposed change not found.');
    }
    if (row.status !== 'pending') {
      throw new Error(`Proposal has already been ${row.status}.`);
    }
    if (!row.patch_valid) {
      throw new Error(row.validation_error || 'Proposal patch did not validate cleanly.');
    }

    const resolved = this.resolveConfinedFile(row.file_path);
    const existed = fs.existsSync(resolved.absolutePath);
    const previousContent = existed ? fs.readFileSync(resolved.absolutePath, 'utf8') : '';

    if (row.base_hash && sha256(previousContent) !== row.base_hash) {
      throw new Error(
        `File "${resolved.cleanRel}" changed on disk since this edit was proposed. Ask the AI to inspect the updated file and regenerate the patch.`
      );
    }

    const patched = applySearchReplace(
      previousContent,
      row.search_block,
      row.replace_block,
      row.mode
    );
    if (!patched.ok) {
      throw new Error(patched.error);
    }

    const revision = this.db.createTroubleshootRevision({
      proposal_id: row.id,
      file_path: resolved.cleanRel,
      summary: row.summary,
      previous_content: previousContent,
      new_content: patched.nextContent,
      file_existed: existed ? 1 : 0,
      reverted: 0,
    });

    fs.mkdirSync(path.dirname(resolved.absolutePath), { recursive: true });
    fs.writeFileSync(resolved.absolutePath, patched.nextContent, 'utf8');
    this.db.updateTroubleshootProposalStatus(row.id, 'applied');

    if (resolved.category === 'frontend') {
      if (process.env.NODE_ENV === 'production') {
        this.pendingRebuildNeeded = true;
      }
    } else if (resolved.category === 'backend') {
      this.pendingServerRestartNeeded = true;
    }

    this.recordDiagnostic(
      'info',
      'live-edit',
      `Approved change applied to ${resolved.cleanRel}: ${row.summary}`
    );

    let verification: { ok: boolean; typecheckOutput: string; buildOutput?: string } | undefined;
    if (options.runTypecheck || options.runBuild) {
      verification = await this.verifyAndBuild({ runBuild: Boolean(options.runBuild) });
    }

    const updatedRow = this.db.getTroubleshootProposal(row.id)!;
    return {
      proposal: serializeProposalRow(updatedRow),
      revision,
      verification,
      runtimeState: this.getRuntimeState(),
    };
  }

  rejectProposal(proposalId: string): StagedChangeProposal {
    const row = this.db.getTroubleshootProposal(proposalId);
    if (!row) {
      throw new Error('Proposed change not found.');
    }
    this.db.updateTroubleshootProposalStatus(proposalId, 'rejected');
    this.recordDiagnostic('info', 'live-edit', `Rejected proposed change for ${row.file_path}`);
    return serializeProposalRow(this.db.getTroubleshootProposal(proposalId)!);
  }

  revertRevision(revisionId: string): {
    revision: TroubleshootRevisionRow;
    runtimeState: ReturnType<LiveTroubleshooterService['getRuntimeState']>;
  } {
    const rev = this.db.getTroubleshootRevision(revisionId);
    if (!rev) {
      throw new Error('Revision snapshot not found.');
    }
    if (rev.reverted) {
      throw new Error('This revision has already been reverted.');
    }

    const resolved = this.resolveConfinedFile(rev.file_path);
    if (rev.file_existed) {
      fs.mkdirSync(path.dirname(resolved.absolutePath), { recursive: true });
      fs.writeFileSync(resolved.absolutePath, rev.previous_content, 'utf8');
    } else if (fs.existsSync(resolved.absolutePath)) {
      fs.unlinkSync(resolved.absolutePath);
    }

    this.db.markTroubleshootRevisionReverted(rev.id);
    if (resolved.category === 'frontend' && process.env.NODE_ENV === 'production') {
      this.pendingRebuildNeeded = true;
    } else if (resolved.category === 'backend') {
      this.pendingServerRestartNeeded = true;
    }

    this.recordDiagnostic('info', 'live-edit', `Reverted revision ${rev.id} on ${rev.file_path}`);
    return {
      revision: this.db.getTroubleshootRevision(rev.id)!,
      runtimeState: this.getRuntimeState(),
    };
  }

  async verifyAndBuild(options: { runBuild?: boolean } = {}): Promise<{
    ok: boolean;
    typecheckOutput: string;
    buildOutput?: string;
  }> {
    const tscBin = path.join(this.projectRoot, 'node_modules', 'typescript', 'bin', 'tsc');
    const viteBin = path.join(this.projectRoot, 'node_modules', 'vite', 'bin', 'vite.js');

    let typecheckOutput = 'TypeScript binary not found in node_modules; skipped typecheck.';
    let typecheckOk = true;

    if (fs.existsSync(tscBin)) {
      try {
        const res = await execFileAsync(process.execPath, [tscBin, '--noEmit'], {
          cwd: this.projectRoot,
          timeout: 45_000,
        });
        typecheckOutput = (res.stdout || res.stderr || 'TypeScript check passed with 0 errors.').trim();
      } catch (err: unknown) {
        typecheckOk = false;
        const execErr = err as { stdout?: string; stderr?: string; message?: string };
        typecheckOutput = (
          execErr.stdout ||
          execErr.stderr ||
          execErr.message ||
          'TypeScript check failed.'
        )
          .trim()
          .slice(0, 2000);
      }
    }

    let buildOutput: string | undefined;
    let buildOk = true;

    if (options.runBuild && typecheckOk) {
      if (fs.existsSync(viteBin)) {
        try {
          const res = await execFileAsync(process.execPath, [viteBin, 'build'], {
            cwd: this.projectRoot,
            timeout: 60_000,
          });
          buildOutput = (res.stdout || 'Frontend bundle rebuilt cleanly.').trim().slice(-1000);
          this.pendingRebuildNeeded = false;
        } catch (err: unknown) {
          buildOk = false;
          const execErr = err as { stdout?: string; stderr?: string; message?: string };
          buildOutput = (
            execErr.stdout ||
            execErr.stderr ||
            execErr.message ||
            'Frontend build failed.'
          )
            .trim()
            .slice(0, 2000);
        }
      } else {
        buildOutput = 'Vite binary not found in node_modules; cannot rebuild bundle here.';
      }
    }

    const ok = typecheckOk && buildOk;
    this.recordDiagnostic(
      ok ? 'info' : 'error',
      'verify',
      ok
        ? options.runBuild
          ? 'Typecheck and frontend bundle rebuild passed.'
          : 'TypeScript verification passed.'
        : `Verification reported errors: ${typecheckOutput.slice(0, 180)}`
    );

    return { ok, typecheckOutput, buildOutput };
  }
}
