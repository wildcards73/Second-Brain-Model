import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../utils/securityClient';

export type ManagedKeyProviderId = 'gemini' | 'openai' | 'anthropic' | 'hermes';

export interface ProviderKeyStatusItem {
  providerId: ManagedKeyProviderId;
  envVar: string;
  configured: boolean;
  maskedHint: string | null;
}

export type ProviderKeyStatusMap = Record<ManagedKeyProviderId, ProviderKeyStatusItem>;

interface ApiKeyManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onKeysUpdated?: (keys: ProviderKeyStatusMap) => void;
}

const PROVIDER_FIELDS: Array<{
  id: ManagedKeyProviderId;
  label: string;
  envVar: string;
  placeholder: string;
  helpText: string;
}> = [
  {
    id: 'gemini',
    label: 'Google Gemini',
    envVar: 'GEMINI_API_KEY',
    placeholder: 'AIza...',
    helpText: 'Powers Gemini synthesis, Knowledge Map node connections, and cloud chat.',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    envVar: 'OPENAI_API_KEY',
    placeholder: 'sk-...',
    helpText: 'Enables GPT-4o mini and GPT-4.1 mini inside Ask & Chat and Settings > AI Providers.',
  },
  {
    id: 'anthropic',
    label: 'Anthropic Claude',
    envVar: 'ANTHROPIC_API_KEY',
    placeholder: 'sk-ant-...',
    helpText: 'Enables Claude Sonnet and Claude Haiku models on your local backend.',
  },
  {
    id: 'hermes',
    label: 'Hermes Agent (local gateway)',
    envVar: 'HERMES_API_KEY',
    placeholder: 'Your Hermes API_SERVER_KEY',
    helpText: 'Authentication for the local Hermes gateway only. This is not a cloud API key.',
  },
];

const EMPTY_INPUTS: Record<ManagedKeyProviderId, string> = {
  gemini: '',
  openai: '',
  anthropic: '',
  hermes: '',
};

const EMPTY_FLAGS: Record<ManagedKeyProviderId, boolean> = {
  gemini: false,
  openai: false,
  anthropic: false,
  hermes: false,
};

