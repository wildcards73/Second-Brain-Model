import type { LocalBrainDatabase } from './db.ts';
import type { SecurityManager } from './security.ts';
import type { VaultManager } from './vaultManager.ts';
import { vaultHash } from './researchStorage.ts';
import type { OrganizerReviewVerification } from '../src/types/hermes.ts';

// A task reference is correlation, not authentication. These functions run only
// after the dedicated Organizer bearer credential and privacy policy pass.
// The app permits only one active task. Do not infer a receipt from a shared
// credential: require its explicit ID so an idle Desktop call cannot count.
export function activeReviewTask(db: LocalBrainDatabase, security: SecurityManager): {id:string;status:string}|undefined {
  const row = db.db.prepare("SELECT id,status,payload FROM hermes_tasks WHERE status NOT IN ('queued','completed','failed','cancelled','interrupted') LIMIT 1").get() as {id:string;status:string;payload:string}|undefined;
  if (!row) return;
  const task = JSON.parse(security.decryptTextIfEncrypted(row.payload));
  return task.toolScope==='profile_organizer' ? {id:row.id,status:row.status} : undefined;
}

export function assertReviewTask(db: LocalBrainDatabase, security: SecurityManager, vault: VaultManager, taskId: string) {
  const row = db.db.prepare("SELECT payload FROM hermes_tasks WHERE id=? AND status IN ('submitting','running','waiting_for_approval','waiting_for_clarification')").get(taskId) as {payload:string}|undefined;
  const task = row && JSON.parse(security.decryptTextIfEncrypted(row.payload));
  if (task?.toolScope !== 'profile_organizer' || task.organizerVaultHash !== vaultHash(vault)) throw new Error('Organizer task reference is not active or does not match the current vault.');
}

export function recordUnlinkedAttempt(db: LocalBrainDatabase, taskId: string, tool: string) {
  // Distinct blocked tool names only, no arguments or caller identity.
  db.db.prepare('INSERT OR IGNORE INTO hermes_organizer_receipts (task_id,tool,note_id,detail,observed_at) VALUES (?,?,?,?,?)')
    .run(taskId,'unlinked:'+tool,'','blocked',new Date().toISOString());
}

type Receipt = {tool:string; note_id:string; detail:string; observed_at:string};
export function recordReview(db: LocalBrainDatabase, taskId: string, tool: string, args: unknown, result: unknown) {
  const value = result as {id?:string;notes?:{id:string}[];nextAfter?:string|null;truncated?:boolean};
  const params = args as {after?:string};
  const insert = db.db.prepare('INSERT OR IGNORE INTO hermes_organizer_receipts (task_id,tool,note_id,detail,observed_at) VALUES (?,?,?,?,?)');
  const at = new Date().toISOString();
  // Metadata only: never persist note text, paths, query arguments, tokens, or tool results.
  db.db.exec('SAVEPOINT organizer_receipt');
  try {
    if (tool === 'get_system_status') insert.run(taskId,tool,'','',at);
    if (tool === 'list_notes') {
      if (!params?.after) insert.run(taskId,tool,'',value.notes?.length === 0 && value.nextAfter === null ? 'empty' : 'first_page',at);
      for (const note of value.notes ?? []) insert.run(taskId,tool,note.id,'metadata',at);
    }
    if (tool === 'get_note' && value.id) insert.run(taskId,tool,value.id,value.truncated?'truncated':'body',at);
    db.db.exec('RELEASE organizer_receipt');
  } catch (error) { db.db.exec('ROLLBACK TO organizer_receipt; RELEASE organizer_receipt'); throw error; }
}

export function verifyReview(db: LocalBrainDatabase, taskId: string, output?:string): OrganizerReviewVerification {
  const rows = db.db.prepare('SELECT tool,note_id,detail,observed_at FROM hermes_organizer_receipts WHERE task_id=? ORDER BY observed_at,note_id').all(taskId) as unknown as Receipt[];
  const statusChecked = rows.some(r=>r.tool==='get_system_status');
  const first = rows.find(r=>r.tool==='list_notes'&&!r.note_id);
  const notes = rows.filter(r=>r.tool==='list_notes'&&r.note_id).map(r=>r.note_id);
  const reads = rows.filter(r=>r.tool==='get_note'&&r.note_id);
  const readNoteIds = reads.map(r=>r.note_id);
  const emptyInventory = first?.detail==='empty' && !notes.length && !reads.length;
  const allowed = new Set([...notes,...readNoteIds]);
  const unknownNoteIds = [...new Set((output?.match(/\bnote-\d+-[a-z0-9]+\b/gi)||[]).filter(id=>!allowed.has(id)))].slice(0,20);
  // A nonempty inventory alone is not a content review. At least one actual
  // note must have been read AND referenced in the delivered recommendations.
  const citedRead = readNoteIds.some(id=>output?.includes(id));
  const rejectedUnlinkedTools = rows.filter(r=>r.tool.startsWith('unlinked:')).map(r=>r.tool.slice('unlinked:'.length));
  const enough = statusChecked && Boolean(first) && (emptyInventory || (reads.length>0 && citedRead)) && !unknownNoteIds.length;
  return {status:enough?'verified':rows.some(r=>!r.tool.startsWith('unlinked:'))?'partial':'missing',statusChecked,inventoryChecked:Boolean(first),inventoryNoteCount:notes.length,rejectedUnlinkedTools,readNoteIds:readNoteIds.slice(0,100),truncatedNoteIds:reads.filter(r=>r.detail==='truncated').map(r=>r.note_id).slice(0,100),emptyInventory,unknownNoteIds,lastActivityAt:rows.at(-1)?.observed_at};
}
