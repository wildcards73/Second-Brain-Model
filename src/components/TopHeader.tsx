import React, { useEffect, useMemo, useState, useRef } from 'react';
import {
  Brain,
  ChevronDown,
  Globe,
  HardDrive,
  Search,
  Send,
  Crosshair,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Loader2,
  X,
  LayoutGrid,
  Lock,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  AiProvider,
  BackendProviderId,
  BrainNode,
  LifeDomain,
  ProviderModelOption,
  ProviderStatusItem,
  SecurityStatusInfo,
} from '../types/brain';
import type { SelectedBackendTarget } from '../utils/aiProviderSync';

interface TopHeaderProps {
  motto: string;
  onUpdateMotto: (motto: string) => void;
  focusMode: boolean;
  onToggleFocusMode: () => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onSubmitQuery: (query: string) => void;
  isQueryingAI: boolean;
  onOpenDomainsModal: () => void;
  onOpenQuickCapture: () => void;
  nodes: BrainNode[];
  domains: LifeDomain[];
  onSelectNode: (nodeId: string) => void;
  activeProvider?: AiProvider;
  aiProviders?: AiProvider[];
  backendStatuses?: ProviderStatusItem[];
  activeBackendTarget?: SelectedBackendTarget;
  onSelectBackendEngine?: (
    providerId: BackendProviderId,
    modelId: string,
    customBaseUrl?: string
  ) => void;
  onSelectProvider?: (providerId: string) => void;
  onOpenAiProviders?: () => void;
  onRescanLocalModels?: () => Promise<void> | void;
  securityStatus?: SecurityStatusInfo | null;
  onOpenSecurity?: () => void;
  onLockNow?: () => void;
}

