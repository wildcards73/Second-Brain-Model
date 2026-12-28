import {LearningAgent} from './LearningAgent';
import type { ApprovalFocus } from '../types/approvals';
import type { OrganizerBatch } from '../types/organizerChanges';
import React, { useState } from 'react';
import {
  CheckCircle2,
  Circle,
  Clock,
  FolderGit2,
  Bot,
  Pencil,
  Play,
  Plus,
  TrendingUp,
  Network,
  Target,
  Trash2,
  Calendar,
  Mail,
  CheckSquare,
  FileText,
  Folder,
  MessageSquare,
  Globe,
  RefreshCw,
  Compass,
  Link2,
  Lightbulb,
  Check,
  FolderSync,
} from 'lucide-react';
import {
  ActiveObjective,
  ActivityEvent,
  BackendProviderId,
  BrainAgent,
  BrainInsight,
  BrainNode,
  BrainProject,
  CenterTab,
  ContextSource,
  LifeDomain,
  UserProfile,
  SettingsSection,
  UpcomingItem,
} from '../types/brain';
import type { SelectedBackendTarget } from '../utils/aiProviderSync';
import { AskChatView } from './AskChatView';
import { VaultSearchView } from './VaultSearchView';
import { SourcesResearchView } from './SourcesResearchView';
import { AgentsWorkspace, type TaskProfileSelection, type TaskFocusRequest } from './HermesAgentCenter';

interface CenterSubViewsProps {
  activeTab: Exclude<CenterTab, 'home' | 'knowledge-map' | 'settings' | 'maintenance' | 'approvals'>;
  activities: ActivityEvent[];
  projects: BrainProject[];
  objectives: ActiveObjective[];
  agents: BrainAgent[];
  activeBackendTarget: SelectedBackendTarget;
  domains: LifeDomain[];
  nodes: BrainNode[];
  profile: UserProfile;
  openVaultPath?: string | null;
  onVaultChanged?: () => void;
  onOrganizerVaultChanged?: (batch:OrganizerBatch)=>void;
  onOpenSettings: (section: SettingsSection) => void;
  onOpenTasks: () => void;
  onOpenApprovals?: (focus?: ApprovalFocus)=>void;
  onCreateNote: () => void;
  onImportFiles: () => void;
  onScheduleBlock: () => void;
  upcoming: UpcomingItem[];
  agentVisible?: boolean;
  profileSelection?: TaskProfileSelection | null;
  onProfileSelectionHandled?: () => void;
  taskFocus?: TaskFocusRequest | null;
  onTaskFocusHandled?: () => void;
  onOpenVaultNote?: (relativePath: string) => void;
  onSelectBackendEngine?: (
    providerId: BackendProviderId,
    modelId: string,
    customBaseUrl?: string
  ) => void;
  onOpenLiveTroubleshoot?: () => void;
  onOpenPreviewChanges?: () => void;
  onSelectNode: (nodeId: string) => void;
  onToggleObjective: (id: string) => void;
  onAddObjective: (title: string) => void;
  onDeleteObjective: (id: string) => void;
  onAddProject: (project: Omit<BrainProject, 'id'>) => void;
  onToggleProject: (id: string) => void;
  onDeleteProject: (id: string) => void;
  onRunAgentPrompt: (agent: BrainAgent, prompt: string) => void;
  onAddAgent: (agent: { name: string; role: string; personality: string; accentColor: string }) => void;
  onUpdateAgent: (
    id: string,
    updates: { name: string; role: string; personality: string; accentColor: string }
  ) => void;
  onDeleteAgent: (id: string) => void;
  contextSources: ContextSource[];
  insights: BrainInsight[];
  connectedFoldersCount: number;
  onOpenConnectFolder: () => void;
  onToggleContextSource: (id: string) => void;
  onSyncAllSources: () => void;
  isSyncingSources: boolean;
  onSelectInsight: (insight: BrainInsight) => void;
}

