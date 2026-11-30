import React, { useState, useEffect } from 'react';
import {
  X,
  Sparkles,
  Plus,
  Loader2,
  CheckCircle2,
  RotateCcw,
  Send,
  ExternalLink,
  Copy,
  Check,
  ScanSearch,
  CornerDownRight,
  Lock,
  Unlock,
  ShieldCheck,
} from 'lucide-react';
import {
  AiProvider,
  BrainAgent,
  BrainNode,
  BrainScanCluster,
  BrainScanConnectionMove,
  ConnectedFolder,
  GeminiQueryResult,
  LifeDomain,
  UserProfile,
  WorkspaceMode,
} from '../types/brain';
import { FileIngestModal, IngestCommitItem } from './FileIngestModal';
import { FolderCommitPayload, FolderConnectModal } from './FolderConnectModal';
import { BrainScanModal } from './BrainScanModal';
import {
  AutoTagLinkApplyItem,
  AutoTagModal,
  AutoTagUpdateItem,
} from './AutoTagModal';
import type { SelectedBackendTarget } from '../utils/aiProviderSync';
import {
  canCreateChildSubDomain,
  flattenDomainTree,
  getDomainDepth,
  MAX_SUBDOMAIN_DEPTH,
} from '../utils/domainHierarchy';
import {
  buildCanonicalTagVocabulary,
  extractAutoTagsForNote,
  findTagConnectionsForSingleNode,
  normalizeTag,
} from '../utils/autoTagger';
import type { ParsedIngestionError } from '../utils/ingestionErrorParser';

export type ActiveModalType =
  | null
  | { type: 'capture'; defaultDomainId?: string; presetKindLabel?: string }
  | { type: 'edit-profile' }
  | { type: 'manage-domains' }
  | { type: 'import-file' }
  | { type: 'connect-folder' }
  | { type: 'brain-scan' }
  | { type: 'brain-scan-placement' }
  | { type: 'auto-tag' }
  | { type: 'daily-review' }
  | { type: 'add-upcoming' }
  | { type: 'assign-objective'; agent?: BrainAgent }
  | {
      type: 'ai-result';
      prompt: string;
      agentName?: string;
      loading: boolean;
      error?: string;
      result?: GeminiQueryResult;
    };

interface ActionModalsProps {
  modal: ActiveModalType;
  onClose: () => void;
  onSwitchModal: (next: ActiveModalType) => void;
  domains: LifeDomain[];
  nodes: BrainNode[];
  connectedFolders: ConnectedFolder[];
  activeProvider?: AiProvider;
  activeBackendTarget?: SelectedBackendTarget;
  profile: UserProfile;
  agents: BrainAgent[];
  workspaceMode?: WorkspaceMode;
  onCreateNode: (payload: {
    title: string;
    domainId: string;
    summary: string;
    content: string;
    tags: string[];
    connectToIds?: string[];
  }) => void;
  onBatchCreateNodes: (items: IngestCommitItem[]) => void;
  onCommitFolderNodes: (payload: FolderCommitPayload) => void;
  onRemoveConnectedFolder: (folderId: string) => void;
  onApplyBrainScan: (
    clusters: BrainScanCluster[],
    createFilingRules: boolean,
    connectionMoves?: BrainScanConnectionMove[],
    autoLockCreatedSubDomains?: boolean
  ) => Promise<void>;
  onApplyAutoTag?: (
    tagUpdates: AutoTagUpdateItem[],
    linkUpdates: AutoTagLinkApplyItem[]
  ) => Promise<void>;
  onUpdateProfile: (profile: UserProfile) => void;
  onResetWorkspace: () => void;
  onAddDomain: (
    name: string,
    color: string,
    description: string,
    parentDomainId?: string
  ) => LifeDomain | null;
  onToggleDomainScanLock?: (domainId: string) => void;
  onToggleDomainLocalOnlyPrivacy?: (domainId: string) => void;
  onAddUpcomingItem: (time: string, title: string, domainId: string) => void;
  onRunAIQuery: (prompt: string, agent?: BrainAgent) => void;
  onReportIngestionError?: (error: ParsedIngestionError) => void;
}

