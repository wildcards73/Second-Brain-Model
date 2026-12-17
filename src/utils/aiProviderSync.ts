import type {
  AiProvider,
  BackendProviderId,
  ProviderStatusItem,
} from '../types/brain';

export interface SelectedBackendTarget {
  providerId: BackendProviderId;
  modelId: string;
  customBaseUrl?: string;
  displayName: string;
  canExecuteViaBackend: boolean;
  reasonIfUnsupported?: string;
}

const DEFAULT_MODEL_BY_BACKEND: Record<BackendProviderId, string> = {
  ollama: 'qwen3:4b',
  gemini: 'gemini-4-hydrogen',
  openai: 'gpt-4o-mini',
  anthropic: 'claude-sonnet-4-20250514',
  custom: 'local-model',
  hermes: 'hermes-agent',
};

const WEB_ONLY_HOSTS = [
  'copilot.microsoft.com',
  'www.perplexity.ai',
  'perplexity.ai',
  'grok.com',
  'chat.mistral.ai',
  'poe.com',
];

function isWebOnlyAssistant(provider: AiProvider): boolean {
  const idLower = provider.id.toLowerCase();
  const nameLower = provider.name.toLowerCase();
  if (idLower === 'microsoft-copilot' || nameLower.includes('copilot')) {
    return true;
  }
  if (!provider.launchUrl) return false;
  try {
    const parsed = new URL(provider.launchUrl);
    const host = parsed.hostname.toLowerCase();
    if (WEB_ONLY_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) {
      return true;
    }
  } catch {
    // Ignore malformed URLs
  }
  return false;
}

export function resolveBackendIdFromRouterProvider(
  provider?: AiProvider | null
): BackendProviderId | null {
  if (!provider) return null;
  if (isWebOnlyAssistant(provider)) return null;

  const idLower = provider.id.toLowerCase();
  const vendorLower = provider.vendor.toLowerCase();
  const nameLower = provider.name.toLowerCase();
  const urlLower = (provider.launchUrl || '').toLowerCase();

  if (idLower === 'hermes') return 'hermes';

  if (
    idLower === 'local-agents' ||
    idLower === 'ollama' ||
    nameLower.includes('ollama') ||
    urlLower.includes('11434')
  ) {
    return 'ollama';
  }
  if (idLower === 'gemini' || vendorLower.includes('google') || nameLower.includes('gemini')) {
    return 'gemini';
  }
  if (
    idLower === 'chatgpt' ||
    idLower === 'openai' ||
    vendorLower.includes('openai') ||
    nameLower.includes('chatgpt')
  ) {
    return 'openai';
  }
  if (
    idLower === 'claude' ||
    idLower === 'anthropic' ||
    vendorLower.includes('anthropic') ||
    nameLower.includes('claude')
  ) {
    return 'anthropic';
  }
  if (
    idLower === 'custom' ||
    provider.category === 'local' ||
    urlLower.includes('/v1') ||
    urlLower.includes('127.0.0.1') ||
    urlLower.includes('localhost') ||
    vendorLower.includes('custom') ||
    vendorLower.includes('lmstudio') ||
    vendorLower.includes('openrouter') ||
    vendorLower.includes('deepseek')
  ) {
    return 'custom';
  }

  return null;
}

export function resolveRouterProviderToBackend(
  provider?: AiProvider | null,
  backendStatuses: ProviderStatusItem[] = [],
  preferredModels: Partial<Record<BackendProviderId, string>> = {},
  customBaseUrl?: string
): SelectedBackendTarget {
  if (!provider) {
    const fallbackModel =
      preferredModels.ollama ||
      backendStatuses.find((s) => s.id === 'ollama')?.models[0]?.id ||
      DEFAULT_MODEL_BY_BACKEND.ollama;
    return {
      providerId: 'ollama',
      modelId: fallbackModel,
      displayName: `Ollama · ${fallbackModel}`,
      canExecuteViaBackend: true,
    };
  }

  const backendId = resolveBackendIdFromRouterProvider(provider);
  if (!backendId) {
    return {
      providerId: 'custom',
      modelId: provider.modelLabel,
      displayName: provider.name,
      canExecuteViaBackend: false,
      reasonIfUnsupported: `${provider.name} is a web-only assistant without an automated local API adapter. Use "Copy Grounded Prompt" + "Open ${provider.name}" in Settings > AI Providers, or switch to Ollama, Gemini, ChatGPT (OpenAI), Claude (Anthropic), or a Custom OpenAI-compatible endpoint.`,
    };
  }

  const statusEntry = backendStatuses.find((s) => s.id === backendId);
  const resolvedModel =
    preferredModels[backendId] ||
    statusEntry?.models[0]?.id ||
    DEFAULT_MODEL_BY_BACKEND[backendId];

  const resolvedCustomUrl =
    backendId === 'custom'
      ? customBaseUrl ||
        statusEntry?.baseUrl ||
        (provider.launchUrl && !provider.launchUrl.includes('11434')
          ? provider.launchUrl
          : undefined)
      : undefined;

  return {
    providerId: backendId,
    modelId: resolvedModel,
    customBaseUrl: resolvedCustomUrl,
    displayName: `${statusEntry?.name || provider.name} · ${resolvedModel}`,
    canExecuteViaBackend: true,
  };
}

export function mapBackendToRouterProviderId(
  backendId: BackendProviderId,
  routerProviders: AiProvider[]
): string | null {
  const candidates: Record<BackendProviderId, string[]> = {
    ollama: ['local-agents', 'ollama'],
    gemini: ['gemini'],
    openai: ['chatgpt', 'openai'],
    anthropic: ['claude', 'anthropic'],
    custom: ['custom'],
    hermes: ['hermes'],
  };

  for (const candidateId of candidates[backendId]) {
    const found = routerProviders.find((p) => p.id.toLowerCase() === candidateId);
    if (found) return found.id;
  }

  const byVendor = routerProviders.find(
    (p) => resolveBackendIdFromRouterProvider(p) === backendId
  );
  return byVendor?.id ?? null;
}
