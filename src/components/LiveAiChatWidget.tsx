import { HERMES_CONSENT_MESSAGE } from '../utils/hermesConsent';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  AppWindow,
  BookmarkPlus,
  Check,
  CheckCircle2,
  ChevronDown,
  Code2,
  Eye,
  FileCode2,
  GitCompare,
  Globe,
  HardDrive,
  History,
  Loader2,
  Maximize2,
  MessageSquare,
  Minimize2,
  PanelBottom,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import type {
  BackendProviderId,
  ProviderModelOption,
  ProviderStatusItem,
  RetrievedPassageItem,
  TroubleshootProposalItem,
  TroubleshootRevisionItem,
  TroubleshootRuntimeState,
} from '../types/brain';
import { apiFetch } from '../utils/securityClient';
import type { SelectedBackendTarget } from '../utils/aiProviderSync';

export type LiveChatWidgetMode = 'chat' | 'preview-changes' | 'troubleshoot';

type ProposalFilterTab = 'pending' | 'all' | 'applied' | 'rejected';

interface EditableFileOption {
  relativePath: string;
  category: 'frontend' | 'backend' | 'tests' | 'scripts' | 'config';
  sizeBytes: number;
}

interface InspectedFileContent {
  relativePath: string;
  content: string;
  hash: string;
  sizeBytes: number;
}

interface ChatMessageItem {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  providerId?: BackendProviderId;
  modelId?: string;
  citations?: RetrievedPassageItem[];
  inspectedFiles?: string[];
  suggestedCommands?: string[];
  proposalIds?: string[];
  createdAt: string;
}

interface PendingCloudConfirmation {
  mode: LiveChatWidgetMode;
  providerId: BackendProviderId;
  providerName: string;
  modelId: string;
  destination: string;
  question: string;
  items: string[];
}

interface LiveAiChatWidgetProps {
  isOpen: boolean;
  mode: LiveChatWidgetMode;
  activeBackendTarget: SelectedBackendTarget;
  activeRouterProviderName: string;
  onOpen: (mode?: LiveChatWidgetMode) => void;
  onClose: () => void;
  onChangeMode: (mode: LiveChatWidgetMode) => void;
  onSelectBackendEngine: (
    providerId: BackendProviderId,
    modelId: string,
    customBaseUrl?: string
  ) => void;
  onVaultChanged?: () => void;
}

