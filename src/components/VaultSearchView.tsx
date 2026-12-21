import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  CheckCircle2,
  ChevronRight,
  Database,
  FileCode,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  FilingRuleItem,
  VaultDocSummary,
  VaultNoteDocument,
  VaultSearchHit,
  VaultStatusInfo,
} from '../types/brain';
import { apiFetch } from '../utils/securityClient';

interface BrowseDirectoriesPayload {
  currentDir: string;
  parentDir: string | null;
  roots: Array<{ label: string; fullPath: string }>;
  directories: Array<{ name: string; fullPath: string }>;
}

interface VaultSearchViewProps {
  mode?: 'search' | 'settings';
  initialOpenPath?: string | null;
  onOpenStorageSettings?: () => void;
  onCreateNote?: () => void;
  onImportFiles?: () => void;
  onVaultChanged?: () => void;
}

function renderHighlightedSnippet(snippet: string): React.ReactNode {
  const tokens = snippet.split(/(\[\[.*?\]\])/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith('[[') && tok.endsWith(']]')) {
      return (
        <mark key={i} className="bg-cyan-400/25 text-cyan-100 px-0.5 rounded font-medium">
          {tok.slice(2, -2)}
        </mark>
      );
    }
    return <React.Fragment key={i}>{tok}</React.Fragment>;
  });
}

