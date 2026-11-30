import React, { useState, useEffect } from 'react';
import {
  X,
  Link2,
  Plus,
  Trash2,
  Sparkles,
  Save,
  ArrowUpRight,
  Network,
  Loader2,
  FileText,
  CheckCircle2,
  Tag,
  Palette,
  History,
  RotateCcw,
  BookmarkPlus,
  ChevronDown,
  ChevronUp,
  Download,
  MapPin,
  ShieldCheck,
  AlertTriangle,
  FolderSearch,
  ArrowRightLeft,
  ArrowRight,
} from 'lucide-react';
import {
  AutoTagLinkProposal,
  BrainNode,
  ConnectionSuggestion,
  LifeDomain,
  SuggestedNewNode,
  UsedAiProviderMeta,
} from '../types/brain';
import { flattenDomainTree } from '../utils/domainHierarchy';
import {
  buildCanonicalTagVocabulary,
  extractAutoTagsForNote,
  findTagConnectionsForSingleNode,
  normalizeTag,
} from '../utils/autoTagger';
import type { SelectedBackendTarget } from '../utils/aiProviderSync';
import { apiFetch } from '../utils/securityClient';
import { NodeRelationshipMap } from './NodeRelationshipMap';
import {
  getConvertedMimeType,
  getStoredFileCopy,
  triggerSafeDownload,
} from '../utils/fileStorage';
import { loadDirectoryHandle } from '../utils/folderScanner';
import {
  cacheSessionFile,
  DirectoryHandleForRead,
  getSessionFile,
  readBrowserFilePayload,
  resolveFileFromDirectoryHandle,
} from '../utils/universalFileReader';

const NODE_COLOR_SWATCHES = [
  { label: 'Cyan', hex: '#38bdf8' },
  { label: 'Orange', hex: '#fb923c' },
  { label: 'Purple', hex: '#a855f7' },
  { label: 'Indigo', hex: '#818cf8' },
  { label: 'Emerald', hex: '#34d399' },
  { label: 'Amber', hex: '#facc15' },
  { label: 'Cobalt', hex: '#60a5fa' },
  { label: 'Rose', hex: '#fb7185' },
  { label: 'Teal', hex: '#2dd4bf' },
  { label: 'Ice', hex: '#e2e8f0' },
];

interface ExecutiveSummaryResult {
  executiveBrief: string;
  keyTakeaways: string[];
  recommendedNextStep: string;
}

