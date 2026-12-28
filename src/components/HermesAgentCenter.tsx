import {InteractiveLab} from './InteractiveLab';
import {tutorExample,researchTutorExample} from '../types/hermesTutor';
import type { ApprovalFocus } from '../types/approvals';
import { OrganizerChangesPanel } from './OrganizerChangesPanel';
import type { OrganizerBatch } from '../types/organizerChanges';
import { ResearchControlsPanel, ResearchTaskDetails } from './ResearchControlsPanel';
import { defaultResearchControls, type ResearchControls } from '../types/research';
import type { SettingsSection } from '../types/brain';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, AlertTriangle, Bot, CheckCircle2, ChevronRight, Clock3, Cpu, HardDrive,
  ListOrdered, Loader2, Play, Plus, RefreshCw, RotateCcw, ShieldCheck, Square, Trash2,
} from 'lucide-react';
import { apiFetch } from '../utils/securityClient';
import { HERMES_CONSENT_MESSAGE } from '../utils/hermesConsent';
import { ORGANIZER_REVIEW_TEMPLATE } from '../utils/organizerPrompt';
import type { HermesHostStats, HermesRunCapabilities, HermesTask, HermesTaskList, HermesToolScope, HermesProfiles, HermesProfilePurpose } from '../types/hermes';

