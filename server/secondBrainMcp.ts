import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response, NextFunction } from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import type { LocalBrainDatabase, VaultDocRow } from './db.ts';
import { activeReviewTask, assertReviewTask, assertReviewNoteBudget, recordReview, recordUnlinkedAttempt, reviewBinding, reviewFingerprint } from './organizerReview.ts';
import { assertStorageTask, storageReceipt, recordStorage, confirmStorageRead } from './researchStorage.ts';
import { folderToDomainId, STARTER_FOLDERS, parseMarkdownNote, resolveVaultPath, sha256, type VaultManager } from './vaultManager.ts';
import { redactSensitiveText, type SecurityManager } from './security.ts';
import type { BrainState, BrainNode } from '../src/types/brain.ts';

const KEY = 'secondBrainMcpConfig';
const tools = [
  { name: 'get_system_status', description: 'Check Second Brain connectivity and vault mode.', write: false },
  { name: 'search_knowledge', description: 'Search indexed Markdown notes and saved knowledge-map notes.', write: false },
  { name: 'get_note', description: 'Read an accessible note by ID and content hash. Include researchTaskId for a required research readback.', write: false },
  { name: 'list_folders', description: 'List vault folders containing accessible Markdown notes.', write: false },
  { name: 'create_note', description: 'Create an attributed Markdown note in an existing starter folder; check accessible notes for duplicates. For required research storage, include researchTaskId.', write: true },
  { name: 'update_note', description: 'Append an attributed update to an existing Markdown note using its current content hash. Include researchTaskId for required research storage.', write: true },
] as const;
type StandardToolName = typeof tools[number]['name'];
type ToolName = StandardToolName | 'list_notes';
type Config = { enabled: boolean; readOnly: boolean; allowedTools: StandardToolName[]; tokenHash?: string; organizerTokenHash?: string };
const initial = (): Config => ({ enabled: false, readOnly: true, allowedTools: tools.map(t => t.name) });
const digest = (value: string) => crypto.createHash('sha256').update(value).digest('hex');
const normalize = (value: string) => value.trim().toLowerCase().replace(/^#+/, '').replace(/\s+/g, '-');
const canonicalPath = (value: string) => value.replaceAll('\\', '/').toLowerCase();
const safeList = (value: unknown): string[] => Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
const fromJson = (value: string) => safeList(JSON.parse(value || '[]'));
const singleLine = z.string().trim().min(1).max(200).refine(v => !/[\r\n\0]/.test(v), 'Single line required');
const bodyText = z.string().trim().min(1).max(24000).refine(v => !v.includes('\0'), 'Invalid note content');
const idSchema = z.string().min(1).max(300);
const taskReference = z.string().uuid().optional();
const comparable = (text: string) => text.replace(/\r\n/g, '\n').trim();
const comparableTitle = (text: string) => comparable(text).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');
const noteText = (body: string, title: string) => {
  const first = body.split('\n')[0];
  return comparableTitle(first.replace(/^#\s+/, '')) === comparableTitle(title) && /^#\s+/.test(first)
    ? body.slice(first.length).trim() : body.trim();
};
const MAX_NOTE_BYTES = 256 * 1024;

function localRequest(req: Request): boolean {
  // Never trust forwarded headers, even if the app is running behind a proxy.
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress || '')) return false;
  const host = req.headers.host || '';
  return /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)
    && !req.headers['x-forwarded-host'] && !req.headers['x-forwarded-for']
    && req.headers['sec-fetch-site'] !== 'cross-site';
}

interface AccessibleNote {
  id: string; kind: 'vault' | 'graph'; title: string; summary: string; tags: string[];
  domainId: string; body: string; updatedAt: string; contentHash?: string; relativePath?: string;
}

function readMcpConfig(db: LocalBrainDatabase): Config {
  try {
    const raw = db.getConfig(KEY);
    return raw ? { ...initial(), ...JSON.parse(raw) } : initial();
  } catch { return initial(); }
}

export function organizerMcpProblem(db: LocalBrainDatabase): string | undefined {
  const c = readMcpConfig(db);
  if (!c.enabled || !c.organizerTokenHash) return 'Enable MCP and generate the dedicated read-only Organizer token in Settings > MCP before starting.';
  if (!['get_system_status', 'list_folders', 'search_knowledge', 'get_note'].every(name => c.allowedTools.includes(name as StandardToolName))) return 'Enable the four read tools in Settings > MCP to run an organization review.';
  // This validates the local endpoint, not the remote profile's configured credentials.
}

