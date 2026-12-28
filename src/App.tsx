import type { OrganizerBatch } from './types/organizerChanges';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  AlertCircle,
  Brain,
  Eraser,
  FlaskConical,
  Maximize2,
  Minimize2,
  RotateCcw,
  LayoutGrid,
  PanelLeft,
  X,
} from 'lucide-react';
import {
  createBlankBrainState,
  DEFAULT_AI_PROVIDERS,
  withHermesProvider,
  INITIAL_BRAIN_STATE,
} from './data/initialBrainData';
import {
  ActivityEvent,
  AiProvider,
  BackendProviderId,
  BrainAgent,
  BrainInsight,
  BrainNode,
  BrainProject,
  BrainScanCluster,
  BrainScanConnectionMove,
  BrainState,
  CenterTab,
  SettingsSection,
  ConnectedFolder,
  GeminiQueryResult,
  LifeDomain,
  LocalDiscoverySummary,
  MapViewMode,
  NodeSnapshot,
  ProviderStatusItem,
  SecurityStatusInfo,
  UserProfile,
  VaultDocSummary,
  VaultStatusInfo,
  WorkspaceMode,
} from './types/brain';
import { SecurityLockScreen } from './components/SecurityLockScreen';
import { SecuritySettings } from './components/SecurityModal';
import { SettingsWorkspace, PreferencesPanel } from './components/SettingsWorkspace';
import { AiRouterView } from './components/AiRouterView';
import { VaultSearchView } from './components/VaultSearchView';
import { PluginsBackupView } from './components/PluginsBackupView';
import { SecondBrainMcpPanel } from './components/SecondBrainMcpPanel';
import {
  apiFetch,
  clearAllBrowserSecrets,
  installAuthenticatedFetch,
  purgePlaintextWorkspaceStorage,
} from './utils/securityClient';
import { TopHeader } from './components/TopHeader';
import { LeftSidebar } from './components/LeftSidebar';
import { WorkspaceNavigation, workspaceLocation } from './components/WorkspaceNavigation';
import { WorkspaceViewport } from './components/WorkspaceViewport';
import { VisionInteractionCenter } from './components/VisionInteractionCenter';
import type { ApprovalFocus, MaintenanceApprovalDraft } from './types/approvals';
import { ApprovalsWorkspace } from './components/ApprovalsWorkspace';
import { HomeDashboard } from './components/HomeDashboard';
import {LearningWorkspace} from './components/LearningWorkspace';
import { KnowledgeMaintenance } from './components/KnowledgeMaintenance';
import { AgentConnectionSettings } from './components/AgentConnectionSettings';
import type { TaskProfileSelection, TaskFocusRequest } from './components/HermesAgentCenter';
import { KnowledgeMapCanvas } from './components/KnowledgeMapCanvas';
import { CenterSubViews } from './components/CenterSubViews';
import { BottomCenterStrip } from './components/BottomCenterStrip';
import { NodeInspectorModal } from './components/NodeInspectorModal';
import { ActionModals, ActiveModalType } from './components/ActionModals';
import { IngestCommitItem } from './components/FileIngestModal';
import { FolderCommitPayload } from './components/FolderConnectModal';
import {
  AutoTagLinkApplyItem,
  AutoTagUpdateItem,
} from './components/AutoTagModal';
import {
  ProgramToolsView,
  type AskChatMode,
} from './components/LiveAiChatWidget';
import {
  mapBackendToRouterProviderId,
  resolveBackendIdFromRouterProvider,
  resolveRouterProviderToBackend,
  type SelectedBackendTarget,
} from './utils/aiProviderSync';
import {
  appendShiftedExcerptToText,
  stripExcerptFromText,
} from './utils/nodeContentShift';
import {
  applyBrainScanOrganization,
  type BrainScanMovedPath,
} from './utils/brainScanOrganizer';
import {
  buildCanonicalTagVocabulary,
  extractAutoTagsForNote,
  findTagConnectionsForSingleNode,
  isNoiseTag,
} from './utils/autoTagger';
import {
  canCreateChildSubDomain,
  enforceCleanSubDomainLinksForNodes,
  getDomainDepth,
  removeLifeDomain,
  toggleNodeLinkWithSubDomainCleanup,
} from './utils/domainHierarchy';
import {
  generateUniqueDomainId,
  slugifyDomainName,
} from './utils/domainSuggestion';
import {
  parseClientIngestionError,
  type ParsedIngestionError,
} from './utils/ingestionErrorParser';

const LEGACY_STORAGE_KEY = 'second-brain-os-v1';
const WORKSPACE_MODE_KEY = 'second-brain-os-workspace-mode-v1';
const MY_BRAIN_STORAGE_KEY = 'second-brain-os-mybrain-v1';
const SIMULATION_STORAGE_KEY = 'second-brain-os-simulation-v1';

function getStorageKeyForMode(mode: WorkspaceMode): string {
  return mode === 'simulation' ? SIMULATION_STORAGE_KEY : MY_BRAIN_STORAGE_KEY;
}

