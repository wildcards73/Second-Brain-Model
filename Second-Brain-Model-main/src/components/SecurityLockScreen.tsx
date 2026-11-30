import React, { useEffect, useState } from 'react';
import { AlertTriangle, Eye, EyeOff, KeyRound, Loader2, Lock, ShieldCheck } from 'lucide-react';
import type { SecurityStatusInfo } from '../types/brain';
import {
  apiFetch,
  deriveBrowserCryptoKeyFromPassword,
  setMemoryAuthToken,
} from '../utils/securityClient';

interface SecurityLockScreenProps {
  status: SecurityStatusInfo;
  lockReason?: 'manual' | 'idle-timeout' | 'startup' | null;
  onUnlocked: (payload: { token?: string; status: SecurityStatusInfo }) => Promise<void> | void;
}

export const SecurityLockScreen: React.FC<SecurityLockScreenProps> = ({
  status,
  lockReason,
  onUnlocked,
}) => {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [cooldownSec, setCooldownSec] = useState<number>(status.lockoutRemainingSeconds || 0);

  useEffect(() => {
    setCooldownSec(status.lockoutRemainingSeconds || 0);
  }, [status.lockoutRemainingSeconds]);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSec((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSec]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password || submitting || cooldownSec > 0) return;

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/security/unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = (await res.json()) as {
        unlocked?: boolean;
        token?: string;
        status?: SecurityStatusInfo;
        error?: string;
        retryAfterSec?: number;
      };

      if (!res.ok || !data.unlocked || !data.status) {
        if (typeof data.retryAfterSec === 'number' && data.retryAfterSec > 0) {
          setCooldownSec(data.retryAfterSec);
        }
        setErrorMsg(data.error || 'Incorrect Master Password.');
        return;
      }

      if (data.token) {
        setMemoryAuthToken(data.token);
      }
      await deriveBrowserCryptoKeyFromPassword(password);
      setPassword('');
      await onUnlocked({ token: data.token, status: data.status });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to reach Second Brain OS security service.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#030812] text-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-xl border border-cyan-500/35 bg-[#051022] shadow-[0_24px_64px_rgba(0,0,0,0.85)] p-6 space-y-5">
        <div className="flex items-start gap-3 border-b border-cyan-500/20 pb-4">
          <div className="w-10 h-10 rounded-lg border border-cyan-400/45 bg-cyan-500/10 flex items-center justify-center shrink-0">
            <Lock className="w-5 h-5 text-cyan-300" />
          </div>
          <div className="min-w-0">
            <h1
              className="text-base font-bold tracking-[0.12em] text-white uppercase"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Second Brain OS Locked
            </h1>
            <p className="text-xs text-slate-300 mt-1 leading-relaxed">
              {lockReason === 'idle-timeout'
                ? 'Session locked automatically after idle timeout. Encryption keys were cleared from memory.'
                : lockReason === 'manual'
                  ? 'Vault locked. Enter your Master Password to unwrap the local AES-256-GCM key.'
                  : 'Local workspaces and conversation history are encrypted. Enter your Master Password to unlock.'}
            </p>
          </div>
        </div>

        <form onSubmit={(e) => void handleUnlock(e)} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="sb-master-password-unlock"
              className="block text-[11px] font-medium uppercase tracking-wider text-cyan-300"
            >
              Master Password
            </label>
            <div className="relative flex items-center">
              <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
              <input
                id="sb-master-password-unlock"
                type={showPassword ? 'text' : 'password'}
                autoFocus
                autoComplete="current-password"
                value={password}
                disabled={submitting || cooldownSec > 0}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter Master Password..."
                className="w-full rounded-lg border border-cyan-500/35 bg-[#030916] pl-9 pr-10 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-300 disabled:opacity-50"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 p-1 text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="rounded-lg border border-rose-500/45 bg-rose-500/10 px-3 py-2 text-xs text-rose-200 flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {cooldownSec > 0 && (
            <div className="rounded-lg border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200 font-mono tabular-nums">
              Rate limit cooldown active: retry in {cooldownSec}s
            </div>
          )}

          <button
            type="submit"
            disabled={!password || submitting || cooldownSec > 0}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#031020] font-semibold text-xs uppercase tracking-wider cursor-pointer disabled:opacity-45 transition-colors"
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Unlocking Vault...</span>
              </>
            ) : (
              <>
                <ShieldCheck className="w-4 h-4" />
                <span>Unlock Second Brain</span>
              </>
            )}
          </button>
        </form>

        <div className="pt-3 border-t border-cyan-500/20 space-y-1.5 text-[11px] text-slate-400">
          <div className="flex items-center justify-between gap-2">
            <span>Storage Cipher</span>
            <span className="font-mono text-emerald-300">
              {status.encryptedAtRest ? 'AES-256-GCM + scrypt' : 'Master Password Gate'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>MFA Status</span>
            <span className="font-mono text-slate-300">
              {status.mfa.enabled
                ? `${status.mfa.method.toUpperCase()} Active`
                : 'Single-Factor · MFA Hook Ready'}
            </span>
          </div>
          {status.envOverrideActive && (
            <div className="text-[10px] text-cyan-300/85">
              Managed via SECOND_BRAIN_MASTER_PASSWORD in .env
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
