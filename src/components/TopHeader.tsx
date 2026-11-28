import React, { useEffect, useState, useRef } from 'react';
import {
  Brain,
  Search,
  Send,
  Crosshair,
  LayoutGrid,
  Sparkles,
  Loader2,
  X,
} from 'lucide-react';
import { AiProvider, BrainNode, LifeDomain } from '../types/brain';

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
  onOpenAiRouter?: () => void;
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
  onOpenAiRouter,
}) => {
  const [now, setNow] = useState(() => new Date());
  const [editingMotto, setEditingMotto] = useState(false);
  const [mottoDraft, setMottoDraft] = useState(motto);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const searchWrapRef = useRef<HTMLDivElement>(null);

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

  return (
    <header className="flex flex-wrap xl:flex-nowrap items-center justify-between gap-3 px-4 py-2.5 border-b border-cyan-500/25 bg-[#040a17]/95 backdrop-blur-md">
      {/* Left Brand Mark matching reference */}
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
              placeholder={
                activeProvider
                  ? `Ask ${activeProvider.name}, or give an objective...`
                  : 'Ask anything, or give an objective...'
              }
              className="w-full bg-transparent text-sm text-slate-100 placeholder:text-slate-400 focus:outline-none"
              aria-label="Ask anything, or give an objective"
            />
            {activeProvider && onOpenAiRouter && (
              <button
                type="button"
                onClick={onOpenAiRouter}
                title={`Active AI Engine: ${activeProvider.name}. Click to shift engines.`}
                className="hidden md:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-cyan-500/25 bg-[#040c1a] hover:border-cyan-300 text-[10px] font-medium text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: activeProvider.accentColor }}
                />
                <span>{activeProvider.name}</span>
              </button>
            )}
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
      </div>
    </header>
  );
};
