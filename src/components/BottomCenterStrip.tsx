import React, { useEffect, useRef, useState } from 'react';
import {
  CalendarCheck,
  CheckCircle2,
  CornerDownLeft,
  FilePlus2,
  FolderOpen,
  FolderSync,
  Globe,
  Lightbulb,
  Loader2,
  MessageSquareText,
  Sparkles,
  Undo2,
  Upload,
  CheckSquare,
  GitCompare,
  Wrench,
  ScanSearch,
  Tags,
  X,
} from 'lucide-react';
import type { QuickNoteSaveResult, VaultDocSummary, VaultStatusInfo } from '../types/brain';
import { apiFetch } from '../utils/securityClient';
import type { LiveChatWidgetMode } from './LiveAiChatWidget';

interface BottomCenterStripProps {
  open: boolean;
  onClose: () => void;
  onQuickAction: (
    action:
      | 'new-note'
      | 'new-task'
      | 'capture-idea'
      | 'import-file'
      | 'connect-folder'
      | 'brain-scan'
      | 'auto-tag'
      | 'daily-review'
      | 'synthesize'
  ) => void;
  vaultStatus: VaultStatusInfo | null;
  recentVaultDocs: VaultDocSummary[];
  activeProviderLabel: string;
  onOpenVaultNote: (relativePath: string) => void;
  onOpenImportSource: () => void;
  onOpenAskMyNotes: () => void;
  onOpenLiveChat?: (mode: LiveChatWidgetMode) => void;
  onVaultChanged: () => void;
  quickNoteFocusTrigger: number;
}