const terminal = (task: HermesTask) => ['completed', 'failed', 'cancelled', 'interrupted'].includes(task.status);
const active = (task: HermesTask) => task.status !== 'queued' && !terminal(task);
const readable = (text: string) => text.replaceAll('_', ' ');
const label = (task: HermesTask) => task.prompt.split('\n')[0].slice(0, 88) || 'Untitled task';
const baseButton = 'inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer';
const normal = `${baseButton} border-cyan-500/30 text-cyan-100 bg-[#0b1930] hover:border-cyan-300`;
const primary = `${baseButton} border-cyan-300/60 text-white bg-cyan-500/25 hover:bg-cyan-500/40`;
const danger = `${baseButton} border-rose-500/35 text-rose-200 bg-rose-500/10 hover:bg-rose-500/20`;
const organizerTemplate = ORGANIZER_REVIEW_TEMPLATE;
const organizerControls = (): ResearchControls => ({ ...defaultResearchControls(), requireStorage:false, saveProgress:false, allowedDomains:[], checkExisting:true, stopWhenDone:true });
const formatGb = (bytes: number) => (bytes / 1073741824).toFixed(1);
const timestamp = (value: string) => new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function elapsed(task: HermesTask) {
  if (!task.startedAt) return '—';
  const seconds = Math.max(0, Math.floor((Date.parse(task.finishedAt || new Date().toISOString()) - Date.parse(task.startedAt)) / 1000));
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function Status({ task }: { task: HermesTask }) {
  const status = task.status;
  const tint = status === 'completed' ? 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30'
    : ['failed', 'unknown'].includes(status) ? 'text-rose-200 bg-rose-500/10 border-rose-500/30'
      : status === 'queued' || status.startsWith('waiting') || status === 'stopping' ? 'text-amber-200 bg-amber-500/10 border-amber-500/30'
        : 'text-cyan-200 bg-cyan-500/10 border-cyan-500/30';
  return <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-medium capitalize whitespace-nowrap ${tint}`}>
    {status === 'completed' ? <CheckCircle2 className="size-3" /> : active(task) && status !== 'unknown' ? <span className="size-1.5 rounded-full bg-current animate-pulse" /> : null}
    {readable(status)}
  </span>;
}

function Meter({ label, detail, value }: { label: string; detail: string; value: number | null }) {
  return <div className="space-y-1.5 min-w-0">
    <div className="flex justify-between gap-2 text-[11px]"><span className="text-slate-400 truncate">{label}</span><span className="text-slate-200 shrink-0">{detail}</span></div>
    <div className="h-1.5 bg-slate-800 rounded-full overflow-hidden">
      {value !== null && <div className={`h-full rounded-full transition-all ${value > 90 ? 'bg-amber-400' : 'bg-cyan-400'}`} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />}
    </div>
  </div>;
}

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(url, init);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
  return data as T;
}

interface LiveEvent { at: string; text: string }

export interface TaskFocusRequest { id: string; requestId: number; }

export interface TaskProfileSelection {
  id: string;
  requestId: number;
}

export function AgentsWorkspace({ section, onOpenTasks, onOpenApprovals, onOpenSettings, onOrganizerVaultChanged, profileSelection, onProfileSelectionHandled, taskFocus, onTaskFocusHandled, visible = true, children }: {
  section: 'library' | 'tasks';
  onOpenTasks: () => void;
  onOpenApprovals?: (focus?: ApprovalFocus)=>void;
  onOpenSettings: (section: SettingsSection) => void;
  onOrganizerVaultChanged?: (batch:OrganizerBatch)=>void;
  profileSelection?: TaskProfileSelection | null;
  visible?: boolean;
  onProfileSelectionHandled?: () => void;
  taskFocus?: TaskFocusRequest | null;
  onTaskFocusHandled?: () => void;
  children: React.ReactNode;
}) {
  const [profileError, setProfileError] = useState('');
  const [capabilitiesByProfile, setCapabilitiesByProfile] = useState<Record<string, HermesRunCapabilities>>({});
  const [profiles, setProfiles] = useState<HermesProfiles | null>(null);
  const [profileId, setProfileId] = useState('default');
  const capability = capabilitiesByProfile[profileId] || null;
  const composeProfile = profiles?.profiles.find(p => p.id === profileId);
  const webTutor = composeProfile?.purpose === 'learning_web';
  const tutoring = webTutor || composeProfile?.purpose === 'learning';
  const organizers = profiles?.profiles.filter(p => p.purpose === 'knowledge' && p.routing !== 'default' && p.keyConfigured) ?? [];
  const knowledgeProfile = organizers[0];

  const [tasks, setTasks] = useState<HermesTask[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const selectedRef = useRef('');
  const [prompt, setPrompt] = useState('');
  const [workingFolder, setWorkingFolder] = useState('');
  const [toolScope, setToolScope] = useState<HermesToolScope>('unrestricted');
  const [researchMode, setResearchMode] = useState(false);
  const organizerMode = toolScope === 'profile_organizer';
  const [research, setResearch] = useState<ResearchControls>(defaultResearchControls);
  const [researchDomains, setResearchDomains] = useState('');
  const preferenceKey = 'secondbrain.research.organizer';
  const [savedHandoff, setSavedHandoff] = useState(() => {
    try { return localStorage.getItem(preferenceKey) || ''; } catch { return ''; }
  });
  const [handoffOverride, setHandoffProfileId] = useState<string | null>(null);
  const savedOrganizer = organizers.find(p => p.id === savedHandoff);
  const handoffProfileId = handoffOverride ?? savedOrganizer?.id ?? '';
  const rememberHandoff = () => {
    try {
      if (handoffProfileId) localStorage.setItem(preferenceKey, handoffProfileId);
      else localStorage.removeItem(preferenceKey);
      setSavedHandoff(handoffProfileId);
    } catch { setError('Could not save the follow-up default in this browser.'); }
  };
  const [continuedFrom, setContinuedFrom] = useState<HermesTask | null>(null);
  const [resources, setResources] = useState<HermesHostStats | null>(null);
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const loadingRef = useRef(false);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'queue' | 'history'>('all');
  const [liveEvents, setLiveEvents] = useState<LiveEvent[]>([]);
  const [liveState, setLiveState] = useState('Status polling active');
  const composeRef = useRef<HTMLTextAreaElement>(null);

  const select = (id: string) => {
    selectedRef.current = id;
    setSelectedId(id);
  };
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const refreshTasks = useCallback(async function refreshTaskSnapshot() {
    if (loadingRef.current) return;
    loadingRef.current = true;
    const requestedId = selectedRef.current;
    let loaded = false;
    try {
      const data = await json<HermesTaskList>(`/api/hermes/tasks${requestedId ? '?detailId=' + encodeURIComponent(requestedId) : ''}`);
      setTasks(data.tasks);
      setWarning(data.connectionWarning || '');
      // A deep link or click may have selected another task while this
      // response was in flight. Fetch that selection's full detail next.
      if (requestedId === selectedRef.current && !data.tasks.some(task => task.id === requestedId)) select(data.tasks.find(active)?.id || data.tasks[0]?.id || '');
      loaded = true;
    } catch (err) { setWarning(err instanceof Error ? err.message : 'Task status could not be refreshed.'); }
    finally {
      setLoading(false); loadingRef.current = false;
      if (loaded && visibleRef.current && requestedId !== selectedRef.current) void refreshTaskSnapshot();
    }
  }, []);
  // Open a saved task from Home without touching the queued task or draft.
  const handledTaskFocus = useRef<number|null>(null);
  useEffect(() => {
    if (!visible || section !== 'tasks' || !taskFocus || handledTaskFocus.current === taskFocus.requestId) return;
    handledTaskFocus.current = taskFocus.requestId;
    select(taskFocus.id);
    setFilter('all');
    void refreshTasks();
    onTaskFocusHandled?.();
  }, [visible, section, taskFocus, refreshTasks]);
  const refreshProfiles = useCallback(async () => {
    try { setProfiles(await json<HermesProfiles>('/api/hermes/profiles')); setProfileError(''); }
    catch (err) { setProfileError(err instanceof Error ? err.message : 'Profile registry unavailable.'); }
  }, []);
  const refreshCapability = useCallback(async (id: string) => {
    try {
      const cap = await json<HermesRunCapabilities>('/api/hermes/capabilities?profileId='+encodeURIComponent(id));
      setCapabilitiesByProfile(previous => ({...previous,[id]:cap}));
    } catch (err) { setCapabilitiesByProfile(previous => ({...previous,[id]:{ connected: false, runs: false, stop: false, events: false, approval: false,
      message: err instanceof Error ? err.message : 'Gateway unavailable.' }})); }
  }, []);
  const refreshStats = useCallback(async () => {
    try { setResources(await json<HermesHostStats>('/api/hermes/resources')); }
    catch { setResources(null); }
  }, []);

  useEffect(() => { if (visible) void refreshProfiles(); }, [visible, refreshProfiles]);

  const selected = tasks.find(task => task.id === selectedId);
  const activeTask = tasks.find(active);
  // Native agents do not need a running Hermes gateway. Keep monitoring a run
  // already discovered in Task Center even when another Agents section is open.
  const monitorTasks = visible && (section === 'tasks' || Boolean(activeTask));
  useEffect(() => {
    if (!monitorTasks) return;
    void refreshTasks();
    const timer = window.setInterval(() => { if (!busyRef.current) void refreshTasks(); }, 3000);
    return () => window.clearInterval(timer);
  }, [monitorTasks, refreshTasks]);
  useEffect(() => {
    if (!visible || section !== 'tasks') return;
    void refreshStats();
    const timer = window.setInterval(() => void refreshStats(), 10000);
    return () => window.clearInterval(timer);
  }, [visible, section, refreshStats]);
  const queue = useMemo(() => tasks.filter(task => task.status === 'queued').sort((a, b) => a.createdAt.localeCompare(b.createdAt)), [tasks]);
  const history = tasks.filter(terminal);
  const filtered = filter === 'queue' ? queue : filter === 'history' ? history : tasks;
  // The composer may show a different profile from the queued/active task.
  // Server-side start/stop/approval always check the task's own gateway.
  const canStart = !activeTask && !busy;
  const activeProfileId = activeTask ? activeTask.profileId || 'default' : undefined;
  const activeCapability = activeProfileId ? capabilitiesByProfile[activeProfileId] : undefined;
  useEffect(() => {
    if (!monitorTasks) return;
    const refresh = () => { void refreshCapability(profileId); if (activeProfileId && activeProfileId !== profileId) void refreshCapability(activeProfileId); };
    refresh();
    const timer = window.setInterval(refresh,15000);
    return () => window.clearInterval(timer);
  }, [monitorTasks, profileId, activeProfileId, refreshCapability]);
  const configureOrganizer = () => {
    setResearchMode(true); setToolScope('profile_organizer'); setContinuedFrom(null);
    setResearch(organizerControls()); setResearchDomains(''); setWorkingFolder('');
  };
  const chooseProfile = (id: string, purpose?: HermesProfilePurpose) => {
    const role = purpose || profiles?.profiles.find(p=>p.id===id)?.purpose;
    setProfileId(id); setContinuedFrom(null);
    if (role === 'learning'||role === 'learning_web') {
      setResearchMode(false);setToolScope('unrestricted');setHandoffProfileId(null);
      return;
    }
    if (role === 'research' && id !== 'default') { setResearchMode(true); setToolScope('profile_research'); setResearch(prev=>({...prev,requireStorage:true,saveProgress:true})); }
    else if (role === 'knowledge' && id !== 'default') configureOrganizer();
    else if (organizerMode) { setResearchMode(false); setToolScope('unrestricted'); }
    else setToolScope(researchMode ? 'research' : 'unrestricted');
  };
  const handledProfileSelection = useRef<number | null>(null);
  useEffect(() => {
    if (!visible || !profileSelection || handledProfileSelection.current === profileSelection.requestId) return;
    let cancelled = false;
    // Settings may have just registered a new profile. Resolve from the live
    // registry, never a hidden Task Center's earlier cached profile list.
    void (async () => {
      try {
        const latest = await json<HermesProfiles>('/api/hermes/profiles');
        if (cancelled) return;
        setProfiles(latest);
        setProfileError('');
        const chosen = latest.profiles.find(p => p.id === profileSelection.id);
        if (!chosen) {
          setError('The selected Hermes profile is no longer registered. Choose a profile before queuing a task.');
        } else {
          chooseProfile(chosen.id, chosen.purpose);
          if (chosen.purpose === 'knowledge') setPrompt(previous => previous.trim() ? previous : organizerTemplate);
          if (chosen.purpose !== 'research' && chosen.purpose !== 'knowledge') { setResearchMode(false); setToolScope('unrestricted'); }
        }
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'The selected profile could not be loaded.');
      }
      if (!cancelled) {
        handledProfileSelection.current = profileSelection.requestId;
        onProfileSelectionHandled?.();
      }
    })();
    return () => { cancelled = true; };
  }, [visible, profileSelection]);
  const selectOrganizer = () => {
    const target = composeProfile?.purpose === 'knowledge' && composeProfile.keyConfigured ? composeProfile : knowledgeProfile;
    if (!target) { onOpenSettings('connections'); return; }
    chooseProfile(target.id, target.purpose);
    setPrompt(previous => previous.trim() ? previous : organizerTemplate);
  };
  const selectResearch = () => {
    setResearchMode(true); setContinuedFrom(null);
    const target = profiles?.researchDefault || (composeProfile?.purpose==='research' ? profileId : 'default');
    setProfileId(target);
    setToolScope(target==='default'?'research':'profile_research');
    setResearch(prev=>({...prev,requireStorage:true,saveProgress:true}));
  };
  const liveId = visible && activeTask?.runId ? activeTask.id : undefined;
  const hasEvents = activeCapability?.events === true && !activeTask?.research;

  useEffect(() => {
    setLiveEvents([]);
    if (!liveId || !hasEvents) { setLiveState('Status polling active'); return; }
    const controller = new AbortController();
    let retry: number | undefined;
    const connect = async () => {
      if (controller.signal.aborted) return;
      setLiveState('Connecting live event feed…');
      try {
        const res = await apiFetch(`/api/hermes/tasks/${encodeURIComponent(liveId)}/events`, { signal: controller.signal });
        if (!res.ok || !res.body) throw new Error('Event feed unavailable');
        setLiveState('Receiving Hermes tool events');
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        try {
          while (!controller.signal.aborted) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            if (buffer.length > 64000) break;
            let boundary: number;
            while ((boundary = buffer.indexOf('\n\n')) >= 0) {
              const frame = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
              const data = frame.split('\n').find(line => line.startsWith('data:'))?.slice(5);
              if (!data) continue;
              try {
                const event = JSON.parse(data) as { event: string; tool?: string; error?: boolean };
                const description = event.event === 'tool.started' ? `Tool started: ${event.tool}`
                  : event.event === 'tool.completed' ? `Tool finished: ${event.tool}${event.error ? ' (reported error)' : ''}`
                    : readable(event.event.replace('.', ' '));
                setLiveEvents(previous => [...previous, { at: new Date().toISOString(), text: description }].slice(-80));
              } catch { /* Ignore incomplete frames */ }
            }
          }
        } finally { await reader.cancel().catch(() => {}); }
      } catch { if (!controller.signal.aborted) setLiveState('Live feed unavailable; status polling continues'); }
      if (!controller.signal.aborted) retry = window.setTimeout(() => void connect(), 3500);
    };
    void connect();
    return () => { controller.abort(); if (retry !== undefined) clearTimeout(retry); };
  }, [liveId, hasEvents]);

  const mutate = async (url: string, body: object, onSuccess?: (task: HermesTask) => void) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError('');
    try {
      const result = await json<HermesTask>(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      onSuccess?.(result);
    } catch (err) { setError(err instanceof Error ? err.message : 'Task operation failed.'); }
    finally {
      busyRef.current = false; setBusy(false);
      await refreshTasks();
    }
  };
  const enqueue = () => {
    if (profileSelection || !prompt.trim() || (profileId!=='default' && !composeProfile)) return;
    const allowedDomains = organizerMode ? [] : researchDomains.split(/[,\n]+/).map(domain => domain.trim()).filter(Boolean);
    void mutate('/api/hermes/tasks', { prompt: prompt.trim(), workingFolder: organizerMode || tutoring ? '' : workingFolder.trim(), continueTaskId: continuedFrom?.id, toolScope: webTutor?'tutor_web':tutoring?'tutor':toolScope, profileId,
      ...(toolScope === 'profile_research' && handoffProfileId ? { organizerHandoffProfileId: handoffProfileId } : {}),
      ...(researchMode ? { research: { ...research, allowedDomains, ...(organizerMode ? { requireStorage:false, saveProgress:false, checkExisting:true, stopWhenDone:true } : {}) } } : {}) },
      task => { select(task.id); setPrompt(''); setWorkingFolder(''); setContinuedFrom(null); setHandoffProfileId(null); setFilter('all'); });
  };
  const taskAction = (task: HermesTask, action: string, confirmation: string, extra: object = {}) => {
    if (!window.confirm(confirmation)) return;
    void mutate(`/api/hermes/tasks/${encodeURIComponent(task.id)}/${action}`, { confirmed: true, ...extra });
  };
  const start = (task: HermesTask) => task.toolScope==='tutor_web' ?
    taskAction(task,'start',HERMES_CONSENT_MESSAGE+' Approve online search and page extraction for this lesson only? Search terms can leave this computer. Verify the separate profile has no MCP, mobile, terminal or file access. Inventory checks cannot guarantee isolation. Target: '+task.profileLabel+'\n\n'+task.prompt,{webApproved:true})
    : taskAction(task, 'start',
    (task.tutorParentId?'Send this reply and excerpts from up to three prior lesson exchanges to Hermes? Verify local inference and disabled cloud fallback.':HERMES_CONSENT_MESSAGE) + (task.toolScope==='tutor'?' Includes tutor instructions. Verify no MCP connections or tools are enabled in this profile. The gateway inventory may omit tools and cannot enforce isolation.':'') + (task.toolScope === 'profile_organizer' ? ' Read-only review: verify the profile uses /mcp/organizer, the separate Organizer token, and only the five read tools plus discovery helpers (managed connectors disabled). Task-linked MCP reads must be verified. Do not use Knowledge Organizer Desktop chats during this review: reads using the same credential can be attributed to the active task. Recommendations only; no changes to the vault.' : '') + ' Target profile: ' + (task.profileLabel || 'Default Hermes') + '.' + (task.toolScope?.startsWith('profile_') ? ' The reported inventory omits dynamic MCP tools. This is profile-configured scope with reactive event monitoring, not a sandbox; unexpected tools may execute before a stop. Confirm the selected profile is configured.' : '') + (task.continuedFrom ? ' This continues a prior Hermes session and Hermes can use its saved session context.' : '') + ' The task may execute while this tab is closed.' + (task.research && task.toolScope === 'profile_organizer' ? ` Review budget: ${task.research.maxMinutes} minutes; ${task.research.maxToolCalls} observed tool calls; ${task.research.maxSources} full notes. Authorize automatic stop requests at the limits.` : task.research ? ` Research budget: ${task.research.maxMinutes} minutes; ${task.research.maxToolCalls} observed tool calls; ${task.research.maxSources} sources; ${task.research.maxPages} pages. Authorize automatic stop requests at the limits. Note creation and updates remain governed by MCP permissions.` : ''));
  const stop = (task: HermesTask) => taskAction(task, 'stop', task.status === 'queued'
    ? 'Remove this task from the local queue? No request will be sent to Hermes.'
    : 'Request a stop in Hermes? This will not undo any changes already made. Wait for the gateway to confirm cancellation.');

  const registeredAgents = profiles?.profiles.filter(p => p.routing !== 'default' || p.keyConfigured) ?? [];

  return <div className="absolute inset-0 overflow-y-auto p-4 lg:p-5 space-y-4 text-slate-200 bg-[#040d1a]">
    {profileError && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/25 bg-amber-500/10 p-3 text-xs text-amber-100">
      <span>Hermes profile registry: {profileError}</span><button type="button" className={normal} onClick={() => void refreshProfiles()}>Retry</button>
    </div>}

    {section === 'library' && <>
      <InteractiveLab/>
      {children}
      <section className="space-y-3 border-t border-cyan-500/20 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><h3 className="text-base font-semibold text-white">Hermes agents</h3>
            <p className="text-xs text-slate-400 mt-0.5">Optional execution profiles created in Hermes Desktop and registered in Second Brain.</p></div>
          <button type="button" className={normal} onClick={() => onOpenSettings('connections')}>Manage connections <ChevronRight className="size-3" /></button>
        </div>
        {registeredAgents.length ? <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {registeredAgents.map(p => <div key={p.id} className="min-w-0 rounded-xl border border-cyan-500/25 bg-[#07162a] p-3 space-y-2">
            <div className="flex justify-between items-start gap-2">
              <div className="flex gap-2 items-start min-w-0"><Bot className="size-5 shrink-0 text-violet-300" /><div className="min-w-0"><h4 className="text-sm font-semibold text-white truncate">{p.label}</h4><p className="text-xs text-slate-400 capitalize">{p.purpose} · {p.name}{p.id === profiles?.researchDefault ? ' · Research default' : ''}</p></div></div>
              <span className="text-[11px] text-slate-400 shrink-0">{p.keyConfigured ? 'Key configured' : 'Key missing'}</span>
            </div>
            <p className="text-[11px] text-slate-400 break-all">{p.endpoint || 'Endpoint not configured'}</p>
            <button type="button" className={normal} disabled={!p.keyConfigured} onClick={() => {
              chooseProfile(p.id, p.purpose);
              if (p.purpose === 'knowledge') setPrompt(previous => previous.trim() ? previous : organizerTemplate);
              if (p.purpose !== 'research' && p.purpose !== 'knowledge') {
                setResearchMode(false); setToolScope('unrestricted');
              }
              onOpenTasks();
            }}><Plus className="size-3.5" /> Create task</button>
          </div>)}
        </div> : <div className="rounded-lg border border-cyan-500/20 bg-[#07162a] p-4 text-xs text-slate-400">
          {profiles ? 'No Hermes agents registered for tasks. Register a profile in Settings → Connections if you want to use Hermes.' : profileError ? 'Profile list unavailable. Native agents remain available.' : 'Loading registered profiles…'}
        </div>}
      </section>
    </>}

    {section === 'tasks' && <>
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        <div className="rounded-xl border border-violet-400/35 bg-violet-500/15 p-2.5"><Bot className="size-6 text-violet-200" /></div>
        <div><h2 className="text-lg font-semibold text-white tracking-wide">Task Center</h2>
          <div className="text-xs text-slate-400 mt-0.5">Hermes Agent · {composeProfile?.label || 'Default Hermes'}</div></div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`inline-flex items-center gap-1.5 text-xs rounded-lg border px-2.5 py-2 ${capability?.runs && capability.stop ? 'border-emerald-500/30 text-emerald-300 bg-emerald-500/10' : 'border-amber-500/30 text-amber-200 bg-amber-500/10'}`}>
          <span className="size-2 rounded-full bg-current" />{!capability ? 'Checking gateway' : capability.runs && capability.stop ? 'Runs API connected' : 'Runs API unavailable'}
        </span>
        <button className={normal} onClick={() => { void refreshCapability(profileId); void refreshProfiles(); void refreshTasks(); void refreshStats(); }}><RefreshCw className="size-3.5" /> Refresh</button>
        <button className={normal} onClick={() => onOpenSettings('providers')}>AI Providers <ChevronRight className="size-3" /></button>
      </div>
    </header>

    {capability && (!capability.runs || !capability.stop) && <div className="flex gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 text-xs text-amber-100">
      <AlertTriangle className="size-4 shrink-0" /><span>{capability.message} {capability.runs && !capability.stop ? 'Stop controls are not advertised, so new runs are disabled.' : ''} Queueing remains available; no fallback to Direct Chat.</span>
    </div>}
    {profileSelection && <div role="status" className="text-xs text-slate-400">Loading selected Hermes profile…</div>}
    {(error || warning) && <div role="alert" className="rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-xs text-rose-200 whitespace-pre-wrap">{error || warning}</div>}

    <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
      <div className="rounded-xl border border-cyan-500/20 bg-[#07162a] p-3 flex items-center justify-between">
        <div><div className="text-[11px] text-slate-400">Hermes execution slot</div><div className="text-lg font-semibold mt-1 text-white">{activeTask ? '1 / 1 active' : '0 / 1 active'}</div></div>
        <Activity className="size-6 text-cyan-300/80" />
      </div>
      <div className="rounded-xl border border-cyan-500/20 bg-[#07162a] p-3 flex items-center justify-between">
        <div><div className="text-[11px] text-slate-400">Queued tasks</div><div className="text-lg font-semibold mt-1 text-white">{queue.length}</div></div>
        <ListOrdered className="size-6 text-amber-300/80" />
      </div>
      <div className="rounded-xl border border-cyan-500/20 bg-[#07162a] p-3 flex items-center justify-between">
        <div><div className="text-[11px] text-slate-400">Completed successfully</div><div className="text-lg font-semibold mt-1 text-white">{tasks.filter(task => task.status === 'completed').length}</div></div>
        <CheckCircle2 className="size-6 text-emerald-300/80" />
      </div>
    </div>

    <details className="rounded-xl border border-cyan-500/20 bg-[#07162a] p-4 space-y-3">
      <summary className="cursor-pointer text-sm font-semibold text-white"><Cpu className="size-4 text-cyan-300" /> Host resources <span className="text-[10px] text-slate-400 font-normal">· Updates every 10s · entire host</span></summary>
      {resources ? <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <Meter label="CPU" value={resources.cpuPercent} detail={resources.cpuPercent === null ? 'Sampling' : `${resources.cpuPercent.toFixed(0)}%`} />
        <Meter label="System RAM" value={100 * resources.ramUsedBytes / resources.ramTotalBytes} detail={`${formatGb(resources.ramUsedBytes)} / ${formatGb(resources.ramTotalBytes)} GB`} />
        {resources.gpus.length ? resources.gpus.map(gpu => <Meter key={gpu.name} label={gpu.name + (gpu.utilization !== null ? ` · ${gpu.utilization}% GPU` : '')}
          value={100 * gpu.usedMiB / gpu.totalMiB} detail={`${(gpu.usedMiB / 1024).toFixed(1)} / ${(gpu.totalMiB / 1024).toFixed(1)} GB VRAM`} />)
          : <div className="text-xs text-slate-400 flex items-center gap-2"><HardDrive className="size-4" /> NVIDIA telemetry unavailable</div>}
      </div> : <div className="text-xs text-slate-400">Resource sample unavailable.</div>}
    </details>

    <div className="grid grid-cols-1 xl:grid-cols-[minmax(260px,0.8fr)_minmax(0,1.4fr)] gap-3">
      <section className="min-w-0 rounded-xl border border-cyan-500/20 bg-[#07162a] p-3 space-y-3">
        <div className="flex justify-between items-center gap-2">
          <h3 className="font-semibold text-sm text-white">Task queue & history</h3>
          <button className={primary} disabled={!queue.length || !canStart} onClick={() => start(queue[0])}><Play className="size-3.5" /> Start next</button>
        </div>
        <div className="flex gap-1 border-b border-slate-700/50 pb-2">
          {(['all', 'queue', 'history'] as const).map(value => <button key={value} onClick={() => setFilter(value)} className={`rounded-md px-2.5 py-1 text-xs capitalize ${filter === value ? 'bg-cyan-500/15 text-cyan-100' : 'text-slate-400 hover:text-white'}`}>{value}</button>)}
        </div>
        <div className="max-h-[420px] overflow-y-auto space-y-1.5">
          {loading ? <div className="p-4 text-xs text-slate-400 flex gap-2"><Loader2 className="size-4 animate-spin" /> Loading tasks…</div> :
            !filtered.length ? <div className="p-4 text-xs text-slate-400 text-center">No {filter === 'all' ? 'tasks' : filter === 'queue' ? 'queued tasks' : 'finished tasks'} yet.</div> :
              filtered.map(task => <button key={task.id} onClick={() => { select(task.id); void refreshTasks(); }} className={`block w-full text-left p-3 rounded-lg border transition-colors ${selectedId === task.id ? 'border-cyan-400/50 bg-cyan-500/10' : 'border-slate-700/50 bg-[#040f20] hover:border-cyan-500/35'}`}>
                <div className="flex justify-between gap-2 items-center"><span className="text-xs font-medium text-slate-100 truncate">{label(task)}</span><Status task={task} /></div>
                <div className="mt-1.5 flex justify-between text-[10px] text-slate-400"><span>{new Date(task.createdAt).toLocaleString()}</span><span className="truncate ml-2">{task.profileLabel || 'Default Hermes'} · {elapsed(task)}</span></div>
              </button>)}
        </div>
        <p className="text-[11px] text-slate-400">Tasks start only when you confirm them. Keep other Hermes, Craft Anything and LM Studio jobs idle while running a large task on your GPU.</p>
      </section>
      <section className="min-w-0 rounded-xl border border-violet-500/30 bg-[#07162a] p-4 space-y-3">
        <h3 className="font-semibold text-sm text-white flex items-center gap-2"><Plus className="size-4 text-violet-300" /> New task</h3>
        {continuedFrom && <div className="flex justify-between items-center gap-2 bg-violet-500/10 rounded-lg p-2 text-xs text-violet-200">
          <span className="truncate">Continuing Hermes session: {label(continuedFrom)}</span><button onClick={() => setContinuedFrom(null)} className="text-violet-200 underline shrink-0">New session</button>
        </div>}
        <div role="group" aria-label="Task mode" className="grid grid-cols-3 gap-1.5">
          <button type="button" aria-pressed={!researchMode&&!tutoring} className={!researchMode&&!tutoring ? primary : normal} onClick={() => { setResearchMode(false); setToolScope('unrestricted'); setContinuedFrom(null); setProfileId('default'); }}>General task</button>
          <button type="button" aria-pressed={researchMode && !organizerMode} className={researchMode && !organizerMode ? primary : normal} onClick={selectResearch}>Research task</button>
          <button type="button" aria-pressed={organizerMode} className={organizerMode ? primary : normal} onClick={selectOrganizer}>Organize vault</button>
        </div>
        <div className="flex flex-wrap gap-2">
          {(['learning','learning_web'] as const).map(role=>{
            const matches=registeredAgents.filter(p=>p.purpose===role&&p.keyConfigured);
            const label=role==='learning'?'Standard Tutor':'Research Tutor';
            return matches.length?matches.map(p=><button key={p.id} type="button" aria-pressed={p.id===profileId} className={p.id===profileId?primary:normal} onClick={()=>chooseProfile(p.id,p.purpose)}>{label}{matches.length>1?' · '+p.name:''}</button>):
              <button type="button" key={role} className={normal} onClick={()=>onOpenSettings('connections')}>Set up {label}</button>;
          })}
        </div>
        <div className="rounded-lg border border-cyan-500/20 p-3 text-xs space-y-1">
          {tutoring ? <>
            <p className="font-semibold text-cyan-200">{composeProfile.label} · {webTutor?'Research Tutor · Online approval required':'Standard Tutor · Text only'}</p>
            <p>Each task starts fresh. Sends the tutor instructions and your message. No saved cards or vault excerpts are attached automatically.</p>
            <p className="text-amber-200">{webTutor?'Only web_search and web_extract are allowed. Search terms may leave this computer.':'Reported tools block submission.'} Check for hidden MCP connections and cloud fallbacks in Hermes. This check is not a sandbox.</p>
            <button type="button" className={normal} onClick={()=>{if(!prompt.trim()||window.confirm('Replace the current instructions with the example?'))setPrompt(webTutor?researchTutorExample:tutorExample);}}>Use tutor example</button>
          </> : <>
          <p className="text-white font-medium">{composeProfile?.label || (profileId==='default'?'Default Hermes':'Profile unavailable')} · {organizerMode?'Read-only Organizer review':researchMode?'Research task':'General task'}</p>
          <p className="text-slate-400">{organizerMode?'Review knowledge and propose changes for approval.':researchMode?'Research within the selected budget and storage requirements.':'Run explicit instructions using the selected Hermes profile.'}</p>
          <p className="text-amber-200">{toolScope==='unrestricted'?'Unrestricted scope: all enabled tools may be available.':'Scope: '+toolScope.replaceAll('_',' ')+' · Scope checks are not a sandbox.'}{workingFolder?' · Working folder set':''}</p></>}
        </div>
        <details className="rounded-lg border border-slate-700/70 p-3 space-y-3">
        <summary className="cursor-pointer text-xs font-medium text-cyan-200">Advanced execution settings</summary>
        <label className="block text-xs text-slate-300">Hermes execution profile
          <select value={profileId} onChange={e=>chooseProfile(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-[#040d1b] px-2.5 py-2 text-xs text-white">
            {profileId!=='default' && !composeProfile && <option value={profileId}>Profile unavailable — select another explicitly</option>}
            {(profiles?.profiles || [{id:'default',label:'Default Hermes'}]).map(p=><option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
          <span className="block text-[11px] text-slate-400 mt-1 break-all">{composeProfile?.endpoint || 'Existing default gateway'} · Saved with this task</span>
        </label>
        {!tutoring&&<section className="rounded-lg border border-slate-700 bg-[#040d1b] p-3 space-y-2 text-xs">
          <label className="block text-slate-300">Hermes tool scope
            <select value={toolScope} onChange={e => { const next = e.target.value as HermesToolScope; setToolScope(next); if (next !== 'unrestricted') setContinuedFrom(null); if (next==='profile_research') setResearch(prev=>({...prev,requireStorage:true})); if (next==='profile_organizer') configureOrganizer(); }} className="mt-1 w-full rounded-md border border-slate-700 bg-[#07162a] p-2 text-white">
              <option value="unrestricted">General — all gateway tools</option>
              {researchMode && composeProfile?.purpose==='research' && profileId!=='default' && <option value="profile_research">Research profile — configured + observed</option>}
              {researchMode && composeProfile?.purpose==='knowledge' && profileId!=='default' && <><option value="profile_organizer">Knowledge Organizer — read-only + observed</option><option value="profile_knowledge">Knowledge profile — may write</option></>}
              <option value="research">Research — full inventory check</option>
              <option value="knowledge">Knowledge — full inventory check</option>
            </select>
          </label>
          <div className="text-slate-400 flex flex-wrap items-center justify-between gap-2"><span>{capability?.inventory?.available ? capability.inventory.toolNames.length + ' tools reported by gateway' : 'Tool inventory unavailable'}</span><button type="button" className="text-cyan-200 underline" onClick={() => void refreshCapability(profileId)}>Refresh inventory</button></div>
          {capability?.inventory?.available && <details className="text-slate-400"><summary className="cursor-pointer">View enabled tools</summary><div className="mt-1 max-h-32 overflow-auto text-[11px] break-all">{capability.inventory.toolNames.join(', ') || 'No tools reported'}</div></details>}
          {toolScope === 'unrestricted' ? <p className="text-amber-200">All gateway tools may be available to the model.</p> :
            <div className="space-y-1.5 text-slate-300"><p>{toolScope.startsWith('profile_') ? 'Profile-observed scope checks the reported built-in/plugin tools; Hermes does not enumerate all dynamic MCP tools. Out-of-scope tool events trigger a stop request. This is reactive monitoring, not a sandbox.' : 'Full inventory check requires all allowed MCP tool names to be reported. Some Hermes versions omit dynamic MCP tools; a dedicated profile-observed scope is available when configured. This is a reported-inventory snapshot, not a sandbox.'}</p>
              <details open><summary className="cursor-pointer text-cyan-200">Hermes config.yaml (merge into existing settings)</summary>
                <pre className="mt-1 whitespace-pre-wrap select-all rounded bg-slate-950 p-2 text-cyan-100">{'platform_toolsets:\n  api_server: [' + (['research','profile_research'].includes(toolScope) ? 'web, ' : '') + 'mcp-second_brain]' + (organizerMode ? '\n  cli: [mcp-second_brain]\ntools:\n  tool_search:\n    enabled: "auto"\n  connectors:\n    enabled: false' : '')}</pre>
                <p className="mt-1 text-[11px] text-slate-400">Restart Hermes, refresh inventory, and then start the queued task. Apply only inside the selected Hermes profile, not the default/mobile profile; other API tasks in that same profile are affected.</p>
              </details>
            </div>}
        </section>}
        {!tutoring&&!organizerMode && <label className="block text-xs text-slate-300">Working folder (optional)
          <input value={workingFolder} onChange={event => setWorkingFolder(event.target.value)} maxLength={1000} placeholder="C:\\Users\\you\\Desktop\\Project"
            className="mt-1.5 w-full rounded-lg border border-cyan-500/25 bg-[#040d1b] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-300" />
        </label>}
        </details>
        {organizerMode && <div className="rounded-lg bg-cyan-500/5 border border-cyan-500/25 p-3 space-y-2 text-xs text-slate-200">
          <p><strong className="text-cyan-100">Review only.</strong> Use the dedicated Organizer credential and <code>/mcp/organizer</code> endpoint. The agent returns recommendations for approval without making vault changes. Do not use the Organizer in Desktop while a review is active; its reads could count toward that review. Profile monitoring is reactive and cannot verify the actual Hermes configuration.</p>
          <div className="flex flex-wrap gap-2"><button type="button" onClick={() => onOpenSettings('mcp')} className={normal}>Organizer MCP credential</button><button type="button" onClick={() => { if (!prompt.trim() || window.confirm('Replace the current instructions with the organization review template?')) setPrompt(organizerTemplate); }} className={normal}>Use review template</button></div>
        </div>}
        <label className="block text-xs text-slate-300">Instructions
          <textarea ref={composeRef} value={prompt} onChange={event => setPrompt(event.target.value)} rows={5} maxLength={16000}
            placeholder="Describe exactly what Hermes should do…"
            className="mt-1.5 w-full resize-y rounded-lg border border-cyan-500/25 bg-[#040d1b] p-3 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-300" />
        </label>
        {researchMode && <ResearchControlsPanel value={research} onChange={setResearch} domains={researchDomains} onDomainsChange={setResearchDomains} eventsAvailable={capability?.events === true} requireStorageLocked={toolScope==='profile_research'} organizerMode={organizerMode} />}
        {toolScope === 'profile_research' && <div className="rounded-lg border border-cyan-500/25 bg-[#081524] p-3 space-y-2">
          <label className="block text-xs font-medium text-slate-200">After verified research
            <select value={handoffProfileId} onChange={event => setHandoffProfileId(event.target.value)} className="mt-1.5 w-full rounded-md border border-slate-700 bg-[#07162a] p-2 text-xs">
              <option value="">No follow-up review</option>
              {organizers.map(p=><option key={p.id} value={p.id}>Queue review · {p.label}</option>)}
            </select>
          </label>
          <p className="text-[11px] text-slate-400">After a verified save, queue a focused read-only review of the research note. You still confirm Start and all organization changes.</p>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
            <span>Default in this browser · {savedOrganizer?.label || (savedHandoff ? 'Saved profile unavailable' : 'No follow-up review')}</span>
            <button type="button" className={normal} disabled={busy || savedHandoff === handoffProfileId} onClick={rememberHandoff}>
              {handoffProfileId ? 'Save as default' : 'Clear default'}
            </button>
          </div>
          {!knowledgeProfile && <p className="text-xs text-amber-200">Register a Knowledge Organizer profile and dedicated read-only MCP credential first.</p>}
        </div>}
        <div className="flex justify-between gap-3 items-center">
          <span className="text-[11px] text-slate-400">{organizerMode ? 'Review and approve proposals after the verified task finishes.' : 'Folder guidance is not a sandbox. Hermes controls its own tools and file permissions.'}</span>
          <button className={primary} onClick={enqueue} disabled={busy || Boolean(profileSelection) || !prompt.trim() || (profileId!=='default' && !composeProfile)}><Plus className="size-4" /> Queue task</button>
        </div>
        <div className="rounded-lg bg-amber-500/5 border border-amber-500/20 p-2.5 text-xs text-amber-200 flex gap-2">
          <ShieldCheck className="size-4 shrink-0" /><span>Only your explicit instructions are sent. Verify Hermes uses LM Studio and has no cloud fallbacks. No vault retrieval is attached; Hermes may retrieve notes through its configured MCP.</span>
        </div>
      </section>
    </div>
    {selected && <section className="rounded-xl border border-cyan-500/25 bg-[#07162a] p-4 space-y-4">
      <div className="flex flex-wrap justify-between gap-2 items-center">
        <div className="min-w-0"><h3 className="text-sm font-semibold text-white truncate">{label(selected)}</h3><div className="text-[11px] text-slate-400 mt-1">{new Date(selected.createdAt).toLocaleString()} · Elapsed {elapsed(selected)}</div></div>
        <div className="flex flex-wrap gap-2 items-center"><Status task={selected} />
          {selected.status === 'queued' && <><button className={primary} disabled={!canStart} onClick={() => start(selected)}><Play className="size-3.5" /> Start</button><button className={danger} disabled={busy} onClick={() => stop(selected)}><Square className="size-3.5" /> Remove from queue</button></>}
          {active(selected) && selected.runId && selected.status !== 'stopping' && <button className={danger} disabled={busy} onClick={() => stop(selected)}><Square className="size-3.5" /> Stop run</button>}
          {selected.status === 'unknown' && <button className={danger} disabled={busy} onClick={() => taskAction(selected, 'acknowledge', 'Only continue after checking the Hermes gateway and confirming no work is still running. This clears the local execution slot but does NOT stop or resolve the Hermes run. Acknowledge the uncertain outcome?')}>Acknowledge unknown</button>}
          {selected.status === 'completed' && (!selected.profileId || selected.profileId==='default' || profiles?.profiles.some(p=>p.id===selected.profileId)) && (!selected.toolScope || selected.toolScope === 'unrestricted') && <button className={normal} onClick={() => { setContinuedFrom(selected); setProfileId(selected.profileId || 'default'); setToolScope('unrestricted'); setWorkingFolder(selected.workingFolder || ''); setResearchMode(Boolean(selected.research)); if (selected.research) { setResearch(selected.research); setResearchDomains(selected.research.allowedDomains.join(', ')); } composeRef.current?.scrollIntoView({ block: 'nearest' }); composeRef.current?.focus(); }}><RotateCcw className="size-3.5" /> Continue session</button>}
          {terminal(selected) && <button className={danger} disabled={busy} onClick={() => taskAction(selected, 'remove', 'Delete the local task history? This does not delete Hermes session history or files it created.')}><Trash2 className="size-3.5" /> Delete history</button>}
        </div>
      </div>
      {selected.status === 'unknown' && <div className="p-3 rounded-lg border border-rose-500/25 bg-rose-500/10 text-xs text-rose-200">The execution outcome is uncertain. No additional Hermes task will start until the run is resolved or you explicitly acknowledge it. Inspect Hermes before proceeding.</div>}
      {selected.status === 'waiting_for_clarification' && <div className="p-3 rounded-lg border border-amber-500/25 bg-amber-500/10 text-xs text-amber-200">Hermes is waiting for clarification. Answer in the Hermes interface that owns this run; this version does not send clarification responses.</div>}
      {selected.status === 'waiting_for_approval' && <div className="space-y-2 rounded-lg border border-amber-500/35 bg-amber-500/10 p-3">
        <div className="flex gap-2 items-center justify-between"><h4 className="text-xs font-semibold text-amber-200">Approval requested</h4>{onOpenApprovals&&<button className={normal} onClick={()=>onOpenApprovals({kind:'hermes',id:selected.id})}>Open Approvals</button>}</div>
        {!selected.approvals.length ? <p className="text-xs text-amber-100">This gateway did not expose a reviewable approval identity and action. Review it in Hermes; approval is intentionally unavailable here.</p> :
          selected.approvals.map(approval => <div key={approval.requestId} className="rounded-lg bg-[#081323] p-3">
            <pre className="text-xs text-slate-200 whitespace-pre-wrap break-words">{approval.description}</pre>
            <div className="flex gap-2 mt-2"><button disabled={busy} className={primary} onClick={() => taskAction(selected, 'approval', `Allow this specific action once?\n\n${approval.description}`, { choice: 'once', requestId: approval.requestId, generation: approval.generation })}>Approve once</button>
              <button disabled={busy} className={danger} onClick={() => taskAction(selected, 'approval', 'Deny this specific tool action?', { choice: 'deny', requestId: approval.requestId, generation: approval.generation })}>Deny</button></div>
          </div>)}
      </div>}
      <div className="text-xs text-slate-300">Hermes profile: <strong className="text-cyan-200">{selected.profileLabel || 'Default Hermes'}</strong></div>
      {selected.toolScope && <div className="text-xs text-slate-300">Tool scope: {readable(selected.toolScope)} {selected.admittedToolCount !== undefined ? '· ' + selected.admittedToolCount + ' gateway-reported tools at admission' : ''}</div>}
      <ResearchTaskDetails task={selected} />
      {selected.toolScope === 'profile_research' && !selected.organizerHandoff && selected.status === 'queued' &&
        <p className="text-xs text-slate-300">No Organizer follow-up selected. You can queue one after verified storage.</p>}
      {selected.organizerHandoff && <div className="rounded-lg border border-cyan-500/25 bg-[#081524] p-3 text-xs space-y-2">
        <div className="font-semibold text-cyan-100">Organizer follow-up · {selected.organizerHandoff.profileLabel}</div>
        <p className="text-slate-300">{selected.organizerHandoff.message || 'Waiting for verified research completion.'}</p>
        {selected.organizerHandoff.taskId && tasks.some(t=>t.id===selected.organizerHandoff!.taskId) && <button className={normal} onClick={()=>{select(selected.organizerHandoff!.taskId!);void refreshTasks();}}>Open Organizer review</button>}
      </div>}
      {selected.toolScope === 'profile_research' && selected.status === 'completed' && selected.research?.requireStorage &&
        selected.storageVerification?.status === 'verified' && (!selected.organizerHandoff || selected.organizerHandoff.status === 'skipped') &&
        <div className="rounded-lg border border-cyan-500/25 bg-[#081524] p-3 text-xs space-y-2">
          <p>Queue a read-only review of this verified note. You start the review separately.</p>
          {organizers.map(p => <button type="button" key={p.id} className={normal} disabled={busy}
            onClick={() => taskAction(selected, 'organizer-review',
              `Queue a read-only review of ${selected.storageVerification?.noteId} with ${p.label}? You will start it separately.`, {profileId:p.id})}>
            {selected.organizerHandoff ? 'Retry with ' : 'Send to '}{p.label}
          </button>)}
          {!organizers.length && <button type="button" className={normal} onClick={() => onOpenSettings('connections')}>Set up Knowledge Organizer</button>}
        </div>}
      {selected.researchSource && <div className="rounded-lg border border-cyan-500/25 bg-[#081524] p-3 text-xs space-y-2"><div className="font-semibold text-cyan-100">Research handoff</div><p className="text-slate-300 break-all">Verified research note: {selected.researchSource.noteId}</p>{tasks.some(t=>t.id===selected.researchSource!.taskId)&&<button className={normal} onClick={()=>{select(selected.researchSource!.taskId);void refreshTasks();}}>View research task</button>}</div>}
      {selected.toolScope==='profile_organizer' && selected.status==='completed' && selected.organizerVerification?.status==='verified' && (onOpenApprovals?<div className="rounded-lg border border-cyan-500/25 p-3 flex flex-wrap items-center justify-between gap-2"><span className="text-sm text-slate-200">Inspect the verified review, preview changes and view decision history.</span><button className={primary} onClick={()=>onOpenApprovals({kind:'organizer',id:selected.id})}>Review in Approvals</button></div>:<OrganizerChangesPanel key={selected.id} taskId={selected.id} onVaultChanged={onOrganizerVaultChanged} />)}
      {selected.error && <div className="text-xs text-rose-200">{selected.error}</div>}
      <div className="grid lg:grid-cols-2 gap-4">
        <div className="min-w-0 space-y-3">
          <div><h4 className="text-xs font-semibold text-slate-300 mb-1.5">Submitted instructions</h4><pre className="p-3 max-h-56 overflow-y-auto whitespace-pre-wrap break-words bg-[#040d1b] border border-slate-700/50 rounded-lg text-xs text-slate-200">{selected.prompt}</pre>{selected.workingFolder && <p className="text-xs text-slate-400 mt-1 break-all">Requested folder: {selected.workingFolder}</p>}</div>
          <div><h4 className="text-xs font-semibold text-slate-300 mb-1.5">Agent output</h4><pre className="min-h-24 p-3 max-h-[400px] overflow-y-auto whitespace-pre-wrap break-words bg-[#040d1b] border border-slate-700/50 rounded-lg text-xs text-slate-200">{selected.output || (terminal(selected) ? 'No output returned.' : 'Waiting for the gateway to return output…')}</pre>
            {selected.outputTruncated && <p className="text-xs text-amber-200">Output truncated in local history. Review full output in Hermes.</p>}
          </div>
          <div className="text-[11px] text-slate-400 space-y-1 break-all">
            <div>Run: {selected.runId || 'Not submitted'}</div><div>Session: {selected.sessionId}</div>
            <div>Actual runtime: {selected.runtime?.provider || selected.runtime?.model ? [selected.runtime.provider, selected.runtime.model].filter(Boolean).join(' · ') : 'Not reported'}</div>
            <div>Tokens: {selected.usage?.inputTokens ?? '—'} in · {selected.usage?.outputTokens ?? '—'} out</div>
          </div>
        </div>
        <div className="min-w-0 space-y-2">
          <h4 className="text-xs font-semibold text-slate-300 flex gap-1.5 items-center"><Clock3 className="size-3.5" /> Run activity</h4>
          <div className="rounded-lg border border-slate-700/50 bg-[#040d1b] p-3 max-h-[430px] overflow-auto space-y-2">
            {selected.history.map((event, index) => <div key={event.at + index} className="flex text-xs gap-2"><span className="text-slate-500 whitespace-nowrap">{timestamp(event.at)}</span><span className="text-slate-200">{event.message}</span></div>)}
            {selected.id === activeTask?.id && liveEvents.map((event, index) => <div key={event.at + index} className="flex text-xs gap-2"><span className="text-slate-500 whitespace-nowrap">{timestamp(event.at)}</span><span className="text-cyan-200">{event.text}</span></div>)}
          </div>
          {active(selected) && <p className="text-[11px] text-slate-400">{selected.research ? 'Research tool starts are monitored by the backend budget counter; status and safety metadata persist.' : `${liveState}. Tool events are live-only without argument or result previews; status changes persist.`}</p>}
        </div>
      </div>
    </section>}
    </>}
  </div>;
}