export const LiveAiChatWidget: React.FC<LiveAiChatWidgetProps> = ({
  isOpen,
  mode,
  activeBackendTarget,
  activeRouterProviderName,
  onOpen,
  onClose,
  onChangeMode,
  onSelectBackendEngine,
  onVaultChanged,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [windowLayout, setWindowLayout] = useState<'window' | 'docked'>(() => {
    try {
      const saved = window.localStorage.getItem('sb-live-ai-window-layout');
      return saved === 'docked' ? 'docked' : 'window';
    } catch {
      return 'window';
    }
  });
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [hasDragged, setHasDragged] = useState(false);
  const [providers, setProviders] = useState<ProviderStatusItem[]>([]);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [modelSearch, setModelSearch] = useState('');

  // General / Vault Chat state
  const [useVaultNotes, setUseVaultNotes] = useState(false);
  const isHermes = activeBackendTarget.providerId === 'hermes';
  useEffect(() => {
    if (isHermes) setUseVaultNotes(false);
  }, [isHermes]);
  const [chatSessionId, setChatSessionId] = useState<string | undefined>(undefined);
  const [chatMessages, setChatMessages] = useState<ChatMessageItem[]>([]);

  // Live Troubleshoot & Preview Changes shared state
  const [troubleshootSessionId, setTroubleshootSessionId] = useState<string | undefined>(undefined);
  const [troubleshootMessages, setTroubleshootMessages] = useState<ChatMessageItem[]>([]);
  const [editableFiles, setEditableFiles] = useState<EditableFileOption[]>([]);
  const [pinnedFiles, setPinnedFiles] = useState<string[]>([]);
  const [filePickerOpen, setFilePickerOpen] = useState(false);
  const [fileFilter, setFileFilter] = useState('');
  const [proposalsById, setProposalsById] = useState<Record<string, TroubleshootProposalItem>>({});
  const [proposalFilter, setProposalFilter] = useState<ProposalFilterTab>('pending');
  const [inspectedSourceByPath, setInspectedSourceByPath] = useState<
    Record<string, InspectedFileContent>
  >({});
  const [openSourcePreviewProposalId, setOpenSourcePreviewProposalId] = useState<string | null>(
    null
  );
  const [loadingSourcePath, setLoadingSourcePath] = useState<string | null>(null);
  const [revisions, setRevisions] = useState<TroubleshootRevisionItem[]>([]);
  const [runtimeState, setRuntimeState] = useState<TroubleshootRuntimeState | null>(null);
  const [showRevisions, setShowRevisions] = useState(false);
  const [autoRebuildOnApply, setAutoRebuildOnApply] = useState(true);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [revertingId, setRevertingId] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verifyMessage, setVerifyMessage] = useState<string | null>(null);

  // Shared draft & status
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);
  const [cloudConfirm, setCloudConfirm] = useState<PendingCloudConfirmation | null>(null);

  const dropdownRef = useRef<HTMLDivElement>(null);
  const filePickerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const loadProviders = useCallback(async () => {
    try {
      const res = await apiFetch('/api/providers/status');
      if (!res.ok) return;
      const data = (await res.json()) as { providers?: ProviderStatusItem[] };
      if (data.providers) setProviders(data.providers);
    } catch {
      // Ignore transient offline probe error
    }
  }, []);

  const loadTroubleshootContext = useCallback(async () => {
    try {
      const [filesRes, propRes] = await Promise.all([
        apiFetch('/api/troubleshoot/files'),
        apiFetch('/api/troubleshoot/proposals'),
      ]);
      if (filesRes.ok) {
        const filesJson = (await filesRes.json()) as {
          files?: EditableFileOption[];
          runtimeState?: TroubleshootRuntimeState;
        };
        if (filesJson.files) setEditableFiles(filesJson.files);
        if (filesJson.runtimeState) setRuntimeState(filesJson.runtimeState);
      }
      if (propRes.ok) {
        const propJson = (await propRes.json()) as {
          proposals?: TroubleshootProposalItem[];
          revisions?: TroubleshootRevisionItem[];
          runtimeState?: TroubleshootRuntimeState;
        };
        if (propJson.proposals) {
          setProposalsById((prev) => {
            const next = { ...prev };
            for (const p of propJson.proposals!) {
              next[p.id] = p;
            }
            return next;
          });
        }
        if (propJson.revisions) setRevisions(propJson.revisions);
        if (propJson.runtimeState) setRuntimeState(propJson.runtimeState);
      }
    } catch {
      // Ignore transient error
    }
  }, []);

  useEffect(() => {
    void loadTroubleshootContext();
  }, [loadTroubleshootContext]);

  useEffect(() => {
    if (!isOpen) return;
    setDragOffset({ x: 0, y: 0 });
    setHasDragged(false);
    void loadProviders();
    if (mode !== 'chat') {
      void loadTroubleshootContext();
    }
    setTimeout(() => textareaRef.current?.focus(), 60);
  }, [isOpen, mode, loadProviders, loadTroubleshootContext]);

  useEffect(() => {
    try {
      window.localStorage.setItem('sb-live-ai-window-layout', windowLayout);
    } catch {
      // Ignore storage error
    }
  }, [windowLayout]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (dropdownOpen) {
          setDropdownOpen(false);
        } else if (filePickerOpen) {
          setFilePickerOpen(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, dropdownOpen, filePickerOpen, onClose]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
      if (filePickerRef.current && !filePickerRef.current.contains(e.target as Node)) {
        setFilePickerOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const activeMessages = mode === 'chat' ? chatMessages : troubleshootMessages;

  useEffect(() => {
    if (isOpen && mode !== 'preview-changes') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [activeMessages.length, isOpen, mode]);

  const allProposals = useMemo(() => {
    return Object.values(proposalsById).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
  }, [proposalsById]);

  const pendingProposals = useMemo(
    () => allProposals.filter((p) => p.status === 'pending'),
    [allProposals]
  );

  const filteredProposals = useMemo(() => {
    if (proposalFilter === 'all') return allProposals;
    return allProposals.filter((p) => p.status === proposalFilter);
  }, [allProposals, proposalFilter]);

  const activeBackendStatus = useMemo(
    () => providers.find((p) => p.id === activeBackendTarget.providerId) ?? null,
    [providers, activeBackendTarget.providerId]
  );

  const [rescanningLocal, setRescanningLocal] = useState(false);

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
      .filter((g) => g.models.length > 0 || !q);
  }, [providers, modelSearch]);

  const filteredEditableFiles = useMemo(() => {
    const q = fileFilter.trim().toLowerCase();
    return editableFiles.filter((f) => !q || f.relativePath.toLowerCase().includes(q)).slice(0, 40);
  }, [editableFiles, fileFilter]);

  const handleSelectModel = (model: ProviderModelOption) => {
    onSelectBackendEngine(
      model.providerId,
      model.id,
      model.providerId === 'custom' ? model.baseUrl || activeBackendTarget.customBaseUrl : undefined
    );
    setDropdownOpen(false);
    setErrorBanner(null);
  };

  const handleRescanLocal = async () => {
    if (rescanningLocal) return;
    setRescanningLocal(true);
    try {
      const res = await apiFetch('/api/providers/rescan-local', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!res.ok) return;
      const data = (await res.json()) as { providers?: ProviderStatusItem[] };
      if (data.providers) {
        setProviders(data.providers);
      }
    } catch {
      // Ignore transient offline probe error
    } finally {
      setRescanningLocal(false);
    }
  };

  const handleToggleInspectSource = async (proposal: TroubleshootProposalItem) => {
    if (openSourcePreviewProposalId === proposal.id) {
      setOpenSourcePreviewProposalId(null);
      return;
    }
    setOpenSourcePreviewProposalId(proposal.id);
    if (inspectedSourceByPath[proposal.filePath] || proposal.mode === 'create') {
      return;
    }
    setLoadingSourcePath(proposal.filePath);
    try {
      const res = await apiFetch(
        `/api/troubleshoot/file?path=${encodeURIComponent(proposal.filePath)}`
      );
      if (res.ok) {
        const data = (await res.json()) as { file?: InspectedFileContent };
        if (data.file) {
          setInspectedSourceByPath((prev) => ({
            ...prev,
            [proposal.filePath]: data.file!,
          }));
        }
      }
    } catch {
      // Ignore transient read error
    } finally {
      setLoadingSourcePath(null);
    }
  };

  const handleSend = async (confirmCloudSend = false) => {
    const question = draft.trim();
    if (!question || sending) return;

    if (!activeBackendTarget.canExecuteViaBackend) {
      setErrorBanner(
        activeBackendTarget.reasonIfUnsupported ||
          'Selected web-only AI does not expose a direct API. Switch to Ollama, Gemini, ChatGPT, Claude, or Custom above.'
      );
      return;
    }

    if (isHermes) {
      if (mode !== 'chat' || useVaultNotes) {
        setErrorBanner('Hermes requires Direct Chat without vault notes. Select another provider for troubleshooting or code previews.');
        return;
      }
      if (!window.confirm(HERMES_CONSENT_MESSAGE)) return;
    }

    setSending(true);
    setErrorBanner(null);
    setInfoNotice(null);

    const history = (isHermes ? [] : activeMessages.slice(-8)).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    try {
      if (mode === 'chat') {
        const res = await apiFetch('/api/chat/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: chatSessionId,
            providerId: activeBackendTarget.providerId,
            modelId: activeBackendTarget.modelId,
            customBaseUrl: activeBackendTarget.customBaseUrl,
            question,
            isAskMyNotes: useVaultNotes,
            history,
            confirmCloudSend,
            confirmAgentSend: isHermes,
          }),
        });
        const data = await res.json();

        if (res.status === 409 && data.requiresCloudConfirmation && data.preview) {
          const excerpts = Array.isArray(data.preview.excerpts)
            ? (data.preview.excerpts as RetrievedPassageItem[]).map(
                (ex) => `[${ex.citationId}] ${ex.title} (${ex.relativePath})`
              )
            : [];
          setCloudConfirm({
            mode: 'chat',
            providerId: data.preview.providerId,
            providerName: data.preview.providerName,
            modelId: data.preview.modelId,
            destination: data.preview.destination,
            question,
            items: excerpts.length ? excerpts : ['Direct chat prompt (no vault excerpts attached)'],
          });
          setSending(false);
          return;
        }

        if (!res.ok) {
          setErrorBanner(data.error || `Chat failed (${res.status}). Your draft is preserved.`);
          setSending(false);
          return;
        }

        setCloudConfirm(null);
        setChatSessionId(data.sessionId);
        const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        setChatMessages((prev) => [
          ...prev,
          {
            id: `u-${Date.now()}`,
            role: 'user',
            content: question,
            createdAt: nowTime,
          },
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            content: String(data.answer || ''),
            providerId: activeBackendTarget.providerId,
            modelId: activeBackendTarget.modelId,
            citations: Array.isArray(data.citations) ? (data.citations as RetrievedPassageItem[]) : [],
            createdAt: nowTime,
          },
        ]);
        setDraft('');
      } else {
        const res = await apiFetch('/api/troubleshoot/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: troubleshootSessionId,
            mode,
            providerId: activeBackendTarget.providerId,
            modelId: activeBackendTarget.modelId,
            customBaseUrl: activeBackendTarget.customBaseUrl,
            question,
            pinnedFiles,
            history,
            confirmCloudSend,
          }),
        });
        const data = await res.json();

        if (res.status === 409 && data.requiresCloudConfirmation && data.preview) {
          setCloudConfirm({
            mode,
            providerId: data.preview.providerId,
            providerName: data.preview.providerName,
            modelId: data.preview.modelId,
            destination: data.preview.destination,
            question,
            items: Array.isArray(data.preview.inspectedFiles)
              ? (data.preview.inspectedFiles as string[])
              : [],
          });
          setSending(false);
          return;
        }

        if (!res.ok) {
          setErrorBanner(
            data.error || `Request failed (${res.status}). Your draft was kept intact.`
          );
          setSending(false);
          return;
        }

        setCloudConfirm(null);
        setTroubleshootSessionId(data.sessionId);
        if (data.runtimeState) setRuntimeState(data.runtimeState as TroubleshootRuntimeState);

        const staged = Array.isArray(data.proposals)
          ? (data.proposals as TroubleshootProposalItem[])
          : [];
        if (staged.length > 0) {
          setProposalsById((prev) => {
            const next = { ...prev };
            for (const p of staged) next[p.id] = p;
            return next;
          });
          if (mode === 'preview-changes') {
            setProposalFilter('pending');
          }
          setInfoNotice(
            `Staged ${staged.length} proposed ${staged.length === 1 ? 'change' : 'changes'} for preview. No files were edited yet — click Approve & Apply to write to disk.`
          );
        }

        const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        setTroubleshootMessages((prev) => [
          ...prev,
          {
            id: `tu-${Date.now()}`,
            role: 'user',
            content: question,
            createdAt: nowTime,
          },
          {
            id: `ta-${Date.now()}`,
            role: 'assistant',
            content: String(data.reply || ''),
            providerId: data.usedProvider?.providerId ?? activeBackendTarget.providerId,
            modelId: data.usedProvider?.modelId ?? activeBackendTarget.modelId,
            inspectedFiles: Array.isArray(data.inspectedFiles) ? (data.inspectedFiles as string[]) : [],
            suggestedCommands: Array.isArray(data.suggestedCommands)
              ? (data.suggestedCommands as string[])
              : [],
            proposalIds: staged.map((p) => p.id),
            createdAt: nowTime,
          },
        ]);
        setDraft('');
      }
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? `${err.message}. Your draft was kept safely.`
          : 'Unable to reach Second Brain backend.'
      );
    } finally {
      setSending(false);
    }
  };

  const handleApproveProposal = async (proposal: TroubleshootProposalItem) => {
    setApplyingId(proposal.id);
    setErrorBanner(null);
    setVerifyMessage(null);
    try {
      const isFrontend =
        proposal.filePath.startsWith('src/') || proposal.filePath === 'index.html';
      const res = await apiFetch('/api/troubleshoot/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          proposalId: proposal.id,
          runTypecheck: true,
          runBuild: isFrontend && autoRebuildOnApply && Boolean(runtimeState?.isProduction),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorBanner(data.error || 'Could not apply proposed change.');
        return;
      }
      if (data.proposal) {
        setProposalsById((prev) => ({
          ...prev,
          [data.proposal.id]: data.proposal as TroubleshootProposalItem,
        }));
      }
      if (data.revision) {
        setRevisions((prev) => [data.revision as TroubleshootRevisionItem, ...prev]);
      }
      if (data.runtimeState) {
        setRuntimeState(data.runtimeState as TroubleshootRuntimeState);
      }
      setInspectedSourceByPath((prev) => {
        if (!prev[proposal.filePath]) return prev;
        const next = { ...prev };
        delete next[proposal.filePath];
        return next;
      });
      if (data.verification) {
        const v = data.verification as { ok: boolean; typecheckOutput: string; buildOutput?: string };
        setVerifyMessage(
          v.ok
            ? `Applied to ${proposal.filePath} · Typecheck passed${v.buildOutput ? ' & frontend rebuilt' : ''}.`
            : `Applied to ${proposal.filePath}, but typecheck flagged an issue: ${v.typecheckOutput.slice(0, 220)}`
        );
      } else {
        setInfoNotice(`Approved and applied change to ${proposal.filePath}.`);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to apply approved change.');
    } finally {
      setApplyingId(null);
    }
  };

  const handleRejectProposal = async (proposalId: string) => {
    setErrorBanner(null);
    try {
      const res = await apiFetch('/api/troubleshoot/reject', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ proposalId }),
      });
      const data = await res.json();
      if (res.ok && data.proposal) {
        setProposalsById((prev) => ({
          ...prev,
          [data.proposal.id]: data.proposal as TroubleshootProposalItem,
        }));
        setInfoNotice(`Rejected change for ${data.proposal.filePath}. Original file untouched.`);
      }
    } catch {
      // Ignore
    }
  };

  const handleRevertRevision = async (revisionId: string) => {
    setRevertingId(revisionId);
    setErrorBanner(null);
    try {
      const res = await apiFetch('/api/troubleshoot/revert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revisionId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorBanner(data.error || 'Failed to revert revision.');
        return;
      }
      if (data.revision) {
        setRevisions((prev) =>
          prev.map((r) => (r.id === revisionId ? (data.revision as TroubleshootRevisionItem) : r))
        );
      }
      if (data.runtimeState) {
        setRuntimeState(data.runtimeState as TroubleshootRuntimeState);
      }
      setInfoNotice('Reverted file back to its exact previous version.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to revert revision.');
    } finally {
      setRevertingId(null);
    }
  };

  const handleVerifyAndBuild = async (runBuild: boolean) => {
    setVerifying(true);
    setErrorBanner(null);
    setVerifyMessage(null);
    try {
      const res = await apiFetch('/api/troubleshoot/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runBuild }),
      });
      const data = await res.json();
      if (data.runtimeState) setRuntimeState(data.runtimeState as TroubleshootRuntimeState);
      if (!res.ok) {
        setErrorBanner(data.error || 'Verification failed.');
        return;
      }
      const v = data.verification as { ok: boolean; typecheckOutput: string; buildOutput?: string };
      setVerifyMessage(
        v.ok
          ? runBuild
            ? 'TypeScript check and production frontend bundle rebuild succeeded.'
            : 'TypeScript check passed with 0 errors.'
          : `Check reported issues: ${v.typecheckOutput.slice(0, 260)}`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to verify build.');
    } finally {
      setVerifying(false);
    }
  };

  const handleSaveAsNote = async (msg: ChatMessageItem, idx: number) => {
    const prevUser = [...chatMessages]
      .slice(0, idx)
      .reverse()
      .find((m) => m.role === 'user');
    try {
      const res = await apiFetch('/api/chat/save-note', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: `AI Chat - ${(prevUser?.content || 'Note').slice(0, 44)}`,
          question: prevUser?.content || '',
          answer: msg.content,
          citations: msg.citations ?? [],
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setInfoNotice(`Saved note to ${data.saved.relativePath}`);
        onVaultChanged?.();
      }
    } catch {
      // Ignore
    }
  };

  const renderProposalCard = (prop: TroubleshootProposalItem, showSwitchButton = false) => {
    const matchingRevision = revisions.find((r) => r.proposal_id === prop.id && !r.reverted);
    const inspectedSource = inspectedSourceByPath[prop.filePath];
    const sourceOpen = openSourcePreviewProposalId === prop.id;

    return (
      <div
        key={prop.id}
        className="rounded-lg border border-amber-400/35 bg-[#030a18] p-2.5 space-y-2"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[11px] font-mono text-amber-200 truncate">
              {prop.mode === 'create' ? 'NEW FILE' : 'PATCH'} · {prop.filePath}
            </div>
            <div className="text-xs font-semibold text-white mt-0.5">{prop.summary}</div>
            {prop.rationale && (
              <p className="text-[11px] text-slate-300 mt-0.5 leading-relaxed">{prop.rationale}</p>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`text-[10px] font-mono uppercase ${
                prop.status === 'applied'
                  ? 'text-emerald-300'
                  : prop.status === 'rejected'
                    ? 'text-slate-400'
                    : 'text-amber-300'
              }`}
            >
              {prop.status === 'pending' ? 'Awaiting Approval' : prop.status}
            </span>
          </div>
        </div>

        {!prop.patchValid && prop.validationError && (
          <div className="p-2 rounded border border-rose-400/35 bg-rose-500/10 text-[11px] text-rose-200">
            {prop.validationError}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="font-mono text-slate-400 tabular-nums">
            Diff preview · {prop.diffLines.filter((l) => l.type === 'add').length} additions /{' '}
            {prop.diffLines.filter((l) => l.type === 'remove').length} removals
          </span>
          <div className="flex items-center gap-2">
            {prop.mode !== 'create' && (
              <button
                type="button"
                onClick={() => void handleToggleInspectSource(prop)}
                className="inline-flex items-center gap-1 text-cyan-300 hover:text-cyan-100 cursor-pointer whitespace-nowrap"
              >
                <Eye className="w-3 h-3" />
                <span>{sourceOpen ? 'Hide File' : 'Inspect Source'}</span>
              </button>
            )}
            {showSwitchButton && mode !== 'preview-changes' && (
              <button
                type="button"
                onClick={() => onChangeMode('preview-changes')}
                className="inline-flex items-center gap-1 text-amber-200 hover:text-amber-100 cursor-pointer whitespace-nowrap"
              >
                <GitCompare className="w-3 h-3" />
                <span>Open in Preview Changes</span>
              </button>
            )}
          </div>
        </div>

        {sourceOpen && (
          <div className="rounded border border-cyan-500/25 bg-[#020814] p-2 space-y-1">
            {loadingSourcePath === prop.filePath ? (
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <Loader2 className="w-3 h-3 animate-spin" />
                <span>Reading current local source file...</span>
              </div>
            ) : inspectedSource ? (
              <>
                <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                  <span>{inspectedSource.relativePath}</span>
                  <span className="tabular-nums">{inspectedSource.sizeBytes} bytes</span>
                </div>
                <pre className="max-h-40 overflow-y-auto text-[10px] font-mono text-slate-200 whitespace-pre-wrap break-all leading-relaxed">
                  {inspectedSource.content.slice(0, 6000)}
                  {inspectedSource.content.length > 6000 ? '\n... (truncated preview)' : ''}
                </pre>
              </>
            ) : (
              <div className="text-[11px] text-slate-400">Unable to load source preview.</div>
            )}
          </div>
        )}

        {prop.diffLines.length > 0 && (
          <div className="max-h-52 overflow-y-auto rounded border border-cyan-500/20 bg-[#02060f] font-mono text-[10px] leading-relaxed">
            {prop.diffLines.map((line, lineIdx) => (
              <div
                key={lineIdx}
                className={`px-2 py-0.5 whitespace-pre-wrap break-all flex items-start gap-2 ${
                  line.type === 'remove'
                    ? 'bg-rose-500/15 text-rose-200'
                    : line.type === 'add'
                      ? 'bg-emerald-500/15 text-emerald-200'
                      : 'text-slate-400'
                }`}
              >
                <span className="w-8 text-right select-none opacity-60 tabular-nums shrink-0">
                  {line.type === 'remove'
                    ? line.oldLine ?? ''
                    : line.type === 'add'
                      ? line.newLine ?? ''
                      : line.newLine ?? line.oldLine ?? ''}
                </span>
                <span className="w-3 select-none opacity-75 shrink-0">
                  {line.type === 'remove' ? '-' : line.type === 'add' ? '+' : ' '}
                </span>
                <span className="min-w-0 flex-1">{line.text}</span>
              </div>
            ))}
          </div>
        )}

        {prop.status === 'pending' ? (
          <div className="space-y-2 pt-1">
            {runtimeState?.isProduction &&
              (prop.filePath.startsWith('src/') || prop.filePath === 'index.html') && (
                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoRebuildOnApply}
                    onChange={(e) => setAutoRebuildOnApply(e.target.checked)}
                    className="accent-cyan-400"
                  />
                  <span>Rebuild live frontend bundle immediately after applying</span>
                </label>
              )}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => void handleRejectProposal(prop.id)}
                className="px-2.5 py-1 rounded border border-slate-600 text-slate-200 hover:border-slate-400 text-[11px] cursor-pointer whitespace-nowrap"
              >
                Reject
              </button>
              <button
                type="button"
                disabled={!prop.patchValid || applyingId === prop.id}
                onClick={() => void handleApproveProposal(prop)}
                className="inline-flex items-center gap-1 px-3 py-1 rounded bg-emerald-500 hover:bg-emerald-400 disabled:opacity-45 text-[#031020] font-semibold text-[11px] cursor-pointer whitespace-nowrap"
              >
                {applyingId === prop.id ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3 h-3" />
                )}
                <span>Approve &amp; Apply</span>
              </button>
            </div>
          </div>
        ) : (
          prop.status === 'applied' &&
          matchingRevision && (
            <div className="flex items-center justify-end pt-1">
              <button
                type="button"
                disabled={revertingId === matchingRevision.id}
                onClick={() => void handleRevertRevision(matchingRevision.id)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-amber-400/45 bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 text-[11px] cursor-pointer whitespace-nowrap"
              >
                {revertingId === matchingRevision.id ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <RotateCcw className="w-3 h-3" />
                )}
                <span>Revert File</span>
              </button>
            </div>
          )
        )}
      </div>
    );
  };

  if (!isOpen) {
    return (
      <div className="fixed bottom-4 right-4 z-40 flex items-center gap-2">
        <button
          type="button"
          onClick={() => onOpen('preview-changes')}
          title="Open Preview Changes mode to propose & approve local code edits"
          className="hud-panel px-3 py-2 flex items-center gap-1.5 text-xs font-medium text-amber-100 hover:border-amber-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <GitCompare className="w-3.5 h-3.5 text-amber-300" />
          <span>Preview Changes</span>
          {pendingProposals.length > 0 && (
            <span className="font-mono text-[11px] text-amber-300 tabular-nums">
              ({pendingProposals.length})
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => onOpen('chat')}
          title="Open Live AI Chat & Preview Changes Console (Ctrl+/)"
          className="hud-panel hud-panel-glow px-3.5 py-2 flex items-center gap-2 text-xs font-semibold text-white hover:border-cyan-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <MessageSquare className="w-4 h-4 text-cyan-300" />
          <span>Talk to AI</span>
          <span className="text-slate-400">·</span>
          <span className="font-mono text-[11px] text-cyan-200 max-w-[150px] truncate">
            {activeBackendTarget.canExecuteViaBackend
              ? activeBackendTarget.displayName
              : activeRouterProviderName}
          </span>
        </button>
      </div>
    );
  }

  const startWindowDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (windowLayout !== 'window') return;
    if ((e.target as HTMLElement).closest('button, input, select, a')) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const origX = dragOffset.x;
    const origY = dragOffset.y;

    const handleMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      if (Math.hypot(dx, dy) > 3) {
        setHasDragged(true);
      }
      const maxX = Math.max(120, Math.round(window.innerWidth * 0.42));
      const maxY = Math.max(100, Math.round(window.innerHeight * 0.36));
      setDragOffset({
        x: Math.max(-maxX, Math.min(maxX, origX + dx)),
        y: Math.max(-maxY, Math.min(maxY, origY + dy)),
      });
    };

    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  };

  const isStandaloneWindow = windowLayout === 'window';

  const widthClass = isStandaloneWindow
    ? expanded
      ? 'w-[min(96vw,1060px)] h-[min(90vh,820px)]'
      : 'w-[min(94vw,760px)] h-[min(84vh,680px)]'
    : expanded
      ? 'w-[min(96vw,780px)] h-[min(86vh,720px)]'
      : 'w-[min(94vw,540px)] h-[min(84vh,640px)]';

  const latestPreviewReply =
    mode === 'preview-changes'
      ? [...troubleshootMessages].reverse().find((m) => m.role === 'assistant') ?? null
      : null;

  return (
    <>
      {isStandaloneWindow && !hasDragged && (
        <div
          onClick={onClose}
          className="fixed inset-0 z-40 bg-[#020713]/65 backdrop-blur-[2px]"
          aria-hidden="true"
        />
      )}
      <div
        className={`fixed z-50 ${widthClass} ${
          isStandaloneWindow ? '' : 'bottom-4 right-4'
        } hud-panel hud-panel-glow flex flex-col overflow-hidden bg-[#040e1f]/98 shadow-[0_24px_64px_rgba(0,0,0,0.85)]`}
        style={
          isStandaloneWindow
            ? {
                left: '50%',
                top: '50%',
                transform: `translate(calc(-50% + ${dragOffset.x}px), calc(-50% + ${dragOffset.y}px))`,
              }
            : undefined
        }
        role="dialog"
        aria-modal={isStandaloneWindow && !hasDragged}
        aria-label="Live AI Console and Preview Changes"
      >
        {/* Top Bar (drag handle in standalone window mode) */}
        <div
          onPointerDown={startWindowDrag}
          className={`px-3.5 py-2.5 border-b border-cyan-500/25 bg-[#051022] flex items-center justify-between gap-2 ${
            isStandaloneWindow ? 'cursor-move select-none' : ''
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {mode === 'preview-changes' ? (
              <GitCompare className="w-4 h-4 text-amber-300 shrink-0" />
            ) : mode === 'troubleshoot' ? (
              <Wrench className="w-4 h-4 text-amber-300 shrink-0" />
            ) : (
              <MessageSquare className="w-4 h-4 text-cyan-300 shrink-0" />
            )}
            <span
              className="text-xs font-bold tracking-[0.12em] text-white whitespace-nowrap shrink-0"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              LIVE AI CONSOLE
            </span>
          </div>

          {/* Mode Switcher */}
          <div className="flex items-center p-0.5 rounded-lg border border-cyan-500/30 bg-[#030916] shrink-0">
            <button
              type="button"
              onClick={() => {
                onChangeMode('chat');
                setErrorBanner(null);
              }}
              className={`px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                mode === 'chat'
                  ? 'bg-cyan-500/25 text-white border border-cyan-400/50'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              AI Chat
            </button>
            <button
              type="button"
              onClick={() => {
                onChangeMode('preview-changes');
                setErrorBanner(null);
              }}
              className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                mode === 'preview-changes'
                  ? 'bg-amber-500/20 text-amber-100 border border-amber-400/50'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              <GitCompare className="w-3 h-3" />
              <span>Preview Changes</span>
              {pendingProposals.length > 0 && (
                <span className="font-mono text-[10px] text-amber-300 tabular-nums">
                  ({pendingProposals.length})
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                onChangeMode('troubleshoot');
                setErrorBanner(null);
              }}
              className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                mode === 'troubleshoot'
                  ? 'bg-cyan-500/20 text-cyan-100 border border-cyan-400/45'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              <Code2 className="w-3 h-3" />
              <span>Troubleshoot</span>
            </button>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                setWindowLayout((prev) => (prev === 'window' ? 'docked' : 'window'));
                setDragOffset({ x: 0, y: 0 });
                setHasDragged(false);
              }}
              title={
                isStandaloneWindow
                  ? 'Dock chat to bottom-right corner'
                  : 'Open in standalone centered window'
              }
              className="p-1.5 rounded border border-cyan-500/25 text-slate-300 hover:text-white hover:border-cyan-400 cursor-pointer"
            >
              {isStandaloneWindow ? (
                <PanelBottom className="w-3.5 h-3.5" />
              ) : (
                <AppWindow className="w-3.5 h-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              title={expanded ? 'Compact window' : 'Expand window'}
              className="p-1.5 rounded border border-cyan-500/25 text-slate-300 hover:text-white hover:border-cyan-400 cursor-pointer"
            >
              {expanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              title="Close Live AI Console (Esc)"
              className="p-1.5 rounded border border-cyan-500/25 text-slate-300 hover:text-white hover:border-cyan-400 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

      {/* Selected Provider & Model Bar */}
      <div className="px-3.5 py-2 border-b border-cyan-500/20 bg-[#061224] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div ref={dropdownRef} className="relative">
          <button
            type="button"
            onClick={() => setDropdownOpen((v) => !v)}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-cyan-400/40 bg-[#040d1d] hover:border-cyan-300 text-xs text-white cursor-pointer max-w-[270px]"
          >
            {activeBackendStatus?.locality === 'local' ? (
              <HardDrive className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
            ) : (
              <Globe className="w-3.5 h-3.5 text-amber-300 shrink-0" />
            )}
            <span className="truncate font-mono">
              {activeBackendTarget.canExecuteViaBackend
                ? activeBackendTarget.displayName
                : `${activeRouterProviderName} (Web Handoff)`}
            </span>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          </button>

          {dropdownOpen && (
            <div className="absolute left-0 top-9 z-50 w-96 max-h-80 flex flex-col rounded-lg border border-cyan-400/50 bg-[#040d1d] shadow-2xl overflow-hidden">
              <div className="p-2 border-b border-cyan-500/20 flex items-center gap-2 bg-[#061224]">
                <Search className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                <input
                  type="text"
                  value={modelSearch}
                  onChange={(e) => setModelSearch(e.target.value)}
                  placeholder="Switch active AI or local model..."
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
                    <div className="px-2 py-1 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400 bg-[#07152b] rounded">
                      <span>
                        {provider.id === 'custom' ? 'Local Runtimes & Disk Models' : provider.name}
                      </span>
                      <span className="font-mono text-[9px]">
                        {provider.verified
                          ? 'Verified'
                          : provider.credentialsConfigured
                            ? 'Configured'
                            : 'No Key'}
                      </span>
                    </div>
                    {models.map((m) => {
                      const isSel =
                        activeBackendTarget.canExecuteViaBackend &&
                        m.providerId === activeBackendTarget.providerId &&
                        m.id === activeBackendTarget.modelId &&
                        (!m.baseUrl ||
                          m.providerId !== 'custom' ||
                          !activeBackendTarget.customBaseUrl ||
                          m.baseUrl === activeBackendTarget.customBaseUrl);
                      return (
                        <button
                          key={`${m.providerId}-${m.baseUrl || 'default'}-${m.id}`}
                          type="button"
                          onClick={() => handleSelectModel(m)}
                          className={`w-full text-left px-2 py-1.5 rounded text-xs flex items-center justify-between gap-2 cursor-pointer ${
                            isSel
                              ? 'bg-cyan-500/20 text-white border border-cyan-400/45'
                              : 'text-slate-200 hover:bg-cyan-500/10'
                          }`}
                        >
                          <span className="truncate font-mono">{m.label}</span>
                          <span className="flex items-center gap-1.5 shrink-0">
                            {m.notes && (
                              <span className="text-[10px] font-mono text-slate-400">{m.notes}</span>
                            )}
                            {isSel && <Check className="w-3 h-3 text-cyan-300 shrink-0" />}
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

        {mode === 'chat' ? (
          <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              disabled={isHermes}
              checked={useVaultNotes && !isHermes}
              onChange={(e) => setUseVaultNotes(e.target.checked)}
              className="accent-cyan-400"
            />
            <span>Include Vault Notes</span>
          </label>
        ) : (
          <div className="flex items-center gap-1.5 shrink-0">
            <div ref={filePickerRef} className="relative">
              <button
                type="button"
                onClick={() => setFilePickerOpen((v) => !v)}
                className="flex items-center gap-1 px-2 py-1 rounded border border-cyan-500/30 bg-[#040d1d] hover:border-cyan-400 text-[11px] text-cyan-200 cursor-pointer whitespace-nowrap"
              >
                <FileCode2 className="w-3 h-3" />
                <span>Files ({pinnedFiles.length || 'Auto'})</span>
              </button>
              {filePickerOpen && (
                <div className="absolute right-0 top-8 z-50 w-72 max-h-72 flex flex-col rounded-lg border border-cyan-400/50 bg-[#040d1d] shadow-2xl overflow-hidden">
                  <div className="p-2 border-b border-cyan-500/20 bg-[#061224]">
                    <input
                      type="text"
                      value={fileFilter}
                      onChange={(e) => setFileFilter(e.target.value)}
                      placeholder="Pin source files to inspect..."
                      className="w-full bg-transparent text-xs text-white placeholder-slate-400 focus:outline-none"
                    />
                  </div>
                  <div className="overflow-y-auto p-1.5 space-y-0.5">
                    {filteredEditableFiles.map((f) => {
                      const pinned = pinnedFiles.includes(f.relativePath);
                      return (
                        <button
                          key={f.relativePath}
                          type="button"
                          onClick={() =>
                            setPinnedFiles((prev) =>
                              pinned
                                ? prev.filter((p) => p !== f.relativePath)
                                : [...prev.slice(-4), f.relativePath]
                            )
                          }
                          className={`w-full text-left px-2 py-1 rounded text-[11px] font-mono flex items-center justify-between gap-2 cursor-pointer ${
                            pinned
                              ? 'bg-cyan-500/20 text-white'
                              : 'text-slate-300 hover:bg-cyan-500/10'
                          }`}
                        >
                          <span className="truncate">{f.relativePath}</span>
                          {pinned && <Check className="w-3 h-3 text-cyan-300 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => void handleVerifyAndBuild(Boolean(runtimeState?.isProduction))}
              disabled={verifying}
              title="Run TypeScript verification (and frontend bundle build in production)"
              className="flex items-center gap-1 px-2 py-1 rounded border border-cyan-500/30 bg-[#040d1d] hover:border-cyan-400 text-[11px] text-slate-200 cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              {verifying ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Play className="w-3 h-3 text-emerald-300" />
              )}
              <span>Verify</span>
            </button>

            <button
              type="button"
              onClick={() => setShowRevisions((v) => !v)}
              title="View applied edits and rollback history"
              className={`flex items-center gap-1 px-2 py-1 rounded border text-[11px] cursor-pointer whitespace-nowrap ${
                showRevisions
                  ? 'border-amber-400/55 bg-amber-500/15 text-amber-100'
                  : 'border-cyan-500/30 bg-[#040d1d] text-slate-300 hover:border-cyan-400'
              }`}
            >
              <History className="w-3 h-3" />
              <span className="tabular-nums">{revisions.filter((r) => !r.reverted).length}</span>
            </button>
          </div>
        )}
      </div>

      {/* Web-Only Engine Guard */}
      {isHermes && (
        <div className="mx-3 my-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          Hermes may execute tools. Use Direct Chat only. Each message requires confirmation; vault notes and prior messages are not sent.
        </div>
      )}
      {!activeBackendTarget.canExecuteViaBackend && (
        <div className="mx-3 mt-2.5 p-2.5 rounded-lg border border-amber-400/40 bg-amber-500/10 text-xs space-y-2">
          <div className="text-amber-100">
            <strong>{activeRouterProviderName}</strong> is a web-only portal. Choose an integrated
            engine to chat or propose code changes:
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['ollama', 'qwen3:4b', 'Ollama (Local)'],
                ['gemini', 'gemini-4-hydrogen', 'Gemini'],
                ['openai', 'gpt-4o-mini', 'OpenAI'],
                ['anthropic', 'claude-sonnet-4-20250514', 'Claude'],
              ] as const
            ).map(([pid, mid, label]) => (
              <button
                key={pid}
                type="button"
                onClick={() => onSelectBackendEngine(pid, mid)}
                className="px-2 py-1 rounded border border-cyan-400/40 bg-[#051226] hover:border-cyan-300 text-[11px] text-cyan-100 cursor-pointer whitespace-nowrap"
              >
                Switch to {label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Runtime Rebuild / Restart Banners in Code Modes */}
      {mode !== 'chat' &&
        runtimeState &&
        (runtimeState.pendingRebuildNeeded || runtimeState.pendingServerRestartNeeded) && (
          <div className="mx-3 mt-2.5 p-2.5 rounded-lg border border-cyan-400/40 bg-cyan-500/10 text-xs flex flex-wrap items-center justify-between gap-2">
            <div className="text-cyan-100">
              {runtimeState.pendingServerRestartNeeded
                ? 'Backend source changed — restart the Node server (`launch-windows.bat`) after verifying to run updated server routes.'
                : 'Frontend bundle updated — rebuild or reload the window to see the UI changes live.'}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {runtimeState.pendingRebuildNeeded && (
                <button
                  type="button"
                  onClick={() => void handleVerifyAndBuild(true)}
                  className="px-2.5 py-1 rounded bg-cyan-500/25 border border-cyan-400/50 text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                >
                  Rebuild Bundle
                </button>
              )}
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-500/20 border border-emerald-400/45 text-emerald-100 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Reload App</span>
              </button>
            </div>
          </div>
        )}

      {/* Revision Rollback Drawer */}
      {mode !== 'chat' && showRevisions && (
        <div className="mx-3 mt-2.5 p-2.5 rounded-lg border border-cyan-500/30 bg-[#030916] max-h-40 overflow-y-auto space-y-1.5 text-xs">
          <div className="flex items-center justify-between text-[11px] font-semibold text-cyan-200 border-b border-cyan-500/15 pb-1">
            <span>Applied Change Snapshots (1-Click Revert)</span>
            <button
              type="button"
              onClick={() => setShowRevisions(false)}
              className="text-slate-400 hover:text-white cursor-pointer"
            >
              Close
            </button>
          </div>
          {revisions.length === 0 ? (
            <p className="text-slate-400 text-[11px]">No live edits applied yet.</p>
          ) : (
            revisions.map((rev) => (
              <div
                key={rev.id}
                className="flex items-center justify-between gap-2 py-1 border-b border-cyan-500/10 last:border-b-0"
              >
                <div className="min-w-0">
                  <div className="font-mono text-[11px] text-white truncate">{rev.file_path}</div>
                  <div className="text-[10px] text-slate-400 truncate">{rev.summary}</div>
                </div>
                {rev.reverted ? (
                  <span className="text-[10px] font-mono text-slate-400 shrink-0">Reverted</span>
                ) : (
                  <button
                    type="button"
                    disabled={revertingId === rev.id}
                    onClick={() => void handleRevertRevision(rev.id)}
                    className="flex items-center gap-1 px-2 py-0.5 rounded border border-amber-400/45 bg-amber-500/15 text-amber-200 text-[10px] cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Revert</span>
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* Main Content Body */}
      {mode === 'preview-changes' ? (
        <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-3">
          {/* Preview Changes Header & Status Filter */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-cyan-500/20">
            <div>
              <h4 className="text-xs font-semibold text-white">
                Staged Source Modifications (Approval Gate)
              </h4>
              <p className="text-[11px] text-slate-400">
                Inspect every diff below before writing to your local files.
              </p>
            </div>
            <div className="flex items-center p-0.5 rounded-lg border border-cyan-500/25 bg-[#030916]">
              {(
                [
                  ['pending', `Pending (${pendingProposals.length})`],
                  ['applied', `Applied (${allProposals.filter((p) => p.status === 'applied').length})`],
                  ['rejected', `Rejected (${allProposals.filter((p) => p.status === 'rejected').length})`],
                  ['all', `All (${allProposals.length})`],
                ] as const
              ).map(([tabId, label]) => (
                <button
                  key={tabId}
                  type="button"
                  onClick={() => setProposalFilter(tabId)}
                  className={`px-2 py-1 rounded text-[10px] font-medium tabular-nums cursor-pointer whitespace-nowrap ${
                    proposalFilter === tabId
                      ? 'bg-cyan-500/20 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Latest AI Response Summary in Preview Mode */}
          {latestPreviewReply && (
            <div className="rounded-lg border border-cyan-500/25 bg-[#061326]/90 p-2.5 space-y-1.5">
              <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                <span>
                  {latestPreviewReply.providerId?.toUpperCase() || 'AI'} ·{' '}
                  {latestPreviewReply.modelId || ''}
                </span>
                <span>{latestPreviewReply.createdAt}</span>
              </div>
              <div className="text-xs text-slate-100 whitespace-pre-wrap leading-relaxed">
                {latestPreviewReply.content}
              </div>
              {latestPreviewReply.inspectedFiles && latestPreviewReply.inspectedFiles.length > 0 && (
                <div className="text-[10px] font-mono text-slate-400 pt-1 border-t border-cyan-500/15">
                  Inspected: {latestPreviewReply.inspectedFiles.join(' · ')}
                </div>
              )}
            </div>
          )}

          {/* Staged Proposals Queue */}
          {filteredProposals.length === 0 ? (
            <div className="py-6 flex flex-col items-center justify-center text-center px-3 space-y-3">
              <GitCompare className="w-7 h-7 text-amber-300/85" />
              <div className="space-y-1">
                <h4 className="text-sm font-semibold text-white">
                  {proposalFilter === 'pending'
                    ? 'No Pending Code Changes Yet'
                    : 'No Code Proposals in This View'}
                </h4>
                <p className="text-xs text-slate-300 leading-relaxed max-w-sm">
                  Ask your selected AI below to modify any local source file in the app. Proposed
                  diffs appear here for review and stay off disk until you click{' '}
                  <strong className="text-emerald-200">Approve &amp; Apply</strong>.
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-1.5">
                {[
                  'Change the Quick Note placeholder text in BottomCenterStrip.tsx to be shorter',
                  'Add a subtle tooltip to the Focus toggle in TopHeader.tsx',
                  'Explain what files handle local search indexing without changing code',
                ].map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => setDraft(prompt)}
                    className="px-2.5 py-1.5 rounded-lg border border-cyan-500/30 bg-[#061428] hover:border-cyan-400 text-[11px] text-cyan-100 text-left cursor-pointer"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredProposals.map((prop) => renderProposalCard(prop, false))}
            </div>
          )}
        </div>
      ) : (
        /* Messages Area (AI Chat & Troubleshoot Modes) */
        <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-3">
          {activeMessages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-3 space-y-3">
              {mode === 'troubleshoot' ? (
                <>
                  <Wrench className="w-7 h-7 text-amber-300/85" />
                  <div className="space-y-1">
                    <h4 className="text-sm font-semibold text-white">
                      Live Program Troubleshooting (Approval Required)
                    </h4>
                    <p className="text-xs text-slate-300 leading-relaxed max-w-sm">
                      Ask your selected AI to inspect live files, diagnose errors, or propose fixes.
                      Any proposed code edit displays a diff and waits for your explicit{' '}
                      <strong className="text-emerald-200">Approve &amp; Apply</strong> click.
                    </p>
                  </div>
                  <div className="flex flex-wrap justify-center gap-1.5">
                    {[
                      'Inspect why my active AI provider is failing and suggest a fix',
                      'Check src/components/TopHeader.tsx and explain what buttons exist',
                      'Update the Quick Note placeholder text cleanly',
                    ].map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => setDraft(prompt)}
                        className="px-2.5 py-1.5 rounded-lg border border-cyan-500/30 bg-[#061428] hover:border-cyan-400 text-[11px] text-cyan-100 text-left cursor-pointer"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <Sparkles className="w-7 h-7 text-cyan-300/85" />
                  <div className="space-y-1">
                    <h4 className="text-sm font-semibold text-white">
                      Talk Straight From Second Brain OS
                    </h4>
                    <p className="text-xs text-slate-300 leading-relaxed max-w-sm">
                      Chat directly with{' '}
                      <strong className="text-cyan-200">{activeBackendTarget.displayName}</strong>{' '}
                      without leaving your map or workspace. Toggle{' '}
                      <strong className="text-white">Include Vault Notes</strong> anytime for grounded
                      note answers, or switch to{' '}
                      <strong className="text-amber-200">Preview Changes</strong> to stage local code
                      modifications for your approval.
                    </p>
                  </div>
                </>
              )}
            </div>
          ) : (
            activeMessages.map((msg, idx) => (
              <div
                key={msg.id}
                className={`rounded-lg p-3 border space-y-2 ${
                  msg.role === 'user'
                    ? 'border-cyan-500/35 bg-cyan-500/10 ml-5'
                    : 'border-cyan-500/20 bg-[#061326]/95 mr-2'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-400">
                  <span>
                    {msg.role === 'user'
                      ? 'YOU'
                      : `${msg.providerId?.toUpperCase() || 'AI'} · ${msg.modelId || ''}`}
                  </span>
                  <div className="flex items-center gap-2">
                    {msg.role === 'assistant' && mode === 'chat' && (
                      <button
                        type="button"
                        onClick={() => void handleSaveAsNote(msg, idx)}
                        className="inline-flex items-center gap-1 text-emerald-300 hover:text-emerald-200 cursor-pointer"
                      >
                        <BookmarkPlus className="w-3 h-3" />
                        <span>Save note</span>
                      </button>
                    )}
                    <span>{msg.createdAt}</span>
                  </div>
                </div>

                <div className="text-xs text-slate-100 whitespace-pre-wrap leading-relaxed">
                  {msg.content}
                </div>

                {msg.inspectedFiles && msg.inspectedFiles.length > 0 && (
                  <div className="text-[10px] font-mono text-slate-400 pt-1 border-t border-cyan-500/15">
                    Inspected: {msg.inspectedFiles.join(' · ')}
                  </div>
                )}

                {msg.suggestedCommands && msg.suggestedCommands.length > 0 && (
                  <div className="p-2 rounded border border-cyan-500/20 bg-[#030916] space-y-1">
                    <div className="flex items-center gap-1 text-[10px] font-semibold text-cyan-300 uppercase">
                      <Terminal className="w-3 h-3" />
                      <span>Suggested Terminal Steps</span>
                    </div>
                    {msg.suggestedCommands.map((cmd, i) => (
                      <div key={i} className="font-mono text-[11px] text-slate-200">
                        {cmd}
                      </div>
                    ))}
                  </div>
                )}

                {/* Staged Code Change Approval Cards */}
                {msg.proposalIds &&
                  msg.proposalIds.map((pid) => {
                    const prop = proposalsById[pid];
                    if (!prop) return null;
                    return renderProposalCard(prop, true);
                  })}
              </div>
            ))
          )}
          <div ref={messagesEndRef} />
        </div>
      )}

      {/* Inline Cloud Confirmation Card */}
      {cloudConfirm && (
        <div className="mx-3 mb-2 p-3 rounded-lg border border-amber-400/45 bg-[#081529] space-y-2 text-xs">
          <div className="flex items-start gap-2 text-amber-200">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-white">
                Confirm sending {cloudConfirm.mode === 'chat' ? 'request' : 'program source files'} to{' '}
                {cloudConfirm.providerName}
              </div>
              <div className="text-[11px] text-slate-300 mt-0.5">
                Model: {cloudConfirm.modelId} · Scope: {cloudConfirm.items.join(', ')}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setCloudConfirm(null);
                onSelectBackendEngine('ollama', 'qwen3:4b');
              }}
              className="px-2.5 py-1 rounded border border-emerald-400/45 text-emerald-200 text-[11px] cursor-pointer whitespace-nowrap"
            >
              Use Local Ollama
            </button>
            <button
              type="button"
              onClick={() => setCloudConfirm(null)}
              className="px-2.5 py-1 rounded border border-slate-600 text-slate-300 text-[11px] cursor-pointer whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleSend(true)}
              className="px-3 py-1 rounded bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold text-[11px] cursor-pointer whitespace-nowrap"
            >
              Confirm &amp; Send
            </button>
          </div>
        </div>
      )}

      {/* Feedback & Preserved Input Box */}
      <div className="p-3 border-t border-cyan-500/20 bg-[#051022] space-y-2">
        {errorBanner && (
          <div className="p-2 rounded border border-rose-400/40 bg-rose-500/10 text-[11px] text-rose-200 flex items-start justify-between gap-2">
            <div className="flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-300" />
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
        {verifyMessage && (
          <div className="p-2 rounded border border-cyan-400/35 bg-cyan-500/10 text-[11px] text-cyan-100 flex items-start justify-between gap-2">
            <span>{verifyMessage}</span>
            <button
              type="button"
              onClick={() => setVerifyMessage(null)}
              className="text-cyan-200 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {infoNotice && (
          <div className="p-2 rounded border border-emerald-400/35 bg-emerald-500/10 text-[11px] text-emerald-200 flex items-center justify-between gap-2">
            <span>{infoNotice}</span>
            <button
              type="button"
              onClick={() => setInfoNotice(null)}
              className="text-emerald-200 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="flex items-end gap-2">
          <textarea
            ref={textareaRef}
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend(false);
              }
            }}
            placeholder={
              mode === 'preview-changes'
                ? 'Describe a code change to preview on local source files (requires Approve & Apply before editing disk)...'
                : mode === 'troubleshoot'
                  ? 'Describe an issue or program tweak (Enter asks selected AI; edits wait for your approval)...'
                  : `Talk with ${activeBackendTarget.displayName}... (Enter sends, Shift+Enter newline)`
            }
            className="flex-1 px-2.5 py-2 rounded-lg border border-cyan-500/35 bg-[#030916] text-xs text-white placeholder-slate-400 focus:outline-none focus:border-cyan-300 resize-none"
          />
          <button
            type="button"
            disabled={sending || !draft.trim()}
            onClick={() => void handleSend(false)}
            className="px-3 py-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-45 text-[#031020] font-semibold text-xs flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
          >
            {sending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            <span>{mode === 'preview-changes' ? 'Propose' : 'Send'}</span>
          </button>
        </div>
      </div>
      </div>
    </>
  );
};