interface ConnectedFileAnalysisResult {
  analysisTitle: string;
  executiveFindings: string;
  extractedKeyPoints: string[];
  recommendedTags: string[];
  convertedExcerpt?: string;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface NodeInspectorModalProps {
  node: BrainNode | null;
  allNodes: BrainNode[];
  domains: LifeDomain[];
  activeBackendTarget?: SelectedBackendTarget;
  onClose: () => void;
  onSaveNode: (updated: BrainNode) => void;
  onDeleteNode: (nodeId: string) => void;
  onToggleLink: (sourceId: string, targetId: string) => void;
  onSelectNode: (nodeId: string) => void;
  onCreateSnapshot: (nodeId: string) => void;
  onRevertSnapshot: (nodeId: string, snapshotId: string) => void;
  onShiftNodeContent?: (payload: {
    sourceNodeId: string;
    targetNodeId: string;
    excerpt: string;
    mode: 'move' | 'copy';
    draftSourceContent?: string;
  }) => { nextSourceContent: string; removedFromSource: boolean };
  onCreateSuggestedNode?: (payload: {
    sourceNodeId: string;
    title: string;
    domainId: string;
    summary: string;
    tags: string[];
    shiftExcerpt?: string;
    shiftMode?: 'move' | 'copy';
    draftSourceContent?: string;
  }) => {
    createdNodeId: string;
    nextSourceContent: string;
    removedFromSource: boolean;
  };
  onAskAIAboutNode: (node: BrainNode) => void;
}

interface SuggestedNewNodeDraft {
  title: string;
  domainId: string;
  summary: string;
  tags: string[];
  reason: string;
  shiftExcerpt: string;
  shiftMode: 'move' | 'copy';
}

export const NodeInspectorModal: React.FC<NodeInspectorModalProps> = ({
  node,
  allNodes,
  domains,
  activeBackendTarget,
  onClose,
  onSaveNode,
  onDeleteNode,
  onToggleLink,
  onSelectNode,
  onCreateSnapshot,
  onRevertSnapshot,
  onShiftNodeContent,
  onCreateSuggestedNode,
  onAskAIAboutNode,
}) => {
  const [inspectorTab, setInspectorTab] = useState<'details' | 'history'>('details');
  const [expandedSnapshotId, setExpandedSnapshotId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [domainId, setDomainId] = useState('general');
  const [summary, setSummary] = useState('');
  const [content, setContent] = useState('');
  const [personalProfile, setPersonalProfile] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [customColor, setCustomColor] = useState<string>('');
  const [privateLocalOnly, setPrivateLocalOnly] = useState(false);
  const [linkSearch, setLinkSearch] = useState('');
  const [suggestingLinks, setSuggestingLinks] = useState(false);
  const [suggestions, setSuggestions] = useState<ConnectionSuggestion[]>([]);
  const [suggestedNewNodes, setSuggestedNewNodes] = useState<SuggestedNewNodeDraft[]>([]);
  const [createdSuggestedMap, setCreatedSuggestedMap] = useState<
    Record<number, { nodeId: string; feedback: string }>
  >({});
  const [activeShiftTargetId, setActiveShiftTargetId] = useState<string | null>(null);
  const [shiftDraftExcerpt, setShiftDraftExcerpt] = useState('');
  const [shiftDraftMode, setShiftDraftMode] = useState<'move' | 'copy'>('move');
  const [shiftFeedbackMap, setShiftFeedbackMap] = useState<Record<string, string>>({});
  const [manualShiftOpen, setManualShiftOpen] = useState(false);
  const [manualShiftTargetId, setManualShiftTargetId] = useState('');
  const [manualShiftExcerpt, setManualShiftExcerpt] = useState('');
  const [manualShiftMode, setManualShiftMode] = useState<'move' | 'copy'>('move');
  const [manualShiftFeedback, setManualShiftFeedback] = useState<string | null>(null);
  const [suggestionsProvider, setSuggestionsProvider] = useState<UsedAiProviderMeta | null>(null);
  const [suggestionError, setSuggestionError] = useState<string | null>(null);
  const [hasSearchedSuggestions, setHasSearchedSuggestions] = useState(false);
  const [generatingSummary, setGeneratingSummary] = useState(false);
  const [execSummary, setExecSummary] = useState<ExecutiveSummaryResult | null>(null);
  const [execSummaryProvider, setExecSummaryProvider] = useState<UsedAiProviderMeta | null>(null);
  const [execSummaryError, setExecSummaryError] = useState<string | null>(null);
  const [suggestingTags, setSuggestingTags] = useState(false);
  const [suggestedTags, setSuggestedTags] = useState<string[]>([]);
  const [tagMatchedLinks, setTagMatchedLinks] = useState<AutoTagLinkProposal[]>([]);
  const [tagSuggestionError, setTagSuggestionError] = useState<string | null>(null);
  const [hasSearchedTags, setHasSearchedTags] = useState(false);
  const [downloadingCopy, setDownloadingCopy] = useState(false);
  const [copyMessage, setCopyMessage] = useState<string | null>(null);
  const [analysisPromptInput, setAnalysisPromptInput] = useState('');
  const [analyzingConnectedFile, setAnalyzingConnectedFile] = useState(false);
  const [connectedAnalysis, setConnectedAnalysis] =
    useState<ConnectedFileAnalysisResult | null>(null);
  const [connectedAnalysisError, setConnectedAnalysisError] = useState<string | null>(null);
  const locateFileInputRef = React.useRef<HTMLInputElement | null>(null);
  const prevNodeRef = React.useRef<{
    id: string;
    title: string;
    domainId: string;
    summary: string;
    content: string;
    tags: string;
    customColor: string;
  } | null>(null);

  useEffect(() => {
    if (!node) {
      prevNodeRef.current = null;
      return;
    }

    const joinedTags = node.tags.join(', ');
    const prev = prevNodeRef.current;

    if (!prev || prev.id !== node.id) {
      setTitle(node.title);
      setDomainId(node.domainId);
      setSummary(node.summary);
      setContent(node.content);
      setPersonalProfile(node.personalProfile ?? '');
      setTagsText(joinedTags);
      setCustomColor(node.customColor ?? '');
      setPrivateLocalOnly(Boolean(node.privateLocalOnly));
      setLinkSearch('');
      setSuggestions([]);
      setSuggestedNewNodes([]);
      setCreatedSuggestedMap({});
      setActiveShiftTargetId(null);
      setShiftDraftExcerpt('');
      setShiftDraftMode('move');
      setShiftFeedbackMap({});
      setManualShiftOpen(false);
      setManualShiftTargetId('');
      setManualShiftExcerpt('');
      setManualShiftFeedback(null);
      setSuggestionsProvider(null);
      setSuggestionError(null);
      setHasSearchedSuggestions(false);
      setExecSummary(null);
      setExecSummaryProvider(null);
      setExecSummaryError(null);
      setSuggestedTags([]);
      setTagMatchedLinks([]);
      setTagSuggestionError(null);
      setHasSearchedTags(false);
      setCopyMessage(null);
      setConnectedAnalysis(null);
      setConnectedAnalysisError(null);
      setAnalysisPromptInput('');
      setInspectorTab('details');
      setExpandedSnapshotId(null);
    } else {
      if (prev.title !== node.title) setTitle(node.title);
      if (prev.domainId !== node.domainId) setDomainId(node.domainId);
      if (prev.summary !== node.summary) setSummary(node.summary);
      if (prev.content !== node.content) setContent(node.content);
      if (prev.tags !== joinedTags) setTagsText(joinedTags);
      if (prev.customColor !== (node.customColor ?? '')) {
        setCustomColor(node.customColor ?? '');
      }
      setPrivateLocalOnly(Boolean(node.privateLocalOnly));
    }

    prevNodeRef.current = {
      id: node.id,
      title: node.title,
      domainId: node.domainId,
      summary: node.summary,
      content: node.content,
      tags: joinedTags,
      customColor: node.customColor ?? '',
    };
  }, [
    node?.id,
    node?.updatedAt,
    node?.content,
    node?.summary,
    node?.title,
    node?.domainId,
    node?.customColor,
<<<<<<< HEAD
    node?.personalProfile,
=======
    node?.privateLocalOnly,
>>>>>>> da709b12c20a1139bb9bb8aaa1ccf92128861162
  ]);

  const parsedCurrentTags = tagsText.split(',').map((t) => t.trim()).filter(Boolean);
  const liveTagMatchedLinks = React.useMemo(() => {
    if (!node) return [];
    const combinedTags = Array.from(new Set([
      ...parsedCurrentTags.map((t) => normalizeTag(t) || t),
      ...suggestedTags.map((t) => normalizeTag(t) || t),
    ])).filter(Boolean);
    if (combinedTags.length === 0) return [];
    return findTagConnectionsForSingleNode({
      id: node.id, title: title.trim() || node.title, domainId, kind: node.kind,
      summary: summary.trim(), content: content.trim(), tags: combinedTags, links: node.links,
    }, allNodes, domains, 5);
  }, [node, title, domainId, summary, content, tagsText, suggestedTags, allNodes, domains]);

  if (!node) return null;

  const handleSuggestConnections = async () => {
    const unlinkedCandidates = allNodes
      .filter((n) => n.id !== node.id && !node.links.includes(n.id))
      .map((n) => ({
        id: n.id,
        title: n.title,
        domainId: n.domainId,
        domainName: domains.find((d) => d.id === n.domainId)?.name ?? n.domainId,
        summary: n.summary,
        tags: n.tags,
      }));

    if (unlinkedCandidates.length === 0 && !summary.trim() && !content.trim()) {
      setSuggestions([]);
      setSuggestedNewNodes([]);
      setHasSearchedSuggestions(true);
      setSuggestionError(
        'Add notes or a summary to this node so the AI can analyze topics and suggest connections or new nodes.'
      );
      return;
    }

    if (activeBackendTarget && !activeBackendTarget.canExecuteViaBackend) {
      setSuggestionError(activeBackendTarget.reasonIfUnsupported || 'Selected assistant is web-only.');
      return;
    }

    setSuggestingLinks(true);
    setSuggestionError(null);
    setSuggestionsProvider(null);
    setHasSearchedSuggestions(false);
    setCreatedSuggestedMap({});
    setActiveShiftTargetId(null);
    setShiftFeedbackMap({});

    try {
      const response = await apiFetch('/api/brain/suggest-connections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          providerId: activeBackendTarget?.providerId,
          modelId: activeBackendTarget?.modelId,
          customBaseUrl: activeBackendTarget?.customBaseUrl,
          domains: domains.map((d) => ({
            id: d.id,
            name: d.name,
            privateLocalOnly: Boolean(d.privateLocalOnly),
          })),
          currentNode: {
            id: node.id,
            title: title.trim() || node.title,
            domainId,
            domainName: domains.find((d) => d.id === domainId)?.name ?? domainId,
            summary: summary.trim(),
            content: content.trim(),
            privateLocalOnly,
            tags: tagsText
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean),
          },
          candidateNodes: unlinkedCandidates,
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        setSuggestionError(data.error || `Request failed (${response.status}).`);
        return;
      }

      const incomingSuggestions: ConnectionSuggestion[] = Array.isArray(data.suggestions)
        ? data.suggestions
        : [];
      const incomingNewNodes: SuggestedNewNode[] = Array.isArray(data.suggestedNewNodes)
        ? data.suggestedNewNodes
        : [];

      setSuggestions(incomingSuggestions);
      setSuggestedNewNodes(
        incomingNewNodes.map((item) => ({
          title: item.title,
          domainId: item.domainId || domainId || 'general',
          summary: item.summary || item.title,
          tags: Array.isArray(item.tags) ? item.tags : [],
          reason: item.reason || '',
          shiftExcerpt: item.shiftExcerpt || '',
          shiftMode: 'move',
        }))
      );
      setSuggestionsProvider((data.usedProvider as UsedAiProviderMeta | undefined) ?? null);
      setHasSearchedSuggestions(true);
    } catch (err: unknown) {
      setSuggestionError(
        err instanceof Error ? err.message : 'Unable to reach suggestion service.'
      );
    } finally {
      setSuggestingLinks(false);
    }
  };

  const handleOpenShiftForSuggestion = (sug: ConnectionSuggestion) => {
    if (activeShiftTargetId === sug.targetNodeId) {
      setActiveShiftTargetId(null);
      return;
    }
    setActiveShiftTargetId(sug.targetNodeId);
    setShiftDraftExcerpt(sug.shiftExcerpt?.trim() || content.trim() || summary.trim());
    setShiftDraftMode('move');
  };

  const handleConfirmShiftToExisting = (targetNodeId: string, targetTitle: string) => {
    if (!onShiftNodeContent) return;
    const excerpt = shiftDraftExcerpt.trim();
    if (!excerpt) return;
    const result = onShiftNodeContent({
      sourceNodeId: node.id,
      targetNodeId,
      excerpt,
      mode: shiftDraftMode,
      draftSourceContent: content,
    });
    if (shiftDraftMode === 'move' && result.removedFromSource) {
      setContent(result.nextSourceContent);
    }
    setShiftFeedbackMap((prev) => ({
      ...prev,
      [targetNodeId]:
        shiftDraftMode === 'move' && result.removedFromSource
          ? `Moved info to "${targetTitle}"`
          : shiftDraftMode === 'move'
            ? `Appended to "${targetTitle}" (source text kept since edited excerpt differed)`
            : `Copied info to "${targetTitle}"`,
    }));
    setActiveShiftTargetId(null);
  };

  const handleConfirmCreateSuggestedNode = (
    idx: number,
    draft: SuggestedNewNodeDraft,
    withShift: boolean
  ) => {
    if (!onCreateSuggestedNode || !draft.title.trim()) return;
    const excerptToShift = withShift ? draft.shiftExcerpt.trim() : '';
    const res = onCreateSuggestedNode({
      sourceNodeId: node.id,
      title: draft.title.trim(),
      domainId: draft.domainId || domainId || 'general',
      summary: draft.summary.trim() || draft.title.trim(),
      tags: draft.tags,
      shiftExcerpt: excerptToShift || undefined,
      shiftMode: withShift ? draft.shiftMode : undefined,
      draftSourceContent: content,
    });
    if (withShift && draft.shiftMode === 'move' && res.removedFromSource) {
      setContent(res.nextSourceContent);
    }
    setCreatedSuggestedMap((prev) => ({
      ...prev,
      [idx]: {
        nodeId: res.createdNodeId,
        feedback: excerptToShift
          ? draft.shiftMode === 'move' && res.removedFromSource
            ? `Created "${draft.title.trim()}" & moved info`
            : `Created "${draft.title.trim()}" & copied info`
          : `Created "${draft.title.trim()}" & linked`,
      },
    }));
  };

  const handleGenerateExecutiveSummary = async () => {
    if (activeBackendTarget && !activeBackendTarget.canExecuteViaBackend) {
      setExecSummaryError(activeBackendTarget.reasonIfUnsupported || 'Selected assistant is web-only.');
      return;
    }

    setGeneratingSummary(true);
    setExecSummaryError(null);
    setExecSummaryProvider(null);

    try {
      const response = await apiFetch('/api/brain/executive-summary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          providerId: activeBackendTarget?.providerId,
          modelId: activeBackendTarget?.modelId,
          customBaseUrl: activeBackendTarget?.customBaseUrl,
          nodeId: node.id,
          domainId,
          privateLocalOnly,
          title: title.trim() || node.title,
          domainName: domains.find((d) => d.id === domainId)?.name ?? domainId,
          summary: summary.trim(),
          content: content.trim(),
          tags: tagsText
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        setExecSummaryError(data.error || `Request failed (${response.status}).`);
        return;
      }

      setExecSummary({
        executiveBrief: data.executiveBrief ?? '',
        keyTakeaways: Array.isArray(data.keyTakeaways) ? data.keyTakeaways : [],
        recommendedNextStep: data.recommendedNextStep ?? '',
      });
      setExecSummaryProvider((data.usedProvider as UsedAiProviderMeta | undefined) ?? null);
    } catch (err: unknown) {
      setExecSummaryError(
        err instanceof Error ? err.message : 'Unable to generate executive summary.'
      );
    } finally {
      setGeneratingSummary(false);
    }
  };

  const displayedTagMatchedLinks = tagMatchedLinks.length > 0 ? tagMatchedLinks : liveTagMatchedLinks;

  const handleLocalAutoTag = () => {
    if (!node) return;
    setTagSuggestionError(null);
    const vocab = buildCanonicalTagVocabulary(allNodes);
    const extracted = extractAutoTagsForNote(
      {
        id: node.id,
        title: title.trim() || node.title,
        domainId,
        kind: node.kind,
        summary: summary.trim(),
        content: content.trim(),
        tags: parsedCurrentTags,
        links: node.links,
        vaultRelativePath: node.vaultRelativePath,
      },
      {
        domains,
        canonicalMap: vocab.canonicalMap,
        vocabCounts: vocab.counts,
        maxTotalTags: 8,
        maxNewTags: 6,
      }
    );
    const matches = findTagConnectionsForSingleNode(
      {
        id: node.id,
        title: title.trim() || node.title,
        domainId,
        kind: node.kind,
        summary: summary.trim(),
        content: content.trim(),
        tags: extracted.mergedTags,
        links: node.links,
      },
      allNodes,
      domains,
      5
    );
    setSuggestedTags(extracted.suggestedTags);
    setTagMatchedLinks(matches);
    setHasSearchedTags(true);
  };

  const handleSuggestTags = async () => {
    if (activeBackendTarget && !activeBackendTarget.canExecuteViaBackend) {
      setTagSuggestionError(activeBackendTarget.reasonIfUnsupported || 'Selected assistant is web-only.');
      return;
    }

    setSuggestingTags(true);
    setTagSuggestionError(null);
    setHasSearchedTags(false);

    try {
      const response = await apiFetch('/api/brain/suggest-tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          providerId: activeBackendTarget?.providerId,
          modelId: activeBackendTarget?.modelId,
          customBaseUrl: activeBackendTarget?.customBaseUrl,
          nodeId: node?.id,
          domainId,
          privateLocalOnly,
          links: node?.links ?? [],
          title: title.trim() || node?.title,
          domainName: domains.find((d) => d.id === domainId)?.name ?? domainId,
          summary: summary.trim(),
          content: content.trim(),
          existingTags: parsedCurrentTags,
          domains: domains.map((d) => ({
            id: d.id,
            name: d.name,
            privateLocalOnly: Boolean(d.privateLocalOnly),
          })),
          candidateNodes: allNodes
            .filter((n) => n.kind !== 'core' && n.kind !== 'hub')
            .slice(0, 80)
            .map((n) => ({
              id: n.id,
              title: n.title,
              domainId: n.domainId,
              kind: n.kind,
              tags: n.tags,
              links: n.links,
            })),
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        setTagSuggestionError(data.error || `Request failed (${response.status}).`);
        return;
      }

      setSuggestedTags(Array.isArray(data.suggestedTags) ? data.suggestedTags : []);
      if (Array.isArray(data.tagMatchedConnections)) {
        setTagMatchedLinks(data.tagMatchedConnections as AutoTagLinkProposal[]);
      }
      setHasSearchedTags(true);
    } catch (err: unknown) {
      setTagSuggestionError(
        err instanceof Error ? err.message : 'Unable to suggest tags.'
      );
    } finally {
      setSuggestingTags(false);
    }
  };

  const handleAddTag = (tag: string) => {
    const clean = normalizeTag(tag) || tag.trim().toLowerCase();
    if (!clean) return;
    const existingLower = new Set(parsedCurrentTags.map((t) => normalizeTag(t) || t.toLowerCase()));
    if (existingLower.has(clean)) return;
    const updated = [...parsedCurrentTags, clean];
    setTagsText(updated.join(', '));
  };

  const handleAddAllSuggestedTags = () => {
    const existingLower = new Set(parsedCurrentTags.map((t) => normalizeTag(t) || t.toLowerCase()));
    const merged = [...parsedCurrentTags];
    for (const t of suggestedTags) {
      const clean = normalizeTag(t) || t.trim().toLowerCase();
      if (clean && !existingLower.has(clean)) {
        existingLower.add(clean);
        merged.push(clean);
      }
    }
    setTagsText(merged.join(', '));
  };

  const handleDownloadConvertedCopy = async () => {
    if (!node.storedCopy) return;
    setDownloadingCopy(true);
    setCopyMessage(null);
    try {
      const record = await getStoredFileCopy(node.storedCopy.copyId);
      const textToSave = record?.convertedContent ?? content;
      const mime =
        record?.convertedMimeType ??
        getConvertedMimeType(node.storedCopy.convertedFormat);
      triggerSafeDownload(
        node.storedCopy.convertedFileName,
        textToSave,
        `${mime};charset=utf-8`
      );
      setCopyMessage(`Downloaded ${node.storedCopy.convertedFileName}`);
    } catch {
      setCopyMessage('Unable to download converted copy.');
    } finally {
      setDownloadingCopy(false);
    }
  };

  const handleDownloadOriginalCopy = async () => {
    if (!node.storedCopy) return;
    setDownloadingCopy(true);
    setCopyMessage(null);
    try {
      const record = await getStoredFileCopy(node.storedCopy.copyId);
      if (record?.originalBlob) {
        triggerSafeDownload(node.storedCopy.originalFileName, record.originalBlob);
        setCopyMessage(`Downloaded original ${node.storedCopy.originalFileName}`);
      } else {
        setCopyMessage('Original binary blob is unavailable; use the converted copy.');
      }
    } catch {
      setCopyMessage('Unable to download original file copy.');
    } finally {
      setDownloadingCopy(false);
    }
  };

  const runLiveConnectedFileAnalysis = async (liveFile: File) => {
    if (activeBackendTarget && !activeBackendTarget.canExecuteViaBackend) {
      setConnectedAnalysisError(
        activeBackendTarget.reasonIfUnsupported || 'Selected assistant is web-only.'
      );
      return;
    }

    setAnalyzingConnectedFile(true);
    setConnectedAnalysisError(null);

    try {
      const payload = await readBrowserFilePayload(
        liveFile,
        node.sourcePath || liveFile.name
      );
      const response = await apiFetch('/api/brain/analyze-connected-file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          providerId: activeBackendTarget?.providerId,
          modelId: activeBackendTarget?.modelId,
          customBaseUrl: activeBackendTarget?.customBaseUrl,
          file: {
            id: node.id,
            fileName: payload.fileName,
            relativePath: payload.relativePath,
            mimeType: payload.mimeType,
            size: payload.size,
            encoding: payload.encoding,
            data: payload.data,
          },
          nodeContext: {
            id: node.id,
            domainId,
            privateLocalOnly,
            title: title.trim() || node.title,
            domainName: domains.find((d) => d.id === domainId)?.name ?? domainId,
            summary: summary.trim(),
            tags: parsedCurrentTags,
            sourceFolderName: node.sourceFolderName,
          },
          analysisPrompt: analysisPromptInput.trim() || undefined,
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        setConnectedAnalysisError(data.error || `Analysis failed (${response.status}).`);
        return;
      }

      setConnectedAnalysis({
        analysisTitle: data.analysisTitle || `Analysis: ${liveFile.name}`,
        executiveFindings: data.executiveFindings || '',
        extractedKeyPoints: Array.isArray(data.extractedKeyPoints)
          ? data.extractedKeyPoints
          : [],
        recommendedTags: Array.isArray(data.recommendedTags)
          ? data.recommendedTags
          : [],
        convertedExcerpt: data.convertedExcerpt || '',
      });
    } catch (err: unknown) {
      setConnectedAnalysisError(
        err instanceof Error ? err.message : 'Unable to analyze connected file.'
      );
    } finally {
      setAnalyzingConnectedFile(false);
    }
  };

  const handleOpenConnectedFileForAnalysis = async () => {
    if (!node.sourcePath) return;
    setConnectedAnalysisError(null);

    if (node.sourceFolderId) {
      const cached = getSessionFile(node.sourceFolderId, node.sourcePath);
      if (cached) {
        await runLiveConnectedFileAnalysis(cached);
        return;
      }

      const dirHandle = await loadDirectoryHandle(node.sourceFolderId);
      if (dirHandle) {
        try {
          const liveFile = await resolveFileFromDirectoryHandle(
            dirHandle as unknown as DirectoryHandleForRead,
            node.sourcePath
          );
          cacheSessionFile(node.sourceFolderId, node.sourcePath, liveFile);
          await runLiveConnectedFileAnalysis(liveFile);
          return;
        } catch (err: unknown) {
          setConnectedAnalysisError(
            err instanceof Error
              ? `${err.message} — locate "${node.sourcePath}" below to analyze.`
              : `Could not auto-open "${node.sourcePath}". Select the file to analyze.`
          );
        }
      }
    }

    // Fallback when running inside iframe or after reload without directory handle
    locateFileInputRef.current?.click();
  };

  const handleMarkAnalysisReady = () => {
    const cleaned = parsedCurrentTags.filter(
      (t) => t.toLowerCase() !== 'needs-info'
    );
    if (!cleaned.some((t) => t.toLowerCase() === 'analysis-ready')) {
      cleaned.push('analysis-ready');
    }
    setTagsText(cleaned.join(', '));
  };

  const domain = domains.find((d) => d.id === domainId);
  const linkedNodes = allNodes.filter((n) => node.links.includes(n.id));
  const candidateNodes = allNodes
    .filter(
      (n) =>
        n.id !== node.id &&
        !node.links.includes(n.id) &&
        n.title.toLowerCase().includes(linkSearch.trim().toLowerCase())
    )
    .slice(0, 6);

  const hasNeedsInfoTag = parsedCurrentTags.some(
    (t) => t.toLowerCase() === 'needs-info'
  );
  const hasReadyTag = parsedCurrentTags.some(
    (t) => t.toLowerCase() === 'analysis-ready'
  );
  const isConnectedRef =
    node.ingestionMode === 'connected-reference' || Boolean(node.sourcePath);
  const isTaggedForAnalysis =
    Boolean(node.sourcePath) &&
    (hasReadyTag || (Boolean(node.analysisReady) && !hasNeedsInfoTag));

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const nextTags = tagsText
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const nextReady =
      nextTags.some((t) => t.toLowerCase() === 'analysis-ready') ||
      (Boolean(node.analysisReady) &&
        !nextTags.some((t) => t.toLowerCase() === 'needs-info'));

    onSaveNode({
      ...node,
      title: title.trim() || node.title,
      domainId,
      summary: summary.trim(),
      content: content.trim(),
      ...(node.kind === 'core' ? { personalProfile: personalProfile.trim() } : {}),
      tags: nextTags,
      customColor: customColor || undefined,
      privateLocalOnly,
      analysisReady: isConnectedRef ? nextReady : node.analysisReady,
      updatedAt: 'Just now',
    });
    onClose();
  };

