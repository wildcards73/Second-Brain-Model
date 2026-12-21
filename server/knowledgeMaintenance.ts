import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import type { LocalBrainDatabase, VaultDocRow } from './db.ts';
import type { VaultManager } from './vaultManager.ts';
import { parseMarkdownNote, resolveVaultPath, sha256 } from './vaultManager.ts';
import type { SecurityManager } from './security.ts';
import { redactSensitiveText } from './security.ts';
import { vaultHash } from './researchStorage.ts';
import { extractReadablePage, safePublicFetch } from './crawler.ts';
import type { installSecondBrainMcp } from './secondBrainMcp.ts';
import type { MaintenanceDetail, MaintenanceNote, MaintenanceOverview, MaintenancePreview, MaintenanceSource } from '../src/types/maintenance.ts';

const MAX_NOTE_BYTES = 256 * 1024;
const MAX_PAGE_BYTES = 1024 * 1024;
const DAY = 86_400_000;
type Review = { interval_days: number | null; queued: number; reviewed_at: string | null; reviewed_hash: string | null };
type Check = { baseline_hash: string | null; observed_hash: string | null; checked_at: string; successful_at: string | null; status: MaintenanceSource['status'] };
const interval = z.number().int().min(1).max(365);
const identity = z.object({ vaultId: z.string().length(64), contentHash: z.string().min(1).max(128) });
const reviewInput = identity.extend({ findings: z.string().max(12000), sources: z.array(z.string().max(2048)).max(10), at: z.string().datetime() });
const hash = (s: string) => createHash('sha256').update(s,'utf8').digest('hex');
const fail = (message: string): never => { throw new Error(message); };

