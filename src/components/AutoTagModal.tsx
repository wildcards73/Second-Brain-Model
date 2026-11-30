import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Tags,
  X,
} from 'lucide-react';
import type {
  AutoTagLinkProposal,
  AutoTagNoteProposal,
  AutoTagScanResponse,
  BrainNode,
  LifeDomain,
} from '../types/brain';
import type { SelectedBackendTarget } from '../utils/aiProviderSync';
import { apiFetch } from '../utils/securityClient';
import { normalizeTag } from '../utils/autoTagger';

export interface AutoTagUpdateItem {
  nodeId: string;
  vaultRelativePath?: string;
  tags: string[];
}

export interface AutoTagLinkApplyItem {
  sourceNodeId: string;
  sourceVaultRelativePath?: string;
  targetNodeId: string;
  targetVaultRelativePath?: string;
  sharedTags: string[];
  isCrossDomain: boolean;
}

interface AutoTagModalProps {
  domains: LifeDomain[];
  nodes: BrainNode[];
  activeBackendTarget: SelectedBackendTarget;
  onClose: () => void;
  onContinueToPlacement?: () => void;
  onApplyAutoTag: (
    tagUpdates: AutoTagUpdateItem[],
    linkUpdates: AutoTagLinkApplyItem[]
  ) => Promise<void>;
}

interface CloudConfirmPreview {
  providerName: string;
  modelId: string;
  notesPreview: string[];
}

