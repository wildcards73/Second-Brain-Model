import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  FolderTree,
  GitBranch,
  HardDrive,
  Layers,
  Loader2,
  Lock,
  RefreshCw,
  ScanSearch,
  ShieldAlert,
  Sparkles,
  Unlock,
  X,
} from 'lucide-react';
import type {
  BrainNode,
  BrainScanCluster,
  BrainScanConnectionMove,
  BrainScanResponse,
  BrainScanScope,
  LifeDomain,
} from '../types/brain';
import type { SelectedBackendTarget } from '../utils/aiProviderSync';
import { apiFetch } from '../utils/securityClient';

interface BrainScanModalProps {
  domains: LifeDomain[];
  nodes: BrainNode[];
  activeBackendTarget: SelectedBackendTarget;
  onClose: () => void;
  onBackToTags?: () => void;
  onApplyClusters: (
    clusters: BrainScanCluster[],
    createFilingRules: boolean,
    connectionMoves?: BrainScanConnectionMove[],
    autoLockCreatedSubDomains?: boolean
  ) => Promise<void>;
  onToggleDomainScanLock?: (domainId: string) => void;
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
  onBackToTags,
  onApplyClusters,
  onToggleDomainScanLock,
}) => {
  const [scanScope, setScanScope] = useState<BrainScanScope>('main-only');
  const [targetSubDomainId, setTargetSubDomainId] = useState<string | undefined>(undefined);
  const [scanning, setScanning] = useState(true);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<BrainScanResponse | null>(null);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [selectedMoveIds, setSelectedMoveIds] = useState<Record<string, boolean>>({});
  const [editedTitles, setEditedTitles] = useState<Record<string, string>>({});
  const [createFilingRules, setCreateFilingRules] = useState(true);
  const [autoLockNewSubDomains, setAutoLockNewSubDomains] = useState(false);
  const [cloudConfirm, setCloudConfirm] = useState<CloudConfirmPreview | null>(null);

  const domainsRef = useRef(domains);
  domainsRef.current = domains;
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;

  const runScan = useCallback(
    async (
      useSelectedAi: boolean,
      confirmCloudSend = false,
      overrideScope?: BrainScanScope,
      overrideTargetSubDomainId?: string,
      overrideDomains?: LifeDomain[]
    ) => {
      const effectiveScope = overrideScope ?? scanScope;
      const effectiveTargetSubId =
        effectiveScope === 'deepen-subdomain'
          ? overrideTargetSubDomainId ?? targetSubDomainId
          : undefined;
      const effectiveDomains = overrideDomains ?? domainsRef.current;
      const effectiveNodes = nodesRef.current;

      setScanScope(effectiveScope);
      setTargetSubDomainId(effectiveTargetSubId);
      setScanning(true);
      setError(null);

      try {
        const res = await apiFetch('/api/brain/scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            domains: effectiveDomains.map((d) => ({
              id: d.id,
              name: d.name,
              description: d.description,
              parentDomainId: d.parentDomainId,
              isSubDomain: d.isSubDomain,
              scanLocked: Boolean(d.scanLocked),
            })),
            nodes: effectiveNodes.map((n) => ({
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
              organizedByScanAt: n.organizedByScanAt,
              organizedDomainId: n.organizedDomainId,
            })),
            useSelectedAi,
            providerId: activeBackendTarget.providerId,
            modelId: activeBackendTarget.modelId,
            customBaseUrl: activeBackendTarget.customBaseUrl,
            confirmCloudSend,
            scanScope: effectiveScope,
            ...(effectiveTargetSubId ? { targetSubDomainId: effectiveTargetSubId } : {}),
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
    [scanScope, targetSubDomainId, activeBackendTarget]
  );

  useEffect(() => {
    void runScan(false, false, 'main-only', undefined);
    // Run initial main-only scan on modal open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const clusters = scanResult?.clusters ?? [];
  const connectionMoves = scanResult?.connectionMoves ?? [];
  const overcrowdedSubDomains = scanResult?.overcrowdedSubDomains ?? [];

  const liveOvercrowded = useMemo(() => {
    const domById = new Map(domains.map((d) => [d.id, d]));
    return overcrowdedSubDomains.map((sub) => ({
      ...sub,
      scanLocked: Boolean(domById.get(sub.domainId)?.scanLocked ?? sub.scanLocked),
    }));
  }, [overcrowdedSubDomains, domains]);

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
      await onApplyClusters(
        approvedClusters,
        createFilingRules,
        approvedMoves,
        autoLockNewSubDomains
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply Brain Scan organization.');
    } finally {
      setApplying(false);
    }
  };

  const handleToggleLockAndRescan = (domainId: string) => {
    if (!onToggleDomainScanLock) return;
    onToggleDomainScanLock(domainId);
    const updatedDomains = domains.map((d) =>
      d.id === domainId ? { ...d, scanLocked: !d.scanLocked } : d
    );
    void runScan(false, false, scanScope, targetSubDomainId, updatedDomains);
  };

  const targetDeepenName = useMemo(() => {
    if (!targetSubDomainId) return '';
    return domains.find((d) => d.id === targetSubDomainId)?.name || targetSubDomainId;
  }, [domains, targetSubDomainId]);

  const skippedLockedCount = scanResult?.stats.skippedLockedDomains ?? 0;
  const skippedSubCount = scanResult?.stats.skippedSubDomains ?? 0;
  const skippedOrganizedCount = scanResult?.stats.skippedAlreadyOrganizedNotes ?? 0;
  const hasSkippedSummary =
    skippedLockedCount > 0 || skippedSubCount > 0 || skippedOrganizedCount > 0;

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3 border-b border-cyan-500/20 pb-3">
        <div className="flex items-start gap-2.5">
          <div className="w-8 h-8 rounded-lg border border-cyan-400/45 bg-cyan-500/15 flex items-center justify-center shrink-0 mt-0.5">
            <ScanSearch className="w-4 h-4 text-cyan-300" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-white">
              Brain Scan · 2. Life Domain Placement &amp; Moves
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Default scan groups Main Domain notes into Depth 1 Sub-Domains and skips existing
              Sub-Domains unless overcrowded (5+ notes) or manually deepened.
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

      {/* Scan Scope Selector Bar */}
      {onBackToTags && <button type="button" onClick={onBackToTags} disabled={scanning || applying} className="text-xs text-cyan-200 hover:text-white">← 1. Tag suggestions</button>}
      <div className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-lg border border-cyan-500/20 bg-[#040d1d]">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400 mr-1">
            Scope
          </span>
          {(
            [
              { id: 'main-only', label: 'Main Only · L1 (Default)' },
              { id: 'overcrowded-only', label: 'Overcrowded · 5+' },
              { id: 'all-levels', label: 'Deep Scan · Up to L5' },
            ] as const
          ).map((option) => {
            const active = scanScope === option.id;
            return (
              <button
                key={option.id}
                type="button"
                disabled={scanning}
                onClick={() => void runScan(false, false, option.id, undefined)}
                className={`px-2.5 py-1 rounded text-[11px] font-medium border cursor-pointer transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                  active
                    ? 'border-cyan-400/70 bg-cyan-500/20 text-cyan-100'
                    : 'border-cyan-500/20 bg-[#051022] text-slate-400 hover:text-slate-200 hover:border-cyan-500/40'
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>

        {scanScope === 'deepen-subdomain' && targetDeepenName && (
          <div className="flex items-center gap-2 text-[11px] font-mono text-amber-200">
            <span>Deepening: {targetDeepenName}</span>
            <button
              type="button"
              disabled={scanning}
              onClick={() => void runScan(false, false, 'main-only', undefined)}
              className="px-2 py-0.5 rounded border border-cyan-500/35 bg-[#051022] text-cyan-200 hover:text-white cursor-pointer whitespace-nowrap shrink-0"
            >
              Back to Main Only
            </button>
          </div>
        )}
      </div>

      {/* Scan Stats & Engine Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg border border-cyan-500/20 bg-[#051022] text-xs">
        <div className="flex flex-wrap items-center gap-2.5 font-mono text-[11px] text-slate-300 tabular-nums">
          <span>
            Scanned: <strong className="text-white">{scanResult?.stats.totalNotesScanned ?? 0}</strong>{' '}
            notes
          </span>
          <span className="text-slate-600">·</span>
          <span>
            Sub-Domains: <strong className="text-cyan-300">{clusters.length}</strong>
          </span>
          <span className="text-slate-600">·</span>
          <span>
            Domain Moves: <strong className="text-emerald-300">{connectionMoves.length}</strong>
          </span>
          <span className="text-slate-600">·</span>
          <span>
            Unnecessary Links:{' '}
            <strong className="text-amber-300">
              {scanResult?.stats.unnecessaryConnectionsToClean ?? 0}
            </strong>
          </span>
          {hasSkippedSummary && (
            <>
              <span className="text-slate-600">·</span>
              <span className="text-slate-400">
                Protected:{' '}
                {[
                  skippedLockedCount > 0 ? `${skippedLockedCount} locked` : '',
                  skippedSubCount > 0 ? `${skippedSubCount} sub-domains` : '',
                  skippedOrganizedCount > 0 ? `${skippedOrganizedCount} organized` : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </>
          )}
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
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-cyan-500/35 bg-[#040d1d] hover:border-cyan-400 text-[11px] text-slate-200 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3 h-3 ${scanning ? 'animate-spin' : ''}`} />
            <span>Local Rescan</span>
          </button>

          {activeBackendTarget.canExecuteViaBackend && (
            <button
              type="button"
              disabled={scanning}
              onClick={() => void runScan(true, false)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-amber-400/45 bg-amber-500/15 hover:bg-amber-500/25 text-[11px] text-amber-100 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-3 h-3 text-amber-300" />
              <span>Refine with {activeBackendTarget.displayName}</span>
            </button>
          )}
        </div>
      </div>

      {/* Overcrowded Sub-Domains Alert & Manual Deepen Controls */}
      {liveOvercrowded.length > 0 && !scanning && (
        <div className="rounded-lg border border-amber-400/35 bg-[#071326] p-3 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-amber-200">
              <Layers className="w-3.5 h-3.5 text-amber-300 shrink-0" />
              <span>
                Overcrowded Sub-Domains ({scanResult?.stats.overcrowdedThreshold ?? 5}+ notes)
              </span>
            </span>
            <span className="font-mono text-[10px] text-slate-400 tabular-nums">
              Manual deepen only · skipped on routine L1 scans
            </span>
          </div>
          <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
            {liveOvercrowded.map((sub) => (
              <div
                key={sub.domainId}
                className="flex items-center justify-between gap-2 rounded border border-cyan-500/20 bg-[#040c1a] px-2.5 py-1.5 text-xs"
              >
                <div className="min-w-0">
                  <div className="text-slate-100 font-medium truncate">{sub.parentPathLabel}</div>
                  <div className="text-[10px] font-mono text-slate-400 tabular-nums">
                    Level L{sub.depth} · {sub.noteCount} notes
                    {sub.scanLocked ? ' · Locked' : ''}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {onToggleDomainScanLock && (
                    <button
                      type="button"
                      disabled={scanning}
                      onClick={() => handleToggleLockAndRescan(sub.domainId)}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-medium cursor-pointer whitespace-nowrap shrink-0 ${
                        sub.scanLocked
                          ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                          : 'border-slate-700 bg-[#030916] text-slate-300 hover:border-cyan-500/40'
                      }`}
                    >
                      {sub.scanLocked ? (
                        <>
                          <Unlock className="w-3 h-3" />
                          <span>Unlock</span>
                        </>
                      ) : (
                        <>
                          <Lock className="w-3 h-3" />
                          <span>Lock</span>
                        </>
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={scanning || sub.scanLocked}
                    onClick={() => void runScan(false, false, 'deepen-subdomain', sub.domainId)}
                    title={
                      sub.scanLocked
                        ? 'Unlock this sub-domain before deepening'
                        : `Scan only inside ${sub.name} to split it into L${sub.depth + 1} sub-domains`
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-cyan-400/50 bg-cyan-500/15 hover:bg-cyan-500/25 text-[11px] font-medium text-cyan-100 cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0"
                  >
                    <FolderTree className="w-3 h-3 text-cyan-300" />
                    <span>Deepen</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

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
              className="px-2.5 py-1 rounded border border-slate-600 text-slate-300 text-[11px] cursor-pointer whitespace-nowrap shrink-0"
            >
              Keep Local Scan
            </button>
            <button
              type="button"
              onClick={() => void runScan(true, true)}
              className="px-3 py-1 rounded bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold text-[11px] cursor-pointer whitespace-nowrap shrink-0"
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
            {scanScope === 'main-only' && hasSkippedSummary
              ? `No new Depth 1 Sub-Domains needed (${[
                  skippedSubCount > 0 ? `${skippedSubCount} existing sub-domains` : '',
                  skippedLockedCount > 0 ? `${skippedLockedCount} locked domains` : '',
                  skippedOrganizedCount > 0 ? `${skippedOrganizedCount} organized notes` : '',
                ]
                  .filter(Boolean)
                  .join(', ')} protected from over-scanning). Switch to Overcrowded or Deep Scan to go deeper.`
              : 'Every scanned note is connected to its appropriate Domain with no unnecessary links or unclustered topic groups detected.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3 max-h-[340px] overflow-y-auto pr-1">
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
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={createFilingRules}
              onChange={(e) => setCreateFilingRules(e.target.checked)}
              className="accent-cyan-400"
            />
            <span>Create auto-filing rules for new sub-domains</span>
          </label>
          <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={autoLockNewSubDomains}
              onChange={(e) => setAutoLockNewSubDomains(e.target.checked)}
              className="accent-amber-400"
            />
            <span>Lock new sub-domains from future scans</span>
          </label>
        </div>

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
