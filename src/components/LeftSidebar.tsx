import React, { useState } from 'react';
import {
  User,
  Plus,
  Check,
  Trash2,
  ChevronDown,
  ChevronRight,
  ScanSearch,
  CornerDownRight,
} from 'lucide-react';
import { ActiveObjective, BrainNode, LifeDomain, UserProfile } from '../types/brain';

interface LeftSidebarProps {
  profile: UserProfile;
  objectives: ActiveObjective[];
  domains: LifeDomain[];
  nodes: BrainNode[];
  selectedDomainFilter: string | null;
  onSelectDomainFilter: (domainId: string | null) => void;
  onToggleObjective: (id: string) => void;
  onAddObjective: (title: string) => void;
  onDeleteObjective: (id: string) => void;
  onEditProfile: () => void;
  onManageDomains: () => void;
  onOpenBrainScan?: () => void;
  focusMode: boolean;
}

export const LeftSidebar: React.FC<LeftSidebarProps> = ({
  profile,
  objectives,
  domains,
  nodes,
  selectedDomainFilter,
  onSelectDomainFilter,
  onToggleObjective,
  onAddObjective,
  onDeleteObjective,
  onEditProfile,
  onManageDomains,
  onOpenBrainScan,
  focusMode,
}) => {
  const [addingObj, setAddingObj] = useState(false);
  const [newObjTitle, setNewObjTitle] = useState('');
  const [showCompleted, setShowCompleted] = useState(true);

  const activeObjectives = objectives.filter((o) => !o.completed);
  const completedObjectives = objectives.filter((o) => o.completed);

  const handleCreateObjective = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newObjTitle.trim()) return;
    onAddObjective(newObjTitle.trim());
    setNewObjTitle('');
    setAddingObj(false);
  };

  // Focus radial gauge geometry
  const radius = 28;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (profile.focusScore / 100) * circumference;

  // Sparkline points
  const sparkWidth = 112;
  const sparkHeight = 36;
  const minVal = Math.min(...profile.focusTrend) - 5;
  const maxVal = Math.max(...profile.focusTrend) + 5;
  const sparkPoints = profile.focusTrend
    .map((val, idx) => {
      const x = (idx / Math.max(profile.focusTrend.length - 1, 1)) * sparkWidth;
      const y =
        sparkHeight - ((val - minVal) / Math.max(maxVal - minVal, 1)) * sparkHeight;
      return `${x},${y}`;
    })
    .join(' ');

  const maxBar = Math.max(...profile.growthBars, 1);

  const getSubDomains = (parentId: string) =>
    domains.filter((d) => d.parentDomainId === parentId);

  const getDomainCount = (domain: LifeDomain) => {
    const isMain = !domain.parentDomainId && !domain.isSubDomain;
    const childIds = isMain
      ? new Set([domain.id, ...getSubDomains(domain.id).map((sd) => sd.id)])
      : new Set([domain.id]);
    const liveNodesInDomain = nodes.filter(
      (n) => childIds.has(n.domainId) && n.kind !== 'core' && !n.isSubDomainHub
    ).length;
    return domain.baseCount + liveNodesInDomain;
  };

  const mainDomains = domains.filter((d) => !d.parentDomainId && !d.isSubDomain);

  return (
    <aside className="flex flex-col gap-3 w-full lg:w-[270px] xl:w-[280px] shrink-0">
      {/* Top Left YOU Identity & Mission Panel */}
      <section className="hud-panel hud-panel-glow p-3.5 flex flex-col gap-3.5">
        <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2">
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 rounded-full border border-cyan-400/50 bg-cyan-500/15 flex items-center justify-center">
              <User className="w-3.5 h-3.5 text-cyan-300" />
            </div>
            <h2
              className="text-sm font-bold tracking-[0.12em] text-white"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              YOU
            </h2>
          </div>
          <button
            type="button"
            onClick={onEditProfile}
            className="text-xs text-cyan-300 hover:text-cyan-100 font-medium transition-colors cursor-pointer"
          >
            Edit
          </button>
        </div>

        {/* Current Mission */}
        <div>
          <div className="text-[11px] font-medium text-cyan-300/90 mb-1">
            Current Mission
          </div>
          <div className="rounded-lg border border-cyan-500/25 bg-[#051022]/90 px-3 py-2.5">
            <div className="text-sm font-semibold text-white leading-snug">
              {profile.missionTitle}
            </div>
            <p className="text-[11px] text-slate-300/80 mt-1 leading-relaxed">
              {profile.missionSubtitle}
            </p>
          </div>
        </div>

        {/* Active Objectives */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-medium text-cyan-300/90">
              Active Objectives
            </span>
            <button
              type="button"
              onClick={() => setAddingObj((v) => !v)}
              title="Add Objective"
              className="text-cyan-300/80 hover:text-cyan-100 transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          {addingObj && (
            <form onSubmit={handleCreateObjective} className="mb-2 flex gap-1.5">
              <input
                type="text"
                autoFocus
                value={newObjTitle}
                onChange={(e) => setNewObjTitle(e.target.value)}
                placeholder="New objective..."
                className="flex-1 min-w-0 rounded border border-cyan-500/40 bg-[#051022] px-2 py-1 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-300"
              />
              <button
                type="submit"
                className="px-2 py-1 rounded bg-cyan-500/25 border border-cyan-400/50 text-cyan-100 text-[11px] font-medium cursor-pointer"
              >
                Add
              </button>
            </form>
          )}

          <ul className="space-y-1.5">
            {activeObjectives.length > 0 ? (
              activeObjectives.map((obj) => (
                <li
                  key={obj.id}
                  className="flex items-center justify-between gap-1.5 group py-0.5"
                >
                  <button
                    type="button"
                    onClick={() => onToggleObjective(obj.id)}
                    className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
                    title="Mark complete"
                  >
                    <span className="w-4 h-4 rounded flex items-center justify-center border border-cyan-500/40 bg-[#040d1d] group-hover:border-cyan-300 transition-colors shrink-0" />
                    <span className="text-xs truncate text-slate-200 group-hover:text-white transition-colors">
                      {obj.title}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteObjective(obj.id)}
                    title={`Delete "${obj.title}"`}
                    aria-label={`Delete ${obj.title}`}
                    className="p-1 text-slate-500 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-rose-300 transition-opacity cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </li>
              ))
            ) : (
              <li className="text-[11px] text-slate-400 py-1">
                {objectives.length === 0
                  ? 'No objectives yet. Click + to add one.'
                  : 'All active objectives complete.'}
              </li>
            )}
          </ul>

          {completedObjectives.length > 0 && (
            <div className="mt-2.5 pt-2 border-t border-cyan-500/15">
              <button
                type="button"
                onClick={() => setShowCompleted((v) => !v)}
                className="w-full flex items-center justify-between text-[11px] font-medium text-slate-400 hover:text-cyan-200 transition-colors cursor-pointer mb-1"
              >
                <span className="inline-flex items-center gap-1">
                  {showCompleted ? (
                    <ChevronDown className="w-3 h-3" />
                  ) : (
                    <ChevronRight className="w-3 h-3" />
                  )}
                  <span>Completed</span>
                </span>
                <span className="font-mono tabular-nums text-[10px]">
                  {completedObjectives.length}
                </span>
              </button>

              {showCompleted && (
                <ul className="space-y-1">
                  {completedObjectives.map((obj) => (
                    <li
                      key={obj.id}
                      className="flex items-center justify-between gap-1.5 group py-0.5"
                    >
                      <button
                        type="button"
                        onClick={() => onToggleObjective(obj.id)}
                        className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
                        title="Restore to Active Objectives"
                      >
                        <span className="w-4 h-4 rounded flex items-center justify-center border bg-cyan-500/80 border-cyan-300 text-[#031020] shrink-0">
                          <Check className="w-3 h-3 stroke-[3]" />
                        </span>
                        <span className="text-xs truncate text-slate-400 line-through group-hover:text-slate-200 transition-colors">
                          {obj.title}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteObjective(obj.id)}
                        title={`Delete "${obj.title}"`}
                        aria-label={`Delete ${obj.title}`}
                        className="p-1 text-slate-500 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-rose-300 transition-opacity cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        {/* Focus Score Gauge + Sparkline */}
        <div>
          <div className="text-[11px] font-medium text-cyan-300/90 mb-1.5">
            Focus Score
          </div>
          <div className="flex items-center justify-between gap-3">
            <div className="relative w-16 h-16 flex items-center justify-center shrink-0">
              <svg className="w-16 h-16 -rotate-90" viewBox="0 0 68 68">
                <circle
                  cx="34"
                  cy="34"
                  r={radius}
                  fill="none"
                  stroke="rgba(56, 189, 248, 0.16)"
                  strokeWidth="5"
                />
                <circle
                  cx="34"
                  cy="34"
                  r={radius}
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth="5"
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  strokeDashoffset={offset}
                  style={{
                    filter: 'drop-shadow(0 0 6px rgba(56, 189, 248, 0.65))',
                    transition: 'stroke-dashoffset 0.35s ease',
                  }}
                />
              </svg>
              <span className="absolute text-sm font-mono font-bold text-white tabular-nums">
                {profile.focusScore}%
              </span>
            </div>

            <div className="flex-1 flex flex-col items-end">
              <svg
                width={sparkWidth}
                height={sparkHeight}
                viewBox={`0 0 ${sparkWidth} ${sparkHeight}`}
                className="overflow-visible"
              >
                <defs>
                  <linearGradient id="focusAreaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="rgba(56, 189, 248, 0.35)" />
                    <stop offset="100%" stopColor="rgba(56, 189, 248, 0)" />
                  </linearGradient>
                </defs>
                <polygon
                  points={`0,${sparkHeight} ${sparkPoints} ${sparkWidth},${sparkHeight}`}
                  fill="url(#focusAreaGrad)"
                />
                <polyline
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={sparkPoints}
                />
              </svg>
              <span className="text-[10px] text-slate-400 font-mono mt-1">
                7-day trajectory
              </span>
            </div>
          </div>
        </div>

        {/* Knowledge Growth */}
        <div>
          <div className="text-[11px] font-medium text-cyan-300/90 mb-1">
            Knowledge Growth
          </div>
          <div className="flex items-end justify-between gap-2">
            <div>
              <div className="text-xl font-mono font-bold text-white tabular-nums leading-none">
                +{profile.weeklyGrowth}
              </div>
              <div className="text-[11px] text-slate-300/80 mt-1">
                Nodes This Week
              </div>
            </div>
            <div className="flex items-end gap-1 h-9">
              {profile.growthBars.map((val, idx) => (
                <div
                  key={idx}
                  className="w-2 rounded-t-sm bg-gradient-to-t from-cyan-600/70 to-cyan-300"
                  style={{
                    height: `${Math.max(18, Math.round((val / maxBar) * 100))}%`,
                    boxShadow: '0 0 8px rgba(56, 189, 248, 0.35)',
                  }}
                  title={`Day ${idx + 1}: +${val} nodes`}
                />
              ))}
            </div>
          </div>
        </div>

        {/* Quote Box */}
        <div className="rounded-lg border border-cyan-500/25 bg-[#051022]/80 px-3 py-2 text-[11px] text-slate-300 italic leading-relaxed">
          {profile.sidebarQuote}
        </div>
      </section>

      {/* Bottom Left LIFE DOMAINS Panel */}
      <section
        className={`hud-panel p-3.5 flex-1 flex flex-col transition-opacity duration-200 ${
          focusMode ? 'opacity-65 hover:opacity-100' : 'opacity-100'
        }`}
      >
        <div className="flex items-center justify-between gap-2 border-b border-cyan-500/20 pb-2 mb-2.5">
          <h2
            className="text-xs font-bold tracking-[0.14em] text-white whitespace-nowrap"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            LIFE DOMAINS
          </h2>
          <div className="flex items-center gap-2 shrink-0">
            {onOpenBrainScan && (
              <button
                type="button"
                onClick={onOpenBrainScan}
                title="Scan notes and organize similar topics into Sub-Domains"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-cyan-400/45 bg-cyan-500/15 hover:bg-cyan-500/30 text-[11px] text-cyan-200 hover:text-white font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <ScanSearch className="w-3 h-3" />
                <span>Brain Scan</span>
              </button>
            )}
            <button
              type="button"
              onClick={onManageDomains}
              className="text-xs text-cyan-300 hover:text-cyan-100 font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              Manage
            </button>
          </div>
        </div>

        <ul className="space-y-1 flex-1 overflow-y-auto pr-0.5">
          {mainDomains.length === 0 ? (
            <li className="rounded-lg border border-cyan-500/20 bg-[#051022]/60 p-3 text-center space-y-2">
              <p className="text-[11px] text-slate-400 leading-relaxed">
                No life domains yet. Add your own categories to organize your brain.
              </p>
              <button
                type="button"
                onClick={onManageDomains}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-cyan-400/45 bg-cyan-500/15 hover:bg-cyan-500/25 text-[11px] font-medium text-cyan-100 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3 h-3" />
                <span>Add Domain</span>
              </button>
            </li>
          ) : (
            mainDomains.map((domain) => {
            const isActive = selectedDomainFilter === domain.id;
            const count = getDomainCount(domain);
            const subDomains = getSubDomains(domain.id);
            return (
              <React.Fragment key={domain.id}>
                <li>
                  <button
                    type="button"
                    onClick={() =>
                      onSelectDomainFilter(isActive ? null : domain.id)
                    }
                    className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md text-left transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-cyan-500/20 border border-cyan-400/50 text-white'
                        : 'hover:bg-cyan-500/10 border border-transparent text-slate-200'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{
                          backgroundColor: domain.color,
                          boxShadow: `0 0 8px ${domain.glowColor}`,
                        }}
                      />
                      <span className="text-xs truncate">{domain.name}</span>
                    </span>
                    <span className="text-xs font-mono text-slate-300/90 tabular-nums shrink-0">
                      {count}
                    </span>
                  </button>
                </li>
                {subDomains.map((sub) => {
                  const isSubActive = selectedDomainFilter === sub.id;
                  const subCount = getDomainCount(sub);
                  return (
                    <li key={sub.id} className="pl-4">
                      <button
                        type="button"
                        onClick={() =>
                          onSelectDomainFilter(isSubActive ? null : sub.id)
                        }
                        className={`w-full flex items-center justify-between gap-2 px-2 py-1 rounded-md text-left transition-colors cursor-pointer ${
                          isSubActive
                            ? 'bg-cyan-500/20 border border-cyan-400/50 text-white'
                            : 'hover:bg-cyan-500/10 border border-transparent text-slate-300'
                        }`}
                      >
                        <span className="flex items-center gap-1.5 min-w-0">
                          <CornerDownRight className="w-3 h-3 text-cyan-400/70 shrink-0" />
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{
                              backgroundColor: sub.color,
                              boxShadow: `0 0 6px ${sub.glowColor}`,
                            }}
                          />
                          <span className="text-[11px] truncate">{sub.name}</span>
                        </span>
                        <span className="text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
                          {subCount}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </React.Fragment>
            );
          })
          )}
        </ul>
      </section>
    </aside>
  );
};
