import {KnowledgeChat} from './KnowledgeChat';
import { HERMES_CONSENT_MESSAGE } from '../utils/hermesConsent';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  CheckCircle2,
  ChevronDown,
  Copy,
  Cpu,
  ExternalLink,
  FileText,
  Globe,
  GitCompare,
  HardDrive,
  Loader2,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Terminal,
  Trash2,
  Video,
  Wrench,
  X,
} from 'lucide-react';
import type {
  BackendProviderId,
  ProviderModelOption,
  ProviderStatusItem,
  RetrievedPassageItem,
  UsageSummaryInfo,
} from '../types/brain';
import { apiFetch } from '../utils/securityClient';

interface ChatMessageEntry {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  providerId?: BackendProviderId;
  modelId?: string;
  citations?: RetrievedPassageItem[];
  createdAt: string;
}

interface CloudConfirmationPreview {
  providerId: BackendProviderId;
  providerName: string;
  modelId: string;
  destination: string;
  locality: 'local' | 'remote';
  question: string;
  excerpts: RetrievedPassageItem[];
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
}

interface AskChatViewProps {
  initialDraft?: string;
  controlledProviderId?: BackendProviderId;
  controlledModelId?: string;
  controlledCustomBaseUrl?: string;
  onSelectBackendEngine?: (
    providerId: BackendProviderId,
    modelId: string,
    customBaseUrl?: string
  ) => void;
  onVaultChanged?: () => void;
  onOpenVaultNote?: (relativePath: string) => void;
  onActiveProviderLabel?: (label: string) => void;
  onOpenLiveTroubleshoot?: () => void;
  onOpenPreviewChanges?: () => void;
}

