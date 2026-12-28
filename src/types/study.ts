import type {StudyPlan} from '../../server/learningPlans.ts';
export type Card=StudyPlan['cards'][number];
export type Seed={vault:string;question:string;answer:string;refs:Card['refs']};
export function draftCards(seed:Seed):Card[]{
  const cards:Card[]=[];
  for(const line of seed.answer.split(/\n+/)){
    const refs=seed.refs.filter(r=>line.includes('['+r.id+']'));
    if(!refs.length)continue;
    const answer=line.trim();
    const prerequisite=/\b(pre-?requisites?|before starting|required first)\b/i.test(answer);
    const topic=answer.match(/\*\*([^*]+)\*\*/)?.[1];
    const cue=answer.replace(/\[(?:S[1-8]|V1)\]/g,'').replace(/^[*#\s-]+/,'').trim();
    const prompt=topic&&cue.replaceAll(topic,'').length>12
      ?'Fill in the blank — '+cue.replaceAll(topic,'_____').replaceAll('**','')
      :seed.question+' ('+refs.map(r=>r.id).join(', ')+')';
    cards.push({prompt:prompt.slice(0,1000),answer,refs,prerequisite,status:'New',due:0,interval:0});
  }
  if(!cards.length&&seed.answer.trim()&&seed.refs.length)
    cards.push({prompt:seed.question,answer:seed.answer,refs:seed.refs,prerequisite:false,status:'New',due:0,interval:0});
  return cards.sort((a,b)=>Number(b.prerequisite)-Number(a.prerequisite));
}
export function assess(card:Card,status:Card['status'],now=Date.now()):Card{
  const interval=status==='Learning'?Math.min(90,card.interval?card.interval*3:1):0;
  const due=status==='Practice'?now+600000:interval?now+interval*86400000:0;
  return {...card,status,interval,due,reviews:[...(card.reviews??[]),{at:now,rating:status}].slice(-50)};
}
export function finished(c:Card){return c.status==='Complete'||c.status==='Mastered';}
export function nextCard(cards:Card[],now=Date.now()){
  const due=cards.findIndex(c=>!finished(c)&&c.due<=now);
  if(due>=0)return due;
  return cards.reduce((best,c,i)=>!finished(c)&&(best<0||cards[best].due>c.due)?i:best,-1);
}
