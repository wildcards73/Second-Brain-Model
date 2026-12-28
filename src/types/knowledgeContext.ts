import {learningReply} from './learning.ts';
// Only standalone follow-ups qualify. A named topic should start a fresh search.
export function nextStep(text:string){
  const q=text.toLowerCase().trim().replace(/[?.!]+$/,'').replace(/\s+/g,' ');
  return /^(?:and )?(?:next|what(?:'s| is| comes)? next|what(?:'s| is) the next (?:step|topic|thing|item|lesson|one)|what (?:should|do|can|would) (?:i|we) (?:learn|study|do|read|cover|work on) next|what (?:comes|is) after (?:that|it|this)|then what)$/.test(q);
}
// Match a standalone request for a starting point. Keep explicit new subjects searchable.
export function startingPoint(text:string){
  const q=text.toLowerCase().trim().replace(/[?.!]+$/,'').replace(/\s+/g,' ').replace(/\bwat to\b/g,'way to');
  return /^(?:(?:what(?:'s| is| would be)|which is) (?:the |a |an )?(?:easiest|best|simplest|good) (?:way|place) to (?:get )?(?:start|started|begin)|(?:how|where) (?:do|can|should|would) (?:i|we) (?:get )?(?:start|started|begin)|(?:where|how) to (?:get )?(?:start|started|begin)|what (?:should|can|do) (?:i|we) start with)(?: (?:with (?:this|that|it)|as a beginner|from scratch))?$/.test(q);
}
export function isFollowUp(text:string){
  return startingPoint(text)||nextStep(text)||learningReply(text)||/^(?:(?:can you |please )?(?:explain|expand on|summarize|clarify) (?:that|this|it)(?: further| in more detail)?|tell me more(?: about (?:it|that))?|continue|why|how so)[?.!]*$/i.test(text.trim());
}
export function contextSources<T extends {id:string}>(question:string,sources:T[],
  citations:{visual?:boolean;sourceId?:string}[],pictureId?:string){
  const visual=citations.some(c=>c.visual)&&pictureId;
  const cited=sources.filter(s=>s.id===visual||citations.some(c=>c.sourceId===s.id));
  if(nextStep(question)&&visual&&cited.some(s=>s.id===visual))return cited.filter(s=>s.id===visual);
  return cited.length?cited:sources;
}

type ContextTurn={question:string;replyTo?:number|null;citations:{visual?:boolean;sourceId?:string}[];plan:{picture?:{id:string}}};
function citedIds(turn:ContextTurn){
  return new Set(turn.citations.map(c=>c.visual?turn.plan.picture?.id:c.sourceId).filter(Boolean));
}

// Older chats have no reply pointers. Walk back across short replies only.
// A saved null marks an independent question or a manually scoped source selection.
export function contextIndex(turns:ContextTurn[],question:string,context:string,pinned:boolean){
  const last=turns.length-1;
  if(context.startsWith('turn-')){
    const n=Number(context.slice(5));
    return Number.isInteger(n)&&n>=0&&n<=last?n:-1;
  }
  if(context==='continue')return last;
  if(context!=='auto'||pinned||!isFollowUp(question)||last<0)return -1;
  let topic=last;
  while(isFollowUp(turns[topic].question)){
    const parent=turns[topic].replyTo;
    if(parent===null)break;
    if(topic===0)return -1;
    if(parent!==undefined&&(!Number.isInteger(parent)||parent<0||parent>=topic))return -1;
    topic=parent??topic-1;
  }
  if(topic===last||startingPoint(question))return topic;
  const original=citedIds(turns[topic]);
  const recent=citedIds(turns[last]);
  // Preserve recent progress when it still cites material from this topic.
  return original.size&&![...recent].some(id=>original.has(id))?topic:last;
}