function renderSnippetText(text: string): React.ReactNode {
  const parts = text.split(/(\[\[.*?\]\])/g);
  return parts.map((part, idx) => {
    if (part.startsWith('[[') && part.endsWith(']]')) {
      return (
        <mark key={idx} className="bg-cyan-400/25 text-cyan-100 px-0.5 rounded">
          {part.slice(2, -2)}
        </mark>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function renderMessageWithCitations(
  content: string,
  citations: RetrievedPassageItem[],
  onSelectCitation: (cite: RetrievedPassageItem) => void
): React.ReactNode {
  const segments = content.split(/(\[\d+\])/g);
  return segments.map((seg, idx) => {
    const match = seg.match(/^\[(\d+)\]$/);
    if (match) {
      const cid = Number(match[1]);
      const found = citations.find((c) => c.citationId === cid);
      if (found) {
        return (
          <button
            key={idx}
            type="button"
            onClick={() => onSelectCitation(found)}
            title={`Open evidence [${cid}]: ${found.title}`}
            className="inline-flex items-center px-1.5 py-0.5 mx-0.5 text-[10px] font-mono font-semibold rounded bg-cyan-500/20 border border-cyan-400/50 text-cyan-200 hover:bg-cyan-400/35 hover:text-white cursor-pointer align-baseline"
          >
            [{cid}]
          </button>
        );
      }
    }
    return <React.Fragment key={idx}>{seg}</React.Fragment>;
  });
}

export const AskChatView: React.FC<AskChatViewProps> = ({
  initialDraft = '',
  controlledProviderId,
  controlledModelId,
  controlledCustomBaseUrl,
  onSelectBackendEngine,
  onVaultChanged,
  onOpenVaultNote,
  onActiveProviderLabel,
  onOpenLiveTroubleshoot,
  onOpenPreviewChanges,
}) => {
  const [providers, setProviders] = useState<ProviderStatusItem[]>([]);
  const [selectedProviderId, setSelectedProviderId] = useState<BackendProviderId>(
    controlledProviderId ?? 'ollama'
  );
  const [selectedModelId, setSelectedModelId] = useState<string>(
    controlledModelId ?? 'qwen3:4b'
  );
  const [manualModelInput, setManualModelInput] = useState<string>('');
  const [customBaseUrl, setCustomBaseUrl] = useState<string>(
    controlledCustomBaseUrl || 'http://127.0.0.1:1234/v1'
  );
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [modelSearch, setModelSearch] = useState('');
  const [knowledge,setKnowledge]=useState(false);
  const [isAskMyNotes, setIsAskMyNotes] = useState(true);
  const isHermes = selectedProviderId === 'hermes';
  useEffect(() => {
    if (isHermes) setIsAskMyNotes(false);
  }, [isHermes]);

  const [messages, setMessages] = useState<ChatMessageEntry[]>([]);
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const [draft, setDraft] = useState(initialDraft);
  const [sending, setSending] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [copiedNotice, setCopiedNotice] = useState<string | null>(null);
  const [savedNoteNotice, setSavedNoteNotice] = useState<string | null>(null);

  const [usage, setUsage] = useState<UsageSummaryInfo | null>(null);
  const [retryCountdown, setRetryCountdown] = useState<number>(0);

  const [activeEvidence, setActiveEvidence] = useState<RetrievedPassageItem | null>(null);
  const [cloudPreview, setCloudPreview] = useState<CloudConfirmationPreview | null>(null);
  const [excludedCitationIds, setExcludedCitationIds] = useState<number[]>([]);

  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (initialDraft) {
      setDraft(initialDraft);
    }
  }, [initialDraft]);

  useEffect(() => {
    if (controlledProviderId && controlledProviderId !== selectedProviderId) {
      setSelectedProviderId(controlledProviderId);
    }
  }, [controlledProviderId, selectedProviderId]);

  useEffect(() => {
    if (controlledModelId && controlledModelId !== selectedModelId) {
      setSelectedModelId(controlledModelId);
    }
  }, [controlledModelId, selectedModelId]);

  useEffect(() => {
    if (controlledCustomBaseUrl && controlledCustomBaseUrl !== customBaseUrl) {
      setCustomBaseUrl(controlledCustomBaseUrl);
    }
  }, [controlledCustomBaseUrl, customBaseUrl]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    if (retryCountdown <= 0) return;
    const id = setInterval(() => {
      setRetryCountdown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(id);
  }, [retryCountdown]);

  const [rescanningLocal, setRescanningLocal] = useState(false);

  const loadProviders = useCallback(async () => {
    try {
      const res = await apiFetch('/api/providers/status');
      if (!res.ok) return;
      const data = (await res.json()) as {
        providers: ProviderStatusItem[];
        customConfig?: { baseUrl: string; modelId: string };
      };
      setProviders(data.providers);
      if (data.customConfig?.baseUrl) {
        setCustomBaseUrl((prev) => (prev ? prev : data.customConfig!.baseUrl));
      }

      // Prefer reachable local Ollama or configured provider without silently switching if user picked one
      setSelectedModelId((currentModel) => {
        const currentProv = data.providers.find((p) => p.id === selectedProviderId);
        if (currentProv && currentProv.models.some((m) => m.id === currentModel)) {
          return currentModel;
        }
        return currentProv?.models[0]?.id || currentModel;
      });
    } catch {
      // Ignore offline probe error
    }
  }, [selectedProviderId]);

  const handleRescanLocal = useCallback(async () => {
    if (rescanningLocal) return;
    setRescanningLocal(true);
    try {
      const res = await apiFetch('/api/providers/rescan-local', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        providers: ProviderStatusItem[];
      };
      setProviders(data.providers);
    } catch {
      // Ignore offline probe error
    } finally {
      setRescanningLocal(false);
    }
  }, [rescanningLocal]);

  const loadUsage = useCallback(async (pid: BackendProviderId, mid: string) => {
    try {
      const res = await apiFetch(
        `/api/providers/usage?providerId=${encodeURIComponent(pid)}&modelId=${encodeURIComponent(mid)}`
      );
      if (!res.ok) return;
      const data = (await res.json()) as UsageSummaryInfo;
      setUsage(data);
      if (data.retryAfterSec && data.retryAfterSec > 0) {
        setRetryCountdown(data.retryAfterSec);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadProviders();
  }, [loadProviders]);

  useEffect(() => {
    void loadUsage(selectedProviderId, selectedModelId);
    const prov = providers.find((p) => p.id === selectedProviderId);
    if (prov && onActiveProviderLabel) {
      onActiveProviderLabel(`${prov.name} · ${selectedModelId}`);
    }
  }, [selectedProviderId, selectedModelId, providers, loadUsage, onActiveProviderLabel]);

  const activeProvider = useMemo(
    () => providers.find((p) => p.id === selectedProviderId) ?? null,
    [providers, selectedProviderId]
  );

  const groupedModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    return providers
      .map((p) => ({
        provider: p,
        models: p.models.filter(
          (m) =>
            !q ||
            m.id.toLowerCase().includes(q) ||
            m.label.toLowerCase().includes(q) ||
            (m.runtimeName && m.runtimeName.toLowerCase().includes(q)) ||
            (m.notes && m.notes.toLowerCase().includes(q)) ||
            p.name.toLowerCase().includes(q)
        ),
      }))
      .filter((group) => group.models.length > 0 || !q);
  }, [providers, modelSearch]);

  const handleSelectModel = (model: ProviderModelOption) => {
    const nextUrl = model.providerId === 'custom' ? model.baseUrl || customBaseUrl : undefined;
    if (model.providerId === 'custom' && model.baseUrl) {
      setCustomBaseUrl(model.baseUrl);
    }
    setSelectedProviderId(model.providerId);
    setSelectedModelId(model.id);
    setDropdownOpen(false);
    setErrorBanner(null);
    onSelectBackendEngine?.(model.providerId, model.id, nextUrl);
  };

  const handleSaveCustomEndpoint = async () => {
    setErrorBanner(null);
    try {
      const nextModel = (manualModelInput.trim() || selectedModelId).trim();
      const nextUrl = customBaseUrl.trim();
      const res = await apiFetch('/api/providers/custom-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: nextUrl,
          modelId: nextModel,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorBanner(data.error || 'Failed to save custom endpoint.');
        return;
      }
      if (manualModelInput.trim()) {
        setSelectedModelId(manualModelInput.trim());
      }
      onSelectBackendEngine?.('custom', nextModel, nextUrl);
      await loadProviders();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to save custom endpoint.');
    }
  };

  const handleSend = async (confirmCloudSend = false, overrideExcludedIds?: number[]) => {
    const question = draft.trim();
    if (!question || sending) return;
    if (isHermes) {
      if (isAskMyNotes) {
        setErrorBanner('Select Direct Chat to use Hermes Agent.');
        return;
      }
      if (!window.confirm(HERMES_CONSENT_MESSAGE)) return;
    }

    setSending(true);
    setErrorBanner(null);
    setSavedNoteNotice(null);

    const historyPayload = (isHermes ? [] : messages.slice(-8)).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    try {
      const res = await apiFetch('/api/chat/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          providerId: selectedProviderId,
          modelId: selectedModelId,
          question,
          isAskMyNotes,
          excludedCitationIds: overrideExcludedIds ?? excludedCitationIds,
          history: historyPayload,
          customBaseUrl: selectedProviderId === 'custom' ? customBaseUrl : undefined,
          confirmCloudSend,
          confirmAgentSend: isHermes,
        }),
      });

      const data = await res.json();

      if (res.status === 409 && data.requiresCloudConfirmation && data.preview) {
        setCloudPreview(data.preview as CloudConfirmationPreview);
        setExcludedCitationIds([]);
        setSending(false);
        return;
      }

      if (!res.ok) {
        if (typeof data.retryAfterSec === 'number' && data.retryAfterSec > 0) {
          setRetryCountdown(data.retryAfterSec);
        }
        setErrorBanner(
          data.error || `Request failed (${res.status}). Your draft has been preserved below.`
        );
        setSending(false);
        return;
      }

      setCloudPreview(null);
      setSessionId(data.sessionId);

      const userEntry: ChatMessageEntry = {
        id: `u-${Date.now()}`,
        role: 'user',
        content: question,
        createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };

      const cites = Array.isArray(data.citations)
        ? (data.citations as RetrievedPassageItem[])
        : [];

      const assistantEntry: ChatMessageEntry = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: String(data.answer || ''),
        providerId: selectedProviderId,
        modelId: selectedModelId,
        citations: cites,
        createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };

      setMessages((prev) => [...prev, userEntry, assistantEntry]);
      setDraft('');
      setExcludedCitationIds([]);
      if (cites.length > 0) {
        setActiveEvidence(cites[0]);
      }
      if (data.usageSummary) {
        setUsage(data.usageSummary as UsageSummaryInfo);
      } else {
        void loadUsage(selectedProviderId, selectedModelId);
      }
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? `${err.message}. Your draft was kept safely.`
          : 'Unable to reach Second Brain backend. Your draft was kept.'
      );
    } finally {
      setSending(false);
    }
  };

  const handleCopyPromptForExternalWebAi = async () => {
    const question = draft.trim();
    if (!question) {
      setErrorBanner('Type your question first before copying a prompt + excerpts.');
      return;
    }
    try {
      const res = await apiFetch('/api/chat/retrieve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question }),
      });
      const data = await res.json();
      const passages: RetrievedPassageItem[] = data.passages ?? [];
      const formatted = [
        `Question: ${question}`,
        '',
        'Instructions: Distinguish documented facts from inferences and point out conflicting notes. Cite [1], [2], etc.',
        '',
        'Selected Local Excerpts:',
        ...passages.map(
          (p) =>
            `[${p.citationId}] ${p.title} (${p.relativePath}${p.timestampLabel ? ` @ ${p.timestampLabel}` : ''}):\n${p.snippet}`
        ),
      ].join('\n\n');
      await navigator.clipboard.writeText(formatted);
      setCopiedNotice(`Copied question + ${passages.length} local excerpts for manual web AI paste.`);
      setTimeout(() => setCopiedNotice(null), 4000);
    } catch {
      setErrorBanner('Clipboard permission unavailable in this browser window.');
    }
  };

  const handleSaveAnswerAsNote = async (assistantMsg: ChatMessageEntry, msgIdx: number) => {
    const prevUser = [...messages]
      .slice(0, msgIdx)
      .reverse()
      .find((m) => m.role === 'user');

    try {
      const res = await apiFetch('/api/chat/save-note', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: `Answer - ${(prevUser?.content || 'Research').slice(0, 46)}`,
          question: prevUser?.content || '',
          answer: assistantMsg.content,
          citations: assistantMsg.citations ?? [],
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorBanner(data.error || 'Unable to save answer to vault.');
        return;
      }
      setSavedNoteNotice(`Saved Markdown note to ${data.saved.relativePath}`);
      onVaultChanged?.();
    } catch {
      setErrorBanner('Failed to save answer as Markdown note.');
    }
  };

  if(knowledge)return <KnowledgeChat close={()=>setKnowledge(false)} />;
  const requestRatioKnown =
    usage?.providerReportedLimitRequests !== null &&
    usage?.providerReportedLimitRequests !== undefined &&
    usage.providerReportedLimitRequests > 0 &&
    usage.providerReportedRemainingRequests !== null &&
    usage.providerReportedRemainingRequests !== undefined;

  const tokenRatioKnown =
    usage?.providerReportedLimitTokens !== null &&
    usage?.providerReportedLimitTokens !== undefined &&
    usage.providerReportedLimitTokens > 0 &&
    usage.providerReportedRemainingTokens !== null &&
    usage.providerReportedRemainingTokens !== undefined;

  return (
    <div className="h-full flex flex-col xl:flex-row overflow-hidden bg-[#040c1a]/60">
      {/* Left / Main Chat + Grounded Q&A Column */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden border-b xl:border-b-0 xl:border-r border-cyan-500/20">
        {/* Top Provider/Model Selector & Mode Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-cyan-500/20 bg-[#051022]/90">
          <div className="flex items-center gap-2 flex-wrap">
            {/* Searchable Grouped Provider & Model Dropdown */}
            <div ref={dropdownRef} className="relative">
              <button
                type="button"
                onClick={() => setDropdownOpen((v) => !v)}
                className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-cyan-400/45 bg-[#061428] hover:border-cyan-300 text-xs text-white cursor-pointer"
              >
                {activeProvider?.locality === 'local' ? (
                  <HardDrive className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                ) : (
                  <Globe className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                )}
                <span className="font-semibold">{activeProvider?.name || selectedProviderId}</span>
                <span className="text-slate-400">·</span>
                <span className="font-mono text-cyan-200">{selectedModelId}</span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                    activeProvider?.locality === 'local'
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35'
                      : 'bg-amber-500/15 text-amber-200 border border-amber-500/35'
                  }`}
                >
                  {activeProvider?.locality === 'local' ? 'LOCAL' : 'REMOTE'}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              </button>

              {dropdownOpen && (
                <div className="absolute left-0 top-10 z-50 w-80 sm:w-96 max-h-96 flex flex-col rounded-lg border border-cyan-400/50 bg-[#040d1d] shadow-[0_16px_44px_rgba(0,0,0,0.9)] overflow-hidden">
                  <div className="p-2 border-b border-cyan-500/20 flex items-center gap-2 bg-[#061224]">
                    <Search className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                    <input
                      type="text"
                      value={modelSearch}
                      onChange={(e) => setModelSearch(e.target.value)}
                      placeholder="Filter providers or local models..."
                      className="w-full bg-transparent text-xs text-white placeholder-slate-400 focus:outline-none"
                      autoFocus
                    />
                    <button
                      type="button"
                      onClick={() => void handleRescanLocal()}
                      disabled={rescanningLocal}
                      title="Rescan machine for installed & running local models"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-cyan-500/35 bg-[#040c1a] hover:border-cyan-300 text-[10px] font-medium text-cyan-200 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${rescanningLocal ? 'animate-spin' : ''}`} />
                      <span>{rescanningLocal ? 'Scanning...' : 'Rescan'}</span>
                    </button>
                  </div>
                  <div className="overflow-y-auto p-1.5 space-y-2">
                    {groupedModels.map(({ provider, models }) => (
                      <div key={provider.id} className="space-y-1">
                        <div className="px-2 py-1 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400 bg-[#07152b]/70 rounded">
                          <span className="flex items-center gap-1.5">
                            {provider.locality === 'local' ? (
                              <HardDrive className="w-3 h-3 text-emerald-300" />
                            ) : (
                              <Globe className="w-3 h-3 text-amber-300" />
                            )}
                            {provider.id === 'custom'
                              ? 'Local Runtimes & Disk Models'
                              : provider.name}
                          </span>
                          <span className="font-mono text-[9px]">
                            {provider.verified
                              ? 'Verified'
                              : provider.credentialsConfigured
                                ? 'Configured'
                                : 'No Env Key'}
                          </span>
                        </div>
                        {models.map((m) => {
                          const isSelected =
                            m.providerId === selectedProviderId &&
                            m.id === selectedModelId &&
                            (!m.baseUrl || m.providerId !== 'custom' || !customBaseUrl || m.baseUrl === customBaseUrl);
                          const statusLabel =
                            m.notes || (m.installedOnDisk ? 'Disk' : m.detected ? 'Detected' : 'Manual');
                          return (
                            <button
                              key={`${m.providerId}-${m.baseUrl || 'default'}-${m.id}`}
                              type="button"
                              onClick={() => handleSelectModel(m)}
                              className={`w-full text-left px-2.5 py-1.5 rounded text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                                isSelected
                                  ? 'bg-cyan-500/20 text-white border border-cyan-400/45'
                                  : 'text-slate-200 hover:bg-cyan-500/10'
                              }`}
                            >
                              <span className="truncate font-mono">{m.label}</span>
                              <span
                                className={`text-[10px] font-mono shrink-0 ${
                                  m.installedOnDisk
                                    ? 'text-amber-300/90'
                                    : m.detected
                                      ? 'text-emerald-300/90'
                                      : 'text-slate-400'
                                }`}
                              >
                                {statusLabel}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Grounded Ask My Notes Toggle */}
            <button type="button" disabled={sending} className="rounded-lg border border-cyan-400/40 bg-cyan-500/10 text-cyan-100 text-xs font-semibold px-3 py-2 disabled:opacity-40" onClick={()=>setKnowledge(true)}>Knowledge Chat</button>
            <div className="flex items-center p-0.5 rounded-lg border border-cyan-500/30 bg-[#040c1a]">
              <button
                type="button"
                disabled={isHermes}
                onClick={() => setIsAskMyNotes(true)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                  isAskMyNotes
                    ? 'bg-cyan-500/25 text-white border border-cyan-400/50'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                Ask My Notes (Cited)
              </button>
              <button
                type="button"
                onClick={() => setIsAskMyNotes(false)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                  !isAskMyNotes
                    ? 'bg-cyan-500/25 text-white border border-cyan-400/50'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                Direct Chat
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {onOpenPreviewChanges && (
              <button
                type="button"
                onClick={onOpenPreviewChanges}
                title="Review staged program changes before approving edits"
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-amber-400/40 bg-amber-500/10 hover:border-amber-300 text-[11px] text-amber-200 cursor-pointer whitespace-nowrap"
              >
                <GitCompare className="w-3.5 h-3.5" />
                <span>Preview Changes</span>
              </button>
            )}
            {onOpenLiveTroubleshoot && (
              <button
                type="button"
                onClick={onOpenLiveTroubleshoot}
                title="Inspect program source and propose approval-gated live fixes with selected AI"
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-amber-400/40 bg-amber-500/10 hover:border-amber-300 text-[11px] text-amber-200 cursor-pointer"
              >
                <Wrench className="w-3.5 h-3.5" />
                <span>Live Troubleshoot</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleCopyPromptForExternalWebAi}
              title="Copy prompt + local retrieved excerpts for pasting into external web chats"
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-cyan-500/30 bg-[#061326] text-[11px] text-cyan-200 hover:border-cyan-400 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Copy for Web AI</span>
            </button>
            <button
              type="button"
              onClick={() => void loadProviders()}
              title="Re-probe local Ollama and configured provider connections"
              className="p-1.5 rounded-lg border border-cyan-500/30 bg-[#061326] text-cyan-300 hover:text-white cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Ollama Setup / Recovery Guidance or Custom Endpoint Config */}
        {activeProvider && !activeProvider.reachable && selectedProviderId === 'ollama' && (
          <div className="mx-4 mt-3 p-3 rounded-lg border border-amber-400/35 bg-amber-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <div className="space-y-0.5">
              <div className="font-semibold text-amber-200 flex items-center gap-1.5">
                <Terminal className="w-3.5 h-3.5" />
                <span>{activeProvider.statusMessage}</span>
              </div>
              <p className="text-slate-300">
                {activeProvider.actionHint ||
                  'Run `ollama serve` then `ollama pull qwen3:4b` on your Windows PC. Capture, filing, and FTS5 search stay usable offline.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadProviders()}
              className="px-2.5 py-1 rounded border border-amber-400/40 bg-amber-500/20 text-amber-100 text-[11px] font-medium shrink-0 cursor-pointer"
            >
              Retry Ollama
            </button>
          </div>
        )}

        {activeProvider &&
          activeProvider.locality === 'remote' &&
          !activeProvider.credentialsConfigured && (
            <div className="mx-4 mt-3 p-3 rounded-lg border border-cyan-400/35 bg-cyan-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div className="space-y-0.5">
                <div className="font-semibold text-cyan-200 flex items-center gap-1.5">
                  <Terminal className="w-3.5 h-3.5" />
                  <span>No API key configured for {activeProvider.name}</span>
                </div>
                <p className="text-slate-300">
                  On your Windows PC, run <code>configure-keys.bat</code> (or{' '}
                  <code>.\configure-keys.ps1</code> / <code>npm run keys</code>) while the app stays
                  running, then click <strong>Re-probe</strong>. Keys stay strictly in local{' '}
                  <code>.env</code> and never enter browser code.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadProviders()}
                className="px-2.5 py-1 rounded border border-cyan-400/45 bg-cyan-500/20 text-white text-[11px] font-medium shrink-0 cursor-pointer"
              >
                Re-probe Keys
              </button>
            </div>
          )}

        {isHermes && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            Hermes can execute tools. Direct Chat only; each message requires confirmation.
            Verify the upstream model and cloud fallback settings in Hermes. Vault excerpts and prior messages are not sent.
          </div>
        )}
        {selectedProviderId === 'custom' && (
          <div className="mx-4 mt-3 p-2.5 rounded-lg border border-cyan-500/30 bg-[#061326] flex flex-wrap items-center gap-2 text-xs">
            <input
              type="text"
              value={customBaseUrl}
              onChange={(e) => setCustomBaseUrl(e.target.value)}
              placeholder="Base URL (e.g. http://127.0.0.1:1234/v1)"
              className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded border border-cyan-500/30 bg-[#030916] text-slate-100 font-mono text-xs"
            />
            <input
              type="text"
              value={manualModelInput}
              onChange={(e) => setManualModelInput(e.target.value)}
              placeholder={`Manual Model ID (current: ${selectedModelId})`}
              className="w-52 px-2.5 py-1.5 rounded border border-cyan-500/30 bg-[#030916] text-slate-100 font-mono text-xs"
            />
            <button
              type="button"
              onClick={() => void handleSaveCustomEndpoint()}
              className="px-3 py-1.5 rounded border border-cyan-400/50 bg-cyan-500/20 text-white text-xs font-medium cursor-pointer"
            >
              Apply Endpoint
            </button>
          </div>
        )}

        {/* Messages + Side Evidence Split */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center max-w-lg mx-auto space-y-3 py-8">
                <Sparkles className="w-8 h-8 text-cyan-300/80" />
                <h3 className="text-base font-semibold text-white">
                  Ask Your Notes with Grounded Citations
                </h3>
                <p className="text-xs text-slate-300 leading-relaxed">
                  Local SQLite FTS5 retrieves relevant passages from your Markdown notes, web cards,
                  and YouTube transcripts/comments first. Answers distinguish{' '}
                  <strong className="text-cyan-200">Documented Fact</strong>,{' '}
                  <strong className="text-amber-200">Inference</strong>, and{' '}
                  <strong className="text-rose-200">Conflicting Sources</strong>.
                </p>
                <div className="flex flex-wrap justify-center gap-2 pt-1">
                  {[
                    'What did I decide about GameMind agent memory and when?',
                    'How does Blender OptiX tiling work in my notes?',
                    'What did the Boss Phase Design video say around 02:15 and what did viewers note?',
                  ].map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => setDraft(q)}
                      className="px-3 py-1.5 rounded-lg border border-cyan-500/30 bg-[#061428] hover:border-cyan-400 text-[11px] text-cyan-100 text-left cursor-pointer"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg, idx) => (
                <div
                  key={msg.id}
                  className={`rounded-lg p-3.5 border ${
                    msg.role === 'user'
                      ? 'border-cyan-500/35 bg-cyan-500/10 ml-6'
                      : 'border-cyan-500/20 bg-[#061326]/95 mr-4'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-400 mb-1.5">
                    <span>
                      {msg.role === 'user'
                        ? 'YOU'
                        : `${msg.providerId?.toUpperCase() || 'AI'} · ${msg.modelId || ''}`}
                    </span>
                    <div className="flex items-center gap-2">
                      {msg.role === 'assistant' && (
                        <button
                          type="button"
                          onClick={() => void handleSaveAnswerAsNote(msg, idx)}
                          className="flex items-center gap-1 px-2 py-0.5 rounded border border-emerald-400/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
                        >
                          <BookmarkPlus className="w-3 h-3" />
                          <span>Save answer as note</span>
                        </button>
                      )}
                      <span>{msg.createdAt}</span>
                    </div>
                  </div>
                  <div className="text-xs sm:text-sm text-slate-100 whitespace-pre-wrap leading-relaxed">
                    {msg.role === 'assistant' && msg.citations?.length
                      ? renderMessageWithCitations(msg.content, msg.citations, setActiveEvidence)
                      : msg.content}
                  </div>
                  {msg.citations && msg.citations.length > 0 && (
                    <div className="mt-2.5 pt-2 border-t border-cyan-500/15 flex flex-wrap gap-1.5">
                      {msg.citations.map((c) => (
                        <button
                          key={`${msg.id}-c-${c.citationId}`}
                          type="button"
                          onClick={() => setActiveEvidence(c)}
                          className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] border cursor-pointer transition-colors ${
                            activeEvidence?.docId === c.docId && activeEvidence?.citationId === c.citationId
                              ? 'border-cyan-300 bg-cyan-500/25 text-white'
                              : 'border-cyan-500/25 bg-[#040c1a] text-cyan-200 hover:border-cyan-400'
                          }`}
                        >
                          <span className="font-mono font-semibold">[{c.citationId}]</span>
                          <span className="truncate max-w-[180px]">{c.title}</span>
                          {c.timestampLabel && (
                            <span className="font-mono text-[10px] text-amber-200">
                              {c.timestampLabel}
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          {/* Side-by-Side Evidence Reader */}
          {activeEvidence && (
            <aside className="w-full lg:w-72 xl:w-80 border-t lg:border-t-0 lg:border-l border-cyan-500/20 bg-[#051022]/95 p-3.5 overflow-y-auto shrink-0 space-y-2.5">
              <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2">
                <span className="text-[11px] font-bold tracking-wider text-cyan-300 uppercase">
                  Evidence [{activeEvidence.citationId}]
                </span>
                <button
                  type="button"
                  onClick={() => setActiveEvidence(null)}
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="space-y-1">
                <div className="text-sm font-semibold text-white">{activeEvidence.title}</div>
                <div className="text-[11px] font-mono text-slate-400 break-all">
                  {activeEvidence.relativePath}
                </div>
                {activeEvidence.heading && (
                  <div className="text-[11px] text-cyan-200">
                    Section: {activeEvidence.heading}
                  </div>
                )}
              </div>
              <div className="p-2.5 rounded-lg border border-cyan-500/25 bg-[#030916] text-xs text-slate-200 leading-relaxed whitespace-pre-wrap">
                {renderSnippetText(activeEvidence.snippet)}
              </div>
              <div className="flex flex-col gap-1.5 pt-1">
                {onOpenVaultNote && activeEvidence.relativePath.endsWith('.md') && (
                  <button
                    type="button"
                    onClick={() => onOpenVaultNote(activeEvidence.relativePath)}
                    className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-cyan-400/50 bg-cyan-500/15 text-xs text-white hover:bg-cyan-500/25 cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Open Note at Passage</span>
                  </button>
                )}
                {activeEvidence.sourceUrl && (
                  <a
                    href={activeEvidence.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-amber-400/40 bg-amber-500/10 text-xs text-amber-200 hover:bg-amber-500/20"
                  >
                    {activeEvidence.sourceKind === 'youtube' ? (
                      <Video className="w-3.5 h-3.5" />
                    ) : (
                      <ExternalLink className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {activeEvidence.timestampLabel
                        ? `Open Video at ${activeEvidence.timestampLabel}`
                        : 'Open Source URL'}
                    </span>
                  </a>
                )}
              </div>
            </aside>
          )}
        </div>

        {/* Notices & Preserved Draft Input */}
        <div className="p-3 border-t border-cyan-500/20 bg-[#051022]/90 space-y-2">
          {errorBanner && (
            <div className="p-2.5 rounded-lg border border-rose-400/40 bg-rose-500/10 text-xs text-rose-200 flex items-start justify-between gap-2">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-300" />
                <span>{errorBanner}</span>
              </div>
              <button
                type="button"
                onClick={() => setErrorBanner(null)}
                className="text-rose-200 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          {copiedNotice && (
            <div className="p-2 rounded border border-cyan-400/40 bg-cyan-500/10 text-xs text-cyan-200">
              {copiedNotice}
            </div>
          )}
          {savedNoteNotice && (
            <div className="p-2 rounded border border-emerald-400/40 bg-emerald-500/10 text-xs text-emerald-200 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{savedNoteNotice}</span>
            </div>
          )}

          <div className="flex items-end gap-2">
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend(false);
                }
              }}
              rows={2}
              placeholder={
                isAskMyNotes
                  ? 'Ask a question grounded in your vault notes, web cards, and YouTube research... (Enter sends, Shift+Enter newline)'
                  : 'Chat directly with selected model... (Enter sends, Shift+Enter newline)'
              }
              className="flex-1 px-3 py-2 rounded-lg border border-cyan-500/35 bg-[#030916] text-xs sm:text-sm text-white placeholder-slate-400 focus:outline-none focus:border-cyan-300 resize-none"
            />
            <button
              type="button"
              disabled={sending || !draft.trim()}
              onClick={() => void handleSend(false)}
              className="px-4 py-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-[#031020] font-semibold text-xs flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              <span>Ask</span>
            </button>
          </div>
        </div>
      </div>

      {/* Right Compact Visual Usage & Reset Panel */}
      <aside className="w-full xl:w-80 bg-[#050f20]/95 p-4 overflow-y-auto shrink-0 space-y-3.5">
        <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2">
          <div>
            <h3 className="text-xs font-bold tracking-[0.14em] text-white uppercase">
              Usage &amp; Reset Panel
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              {activeProvider?.name || selectedProviderId} · {selectedModelId}
            </p>
          </div>
          <Cpu className="w-4 h-4 text-cyan-300" />
        </div>

        {/* Locality & Credential Tier */}
        <div className="p-2.5 rounded-lg border border-cyan-500/25 bg-[#040b18] space-y-1 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-slate-400">Execution</span>
            <span className="font-mono text-white">
              {activeProvider?.locality === 'local' ? 'Local PC (Loopback)' : 'Remote Cloud API'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-400">Tier / Key</span>
            <span className="text-slate-200 text-right">
              {activeProvider?.billingTierLabel || 'Local'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-400">Limit Scope</span>
            <span className="font-mono text-cyan-200">
              {usage?.limitScope || (activeProvider?.locality === 'local' ? 'Local Runtime' : 'Unavailable')}
            </span>
          </div>
        </div>

        {/* App-Measured Activity (Explicitly labeled — never infers account allowance) */}
        <div className="p-3 rounded-lg border border-cyan-500/25 bg-[#040b18] space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-white">App-Measured Totals</span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-200">
              Measured by this app
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="p-2 rounded bg-[#071429]">
              <div className="text-[10px] text-slate-400">Requests</div>
              <div className="text-sm font-mono font-semibold text-white tabular-nums">
                {usage?.appMeasuredRequests ?? 0}
              </div>
            </div>
            <div className="p-2 rounded bg-[#071429]">
              <div className="text-[10px] text-slate-400">Input Tok</div>
              <div className="text-sm font-mono font-semibold text-cyan-200 tabular-nums">
                {usage?.appMeasuredInputTokens ?? 0}
              </div>
            </div>
            <div className="p-2 rounded bg-[#071429]">
              <div className="text-[10px] text-slate-400">Output Tok</div>
              <div className="text-sm font-mono font-semibold text-emerald-300 tabular-nums">
                {usage?.appMeasuredOutputTokens ?? 0}
              </div>
            </div>
          </div>
          <p className="text-[10px] text-slate-400 leading-snug">
            Counts cover only Second Brain&apos;s activity on this machine and never estimate external
            account allowance.
          </p>
        </div>

        {/* Separate Request Limits & Token Limits */}
        <div className="p-3 rounded-lg border border-cyan-500/25 bg-[#040b18] space-y-2.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-white">Request Quota</span>
            <span className="text-[10px] font-mono text-slate-400">
              {requestRatioKnown ? 'Provider reported' : 'Unavailable'}
            </span>
          </div>
          <div className="flex items-center justify-between font-mono tabular-nums text-[11px]">
            <span className="text-slate-400">Remaining / Limit</span>
            <span className="text-white">
              {requestRatioKnown
                ? `${usage?.providerReportedRemainingRequests} / ${usage?.providerReportedLimitRequests}`
                : 'Unavailable'}
            </span>
          </div>
          {requestRatioKnown && (
            <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-cyan-400"
                style={{
                  width: `${Math.min(
                    100,
                    Math.max(
                      0,
                      Math.round(
                        ((usage?.providerReportedRemainingRequests ?? 0) /
                          Math.max(1, usage?.providerReportedLimitRequests ?? 1)) *
                          100
                      )
                    )
                  )}%`,
                }}
              />
            </div>
          )}

          <div className="border-t border-cyan-500/15 pt-2 flex items-center justify-between">
            <span className="font-semibold text-white">Token Quota</span>
            <span className="text-[10px] font-mono text-slate-400">
              {tokenRatioKnown ? 'Provider reported' : 'Unavailable'}
            </span>
          </div>
          <div className="flex items-center justify-between font-mono tabular-nums text-[11px]">
            <span className="text-slate-400">Remaining / Limit</span>
            <span className="text-white">
              {tokenRatioKnown
                ? `${usage?.providerReportedRemainingTokens} / ${usage?.providerReportedLimitTokens}`
                : 'Unavailable'}
            </span>
          </div>
          {tokenRatioKnown && (
            <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-emerald-400"
                style={{
                  width: `${Math.min(
                    100,
                    Math.max(
                      0,
                      Math.round(
                        ((usage?.providerReportedRemainingTokens ?? 0) /
                          Math.max(1, usage?.providerReportedLimitTokens ?? 1)) *
                          100
                      )
                    )
                  )}%`,
                }}
              />
            </div>
          )}
        </div>

        {/* Reset / Retry Time in Local Timezone */}
        <div className="p-3 rounded-lg border border-cyan-500/25 bg-[#040b18] space-y-1.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-slate-400">Reset Time (Local)</span>
            <span className="font-mono text-slate-100 tabular-nums">
              {usage?.resetAt ? new Date(usage.resetAt).toLocaleString() : 'Unavailable'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-400">Last Updated</span>
            <span className="font-mono text-slate-300 tabular-nums">
              {usage?.lastUpdatedAt ? new Date(usage.lastUpdatedAt).toLocaleTimeString() : 'Not yet'}
            </span>
          </div>
          {retryCountdown > 0 && (
            <div className="mt-1 p-2 rounded border border-amber-400/40 bg-amber-500/15 text-amber-200 font-mono text-center tabular-nums">
              Retry limit countdown: {retryCountdown}s (your draft is safe)
            </div>
          )}
          {activeProvider?.dashboardUrl && (
            <a
              href={activeProvider.dashboardUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-1 flex items-center justify-between px-2.5 py-1.5 rounded border border-cyan-500/25 bg-[#07152b] text-[11px] text-cyan-200 hover:border-cyan-400"
            >
              <span>Open Provider Quota Dashboard</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
      </aside>

      {/* Cloud Pre-Send Review & Redaction Modal */}
      {cloudPreview && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="hud-panel w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden bg-[#040e1f]">
            <div className="px-4 py-3 border-b border-amber-400/30 bg-amber-500/10 flex items-center justify-between">
              <div className="flex items-center gap-2 text-amber-200">
                <ShieldAlert className="w-5 h-5" />
                <div>
                  <h4 className="text-sm font-semibold text-white">
                    Confirm Cloud Request Before Sending
                  </h4>
                  <p className="text-[11px] text-amber-200/90">
                    Destination: {cloudPreview.providerName} ({cloudPreview.modelId}) ·{' '}
                    {cloudPreview.destination}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCloudPreview(null)}
                className="text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-3 text-xs">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                  Question
                </div>
                <div className="p-2.5 rounded border border-cyan-500/25 bg-[#030916] text-white">
                  {cloudPreview.question}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Local Excerpts Included ({cloudPreview.excerpts.filter((e) => !excludedCitationIds.includes(e.citationId)).length})
                  </span>
                  <span className="text-[11px] text-slate-400">
                    Remove any note passage you prefer to keep local
                  </span>
                </div>
                {cloudPreview.excerpts.length === 0 ? (
                  <div className="p-2.5 rounded border border-cyan-500/15 bg-[#030916] text-slate-400">
                    No vault excerpts attached.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {cloudPreview.excerpts
                      .filter((ex) => !excludedCitationIds.includes(ex.citationId))
                      .map((ex) => (
                        <div
                          key={ex.citationId}
                          className="p-2.5 rounded border border-cyan-500/25 bg-[#030916] flex items-start justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-cyan-200">
                              [{ex.citationId}] {ex.title} ({ex.relativePath})
                            </div>
                            <p className="text-slate-300 mt-1 line-clamp-3">{ex.snippet}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setExcludedCitationIds((prev) => [...prev, ex.citationId])
                            }
                            className="p-1 rounded border border-rose-500/35 text-rose-300 hover:bg-rose-500/15 shrink-0 cursor-pointer"
                            title="Remove this excerpt from cloud request"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                  </div>
                )}
              </div>

              {cloudPreview.history.length > 0 && (
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                    Conversation History Turns ({cloudPreview.history.length})
                  </div>
                  <div className="p-2 rounded border border-cyan-500/15 bg-[#030916] text-slate-300 max-h-24 overflow-y-auto space-y-1">
                    {cloudPreview.history.map((h, i) => (
                      <div key={i} className="truncate">
                        <strong className="text-cyan-200">{h.role}:</strong> {h.content}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="px-4 py-3 border-t border-cyan-500/20 bg-[#051022] flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setCloudPreview(null);
                  setSelectedProviderId('ollama');
                  setSelectedModelId('qwen3:4b');
                  onSelectBackendEngine?.('ollama', 'qwen3:4b');
                }}
                className="px-3 py-1.5 rounded-lg border border-emerald-400/40 bg-emerald-500/15 text-emerald-200 text-xs cursor-pointer"
              >
                Switch to Local Ollama Instead
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCloudPreview(null)}
                  className="px-3 py-1.5 rounded-lg border border-slate-600 text-slate-200 text-xs cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleSend(true, excludedCitationIds)}
                  className="px-4 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold text-xs cursor-pointer"
                >
                  Confirm &amp; Send to Cloud
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
