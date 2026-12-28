import {roadmapList} from '../src/types/documentQuestionPlan.ts';
import {learningIntent,type LearningMode} from '../src/types/learning.ts';
import {nextStep,startingPoint} from '../src/types/knowledgeContext.ts';

const styles:Record<LearningMode,string>={
  adaptive:'Adaptive: Name the immediate learning topic, then the next major milestone if different. Briefly identify relevant prerequisites and offer a choice between reviewing them and continuing when appropriate.',
  guided:'Guided Learning: Start with evidence-backed prerequisites and supporting topics for the current stage. Suggest one small next action. Check readiness before advancing. If none are indicated, teach the next supported step.',
  main:'Main Path: Name the next main milestone. Mention intervening steps on the path, but omit optional branches unless asked about them.'
};
export function learningGuidance(question:string,mode:LearningMode,visual:boolean,previous?:string){
  const next=nextStep(question);
  if(!next&&!startingPoint(question)&&!learningIntent(question)&&!(previous&&learningIntent(previous)&&/^(?:continue|tell me more|explain that)/i.test(question)))return '';
  return [
    'For instructional material, use headings, numbering, labels, prerequisites and links to distinguish steps, milestones and supporting material. A side branch or dotted line alone does not mean required or optional.',
    'Preserve mandatory steps and safety requirements in every mode. Keep prerequisite wording consistent across turns. Call a listed prerequisite required or optional only when the source supports that distinction. Offer to review it or continue if already familiar. Never infer mastery or completion from discussion. Honor explicit requests over the style default.',
    next&&previous?'Locate the current topic from the previous question and answer. A suggested future topic is not necessarily the current one. Follow the source sequence, not general career advice.':'',
    visual?'Read labels BETWEEN boxes as well as inside them. Check side panels attached to the current topic. Cite [V1] for visual relationships.':'Use only explicit textual ordering and cross-references.',
    'If asked to review prerequisites, focus on them. If asked to continue on the main path, advance from the current topic. Do not assume a prerequisite was satisfied.',
    startingPoint(question)?'':styles[mode],
    startingPoint(question)?'Use the subject named in the previous user question if supplied. Begin by naming that subject. Do not turn document titles or note organization into learning milestones. Suggest one small, beginner-friendly first action based on the cited material. Label your suggested order as advice unless the source specifies it. Do not switch subjects.':'',
    roadmapList(question)?'Interpret the requested count as the first items in path order. Say this is sequence, not a priority ranking. Include intermediate labels on the central line. Exclude related tracks, neighboring roadmaps, navigation and branches. If fewer items are supported, say how many are visible.':'',
    'If the question has multiple plausible readings, state the supported options with citations and ask one short question. If the current topic or desired branch is missing, reply only CLARIFY_STEP. If evidence itself is missing, reply only NOT_FOUND.'
  ].filter(Boolean).join(' ')+' ';
}
