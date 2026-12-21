import React, { useCallback, useEffect, useState } from 'react';
import { HermesProfilesPanel } from './HermesProfilesPanel';
import type { HermesProfiles, HermesProfilePurpose } from '../types/hermes';
import type { SettingsSection } from '../types/brain';
import { apiFetch } from '../utils/securityClient';

const button = 'inline-flex rounded-lg border border-cyan-500/35 bg-[#0b1930] px-3 py-2 text-xs font-medium text-cyan-100 hover:border-cyan-300 disabled:opacity-40';

async function requestProfiles(url: string, body?: object): Promise<HermesProfiles> {
  const response = await apiFetch(url, body ? {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)} : {});
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Hermes profile settings unavailable.');
  return data as HermesProfiles;
}

export function AgentConnectionSettings({ view, onOpenTasks, onOpenSettings }: {
  view: 'connections' | 'agent-defaults';
  onOpenTasks: (profileId?: string, purpose?: HermesProfilePurpose) => void;
  onOpenSettings: (section: SettingsSection) => void;
}) {
  const [profiles, setProfiles] = useState<HermesProfiles | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    setLoading(true);
    try { setProfiles(await requestProfiles('/api/hermes/profiles')); setError(''); }
    catch (err) { setError(err instanceof Error ? err.message : 'Profile registry unavailable.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  const updateDefault = async (id: string) => {
    if (busy || loading) return;
    setBusy(true); setError(''); setMessage('');
    try {
      setProfiles(await requestProfiles('/api/hermes/profiles/research-default', {profileId:id || null}));
      setMessage('Research default saved.');
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save research default.'); }
    finally { setBusy(false); }
  };

  return <section className="space-y-3">
    {error && <div role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 flex items-center justify-between gap-2">
      <span>{error}</span><button type="button" className={button} disabled={loading || busy} onClick={() => void refresh()}>Retry</button>
    </div>}
    {view === 'connections' ? <>
      <HermesProfilesPanel data={profiles} selectedId="" onRefresh={refresh} onSelect={onOpenTasks} onCapability={() => {}} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} onClick={() => onOpenSettings('agent-defaults')}>Research defaults</button>
      </div>
    </> : <div className="rounded-xl border border-cyan-500/25 bg-[#07162a] p-4 space-y-3">
      <h3 className="text-sm font-semibold text-white">Research execution default</h3>
      <label className="block text-xs text-slate-300">Default Hermes profile for research tasks
        <select disabled={!profiles || loading || busy || Boolean(error)} value={profiles?.researchDefault || ''}
          onChange={event => void updateDefault(event.target.value)}
          className="mt-1 w-full rounded-lg border border-slate-700 bg-[#040d1b] px-2.5 py-2 text-xs text-white">
          <option value="">Default Hermes (no specialist default)</option>
          {profiles?.profiles.filter(p => p.routing !== 'default' && p.purpose === 'research').map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
      </label>
      {message && <p role="status" className="text-xs text-cyan-200">{message}</p>}
      <p className="text-xs text-slate-400">New research tasks use this default when Research task is selected. Saved tasks keep their original profile, scope, and budgets.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} onClick={() => onOpenTasks()}>Open Task Center</button>
        <button type="button" className={button} onClick={() => onOpenSettings('connections')}>Manage connections</button>
      </div>
    </div>}
  </section>;
}
