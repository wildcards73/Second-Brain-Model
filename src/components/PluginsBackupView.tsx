import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Download,
  GitBranch,
  GitPullRequest,
  Link2,
  Loader2,
  Lock,
  Pin,
  PlugZap,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Trash2,
  Upload,
} from 'lucide-react';
import type { PluginItem } from '../types/brain';
import { triggerSafeDownload } from '../utils/fileStorage';
import { apiFetch } from '../utils/securityClient';

interface GitUpdateStatusInfo {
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
  currentCommit?: {
    hash: string;
    shortHash: string;
    subject: string;
    committedAt?: string;
  };
  dirtyFilesCount: number;
  dirtyFiles: string[];
  aheadCount: number;
  behindCount: number;
  distBuilt: boolean;
  envProtected: boolean;
  dataDirProtected: boolean;
  canAutoRestart: boolean;
}

interface GitCheckSummary {
  upToDate: boolean;
  aheadCount: number;
  behindCount: number;
  incomingCommits: Array<{ hash: string; subject: string }>;
  changedFiles: string[];
}

interface PluginsBackupViewProps {
  section: 'storage' | 'plugins';
  onVaultChanged?: () => void;
}

interface PluginPreviewResponse {
  manifest: {
    id: string;
    name: string;
    version: string;
    minAppVersion?: string;
    description: string;
    author: string;
    filingRules?: Array<{ pattern: string; targetFolder: string; domainId: string }>;
  };
  valid: boolean;
  errors: string[];
  permissions: {
    scopes: string[];
    summary: string;
  };
  compatible: boolean;
  compatibilityNote: string;
}

