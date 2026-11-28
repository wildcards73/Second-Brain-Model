import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Download,
  Lock,
  Pin,
  PlugZap,
  ShieldCheck,
  Terminal,
  Trash2,
  Upload,
} from 'lucide-react';
import type { PluginItem } from '../types/brain';

interface PluginsBackupViewProps {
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

export const PluginsBackupView: React.FC<PluginsBackupViewProps> = ({ onVaultChanged }) => {
  const [plugins, setPlugins] = useState<PluginItem[]>([]);
  const [githubUrl, setGithubUrl] = useState('');
  const [manifestText, setManifestText] = useState('');
  const [preview, setPreview] = useState<PluginPreviewResponse | null>(null);
  const [previewSourceUrl, setPreviewSourceUrl] = useState<string | undefined>(undefined);

  const [restoreTargetPath, setRestoreTargetPath] = useState('');
  const [restoreZipBase64, setRestoreZipBase64] = useState<string>('');
  const [restoreFileName, setRestoreFileName] = useState<string>('');

  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadPlugins = useCallback(async () => {
    try {
      const res = await fetch('/api/plugins');
      if (!res.ok) return;
      const data = (await res.json()) as { plugins: PluginItem[] };
      setPlugins(data.plugins);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadPlugins();
  }, [loadPlugins]);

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
      const res = await fetch('/api/plugins/preview', {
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
      const res = await fetch('/api/plugins/install', {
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
    const res = await fetch(`/api/plugins/${encodeURIComponent(id)}/toggle`, {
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
    const res = await fetch(`/api/plugins/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (res.ok) {
      const data = await res.json();
      setPlugins(data.plugins as PluginItem[]);
      setNotice('Plugin removed cleanly; all user vault notes and sources remain preserved.');
      onVaultChanged?.();
    }
  };

  const handleDownloadBackup = () => {
    window.location.href = '/api/backup/export';
    setNotice('Exporting portable ZIP backup (credentials and .env secrets automatically excluded).');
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
      const res = await fetch('/api/backup/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          zipBase64: restoreZipBase64,
          targetVaultPath: restoreTargetPath.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Backup restore failed.');
        return;
      }
      setNotice(
        `Restored ${data.result.restoredFiles} vault files into ${data.result.targetPath} and rebuilt FTS5 index.`
      );
      setRestoreZipBase64('');
      setRestoreFileName('');
      onVaultChanged?.();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto p-4 space-y-4 bg-[#040c1a]/60">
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

      {/* Portable ZIP Backup & Restore + Windows Setup Info */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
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
              <span>Zero Secrets Exported</span>
            </span>
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">
            Export a ZIP containing all Markdown vault files, filing rules, and source records. API
            keys and <code>.env</code> secrets are strictly excluded.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadBackup}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-cyan-500 hover:bg-cyan-400 text-[#031020] font-semibold text-xs cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export ZIP Backup</span>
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

        {/* Windows PC Local Setup Guide */}
        <section className="p-3.5 rounded-lg border border-cyan-500/25 bg-[#051022]/95 space-y-2.5">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-emerald-300" />
            <h3 className="text-xs font-bold tracking-wider uppercase text-white">
              Windows PC Setup (RTX 5060 · Ollama Local)
            </h3>
          </div>
          <div className="p-2.5 rounded border border-cyan-500/20 bg-[#030916] font-mono text-[11px] text-slate-200 space-y-1">
            <div>1. First-time setup: .\setup-windows.ps1</div>
            <div>2. Local GPU model (8 GB VRAM): ollama pull qwen3:4b</div>
            <div>3. Add/update API keys anytime while running: configure-keys.bat (or npm run keys)</div>
            <div>4. Launch loopback UI: .\launch-windows.bat (http://127.0.0.1:3000)</div>
          </div>
          <p className="text-[11px] text-slate-400">
            Keys updated via <code>configure-keys.bat</code> or <code>.\configure-keys.ps1</code>{' '}
            hot-reload into the running backend automatically (click Refresh in{' '}
            <strong>ASK &amp; CHAT</strong>).
          </p>
        </section>
      </div>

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
    </div>
  );
};
