import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bot,
  Check,
  Copy,
  Cpu,
  ExternalLink,
  Globe,
  HardDrive,
  KeyRound,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  ApiKeyManagerModal,
  type ManagedKeyProviderId,
  type ProviderKeyStatusMap,
} from './ApiKeyManagerModal';
import { apiFetch } from '../utils/securityClient';
import {
  ActiveObjective,
  AiProvider,
  BackendProviderId,
  BrainNode,
  LifeDomain,
  LocalDiscoverySummary,
  ProviderModelOption,
  ProviderStatusItem,
  UserProfile,
} from '../types/brain';
import {
  resolveRouterProviderToBackend,
  type SelectedBackendTarget,
} from '../utils/aiProviderSync';
import { flattenDomainTree } from '../utils/domainHierarchy';

interface AiRouterViewProps {
  providers: AiProvider[];
  activeProviderId: string;
  activeBackendTarget?: SelectedBackendTarget;
  backendStatuses?: ProviderStatusItem[];
  localDiscovery?: LocalDiscoverySummary | null;
  nodes: BrainNode[];
  domains: LifeDomain[];
  objectives: ActiveObjective[];
  profile: UserProfile;
  onSelectProvider: (providerId: string) => void;
  onSelectBackendEngine?: (
    providerId: BackendProviderId,
    modelId: string,
    customBaseUrl?: string
  ) => void;
  onAddProvider: (provider: Omit<AiProvider, 'id' | 'isBuiltIn'>) => void;
  onRemoveProvider: (providerId: string) => void;
  onRunProviderQuery: (
    prompt: string,
    provider: AiProvider,
    domainScopeId?: string
  ) => void;
  onRefreshBackendProviders?: () => void;
  onRescanLocalModels?: () => Promise<void> | void;
}

const ACCENT_PRESETS = [
  '#38bdf8',
  '#2dd4bf',
  '#60a5fa',
  '#34d399',
  '#fb923c',
  '#a855f7',
  '#facc15',
  '#fb7185',
];

const DISCOVERY_PRESETS: Array<Omit<AiProvider, 'id' | 'isBuiltIn'>> = [
  {
    name: 'Perplexity',
    vendor: 'Perplexity AI',
    category: 'cloud',
    modelLabel: 'Sonar Deep Research',
    description: 'Citation-backed real-time web research and technical source synthesis.',
    launchUrl: 'https://www.perplexity.ai',
    accentColor: '#2dd4bf',
  },
  {
    name: 'Ollama Local',
    vendor: 'Localhost',
    category: 'local',
    modelLabel: 'Llama 3.3 / Qwen 2.5',
    description: 'Private on-device open-weights inference running on your workstation.',
    launchUrl: 'http://localhost:11434',
    accentColor: '#34d399',
  },
  {
    name: 'Grok',
    vendor: 'xAI',
    category: 'cloud',
    modelLabel: 'Grok Reasoning',
    description: 'Real-time discourse analysis and fast technical reasoning.',
    launchUrl: 'https://grok.com',
    accentColor: '#a855f7',
  },
  {
    name: 'Mistral Le Chat',
    vendor: 'Mistral AI',
    category: 'cloud',
    modelLabel: 'Mistral Large',
    description: 'Fast European frontier assistant with strong multilingual and code capabilities.',
    launchUrl: 'https://chat.mistral.ai',
    accentColor: '#fb923c',
  },
];

