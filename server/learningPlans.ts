import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {LocalBrainDatabase} from './db.ts';
import type {SecurityManager} from './security.ts';

const key=z.string().min(1).max(512);
const image=z.object({
  target:z.object({id:key,vaultId:key,contentHash:key}),
  index:z.number().int().min(1).max(200)
});
const reference=z.object({
  id:z.string().regex(/^(S[1-8]|V1)$/),label:z.string().max(1600),
  text:z.string().max(1200),image:image.optional()
}).refine(r=>r.id==='V1'?!!r.image:!!r.text.trim()&&!r.image);
const card=z.object({
  prompt:z.string().trim().min(1).max(1000),answer:z.string().trim().min(1).max(8000),
  refs:z.array(reference).min(1).max(9),prerequisite:z.boolean(),
  status:z.enum(['New','Practice','Learning','Complete','Mastered']),
  reviews:z.array(z.object({at:z.number().int().nonnegative(),rating:z.enum(['New','Practice','Learning','Complete','Mastered'])})).max(50).optional(),
  interval:z.number().int().min(0).max(90),due:z.number().int().min(0).max(8640000000000000)
});
const plan=z.object({goal:z.string().trim().min(1).max(120),cards:z.array(card).min(1).max(50)});
export type StudyPlan=z.infer<typeof plan>;
const identity=z.object({id:z.string().uuid(),revision:z.number().int().positive()});
const command=z.discriminatedUnion('action',[
  z.object({action:z.literal('list')}),
  z.object({action:z.literal('open'),id:z.string().uuid()}),
  identity.extend({action:z.literal('delete'),confirmed:z.literal(true)}),
  z.object({action:z.literal('save'),current:identity.optional(),confirmed:z.literal(true),plan})
]);
type Row={id:string;revision:number;payload:string};
export function learningPlans(db:LocalBrainDatabase,security:SecurityManager,vault:string,body:unknown){
  const parsed=command.safeParse(body);
  if(!parsed.success)throw new Error('Check the goal, questions and sources. Plans support up to 50 cards.');
  const req=parsed.data,sql=db.db;
  function read(row:Row){
    return plan.parse(JSON.parse(security.decryptTextIfEncrypted(row.payload)));
  }
  if(req.action==='list'){
    const items=[];
    for(const entry of sql.prepare('SELECT * FROM learning_plans WHERE vault=? ORDER BY updated DESC').iterate(vault)){
      const row=entry as unknown as Row;
      const {goal,cards}=read(row);
      items.push({id:row.id,revision:row.revision,goal,count:cards.length,
        completed:cards.filter(c=>c.status==='Complete'||c.status==='Mastered').length,
        practice:cards.filter(c=>c.status==='Practice').length,
        due:cards.filter(c=>c.status!=='Mastered'&&c.status!=='Complete'&&c.due<=Date.now()).length});
    }
    return {items};
  }
  if(req.action==='open'){
    const row=sql.prepare('SELECT * FROM learning_plans WHERE vault=? AND id=?').get(vault,req.id) as unknown as Row|undefined;
    if(!row)throw new Error('Plan unavailable in this vault.');
    return {id:row.id,revision:row.revision,plan:read(row)};
  }
  const conflict='Plan changed elsewhere. Close and reopen Learning Agent.';
  if(req.action==='delete'){
    if(!sql.prepare('DELETE FROM learning_plans WHERE vault=? AND id=? AND revision=?').run(vault,req.id,req.revision).changes)
      throw new Error(conflict);
    return {deleted:true};
  }
  if(req.plan.cards.some(c=>c.refs.some(r=>r.image&&r.image.target.vaultId!==vault)))
    throw new Error('Image belongs to another vault.');
  const raw=JSON.stringify(req.plan);
  if(Buffer.byteLength(raw)>1024*1024)throw new Error('Plan exceeds 1 MiB. Split it into smaller goals.');
  const payload=security.encryptTextIfActive(raw),updated=new Date().toISOString();
  if(req.current){
    const {id,revision}=req.current;
    if(!sql.prepare('UPDATE learning_plans SET payload=?,updated=?,revision=revision+1 WHERE vault=? AND id=? AND revision=?')
      .run(payload,updated,vault,id,revision).changes)throw new Error(conflict);
    return {id,revision:revision+1};
  }
  const id=randomUUID();
  sql.prepare('INSERT INTO learning_plans(id,vault,revision,updated,payload) VALUES (?,?,1,?,?)').run(id,vault,updated,payload);
  return {id,revision:1};
}
