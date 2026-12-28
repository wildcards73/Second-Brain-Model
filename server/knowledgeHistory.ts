import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {LocalBrainDatabase} from './db.ts';
import type {SecurityManager} from './security.ts';
import {learningModes} from '../src/types/learning.ts';

const id=z.string().min(1).max(512);
const page=z.number().int().min(1).max(200);
const source=z.object({
  id,vaultId:id,contentHash:id,title:z.string().max(1024),path:z.string().max(2048),
  document:z.boolean(),pdf:z.boolean(),visuals:z.array(z.string().max(256)).max(200)
});
const turn=z.object({
  replyTo:z.number().int().min(0).max(98).nullable().optional(),
  question:z.string().min(1).max(1000),answer:z.string().max(8000),model:id,
  learning:z.enum(learningModes),clarify:z.boolean().optional(),
  citations:z.array(z.object({
    id:z.string().regex(/^(S[1-8]|V1)$/),page,text:z.string().max(1200),
    visual:z.boolean().optional(),sourceId:id.optional()
  })).max(9),
  plan:z.object({
    sources:z.array(source).min(1).max(3),count:z.number().int().min(0).max(8),
    picture:z.object({id,index:page}).optional(),partial:z.boolean()
  })
});
const snapshot=z.object({
  title:z.string().trim().min(1).max(120),learning:z.enum(learningModes),
  turns:z.array(turn).min(1).max(100)
});
const identity=z.object({id:z.string().uuid(),revision:z.number().int().positive()});
const command=z.discriminatedUnion('action',[
  z.object({action:z.literal('list'),query:z.string().max(200).default('')}),
  z.object({action:z.literal('open'),id:z.string().uuid()}),
  identity.extend({action:z.literal('delete'),confirmed:z.literal(true)}),
  z.object({action:z.literal('save'),current:identity.optional(),confirmed:z.literal(true),chat:snapshot})
]);

type Row={id:string;revision:number;updated:string;payload:string};
export function knowledgeHistory(db:LocalBrainDatabase,security:SecurityManager,vault:string,body:unknown){
  const parsed=command.safeParse(body);
  if(!parsed.success)throw new Error('Invalid chat request. Use a title of 1–120 characters and at most 100 exchanges.');
  const req=parsed.data;
  const sql=db.db;
  function read(row:Row){
    const value=snapshot.safeParse(JSON.parse(security.decryptTextIfEncrypted(row.payload)));
    if(!value.success)throw new Error('Cannot read the saved chat.');
    return value.data;
  }
  const conflict='Chat changed or was deleted. Reopen it from history or save a copy.';
  if(req.action==='list'){
    const query=req.query.trim().toLowerCase();
    const items=[];
    const rows=sql.prepare('SELECT * FROM knowledge_chats WHERE vault=? ORDER BY updated DESC').iterate(vault);
    for(const entry of rows){
      const row=entry as unknown as Row;
      const {title,turns}=read(row);
      if(query&&!title.toLowerCase().includes(query)&&!turns.some(t=>
        t.question.toLowerCase().includes(query)||t.answer.toLowerCase().includes(query)))continue;
      items.push({id:row.id,revision:row.revision,updated:row.updated,title,count:turns.length});
    }
    return {items};
  }
  if(req.action==='open'){
    const row=sql.prepare('SELECT * FROM knowledge_chats WHERE vault=? AND id=?').get(vault,req.id) as unknown as Row|undefined;
    if(!row)throw new Error('Chat unavailable in the active vault.');
    return {id:row.id,revision:row.revision,chat:read(row)};
  }
  if(req.action==='delete'){
    const result=sql.prepare('DELETE FROM knowledge_chats WHERE vault=? AND id=? AND revision=?').run(vault,req.id,req.revision);
    if(!result.changes)throw new Error(conflict);
    return {deleted:true};
  }
  for(const [index,t] of req.chat.turns.entries()){
    if(typeof t.replyTo==='number'&&t.replyTo>=index)throw new Error('Invalid chat reply reference.');
    const {sources,picture}=t.plan;
    if(sources.some(s=>s.vaultId!==vault))throw new Error('Chat belongs to a different vault.');
    if(picture&&!sources.find(s=>s.id===picture.id)?.visuals[picture.index-1])
      throw new Error('Invalid visual reference.');
    if(t.citations.some(c=>c.id==='V1'?(!c.visual||!picture||c.page!==picture.index||c.text):
      (c.visual||!sources.some(s=>s.id===c.sourceId))))throw new Error('Invalid chat citation.');
  }
  const raw=JSON.stringify(req.chat);
  if(Buffer.byteLength(raw)>4*1024*1024)throw new Error('Chat exceeds 4 MiB. Start another chat.');
  const payload=security.encryptTextIfActive(raw);
  const updated=new Date().toISOString();
  if(req.current){
    const {id,revision}=req.current;
    const result=sql.prepare('UPDATE knowledge_chats SET payload=?,updated=?,revision=revision+1 WHERE vault=? AND id=? AND revision=?')
      .run(payload,updated,vault,id,revision);
    if(!result.changes)throw new Error(conflict);
    return {id,revision:revision+1};
  }
  const key=randomUUID();
  sql.prepare('INSERT INTO knowledge_chats(id,vault,revision,updated,payload) VALUES (?,?,1,?,?)').run(key,vault,updated,payload);
  return {id:key,revision:1};
}
