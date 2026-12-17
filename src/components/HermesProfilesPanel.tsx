import { useState } from 'react';
import { KeyRound, Network, Plus, RefreshCw, Trash2, CheckCircle2, ChevronDown } from 'lucide-react';
import { apiFetch } from '../utils/securityClient';
import type { HermesProfile, HermesProfilePurpose, HermesProfiles, HermesRunCapabilities } from '../types/hermes';

const field = 'mt-1 w-full rounded-lg border border-slate-700 bg-[#040d1b] px-2.5 py-2 text-xs text-slate-100 focus:outline-none focus:border-cyan-400';
const button = 'inline-flex items-center justify-center gap-1.5 rounded-lg border border-cyan-500/30 bg-[#0b1930] px-2.5 py-1.5 text-xs text-cyan-100 hover:border-cyan-300 disabled:opacity-40';
const purposes: Record<HermesProfilePurpose, string> = { general:'General Assistant', research:'Research Agent', knowledge:'Knowledge Organizer', development:'Game Development', mobile:'Mobile Assistant', custom:'Custom' };

async function request<T>(path: string, body?: object): Promise<T> {
  const res = await apiFetch(path, body ? { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body) } : undefined);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Profile operation failed.');
  return data as T;
}

export function HermesProfilesPanel({ data, onRefresh, onSelect, selectedId, onCapability }: {
  data: HermesProfiles | null; onRefresh: () => Promise<void>; onSelect: (id: string, purpose?: HermesProfilePurpose) => void;
  selectedId: string; onCapability: (cap: HermesRunCapabilities) => void;
}) {
  const [open,setOpen] = useState(false);
  const [adding,setAdding] = useState(false);
  const [name,setName] = useState('research');
  const [label,setLabel] = useState('Research Agent');
  const [purpose,setPurpose] = useState<HermesProfilePurpose>('research');
  const [routing,setRouting] = useState<'shared'|'standalone'>('shared');
  const [port,setPort] = useState('8643');
  const [key,setKey] = useState('');
  const [rotating,setRotating] = useState<string|null>(null);
  const [newKey,setNewKey] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [message,setMessage] = useState('');
  const [checked,setChecked] = useState<Record<string,HermesRunCapabilities>>({});

  const action = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setError(''); setMessage('');
    try { await fn(); } catch (err) { setError(err instanceof Error ? err.message : 'Profile operation failed.'); }
    finally { setBusy(false); }
  };
  const testProfile = (p: HermesProfile) => void action(async () => {
    const cap = await request<HermesRunCapabilities>('/api/hermes/capabilities?profileId='+encodeURIComponent(p.id));
    setChecked(previous => ({...previous,[p.id]:cap}));
    if (p.id === selectedId) onCapability(cap);
    setMessage(p.label + ': ' + cap.message);
  });
  const add = () => void action(async () => {
    const p = await request<HermesProfile>('/api/hermes/profiles',{name:name.trim(),label:label.trim(),purpose,routing,port:Number(port),key:key.trim()});
    setKey(''); setAdding(false); await onRefresh(); onSelect(p.id,p.purpose);
    setMessage('Connection registered. Test it before starting a task.');
  });
  const updateDefault = (id:string|null) => void action(async () => {
    await request('/api/hermes/profiles/research-default',{profileId:id}); await onRefresh();
    setMessage(id ? 'Research tasks will select this profile by default.' : 'Research tasks will use the original default connection unless selected otherwise.');
  });
  const remove = (p: HermesProfile) => {
    if (!window.confirm('Unlink '+p.label+' from Second Brain? This does not delete the Hermes profile or its sessions.')) return;
    void action(async()=>{await request('/api/hermes/profiles/'+p.id+'/remove',{confirmed:true}); await onRefresh(); setMessage('Connection unlinked.');});
  };
  const updateKey = (p: HermesProfile) => {
    if (!window.confirm('Replace the local API key for '+p.label+'? This does not change the key inside Hermes.')) return;
    void action(async()=>{await request('/api/hermes/profiles/'+p.id+'/key',{confirmed:true,key:newKey.trim()}); setNewKey('');setRotating(null);
      setChecked(previous=>{const next={...previous};delete next[p.id];return next;});await onRefresh();setMessage('Key updated. Test the connection.');});
  };
  const defaultOrigin = data?.profiles[0]?.endpoint.replace(/\/v1$/, '') || 'http://127.0.0.1:8642';

  return <section className="rounded-xl border border-cyan-500/25 bg-[#07162a]">
    <button type="button" onClick={()=>setOpen(!open)} aria-expanded={open} className="w-full flex items-center justify-between gap-3 p-4 text-left">
      <span className="flex items-center gap-2 min-w-0"><Network className="size-5 shrink-0 text-cyan-300"/><span><span className="block text-sm font-semibold text-white">Hermes Profile Management</span><span className="block text-[11px] text-slate-400 mt-0.5">{data ? data.profiles.length+' registered connection'+(data.profiles.length===1?'':'s') : 'Loading local connections…'} · Direct Chat stays on Default Hermes</span></span></span>
      <ChevronDown className={'size-4 text-slate-300 transition-transform '+(open?'rotate-180':'')}/>
    </button>
    {open && <div className="px-4 pb-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
        <span>Register profiles created in Hermes; Second Brain never edits Hermes settings or starts gateways.</span>
        <button className={button} type="button" onClick={()=>setAdding(!adding)} disabled={busy}><Plus className="size-3.5"/>{adding?'Close form':'Register profile'}</button>
      </div>
      {error && <div role="alert" className="p-2 rounded border border-rose-500/30 bg-rose-500/10 text-rose-200 text-xs">{error}</div>}
      {message && <p role="status" className="text-xs text-cyan-200">{message}</p>}
      {adding && <form className="rounded-lg border border-slate-700 bg-[#040d1b] p-3 space-y-3" onSubmit={event=>{event.preventDefault();add();}}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="text-xs text-slate-300">Hermes profile ID (actual name)<input className={field} required pattern="[a-z0-9][a-z0-9_-]{0,63}" value={name} onChange={e=>setName(e.target.value)} placeholder="research" autoComplete="off"/></label>
          <label className="text-xs text-slate-300">Display name<input className={field} required maxLength={80} value={label} onChange={e=>setLabel(e.target.value)}/></label>
          <label className="text-xs text-slate-300">Purpose<select className={field} value={purpose} onChange={e=>setPurpose(e.target.value as HermesProfilePurpose)}>{Object.entries(purposes).map(([id,title])=><option key={id} value={id}>{title}</option>)}</select></label>
          <label className="text-xs text-slate-300">Connection route<select className={field} value={routing} onChange={e=>setRouting(e.target.value as 'shared'|'standalone')}><option value="shared">Named profile (shared gateway)</option><option value="standalone">Separate local gateway port</option></select></label>
          {routing==='standalone' && <label className="text-xs text-slate-300">Loopback port<input className={field} required type="number" min={1} max={65535} value={port} onChange={e=>setPort(e.target.value)}/></label>}
          <label className="text-xs text-slate-300">Profile API_SERVER_KEY<input className={field} required type="password" maxLength={4096} value={key} onChange={e=>setKey(e.target.value)} autoComplete="new-password" placeholder="Separate gateway key (not MCP token)"/></label>
        </div>
        <div className="text-[11px] text-cyan-200 break-all">{routing==='shared'?defaultOrigin+'/p/'+name+'/v1':'http://127.0.0.1:'+port+'/v1'}</div>
        <details className="text-xs text-slate-300"><summary className="text-cyan-200 cursor-pointer">Hermes setup for this connection</summary>
          <p className="mt-1">Create a separate agent in Hermes Desktop (Agents roster) first. Use its own LM Studio configuration, API key, and MCP settings. Keep the default profile and mobile connection unchanged. Named routing uses the default gateway's profile prefix, not the default key.</p>
          {(purpose==='research'||purpose==='knowledge') && <><p className="mt-2">In this dedicated profile's config.yaml, merge:</p><pre className="mt-1 whitespace-pre-wrap select-all rounded bg-slate-950 p-2 text-cyan-100">{'platform_toolsets:\n  api_server: ['+(purpose==='research'?'web, ':'')+'mcp-second_brain]\nplugins:\n  disabled:\n    - hermes-mobile-app-connector'}</pre><p className="mt-1 text-[11px]">Disable mobile only in this specialist profile, not Default Hermes. Merge existing lists; configure the Second Brain MCP endpoint and token in the new profile as well.</p></>}
          <p className="mt-1">Use the profile-specific API_SERVER_KEY from its own .env. {routing==='shared'?'The default gateway must serve the named profile. Do not enable a duplicate listener.':'Start the independently configured loopback API server on the specified port.'}</p>
        </details>
        <div className="flex justify-end"><button type="submit" className={button} disabled={busy||!key.trim()}>Save connection</button></div>
      </form>}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
        {data?.profiles.map(p=><div key={p.id} className={'rounded-lg border p-3 space-y-2 '+(p.id===selectedId?'border-cyan-400/50 bg-cyan-500/5':'border-slate-700 bg-[#040d1b]')}>
          <div className="flex justify-between items-start gap-2">
            <div className="min-w-0"><h4 className="text-sm text-white font-semibold truncate">{p.label}</h4><div className="text-[11px] text-slate-400">{purposes[p.purpose]} · {p.routing==='default'?'Existing gateway':p.name}{p.id===data.researchDefault?' · Research default':''}</div></div>
            {p.id===selectedId && <CheckCircle2 className="size-4 shrink-0 text-cyan-300"/>}
          </div>
          <div className="text-[11px] text-slate-300 break-all">{p.endpoint || 'Endpoint not configured'}</div>
          <div className="text-[11px] text-slate-400">{!p.keyConfigured?'Key missing':checked[p.id]?checked[p.id].runs&&checked[p.id].stop?'Runs API passed test'+(checked[p.id].inventory?.available?' · '+checked[p.id].inventory!.toolNames.length+' reported tools':''):'Connection test failed':'API key configured · not tested here'}</div>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" className={button} onClick={()=>onSelect(p.id,p.purpose)} disabled={busy || p.id===selectedId}>Select</button>
            <button type="button" className={button} onClick={()=>testProfile(p)} disabled={busy}><RefreshCw className="size-3"/> Test</button>
            {p.purpose==='research' && <button type="button" className={button} disabled={busy} onClick={()=>updateDefault(data.researchDefault===p.id?null:p.id)}>{data.researchDefault===p.id?'Clear research default':'Research default'}</button>}
            {p.routing!=='default' && <><button type="button" className={button} disabled={busy} onClick={()=>{setRotating(rotating===p.id?null:p.id);setNewKey('');}}><KeyRound className="size-3"/> Key</button><button type="button" className={button+' text-rose-200 border-rose-500/30'} disabled={busy} onClick={()=>remove(p)}><Trash2 className="size-3"/> Unlink</button></>}
          </div>
          {rotating===p.id && <div className="flex gap-2 items-end"><label className="min-w-0 flex-1 text-xs text-slate-300">New API key<input className={field} type="password" autoComplete="new-password" maxLength={4096} value={newKey} onChange={e=>setNewKey(e.target.value)}/></label><button className={button} type="button" disabled={busy||!newKey.trim()} onClick={()=>updateKey(p)}>Save</button></div>}
        </div>)}
      </div>
      <p className="text-[11px] text-slate-500">Profile credentials are stored locally in a backend-only settings file (like the existing .env key), not in task history or vault backups. Protect this PC and its data directory.</p>
    </div>}
  </section>;
}