// URLs are not sent or opened until an explicit source-check action.
// Exclude credentialed and query-bearing URLs (which can carry tokens).
export function maintenanceUrls(body: string): string[] {
  const found = new Set<string>();
  for (const match of body.matchAll(/https?:\/\/[^\s<>"'`\])}]+/gi)) {
    try {
      const url = new URL(match[0].replace(/[.,;:!?]+$/, ''));
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.href.length > 2048) continue;
      url.hash = '';
      if (redactSensitiveText(url.href) !== url.href) continue;
      found.add(url.href);
      if (found.size >= 20) break;
    } catch { /* Ignore unsupported citations. */ }
  }
  return [...found];
}
export function freshness(review: Review | undefined, currentHash: string, days: number, now = Date.now()) {
  const dueAt = review?.reviewed_at ? new Date(Date.parse(review.reviewed_at) + days * DAY).toISOString() : null;
  const status = !review?.reviewed_at ? 'unreviewed' : review.reviewed_hash !== currentHash ? 'changed' : Date.parse(dueAt!) <= now ? 'due' : 'current';
  return { status, dueAt } as const;
}

async function fetchText(url: string) {
  // No crawl, no redirects, no cookies or headers from the note.
  const { response, finalUrl } = await safePublicFetch(url, { maxRedirects: 0, timeoutMs: 10000 });
  if (!response.ok || !response.body) { await response.body?.cancel(); throw new Error('Source unavailable.'); }
  const type = response.headers.get('content-type') || '';
  if (!/^(text\/html|application\/xhtml\+xml|text\/plain)(?:;|$)/i.test(type)) {
    await response.body.cancel(); throw new Error('Unsupported source format.');
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > MAX_PAGE_BYTES) throw new Error('Source exceeded the one-megabyte limit.');
      chunks.push(chunk.value);
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  const text = Buffer.concat(chunks).toString('utf8');
  const readable = type.startsWith('text/plain') ? text : extractReadablePage(text, finalUrl).rawText;
  if (!readable.trim()) throw new Error('No readable source text.');
  return readable.trim().slice(0,32000);
}

export function installKnowledgeMaintenance(
  app: Express, db: LocalBrainDatabase, vault: VaultManager, security: SecurityManager,
  context: ReturnType<typeof installSecondBrainMcp>,
  sameOrigin: (req: Request, res: Response) => boolean,
  readSource: (url: string) => Promise<string> = fetchText,
) {
  db.db.exec(`
    CREATE TABLE IF NOT EXISTS maintenance_preferences (vault_id TEXT PRIMARY KEY, default_days INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS maintenance_notes (
      vault_id TEXT NOT NULL, note_id TEXT NOT NULL, interval_days INTEGER,
      queued INTEGER NOT NULL DEFAULT 0, reviewed_at TEXT, reviewed_hash TEXT,
      PRIMARY KEY(vault_id,note_id)
    );
    CREATE TABLE IF NOT EXISTS maintenance_history (
      id INTEGER PRIMARY KEY, vault_id TEXT NOT NULL, note_id TEXT NOT NULL,
      at TEXT NOT NULL, outcome TEXT NOT NULL, content_hash TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS maintenance_history_note ON maintenance_history(vault_id,note_id,id);
    CREATE TABLE IF NOT EXISTS maintenance_source_checks (
      vault_id TEXT NOT NULL, note_id TEXT NOT NULL, url_hash TEXT NOT NULL,
      baseline_hash TEXT, observed_hash TEXT, checked_at TEXT NOT NULL, successful_at TEXT, status TEXT NOT NULL,
      PRIMARY KEY(vault_id,note_id,url_hash)
    );
  `);
  const active = () => vaultHash(vault);
  const defaultDays = () => (db.db.prepare('SELECT default_days FROM maintenance_preferences WHERE vault_id=?').get(active()) as { default_days: number } | undefined)?.default_days ?? 30;
  const reviewRow = (id: string) => db.db.prepare('SELECT * FROM maintenance_notes WHERE vault_id=? AND note_id=?').get(active(), id) as Review | undefined;
  const eligible = (doc: VaultDocRow, ctx: ReturnType<typeof context>) => doc.searchable && doc.file_type === 'markdown' && /\.(md|markdown)$/i.test(doc.relative_path) && !ctx.isHiddenPath(doc.relative_path);
  const noteView = (doc: VaultDocRow): MaintenanceNote => {
    const review = reviewRow(doc.id);
    const days = review?.interval_days ?? defaultDays();
    return { id: doc.id, title: doc.title, path: doc.relative_path, contentHash: doc.content_hash, updatedAt: doc.updated_at,
      intervalDays: days, customInterval: review?.interval_days != null,
      sourceAttention: Boolean(db.db.prepare("SELECT 1 FROM maintenance_source_checks WHERE vault_id=? AND note_id=? AND status IN ('changed','unavailable') LIMIT 1").get(active(),doc.id)), reviewedAt: review?.reviewed_at ?? null, queued: Boolean(review?.queued), ...freshness(review, doc.content_hash, days) };
  };
  function live(id: string, expected?: { vaultId: string; contentHash: string }) {
    if (vault.getActiveVaultConfig().isSampleVault) fail('Open a local vault to use Knowledge Maintenance.');
    if (expected && expected.vaultId !== active()) fail('The active vault changed. Refresh the review.');
    const ctx = context();
    const doc = db.getVaultDocById(id);
    if (!doc || !eligible(doc, ctx)) return fail('Note is not available for this review.');
    const file = resolveVaultPath(vault.getActiveVaultConfig().vaultPath, doc.relative_path);
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_NOTE_BYTES) fail('Only local Markdown notes up to 256 KB are supported.');
    const bytes = fs.readFileSync(file);
    const raw = bytes.toString('utf8');
    if (!Buffer.from(raw, 'utf8').equals(bytes) || sha256(raw) !== doc.content_hash || (expected && expected.contentHash !== doc.content_hash))
      fail('The note changed since indexing or preview. Refresh Index in Vault Search, then review again.');
    const parsed = parseMarkdownNote(raw, doc.relative_path);
    const urls = maintenanceUrls([typeof parsed.frontmatter.sourceUrl === 'string' ? parsed.frontmatter.sourceUrl : '', parsed.body].join('\n'));
    return { doc, file, raw, body: parsed.body, urls, networkAllowed: Boolean(ctx.read(doc)) };
  }
  const sourceRow = (id: string, url: string) => db.db.prepare('SELECT * FROM maintenance_source_checks WHERE vault_id=? AND note_id=? AND url_hash=?').get(active(), id, hash(url)) as Check | undefined;
  const sourceView = (id: string, url: string): MaintenanceSource => {
    const check = sourceRow(id, url);
    return { url, status: check?.status ?? 'not_checked', checkedAt: check?.checked_at ?? null, successfulAt: check?.successful_at ?? null };
  };
  const detail = (id: string): MaintenanceDetail => {
    const found = live(id);
    return { note: noteView(found.doc), body: found.body, sources: found.urls.map(url => sourceView(id,url)), networkAllowed: found.networkAllowed,
      history: db.db.prepare('SELECT at,outcome FROM maintenance_history WHERE vault_id=? AND note_id=? ORDER BY id DESC LIMIT 30').all(active(), id) as MaintenanceDetail['history'] };
  };
  function preview(id: string, input: z.infer<typeof reviewInput>): MaintenancePreview {
    const found = live(id, input);
    if (input.sources.some(url => !found.urls.includes(url))) fail('Select only citations from the current note.');
    const findings = input.findings.trim();
    // A preview is tied to the exact vault, note bytes, findings and sources.
    const nl = found.raw.includes('\r\n') ? '\r\n' : '\n';
    const append = findings ? [ '', '', '## Knowledge review — ' + input.at.slice(0,10), '', findings.replace(/\r?\n/g,nl),
      ...(input.sources.length ? ['', 'Sources reviewed:', ...input.sources.map(url => '- ' + url)] : []), '' ].join(nl) : '';
    if (Buffer.byteLength(found.raw + append) > MAX_NOTE_BYTES) fail('The updated note would exceed 256 KB.');
    const acknowledgedSources = input.sources.filter(url => { const check = sourceRow(id,url); return check?.observed_hash && check.status !== 'unavailable'; });
    return { token: hash(JSON.stringify({ id, ...input, originalHash: hash(found.raw), lastReview: reviewRow(id)?.reviewed_at ?? null, append, acknowledgedSources, checks: acknowledgedSources.map(url => sourceRow(id,url)) })), at: input.at, append, acknowledgedSources };
  }
  const route = (handler: (req: Request, res: Response) => void | Promise<void>) => async (req: Request, res: Response) => {
    if (!sameOrigin(req,res)) return;
    try {
      if (security.isLocked()) fail('Unlock Second Brain first.');
      await handler(req,res);
    } catch (error) {
      res.status(400).json({ error: error instanceof z.ZodError ? 'Invalid maintenance request.' : error instanceof Error ? error.message : 'Maintenance action failed.' });
    }
  };
  const base = '/api/maintenance';
  const overview = (): MaintenanceOverview => {
    const sample = vault.getActiveVaultConfig().isSampleVault;
    const ctx = context();
    const notes = sample ? [] : db.listVaultDocs().filter(doc => eligible(doc,ctx)).map(noteView);
    return { vaultId: active(), defaultDays: defaultDays(), sample, notes };
  };
  app.get(base, route((_req,res) => { res.json(overview()); }));
  app.post(base+'/preferences', route((req,res) => {
    const input = z.object({vaultId:z.string(),days:interval}).parse(req.body);
    if (input.vaultId !== active() || vault.getActiveVaultConfig().isSampleVault) fail('Switch to the selected local vault.');
    db.db.prepare('INSERT INTO maintenance_preferences VALUES (?,?) ON CONFLICT(vault_id) DO UPDATE SET default_days=excluded.default_days').run(active(),input.days);
    res.json({ok:true});
  }));
  app.get(base+'/:id', route((req,res)=>{ res.json(detail(req.params.id)); }));
  app.post(base+'/:id/settings', route((req,res) => {
    const input = identity.extend({days:interval.nullable(),queued:z.boolean()}).parse(req.body);
    live(req.params.id,input);
    db.db.prepare(`INSERT INTO maintenance_notes(vault_id,note_id,interval_days,queued) VALUES(?,?,?,?)
      ON CONFLICT(vault_id,note_id) DO UPDATE SET interval_days=excluded.interval_days,queued=excluded.queued`).run(active(),req.params.id,input.days,Number(input.queued));
    res.json(detail(req.params.id));
  }));

  // Limit to one explicit fetch at a time; recheck identity and privacy after I/O.
  let checking = false;
  app.post(base+'/:id/check', route(async (req,res) => {
    const input = identity.extend({url:z.string().max(2048),confirmed:z.literal(true)}).parse(req.body);
    const id = req.params.id, found = live(id,input);
    if (!found.networkAllowed || !found.urls.includes(input.url)) fail('Source checks are blocked for this note or citation.');
    if (checking) fail('A source check is already running.');
    const previous = sourceRow(id,input.url);
    checking = true;
    try {
      let readable: string | null = null;
      try { readable = await readSource(input.url); } catch { /* Failed attempts never advance successfulAt or baseline. */ }
      if (security.isLocked() || (security.isConfigured() && !security.validateSession(req.headers.authorization,false)) || !live(id,input).networkAllowed) fail('The vault or privacy state changed during the source check.');
      const at = new Date().toISOString();
      const observed = readable === null ? previous?.observed_hash ?? null : hash(readable);
      const baseline = previous?.baseline_hash ?? observed;
      const status = readable === null ? 'unavailable' : !previous?.baseline_hash ? 'baseline' : observed === baseline ? 'unchanged' : 'changed';
      db.db.prepare(`INSERT OR REPLACE INTO maintenance_source_checks VALUES(?,?,?,?,?,?,?,?)`)
        .run(active(),id,hash(input.url),baseline,observed,at,readable === null ? previous?.successful_at ?? null : at,status);
      res.json({ source: sourceView(id,input.url), excerpt: readable === null ? null : redactSensitiveText(readable.slice(0,12000)) });
    } finally { checking = false; }
  }));
  app.post(base+'/:id/preview',route((req,res)=>{
    const input=reviewInput.omit({at:true}).parse(req.body);
    res.json(preview(req.params.id,{...input,at:new Date().toISOString()}));
  }));
  app.post(base+'/:id/approve',route((req,res)=>{
    const input=reviewInput.parse(req.body), id=req.params.id;
    if (req.body.confirmed !== true || Date.now()-Date.parse(input.at)>15*60*1000 || Date.parse(input.at)>Date.now()+1000)
      fail('Explicit approval of a current preview is required.');
    const plan=preview(id,input);
    if(req.body.token!==plan.token) fail('The review changed after preview. Preview again.');
    const found=live(id,input);
    let nextHash=sha256(found.raw);
    if (plan.append) {
      const next=found.raw+plan.append;
      const temporary=path.join(path.dirname(found.file),'.maintenance-'+randomUUID()+'.tmp');
      try {
        fs.writeFileSync(temporary,next,{flag:'wx',encoding:'utf8',mode:fs.statSync(found.file).mode&0o777});
        if (live(id,input).raw!==found.raw) fail('Note changed during review.');
        fs.renameSync(temporary,found.file);
      } finally { if(fs.existsSync(temporary)) fs.unlinkSync(temporary); }
      nextHash=sha256(next);
      vault.refreshIndex();
    }
    const at=new Date().toISOString();
    db.db.exec('BEGIN');
    try {
      db.db.prepare(`INSERT INTO maintenance_notes(vault_id,note_id,queued,reviewed_at,reviewed_hash) VALUES(?,?,0,?,?)
        ON CONFLICT(vault_id,note_id) DO UPDATE SET queued=0,reviewed_at=excluded.reviewed_at,reviewed_hash=excluded.reviewed_hash`).run(active(),id,at,nextHash);
      db.db.prepare('INSERT INTO maintenance_history(vault_id,note_id,at,outcome,content_hash) VALUES(?,?,?,?,?)').run(active(),id,at,plan.append?'appended':'reviewed',nextHash);
      // Acknowledge only sources explicitly selected in the approved review and successfully checked.
      // Remove obsolete tracking if the citation is no longer in the reviewed note.
      const retained = new Set(found.urls.map(hash));
      const checks=db.db.prepare('SELECT url_hash FROM maintenance_source_checks WHERE vault_id=? AND note_id=?').all(active(),id) as {url_hash:string}[];
      for (const check of checks) if (!retained.has(check.url_hash)) db.db.prepare('DELETE FROM maintenance_source_checks WHERE vault_id=? AND note_id=? AND url_hash=?').run(active(),id,check.url_hash);
      for(const url of plan.acknowledgedSources) db.db.prepare(`UPDATE maintenance_source_checks SET baseline_hash=observed_hash,status='unchanged'
        WHERE vault_id=? AND note_id=? AND url_hash=? AND status!='unavailable' AND observed_hash IS NOT NULL`).run(active(),id,hash(url));
      db.db.exec('COMMIT');
    } catch(error) { db.db.exec('ROLLBACK'); throw error; }
    res.json(detail(id));
  }));
  const decisionHistory = (snapshot: MaintenanceOverview): import('../src/types/approvals').ApprovalSummary['maintenanceHistory'] => {
    if (snapshot.sample) return [];
    const notes = new Map(snapshot.notes.map(note => [note.id, note.title]));
    const rows = db.db.prepare('SELECT note_id AS id, at, outcome FROM maintenance_history WHERE vault_id=? ORDER BY id DESC LIMIT 100').all(active()) as unknown as {id:string;at:string;outcome:'reviewed'|'appended'}[];
    return rows.filter(row => notes.has(row.id)).map(row => ({...row,title:notes.get(row.id)!}));
  };
  return { overview, decisionHistory };
}
