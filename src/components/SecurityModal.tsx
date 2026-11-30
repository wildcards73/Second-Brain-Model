import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  HardDrive,
  KeyRound,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Unlock,
  X,
} from 'lucide-react';
import type {
  BrainNode,
  LifeDomain,
  SecurityAuditEvent,
  SecurityPolicy,
  SecurityStatusInfo,
} from '../types/brain';
import { flattenDomainTree } from '../utils/domainHierarchy';
import {
  apiFetch,
  deriveBrowserCryptoKeyFromPassword,
  setMemoryAuthToken,
} from '../utils/securityClient';

interface SecurityModalProps {
  isOpen: boolean;
  onClose: () => void;
  status: SecurityStatusInfo | null;
  domains: LifeDomain[];
  nodes: BrainNode[];
  onStatusUpdated: (nextStatus: SecurityStatusInfo) => Promise<void> | void;
  onToggleDomainLocalOnlyPrivacy: (domainId: string) => void;
  onLockNow: () => Promise<void>;
}

const TIMEOUT_OPTIONS = [
  { label: 'Off (Until Restart)', value: 0 },
  { label: '5 minutes', value: 5 },
  { label: '15 minutes', value: 15 },
  { label: '30 minutes', value: 30 },
  { label: '60 minutes', value: 60 },
];

