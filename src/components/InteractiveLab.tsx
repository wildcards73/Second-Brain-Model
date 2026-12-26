import React,{useState} from 'react';
import {practiceLab} from '../types/practiceLab';
const examples=[
  {title:'Purchase rate',task:'Predict the percentage. Then change purchased to 7 and run again.',code:'customers = 10\npurchased = 3\nrate = purchased / customers * 100\nprint(rate)'},
  {title:'Prediction error',task:'Estimate how far below the actual value the prediction falls. This is percentage error for one prediction, not model accuracy.',code:'actual = 425000\npredicted = 398000\nshortfall = actual - predicted\nprint(shortfall)\nprint(shortfall / actual * 100)'}
];
export function InteractiveLab({expanded=false}:{expanded?:boolean}){
  const [lesson,setLesson]=useState(examples[0]);
  const [code,setCode]=useState(lesson.code);
  const [output,setOutput]=useState('');
  const button='rounded-lg border border-cyan-700 bg-cyan-950 px-3 py-2 text-cyan-100';
  return <details open={expanded||undefined} className="rounded-xl border border-cyan-700/50 bg-[#07162a] p-4 text-sm">
    <summary className="cursor-pointer font-semibold text-cyan-200">Interactive Lab · Offline practice</summary>
    <div className="mt-3 space-y-3">
      <p>Practice numeric variables, parentheses, + − * / and print(). This small interpreter has no files, network or terminal. It uses temporary values and starts fresh on each run.</p>
      <div className="flex flex-wrap gap-2">{examples.map(ex=><button type="button" className={button} key={ex.title} onClick={()=>{
        if(code!==lesson.code&&!window.confirm('Replace your edits with this example?'))return;
        setLesson(ex);setCode(ex.code);setOutput('');
      }}>{ex.title}</button>)}</div>
      <p>{lesson.task}</p>
      <textarea className="w-full rounded-lg bg-slate-950 p-3 font-mono" aria-label="Practice code" maxLength={2000} rows={6} spellCheck={false} value={code} onChange={e=>{setCode(e.target.value);setOutput('');}}/>
      <button type="button" className={button} onClick={()=>{try{setOutput(practiceLab(code));}catch(e){setOutput((e as Error).message);}}}>Run locally</button>
      <pre role="status" className="whitespace-pre-wrap break-all text-emerald-200">{output}</pre>
    </div>
  </details>;
}
