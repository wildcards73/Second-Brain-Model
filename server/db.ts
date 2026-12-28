import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';

export interface VaultDocRow {
  id: string;
  relative_path: string;
  title: string;
  domain_id: string;
  folder: string;
  summary: string;
  tags_json: string;
  links_json: string;
  annotations: string;
  source_id: string | null;
  file_type: string;
  searchable: number;
  mtime_ms: number;
  content_hash: string;
  created_at: string;
  updated_at: string;
}

export interface SearchHit {
  docId: string;
  relativePath: string;
  title: string;
  domainId: string;
  folder: string;
  summary: string;
  tags: string[];
  fileType: string;
  searchable: boolean;
  rank: number;
  snippet: string;
  matchedHeading?: string;
}

export interface FilingRuleRow {
  id: string;
  pattern: string;
  target_folder: string;
  domain_id: string;
  match_type: 'keyword' | 'prefix' | 'regex';
  enabled: number;
  source_plugin_id: string | null;
  created_at: string;
}

export interface SourceRecordRow {
  id: string;
  kind: 'web' | 'youtube';
  url: string;
  canonical_url: string;
  title: string;
  author: string;
  created_at: string;
  last_updated_at: string;
  last_checked_at: string;
  status: 'Unchanged' | 'Changes found' | 'Unavailable' | 'Needs review';
  raw_text: string;
  sections_json: string;
  comments_json: string;
  transcript_segments_json: string;
  pending_diff_json: string | null;
  cards_json: string;
  etag: string | null;
  last_modified: string | null;
  last_error: string | null;
}

export interface UsageEventRow {
  id: string;
  provider_id: string;
  model_id: string;
  requests: number;
  input_tokens: number | null;
  output_tokens: number | null;
  limit_requests: number | null;
  remaining_requests: number | null;
  limit_tokens: number | null;
  remaining_tokens: number | null;
  reset_at: string | null;
  retry_after_sec: number | null;
  limit_scope: string | null;
  source_type: 'provider_reported' | 'measured_by_app';
  created_at: string;
}

export interface ChatSessionRow {
  id: string;
  title: string;
  provider_id: string;
  model_id: string;
  created_at: string;
  updated_at: string;
}

export interface ChatMessageRow {
  id: string;
  session_id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  provider_id: string;
  model_id: string;
  citations_json: string;
  sections_json: string;
  created_at: string;
}

export interface PluginRow {
  id: string;
  name: string;
  version: string;
  min_app_version: string;
  source_url: string;
  manifest_json: string;
  permissions_json: string;
  enabled: number;
  pinned: number;
  installed_at: string;
}

export interface TroubleshootProposalRow {
  id: string;
  session_id: string;
  file_path: string;
  summary: string;
  rationale: string;
  mode: 'patch' | 'create';
  search_block: string;
  replace_block: string;
  base_hash: string;
  diff_json: string;
  patch_valid: number;
  validation_error: string | null;
  status: 'pending' | 'applied' | 'rejected';
  created_at: string;
}

export interface TroubleshootRevisionRow {
  id: string;
  proposal_id: string;
  file_path: string;
  summary: string;
  previous_content: string;
  new_content: string;
  file_existed: number;
  reverted: number;
  applied_at: string;
}

export interface SecurityAuditEventRow {
  id: string;
  event_type: string;
  severity: 'info' | 'warn' | 'critical';
  summary: string;
  details: string | null;
  created_at: string;
}

export class LocalBrainDatabase {
  public readonly db: DatabaseSync;
  public readonly dataDir: string;
  public readonly dbPath: string;

