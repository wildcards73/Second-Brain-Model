import {researchTutorReady} from '../types/hermesTutor';
import React, { useState } from 'react';
import type { HermesRunCapabilities, HermesToolInventory } from '../types/hermes';

// Labels only. Never use a name match to authorize a tool.
function category(name: string) {
  if (/^mobile_/.test(name)) return 'Mobile · Exclude from tutoring';
  if (/^(web_|browser|search_web)/.test(name)) return 'Web · Research approval needed';
  if (/^(terminal|execute_code|shell|python|read_file|write_file|patch|file_|search_files|list_directory)/.test(name))
    return 'Code or files · Requires a separate lab';
  if (/^mcp[-_]/.test(name)) return 'MCP · Review server and permissions';
  return 'Other · Review individually';
}

export function toolReport(inventory: HermesToolInventory) {
  // Allow only identifier-shaped strings. Do not serialize profile details,
  // connection messages, credentials, raw gateway payloads or tool arguments.
  const lines = (names: string[]) => names.map(name =>
    /^[a-zA-Z0-9_.-]{1,200}$/.test(name) ? name : '[unusual name omitted]');
  return ['Enabled toolsets (' + inventory.enabledToolsets.length + ')',
    ...lines(inventory.enabledToolsets), 'Reported tools (' + inventory.toolNames.length + ')',
    ...lines(inventory.toolNames)].join('\n');
}

export function TutorInventory({cap,web=false}: {cap?: HermesRunCapabilities;web?:boolean}) {
  const [feedback,setFeedback] = useState('');
  const inventory=cap?.inventory;
  if (!cap) return <p className="text-xs text-slate-300">Use Test to inspect the gateway without starting a lesson.</p>;
  if (!cap.connected || !cap.runs || !cap.stop || !inventory?.available)
    return <p className="text-xs text-amber-200">Tutor blocked. A working Runs API, stop support and a current tool inventory are required.</p>;

  const blocked=web?!researchTutorReady(inventory):inventory.toolNames.length>0 || inventory.enabledToolsets.length>0;
  const groups=new Map<string,string[]>();
  for(const name of inventory.toolNames){
    const label=category(name);
    const items=groups.get(label) ?? [];
    items.push(name);
    groups.set(label,items);
  }
  const report=toolReport(inventory);
  async function copy(){
    try { await navigator.clipboard.writeText(report); setFeedback('Names copied.'); }
    catch { setFeedback('Select the report and copy it manually.'); }
  }
  return <section className="space-y-2 text-xs text-slate-300">
    <p className="font-medium text-amber-200">{web?(blocked?'Research Tutor blocked · Requires only web_search and web_extract':'Web tools reported · Approval required for every lesson'):blocked?'Standard Tutor blocked · Review reported access':'No tools or toolsets reported · Verify Hermes settings before use'}</p>
    <p>API gateway only. Desktop permissions can differ. Dynamic MCP tools may be missing. Check connections and cloud fallback in Hermes.</p>
    {(blocked||web)&&<details open className="rounded-lg border border-slate-700 p-2">
      <summary className="cursor-pointer text-cyan-200">Review permissions · {inventory.toolNames.length} tools</summary>
      <p className="mt-2 break-all">Enabled toolsets · {inventory.enabledToolsets.join(', ')||'None reported'}</p>
      <p className="mt-2 text-slate-400">Suggested groups use tool names. No permissions have changed.</p>
      {[...groups].map(([label,names])=><div key={label} className="mt-2">
        <h5 className="font-medium text-slate-100">{label} ({names.length})</h5>
        <ul className="mt-1 flex flex-wrap gap-1">{names.map(name=><li key={name} className="rounded bg-slate-800 px-1.5 py-1 font-mono break-all">{name}</li>)}</ul>
      </div>)}
      <details className="mt-3"><summary className="cursor-pointer text-cyan-200">Preview names to share</summary>
        <textarea readOnly rows={6} aria-label="Gateway tool names" value={report} onFocus={e=>e.currentTarget.select()} className="mt-2 w-full rounded bg-slate-950 p-2 font-mono"/>
      </details>
      <button type="button" className="mt-2 rounded border border-cyan-500/40 px-3 py-2 text-cyan-100" onClick={copy}>Copy tool names</button>
      <span role="status" className="ml-2">{feedback}</span>
    </details>}
  </section>;
}
