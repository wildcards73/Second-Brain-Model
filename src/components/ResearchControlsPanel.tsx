import { Clock3, Globe, ListChecks, Search, ShieldCheck } from 'lucide-react';
import { researchPresets, type ResearchControls, type ResearchDepth } from '../types/research';
import type { HermesTask } from '../types/hermes';

const field = 'mt-1 w-full min-w-0 rounded-lg border border-slate-700 bg-[#040d1b] px-2.5 py-2 text-xs text-slate-100 focus:outline-none focus:border-cyan-400';
const limits = [
  { key: 'maxSources', label: 'Sources', min: 1, max: 30 },
  { key: 'maxPages', label: 'Pages', min: 1, max: 100 },
  { key: 'maxMinutes', label: 'Minutes', min: 1, max: 120 },
  { key: 'maxToolCalls', label: 'Tool calls', min: 1, max: 200 },
] as const;

export function ResearchControlsPanel({ value, onChange, domains, onDomainsChange, eventsAvailable, requireStorageLocked, organizerMode = false }: {
  value: ResearchControls; onChange: (next: ResearchControls) => void;
  domains: string; onDomainsChange: (text: string) => void; eventsAvailable: boolean; requireStorageLocked?: boolean; organizerMode?: boolean;
}) {
  const chooseDepth = (depth: ResearchDepth) => onChange({ ...value, depth, ...researchPresets[depth] });
  return <section className="space-y-3 rounded-xl border border-cyan-500/25 bg-[#071324] p-3">
    <div className="flex items-center gap-2"><Search className="size-4 text-cyan-300" /><h4 className="text-sm font-semibold text-white">{organizerMode ? 'Organization review controls' : 'Research controls'}</h4></div>
    <div className="grid grid-cols-3 gap-1.5" role="group" aria-label={organizerMode ? "Review depth" : "Research depth"}>
      {(['quick', 'standard', 'deep'] as const).map(depth =>
        <button type="button" key={depth} aria-pressed={value.depth === depth} onClick={() => chooseDepth(depth)}
          className={`rounded-md border px-1.5 py-2 text-xs capitalize transition-colors ${value.depth === depth ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-100' : 'border-slate-700 text-slate-400 hover:text-white'}`}>
          {depth}
        </button>)}
    </div>
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
      {limits.filter(limit => !organizerMode || limit.key !== 'maxPages').map(({ key, label, min, max }) => <label key={key} className="text-xs text-slate-300 min-w-0">
        {organizerMode && key === 'maxSources' ? 'Distinct notes to inspect' : label}
        <input className={field} type="number" min={min} max={max} step={1} value={Number.isFinite(value[key]) ? value[key] : ''}
          onChange={event => { const next = event.target.value === '' ? NaN : Number(event.target.value); onChange({ ...value, [key]: next, ...(organizerMode && key === 'maxSources' && Number.isFinite(next) ? { maxPages: Math.max(value.maxPages, next) } : {}) }); }} />
      </label>)}
    </div>
    {!organizerMode && value.maxSources > value.maxPages && <p className="text-xs text-amber-200">Page limit must be at least the source limit.</p>}
    {!organizerMode && <><label className="block text-xs text-slate-300"><span className="inline-flex items-center gap-1.5"><Globe className="size-3.5 text-cyan-300" /> Allowed domains (optional)</span>
      <textarea className={field + ' resize-y'} rows={2} placeholder="modelcontextprotocol.io" value={domains} onChange={event => onDomainsChange(event.target.value)} spellCheck={false} />
      <span className="block mt-1 text-[11px] text-slate-500">Comma or newline separated. Leave empty for relevant trusted sources.</span>
    </label>
    <div className="space-y-2">
      {([
        ['requireStorage', 'Require saved note + verified MCP readback'],
        ['checkExisting', 'Check existing knowledge first'],
        ['saveProgress', 'Save verified findings incrementally'],
        ['stopWhenDone', 'Stop when objective is complete'],
      ] as const).map(([key, label]) => <label key={key} className="flex gap-2 items-center text-xs text-slate-200">
        <input type="checkbox" checked={Boolean(value[key])} disabled={key==='requireStorage' && requireStorageLocked} onChange={event => onChange({ ...value, [key]: event.target.checked })} /> {label}
      </label>)}
    </div></>}
    {organizerMode && <p className="text-xs text-slate-400">Review existing notes only. Inventory and full-note reads count toward the tool-call budget; all write options are disabled.</p>}
    <div className="space-y-1.5 rounded-lg border border-slate-700/60 bg-[#040d1b] p-2.5 text-[11px] leading-relaxed text-slate-300">
      <div className="flex gap-2"><Clock3 className="size-3.5 shrink-0 text-emerald-300 mt-0.5" /><span><strong className="text-emerald-200">Automatic stop request:</strong> time limit is monitored by Second Brain while its backend is running. Hermes must confirm termination.</span></div>
      <div className="flex gap-2"><ListChecks className="size-3.5 shrink-0 text-amber-300 mt-0.5" /><span><strong className="text-amber-200">Observed tool calls:</strong> {eventsAvailable ? 'backend counts reported starts and requests stop at the limit. Missing events or concurrent calls may exceed it.' : 'gateway events unavailable; the tool-call limit is prompt guidance only.'}</span></div>
      <div className="flex gap-2"><ShieldCheck className="size-3.5 shrink-0 text-cyan-300 mt-0.5" /><span><strong className="text-cyan-100">{organizerMode?'MCP note budget:':'Agent instructions:'}</strong> {organizerMode ? 'The Organizer endpoint enforces the distinct note-body limit, including truncated reads, for the active review. Metadata inventory is not counted. The credential denies writes; separately configure Hermes to expose only read tools.' : 'Sources, pages, allowed domains, duplicate checks, and note saving are not a network sandbox. MCP permissions still apply.'}</span></div>
    </div>
  </section>;
}

