import React from 'react';
import {
  Globe,
  Code2,
  CalendarRange,
  BookOpen,
  Database,
  Plus,
  Calendar,
  Mail,
  CheckSquare,
  FileText,
  Folder,
  MessageSquare,
  RefreshCw,
  Compass,
  Link2,
  TrendingUp,
  Lightbulb,
  Check,
  FolderSync,
} from 'lucide-react';
import { BrainAgent, BrainInsight, ContextSource } from '../types/brain';

interface RightSidebarProps {
  agents: BrainAgent[];
  contextSources: ContextSource[];
  insights: BrainInsight[];
  connectedFoldersCount: number;
  onOpenConnectFolder: () => void;
  onSelectAgent: (agent: BrainAgent) => void;
  onAssignObjective: () => void;
  onManageAgents: () => void;
  onToggleContextSource: (id: string) => void;
  onSyncAllSources: () => void;
  isSyncingSources: boolean;
  onSelectInsight: (insight: BrainInsight) => void;
  focusMode: boolean;
}

export const RightSidebar: React.FC<RightSidebarProps> = ({
  agents,
  contextSources,
  insights,
  connectedFoldersCount,
  onOpenConnectFolder,
  onSelectAgent,
  onAssignObjective,
  onManageAgents,
  onToggleContextSource,
  onSyncAllSources,
  isSyncingSources,
  onSelectInsight,
  focusMode,
}) => {
  const getAgentIcon = (id: string) => {
    switch (id) {
      case 'agent-research':
        return <Globe className="w-4 h-4 text-cyan-300" />;
      case 'agent-builder':
        return <Code2 className="w-4 h-4 text-emerald-300" />;
      case 'agent-planner':
        return <CalendarRange className="w-4 h-4 text-blue-300" />;
      case 'agent-learning':
        return <BookOpen className="w-4 h-4 text-purple-300" />;
      default:
        return <Database className="w-4 h-4 text-teal-300" />;
    }
  };

  const getSourceIcon = (name: string) => {
    switch (name) {
      case 'Calendar':
        return <Calendar className="w-3.5 h-3.5 text-cyan-300/80" />;
      case 'Emails':
        return <Mail className="w-3.5 h-3.5 text-cyan-300/80" />;
      case 'Tasks':
        return <CheckSquare className="w-3.5 h-3.5 text-cyan-300/80" />;
      case 'Notes':
        return <FileText className="w-3.5 h-3.5 text-cyan-300/80" />;
      case 'Files':
        return <Folder className="w-3.5 h-3.5 text-cyan-300/80" />;
      case 'Conversations':
        return <MessageSquare className="w-3.5 h-3.5 text-cyan-300/80" />;
      default:
        return <Globe className="w-3.5 h-3.5 text-cyan-300/80" />;
    }
  };

  const getInsightIcon = (index: number) => {
    const icons = [
      <Compass className="w-4 h-4 text-cyan-300 shrink-0" key="0" />,
      <Link2 className="w-4 h-4 text-purple-300 shrink-0" key="1" />,
      <TrendingUp className="w-4 h-4 text-emerald-300 shrink-0" key="2" />,
      <Lightbulb className="w-4 h-4 text-amber-300 shrink-0" key="3" />,
    ];
    return icons[index % icons.length];
  };

  return (
    <aside
      className={`flex flex-col gap-3 w-full lg:w-[275px] xl:w-[290px] shrink-0 transition-opacity duration-200 ${
        focusMode ? 'opacity-75 hover:opacity-100' : 'opacity-100'
      }`}
    >
      {/* AI AGENTS Panel */}
      <section className="hud-panel hud-panel-glow p-3.5 flex flex-col gap-2.5">
        <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2">
          <h2
            className="text-xs font-bold tracking-[0.14em] text-white"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            AI AGENTS
          </h2>
          <button
            type="button"
            onClick={onManageAgents}
            className="text-xs text-cyan-300 hover:text-cyan-100 font-medium cursor-pointer"
          >
            Manage
          </button>
        </div>

        <ul className="space-y-2">
          {agents.length === 0 ? (
            <li className="rounded-lg border border-cyan-500/20 bg-[#051022]/60 p-2.5 text-center space-y-2">
              <p className="text-[11px] text-slate-400">
                No custom agents yet.
              </p>
              <button
                type="button"
                onClick={onManageAgents}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-cyan-400/45 bg-cyan-500/15 hover:bg-cyan-500/25 text-[11px] font-medium text-cyan-100 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3 h-3" />
                <span>Create Agent</span>
              </button>
            </li>
          ) : (
            agents.map((agent) => (
            <li key={agent.id}>
              <button
                type="button"
                onClick={() => onSelectAgent(agent)}
                className="w-full text-left flex items-start gap-2.5 p-1.5 rounded-lg hover:bg-cyan-500/10 border border-transparent hover:border-cyan-500/25 transition-colors cursor-pointer"
              >
                <div className="w-8 h-8 rounded-lg border border-cyan-500/30 bg-[#061428] flex items-center justify-center shrink-0 mt-0.5">
                  {getAgentIcon(agent.id)}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white truncate">
                      {agent.name}
                    </span>
                    <span
                      className="text-[10px] font-medium whitespace-nowrap shrink-0"
                      style={{ color: agent.accentColor }}
                    >
                      {agent.status}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 truncate mt-0.5">
                    {agent.currentTask}
                  </p>
                </div>
              </button>
            </li>
            ))
          )}
        </ul>

        <button
          type="button"
          onClick={onAssignObjective}
          className="mt-1 w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg border border-cyan-400/45 bg-cyan-500/15 hover:bg-cyan-500/25 text-xs font-semibold text-cyan-100 transition-colors cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Assign New Objective</span>
        </button>
      </section>

      {/* CONTEXT ENGINE Panel */}
      <section className="hud-panel p-3.5 flex flex-col gap-2.5">
        <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2">
          <h2
            className="text-xs font-bold tracking-[0.14em] text-white"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            CONTEXT ENGINE
          </h2>
          <span className="text-[11px] text-cyan-300 font-medium">
            {isSyncingSources ? 'Syncing...' : 'Live'}
          </span>
        </div>

        <ul className="space-y-1.5">
          {contextSources.map((src) => (
            <li key={src.id}>
              <button
                type="button"
                onClick={() => onToggleContextSource(src.id)}
                className="w-full flex items-center justify-between gap-2 py-1 px-1 rounded hover:bg-cyan-500/10 transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-3.5 h-3.5 rounded border flex items-center justify-center shrink-0 ${
                      src.enabled
                        ? 'border-cyan-400 bg-cyan-500/25 text-cyan-200'
                        : 'border-slate-600 bg-transparent text-transparent'
                    }`}
                  >
                    <Check className="w-2.5 h-2.5 stroke-[3]" />
                  </span>
                  {getSourceIcon(src.name)}
                  <span
                    className={`text-xs truncate ${
                      src.enabled ? 'text-slate-200' : 'text-slate-500'
                    }`}
                  >
                    {src.name}
                  </span>
                </span>
                <span className="text-[11px] font-mono text-slate-400 tabular-nums whitespace-nowrap shrink-0">
                  {src.metricText}
                </span>
              </button>
            </li>
          ))}
        </ul>

        <div className="mt-1 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onOpenConnectFolder}
            className="flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg border border-cyan-400/45 bg-cyan-500/15 hover:bg-cyan-500/25 text-[11px] font-medium text-cyan-100 transition-colors cursor-pointer whitespace-nowrap"
          >
            <FolderSync className="w-3.5 h-3.5 shrink-0" />
            <span>
              {connectedFoldersCount > 0
                ? `Folders (${connectedFoldersCount})`
                : 'Connect Folder'}
            </span>
          </button>
          <button
            type="button"
            onClick={onSyncAllSources}
            disabled={isSyncingSources}
            className="flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg border border-cyan-500/35 bg-[#061428] hover:bg-cyan-500/15 text-[11px] font-medium text-cyan-200 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 shrink-0 ${isSyncingSources ? 'animate-spin' : ''}`}
            />
            <span>{isSyncingSources ? 'Syncing...' : 'Sync All'}</span>
          </button>
        </div>
      </section>

      {/* INSIGHTS Panel */}
      <section className="hud-panel p-3.5 flex-1 flex flex-col gap-2.5">
        <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2">
          <h2
            className="text-xs font-bold tracking-[0.14em] text-white"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            INSIGHTS
          </h2>
        </div>

        <ul className="space-y-2.5 overflow-y-auto pr-0.5">
          {insights.length === 0 ? (
            <li className="rounded-lg border border-cyan-500/15 bg-[#051022]/60 p-3 text-[11px] text-slate-400 leading-relaxed">
              Graph insights will appear here as you capture notes, connect folders, and synthesize ideas.
            </li>
          ) : (
            insights.map((ins, idx) => (
            <li key={ins.id}>
              <button
                type="button"
                onClick={() => onSelectInsight(ins)}
                className="w-full text-left flex items-start gap-2.5 p-2 rounded-lg border border-cyan-500/15 bg-[#051022]/70 hover:border-cyan-400/45 hover:bg-cyan-500/10 transition-colors cursor-pointer"
              >
                <div className="mt-0.5">{getInsightIcon(idx)}</div>
                <div className="min-w-0">
                  <p className="text-[11px] text-slate-200/90 leading-relaxed">
                    {ins.text}
                  </p>
                  <span className="inline-block text-[10px] text-cyan-300 font-medium mt-1">
                    {ins.ctaLabel} →
                  </span>
                </div>
              </button>
            </li>
            ))
          )}
        </ul>
      </section>
    </aside>
  );
};