  constructor(dataDir?: string) {
    this.dataDir = path.resolve(
      dataDir || process.env.SECOND_BRAIN_DATA_DIR || path.join(process.cwd(), '.second-brain-data')
    );
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.dbPath = path.join(this.dataDir, 'second-brain.sqlite');
    this.db = new DatabaseSync(this.dbPath);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS app_config (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS vault_docs (
        id TEXT PRIMARY KEY,
        relative_path TEXT UNIQUE NOT NULL,
        title TEXT NOT NULL,
        domain_id TEXT NOT NULL,
        folder TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        tags_json TEXT NOT NULL DEFAULT '[]',
        links_json TEXT NOT NULL DEFAULT '[]',
        annotations TEXT NOT NULL DEFAULT '',
        source_id TEXT,
        file_type TEXT NOT NULL DEFAULT 'markdown',
        searchable INTEGER NOT NULL DEFAULT 1,
        mtime_ms REAL NOT NULL DEFAULT 0,
        content_hash TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS vault_fts USING fts5(
        doc_id UNINDEXED,
        relative_path,
        title,
        headings,
        body,
        tags,
        tokenize = 'porter unicode61'
      );

      CREATE TABLE IF NOT EXISTS filing_rules (
        id TEXT PRIMARY KEY,
        pattern TEXT NOT NULL,
        target_folder TEXT NOT NULL,
        domain_id TEXT NOT NULL,
        match_type TEXT NOT NULL DEFAULT 'keyword',
        enabled INTEGER NOT NULL DEFAULT 1,
        source_plugin_id TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sources (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        url TEXT NOT NULL,
        canonical_url TEXT UNIQUE NOT NULL,
        title TEXT NOT NULL,
        author TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        last_updated_at TEXT NOT NULL,
        last_checked_at TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'Unchanged',
        raw_text TEXT NOT NULL DEFAULT '',
        sections_json TEXT NOT NULL DEFAULT '[]',
        comments_json TEXT NOT NULL DEFAULT '[]',
        transcript_segments_json TEXT NOT NULL DEFAULT '[]',
        pending_diff_json TEXT,
        cards_json TEXT NOT NULL DEFAULT '[]',
        etag TEXT,
        last_modified TEXT,
        last_error TEXT
      );

      CREATE TABLE IF NOT EXISTS learning_plans (
        id TEXT PRIMARY KEY, vault TEXT NOT NULL, revision INTEGER NOT NULL,
        updated TEXT NOT NULL, payload TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS knowledge_chats (
        id TEXT PRIMARY KEY, vault TEXT NOT NULL, revision INTEGER NOT NULL,
        updated TEXT NOT NULL, payload TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS knowledge_chats_vault ON knowledge_chats(vault,updated DESC);

      CREATE TABLE IF NOT EXISTS chat_sessions (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        citations_json TEXT NOT NULL DEFAULT '[]',
        sections_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS usage_events (
        id TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        requests INTEGER NOT NULL DEFAULT 1,
        input_tokens INTEGER,
        output_tokens INTEGER,
        limit_requests INTEGER,
        remaining_requests INTEGER,
        limit_tokens INTEGER,
        remaining_tokens INTEGER,
        reset_at TEXT,
        retry_after_sec INTEGER,
        limit_scope TEXT,
        source_type TEXT NOT NULL DEFAULT 'measured_by_app',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS plugins (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        version TEXT NOT NULL,
        min_app_version TEXT NOT NULL DEFAULT '1.0.0',
        source_url TEXT NOT NULL DEFAULT '',
        manifest_json TEXT NOT NULL,
        permissions_json TEXT NOT NULL DEFAULT '[]',
        enabled INTEGER NOT NULL DEFAULT 1,
        pinned INTEGER NOT NULL DEFAULT 1,
        installed_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS troubleshoot_proposals (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        file_path TEXT NOT NULL,
        summary TEXT NOT NULL,
        rationale TEXT NOT NULL DEFAULT '',
        mode TEXT NOT NULL DEFAULT 'patch',
        search_block TEXT NOT NULL DEFAULT '',
        replace_block TEXT NOT NULL DEFAULT '',
        base_hash TEXT NOT NULL DEFAULT '',
        diff_json TEXT NOT NULL DEFAULT '[]',
        patch_valid INTEGER NOT NULL DEFAULT 1,
        validation_error TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS troubleshoot_revisions (
        id TEXT PRIMARY KEY,
        proposal_id TEXT NOT NULL,
        file_path TEXT NOT NULL,
        summary TEXT NOT NULL,
        previous_content TEXT NOT NULL DEFAULT '',
        new_content TEXT NOT NULL DEFAULT '',
        file_existed INTEGER NOT NULL DEFAULT 1,
        reverted INTEGER NOT NULL DEFAULT 0,
        applied_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS hermes_tasks (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        run_id TEXT,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS hermes_one_active_task
        ON hermes_tasks ((1))
        WHERE status NOT IN ('queued', 'completed', 'failed', 'cancelled', 'interrupted');

      -- Safety-control metadata only; never store prompts, note content, or
      -- credentials here. The watchdog can request stop while the vault is locked.
      CREATE TABLE IF NOT EXISTS hermes_research_guards (
        task_id TEXT PRIMARY KEY REFERENCES hermes_tasks(id) ON DELETE CASCADE,
        run_id TEXT NOT NULL,
        gateway_base TEXT NOT NULL,
        profile_id TEXT NOT NULL DEFAULT 'default',
        scope_mode TEXT,
        observed_tools_json TEXT NOT NULL DEFAULT '[]',
        out_of_scope_tool TEXT,
        deadline_ms INTEGER NOT NULL,
        max_tool_calls INTEGER NOT NULL,
        observed_tool_calls INTEGER NOT NULL DEFAULT 0,
        telemetry TEXT NOT NULL,
        settled INTEGER NOT NULL DEFAULT 0,
        stop_reason TEXT,
        stop_requested_at TEXT,
        last_attempt_ms INTEGER NOT NULL DEFAULT 0,
        gateway_status TEXT,
        warning TEXT
      );

      CREATE TABLE IF NOT EXISTS hermes_storage_receipts (
        task_id TEXT PRIMARY KEY REFERENCES hermes_tasks(id) ON DELETE CASCADE,
        note_id TEXT NOT NULL,
        vault_hash TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        kind TEXT NOT NULL,
        saved_at TEXT NOT NULL,
        verified_at TEXT
      );

      CREATE TABLE IF NOT EXISTS hermes_organizer_receipts (
        task_id TEXT NOT NULL REFERENCES hermes_tasks(id) ON DELETE CASCADE,
        tool TEXT NOT NULL,
        note_id TEXT NOT NULL,
        detail TEXT NOT NULL,
        observed_at TEXT NOT NULL,
        PRIMARY KEY (task_id, tool, note_id)
      );

      -- Local human-approved batches and exact pre-change recovery snapshots.
      -- No cascading delete: history must survive task cleanup.
      CREATE TABLE IF NOT EXISTS organizer_change_batches (
        task_id TEXT PRIMARY KEY,
        vault_hash TEXT NOT NULL,
        status TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS security_audit_log (
        id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        severity TEXT NOT NULL DEFAULT 'info',
        summary TEXT NOT NULL,
        details TEXT,
        created_at TEXT NOT NULL
      );
    `);
    const guardColumns = new Set((this.db.prepare('PRAGMA table_info(hermes_research_guards)').all() as { name: string }[]).map(c => c.name));
    for (const [column, definition] of [
      ['profile_id', "TEXT NOT NULL DEFAULT 'default'"],
      ['scope_mode', 'TEXT'],
      ['observed_tools_json', "TEXT NOT NULL DEFAULT '[]'"],
      ['out_of_scope_tool', 'TEXT'],
    ]) {
      if (!guardColumns.has(column)) this.db.exec('ALTER TABLE hermes_research_guards ADD COLUMN ' + column + ' ' + definition);
    }
  }

  getConfig(key: string): string | null {
    const row = this.db
      .prepare('SELECT value FROM app_config WHERE key = ?')
      .get(key) as { value: string } | undefined;
    return row ? row.value : null;
  }

  setConfig(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO app_config (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
      .run(key, value);
  }

  upsertVaultDoc(doc: {
    id: string;
    relativePath: string;
    title: string;
    domainId: string;
    folder: string;
    summary: string;
    tags: string[];
    links: string[];
    annotations: string;
    sourceId: string | null;
    fileType: string;
    searchable: boolean;
    mtimeMs: number;
    contentHash: string;
    createdAt: string;
    updatedAt: string;
    headings: string;
    body: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO vault_docs (
          id, relative_path, title, domain_id, folder, summary, tags_json, links_json,
          annotations, source_id, file_type, searchable, mtime_ms, content_hash, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          relative_path = excluded.relative_path,
          title = excluded.title,
          domain_id = excluded.domain_id,
          folder = excluded.folder,
          summary = excluded.summary,
          tags_json = excluded.tags_json,
          links_json = excluded.links_json,
          annotations = excluded.annotations,
          source_id = excluded.source_id,
          file_type = excluded.file_type,
          searchable = excluded.searchable,
          mtime_ms = excluded.mtime_ms,
          content_hash = excluded.content_hash,
          updated_at = excluded.updated_at`
      )
      .run(
        doc.id,
        doc.relativePath,
        doc.title,
        doc.domainId,
        doc.folder,
        doc.summary,
        JSON.stringify(doc.tags),
        JSON.stringify(doc.links),
        doc.annotations,
        doc.sourceId,
        doc.fileType,
        doc.searchable ? 1 : 0,
        doc.mtimeMs,
        doc.contentHash,
        doc.createdAt,
        doc.updatedAt
      );

    this.db.prepare('DELETE FROM vault_fts WHERE doc_id = ?').run(doc.id);
    if (doc.searchable) {
      this.db
        .prepare(
          `INSERT INTO vault_fts (doc_id, relative_path, title, headings, body, tags)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          doc.id,
          doc.relativePath,
          doc.title,
          doc.headings,
          doc.body,
          doc.tags.join(' ')
        );
    }
  }

  deleteVaultDocById(docId: string): void {
    this.db.prepare('DELETE FROM vault_fts WHERE doc_id = ?').run(docId);
    this.db.prepare('DELETE FROM vault_docs WHERE id = ?').run(docId);
  }

  clearVaultIndex(): void {
    this.db.exec('DELETE FROM vault_fts; DELETE FROM vault_docs;');
  }

  listVaultDocs(): VaultDocRow[] {
    return this.db
      .prepare('SELECT * FROM vault_docs ORDER BY updated_at DESC')
      .all() as unknown as VaultDocRow[];
  }

  getVaultDocByPath(relativePath: string): VaultDocRow | null {
    const row = this.db
      .prepare('SELECT * FROM vault_docs WHERE relative_path = ?')
      .get(relativePath) as unknown as VaultDocRow | undefined;
    return row ?? null;
  }

  getVaultDocById(id: string): VaultDocRow | null {
    const row = this.db
      .prepare('SELECT * FROM vault_docs WHERE id = ?')
      .get(id) as unknown as VaultDocRow | undefined;
    return row ?? null;
  }

  getVaultDocByRelativePath(relativePath: string): VaultDocRow | null {
    return this.getVaultDocByPath(relativePath);
  }

  getVaultDocBySourceId(sourceId: string): VaultDocRow | null {
    const row = this.db
      .prepare('SELECT * FROM vault_docs WHERE source_id = ? LIMIT 1')
      .get(sourceId) as unknown as VaultDocRow | undefined;
    return row ?? null;
  }

  searchFts(query: string, limit = 20): SearchHit[] {
    const cleaned = query
      .replace(/[^\p{L}\p{N}\s_-]+/gu, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 8);

    if (cleaned.length === 0) {
      return [];
    }

    // Build safe FTS5 prefix/OR query so multi-word queries match gracefully
    const ftsExpr = cleaned.map((term) => `"${term}"*`).join(' OR ');

    try {
      const rows = this.db
        .prepare(
          `SELECT
            d.id as doc_id,
            d.relative_path,
            d.title,
            d.domain_id,
            d.folder,
            d.summary,
            d.tags_json,
            d.file_type,
            d.searchable,
            bm25(vault_fts, 4.0, 8.0, 5.0, 2.0, 3.0) as score,
            snippet(vault_fts, 3, '[[', ']]', ' ... ', 26) as snippet_body,
            snippet(vault_fts, 2, '[[', ']]', ' ... ', 12) as snippet_heading
          FROM vault_fts
          JOIN vault_docs d ON d.id = vault_fts.doc_id
          WHERE vault_fts MATCH ?
          ORDER BY score ASC
          LIMIT ?`
        )
        .all(ftsExpr, limit) as Array<{
        doc_id: string;
        relative_path: string;
        title: string;
        domain_id: string;
        folder: string;
        summary: string;
        tags_json: string;
        file_type: string;
        searchable: number;
        score: number;
        snippet_body: string;
        snippet_heading: string;
      }>;

      return rows.map((r) => ({
        docId: r.doc_id,
        relativePath: r.relative_path,
        title: r.title,
        domainId: r.domain_id,
        folder: r.folder,
        summary: r.summary,
        tags: JSON.parse(r.tags_json || '[]'),
        fileType: r.file_type,
        searchable: Boolean(r.searchable),
        rank: Number(r.score.toFixed(4)),
        snippet: r.snippet_body || r.summary || r.title,
        matchedHeading: r.snippet_heading || undefined,
      }));
    } catch {
      return [];
    }
  }

  listFilingRules(onlyEnabled = false): FilingRuleRow[] {
    const sql = onlyEnabled
      ? 'SELECT * FROM filing_rules WHERE enabled = 1 ORDER BY created_at ASC'
      : 'SELECT * FROM filing_rules ORDER BY created_at ASC';
    return this.db.prepare(sql).all() as unknown as FilingRuleRow[];
  }

  upsertFilingRule(rule: {
    id: string;
    pattern: string;
    targetFolder: string;
    domainId: string;
    matchType?: 'keyword' | 'prefix' | 'regex';
    enabled?: boolean;
    sourcePluginId?: string | null;
  }): void {
    this.db
      .prepare(
        `INSERT INTO filing_rules (
          id, pattern, target_folder, domain_id, match_type, enabled, source_plugin_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          pattern = excluded.pattern,
          target_folder = excluded.target_folder,
          domain_id = excluded.domain_id,
          match_type = excluded.match_type,
          enabled = excluded.enabled`
      )
      .run(
        rule.id,
        rule.pattern,
        rule.targetFolder,
        rule.domainId,
        rule.matchType ?? 'keyword',
        rule.enabled === false ? 0 : 1,
        rule.sourcePluginId ?? null,
        new Date().toISOString()
      );
  }

  deleteFilingRule(id: string): void {
    this.db.prepare('DELETE FROM filing_rules WHERE id = ?').run(id);
  }

  deleteSource(id: string): void {
    this.db.prepare('DELETE FROM sources WHERE id = ?').run(id);
  }

  deleteSampleSeeds(): void {
    this.db.prepare("DELETE FROM sources WHERE id IN ('src-sample-web-1', 'src-sample-yt-1')").run();
    this.db.prepare("DELETE FROM filing_rules WHERE id = 'rule-gamemind-default'").run();
  }

  clearSourcesAndFilingRules(): void {
    this.db.prepare('DELETE FROM sources').run();
    this.db.prepare('DELETE FROM filing_rules').run();
  }

  listSources(): SourceRecordRow[] {
    return this.db
      .prepare('SELECT * FROM sources ORDER BY last_updated_at DESC')
      .all() as unknown as SourceRecordRow[];
  }

  getSourceById(id: string): SourceRecordRow | null {
    const row = this.db
      .prepare('SELECT * FROM sources WHERE id = ?')
      .get(id) as unknown as SourceRecordRow | undefined;
    return row ?? null;
  }

  getSourceByCanonicalUrl(canonicalUrl: string): SourceRecordRow | null {
    const row = this.db
      .prepare('SELECT * FROM sources WHERE canonical_url = ?')
      .get(canonicalUrl) as unknown as SourceRecordRow | undefined;
    return row ?? null;
  }

  upsertSource(src: Omit<SourceRecordRow, 'etag' | 'last_modified' | 'last_error'> & {
    etag?: string | null;
    last_modified?: string | null;
    last_error?: string | null;
  }): void {
    this.db
      .prepare(
        `INSERT INTO sources (
          id, kind, url, canonical_url, title, author, created_at, last_updated_at, last_checked_at,
          status, raw_text, sections_json, comments_json, transcript_segments_json,
          pending_diff_json, cards_json, etag, last_modified, last_error
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          url = excluded.url,
          title = excluded.title,
          author = excluded.author,
          last_updated_at = excluded.last_updated_at,
          last_checked_at = excluded.last_checked_at,
          status = excluded.status,
          raw_text = excluded.raw_text,
          sections_json = excluded.sections_json,
          comments_json = excluded.comments_json,
          transcript_segments_json = excluded.transcript_segments_json,
          pending_diff_json = excluded.pending_diff_json,
          cards_json = excluded.cards_json,
          etag = excluded.etag,
          last_modified = excluded.last_modified,
          last_error = excluded.last_error`
      )
      .run(
        src.id,
        src.kind,
        src.url,
        src.canonical_url,
        src.title,
        src.author,
        src.created_at,
        src.last_updated_at,
        src.last_checked_at,
        src.status,
        src.raw_text,
        src.sections_json,
        src.comments_json,
        src.transcript_segments_json,
        src.pending_diff_json,
        src.cards_json,
        src.etag ?? null,
        src.last_modified ?? null,
        src.last_error ?? null
      );
  }

  recordUsageEvent(event: Omit<UsageEventRow, 'id' | 'created_at'>): UsageEventRow {
    const row: UsageEventRow = {
      ...event,
      id: `usage-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      created_at: new Date().toISOString(),
    };
    this.db
      .prepare(
        `INSERT INTO usage_events (
          id, provider_id, model_id, requests, input_tokens, output_tokens,
          limit_requests, remaining_requests, limit_tokens, remaining_tokens,
          reset_at, retry_after_sec, limit_scope, source_type, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        row.id,
        row.provider_id,
        row.model_id,
        row.requests,
        row.input_tokens,
        row.output_tokens,
        row.limit_requests,
        row.remaining_requests,
        row.limit_tokens,
        row.remaining_tokens,
        row.reset_at,
        row.retry_after_sec,
        row.limit_scope,
        row.source_type,
        row.created_at
      );
    return row;
  }

  getUsageSummary(providerId: string, modelId?: string) {
    const params: string[] = [providerId];
    let where = 'WHERE provider_id = ?';
    if (modelId) {
      where += ' AND model_id = ?';
      params.push(modelId);
    }

    const totals = this.db
      .prepare(
        `SELECT
          COALESCE(SUM(requests), 0) as total_requests,
          COALESCE(SUM(COALESCE(input_tokens, 0)), 0) as total_input_tokens,
          COALESCE(SUM(COALESCE(output_tokens, 0)), 0) as total_output_tokens,
          MAX(created_at) as last_updated_at
        FROM usage_events ${where}`
      )
      .get(...params) as {
      total_requests: number;
      total_input_tokens: number;
      total_output_tokens: number;
      last_updated_at: string | null;
    };

    const latestReported = this.db
      .prepare(
        `SELECT * FROM usage_events ${where}
         AND (limit_requests IS NOT NULL OR remaining_requests IS NOT NULL
              OR limit_tokens IS NOT NULL OR remaining_tokens IS NOT NULL
              OR reset_at IS NOT NULL OR retry_after_sec IS NOT NULL)
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(...params) as UsageEventRow | undefined;

    return {
      totals,
      latestReported: latestReported ?? null,
    };
  }

  createOrGetChatSession(sessionId: string | undefined, providerId: string, modelId: string, title = 'Ask My Notes'): ChatSessionRow {
    const now = new Date().toISOString();
    if (sessionId) {
      const existing = this.db
        .prepare('SELECT * FROM chat_sessions WHERE id = ?')
        .get(sessionId) as unknown as ChatSessionRow | undefined;
      if (existing) {
        this.db
          .prepare('UPDATE chat_sessions SET provider_id = ?, model_id = ?, updated_at = ? WHERE id = ?')
          .run(providerId, modelId, now, sessionId);
        return { ...existing, provider_id: providerId, model_id: modelId, updated_at: now };
      }
    }
    const id = sessionId || `chat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    this.db
      .prepare(
        `INSERT INTO chat_sessions (id, title, provider_id, model_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(id, title, providerId, modelId, now, now);
    return { id, title, provider_id: providerId, model_id: modelId, created_at: now, updated_at: now };
  }

  addChatMessage(msg: Omit<ChatMessageRow, 'id' | 'created_at'>): ChatMessageRow {
    const row: ChatMessageRow = {
      ...msg,
      id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      created_at: new Date().toISOString(),
    };
    this.db
      .prepare(
        `INSERT INTO chat_messages (
          id, session_id, role, content, provider_id, model_id, citations_json, sections_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        row.id,
        row.session_id,
        row.role,
        row.content,
        row.provider_id,
        row.model_id,
        row.citations_json,
        row.sections_json,
        row.created_at
      );
    return row;
  }

  listChatSessions(): ChatSessionRow[] {
    return this.db
      .prepare('SELECT * FROM chat_sessions ORDER BY updated_at DESC LIMIT 30')
      .all() as unknown as ChatSessionRow[];
  }

  listChatMessages(sessionId: string): ChatMessageRow[] {
    return this.db
      .prepare('SELECT * FROM chat_messages WHERE session_id = ? ORDER BY created_at ASC')
      .all(sessionId) as unknown as ChatMessageRow[];
  }

  listAllChatMessagesRaw(): ChatMessageRow[] {
    return this.db
      .prepare('SELECT * FROM chat_messages ORDER BY created_at ASC')
      .all() as unknown as ChatMessageRow[];
  }

  updateChatMessageCipherFields(
    id: string,
    content: string,
    citationsJson: string,
    sectionsJson: string
  ): void {
    this.db
      .prepare(
        'UPDATE chat_messages SET content = ?, citations_json = ?, sections_json = ? WHERE id = ?'
      )
      .run(content, citationsJson, sectionsJson, id);
  }

  recordSecurityAuditEvent(event: {
    eventType: string;
    severity?: 'info' | 'warn' | 'critical';
    summary: string;
    details?: string | null;
  }): SecurityAuditEventRow {
    const row: SecurityAuditEventRow = {
      id: `sec-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      event_type: event.eventType,
      severity: event.severity ?? 'info',
      summary: event.summary,
      details: event.details ?? null,
      created_at: new Date().toISOString(),
    };
    this.db
      .prepare(
        `INSERT INTO security_audit_log (id, event_type, severity, summary, details, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(row.id, row.event_type, row.severity, row.summary, row.details, row.created_at);
    return row;
  }

  listSecurityAuditEvents(limit = 50): SecurityAuditEventRow[] {
    return this.db
      .prepare('SELECT * FROM security_audit_log ORDER BY created_at DESC LIMIT ?')
      .all(Math.max(1, Math.min(200, limit))) as unknown as SecurityAuditEventRow[];
  }

  listPlugins(): PluginRow[] {
    return this.db
      .prepare('SELECT * FROM plugins ORDER BY installed_at DESC')
      .all() as unknown as PluginRow[];
  }

  upsertPlugin(plugin: PluginRow): void {
    this.db
      .prepare(
        `INSERT INTO plugins (
          id, name, version, min_app_version, source_url, manifest_json, permissions_json, enabled, pinned, installed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          version = excluded.version,
          min_app_version = excluded.min_app_version,
          source_url = excluded.source_url,
          manifest_json = excluded.manifest_json,
          permissions_json = excluded.permissions_json,
          enabled = excluded.enabled,
          pinned = excluded.pinned`
      )
      .run(
        plugin.id,
        plugin.name,
        plugin.version,
        plugin.min_app_version,
        plugin.source_url,
        plugin.manifest_json,
        plugin.permissions_json,
        plugin.enabled,
        plugin.pinned,
        plugin.installed_at
      );
  }

  setPluginEnabled(id: string, enabled: boolean): void {
    this.db.prepare('UPDATE plugins SET enabled = ? WHERE id = ?').run(enabled ? 1 : 0, id);
  }

  deletePlugin(id: string): void {
    this.db.prepare('DELETE FROM filing_rules WHERE source_plugin_id = ?').run(id);
    this.db.prepare('DELETE FROM plugins WHERE id = ?').run(id);
  }

  createTroubleshootProposal(
    row: Omit<TroubleshootProposalRow, 'id' | 'created_at'>
  ): TroubleshootProposalRow {
    const record: TroubleshootProposalRow = {
      ...row,
      id: `prop-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      created_at: new Date().toISOString(),
    };
    this.db
      .prepare(
        `INSERT INTO troubleshoot_proposals (
          id, session_id, file_path, summary, rationale, mode, search_block, replace_block,
          base_hash, diff_json, patch_valid, validation_error, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        record.id,
        record.session_id,
        record.file_path,
        record.summary,
        record.rationale,
        record.mode,
        record.search_block,
        record.replace_block,
        record.base_hash,
        record.diff_json,
        record.patch_valid,
        record.validation_error,
        record.status,
        record.created_at
      );
    return record;
  }

  listTroubleshootProposals(limit = 30): TroubleshootProposalRow[] {
    return this.db
      .prepare('SELECT * FROM troubleshoot_proposals ORDER BY created_at DESC LIMIT ?')
      .all(limit) as unknown as TroubleshootProposalRow[];
  }

  getTroubleshootProposal(id: string): TroubleshootProposalRow | null {
    const row = this.db
      .prepare('SELECT * FROM troubleshoot_proposals WHERE id = ?')
      .get(id) as unknown as TroubleshootProposalRow | undefined;
    return row ?? null;
  }

  updateTroubleshootProposalStatus(id: string, status: 'pending' | 'applied' | 'rejected'): void {
    this.db.prepare('UPDATE troubleshoot_proposals SET status = ? WHERE id = ?').run(status, id);
  }

  createTroubleshootRevision(
    row: Omit<TroubleshootRevisionRow, 'id' | 'applied_at'>
  ): TroubleshootRevisionRow {
    const record: TroubleshootRevisionRow = {
      ...row,
      id: `rev-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      applied_at: new Date().toISOString(),
    };
    this.db
      .prepare(
        `INSERT INTO troubleshoot_revisions (
          id, proposal_id, file_path, summary, previous_content, new_content,
          file_existed, reverted, applied_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        record.id,
        record.proposal_id,
        record.file_path,
        record.summary,
        record.previous_content,
        record.new_content,
        record.file_existed,
        record.reverted,
        record.applied_at
      );
    return record;
  }

  listTroubleshootRevisions(limit = 30): TroubleshootRevisionRow[] {
    return this.db
      .prepare('SELECT * FROM troubleshoot_revisions ORDER BY applied_at DESC LIMIT ?')
      .all(limit) as unknown as TroubleshootRevisionRow[];
  }

  getTroubleshootRevision(id: string): TroubleshootRevisionRow | null {
    const row = this.db
      .prepare('SELECT * FROM troubleshoot_revisions WHERE id = ?')
      .get(id) as unknown as TroubleshootRevisionRow | undefined;
    return row ?? null;
  }

  markTroubleshootRevisionReverted(id: string): void {
    this.db.prepare('UPDATE troubleshoot_revisions SET reverted = 1 WHERE id = ?').run(id);
  }
}