export const CenterSubViews: React.FC<CenterSubViewsProps> = ({
  activeTab,
  activities,
  projects,
  objectives,
  agents,
  activeBackendTarget,
  domains,
  nodes,
  profile,
  openVaultPath,
  onVaultChanged,
  onOrganizerVaultChanged,
  onOpenSettings,
  onOpenTasks,
  onOpenApprovals,
  onCreateNote,
  onImportFiles,
  onScheduleBlock,
  upcoming,
  agentVisible,
  profileSelection,
  onProfileSelectionHandled,
  taskFocus,
  onTaskFocusHandled,
  onOpenVaultNote,
  onSelectBackendEngine,
  onOpenLiveTroubleshoot,
  onOpenPreviewChanges,
  onSelectNode,
  onToggleObjective,
  onAddObjective,
  onDeleteObjective,
  onAddProject,
  onToggleProject,
  onDeleteProject,
  onRunAgentPrompt,
  onAddAgent,
  onUpdateAgent,
  onDeleteAgent,
  contextSources,
  insights,
  connectedFoldersCount,
  onOpenConnectFolder,
  onToggleContextSource,
  onSyncAllSources,
  isSyncingSources,
  onSelectInsight,
}) => {
  const [newProjName, setNewProjName] = useState('');
  const [newProjSummary, setNewProjSummary] = useState('');
  const [showNewProj, setShowNewProj] = useState(false);
  const [newGoalTitle, setNewGoalTitle] = useState('');
  const [showNewGoal, setShowNewGoal] = useState(false);
  const [agentPromptDrafts, setAgentPromptDrafts] = useState<Record<string, string>>({});
  const [showNewAgent, setShowNewAgent] = useState(false);
  const [newAgentName, setNewAgentName] = useState('');
  const [newAgentRole, setNewAgentRole] = useState('');
  const [newAgentPersonality, setNewAgentPersonality] = useState('');
  const [newAgentColor, setNewAgentColor] = useState('#38bdf8');
  const [editingAgentId, setEditingAgentId] = useState<string | null>(null);
  const [editAgentName, setEditAgentName] = useState('');
  const [editAgentRole, setEditAgentRole] = useState('');
  const [editAgentPersonality, setEditAgentPersonality] = useState('');
  const [editAgentColor, setEditAgentColor] = useState('#38bdf8');

  const getDomain = (id: string) => domains.find((d) => d.id === id);

  if (activeTab === 'ask-chat') {
    return (
      <AskChatView
        controlledProviderId={
          activeBackendTarget.canExecuteViaBackend ? activeBackendTarget.providerId : undefined
        }
        controlledModelId={
          activeBackendTarget.canExecuteViaBackend ? activeBackendTarget.modelId : undefined
        }
        controlledCustomBaseUrl={activeBackendTarget.customBaseUrl}
        onSelectBackendEngine={onSelectBackendEngine}
        onVaultChanged={onVaultChanged}
        onOpenVaultNote={onOpenVaultNote}
        onOpenLiveTroubleshoot={onOpenLiveTroubleshoot}
        onOpenPreviewChanges={onOpenPreviewChanges}
      />
    );
  }

  if (activeTab === 'vault-search') {
    return (
      <VaultSearchView
        initialOpenPath={openVaultPath}
        onVaultChanged={onVaultChanged}
        onOpenStorageSettings={() => onOpenSettings('storage')}
        onCreateNote={onCreateNote}
        onImportFiles={onImportFiles}
      />
    );
  }

  if (activeTab === 'sources-web') {
    return (
      <SourcesResearchView
        activeBackendTarget={activeBackendTarget}
        onVaultChanged={onVaultChanged}
        onOpenVaultNote={onOpenVaultNote}
      />
    );
  }

  if (activeTab === 'timeline') {
    return (
      <div className="h-full overflow-y-auto p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-cyan-500/20 pb-3">
          <div>
            <h3 className="text-base font-semibold text-white">Timeline &amp; Schedule</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Chronological record of notes, agent syntheses, links, and completed milestones.
            </p>
          </div>
          <span className="text-xs font-mono text-cyan-300 tabular-nums">
            {activities.length} recent entries
          </span>
        </div>

        <section className="rounded-xl border border-cyan-500/20 bg-[#071322] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-white">Schedule blocks</h3>
            <button type="button" onClick={onScheduleBlock} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-cyan-400/45 bg-cyan-500/15 text-xs text-cyan-100 hover:border-cyan-300"><Plus className="size-3.5"/>Add schedule block</button>
          </div>
          {upcoming.length ? <ul className="space-y-2">{upcoming.map(item => <li key={item.id} className="flex items-center gap-3 rounded-lg border border-slate-700/50 px-3 py-2">
            <span className="font-mono text-xs text-cyan-200">{item.time}</span><span className="flex-1 min-w-0 text-sm break-words">{item.title}</span><span className="text-xs text-slate-400">{getDomain(item.domainId)?.name ?? item.domainId}{item.completed ? ' · Completed' : ''}</span>
          </li>)}</ul> : <p className="text-xs text-slate-400">No schedule blocks yet.</p>}
        </section>
        <h3 className="text-sm font-semibold text-white">Activity history</h3>

        <div className="space-y-2.5">
          {activities.length === 0 ? (
            <div className="rounded-lg border border-cyan-500/20 bg-[#051022]/60 px-4 py-6 text-center text-xs text-slate-400">
              No timeline activity yet. Notes, projects, objectives, and agent runs will appear here.
            </div>
          ) : (
            activities.map((act) => (
            <div
              key={act.id}
              onClick={() => act.nodeId && onSelectNode(act.nodeId)}
              className={`flex items-start justify-between gap-4 p-3 rounded-lg border border-cyan-500/20 bg-[#051022]/85 transition-colors ${
                act.nodeId ? 'hover:border-cyan-400/50 cursor-pointer' : ''
              }`}
            >
              <div className="flex items-start gap-3">
                <div className="flex items-center gap-1.5 font-mono text-xs text-cyan-300 tabular-nums mt-0.5 shrink-0">
                  <Clock className="w-3.5 h-3.5" />
                  <span>{act.time}</span>
                </div>
                <div>
                  <div className="text-sm font-semibold text-white">{act.title}</div>
                  <p className="text-xs text-slate-300/85 mt-0.5">{act.subtitle}</p>
                </div>
              </div>
              <span className="text-[11px] font-medium text-cyan-300/85 shrink-0">
                {act.category}
              </span>
            </div>
            ))
          )}
        </div>
      </div>
    );
  }

  if (activeTab === 'projects') {
    const isProjectCompleted = (proj: BrainProject) =>
      Boolean(proj.completed) || proj.status === 'Completed' || proj.status === 'Shipped';
    const activeProjects = projects.filter((p) => !isProjectCompleted(p));
    const completedProjects = projects.filter((p) => isProjectCompleted(p));

    const renderProjectCard = (proj: BrainProject) => {
      const domain = getDomain(proj.domainId);
      const completed = isProjectCompleted(proj);
      return (
        <div
          key={proj.id}
          className={`rounded-xl border p-4 flex flex-col gap-3 transition-colors ${
            completed
              ? 'border-cyan-500/20 bg-[#040c1a]/80 hover:border-cyan-400/40'
              : 'border-cyan-500/25 bg-[#051022]/85 hover:border-cyan-400/50'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => onToggleProject(proj.id)}
                title={completed ? 'Mark project active' : 'Mark project complete'}
                aria-label={completed ? `Reopen ${proj.name}` : `Mark ${proj.name} complete`}
                className="shrink-0 text-slate-400 hover:text-cyan-300 transition-colors cursor-pointer"
              >
                {completed ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-300" />
                ) : (
                  <Circle className="w-4 h-4 text-slate-400 hover:text-cyan-300" />
                )}
              </button>
              <FolderGit2 className="w-4 h-4 text-orange-300 shrink-0" />
              <h4
                className={`text-sm font-semibold truncate ${
                  completed ? 'text-slate-300 line-through' : 'text-white'
                }`}
              >
                {proj.name}
              </h4>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span
                className={`text-[11px] font-mono tabular-nums ${
                  completed ? 'text-emerald-300' : 'text-cyan-300'
                }`}
              >
                {proj.status} · {proj.progress}%
              </span>
              <button
                type="button"
                onClick={() => onToggleProject(proj.id)}
                className="px-2 py-0.5 rounded border border-cyan-500/30 hover:border-cyan-300 text-[11px] font-medium text-cyan-200 hover:text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {completed ? 'Reopen' : 'Complete'}
              </button>
              <button
                type="button"
                onClick={() => onDeleteProject(proj.id)}
                title={`Remove "${proj.name}"`}
                aria-label={`Remove ${proj.name}`}
                className="p-1 rounded border border-transparent hover:border-rose-500/40 hover:bg-rose-500/10 text-slate-400 hover:text-rose-300 transition-colors cursor-pointer shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          <p className="text-xs text-slate-300/85 leading-relaxed">{proj.summary}</p>
          <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${proj.progress}%`,
                backgroundColor: completed ? '#34d399' : (domain?.color ?? '#fb923c'),
              }}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1">
            <span className="truncate">Next: {proj.nextMilestone}</span>
            {proj.linkedNodeIds[0] && (
              <button
                type="button"
                onClick={() => onSelectNode(proj.linkedNodeIds[0])}
                className="text-cyan-300 hover:text-cyan-100 font-medium cursor-pointer whitespace-nowrap shrink-0"
              >
                Open Node →
              </button>
            )}
          </div>
        </div>
      );
    };

    return (
      <div className="h-full overflow-y-auto p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-cyan-500/20 pb-3">
          <div>
            <h3 className="text-base font-semibold text-white">Active Builds &amp; Projects</h3>
            <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
              Connected execution tracks · {activeProjects.length} active · {completedProjects.length} completed
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowNewProj((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-cyan-400/45 bg-cyan-500/15 hover:bg-cyan-500/25 text-xs font-semibold text-cyan-100 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Project</span>
          </button>
        </div>

        {showNewProj && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!newProjName.trim()) return;
              onAddProject({
                name: newProjName.trim(),
                domainId: 'projects',
                status: 'Active',
                progress: 15,
                summary: newProjSummary.trim() || 'Newly initialized project track.',
                linkedNodeIds: ['hub-projects'],
                nextMilestone: 'Define initial architecture spec',
              });
              setNewProjName('');
              setNewProjSummary('');
              setShowNewProj(false);
            }}
            className="p-3.5 rounded-lg border border-cyan-400/40 bg-[#061428] grid grid-cols-1 md:grid-cols-3 gap-2.5"
          >
            <input
              type="text"
              value={newProjName}
              onChange={(e) => setNewProjName(e.target.value)}
              placeholder="Project name..."
              className="rounded border border-cyan-500/30 bg-[#040d1d] px-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-300"
            />
            <input
              type="text"
              value={newProjSummary}
              onChange={(e) => setNewProjSummary(e.target.value)}
              placeholder="Short summary..."
              className="rounded border border-cyan-500/30 bg-[#040d1d] px-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-300"
            />
            <button
              type="submit"
              className="rounded bg-cyan-500/25 hover:bg-cyan-500/40 border border-cyan-400/50 text-xs font-semibold text-cyan-100 py-1.5 px-3 cursor-pointer whitespace-nowrap shrink-0"
            >
              Create Project
            </button>
          </form>
        )}

        {/* Active Projects */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-xs font-semibold tracking-wider text-cyan-200 uppercase">
            <span>Active Projects</span>
            <span className="font-mono text-cyan-300 tabular-nums">{activeProjects.length}</span>
          </div>
          {activeProjects.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {activeProjects.map(renderProjectCard)}
            </div>
          ) : (
            <div className="rounded-lg border border-cyan-500/20 bg-[#051022]/60 px-4 py-4 text-xs text-slate-400">
              No active projects remaining. Create a new project above or reopen a completed project.
            </div>
          )}
        </div>

        {/* Completed Projects */}
        <div className="space-y-2.5 pt-2 border-t border-cyan-500/20">
          <div className="flex items-center justify-between text-xs font-semibold tracking-wider text-slate-300 uppercase">
            <span>Completed</span>
            <span className="font-mono text-emerald-300 tabular-nums">{completedProjects.length}</span>
          </div>
          {completedProjects.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {completedProjects.map(renderProjectCard)}
            </div>
          ) : (
            <div className="rounded-lg border border-cyan-500/15 bg-[#040c1a]/60 px-4 py-3 text-xs text-slate-400">
              Completed or shipped projects appear here.
            </div>
          )}
        </div>
      </div>
    );
  }

  if (activeTab === 'goals') {
    const activeGoals = objectives.filter((o) => !o.completed);
    const completedGoals = objectives.filter((o) => o.completed);

    return (
      <div className="h-full overflow-y-auto p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-cyan-500/20 pb-3">
          <div>
            <h3 className="text-base font-semibold text-white">Mission &amp; Strategic Objectives</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              North Star: {profile.missionTitle} · {activeGoals.length} active · {completedGoals.length} completed
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowNewGoal((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-cyan-400/45 bg-cyan-500/15 hover:bg-cyan-500/25 text-xs font-semibold text-cyan-100 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Objective</span>
          </button>
        </div>

        {showNewGoal && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!newGoalTitle.trim()) return;
              onAddObjective(newGoalTitle.trim());
              setNewGoalTitle('');
              setShowNewGoal(false);
            }}
            className="p-3.5 rounded-lg border border-cyan-400/40 bg-[#061428] flex gap-2"
          >
            <input
              type="text"
              autoFocus
              value={newGoalTitle}
              onChange={(e) => setNewGoalTitle(e.target.value)}
              placeholder="Enter strategic objective..."
              className="flex-1 min-w-0 rounded border border-cyan-500/30 bg-[#040d1d] px-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-300"
            />
            <button
              type="submit"
              className="rounded bg-cyan-500/25 hover:bg-cyan-500/40 border border-cyan-400/50 text-xs font-semibold text-cyan-100 py-1.5 px-3 cursor-pointer shrink-0"
            >
              Add Objective
            </button>
          </form>
        )}

        {/* Active Objectives Section */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-xs font-semibold tracking-wider text-cyan-200 uppercase">
            <span>Active Objectives</span>
            <span className="font-mono text-cyan-300 tabular-nums">{activeGoals.length}</span>
          </div>

          {activeGoals.length > 0 ? (
            <div className="space-y-2">
              {activeGoals.map((obj) => {
                const domain = getDomain(obj.domainId);
                return (
                  <div
                    key={obj.id}
                    className="flex items-center justify-between gap-4 p-3.5 rounded-lg border border-cyan-500/25 bg-[#051022]/85 hover:border-cyan-400/50 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => onToggleObjective(obj.id)}
                      className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer"
                    >
                      <Circle className="w-5 h-5 text-slate-400 hover:text-cyan-300 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-white truncate">{obj.title}</div>
                        <div className="text-[11px] text-slate-400 flex items-center gap-2 mt-0.5">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: domain?.color ?? '#38bdf8' }}
                          />
                          <span>{domain?.name ?? 'General'}</span>
                          <span>·</span>
                          <span>Target: {obj.dueDate ?? 'Ongoing'}</span>
                        </div>
                      </div>
                    </button>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-xs font-mono text-cyan-200 tabular-nums">
                        {obj.progress}%
                      </span>
                      <button
                        type="button"
                        onClick={() => onDeleteObjective(obj.id)}
                        title={`Delete "${obj.title}"`}
                        aria-label={`Delete ${obj.title}`}
                        className="p-1.5 rounded border border-transparent hover:border-rose-500/40 hover:bg-rose-500/10 text-slate-400 hover:text-rose-300 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-lg border border-cyan-500/20 bg-[#051022]/60 px-4 py-4 text-xs text-slate-400">
              No active objectives remaining. Add a new objective above or uncheck a completed item to reactivate it.
            </div>
          )}
        </div>

        {/* Completed Objectives Section */}
        <div className="space-y-2.5 pt-2 border-t border-cyan-500/20">
          <div className="flex items-center justify-between text-xs font-semibold tracking-wider text-slate-300 uppercase">
            <span>Completed</span>
            <span className="font-mono text-emerald-300 tabular-nums">{completedGoals.length}</span>
          </div>

          {completedGoals.length > 0 ? (
            <div className="space-y-2">
              {completedGoals.map((obj) => {
                const domain = getDomain(obj.domainId);
                return (
                  <div
                    key={obj.id}
                    className="flex items-center justify-between gap-4 p-3.5 rounded-lg border border-cyan-500/20 bg-[#040c1a]/80 hover:border-cyan-400/40 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => onToggleObjective(obj.id)}
                      title="Click to move back to Active Objectives"
                      className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer"
                    >
                      <CheckCircle2 className="w-5 h-5 text-cyan-300 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-300 line-through truncate">
                          {obj.title}
                        </div>
                        <div className="text-[11px] text-slate-400 flex items-center gap-2 mt-0.5">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: domain?.color ?? '#38bdf8' }}
                          />
                          <span>{domain?.name ?? 'General'}</span>
                          <span>·</span>
                          <span>Target: {obj.dueDate ?? 'Ongoing'}</span>
                        </div>
                      </div>
                    </button>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-xs font-mono text-emerald-300 tabular-nums">
                        100%
                      </span>
                      <button
                        type="button"
                        onClick={() => onDeleteObjective(obj.id)}
                        title={`Delete "${obj.title}"`}
                        aria-label={`Delete ${obj.title}`}
                        className="p-1.5 rounded border border-transparent hover:border-rose-500/40 hover:bg-rose-500/10 text-slate-400 hover:text-rose-300 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-lg border border-cyan-500/15 bg-[#040c1a]/60 px-4 py-3 text-xs text-slate-400">
              Checked objectives move here automatically.
            </div>
          )}
        </div>
      </div>
    );
  }

  if (activeTab === 'agents' || activeTab === 'tasks') {
    const AGENT_COLOR_OPTIONS = ['#38bdf8', '#34d399', '#60a5fa', '#a855f7', '#f59e0b', '#f472b6'];

    const startEditAgent = (agent: BrainAgent) => {
      setEditingAgentId(agent.id);
      setEditAgentName(agent.name);
      setEditAgentRole(agent.role);
      setEditAgentPersonality(agent.personality ?? '');
      setEditAgentColor(agent.accentColor || '#38bdf8');
    };

    return (
      <AgentsWorkspace section={activeTab === 'tasks' ? 'tasks' : 'library'}
        onOpenTasks={onOpenTasks} onOpenApprovals={onOpenApprovals} onOpenSettings={onOpenSettings} onOrganizerVaultChanged={onOrganizerVaultChanged}
        visible={agentVisible} profileSelection={profileSelection} onProfileSelectionHandled={onProfileSelectionHandled}
        taskFocus={taskFocus} onTaskFocusHandled={onTaskFocusHandled}>
      <div className="space-y-4">
        <LearningAgent />
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-cyan-500/20 pb-3">
          <div>
            <h3 className="text-base font-semibold text-white">Native agents</h3>
            <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
              {agents.length} configured · Prompt-based agents use your selected AI provider, without requiring Hermes.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowNewAgent((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-cyan-400/45 bg-cyan-500/15 hover:bg-cyan-500/25 text-xs font-semibold text-cyan-100 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Native Agent</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
          <span>Selected provider: <strong className="text-cyan-100">{activeBackendTarget.displayName}</strong>{activeBackendTarget.providerId === 'hermes' ? ' · Select a non-Hermes provider to run native prompts.' : ''}</span>
          <button type="button" onClick={() => onOpenSettings('providers')} className="text-cyan-200 underline underline-offset-2">AI Providers</button>
        </div>
        {showNewAgent && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!newAgentName.trim()) return;
              onAddAgent({
                name: newAgentName.trim(),
                role: newAgentRole.trim() || 'Custom Specialist',
                personality: newAgentPersonality.trim(),
                accentColor: newAgentColor,
              });
              setNewAgentName('');
              setNewAgentRole('');
              setNewAgentPersonality('');
              setNewAgentColor('#38bdf8');
              setShowNewAgent(false);
            }}
            className="p-4 rounded-xl border border-cyan-400/40 bg-[#061428] space-y-3"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-cyan-100">Create Custom AI Agent</h4>
              <div className="flex items-center gap-1.5">
                {AGENT_COLOR_OPTIONS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setNewAgentColor(hex)}
                    aria-label={`Select accent color ${hex}`}
                    className={`w-4 h-4 rounded-full cursor-pointer transition-transform ${
                      newAgentColor === hex ? 'ring-2 ring-white scale-110' : 'opacity-70 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              <input
                type="text"
                required
                value={newAgentName}
                onChange={(e) => setNewAgentName(e.target.value)}
                placeholder="Agent name (e.g., Red-Team Critic)"
                className="rounded border border-cyan-500/30 bg-[#040d1d] px-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-300"
              />
              <input
                type="text"
                value={newAgentRole}
                onChange={(e) => setNewAgentRole(e.target.value)}
                placeholder="Role & specialty (e.g., Architecture & Risk Review)"
                className="rounded border border-cyan-500/30 bg-[#040d1d] px-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-300"
              />
            </div>

            <textarea
              rows={2}
              value={newAgentPersonality}
              onChange={(e) => setNewAgentPersonality(e.target.value)}
              placeholder="Personality & voice instructions (e.g., Direct, skeptical, challenges hidden assumptions, cites tradeoffs...)"
              className="w-full rounded border border-cyan-500/30 bg-[#040d1d] px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-300 resize-none"
            />

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNewAgent(false)}
                className="px-3 py-1.5 rounded border border-slate-600 text-xs text-slate-300 hover:text-white cursor-pointer whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded bg-cyan-500/25 hover:bg-cyan-500/40 border border-cyan-400/50 text-xs font-semibold text-cyan-100 py-1.5 px-3 cursor-pointer whitespace-nowrap"
              >
                Create Agent
              </button>
            </div>
          </form>
        )}

        {agents.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {agents.map((agent) => {
              const isEditing = editingAgentId === agent.id;
              return (
                <div
                  key={agent.id}
                  className="rounded-xl border border-cyan-500/25 bg-[#051022]/85 p-4 flex flex-col gap-2.5"
                >
                  {isEditing ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!editAgentName.trim()) return;
                        onUpdateAgent(agent.id, {
                          name: editAgentName,
                          role: editAgentRole,
                          personality: editAgentPersonality,
                          accentColor: editAgentColor,
                        });
                        setEditingAgentId(null);
                      }}
                      className="space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-cyan-200">
                          Edit Agent Persona
                        </span>
                        <div className="flex items-center gap-1.5">
                          {AGENT_COLOR_OPTIONS.map((hex) => (
                            <button
                              key={hex}
                              type="button"
                              onClick={() => setEditAgentColor(hex)}
                              aria-label={`Set color ${hex}`}
                              className={`w-3.5 h-3.5 rounded-full cursor-pointer ${
                                editAgentColor === hex ? 'ring-2 ring-white' : 'opacity-65 hover:opacity-100'
                              }`}
                              style={{ backgroundColor: hex }}
                            />
                          ))}
                        </div>
                      </div>

                      <input
                        type="text"
                        required
                        value={editAgentName}
                        onChange={(e) => setEditAgentName(e.target.value)}
                        placeholder="Agent name"
                        className="w-full rounded border border-cyan-500/30 bg-[#040d1d] px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-300"
                      />
                      <input
                        type="text"
                        value={editAgentRole}
                        onChange={(e) => setEditAgentRole(e.target.value)}
                        placeholder="Role & specialty"
                        className="w-full rounded border border-cyan-500/30 bg-[#040d1d] px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-300"
                      />
                      <textarea
                        rows={3}
                        value={editAgentPersonality}
                        onChange={(e) => setEditAgentPersonality(e.target.value)}
                        placeholder="Personality, tone, and reasoning instructions..."
                        className="w-full rounded border border-cyan-500/30 bg-[#040d1d] px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-300 resize-none"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingAgentId(null)}
                          className="px-2.5 py-1 rounded border border-slate-600 text-xs text-slate-300 hover:text-white cursor-pointer whitespace-nowrap"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          className="px-2.5 py-1 rounded bg-cyan-500/25 hover:bg-cyan-500/40 border border-cyan-400/50 text-xs font-semibold text-cyan-100 cursor-pointer whitespace-nowrap"
                        >
                          Save Changes
                        </button>
                      </div>
                    </form>
                  ) : (
                    <>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <Bot className="w-4 h-4 shrink-0" style={{ color: agent.accentColor }} />
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-white truncate">
                              {agent.name}
                            </div>
                            <div className="text-[11px] text-slate-400 truncate">{agent.role}</div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="text-[11px] font-mono mr-1" style={{ color: agent.accentColor }}>
                            {agent.status}
                          </span>
                          <button
                            type="button"
                            onClick={() => startEditAgent(agent)}
                            title={`Edit ${agent.name} personality`}
                            aria-label={`Edit ${agent.name}`}
                            className="p-1 rounded border border-transparent hover:border-cyan-400/40 hover:bg-cyan-500/10 text-slate-400 hover:text-cyan-200 transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (editingAgentId === agent.id) setEditingAgentId(null);
                              onDeleteAgent(agent.id);
                            }}
                            title={`Remove ${agent.name}`}
                            aria-label={`Remove ${agent.name}`}
                            className="p-1 rounded border border-transparent hover:border-rose-500/40 hover:bg-rose-500/10 text-slate-400 hover:text-rose-300 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {agent.personality && (
                        <div className="text-[11px] text-cyan-100/80 leading-relaxed">
                          <span className="text-slate-400 font-medium">Personality: </span>
                          {agent.personality}
                        </div>
                      )}

                      <div className="text-xs text-slate-300 bg-[#040c1a] rounded p-2.5 border border-cyan-500/15 leading-relaxed">
                        {agent.lastOutput || agent.currentTask}
                      </div>

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const prompt = agentPromptDrafts[agent.id]?.trim();
                          if (!prompt) return;
                          onRunAgentPrompt(agent, prompt);
                          setAgentPromptDrafts((prev) => ({ ...prev, [agent.id]: '' }));
                        }}
                        className="flex gap-2 mt-auto pt-1"
                      >
                        <input
                          type="text"
                          value={agentPromptDrafts[agent.id] ?? ''}
                          onChange={(e) =>
                            setAgentPromptDrafts((prev) => ({ ...prev, [agent.id]: e.target.value }))
                          }
                          placeholder={`Instruct ${agent.name}...`}
                          className="flex-1 min-w-0 rounded border border-cyan-500/30 bg-[#040d1d] px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-300"
                        />
                        <button
                          type="submit"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-cyan-500/20 hover:bg-cyan-500/35 border border-cyan-400/45 text-xs font-medium text-cyan-100 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Play className="w-3 h-3" />
                          <span>Run</span>
                        </button>
                      </form>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-lg border border-cyan-500/20 bg-[#051022]/60 px-4 py-6 text-center space-y-2.5">
            <p className="text-xs text-slate-400">
              No native agents configured. Create an agent with your preferred role and personality.
            </p>
            <button
              type="button"
              onClick={() => setShowNewAgent(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-cyan-400/45 bg-cyan-500/15 hover:bg-cyan-500/25 text-xs font-semibold text-cyan-100 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Create First Native Agent</span>
            </button>
          </div>
        )}
      </div>
      </AgentsWorkspace>
    );
  }

  if (activeTab === 'context-engine') {
    const getSourceIcon = (name: string) => {
      switch (name) {
        case 'Calendar':
          return <Calendar className="w-4 h-4 text-cyan-300/85 shrink-0" />;
        case 'Emails':
          return <Mail className="w-4 h-4 text-cyan-300/85 shrink-0" />;
        case 'Tasks':
          return <CheckSquare className="w-4 h-4 text-cyan-300/85 shrink-0" />;
        case 'Notes':
          return <FileText className="w-4 h-4 text-cyan-300/85 shrink-0" />;
        case 'Files':
          return <Folder className="w-4 h-4 text-cyan-300/85 shrink-0" />;
        case 'Conversations':
          return <MessageSquare className="w-4 h-4 text-cyan-300/85 shrink-0" />;
        default:
          return <Globe className="w-4 h-4 text-cyan-300/85 shrink-0" />;
      }
    };

    const enabledCount = contextSources.filter((s) => s.enabled).length;

    return (
      <div className="h-full overflow-y-auto p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-cyan-500/20 pb-3">
          <div>
            <div className="flex items-center gap-2.5">
              <h3 className="text-base font-semibold text-white">Connected folders &amp; context</h3>
              <span className="text-[11px] font-mono text-cyan-300 tabular-nums">
                {enabledCount}/{contextSources.length} active ·{' '}
                {isSyncingSources ? 'Syncing...' : 'Live'}
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Toggle knowledge streams, connect local folders, and refresh context indices.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenConnectFolder}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-cyan-400/45 bg-cyan-500/15 hover:bg-cyan-500/25 text-xs font-medium text-cyan-100 transition-colors cursor-pointer whitespace-nowrap"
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
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-cyan-500/35 bg-[#061428] hover:bg-cyan-500/15 text-xs font-medium text-cyan-200 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 shrink-0 ${isSyncingSources ? 'animate-spin' : ''}`}
              />
              <span>{isSyncingSources ? 'Syncing...' : 'Sync All'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {contextSources.map((src) => (
            <button
              key={src.id}
              type="button"
              onClick={() => onToggleContextSource(src.id)}
              className={`w-full text-left flex items-center justify-between gap-3 p-3.5 rounded-xl border transition-colors cursor-pointer ${
                src.enabled
                  ? 'border-cyan-500/30 bg-[#051022]/85 hover:border-cyan-400/60'
                  : 'border-cyan-500/15 bg-[#040c1a]/70 hover:border-cyan-500/30'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <span
                  className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                    src.enabled
                      ? 'border-cyan-400 bg-cyan-500/25 text-cyan-200'
                      : 'border-slate-600 bg-transparent text-transparent'
                  }`}
                >
                  <Check className="w-3 h-3 stroke-[3]" />
                </span>
                {getSourceIcon(src.name)}
                <div className="min-w-0">
                  <div
                    className={`text-sm font-medium truncate ${
                      src.enabled ? 'text-white' : 'text-slate-500'
                    }`}
                  >
                    {src.name}
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 tabular-nums mt-0.5">
                    Last synced: {src.lastSyncedAt}
                  </div>
                </div>
              </div>
              <span className="text-xs font-mono text-cyan-300/90 tabular-nums whitespace-nowrap shrink-0">
                {src.metricText}
              </span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  if (activeTab === 'insights') {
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
      <div className="h-full overflow-y-auto p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-cyan-500/20 pb-3">
          <div>
            <h3 className="text-base font-semibold text-white">Graph Insights</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Emerging patterns, cross-domain links, and recommended focus areas across your brain.
            </p>
          </div>
          <span className="text-xs font-mono text-cyan-300 tabular-nums">
            {insights.length} insights
          </span>
        </div>

        {insights.length === 0 ? (
          <div className="rounded-lg border border-cyan-500/20 bg-[#051022]/60 px-4 py-8 text-center text-xs text-slate-400 leading-relaxed">
            Graph insights will appear here as you capture notes, connect folders, and synthesize ideas.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {insights.map((ins, idx) => (
              <button
                key={ins.id}
                type="button"
                onClick={() => onSelectInsight(ins)}
                className="w-full text-left flex items-start gap-3 p-4 rounded-xl border border-cyan-500/20 bg-[#051022]/85 hover:border-cyan-400/50 hover:bg-cyan-500/10 transition-colors cursor-pointer"
              >
                <div className="mt-0.5">{getInsightIcon(idx)}</div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-slate-200/95 leading-relaxed">{ins.text}</p>
                  <span className="inline-block text-[11px] text-cyan-300 font-medium mt-2">
                    {ins.ctaLabel} →
                  </span>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  // ANALYTICS TAB
  const totalLinks = Math.round(
    nodes.reduce((sum, n) => sum + n.links.length, 0) / 2
  );
  const completedObjectives = objectives.filter((o) => o.completed).length;

  return (
    <div className="h-full overflow-y-auto p-5 space-y-5">
      <div className="border-b border-cyan-500/20 pb-3">
        <h3 className="text-base font-semibold text-white">Cognitive Graph Analytics</h3>
        <p className="text-xs text-slate-400 mt-0.5">
          Live structural metrics across your Second Brain nodes, links, and domain density.
        </p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="rounded-lg border border-cyan-500/25 bg-[#051022]/85 p-3">
          <div className="flex items-center gap-1.5 text-[11px] text-cyan-300">
            <Network className="w-3.5 h-3.5" />
            <span>Mapped Nodes</span>
          </div>
          <div className="text-2xl font-mono font-bold text-white tabular-nums mt-1">
            {nodes.length}
          </div>
        </div>
        <div className="rounded-lg border border-cyan-500/25 bg-[#051022]/85 p-3">
          <div className="flex items-center gap-1.5 text-[11px] text-cyan-300">
            <TrendingUp className="w-3.5 h-3.5" />
            <span>Neural Links</span>
          </div>
          <div className="text-2xl font-mono font-bold text-white tabular-nums mt-1">
            {totalLinks}
          </div>
        </div>
        <div className="rounded-lg border border-cyan-500/25 bg-[#051022]/85 p-3">
          <div className="flex items-center gap-1.5 text-[11px] text-cyan-300">
            <Target className="w-3.5 h-3.5" />
            <span>Focus Score</span>
          </div>
          <div className="text-2xl font-mono font-bold text-white tabular-nums mt-1">
            {profile.focusScore}%
          </div>
        </div>
        <div className="rounded-lg border border-cyan-500/25 bg-[#051022]/85 p-3">
          <div className="flex items-center gap-1.5 text-[11px] text-cyan-300">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Objectives</span>
          </div>
          <div className="text-2xl font-mono font-bold text-white tabular-nums mt-1">
            {completedObjectives}/{objectives.length}
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-cyan-500/25 bg-[#051022]/85 p-4 space-y-3">
        <h4 className="text-xs font-semibold tracking-wider text-cyan-200 uppercase">
          Domain Knowledge Distribution
        </h4>
        <div className="space-y-2.5">
          {domains.length === 0 ? (
            <p className="text-xs text-slate-400">
              No life domains yet. Add a domain or capture notes to track distribution across topics.
            </p>
          ) : (
            domains.map((d) => {
            const count =
              d.baseCount +
              nodes.filter((n) => n.domainId === d.id && n.kind !== 'core').length;
            const pct = Math.min(100, Math.round((count / 220) * 100));
            return (
              <div key={d.id} className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-200">{d.name}</span>
                  <span className="font-mono text-slate-400 tabular-nums">{count}</span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-slate-800/90 overflow-hidden">
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${pct}%`, backgroundColor: d.color }}
                  />
                </div>
              </div>
            );
            })
          )}
        </div>
      </div>
    </div>
  );
};