export const ActionModals: React.FC<ActionModalsProps> = ({
  modal,
  onClose,
  onSwitchModal,
  domains,
  nodes,
  connectedFolders,
  activeProvider,
  activeBackendTarget,
  profile,
  agents,
  workspaceMode,
  onCreateNode,
  onBatchCreateNodes,
  onCommitFolderNodes,
  onRemoveConnectedFolder,
  onApplyBrainScan,
  onApplyAutoTag,
  onUpdateProfile,
  onResetWorkspace,
  onAddDomain,
  onToggleDomainScanLock,
  onToggleDomainLocalOnlyPrivacy,
  onAddUpcomingItem,
  onRunAIQuery,
  onReportIngestionError,
}) => {
  // Capture form state
  const [capTitle, setCapTitle] = useState('');
  const [capDomain, setCapDomain] = useState('ai-tech');
  const [capSummary, setCapSummary] = useState('');
  const [capContent, setCapContent] = useState('');
  const [capTags, setCapTags] = useState('');
  const [capAutoTagConnect, setCapAutoTagConnect] = useState(true);

  // Profile edit state
  const [missionTitle, setMissionTitle] = useState(profile.missionTitle);
  const [missionSubtitle, setMissionSubtitle] = useState(profile.missionSubtitle);
  const [sidebarQuote, setSidebarQuote] = useState(profile.sidebarQuote);
  const [focusScore, setFocusScore] = useState(profile.focusScore);

  // Domain creation
  const [newDomName, setNewDomName] = useState('');
  const [newDomColor, setNewDomColor] = useState('#38bdf8');
  const [newDomDesc, setNewDomDesc] = useState('');
  const [newDomParentId, setNewDomParentId] = useState('');

  // Upcoming creation
  const [upTime, setUpTime] = useState('14:00');
  const [upTitle, setUpTitle] = useState('');
  const [upDomain, setUpDomain] = useState('projects');

  // Objective dispatch
  const [selectedAgentId, setSelectedAgentId] = useState(agents[0]?.id ?? '');
  const [objectivePrompt, setObjectivePrompt] = useState('');

  // Daily Review
  const [reviewWin, setReviewWin] = useState('');
  const [reviewFocus, setReviewFocus] = useState(profile.focusScore);

  // File import feedback
  const [importError, setImportError] = useState('');
  const [copiedHandoff, setCopiedHandoff] = useState(false);

  useEffect(() => {
    if (!modal) return;
    if (modal.type === 'capture') {
      setCapTitle('');
      const fallbackDom =
        modal.defaultDomainId && domains.some((d) => d.id === modal.defaultDomainId)
          ? modal.defaultDomainId
          : domains[0]?.id || 'general';
      setCapDomain(fallbackDom);
      setCapSummary('');
      setCapContent('');
      setCapTags('');
      setCapAutoTagConnect(true);
    } else if (modal.type === 'edit-profile') {
      setMissionTitle(profile.missionTitle);
      setMissionSubtitle(profile.missionSubtitle);
      setSidebarQuote(profile.sidebarQuote);
      setFocusScore(profile.focusScore);
    } else if (modal.type === 'add-upcoming') {
      setUpDomain(domains[0]?.id || 'general');
    } else if (modal.type === 'assign-objective') {
      setSelectedAgentId(modal.agent?.id || agents[0]?.id || '');
      setObjectivePrompt('');
    } else if (modal.type === 'daily-review') {
      setReviewFocus(profile.focusScore);
      setReviewWin('');
    } else if (modal.type === 'import-file') {
      setImportError('');
    }
  }, [modal, profile, agents, domains]);

  const captureAutoPreview = React.useMemo(() => {
    if (modal?.type !== 'capture' || !capAutoTagConnect) {
      return { suggestedTags: [] as string[], mergedTags: [] as string[], matches: [] as ReturnType<typeof findTagConnectionsForSingleNode> };
    }
    const manualTags = capTags
      .split(',')
      .map((t) => normalizeTag(t))
      .filter(Boolean);
    if (!capTitle.trim() && !capSummary.trim() && !capContent.trim() && manualTags.length === 0) {
      return { suggestedTags: [] as string[], mergedTags: manualTags, matches: [] };
    }
    const vocab = buildCanonicalTagVocabulary(nodes);
    const extracted = extractAutoTagsForNote(
      {
        id: 'capture-preview',
        title: capTitle.trim() || 'Untitled Note',
        domainId: capDomain,
        summary: capSummary.trim(),
        content: capContent.trim(),
        tags: manualTags,
      },
      {
        domains,
        canonicalMap: vocab.canonicalMap,
        vocabCounts: vocab.counts,
        maxTotalTags: 5,
        maxNewTags: 4,
      }
    );
    const matches = findTagConnectionsForSingleNode(
      {
        id: 'capture-preview',
        title: capTitle.trim() || 'Untitled Note',
        domainId: capDomain,
        summary: capSummary.trim(),
        content: capContent.trim(),
        tags: extracted.mergedTags,
      },
      nodes,
      domains,
      3
    );
    return {
      suggestedTags: extracted.suggestedTags,
      mergedTags: extracted.mergedTags,
      matches,
    };
  }, [modal?.type, capAutoTagConnect, capTitle, capDomain, capSummary, capContent, capTags, nodes, domains]);

  if (!modal) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
      <div
        className={`w-full ${
          modal.type === 'connect-folder' || modal.type === 'auto-tag' || modal.type === 'brain-scan'
            ? 'max-w-3xl'
            : modal.type === 'brain-scan-placement'
              ? 'max-w-2xl'
              : 'max-w-xl'
        } hud-panel hud-panel-glow p-5 max-h-[90vh] overflow-y-auto`}
      >
        {/* CAPTURE / NEW NODE */}
        {modal.type === 'capture' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!capTitle.trim()) return;
              const manualTags = capTags
                .split(',')
                .map((t) => t.trim())
                .filter(Boolean);
              const finalTags = capAutoTagConnect
                ? Array.from(new Set([...manualTags.map((t) => normalizeTag(t) || t), ...captureAutoPreview.suggestedTags]))
                : manualTags;
              const connectToIds = capAutoTagConnect
                ? captureAutoPreview.matches.map((m) => m.targetNodeId)
                : undefined;
              onCreateNode({
                title: capTitle.trim(),
                domainId: capDomain,
                summary: capSummary.trim() || 'Captured note inside Second Brain OS.',
                content: capContent.trim() || capSummary.trim(),
                tags: finalTags,
                connectToIds,
              });
              onClose();
            }}
            className="space-y-3.5"
          >
            <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2.5">
              <h3 className="text-base font-semibold text-white">
                {modal.presetKindLabel || 'Capture Knowledge Node'}
              </h3>
              <button
                type="button"
                onClick={onClose}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-[11px] text-cyan-300 mb-1">Node Title</label>
              <input
                type="text"
                autoFocus
                required
                value={capTitle}
                onChange={(e) => setCapTitle(e.target.value)}
                placeholder="e.g., Hybrid GraphRAG Retrieval"
                className="w-full rounded-lg border border-cyan-500/30 bg-[#051022] px-3 py-2 text-sm text-white focus:outline-none focus:border-cyan-300"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-cyan-300 mb-1">Life Domain</label>
                <select
                  value={capDomain}
                  onChange={(e) => setCapDomain(e.target.value)}
                  className="w-full rounded-lg border border-cyan-500/30 bg-[#051022] px-2.5 py-2 text-xs text-white focus:outline-none focus:border-cyan-300"
                >
                  {domains.length === 0 ? (
                    <option value="general">General (auto-created)</option>
                  ) : (
                    flattenDomainTree(domains).map(({ domain: d, indentLabel }) => (
                      <option key={d.id} value={d.id}>
                        {indentLabel}
                      </option>
                    ))
                  )}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-cyan-300 mb-1">Tags</label>
                <input
                  type="text"
                  value={capTags}
                  onChange={(e) => setCapTags(e.target.value)}
                  placeholder="rag, agents, notes"
                  className="w-full rounded-lg border border-cyan-500/30 bg-[#051022] px-2.5 py-2 text-xs text-white focus:outline-none focus:border-cyan-300"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-cyan-300 mb-1">One-Line Summary</label>
              <input
                type="text"
                value={capSummary}
                onChange={(e) => setCapSummary(e.target.value)}
                placeholder="Concise takeaway..."
                className="w-full rounded-lg border border-cyan-500/30 bg-[#051022] px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-300"
              />
            </div>

            <div>
              <label className="block text-[11px] text-cyan-300 mb-1">Detailed Notes</label>
              <textarea
                rows={4}
                value={capContent}
                onChange={(e) => setCapContent(e.target.value)}
                placeholder="Write thoughts, highlights, or links..."
                className="w-full rounded-lg border border-cyan-500/30 bg-[#051022] px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-300"
              />
            </div>

            <div className="rounded-lg border border-cyan-500/20 bg-[#040c1a] px-3 py-2 space-y-1.5">
              <label className="inline-flex items-center gap-2 text-[11px] text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={capAutoTagConnect}
                  onChange={(e) => setCapAutoTagConnect(e.target.checked)}
                  className="accent-cyan-400"
                />
                <span>Auto-tag &amp; connect matching notes on save (offline taxonomy)</span>
              </label>
              {capAutoTagConnect &&
                (captureAutoPreview.suggestedTags.length > 0 ||
                  captureAutoPreview.matches.length > 0) && (
                  <div className="text-[10px] font-mono text-slate-300 space-y-0.5 pl-5">
                    {captureAutoPreview.suggestedTags.length > 0 && (
                      <div className="text-cyan-300">
                        Auto-tags: {captureAutoPreview.suggestedTags.map((t) => `#${t}`).join(' · ')}
                      </div>
                    )}
                    {captureAutoPreview.matches.length > 0 && (
                      <div className="text-emerald-300">
                        Auto-connects: {captureAutoPreview.matches.map((m) => `${m.targetTitle} (${m.sharedTags.map((t) => `#${t}`).join(', ')})`).join(' · ')}
                      </div>
                    )}
                  </div>
                )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg border border-cyan-300/60 bg-cyan-500/25 hover:bg-cyan-500/40 text-xs font-semibold text-white cursor-pointer"
              >
                Add to Constellation
              </button>
            </div>
          </form>
        )}

        {/* EDIT PROFILE */}
        {modal.type === 'edit-profile' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onUpdateProfile({
                ...profile,
                missionTitle: missionTitle.trim() || profile.missionTitle,
                missionSubtitle: missionSubtitle.trim() || profile.missionSubtitle,
                sidebarQuote: sidebarQuote.trim() || profile.sidebarQuote,
                focusScore: Math.min(100, Math.max(0, Number(focusScore) || 0)),
              });
              onClose();
            }}
            className="space-y-3.5"
          >
            <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2.5">
              <h3 className="text-base font-semibold text-white">Edit Identity &amp; Mission</h3>
              <button type="button" onClick={onClose} className="text-slate-400 hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-[11px] text-cyan-300 mb-1">Current Mission</label>
              <input
                type="text"
                value={missionTitle}
                onChange={(e) => setMissionTitle(e.target.value)}
                className="w-full rounded-lg border border-cyan-500/30 bg-[#051022] px-3 py-2 text-sm text-white focus:outline-none focus:border-cyan-300"
              />
            </div>

            <div>
              <label className="block text-[11px] text-cyan-300 mb-1">Mission Statement</label>
              <textarea
                rows={2}
                value={missionSubtitle}
                onChange={(e) => setMissionSubtitle(e.target.value)}
                className="w-full rounded-lg border border-cyan-500/30 bg-[#051022] px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-300"
              />
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2">
                <label className="block text-[11px] text-cyan-300 mb-1">Personal Principle Quote</label>
                <input
                  type="text"
                  value={sidebarQuote}
                  onChange={(e) => setSidebarQuote(e.target.value)}
                  className="w-full rounded-lg border border-cyan-500/30 bg-[#051022] px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-300"
                />
              </div>
              <div>
                <label className="block text-[11px] text-cyan-300 mb-1">Focus Score (%)</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={focusScore}
                  onChange={(e) => setFocusScore(Number(e.target.value))}
                  className="w-full rounded-lg border border-cyan-500/30 bg-[#051022] px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-cyan-300"
                />
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-cyan-500/20">
              <button
                type="button"
                onClick={() => {
                  onResetWorkspace();
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-rose-300 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>
                  {workspaceMode === 'simulation'
                    ? 'Reset Simulation'
                    : 'Blank Start (Clear My Brain)'}
                </span>
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg border border-cyan-300/60 bg-cyan-500/25 hover:bg-cyan-500/40 text-xs font-semibold text-white cursor-pointer"
                >
                  Save Profile
                </button>
              </div>
            </div>
          </form>
        )}

        {/* MANAGE DOMAINS */}
        {modal.type === 'manage-domains' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-cyan-500/20 pb-2.5">
              <h3 className="text-base font-semibold text-white">Manage Life Domains</h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onSwitchModal({ type: 'brain-scan' })}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-cyan-400/50 bg-cyan-500/15 hover:bg-cyan-500/30 text-xs font-medium text-cyan-100 cursor-pointer whitespace-nowrap"
                >
                  <ScanSearch className="w-3.5 h-3.5 text-cyan-300" />
                  <span>Run Brain Scan</span>
                </button>
                <button type="button" onClick={onClose} className="text-slate-400 hover:text-white cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <ul className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
              {domains.length === 0 ? (
                <li className="rounded-lg border border-cyan-500/20 bg-[#051022] p-3 text-xs text-slate-400">
                  No life domains yet. Add your first domain below.
                </li>
              ) : (
                flattenDomainTree(domains).map(({ domain: d, depth }) => {
                  const childCount = domains.filter((sd) => sd.parentDomainId === d.id).length;
                  const canAddChild = depth < MAX_SUBDOMAIN_DEPTH;
                  return (
                    <li
                      key={d.id}
                      style={depth > 0 ? { marginLeft: `${Math.min(depth, MAX_SUBDOMAIN_DEPTH) * 16}px` } : undefined}
                      className={`flex items-center justify-between gap-2 rounded-lg border ${
                        depth === 0
                          ? 'p-2.5 border-cyan-500/20 bg-[#051022]'
                          : 'p-2 border-cyan-500/15 bg-[#040c1a]'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {depth > 0 && (
                          <CornerDownRight className="w-3.5 h-3.5 text-cyan-400/70 shrink-0" />
                        )}
                        <span
                          className={`${depth === 0 ? 'w-3 h-3' : 'w-2.5 h-2.5'} rounded-full shrink-0`}
                          style={{ backgroundColor: d.color }}
                        />
                        <div className="min-w-0">
                          <div
                            className={`text-xs truncate ${
                              depth === 0 ? 'font-semibold text-white' : 'font-medium text-cyan-100'
                            }`}
                          >
                            {d.name}
                          </div>
                          {d.description && (
                            <div className="text-[10px] text-slate-400 truncate">
                              {d.description}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {childCount > 0 && (
                          <span className="text-[10px] font-mono text-cyan-300/80 tabular-nums whitespace-nowrap">
                            {childCount} sub
                          </span>
                        )}
                        {depth > 0 && (
                          <span className="text-[10px] font-mono text-slate-400 tabular-nums whitespace-nowrap">
                            Sub L{depth}
                            {depth >= MAX_SUBDOMAIN_DEPTH ? ' (Max)' : ''}
                          </span>
                        )}
                        {onToggleDomainScanLock && (
                          <button
                            type="button"
                            onClick={() => onToggleDomainScanLock(d.id)}
                            title={
                              d.scanLocked
                                ? 'Unlock domain so Brain Scan can group or organize notes inside it'
                                : 'Lock domain to prevent Brain Scan from auto-splitting or moving its notes'
                            }
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                              d.scanLocked
                                ? 'border-amber-400/50 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                                : 'border-slate-700 bg-[#030916] text-slate-400 hover:text-cyan-200 hover:border-cyan-500/40'
                            }`}
                          >
                            {d.scanLocked ? (
                              <>
                                <Lock className="w-2.5 h-2.5 shrink-0" />
                                <span>Scan Lock</span>
                              </>
                            ) : (
                              <>
                                <Unlock className="w-2.5 h-2.5 shrink-0" />
                                <span>Scan</span>
                              </>
                            )}
                          </button>
                        )}
                        {onToggleDomainLocalOnlyPrivacy && (
                          <button
                            type="button"
                            onClick={() => onToggleDomainLocalOnlyPrivacy(d.id)}
                            title={
                              d.privateLocalOnly
                                ? 'Local-Only AI Privacy Lock enabled — blocks cloud AI on notes in this domain'
                                : 'Restrict this domain to Local-Only AI (never send to cloud AI)'
                            }
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                              d.privateLocalOnly
                                ? 'border-emerald-400/55 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                                : 'border-slate-700 bg-[#030916] text-slate-400 hover:text-emerald-200 hover:border-emerald-500/40'
                            }`}
                          >
                            <ShieldCheck className="w-2.5 h-2.5 shrink-0" />
                            <span>{d.privateLocalOnly ? 'Local AI' : 'Cloud OK'}</span>
                          </button>
                        )}
                        {canAddChild && (
                          <button
                            type="button"
                            onClick={() => {
                              setNewDomParentId(d.id);
                              setNewDomColor(d.color);
                            }}
                            className="text-[10px] font-medium text-cyan-300 hover:text-white cursor-pointer whitespace-nowrap shrink-0"
                          >
                            + Sub
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })
              )}
            </ul>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newDomName.trim()) return;
                if (newDomParentId && !canCreateChildSubDomain(newDomParentId, domains)) {
                  return;
                }
                onAddDomain(
                  newDomName.trim(),
                  newDomColor,
                  newDomDesc.trim(),
                  newDomParentId || undefined
                );
                setNewDomName('');
                setNewDomDesc('');
              }}
              className="border-t border-cyan-500/20 pt-3 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-cyan-200">
                  {newDomParentId
                    ? `Add Sub-Domain (Level ${Math.min(
                        MAX_SUBDOMAIN_DEPTH,
                        getDomainDepth(newDomParentId, domains) + 1
                      )}/${MAX_SUBDOMAIN_DEPTH})`
                    : 'Add New Domain or Sub-Domain'}
                </div>
                {newDomParentId && (
                  <button
                    type="button"
                    onClick={() => setNewDomParentId('')}
                    className="text-[10px] text-slate-400 hover:text-cyan-200 cursor-pointer"
                  >
                    Reset to Main Domain
                  </button>
                )}
              </div>

              <div>
                <label className="block text-[10px] text-slate-400 mb-1">
                  Parent Domain (optional — supports up to {MAX_SUBDOMAIN_DEPTH} sub-domain levels)
                </label>
                <select
                  value={newDomParentId}
                  onChange={(e) => {
                    const pid = e.target.value;
                    setNewDomParentId(pid);
                    const p = domains.find((dom) => dom.id === pid);
                    if (p) setNewDomColor(p.color);
                  }}
                  className="w-full rounded-lg border border-cyan-500/30 bg-[#051022] px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-300"
                >
                  <option value="">None (Main Domain · Top Level)</option>
                  {flattenDomainTree(domains).map(({ domain: d, depth, indentLabel }) => {
                    const atMax = depth >= MAX_SUBDOMAIN_DEPTH;
                    return (
                      <option key={d.id} value={d.id} disabled={atMax}>
                        {indentLabel}
                        {atMax ? ' — Max Depth L5 Reached' : ''}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={newDomName}
                  onChange={(e) => setNewDomName(e.target.value)}
                  placeholder={newDomParentId ? 'Sub-domain name...' : 'Domain name...'}
                  className="flex-1 rounded-lg border border-cyan-500/30 bg-[#051022] px-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-300"
                />
                <input
                  type="color"
                  value={newDomColor}
                  onChange={(e) => setNewDomColor(e.target.value)}
                  className="w-10 h-8 rounded border border-cyan-500/30 bg-[#051022] cursor-pointer"
                />
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newDomDesc}
                  onChange={(e) => setNewDomDesc(e.target.value)}
                  placeholder="Domain focus description..."
                  className="flex-1 rounded-lg border border-cyan-500/30 bg-[#051022] px-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-300"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-cyan-400/50 bg-cyan-500/25 text-xs font-semibold text-white cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{newDomParentId ? 'Add Sub' : 'Add'}</span>
                </button>
              </div>
            </form>
          </div>
        )}

        {/* IMPORT & AUTO-SORT FILES */}
        {modal.type === 'import-file' && (
          <FileIngestModal
            domains={domains}
            nodes={nodes}
            activeBackendTarget={activeBackendTarget}
            onClose={onClose}
            onSwitchToConnectFolder={() => onSwitchModal({ type: 'connect-folder' })}
            onAddDomain={onAddDomain}
            onCommitNodes={onBatchCreateNodes}
            onReportError={onReportIngestionError}
          />
        )}

        {/* CONNECT & ANALYZE PRE-EXISTING FOLDERS */}
        {modal.type === 'connect-folder' && (
          <FolderConnectModal
            domains={domains}
            nodes={nodes}
            connectedFolders={connectedFolders}
            activeBackendTarget={activeBackendTarget}
            onClose={onClose}
            onSwitchToFileIngest={() => onSwitchModal({ type: 'import-file' })}
            onRemoveConnectedFolder={onRemoveConnectedFolder}
            onAddDomain={onAddDomain}
            onCommitFolderNodes={onCommitFolderNodes}
            onReportError={onReportIngestionError}
          />
        )}

        {/* BRAIN SCAN AUTO-ORGANIZE SUB-DOMAINS */}
        {modal.type === 'brain-scan-placement' && (
          <BrainScanModal
            domains={domains}
            nodes={nodes}
            activeBackendTarget={
              activeBackendTarget ?? {
                providerId: 'ollama',
                modelId: activeProvider?.modelLabel || 'qwen3:4b',
                displayName: activeProvider?.name || 'Active AI',
                canExecuteViaBackend: false,
              }
            }
            onClose={onClose}
            onBackToTags={() => onSwitchModal({ type: 'brain-scan' })}
            onApplyClusters={onApplyBrainScan}
            onToggleDomainScanLock={onToggleDomainScanLock}
          />
        )}

        {/* AUTO-TAG & CONNECTION SCAN */}
        {(modal.type === 'auto-tag' || modal.type === 'brain-scan') && (
          <AutoTagModal
            domains={domains}
            nodes={nodes}
            activeBackendTarget={
              activeBackendTarget ?? {
                providerId: 'ollama',
                modelId: activeProvider?.modelLabel || 'qwen3:4b',
                displayName: activeProvider?.name || 'Active AI',
                canExecuteViaBackend: false,
              }
            }
            onClose={onClose}
            onContinueToPlacement={modal.type === 'brain-scan' ? () => onSwitchModal({ type: 'brain-scan-placement' }) : undefined}
            onApplyAutoTag={async (tagUpdates, linkUpdates) => {
              if (onApplyAutoTag) {
                await onApplyAutoTag(tagUpdates, linkUpdates);
              }
            }}
          />
        )}

        {/* ADD UPCOMING */}
        {modal.type === 'add-upcoming' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!upTitle.trim()) return;
              onAddUpcomingItem(upTime, upTitle.trim(), upDomain);
              onClose();
            }}
            className="space-y-3.5"
          >
            <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2.5">
              <h3 className="text-base font-semibold text-white">Add Schedule Block</h3>
              <button type="button" onClick={onClose} className="text-slate-400 hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] text-cyan-300 mb-1">Time</label>
                <input
                  type="time"
                  value={upTime}
                  onChange={(e) => setUpTime(e.target.value)}
                  className="w-full rounded-lg border border-cyan-500/30 bg-[#051022] px-2.5 py-2 text-xs font-mono text-white focus:outline-none focus:border-cyan-300"
                />
              </div>
              <div className="col-span-2">
                <label className="block text-[11px] text-cyan-300 mb-1">Domain</label>
                <select
                  value={upDomain}
                  onChange={(e) => setUpDomain(e.target.value)}
                  className="w-full rounded-lg border border-cyan-500/30 bg-[#051022] px-2.5 py-2 text-xs text-white focus:outline-none focus:border-cyan-300"
                >
                  {domains.length === 0 ? (
                    <option value="general">General</option>
                  ) : (
                    flattenDomainTree(domains).map(({ domain: d, indentLabel }) => (
                      <option key={d.id} value={d.id}>
                        {indentLabel}
                      </option>
                    ))
                  )}
                </select>
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-cyan-300 mb-1">Title</label>
              <input
                type="text"
                autoFocus
                required
                value={upTitle}
                onChange={(e) => setUpTitle(e.target.value)}
                placeholder="e.g., Architecture Review"
                className="w-full rounded-lg border border-cyan-500/30 bg-[#051022] px-3 py-2 text-sm text-white focus:outline-none focus:border-cyan-300"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg border border-cyan-300/60 bg-cyan-500/25 text-xs font-semibold text-white cursor-pointer"
              >
                Schedule Block
              </button>
            </div>
          </form>
        )}

        {/* DAILY REVIEW */}
        {modal.type === 'daily-review' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (reviewWin.trim()) {
                onCreateNode({
                  title: `Daily Review (${new Date().toLocaleDateString('en-US', {
                    month: 'short',
                    day: 'numeric',
                  })})`,
                  domainId: 'learning',
                  summary: reviewWin.trim(),
                  content: `Focus Score logged at ${reviewFocus}%.\n\nKey reflection:\n${reviewWin.trim()}`,
                  tags: ['daily-review', 'reflection'],
                });
              }
              onUpdateProfile({
                ...profile,
                focusScore: reviewFocus,
                focusTrend: [...profile.focusTrend.slice(1), reviewFocus],
              });
              onClose();
            }}
            className="space-y-3.5"
          >
            <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2.5">
              <h3 className="text-base font-semibold text-white">Daily Cognitive Review</h3>
              <button type="button" onClick={onClose} className="text-slate-400 hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-[11px] text-cyan-300 mb-1">
                Today&apos;s Key Win or Insight (saved as a Knowledge Node)
              </label>
              <textarea
                rows={3}
                value={reviewWin}
                onChange={(e) => setReviewWin(e.target.value)}
                placeholder="What moved your mission forward today?"
                className="w-full rounded-lg border border-cyan-500/30 bg-[#051022] px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-300"
              />
            </div>
            <div>
              <div className="flex justify-between text-[11px] text-cyan-300 mb-1">
                <span>Update Today&apos;s Focus Score</span>
                <span className="font-mono font-bold">{reviewFocus}%</span>
              </div>
              <input
                type="range"
                min={30}
                max={100}
                value={reviewFocus}
                onChange={(e) => setReviewFocus(Number(e.target.value))}
                className="w-full accent-cyan-400 cursor-pointer"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300 cursor-pointer"
              >
                Close
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg border border-cyan-300/60 bg-cyan-500/25 text-xs font-semibold text-white cursor-pointer"
              >
                Complete Review
              </button>
            </div>
          </form>
        )}

        {/* ASSIGN AGENT OBJECTIVE */}
        {modal.type === 'assign-objective' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!objectivePrompt.trim()) return;
              const agent = agents.find((a) => a.id === selectedAgentId) || agents[0];
              onRunAIQuery(objectivePrompt.trim(), agent);
            }}
            className="space-y-3.5"
          >
            <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2.5">
              <h3 className="text-base font-semibold text-white">Assign Objective to AI Agent</h3>
              <button type="button" onClick={onClose} className="text-slate-400 hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-[11px] text-cyan-300 mb-1">Select Agent</label>
              <select
                value={selectedAgentId}
                onChange={(e) => setSelectedAgentId(e.target.value)}
                className="w-full rounded-lg border border-cyan-500/30 bg-[#051022] px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-300"
              >
                {agents.length === 0 ? (
                  <option value="">General Second Brain Assistant</option>
                ) : (
                  agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} — {a.role}
                    </option>
                  ))
                )}
              </select>
              {(() => {
                const chosen = agents.find((a) => a.id === selectedAgentId) || agents[0];
                return chosen?.personality ? (
                  <p className="mt-1.5 text-[11px] text-slate-400 leading-relaxed">
                    Personality: <span className="text-slate-300">{chosen.personality}</span>
                  </p>
                ) : null;
              })()}
            </div>

            <div>
              <label className="block text-[11px] text-cyan-300 mb-1">Objective / Instruction</label>
              <textarea
                rows={3}
                autoFocus
                required
                value={objectivePrompt}
                onChange={(e) => setObjectivePrompt(e.target.value)}
                placeholder="e.g., Synthesize connections between my Computer Vision notes and Agent Systems, and propose a next milestone."
                className="w-full rounded-lg border border-cyan-500/30 bg-[#051022] px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-300"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg border border-cyan-300/60 bg-cyan-500/25 hover:bg-cyan-500/40 text-xs font-semibold text-white cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Execute Objective</span>
              </button>
            </div>
          </form>
        )}

        {/* AI RESULT MODAL */}
        {modal.type === 'ai-result' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2.5">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-cyan-300" />
                <h3 className="text-base font-semibold text-white">
                  {modal.agentName ? `${modal.agentName} Output` : 'Second Brain Synthesis'}
                </h3>
              </div>
              <button type="button" onClick={onClose} className="text-slate-400 hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-xs text-cyan-200/80 bg-[#051022] px-3 py-2 rounded-lg border border-cyan-500/20">
              <strong>Prompt:</strong> {modal.prompt}
            </div>

            {activeBackendTarget && (
              <div className="text-[11px] bg-[#040d1d] px-3 py-2 rounded-lg border border-cyan-500/20 text-slate-300">
                Selected model: <strong className="text-white">{activeBackendTarget.displayName}</strong>
              </div>
            )}
            {activeProvider && activeProvider.launchUrl && !activeBackendTarget?.canExecuteViaBackend && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-[#040d1d] px-3 py-2 rounded-lg border border-cyan-500/20">
                <span className="text-slate-300">
                  Target Engine: <strong className="text-white">{activeProvider.name}</strong> ({activeProvider.vendor})
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(modal.prompt);
                        setCopiedHandoff(true);
                        setTimeout(() => setCopiedHandoff(false), 1800);
                      } catch {
                        // Ignore clipboard failures
                      }
                    }}
                    className="inline-flex items-center gap-1 text-cyan-300 hover:text-cyan-100 cursor-pointer"
                  >
                    {copiedHandoff ? (
                      <Check className="w-3 h-3 text-emerald-300" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>{copiedHandoff ? 'Copied' : 'Copy Prompt'}</span>
                  </button>
                  <a
                    href={activeProvider.launchUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-cyan-300 hover:text-cyan-100"
                  >
                    <span>Open {activeProvider.name}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>
            )}

            {modal.loading && (
              <div className="flex items-center justify-center gap-2.5 py-10 text-sm text-cyan-200">
                <Loader2 className="w-5 h-5 animate-spin text-cyan-300" />
                <span>Querying your Second Brain knowledge graph...</span>
              </div>
            )}

            {!modal.loading && modal.error && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-200 leading-relaxed">
                {modal.error}
              </div>
            )}

            {!modal.loading && modal.result && (
              <div className="space-y-3.5">
                {modal.result.usedProvider && (
                  <div className="text-[11px] font-mono text-cyan-300/90">
                    Synthesized by {modal.result.usedProvider.providerName} ·{' '}
                    {modal.result.usedProvider.modelId} ·{' '}
                    {modal.result.usedProvider.locality === 'local' ? 'Local' : 'Cloud'}
                  </div>
                )}
                <div className="text-xs sm:text-sm text-slate-100 leading-relaxed whitespace-pre-wrap">
                  {modal.result.answer}
                </div>

                {modal.result.actionSteps?.length > 0 && (
                  <div className="rounded-lg border border-cyan-500/20 bg-[#051022] p-3 space-y-1.5">
                    <div className="text-[11px] font-semibold text-cyan-300 uppercase tracking-wider">
                      Action Steps
                    </div>
                    <ul className="space-y-1">
                      {modal.result.actionSteps.map((step, i) => (
                        <li key={i} className="flex items-start gap-2 text-xs text-slate-200">
                          <CheckCircle2 className="w-3.5 h-3.5 text-cyan-300 shrink-0 mt-0.5" />
                          <span>{step}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {modal.result.suggestedNode?.title && (
                  <div className="rounded-lg border border-cyan-400/40 bg-cyan-500/10 p-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[10px] font-mono text-cyan-300 uppercase">
                        Suggested Knowledge Node
                      </div>
                      <div className="text-xs font-semibold text-white truncate">
                        {modal.result.suggestedNode.title}
                      </div>
                      <div className="text-[11px] text-slate-300 truncate">
                        {modal.result.suggestedNode.summary}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const sn = modal.result!.suggestedNode!;
                        const validDomain = domains.some((d) => d.id === sn.domainId)
                          ? sn.domainId
                          : 'ai-tech';
                        const connectIds = (sn.connectToTitles || [])
                          .map(
                            (t) =>
                              nodes.find(
                                (n) => n.title.toLowerCase() === t.toLowerCase()
                              )?.id
                          )
                          .filter(Boolean) as string[];

                        onCreateNode({
                          title: sn.title,
                          domainId: validDomain,
                          summary: sn.summary || modal.result!.answer.slice(0, 120),
                          content: modal.result!.answer,
                          tags: sn.tags || ['ai-synthesized'],
                          connectToIds: connectIds,
                        });
                        onClose();
                      }}
                      className="px-3 py-1.5 rounded-lg border border-cyan-300/60 bg-cyan-500/25 hover:bg-cyan-500/40 text-xs font-semibold text-white shrink-0 cursor-pointer"
                    >
                      Save to Graph
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