export const VaultSearchView: React.FC<VaultSearchViewProps> = ({
  mode = 'search',
  initialOpenPath,
  onOpenStorageSettings,
  onCreateNote,
  onImportFiles,
  onVaultChanged,
}) => {
  const settingsOnly = mode === 'settings';
  const [status, setStatus] = useState<VaultStatusInfo | null>(null);
  const [docs, setDocs] = useState<VaultDocSummary[]>([]);
  const [rules, setRules] = useState<FilingRuleItem[]>([]);
  const [vaultPathInput, setVaultPathInput] = useState('');

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<VaultSearchHit[]>([]);
  const [selectedDoc, setSelectedDoc] = useState<VaultNoteDocument | null>(null);
  const [editorBody, setEditorBody] = useState('');
  const [editorTitle, setEditorTitle] = useState('');
  const [editorTags, setEditorTags] = useState('');
  const [matchedHeadingBanner, setMatchedHeadingBanner] = useState<string | null>(null);
  const [conflictPath, setConflictPath] = useState<string | null>(null);

  const [newRulePattern, setNewRulePattern] = useState('');
  const [newRuleFolder, setNewRuleFolder] = useState('Projects/');
  const [newRuleDomain, setNewRuleDomain] = useState('projects');

  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pickingFolder, setPickingFolder] = useState<'open' | 'create' | null>(null);

  // Built-in directory browser fallback modal (used when OS Explorer is unavailable, e.g. headless mode)
  const [browserMode, setBrowserMode] = useState<'open' | 'create' | null>(null);
  const [browserData, setBrowserData] = useState<BrowseDirectoriesPayload | null>(null);
  const [browserLoading, setBrowserLoading] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [browserError, setBrowserError] = useState<string | null>(null);

  const fetchVaultStatus = useCallback(async () => {
    try {
      const res = await apiFetch('/api/vault/status');
      if (!res.ok) return;
      const data = (await res.json()) as {
        status: VaultStatusInfo;
        docs: VaultDocSummary[];
        rules: FilingRuleItem[];
      };
      setStatus(data.status);
      setDocs(data.docs);
      setRules(data.rules);
      setVaultPathInput(data.status.vaultPath);
    } catch {
      // ignore
    }
  }, []);

  const runSearch = useCallback(async (q: string) => {
    try {
      const res = await apiFetch(`/api/vault/search?q=${encodeURIComponent(q)}`);
      if (!res.ok) return;
      const data = (await res.json()) as { results: VaultSearchHit[] };
      setResults(data.results);
    } catch {
      // ignore
    }
  }, []);

  const openNote = useCallback(async (relativePath: string, headingHint?: string) => {
    setErrorMsg(null);
    setConflictPath(null);
    setMatchedHeadingBanner(headingHint || null);
    try {
      const res = await apiFetch(`/api/vault/note?path=${encodeURIComponent(relativePath)}`);
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Failed to read note.');
        return;
      }
      const note = data.note as VaultNoteDocument;
      setSelectedDoc(note);
      setEditorTitle(note.title);
      setEditorBody(note.body);
      setEditorTags(note.tags.join(', '));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load note.');
    }
  }, []);

  useEffect(() => {
    void fetchVaultStatus();
    if (!settingsOnly) void runSearch('');
  }, [fetchVaultStatus, runSearch, settingsOnly]);

  useEffect(() => {
    if (!settingsOnly && initialOpenPath) {
      void openNote(initialOpenPath);
    }
  }, [initialOpenPath, openNote, settingsOnly]);

  const openVaultAtPath = useCallback(
    async (targetPath: string, mode: 'open' | 'create') => {
      const cleanPath = targetPath.trim();
      if (!cleanPath) return;
      setBusy(true);
      setErrorMsg(null);
      setNotice(null);
      try {
        const res = await apiFetch('/api/vault/open', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ vaultPath: cleanPath, mode }),
        });
        const data = await res.json();
        if (!res.ok) {
          setErrorMsg(data.error || 'Unable to open vault.');
          return;
        }
        setVaultPathInput(data.status.vaultPath);
        setNotice(
          mode === 'create'
            ? `Created starter vault (Inbox, Projects, Reference, Sources) at ${data.status.vaultPath}`
            : `Opened existing vault without modifying layout: ${data.status.vaultPath}`
        );
        await fetchVaultStatus();
        if (!settingsOnly) await runSearch(query);
        onVaultChanged?.();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to open vault.');
      } finally {
        setBusy(false);
      }
    },
    [fetchVaultStatus, runSearch, query, onVaultChanged, settingsOnly]
  );

  const loadBrowserDir = useCallback(async (dir?: string) => {
    setBrowserLoading(true);
    setBrowserError(null);
    try {
      const qs = dir ? `?dir=${encodeURIComponent(dir)}` : '';
      const res = await apiFetch(`/api/vault/browse-dirs${qs}`);
      const data = await res.json();
      if (!res.ok) {
        setBrowserError(data.error || 'Failed to browse folders.');
        return;
      }
      setBrowserData(data as BrowseDirectoriesPayload);
    } catch (err) {
      setBrowserError(err instanceof Error ? err.message : 'Unable to list directories.');
    } finally {
      setBrowserLoading(false);
    }
  }, []);

  const handleCreateFolderInBrowser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!browserData || !newFolderName.trim()) return;
    setBrowserLoading(true);
    setBrowserError(null);
    try {
      const res = await apiFetch('/api/vault/create-dir', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parentDir: browserData.currentDir,
          folderName: newFolderName.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBrowserError(data.error || 'Failed to create folder.');
        return;
      }
      setNewFolderName('');
      if (data.createdPath) {
        await loadBrowserDir(data.createdPath);
      } else {
        setBrowserData(data as BrowseDirectoriesPayload);
      }
    } catch (err) {
      setBrowserError(err instanceof Error ? err.message : 'Failed to create folder.');
    } finally {
      setBrowserLoading(false);
    }
  };

  const handleOpenExplorerForVault = async (mode: 'open' | 'create') => {
    setPickingFolder(mode);
    setErrorMsg(null);
    setNotice(null);
    try {
      const initialDir =
        status && !status.isSampleVault ? status.vaultPath : undefined;
      const res = await apiFetch('/api/vault/pick-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, initialDir }),
      });
      const data = (await res.json()) as {
        available?: boolean;
        cancelled?: boolean;
        path?: string;
        reason?: string;
      };

      if (data.available) {
        if (data.cancelled || !data.path) {
          return;
        }
        setVaultPathInput(data.path);
        await openVaultAtPath(data.path, mode);
        return;
      }

      // Fallback when running headless (no native GUI Explorer display)
      setBrowserMode(mode);
      setNewFolderName('');
      await loadBrowserDir(initialDir);
    } catch {
      setBrowserMode(mode);
      setNewFolderName('');
      await loadBrowserDir(status && !status.isSampleVault ? status.vaultPath : undefined);
    } finally {
      setPickingFolder(null);
    }
  };

  const handleSwitchToSample = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await apiFetch('/api/vault/sample', { method: 'POST' });
      setNotice('Loaded fictional sample vault (no real user data touched).');
      await fetchVaultStatus();
      if (!settingsOnly) await runSearch('');
      onVaultChanged?.();
    } finally {
      setBusy(false);
    }
  };

  const handleRefreshOrRebuild = async (kind: 'refresh' | 'rebuild') => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch(`/api/vault/${kind}-index`, { method: 'POST' });
      const data = await res.json();
      const s = data.summary;
      setNotice(
        kind === 'refresh'
          ? `Index refreshed: ${s.indexed} indexed, ${s.removed} removed, ${s.unchanged} unchanged.`
          : `Rebuilt SQLite FTS5 index from scratch (${s.indexed} files).`
      );
      await fetchVaultStatus();
      if (!settingsOnly) await runSearch(query);
      onVaultChanged?.();
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEditedNote = async () => {
    if (!selectedDoc) return;
    setBusy(true);
    setErrorMsg(null);
    setConflictPath(null);
    try {
      const res = await apiFetch('/api/vault/note', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          relativePath: selectedDoc.relativePath,
          title: editorTitle.trim() || selectedDoc.title,
          domainId: selectedDoc.domainId,
          tags: editorTags
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
          summary: editorBody.split('\n').find((l) => l.trim() && !l.startsWith('#')) || selectedDoc.summary,
          body: editorBody,
          expectedHash: selectedDoc.contentHash,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Failed to save note.');
        return;
      }
      if (data.saved.conflictCreated && data.saved.conflictPath) {
        setConflictPath(data.saved.conflictPath);
        setNotice(
          `External edit detected (e.g. Obsidian/Notepad). Preserved BOTH versions — your edit saved to ${data.saved.conflictPath}.`
        );
      } else {
        setNotice(`Saved Markdown file ${selectedDoc.relativePath} and updated FTS5 index.`);
      }
      await openNote(data.saved.conflictCreated ? data.saved.conflictPath : selectedDoc.relativePath);
      await fetchVaultStatus();
      if (!settingsOnly) await runSearch(query);
      onVaultChanged?.();
    } finally {
      setBusy(false);
    }
  };

  const handleToggleAutoCreate = async (checked: boolean) => {
    await apiFetch('/api/vault/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoCreateFolders: checked }),
    });
    await fetchVaultStatus();
  };

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRulePattern.trim() || !newRuleFolder.trim()) return;
    await apiFetch('/api/vault/rules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pattern: newRulePattern.trim(),
        targetFolder: newRuleFolder.trim(),
        domainId: newRuleDomain,
        matchType: 'keyword',
      }),
    });
    setNewRulePattern('');
    await fetchVaultStatus();
  };

  const handleDeleteRule = async (id: string) => {
    await apiFetch(`/api/vault/rules/${encodeURIComponent(id)}`, { method: 'DELETE' });
    await fetchVaultStatus();
  };


  return (
    <div className={settingsOnly ? "space-y-4" : "h-full overflow-y-auto p-4 space-y-4 bg-[#040c1a]/60"}>
      {/* Vault Path & Status Bar */}
      <div className="p-3.5 rounded-lg border border-cyan-500/25 bg-[#051022]/95 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-cyan-300" />
              <h3 className="text-sm font-semibold text-white">
                {settingsOnly ? 'Vault location & index' : 'Notes & Search'}
              </h3>
              {status && (status.isSampleVault ? (
                <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-amber-500/15 border border-amber-400/40 text-amber-200">
                  SAMPLE VAULT
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-emerald-500/15 border border-emerald-400/40 text-emerald-200">
                  LOCAL PC VAULT
                </span>
              ))}
            </div>
            <p className="text-[11px] text-slate-400 mt-0.5 font-mono">
              {status ? `${status.docCount} files (${status.searchableCount} searchable · ${status.nonSearchableCount} non-text preserved)` : 'Loading vault...'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!settingsOnly && onCreateNote && <button type="button" onClick={onCreateNote} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-cyan-400/45 bg-cyan-500/15 text-xs text-cyan-100 hover:border-cyan-300"><Plus className="size-3.5"/>New note</button>}
            {!settingsOnly && onImportFiles && <button type="button" onClick={onImportFiles} className="px-2.5 py-1.5 rounded border border-cyan-500/35 bg-[#061428] text-xs text-cyan-200 hover:border-cyan-300">Import files</button>}
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRefreshOrRebuild('refresh')}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-cyan-500/35 bg-[#061428] text-xs text-cyan-200 hover:border-cyan-300 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh Index</span>
            </button>
            {settingsOnly ? <button
              type="button"
              disabled={busy}
              onClick={() => void handleRefreshOrRebuild('rebuild')}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-cyan-500/35 bg-[#061428] text-xs text-slate-200 hover:border-cyan-300 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Rebuild FTS5</span>
            </button> : <button type="button" onClick={onOpenStorageSettings}
              className="px-2.5 py-1.5 rounded border border-cyan-500/35 bg-[#061428] text-xs text-cyan-200 hover:border-cyan-300 cursor-pointer">Vault &amp; Storage settings</button>}
          </div>
        </div>

        {settingsOnly ? <>
        <div className="flex flex-wrap items-center gap-2">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void openVaultAtPath(vaultPathInput, 'open');
            }}
            className="flex-1 min-w-[260px] flex items-center gap-1.5"
          >
            <input
              type="text"
              value={vaultPathInput}
              onChange={(e) => setVaultPathInput(e.target.value)}
              placeholder="C:\Users\YourName\SecondBrain"
              className="flex-1 min-w-[200px] px-3 py-1.5 rounded border border-cyan-500/35 bg-[#030916] text-xs font-mono text-white"
            />
            {vaultPathInput.trim() && vaultPathInput.trim() !== status?.vaultPath && (
              <button
                type="submit"
                disabled={busy || Boolean(pickingFolder)}
                className="px-2.5 py-1.5 rounded border border-cyan-400/50 bg-cyan-500/20 hover:bg-cyan-500/35 text-xs text-cyan-100 font-medium cursor-pointer whitespace-nowrap shrink-0"
              >
                Use Path
              </button>
            )}
          </form>
          <button
            type="button"
            disabled={busy || Boolean(pickingFolder)}
            onClick={() => void handleOpenExplorerForVault('open')}
            title="Open Explorer to choose an existing vault folder"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded border border-cyan-400/45 bg-cyan-500/20 hover:bg-cyan-500/30 disabled:opacity-60 text-xs text-white font-medium cursor-pointer whitespace-nowrap shrink-0"
          >
            {pickingFolder === 'open' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <FolderOpen className="w-3.5 h-3.5" />
            )}
            <span>
              {pickingFolder === 'open' ? 'Opening Explorer...' : 'Open Existing Folder'}
            </span>
          </button>
          <button
            type="button"
            disabled={busy || Boolean(pickingFolder)}
            onClick={() => void handleOpenExplorerForVault('create')}
            title="Open Explorer to choose or create a folder for your Starter Vault"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded border border-emerald-400/45 bg-emerald-500/15 hover:bg-emerald-500/25 disabled:opacity-60 text-xs text-emerald-200 font-medium cursor-pointer whitespace-nowrap shrink-0"
          >
            {pickingFolder === 'create' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <FolderPlus className="w-3.5 h-3.5" />
            )}
            <span>
              {pickingFolder === 'create' ? 'Opening Explorer...' : 'Create Starter Vault'}
            </span>
          </button>
          <button
            type="button"
            disabled={busy || Boolean(pickingFolder)}
            onClick={() => void handleSwitchToSample()}
            className="px-2.5 py-1.5 rounded border border-amber-400/35 bg-amber-500/10 text-xs text-amber-200 cursor-pointer whitespace-nowrap shrink-0"
          >
            Sample Vault
          </button>
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={Boolean(status?.autoCreateFolders)}
            onChange={(e) => void handleToggleAutoCreate(e.target.checked)}
            className="accent-cyan-400"
          />
          <span>Allow automatic folder creation during filing (off uses existing folders only)</span>
        </label>
        </> : status && <p className="text-xs text-slate-400 break-all">{status.vaultPath}</p>}
      </div>

      {notice && (
        <div className="p-2.5 rounded-lg border border-emerald-400/40 bg-emerald-500/10 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {errorMsg && (
        <div className="p-2.5 rounded-lg border border-rose-400/40 bg-rose-500/10 text-xs text-rose-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Search + Note Editor Split */}
      {!settingsOnly && <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Search Results Column */}
        <div className="lg:col-span-5 space-y-2.5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runSearch(query);
            }}
            className="flex items-center gap-2"
          >
            <div className="flex-1 flex items-center gap-2 px-3 py-2 rounded-lg border border-cyan-500/35 bg-[#030916]">
              <Search className="w-4 h-4 text-cyan-300 shrink-0" />
              <input
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  void runSearch(e.target.value);
                }}
                placeholder="Search filenames, headings, body, tags..."
                className="w-full bg-transparent text-xs text-white placeholder-slate-400 focus:outline-none"
              />
            </div>
          </form>

          <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
            {results.map((hit) => (
              <button
                key={hit.docId}
                type="button"
                onClick={() => void openNote(hit.relativePath, hit.matchedHeading)}
                className={`w-full text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                  selectedDoc?.relativePath === hit.relativePath
                    ? 'border-cyan-300 bg-cyan-500/15'
                    : 'border-cyan-500/20 bg-[#051022]/90 hover:border-cyan-400/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white truncate">{hit.title}</span>
                  <span
                    className={`text-[10px] font-mono px-1.5 py-0.5 rounded shrink-0 ${
                      hit.searchable
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-slate-700/60 text-slate-300'
                    }`}
                  >
                    {hit.searchable ? 'Searchable' : `${hit.fileType} (Metadata)`}
                  </span>
                </div>
                <div className="text-[10px] font-mono text-cyan-300/80 truncate mt-0.5">
                  {hit.relativePath}
                </div>
                {hit.matchedHeading && (
                  <div className="text-[11px] text-cyan-100 mt-1">
                    Heading: {renderHighlightedSnippet(hit.matchedHeading)}
                  </div>
                )}
                <p className="text-[11px] text-slate-300 mt-1 line-clamp-2">
                  {renderHighlightedSnippet(hit.snippet)}
                </p>
              </button>
            ))}

            {results.length === 0 && (
              <div className="p-4 rounded-lg border border-cyan-500/20 bg-[#051022] text-xs text-slate-400 text-center">
                No matching passages found in vault.
              </div>
            )}
          </div>
        </div>

        {/* Inline Markdown Reader / Editor Column */}
        <div className="lg:col-span-7 p-3.5 rounded-lg border border-cyan-500/25 bg-[#051022]/95 flex flex-col gap-2.5">
          {selectedDoc ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cyan-500/20 pb-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-mono text-cyan-300 truncate">
                    {selectedDoc.relativePath}
                  </div>
                  {matchedHeadingBanner && (
                    <div className="text-[11px] text-amber-200 mt-0.5">
                      Opened at matched passage: {matchedHeadingBanner.replace(/\[\[|\]\]/g, '')}
                    </div>
                  )}
                </div>
                {selectedDoc.searchable && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSaveEditedNote()}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-cyan-500 hover:bg-cyan-400 text-[#031020] font-semibold text-xs cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>Save Markdown</span>
                  </button>
                )}
              </div>

              {conflictPath && (
                <div className="p-2.5 rounded border border-amber-400/50 bg-amber-500/15 text-xs text-amber-100 flex items-center justify-between gap-2">
                  <span>
                    External modification preserved separately. Saved copy: <code>{conflictPath}</code>
                  </span>
                </div>
              )}

              {selectedDoc.searchable ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={editorTitle}
                      onChange={(e) => setEditorTitle(e.target.value)}
                      placeholder="Note Title"
                      className="px-2.5 py-1.5 rounded border border-cyan-500/30 bg-[#030916] text-xs text-white"
                    />
                    <input
                      type="text"
                      value={editorTags}
                      onChange={(e) => setEditorTags(e.target.value)}
                      placeholder="comma, separated, tags"
                      className="px-2.5 py-1.5 rounded border border-cyan-500/30 bg-[#030916] text-xs font-mono text-cyan-200"
                    />
                  </div>
                  <textarea
                    value={editorBody}
                    onChange={(e) => setEditorBody(e.target.value)}
                    rows={12}
                    className="w-full px-3 py-2.5 rounded border border-cyan-500/30 bg-[#030916] text-xs font-mono text-slate-100 leading-relaxed focus:outline-none focus:border-cyan-300"
                  />
                </>
              ) : (
                <div className="p-4 rounded border border-cyan-500/20 bg-[#030916] text-xs text-slate-300 space-y-1.5">
                  <div className="flex items-center gap-2 text-white font-semibold">
                    <FileCode className="w-4 h-4 text-amber-300" />
                    <span>Non-text file preserved in vault ({selectedDoc.fileType})</span>
                  </div>
                  <p>Size: {selectedDoc.sizeBytes} bytes</p>
                  <p className="text-slate-400">
                    Binary asset is untouched on disk and tracked in metadata without modifying its
                    contents.
                  </p>
                </div>
              )}
            </>
          ) : (
            <div className="h-64 flex flex-col items-center justify-center text-center text-xs text-slate-400 gap-2">
              <FileText className="w-7 h-7 text-cyan-300/60" />
              <span>Select any search result or vault file on the left to inspect or edit it.</span>
              <span className="text-[11px] font-mono text-slate-500">
                Indexed docs: {docs.length}
              </span>
            </div>
          )}
        </div>
      </div>}

      {/* Visible & Editable Automatic Filing Rules */}
      {settingsOnly && <div className="p-3.5 rounded-lg border border-cyan-500/25 bg-[#051022]/95 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-cyan-300" />
            <h4 className="text-xs font-bold tracking-wider uppercase text-white">
              Automatic Filing Rules ({rules.length})
            </h4>
          </div>
          <span className="text-[11px] text-slate-400">
            Order: Explicit Folder → User/Plugin Rules → Confident Folder Match → Inbox
          </span>
        </div>

        <form onSubmit={(e) => void handleAddRule(e)} className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={newRulePattern}
            onChange={(e) => setNewRulePattern(e.target.value)}
            placeholder="Keyword (e.g. GameMind)"
            className="w-44 px-2.5 py-1.5 rounded border border-cyan-500/30 bg-[#030916] text-xs text-white"
          />
          <input
            type="text"
            value={newRuleFolder}
            onChange={(e) => setNewRuleFolder(e.target.value)}
            placeholder="Target Folder (e.g. Projects/GameMind)"
            className="flex-1 min-w-[180px] px-2.5 py-1.5 rounded border border-cyan-500/30 bg-[#030916] text-xs font-mono text-white"
          />
          <select
            value={newRuleDomain}
            onChange={(e) => setNewRuleDomain(e.target.value)}
            className="px-2.5 py-1.5 rounded border border-cyan-500/30 bg-[#030916] text-xs text-white"
          >
            <option value="projects">Projects</option>
            <option value="ai-tech">AI &amp; Tech</option>
            <option value="learning">Learning</option>
            <option value="ideas">Ideas</option>
            <option value="reference">Reference</option>
          </select>
          <button
            type="submit"
            className="flex items-center gap-1 px-3 py-1.5 rounded bg-cyan-500/20 border border-cyan-400/45 text-xs text-white cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Rule</span>
          </button>
        </form>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          {rules.map((r) => (
            <div
              key={r.id}
              className="px-3 py-2 rounded border border-cyan-500/20 bg-[#030916] flex items-center justify-between gap-2 text-xs"
            >
              <div className="min-w-0">
                <div className="font-mono text-cyan-200 truncate">
                  {r.pattern} → {r.target_folder}
                </div>
                <div className="text-[10px] text-slate-400">
                  domain: {r.domain_id} {r.source_plugin_id ? `· plugin: ${r.source_plugin_id}` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleDeleteRule(r.id)}
                className="p-1 rounded text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                title="Delete rule"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      </div>}

      {/* Fallback Interactive Folder Browser Modal (used when native Explorer is unavailable) */}
      {settingsOnly && browserMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-xl hud-panel hud-panel-glow p-5 space-y-3.5">
            <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2.5">
              <div className="flex items-center gap-2">
                {browserMode === 'create' ? (
                  <FolderPlus className="w-4 h-4 text-emerald-300" />
                ) : (
                  <FolderOpen className="w-4 h-4 text-cyan-300" />
                )}
                <h3 className="text-sm font-semibold text-white">
                  {browserMode === 'create'
                    ? 'Choose or Create Folder for Starter Vault'
                    : 'Choose Existing Vault Folder'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setBrowserMode(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {browserData && (
              <>
                <div className="flex flex-wrap items-center gap-1.5">
                  {browserData.roots.map((root) => (
                    <button
                      key={root.fullPath}
                      type="button"
                      onClick={() => void loadBrowserDir(root.fullPath)}
                      className="px-2 py-1 rounded border border-cyan-500/25 bg-[#051022] hover:border-cyan-300 text-[11px] text-cyan-200 cursor-pointer"
                    >
                      {root.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!browserData.parentDir || browserLoading}
                    onClick={() =>
                      browserData.parentDir && void loadBrowserDir(browserData.parentDir)
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-cyan-500/30 bg-[#051022] text-xs text-slate-200 hover:border-cyan-300 disabled:opacity-40 cursor-pointer shrink-0"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                    <span>Up</span>
                  </button>
                  <div className="flex-1 min-w-0 px-2.5 py-1.5 rounded border border-cyan-500/25 bg-[#030916] font-mono text-xs text-cyan-100 truncate">
                    {browserData.currentDir}
                  </div>
                </div>

                {browserMode === 'create' && (
                  <form
                    onSubmit={(e) => void handleCreateFolderInBrowser(e)}
                    className="flex items-center gap-2"
                  >
                    <input
                      type="text"
                      value={newFolderName}
                      onChange={(e) => setNewFolderName(e.target.value)}
                      placeholder="New folder name (e.g. SecondBrainVault)"
                      className="flex-1 px-2.5 py-1.5 rounded border border-emerald-400/35 bg-[#030916] text-xs text-white placeholder:text-slate-500"
                    />
                    <button
                      type="submit"
                      disabled={!newFolderName.trim() || browserLoading}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded border border-emerald-400/45 bg-emerald-500/20 hover:bg-emerald-500/35 disabled:opacity-50 text-xs text-emerald-100 font-medium cursor-pointer shrink-0"
                    >
                      <FolderPlus className="w-3.5 h-3.5" />
                      <span>New Folder</span>
                    </button>
                  </form>
                )}

                {browserError && (
                  <div className="p-2 rounded border border-rose-400/40 bg-rose-500/10 text-xs text-rose-200">
                    {browserError}
                  </div>
                )}

                <div className="max-h-56 overflow-y-auto rounded-lg border border-cyan-500/20 bg-[#030916] divide-y divide-cyan-500/10">
                  {browserLoading ? (
                    <div className="py-8 flex items-center justify-center gap-2 text-xs text-cyan-200">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Loading folders...</span>
                    </div>
                  ) : browserData.directories.length === 0 ? (
                    <div className="py-6 text-center text-xs text-slate-400">
                      No subfolders here. You can select this directory or create a new folder above.
                    </div>
                  ) : (
                    browserData.directories.map((dir) => (
                      <button
                        key={dir.fullPath}
                        type="button"
                        onClick={() => void loadBrowserDir(dir.fullPath)}
                        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-cyan-500/10 text-xs text-slate-200 cursor-pointer"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <Folder className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                          <span className="truncate">{dir.name}</span>
                        </span>
                        <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      </button>
                    ))
                  )}
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setBrowserMode(null)}
                    className="px-3 py-1.5 rounded border border-slate-700 text-xs text-slate-300 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = browserData.currentDir;
                      const chosenMode = browserMode;
                      setBrowserMode(null);
                      setVaultPathInput(target);
                      void openVaultAtPath(target, chosenMode);
                    }}
                    className="px-3.5 py-1.5 rounded bg-cyan-500 hover:bg-cyan-400 text-[#031020] font-semibold text-xs cursor-pointer"
                  >
                    {browserMode === 'create'
                      ? 'Create Starter Vault Here'
                      : 'Open This Folder'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