export function installSecondBrainMcp(app: Express, db: LocalBrainDatabase, vault: VaultManager, security: SecurityManager) {
  const config = () => readMcpConfig(db);
  const save = (value: Config) => db.setConfig(KEY, JSON.stringify(value));
  // The dedicated organizer endpoint never inherits the primary token's write access.
  // Inventory follows the existing search permission and is not published on /mcp.
  const permitted = (c: Config, name: ToolName, organizer = false) =>
    name === 'list_notes' ? organizer && c.allowedTools.includes('search_knowledge')
      : c.allowedTools.includes(name) && (!(organizer || c.readOnly) || !tools.find(t => t.name === name)?.write);
  let lastSeen: string | null = null;
  let organizerLastSeen: string | null = null;
  const audit = (action: string, ok: boolean) => db.recordSecurityAuditEvent({
    eventType: 'second_brain_mcp', severity: ok ? 'info' : 'warn',
    summary: `MCP ${action}: ${ok ? 'success' : 'blocked or failed'}`,
  });
  const state = () => {
    const c = config();
    return { enabled: c.enabled, readOnly: c.readOnly, tokenConfigured: Boolean(c.tokenHash),
      organizerTokenConfigured: Boolean(c.organizerTokenHash), organizerLastSeen,
      locked: security.isLocked(), privacyBlocked: security.getPolicy().blockAllCloudAi,
      lastSeen, tools: tools.map(t => ({ ...t, allowed: c.allowedTools.includes(t.name), available: permitted(c, t.name) })),
      activity: db.listSecurityAuditEvents(200).filter(e => e.event_type === 'second_brain_mcp').slice(0, 15)
        .map(e => ({ at: e.created_at, summary: e.summary, severity: e.severity })) };
  };
  const admin = (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (!localRequest(req) || (origin && origin !== `http://${req.headers.host}` && origin !== `https://${req.headers.host}`)) {
      res.status(403).json({ error: 'MCP settings are available only from the local Second Brain UI.' }); return;
    }
    res.setHeader('Cache-Control', 'no-store');
    next();
  };
  app.get('/api/mcp/status', admin, (_req, res) => { res.json(state()); });
  app.put('/api/mcp/config', admin, (req, res) => {
    const parsed = z.object({ enabled: z.boolean(), readOnly: z.boolean(), allowedTools: z.array(z.enum(tools.map(t => t.name) as [StandardToolName, ...StandardToolName[]])).max(tools.length) }).strict().safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid MCP settings.' }); return; }
    const old = config();
    if (parsed.data.enabled && !old.tokenHash && !old.organizerTokenHash) { res.status(400).json({ error: 'Generate a primary or organizer MCP access token before enabling the server.' }); return; }
    save({ ...old, ...parsed.data, allowedTools: [...new Set(parsed.data.allowedTools)] });
    if (!parsed.data.enabled) { lastSeen = null; organizerLastSeen = null; }
    audit('settings updated', true);
    res.json(state());
  });
  app.post('/api/mcp/rotate-token', admin, (_req, res) => {
    const token = crypto.randomBytes(32).toString('hex');
    save({ ...config(), tokenHash: digest(token) });
    lastSeen = null;
    audit('access token rotated', true);
    res.json({ ...state(), token });
  });

  app.post('/api/mcp/organizer/rotate-token', admin, (_req, res) => {
    const token = crypto.randomBytes(32).toString('hex');
    save({ ...config(), organizerTokenHash: digest(token) });
    organizerLastSeen = null;
    audit('organizer access token rotated', true);
    res.json({ ...state(), token });
  });
  app.post('/api/mcp/organizer/revoke-token', admin, (req, res) => {
    if (req.body?.confirmed !== true) { res.status(400).json({ error: 'Confirm revoking organizer access.' }); return; }
    const { organizerTokenHash: _removed, ...rest } = config();
    save({ ...rest, enabled: rest.enabled && Boolean(rest.tokenHash) });
    organizerLastSeen = null;
    audit('organizer access revoked', true);
    res.json(state());
  });

  // Treat every connected AI as remote: Hermes may route to a cloud model.
  // Never publish simulation data, profile fields, connected paths, or raw files.
  function context() {
    const policy = security.getPolicy();
    const workspaces: BrainState[] = [];
    for (const mode of ['my-brain', 'simulation']) {
      const raw = db.getConfig(`brainWorkspace:${mode}`);
      if (raw) {
        const actual = JSON.parse(security.decryptTextIfEncrypted(raw));
        if (!actual || !Array.isArray(actual.nodes) || !Array.isArray(actual.domains)) throw new Error('Workspace unavailable.');
        workspaces.push(actual);
      } else if (mode === 'my-brain') workspaces.push({ nodes: [], domains: [] } as unknown as BrainState);
    }
    const protectedDomains = new Set(policy.localOnlyDomainIds);
    const protectedNodes = new Set(policy.localOnlyNodeIds);
    const hiddenPaths = new Set<string>();
    for (const ws of workspaces) {
      for (const d of ws.domains) if (d.privateLocalOnly) protectedDomains.add(d.id);
      for (const n of ws.nodes) if (n.privateLocalOnly) protectedNodes.add(n.id);
      for (const rel of safeList(ws.hiddenVaultPaths)) hiddenPaths.add(canonicalPath(rel));
    }
    // A private parent also protects its descendants.
    let changed = true;
    while (changed) {
      changed = false;
      for (const ws of workspaces) for (const d of ws.domains) {
        if (d.parentDomainId && protectedDomains.has(d.parentDomainId) && !protectedDomains.has(d.id)) {
          protectedDomains.add(d.id); changed = true;
        }
      }
    }
    const blockedTags = new Set(policy.localOnlyTags.map(normalize));
    const safe = (domainId: string, tags: string[], text: string, id?: string) =>
      !policy.blockAllCloudAi && !protectedDomains.has(domainId) && (!id || !protectedNodes.has(id))
      && ![...tags, ...(text.match(/#[\p{L}\p{N}_-]+/gu) || [])].some(tag => blockedTags.has(normalize(tag)));
    const safeNode = (n: BrainNode) => !n.privateLocalOnly && safe(n.domainId, safeList(n.tags), [n.title, n.summary, n.content].join('\n'), n.id);
    const graph = (n: BrainNode): AccessibleNote | null => {
      if (n.kind === 'core' || n.ingestionMode === 'connected-reference' || n.vaultRelativePath || !safeNode(n)) return null;
      return { id: 'graph:' + n.id, kind: 'graph', title: n.title, summary: n.summary, tags: safeList(n.tags), domainId: n.domainId, body: n.content, updatedAt: n.updatedAt };
    };
    const read = (doc: VaultDocRow): AccessibleNote | null => {
      try {
        if (!doc.searchable || doc.file_type !== 'markdown' || !/\.(md|markdown)$/i.test(doc.relative_path)
          || hiddenPaths.has(canonicalPath(doc.relative_path))) return null;
        const abs = resolveVaultPath(vault.getActiveVaultConfig().vaultPath, doc.relative_path);
        const stat = fs.statSync(abs);
        if (!stat.isFile() || stat.size > MAX_NOTE_BYTES) return null;
        const raw = fs.readFileSync(abs, 'utf8');
        const current = parseMarkdownNote(raw, doc.relative_path);
        const fm = current.frontmatter;
        // Do not leak stale excerpts or metadata after external edits. Refresh in Vault Search first.
        if (sha256(raw) !== doc.content_hash || fm.privateLocalOnly === true) return null;
        const domain = typeof fm.domainId === 'string' ? fm.domainId : doc.domain_id;
        const tags = [...new Set([...fromJson(doc.tags_json), ...safeList(fm.tags)])];
        if (!safe(doc.domain_id, tags, raw, doc.id) || !safe(domain, tags, raw, doc.id)) return null;
        if (workspaces.some(ws => ws.nodes.some(n =>
          (n.id === doc.id || (n.vaultRelativePath && canonicalPath(n.vaultRelativePath) === canonicalPath(doc.relative_path))) && !safeNode(n)))) return null;
        return { id: doc.id, kind: 'vault', title: current.title, summary: doc.summary, tags, domainId: domain,
          body: current.body, updatedAt: doc.updated_at, contentHash: doc.content_hash, relativePath: doc.relative_path };
      } catch { return null; }
    };
    return { read, graph, safe, isHiddenPath: (relativePath: string) => hiddenPaths.has(canonicalPath(relativePath)), nodes: vault.getActiveVaultConfig().isSampleVault ? [] : workspaces[0].nodes };
  }
  const publicResult = (value: unknown) => {
    const text = JSON.stringify(value, (_key, val) => typeof val === 'string' ? redactSensitiveText(val) : val);
    return { content: [{ type: 'text' as const, text }] };
  };
  const genericFailure = (message: string) => ({ isError: true, content: [{ type: 'text' as const, text: message }] });
  const guarded = <T>(name: ToolName, tokenHash: string, organizer: boolean, fn: (args: T) => unknown) => (args: T) => {
    const c = config();
    const action = organizer ? 'organizer ' + name : name;
    if (!c.enabled || (organizer ? c.organizerTokenHash : c.tokenHash) !== tokenHash || !permitted(c, name, organizer) || security.isLocked() || security.getPolicy().blockAllCloudAi) {
      audit(action, false); return genericFailure('MCP tool unavailable or blocked by Second Brain settings.');
    }
    try {
      const suppliedId = organizer && args && typeof args === 'object' && 'organizerTaskId' in args ? (args as {organizerTaskId?:string}).organizerTaskId : undefined;
      const active = organizer ? activeReviewTask(db,security) : undefined;
      let taskId: string | undefined;
      let binding: string | undefined;
      if (active) {
        const reject = (message: string): never => {
          recordUnlinkedAttempt(db,active.id,name);
          throw new ToolError(message);
        };
        if (suppliedId && suppliedId !== active.id) reject('Organizer task reference does not match the active review.');
        let noteLimit:number;
        try { noteLimit=assertReviewTask(db,security,vault,active.id); }
        catch (error) { reject(error instanceof Error ? error.message : 'Organizer review is unavailable.'); }
        const fingerprint = reviewFingerprint(active.id,tokenHash);
        const bound = reviewBinding(db,active.id);
        if (!bound) {
          if (name !== 'get_system_status' || suppliedId !== active.id) reject('Review not bound. First call get_system_status with the exact organizerTaskId from the task instructions.');
        } else if (bound !== fingerprint) {
          reject('Organizer credential changed during this review. Stop and start a fresh review.');
        }
        if(name==='get_note') {
          const id=(args as {id:string}).id;
          try{assertReviewNoteBudget(db,active.id,id,noteLimit!);}
          catch(error){throw new ToolError(error instanceof Error?error.message:'Organizer note budget unavailable.');}
        }
        taskId = active.id;
        binding = fingerprint;
      } else if (suppliedId) {
        throw new ToolError('Organizer task reference is not active.');
      }
      const result = fn(args);
      if (taskId && binding) recordReview(db,taskId,name,args,result,binding);
      audit(action, true);
      // Standalone Desktop responses stay unchanged.
      return publicResult(taskId && name==='get_system_status'
        ? {...(result as object), organizerTaskId:taskId, reviewSessionBound:true, reviewInstruction:'Review bound. Omit organizerTaskId from subsequent reads. Use the actual note IDs returned by list_notes.'}
        : result);
    } catch (error) {
      audit(action, false);
      return genericFailure(error instanceof ToolError ? error.message : 'Tool could not complete the request.');
    }
  };
  class ToolError extends Error {}
  const checkTask = (taskId?: string, noteId?: string) => {
    try { assertStorageTask(db, security, vault, taskId, noteId); }
    catch (error) { throw new ToolError(error instanceof Error ? error.message : 'Invalid research task reference.'); }
  };
  const build = (c: Config, organizer: boolean, tokenHash: string) => {
    const server = new McpServer({ name: organizer ? 'second-brain-organizer' : 'second-brain', version: '1.0.0' });
    const guard = <T>(name: ToolName, fn: (args: T) => unknown) => guarded(name, tokenHash, organizer, fn);
    const annotation = (name: ToolName) => ({ readOnlyHint: !tools.find(t => t.name === name)?.write, destructiveHint: false, openWorldHint: false });
    // Stable optional schema: the first Agent Center status call requires an
    // explicit ID in the handler, subsequent reads inherit the active binding.
    const reviewArg: z.ZodRawShape = organizer ? { organizerTaskId: taskReference.describe('Required only to bind the first get_system_status call of an Agent Center review. After binding, omit. Standalone calls omit when no review is active.') } : {};
    const desc = (name: ToolName) => (name === 'list_notes' ? 'List accessible vault and knowledge-map note metadata, using nextAfter to paginate. No note content is modified.' : organizer && name==='get_note' ? 'Read an accessible note by ID.' : tools.find(t => t.name === name)!.description) + (organizer ? ' For Agent Center reviews, first bind get_system_status using organizerTaskId. After binding, omit organizerTaskId from reads.' : '');
    if (permitted(c, 'get_system_status', organizer)) server.registerTool('get_system_status', { description: desc('get_system_status'), ...(organizer ? {inputSchema: reviewArg} : {}), annotations: annotation('get_system_status') },
      guard('get_system_status', () => ({ connected: true, vaultMode: vault.getActiveVaultConfig().isSampleVault ? 'sample' : 'local', readOnly: organizer || config().readOnly, ...(organizer ? { credential: 'organizer' } : {}) })));
    if (permitted(c, 'search_knowledge', organizer)) server.registerTool('search_knowledge', {
      description: desc('search_knowledge'), inputSchema: { ...reviewArg, query: z.string().trim().min(1).max(250), limit: z.number().int().min(1).max(20).default(10) }, annotations: annotation('search_knowledge'),
    }, guard('search_knowledge', ({ query, limit }: { query: string; limit: number }) => {
      const ctx = context();
      const matches: Array<Omit<AccessibleNote, 'body'>> = [];
      const push = (n: AccessibleNote | null) => { if (n) { const { body: _body, ...meta } = n; matches.push({ ...meta, title: meta.title.slice(0, 200), summary: meta.summary.slice(0, 500), tags: meta.tags.slice(0, 20) }); } };
      for (const hit of db.searchFts(query, 100)) {
        const d = db.getVaultDocById(hit.docId); if (d) push(ctx.read(d));
        if (matches.length >= limit) break;
      }
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      for (const n of ctx.nodes) {
        if (matches.length >= limit) break;
        if (words.some(w => [n.title, n.summary, n.content, ...safeList(n.tags)].join(' ').toLowerCase().includes(w))) push(ctx.graph(n));
      }
      return { matches, note: 'Keyword search; private, stale, non-Markdown, and connected files are excluded.' };
    }));
    if (permitted(c, 'get_note', organizer)) server.registerTool('get_note', {
      description: desc('get_note'), inputSchema: { id: idSchema, ...(organizer ? reviewArg : {researchTaskId: taskReference}) }, annotations: annotation('get_note'),
    }, guard('get_note', ({ id, researchTaskId }: { id: string; researchTaskId?: string }) => {
      if (organizer && researchTaskId) throw new ToolError('Organizer access cannot confirm research storage receipts.');
      checkTask(researchTaskId, id);
      const ctx = context();
      const d = db.getVaultDocById(id);
      const n = ctx.nodes.find(n => 'graph:' + n.id === id);
      const note = d ? ctx.read(d) : n ? ctx.graph(n) : null;
      if (!note) throw new ToolError('Note not found or not available to external AI.');
      if (researchTaskId && note.contentHash && note.body.length <= 24000) confirmStorageRead(db, vault, researchTaskId, id, note.contentHash);
      return { ...note, body: note.body.slice(0, 24000), truncated: note.body.length > 24000 };
    }));
    if (permitted(c, 'list_folders', organizer)) server.registerTool('list_folders', { description: desc('list_folders'), ...(organizer ? {inputSchema: reviewArg} : {}), annotations: annotation('list_folders') },
      guard('list_folders', () => {
        const ctx = context();
        return { folders: [...new Set(db.listVaultDocs().filter(d => ctx.read(d)).map(d => d.folder))].sort().slice(0, 200) };
      }));
    if (permitted(c, 'list_notes', organizer)) server.registerTool('list_notes', {
      description: desc('list_notes'), annotations: annotation('list_notes'),
      inputSchema: { ...reviewArg, after: idSchema.optional(), limit: z.number().int().min(1).max(20).default(10) },
    }, guard('list_notes', ({ after, limit }: { after?: string; limit: number }) => {
      const ctx = context();
      // Stable ID ordering; no totals, raw offsets, or private-note identifiers.
      // Read and filter each candidate against the live file and privacy policy
      // before it can enter the page or influence the next cursor.
      const candidates = [
        ...db.listVaultDocs().map(doc => ({ id: doc.id, read: () => ctx.read(doc) })),
        ...ctx.nodes.map(node => ({ id: 'graph:' + node.id, read: () => ctx.graph(node) })),
      ].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      const notes: Array<Omit<AccessibleNote, 'body'>> = [];
      for (const candidate of candidates) {
        if (after !== undefined && candidate.id <= after) continue;
        const note = candidate.read();
        if (!note) continue;
        const { body: _body, ...meta } = note;
        notes.push({ ...meta, title: meta.title.slice(0, 200), summary: meta.summary.slice(0, 500), tags: meta.tags.slice(0, 20) });
        if (notes.length > limit) break;
      }
      const more = notes.length > limit;
      const page = notes.slice(0, limit);
      return { notes: page, nextAfter: more ? page[page.length - 1].id : null,
        note: 'Accessible, indexed, current notes only; private, stale, non-Markdown and connected-reference material is excluded. Refresh the index for external changes. Pages are not a snapshot.' };
    }));
    if (permitted(c, 'create_note', organizer)) server.registerTool('create_note', {
      description: desc('create_note'), annotations: annotation('create_note'),
      inputSchema: { title: singleLine, text: bodyText, tags: z.array(z.string().trim().min(1).max(40)).max(6).default([]),
        folder: z.enum(STARTER_FOLDERS).optional(), researchTaskId: taskReference },
    }, guard('create_note', ({ title, text, tags, folder, researchTaskId }: { title: string; text: string; tags: string[]; folder?: typeof STARTER_FOLDERS[number]; researchTaskId?: string }) => {
      checkTask(researchTaskId);
      const ctx = context();
      const target = folder || (researchTaskId ? 'Sources' : 'Inbox');
      const allTags = [...new Set(['mcp-agent', ...tags])];
      const cleanTitle = redactSensitiveText(title), cleanText = redactSensitiveText(text);
      if (!ctx.safe(folderToDomainId(target), allTags, title + '\n' + text)) throw new ToolError('Note content or destination is private.');
      if (!fs.existsSync(resolveVaultPath(vault.getActiveVaultConfig().vaultPath, target))) throw new ToolError('Create the selected starter folder in Second Brain first.');
      if (allTags.some(t => !/^[\p{L}\p{N}_-]+$/u.test(t))) throw new ToolError('Tags must contain only letters, numbers, dashes, or underscores.');
      // Compare accessible, current indexed Markdown only. Never reveal a match
      // in a hidden/private/stale note. Exact normalized body or title collision.
      const prior = researchTaskId ? storageReceipt(db, researchTaskId) : undefined;
      if (prior) throw new ToolError('Research note already recorded. Read and update that same note instead.');
      const incoming = comparable(cleanText);
      let sameTitle: AccessibleNote | undefined;
      for (const doc of db.listVaultDocs()) {
        const note = ctx.read(doc);
        if (!note) continue;
        if (comparable(noteText(note.body, note.title)) === incoming) {
          if (researchTaskId) recordStorage(db, vault, researchTaskId, note.id, note.contentHash!, 'reused');
          return { duplicatePrevented: true, match: 'exact_content', docId: note.id, title: note.title, contentHash: note.contentHash,
            message: 'Identical content already exists. Read this note rather than creating another.' };
        }
        if (!sameTitle && comparableTitle(note.title) === comparableTitle(cleanTitle)) sameTitle = note;
      }
      if (sameTitle) return { duplicatePrevented: true, match: 'same_title', docId: sameTitle.id, title: sameTitle.title, contentHash: sameTitle.contentHash,
        message: 'Same title, different content. Read this note and append only new information with its current hash.' };
      const result = vault.saveQuickNote({ title: cleanTitle, text: cleanText, tags: allTags, explicitFolder: target });
      const saved = db.getVaultDocById(result.docId);
      const note = saved && ctx.read(saved);
      if (!note?.contentHash) throw new ToolError('Note saved but could not be verified. Check it in Second Brain.');
      if (researchTaskId) recordStorage(db, vault, researchTaskId, note.id, note.contentHash, 'written');
      return { ...result, contentHash: note.contentHash };
    }));
    if (permitted(c, 'update_note', organizer)) server.registerTool('update_note', {
      description: desc('update_note'), annotations: annotation('update_note'),
      inputSchema: { id: idSchema, expectedHash: z.string().regex(/^[a-f0-9]{16}$/), text: bodyText, researchTaskId: taskReference },
    }, guard('update_note', ({ id, expectedHash, text, researchTaskId }: { id: string; expectedHash: string; text: string; researchTaskId?: string }) => {
      checkTask(researchTaskId, id);
      const ctx = context();
      const d = db.getVaultDocById(id);
      const note = d ? ctx.read(d) : null;
      if (!d || !note || !note.relativePath) throw new ToolError('Only accessible indexed Markdown vault notes can be updated.');
      if (!ctx.safe(note.domainId, note.tags, text)) throw new ToolError('Update contains private tags.');
      if (expectedHash !== note.contentHash) throw new ToolError('Note changed. Read it again before appending.');
      const abs = resolveVaultPath(vault.getActiveVaultConfig().vaultPath, note.relativePath);
      const raw = fs.readFileSync(abs, 'utf8');
      if (sha256(raw) !== expectedHash) throw new ToolError('Note changed. Refresh the vault index and read it again.');
      const at = new Date().toISOString();
      const appended = raw + `\n\n## MCP agent update · ${at}\n\n${redactSensitiveText(text)}\n`;
      if (Buffer.byteLength(appended) > MAX_NOTE_BYTES) throw new ToolError('Note would exceed the MCP size limit.');
      // Append only. Preserve existing Markdown/frontmatter and links byte-for-byte.
      fs.appendFileSync(abs, appended.slice(raw.length), 'utf8');
      vault.refreshIndex();
      db.db.prepare('UPDATE vault_docs SET updated_at = ? WHERE id = ?').run(at, id);
      const hash = sha256(appended);
      const saved = db.getVaultDocById(id);
      if (!saved || !ctx.read(saved) || saved.content_hash !== hash) throw new ToolError('Update was written but could not be verified. Check it in Second Brain.');
      if (researchTaskId) recordStorage(db, vault, researchTaskId, id, hash, 'written');
      return { id, contentHash: hash, appendedAt: at };
    }));
    return server;
  };

  // The UI uses its existing /api session; MCP uses a separate revocable token.
  // This route does not touch the UI idle timer or grant a UI session.
  const handleMcp = (organizer: boolean) => async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!localRequest(req) || req.headers.origin) { res.status(403).json({ error: 'MCP accepts direct local clients only.' }); return; }
    const c = config();
    if (!c.enabled) { res.status(503).json({ error: 'MCP disabled.' }); return; }
    const auth = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1];
    const tokenHash = organizer ? c.organizerTokenHash : c.tokenHash;
    if (!auth || !tokenHash || !/^[a-f0-9]{64}$/.test(tokenHash)
      || !crypto.timingSafeEqual(Buffer.from(digest(auth), 'hex'), Buffer.from(tokenHash, 'hex'))) {
      res.setHeader('WWW-Authenticate', 'Bearer'); res.status(401).json({ error: 'MCP authentication required.' }); return;
    }
    if (security.isLocked()) { res.status(423).json({ error: 'Unlock Second Brain first.' }); return; }
    if (security.getPolicy().blockAllCloudAi) { res.status(403).json({ error: 'Strict Local-Only AI policy blocks MCP.' }); return; }
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); res.status(405).end(); return; }
    if (Buffer.byteLength(JSON.stringify(req.body || {})) > 128 * 1024) { res.status(413).end(); return; }
    if (organizer) organizerLastSeen = new Date().toISOString(); else lastSeen = new Date().toISOString();
    const server = build(c, organizer, tokenHash);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch {
      if (!res.headersSent) res.status(500).json({ error: 'MCP request failed.' });
    } finally {
      await server.close().catch(() => {});
    }
  };
  app.all('/mcp', handleMcp(false));
  app.all('/mcp/organizer', handleMcp(true));
  // Reuse exactly the MCP privacy eligibility rules in local review approvals.
  return context;
}