export const PluginsBackupView: React.FC<PluginsBackupViewProps> = ({ section, onVaultChanged }) => {
  const [plugins, setPlugins] = useState<PluginItem[]>([]);
  const [githubUrl, setGithubUrl] = useState('');
  const [manifestText, setManifestText] = useState('');
  const [preview, setPreview] = useState<PluginPreviewResponse | null>(null);
  const [previewSourceUrl, setPreviewSourceUrl] = useState<string | undefined>(undefined);

  const [restoreTargetPath, setRestoreTargetPath] = useState('');
  const [restoreZipBase64, setRestoreZipBase64] = useState<string>('');
  const [restoreFileName, setRestoreFileName] = useState<string>('');
  const [restorePassword, setRestorePassword] = useState('');
  const [encryptBackup, setEncryptBackup] = useState(true);
  const [backupPassword, setBackupPassword] = useState('');

  const [updateStatus, setUpdateStatus] = useState<GitUpdateStatusInfo | null>(null);
  const [repoConnectUrl, setRepoConnectUrl] = useState('');
  const [repoBranch, setRepoBranch] = useState('main');
  const [stashLocalEdits, setStashLocalEdits] = useState(true);
  const [autoBuildAfterPull, setAutoBuildAfterPull] = useState(true);
  const [checkSummary, setCheckSummary] = useState<GitCheckSummary | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [pendingReload, setPendingReload] = useState(false);
  const [pendingRestart, setPendingRestart] = useState(false);
  const [restartingServer, setRestartingServer] = useState(false);

  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadPlugins = useCallback(async () => {
    try {
      const res = await apiFetch('/api/plugins');
      if (!res.ok) return;
      const data = (await res.json()) as { plugins: PluginItem[] };
      setPlugins(data.plugins);
    } catch {
      // ignore
    }
  }, []);

  const loadUpdateStatus = useCallback(async () => {
    try {
      const res = await apiFetch('/api/updates/status');
      if (!res.ok) return;
      const data = (await res.json()) as { status: GitUpdateStatusInfo };
      setUpdateStatus(data.status);
      if (data.status.branch) setRepoBranch(data.status.branch);
      if (data.status.remoteUrl && !repoConnectUrl) {
        setRepoConnectUrl(data.status.remoteUrl.replace(/\.git$/i, ''));
      }
    } catch {
      // ignore
    }
  }, [repoConnectUrl]);

  useEffect(() => {
    if (section !== 'plugins') return;
    void loadPlugins();
    void loadUpdateStatus();
  }, [section, loadPlugins, loadUpdateStatus]);

  const handleConnectGitRepo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repoConnectUrl.trim()) return;
    setUpdateBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await apiFetch('/api/updates/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repoUrl: repoConnectUrl.trim(),
          branch: repoBranch.trim() || 'main',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Failed to connect GitHub repository.');
        return;
      }
      setUpdateStatus(data.status as GitUpdateStatusInfo);
      setNotice(
        `Connected folder to ${data.status.remoteUrl} (${data.status.branch || repoBranch}). Future updates can be pulled directly without downloading ZIP files.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to connect GitHub repository.');
    } finally {
      setUpdateBusy(false);
    }
  };

  const handleCheckUpdates = async () => {
    setUpdateBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await apiFetch('/api/updates/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ branch: repoBranch.trim() || undefined }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Failed to check GitHub for updates.');
        return;
      }
      setUpdateStatus(data.status as GitUpdateStatusInfo);
      setCheckSummary({
        upToDate: Boolean(data.upToDate),
        aheadCount: Number(data.aheadCount || 0),
        behindCount: Number(data.behindCount || 0),
        incomingCommits: Array.isArray(data.incomingCommits) ? data.incomingCommits : [],
        changedFiles: Array.isArray(data.changedFiles) ? data.changedFiles : [],
      });
      if (data.upToDate) {
        setNotice('Already up to date with GitHub.');
      } else {
        setNotice(`${data.behindCount} new commit(s) ready to pull from GitHub.`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to check GitHub for updates.');
    } finally {
      setUpdateBusy(false);
    }
  };

  const handlePullUpdates = async () => {
    setUpdateBusy(true);
    setErrorMsg(null);
    setNotice(null);
    setPendingReload(false);
    setPendingRestart(false);
    try {
      const res = await apiFetch('/api/updates/pull', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          branch: repoBranch.trim() || undefined,
          stashLocalChanges: stashLocalEdits,
          autoInstallAndBuild: autoBuildAfterPull,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Failed to pull updates from GitHub.');
        return;
      }
      setUpdateStatus(data.status as GitUpdateStatusInfo);
      setCheckSummary(null);
      const count = Array.isArray(data.pulledCommits) ? data.pulledCommits.length : 0;
      const changedCount = Array.isArray(data.changedFiles) ? data.changedFiles.length : 0;
      const reloadRecommended = Boolean(data.reloadRecommended);
      const restartRecommended = Boolean(data.restartRecommended);

      const extras: string[] = [];
      if (data.stashed) extras.push('synced & stashed local edits safely');
      if (data.ranInstall) extras.push('installed updated packages');
      if (data.ranBuild) extras.push('rebuilt frontend bundle');

      if (restartRecommended) {
        setPendingRestart(true);
        setPendingReload(true);
        setNotice(
          `Pulled ${Math.max(count, changedCount > 0 ? 1 : 0)} update(s)${extras.length ? ` (${extras.join(', ')})` : ''}. Server code changed—restart the server or reload UI to apply.`
        );
      } else if (reloadRecommended) {
        setPendingReload(true);
        setNotice(
          `Pulled updates${extras.length ? ` (${extras.join(', ')})` : ''} — reloading interface to show latest UI...`
        );
        window.setTimeout(() => {
          window.location.reload();
        }, 900);
      } else {
        setNotice(
          count > 0 || changedCount > 0
            ? `Pulled updates${extras.length ? ` (${extras.join(', ')})` : ''}.`
            : 'Already up to date with GitHub.'
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to pull updates from GitHub.');
    } finally {
      setUpdateBusy(false);
    }
  };

  const handleRestartAndReload = async () => {
    setRestartingServer(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/updates/restart', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(
          data.error ||
            'Automatic restart is only available via launch-windows.bat. Close and reopen launch-windows.bat, then refresh.'
        );
        setRestartingServer(false);
        return;
      }
      setNotice('Restarting Second Brain OS server and reloading interface...');
      const deadline = Date.now() + 18000;
      const pollHealth = async () => {
        if (Date.now() > deadline) {
          window.location.reload();
          return;
        }
        try {
          const healthRes = await apiFetch('/api/health', { cache: 'no-store' });
          if (healthRes.ok) {
            window.location.reload();
            return;
          }
        } catch {
          // still restarting
        }
        window.setTimeout(() => void pollHealth(), 500);
      };
      window.setTimeout(() => void pollHealth(), 700);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to restart server.');
      setRestartingServer(false);
    }
  };

  const handleInspectPlugin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNotice(null);
    setPreview(null);
    setBusy(true);
    try {
      let parsedManifest: unknown;
      if (manifestText.trim()) {
        parsedManifest = JSON.parse(manifestText.trim());
      }
      const res = await apiFetch('/api/plugins/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          githubUrl: githubUrl.trim() || undefined,
          manifestJson: parsedManifest,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Plugin preview failed.');
        return;
      }
      setPreview(data as PluginPreviewResponse);
      setPreviewSourceUrl(githubUrl.trim() || undefined);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Invalid plugin manifest JSON or URL.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmInstall = async () => {
    if (!preview?.valid) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/plugins/install', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          manifest: preview.manifest,
          sourceUrl: previewSourceUrl,
          pinned: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Install failed.');
        return;
      }
      setPlugins(data.plugins as PluginItem[]);
      setPreview(null);
      setGithubUrl('');
      setManifestText('');
      setNotice(`Installed pinned declarative plugin "${preview.manifest.name}" v${preview.manifest.version}.`);
      onVaultChanged?.();
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePlugin = async (id: string, enabled: boolean) => {
    const res = await apiFetch(`/api/plugins/${encodeURIComponent(id)}/toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled }),
    });
    if (res.ok) {
      const data = await res.json();
      setPlugins(data.plugins as PluginItem[]);
      onVaultChanged?.();
    }
  };

  const handleRemovePlugin = async (id: string) => {
    const res = await apiFetch(`/api/plugins/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (res.ok) {
      const data = await res.json();
      setPlugins(data.plugins as PluginItem[]);
      setNotice('Plugin removed cleanly; all user vault notes and sources remain preserved.');
      onVaultChanged?.();
    }
  };

  const handleDownloadBackup = async () => {
    setErrorMsg(null);
    setNotice(null);
    if (encryptBackup && backupPassword.trim().length < 8) {
      setErrorMsg('Enter an encryption password (at least 8 characters) to create an encrypted backup ZIP.');
      return;
    }

    setBusy(true);
    try {
      const res = await apiFetch('/api/backup/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          encrypt: encryptBackup,
          password: encryptBackup ? backupPassword : '',
        }),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        setErrorMsg(errData.error || `Backup export failed (${res.status}).`);
        return;
      }

      const blob = await res.blob();
      const disposition = res.headers.get('Content-Disposition') || '';
      const fileMatch = disposition.match(/filename="([^"]+)"/i);
      const fileName =
        fileMatch?.[1] ||
        `second-brain-${encryptBackup ? 'encrypted-backup' : 'backup'}-${new Date().toISOString().slice(0, 10)}.zip`;
      triggerSafeDownload(fileName, blob, 'application/zip');
      setBackupPassword('');
      setNotice(
        encryptBackup
          ? `Exported AES-256-GCM encrypted ZIP backup (${fileName}). Secrets scrubbed from workspace snapshot and .env excluded.`
          : `Exported unencrypted ZIP backup (${fileName}). Hidden files like .env were excluded.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Backup export failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSelectRestoreZip = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setRestoreFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      setRestoreZipBase64(base64);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleRestoreZip = async () => {
    if (!restoreZipBase64) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/backup/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          zipBase64: restoreZipBase64,
          targetVaultPath: restoreTargetPath.trim() || undefined,
          password: restorePassword || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Backup restore failed.');
        return;
      }
      setNotice(
        `Restored ${data.result.restoredFiles} vault files into ${data.result.vaultPath} and rebuilt FTS5 index.`
      );
      setRestoreZipBase64('');
      setRestoreFileName('');
      setRestorePassword('');
      onVaultChanged?.();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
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

      {section === 'storage' && <>
      {/* Portable ZIP Backup & Restore */}
        <section className="p-3.5 rounded-lg border border-cyan-500/25 bg-[#051022]/95 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Archive className="w-4 h-4 text-cyan-300" />
              <h3 className="text-xs font-bold tracking-wider uppercase text-white">
                Portable Vault Backup &amp; Restore
              </h3>
            </div>
            <span className="flex items-center gap-1 text-[10px] font-mono text-emerald-300">
              <Lock className="w-3 h-3" />
              <span>Hidden Files Excluded</span>
            </span>
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">
            Export a ZIP containing vault files, filing rules, source records, and chat history.
            Hidden files such as <code>.env</code> are excluded. Enable AES-256-GCM encryption to
            protect notes and conversations inside the backup archive.
          </p>

          <div className="p-2.5 rounded border border-cyan-500/20 bg-[#030916] space-y-2">
            <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={encryptBackup}
                onChange={(e) => setEncryptBackup(e.target.checked)}
                className="accent-emerald-400"
              />
              <span>Encrypt Backup Archive (AES-256-GCM + scrypt)</span>
            </label>
            {encryptBackup && (
              <input
                type="password"
                value={backupPassword}
                onChange={(e) => setBackupPassword(e.target.value)}
                placeholder="Backup encryption password (min 8 characters)..."
                className="w-full px-2.5 py-1.5 rounded border border-cyan-500/30 bg-[#051022] text-xs text-white"
              />
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDownloadBackup()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-cyan-500 hover:bg-cyan-400 text-[#031020] font-semibold text-xs cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{encryptBackup ? 'Export Encrypted ZIP' : 'Export ZIP Backup'}</span>
            </button>

            <label className="flex items-center gap-1.5 px-3 py-1.5 rounded border border-cyan-500/35 bg-[#061428] text-xs text-cyan-100 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>{restoreFileName || 'Choose Backup .zip'}</span>
              <input type="file" accept=".zip" onChange={handleSelectRestoreZip} className="hidden" />
            </label>
          </div>

          {restoreZipBase64 && (
            <div className="p-2.5 rounded border border-cyan-400/35 bg-[#030916] space-y-2">
              <input
                type="password"
                value={restorePassword}
                onChange={(e) => setRestorePassword(e.target.value)}
                placeholder="Backup decryption password (required if archive is encrypted)"
                className="w-full px-2.5 py-1.5 rounded border border-cyan-500/30 bg-[#051022] text-xs text-white"
              />
              <input
                type="text"
                value={restoreTargetPath}
                onChange={(e) => setRestoreTargetPath(e.target.value)}
                placeholder="Optional target Windows folder (e.g. C:\Users\You\RestoredBrain)"
                className="w-full px-2.5 py-1.5 rounded border border-cyan-500/30 bg-[#051022] text-xs font-mono text-white"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRestoreZip()}
                className="px-3 py-1.5 rounded bg-emerald-400 text-slate-950 font-semibold text-xs cursor-pointer"
              >
                Restore Archive &amp; Rebuild FTS5
              </button>
            </div>
          )}
        </section>

      </>}
      {section === 'plugins' && <>
      {/* GitHub Direct Updates (No ZIP Re-Downloads) */}
      <section className="p-3.5 rounded-lg border border-cyan-500/25 bg-[#051022]/95 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <GitPullRequest className="w-4 h-4 text-cyan-300" />
            <h3 className="text-xs font-bold tracking-wider uppercase text-white">
              GitHub App Updates (Pull Without ZIP)
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-300 tabular-nums">
            <span className={updateStatus?.gitAvailable ? 'text-cyan-200' : 'text-emerald-300'}>
              {updateStatus?.gitAvailable
                ? updateStatus.gitVersion || 'git ready'
                : 'Archive Mode (No Git CLI needed)'}
            </span>
            <span className="text-slate-600">·</span>
            <span className={updateStatus?.envProtected ? 'text-emerald-300' : 'text-amber-300'}>
              {updateStatus?.envProtected ? '.env protected' : 'check .gitignore'}
            </span>
            <span className="text-slate-600">·</span>
            <span className={updateStatus?.dataDirProtected ? 'text-emerald-300' : 'text-amber-300'}>
              {updateStatus?.dataDirProtected ? 'local DB protected' : 'add .second-brain-data/'}
            </span>
          </div>
        </div>

        <p className="text-xs text-slate-300 leading-relaxed">
          Connect your local app folder to your GitHub repository once to pull future updates directly
          via Git or built-in HTTPS Archive sync—keeping your local <code>.env</code> keys, SQLite
          database, and Markdown vault untouched. You can also run <code>update-windows.bat</code>{' '}
          anytime before launching.
        </p>

        {updateStatus?.isConnected && updateStatus.remoteUrl ? (
          <div className="p-2.5 rounded border border-cyan-500/20 bg-[#030916] flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="space-y-0.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-cyan-200">
                <GitBranch className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                <span className="truncate">{updateStatus.remoteUrl}</span>
                <span className="text-slate-500">·</span>
                <span className="text-white">{updateStatus.branch || 'main'}</span>
                <span className="text-slate-500">·</span>
                <span className="text-slate-400">
                  {updateStatus.updateMode === 'git' ? 'Git CLI' : 'HTTPS Archive'}
                </span>
                {updateStatus.behindCount > 0 && (
                  <>
                    <span className="text-slate-500">·</span>
                    <span className="text-amber-300 tabular-nums">
                      {updateStatus.behindCount} behind
                    </span>
                  </>
                )}
              </div>
              {updateStatus.currentCommit && (
                <div className="text-[11px] text-slate-400 truncate font-mono">
                  Current: {updateStatus.currentCommit.shortHash} — {updateStatus.currentCommit.subject}
                </div>
              )}
              {updateStatus.dirtyFilesCount > 0 && (
                <div className="text-[11px] text-amber-300 font-mono tabular-nums">
                  {updateStatus.dirtyFilesCount} local modified file(s): {updateStatus.dirtyFiles.slice(0, 3).join(', ')}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={updateBusy || restartingServer}
                onClick={() => void handleCheckUpdates()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-cyan-500/40 bg-[#051226] hover:border-cyan-300 text-xs text-cyan-100 cursor-pointer disabled:opacity-45 whitespace-nowrap shrink-0"
              >
                {updateBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>Check Updates</span>
              </button>
              <button
                type="button"
                disabled={updateBusy || restartingServer}
                onClick={() => void handlePullUpdates()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-semibold text-xs cursor-pointer disabled:opacity-45 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Pull Updates</span>
              </button>
              {pendingReload && (
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-emerald-400/50 bg-emerald-500/20 hover:bg-emerald-500/30 text-xs text-emerald-100 font-medium cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Reload UI Now</span>
                </button>
              )}
              {pendingRestart && updateStatus.canAutoRestart && (
                <button
                  type="button"
                  disabled={restartingServer}
                  onClick={() => void handleRestartAndReload()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold text-xs cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {restartingServer ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  <span>Restart Server &amp; Reload UI</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="p-2.5 rounded border border-amber-400/30 bg-[#081529] text-xs text-amber-100">
            This folder isn&apos;t linked to a GitHub repo yet (typical if started from a ZIP
            download). Paste your GitHub repository URL below to enable direct updates—even without
            installing Git.
          </div>
        )}

        <form onSubmit={(e) => void handleConnectGitRepo(e)} className="flex flex-wrap items-center gap-2">
          <input
            type="url"
            value={repoConnectUrl}
            onChange={(e) => setRepoConnectUrl(e.target.value)}
            placeholder="https://github.com/owner/second-brain-os"
            className="flex-1 min-w-[230px] px-3 py-1.5 rounded border border-cyan-500/35 bg-[#030916] text-xs font-mono text-white"
          />
          <input
            type="text"
            value={repoBranch}
            onChange={(e) => setRepoBranch(e.target.value)}
            placeholder="main"
            aria-label="Git branch"
            className="w-28 px-2.5 py-1.5 rounded border border-cyan-500/35 bg-[#030916] text-xs font-mono text-white"
          />
          <button
            type="submit"
            disabled={updateBusy || !repoConnectUrl.trim()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-cyan-400/45 bg-cyan-500/15 hover:bg-cyan-500/25 text-xs text-cyan-100 font-medium cursor-pointer disabled:opacity-45 whitespace-nowrap shrink-0"
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>{updateStatus?.isConnected ? 'Update Remote' : 'Connect GitHub Repo'}</span>
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-300">
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={stashLocalEdits}
              onChange={(e) => setStashLocalEdits(e.target.checked)}
              className="accent-cyan-400"
            />
            <span>Stash local edits safely before pulling</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={autoBuildAfterPull}
              onChange={(e) => setAutoBuildAfterPull(e.target.checked)}
              className="accent-cyan-400"
            />
            <span>Auto-install dependencies &amp; rebuild bundle if changed</span>
          </label>
        </div>

        {checkSummary && checkSummary.incomingCommits.length > 0 && (
          <div className="p-2.5 rounded border border-emerald-400/30 bg-[#041422] space-y-1 text-xs">
            <div className="font-mono text-[11px] text-emerald-300 tabular-nums">
              {checkSummary.behindCount} incoming commit(s) · {checkSummary.changedFiles.length} file(s) changed
            </div>
            <div className="space-y-0.5 max-h-28 overflow-y-auto font-mono text-[11px] text-slate-200">
              {checkSummary.incomingCommits.map((c) => (
                <div key={c.hash} className="truncate">
                  <span className="text-cyan-300">{c.hash}</span> {c.subject}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

        {/* Windows PC Local Setup Guide */}
        <section className="p-3.5 rounded-lg border border-cyan-500/25 bg-[#051022]/95 space-y-2.5">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-emerald-300" />
            <h3 className="text-xs font-bold tracking-wider uppercase text-white">
              Windows PC Setup &amp; Updates
            </h3>
          </div>
          <div className="p-2.5 rounded border border-cyan-500/20 bg-[#030916] font-mono text-[11px] text-slate-200 space-y-1">
            <div>1. First-time setup: .\setup-windows.ps1</div>
            <div>2. Local GPU model (8 GB VRAM): ollama pull qwen3:4b</div>
            <div>3. Add/update API keys anytime: configure-keys.bat (or npm run keys)</div>
            <div>4. Pull GitHub updates without ZIP: .\update-windows.bat</div>
            <div>5. Launch loopback UI: .\launch-windows.bat (http://127.0.0.1:3000)</div>
          </div>
          <p className="text-[11px] text-slate-400">
            Keys updated via <code>configure-keys.bat</code> or <code>.\configure-keys.ps1</code>{' '}
            hot-reload into the running backend automatically (click Refresh in{' '}
            <strong>ASK &amp; CHAT</strong>).
          </p>
        </section>
      {/* Declarative Plugin Inspector & Installer */}
      <section className="p-3.5 rounded-lg border border-cyan-500/25 bg-[#051022]/95 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <PlugZap className="w-4 h-4 text-cyan-300" />
            <h3 className="text-xs font-bold tracking-wider uppercase text-white">
              Declarative Extensions (Zero Remote Code Execution)
            </h3>
          </div>
          <span className="text-[10px] font-mono text-emerald-300 flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Schema &amp; Permission Verified</span>
          </span>
        </div>

        <form onSubmit={(e) => void handleInspectPlugin(e)} className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="url"
              value={githubUrl}
              onChange={(e) => setGithubUrl(e.target.value)}
              placeholder="Optional public GitHub repo or raw manifest.json URL..."
              className="flex-1 min-w-[240px] px-3 py-1.5 rounded border border-cyan-500/35 bg-[#030916] text-xs font-mono text-white"
            />
            <button
              type="submit"
              disabled={busy || (!githubUrl.trim() && !manifestText.trim())}
              className="px-3 py-1.5 rounded border border-cyan-400/45 bg-cyan-500/20 text-xs text-white font-medium cursor-pointer"
            >
              Preview Permissions &amp; Compatibility
            </button>
          </div>
          <textarea
            rows={3}
            value={manifestText}
            onChange={(e) => setManifestText(e.target.value)}
            placeholder='Or paste declarative manifest JSON ({"id":"...","name":"...","version":"1.0.0","author":"...","description":"...","filingRules":[...]})'
            className="w-full px-3 py-2 rounded border border-cyan-500/30 bg-[#030916] text-[11px] font-mono text-slate-200"
          />
        </form>

        {preview && (
          <div className="p-3 rounded-lg border border-cyan-400/45 bg-[#030916] space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-semibold text-white">
                  {preview.manifest.name} v{preview.manifest.version}
                </span>
                <span className="text-slate-400 ml-2">by {preview.manifest.author}</span>
              </div>
              <span
                className={`font-mono text-[11px] ${
                  preview.compatible ? 'text-emerald-300' : 'text-rose-300'
                }`}
              >
                {preview.compatibilityNote}
              </span>
            </div>
            <p className="text-slate-300">{preview.manifest.description}</p>
            <div className="text-[11px] text-cyan-200">
              Permissions: {preview.permissions.summary} ({preview.permissions.scopes.join(', ')})
            </div>
            {preview.errors.length > 0 && (
              <div className="text-rose-300 font-mono text-[11px]">
                Blocked: {preview.errors.join(' | ')}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="px-3 py-1 rounded border border-slate-600 text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!preview.valid || !preview.compatible}
                onClick={() => void handleConfirmInstall()}
                className="px-3 py-1 rounded bg-emerald-400 disabled:opacity-40 text-slate-950 font-semibold cursor-pointer"
              >
                Confirm &amp; Install Pinned Plugin
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-1">
          {plugins.map((p) => {
            const meta = (() => {
              try {
                return JSON.parse(p.manifest_json) as { description?: string; author?: string };
              } catch {
                return {};
              }
            })();
            return (
              <div
                key={p.id}
                className="p-3 rounded-lg border border-cyan-500/20 bg-[#030916] flex flex-col justify-between gap-2 text-xs"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-white">
                      {p.name}{' '}
                      <span className="font-mono text-[10px] text-cyan-300">v{p.version}</span>
                    </span>
                    <span className="flex items-center gap-1 text-[10px] font-mono text-slate-400">
                      {p.pinned ? <Pin className="w-3 h-3 text-cyan-300" /> : null}
                      <span>{p.pinned ? 'Pinned' : 'Unpinned'}</span>
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1">{meta.description}</p>
                </div>
                <div className="flex items-center justify-between border-t border-cyan-500/15 pt-2">
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(p.enabled)}
                      onChange={(e) => void handleTogglePlugin(p.id, e.target.checked)}
                      className="accent-cyan-400"
                    />
                    <span>{p.enabled ? 'Enabled' : 'Disabled'}</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleRemovePlugin(p.id)}
                    className="flex items-center gap-1 text-[11px] text-rose-300 hover:text-rose-200 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Remove</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
      </>}
    </div>
  );
};
