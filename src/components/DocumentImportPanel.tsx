import { SavedDocuments } from './SavedDocuments';
import { ImageAnalysisPanel } from './ImageAnalysisPanel';
import { isWholeImageRegion, type AnalysisImage, type ImageAnalysisPreview, type ImageFindings } from '../types/imageAnalysis';
import React, { useState } from 'react';
import { FileText, Upload } from 'lucide-react';
import { apiFetch } from '../utils/securityClient';

async function request(route: string, body: object) {
  const result = await apiFetch('/api/documents/' + route, {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)
  });
  const data = await result.json();
  if (!result.ok) throw new Error(data.error || 'Document import failed.');
  return data;
}

type Draft = {duplicate:boolean; name:string; data:string; token:string; text:string; visuals:string[]};
type Props = {onVaultChanged?:()=>void; onOpenVaultNote?:(path:string)=>void};
const button = 'inline-flex items-center gap-2 rounded-lg border border-cyan-500/50 bg-cyan-500/10 px-4 py-2 text-sm font-semibold text-cyan-100 hover:bg-cyan-500/20 disabled:opacity-40';

export function DocumentImportPanel({onVaultChanged,onOpenVaultNote}: Props) {
  const [draft,setDraft] = useState<Draft|null>(null);
  const [index,setIndex] = useState(1);
  const [visual,setVisual] = useState<AnalysisImage|null>(null);
  const [added,setAdded] = useState('');
  const [privateNote,setPrivate] = useState(true);
  const [status,setStatus] = useState('');
  const [error,setError] = useState('');
  const [saved,setSaved] = useState('');
  async function preview(file: File) {
    setError(''); setSaved(''); setIndex(1); setAdded(''); setPrivate(true); setStatus('Extracting text locally…');
    try {
      if (!file.size || file.size > 10485760) throw new Error('Choose a nonempty file up to 10 MiB.');
      const data = await new Promise<string>((resolve,reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = () => reject(new Error('Could not read this file.'));
        reader.readAsDataURL(file);
      });
      const result = await request('preview',{name:file.name, data});
      setDraft({name:file.name,data,token:result.token,text:result.text,visuals:result.visuals,duplicate:result.duplicate});
    } catch (e) { setError((e as Error).message); }
    finally { setStatus(''); }
  }
  async function openVisual() {
    if (!draft || status) return;
    setStatus('Preparing visual locally…'); setError('');
    try {
      const {name,data,token} = draft;
      setVisual(await request('visual',{name,data,token,index}));
    } catch (e) { setError((e as Error).message); }
    finally {setStatus('');}
  }
  function addReview(f:ImageFindings, preview:ImageAnalysisPreview) {
    if (!draft) return;
    const region = preview.region;
    const scope = region && !isWholeImageRegion(region)
      ? 'Crop at '+region.x+', '+region.y+' · '+region.width+'×'+region.height+' of '+region.sourceWidth+'×'+region.sourceHeight
      : 'Whole visual';
    const label = draft.visuals[index-1];
    const findings = [
      'Reviewed AI findings — '+label+' · '+scope,
      preview.model+' · '+preview.preset+' · '+preview.at,
      f.title, f.summary, f.visibleText && 'Visible text: '+f.visibleText,
      ...f.observations.map(line=>'Observation: '+line),
      ...f.interpretation.map(line=>'Interpretation (unverified): '+line),
      ...f.limitations.map(line=>'Limitation: '+line)
    ].filter(Boolean).join('\n');
    const text = [draft.text,findings].filter(Boolean).join('\n\n');
    if(text.length>150000) throw new Error('This addition exceeds 150,000 characters. Shorten the findings or draft.');
    setDraft({...draft,text}); setAdded(label+' findings added to the end of the draft.'); setVisual(null);
  }
  async function save() {
    if (!draft || status) return;
    if(draft.duplicate && !window.confirm('An identical attachment already exists. Save a separate note using that original?')) return;
    setError(''); setStatus('Saving to Sources…');
    try {
      const result = await request('save',{...draft,confirmed:true,privateNote});
      setDraft(null); setSaved(result.relativePath); onVaultChanged?.();
    } catch (e) { setError((e as Error).message); }
    finally { setStatus(''); }
  }
  if(visual && draft) return <ImageAnalysisPanel documentVisual={{image:visual,onBack:()=>setVisual(null),onAdd:addReview}}/>;
  return <section className="mx-auto max-w-5xl rounded-xl border border-cyan-500/25 bg-[#071321] p-5 space-y-4 text-sm text-slate-300">
    <h2 className="flex items-center gap-2 text-lg font-semibold text-white"><FileText size={20} className="text-cyan-300"/>Import a document</h2>
    {!draft && <>
      <p>Extract text on this computer from a PDF, Word (.docx) or UTF-8 text file. Review it before saving the note and original in Sources.</p>
      <div className="rounded-xl border border-dashed border-cyan-500/35 bg-[#040d1b] p-6 text-center space-y-3">
        <label className={button+' cursor-pointer focus-within:ring-2 focus-within:ring-cyan-300'}><Upload size={16}/>Choose document
          <input className="sr-only" type="file" accept=".pdf,.docx,.txt" disabled={!!status} onChange={event=>{
            const file=event.target.files?.[0]; event.target.value=''; if(file) void preview(file);
          }}/>
        </label>
        <p className="text-xs text-slate-400">Up to 10 MiB, 150,000 characters and 200 PDF pages. Scanned PDF pages can be reviewed with local vision.</p>
      </div>
      <SavedDocuments onOpenVaultNote={onOpenVaultNote}/>
    </>}
    {draft && <>
      <h3 className="break-all font-semibold text-cyan-100">{draft.name}</h3>
      {draft.duplicate && <p role="status" className="text-amber-200">An identical attachment already exists. Saving creates another note. Discard this preview to browse saved documents.</p>}
      <p>Check reading order and missing text. Word imports include the document body. Preview expires after 15 minutes.</p>
      {draft.visuals.length>0 ? <div className="space-y-2 rounded-lg border border-cyan-500/25 bg-[#040d1b] p-4">
        <h4 className="font-semibold text-white">Visual review</h4>
        <p className="text-xs">{draft.visuals.length} {/\.pdf$/i.test(draft.name)?'PDF page(s)':'embedded picture(s)'}. Open one to inspect or crop it. Local AI runs only after confirmation.</p>
        <div className="flex flex-wrap gap-2">
          <select aria-label="Document visual" value={index} disabled={!!status} onChange={e=>setIndex(Number(e.target.value))}
            className="min-w-0 max-w-full rounded-lg bg-slate-900 p-2 text-white border border-slate-600">
            {draft.visuals.map((label,i)=><option key={i} value={i+1}>{label}</option>)}
          </select>
          <button type="button" className={button} disabled={!!status} onClick={openVisual}>Open visual</button>
        </div>
        {added && <p role="status" className="text-emerald-300">{added}</p>}
      </div> : /\.docx$/i.test(draft.name) && <p>No supported embedded pictures found. Export native Word charts as PDF for visual review.</p>}
      {!draft.text && <p className="text-amber-200">No text in the draft. Add visual findings or type a description before saving.</p>}
      <label className="block">Review extracted text · {draft.text.length.toLocaleString()} characters
        <textarea value={draft.text} onChange={event=>setDraft({...draft,text:event.target.value})} disabled={!!status} maxLength={150000}
          className="mt-2 block h-[40vh] w-full rounded-lg border border-cyan-500/30 bg-[#040d1b] p-4 text-slate-100 leading-6"/>
      </label>
      <label className="flex gap-2 items-start"><input type="checkbox" className="mt-1" disabled={!!status} checked={privateNote} onChange={event=>setPrivate(event.target.checked)}/>
        Keep the note local-only under vault privacy rules. The original stays on disk unencrypted, including any text you remove.</label>
      <div className="flex flex-wrap gap-3"><button className={button} disabled={!!status || !draft.text.trim()} onClick={save}>Approve &amp; save to Sources</button>
        <button disabled={!!status} onClick={()=>{setDraft(null);setError('');}}>Discard preview</button></div>
    </>}
    {status && <p role="status">{status}</p>}
    {error && <p role="alert" className="text-amber-300">{error}</p>}
    {saved && <p role="status" className="text-emerald-300 break-all">Saved {saved} {onOpenVaultNote && <button className="underline ml-2" onClick={()=>onOpenVaultNote(saved)}>Open note</button>}</p>}
  </section>;
}