function loadInitialWorkspaceMode(): WorkspaceMode {
  try {
    const saved = localStorage.getItem(WORKSPACE_MODE_KEY);
    if (saved === 'simulation' || saved === 'my-brain') {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return 'my-brain';
}

function loadBrainForMode(mode: WorkspaceMode): BrainState {
  try {
    const primaryKey = getStorageKeyForMode(mode);
    const raw = localStorage.getItem(primaryKey);
    if (raw) {
      const parsed = JSON.parse(raw) as BrainState;
      if (parsed && Array.isArray(parsed.nodes) && parsed.profile) {
        return parsed;
      }
    }
    if (mode === 'simulation') {
      const legacyRaw = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (legacyRaw) {
        const legacyParsed = JSON.parse(legacyRaw) as BrainState;
        if (legacyParsed && Array.isArray(legacyParsed.nodes) && legacyParsed.profile) {
          localStorage.setItem(SIMULATION_STORAGE_KEY, legacyRaw);
          return legacyParsed;
        }
      }
      return INITIAL_BRAIN_STATE;
    }
  } catch {
    // Fallback below
  }
  return mode === 'simulation' ? INITIAL_BRAIN_STATE : createBlankBrainState();
}

function getCurrentTimeLabel(): string {
  return new Date().toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export default function App() {
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>(loadInitialWorkspaceMode);
  const [brain, setBrain] = useState<BrainState>(() => loadBrainForMode(loadInitialWorkspaceMode()));
  const [workspaceRestored, setWorkspaceRestored] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const serverSnapshots = useRef<Partial<Record<WorkspaceMode, BrainState>>>({});
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const [confirmingBlankStart, setConfirmingBlankStart] = useState(false);
  const [isSwitchingWorkspace, setIsSwitchingWorkspace] = useState(false);
  const initialVaultSyncedRef = useRef(false);
  const latestDomainsRef = useRef<LifeDomain[]>(brain.domains);
  latestDomainsRef.current = brain.domains;
  const [centerTab, setCenterTab] = useState<CenterTab>('home');
  const [navigationCollapsed, setNavigationCollapsed] = useState(false);
  const [mapToolsOpen, setMapToolsOpen] = useState(false);
  const [lastAgentPage, setLastAgentPage] = useState<'agents' | 'tasks' | null>(null);
  const [taskProfileSelection, setTaskProfileSelection] = useState<TaskProfileSelection | null>(null);
  const profileSelectionCounter = useRef(0);
  const [taskFocus, setTaskFocus] = useState<TaskFocusRequest|null>(null);
  const taskFocusCounter = useRef(0);
  const [maintenanceFocus, setMaintenanceFocus] = useState<string|null>(null);
  const [approvalFocus,setApprovalFocus] = useState<ApprovalFocus|null>(null);
  const [maintenanceDrafts,setMaintenanceDrafts] = useState<MaintenanceApprovalDraft[]>([]);
  const [maintenanceInitialDraft,setMaintenanceInitialDraft] = useState<MaintenanceApprovalDraft|null>(null);
  const isAgentPage = centerTab === 'agents' || centerTab === 'tasks';
  useEffect(() => {
    if (centerTab === 'agents' || centerTab === 'tasks') setLastAgentPage(centerTab);
    if (centerTab !== 'settings') setConfirmingBlankStart(false);
  }, [centerTab]);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('providers');
  useEffect(() => {
    setTaskProfileSelection(null);
    setTaskFocus(null);
    setMaintenanceFocus(null);
    setConfirmingBlankStart(false);
  }, [workspaceMode]);
  useEffect(() => {
    if (settingsSection !== 'storage') setConfirmingBlankStart(false);
  }, [settingsSection]);

  const [vaultSettingsRevision, setVaultSettingsRevision] = useState(0);
  const [mapViewMode, setMapViewMode] = useState<MapViewMode>('graph');
  const [isCenterExpanded, setIsCenterExpanded] = useState(false);
  const [focusMode, setFocusMode] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDomainFilter, setSelectedDomainFilter] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [isQueryingAI, setIsQueryingAI] = useState(false);
  const [isSyncingSources, setIsSyncingSources] = useState(false);
  const [activeModal, setActiveModal] = useState<ActiveModalType>(null);

  // Local Vault & Two-Way Knowledge Map Sync state
  const [vaultStatus, setVaultStatus] = useState<VaultStatusInfo | null>(null);
  const [recentVaultDocs, setRecentVaultDocs] = useState<VaultDocSummary[]>([]);
  const [openVaultPath, setOpenVaultPath] = useState<string | null>(null);
  const [backendStatuses, setBackendStatuses] = useState<ProviderStatusItem[]>([]);
  const [localDiscovery, setLocalDiscovery] = useState<LocalDiscoverySummary | null>(null);
  const [preferredModelsByProvider, setPreferredModelsByProvider] = useState<
    Partial<Record<BackendProviderId, string>>
  >({});
  const [quickActionsOpen, setQuickActionsOpen] = useState(false);
  const [quickNoteFocusTrigger, setQuickNoteFocusTrigger] = useState(0);
  const [sampleBannerDismissed, setSampleBannerDismissed] = useState(false);
  const [askChatMode, setAskChatMode] = useState<AskChatMode>('chat');
  const [ingestionErrorToast, setIngestionErrorToast] =
    useState<ParsedIngestionError | null>(null);
  const [securityReady, setSecurityReady] = useState(false);
  const [securityStatus, setSecurityStatus] = useState<SecurityStatusInfo | null>(null);
  const [lockReason, setLockReason] = useState<'manual' | 'idle-timeout' | 'startup' | null>(null);
  const securityConfiguredRef = useRef(false);
  securityConfiguredRef.current = Boolean(securityStatus?.configured);

  const applyProviderStatusPayload = useCallback(
    (data: {
      providers: ProviderStatusItem[];
      localDiscovery?: LocalDiscoverySummary;
      customConfig?: { baseUrl: string; modelId: string };
    }) => {
      setBackendStatuses(data.providers);
      if (data.localDiscovery) {
        setLocalDiscovery(data.localDiscovery);
      }
      setPreferredModelsByProvider((prev) => {
        const next: Partial<Record<BackendProviderId, string>> = { ...prev };
        for (const p of data.providers) {
          if (!next[p.id] && p.models[0]?.id) {
            next[p.id] = p.models[0].id;
          }
        }
        if (data.customConfig?.modelId && !next.custom) {
          next.custom = data.customConfig.modelId;
        }
        return next;
      });
      if (data.customConfig?.baseUrl) {
        setBrain((prev) =>
          prev.activeCustomBaseUrl
            ? prev
            : { ...prev, activeCustomBaseUrl: data.customConfig?.baseUrl }
        );
      }
    },
    []
  );

  const loadBackendProviders = useCallback(async () => {
    try {
      const res = await apiFetch('/api/providers/status');
      if (!res.ok) return;
      const data = (await res.json()) as {
        providers: ProviderStatusItem[];
        localDiscovery?: LocalDiscoverySummary;
        customConfig?: { baseUrl: string; modelId: string };
      };
      applyProviderStatusPayload(data);
    } catch {
      // Ignore transient offline probe error
    }
  }, [applyProviderStatusPayload]);

  const rescanLocalModels = useCallback(async () => {
    try {
      const res = await apiFetch('/api/providers/rescan-local', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        providers: ProviderStatusItem[];
        localDiscovery?: LocalDiscoverySummary;
        customConfig?: { baseUrl: string; modelId: string };
      };
      applyProviderStatusPayload(data);
    } catch {
      // Ignore transient offline probe error
    }
  }, [applyProviderStatusPayload]);

  const isVaultLocked = Boolean(securityStatus?.configured && securityStatus?.locked);
  useEffect(()=>{
    setMaintenanceDrafts([]);setMaintenanceInitialDraft(null);setApprovalFocus(null);
  },[workspaceMode,vaultStatus?.vaultPath,isVaultLocked]);

  useEffect(() => {
    installAuthenticatedFetch(() => {
      clearAllBrowserSecrets();
      purgePlaintextWorkspaceStorage();
      serverSnapshots.current = {};
      initialVaultSyncedRef.current = false;
      setWorkspaceRestored(false);
      setBrain(createBlankBrainState());
      setSelectedNodeId(null);
      setActiveModal(null);
      setQuickActionsOpen(false);
      setAskChatMode('chat');
      setLockReason('idle-timeout');
      setSecurityStatus((prev) => (prev ? { ...prev, locked: true } : prev));
    });

    let cancelled = false;
    const probeSecurity = async () => {
      try {
        const res = await apiFetch('/api/security/status');
        if (res.ok) {
          const st = (await res.json()) as SecurityStatusInfo;
          if (cancelled) return;
          setSecurityStatus(st);
          if (st.configured) {
            purgePlaintextWorkspaceStorage();
            if (st.locked) {
              setLockReason('startup');
              setBrain(createBlankBrainState());
            }
          }
        }
      } catch {
        // Offline/startup fallback
      } finally {
        if (!cancelled) setSecurityReady(true);
      }
    };
    void probeSecurity();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!securityReady || !securityStatus?.configured || securityStatus.locked) return;
    if (securityStatus.idleTimeoutMinutes <= 0) return;
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const res = await apiFetch('/api/security/status');
          if (!res.ok) return;
          const next = (await res.json()) as SecurityStatusInfo;
          setSecurityStatus(next);
          if (next.locked) {
            clearAllBrowserSecrets();
            purgePlaintextWorkspaceStorage();
            serverSnapshots.current = {};
            initialVaultSyncedRef.current = false;
            setWorkspaceRestored(false);
            setBrain(createBlankBrainState());
            setSelectedNodeId(null);
            setActiveModal(null);
            setQuickActionsOpen(false);
            setAskChatMode('chat');
            setLockReason('idle-timeout');
          }
        } catch {
          // ignore transient poll failure
        }
      })();
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [
    securityReady,
    securityStatus?.configured,
    securityStatus?.locked,
    securityStatus?.idleTimeoutMinutes,
  ]);

  useEffect(() => {
    if (!securityReady || isVaultLocked) return;
    void loadBackendProviders();
  }, [loadBackendProviders, securityReady, isVaultLocked]);

  const syncVaultToMap = useCallback(async () => {
    try {
      const res = await apiFetch('/api/vault/status');
      if (!res.ok) return;
      const data = (await res.json()) as {
        status: VaultStatusInfo;
        docs: VaultDocSummary[];
      };
      setVaultStatus(data.status);
      setRecentVaultDocs(data.docs.slice(0, 8));

      setBrain((prev) => {
        const previousVaultNodes = new Map(prev.nodes.filter((n) => n.ingestionMode === 'vault-sync' && n.vaultRelativePath).map((n) => [n.vaultRelativePath!, n]));
        const previousVaultIds = new Map(prev.nodes.filter(n=>n.ingestionMode==='vault-sync').map(n=>[n.id,n]));
        const preservedNodes = prev.nodes.filter((n) => n.ingestionMode !== 'vault-sync');
        const byPath = new Map<string, BrainNode>();
        preservedNodes.forEach((n) => {
          if (n.vaultRelativePath) byPath.set(n.vaultRelativePath, n);
        });

        const nextVaultNodes: BrainNode[] = data.docs
          .filter((d) => !byPath.has(d.relativePath) && d.searchable && !(prev.hiddenVaultPaths ?? []).includes(d.relativePath))
          .slice(0, 32)
          .map((d, idx) => {
            const previous = previousVaultIds.get('vault-'+d.id) ?? previousVaultNodes.get(d.relativePath);
            const domainChanged = previous?.vaultSyncedDomainId !== undefined && previous.vaultSyncedDomainId !== d.domainId;
            const domainId = !domainChanged && previous?.domainId && prev.domains.some(dom=>dom.id===previous.domainId) ? previous.domainId
              : (prev.domains.some(dom=>dom.id===d.domainId)?d.domainId:prev.domains[0]?.id||'projects');
            const hub = preservedNodes.find((n) => n.kind === 'hub' && n.domainId === domainId);
            const oldHubIds=domainChanged?new Set(preservedNodes.filter(n=>n.kind==='hub'&&n.domainId===previous?.domainId).map(n=>n.id)):new Set<string>();
            const graphLinks=previous?.links.filter(l=>!(previous.vaultSyncedLinks??[]).includes(l)&&!oldHubIds.has(l))??[];
            const anchor=hub?.id||'you';
            const anchorX = hub ? hub.x : 0;
            const anchorY = hub ? hub.y : 0;
            const angle = ((idx + 1) / Math.max(data.docs.length, 1)) * Math.PI * 2;
            const radius = 92 + (idx % 3) * 26;
            const x = Math.round(Math.max(-410, Math.min(410, anchorX + Math.cos(angle) * radius)));
            const y = Math.round(Math.max(-290, Math.min(290, anchorY + Math.sin(angle) * radius)));
            return {
              id: `vault-${d.id}`,
              title: d.title,
              domainId,
              kind: 'satellite' as const,
              summary: d.summary || `Markdown note in ${d.folder}`,
              content: `Vault file: ${d.relativePath}`,
              tags: d.tags.length ? d.tags : ['vault'],
              x: previous?.x ?? x,
              y: previous?.y ?? y,
              links: [...new Set([...(domainChanged||!previous?[anchor]:[]),...graphLinks, ...d.links.filter(l=>l!=='vault-'+d.id)])],
              vaultSyncedLinks: d.links,
              vaultSyncedDomainId: d.domainId,
              updatedAt: new Date(d.updatedAt).toLocaleDateString(),
              importance: 7,
              status: 'active' as const,
              ingestionMode: 'vault-sync' as const,
              vaultRelativePath: d.relativePath,
              locationTag: `vault:${d.relativePath}`,
            };
          });

        const vaultTargetHubById = new Map(
          nextVaultNodes.map((vn) => [vn.id, vn.links[0]])
        );
        const cleanedPreserved = preservedNodes.map((pn) => {
          if (pn.kind !== 'hub' && pn.kind !== 'core') return pn;
          const filteredLinks = pn.links.filter((targetId) => {
            const expectedHub = vaultTargetHubById.get(targetId);
            return !expectedHub || expectedHub === pn.id;
          });
          return filteredLinks.length === pn.links.length
            ? pn
            : { ...pn, links: filteredLinks };
        });

        return {
          ...prev,
          nodes: [...cleanedPreserved, ...nextVaultNodes],
        };
      });
    } catch {
      // ignore initial boot probe errors
    }
  }, []);
  const onOrganizerVaultChanged = (batch:OrganizerBatch) => {
    const undo=batch.status==='undone';
    setBrain(prev=>{
      const byVaultId=new Map(batch.files.map(f=>['vault-'+f.noteId,f]));
      const byOldPath=new Map(batch.files.map(f=>[(undo?f.after:f.before).relativePath,f]));
      return {...prev,nodes:prev.nodes.map(n=>{
        const f=byVaultId.get(n.id)||(n.vaultRelativePath?byOldPath.get(n.vaultRelativePath):undefined);
        if(!f)return n;
        const from=undo?f.after:f.before,to=undo?f.before:f.after;
        const removed=new Set(from.links.filter(l=>!to.links.includes(l)));
        const added=to.links.filter(l=>!from.links.includes(l));
        const domainChanged=from.domainId!==to.domainId;
        const hub=domainChanged?prev.nodes.find(h=>h.kind==='hub'&&h.domainId===to.domainId):undefined;
        const oldHubs=domainChanged?new Set(prev.nodes.filter(h=>h.kind==='hub'&&h.domainId===from.domainId).map(h=>h.id)):new Set<string>();
        const tagChanged=JSON.stringify(from.tags)!==JSON.stringify(to.tags);
        return {...n,vaultRelativePath:to.relativePath,locationTag:'vault:'+to.relativePath,
          ...(n.ingestionMode==='vault-sync'?{content:'Vault file: '+to.relativePath,vaultSyncedLinks:to.links,vaultSyncedDomainId:to.domainId}:{}),
          ...(domainChanged?{domainId:to.domainId}:{}),...(tagChanged?{tags:to.tags}:{}),
          links:[...new Set([...(domainChanged?[hub?.id||'you']:[]),...n.links.filter(l=>!removed.has(l)&&!oldHubs.has(l)),...added])]};
      })};
    });
    setOpenVaultPath(null);void syncVaultToMap();
  };


  useEffect(() => {
    if (!securityReady || isVaultLocked || workspaceRestored) return;
    let cancelled = false;
    const restore = async () => {
      try {
        const response = await apiFetch('/api/brain/workspaces');
        if (!response.ok) throw new Error('Unable to load saved workspaces');
        const snapshots = await response.json() as Partial<Record<WorkspaceMode, BrainState | null>>;
        for (const mode of ['my-brain', 'simulation'] as const) {
          const snapshot = snapshots[mode];
          if (snapshot && Array.isArray(snapshot.nodes) && snapshot.profile) {
            serverSnapshots.current[mode] = snapshot;
          }
        }
        if (cancelled) return;
        const mode = loadInitialWorkspaceMode();
        let localExists = false;
        if (!securityConfiguredRef.current) {
          try {
            const raw = localStorage.getItem(getStorageKeyForMode(mode));
            const saved = raw ? JSON.parse(raw) : null;
            localExists = Boolean(saved && Array.isArray(saved.nodes) && saved.profile);
          } catch { /* use server copy */ }
        }
        if (!localExists && serverSnapshots.current[mode]) setBrain(serverSnapshots.current[mode]!);
        setWorkspaceRestored(true);
      } catch {
        if (!cancelled) setSaveError('Could not connect to local workspace storage. Check that the Second Brain server is running, then reload.');
      }
    };
    void restore();
    return () => { cancelled = true; };
  }, [securityReady, isVaultLocked, workspaceRestored]);

  useEffect(() => {
    if (initialVaultSyncedRef.current) return;
    if (!workspaceRestored) return;
    initialVaultSyncedRef.current = true;
    const initWorkspaceVault = async () => {
      try {
        await apiFetch(workspaceMode === 'simulation' ? '/api/vault/sample' : '/api/vault/blank', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reset: false }),
        });
      } catch {
        // ignore transient boot error
      }
      await syncVaultToMap();
    };
    void initWorkspaceVault();
  }, [syncVaultToMap, workspaceMode, workspaceRestored]);

  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if (!securityReady || !workspaceRestored || isVaultLocked || isSwitchingWorkspace) return;
      if ((e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'n') || (e.altKey && e.key.toLowerCase() === 'n')) {
        e.preventDefault();
        if (activeModal || selectedNodeId) return;
        setQuickActionsOpen(true);
        setQuickNoteFocusTrigger((c) => c + 1);
      } else if (e.ctrlKey && e.key === '/') {
        e.preventDefault();
        setQuickActionsOpen(false);
        setAskChatMode('chat');
        setCenterTab('ask-chat');
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, [securityReady, workspaceRestored, isVaultLocked, isSwitchingWorkspace, activeModal, selectedNodeId]);

  useEffect(() => {
    if (!workspaceRestored || isVaultLocked) return;
    try {
      if (securityConfiguredRef.current) {
        purgePlaintextWorkspaceStorage();
      } else {
        localStorage.setItem(getStorageKeyForMode(workspaceMode), JSON.stringify(brain));
      }
      localStorage.setItem(WORKSPACE_MODE_KEY, workspaceMode);
    } catch {
      // The server copy is still saved when browser storage is unavailable.
    }
    serverSnapshots.current[workspaceMode] = brain;
    const snapshot = brain;
    const mode = workspaceMode;
    saveQueue.current = saveQueue.current.catch(() => {}).then(async () => {
        const response = await apiFetch(`/api/brain/workspaces/${mode}`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ state: snapshot }),
        });
        if (!response.ok) throw new Error('Save failed');
        setSaveError(null);
    }).catch(() => setSaveError('Could not save the brain to the local server. Check the server connection.'));
  }, [brain, workspaceMode, workspaceRestored, isVaultLocked]);

  const handleSwitchWorkspaceMode = useCallback(
    async (nextMode: WorkspaceMode) => {
      if (nextMode === workspaceMode || isSwitchingWorkspace) return;
      setIsSwitchingWorkspace(true);
      setConfirmingBlankStart(false);

      try {
        if (securityConfiguredRef.current) {
          purgePlaintextWorkspaceStorage();
        } else {
          localStorage.setItem(getStorageKeyForMode(workspaceMode), JSON.stringify(brain));
        }
        localStorage.setItem(WORKSPACE_MODE_KEY, nextMode);
      } catch {
        // ignore
      }

      let hasLocalTarget = false;
      if (!securityConfiguredRef.current) {
        try { hasLocalTarget = Boolean(localStorage.getItem(getStorageKeyForMode(nextMode))); } catch { /* use server copy */ }
      }
      const loadedTarget = hasLocalTarget ? loadBrainForMode(nextMode) : (serverSnapshots.current[nextMode] ?? loadBrainForMode(nextMode));
      const nextState: BrainState = {
        ...loadedTarget,
        aiProviders: brain.aiProviders?.length ? brain.aiProviders : loadedTarget.aiProviders,
        activeProviderId: brain.activeProviderId ?? loadedTarget.activeProviderId,
        activeBackendProviderId:
          brain.activeBackendProviderId ?? loadedTarget.activeBackendProviderId,
        activeBackendModelId: brain.activeBackendModelId ?? loadedTarget.activeBackendModelId,
        activeCustomBaseUrl: brain.activeCustomBaseUrl ?? loadedTarget.activeCustomBaseUrl,
      };

      setWorkspaceMode(nextMode);
      setAskChatMode('chat');
      setBrain(nextState);
      setSelectedDomainFilter(null);
      setSelectedNodeId(null);
      setOpenVaultPath(null);

      try {
        await apiFetch(nextMode === 'simulation' ? '/api/vault/sample' : '/api/vault/blank', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reset: false }),
        });
      } catch {
        // ignore offline errors
      }
      await syncVaultToMap();
      setIsSwitchingWorkspace(false);
    },
    [brain, isSwitchingWorkspace, syncVaultToMap, workspaceMode]
  );

  const hasMyBrainContent =
    workspaceMode === 'my-brain' &&
    (brain.nodes.some((n) => n.kind !== 'core') ||
      brain.domains.length > 0 ||
      brain.projects.length > 0 ||
      brain.objectives.length > 0 ||
      brain.agents.length > 0);

  const handleBlankStart = useCallback(
    async (skipConfirm = false) => {
      if (!skipConfirm && hasMyBrainContent) {
        setConfirmingBlankStart(true);
        return;
      }

      setConfirmingBlankStart(false);
      setIsSwitchingWorkspace(true);

      // Save simulation edits before switching away if currently in Simulation
      if (workspaceMode === 'simulation' && !securityConfiguredRef.current) {
        try {
          localStorage.setItem(SIMULATION_STORAGE_KEY, JSON.stringify(brain));
        } catch {
          // ignore
        }
      }

      const blank = createBlankBrainState({
        aiProviders: brain.aiProviders,
        activeProviderId: brain.activeProviderId,
        activeBackendProviderId: brain.activeBackendProviderId,
        activeBackendModelId: brain.activeBackendModelId,
        activeCustomBaseUrl: brain.activeCustomBaseUrl,
      });

      try {
        if (securityConfiguredRef.current) {
          purgePlaintextWorkspaceStorage();
        } else {
          localStorage.setItem(MY_BRAIN_STORAGE_KEY, JSON.stringify(blank));
        }
        localStorage.setItem(WORKSPACE_MODE_KEY, 'my-brain');
      } catch {
        // ignore
      }

      setWorkspaceMode('my-brain');
      setBrain(blank);
      setSelectedDomainFilter(null);
      setSelectedNodeId(null);
      setOpenVaultPath(null);
      setCenterTab('knowledge-map');

      try {
        await apiFetch('/api/vault/blank', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reset: true }),
        });
      } catch {
        // ignore
      }
      await syncVaultToMap();
      setIsSwitchingWorkspace(false);
    },
    [brain, hasMyBrainContent, syncVaultToMap, workspaceMode]
  );

  const handleResetSimulation = useCallback(async () => {
    setIsSwitchingWorkspace(true);
    const freshSim: BrainState = {
      ...INITIAL_BRAIN_STATE,
      aiProviders: brain.aiProviders?.length ? brain.aiProviders : INITIAL_BRAIN_STATE.aiProviders,
      activeProviderId: brain.activeProviderId ?? INITIAL_BRAIN_STATE.activeProviderId,
      activeBackendProviderId:
        brain.activeBackendProviderId ?? INITIAL_BRAIN_STATE.activeBackendProviderId,
      activeBackendModelId: brain.activeBackendModelId ?? INITIAL_BRAIN_STATE.activeBackendModelId,
      activeCustomBaseUrl: brain.activeCustomBaseUrl ?? INITIAL_BRAIN_STATE.activeCustomBaseUrl,
    };

    try {
      if (securityConfiguredRef.current) {
        purgePlaintextWorkspaceStorage();
      } else {
        localStorage.setItem(SIMULATION_STORAGE_KEY, JSON.stringify(freshSim));
      }
      localStorage.setItem(WORKSPACE_MODE_KEY, 'simulation');
    } catch {
      // ignore
    }

    setWorkspaceMode('simulation');
    setBrain(freshSim);
    setSelectedDomainFilter(null);
    setSelectedNodeId(null);
    setOpenVaultPath(null);

    try {
      await apiFetch('/api/vault/sample', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reset: true }),
      });
    } catch {
      // ignore
    }
    await syncVaultToMap();
    setIsSwitchingWorkspace(false);
  }, [brain, syncVaultToMap]);

  const appendActivity = useCallback(
    (title: string, subtitle: string, category: string, nodeId?: string) => {
      const entry: ActivityEvent = {
        id: `act-${Date.now()}`,
        time: getCurrentTimeLabel(),
        title,
        subtitle,
        category,
        nodeId,
      };
      setBrain((prev) => ({
        ...prev,
        activities: [entry, ...prev.activities].slice(0, 24),
      }));
    },
    []
  );

  const handleToggleObjective = (id: string) => {
    setBrain((prev) => {
      const target = prev.objectives.find((o) => o.id === id);
      const nextObjectives = prev.objectives.map((o) =>
        o.id === id
          ? { ...o, completed: !o.completed, progress: !o.completed ? 100 : 60 }
          : o
      );
      const completedRatio =
        nextObjectives.filter((o) => o.completed).length /
        Math.max(nextObjectives.length, 1);
      const nextFocus = Math.min(99, Math.max(62, Math.round(65 + completedRatio * 30)));

      return {
        ...prev,
        objectives: nextObjectives,
        profile: {
          ...prev.profile,
          focusScore: nextFocus,
        },
        activities: target
          ? [
              {
                id: `act-${Date.now()}`,
                time: getCurrentTimeLabel(),
                title: target.completed ? 'Objective Reopened' : 'Objective Completed',
                subtitle: target.title,
                category: 'Objectives',
              },
              ...prev.activities,
            ].slice(0, 24)
          : prev.activities,
      };
    });
  };

  const handleAddObjective = (title: string) => {
    setBrain((prev) => ({
      ...prev,
      objectives: [
        ...prev.objectives,
        {
          id: `obj-${Date.now()}`,
          title,
          domainId: selectedDomainFilter || 'projects',
          completed: false,
          progress: 0,
          dueDate: 'This Month',
        },
      ],
    }));
    appendActivity('New Objective', title, 'Planning');
  };

  const handleDeleteObjective = (id: string) => {
    setBrain((prev) => {
      const target = prev.objectives.find((o) => o.id === id);
      const nextObjectives = prev.objectives.filter((o) => o.id !== id);
      const completedRatio =
        nextObjectives.filter((o) => o.completed).length /
        Math.max(nextObjectives.length, 1);
      const nextFocus = Math.min(99, Math.max(62, Math.round(65 + completedRatio * 30)));

      return {
        ...prev,
        objectives: nextObjectives,
        profile: {
          ...prev.profile,
          focusScore: nextFocus,
        },
        activities: target
          ? [
              {
                id: `act-${Date.now()}`,
                time: getCurrentTimeLabel(),
                title: 'Objective Deleted',
                subtitle: target.title,
                category: 'Objectives',
              },
              ...prev.activities,
            ].slice(0, 24)
          : prev.activities,
      };
    });
  };

  const handleToggleProject = (id: string) => {
    setBrain((prev) => {
      const target = prev.projects.find((p) => p.id === id);
      if (!target) return prev;
      const isCurrentlyComplete =
        Boolean(target.completed) || target.status === 'Completed' || target.status === 'Shipped';

      const nextProjects: BrainProject[] = prev.projects.map((p) => {
        if (p.id !== id) return p;
        if (isCurrentlyComplete) {
          const restoredProgress =
            typeof p.previousProgress === 'number'
              ? p.previousProgress
              : p.progress === 100
                ? 60
                : p.progress;
          return {
            ...p,
            completed: false,
            status: p.previousStatus ?? 'Active',
            progress: restoredProgress,
          };
        }
        return {
          ...p,
          completed: true,
          previousStatus: p.status === 'Planning' ? 'Planning' : 'Active',
          previousProgress: p.progress,
          status: 'Completed',
          progress: 100,
        };
      });

      return {
        ...prev,
        projects: nextProjects,
        activities: [
          {
            id: `act-${Date.now()}`,
            time: getCurrentTimeLabel(),
            title: isCurrentlyComplete ? 'Project Reopened' : 'Project Completed',
            subtitle: target.name,
            category: 'Projects',
          },
          ...prev.activities,
        ].slice(0, 24),
      };
    });
  };

  const handleDeleteProject = (id: string) => {
    setBrain((prev) => {
      const target = prev.projects.find((p) => p.id === id);
      if (!target) return prev;
      return {
        ...prev,
        projects: prev.projects.filter((p) => p.id !== id),
        activities: [
          {
            id: `act-${Date.now()}`,
            time: getCurrentTimeLabel(),
            title: 'Project Removed',
            subtitle: target.name,
            category: 'Projects',
          },
          ...prev.activities,
        ].slice(0, 24),
      };
    });
  };

  const handleAddAgent = (input: {
    name: string;
    role: string;
    personality: string;
    accentColor: string;
  }) => {
    const cleanName = input.name.trim();
    const cleanRole = input.role.trim() || 'Custom Specialist';
    const cleanPersonality = input.personality.trim();
    if (!cleanName) return;

    const created: BrainAgent = {
      id: `agent-${Date.now()}`,
      name: cleanName,
      role: cleanRole,
      personality: cleanPersonality || undefined,
      status: 'Idle',
      currentTask: cleanPersonality || `Ready to assist as ${cleanRole}.`,
      accentColor: input.accentColor || '#38bdf8',
    };

    setBrain((prev) => ({
      ...prev,
      agents: [...prev.agents, created],
      activities: [
        {
          id: `act-${Date.now()}`,
          time: getCurrentTimeLabel(),
          title: 'Agent Added',
          subtitle: `${created.name} · ${created.role}`,
          category: 'AI Agent',
        },
        ...prev.activities,
      ].slice(0, 24),
    }));
  };

  const handleUpdateAgent = (
    id: string,
    updates: { name: string; role: string; personality: string; accentColor: string }
  ) => {
    const cleanName = updates.name.trim();
    if (!cleanName) return;

    setBrain((prev) => ({
      ...prev,
      agents: prev.agents.map((a) =>
        a.id === id
          ? {
              ...a,
              name: cleanName,
              role: updates.role.trim() || a.role,
              personality: updates.personality.trim() || undefined,
              accentColor: updates.accentColor || a.accentColor,
            }
          : a
      ),
      activities: [
        {
          id: `act-${Date.now()}`,
          time: getCurrentTimeLabel(),
          title: 'Agent Updated',
          subtitle: `${cleanName} persona updated`,
          category: 'AI Agent',
        },
        ...prev.activities,
      ].slice(0, 24),
    }));
  };

  const handleDeleteAgent = (id: string) => {
    setBrain((prev) => {
      const target = prev.agents.find((a) => a.id === id);
      if (!target) return prev;
      return {
        ...prev,
        agents: prev.agents.filter((a) => a.id !== id),
        activities: [
          {
            id: `act-${Date.now()}`,
            time: getCurrentTimeLabel(),
            title: 'Agent Removed',
            subtitle: target.name,
            category: 'AI Agent',
          },
          ...prev.activities,
        ].slice(0, 24),
      };
    });
  };

  const handleMoveNodes = (positions: Array<{ id: string; x: number; y: number }>) => {
    const byId = new Map(positions.map((position) => [position.id, position]));
    setBrain((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => {
        const position = byId.get(n.id);
        return position ? { ...n, x: position.x, y: position.y } : n;
      }),
    }));
  };

  const handleClearConnections = () => {
    const count = brain.nodes.reduce((sum, node) => sum + node.links.length, 0);
    if (!count) {
      window.alert('There are no graph connections to clear.');
      return;
    }
    if (!window.confirm(`Remove all graph connections from ${brain.nodes.length} nodes? Nodes, tags, domains, and vault files will be kept. This cannot be undone automatically.`)) return;
    setBrain((prev) => ({ ...prev, nodes: prev.nodes.map((node) => ({ ...node, links: [] })) }));
  };

  const buildSnapshotFromNode = (
    target: BrainNode,
    note: string
  ): NodeSnapshot => ({
    id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    savedAt: `${new Date().toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
    })}, ${getCurrentTimeLabel()}`,
    title: target.title,
    domainId: target.domainId,
    summary: target.summary,
    content: target.content,
    tags: [...target.tags],
    customColor: target.customColor,
    note,
  });

  const handleSaveNode = (updated: BrainNode) => {
    setBrain((prev) => {
      const existing = prev.nodes.find((n) => n.id === updated.id);
      const previousDomainId = existing?.domainId;
      const mappedNodes = prev.nodes.map((n) => {
        if (n.id !== updated.id) return n;
        const hasContentChange =
          n.title !== updated.title ||
          n.domainId !== updated.domainId ||
          n.summary !== updated.summary ||
          n.content !== updated.content ||
          n.customColor !== updated.customColor ||
          n.tags.join(',') !== updated.tags.join(',');

        const existingHistory = n.history ?? [];
        const nextHistory = hasContentChange
          ? [buildSnapshotFromNode(n, 'Previous version before edit'), ...existingHistory].slice(0, 25)
          : existingHistory;

        return {
          ...updated,
          history: nextHistory,
        };
      });

      const previousDomainByNodeId = previousDomainId
        ? new Map([[updated.id, previousDomainId]])
        : undefined;

      return {
        ...prev,
        nodes: enforceCleanSubDomainLinksForNodes(mappedNodes, prev.domains, [updated.id], {
          previousDomainByNodeId,
        }),
      };
    });
    appendActivity('Updated Node', updated.title, 'Knowledge Graph', updated.id);
    if (updated.vaultRelativePath) {
      void apiFetch('/api/vault/note', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          relativePath: updated.vaultRelativePath,
          title: updated.title,
          domainId: updated.domainId,
          tags: updated.tags,
          summary: updated.summary,
          body: updated.content,
        }),
      }).then(() => void syncVaultToMap());
    }
  };

  const handleCreateSnapshot = (nodeId: string) => {
    const target = brain.nodes.find((n) => n.id === nodeId);
    if (!target) return;
    setBrain((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) =>
        n.id === nodeId
          ? {
              ...n,
              history: [
                buildSnapshotFromNode(n, 'Manual checkpoint'),
                ...(n.history ?? []),
              ].slice(0, 25),
            }
          : n
      ),
    }));
    appendActivity('Saved Snapshot', target.title, 'Version History', nodeId);
  };

  const handleRevertSnapshot = (nodeId: string, snapshotId: string) => {
    const target = brain.nodes.find((n) => n.id === nodeId);
    const snap = target?.history?.find((s) => s.id === snapshotId);
    if (!target || !snap) return;

    setBrain((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => {
        if (n.id !== nodeId) return n;
        const preRevertSnap = buildSnapshotFromNode(n, `Before revert to ${snap.savedAt}`);
        return {
          ...n,
          title: n.kind === 'core' ? n.title : snap.title,
          domainId: snap.domainId,
          summary: snap.summary,
          content: snap.content,
          tags: [...snap.tags],
          customColor: snap.customColor,
          updatedAt: `Reverted (${getCurrentTimeLabel()})`,
          history: [preRevertSnap, ...(n.history ?? [])].slice(0, 25),
        };
      }),
    }));
    appendActivity('Reverted Node', `${target.title} → ${snap.savedAt}`, 'Version History', nodeId);
  };

  const handleDeleteNode = (nodeId: string) => {
    const targetNode = brain.nodes.find((n) => n.id === nodeId);
    if (!targetNode || targetNode.kind === 'core') return;
    if (targetNode.kind === 'hub') {
      setBrain((prev) => ({ ...prev, ...removeLifeDomain(prev.nodes, prev.domains, targetNode.domainId) }));
      setSelectedDomainFilter((id) => id === targetNode.domainId ? null : id);
      if (selectedNodeId === nodeId) setSelectedNodeId(null);
      return;
    }
    setBrain((prev) => ({
      ...prev,
      hiddenVaultPaths: targetNode.vaultRelativePath
        ? Array.from(new Set([...(prev.hiddenVaultPaths ?? []), targetNode.vaultRelativePath]))
        : prev.hiddenVaultPaths,
      nodes: prev.nodes
        .filter((n) => n.id !== nodeId)
        .map((n) => ({
          ...n,
          links: n.links.filter((l) => l !== nodeId),
        })),
    }));
    if (selectedNodeId === nodeId) setSelectedNodeId(null);
  };

  const handleDeleteLifeDomain = (domainId: string) => {
    const domain = brain.domains.find((d) => d.id === domainId);
    if (!domain || !window.confirm(`Delete Life Domain "${domain.name}"? Its notes and child domains move up to the parent; for a main domain, notes become unassigned and child domains become main domains. Vault files remain unchanged.`)) return;
    setBrain((prev) => ({ ...prev, ...removeLifeDomain(prev.nodes, prev.domains, domainId) }));
    setSelectedDomainFilter((id) => id === domainId ? null : id);
    setSelectedNodeId((id) => brain.nodes.find((n) => n.id === id && n.kind === 'hub' && n.domainId === domainId) ? null : id);
  };

  const handleToggleLink = (sourceId: string, targetId: string) => {
    setBrain((prev) => ({
      ...prev,
      nodes: toggleNodeLinkWithSubDomainCleanup(prev.nodes, prev.domains, sourceId, targetId),
    }));
  };

  const handleShiftNodeContent = (payload: {
    sourceNodeId: string;
    targetNodeId: string;
    excerpt: string;
    mode: 'move' | 'copy';
    draftSourceContent?: string;
  }): { nextSourceContent: string; removedFromSource: boolean } => {
    const cleanExcerpt = payload.excerpt.trim();
    const currentSource = brain.nodes.find((n) => n.id === payload.sourceNodeId);
    const currentTarget = brain.nodes.find((n) => n.id === payload.targetNodeId);
    if (!currentSource || !currentTarget || !cleanExcerpt) {
      return {
        nextSourceContent: payload.draftSourceContent ?? currentSource?.content ?? '',
        removedFromSource: false,
      };
    }

    const baseSourceContent = payload.draftSourceContent ?? currentSource.content;
    const stripResult =
      payload.mode === 'move'
        ? stripExcerptFromText(baseSourceContent, cleanExcerpt)
        : { nextContent: baseSourceContent, removed: false };
    const nextTargetContent = appendShiftedExcerptToText(
      currentTarget.content,
      cleanExcerpt,
      currentSource.title
    );
    const updatedSource = {
      ...currentSource,
      content: stripResult.nextContent,
      updatedAt: `Just now`,
      links: currentSource.links.includes(currentTarget.id)
        ? currentSource.links
        : [...currentSource.links, currentTarget.id],
    };
    const updatedTarget = {
      ...currentTarget,
      content: nextTargetContent,
      updatedAt: `Just now`,
      links: currentTarget.links.includes(currentSource.id)
        ? currentTarget.links
        : [...currentTarget.links, currentSource.id],
    };

    setBrain((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => {
        if (n.id === payload.sourceNodeId) {
          const prevSnap = buildSnapshotFromNode(
            n,
            payload.mode === 'move' && stripResult.removed
              ? `Before moving info to ${currentTarget.title}`
              : `Before linking & copying info to ${currentTarget.title}`
          );
          return {
            ...n,
            content: stripResult.nextContent,
            updatedAt: 'Just now',
            links: n.links.includes(payload.targetNodeId)
              ? n.links
              : [...n.links, payload.targetNodeId],
            history: [prevSnap, ...(n.history ?? [])].slice(0, 25),
          };
        }
        if (n.id === payload.targetNodeId) {
          const targetSnap = buildSnapshotFromNode(
            n,
            `Before receiving shifted info from ${currentSource.title}`
          );
          return {
            ...n,
            content: appendShiftedExcerptToText(n.content, cleanExcerpt, currentSource.title),
            updatedAt: 'Just now',
            links: n.links.includes(payload.sourceNodeId)
              ? n.links
              : [...n.links, payload.sourceNodeId],
            history: [targetSnap, ...(n.history ?? [])].slice(0, 25),
          };
        }
        return n;
      }),
      activities: [
        {
          id: `act-${Date.now()}`,
          time: getCurrentTimeLabel(),
          title:
            payload.mode === 'move' && stripResult.removed
              ? 'Moved Info Between Nodes'
              : 'Copied Info Between Nodes',
          subtitle: `${currentSource.title} → ${currentTarget.title}`,
          category: 'Knowledge Graph',
          nodeId: currentTarget.id,
        },
        ...prev.activities,
      ].slice(0, 24),
    }));

    const vaultSyncs: Promise<unknown>[] = [];
    if (updatedSource.vaultRelativePath && payload.mode === 'move' && stripResult.removed) {
      vaultSyncs.push(
        apiFetch('/api/vault/note', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            relativePath: updatedSource.vaultRelativePath,
            title: updatedSource.title,
            domainId: updatedSource.domainId,
            tags: updatedSource.tags,
            summary: updatedSource.summary,
            body: updatedSource.content,
          }),
        })
      );
    }
    if (updatedTarget.vaultRelativePath) {
      vaultSyncs.push(
        apiFetch('/api/vault/note', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            relativePath: updatedTarget.vaultRelativePath,
            title: updatedTarget.title,
            domainId: updatedTarget.domainId,
            tags: updatedTarget.tags,
            summary: updatedTarget.summary,
            body: updatedTarget.content,
          }),
        })
      );
    }
    if (vaultSyncs.length > 0) {
      void Promise.all(vaultSyncs).then(() => void syncVaultToMap());
    }

    return {
      nextSourceContent: stripResult.nextContent,
      removedFromSource: stripResult.removed,
    };
  };

  const handleCreateSuggestedNode = (payload: {
    sourceNodeId: string;
    title: string;
    domainId: string;
    summary: string;
    tags: string[];
    shiftExcerpt?: string;
    shiftMode?: 'move' | 'copy';
    draftSourceContent?: string;
  }): {
    createdNodeId: string;
    nextSourceContent: string;
    removedFromSource: boolean;
  } => {
    const newId = `node-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const cleanExcerpt = (payload.shiftExcerpt ?? '').trim();
    const currentSource = brain.nodes.find((n) => n.id === payload.sourceNodeId);
    const baseSourceContent = payload.draftSourceContent ?? currentSource?.content ?? '';
    const stripResult =
      cleanExcerpt && payload.shiftMode === 'move'
        ? stripExcerptFromText(baseSourceContent, cleanExcerpt)
        : { nextContent: baseSourceContent, removed: false };

    setBrain((prev) => {
      const resolvedDomainId = payload.domainId || currentSource?.domainId || 'general';
      let nextDomains = prev.domains;
      let nextBaseNodes = prev.nodes;

      if (!nextDomains.some((d) => d.id === resolvedDomainId)) {
        const autoDomain: LifeDomain = {
          id: resolvedDomainId,
          name: resolvedDomainId === 'general' ? 'General' : resolvedDomainId,
          color: '#38bdf8',
          glowColor: 'rgba(56, 189, 248, 0.55)',
          description: 'Personal notes and ideas',
          baseCount: 0,
        };
        const autoHub: BrainNode = {
          id: `hub-${resolvedDomainId}`,
          title: autoDomain.name,
          domainId: resolvedDomainId,
          kind: 'hub',
          summary: autoDomain.description,
          content: '',
          tags: [],
          x: 150,
          y: -90,
          links: ['you'],
          updatedAt: 'Today',
          importance: 9,
          status: 'evergreen',
        };
        nextDomains = [...nextDomains, autoDomain];
        nextBaseNodes = nextBaseNodes.map((n) =>
          n.id === 'you' ? { ...n, links: [...n.links, autoHub.id] } : n
        );
        nextBaseNodes = [...nextBaseNodes, autoHub];
      }

      const sourceInState = nextBaseNodes.find((n) => n.id === payload.sourceNodeId);
      const hub = nextBaseNodes.find(
        (n) => n.kind === 'hub' && n.domainId === resolvedDomainId
      );
      const anchorX = sourceInState ? sourceInState.x : hub ? hub.x : 0;
      const anchorY = sourceInState ? sourceInState.y : hub ? hub.y : 0;
      const angle = Math.random() * Math.PI * 2;
      const radius = 85 + Math.random() * 45;
      const x = Math.round(
        Math.max(-410, Math.min(410, anchorX + Math.cos(angle) * radius))
      );
      const y = Math.round(
        Math.max(-290, Math.min(290, anchorY + Math.sin(angle) * radius))
      );

      const linkTargets = Array.from(
        new Set([
          ...(hub ? [hub.id] : ['you']),
          ...(sourceInState ? [sourceInState.id] : []),
        ])
      );

      const newNode: BrainNode = {
        id: newId,
        title: payload.title.trim(),
        domainId: resolvedDomainId,
        kind: 'satellite',
        summary: payload.summary.trim() || payload.title.trim(),
        content: cleanExcerpt || payload.summary.trim(),
        tags: payload.tags,
        x,
        y,
        links: linkTargets,
        updatedAt: 'Just now',
        importance: 8,
        status: 'active',
      };

      const updatedNodes = nextBaseNodes.map((n) => {
        if (n.id === payload.sourceNodeId) {
          const nextLinks = n.links.includes(newId) ? n.links : [...n.links, newId];
          if (stripResult.removed) {
            const snap = buildSnapshotFromNode(
              n,
              `Before shifting info to new node ${newNode.title}`
            );
            return {
              ...n,
              content: stripResult.nextContent,
              updatedAt: 'Just now',
              links: nextLinks,
              history: [snap, ...(n.history ?? [])].slice(0, 25),
            };
          }
          return {
            ...n,
            links: nextLinks,
          };
        }
        if (linkTargets.includes(n.id)) {
          return {
            ...n,
            links: n.links.includes(newId) ? n.links : [...n.links, newId],
          };
        }
        return n;
      });

      const nextGrowthBars = [...prev.profile.growthBars];
      if (nextGrowthBars.length > 0) {
        nextGrowthBars[nextGrowthBars.length - 1] += 1;
      }

      const cleanedNodes = enforceCleanSubDomainLinksForNodes(
        [...updatedNodes, newNode],
        nextDomains,
        [newId]
      );

      return {
        ...prev,
        domains: nextDomains,
        nodes: cleanedNodes,
        profile: {
          ...prev.profile,
          weeklyGrowth: prev.profile.weeklyGrowth + 1,
          growthBars: nextGrowthBars,
        },
        activities: [
          {
            id: `act-${Date.now()}`,
            time: getCurrentTimeLabel(),
            title: cleanExcerpt
              ? 'Created Node & Shifted Info'
              : 'Created Node from Suggestion',
            subtitle: currentSource
              ? `${currentSource.title} → ${newNode.title}`
              : newNode.title,
            category: 'Knowledge Graph',
            nodeId: newId,
          },
          ...prev.activities,
        ].slice(0, 24),
      };
    });

    if (currentSource?.vaultRelativePath && stripResult.removed) {
      void apiFetch('/api/vault/note', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          relativePath: currentSource.vaultRelativePath,
          title: currentSource.title,
          domainId: currentSource.domainId,
          tags: currentSource.tags,
          summary: currentSource.summary,
          body: stripResult.nextContent,
        }),
      }).then(() => void syncVaultToMap());
    }

    return {
      createdNodeId: newId,
      nextSourceContent: stripResult.nextContent,
      removedFromSource: stripResult.removed,
    };
  };

  const handleCreateNode = (payload: {
    title: string;
    domainId: string;
    summary: string;
    content: string;
    tags: string[];
    connectToIds?: string[];
  }) => {
    const newId = `node-${Date.now()}`;
    setBrain((prev) => {
      const resolvedDomainId = payload.domainId || 'general';
      let nextDomains = prev.domains;
      let nextBaseNodes = prev.nodes;
      if (!nextDomains.some((d) => d.id === resolvedDomainId)) {
        const autoDomain: LifeDomain = {
          id: resolvedDomainId,
          name: resolvedDomainId === 'general' ? 'General' : resolvedDomainId,
          color: '#38bdf8',
          glowColor: 'rgba(56, 189, 248, 0.55)',
          description: 'Personal notes and ideas',
          baseCount: 0,
        };
        const autoHub: BrainNode = {
          id: `hub-${resolvedDomainId}`,
          title: autoDomain.name,
          domainId: resolvedDomainId,
          kind: 'hub',
          summary: autoDomain.description,
          content: '',
          tags: [],
          x: 150,
          y: -90,
          links: ['you'],
          updatedAt: 'Today',
          importance: 9,
          status: 'evergreen',
        };
        nextDomains = [...nextDomains, autoDomain];
        nextBaseNodes = nextBaseNodes.map((n) =>
          n.id === 'you' ? { ...n, links: [...n.links, autoHub.id] } : n
        );
        nextBaseNodes = [...nextBaseNodes, autoHub];
      }

      const hub = nextBaseNodes.find(
        (n) => n.kind === 'hub' && n.domainId === resolvedDomainId
      );
      const anchorX = hub ? hub.x : 0;
      const anchorY = hub ? hub.y : 0;
      const angle = Math.random() * Math.PI * 2;
      const radius = 85 + Math.random() * 45;
      const x = Math.round(
        Math.max(-410, Math.min(410, anchorX + Math.cos(angle) * radius))
      );
      const y = Math.round(
        Math.max(-290, Math.min(290, anchorY + Math.sin(angle) * radius))
      );

      const vocab = buildCanonicalTagVocabulary(nextBaseNodes);
      const signalTagsCount = payload.tags.filter((t) => !isNoiseTag(t)).length;
      const enrichedTags =
        signalTagsCount < 2
          ? extractAutoTagsForNote(
              {
                id: newId,
                title: payload.title,
                domainId: resolvedDomainId,
                summary: payload.summary,
                content: payload.content,
                tags: payload.tags,
              },
              {
                domains: nextDomains,
                canonicalMap: vocab.canonicalMap,
                vocabCounts: vocab.counts,
                maxTotalTags: 5,
                maxNewTags: 4,
              }
            ).mergedTags
          : payload.tags;

      const autoMatches = findTagConnectionsForSingleNode(
        {
          id: newId,
          title: payload.title,
          domainId: resolvedDomainId,
          summary: payload.summary,
          content: payload.content,
          tags: enrichedTags,
        },
        nextBaseNodes,
        nextDomains,
        2
      ).map((m) => m.targetNodeId);

      const linkTargets = Array.from(
        new Set([
          ...(hub ? [hub.id] : ['you']),
          ...(payload.connectToIds ?? []),
          ...autoMatches,
        ])
      );

      const newNode: BrainNode = {
        id: newId,
        title: payload.title,
        domainId: resolvedDomainId,
        kind: 'satellite',
        summary: payload.summary,
        content: payload.content,
        tags: enrichedTags,
        x,
        y,
        links: linkTargets,
        updatedAt: 'Just now',
        importance: 8,
        status: 'active',
      };

      const updatedNodes = nextBaseNodes.map((n) =>
        linkTargets.includes(n.id)
          ? { ...n, links: Array.from(new Set([...n.links, newId])) }
          : n
      );

      const nextGrowthBars = [...prev.profile.growthBars];
      nextGrowthBars[nextGrowthBars.length - 1] += 1;

      const cleanedNodes = enforceCleanSubDomainLinksForNodes(
        [...updatedNodes, newNode],
        nextDomains,
        [newId]
      );

      return {
        ...prev,
        domains: nextDomains,
        nodes: cleanedNodes,
        profile: {
          ...prev.profile,
          weeklyGrowth: prev.profile.weeklyGrowth + 1,
          growthBars: nextGrowthBars,
        },
        activities: [
          {
            id: `act-${Date.now()}`,
            time: getCurrentTimeLabel(),
            title: 'New Node Added',
            subtitle: payload.title,
            category: 'Quick Capture',
            nodeId: newId,
          },
          ...prev.activities,
        ].slice(0, 24),
      };
    });
    setSelectedNodeId(newId);
  };

  const handleAddDomain = (
    name: string,
    color: string,
    description: string,
    parentDomainId?: string
  ): LifeDomain | null => {
    const cleanName = name.trim();
    const slug = slugifyDomainName(cleanName);
    if (!slug) return null;

    const currentSnapshot = latestDomainsRef.current;
    const parentDom = parentDomainId
      ? currentSnapshot.find((d) => d.id === parentDomainId)
      : undefined;
    if (parentDomainId && !parentDom) return null;
    if (parentDom && !canCreateChildSubDomain(parentDom.id, currentSnapshot)) {
      return null;
    }

    if (!parentDom) {
      const existingTop = currentSnapshot.find((d) => d.id === slug);
      if (existingTop) {
        return existingTop;
      }
    }

    const id = generateUniqueDomainId(cleanName, currentSnapshot, parentDom?.id);
    const childDepth = parentDom ? getDomainDepth(parentDom.id, currentSnapshot) + 1 : 0;
    const resolvedColor = /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#38bdf8';

    const createdDomain: LifeDomain = {
      id,
      name: cleanName,
      color: resolvedColor,
      glowColor: `${resolvedColor}88`,
      description:
        description.trim() ||
        (parentDom ? `Sub-domain (L${childDepth}) under ${parentDom.name}` : 'Custom life domain'),
      baseCount: 0,
      ...(parentDom ? { parentDomainId: parentDom.id, isSubDomain: true } : {}),
    };

    latestDomainsRef.current = [...currentSnapshot, createdDomain];

    setBrain((prev) => {
      if (prev.domains.some((d) => d.id === createdDomain.id)) {
        return prev;
      }

      const prevParentDom = parentDomainId
        ? prev.domains.find((d) => d.id === parentDomainId)
        : undefined;
      if (parentDomainId && !prevParentDom) return prev;
      if (prevParentDom && !canCreateChildSubDomain(prevParentDom.id, prev.domains)) {
        return prev;
      }

      const prevChildDepth = prevParentDom
        ? getDomainDepth(prevParentDom.id, prev.domains) + 1
        : 0;
      const parentHub = prevParentDom
        ? prev.nodes.find((n) => n.kind === 'hub' && n.domainId === prevParentDom.id)
        : undefined;
      const siblingCount = prev.domains.filter(
        (d) => (d.parentDomainId || undefined) === prevParentDom?.id
      ).length;
      const existingMainHubs = prev.nodes.filter(
        (n) => n.kind === 'hub' && !n.isSubDomainHub
      ).length;

      const angle = parentHub
        ? Math.atan2(parentHub.y, parentHub.x) +
          (siblingCount % 2 === 0 ? 1 : -1) * (0.35 + Math.floor(siblingCount / 2) * 0.25)
        : (existingMainHubs * 2.39996) % (Math.PI * 2);
      const rx = parentHub ? Math.max(68, 108 - (prevChildDepth - 1) * 9) : 195;
      const ry = parentHub ? Math.max(54, 88 - (prevChildDepth - 1) * 7) : 145;
      const hx = parentHub
        ? Math.round(Math.max(-390, Math.min(390, parentHub.x + Math.cos(angle) * rx)))
        : Math.round(Math.cos(angle) * rx);
      const hy = parentHub
        ? Math.round(Math.max(-270, Math.min(270, parentHub.y + Math.sin(angle) * ry)))
        : Math.round(Math.sin(angle) * ry);

      const hubId = `hub-${createdDomain.id}`;
      const parentLinkId = parentHub ? parentHub.id : 'you';
      const hubNode: BrainNode = {
        id: hubId,
        title: createdDomain.name,
        domainId: createdDomain.id,
        kind: 'hub',
        isSubDomainHub: Boolean(prevParentDom),
        summary: createdDomain.description,
        content: '',
        tags: prevParentDom ? ['sub-domain', prevParentDom.id] : ['hub', createdDomain.id],
        x: hx,
        y: hy,
        links: [parentLinkId],
        updatedAt: 'Today',
        importance: prevParentDom ? Math.max(4, 9 - prevChildDepth) : 9,
        status: 'evergreen',
      };

      const nextDomains = [...prev.domains, createdDomain];
      const hasHub = prev.nodes.some((n) => n.id === hubId);
      const rawNodes = hasHub
        ? prev.nodes
        : [
            ...prev.nodes.map((n) =>
              n.id === parentLinkId
                ? { ...n, links: Array.from(new Set([...n.links, hubId])) }
                : n
            ),
            hubNode,
          ];
      const cleanedNodes = enforceCleanSubDomainLinksForNodes(rawNodes, nextDomains, [hubId]);
      return {
        ...prev,
        domains: nextDomains,
        nodes: cleanedNodes,
      };
    });

    return createdDomain;
  };

  const handleToggleDomainScanLock = (domainId: string) => {
    const targetDom = latestDomainsRef.current.find((d) => d.id === domainId);
    const nextLocked = !targetDom?.scanLocked;
    latestDomainsRef.current = latestDomainsRef.current.map((d) =>
      d.id === domainId ? { ...d, scanLocked: nextLocked } : d
    );
    setBrain((prev) => ({
      ...prev,
      domains: prev.domains.map((d) =>
        d.id === domainId ? { ...d, scanLocked: !d.scanLocked } : d
      ),
    }));
    if (targetDom) {
      appendActivity(
        nextLocked ? 'Domain Scan Locked' : 'Domain Scan Unlocked',
        `${targetDom.name} (${nextLocked ? 'protected from auto-scan' : 'eligible for Brain Scan'})`,
        'Brain Scan'
      );
    }
  };

  const handleToggleDomainLocalOnlyPrivacy = (domainId: string) => {
    const targetDom = latestDomainsRef.current.find((d) => d.id === domainId);
    const nextPrivate = !targetDom?.privateLocalOnly;
    latestDomainsRef.current = latestDomainsRef.current.map((d) =>
      d.id === domainId ? { ...d, privateLocalOnly: nextPrivate } : d
    );
    setBrain((prev) => ({
      ...prev,
      domains: prev.domains.map((d) =>
        d.id === domainId ? { ...d, privateLocalOnly: !d.privateLocalOnly } : d
      ),
    }));
    if (targetDom) {
      appendActivity(
        nextPrivate ? 'Domain Local-Only Privacy Lock Enabled' : 'Domain Cloud AI Allowed',
        `${targetDom.name} (${nextPrivate ? 'restricted to local AI only' : 'cloud AI permitted'})`,
        'Security'
      );
    }
  };

  const handleBatchCreateNodes = (items: IngestCommitItem[]) => {
    if (!Array.isArray(items) || items.length === 0) {
      setIngestionErrorToast({
        title: 'File Ingestion Error',
        message: 'No staged files were provided to ingest.',
      });
      return;
    }
    try {
      setIngestionErrorToast(null);
      const timestamp = Date.now();
      let lastCreatedId: string | null = null;

      setBrain((prev) => {
        let currentNodes = [...prev.nodes];
        const addedNodes: BrainNode[] = [];

        const batchVocab = buildCanonicalTagVocabulary(currentNodes);

      items.forEach((payload, index) => {
        const newId = `node-${timestamp}-${index}`;
        lastCreatedId = newId;
        const hub = currentNodes.find(
          (n) => n.kind === 'hub' && n.domainId === payload.domainId
        );
        const anchorX = hub ? hub.x : 0;
        const anchorY = hub ? hub.y : 0;
        const angle = ((index + 1) / Math.max(items.length, 1)) * Math.PI * 2 + Math.random() * 0.6;
        const radius = 85 + (index % 3) * 24;
        const x = Math.round(
          Math.max(-410, Math.min(410, anchorX + Math.cos(angle) * radius))
        );
        const y = Math.round(
          Math.max(-290, Math.min(290, anchorY + Math.sin(angle) * radius))
        );

        const signalTagsCount = payload.tags.filter((t) => !isNoiseTag(t)).length;
        const enrichedTags =
          signalTagsCount < 2
            ? extractAutoTagsForNote(
                {
                  id: newId,
                  title: payload.title,
                  domainId: payload.domainId,
                  summary: payload.summary,
                  content: payload.content,
                  tags: payload.tags,
                },
                {
                  domains: prev.domains,
                  canonicalMap: batchVocab.canonicalMap,
                  vocabCounts: batchVocab.counts,
                  maxTotalTags: 5,
                  maxNewTags: 4,
                }
              ).mergedTags
            : payload.tags;

        const autoTagMatches = findTagConnectionsForSingleNode(
          {
            id: newId,
            title: payload.title,
            domainId: payload.domainId,
            summary: payload.summary,
            content: payload.content,
            tags: enrichedTags,
          },
          currentNodes,
          prev.domains,
          2
        ).map((m) => m.targetNodeId);

        const linkTargets = Array.from(
          new Set([
            ...(hub ? [hub.id] : ['you']),
            ...(payload.connectToIds ?? []),
            ...autoTagMatches,
          ])
        );

        const newNode: BrainNode = {
          id: newId,
          title: payload.title,
          domainId: payload.domainId,
          kind: 'satellite',
          summary: payload.summary,
          content: payload.content,
          tags: enrichedTags,
          x,
          y,
          links: linkTargets,
          updatedAt: 'Just now',
          importance: 8,
          status: 'active',
          ingestionMode: payload.ingestionMode,
          storedCopy: payload.storedCopy,
        };

        currentNodes = currentNodes.map((n) =>
          linkTargets.includes(n.id)
            ? { ...n, links: Array.from(new Set([...n.links, newId])) }
            : n
        );
        addedNodes.push(newNode);
      });

      const nextGrowthBars = [...prev.profile.growthBars];
      nextGrowthBars[nextGrowthBars.length - 1] += items.length;

      const nextSources = prev.contextSources.map((src) => {
        if (src.name !== 'Files') return src;
        const match = src.metricText.match(/\d+/);
        const prevCount = match ? Number(match[0]) : 0;
        return {
          ...src,
          metricText: `${prevCount + items.length} new`,
          lastSyncedAt: getCurrentTimeLabel(),
        };
      });

      const cleanedNodes = enforceCleanSubDomainLinksForNodes(
        [...currentNodes, ...addedNodes],
        prev.domains,
        addedNodes.map((n) => n.id)
      );

      return {
        ...prev,
        nodes: cleanedNodes,
        profile: {
          ...prev.profile,
          weeklyGrowth: prev.profile.weeklyGrowth + items.length,
          growthBars: nextGrowthBars,
        },
        contextSources: nextSources,
        activities: [
          {
            id: `act-${timestamp}`,
            time: getCurrentTimeLabel(),
            title: items.length === 1 ? 'File Ingested' : `Ingested ${items.length} Files`,
            subtitle:
              items.length === 1
                ? `${items[0].title} (${items[0].storedCopy.convertedFormat})`
                : `Converted & stored ${items.length} copies across ${new Set(items.map((i) => i.domainId)).size} domains`,
            category: 'File Ingestion',
            nodeId: lastCreatedId ?? undefined,
          },
          ...prev.activities,
        ].slice(0, 24),
      };
    });

      if (lastCreatedId) {
        setCenterTab('knowledge-map');
        setSelectedNodeId(lastCreatedId);
      }
    } catch (err: unknown) {
      setIngestionErrorToast(
        parseClientIngestionError(err, 'File Ingestion Failed')
      );
    }
  };

  const handleCommitFolderNodes = (payload: FolderCommitPayload) => {
    const { folder, items } = payload ?? {};
    if (!folder?.id || !Array.isArray(items) || items.length === 0) {
      setIngestionErrorToast({
        title: 'Folder Ingestion Error',
        message: 'No valid folder or selected files were provided to connect.',
      });
      return;
    }

    try {
      setIngestionErrorToast(null);
      const timestamp = Date.now();
      const fileIdToNodeId = new Map<string, string>();
      items.forEach((item, index) => {
        fileIdToNodeId.set(item.fileId, `node-${timestamp}-${index}`);
      });
      const firstCreatedId = fileIdToNodeId.get(items[0].fileId) ?? null;

      setBrain((prev) => {
        let currentNodes = [...prev.nodes];
        const addedNodes: BrainNode[] = [];

        const folderVocab = buildCanonicalTagVocabulary(currentNodes);

      items.forEach((item, index) => {
        const newId = fileIdToNodeId.get(item.fileId)!;
        const hub = currentNodes.find(
          (n) => n.kind === 'hub' && n.domainId === item.domainId
        );
        const anchorX = hub ? hub.x : 0;
        const anchorY = hub ? hub.y : 0;
        const angle =
          ((index + 1) / Math.max(items.length, 1)) * Math.PI * 2 +
          Math.random() * 0.5;
        const radius = 85 + (index % 3) * 26;
        const x = Math.round(
          Math.max(-410, Math.min(410, anchorX + Math.cos(angle) * radius))
        );
        const y = Math.round(
          Math.max(-290, Math.min(290, anchorY + Math.sin(angle) * radius))
        );

        const siblingNodeIds = item.relatedFileIds
          .map((fid) => fileIdToNodeId.get(fid))
          .filter((id): id is string => Boolean(id) && id !== newId);

        const signalTagsCount = item.tags.filter((t) => !isNoiseTag(t)).length;
        const enrichedTags =
          signalTagsCount < 2
            ? extractAutoTagsForNote(
                {
                  id: newId,
                  title: item.title,
                  domainId: item.domainId,
                  summary: item.summary,
                  content: item.content,
                  tags: item.tags,
                },
                {
                  domains: prev.domains,
                  canonicalMap: folderVocab.canonicalMap,
                  vocabCounts: folderVocab.counts,
                  maxTotalTags: 6,
                  maxNewTags: 4,
                }
              ).mergedTags
            : item.tags;

        const autoTagMatches = findTagConnectionsForSingleNode(
          {
            id: newId,
            title: item.title,
            domainId: item.domainId,
            summary: item.summary,
            content: item.content,
            tags: enrichedTags,
          },
          currentNodes,
          prev.domains,
          2
        ).map((m) => m.targetNodeId);

        const linkTargets = Array.from(
          new Set([
            ...(hub ? [hub.id] : ['you']),
            ...item.connectToIds,
            ...siblingNodeIds,
            ...autoTagMatches,
          ])
        );

        const newNode: BrainNode = {
          id: newId,
          title: item.title,
          domainId: item.domainId,
          kind: 'satellite',
          summary: item.summary,
          content: item.content,
          tags: enrichedTags,
          x,
          y,
          links: linkTargets,
          updatedAt: 'Just now',
          importance: 8,
          status: 'active',
          ingestionMode: 'connected-reference',
          sourceFolderId: folder.id,
          sourceFolderName: folder.name,
          sourcePath: item.relativePath,
          sourceFileType: item.sourceFileType,
          sourceSizeBytes: item.sourceSizeBytes,
          sourceLastModified: item.sourceLastModified,
          locationTag: item.locationTag,
          analysisReady: item.analysisReady,
          infoAssessment: item.infoAssessment,
          requiredInfoCriteria: item.requiredInfoCriteria,
        };

        currentNodes = currentNodes.map((n) =>
          item.connectToIds.includes(n.id) || autoTagMatches.includes(n.id) || n.id === hub?.id
            ? { ...n, links: Array.from(new Set([...n.links, newId])) }
            : n
        );
        addedNodes.push(newNode);
      });

      // Ensure bidirectional links between sibling nodes created in the same folder batch
      const addedById = new Map(addedNodes.map((n) => [n.id, n]));
      addedNodes.forEach((n) => {
        n.links.forEach((targetId) => {
          const sibling = addedById.get(targetId);
          if (sibling && !sibling.links.includes(n.id)) {
            sibling.links.push(n.id);
          }
        });
      });

      const nextGrowthBars = [...prev.profile.growthBars];
      nextGrowthBars[nextGrowthBars.length - 1] += items.length;

      const prevFolders = prev.connectedFolders ?? [];
      const existingFolder = prevFolders.find((cf) => cf.id === folder.id);
      const mergedPaths = Array.from(
        new Set([
          ...(existingFolder?.ingestedFilePaths ?? []),
          ...folder.scannedRelativePaths,
        ])
      );
      const updatedFolder: ConnectedFolder = {
        id: folder.id,
        name: folder.name,
        lastScannedAt: getCurrentTimeLabel(),
        totalFilesFound: folder.totalFilesFound,
        addedCount: mergedPaths.length,
        ingestedFilePaths: mergedPaths,
        hasLiveHandle: folder.hasLiveHandle,
        requiredInfoCriteria: folder.requiredInfoCriteria,
      };
      const nextFolders = existingFolder
        ? prevFolders.map((cf) => (cf.id === folder.id ? updatedFolder : cf))
        : [updatedFolder, ...prevFolders];

      const nextSources = prev.contextSources.map((src) => {
        if (src.name !== 'Files') return src;
        const match = src.metricText.match(/\d+/);
        const prevCount = match ? Number(match[0]) : 0;
        return {
          ...src,
          metricText: `${prevCount + items.length} new`,
          lastSyncedAt: getCurrentTimeLabel(),
        };
      });

      const cleanedNodes = enforceCleanSubDomainLinksForNodes(
        [...currentNodes, ...addedNodes],
        prev.domains,
        addedNodes.map((n) => n.id)
      );

      return {
        ...prev,
        nodes: cleanedNodes,
        connectedFolders: nextFolders,
        profile: {
          ...prev.profile,
          weeklyGrowth: prev.profile.weeklyGrowth + items.length,
          growthBars: nextGrowthBars,
        },
        contextSources: nextSources,
        activities: [
          {
            id: `act-${timestamp}`,
            time: getCurrentTimeLabel(),
            title: `Folder Connected: ${folder.name}`,
            subtitle: `Tagged ${items.length} file ${items.length === 1 ? 'location' : 'locations'} across ${new Set(items.map((i) => i.domainId)).size} domains`,
            category: 'Folder Sync',
            nodeId: firstCreatedId ?? undefined,
          },
          ...prev.activities,
        ].slice(0, 24),
      };
    });

      if (firstCreatedId) {
        setCenterTab('knowledge-map');
        setSelectedNodeId(firstCreatedId);
      }
    } catch (err: unknown) {
      setIngestionErrorToast(
        parseClientIngestionError(err, 'Folder Ingestion Failed')
      );
    }
  };

  const handleRemoveConnectedFolder = (folderId: string) => {
    setBrain((prev) => ({
      ...prev,
      connectedFolders: (prev.connectedFolders ?? []).filter(
        (cf) => cf.id !== folderId
      ),
    }));
  };

  const aiProviders = React.useMemo(() => withHermesProvider(brain.aiProviders), [brain.aiProviders]);
  const activeProviderId = brain.activeProviderId || aiProviders[0]?.id || 'local-agents';
  const activeProvider =
    aiProviders.find((p) => p.id === activeProviderId) ?? aiProviders[0];

  const activeBackendTarget: SelectedBackendTarget = React.useMemo(() => {
    if (brain.activeBackendProviderId) {
      const st = backendStatuses.find((s) => s.id === brain.activeBackendProviderId);
      const modelId =
        brain.activeBackendModelId ||
        preferredModelsByProvider[brain.activeBackendProviderId] ||
        st?.models[0]?.id ||
        (brain.activeBackendProviderId === 'hermes' ? 'hermes-agent' : 'qwen3:4b');
      const matchedModel = st?.models.find((m) => m.id === modelId);
      const resolvedUrl =
        brain.activeBackendProviderId === 'custom'
          ? brain.activeCustomBaseUrl || matchedModel?.baseUrl || st?.baseUrl
          : undefined;
      const engineName =
        brain.activeBackendProviderId === 'custom' && matchedModel?.runtimeName
          ? matchedModel.runtimeName
          : st?.name || activeProvider?.name || brain.activeBackendProviderId;

      return {
        providerId: brain.activeBackendProviderId,
        modelId,
        customBaseUrl: resolvedUrl,
        displayName: `${engineName} · ${modelId}`,
        canExecuteViaBackend: true,
      };
    }

    return resolveRouterProviderToBackend(
      activeProvider,
      backendStatuses,
      preferredModelsByProvider,
      brain.activeCustomBaseUrl
    );
  }, [
    activeProvider,
    backendStatuses,
    brain.activeBackendModelId,
    brain.activeBackendProviderId,
    brain.activeCustomBaseUrl,
    preferredModelsByProvider,
  ]);

  const handleSelectProvider = (providerId: string) => {
    const target = aiProviders.find((p) => p.id === providerId);
    const resolved = resolveRouterProviderToBackend(
      target,
      backendStatuses,
      preferredModelsByProvider,
      brain.activeCustomBaseUrl
    );
    setBrain((prev) => ({
      ...prev,
      aiProviders: withHermesProvider(prev.aiProviders),
      activeProviderId: providerId,
      activeBackendProviderId: resolved.canExecuteViaBackend ? resolved.providerId : undefined,
      activeBackendModelId: resolved.canExecuteViaBackend ? resolved.modelId : undefined,
      activeCustomBaseUrl: resolved.customBaseUrl ?? prev.activeCustomBaseUrl,
    }));
    if (target) {
      appendActivity(
        'Shifted AI Engine',
        resolved.canExecuteViaBackend
          ? `${target.name} (${resolved.modelId})`
          : `${target.name} (Web Handoff)`,
        'AI Providers'
      );
    }
  };

  const handleSelectBackendEngine = useCallback(
    (backendId: BackendProviderId, modelId: string, customBaseUrl?: string) => {
      setPreferredModelsByProvider((prev) => ({ ...prev, [backendId]: modelId }));
      setBrain((prev) => {
        const currentProviders = withHermesProvider(prev.aiProviders);
        const mappedRouterId = mapBackendToRouterProviderId(backendId, currentProviders);
        return {
          ...prev,
          aiProviders: currentProviders,
          activeProviderId: mappedRouterId ?? prev.activeProviderId,
          activeBackendProviderId: backendId,
          activeBackendModelId: modelId,
          activeCustomBaseUrl:
            backendId === 'custom' && customBaseUrl
              ? customBaseUrl
              : prev.activeCustomBaseUrl,
        };
      });
    },
    []
  );

  const handleAddProvider = (payload: Omit<AiProvider, 'id' | 'isBuiltIn'>) => {
    const newId = `provider-${Date.now()}`;
    const created: AiProvider = {
      ...payload,
      id: newId,
      isBuiltIn: false,
    };
    const resolved = resolveRouterProviderToBackend(
      created,
      backendStatuses,
      preferredModelsByProvider,
      brain.activeCustomBaseUrl
    );
    setBrain((prev) => {
      const current = prev.aiProviders?.length ? prev.aiProviders : DEFAULT_AI_PROVIDERS;
      return {
        ...prev,
        aiProviders: [...current, created],
        activeProviderId: newId,
        activeBackendProviderId: resolved.canExecuteViaBackend ? resolved.providerId : undefined,
        activeBackendModelId: resolved.canExecuteViaBackend ? resolved.modelId : undefined,
        activeCustomBaseUrl: resolved.customBaseUrl ?? prev.activeCustomBaseUrl,
      };
    });
    appendActivity('Added AI Engine', `${created.name} (${created.vendor})`, 'AI Providers');
  };

  const handleRemoveProvider = (providerId: string) => {
    setBrain((prev) => {
      const current = prev.aiProviders?.length ? prev.aiProviders : DEFAULT_AI_PROVIDERS;
      const nextList = current.filter((p) => p.id !== providerId);
      const nextActive =
        prev.activeProviderId === providerId
          ? nextList[0]?.id ?? 'local-agents'
          : prev.activeProviderId;
      const nextProv = nextList.find((p) => p.id === nextActive);
      const resolved = resolveRouterProviderToBackend(
        nextProv,
        backendStatuses,
        preferredModelsByProvider,
        prev.activeCustomBaseUrl
      );
      return {
        ...prev,
        aiProviders: nextList,
        activeProviderId: nextActive,
        activeBackendProviderId: resolved.canExecuteViaBackend ? resolved.providerId : undefined,
        activeBackendModelId: resolved.canExecuteViaBackend ? resolved.modelId : undefined,
      };
    });
  };

  const handleRunAIQuery = async (
    prompt: string,
    agent?: BrainAgent,
    options?: { provider?: AiProvider; domainScopeId?: string }
  ) => {
    const targetProvider = options?.provider ?? activeProvider;
    const explicitTarget = options?.provider && options.provider.id !== activeProviderId
      ? resolveRouterProviderToBackend(
          options.provider,
          backendStatuses,
          preferredModelsByProvider,
          brain.activeCustomBaseUrl
        )
      : activeBackendTarget;
    const labelName = agent?.name ?? targetProvider?.name ?? explicitTarget.displayName;

    if (!explicitTarget.canExecuteViaBackend) {
      setActiveModal({
        type: 'ai-result',
        prompt,
        agentName: labelName,
        loading: false,
        error: explicitTarget.reasonIfUnsupported,
      });
      return;
    }

    setIsQueryingAI(true);
    setActiveModal({
      type: 'ai-result',
      prompt,
      agentName: labelName,
      loading: true,
    });

    try {
      const scopedNodes = options?.domainScopeId
        ? brain.nodes.filter(
            (n) => n.kind === 'core' || n.domainId === options.domainScopeId
          )
        : brain.nodes;

      const response = await apiFetch('/api/brain/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          mode: agent
            ? 'agent-objective'
            : targetProvider
              ? `engine-${targetProvider.id}`
              : 'omnibar-synthesis',
          agentName: labelName,
          agentRole: agent?.role,
          agentPersonality: agent?.personality,
          providerId: explicitTarget.providerId,
          modelId: explicitTarget.modelId,
          customBaseUrl: explicitTarget.customBaseUrl,
          domainScopeId: options?.domainScopeId,
          mission: brain.profile.missionTitle,
          contextNodes: scopedNodes.map((n) => ({
            id: n.id,
            domainId: n.domainId,
            privateLocalOnly: Boolean(n.privateLocalOnly),
            title: n.title,
            domain: brain.domains.find((d) => d.id === n.domainId)?.name ?? n.domainId,
            summary: n.summary,
            tags: n.tags,
          })),
          activeObjectives: brain.objectives.map((o) => ({
            title: o.title,
            completed: o.completed,
          })),
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        setActiveModal({
          type: 'ai-result',
          prompt,
          agentName: labelName,
          loading: false,
          error: data.error || `Request failed with status ${response.status}.`,
        });
        return;
      }

      const result = data as GeminiQueryResult;
      setActiveModal({
        type: 'ai-result',
        prompt,
        agentName: labelName,
        loading: false,
        result,
      });

      if (agent) {
        setBrain((prev) => ({
          ...prev,
          agents: prev.agents.map((a) =>
            a.id === agent.id
              ? {
                  ...a,
                  currentTask: prompt,
                  lastOutput: result.answer,
                  lastRunAt: getCurrentTimeLabel(),
                }
              : a
          ),
        }));
      }

      const usedLabel = result.usedProvider
        ? `${result.usedProvider.providerName} · ${result.usedProvider.modelId}`
        : explicitTarget.displayName;
      appendActivity(
        agent ? `${agent.name}` : `AI Synthesis (${usedLabel})`,
        prompt.slice(0, 42),
        'AI Agent'
      );
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Unable to reach Second Brain backend.';
      setActiveModal({
        type: 'ai-result',
        prompt,
        agentName: labelName,
        loading: false,
        error: msg,
      });
    } finally {
      setIsQueryingAI(false);
    }
  };

  const handleSyncAllSources = () => {
    setIsSyncingSources(true);
    setTimeout(() => {
      const nowTime = getCurrentTimeLabel();
      setBrain((prev) => ({
        ...prev,
        contextSources: prev.contextSources.map((s) => ({
          ...s,
          lastSyncedAt: nowTime,
        })),
      }));
      appendActivity('Context Synced', 'All active sources refreshed', 'Context Engine');
      setIsSyncingSources(false);
    }, 600);
  };

  const handleApplyBrainScan = async (
    clusters: BrainScanCluster[],
    createFilingRules: boolean,
    connectionMoves: BrainScanConnectionMove[] = [],
    autoLockCreatedSubDomains = false
  ) => {
    const res = await apiFetch('/api/brain/scan/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clusters: clusters.map((c) => ({
          ...c,
          createFilingRule: createFilingRules,
        })),
        connectionMoves: connectionMoves.map((m) => ({
          nodeId: m.nodeId,
          toDomainId: m.toDomainId,
          targetHubId: m.targetHubId,
          targetVaultFolder: m.targetVaultFolder,
          vaultRelativePath: m.vaultRelativePath,
        })),
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Failed to apply Brain Scan organization.');
    }

    const movedList: BrainScanMovedPath[] = Array.isArray(data.movedPaths)
      ? data.movedPaths
      : [];

    setBrain((prev) =>
      applyBrainScanOrganization(prev, {
        clusters,
        connectionMoves,
        movedPaths: movedList,
        timeLabel: getCurrentTimeLabel(),
        autoLockCreatedSubDomains,
      })
    );

    await syncVaultToMap();
  };

  const handleApplyAutoTag = async (
    tagUpdates: AutoTagUpdateItem[],
    linkUpdates: AutoTagLinkApplyItem[]
  ) => {
    if (tagUpdates.length === 0 && linkUpdates.length === 0) return;

    const hasVaultUpdates =
      tagUpdates.some((t) => Boolean(t.vaultRelativePath)) ||
      linkUpdates.some((l) => Boolean(l.sourceVaultRelativePath || l.targetVaultRelativePath));

    if (hasVaultUpdates) {
      const res = await apiFetch('/api/brain/auto-tag/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tagUpdates, linkUpdates }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to apply auto-tag updates to vault.');
      }
    }

    const tagsByNodeId = new Map<string, string[]>();
    const tagsByPath = new Map<string, string[]>();
    for (const tu of tagUpdates) {
      tagsByNodeId.set(tu.nodeId, tu.tags);
      if (tu.vaultRelativePath) {
        tagsByPath.set(tu.vaultRelativePath, tu.tags);
      }
    }

    const addedLinksByNodeId = new Map<string, Set<string>>();
    const addEdge = (a: string, b: string) => {
      if (!a || !b || a === b || a === 'you' || b === 'you' || a.startsWith('hub-') || b.startsWith('hub-')) {
        return;
      }
      const setA = addedLinksByNodeId.get(a) ?? new Set<string>();
      setA.add(b);
      addedLinksByNodeId.set(a, setA);
    };
    for (const lu of linkUpdates) {
      addEdge(lu.sourceNodeId, lu.targetNodeId);
      addEdge(lu.targetNodeId, lu.sourceNodeId);
    }

    setBrain((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => {
        const nextTags =
          tagsByNodeId.get(n.id) ??
          (n.vaultRelativePath ? tagsByPath.get(n.vaultRelativePath) : undefined);
        const extraLinks = addedLinksByNodeId.get(n.id);
        if (!nextTags && !extraLinks) return n;
        return {
          ...n,
          ...(nextTags ? { tags: nextTags, updatedAt: 'Just now' } : {}),
          ...(extraLinks
            ? { links: Array.from(new Set([...n.links, ...Array.from(extraLinks)])) }
            : {}),
        };
      }),
      activities: [
        {
          id: `act-autotag-${Date.now()}`,
          time: getCurrentTimeLabel(),
          title: 'Auto-Tagged & Linked Notes',
          subtitle: `${tagUpdates.length} note${tagUpdates.length === 1 ? '' : 's'} tagged · ${linkUpdates.length} tag-driven connection${linkUpdates.length === 1 ? '' : 's'} added`,
          category: 'Knowledge Graph',
        },
        ...prev.activities,
      ].slice(0, 24),
    }));

    if (hasVaultUpdates) {
      await syncVaultToMap();
    }
  };

  const handleQuickAction = (
    action:
      | 'new-note'
      | 'new-task'
      | 'capture-idea'
      | 'import-file'
      | 'connect-folder'
      | 'brain-scan'
      | 'auto-tag'
      | 'daily-review'
      | 'synthesize'
  ) => {
    switch (action) {
      case 'new-note':
        setActiveModal({
          type: 'capture',
          defaultDomainId: selectedDomainFilter || 'learning',
          presetKindLabel: 'New Knowledge Note',
        });
        break;
      case 'capture-idea':
        setActiveModal({
          type: 'capture',
          defaultDomainId: 'ideas',
          presetKindLabel: 'Capture Quick Idea',
        });
        break;
      case 'new-task':
        setActiveModal({ type: 'add-upcoming' });
        break;
      case 'import-file':
        setActiveModal({ type: 'import-file' });
        break;
      case 'connect-folder':
        setActiveModal({ type: 'connect-folder' });
        break;
      case 'brain-scan':
        setActiveModal({ type: 'brain-scan' });
        break;
      case 'auto-tag':
        setActiveModal({ type: 'auto-tag' });
        break;
      case 'daily-review':
        setActiveModal({ type: 'daily-review' });
        break;
      case 'synthesize':
        handleRunAIQuery(
          'Synthesize the strongest cross-domain connections across my active projects, AI & Technology notes, and current objectives, and suggest one high-leverage next milestone.'
        );
        break;
    }
  };

  const handleSelectInsight = (insight: BrainInsight) => {
    if (insight.relatedNodeId) {
      setCenterTab('knowledge-map');
      setMapViewMode('graph');
      setSelectedNodeId(insight.relatedNodeId);
    } else if (insight.relatedDomainId) {
      setCenterTab('analytics');
      setSelectedDomainFilter(insight.relatedDomainId);
    }
  };

  const inspectedNode = brain.nodes.find((n) => n.id === selectedNodeId) ?? null;

  const location = workspaceLocation(centerTab);
  const navigate = (tab: CenterTab) => {
    if (tab === 'ask-chat') setAskChatMode('chat');
    if (tab === 'maintenance') { setMaintenanceFocus(null); setMaintenanceInitialDraft(null); }
    if (tab === 'approvals') setApprovalFocus(null);
    setIsCenterExpanded(false);
    setCenterTab(tab);
  };
  const openTasks = (profileId?: string) => {
    if (profileId) setTaskProfileSelection({id:profileId,requestId:++profileSelectionCounter.current});
    navigate('tasks');
  };

  const openHomeTask = (id:string) => {
    setTaskFocus({id,requestId:++taskFocusCounter.current});
    navigate('tasks');
  };
  const openHomeMaintenance = (id?:string, draft?:MaintenanceApprovalDraft) => {
    navigate('maintenance');
    setMaintenanceFocus(id??null);
    if(draft){setMaintenanceInitialDraft(draft);setMaintenanceDrafts(previous=>previous.filter(d=>d.id!==draft.id));}
  };
  const openApprovals = (focus?:ApprovalFocus) => {
    navigate('approvals');setApprovalFocus(focus??null);
  };
  const stageMaintenanceApproval = (draft:MaintenanceApprovalDraft) => {
    setMaintenanceDrafts(previous=>[draft,...previous.filter(d=>d.id!==draft.id||d.vaultId!==draft.vaultId)]);
    openApprovals({kind:'maintenance',id:draft.id});
  };
  const openSettings = (section: SettingsSection) => {
    setSettingsSection(section);
    navigate('settings');
  };

  const handleOpenVaultNoteFromUi = (relativePath: string) => {
    setOpenVaultPath(relativePath);
    setCenterTab('vault-search');
  };

  const handleLockNow = useCallback(async () => {
    setActiveModal(null);
    setQuickActionsOpen(false);
    setTaskProfileSelection(null);
    setSelectedNodeId(null);
    setAskChatMode('chat');
    try {
      const res = await apiFetch('/api/security/lock', { method: 'POST' });
      const data = (await res.json().catch(() => ({}))) as { status?: SecurityStatusInfo };
      if (data.status) {
        setSecurityStatus(data.status);
      } else {
        setSecurityStatus((prev) => (prev ? { ...prev, locked: true } : prev));
      }
    } catch {
      setSecurityStatus((prev) => (prev ? { ...prev, locked: true } : prev));
    }
    clearAllBrowserSecrets();
    purgePlaintextWorkspaceStorage();
    serverSnapshots.current = {};
    initialVaultSyncedRef.current = false;
    setWorkspaceRestored(false);
    setBrain(createBlankBrainState());
    setLockReason('manual');
  }, []);

  const handleUnlocked = useCallback(
    async ({ status }: { token?: string; status: SecurityStatusInfo }) => {
      purgePlaintextWorkspaceStorage();
      setSecurityStatus(status);
      setLockReason(null);
      initialVaultSyncedRef.current = false;
      setWorkspaceRestored(false);
    },
    []
  );

  const handleSecurityStatusUpdated = useCallback(async (nextStatus: SecurityStatusInfo) => {
    setSecurityStatus(nextStatus);
    if (nextStatus.configured) {
      purgePlaintextWorkspaceStorage();
    }
  }, []);

  const renderCenterSubView = (tab: Exclude<CenterTab, 'home' | 'knowledge-map' | 'settings' | 'maintenance' | 'approvals' | 'learning' | 'vision'>, agentVisible: boolean) => (
                <CenterSubViews
                  activeTab={tab}
                  key={tab==='ask-chat'||tab==='agents'?JSON.stringify([workspaceMode,vaultStatus?.vaultPath]):workspaceMode}
                  agentVisible={agentVisible}
                  profileSelection={taskProfileSelection}
                  onProfileSelectionHandled={() => setTaskProfileSelection(null)}
                  taskFocus={taskFocus}
                  onTaskFocusHandled={() => setTaskFocus(null)}
                  onOpenTasks={() => openTasks()}
                  onOpenApprovals={openApprovals}
                  onCreateNote={() => { setQuickActionsOpen(true); setQuickNoteFocusTrigger(value => value + 1); }}
                  onImportFiles={() => setActiveModal({ type: 'import-file' })}
                  onScheduleBlock={() => setActiveModal({ type: 'add-upcoming' })}
                  upcoming={brain.upcoming ?? []}
                  activities={brain.activities}
                  projects={brain.projects}
                  objectives={brain.objectives}
                  agents={brain.agents}
                  activeBackendTarget={activeBackendTarget}
                  domains={brain.domains}
                  nodes={brain.nodes}
                  profile={brain.profile}
                  openVaultPath={openVaultPath}
                  onVaultChanged={() => void syncVaultToMap()}
                  onOrganizerVaultChanged={onOrganizerVaultChanged}
                  onOpenSettings={openSettings}
                  onOpenVaultNote={handleOpenVaultNoteFromUi}
                  onSelectBackendEngine={handleSelectBackendEngine}
                  onOpenLiveTroubleshoot={() => setAskChatMode('troubleshoot')}
                  onOpenPreviewChanges={() => setAskChatMode('preview-changes')}
                  onSelectNode={(id) => {
                    setCenterTab('knowledge-map');
                    setSelectedNodeId(id);
                  }}
                  onToggleObjective={handleToggleObjective}
                  onAddObjective={handleAddObjective}
                  onDeleteObjective={handleDeleteObjective}
                  onAddProject={(proj) => {
                    const created: BrainProject = {
                      ...proj,
                      id: `proj-${Date.now()}`,
                    };
                    setBrain((prev) => ({
                      ...prev,
                      projects: [created, ...prev.projects],
                    }));
                    appendActivity('New Project', proj.name, 'Projects');
                  }}
                  onToggleProject={handleToggleProject}
                  onDeleteProject={handleDeleteProject}
                  onRunAgentPrompt={(agent, prompt) => handleRunAIQuery(prompt, agent)}
                  onAddAgent={handleAddAgent}
                  onUpdateAgent={handleUpdateAgent}
                  onDeleteAgent={handleDeleteAgent}
                  contextSources={brain.contextSources}
                  insights={brain.insights}
                  connectedFoldersCount={(brain.connectedFolders ?? []).length}
                  onOpenConnectFolder={() => setActiveModal({ type: 'connect-folder' })}
                  onToggleContextSource={(id) =>
                    setBrain((prev) => ({
                      ...prev,
                      contextSources: prev.contextSources.map((s) =>
                        s.id === id ? { ...s, enabled: !s.enabled } : s
                      ),
                    }))
                  }
                  onSyncAllSources={handleSyncAllSources}
                  isSyncingSources={isSyncingSources}
                  onSelectInsight={handleSelectInsight}
                />
  );

  if (!securityReady) {
    return (
      <div className="min-h-screen bg-[#030812] text-slate-100 p-8">
        Initializing Second Brain OS…
      </div>
    );
  }

  if (securityStatus?.configured && securityStatus.locked) {
    return (
      <SecurityLockScreen
        status={securityStatus}
        lockReason={lockReason}
        onUnlocked={handleUnlocked}
      />
    );
  }

  if (!workspaceRestored) {
    return <div className="min-h-screen bg-[#030812] text-slate-100 p-8">{saveError ?? 'Restoring your brain…'}</div>;
  }

  return (
    <div className="min-h-screen lg:h-dvh flex flex-col bg-[#030812] text-slate-100 overflow-x-clip">
      {saveError && <div role="alert" className="bg-rose-950 text-rose-100 px-4 py-2 text-sm">{saveError}</div>}
      {/* Top Command Header */}
      <TopHeader
        motto={brain.profile.headerMotto}
        onUpdateMotto={(headerMotto) =>
          setBrain((prev) => ({
            ...prev,
            profile: { ...prev.profile, headerMotto },
          }))
        }
        focusMode={focusMode}
        onToggleFocusMode={() => setFocusMode((f) => !f)}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onSubmitQuery={(q) => handleRunAIQuery(q)}
        isQueryingAI={isQueryingAI}
        onOpenDomainsModal={() => setActiveModal({ type: 'manage-domains' })}
        onOpenQuickCapture={() =>
          setActiveModal({
            type: 'capture',
            defaultDomainId: selectedDomainFilter || 'ai-tech',
            presetKindLabel: 'Quick Capture Node',
          })
        }
        nodes={brain.nodes}
        domains={brain.domains}
        onSelectNode={(nodeId) => {
          setCenterTab('knowledge-map');
          setSelectedNodeId(nodeId);
        }}
        activeProvider={activeProvider}
        aiProviders={aiProviders}
        backendStatuses={backendStatuses}
        activeBackendTarget={activeBackendTarget}
        onSelectBackendEngine={handleSelectBackendEngine}
        onSelectProvider={handleSelectProvider}
        onOpenAiProviders={() => openSettings('providers')}
        onRescanLocalModels={rescanLocalModels}
        securityStatus={securityStatus}
        onOpenSecurity={() => openSettings('security')}
        onLockNow={() => void handleLockNow()}
      />

      {/* Workspace selection; reset actions live under Settings → Vault & Storage. */}
      <div className="shrink-0 px-4 py-1.5 border-b border-cyan-500/20 bg-[#040d1c]/95 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <div className="inline-flex items-center p-0.5 rounded-lg border border-cyan-500/30 bg-[#030814]">
            <button
              type="button"
              disabled={isSwitchingWorkspace}
              onClick={() => void handleSwitchWorkspaceMode('my-brain')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                workspaceMode === 'my-brain'
                  ? 'bg-cyan-500/25 text-white border border-cyan-400/50'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              <Brain className="w-3.5 h-3.5 text-cyan-300" />
              <span>My Brain</span>
              {workspaceMode === 'my-brain' && (
                <span className="font-mono text-[10px] text-cyan-200 tabular-nums">
                  · {brain.nodes.filter((n) => n.kind !== 'core').length} nodes
                </span>
              )}
            </button>

            <button
              type="button"
              disabled={isSwitchingWorkspace}
              onClick={() => void handleSwitchWorkspaceMode('simulation')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                workspaceMode === 'simulation'
                  ? 'bg-amber-500/20 text-amber-100 border border-amber-400/50'
                  : 'text-slate-400 hover:text-amber-200 border border-transparent'
              }`}
            >
              <FlaskConical className="w-3.5 h-3.5 text-amber-300" />
              <span>Simulation</span>
            </button>
          </div>

          <span className="hidden md:inline text-[11px] text-slate-400 ml-1.5">
            {workspaceMode === 'simulation'
              ? 'Testing sandbox · isolated from your personal brain'
              : vaultStatus && !vaultStatus.isSampleVault
                ? `Vault: ${vaultStatus.vaultPath.split(/[\\/]/).pop() || 'Personal Vault'}`
                : 'Personal workspace'}
          </span>
        </div>

      </div>

      {workspaceMode === 'simulation' && vaultStatus?.isSampleVault && !sampleBannerDismissed && (
        <div className="shrink-0 px-4 py-1.5 border-b border-amber-400/30 bg-amber-500/10 text-xs text-amber-100 flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong>Simulation Tab Active:</strong> Browsing fictional sample data &amp; sample vault for testing. Switch to <strong>My Brain</strong> when ready to build your own. Reset controls are in Settings → Vault &amp; Storage.
          </span>
          <button
            type="button"
            onClick={() => setSampleBannerDismissed(true)}
            className="text-[11px] text-amber-200/80 hover:text-white cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Persistent application navigation and contextual page tools */}
      <main className="flex-1 min-h-0 lg:min-h-[560px] p-3 flex flex-col lg:flex-row gap-3 max-w-[1920px] w-full mx-auto">
        <WorkspaceNavigation active={centerTab} collapsed={navigationCollapsed || isCenterExpanded}
          onToggle={() => { if (isCenterExpanded) { setIsCenterExpanded(false); setNavigationCollapsed(false); } else setNavigationCollapsed(value => !value); }}
          onNavigate={navigate} />
        {centerTab === 'knowledge-map' && mapToolsOpen && !isCenterExpanded && (
          <LeftSidebar
            profile={brain.profile}
            objectives={brain.objectives}
            domains={brain.domains}
            nodes={brain.nodes}
            selectedDomainFilter={selectedDomainFilter}
            onSelectDomainFilter={(domainId) => {
              setSelectedDomainFilter(domainId);
              if (centerTab !== 'knowledge-map') {
                setCenterTab('knowledge-map');
              }
            }}
            onToggleObjective={handleToggleObjective}
            onAddObjective={handleAddObjective}
            onDeleteObjective={handleDeleteObjective}
            onEditProfile={() => setActiveModal({ type: 'edit-profile' })}
            onManageDomains={() => setActiveModal({ type: 'manage-domains' })}
            onDeleteDomain={handleDeleteLifeDomain}
            onOpenBrainScan={() => setActiveModal({ type: 'brain-scan' })}
            focusMode={focusMode}
          />
        )}

        {/* Center Main Viewport */}
        <div className="flex-1 min-w-0 min-h-0 flex flex-col gap-3">
          {/* Center HUD Frame */}
          <section className="hud-panel hud-panel-glow h-[max(520px,70dvh)] lg:h-auto lg:flex-1 flex flex-col overflow-hidden min-h-0 min-w-0">
            {/* Current destination and contextual controls */}
            <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 border-b border-cyan-500/25 bg-[#051022]/90">
              <div className="min-w-0 flex-1">
                {location.group && <div className="text-[11px] text-slate-400">{location.group}</div>}
                <h1 className="text-base font-semibold text-white break-words" aria-live="polite">{location.label}</h1>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
                {centerTab === 'knowledge-map' && <button type="button" onClick={() => { setIsCenterExpanded(false); setMapToolsOpen(value => isCenterExpanded || !value); }}
                  aria-pressed={mapToolsOpen && !isCenterExpanded} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-cyan-500/30 bg-[#040c1a] text-cyan-200 hover:border-cyan-300 text-xs">
                  <PanelLeft className="size-3.5"/> Map tools
                </button>}
                {centerTab === 'knowledge-map' && (
                  <div className="flex items-center p-0.5 rounded-lg border border-cyan-500/30 bg-[#040c1a]">
                    {(['graph', 'list', 'map'] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setMapViewMode(mode)}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-medium capitalize transition-colors cursor-pointer ${
                          mapViewMode === mode
                            ? 'bg-cyan-500/25 text-white border border-cyan-400/50'
                            : 'text-slate-400 hover:text-slate-200 border border-transparent'
                        }`}
                      >
                        {mode}
                      </button>
                    ))}
                  </div>
                )}

                {centerTab === 'knowledge-map' && (
                  <button
                    type="button"
                    onClick={() => { setQuickActionsOpen(true); setQuickNoteFocusTrigger((c) => c + 1); }}
                    disabled={isSwitchingWorkspace}
                    aria-haspopup="dialog"
                    aria-expanded={quickActionsOpen}
                    title="Open note capture and workspace actions (Ctrl+Shift+N)"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-cyan-500/30 bg-[#040c1a] text-cyan-200 hover:text-white hover:border-cyan-400 disabled:opacity-50 transition-colors cursor-pointer text-[11px] font-medium"
                  >
                    <LayoutGrid className="w-3.5 h-3.5" /> Actions
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsCenterExpanded((v) => !v)}
                  title={isCenterExpanded ? 'Exit expanded view' : 'Expand center canvas'}
                  className="p-1.5 rounded-lg border border-cyan-500/30 bg-[#040c1a] text-cyan-300 hover:text-white hover:border-cyan-400 transition-colors cursor-pointer"
                >
                  {isCenterExpanded ? (
                    <Minimize2 className="w-3.5 h-3.5" />
                  ) : (
                    <Maximize2 className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>

            {/* Active Center Viewport */}
            <div className="flex-1 min-h-0 min-w-0 relative overflow-hidden">
              <WorkspaceViewport
                active={centerTab}
                workspaceMode={workspaceMode}
                programToolsOpen={askChatMode !== 'chat'}
                page={centerTab === 'home' ? (
                  <HomeDashboard
                    revision={workspaceMode + ':' + (vaultStatus?.docCount ?? 0) + ':' + recentVaultDocs.map(doc=>doc.id+':'+doc.updatedAt).join(',')}
                    onNavigate={navigate}
                    onCreateNote={() => { setQuickActionsOpen(true); setQuickNoteFocusTrigger(value=>value+1); }}
                    onOpenTask={openHomeTask}
                    onOpenApprovals={openApprovals}
                    stagedApprovals={maintenanceDrafts.length}
                    onOpenMaintenance={openHomeMaintenance}
                    onOpenNote={handleOpenVaultNoteFromUi}
                  />
                ) : centerTab === 'knowledge-map' ? (
                <KnowledgeMapCanvas
                  nodes={brain.nodes}
                  domains={brain.domains}
                  viewMode={mapViewMode}
                  selectedDomainFilter={selectedDomainFilter}
                  onClearDomainFilter={() => setSelectedDomainFilter(null)}
                  searchQuery={searchQuery}
                  selectedNodeId={selectedNodeId}
                  onSelectNode={(id) => setSelectedNodeId(id)}
                  onMoveNodes={handleMoveNodes}
                  onClearConnections={handleClearConnections}
                  activeBackendTarget={activeBackendTarget}
                  onSaveTags={(node, tags) => handleApplyAutoTag([{ nodeId: node.id, vaultRelativePath: node.vaultRelativePath, tags }], [])}
                  onQuickCreateInDomain={(domainId) =>
                    setActiveModal({
                      type: 'capture',
                      defaultDomainId: domainId,
                      presetKindLabel: 'Add Domain Node',
                    })
                  }
                  workspaceMode={workspaceMode}
                  onAddFirstNote={() =>
                    setActiveModal({
                      type: 'capture',
                      defaultDomainId: brain.domains[0]?.id || 'general',
                      presetKindLabel: 'Add Your First Note',
                    })
                  }
                  onAddFirstDomain={() => setActiveModal({ type: 'manage-domains' })}
                  onOpenVaultTab={() => setCenterTab('vault-search')}
                  onOpenSimulationTab={() => void handleSwitchWorkspaceMode('simulation')}
                />
              ) : centerTab === 'approvals' ? (
                <ApprovalsWorkspace key={workspaceMode+':'+(vaultStatus?.vaultPath??'')} initialFocus={approvalFocus}
                  drafts={maintenanceDrafts} onDiscardDraft={id=>setMaintenanceDrafts(previous=>previous.filter(d=>d.id!==id))}
                  onOpenTask={openHomeTask} onOpenMaintenance={openHomeMaintenance} onVaultChanged={()=>void syncVaultToMap()}
                  onOrganizerVaultChanged={onOrganizerVaultChanged}/>
              ) : centerTab === 'learning' ? (
                <LearningWorkspace key={JSON.stringify([workspaceMode,vaultStatus?.vaultPath])}
                  openTask={openHomeTask} connections={()=>openSettings('connections')} />
              ) : centerTab === 'vision' ? (
                <VisionInteractionCenter key={JSON.stringify([workspaceMode,vaultStatus?.vaultPath])} simulation={workspaceMode==='simulation'} onVaultChanged={()=>void syncVaultToMap()} onOpenVaultNote={handleOpenVaultNoteFromUi} />
              ) : centerTab === 'maintenance' ? (
                <KnowledgeMaintenance initialNoteId={maintenanceFocus} initialDraft={maintenanceInitialDraft} onStageApproval={stageMaintenanceApproval} onBack={() => navigate('vault-search')} onVaultChanged={() => void syncVaultToMap()} />
              ) : centerTab === 'settings' ? (
                <SettingsWorkspace section={settingsSection} onChange={setSettingsSection}>
                  {settingsSection === 'providers' && <AiRouterView
                    providers={aiProviders}
                    activeProviderId={activeProviderId}
                    activeBackendTarget={activeBackendTarget}
                    backendStatuses={backendStatuses}
                    localDiscovery={localDiscovery}
                    nodes={brain.nodes}
                    domains={brain.domains}
                    objectives={brain.objectives}
                    profile={brain.profile}
                    onSelectProvider={handleSelectProvider}
                    onSelectBackendEngine={handleSelectBackendEngine}
                    onAddProvider={handleAddProvider}
                    onRemoveProvider={handleRemoveProvider}
                    onRunProviderQuery={(prompt, provider, domainScopeId) =>
                      handleRunAIQuery(prompt, undefined, { provider, domainScopeId })
                    }
                    onRefreshBackendProviders={() => void loadBackendProviders()}
                    onRescanLocalModels={rescanLocalModels}
                  />}
                  {(settingsSection === 'connections' || settingsSection === 'mcp') && <>
                    {settingsSection === 'mcp' && <SecondBrainMcpPanel onVaultChanged={() => void syncVaultToMap()} />}
                    <AgentConnectionSettings view="connections" onOpenTasks={openTasks} onOpenSettings={openSettings} />
                    {settingsSection === 'connections' && <SecondBrainMcpPanel onVaultChanged={() => void syncVaultToMap()} />}
                  </>}
                  {settingsSection === 'agent-defaults' && <AgentConnectionSettings view="agent-defaults" onOpenTasks={openTasks} onOpenSettings={openSettings} />}
                  {settingsSection === 'security' && <SecuritySettings
                    status={securityStatus}
                    domains={brain.domains}
                    nodes={brain.nodes}
                    onStatusUpdated={handleSecurityStatusUpdated}
                    onToggleDomainLocalOnlyPrivacy={handleToggleDomainLocalOnlyPrivacy}
                    onLockNow={handleLockNow}
                  />}
                  {settingsSection === 'storage' && <>
                    <VaultSearchView key={workspaceMode + ':' + vaultSettingsRevision} mode="settings"
                      onVaultChanged={() => { setOpenVaultPath(null); void syncVaultToMap(); }} />
                    <PluginsBackupView section="storage" onVaultChanged={() => {
                      setOpenVaultPath(null);
                      setVaultSettingsRevision(previous => previous + 1);
                      void syncVaultToMap();
                    }} />
                    <section className="rounded-xl border border-rose-500/25 bg-[#1c101b]/75 p-4 space-y-3">
                      <h3 className="text-sm font-semibold text-rose-200">Workspace resets</h3>
                      <p className="text-xs text-slate-300">Resetting clears workspace data. Back up first. My Brain and Simulation remain separate.</p>
                      {confirmingBlankStart ? <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 p-3 space-y-2" role="alert">
                        <p className="text-xs text-rose-100">Reset My Brain and its default local vault? This clears personal workspace data and the default vault. Simulation stays intact.</p>
                        <div className="flex flex-wrap gap-2">
                          <button type="button" disabled={isSwitchingWorkspace} onClick={() => void handleBlankStart(true)} className="rounded-lg border border-rose-400/55 bg-rose-500/25 px-3 py-2 text-xs text-white disabled:opacity-40">Confirm Blank Start</button>
                          <button type="button" onClick={() => setConfirmingBlankStart(false)} className="rounded-lg border border-slate-600 px-3 py-2 text-xs text-slate-200">Cancel</button>
                        </div>
                      </div> : <div className="flex flex-wrap gap-2">
                        <button type="button" disabled={isSwitchingWorkspace} onClick={() => setConfirmingBlankStart(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200 disabled:opacity-40"><Eraser className="size-3.5"/>Blank Start (My Brain)</button>
                        {workspaceMode === 'simulation' && <button type="button" disabled={isSwitchingWorkspace}
                          onClick={() => { if (window.confirm('Restore the fictional Simulation workspace to its original sample data? My Brain will not be reset.')) void handleResetSimulation(); }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200 disabled:opacity-40"><RotateCcw className="size-3.5"/>Reset Simulation</button>}
                      </div>}
                    </section>
                  </>}
                  {settingsSection === 'plugins' && <PluginsBackupView section="plugins" onVaultChanged={() => void syncVaultToMap()} />}
                  {settingsSection === 'preferences' && <PreferencesPanel
                    focusMode={focusMode}
                    onToggleFocusMode={() => setFocusMode(value => !value)}
                    motto={brain.profile.headerMotto}
                    onUpdateMotto={headerMotto => setBrain(previous => ({
                      ...previous, profile: { ...previous.profile, headerMotto },
                    }))}
                    onEditProfile={() => setActiveModal({ type: 'edit-profile' })}
                  />}
                </SettingsWorkspace>
              ) : !isAgentPage ? renderCenterSubView(centerTab, true) : null}
                agents={(isAgentPage || lastAgentPage)
                  ? renderCenterSubView(isAgentPage ? centerTab as 'agents' | 'tasks' : lastAgentPage!, isAgentPage)
                  : null}
                programTools={<ProgramToolsView
                  isOpen={centerTab === 'ask-chat' && askChatMode !== 'chat'}
                  mode={askChatMode === 'preview-changes' ? 'preview-changes' : 'troubleshoot'}
                  activeBackendTarget={activeBackendTarget}
                  activeRouterProviderName={activeProvider?.name ?? 'AI'}
                  onChangeMode={setAskChatMode}
                  onSelectBackendEngine={handleSelectBackendEngine}
                />}
              />
            </div>
          </section>

        </div>
      </main>

      {/* On-demand note capture and actions; never part of the page layout. */}
      <BottomCenterStrip
        key={workspaceMode}
        open={quickActionsOpen && !isSwitchingWorkspace}
        onClose={() => setQuickActionsOpen(false)}
        onQuickAction={(action) => {
          setQuickActionsOpen(false);
          handleQuickAction(action);
        }}
        vaultStatus={vaultStatus}
        recentVaultDocs={recentVaultDocs}
        onOpenVaultNote={(relativePath) => {
          setQuickActionsOpen(false);
          handleOpenVaultNoteFromUi(relativePath);
        }}
        onOpenImportSource={() => { setQuickActionsOpen(false); setCenterTab('sources-web'); }}
        onOpenAskMyNotes={() => { setQuickActionsOpen(false); setAskChatMode('chat'); setCenterTab('ask-chat'); }}
        onOpenChatMode={(nextMode) => {
          setQuickActionsOpen(false);
          setAskChatMode(nextMode);
          setCenterTab('ask-chat');
        }}
        onVaultChanged={() => void syncVaultToMap()}
        quickNoteFocusTrigger={quickNoteFocusTrigger}
      />

      {/* Node Inspector Drawer */}
      <NodeInspectorModal
        node={inspectedNode}
        allNodes={brain.nodes}
        domains={brain.domains}
        activeBackendTarget={activeBackendTarget}
        onClose={() => setSelectedNodeId(null)}
        onSaveNode={handleSaveNode}
        onDeleteNode={handleDeleteNode}
        onToggleLink={handleToggleLink}
        onSelectNode={(id) => setSelectedNodeId(id)}
        onCreateSnapshot={handleCreateSnapshot}
        onRevertSnapshot={handleRevertSnapshot}
        onShiftNodeContent={handleShiftNodeContent}
        onCreateSuggestedNode={handleCreateSuggestedNode}
        onAskAIAboutNode={(node) => {
          setSelectedNodeId(null);
          handleRunAIQuery(
            `Analyze the node "${node.title}" (${node.summary}) in relation to my mission "${brain.profile.missionTitle}" and suggest high-value connections or next actions.`
          );
        }}
      />

      {/* Action & AI Modals */}
      <ActionModals
        modal={activeModal}
        onClose={() => setActiveModal(null)}
        onSwitchModal={(next) => setActiveModal(next)}
        domains={brain.domains}
        nodes={brain.nodes}
        connectedFolders={brain.connectedFolders ?? []}
        activeProvider={activeProvider}
        activeBackendTarget={activeBackendTarget}
        profile={brain.profile}
        agents={brain.agents}
        onCreateNode={handleCreateNode}
        onBatchCreateNodes={handleBatchCreateNodes}
        onCommitFolderNodes={handleCommitFolderNodes}
        onRemoveConnectedFolder={handleRemoveConnectedFolder}
        onApplyBrainScan={handleApplyBrainScan}
        onApplyAutoTag={handleApplyAutoTag}
        onUpdateProfile={(profile: UserProfile) =>
          setBrain((prev) => ({ ...prev, profile }))
        }
        onOpenStorageSettings={() => openSettings('storage')}
        onAddDomain={handleAddDomain}
        onToggleDomainScanLock={handleToggleDomainScanLock}
        onToggleDomainLocalOnlyPrivacy={handleToggleDomainLocalOnlyPrivacy}
        onAddUpcomingItem={(time, title, domainId) => {
          setBrain((prev) => ({
            ...prev,
            upcoming: [
              ...prev.upcoming,
              {
                id: `up-${Date.now()}`,
                time,
                title,
                domainId,
                completed: false,
              },
            ].sort((a, b) => a.time.localeCompare(b.time)),
          }));
          appendActivity('Scheduled Block', `${time} · ${title}`, 'Schedule');
        }}
        onRunAIQuery={handleRunAIQuery}
        onReportIngestionError={(err) => setIngestionErrorToast(err)}
      />

      {/* Global Folder / File Ingestion Error Toast */}
      {ingestionErrorToast && (
        <div
          role="alert"
          aria-live="assertive"
          className="fixed bottom-4 right-4 z-[70] w-full max-w-md rounded-xl border border-rose-500/55 bg-[#120710]/95 shadow-2xl shadow-rose-950/50 px-4 py-3 text-xs text-rose-100 backdrop-blur-md space-y-1.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="font-semibold text-rose-200 flex flex-wrap items-center gap-2">
                  <span>{ingestionErrorToast.title}</span>
                  {ingestionErrorToast.errorCode && (
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-rose-500/20 border border-rose-400/35 text-rose-200">
                      {ingestionErrorToast.errorCode}
                    </span>
                  )}
                </div>
                <p className="text-rose-100/95 leading-relaxed mt-0.5 break-words">
                  {ingestionErrorToast.message}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIngestionErrorToast(null)}
              className="text-rose-300/80 hover:text-white shrink-0 cursor-pointer"
              aria-label="Dismiss ingestion error toast"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {ingestionErrorToast.details && (
            <div className="ml-6 font-mono text-[11px] text-rose-200/80 bg-[#1c0a14] border border-rose-500/25 rounded px-2 py-1 break-all">
              {ingestionErrorToast.details}
            </div>
          )}
          {ingestionErrorToast.troubleshootingSteps &&
            ingestionErrorToast.troubleshootingSteps.length > 0 && (
              <ul className="ml-6 list-disc pl-4 space-y-0.5 text-[11px] text-rose-100/85">
                {ingestionErrorToast.troubleshootingSteps.slice(0, 3).map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ul>
            )}
        </div>
      )}


    </div>
  );
}