function isSafeHttpUrl(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export const AiRouterView: React.FC<AiRouterViewProps> = ({
  providers,
  activeProviderId,
  activeBackendTarget,
  backendStatuses = [],
  localDiscovery = null,
  nodes,
  domains,
  objectives,
  profile,
  onSelectProvider,
  onSelectBackendEngine,
  onAddProvider,
  onRemoveProvider,
  onRunProviderQuery,
  onRefreshBackendProviders,
  onRescanLocalModels,
}) => {
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'local' | 'cloud'>('all');
  const [showAddForm, setShowAddForm] = useState(false);
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [keyStatuses, setKeyStatuses] = useState<ProviderKeyStatusMap | null>(null);
  const [rescanningMachine, setRescanningMachine] = useState(false);

  const loadKeyStatuses = useCallback(async () => {
    try {
      const res = await apiFetch('/api/providers/keys');
      if (!res.ok) return;
      const data = (await res.json()) as { keys?: ProviderKeyStatusMap };
      if (data.keys) {
        setKeyStatuses(data.keys);
      }
    } catch {
      // Ignore transient network errors
    }
  }, []);

  useEffect(() => {
    void loadKeyStatuses();
  }, [loadKeyStatuses]);

  const getKeyStatusForProvider = (provider: AiProvider) => {
    if (!keyStatuses) return null;
    const idLower = provider.id.toLowerCase();
    const vendorLower = provider.vendor.toLowerCase();
    let keyId: ManagedKeyProviderId | null = null;
    if (idLower === 'hermes') keyId = 'hermes';
    else if (idLower === 'gemini' || vendorLower.includes('google')) keyId = 'gemini';
    else if (idLower === 'chatgpt' || idLower === 'openai' || vendorLower.includes('openai')) keyId = 'openai';
    else if (idLower === 'claude' || idLower === 'anthropic' || vendorLower.includes('anthropic')) keyId = 'anthropic';
    return keyId ? keyStatuses[keyId] : null;
  };

  // Add AI engine form state (no API key fields)
  const [name, setName] = useState('');
  const [vendor, setVendor] = useState('');
  const [category, setCategory] = useState<'local' | 'cloud'>('cloud');
  const [modelLabel, setModelLabel] = useState('');
  const [launchUrl, setLaunchUrl] = useState('');
  const [description, setDescription] = useState('');
  const [accentColor, setAccentColor] = useState('#a855f7');

  // Workbench state
  const [promptInput, setPromptInput] = useState('');
  const [domainScopeId, setDomainScopeId] = useState<string>('all');
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const activeProvider = useMemo(
    () => providers.find((p) => p.id === activeProviderId) ?? providers[0],
    [providers, activeProviderId]
  );

  const filteredProviders = useMemo(() => {
    if (categoryFilter === 'all') return providers;
    return providers.filter((p) => p.category === categoryFilter);
  }, [providers, categoryFilter]);

  const buildGroundedPrompt = () => {
    const scopedNodes = nodes
      .filter(
        (n) =>
          n.kind !== 'core' &&
          (domainScopeId === 'all' || n.domainId === domainScopeId)
      )
      .slice(0, 14);

    const activeObjs = objectives
      .filter((o) => !o.completed)
      .map((o) => `- ${o.title}`)
      .join('\n');

    const nodeLines = scopedNodes
      .map((n) => {
        const dName = domains.find((d) => d.id === n.domainId)?.name ?? n.domainId;
        return `- [${dName}] ${n.title}: ${n.summary}`;
      })
      .join('\n');

    return [
      `Target Assistant: ${activeProvider?.name ?? 'AI Assistant'} (${activeProvider?.modelLabel ?? ''})`,
      `Mission: ${profile.missionTitle}`,
      activeObjs ? `Active Objectives:\n${activeObjs}` : '',
      nodeLines ? `Second Brain Context Nodes:\n${nodeLines}` : '',
      '',
      `Task / Prompt:\n${promptInput.trim() || 'Synthesize key insights and recommend next actions based on my current knowledge graph.'}`,
    ]
      .filter(Boolean)
      .join('\n\n');
  };

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(buildGroundedPrompt());
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 2000);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    onAddProvider({
      name: name.trim(),
      vendor: vendor.trim() || (category === 'local' ? 'Localhost' : 'Custom'),
      category,
      modelLabel: modelLabel.trim() || 'Custom Assistant',
      description:
        description.trim() ||
        `${category === 'local' ? 'Local' : 'Cloud'} AI engine added to Second Brain OS.`,
      launchUrl: launchUrl.trim() || undefined,
      accentColor,
    });
    setName('');
    setVendor('');
    setCategory('cloud');
    setModelLabel('');
    setLaunchUrl('');
    setDescription('');
    setShowAddForm(false);
  };

  const applyPreset = (preset: Omit<AiProvider, 'id' | 'isBuiltIn'>) => {
    setName(preset.name);
    setVendor(preset.vendor);
    setCategory(preset.category);
    setModelLabel(preset.modelLabel);
    setLaunchUrl(preset.launchUrl ?? '');
    setDescription(preset.description);
    setAccentColor(preset.accentColor);
  };

  const activeLaunchHref = isSafeHttpUrl(activeProvider?.launchUrl);
  const resolvedActiveTarget =
    activeBackendTarget ?? resolveRouterProviderToBackend(activeProvider);
  const canRunDirectly = resolvedActiveTarget.canExecuteViaBackend;
  const isHermes = resolvedActiveTarget.providerId === 'hermes';
  const hermesStatus = backendStatuses.find((status) => status.id === 'hermes');

  const discoveredLocalModels = useMemo<ProviderModelOption[]>(() => {
    return backendStatuses
      .filter((st) => st.id === 'ollama' || st.id === 'custom')
      .flatMap((st) => st.models.filter((m) => m.detected));
  }, [backendStatuses]);

  const handleRescanMachine = async () => {
    if (rescanningMachine) return;
    setRescanningMachine(true);
    try {
      if (onRescanLocalModels) {
        await onRescanLocalModels();
      } else {
        await onRefreshBackendProviders?.();
      }
    } finally {
      setRescanningMachine(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto p-5 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-cyan-500/20 pb-3">
        <div>
          <h3 className="text-base font-semibold text-white">
            AI Engine &amp; Model Switcher
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Shift between Local Agents, Microsoft Copilot, ChatGPT, Gemini, Claude, or add new AI engines as you find them.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowKeyModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-cyan-500/40 bg-[#051022] hover:border-cyan-300 text-xs font-semibold text-cyan-100 cursor-pointer whitespace-nowrap shrink-0"
          >
            <KeyRound className="w-3.5 h-3.5 text-cyan-300" />
            <span>API Keys</span>
          </button>

          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-cyan-400/45 bg-cyan-500/15 hover:bg-cyan-500/25 text-xs font-semibold text-cyan-100 cursor-pointer whitespace-nowrap shrink-0"
          >
            {showAddForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            <span>{showAddForm ? 'Close Form' : 'Add AI Engine'}</span>
          </button>
        </div>
      </div>

      {/* Quick 1-Click Shift Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {providers.map((provider) => {
            const isActive = provider.id === activeProvider?.id;
            return (
              <button
                key={provider.id}
                type="button"
                onClick={() => onSelectProvider(provider.id)}
                className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'border-cyan-300 bg-cyan-500/20 text-white'
                    : 'border-cyan-500/25 bg-[#051022]/85 text-slate-300 hover:border-cyan-400/60 hover:text-white'
                }`}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: provider.accentColor }}
                />
                <span>{provider.name}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1 p-0.5 rounded-lg border border-cyan-500/25 bg-[#040c1a] shrink-0">
          {(['all', 'local', 'cloud'] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium capitalize transition-colors cursor-pointer ${
                categoryFilter === cat
                  ? 'bg-cyan-500/25 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {/* Add Custom AI Engine Drawer */}
      {showAddForm && (
        <form
          onSubmit={handleAddSubmit}
          className="rounded-xl border border-cyan-400/40 bg-[#051022] p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cyan-500/20 pb-2">
            <span className="text-xs font-semibold text-cyan-200">
              Add Another AI Engine or Local Tool
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] text-slate-400">Quick fill:</span>
              {DISCOVERY_PRESETS.map((preset) => (
                <button
                  key={preset.name}
                  type="button"
                  onClick={() => applyPreset(preset)}
                  className="px-2 py-0.5 rounded border border-cyan-500/25 bg-[#071832] hover:border-cyan-300 text-[10px] text-cyan-200 cursor-pointer"
                >
                  + {preset.name}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] text-cyan-300 mb-1">
                Engine Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Perplexity, Ollama, DeepSeek"
                className="w-full rounded-lg border border-cyan-500/30 bg-[#040d1d] px-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-300"
              />
            </div>
            <div>
              <label className="block text-[11px] text-cyan-300 mb-1">
                Vendor / Runtime
              </label>
              <input
                type="text"
                value={vendor}
                onChange={(e) => setVendor(e.target.value)}
                placeholder="e.g., Localhost, xAI, Perplexity"
                className="w-full rounded-lg border border-cyan-500/30 bg-[#040d1d] px-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-300"
              />
            </div>
            <div>
              <label className="block text-[11px] text-cyan-300 mb-1">
                Environment
              </label>
              <select
                value={category}
                onChange={(e) =>
                  setCategory(e.target.value === 'local' ? 'local' : 'cloud')
                }
                className="w-full rounded-lg border border-cyan-500/30 bg-[#040d1d] px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-300"
              >
                <option value="cloud">Cloud Assistant</option>
                <option value="local">Local Engine / Self-Hosted</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-cyan-300 mb-1">
                Model or Specialty
              </label>
              <input
                type="text"
                value={modelLabel}
                onChange={(e) => setModelLabel(e.target.value)}
                placeholder="e.g., Llama 3.3 70B / Deep Research"
                className="w-full rounded-lg border border-cyan-500/30 bg-[#040d1d] px-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-300"
              />
            </div>
            <div>
              <label className="block text-[11px] text-cyan-300 mb-1">
                Web App or Local Endpoint URL (optional)
              </label>
              <input
                type="url"
                value={launchUrl}
                onChange={(e) => setLaunchUrl(e.target.value)}
                placeholder="https://... or http://localhost:11434"
                className="w-full rounded-lg border border-cyan-500/30 bg-[#040d1d] px-3 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-cyan-300"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
            <div className="md:col-span-2">
              <label className="block text-[11px] text-cyan-300 mb-1">
                Role / Notes
              </label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="When you shift to this engine (e.g., citations, local privacy, coding)..."
                className="w-full rounded-lg border border-cyan-500/30 bg-[#040d1d] px-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-300"
              />
            </div>
            <div>
              <label className="block text-[11px] text-cyan-300 mb-1">
                Color Tag
              </label>
              <div className="flex items-center gap-1.5">
                {ACCENT_PRESETS.slice(0, 6).map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setAccentColor(hex)}
                    className={`w-5 h-5 rounded-full border cursor-pointer ${
                      accentColor === hex ? 'border-white scale-110' : 'border-transparent opacity-75'
                    }`}
                    style={{ backgroundColor: hex }}
                    aria-label={`Select color ${hex}`}
                  />
                ))}
                <input
                  type="color"
                  value={accentColor}
                  onChange={(e) => setAccentColor(e.target.value)}
                  className="w-6 h-6 rounded border border-cyan-500/30 bg-[#040d1d] cursor-pointer ml-1"
                  aria-label="Custom engine color"
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 rounded-lg border border-cyan-300/60 bg-cyan-500/25 hover:bg-cyan-500/40 text-xs font-semibold text-white cursor-pointer"
            >
              Save AI Engine
            </button>
          </div>
        </form>
      )}

      {/* Active Engine Command & Context Handoff Bench */}
      {activeProvider && (
        <div
          className="rounded-xl border bg-[#051022]/90 p-4 space-y-3"
          style={{ borderColor: `${activeProvider.accentColor}55` }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cyan-500/15 pb-2.5">
            <div className="flex items-center gap-2.5">
              <div
                className="w-8 h-8 rounded-lg border flex items-center justify-center shrink-0"
                style={{
                  borderColor: `${activeProvider.accentColor}66`,
                  backgroundColor: `${activeProvider.accentColor}1a`,
                }}
              >
                {activeProvider.category === 'local' ? (
                  <Cpu
                    className="w-4 h-4"
                    style={{ color: activeProvider.accentColor }}
                  />
                ) : (
                  <Globe
                    className="w-4 h-4"
                    style={{ color: activeProvider.accentColor }}
                  />
                )}
              </div>
              <div>
                <div className="text-sm font-semibold text-white">
                  Active Engine: {activeProvider.name}
                </div>
                <div className="text-[11px] text-slate-400">
                  {activeProvider.vendor} ·{' '}
                  {activeProvider.category === 'local' ? 'Local' : 'Cloud'} ·{' '}
                  {canRunDirectly
                    ? `${resolvedActiveTarget.modelId}`
                    : activeProvider.modelLabel}
                  {(() => {
                    const ks = getKeyStatusForProvider(activeProvider);
                    if (!ks) return null;
                    return (
                      <>
                        {' · '}
                        <span className={ks.configured ? 'text-emerald-300' : 'text-amber-300'}>
                          {ks.configured
                            ? `API Key ready (${ks.maskedHint ?? '••••'})`
                            : 'API Key not set'}
                        </span>
                      </>
                    );
                  })()}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <label className="text-[11px] text-slate-400" htmlFor="router-domain-scope">
                Context Scope:
              </label>
              <select
                id="router-domain-scope"
                value={domainScopeId}
                onChange={(e) => setDomainScopeId(e.target.value)}
                className="rounded-lg border border-cyan-500/30 bg-[#040d1d] px-2.5 py-1 text-xs text-slate-100 focus:outline-none focus:border-cyan-300"
              >
                <option value="all">All Knowledge Domains ({nodes.length})</option>
                {flattenDomainTree(domains).map(({ domain: d, indentLabel }) => (
                  <option key={d.id} value={d.id}>
                    {indentLabel}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <textarea
            rows={2}
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            disabled={isHermes}
            placeholder={isHermes ? 'Open Direct Chat to use Hermes Agent.' : `Ask or instruct ${activeProvider.name} using your Second Brain context...`}
            className="w-full rounded-lg border border-cyan-500/25 bg-[#040d1d] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-300"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-slate-400">
              {isHermes
                ? 'Hermes is Direct Chat only. Choose LM Studio for vault-grounded and automatic tasks.'
                : canRunDirectly
                ? `Executes directly via ${activeProvider.name} (${resolvedActiveTarget.modelId}) with live graph grounding.`
                : 'Web-only assistant: copy the grounded prompt and open its web UI, or shift to Ollama, Gemini, ChatGPT, or Claude.'}
            </span>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isHermes}
                onClick={() => void handleCopyPrompt()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-cyan-500/35 bg-[#071832] hover:border-cyan-300 text-xs font-medium text-cyan-100 cursor-pointer whitespace-nowrap"
              >
                {copiedPrompt ? (
                  <Check className="w-3.5 h-3.5 text-emerald-300" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-cyan-300" />
                )}
                <span>{copiedPrompt ? 'Copied Prompt' : 'Copy Grounded Prompt'}</span>
              </button>

              {activeLaunchHref && (
                <a
                  href={activeLaunchHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-cyan-500/35 bg-[#071832] hover:border-cyan-300 text-xs font-medium text-slate-100 whitespace-nowrap"
                >
                  <span>Open {activeProvider.name}</span>
                  <ExternalLink className="w-3.5 h-3.5 text-cyan-300" />
                </a>
              )}

              {canRunDirectly && !isHermes && (
                <button
                  type="button"
                  disabled={!promptInput.trim()}
                  onClick={() =>
                    onRunProviderQuery(
                      promptInput.trim(),
                      activeProvider,
                      domainScopeId === 'all' ? undefined : domainScopeId
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-cyan-300/60 bg-cyan-500/25 hover:bg-cyan-500/40 text-xs font-semibold text-white disabled:opacity-45 cursor-pointer whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>Run with {activeProvider.name}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <section className="rounded-xl border border-violet-500/30 bg-[#04101d]/90 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-violet-200">Hermes Agent gateway</h3>
          <span className={hermesStatus?.verified ? 'text-xs text-emerald-300' : 'text-xs text-amber-300'}>
            {hermesStatus?.verified ? 'Connected' : 'Not verified'}
          </span>
        </div>
        <p className="text-xs text-slate-300">{hermesStatus?.baseUrl || 'http://127.0.0.1:8642/v1'}</p>
        <p className="text-xs text-slate-400">{hermesStatus?.statusMessage || 'Enable the Hermes API server, start hermes gateway, then enter its API key in API Keys and rescan.'}</p>
        <p className="text-xs text-amber-200">Local gateway only; Hermes controls upstream models and tools. Verify LM Studio and disable cloud fallback in Hermes. Direct Chat requires confirmation.</p>
        {hermesStatus?.verified && hermesStatus.models.filter((model) => model.detected).map((model) => (
          <button key={model.id} type="button"
            onClick={() => onSelectBackendEngine?.('hermes', model.id)}
            className="rounded-lg border border-violet-500/40 px-3 py-2 text-xs text-violet-100 hover:bg-violet-500/20">
            {isHermes && resolvedActiveTarget.modelId === model.id ? 'Selected: ' : 'Select '}{model.label}
          </button>
        ))}
      </section>

      {/* Machine-Wide Local Model Auto-Discovery Panel */}
      <div className="rounded-xl border border-emerald-500/30 bg-[#04101d]/90 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-500/20 pb-2.5">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg border border-emerald-400/40 bg-emerald-500/15 flex items-center justify-center shrink-0">
              <HardDrive className="w-4 h-4 text-emerald-300" />
            </div>
            <div>
              <div className="text-sm font-semibold text-white">
                Local Models Detected on Machine
              </div>
              <div className="text-[11px] text-slate-400">
                Scans running local servers (Ollama, LM Studio, Jan, llama.cpp, vLLM, KoboldCpp, GPT4All) plus installed GGUF, HuggingFace &amp; Ollama disk caches.
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="text-[11px] font-mono text-emerald-300 tabular-nums">
              {discoveredLocalModels.length} detected
              {localDiscovery && localDiscovery.runningRuntimes.length > 0
                ? ` · ${localDiscovery.runningRuntimes.length} live server${localDiscovery.runningRuntimes.length === 1 ? '' : 's'}`
                : ''}
            </span>
            <button
              type="button"
              onClick={() => void handleRescanMachine()}
              disabled={rescanningMachine}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-400/45 bg-emerald-500/15 hover:bg-emerald-500/25 text-xs font-semibold text-emerald-100 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${rescanningMachine ? 'animate-spin' : ''}`} />
              <span>{rescanningMachine ? 'Scanning...' : 'Rescan Machine'}</span>
            </button>
          </div>
        </div>

        {discoveredLocalModels.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
            {discoveredLocalModels.map((model) => {
              const isSelected =
                resolvedActiveTarget.canExecuteViaBackend &&
                model.providerId === resolvedActiveTarget.providerId &&
                model.id === resolvedActiveTarget.modelId &&
                (!model.baseUrl ||
                  model.providerId !== 'custom' ||
                  !resolvedActiveTarget.customBaseUrl ||
                  model.baseUrl === resolvedActiveTarget.customBaseUrl);
              return (
                <button
                  key={`${model.providerId}-${model.baseUrl || 'default'}-${model.id}`}
                  type="button"
                  onClick={() =>
                    onSelectBackendEngine?.(model.providerId, model.id, model.baseUrl)
                  }
                  className={`text-left rounded-lg border px-3 py-2 transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                    isSelected
                      ? 'border-cyan-300 bg-cyan-500/20 text-white'
                      : 'border-cyan-500/25 bg-[#051022]/85 text-slate-200 hover:border-cyan-400/55'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-mono font-semibold truncate">{model.id}</div>
                    <div className="text-[10px] text-slate-400 truncate mt-0.5">
                      {model.notes || model.runtimeName || model.providerName}
                    </div>
                  </div>
                  <span
                    className={`text-[10px] font-mono shrink-0 ${
                      isSelected
                        ? 'text-cyan-200'
                        : model.installedOnDisk
                          ? 'text-amber-300'
                          : 'text-emerald-300'
                    }`}
                  >
                    {isSelected ? 'Active' : model.installedOnDisk ? 'On Disk' : 'Ready'}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="rounded-lg border border-cyan-500/20 bg-[#051022]/60 px-3 py-2.5 text-xs text-slate-400">
            No running local AI servers or cached model weights detected yet. Start Ollama, LM Studio, Jan, or llama-server (or set <span className="font-mono text-slate-300">LOCAL_MODELS_DIR</span>) and click Rescan Machine.
          </div>
        )}
      </div>

      {/* Engines Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {filteredProviders.map((provider) => {
          const isActive = provider.id === activeProvider?.id;
          const safeUrl = isSafeHttpUrl(provider.launchUrl);
          return (
            <div
              key={provider.id}
              className={`rounded-xl border p-4 flex flex-col gap-2.5 transition-colors ${
                isActive
                  ? 'border-cyan-300/70 bg-[#071832]/90'
                  : 'border-cyan-500/25 bg-[#051022]/85 hover:border-cyan-400/50'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className="w-8 h-8 rounded-lg border flex items-center justify-center shrink-0"
                    style={{
                      borderColor: `${provider.accentColor}55`,
                      backgroundColor: `${provider.accentColor}18`,
                    }}
                  >
                    {provider.category === 'local' ? (
                      <Bot
                        className="w-4 h-4"
                        style={{ color: provider.accentColor }}
                      />
                    ) : (
                      <Sparkles
                        className="w-4 h-4"
                        style={{ color: provider.accentColor }}
                      />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-white truncate">
                      {provider.name}
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">
                      {provider.vendor} ·{' '}
                      {provider.category === 'local' ? 'Local' : 'Cloud'} ·{' '}
                      {provider.modelLabel}
                      {(() => {
                        const ks = getKeyStatusForProvider(provider);
                        if (!ks) return null;
                        return (
                          <>
                            {' · '}
                            <span className={ks.configured ? 'text-emerald-300' : 'text-amber-300'}>
                              {ks.configured ? `Key ready (${ks.maskedHint ?? '••••'})` : 'Key not set'}
                            </span>
                          </>
                        );
                      })()}
                    </div>
                  </div>
                </div>

                {!provider.isBuiltIn && (
                  <button
                    type="button"
                    onClick={() => onRemoveProvider(provider.id)}
                    title={`Remove ${provider.name}`}
                    className="p-1 text-slate-400 hover:text-rose-300 cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <p className="text-xs text-slate-300/90 leading-relaxed">
                {provider.description}
              </p>

              <div className="flex items-center justify-between gap-2 pt-1 mt-auto border-t border-cyan-500/15">
                {safeUrl ? (
                  <a
                    href={safeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-cyan-300 hover:text-cyan-100"
                  >
                    <span>Launch Web UI</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                ) : (
                  <span className="text-[11px] text-slate-400">
                    Built-in workspace engine
                  </span>
                )}

                <button
                  type="button"
                  onClick={() => onSelectProvider(provider.id)}
                  className={`inline-flex items-center gap-1 px-3 py-1 rounded-md border text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'border-cyan-300 bg-cyan-500/25 text-white'
                      : 'border-cyan-500/35 bg-[#040d1d] hover:border-cyan-300 text-cyan-200'
                  }`}
                >
                  {isActive && <Check className="w-3 h-3" />}
                  <span>{isActive ? 'Active Engine' : 'Shift Here'}</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <ApiKeyManagerModal
        isOpen={showKeyModal}
        onClose={() => setShowKeyModal(false)}
        onKeysUpdated={(nextKeys) => {
          setKeyStatuses(nextKeys);
          onRefreshBackendProviders?.();
        }}
      />
    </div>
  );
};