export const ApiKeyManagerModal: React.FC<ApiKeyManagerModalProps> = ({
  isOpen,
  onClose,
  onKeysUpdated,
}) => {
  const [statuses, setStatuses] = useState<ProviderKeyStatusMap | null>(null);
  const [inputs, setInputs] = useState<Record<ManagedKeyProviderId, string>>(EMPTY_INPUTS);
  const [revealed, setRevealed] = useState<Record<ManagedKeyProviderId, boolean>>(EMPTY_FLAGS);
  const [markedClear, setMarkedClear] = useState<Record<ManagedKeyProviderId, boolean>>(EMPTY_FLAGS);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [savedMessage, setSavedMessage] = useState('');

  useEffect(() => {
    if (!isOpen) {
      setInputs(EMPTY_INPUTS);
      setRevealed(EMPTY_FLAGS);
      setMarkedClear(EMPTY_FLAGS);
      setError('');
      setSavedMessage('');
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError('');
    setSavedMessage('');

    apiFetch('/api/providers/keys')
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Failed to read key status.');
        }
        if (!cancelled) {
          setStatuses(data.keys as ProviderKeyStatusMap);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to reach local backend.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const hasPendingChanges =
    Object.values(inputs).some((v) => v.trim().length > 0) ||
    Object.values(markedClear).some(Boolean);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasPendingChanges || saving) return;

    setSaving(true);
    setError('');
    setSavedMessage('');

    try {
      const payload: {
        gemini?: string;
        openai?: string;
        anthropic?: string;
        hermes?: string;
        clear: Record<ManagedKeyProviderId, boolean>;
      } = {
        clear: { ...markedClear },
      };

      (['gemini', 'openai', 'anthropic', 'hermes'] as const).forEach((pid) => {
        const trimmed = inputs[pid].trim();
        if (!markedClear[pid] && trimmed.length > 0) {
          payload[pid] = trimmed;
        }
      });

      const res = await apiFetch('/api/providers/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to save API keys.');
      }

      const nextStatuses = data.keys as ProviderKeyStatusMap;
      setStatuses(nextStatuses);
      setInputs(EMPTY_INPUTS);
      setRevealed(EMPTY_FLAGS);
      setMarkedClear(EMPTY_FLAGS);
      setSavedMessage('Saved securely to local backend environment.');
      onKeysUpdated?.(nextStatuses);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save API keys.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="api-key-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl hud-panel hud-panel-glow p-5 max-h-[90vh] overflow-y-auto space-y-4">
        <div className="flex items-start justify-between gap-3 border-b border-cyan-500/20 pb-3">
          <div className="flex items-start gap-2.5">
            <KeyRound className="w-5 h-5 text-cyan-300 mt-0.5 shrink-0" />
            <div>
              <h3 id="api-key-modal-title" className="text-base font-semibold text-white">
                Manage Provider API Keys
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Configure credentials for Gemini, OpenAI, and Anthropic directly on your local backend.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close API key manager"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-cyan-500/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-start gap-2.5 rounded-lg border border-cyan-500/20 bg-[#051022] px-3.5 py-2.5 text-xs text-slate-300">
          <Lock className="w-4 h-4 text-cyan-300 mt-0.5 shrink-0" />
          <p className="leading-relaxed">
            Keys are written strictly to your local backend <code className="font-mono text-cyan-200">.env</code> file
            with restricted permissions and applied immediately without restarting. They are never stored in browser
            storage, returned in API responses, or exported in ZIP backups.
          </p>
        </div>

        {loading && (
          <div className="flex items-center gap-2 py-4 text-xs text-cyan-200">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Checking configured provider status...</span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-200"
          >
            {error}
          </div>
        )}

        {savedMessage && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-950/35 px-3.5 py-2.5 text-xs text-emerald-200"
          >
            <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
            <span>{savedMessage}</span>
          </div>
        )}

        <form onSubmit={(e) => void handleSave(e)} className="space-y-3.5" autoComplete="off">
          {PROVIDER_FIELDS.map((field) => {
            const status = statuses?.[field.id];
            const isClearing = markedClear[field.id];
            const isRevealed = revealed[field.id];

            return (
              <div
                key={field.id}
                className="rounded-lg border border-cyan-500/20 bg-[#051022]/85 p-3.5 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor={`api-key-input-${field.id}`}
                    className="text-xs font-semibold text-white"
                  >
                    {field.label}
                  </label>

                  <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums">
                    <span className="text-slate-400">{field.envVar}</span>
                    <span aria-hidden="true" className="text-slate-600">·</span>
                    {isClearing ? (
                      <span className="text-amber-300">Will clear on save</span>
                    ) : status?.configured ? (
                      <span className="text-emerald-300">
                        Configured {status.maskedHint ? `(${status.maskedHint})` : ''}
                      </span>
                    ) : (
                      <span className="text-slate-400">Not configured</span>
                    )}
                  </div>
                </div>

                <p className="text-[11px] text-slate-400">{field.helpText}</p>

                <div className="flex items-center gap-2">
                  <div className="relative flex-1 min-w-0">
                    <input
                      id={`api-key-input-${field.id}`}
                      type={isRevealed ? 'text' : 'password'}
                      value={inputs[field.id]}
                      disabled={isClearing || saving}
                      autoComplete="new-password"
                      spellCheck={false}
                      onChange={(e) => {
                        const val = e.target.value;
                        setInputs((prev) => ({ ...prev, [field.id]: val }));
                        setSavedMessage('');
                      }}
                      placeholder={
                        isClearing
                          ? 'Marked for removal on Save'
                          : status?.configured
                            ? 'Leave blank to keep existing key, or paste new key'
                            : `Paste ${field.label} key (${field.placeholder})`
                      }
                      className="w-full rounded-lg border border-cyan-500/30 bg-[#040d1d] pl-3 pr-9 py-2 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-300 disabled:opacity-50"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setRevealed((prev) => ({ ...prev, [field.id]: !prev[field.id] }))
                      }
                      aria-label={isRevealed ? `Hide ${field.label} key` : `Show ${field.label} key`}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-cyan-200 cursor-pointer"
                    >
                      {isRevealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>

                  {status?.configured && (
                    <button
                      type="button"
                      onClick={() => {
                        setMarkedClear((prev) => ({ ...prev, [field.id]: !prev[field.id] }));
                        setInputs((prev) => ({ ...prev, [field.id]: '' }));
                        setSavedMessage('');
                      }}
                      className={`inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        isClearing
                          ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                          : 'border-cyan-500/25 bg-[#040d1d] text-slate-300 hover:border-rose-400/50 hover:text-rose-200'
                      }`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{isClearing ? 'Undo Clear' : 'Clear'}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-cyan-500/20">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-700 text-xs text-slate-300 hover:text-white cursor-pointer whitespace-nowrap shrink-0"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={!hasPendingChanges || saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-cyan-300/60 bg-cyan-500/25 hover:bg-cyan-500/40 text-xs font-semibold text-white disabled:opacity-45 cursor-pointer whitespace-nowrap shrink-0"
            >
              {saving ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Saving Keys...</span>
                </>
              ) : (
                <>
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Save API Keys</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