export function ResearchTaskDetails({ task }: { task: HermesTask }) {
  const organizer = task.toolScope === 'profile_organizer';
  const review=task.organizerVerification;
  const r = task.research;
  if (!r) return null;
  const p = task.researchProgress;
  const terminal = ['completed', 'failed', 'cancelled', 'interrupted'].includes(task.status);
  const remaining = p ? Math.max(0, Math.ceil((Date.parse(p.deadlineAt) - Date.now()) / 1000)) : undefined;
  const timeText = remaining === undefined ? 'Not started' : terminal ? 'Run ended' : `${Math.floor(remaining / 60)}m ${String(remaining % 60).padStart(2, '0')}s remaining`;
  const telemetryLabel = p?.telemetry === 'observing' ? 'Observing live gateway events'
    : p?.telemetry === 'incomplete' ? 'Incomplete event stream; count may be low'
    : p?.telemetry === 'unavailable' ? 'Gateway does not report events'
    : p?.telemetry === 'finished' ? 'Observation ended' : 'Awaiting events';
  return <section className="space-y-3 rounded-lg border border-cyan-500/25 bg-[#040d1b] p-3">
    <div className="flex flex-wrap justify-between gap-2 items-center"><h4 className="text-xs text-white font-semibold flex gap-1.5 items-center"><Search className="size-4 text-cyan-300" /> {organizer ? 'Organization budget' : 'Research budget'}</h4><span className="text-xs text-cyan-200 capitalize">{r.depth} {organizer ? 'review' : 'research'}</span></div>
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
      <div><div className="text-slate-400">{organizer ? 'Distinct note reads' : 'Sources'}</div><div className="mt-1 text-slate-100">{organizer ? `${review?.readNoteIds.length ?? 0} / ${r.maxSources}` : `≤ ${r.maxSources}`}</div></div>
      {!organizer && <div><div className="text-slate-400">Pages</div><div className="mt-1 text-slate-100">≤ {r.maxPages}</div></div>}
      <div><div className="text-slate-400">Time limit</div><div className="mt-1 text-slate-100">{r.maxMinutes} min</div><div className="text-[10px] text-cyan-300 mt-1">{timeText}</div></div>
      <div><div className="text-slate-400">Observed tools</div><div className="mt-1 text-slate-100">{p?.observedToolCalls ?? 0} / {r.maxToolCalls}</div><div className="h-1 mt-1.5 bg-slate-800 rounded overflow-hidden"><div className="h-full bg-cyan-400" style={{ width: `${Math.min(100, 100 * (p?.observedToolCalls ?? 0) / r.maxToolCalls)}%` }} /></div></div>
    </div>
    {organizer ? <p className="text-xs text-cyan-200">Vault review only · no saved note required · review recommendations in Agent output.</p> : <div className="text-xs text-slate-400 break-words">Domains: <span className="text-slate-200">{r.allowedDomains.length ? r.allowedDomains.join(', ') : 'Relevant credible sources'}</span></div>}
    {p && <div className="text-[11px] text-slate-400">{telemetryLabel}. Observed counts are not exact.</div>}
    {p?.stopReason && <div className="p-2 rounded-lg border border-amber-500/30 bg-amber-500/10 text-xs text-amber-100">
      {p.stopReason === 'scope_violation' ? 'Out-of-scope tool activity observed: '+(p.outOfScopeTool||'unknown tool')+'. Execution may already have occurred.' : p.stopReason === 'time_limit' ? 'Time limit reached.' : 'Observed tool-call limit reached.'} {terminal ? 'Run has ended.' : p.stopRequestedAt ? 'Stop requested; awaiting Hermes confirmation.' : 'Watchdog is requesting a stop.'}
    </div>}
    {organizer && <div className={`rounded-lg border p-2 text-xs ${review?.status==='verified' ? 'border-emerald-500/30 text-emerald-200 bg-emerald-500/10' : 'border-amber-500/30 text-amber-200 bg-amber-500/10'}`}>
      <strong>Organizer evidence: </strong>{review?.status==='verified'?'Verified MCP review evidence':review?.status==='partial'?'Partial evidence — review not verified':'No task-linked MCP evidence'}
      <div className="mt-1">Session: {review?.sessionBound?'bound':review?.statusChecked?'not bound (legacy receipt)':'not bound'} · System status: {review?.statusChecked?'verified':'not verified'} · Inventory: {review?.inventoryChecked?'verified':'not verified'} · Inventoried notes: {review?.inventoryNoteCount ?? 0}</div>
      {review?.emptyInventory && <div className="mt-1">The first inventory page was empty.</div>}
      {!!review?.readNoteIds.length && <details className="mt-1"><summary>Actual note IDs read ({review.readNoteIds.length})</summary><div className="break-all">{review.readNoteIds.join(', ')}</div></details>}
      {!!review?.truncatedNoteIds.length && <div className="mt-1">Truncated note reads: {review.truncatedNoteIds.join(', ')}</div>}
      {review?.noteBudgetBlocked && <div className="mt-1 text-amber-200">Note budget enforced: an additional distinct note read was refused. Review can finish using the previously read notes.</div>}
      {!!review && review.readNoteIds.length > r.maxSources && <div className="mt-1 text-amber-200">This older review exceeded its note budget. Start a fresh review before applying new recommendations.</div>}
      {!!review?.rejectedUnlinkedTools?.length && <div className="mt-1 text-amber-200">Rejected unbound or mismatched calls: {review.rejectedUnlinkedTools.join(', ')}. Bind with get_system_status first; restart the review if its credential or vault changed.</div>}
      {!!review?.unknownNoteIds.length && <div className="mt-1">Unverified note IDs in output: {review.unknownNoteIds.join(', ')}</div>}
      {review?.lastActivityAt && <div className="mt-1">Last recorded MCP evidence: {new Date(review.lastActivityAt).toLocaleString()}</div>}
      <div className="mt-1 text-[11px]">Checks authenticated reads associated with the active review, not caller identity or the accuracy of every recommendation. Avoid concurrent Organizer Desktop calls. A nonempty inventory requires a real note read cited in the output.</div>
    </div>}
    {r.requireStorage && <div className={`rounded-lg border p-2 text-xs ${task.storageVerification?.status === 'verified' ? 'border-emerald-500/30 text-emerald-200 bg-emerald-500/10' : 'border-amber-500/30 text-amber-200 bg-amber-500/10'}`}>
      <strong>Vault storage: </strong>{task.storageVerification?.status === 'verified' ? (task.storageVerification.kind === 'reused' ? 'Existing identical note verified' : 'Note saved and read back') : task.storageVerification?.status === 'awaiting_readback' ? 'Note saved; awaiting matching MCP readback' : task.storageVerification?.status === 'changed' ? 'Saved note no longer matches receipt' : 'No verified MCP receipt'}
      {task.storageVerification?.noteId && <div className="mt-1 break-all">Note ID: {task.storageVerification.noteId}</div>}
      {task.storageVerification?.verifiedAt && <div className="mt-1">Readback: {new Date(task.storageVerification.verifiedAt).toLocaleString()}</div>}
      <div className="mt-1 text-[11px]">The app checks actual vault content, not the agent's claim of success.</div>
    </div>}
    {p?.observedTools && p.observedTools.length>0 && <details className="text-xs text-slate-300"><summary className="cursor-pointer text-cyan-200">Observed unique tool names ({p.observedTools.length})</summary><div className="mt-1 max-h-32 overflow-auto break-all text-[11px]">{p.observedTools.join(', ')}</div></details>}
    {task.toolScope?.startsWith('profile_') && <p className="text-[11px] text-amber-200">Configured specialist profile; event monitoring is reactive and does not prove that unreported tools could not execute.</p>}
    {task.toolScope?.startsWith('profile_') && terminal && !p?.observedTools?.length && <p className="text-xs text-amber-200">No tool names observed. Tool-event coverage could not be verified.</p>}
    {p?.warning && <div role="alert" className="text-xs text-amber-200">{p.warning}</div>}
    {!p && task.startedAt && !terminal && <div role="alert" className="text-xs text-amber-200">No confirmed run identity yet. Automatic stopping cannot be guaranteed; inspect Hermes if the submission is uncertain.</div>}
  </section>;
}