export const AutoTagModal: React.FC<AutoTagModalProps> = ({
  domains,
  nodes,
  activeBackendTarget,
  onClose,
  onContinueToPlacement,
  onApplyAutoTag,
}) => {
  const [scope, setScope] = useState<'sparse-only' | 'all'>('sparse-only');
  const [minSharedTags, setMinSharedTags] = useState<1 | 2>(1);
  const [scanning, setScanning] = useState(true);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<AutoTagScanResponse | null>(null);
  const [selectedTagNodeIds, setSelectedTagNodeIds] = useState<Record<string, boolean>>({});
  const [editedSuggestedByNode, setEditedSuggestedByNode] = useState<Record<string, string>>({});
  const [selectedLinkIds, setSelectedLinkIds] = useState<Record<string, boolean>>({});
  const [cloudConfirm, setCloudConfirm] = useState<CloudConfirmPreview | null>(null);

  const domainsRef = useRef(domains);
  domainsRef.current = domains;
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;

  const runScan = useCallback(
    async (
      useSelectedAi: boolean,
      confirmCloudSend = false,
      overrideScope?: 'sparse-only' | 'all',
      overrideMinShared?: 1 | 2
    ) => {
      const effectiveScope = overrideScope ?? scope;
      const effectiveMinShared = overrideMinShared ?? minSharedTags;

      setScope(effectiveScope);
      setMinSharedTags(effectiveMinShared);
      setScanning(true);
      setError(null);

      try {
        const res = await apiFetch('/api/brain/auto-tag', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            domains: domainsRef.current.map((d) => ({
              id: d.id,
              name: d.name,
              description: d.description,
              parentDomainId: d.parentDomainId,
              isSubDomain: d.isSubDomain,
            })),
            nodes: nodesRef.current.map((n) => ({
              id: n.id,
              title: n.title,
              domainId: n.domainId,
              kind: n.kind,
              summary: n.summary,
              content: n.content,
              tags: n.tags,
              links: n.links,
              vaultRelativePath: n.vaultRelativePath,
            })),
            scope: effectiveScope,
            maxTagsPerNode: 5,
            minSharedTagsForLink: effectiveMinShared,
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
          setError(data.error || `Auto-tag scan failed (${res.status}).`);
          setScanning(false);
          return;
        }

        const parsed = data as AutoTagScanResponse;
        setCloudConfirm(null);
        setScanResult(parsed);

        const nextTagSel: Record<string, boolean> = {};
        const nextEdits: Record<string, string> = {};
        for (const p of parsed.tagProposals) {
          nextTagSel[p.nodeId] = true;
          nextEdits[p.nodeId] = p.suggestedTags.join(', ');
        }

        const nextLinkSel: Record<string, boolean> = {};
        for (const l of parsed.linkProposals) {
          nextLinkSel[l.linkId] = true;
        }

        setSelectedTagNodeIds(nextTagSel);
        setEditedSuggestedByNode(nextEdits);
        setSelectedLinkIds(nextLinkSel);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to reach Auto-Tag scanner.');
      } finally {
        setScanning(false);
      }
    },
    [scope, minSharedTags, activeBackendTarget]
  );

  useEffect(() => {
    void runScan(false, false, 'sparse-only', 1);
    // Initial zero-cost local scan on modal open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tagProposals = scanResult?.tagProposals ?? [];
  const linkProposals = onContinueToPlacement ? [] : (scanResult?.linkProposals ?? []);
  const taxonomy = scanResult?.taxonomy ?? [];

  const approvedTagUpdates = useMemo<AutoTagUpdateItem[]>(() => {
    const out: AutoTagUpdateItem[] = [];
    for (const p of tagProposals) {
      if (!selectedTagNodeIds[p.nodeId]) continue;
      const rawInput = editedSuggestedByNode[p.nodeId] ?? p.suggestedTags.join(', ');
      const editedTags = rawInput
        .split(',')
        .map((t) => normalizeTag(t))
        .filter(Boolean).slice(0, 5);
      const merged = Array.from(new Set([...p.existingTags, ...editedTags]));
      if (merged.length > 0) {
        out.push({
          nodeId: p.nodeId,
          vaultRelativePath: p.vaultRelativePath,
          tags: merged,
        });
      }
    }
    return out;
  }, [tagProposals, selectedTagNodeIds, editedSuggestedByNode]);

  const approvedLinkUpdates = useMemo<AutoTagLinkApplyItem[]>(() => {
    return linkProposals
      .filter((l) => selectedLinkIds[l.linkId])
      .map((l) => ({
        sourceNodeId: l.sourceNodeId,
        sourceVaultRelativePath: l.sourceVaultRelativePath,
        targetNodeId: l.targetNodeId,
        targetVaultRelativePath: l.targetVaultRelativePath,
        sharedTags: l.sharedTags,
        isCrossDomain: l.isCrossDomain,
      }));
  }, [linkProposals, selectedLinkIds]);

  const handleApply = async () => {
    if ((approvedTagUpdates.length === 0 && approvedLinkUpdates.length === 0) || applying) {
      return;
    }
    setApplying(true);
    setError(null);
    try {
      await onApplyAutoTag(approvedTagUpdates, approvedLinkUpdates);
      if (onContinueToPlacement) onContinueToPlacement();
      else onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply auto-tag updates.');
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3 border-b border-cyan-500/20 pb-3">
        <div>
          <div className="flex items-center gap-2">
            <Tags className="w-4 h-4 text-cyan-300 shrink-0" />
            <h3
              className="text-base font-bold tracking-wider text-white"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {onContinueToPlacement ? 'BRAIN SCAN · 1. TAG SUGGESTIONS' : 'AUTO-TAG & CONNECTION SCAN'}
            </h3>
          </div>
          <p className="text-[11px] text-slate-400 mt-1">
            {onContinueToPlacement ? 'Review up to five suggested tags per note, then use the saved tags to recommend Life Domain placement.' : 'Unify tag variants against your graph taxonomy, tag sparse notes locally or via AI, and wire unlinked notes sharing canonical concepts.'}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-slate-400 hover:text-white cursor-pointer shrink-0"
          aria-label="Close Auto-Tag modal"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-cyan-500/20 bg-[#040d1d] p-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded border border-cyan-500/30 bg-[#030916] p-0.5">
            <button
              type="button"
              disabled={scanning}
              onClick={() => void runScan(false, false, 'sparse-only', minSharedTags)}
              className={`px-2.5 py-1 rounded text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                scope === 'sparse-only'
                  ? 'bg-cyan-500/25 text-cyan-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Untagged / Sparse Only
            </button>
            <button
              type="button"
              disabled={scanning}
              onClick={() => void runScan(false, false, 'all', minSharedTags)}
              className={`px-2.5 py-1 rounded text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                scope === 'all'
                  ? 'bg-cyan-500/25 text-cyan-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              All Notes
            </button>
          </div>

          {!onContinueToPlacement && <div className="inline-flex rounded border border-cyan-500/30 bg-[#030916] p-0.5">
            <button
              type="button"
              disabled={scanning}
              onClick={() => void runScan(false, false, scope, 1)}
              className={`px-2 py-1 rounded text-[11px] font-mono whitespace-nowrap shrink-0 cursor-pointer ${
                minSharedTags === 1
                  ? 'bg-emerald-500/20 text-emerald-200'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
              title="Link notes sharing 1 rare canonical tag or 2+ general tags"
            >
              1+ Rare Tag
            </button>
            <button
              type="button"
              disabled={scanning}
              onClick={() => void runScan(false, false, scope, 2)}
              className={`px-2 py-1 rounded text-[11px] font-mono whitespace-nowrap shrink-0 cursor-pointer ${
                minSharedTags === 2
                  ? 'bg-emerald-500/20 text-emerald-200'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
              title="Only propose links sharing 2 or more canonical tags"
            >
              2+ Shared Tags
            </button>
          </div>}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={scanning}
            onClick={() => void runScan(false, false)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-cyan-500/35 bg-[#061326] hover:border-cyan-300 text-[11px] text-cyan-200 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${scanning ? 'animate-spin' : ''}`} />
            <span>Rescan Local</span>
          </button>
          {activeBackendTarget.canExecuteViaBackend && (
            <button
              type="button"
              disabled={scanning}
              onClick={() => void runScan(true, false)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-purple-400/45 bg-purple-500/15 hover:bg-purple-500/25 text-[11px] text-purple-100 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="w-3 h-3 text-purple-300" />
              <span>Refine with {activeBackendTarget.displayName}</span>
            </button>
          )}
        </div>
      </div>

      {/* Cloud Confirmation Gate */}
      {cloudConfirm && (
        <div className="rounded-lg border border-amber-400/50 bg-amber-500/10 p-3 space-y-2 text-xs">
          <div className="flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
            <div className="space-y-1 flex-1">
              <div className="font-semibold text-amber-200">
                Confirm Cloud AI Tagging ({cloudConfirm.providerName} · {cloudConfirm.modelId})
              </div>
              <p className="text-[11px] text-amber-100/90">
                Note titles, summaries, and excerpts ({cloudConfirm.notesPreview.length} previewed below) will be sent to {cloudConfirm.providerName} to recommend canonical tags. Local zero-cost tagging already ran cleanly without sending data.
              </p>
              {cloudConfirm.notesPreview.length > 0 && (
                <div className="font-mono text-[10px] text-amber-200/80 max-h-20 overflow-y-auto">
                  {cloudConfirm.notesPreview.join(' · ')}
                </div>
              )}
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void runScan(true, true)}
                  className="px-3 py-1 rounded bg-amber-400 text-[#031020] font-semibold text-[11px] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Approve &amp; Run Cloud AI
                </button>
                <button
                  type="button"
                  onClick={() => setCloudConfirm(null)}
                  className="px-2.5 py-1 rounded border border-amber-400/40 text-amber-200 text-[11px] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Keep Local Results
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}

      {scanning ? (
        <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-cyan-200">
          <Loader2 className="w-6 h-6 animate-spin text-cyan-400" />
          <span>Building canonical tag vocabulary &amp; scanning connections...</span>
        </div>
      ) : (
        <>
          {/* Stats Strip */}
          {scanResult && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
              <div className="rounded-lg border border-cyan-500/20 bg-[#040c1a] px-3 py-2">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">Notes Scanned</div>
                <div className="text-sm font-bold text-white tabular-nums">
                  {scanResult.stats.totalNotesAnalyzed}
                </div>
              </div>
              <div className="rounded-lg border border-cyan-500/20 bg-[#040c1a] px-3 py-2">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">Tags Proposed</div>
                <div className="text-sm font-bold text-cyan-300 tabular-nums">
                  {scanResult.stats.totalTagsProposed}
                </div>
              </div>
              {!onContinueToPlacement && <div className="rounded-lg border border-cyan-500/20 bg-[#040c1a] px-3 py-2">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">Tag Connections</div>
                <div className="text-sm font-bold text-emerald-300 tabular-nums">
                  {scanResult.stats.totalLinksProposed}
                </div>
              </div>}
              {!onContinueToPlacement && <div className="rounded-lg border border-cyan-500/20 bg-[#040c1a] px-3 py-2">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">Cross-Domain</div>
                <div className="text-sm font-bold text-purple-300 tabular-nums">
                  {scanResult.stats.crossDomainLinksProposed}
                </div>
              </div>}
            </div>
          )}

          {/* Canonical Taxonomy Strip (unboxed monospace text, zero static pills) */}
          {taxonomy.length > 0 && (
            <div className="rounded-lg border border-cyan-500/20 bg-[#030916] px-3 py-2 space-y-1">
              <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-400">
                <span>Canonical Graph Taxonomy ({scanResult?.stats.canonicalTagCount ?? taxonomy.length} tags)</span>
                {scanResult?.usedProvider && (
                  <span className="font-mono text-purple-300">
                    {scanResult.usedProvider.providerName} · {scanResult.usedProvider.modelId}
                  </span>
                )}
              </div>
              <div className="text-[11px] font-mono text-cyan-200/90 leading-relaxed">
                {taxonomy
                  .slice(0, 14)
                  .map((t) => `#${t.tag} (${t.count})`)
                  .join(' · ')}
              </div>
            </div>
          )}

          {/* Section 1: Tag Proposals */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-cyan-300">
                Proposed Tags ({tagProposals.length})
              </h4>
              {tagProposals.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const allSelected = tagProposals.every((p) => selectedTagNodeIds[p.nodeId]);
                    const next: Record<string, boolean> = {};
                    for (const p of tagProposals) next[p.nodeId] = !allSelected;
                    setSelectedTagNodeIds(next);
                  }}
                  className="text-[11px] text-cyan-300 hover:text-white cursor-pointer whitespace-nowrap shrink-0"
                >
                  {tagProposals.every((p) => selectedTagNodeIds[p.nodeId])
                    ? 'Deselect All'
                    : 'Select All'}
                </button>
              )}
            </div>

            {tagProposals.length === 0 ? (
              <div className="rounded-lg border border-cyan-500/20 bg-[#040c1a] p-3 text-xs text-slate-400">
                All scanned notes already have canonical tags. Switch to &ldquo;All Notes&rdquo; to expand tagging further.
              </div>
            ) : (
              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {tagProposals.map((p: AutoTagNoteProposal) => {
                  const checked = Boolean(selectedTagNodeIds[p.nodeId]);
                  return (
                    <div
                      key={p.nodeId}
                      className={`rounded-lg border p-2.5 space-y-1.5 transition-colors ${
                        checked
                          ? 'border-cyan-400/45 bg-[#061326]/90'
                          : 'border-cyan-500/15 bg-[#030916]/70 opacity-70'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <label className="flex items-start gap-2 cursor-pointer flex-1 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setSelectedTagNodeIds((prev) => ({
                                ...prev,
                                [p.nodeId]: e.target.checked,
                              }))
                            }
                            className="mt-0.5 accent-cyan-400 shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-white truncate">
                              {p.title}
                            </div>
                            <div className="text-[10px] font-mono text-slate-400 truncate">
                              {p.domainName}
                              {p.vaultRelativePath ? ` · ${p.vaultRelativePath}` : ''}
                              {p.existingTags.length > 0
                                ? ` · existing: ${p.existingTags.map((t) => `#${t}`).join(' · ')}`
                                : ''}
                            </div>
                          </div>
                        </label>
                      </div>

                      <div className="pl-5 flex flex-col sm:flex-row sm:items-center gap-2">
                        <input
                          type="text"
                          value={editedSuggestedByNode[p.nodeId] ?? p.suggestedTags.join(', ')}
                          onChange={(e) =>
                            setEditedSuggestedByNode((prev) => ({
                              ...prev,
                              [p.nodeId]: e.target.value,
                            }))
                          }
                          aria-label={`Edit suggested tags for ${p.title}`}
                          className="flex-1 rounded border border-cyan-500/30 bg-[#030916] px-2 py-1 text-[11px] font-mono text-cyan-200 focus:outline-none focus:border-cyan-300"
                        />
                        <span className="text-[10px] text-slate-400 shrink-0">{p.reason}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Section 2: Discovered Tag Connections */}
          {!onContinueToPlacement && <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
                Discovered Tag Connections ({linkProposals.length})
              </h4>
              {linkProposals.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const allSelected = linkProposals.every((l) => selectedLinkIds[l.linkId]);
                    const next: Record<string, boolean> = {};
                    for (const l of linkProposals) next[l.linkId] = !allSelected;
                    setSelectedLinkIds(next);
                  }}
                  className="text-[11px] text-emerald-300 hover:text-white cursor-pointer whitespace-nowrap shrink-0"
                >
                  {linkProposals.every((l) => selectedLinkIds[l.linkId])
                    ? 'Deselect All'
                    : 'Select All'}
                </button>
              )}
            </div>

            {linkProposals.length === 0 ? (
              <div className="rounded-lg border border-cyan-500/20 bg-[#040c1a] p-3 text-xs text-slate-400">
                No unlinked tag matches detected at the current threshold. Try &ldquo;1+ Rare Tag&rdquo; or &ldquo;All Notes&rdquo;.
              </div>
            ) : (
              <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
                {linkProposals.map((l: AutoTagLinkProposal) => {
                  const checked = Boolean(selectedLinkIds[l.linkId]);
                  return (
                    <label
                      key={l.linkId}
                      className={`flex items-start gap-2 rounded-lg border p-2.5 cursor-pointer transition-colors ${
                        checked
                          ? 'border-emerald-400/40 bg-emerald-500/10'
                          : 'border-cyan-500/15 bg-[#030916]/70 opacity-70'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setSelectedLinkIds((prev) => ({
                            ...prev,
                            [l.linkId]: e.target.checked,
                          }))
                        }
                        className="mt-0.5 accent-emerald-400 shrink-0"
                      />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-white font-medium">
                          <span>{l.sourceTitle}</span>
                          <ArrowLeftRight className="w-3 h-3 text-emerald-300 shrink-0" />
                          <span>{l.targetTitle}</span>
                        </div>
                        <div className="text-[11px] font-mono text-slate-300">
                          {l.sharedTags.map((t) => `#${t}`).join(' · ')}
                          {' · '}
                          <span className={l.isCrossDomain ? 'text-purple-300' : 'text-emerald-300'}>
                            {l.isCrossDomain
                              ? `Cross-Domain (${l.sourceDomainName} ↔ ${l.targetDomainName})`
                              : l.sourceDomainName}
                          </span>
                          {' · '}
                          <span className="text-slate-400 tabular-nums">score {l.score}</span>
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}
          </div>}
        </>
      )}

      {/* Footer */}
      <div className="flex items-center justify-end gap-2 border-t border-cyan-500/20 pt-3">
        {onContinueToPlacement && <button type="button" onClick={onContinueToPlacement} disabled={scanning || applying} className="px-3 py-2 text-xs text-cyan-200 border border-cyan-500/30 rounded-lg">Continue without applying tags</button>}
        <button
          type="button"
          onClick={onClose}
          className="px-3.5 py-2 rounded-lg border border-cyan-500/30 text-xs text-slate-300 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={
            scanning ||
            applying ||
            (approvedTagUpdates.length === 0 && approvedLinkUpdates.length === 0)
          }
          onClick={() => void handleApply()}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-[#031020] font-semibold text-xs whitespace-nowrap shrink-0 cursor-pointer"
        >
          {applying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
          <span>
            Apply {approvedTagUpdates.length} Tag Update{approvedTagUpdates.length === 1 ? '' : 's'}{onContinueToPlacement ? ' and continue' : ` & ${approvedLinkUpdates.length} Connections`}
          </span>
        </button>
      </div>
    </div>
  );
};