  const activeVisualColor = customColor || domain?.color || '#38bdf8';
  const handleDelete = () => {
    const details = node.kind === 'hub'
      ? ' The Life Domain will also be deleted. Notes and child domains move up to the parent; main-domain notes become unassigned. Vault files will remain unchanged.'
      : node.vaultRelativePath
      ? ' Its vault file will be kept but hidden from the graph.'
      : ' Its connections will also be removed.';
    if (window.confirm(`Delete the node "${node.title}"?${details}`)) onDeleteNode(node.id);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-end bg-black/60 backdrop-blur-sm">
      <div className="w-full max-w-lg h-full hud-panel rounded-none border-l border-cyan-400/40 bg-[#040c1c]/98 p-5 flex flex-col gap-4 overflow-y-auto">
        <div className="flex items-center justify-between border-b border-cyan-500/25 pb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-3 h-3 rounded-full shrink-0"
              style={{
                backgroundColor: activeVisualColor,
                boxShadow: `0 0 10px ${activeVisualColor}`,
              }}
            />
            <span className="text-xs font-mono uppercase tracking-wider text-cyan-300">
              {node.kind} node
            </span>
          </div>
          <div className="flex items-center gap-2">
            {node.kind !== 'core' && (
              <button type="button" onClick={handleDelete} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-rose-500/40 text-xs text-rose-200 hover:bg-rose-500/20" aria-label="Delete node">
                <Trash2 className="w-3.5 h-3.5" /> Delete node
              </button>
            )}
            <button
              type="button"
              onClick={() => onAskAIAboutNode(node)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-cyan-400/45 bg-cyan-500/15 hover:bg-cyan-500/25 text-xs font-medium text-cyan-100 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Synthesize</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-cyan-500/10 cursor-pointer"
              aria-label="Close inspector"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Inspector / Version History Tab Switcher */}
        <div className="flex items-center gap-1 p-1 rounded-lg border border-cyan-500/25 bg-[#051022]">
          <button
            type="button"
            onClick={() => setInspectorTab('details')}
            className={`flex-1 py-1.5 px-3 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              inspectorTab === 'details'
                ? 'bg-cyan-500/25 text-white border border-cyan-400/50'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            Inspector
          </button>
          <button
            type="button"
            onClick={() => setInspectorTab('history')}
            className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              inspectorTab === 'history'
                ? 'bg-cyan-500/25 text-white border border-cyan-400/50'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>Version History ({node.history?.length ?? 0})</span>
          </button>
        </div>

        {inspectorTab === 'history' ? (
          <div className="flex-1 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2 rounded-lg border border-cyan-500/25 bg-[#051022]/85 p-3">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white truncate">
                  {node.title}
                </div>
                <div className="text-[11px] text-slate-400">
                  Last updated: {node.updatedAt}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onCreateSnapshot(node.id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-cyan-400/45 bg-cyan-500/15 hover:bg-cyan-500/25 text-xs font-medium text-cyan-100 cursor-pointer shrink-0"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                <span>Save Checkpoint</span>
              </button>
            </div>

            {(node.history?.length ?? 0) === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center p-6 rounded-xl border border-dashed border-cyan-500/25 bg-[#051022]/60 gap-2">
                <History className="w-7 h-7 text-cyan-300/60" />
                <div className="text-xs font-semibold text-slate-200">
                  No snapshots recorded yet
                </div>
                <p className="text-[11px] text-slate-400 max-w-xs leading-relaxed">
                  Snapshots are captured automatically whenever you save changes to this node, or you can save a manual checkpoint right now.
                </p>
              </div>
            ) : (
              <ul className="space-y-2.5 overflow-y-auto pr-0.5">
                {node.history!.map((snap) => {
                  const snapDomain = domains.find((d) => d.id === snap.domainId);
                  const isExpanded = expandedSnapshotId === snap.id;
                  return (
                    <li
                      key={snap.id}
                      className="rounded-lg border border-cyan-500/25 bg-[#051022]/90 p-3 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{
                                backgroundColor:
                                  snap.customColor ?? snapDomain?.color ?? '#38bdf8',
                              }}
                            />
                            <span className="text-xs font-semibold text-white truncate">
                              {snap.title}
                            </span>
                          </div>
                          <div className="text-[10px] font-mono text-cyan-300/85 mt-0.5">
                            {snap.savedAt}
                            {snap.note ? ` · ${snap.note}` : ''}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            onRevertSnapshot(node.id, snap.id);
                            setInspectorTab('details');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-cyan-400/45 bg-cyan-500/15 hover:bg-cyan-500/30 text-[11px] font-medium text-cyan-100 cursor-pointer shrink-0"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Revert</span>
                        </button>
                      </div>

                      <p className="text-[11px] text-slate-300/90 leading-snug">
                        {snap.summary || '(no summary)'}
                      </p>

                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-cyan-500/15 text-[10px] text-slate-400">
                        <span className="truncate">
                          {snapDomain?.name ?? snap.domainId} ·{' '}
                          {snap.tags.length > 0 ? snap.tags.join(', ') : 'no tags'}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedSnapshotId(isExpanded ? null : snap.id)
                          }
                          className="inline-flex items-center gap-1 text-cyan-300 hover:text-cyan-100 cursor-pointer shrink-0"
                        >
                          <span>{isExpanded ? 'Hide Content' : 'Preview'}</span>
                          {isExpanded ? (
                            <ChevronUp className="w-3 h-3" />
                          ) : (
                            <ChevronDown className="w-3 h-3" />
                          )}
                        </button>
                      </div>

                      {isExpanded && (
                        <div className="rounded border border-cyan-500/20 bg-[#030916] p-2.5 text-[11px] text-slate-200 whitespace-pre-wrap leading-relaxed max-h-48 overflow-y-auto">
                          {snap.content || '(empty content)'}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ) : (
        <form onSubmit={handleSave} className="space-y-3.5 flex-1 flex flex-col">
          {node.kind === 'core' && <div className="rounded-lg border border-cyan-400/35 bg-[#061327] p-3 space-y-2">
            <label htmlFor="personal-profile" className="block text-xs font-semibold text-cyan-200">About me</label>
            <p className="text-[11px] text-slate-300">Describe your roles, interests, goals, and values. The tag review uses what you write here. Save changes when finished.</p>
            <textarea id="personal-profile" value={personalProfile} onChange={(e) => setPersonalProfile(e.target.value)} rows={5} placeholder="For example: My work, interests, projects, and goals…" className="w-full rounded-lg border border-cyan-500/30 bg-[#030916] px-3 py-2 text-xs text-white" />
          </div>}
          <div>
            <label className="block text-[11px] font-medium text-cyan-300/90 mb-1">
              Title
            </label>
            <input
              type="text"
              value={title}
              disabled={node.kind === 'core'}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-lg border border-cyan-500/30 bg-[#061327] px-3 py-2 text-sm font-semibold text-white focus:outline-none focus:border-cyan-300 disabled:opacity-60"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-cyan-300/90 mb-1">
                Life Domain
              </label>
              <select
                value={domainId}
                onChange={(e) => setDomainId(e.target.value)}
                className="w-full rounded-lg border border-cyan-500/30 bg-[#061327] px-2.5 py-2 text-xs text-slate-100 focus:outline-none focus:border-cyan-300"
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
            <div>
              <div className="flex items-center justify-between gap-1 mb-1">
                <label className="block text-[11px] font-medium text-cyan-300/90">
                  Tags (comma separated)
                </label>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleLocalAutoTag}
                    title="Instantly extract canonical tags & find tag-matched notes offline"
                    className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-300 hover:text-emerald-100 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Tag className="w-3 h-3" />
                    <span>Auto-Tag</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSuggestTags}
                    disabled={suggestingTags}
                    className="inline-flex items-center gap-1 text-[10px] font-medium text-cyan-300 hover:text-cyan-100 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {suggestingTags ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Sparkles className="w-3 h-3" />
                    )}
                    <span>{suggestingTags ? 'Analyzing...' : 'AI Tags'}</span>
                  </button>
                </div>
              </div>
              <input
                type="text"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                className="w-full rounded-lg border border-cyan-500/30 bg-[#061327] px-2.5 py-2 text-xs text-slate-100 focus:outline-none focus:border-cyan-300"
              />
            </div>
          </div>

          {/* Node Theme Color Selector */}
          <div className="rounded-lg border border-cyan-500/25 bg-[#061327]/70 px-3 py-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-cyan-300/90">
                <Palette className="w-3.5 h-3.5" />
                <span>Knowledge Map Theme Color</span>
              </span>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-mono text-slate-400">
                  {customColor ? customColor.toUpperCase() : 'Domain Default'}
                </span>
                {customColor && (
                  <button
                    type="button"
                    onClick={() => setCustomColor('')}
                    className="text-[10px] text-cyan-300 hover:text-white cursor-pointer"
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 flex-wrap">
                {NODE_COLOR_SWATCHES.map((swatch) => {
                  const isSelected =
                    (customColor || '').toLowerCase() === swatch.hex.toLowerCase();
                  return (
                    <button
                      key={swatch.hex}
                      type="button"
                      title={swatch.label}
                      aria-label={`Select ${swatch.label} theme color`}
                      onClick={() => setCustomColor(swatch.hex)}
                      className={`w-5 h-5 rounded-full transition-transform cursor-pointer ${
                        isSelected
                          ? 'ring-2 ring-white ring-offset-2 ring-offset-[#061327] scale-110'
                          : 'hover:scale-110 opacity-85 hover:opacity-100'
                      }`}
                      style={{
                        backgroundColor: swatch.hex,
                        boxShadow: isSelected ? `0 0 10px ${swatch.hex}` : 'none',
                      }}
                    />
                  );
                })}
              </div>

              <label
                title="Choose custom hex color"
                className="inline-flex items-center gap-1.5 px-2 py-1 rounded border border-cyan-500/30 bg-[#040d1d] hover:border-cyan-400 text-[10px] text-slate-200 cursor-pointer shrink-0"
              >
                <input
                  type="color"
                  value={activeVisualColor}
                  onChange={(e) => setCustomColor(e.target.value)}
                  className="w-4 h-4 rounded border-0 bg-transparent p-0 cursor-pointer"
                  aria-label="Custom node color picker"
                />
                <span>Custom</span>
              </label>
            </div>
          </div>

          {/* Local-Only AI Privacy Lock */}
          <label className="flex items-start gap-2.5 rounded-lg border border-cyan-500/25 bg-[#061327]/70 px-3 py-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={privateLocalOnly}
              onChange={(e) => setPrivateLocalOnly(e.target.checked)}
              className="mt-0.5 accent-emerald-400"
            />
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-white flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                <span>Local-Only AI Privacy Lock</span>
              </div>
              <div className="text-[10px] text-slate-400 leading-snug mt-0.5">
                Blocks cloud AI providers (Gemini, OpenAI, Anthropic) from analyzing or summarizing this note.
              </div>
            </div>
          </label>

          {tagSuggestionError && (
            <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
              {tagSuggestionError}
            </div>
          )}

          {hasSearchedTags && suggestedTags.length === 0 && !tagSuggestionError && (
            <div className="rounded-lg border border-cyan-500/20 bg-[#051022] px-3 py-2 text-[11px] text-slate-400">
              Existing tags already cover the key concepts in this node.
            </div>
          )}

          {(suggestedTags.length > 0 || displayedTagMatchedLinks.length > 0) && (
            <div className="rounded-lg border border-cyan-400/35 bg-[#051226]/90 p-2.5 space-y-2.5">
              {suggestedTags.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-medium text-cyan-300">
                      Recommended Tags ({suggestedTags.length})
                    </span>
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={handleAddAllSuggestedTags}
                        className="text-cyan-200 hover:text-white font-medium cursor-pointer whitespace-nowrap shrink-0"
                      >
                        + Add All
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSuggestedTags([]);
                          setHasSearchedTags(false);
                        }}
                        className="text-slate-400 hover:text-slate-200 text-[10px] cursor-pointer whitespace-nowrap shrink-0"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {suggestedTags.map((tag) => {
                      const alreadyAdded = parsedCurrentTags.some(
                        (t) => (normalizeTag(t) || t.toLowerCase()) === (normalizeTag(tag) || tag.toLowerCase())
                      );
                      return (
                        <button
                          key={tag}
                          type="button"
                          disabled={alreadyAdded}
                          onClick={() => handleAddTag(tag)}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-mono transition-colors whitespace-nowrap shrink-0 ${
                            alreadyAdded
                              ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200 cursor-default'
                              : 'border-cyan-400/40 bg-cyan-500/10 hover:bg-cyan-500/25 text-cyan-100 cursor-pointer'
                          }`}
                        >
                          <span>{alreadyAdded ? `${tag} ✓` : `+ ${tag}`}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {displayedTagMatchedLinks.length > 0 && (
                <div className={suggestedTags.length > 0 ? 'pt-2 border-t border-cyan-500/20 space-y-1.5' : 'space-y-1.5'}>
                  <div className="text-[11px] font-medium text-emerald-300">
                    Tag-Matched Unlinked Notes ({displayedTagMatchedLinks.length})
                  </div>
                  <div className="space-y-1.5">
                    {displayedTagMatchedLinks.map((match) => {
                      const isNowLinked = node.links.includes(match.targetNodeId);
                      return (
                        <div
                          key={match.linkId}
                          className="flex items-center justify-between gap-2 rounded border border-emerald-400/25 bg-[#040c1a] px-2.5 py-1.5 text-[11px]"
                        >
                          <div className="min-w-0">
                            <div className="text-white font-medium truncate">
                              {match.targetTitle}
                            </div>
                            <div className="text-[10px] font-mono text-slate-400 truncate">
                              {match.sharedTags.map((t) => `#${t}`).join(' · ')}
                              {' · '}
                              <span className={match.isCrossDomain ? 'text-purple-300' : 'text-emerald-300'}>
                                {match.isCrossDomain ? `Cross-Domain (${match.targetDomainName})` : match.targetDomainName}
                              </span>
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={isNowLinked}
                            onClick={() => onToggleLink(node.id, match.targetNodeId)}
                            className={`px-2 py-1 rounded border text-[10px] font-semibold whitespace-nowrap shrink-0 ${
                              isNowLinked
                                ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200 cursor-default'
                                : 'border-emerald-400/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-100 cursor-pointer'
                            }`}
                          >
                            {isNowLinked ? 'Linked ✓' : '+ Link'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          <div>
            <label className="block text-[11px] font-medium text-cyan-300/90 mb-1">
              Summary
            </label>
            <input
              type="text"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              className="w-full rounded-lg border border-cyan-500/30 bg-[#061327] px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-cyan-300"
            />
          </div>

          {/* Stored Ingest Copy Panel */}
          {node.storedCopy && (
            <div className="rounded-lg border border-cyan-500/30 bg-[#051022]/90 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-cyan-200">
                  <Download className="w-3.5 h-3.5 text-cyan-300" />
                  <span>Stored Knowledge Copy</span>
                </span>
                <span className="text-[10px] font-mono text-emerald-300 uppercase">
                  {node.storedCopy.convertedFormat} Copy Preserved
                </span>
              </div>
              <div className="text-[11px] text-slate-300 space-y-0.5">
                <div className="truncate">
                  Original: <span className="font-mono text-white">{node.storedCopy.originalFileName}</span> ({formatBytes(node.storedCopy.originalSizeBytes)})
                </div>
                <div className="truncate">
                  Converted Copy: <span className="font-mono text-cyan-200">{node.storedCopy.convertedFileName}</span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={downloadingCopy}
                  onClick={() => void handleDownloadConvertedCopy()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-cyan-400/45 bg-cyan-500/15 hover:bg-cyan-500/25 text-[11px] font-medium text-cyan-100 cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>Download .{node.storedCopy.convertedFormat === 'markdown' ? 'md' : node.storedCopy.convertedFormat === 'text' ? 'txt' : node.storedCopy.convertedFormat} Copy</span>
                </button>
                {node.storedCopy.hasOriginalBinary && (
                  <button
                    type="button"
                    disabled={downloadingCopy}
                    onClick={() => void handleDownloadOriginalCopy()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-cyan-500/30 bg-[#071832] hover:border-cyan-400 text-[11px] text-slate-200 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    <span>Download Original File</span>
                  </button>
                )}
              </div>
              {copyMessage && (
                <div className="text-[10px] text-emerald-300">{copyMessage}</div>
              )}
            </div>
          )}

          {/* Connected Folder File Reference & Tag-Gated Analysis Panel */}
          {isConnectedRef && (
            <div className="rounded-lg border border-cyan-500/35 bg-[#051022]/90 p-3 space-y-2.5">
              <input
                ref={locateFileInputRef}
                type="file"
                className="hidden"
                onChange={(e) => {
                  const picked = e.target.files?.[0];
                  if (picked) {
                    if (node.sourceFolderId && node.sourcePath) {
                      cacheSessionFile(node.sourceFolderId, node.sourcePath, picked);
                    }
                    void runLiveConnectedFileAnalysis(picked);
                    e.target.value = '';
                  }
                }}
              />

              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-cyan-200">
                  <MapPin className="w-3.5 h-3.5 text-cyan-300" />
                  <span>Connected File Location</span>
                </span>
                <span
                  className={`inline-flex items-center gap-1 text-[10px] font-semibold ${
                    isTaggedForAnalysis ? 'text-emerald-300' : 'text-amber-300'
                  }`}
                >
                  {isTaggedForAnalysis ? (
                    <ShieldCheck className="w-3 h-3" />
                  ) : (
                    <AlertTriangle className="w-3 h-3" />
                  )}
                  <span>
                    {isTaggedForAnalysis
                      ? 'Tagged for Analysis'
                      : 'Needs Required Info Tag'}
                  </span>
                </span>
              </div>

              <div className="text-[11px] text-slate-300 space-y-0.5 font-mono bg-[#030916] rounded p-2 border border-cyan-500/20">
                <div className="truncate text-white">
                  {node.sourceFolderName ? `${node.sourceFolderName}/` : ''}
                  {node.sourcePath}
                </div>
                <div className="text-[10px] text-slate-400">
                  {node.sourceFileType ?? 'File'} · {formatBytes(node.sourceSizeBytes)}
                  {node.locationTag ? ` · ${node.locationTag}` : ''}
                </div>
              </div>

              {node.infoAssessment && (
                <div className="text-[11px] text-slate-300 leading-snug">
                  <span className="text-cyan-300 font-medium">Info Check:</span>{' '}
                  {node.infoAssessment}
                </div>
              )}

              {!isTaggedForAnalysis ? (
                <div className="rounded border border-amber-400/35 bg-amber-500/10 p-2.5 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-amber-200 leading-snug">
                    Tag with <code className="font-mono">analysis-ready</code> once required info is verified to unlock live file analysis.
                  </span>
                  <button
                    type="button"
                    onClick={handleMarkAnalysisReady}
                    className="px-2.5 py-1 rounded border border-amber-300/50 bg-amber-500/20 hover:bg-amber-500/35 text-[11px] font-medium text-amber-100 shrink-0 cursor-pointer"
                  >
                    Mark Tagged
                  </button>
                </div>
              ) : (
                <div className="space-y-2 pt-1">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={analysisPromptInput}
                      onChange={(e) => setAnalysisPromptInput(e.target.value)}
                      placeholder="Optional analysis focus (e.g., extract metrics, schema, risks)..."
                      className="flex-1 min-w-0 rounded border border-cyan-500/30 bg-[#040d1d] px-2.5 py-1.5 text-[11px] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-300"
                    />
                    <button
                      type="button"
                      disabled={analyzingConnectedFile}
                      onClick={() => void handleOpenConnectedFileForAnalysis()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-cyan-300/60 bg-cyan-500/25 hover:bg-cyan-500/40 text-[11px] font-semibold text-white disabled:opacity-50 cursor-pointer shrink-0"
                    >
                      {analyzingConnectedFile ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <FolderSearch className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {analyzingConnectedFile
                          ? 'Analyzing Live File...'
                          : 'Open for Analysis'}
                      </span>
                    </button>
                  </div>
                </div>
              )}

              {connectedAnalysisError && (
                <div className="rounded border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200">
                  {connectedAnalysisError}
                </div>
              )}

              {connectedAnalysis && (
                <div className="rounded-lg border border-cyan-400/40 bg-[#040e1f] p-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-cyan-200">
                      {connectedAnalysis.analysisTitle}
                    </span>
                    <button
                      type="button"
                      onClick={() => setConnectedAnalysis(null)}
                      className="text-[10px] text-slate-400 hover:text-white cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-200 leading-relaxed whitespace-pre-wrap">
                    {connectedAnalysis.executiveFindings}
                  </p>
                  {connectedAnalysis.extractedKeyPoints.length > 0 && (
                    <ul className="space-y-1">
                      {connectedAnalysis.extractedKeyPoints.map((pt, idx) => (
                        <li
                          key={idx}
                          className="flex items-start gap-1.5 text-[11px] text-slate-300"
                        >
                          <CheckCircle2 className="w-3 h-3 text-cyan-300 shrink-0 mt-0.5" />
                          <span>{pt}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="flex flex-wrap gap-2 pt-1 border-t border-cyan-500/15">
                    <button
                      type="button"
                      onClick={() => {
                        const block = [
                          `### ${connectedAnalysis.analysisTitle}`,
                          connectedAnalysis.executiveFindings,
                          connectedAnalysis.extractedKeyPoints.length
                            ? connectedAnalysis.extractedKeyPoints
                                .map((p) => `- ${p}`)
                                .join('\n')
                            : '',
                          connectedAnalysis.convertedExcerpt || '',
                        ]
                          .filter(Boolean)
                          .join('\n\n');
                        setContent((prev) =>
                          prev.trim() ? `${prev.trim()}\n\n${block}` : block
                        );
                      }}
                      className="px-2.5 py-1 rounded border border-cyan-400/40 bg-cyan-500/15 hover:bg-cyan-500/25 text-[10px] font-medium text-cyan-100 cursor-pointer"
                    >
                      Append Analysis to Notes
                    </button>
                    {connectedAnalysis.recommendedTags.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          const existingLower = new Set(
                            parsedCurrentTags.map((t) => t.toLowerCase())
                          );
                          const merged = [...parsedCurrentTags];
                          for (const rt of connectedAnalysis.recommendedTags) {
                            const clean = rt.trim().toLowerCase();
                            if (clean && !existingLower.has(clean)) {
                              existingLower.add(clean);
                              merged.push(clean);
                            }
                          }
                          setTagsText(merged.join(', '));
                        }}
                        className="px-2.5 py-1 rounded border border-cyan-500/35 bg-[#071832] hover:border-cyan-400 text-[10px] text-slate-200 cursor-pointer"
                      >
                        + Add Tags ({connectedAnalysis.recommendedTags.join(', ')})
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label className="block text-[11px] font-medium text-cyan-300/90">
                Notes &amp; Memory Context
              </label>
              <button
                type="button"
                onClick={handleGenerateExecutiveSummary}
                disabled={generatingSummary}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-cyan-400/45 bg-cyan-500/15 hover:bg-cyan-500/25 text-[11px] font-medium text-cyan-100 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {generatingSummary ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <FileText className="w-3 h-3" />
                )}
                <span>
                  {generatingSummary ? 'Distilling...' : 'Generate Executive Summary'}
                </span>
              </button>
            </div>
            <textarea
              rows={5}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              className="w-full rounded-lg border border-cyan-500/30 bg-[#061327] px-3 py-2 text-xs text-slate-100 leading-relaxed focus:outline-none focus:border-cyan-300"
            />

            {execSummaryError && (
              <div className="mt-2 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
                {execSummaryError}
              </div>
            )}

            {execSummary && (
              <div className="mt-2.5 rounded-lg border border-cyan-400/40 bg-[#051226]/95 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-cyan-300">
                    Executive Summary
                    {execSummaryProvider
                      ? ` · ${execSummaryProvider.providerName} (${execSummaryProvider.modelId})`
                      : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => setExecSummary(null)}
                    className="text-[10px] text-slate-400 hover:text-slate-200 cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>

                {execSummary.executiveBrief && (
                  <p className="text-xs text-slate-100 leading-relaxed">
                    {execSummary.executiveBrief}
                  </p>
                )}

                {execSummary.keyTakeaways.length > 0 && (
                  <ul className="space-y-1">
                    {execSummary.keyTakeaways.map((point, idx) => (
                      <li
                        key={idx}
                        className="flex items-start gap-2 text-[11px] text-slate-200 leading-snug"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 text-cyan-300 shrink-0 mt-0.5" />
                        <span>{point}</span>
                      </li>
                    ))}
                  </ul>
                )}

                {execSummary.recommendedNextStep && (
                  <div className="text-[11px] text-cyan-200/90 border-t border-cyan-500/20 pt-2">
                    <strong>Next Step:</strong> {execSummary.recommendedNextStep}
                  </div>
                )}

                <div className="flex items-center gap-2 pt-1">
                  {execSummary.executiveBrief && (
                    <button
                      type="button"
                      onClick={() => setSummary(execSummary.executiveBrief)}
                      className="px-2.5 py-1 rounded border border-cyan-400/40 bg-cyan-500/15 hover:bg-cyan-500/25 text-[11px] font-medium text-cyan-100 cursor-pointer"
                    >
                      Apply to Summary
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const formatted = [
                        'Executive Summary:',
                        execSummary.executiveBrief,
                        '',
                        'Key Takeaways:',
                        ...execSummary.keyTakeaways.map((t) => `• ${t}`),
                        execSummary.recommendedNextStep
                          ? `\nNext Step: ${execSummary.recommendedNextStep}`
                          : '',
                      ]
                        .filter(Boolean)
                        .join('\n');
                      setContent((prev) =>
                        prev.trim() ? `${prev.trim()}\n\n${formatted}` : formatted
                      );
                    }}
                    className="px-2.5 py-1 rounded border border-cyan-500/35 bg-[#071832] hover:bg-cyan-500/15 text-[11px] font-medium text-slate-200 cursor-pointer"
                  >
                    Append to Notes
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Connected Nodes */}
          <div className="border-t border-cyan-500/20 pt-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-cyan-300">
                <Link2 className="w-3.5 h-3.5" />
                <span>Linked Nodes ({linkedNodes.length})</span>
              </span>
              <div className="flex items-center gap-1.5">
                {linkedNodes.length > 0 && onShiftNodeContent && (
                  <button
                    type="button"
                    onClick={() => {
                      setManualShiftOpen((prev) => {
                        const next = !prev;
                        if (next) {
                          setManualShiftTargetId((cur) => cur || linkedNodes[0]?.id || '');
                          setManualShiftExcerpt((cur) => cur || content.trim());
                          setManualShiftFeedback(null);
                        }
                        return next;
                      });
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-indigo-400/40 bg-indigo-500/15 hover:bg-indigo-500/25 text-[11px] font-medium text-indigo-100 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <ArrowRightLeft className="w-3 h-3" />
                    <span>Shift Info</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleSuggestConnections}
                  disabled={suggestingLinks}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-cyan-400/45 bg-cyan-500/15 hover:bg-cyan-500/25 text-[11px] font-medium text-cyan-100 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {suggestingLinks ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Network className="w-3 h-3" />
                  )}
                  <span>{suggestingLinks ? 'Analyzing...' : 'Suggest Connections'}</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {linkedNodes.map((ln) => (
                <div
                  key={ln.id}
                  className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-cyan-500/30 bg-[#071832] text-xs text-slate-200"
                >
                  <button
                    type="button"
                    onClick={() => onSelectNode(ln.id)}
                    className="hover:text-cyan-200 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>{ln.title}</span>
                    <ArrowUpRight className="w-3 h-3 text-cyan-300/80" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleLink(node.id, ln.id)}
                    title="Unlink"
                    className="text-slate-400 hover:text-rose-300 cursor-pointer"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>

            {manualShiftOpen && linkedNodes.length > 0 && onShiftNodeContent && (
              <div className="rounded-lg border border-indigo-400/35 bg-[#051126]/95 p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-indigo-200 inline-flex items-center gap-1.5">
                    <ArrowRightLeft className="w-3.5 h-3.5 text-indigo-300" />
                    <span>Shift Information to Linked Node</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setManualShiftOpen(false)}
                    className="text-[10px] text-slate-400 hover:text-slate-200 cursor-pointer"
                  >
                    Close
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={manualShiftTargetId}
                    onChange={(e) => setManualShiftTargetId(e.target.value)}
                    className="flex-1 min-w-[160px] rounded border border-indigo-400/35 bg-[#040d1d] px-2 py-1 text-xs text-slate-100 focus:outline-none focus:border-indigo-300"
                  >
                    {linkedNodes.map((ln) => (
                      <option key={ln.id} value={ln.id}>
                        {ln.title}
                      </option>
                    ))}
                  </select>
                  <div className="inline-flex rounded border border-indigo-400/30 bg-[#040d1d] p-0.5 text-[10px]">
                    <button
                      type="button"
                      onClick={() => setManualShiftMode('move')}
                      className={`px-2 py-0.5 rounded cursor-pointer whitespace-nowrap ${
                        manualShiftMode === 'move'
                          ? 'bg-indigo-500/30 text-white font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Move
                    </button>
                    <button
                      type="button"
                      onClick={() => setManualShiftMode('copy')}
                      className={`px-2 py-0.5 rounded cursor-pointer whitespace-nowrap ${
                        manualShiftMode === 'copy'
                          ? 'bg-indigo-500/30 text-white font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Copy
                    </button>
                  </div>
                </div>
                <textarea
                  rows={3}
                  value={manualShiftExcerpt}
                  onChange={(e) => setManualShiftExcerpt(e.target.value)}
                  placeholder="Paste or edit the exact excerpt from this node's notes to shift..."
                  className="w-full rounded border border-indigo-400/30 bg-[#040d1d] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-300"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] text-slate-400">
                    {manualShiftMode === 'move'
                      ? 'Removes matching text here and appends to target (snapshot saved).'
                      : 'Keeps notes here and appends excerpt to target.'}
                  </span>
                  <button
                    type="button"
                    disabled={!manualShiftTargetId || !manualShiftExcerpt.trim()}
                    onClick={() => {
                      const target = linkedNodes.find((n) => n.id === manualShiftTargetId);
                      if (!target) return;
                      const res = onShiftNodeContent({
                        sourceNodeId: node.id,
                        targetNodeId: target.id,
                        excerpt: manualShiftExcerpt.trim(),
                        mode: manualShiftMode,
                        draftSourceContent: content,
                      });
                      if (manualShiftMode === 'move' && res.removedFromSource) {
                        setContent(res.nextSourceContent);
                      }
                      setManualShiftFeedback(
                        manualShiftMode === 'move' && res.removedFromSource
                          ? `Moved info to "${target.title}".`
                          : `Appended info to "${target.title}".`
                      );
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-indigo-400/50 bg-indigo-500/25 hover:bg-indigo-500/40 text-[11px] font-medium text-white disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <ArrowRightLeft className="w-3 h-3" />
                    <span>{manualShiftMode === 'move' ? 'Move to Node' : 'Copy to Node'}</span>
                  </button>
                </div>
                {manualShiftFeedback && (
                  <p className="text-[11px] text-emerald-300">{manualShiftFeedback}</p>
                )}
              </div>
            )}

            <NodeRelationshipMap
              centerNode={node}
              allNodes={allNodes}
              domains={domains}
              onSelectNode={onSelectNode}
            />

            {/* AI Suggested Connections & New Nodes Results */}
            {suggestionError && (
              <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
                {suggestionError}
              </div>
            )}

            {hasSearchedSuggestions &&
              suggestions.length === 0 &&
              suggestedNewNodes.length === 0 &&
              !suggestionError && (
                <div className="rounded-lg border border-cyan-500/20 bg-[#051022] px-3 py-2 text-[11px] text-slate-400">
                  No additional connections or new node splits suggested right now.
                </div>
              )}

            {(suggestions.length > 0 || suggestedNewNodes.length > 0) && (
              <div className="rounded-lg border border-cyan-400/35 bg-[#051226]/90 p-2.5 space-y-3">
                <div className="flex items-center justify-between gap-2 text-[11px] text-cyan-300 font-medium">
                  <span>
                    AI Suggestions ({suggestions.length} existing · {suggestedNewNodes.length} new)
                    {suggestionsProvider
                      ? ` · ${suggestionsProvider.providerName} (${suggestionsProvider.modelId})`
                      : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSuggestions([]);
                      setSuggestedNewNodes([]);
                      setSuggestionsProvider(null);
                      setHasSearchedSuggestions(false);
                      setActiveShiftTargetId(null);
                    }}
                    className="text-slate-400 hover:text-slate-200 text-[10px] cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Dismiss
                  </button>
                </div>

                {suggestions.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                      Relevant Existing Nodes
                    </div>
                    <ul className="space-y-1.5">
                      {suggestions.map((sug) => {
                        const target = allNodes.find((n) => n.id === sug.targetNodeId);
                        if (!target) return null;
                        const targetDomain = domains.find((d) => d.id === target.domainId);
                        const alreadyLinked = node.links.includes(target.id);
                        const isSameDomain = target.domainId === domainId;
                        const isShiftOpen = activeShiftTargetId === target.id;
                        const feedback = shiftFeedbackMap[target.id];

                        return (
                          <li
                            key={sug.targetNodeId}
                            className="p-2 rounded-md border border-cyan-500/20 bg-[#040d1d] space-y-2"
                          >
                            <div className="flex items-start justify-between gap-2.5">
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span
                                    className="w-2 h-2 rounded-full shrink-0"
                                    style={{ backgroundColor: targetDomain?.color ?? '#38bdf8' }}
                                  />
                                  <button
                                    type="button"
                                    onClick={() => onSelectNode(target.id)}
                                    className="text-xs font-semibold text-white hover:text-cyan-200 cursor-pointer"
                                  >
                                    {target.title}
                                  </button>
                                  <span className="text-[10px] text-slate-400">
                                    {targetDomain?.name ?? target.domainId} ·{' '}
                                    {isSameDomain ? 'Same Domain' : 'Cross-Domain'} ·{' '}
                                    <span className="font-mono text-cyan-300 tabular-nums">
                                      {sug.confidence}%
                                    </span>
                                  </span>
                                </div>
                                <p className="text-[11px] text-slate-300/90 mt-1 leading-snug">
                                  {sug.reason}
                                </p>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                {onShiftNodeContent && (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenShiftForSuggestion(sug)}
                                    className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                                      isShiftOpen
                                        ? 'border-indigo-300/60 bg-indigo-500/30 text-white'
                                        : 'border-indigo-400/40 bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-100'
                                    }`}
                                  >
                                    <ArrowRightLeft className="w-3 h-3" />
                                    <span>Shift Info</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => onToggleLink(node.id, target.id)}
                                  className={`px-2.5 py-1 rounded border text-[11px] font-medium shrink-0 transition-colors cursor-pointer whitespace-nowrap ${
                                    alreadyLinked
                                      ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                                      : 'border-cyan-400/45 bg-cyan-500/15 hover:bg-cyan-500/30 text-cyan-100'
                                  }`}
                                >
                                  {alreadyLinked ? 'Linked ✓' : '+ Connect'}
                                </button>
                              </div>
                            </div>

                            {sug.shiftExcerpt && !isShiftOpen && !feedback && (
                              <div className="text-[10px] text-indigo-200/85 border-t border-indigo-400/20 pt-1.5 flex items-center justify-between gap-2">
                                <span className="truncate">
                                  Suggested excerpt to shift: &ldquo;{sug.shiftExcerpt}&rdquo;
                                </span>
                                {onShiftNodeContent && (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenShiftForSuggestion(sug)}
                                    className="text-indigo-300 hover:text-white underline cursor-pointer whitespace-nowrap shrink-0"
                                  >
                                    Review & Shift
                                  </button>
                                )}
                              </div>
                            )}

                            {isShiftOpen && onShiftNodeContent && (
                              <div className="rounded border border-indigo-400/35 bg-[#061329] p-2 space-y-2">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-[10px] font-medium text-indigo-200">
                                    Shift excerpt into &ldquo;{target.title}&rdquo;
                                  </span>
                                  <div className="inline-flex rounded border border-indigo-400/30 bg-[#040d1d] p-0.5 text-[10px]">
                                    <button
                                      type="button"
                                      onClick={() => setShiftDraftMode('move')}
                                      className={`px-2 py-0.5 rounded cursor-pointer whitespace-nowrap ${
                                        shiftDraftMode === 'move'
                                          ? 'bg-indigo-500/30 text-white font-semibold'
                                          : 'text-slate-400 hover:text-slate-200'
                                      }`}
                                    >
                                      Move
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setShiftDraftMode('copy')}
                                      className={`px-2 py-0.5 rounded cursor-pointer whitespace-nowrap ${
                                        shiftDraftMode === 'copy'
                                          ? 'bg-indigo-500/30 text-white font-semibold'
                                          : 'text-slate-400 hover:text-slate-200'
                                      }`}
                                    >
                                      Copy
                                    </button>
                                  </div>
                                </div>
                                <textarea
                                  rows={2}
                                  value={shiftDraftExcerpt}
                                  onChange={(e) => setShiftDraftExcerpt(e.target.value)}
                                  className="w-full rounded border border-indigo-400/30 bg-[#040d1d] px-2 py-1 text-[11px] text-slate-100 focus:outline-none focus:border-indigo-300"
                                />
                                <div className="flex items-center justify-end gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setActiveShiftTargetId(null)}
                                    className="text-[10px] text-slate-400 hover:text-slate-200 cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    disabled={!shiftDraftExcerpt.trim()}
                                    onClick={() =>
                                      handleConfirmShiftToExisting(target.id, target.title)
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-indigo-400/50 bg-indigo-500/25 hover:bg-indigo-500/40 text-[11px] font-medium text-white disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
                                  >
                                    <ArrowRightLeft className="w-3 h-3" />
                                    <span>
                                      {shiftDraftMode === 'move'
                                        ? 'Connect & Move Info'
                                        : 'Connect & Copy Info'}
                                    </span>
                                  </button>
                                </div>
                              </div>
                            )}

                            {feedback && (
                              <div className="flex items-center justify-between gap-2 text-[11px] text-emerald-300 border-t border-emerald-500/20 pt-1.5">
                                <span>{feedback}</span>
                                <button
                                  type="button"
                                  onClick={() => onSelectNode(target.id)}
                                  className="inline-flex items-center gap-1 text-cyan-300 hover:text-white cursor-pointer whitespace-nowrap shrink-0"
                                >
                                  <span>Open Node</span>
                                  <ArrowRight className="w-3 h-3" />
                                </button>
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                {suggestedNewNodes.length > 0 && (
                  <div className="space-y-1.5 pt-1 border-t border-cyan-500/20">
                    <div className="text-[10px] uppercase tracking-wider text-amber-300/90 font-semibold flex items-center gap-1.5">
                      <Sparkles className="w-3 h-3" />
                      <span>Suggested New Nodes to Create &amp; Shift Info</span>
                    </div>
                    <ul className="space-y-2">
                      {suggestedNewNodes.map((draft, idx) => {
                        const createdInfo = createdSuggestedMap[idx];
                        return (
                          <li
                            key={`${draft.title}-${idx}`}
                            className="p-2.5 rounded-md border border-amber-400/30 bg-[#040d1d] space-y-2"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="flex-1 min-w-[180px] space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <input
                                    type="text"
                                    value={draft.title}
                                    disabled={Boolean(createdInfo)}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setSuggestedNewNodes((prev) =>
                                        prev.map((item, i) =>
                                          i === idx ? { ...item, title: val } : item
                                        )
                                      );
                                    }}
                                    className="flex-1 min-w-[140px] rounded border border-amber-400/30 bg-[#061327] px-2 py-1 text-xs font-semibold text-white focus:outline-none focus:border-amber-300 disabled:opacity-65"
                                  />
                                  <select
                                    value={draft.domainId}
                                    disabled={Boolean(createdInfo)}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setSuggestedNewNodes((prev) =>
                                        prev.map((item, i) =>
                                          i === idx ? { ...item, domainId: val } : item
                                        )
                                      );
                                    }}
                                    className="rounded border border-amber-400/30 bg-[#061327] px-2 py-1 text-[11px] text-slate-200 focus:outline-none focus:border-amber-300 disabled:opacity-65"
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
                                <p className="text-[11px] text-slate-300/90 leading-snug">
                                  {draft.reason}
                                </p>
                                {draft.tags.length > 0 && (
                                  <div className="text-[10px] text-slate-400">
                                    Tags: {draft.tags.join(' · ')}
                                  </div>
                                )}
                              </div>
                            </div>

                            {!createdInfo && (
                              <div className="space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-[10px] text-amber-200/90 font-medium">
                                    Information to shift into this new node:
                                  </span>
                                  <div className="inline-flex rounded border border-amber-400/30 bg-[#061327] p-0.5 text-[10px]">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setSuggestedNewNodes((prev) =>
                                          prev.map((item, i) =>
                                            i === idx ? { ...item, shiftMode: 'move' } : item
                                          )
                                        )
                                      }
                                      className={`px-2 py-0.5 rounded cursor-pointer whitespace-nowrap ${
                                        draft.shiftMode === 'move'
                                          ? 'bg-amber-500/30 text-white font-semibold'
                                          : 'text-slate-400 hover:text-slate-200'
                                      }`}
                                    >
                                      Move
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setSuggestedNewNodes((prev) =>
                                          prev.map((item, i) =>
                                            i === idx ? { ...item, shiftMode: 'copy' } : item
                                          )
                                        )
                                      }
                                      className={`px-2 py-0.5 rounded cursor-pointer whitespace-nowrap ${
                                        draft.shiftMode === 'copy'
                                          ? 'bg-amber-500/30 text-white font-semibold'
                                          : 'text-slate-400 hover:text-slate-200'
                                      }`}
                                    >
                                      Copy
                                    </button>
                                  </div>
                                </div>
                                <textarea
                                  rows={2}
                                  value={draft.shiftExcerpt}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setSuggestedNewNodes((prev) =>
                                      prev.map((item, i) =>
                                        i === idx ? { ...item, shiftExcerpt: val } : item
                                      )
                                    );
                                  }}
                                  placeholder="Optional excerpt from current node notes to move or copy into the new node..."
                                  className="w-full rounded border border-amber-400/25 bg-[#061327] px-2 py-1 text-[11px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-300"
                                />
                              </div>
                            )}

                            <div className="flex flex-wrap items-center justify-end gap-2">
                              {createdInfo ? (
                                <div className="w-full flex items-center justify-between gap-2 text-[11px] text-emerald-300">
                                  <span>{createdInfo.feedback}</span>
                                  <button
                                    type="button"
                                    onClick={() => onSelectNode(createdInfo.nodeId)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-emerald-400/45 bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-100 font-medium cursor-pointer whitespace-nowrap shrink-0"
                                  >
                                    <span>Open New Node</span>
                                    <ArrowRight className="w-3 h-3" />
                                  </button>
                                </div>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    disabled={!draft.title.trim() || !onCreateSuggestedNode}
                                    onClick={() =>
                                      handleConfirmCreateSuggestedNode(idx, draft, false)
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-cyan-400/40 bg-cyan-500/15 hover:bg-cyan-500/25 text-[11px] font-medium text-cyan-100 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
                                  >
                                    <Plus className="w-3 h-3" />
                                    <span>Create &amp; Link</span>
                                  </button>
                                  {draft.shiftExcerpt.trim().length > 0 && (
                                    <button
                                      type="button"
                                      disabled={!draft.title.trim() || !onCreateSuggestedNode}
                                      onClick={() =>
                                        handleConfirmCreateSuggestedNode(idx, draft, true)
                                      }
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-amber-400/55 bg-amber-500/25 hover:bg-amber-500/40 text-[11px] font-semibold text-white disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
                                    >
                                      <ArrowRightLeft className="w-3 h-3" />
                                      <span>
                                        {draft.shiftMode === 'move'
                                          ? 'Create & Move Info'
                                          : 'Create & Copy Info'}
                                      </span>
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </div>
            )}

            <div className="pt-1">
              <input
                type="text"
                value={linkSearch}
                onChange={(e) => setLinkSearch(e.target.value)}
                placeholder="Search node to link..."
                className="w-full rounded-md border border-cyan-500/25 bg-[#051022] px-2.5 py-1.5 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
              />
              {linkSearch.trim().length > 0 && candidateNodes.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {candidateNodes.map((cand) => (
                    <button
                      key={cand.id}
                      type="button"
                      onClick={() => {
                        onToggleLink(node.id, cand.id);
                        setLinkSearch('');
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-cyan-400/35 bg-cyan-500/10 hover:bg-cyan-500/25 text-xs text-cyan-100 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      <span>{cand.title}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="mt-auto pt-4 border-t border-cyan-500/20 flex items-center justify-between gap-3">
            {node.kind !== 'core' ? (
              <button
                type="button"
                onClick={handleDelete}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 text-xs font-medium text-rose-200 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </button>
            ) : (
              <span className="text-[11px] text-slate-500">Core structural node</span>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-2 rounded-lg border border-slate-700 text-xs text-slate-300 hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-cyan-300/60 bg-cyan-500/25 hover:bg-cyan-500/40 text-xs font-semibold text-white cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save Changes</span>
              </button>
            </div>
          </div>
        </form>
        )}
      </div>
    </div>
  );
};
