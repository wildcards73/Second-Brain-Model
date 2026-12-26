export const learningModes=['adaptive','guided','main'] as const;
export type LearningMode=typeof learningModes[number];
export const learningNames:Record<LearningMode,string>={
  adaptive:'Adaptive',guided:'Guided Learning',main:'Main Path'
};

export function isLearningMode(value:unknown):value is LearningMode{
  return learningModes.some(m=>m===value);
}

// Only recognize short replies. Named subjects still use normal source discovery.
export function learningReply(text:string){
  return /^(?:please )?(?:(?:review|explain|show|cover|start with|go over)(?: me)? (?:the |these |those )?(?:pre-?requisites|requirements|basics|supporting topics)|(?:continue|follow|stay|move on)(?: along| on| with)? (?:the )?main path|(?:the )?(?:main path|pre-?requisites)|what (?:are|were) (?:the |its )?pre-?requisites|what (?:should|do) i (?:know|learn) first|i (?:already )?know (?:that|these|those))(?: please)?[.!?]*$/i.test(text.trim());
}

export function learningIntent(question:string){
  return learningReply(question)||/\b(learn\w*|stud(y|ying)|teach|pre-?requisites?|road\s*maps?|next (?:step|lesson|topic|milestone)|first step|step[ -]by[ -]step|walk me through|instructions|procedure|training|tutorial|lesson|syllabus|curriculum|how (?:do|should|can) (?:i|we)|what (?:comes|is) after)\b/i.test(question);
}
