import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  FolderTree,
  GitBranch,
  HardDrive,
  Loader2,
  RefreshCw,
  ScanSearch,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  BrainNode,
  BrainScanCluster,
  BrainScanConnectionMove,
  BrainScanResponse,
  LifeDomain,
} from '../types/brain';
import type { SelectedBackendTarget } from '../utils/aiProviderSync';

interface BrainScanModalProps {
  domains: LifeDomain[];
  nodes: BrainNode[];
  activeBackendTarget: SelectedBackendTarget;
  onClose: () => void;
  onApplyClusters: (
    clusters: BrainScanCluster[],
    createFilingRules: boolean,
    connectionMoves?: BrainScanConnectionMove[]
  ) => Promise<void>;
}

interface CloudConfirmPreview {
  providerName: string;
  modelId: string;
  notesPreview: string[];
}

export const BrainScanModal: React.FC<BrainScanModalProps> = ({
  domains,
  nodes,
  activeBackendTarget,
  onClose,
  onApplyClusters,
}) => {
  const [scanning, setScanning] = useState(true);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<BrainScanResponse | null>(null);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [selectedMoveIds, setSelectedMoveIds] = useState<Record<string, boolean>>({});
  const [editedTitles, setEditedTitles] = useState<Record<string, string>>({});
  const [createFilingRules, setCreateFilingRules] = useState(true);
  const [cloudConfirm, setCloudConfirm] = useState<CloudConfirmPreview | null>(null);

  const runScan = useCallback(
    async (useSelectedAi: boolean, confirmCloudSend = false) => {
      setScanning(true);
      setError(null);
      try {
        const res = await fetch('/api/brain/scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            domains: domains.map((d) => ({
              id: d.id,
              name: d.name,
              description: d.description,
              parentDomainId: d.parentDomainId,
              isSubDomain: d.isSubDomain,
            })),
            nodes: nodes.map((n) => ({
              id: n.id,
              title: n.title,
              domainId: n.domainId,
              kind: n.kind,
              summary: n.summary,
              content: n.content,
              tags: n.tags,
              links: n.links,
              vaultRelativePath: n.vaultRelativePath,
              ingestionMode: n.ingestionMode,
            })),
            useSelectedAi,
            providerId: activeBackendTarget.providerId,
            modelId: activeBackendTarget.modelId,
            customBaseUrl: activeBackendTarget.customBaseUrl,
            confirmCloudSend,
          }),
        });

        const data = await res.json();
        if (res.status === 409 && data.requiresCloudConfirmation && data.preview) {
          setCloudConfirm({
            providerName: String(data.preview.providerName || activeBackendTarget.displayName),
            modelId: String(data.preview.modelId || activeBackendTarget.modelId),
            notesPreview: Array.isArray(data.preview.notesPreview)
              ? (data.preview.notesPreview as string[])
              : [],
          });
          setScanning(false);
          return;
        }

        if (!res.ok) {
          setError(data.error || `Brain Scan failed (${res.status}).`);
          setScanning(false);
          return;
        }

        const parsed = data as BrainScanResponse;
        setCloudConfirm(null);
        setScanResult(parsed);

        const nextSel: Record<string, boolean> = {};
        const nextTitles: Record<string, string> = {};
        for (const c of parsed.clusters) {
          nextSel[c.clusterId] = true;
          nextTitles[c.clusterId] = c.subDomainTitle;
        }
        const nextMovesSel: Record<string, boolean> = {};
        for (const m of parsed.connectionMoves ?? []) {
          nextMovesSel[m.moveId] = true;
        }
        setSelectedIds(nextSel);
        setSelectedMoveIds(nextMovesSel);
        setEditedTitles(nextTitles);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to reach Brain Scan backend.');
      } finally {
        setScanning(false);
      }
    },
    [domains, nodes, activeBackendTarget]
  );

  useEffect(() => {
    void runScan(false, false);
    // Run initial scan on modal open only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const clusters = scanResult?.clusters ?? [];
  const connectionMoves = scanResult?.connectionMoves ?? [];

  const approvedClusters = useMemo(() => {
    return clusters
      .filter((c) => selectedIds[c.clusterId])
      .map((c) => {
        const cleanTitle = (editedTitles[c.clusterId] ?? c.subDomainTitle).trim() || c.subDomainTitle;
        const slug =
          cleanTitle
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 40) || 'cluster';
        const baseFolder = c.targetVaultFolder.includes('/')
          ? c.targetVaultFolder.slice(0, c.targetVaultFolder.lastIndexOf('/'))
          : 'Projects';
        const safeFolderLeaf = cleanTitle.replace(/[<>:"/\\|?*]/g, ' ').replace(/\s+/g, ' ').trim();
        const basePrefix = c.mainDomainId.startsWith('sub-')
          ? c.mainDomainId
          : `sub-${c.mainDomainId}`;
        const subDomainId = `${basePrefix}-${slug}`.slice(0, 72);
        return {
          ...c,
          subDomainTitle: cleanTitle,
          subDomainId,
          targetVaultFolder: `${baseFolder}/${safeFolderLeaf || c.subDomainTitle}`,
        };
      });
  }, [clusters, selectedIds, editedTitles]);

  const approvedMoves = useMemo(
    () => connectionMoves.filter((m) => selectedMoveIds[m.moveId]),
    [connectionMoves, selectedMoveIds]
  );

  const handleApply = async () => {
    if ((approvedClusters.length === 0 && approvedMoves.length === 0) || applying) return;
    setApplying(true);
    setError(null);
    try {
      await onApplyClusters(approvedClusters, createFilingRules, approvedMoves);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply Brain Scan organization.');
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3 border-b border-cyan-500/20 pb-3">
        <div className="flex items-start gap-2.5">
          <div className="w-8 h-8 rounded-lg border border-cyan-400/45 bg-cyan-500/15 flex items-center justify-center shrink-0 mt-0.5">
            <ScanSearch className="w-4 h-4 text-cyan-300" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-white">
              Brain Scan · Sub-Domains &amp; Clean Domain Connections
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Groups similar notes into Sub-Domains and moves connections cleanly to each
              note&apos;s appropriate Domain so no unnecessary links remain.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-slate-400 hover:text-white cursor-pointer"
          aria-label="Close Brain Scan"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Scan Stats & Engine Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg border border-cyan-500/20 bg-[#051022] text-xs">
        <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-300 tabular-nums">
          <span>
            Scanned: <strong className="text-white">{scanResult?.stats.totalNotesScanned ?? 0}</strong>{' '}
            notes
          </span>
          <span className="text-slate-600">·</span>
          <span>
            Sub-Domains:{' '}
            <strong className="text-cyan-300">{clusters.length}</strong>
          </span>
          <span className="text-slate-600">·</span>
          <span>
            Domain Moves:{' '}
            <strong className="text-emerald-300">{connectionMoves.length}</strong>
          </span>
          <span className="text-slate-600">·</span>
          <span>
            Unnecessary Links:{' '}
            <strong className="text-amber-300">
              {scanResult?.stats.unnecessaryConnectionsToClean ?? 0}
            </strong>
          </span>
          {scanResult?.usedProvider && (
            <>
              <span className="text-slate-600">·</span>
              <span className="text-amber-200">
                Engine: {scanResult.usedProvider.providerName} ({scanResult.usedProvider.modelId})
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={scanning}
            onClick={() => void runScan(false, false)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-cyan-500/35 bg-[#040d1d] hover:border-cyan-400 text-[11px] text-slate-200 cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`w-3 h-3 ${scanning ? 'animate-spin' : ''}`} />
            <span>Local Rescan</span>
          </button>

          {activeBackendTarget.canExecuteViaBackend && (
            <button
              type="button"
              disabled={scanning}
              onClick={() => void runScan(true, false)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-amber-400/45 bg-amber-500/15 hover:bg-amber-500/25 text-[11px] text-amber-100 cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <Sparkles className="w-3 h-3 text-amber-300" />
              <span>Refine with {activeBackendTarget.displayName}</span>
            </button>
          )}
        </div>
      </div>

      {/* Cloud Confirmation Gate */}
      {cloudConfirm && (
        <div className="p-3 rounded-lg border border-amber-400/45 bg-[#081529] space-y-2 text-xs">
          <div className="flex items-start gap-2 text-amber-200">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-white">
                Confirm sending note titles &amp; summaries to {cloudConfirm.providerName}
              </div>
              <div className="text-[11px] text-slate-300 mt-0.5">
                Model: {cloudConfirm.modelId} · Sample:{' '}
                {cloudConfirm.notesPreview.slice(0, 5).join(', ')}
              </div>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCloudConfirm(null)}
              className="px-2.5 py-1 rounded border border-slate-600 text-slate-300 text-[11px] cursor-pointer"
            >
              Keep Local Scan
            </button>
            <button
              type="button"
              onClick={() => void runScan(true, true)}
              className="px-3 py-1 rounded bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold text-[11px] cursor-pointer"
            >
              Confirm &amp; Refine with AI
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="p-2.5 rounded-lg border border-rose-400/40 bg-rose-500/10 text-xs text-rose-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Results List */}
      {scanning ? (
        <div className="py-10 flex flex-col items-center justify-center gap-2 text-xs text-cyan-200">
          <Loader2 className="w-6 h-6 animate-spin text-cyan-300" />
          <span>Scanning Domains, connections, tags, and note content...</span>
        </div>
      ) : clusters.length === 0 && connectionMoves.length === 0 ? (
        <div className="p-6 rounded-xl border border-cyan-500/20 bg-[#051022]/80 text-center space-y-2">
          <CheckCircle2 className="w-6 h-6 text-emerald-300 mx-auto" />
          <div className="text-sm font-semibold text-white">
            Your Notes &amp; Connections Are Cleanly Organized
          </div>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Every scanned note is connected to its appropriate Domain with no unnecessary links or
            unclustered topic groups detected.
          </p>
        </div>
      ) : (
        <div className="space-y-3 max-h-[360px] overflow-y-auto pr-1">
          {clusters.map((cluster) => {
            const checked = Boolean(selectedIds[cluster.clusterId]);
            const editedTitle = editedTitles[cluster.clusterId] ?? cluster.subDomainTitle;
            const parentDomain = domains.find((d) => d.id === cluster.mainDomainId);
            return (
              <div
                key={cluster.clusterId}
                className={`rounded-xl border p-3.5 space-y-2.5 transition-colors ${
                  checked
                    ? 'border-cyan-400/45 bg-[#051226]/95'
                    : 'border-cyan-500/15 bg-[#040b18]/75 opacity-65'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedIds((prev) => ({
                          ...prev,
                          [cluster.clusterId]: !prev[cluster.clusterId],
                        }))
                      }
                      className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 cursor-pointer ${
                        checked
                          ? 'bg-cyan-500 border-cyan-300 text-[#031020]'
                          : 'border-cyan-500/40 bg-[#030916]'
                      }`}
                    >
                      {checked && <Check className="w-3 h-3 stroke-[3]" />}
                    </button>
                    <div className="flex items-center gap-1.5 text-xs text-slate-300 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: parentDomain?.color ?? '#38bdf8' }}
                      />
                      <span className="font-medium truncate">
                        {cluster.parentPathLabel || cluster.mainDomainName}
                      </span>
                      <span className="text-slate-500">/</span>
                      <span className="text-cyan-200 font-semibold whitespace-nowrap">
                        New Sub-Domain{cluster.subDomainDepth ? ` (L${cluster.subDomainDepth})` : ''}
                      </span>
                    </div>
                  </label>

                  <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                    {cluster.notes.length} similar notes
                    {(cluster.movedConnectionsCount ?? 0) > 0
                      ? ` · ${cluster.movedConnectionsCount} link${cluster.movedConnectionsCount === 1 ? '' : 's'} moved`
                      : ''}
                  </span>
                </div>

                {/* Editable Primary Title Sub-Domain Name + Target Folder */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
                  <div>
                    <label className="block text-[10px] uppercase tracking-wider text-cyan-300/85 mb-1">
                      Sub-Domain Name (Primary Title)
                    </label>
                    <input
                      type="text"
                      value={editedTitle}
                      onChange={(e) =>
                        setEditedTitles((prev) => ({
                          ...prev,
                          [cluster.clusterId]: e.target.value,
                        }))
                      }
                      className="w-full rounded-lg border border-cyan-500/35 bg-[#030916] px-2.5 py-1.5 text-xs font-semibold text-white focus:outline-none focus:border-cyan-300"
                    />
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-slate-400 mb-1">
                      Vault Subfolder
                    </div>
                    <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-cyan-500/20 bg-[#030916] font-mono text-[11px] text-cyan-200 truncate">
                      <FolderTree className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                      <span className="truncate">
                        {(cluster.targetVaultFolder.includes('/')
                          ? cluster.targetVaultFolder.slice(
                              0,
                              cluster.targetVaultFolder.lastIndexOf('/')
                            )
                          : 'Projects') +
                          '/' +
                          (editedTitle.trim() || cluster.subDomainTitle)}
                      </span>
                    </div>
                  </div>
                </div>

                <p className="text-[11px] text-slate-400">
                  {cluster.rationale} Connections to {cluster.mainDomainName} Hub or YOU will move cleanly
                  to {editedTitle.trim() || cluster.subDomainTitle}.
                </p>

                {/* Grouped Notes */}
                <div className="space-y-1 pt-1 border-t border-cyan-500/15">
                  {cluster.notes.map((n) => (
                    <div
                      key={n.nodeId}
                      className="flex items-center justify-between gap-2 text-xs py-0.5"
                    >
                      <span className="text-slate-100 truncate font-medium">{n.title}</span>
                      <span className="font-mono text-[10px] text-slate-400 shrink-0 inline-flex items-center gap-1.5">
                        {n.unnecessaryLinkLabels && n.unnecessaryLinkLabels.length > 0 && (
                          <span className="text-amber-300/90">
                            replaces {n.unnecessaryLinkLabels.join(', ')}
                          </span>
                        )}
                        {n.vaultRelativePath && <HardDrive className="w-3 h-3 text-emerald-300" />}
                        <span>{n.vaultRelativePath || 'Map Node'}</span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}

          {connectionMoves.length > 0 && (
            <div className="space-y-2.5 pt-1">
              <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-emerald-300/90 px-0.5">
                <span className="inline-flex items-center gap-1.5">
                  <GitBranch className="w-3.5 h-3.5" />
                  <span>Move Connections to Appropriate Domain ({connectionMoves.length})</span>
                </span>
              </div>

              {connectionMoves.map((move) => {
                const checked = Boolean(selectedMoveIds[move.moveId]);
                const targetDom = domains.find((d) => d.id === move.toDomainId);
                const domainChanged = move.fromDomainId !== move.toDomainId;
                return (
                  <div
                    key={move.moveId}
                    className={`rounded-xl border p-3.5 space-y-2 transition-colors ${
                      checked
                        ? 'border-emerald-400/40 bg-[#041422]/95'
                        : 'border-cyan-500/15 bg-[#040b18]/75 opacity-65'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <label className="flex items-center gap-2.5 cursor-pointer min-w-0">
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedMoveIds((prev) => ({
                              ...prev,
                              [move.moveId]: !prev[move.moveId],
                            }))
                          }
                          className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 cursor-pointer ${
                            checked
                              ? 'bg-emerald-400 border-emerald-200 text-[#031020]'
                              : 'border-cyan-500/40 bg-[#030916]'
                          }`}
                        >
                          {checked && <Check className="w-3 h-3 stroke-[3]" />}
                        </button>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-white truncate">{move.title}</div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-300 mt-0.5">
                            {domainChanged ? (
                              <>
                                <span className="text-slate-400">{move.fromDomainName}</span>
                                <ArrowRight className="w-3 h-3 text-emerald-300 shrink-0" />
                              </>
                            ) : null}
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: targetDom?.color ?? '#34d399' }}
                            />
                            <span className="text-emerald-200 font-medium">{move.toDomainName}</span>
                          </div>
                        </div>
                      </label>

                      {move.vaultRelativePath && (
                        <span className="font-mono text-[10px] text-slate-400 shrink-0 inline-flex items-center gap-1">
                          <HardDrive className="w-3 h-3 text-emerald-300" />
                          <span>{move.vaultRelativePath}</span>
                        </span>
                      )}
                    </div>

                    <p className="text-[11px] text-slate-400">{move.rationale}</p>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 border-t border-cyan-500/15 text-[11px] font-mono">
                      {move.removeLinkLabels.length > 0 && (
                        <span className="text-amber-300">
                          Remove unnecessary: {move.removeLinkLabels.join(', ')}
                        </span>
                      )}
                      <span className="text-emerald-300">
                        Connect to: {move.addLinkLabels[0] || `${move.toDomainName} Hub`}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Options & Footer Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-cyan-500/20">
        <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={createFilingRules}
            onChange={(e) => setCreateFilingRules(e.target.checked)}
            className="accent-cyan-400"
          />
          <span>Create auto-filing rules for new sub-domains</span>
        </label>

        <div className="flex items-center gap-2 ml-auto">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300 hover:text-white cursor-pointer whitespace-nowrap shrink-0"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={
              scanning ||
              applying ||
              (approvedClusters.length === 0 && approvedMoves.length === 0)
            }
            onClick={() => void handleApply()}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-45 text-[#031020] font-semibold text-xs cursor-pointer whitespace-nowrap shrink-0"
          >
            {applying ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5" />
            )}
            <span>
              {approvedClusters.length > 0 && approvedMoves.length > 0
                ? `Apply ${approvedClusters.length} Sub-Domain(s) & ${approvedMoves.length} Move(s)`
                : approvedClusters.length > 0
                  ? `Create ${approvedClusters.length} ${approvedClusters.length === 1 ? 'Sub-Domain' : 'Sub-Domains'} & Organize`
                  : `Move ${approvedMoves.length} ${approvedMoves.length === 1 ? 'Connection' : 'Connections'} to Domain`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