export const TopHeader: React.FC<TopHeaderProps> = ({
  motto,
  onUpdateMotto,
  focusMode,
  onToggleFocusMode,
  searchQuery,
  onSearchChange,
  onSubmitQuery,
  isQueryingAI,
  onOpenDomainsModal,
  onOpenQuickCapture,
  nodes,
  domains,
  onSelectNode,
  activeProvider,
  aiProviders = [],
  backendStatuses = [],
  activeBackendTarget,
  onSelectBackendEngine,
  onSelectProvider,
  onOpenAiProviders,
  onRescanLocalModels,
  securityStatus,
  onOpenSecurity,
  onLockNow,
}) => {
  const [now, setNow] = useState(() => new Date());
  const [editingMotto, setEditingMotto] = useState(false);
  const [mottoDraft, setMottoDraft] = useState(motto);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [aiDropdownOpen, setAiDropdownOpen] = useState(false);
  const [aiFilter, setAiFilter] = useState('');
  const [rescanningLocal, setRescanningLocal] = useState(false);
  const searchWrapRef = useRef<HTMLDivElement>(null);
  const aiDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    setMottoDraft(motto);
  }, [motto]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
      if (aiDropdownRef.current && !aiDropdownRef.current.contains(e.target as Node)) {
        setAiDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const dateLabel = now.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  const timeLabel = now.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });

  const trimmed = searchQuery.trim().toLowerCase();
  const matchingNodes = trimmed
    ? nodes
        .filter(
          (n) =>
            n.title.toLowerCase().includes(trimmed) ||
            n.summary.toLowerCase().includes(trimmed) ||
            n.tags.some((t) => t.toLowerCase().includes(trimmed))
        )
        .slice(0, 6)
    : [];

  const getDomainColor = (domainId: string) =>
    domains.find((d) => d.id === domainId)?.color ?? '#38bdf8';

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setDropdownOpen(false);
    onSubmitQuery(searchQuery.trim());
  };

  const activeBackendId = activeBackendTarget?.providerId;
  const activeBackendStatus = backendStatuses.find((s) => s.id === activeBackendId);
  const isLocalSelected = activeBackendTarget?.canExecuteViaBackend
    ? activeBackendStatus
      ? activeBackendStatus.locality === 'local'
      : activeBackendId === 'ollama' || activeBackendId === 'custom' || activeBackendId === 'hermes'
    : activeProvider?.category === 'local';

  const matchedActiveModel = activeBackendStatus?.models.find(
    (m) => m.id === activeBackendTarget?.modelId
  );
  const primaryAiLabel = activeBackendTarget?.canExecuteViaBackend
    ? activeBackendId === 'ollama'
      ? 'Local AI'
      : activeBackendId === 'custom'
        ? matchedActiveModel?.runtimeName || 'Local AI'
        : activeBackendStatus?.name || activeProvider?.name || activeBackendId
    : activeProvider?.name || 'Local AI';

  const secondaryAiLabel = activeBackendTarget?.canExecuteViaBackend
    ? activeBackendTarget.modelId
    : activeProvider?.modelLabel || 'Web Handoff';

  const filteredBackendGroups = useMemo(() => {
    const q = aiFilter.trim().toLowerCase();
    return backendStatuses
      .map((st) => ({
        provider: st,
        models: st.models.filter(
          (m) =>
            !q ||
            m.label.toLowerCase().includes(q) ||
            m.id.toLowerCase().includes(q) ||
            (m.runtimeName && m.runtimeName.toLowerCase().includes(q)) ||
            (m.notes && m.notes.toLowerCase().includes(q)) ||
            st.name.toLowerCase().includes(q)
        ),
      }))
      .filter((g) => g.models.length > 0);
  }, [backendStatuses, aiFilter]);

  const extraRouterProviders = useMemo(() => {
    const q = aiFilter.trim().toLowerCase();
    const mappedIds = new Set(['local-agents', 'ollama', 'gemini', 'chatgpt', 'openai', 'claude', 'anthropic']);
    return aiProviders.filter(
      (p) =>
        !mappedIds.has(p.id.toLowerCase()) &&
        (!q || p.name.toLowerCase().includes(q) || p.vendor.toLowerCase().includes(q))
    );
  }, [aiProviders, aiFilter]);

  const handlePickBackendModel = (model: ProviderModelOption) => {
    onSelectBackendEngine?.(model.providerId, model.id, model.baseUrl);
    setAiDropdownOpen(false);
    setAiFilter('');
  };

  const handleRescanClick = async () => {
    if (!onRescanLocalModels || rescanningLocal) return;
    setRescanningLocal(true);
    try {
      await onRescanLocalModels();
    } finally {
      setRescanningLocal(false);
    }
  };

  return (
    <header className="shrink-0 relative z-30 flex flex-wrap xl:flex-nowrap items-center justify-between gap-3 px-4 py-2.5 border-b border-cyan-500/25 bg-[#040a17]/95 backdrop-blur-md">
      {/* Left Brand Mark + AI Selection Dropdown */}
      <div className="flex items-center gap-3 shrink-0">
        <div className="flex items-center gap-3 shrink-0">
          <div className="relative flex items-center justify-center w-10 h-10 rounded-lg border border-cyan-400/45 bg-cyan-500/10 shadow-[0_0_18px_rgba(56,189,248,0.28)]">
            <Brain className="w-6 h-6 text-cyan-300" />
          </div>
          <div className="leading-tight">
            <h1
              className="text-lg md:text-xl font-bold tracking-[0.12em] text-white whitespace-nowrap"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              SECOND BRAIN OS
            </h1>
            <p className="text-[10px] tracking-[0.18em] text-cyan-300/85 font-medium whitespace-nowrap">
              KNOW MORE. THINK DEEPER. GO FURTHER.
            </p>
          </div>
        </div>

        {/* AI Selection Dropdown (between Second Brain OS and Search Entry) */}
        <div ref={aiDropdownRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() => setAiDropdownOpen((v) => !v)}
            title={`Active AI: ${primaryAiLabel} (${secondaryAiLabel})`}
            aria-label="Select active AI model"
            className="flex items-center gap-2 h-11 px-3 rounded-lg border border-cyan-500/35 bg-[#071326]/95 hover:border-cyan-400/75 hover:bg-cyan-500/10 transition-colors cursor-pointer whitespace-nowrap"
          >
            {isLocalSelected ? (
              <HardDrive className="w-4 h-4 text-emerald-300 shrink-0" />
            ) : (
              <Globe className="w-4 h-4 text-amber-300 shrink-0" />
            )}
            <div className="text-left leading-tight max-w-[140px]">
              <div className="text-[11px] font-semibold text-white truncate">
                {primaryAiLabel}
              </div>
              <div className="text-[10px] font-mono text-cyan-300/85 truncate">
                {secondaryAiLabel}
              </div>
            </div>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          </button>

          {aiDropdownOpen && (
            <div className="absolute left-0 top-12 z-50 w-96 max-h-[26rem] flex flex-col rounded-lg border border-cyan-400/50 bg-[#040d1d] shadow-[0_18px_48px_rgba(0,0,0,0.92)] overflow-hidden">
              <div className="p-2 border-b border-cyan-500/20 flex items-center gap-2 bg-[#061224]">
                <Search className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                <input
                  type="text"
                  value={aiFilter}
                  onChange={(e) => setAiFilter(e.target.value)}
                  placeholder="Filter AI engines or local models..."
                  className="w-full bg-transparent text-xs text-white placeholder:text-slate-400 focus:outline-none"
                  autoFocus
                />
                {onRescanLocalModels && (
                  <button
                    type="button"
                    onClick={() => void handleRescanClick()}
                    disabled={rescanningLocal}
                    title="Rescan machine for installed & running local models"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-cyan-500/35 bg-[#040c1a] hover:border-cyan-300 text-[10px] font-medium text-cyan-200 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${rescanningLocal ? 'animate-spin' : ''}`} />
                    <span>{rescanningLocal ? 'Scanning...' : 'Rescan'}</span>
                  </button>
                )}
              </div>

              <div className="overflow-y-auto p-1.5 space-y-2">
                {filteredBackendGroups.length > 0 ? (
                  filteredBackendGroups.map(({ provider, models }) => (
                    <div key={provider.id} className="space-y-1">
                      <div className="px-2 py-1 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400 bg-[#07152b]/80 rounded">
                        <span className="flex items-center gap-1.5">
                          {provider.locality === 'local' ? (
                            <HardDrive className="w-3 h-3 text-emerald-300" />
                          ) : (
                            <Globe className="w-3 h-3 text-amber-300" />
                          )}
                          <span>
                            {provider.id === 'ollama'
                              ? 'Local AI (Ollama)'
                              : provider.id === 'custom'
                                ? 'Local Runtimes & Disk Models'
                                : provider.name}
                          </span>
                        </span>
                        <span className="font-mono text-[9px]">
                          {provider.verified
                            ? 'Verified'
                            : provider.credentialsConfigured
                              ? 'Configured'
                              : provider.locality === 'local'
                                ? 'Local'
                                : 'No Key'}
                        </span>
                      </div>
                      {models.map((m) => {
                        const isSelected =
                          activeBackendTarget?.canExecuteViaBackend &&
                          m.providerId === activeBackendTarget.providerId &&
                          m.id === activeBackendTarget.modelId &&
                          (!m.baseUrl ||
                            m.providerId !== 'custom' ||
                            !activeBackendTarget.customBaseUrl ||
                            m.baseUrl === activeBackendTarget.customBaseUrl);
                        const statusLabel =
                          m.notes ||
                          (m.installedOnDisk ? 'Disk' : m.detected ? 'Detected' : 'Default');
                        return (
                          <button
                            key={`${m.providerId}-${m.baseUrl || 'default'}-${m.id}`}
                            type="button"
                            onClick={() => handlePickBackendModel(m)}
                            className={`w-full text-left px-2.5 py-1.5 rounded text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-cyan-500/20 text-white border border-cyan-400/45'
                                : 'text-slate-200 hover:bg-cyan-500/10 border border-transparent'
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
                  ))
                ) : (
                  aiProviders.map((p) => {
                    const isSelected = activeProvider?.id === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          onSelectProvider?.(p.id);
                          setAiDropdownOpen(false);
                        }}
                        className={`w-full text-left px-2.5 py-2 rounded text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-cyan-500/20 text-white border border-cyan-400/45'
                            : 'text-slate-200 hover:bg-cyan-500/10 border border-transparent'
                        }`}
                      >
                        <span className="font-medium truncate">{p.name}</span>
                        <span className="text-[10px] font-mono text-slate-400 shrink-0">
                          {p.category.toUpperCase()}
                        </span>
                      </button>
                    );
                  })
                )}

                {extraRouterProviders.length > 0 && (
                  <div className="space-y-1 pt-1 border-t border-cyan-500/15">
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Custom &amp; Web Handoff
                    </div>
                    {extraRouterProviders.map((p) => {
                      const isSelected = activeProvider?.id === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            onSelectProvider?.(p.id);
                            setAiDropdownOpen(false);
                          }}
                          className={`w-full text-left px-2.5 py-1.5 rounded text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-cyan-500/20 text-white border border-cyan-400/45'
                              : 'text-slate-200 hover:bg-cyan-500/10 border border-transparent'
                          }`}
                        >
                          <span className="truncate">{p.name}</span>
                          <span className="text-[10px] text-slate-400 shrink-0">{p.vendor}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {onOpenAiProviders && (
                <div className="p-1.5 border-t border-cyan-500/20 bg-[#061224]">
                  <button
                    type="button"
                    onClick={() => {
                      setAiDropdownOpen(false);
                      onOpenAiProviders();
                    }}
                    className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded border border-cyan-500/30 bg-[#040c1a] hover:border-cyan-400 text-[11px] font-medium text-cyan-200 cursor-pointer"
                  >
                    <SlidersHorizontal className="w-3 h-3" />
                    <span>Open AI Providers &amp; Keys</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Center Command Omnibar + Flanking HUD Tiles */}
      <div className="flex items-center gap-2.5 flex-1 max-w-2xl mx-auto min-w-[280px]">
        {/* Left flanking DOMAINS button */}
        <button
          type="button"
          onClick={onOpenDomainsModal}
          title="Manage Life Domains"
          className="hidden sm:flex flex-col items-center justify-center w-14 h-11 rounded-lg border border-cyan-500/30 bg-[#071326]/90 hover:border-cyan-400/70 hover:bg-cyan-500/10 transition-colors shrink-0 cursor-pointer"
        >
          <LayoutGrid className="w-4 h-4 text-cyan-300" />
          <span className="text-[9px] tracking-wider text-cyan-200/80 mt-0.5 font-medium">
            DOMAINS
          </span>
        </button>

        {/* Central Search & Objective Omnibar */}
        <div ref={searchWrapRef} className="relative flex-1">
          <form
            onSubmit={handleFormSubmit}
            className="flex items-center gap-2 h-11 px-3.5 rounded-full border border-cyan-400/45 bg-[#061224]/95 shadow-[0_0_20px_rgba(14,165,233,0.12)] focus-within:border-cyan-300 focus-within:shadow-[0_0_24px_rgba(56,189,248,0.25)] transition-all"
          >
            <Search className="w-4 h-4 text-cyan-300/80 shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onFocus={() => setDropdownOpen(true)}
              onChange={(e) => {
                onSearchChange(e.target.value);
                setDropdownOpen(true);
              }}
              placeholder={`Ask ${primaryAiLabel}, or give an objective...`}
              className="w-full bg-transparent text-sm text-slate-100 placeholder:text-slate-400 focus:outline-none"
              aria-label="Ask anything, or give an objective"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  onSearchChange('');
                  setDropdownOpen(false);
                }}
                className="p-1 text-slate-400 hover:text-slate-200 cursor-pointer"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="submit"
              disabled={isQueryingAI || !searchQuery.trim()}
              title="Run AI query or objective"
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-cyan-500/20 hover:bg-cyan-500/35 border border-cyan-400/40 text-cyan-200 text-xs font-medium disabled:opacity-40 transition-colors shrink-0 cursor-pointer"
            >
              {isQueryingAI ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span className="hidden md:inline">Ask</span>
            </button>
          </form>

          <p className="hidden lg:block text-center text-[10px] text-slate-400 mt-1 tracking-wide">
            Search across your notes, files, tasks, conversations, and AI synthesis
          </p>

          {/* Live Search & AI Dispatch Dropdown */}
          {dropdownOpen && trimmed.length > 0 && (
            <div className="absolute left-0 right-0 top-12 z-50 rounded-lg border border-cyan-400/40 bg-[#061123]/98 shadow-2xl p-2 backdrop-blur-xl">
              <div className="flex items-center justify-between px-2 py-1 text-[11px] text-cyan-300/80 border-b border-cyan-500/20 mb-1">
                <span>Matching Knowledge Nodes ({matchingNodes.length})</span>
                <button
                  type="button"
                  onClick={handleFormSubmit}
                  className="inline-flex items-center gap-1 text-cyan-300 hover:text-cyan-100 font-medium cursor-pointer"
                >
                  <Sparkles className="w-3 h-3" />
                  <span>Ask Second Brain AI</span>
                </button>
              </div>
              {matchingNodes.length > 0 ? (
                <ul className="space-y-1 max-h-60 overflow-y-auto">
                  {matchingNodes.map((node) => (
                    <li key={node.id}>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectNode(node.id);
                          setDropdownOpen(false);
                        }}
                        className="w-full text-left flex items-center justify-between gap-3 px-2.5 py-1.5 rounded-md hover:bg-cyan-500/15 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: getDomainColor(node.domainId) }}
                          />
                          <span className="text-xs font-medium text-slate-100 truncate">
                            {node.title}
                          </span>
                          <span className="text-[11px] text-slate-400 truncate">
                            {node.summary}
                          </span>
                        </div>
                        <span className="text-[10px] font-mono text-cyan-300/75 shrink-0">
                          {node.links.length} links
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="px-3 py-3 text-xs text-slate-400 flex items-center justify-between">
                  <span>No direct node match. Press Enter or click Ask to synthesize with AI.</span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right flanking CAPTURE / FOCUS button */}
        <button
          type="button"
          onClick={onOpenQuickCapture}
          title="Quick Capture New Knowledge Node"
          className="hidden sm:flex flex-col items-center justify-center w-14 h-11 rounded-lg border border-cyan-500/30 bg-[#071326]/90 hover:border-cyan-400/70 hover:bg-cyan-500/10 transition-colors shrink-0 cursor-pointer"
        >
          <Crosshair className="w-4 h-4 text-cyan-300" />
          <span className="text-[9px] tracking-wider text-cyan-200/80 mt-0.5 font-medium">
            CAPTURE
          </span>
        </button>
      </div>

      {/* Right Date/Clock/Focus + Motto Box */}
      <div className="flex items-center gap-3 shrink-0">
        <div className="text-right leading-tight">
          <div className="text-[11px] text-slate-300 font-medium whitespace-nowrap">
            {dateLabel}
          </div>
          <div className="text-lg font-mono font-bold text-white tabular-nums tracking-tight whitespace-nowrap">
            {timeLabel}
          </div>
          <button
            type="button"
            onClick={onToggleFocusMode}
            className={`text-[10px] font-mono tracking-wider font-semibold cursor-pointer transition-colors ${
              focusMode ? 'text-cyan-300 hover:text-cyan-200' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            FOCUS MODE: {focusMode ? 'ON' : 'OFF'}
          </button>
        </div>

        <div className="hidden 2xl:flex items-center border border-cyan-500/30 bg-[#061224]/85 rounded-lg px-3 py-2 max-w-[230px]">
          {editingMotto ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                onUpdateMotto(mottoDraft.trim() || motto);
                setEditingMotto(false);
              }}
              className="w-full"
            >
              <input
                autoFocus
                value={mottoDraft}
                onChange={(e) => setMottoDraft(e.target.value)}
                onBlur={() => {
                  onUpdateMotto(mottoDraft.trim() || motto);
                  setEditingMotto(false);
                }}
                className="w-full bg-transparent text-xs text-cyan-100 focus:outline-none border-b border-cyan-400/50"
              />
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setEditingMotto(true)}
              title="Click to edit personal motto"
              className="text-left text-xs text-slate-200/90 italic leading-snug hover:text-cyan-200 transition-colors cursor-pointer"
            >
              {motto}
            </button>
          )}
        </div>
        {onOpenSecurity && (
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onOpenSecurity}
              title="Security, Master Password & Local-Only AI Privacy Locks"
              className={`flex items-center gap-1.5 h-10 px-2.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                securityStatus?.policy?.blockAllCloudAi || securityStatus?.configured
                  ? 'border-emerald-400/45 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-100'
                  : 'border-cyan-500/35 bg-[#071326]/90 hover:border-cyan-400/70 text-cyan-100'
              }`}
            >
              {securityStatus?.configured || securityStatus?.policy?.blockAllCloudAi ? (
                <ShieldCheck className="w-4 h-4 text-emerald-300 shrink-0" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-amber-300 shrink-0" />
              )}
              <span className="hidden md:inline">
                {securityStatus?.policy?.blockAllCloudAi
                  ? 'Local-Only'
                  : securityStatus?.configured
                    ? 'Protected'
                    : 'Security'}
              </span>
            </button>

            {securityStatus?.configured && !securityStatus.locked && onLockNow && (
              <button
                type="button"
                onClick={onLockNow}
                title="Lock Second Brain OS now"
                aria-label="Lock Second Brain OS"
                className="flex items-center justify-center w-10 h-10 rounded-lg border border-amber-400/40 bg-amber-500/10 hover:bg-amber-500/25 text-amber-200 transition-colors cursor-pointer shrink-0"
              >
                <Lock className="w-4 h-4" />
              </button>
            )}
          </div>
        )}
      </div>
    </header>
  );
};
