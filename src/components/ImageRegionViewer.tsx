import React, { useRef, useState } from 'react';
import { ZoomIn, ZoomOut, Scan } from 'lucide-react';
import { analysisRenderSize, type AnalysisImage, type ImageRegion, type ImageRegionInput } from '../types/imageAnalysis';

const button='inline-flex items-center justify-center gap-1 rounded-md border border-cyan-500/35 px-2.5 py-1.5 text-xs text-cyan-100 hover:border-cyan-300 disabled:opacity-40';

export async function prepareAnalysisRegion(image:AnalysisImage,selection:ImageRegion|null,maxSide:number|null):Promise<ImageRegionInput|undefined>{
  // Browser image decoding uses the same displayed orientation as the viewer.
  const source=new Image();
  source.src='data:'+image.mimeType+';base64,'+image.data;
  await source.decode();
  const region=selection??{x:0,y:0,width:source.naturalWidth,height:source.naturalHeight,sourceWidth:source.naturalWidth,sourceHeight:source.naturalHeight};
  if(source.naturalWidth!==region.sourceWidth||source.naturalHeight!==region.sourceHeight||region.width<1||region.height<1||
    region.x<0||region.y<0||region.x+region.width>source.naturalWidth||region.y+region.height>source.naturalHeight)throw new Error('Select a valid image region.');
  const size=analysisRenderSize(region.width,region.height,maxSide);
  const resized=size.width!==region.width||size.height!==region.height;
  if(!selection&&!resized)return undefined;
  const canvas=document.createElement('canvas');canvas.width=size.width;canvas.height=size.height;
  const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Image cropping is unavailable.');
  ctx.drawImage(source,region.x,region.y,region.width,region.height,0,0,size.width,size.height);
  const data=canvas.toDataURL('image/png').split(',')[1]||'';
  if(!data||data.length>4*Math.ceil(5*1024*1024/3))throw new Error('Analysis copy exceeds 5 MiB. Choose Balanced resolution or a smaller region.');
  return {...region,...(resized?{renderWidth:size.width,renderHeight:size.height}:{}),data};
}

export function regionBetween(a:{x:number;y:number},b:{x:number;y:number},sourceWidth:number,sourceHeight:number):ImageRegion{
  const clamp=(v:number,n:number)=>Math.max(0,Math.min(n,Math.round(v)));
  const x=Math.min(clamp(Math.min(a.x,b.x),sourceWidth),sourceWidth-1);
  const y=Math.min(clamp(Math.min(a.y,b.y),sourceHeight),sourceHeight-1);
  const right=clamp(Math.max(a.x,b.x),sourceWidth),bottom=clamp(Math.max(a.y,b.y),sourceHeight);
  return {x,y,width:Math.max(1,right-x),height:Math.max(1,bottom-y),sourceWidth,sourceHeight};
}