export const BottomCenterStrip: React.FC<BottomCenterStripProps> = ({
  open,
  onClose,
  onQuickAction,
  vaultStatus,
  recentVaultDocs,
  activeProviderLabel,
  onOpenVaultNote,
  onOpenImportSource,
  onOpenAskMyNotes,
  onOpenLiveChat,
  onVaultChanged,
  quickNoteFocusTrigger,
}) => {
  const [noteDraft, setNoteDraft] = useState('');
  const [explicitFolder, setExplicitFolder] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [lastSaved, setLastSaved] = useState<QuickNoteSaveResult | null>(null);
  const [moveMenuOpen, setMoveMenuOpen] = useState(false);
  const [moveTargetFolder, setMoveTargetFolder] = useState('Projects');
  const [alwaysRuleChecked, setAlwaysRuleChecked] = useState(false);
  const [rulePatternInput, setRulePatternInput] = useState('');

  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const pendingTokenRef = useRef<string | null>(null);
  const inFlightRef = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
      inputRef.current?.focus();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open, quickNoteFocusTrigger]);

  const handleSaveQuickNote = async () => {
    const trimmed = noteDraft.trim();
    if (!trimmed || inFlightRef.current) return;

    inFlightRef.current = true;
    setSaving(true);
    setSaveError(null);

    if (!pendingTokenRef.current) {
      pendingTokenRef.current = `qn-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    }

    try {
      const res = await apiFetch('/api/vault/quick-note', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: trimmed,
          explicitFolder: explicitFolder.trim() || undefined,
          clientNoteToken: pendingTokenRef.current,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSaveError(data.error || 'Could not write Markdown file. Draft kept intact.');
        return;
      }

      const result = data.result as QuickNoteSaveResult;
      setLastSaved(result);
      setNoteDraft('');
      pendingTokenRef.current = null;
      setMoveMenuOpen(false);
      setRulePatternInput(result.title.split(/\s+/)[0] || '');
      onVaultChanged();
    } catch (err) {
      setSaveError(
        err instanceof Error
          ? `${err.message} — your draft has been preserved.`
          : 'Failed to save Markdown note. Your draft has been preserved.'
      );
    } finally {
      inFlightRef.current = false;
      setSaving(false);
    }
  };

  const handleUndoFiling = async () => {
    if (!lastSaved) return;
    try {
      const res = await apiFetch('/api/vault/undo-filing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          relativePath: lastSaved.relativePath,
          targetFolder: 'Inbox',
        }),
      });
      const data = await res.json();
      if (res.ok && data.result) {
        setLastSaved({
          ...lastSaved,
          relativePath: data.result.newRelativePath,
          folder: 'Inbox',
          reason: 'Returned to Inbox (note kept intact)',
        });
        onVaultChanged();
      }
    } catch {
      // ignore
    }
  };

  const handleMoveNote = async () => {
    if (!lastSaved || !moveTargetFolder.trim()) return;
    try {
      const res = await apiFetch('/api/vault/move-note', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          relativePath: lastSaved.relativePath,
          targetFolder: moveTargetFolder.trim(),
          createRulePattern: alwaysRuleChecked && rulePatternInput.trim() ? rulePatternInput.trim() : undefined,
        }),
      });
      const data = await res.json();
      if (res.ok && data.result) {
        setLastSaved({
          ...lastSaved,
          relativePath: data.result.newRelativePath,
          folder: moveTargetFolder.trim(),
          reason:
            alwaysRuleChecked && rulePatternInput.trim()
              ? `Moved & saved rule "${rulePatternInput.trim()} → ${moveTargetFolder.trim()}"`
              : `Moved to ${moveTargetFolder.trim()}`,
        });
        setMoveMenuOpen(false);
        setAlwaysRuleChecked(false);
        onVaultChanged();
      }
    } catch {
      // ignore
    }
  };

  const availableFolders = vaultStatus?.folders?.length
    ? vaultStatus.folders
    : ['Inbox', 'Projects', 'Reference', 'Sources'];

  const quickActions = [
    { id: 'new-note' as const, label: 'New Note', icon: <FilePlus2 className="w-4 h-4 text-cyan-300" /> },
    { id: 'new-task' as const, label: 'New Task', icon: <CheckSquare className="w-4 h-4 text-cyan-300" /> },
    { id: 'capture-idea' as const, label: 'Capture Idea', icon: <Lightbulb className="w-4 h-4 text-amber-300" /> },
    { id: 'import-file' as const, label: 'Ingest Files', icon: <Upload className="w-4 h-4 text-cyan-300" /> },
    { id: 'connect-folder' as const, label: 'Connect Folder', icon: <FolderSync className="w-4 h-4 text-cyan-300" /> },
    { id: 'brain-scan' as const, label: 'Brain Scan', icon: <ScanSearch className="w-4 h-4 text-cyan-300" /> },
    { id: 'auto-tag' as const, label: 'Auto-Tag & Link', icon: <Tags className="w-4 h-4 text-emerald-300" /> },
    { id: 'daily-review' as const, label: 'Daily Review', icon: <CalendarCheck className="w-4 h-4 text-emerald-300" /> },
    { id: 'synthesize' as const, label: 'Synthesize', icon: <Sparkles className="w-4 h-4 text-purple-300" /> },
  ];

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="workspace-actions-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      className="m-auto w-[94vw] max-w-5xl max-h-[90vh] overflow-y-auto rounded-xl border border-cyan-500/35 bg-[#030812] p-3 text-slate-100 shadow-2xl backdrop:bg-black/70"
    >
      <div className="flex items-center justify-between gap-2 px-1 pb-3">
        <h2 id="workspace-actions-title" className="text-sm font-semibold text-white">Workspace actions</h2>
        <button type="button" onClick={onClose} aria-label="Close workspace actions" className="p-1.5 rounded-lg border border-cyan-500/30 text-cyan-200 hover:text-white hover:border-cyan-400 cursor-pointer">
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="grid grid-cols-1 gap-3">
      {/* Quick Note editor (on demand) */}
      <section className="hud-panel p-3.5 flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cyan-500/20 pb-2">
          <div className="flex items-center gap-2">
            <h2
              className="text-xs font-bold tracking-[0.14em] text-white"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              QUICK NOTE
            </h2>
            <span className="text-[10px] font-mono text-cyan-300/80">
              Ctrl+Shift+N · Enter saves .md · Shift+Enter newline
            </span>
          </div>

          {/* 3 Primary Home Actions + Active AI */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => inputRef.current?.focus()}
              className="px-2.5 py-1 rounded border border-cyan-400/50 bg-cyan-500/15 text-[11px] font-medium text-white cursor-pointer"
            >
              Quick Note
            </button>
            <button
              type="button"
              onClick={onOpenImportSource}
              className="flex items-center gap-1 px-2.5 py-1 rounded border border-cyan-500/35 bg-[#061326] hover:border-cyan-300 text-[11px] text-cyan-200 cursor-pointer"
            >
              <Globe className="w-3 h-3" />
              <span>Import a Source</span>
            </button>
            <button
              type="button"
              onClick={onOpenAskMyNotes}
              className="flex items-center gap-1 px-2.5 py-1 rounded border border-emerald-400/40 bg-emerald-500/10 hover:border-emerald-300 text-[11px] text-emerald-200 cursor-pointer"
            >
              <MessageSquareText className="w-3 h-3" />
              <span>Ask My Notes</span>
            </button>
            <button
              type="button"
              onClick={() => onQuickAction('brain-scan')}
              title="Scan notes and group similar notes into Sub-Domains"
              className="flex items-center gap-1 px-2.5 py-1 rounded border border-cyan-400/45 bg-cyan-500/15 hover:border-cyan-300 text-[11px] text-cyan-100 cursor-pointer whitespace-nowrap shrink-0"
            >
              <ScanSearch className="w-3 h-3 text-cyan-300" />
              <span>Brain Scan</span>
            </button>
            <button
              type="button"
              onClick={() => onQuickAction('auto-tag')}
              title="Auto-tag notes against canonical taxonomy and discover tag-driven connections"
              className="flex items-center gap-1 px-2.5 py-1 rounded border border-emerald-400/45 bg-emerald-500/10 hover:border-emerald-300 text-[11px] text-emerald-100 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Tags className="w-3 h-3 text-emerald-300" />
              <span>Auto-Tag</span>
            </button>
            {onOpenLiveChat && (
              <>
                <button
                  type="button"
                  onClick={() => onOpenLiveChat('preview-changes')}
                  title="Open Preview Changes mode to stage and approve AI edits to local source files"
                  className="flex items-center gap-1 px-2.5 py-1 rounded border border-amber-400/40 bg-amber-500/10 hover:border-amber-300 text-[11px] text-amber-200 cursor-pointer whitespace-nowrap"
                >
                  <GitCompare className="w-3 h-3" />
                  <span>Preview Changes</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenLiveChat('troubleshoot')}
                  title="Open Live AI Chat & Approval-Gated Program Troubleshooter (Ctrl+/)"
                  className="flex items-center gap-1 px-2.5 py-1 rounded border border-cyan-500/35 bg-[#061326] hover:border-cyan-300 text-[11px] text-cyan-200 cursor-pointer whitespace-nowrap"
                >
                  <Wrench className="w-3 h-3" />
                  <span>Live Troubleshoot</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => onOpenLiveChat?.('chat')}
              title="Open Live AI Chat with active provider"
              className="text-[10px] font-mono text-slate-300 hover:text-cyan-200 pl-1 cursor-pointer"
            >
              AI: {activeProviderLabel}
            </button>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-2">
          <textarea
            ref={inputRef}
            rows={2}
            value={noteDraft}
            onChange={(e) => {
              setNoteDraft(e.target.value);
              pendingTokenRef.current = null;
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSaveQuickNote();
              }
            }}
            placeholder="Type an idea or note and press Enter (works offline even if every AI is stopped)..."
            className="flex-1 px-3 py-2 rounded-lg border border-cyan-500/35 bg-[#030916] text-xs sm:text-sm text-white placeholder-slate-400 focus:outline-none focus:border-cyan-300 resize-none"
          />
          <div className="flex items-center gap-2 shrink-0">
            <select
              value={explicitFolder}
              onChange={(e) => setExplicitFolder(e.target.value)}
              title="Filing destination (Auto follows rules -> local match -> Inbox)"
              className="px-2.5 py-2 rounded-lg border border-cyan-500/30 bg-[#030916] text-xs text-slate-200"
            >
              <option value="">Auto-File (Rules)</option>
              {availableFolders.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={saving || !noteDraft.trim()}
              onClick={() => void handleSaveQuickNote()}
              className="px-3.5 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-[#031020] font-semibold text-xs flex items-center gap-1.5 cursor-pointer"
            >
              {saving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CornerDownLeft className="w-3.5 h-3.5" />
              )}
              <span>Save .md</span>
            </button>
          </div>
        </div>

        {saveError && (
          <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-400/35 rounded px-2.5 py-1.5">
            {saveError}
          </div>
        )}

        {/* Saved Feedback with Open / Move / Undo Filing */}
        {lastSaved && (
          <div className="p-2 rounded-lg border border-emerald-400/35 bg-emerald-500/10 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
              <span className="text-emerald-100 truncate">
                Saved to <code className="font-mono text-white">{lastSaved.relativePath}</code> (
                {lastSaved.reason})
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onOpenVaultNote(lastSaved.relativePath)}
                className="flex items-center gap-1 px-2 py-0.5 rounded border border-cyan-400/45 bg-cyan-500/15 text-cyan-100 cursor-pointer"
              >
                <FolderOpen className="w-3 h-3" />
                <span>Open</span>
              </button>
              <button
                type="button"
                onClick={() => setMoveMenuOpen((v) => !v)}
                className="px-2 py-0.5 rounded border border-cyan-400/45 text-slate-100 cursor-pointer"
              >
                Move
              </button>
              <button
                type="button"
                onClick={() => void handleUndoFiling()}
                className="flex items-center gap-1 px-2 py-0.5 rounded border border-amber-400/45 text-amber-200 cursor-pointer"
              >
                <Undo2 className="w-3 h-3" />
                <span>Undo Filing</span>
              </button>
            </div>
          </div>
        )}

        {moveMenuOpen && lastSaved && (
          <div className="p-2.5 rounded-lg border border-cyan-500/30 bg-[#040c1a] flex flex-wrap items-center gap-2 text-xs">
            <input
              type="text"
              value={moveTargetFolder}
              onChange={(e) => setMoveTargetFolder(e.target.value)}
              placeholder="Target folder (e.g. Projects/GameMind)"
              className="px-2.5 py-1 rounded border border-cyan-500/30 bg-[#030916] font-mono text-white"
            />
            <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={alwaysRuleChecked}
                onChange={(e) => setAlwaysRuleChecked(e.target.checked)}
                className="accent-cyan-400"
              />
              <span>Always file similar notes here (keyword:</span>
            </label>
            {alwaysRuleChecked && (
              <input
                type="text"
                value={rulePatternInput}
                onChange={(e) => setRulePatternInput(e.target.value)}
                placeholder="GameMind"
                className="w-28 px-2 py-0.5 rounded border border-cyan-500/30 bg-[#030916] font-mono text-cyan-200"
              />
            )}
            <button
              type="button"
              onClick={() => void handleMoveNote()}
              className="px-2.5 py-1 rounded bg-cyan-500 text-[#031020] font-semibold cursor-pointer"
            >
              Confirm Move
            </button>
          </div>
        )}

        {/* Recent Notes & Vault Folders Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 pt-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-slate-500 uppercase tracking-wider text-[10px]">Recent:</span>
            {recentVaultDocs.slice(0, 4).map((doc) => (
              <button
                key={doc.id}
                type="button"
                onClick={() => onOpenVaultNote(doc.relativePath)}
                className="px-2 py-0.5 rounded border border-cyan-500/20 bg-[#040c1a] hover:border-cyan-400 text-cyan-200 truncate max-w-[160px] cursor-pointer"
              >
                {doc.title}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-slate-400">
            <span>Folders:</span>
            {availableFolders.slice(0, 5).map((f) => (
              <span key={f} className="text-slate-300">
                {f}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* QUICK ACTIONS Strip (Preserved) */}
      <section className="hud-panel p-3.5 flex flex-col">
        <div className="flex items-center justify-between border-b border-cyan-500/20 pb-1.5 mb-2.5">
          <h2
            className="text-xs font-bold tracking-[0.14em] text-white"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            QUICK ACTIONS
          </h2>
        </div>

        <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-2">
          {quickActions.map((qa) => (
            <button
              key={qa.id}
              type="button"
              onClick={() => onQuickAction(qa.id)}
              className="flex flex-col items-center justify-center gap-1.5 p-2.5 rounded-lg border border-cyan-500/25 bg-[#061326]/90 hover:border-cyan-300/70 hover:bg-cyan-500/15 transition-all cursor-pointer text-center"
            >
              {qa.icon}
              <span className="text-[11px] font-medium text-slate-200 leading-tight whitespace-nowrap">
                {qa.label}
              </span>
            </button>
          ))}
        </div>
      </section>
      </div>
    </dialog>
  );
};
