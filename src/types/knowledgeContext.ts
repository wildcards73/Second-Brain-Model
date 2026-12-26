import {learningReply} from './learning.ts';
// Only standalone follow-ups qualify. A named topic should start a fresh search.
export function nextStep(text:string){
  const q=text.toLowerCase().trim().replace(/[?.!]+$/,'').replace(/\s+/g,' ');
  return /^(?:and )?(?:next|what(?:'s| is| comes)? next|what(?:'s| is) the next (?:step|topic|thing|item|lesson|one)|what (?:should|do|can|would) (?:i|we) (?:learn|study|do|read|cover|work on) next|what (?:comes|is) after (?:that|it|this)|then what)$/.test(q);
}
export function isFollowUp(text:string){
  return nextStep(text)||learningReply(text)||/^(?:(?:can you |please )?(?:explain|expand on|summarize|clarify) (?:that|this|it)(?: further| in more detail)?|tell me more(?: about (?:it|that))?|continue|why|how so)[?.!]*$/i.test(text.trim());
}
export function contextSources<T extends {id:string}>(question:string,sources:T[],
  citations:{visual?:boolean;sourceId?:string}[],pictureId?:string){
  const visual=citations.some(c=>c.visual)&&pictureId;
  const cited=sources.filter(s=>s.id===visual||citations.some(c=>c.sourceId===s.id));
  if(nextStep(question)&&visual&&cited.some(s=>s.id===visual))return cited.filter(s=>s.id===visual);
  return cited.length?cited:sources;
}