/** Zoom only changes the viewport; the selected region and analysis resolution determine the model input. */
export function ImageRegionViewer({image,region,onRegion,disabled}:{image:AnalysisImage;region:ImageRegion|null;onRegion:(r:ImageRegion|null)=>void;disabled?:boolean}){
  const [zoom,setZoom]=useState(100);
  const [dimensions,setDimensions]=useState<{width:number;height:number}|null>(null);
  const [selecting,setSelecting]=useState(false);
  const img=useRef<HTMLImageElement>(null);
  const start=useRef<{x:number;y:number}|null>(null);
  function position(e:React.PointerEvent){
    const rect=img.current?.getBoundingClientRect();
    if(!rect||!dimensions||!rect.width||!rect.height)return null;
    return {x:(e.clientX-rect.left)/rect.width*dimensions.width,y:(e.clientY-rect.top)/rect.height*dimensions.height};
  }
  const update=(key:'x'|'y'|'width'|'height',raw:string)=>{
    if(!region||!dimensions)return;
    const n=Math.round(Number(raw));if(!Number.isFinite(n))return;
    const next={...region};
    next[key]=Math.max(key==='width'||key==='height'?1:0,n);
    next.x=Math.min(dimensions.width-1,next.x);next.y=Math.min(dimensions.height-1,next.y);
    next.width=Math.min(dimensions.width-next.x,next.width);next.height=Math.min(dimensions.height-next.y,next.height);
    onRegion(next);
  };
  return <div className="space-y-2">
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={button} disabled={zoom<=100} onClick={()=>setZoom(z=>Math.max(100,z-50))} aria-label="Zoom out"><ZoomOut className="size-4"/></button>
      <button type="button" className={button} onClick={()=>setZoom(100)}>{zoom===100?'Fit':zoom+'%'}</button>
      <button type="button" className={button} disabled={zoom>=400} onClick={()=>setZoom(z=>Math.min(400,z+50))} aria-label="Zoom in"><ZoomIn className="size-4"/></button>
      <button type="button" className={button+(selecting?' bg-cyan-500/20':'')} disabled={disabled||!dimensions} aria-pressed={selecting} onClick={()=>{
        setSelecting(v=>!v);
        if(!selecting&&!region&&dimensions)onRegion({x:0,y:0,width:dimensions.width,height:dimensions.height,sourceWidth:dimensions.width,sourceHeight:dimensions.height});
      }}><Scan className="size-4"/>{selecting?'Finish selection':'Select region'}</button>
      {region&&<button type="button" className={button} disabled={disabled} onClick={()=>{onRegion(null);setSelecting(false);}}>Whole image</button>}
    </div>
    <div className="max-h-[28rem] overflow-auto rounded border border-slate-700 bg-[#020712]">
      <div className="relative mx-auto" style={{width:zoom+'%',maxWidth:zoom===100?'100%':undefined,cursor:selecting&&!disabled?'crosshair':'default',touchAction:selecting?'none':'auto'}}
        onPointerDown={e=>{if(!selecting||disabled||e.button!==0)return;const p=position(e);if(!p)return;start.current=p;e.currentTarget.setPointerCapture(e.pointerId);e.preventDefault();}}
        onPointerMove={e=>{if(!start.current||!dimensions||disabled)return;const p=position(e);if(p)onRegion(regionBetween(start.current,p,dimensions.width,dimensions.height));}}
        onPointerUp={e=>{if(!start.current)return;const p=position(e);if(p&&dimensions&&!disabled)onRegion(regionBetween(start.current,p,dimensions.width,dimensions.height));start.current=null;}}
        onPointerCancel={()=>{start.current=null;}}>
        <img ref={img} alt="Selected source image" src={'data:'+image.mimeType+';base64,'+image.data} draggable={false} onLoad={e=>setDimensions({width:e.currentTarget.naturalWidth,height:e.currentTarget.naturalHeight})} className="block w-full h-auto select-none"/>
        {dimensions&&region&&<div aria-hidden="true" className="pointer-events-none absolute border-2 border-cyan-300 bg-cyan-400/10 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" style={{left:region.x/dimensions.width*100+'%',top:region.y/dimensions.height*100+'%',width:region.width/dimensions.width*100+'%',height:region.height/dimensions.height*100+'%'}}/>}
      </div>
    </div>
    {dimensions&&<p className="text-xs text-slate-400">{dimensions.width} × {dimensions.height} px{region?' · Selected '+region.width+' × '+region.height+' px':' · Whole image'}</p>}
    {region&&<div className="space-y-1">
      <p className="text-xs text-cyan-200">Drag over the image or adjust the region. Only these pixels will be analyzed.</p>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">{(['x','y','width','height'] as const).map(key=><label key={key} className="text-xs text-slate-400">{key==='x'?'Left (px)':key==='y'?'Top (px)':key==='width'?'Width (px)':'Height (px)'}<input aria-label={'Region '+key} type="number" min={key==='x'||key==='y'?0:1} disabled={disabled} value={region[key]} onChange={e=>update(key,e.target.value)} className="mt-1 w-full rounded border border-slate-700 bg-[#040d1b] px-2 py-1 text-white"/></label>)}</div>
    </div>}
  </div>;
}
