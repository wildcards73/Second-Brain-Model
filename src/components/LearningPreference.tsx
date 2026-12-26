import React,{useState} from 'react';
import {isLearningMode,learningModes,learningNames,type LearningMode} from '../types/learning';

const key='second-brain.learning-mode.v1';
const hints:Record<LearningMode,string>={
  adaptive:'Show the next topic and relevant prerequisites. Ask when the path is unclear.',
  guided:'Check prerequisites and explain supporting topics before advancing.',
  main:'Follow the main milestones and keep required steps in view.'
};
export function useLearningPreference(){
  const [learning,change]=useState<LearningMode>(()=>{
    try{const saved=localStorage.getItem(key);if(isLearningMode(saved))return saved;}catch{}
    return 'adaptive';
  });
  const [temporary,setTemporary]=useState(false);
  function choose(value:string){
    if(!isLearningMode(value))return;
    change(value);
    try{localStorage.setItem(key,value);setTemporary(false);}
    catch{setTemporary(true);}
  }
  return {learning,choose,temporary,restore:change};
}

export function LearningPreference({preference,disabled,onChange}:{
  preference:ReturnType<typeof useLearningPreference>;disabled?:boolean;onChange?:()=>void
}){
  return <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
    <label>Learning <select aria-label="Learning preference" className="max-w-full rounded-lg border border-slate-700 bg-[#040d1b] p-2 text-sm text-white"
      value={preference.learning} disabled={disabled} onChange={e=>{preference.choose(e.target.value);onChange?.();}}>
      {learningModes.map(m=><option key={m} value={m}>{learningNames[m]}</option>)}
    </select></label>
    <span className="flex-1 min-w-48">{hints[preference.learning]} {preference.temporary?'Storage unavailable. Temporary choice.':''}</span>
  </div>;
}