export const SecurityModal: React.FC<SecurityModalProps> = ({
  isOpen,
  onClose,
  status,
  domains,
  nodes,
  onStatusUpdated,
  onToggleDomainLocalOnlyPrivacy,
  onLockNow,
}) => {
  const [activeTab, setActiveTab] = useState<'master' | 'privacy' | 'mfa-audit'>('master');

  // Setup Master Password state
  const [setupPassword, setSetupPassword] = useState('');
  const [setupConfirm, setSetupConfirm] = useState('');
  const [setupTimeout, setSetupTimeout] = useState(15);

  // Change Password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');

  // Privacy Policy state
  const [policyDraft, setPolicyDraft] = useState<SecurityPolicy>({
    localOnlyTags: ['private', 'confidential', 'local-only', 'secret'],
    localOnlyDomainIds: [],
    localOnlyNodeIds: [],
    blockAllCloudAi: false,
    redactSecretsBeforeCloud: true,
    requireMasterPasswordForBackups: true,
  });
  const [newTagInput, setNewTagInput] = useState('');

  // Audit Log state
  const [auditEvents, setAuditEvents] = useState<SecurityAuditEvent[]>([]);
  const [loadingAudit, setLoadingAudit] = useState(false);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setNotice(null);
    setErrorMsg(null);
    if (status?.policy) {
      setPolicyDraft(status.policy);
    }
  }, [isOpen, status?.policy]);

  const loadAuditEvents = useCallback(async () => {
    setLoadingAudit(true);
    try {
      const res = await apiFetch('/api/security/audit?limit=40');
      if (!res.ok) return;
      const data = (await res.json()) as { events?: SecurityAuditEvent[] };
      setAuditEvents(Array.isArray(data.events) ? data.events : []);
    } catch {
      // ignore transient error
    } finally {
      setLoadingAudit(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen && activeTab === 'mfa-audit') {
      void loadAuditEvents();
    }
  }, [isOpen, activeTab, loadAuditEvents]);

  if (!isOpen) return null;

  const handleSetupPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNotice(null);

    if (setupPassword.length < 8) {
      setErrorMsg('Master Password must be at least 8 characters long.');
      return;
    }
    if (setupPassword !== setupConfirm) {
      setErrorMsg('Password confirmation does not match.');
      return;
    }

    setBusy(true);
    try {
      const res = await apiFetch('/api/security/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          password: setupPassword,
          idleTimeoutMinutes: setupTimeout,
        }),
      });
      const data = (await res.json()) as {
        token?: string;
        status?: SecurityStatusInfo;
        error?: string;
      };
      if (!res.ok || !data.status) {
        setErrorMsg(data.error || 'Failed to enable Master Password protection.');
        return;
      }
      if (data.token) {
        setMemoryAuthToken(data.token);
      }
      await deriveBrowserCryptoKeyFromPassword(setupPassword);
      setSetupPassword('');
      setSetupConfirm('');
      await onStatusUpdated(data.status);
      setNotice(
        'Master Password enabled. Workspace snapshots and chat history are now encrypted at rest with AES-256-GCM.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to configure Master Password.');
    } finally {
      setBusy(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNotice(null);
    if (newPassword.length < 8) {
      setErrorMsg('New Master Password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setErrorMsg('New password confirmation does not match.');
      return;
    }

    setBusy(true);
    try {
      const res = await apiFetch('/api/security/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword,
          newPassword,
        }),
      });
      const data = (await res.json()) as { status?: SecurityStatusInfo; error?: string };
      if (!res.ok || !data.status) {
        setErrorMsg(data.error || 'Failed to update Master Password.');
        return;
      }
      await deriveBrowserCryptoKeyFromPassword(newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      await onStatusUpdated(data.status);
      setNotice('Master Password updated and data encryption key re-wrapped cleanly.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to change Master Password.');
    } finally {
      setBusy(false);
    }
  };

  const handleTimeoutChange = async (minutes: number) => {
    setErrorMsg(null);
    setBusy(true);
    try {
      const res = await apiFetch('/api/security/timeout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idleTimeoutMinutes: minutes }),
      });
      const data = (await res.json()) as { status?: SecurityStatusInfo; error?: string };
      if (!res.ok || !data.status) {
        setErrorMsg(data.error || 'Unable to update idle auto-lock timeout.');
        return;
      }
      await onStatusUpdated(data.status);
      setNotice(
        minutes === 0
          ? 'Idle auto-lock disabled; session stays unlocked until manual lock or restart.'
          : `Idle auto-lock set to ${minutes} minutes.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update timeout.');
    } finally {
      setBusy(false);
    }
  };

  const persistPolicy = async (nextPolicy: SecurityPolicy, successMessage?: string) => {
    setPolicyDraft(nextPolicy);
    setErrorMsg(null);
    setBusy(true);
    try {
      const res = await apiFetch('/api/security/policy', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nextPolicy),
      });
      const data = (await res.json()) as {
        policy?: SecurityPolicy;
        status?: SecurityStatusInfo;
        error?: string;
      };
      if (!res.ok || !data.status) {
        setErrorMsg(data.error || 'Failed to save privacy lock policy.');
        return;
      }
      setPolicyDraft(data.status.policy);
      await onStatusUpdated(data.status);
      if (successMessage) setNotice(successMessage);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save privacy policy.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddPrivacyTag = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newTagInput
      .trim()
      .toLowerCase()
      .replace(/^#+/, '')
      .replace(/\s+/g, '-');
    if (!cleaned) return;
    if (policyDraft.localOnlyTags.includes(cleaned)) {
      setNewTagInput('');
      return;
    }
    const nextPolicy = {
      ...policyDraft,
      localOnlyTags: [...policyDraft.localOnlyTags, cleaned],
    };
    setNewTagInput('');
    void persistPolicy(nextPolicy, `Added #${cleaned} as a Local-Only privacy trigger tag.`);
  };

  const handleRemovePrivacyTag = (tag: string) => {
    if (policyDraft.localOnlyTags.length <= 1) {
      setErrorMsg('Keep at least one Local-Only privacy tag rule.');
      return;
    }
    const nextPolicy = {
      ...policyDraft,
      localOnlyTags: policyDraft.localOnlyTags.filter((t) => t !== tag),
    };
    void persistPolicy(nextPolicy, `Removed #${tag} from Local-Only privacy tag rules.`);
  };

  const lockedNodesCount = nodes.filter((n) => n.privateLocalOnly).length;
  const lockedDomainsCount = domains.filter((d) => d.privateLocalOnly).length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
      <div className="w-full max-w-2xl rounded-xl border border-cyan-400/45 bg-[#040d1d] shadow-[0_24px_64px_rgba(0,0,0,0.9)] max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-cyan-500/25 bg-[#051022]">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-cyan-300 shrink-0" />
            <div>
              <h2
                className="text-sm font-bold tracking-[0.1em] uppercase text-white"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Security, Encryption &amp; Privacy Locks
              </h2>
              <p className="text-[11px] text-slate-400">
                Local Master Password · AES-256-GCM Storage · Local-Only AI Enforcement · MFA Ready
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close security modal"
            className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-cyan-500/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-5 pt-3 border-b border-cyan-500/20 bg-[#040c1a] flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('master')}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
              activeTab === 'master'
                ? 'border-cyan-300 text-white'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            Master Password &amp; Encryption
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('privacy')}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
              activeTab === 'privacy'
                ? 'border-cyan-300 text-white'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            Local-Only AI Locks
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('mfa-audit')}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
              activeTab === 'mfa-audit'
                ? 'border-cyan-300 text-white'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            MFA Readiness &amp; Audit Log
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {notice && (
            <div className="rounded-lg border border-emerald-400/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}
          {errorMsg && (
            <div className="rounded-lg border border-rose-500/45 bg-rose-500/10 px-3 py-2 text-xs text-rose-200 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* TAB 1: MASTER PASSWORD & ENCRYPTION */}
          {activeTab === 'master' && (
            <div className="space-y-4">
              {/* Status Overview Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="rounded-lg border border-cyan-500/25 bg-[#051022] p-3">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">
                    Vault Gate
                  </div>
                  <div className="text-xs font-semibold text-white mt-1">
                    {status?.configured ? 'Master Password Active' : 'Not Configured'}
                  </div>
                </div>
                <div className="rounded-lg border border-cyan-500/25 bg-[#051022] p-3">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">
                    At-Rest Cipher
                  </div>
                  <div className="text-xs font-semibold text-emerald-300 mt-1 font-mono">
                    {status?.encryptedAtRest ? 'AES-256-GCM Active' : 'Pending Password Setup'}
                  </div>
                </div>
                <div className="rounded-lg border border-cyan-500/25 bg-[#051022] p-3">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">
                    Idle Auto-Lock
                  </div>
                  <div className="text-xs font-semibold text-cyan-200 mt-1 tabular-nums">
                    {status?.idleTimeoutMinutes
                      ? `${status.idleTimeoutMinutes} min timeout`
                      : 'Manual / Restart Only'}
                  </div>
                </div>
              </div>

              {!status?.configured ? (
                <form
                  onSubmit={(e) => void handleSetupPassword(e)}
                  className="rounded-lg border border-cyan-500/30 bg-[#051022] p-4 space-y-3"
                >
                  <div className="flex items-center gap-2 text-xs font-semibold text-white">
                    <KeyRound className="w-4 h-4 text-cyan-300" />
                    <span>Set Up Local Master Password</span>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    Protects your brain graph, chat history, vault API routes, and browser storage
                    with an <code>AES-256-GCM</code> key wrapped via <code>scrypt</code>. Plaintext
                    snapshots are removed from <code>localStorage</code> once enabled.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-cyan-300 mb-1">
                        Master Password (min 8 chars)
                      </label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        autoComplete="new-password"
                        value={setupPassword}
                        onChange={(e) => setSetupPassword(e.target.value)}
                        placeholder="Create strong passphrase..."
                        className="w-full rounded-lg border border-cyan-500/30 bg-[#030916] px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-300"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-cyan-300 mb-1">
                        Confirm Password
                      </label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        autoComplete="new-password"
                        value={setupConfirm}
                        onChange={(e) => setSetupConfirm(e.target.value)}
                        placeholder="Repeat passphrase..."
                        className="w-full rounded-lg border border-cyan-500/30 bg-[#030916] px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-300"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <label className="inline-flex items-center gap-2 text-xs text-slate-300">
                      <Clock className="w-3.5 h-3.5 text-cyan-300" />
                      <span>Auto-Lock Timeout:</span>
                      <select
                        value={setupTimeout}
                        onChange={(e) => setSetupTimeout(Number(e.target.value))}
                        className="rounded border border-cyan-500/30 bg-[#030916] px-2 py-1 text-xs text-white"
                      >
                        {TIMEOUT_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="submit"
                      disabled={busy}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#031020] font-semibold text-xs cursor-pointer disabled:opacity-50"
                    >
                      {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Lock className="w-3.5 h-3.5" />}
                      <span>Enable Encryption &amp; Lock</span>
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  {/* Session Controls */}
                  <div className="rounded-lg border border-cyan-500/25 bg-[#051022] p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 text-xs text-slate-200">
                      <Clock className="w-4 h-4 text-cyan-300 shrink-0" />
                      <span>Idle Auto-Lock:</span>
                      <select
                        value={status.idleTimeoutMinutes}
                        disabled={busy}
                        onChange={(e) => void handleTimeoutChange(Number(e.target.value))}
                        className="rounded border border-cyan-500/30 bg-[#030916] px-2.5 py-1 text-xs text-white"
                      >
                        {TIMEOUT_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void onLockNow()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-400/50 bg-amber-500/15 hover:bg-amber-500/25 text-xs font-semibold text-amber-100 cursor-pointer"
                    >
                      <Lock className="w-3.5 h-3.5" />
                      <span>Lock Vault Now</span>
                    </button>
                  </div>

                  {/* Change Password */}
                  {status.envOverrideActive ? (
                    <div className="rounded-lg border border-cyan-500/25 bg-[#051022] p-4 text-xs text-slate-300">
                      Master Password is controlled by{' '}
                      <code>SECOND_BRAIN_MASTER_PASSWORD</code> in your <code>.env</code> file. Update
                      that environment variable and restart the server to rotate it.
                    </div>
                  ) : (
                    <form
                      onSubmit={(e) => void handleChangePassword(e)}
                      className="rounded-lg border border-cyan-500/25 bg-[#051022] p-4 space-y-3"
                    >
                      <div className="text-xs font-semibold text-white">
                        Change Master Password (Re-wraps AES-256-GCM Key)
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <input
                          type="password"
                          required
                          autoComplete="current-password"
                          value={currentPassword}
                          onChange={(e) => setCurrentPassword(e.target.value)}
                          placeholder="Current password"
                          className="rounded-lg border border-cyan-500/30 bg-[#030916] px-3 py-2 text-xs text-white"
                        />
                        <input
                          type="password"
                          required
                          minLength={8}
                          autoComplete="new-password"
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          placeholder="New password (8+ chars)"
                          className="rounded-lg border border-cyan-500/30 bg-[#030916] px-3 py-2 text-xs text-white"
                        />
                        <input
                          type="password"
                          required
                          minLength={8}
                          autoComplete="new-password"
                          value={confirmNewPassword}
                          onChange={(e) => setConfirmNewPassword(e.target.value)}
                          placeholder="Confirm new password"
                          className="rounded-lg border border-cyan-500/30 bg-[#030916] px-3 py-2 text-xs text-white"
                        />
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={busy}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-cyan-400/50 bg-cyan-500/20 hover:bg-cyan-500/35 text-xs font-semibold text-white cursor-pointer"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                          <span>Rotate Master Password</span>
                        </button>
                      </div>
                    </form>
                  )}
                </>
              )}
            </div>
          )}

          {/* TAB 2: LOCAL-ONLY AI PRIVACY LOCKS */}
          {activeTab === 'privacy' && (
            <div className="space-y-4">
              <div className="rounded-lg border border-cyan-500/25 bg-[#051022] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-white">
                    <HardDrive className="w-4 h-4 text-emerald-300" />
                    <span>Cloud vs. Local AI Boundary Controls</span>
                  </div>
                  <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                    {lockedDomainsCount} domain(s) · {lockedNodesCount} note(s) locked
                  </span>
                </div>

                <label className="flex items-start gap-2.5 p-2.5 rounded-lg border border-cyan-500/20 bg-[#030916] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={policyDraft.blockAllCloudAi}
                    disabled={busy}
                    onChange={(e) =>
                      void persistPolicy(
                        { ...policyDraft, blockAllCloudAi: e.target.checked },
                        e.target.checked
                          ? 'Strict Local-Only AI enabled: all cloud AI calls are now blocked server-side.'
                          : 'Strict Local-Only AI disabled: unlocked notes may use cloud providers.'
                      )
                    }
                    className="mt-0.5 accent-emerald-400"
                  />
                  <div>
                    <div className="text-xs font-semibold text-white">
                      Strict Local-Only AI Mode (Block All Cloud AI)
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      Blocks Gemini, OpenAI, and Anthropic across every endpoint. Only local models
                      (Ollama, LM Studio, Jan, llama.cpp) are allowed to execute.
                    </div>
                  </div>
                </label>

                <label className="flex items-start gap-2.5 p-2.5 rounded-lg border border-cyan-500/20 bg-[#030916] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={policyDraft.redactSecretsBeforeCloud}
                    disabled={busy}
                    onChange={(e) =>
                      void persistPolicy(
                        { ...policyDraft, redactSecretsBeforeCloud: e.target.checked },
                        'Updated secret redaction setting for outbound cloud AI requests.'
                      )
                    }
                    className="mt-0.5 accent-cyan-400"
                  />
                  <div>
                    <div className="text-xs font-semibold text-white">
                      Redact API Keys &amp; Tokens Before Cloud AI
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      Automatically scrubs private keys, API tokens, Bearer secrets, and SSN patterns
                      before sending unlocked notes to cloud providers.
                    </div>
                  </div>
                </label>
              </div>

              {/* Privacy Trigger Tags */}
              <div className="rounded-lg border border-cyan-500/25 bg-[#051022] p-4 space-y-2.5">
                <div className="text-xs font-semibold text-white">
                  Local-Only Privacy Tags
                </div>
                <p className="text-[11px] text-slate-400">
                  Any note or vault file containing one of these tags is strictly restricted to Local AI.
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {policyDraft.localOnlyTags.map((tag) => (
                    <span
                      key={tag}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-emerald-400/40 bg-emerald-500/10 text-[11px] font-mono text-emerald-200"
                    >
                      <span>#{tag}</span>
                      <button
                        type="button"
                        onClick={() => handleRemovePrivacyTag(tag)}
                        className="text-emerald-300/75 hover:text-white cursor-pointer"
                        aria-label={`Remove privacy tag ${tag}`}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
                <form onSubmit={handleAddPrivacyTag} className="flex gap-2 pt-1">
                  <input
                    type="text"
                    value={newTagInput}
                    onChange={(e) => setNewTagInput(e.target.value)}
                    placeholder="Add tag (e.g. medical, tax, journal)..."
                    className="flex-1 rounded border border-cyan-500/30 bg-[#030916] px-2.5 py-1.5 text-xs font-mono text-white"
                  />
                  <button
                    type="submit"
                    disabled={!newTagInput.trim() || busy}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded border border-cyan-400/45 bg-cyan-500/15 hover:bg-cyan-500/25 text-xs font-medium text-cyan-100 cursor-pointer disabled:opacity-45"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Tag</span>
                  </button>
                </form>
              </div>

              {/* Per-Domain Local-Only Privacy Locks */}
              <div className="rounded-lg border border-cyan-500/25 bg-[#051022] p-4 space-y-2.5">
                <div className="text-xs font-semibold text-white">
                  Domain Local-Only Privacy Locks
                </div>
                {domains.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    No Life Domains created yet. Any domains you add can be locked to Local AI here.
                  </p>
                ) : (
                  <ul className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                    {flattenDomainTree(domains).map(({ domain, depth }) => {
                      const isLocked = Boolean(domain.privateLocalOnly);
                      return (
                        <li
                          key={domain.id}
                          style={depth > 0 ? { marginLeft: `${depth * 14}px` } : undefined}
                          className="flex items-center justify-between gap-2 rounded border border-cyan-500/20 bg-[#030916] px-3 py-2 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: domain.color }}
                            />
                            <span className="text-white truncate">{domain.name}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => onToggleDomainLocalOnlyPrivacy(domain.id)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border text-[11px] font-medium cursor-pointer shrink-0 ${
                              isLocked
                                ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200'
                                : 'border-slate-700 bg-[#051022] text-slate-300 hover:border-cyan-500/40'
                            }`}
                          >
                            {isLocked ? (
                              <>
                                <Lock className="w-3 h-3" />
                                <span>Local AI Only</span>
                              </>
                            ) : (
                              <>
                                <Unlock className="w-3 h-3" />
                                <span>Allow Cloud</span>
                              </>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: MFA READINESS & AUDIT LOG */}
          {activeTab === 'mfa-audit' && (
            <div className="space-y-4">
              <div className="rounded-lg border border-cyan-500/25 bg-[#051022] p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-white">
                    <Smartphone className="w-4 h-4 text-cyan-300" />
                    <span>Multi-Factor Authentication (MFA) Architecture</span>
                  </div>
                  <span className="text-[11px] font-mono text-cyan-300">
                    {status?.mfa.enabled ? `${status.mfa.method.toUpperCase()} Enrolled` : 'Ready for Future Setup'}
                  </span>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">
                  Currently using single-factor Master Password authentication. Your security metadata
                  and session flow already include MFA enrollment hooks for future{' '}
                  <strong>TOTP Authenticator App</strong> and <strong>WebAuthn Passkey</strong>{' '}
                  verification without breaking existing encrypted vaults.
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1 text-[11px] font-mono">
                  <div className="rounded border border-cyan-500/20 bg-[#030916] px-2.5 py-1.5 text-slate-300">
                    Supported: {(status?.mfa.supportedFutureMethods ?? ['totp', 'webauthn']).join(', ').toUpperCase()}
                  </div>
                  <div className="rounded border border-cyan-500/20 bg-[#030916] px-2.5 py-1.5 text-slate-300">
                    TOTP Enrolled: {status?.mfa.totpEnrolled ? 'Yes' : 'No'}
                  </div>
                  <div className="rounded border border-cyan-500/20 bg-[#030916] px-2.5 py-1.5 text-slate-300 tabular-nums">
                    Recovery Codes: {status?.mfa.recoveryCodesRemaining ?? 0}
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-cyan-500/25 bg-[#051022] p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-white">
                    <ShieldAlert className="w-4 h-4 text-cyan-300" />
                    <span>Local Security Audit Log</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadAuditEvents()}
                    disabled={loadingAudit}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-cyan-500/35 bg-[#030916] hover:border-cyan-300 text-[11px] text-cyan-200 cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${loadingAudit ? 'animate-spin' : ''}`} />
                    <span>Refresh</span>
                  </button>
                </div>

                {auditEvents.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    No security events recorded yet. Events are logged locally whenever you set or
                    unlock your Master Password, update privacy locks, or block a cloud AI call.
                  </p>
                ) : (
                  <div className="max-h-60 overflow-y-auto border border-cyan-500/20 rounded bg-[#030916] divide-y divide-cyan-500/15">
                    {auditEvents.map((ev) => (
                      <div key={ev.id} className="px-3 py-2 text-xs space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-white">{ev.summary}</span>
                          <span
                            className={`text-[10px] font-mono tabular-nums shrink-0 ${
                              ev.severity === 'critical'
                                ? 'text-rose-300'
                                : ev.severity === 'warn'
                                  ? 'text-amber-300'
                                  : 'text-slate-400'
                            }`}
                          >
                            {new Date(ev.created_at).toLocaleString()}
                          </span>
                        </div>
                        {ev.details && (
                          <div className="text-[11px] font-mono text-slate-400 break-words">
                            {ev.details}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
