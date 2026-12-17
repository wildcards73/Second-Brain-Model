import { useCallback, useEffect, useState } from 'react';
import { Copy, KeyRound, Plug, RefreshCw, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../utils/securityClient';

interface McpState {
  enabled: boolean; readOnly: boolean; tokenConfigured: boolean; locked: boolean; privacyBlocked: boolean;
  lastSeen: string | null;
  organizerTokenConfigured: boolean; organizerLastSeen: string | null;
  tools: Array<{ name: string; description: string; write: boolean; allowed: boolean; available: boolean }>;
  activity: Array<{ at: string; summary: string; severity: string }>;
}
const button = 'inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-3 py-2 text-xs font-medium text-cyan-100 hover:bg-cyan-500/20 disabled:opacity-40 disabled:cursor-not-allowed';
async function request<T>(endpoint: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch('/api/mcp/' + endpoint, init);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'MCP request failed.');
  return data as T;
}

export function SecondBrainMcpPanel({ onVaultChanged }: { onVaultChanged: () => void }) {
  const [status, setStatus] = useState<McpState | null>(null);
  const [token, setToken] = useState('');
  const [organizerToken, setOrganizerToken] = useState('');
  const [organizerCopyMessage, setOrganizerCopyMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copyMessage, setCopyMessage] = useState('');
  const endpoint = `http://127.0.0.1:${window.location.port || (window.location.protocol === 'https:' ? '443' : '80')}/mcp`;
  const organizerYaml = `mcp_servers:
  second_brain:
    url: "${endpoint}/organizer"
    headers:
      Authorization: "Bearer ${organizerToken}"
    timeout: 120
    tools:
      include: [get_system_status, list_folders, list_notes, search_knowledge, get_note]
      resources: false
      prompts: false`;
  const refresh = useCallback(async () => {
    try { setStatus(await request<McpState>('status')); }
    catch (err) { setError(err instanceof Error ? err.message : 'Status unavailable.'); }
  }, []);
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 10000);
    return () => clearInterval(timer);
  }, [refresh]);
  const change = async (changes: Partial<{ enabled: boolean; readOnly: boolean; allowedTools: string[] }>) => {
    if (!status || busy) return;
    setBusy(true); setError('');
    try {
      setStatus(await request<McpState>('config', { method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: status.enabled, readOnly: status.readOnly, allowedTools: status.tools.filter(t => t.allowed).map(t => t.name), ...changes }) }));
    } catch (err) { setError(err instanceof Error ? err.message : 'Update failed.'); }
    finally { setBusy(false); }
  };
  const rotate = async () => {
    if (status?.tokenConfigured && !window.confirm('Replace the MCP access token? Existing clients must be reconfigured.')) return;
    setBusy(true); setError(''); setCopyMessage('');
    try {
      const result = await request<McpState & { token: string }>('rotate-token', { method: 'POST' });
      setToken(result.token);
      const { token: _token, ...next } = result;
      setStatus(next);
    } catch (err) { setError(err instanceof Error ? err.message : 'Token generation failed.'); }
    finally { setBusy(false); }
  };
  const rotateOrganizer = async () => {
    if (status?.organizerTokenConfigured && !window.confirm('Rotate the read-only Organizer token? Only clients using that token must reconnect. The primary token stays unchanged.')) return;
    setBusy(true); setError(''); setOrganizerCopyMessage('');
    try {
      const result = await request<McpState & { token: string }>('organizer/rotate-token', { method: 'POST' });
      const { token: newToken, ...next } = result;
      setOrganizerToken(newToken); setStatus(next);
    } catch (err) { setError(err instanceof Error ? err.message : 'Organizer token generation failed.'); }
    finally { setBusy(false); }
  };
  const revokeOrganizer = async () => {
    if (!window.confirm('Revoke the read-only Organizer token? The primary MCP token and its clients will not change.')) return;
    setBusy(true); setError('');
    try {
      setStatus(await request<McpState>('organizer/revoke-token', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirmed: true }),
      }));
      setOrganizerToken(''); setOrganizerCopyMessage('');
    } catch (err) { setError(err instanceof Error ? err.message : 'Organizer access could not be revoked.'); }
    finally { setBusy(false); }
  };
  const copyOrganizer = async () => {
    try { await navigator.clipboard.writeText(organizerYaml); setOrganizerCopyMessage('Configuration copied. Keep it private.'); }
    catch { setOrganizerCopyMessage('Clipboard unavailable. Copy the configuration manually.'); }
  };
  const copyConfig = async () => {
    if (!token) return;
    const yaml = `mcp_servers:\n  second_brain:\n    url: "${endpoint}"\n    headers:\n      Authorization: "Bearer ${token}"\n    timeout: 120\n`;
    try { await navigator.clipboard.writeText(yaml); setCopyMessage('Configuration copied. Keep it private.'); }
    catch { setCopyMessage('Clipboard unavailable. Copy the configuration manually.'); }
  };
  return <section className="rounded-xl border border-cyan-500/20 bg-[#07162a] p-4 space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2"><Plug className="size-5 text-cyan-300" /><div>
        <h3 className="font-semibold text-sm text-white">Second Brain MCP</h3>
        <p className="text-xs text-slate-400 mt-0.5">Allow Hermes and other local AI clients to access your knowledge.</p>
      </div></div>
      <div className="flex items-center gap-2">
        <span className={`rounded-full px-2 py-1 text-[11px] border ${status?.enabled && !status.privacyBlocked && !status.locked ? 'border-emerald-500/30 text-emerald-300' : 'border-slate-600 text-slate-400'}`}>
          {status?.privacyBlocked ? 'Privacy blocked' : status?.locked ? 'Locked' : status?.enabled ? 'Enabled' : status ? 'Disabled' : 'Checking'}
        </span>
        <button className={button} onClick={() => void refresh()} aria-label="Refresh MCP status"><RefreshCw className="size-3.5" /></button>
      </div>
    </div>
    {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
    {status && <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-400">
      <span>Primary access: <strong className="text-slate-100">{status.readOnly ? 'Read only' : 'Read and append'}</strong></span>
      <span>Client activity: <strong className="text-slate-100">{status.lastSeen ? new Date(status.lastSeen).toLocaleString() : 'No requests since startup'}</strong></span>
      <span>Primary token: <strong className="text-slate-100">{status.tokenConfigured ? 'Configured' : 'Not generated'}</strong></span>
    </div>}
    {status && <div className="space-y-4 border-t border-slate-700/70 pt-4">
      <div className="flex flex-wrap gap-4 items-center">
        <label className="flex items-center gap-2 text-xs text-slate-200"><input type="checkbox" checked={status.enabled} disabled={busy || (!status.enabled && !status.tokenConfigured && !status.organizerTokenConfigured)} onChange={e => void change({ enabled: e.target.checked })} /> Enable MCP server</label>
        <label className="flex items-center gap-2 text-xs text-slate-200"><input type="checkbox" checked={status.readOnly} disabled={busy} onChange={e => {
          if (!e.target.checked && !window.confirm('Allow primary MCP clients to create Inbox notes and append to existing notes? Existing privacy locks still apply.')) return;
          void change({ readOnly: e.target.checked });
        }} /> Primary read-only mode</label>
        <button className={button} disabled={busy} onClick={() => void rotate()}><KeyRound className="size-3.5" /> {status.tokenConfigured ? 'Rotate primary token' : 'Generate primary token'}</button>
      </div>
      <div className="text-xs text-slate-400">Endpoint <code className="ml-2 text-cyan-100 break-all">{endpoint}</code></div>
      {!status.tokenConfigured && !status.organizerTokenConfigured && <p className="text-xs text-slate-400">Generate a token before enabling MCP.</p>}
      {token && <div className="space-y-2 rounded-lg border border-amber-500/30 p-3 bg-amber-500/5">
        <p className="text-xs text-amber-200">Copy this configuration into Hermes' config.yaml. The token is shown only now; save it securely.</p>
        <textarea className="block w-full h-36 rounded bg-[#040d1a] p-2 text-xs font-mono text-slate-100 border border-slate-700" readOnly value={`mcp_servers:\n  second_brain:\n    url: "${endpoint}"\n    headers:\n      Authorization: "Bearer ${token}"\n    timeout: 120`} aria-label="Hermes MCP YAML configuration" spellCheck={false} />
        <div className="flex flex-wrap gap-2 items-center"><button className={button} onClick={() => void copyConfig()}><Copy className="size-3.5" /> Copy configuration</button><button className={button} onClick={() => { setToken(''); setCopyMessage(''); }}>Hide token</button><span role="status" className="text-xs text-slate-400">{copyMessage}</span></div>
      </div>}
      <section className="rounded-xl border border-cyan-500/30 bg-[#040d1b] p-3 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><h4 className="font-semibold text-sm text-white">Knowledge Organizer — read-only access</h4>
            <p className="text-xs text-slate-400 mt-1">Separate credential. This endpoint cannot create or update notes, even when the primary MCP is writable.</p></div>
          <span className="text-xs text-slate-300">{status.organizerTokenConfigured ? 'Token configured' : 'Not configured'}</span>
        </div>
        <p className="text-xs text-slate-400 break-all">Endpoint <code className="text-cyan-100">{endpoint}/organizer</code></p>
        <p className="text-xs text-slate-400">Last client activity: {status.organizerLastSeen ? new Date(status.organizerLastSeen).toLocaleString() : 'No requests since startup'}. Inventory follows the search permission below.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={busy} onClick={() => void rotateOrganizer()}><KeyRound className="size-3.5" /> {status.organizerTokenConfigured ? 'Rotate Organizer token' : 'Generate Organizer token'}</button>
          {status.organizerTokenConfigured && <button type="button" className={button + ' text-rose-200'} disabled={busy} onClick={() => void revokeOrganizer()}>Revoke Organizer token</button>}
        </div>
        {organizerToken && <div className="space-y-2 rounded-lg border border-amber-500/30 p-3 bg-amber-500/5">
          <p className="text-xs text-amber-200">Copy into the Organizer profile only. Replace its second_brain MCP entry, not the Research Agent's. The token is shown only now.</p>
          <textarea className="block w-full h-52 rounded bg-[#040d1a] p-2 text-xs font-mono text-slate-100 border border-slate-700" readOnly value={organizerYaml} aria-label="Organizer MCP YAML configuration" spellCheck={false} />
          <div className="flex flex-wrap gap-2 items-center"><button type="button" className={button} onClick={() => void copyOrganizer()}><Copy className="size-3.5" /> Copy Organizer configuration</button><button type="button" className={button} onClick={() => { setOrganizerToken(''); setOrganizerCopyMessage(''); }}>Hide token</button><span role="status" className="text-xs text-slate-400">{organizerCopyMessage}</span></div>
        </div>}
      </section>
      <div className="flex gap-2 text-xs text-amber-100 bg-amber-500/5 border border-amber-500/20 p-3 rounded-lg"><ShieldCheck className="size-4 shrink-0" /><span>Local clients only. Hermes may use a cloud model, so private notes, protected domains, strict local-only mode and the master lock are enforced. Write mode cannot delete or replace notes.</span></div>
      <div className="space-y-2"><h4 className="text-xs font-semibold text-white">Tool permissions</h4>
        {status.tools.map(tool => <label key={tool.name} className="flex gap-2 items-start text-xs text-slate-300 border border-slate-700/50 p-2 rounded-lg">
          <input className="mt-0.5" type="checkbox" checked={tool.allowed} disabled={busy || (status.readOnly && tool.write)} onChange={e => void change({ allowedTools: status.tools.filter(t => t.name === tool.name ? e.target.checked : t.allowed).map(t => t.name) })} />
          <span><code className="text-cyan-100">{tool.name}</code>{tool.write && <span className="ml-2 text-amber-300">(write)</span>}<span className="block mt-0.5 text-slate-400">{tool.description}</span></span>
        </label>)}
      </div>
      <div><div className="flex flex-wrap items-center justify-between gap-2 mb-2"><h4 className="text-xs font-semibold text-white">Recent MCP activity</h4><button className={button} onClick={onVaultChanged}><RefreshCw className="size-3.5" /> Sync vault to map</button></div>
        {status.activity.length ? <ul className="space-y-1 max-h-36 overflow-auto">{status.activity.map((event, i) => <li key={event.at + i} className="text-[11px] flex gap-2 text-slate-300"><time className="text-slate-500 shrink-0">{new Date(event.at).toLocaleTimeString()}</time><span className={event.severity === 'warn' ? 'text-amber-300' : ''}>{event.summary}</span></li>)}</ul> : <p className="text-xs text-slate-400">No activity recorded.</p>}
      </div>
    </div>}
  </section>;
}
