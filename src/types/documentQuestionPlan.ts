export type QuestionMode='auto'|'text'|'visual';

export function roadmapList(question:string){
  return /\broad\s*maps?\b/i.test(question)&&/\b(?:top|first|frist)\s+(?:\d{1,2}|two|three|four|five|six|seven|eight|nine|ten)\b/i.test(question)
    && !/\b(related|tracks|ranked|important|popular|priority|best|recommended)\b/i.test(question);
}

export function roadmapStart(question:string){
  return /\broad\s*maps?\b/i.test(question) &&
    (roadmapList(question)||/\b(first|frist|begin\w*|start\w*|initial|step\s*1)\b/i.test(question)) &&
    !/\b(menu|navigation|header|footer|login|log in|sign up|button)\b/i.test(question);
}

export function hasSiteHeader(text:string){
  return /\blog\s*in\s+sign\s*up\b/i.test(text.slice(0,300)) &&
    /\b(members|sign up free|all roadmaps|ai tutor)\b/i.test(text);
}

// A roadmap mention in a site menu or related links is weak evidence of a starting node.
function startScore(text:string){
  const header=hasSiteHeader(text);
  const start=/\b(start here|begin here|step\s*1\b|first step|starting point)\b/i.test(text);
  const path=/[→↓➜]|\b(prerequisites|fundamentals|getting started|introduction to|basics)\b/i.test(text);
  const entry=/\b(introduction|overview|getting started)\b/i.test(text);
  const structure=/\b(pre[- ]?requisites|fundamentals|basics)\b/i.test(text);
  if(entry&&structure&&!header)return 15;
  if(start)return 12;
  if(path&&!header)return 6;
  if(header)return -8;
  if(/\brelated roadmaps\b/i.test(text))return -2;
  return 0;
}

// One-based indexes match the saved-document renderer. Zero means text only.
export function suggestedVisual(question:string,pages:string[],pdf:boolean,count:number,
  mode:QuestionMode,onlyPage?:number,current=1){
  if(!count||mode==='text')return 0;
  const explicit=pdf?Number(question.match(/\b(?:page|p\.?)\s*(\d+)\b/i)?.[1]):0;
  const fixed=onlyPage||(explicit>=1&&explicit<=count?explicit:0);
  const scanned=fixed?!pages[fixed-1]?.trim():!pages.some(p=>p.trim());
  const visual=/\b(road\s*maps?|diagrams?|charts?|graphs?|flowcharts?|figures?|tables?|layouts?|arrows?|paths?|timelines?|colou?rs?|pictures?|images?|photos?|illustrations?|screenshots?|scans?|visuals?|top|bottom|left|right)\b/i;
  if(mode==='auto'&&!scanned&&!visual.test(question))return 0;
  if(!pdf)return current;
  if(fixed)return fixed;
  const words=(text:string)=>new Set(text.toLowerCase().replace(/road\s*maps?\b/g,'roadmap').match(/[\p{L}\p{N}]+/gu)||[]);
  const terms=[...words(question)].filter(t=>t.length>2&&!/^(what|the|and|for|how|does|this|that|which|where|first|frist|thing|are|from|show|with)$/.test(t));
  const start=roadmapStart(question);
  const relevant=start?terms.filter(t=>!/^(top|items?|three|steps?|topics?)$/.test(t)):terms;
  let best=current,high=start?-Infinity:0;
  pages.forEach((text,i)=>{
    const tokens=words(text);
    const score=relevant.reduce((n,t)=>n+(tokens.has(t)?(visual.test(t)?3:1):0),0)+(start?startScore(text):0);
    if(score>high){best=i+1;high=score;}
  });
  return best;
}
