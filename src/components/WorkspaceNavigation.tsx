import React, { useState } from 'react';
import {
  Archive, GraduationCap, Camera, Bot, CalendarDays, ClipboardCheck, ChartNoAxesCombined, ChevronDown, Compass, FileSearch,
  FolderKanban, FolderSync, Globe, House, ListTodo, Menu, MessageSquare, Network, PanelLeftClose,
  PanelLeftOpen, Settings, Target, type LucideIcon,
} from 'lucide-react';
import type { CenterTab } from '../types/brain';

type Destination = { id: CenterTab; label: string; icon: LucideIcon };
type Group = { label?: string; items: Destination[] };

// Every existing workspace has exactly one canonical navigation destination.
export const workspaceNavigation: Group[] = [
  { items: [{ id: 'home', label: 'Home', icon: House }] },
  { label: 'Knowledge', items: [
    { id: 'vault-search', label: 'Notes & Search', icon: FileSearch },
    { id: 'knowledge-map', label: 'Knowledge Map', icon: Network },
    { id: 'learning', label: 'Learning', icon: GraduationCap },
    { id: 'maintenance', label: 'Maintenance', icon: Archive },
    { id: 'context-engine', label: 'Connected Folders', icon: FolderSync },
  ] },
  { label: 'Research', items: [
    { id: 'sources-web', label: 'Web, YouTube & Sources', icon: Globe },
    { id: 'vision', label: 'Vision & Interaction', icon: Camera },
  ] },
  { label: 'Tasks & Agents', items: [
    { id: 'tasks', label: 'Task Center', icon: ListTodo },
    { id: 'approvals', label: 'Approvals', icon: ClipboardCheck },
    { id: 'agents', label: 'Agent Library', icon: Bot },
  ] },
  { label: 'Projects & Goals', items: [
    { id: 'projects', label: 'Projects', icon: FolderKanban },
    { id: 'goals', label: 'Goals', icon: Target },
    { id: 'timeline', label: 'Timeline & Schedule', icon: CalendarDays },
  ] },
  { items: [{ id: 'ask-chat', label: 'Ask & Chat', icon: MessageSquare }] },
  { label: 'Insights', items: [
    { id: 'insights', label: 'Knowledge Insights', icon: Compass },
    { id: 'analytics', label: 'Analytics', icon: ChartNoAxesCombined },
  ] },
  { items: [{ id: 'settings', label: 'Settings', icon: Settings }] },
];

export function workspaceLocation(id: CenterTab) {
  const group = workspaceNavigation.find(group => group.items.some(item => item.id === id));
  const item = group?.items.find(item => item.id === id);
  return { group: group?.label, label: item?.label ?? 'Workspace' };
}

export function WorkspaceNavigation({ active, collapsed, onToggle, onNavigate }: {
  active: CenterTab;
  collapsed: boolean;
  onToggle: () => void;
  onNavigate: (id: CenterTab) => void;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = workspaceLocation(active);
  return (
    <aside className={`shrink-0 w-full lg:self-stretch lg:min-h-0 min-w-0 ${collapsed ? 'lg:w-14' : 'lg:w-[220px]'}`}>
      <div className="rounded-xl border border-cyan-500/25 bg-[#071321] overflow-hidden lg:max-h-full lg:flex lg:flex-col">
        <div className="shrink-0 flex items-center justify-between gap-2 border-b border-cyan-500/15 p-2.5">
          <button type="button" aria-expanded={mobileOpen} aria-controls="workspace-navigation"
            onClick={() => setMobileOpen(value => !value)}
            className="lg:hidden flex items-center justify-between gap-2 w-full text-sm font-medium text-slate-100">
            <span className="flex items-center gap-2"><Menu className="size-4 text-cyan-300"/>{location.label}</span>
            <ChevronDown className={`size-4 text-slate-400 transition-transform ${mobileOpen ? 'rotate-180' : ''}`}/>
          </button>
          <span className={`${collapsed ? 'hidden' : 'hidden lg:inline'} text-xs font-semibold text-slate-300 tracking-wide`}>Workspace</span>
          <button type="button" onClick={onToggle} aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}
            title={collapsed ? 'Expand navigation' : 'Collapse navigation'}
            className="hidden lg:inline-flex rounded-md p-1.5 text-cyan-200 hover:bg-cyan-500/10 focus-visible:outline focus-visible:outline-cyan-300">
            {collapsed ? <PanelLeftOpen className="size-4"/> : <PanelLeftClose className="size-4"/>}
          </button>
        </div>
        <nav id="workspace-navigation" aria-label="Main navigation"
          className={`${mobileOpen ? 'block' : 'hidden'} lg:block p-2 space-y-2 lg:flex-1 lg:min-h-0 lg:overflow-y-auto`}>
          {workspaceNavigation.map((group, groupIndex) => (
            <div key={group.label ?? group.items[0].id} role="group" aria-label={group.label ?? group.items[0].label}
              className={`${groupIndex ? 'pt-1.5 border-t border-slate-700/35' : ''} space-y-0.5`}>
              {group.label && <div className={`px-2 pt-1 pb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400 ${collapsed ? 'lg:sr-only' : ''}`}>{group.label}</div>}
              {group.items.map(item => (
                <button key={item.id} type="button" aria-current={active === item.id ? 'page' : undefined}
                  aria-label={item.label} title={item.label}
                  onClick={() => { onNavigate(item.id); setMobileOpen(false); }}
                  className={`flex items-center text-left gap-2.5 w-full min-h-9 rounded-md px-2 py-1.5 border transition-colors focus-visible:outline focus-visible:outline-cyan-300
                    ${collapsed ? 'lg:justify-center lg:px-1' : ''}
                    ${active === item.id ? 'border-cyan-400/50 bg-cyan-500/15 text-cyan-100' : 'border-transparent text-slate-300 hover:border-cyan-500/20 hover:bg-cyan-500/5 hover:text-white'}`}>
                  <item.icon className={`size-4 shrink-0 ${active === item.id ? 'text-cyan-300' : 'text-slate-400'}`} aria-hidden="true"/>
                  <span className={`text-xs leading-snug ${active === item.id ? 'font-semibold' : 'font-medium'} ${collapsed ? 'lg:sr-only' : ''}`}>{item.label}</span>
                </button>
              ))}
            </div>
          ))}
        </nav>
      </div>
    </aside>
  );
}
