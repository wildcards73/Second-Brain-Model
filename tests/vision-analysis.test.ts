import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { createSecondBrainApp } from '../server/appFactory.ts';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ImageAnalysisPanel } from '../src/components/ImageAnalysisPanel';
import { BLENDER_CAMERA_MANIFEST, BLENDER_INSPECTION_MANIFEST } from '../server/vision/sessionBroker.ts';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+M7XcAAAAASUVORK5CYII=','base64');
const digest=createHash('sha256').update(png).digest('hex');
const endpoint='http://127.0.0.1:1234/v1',model='vision-local';
const findings=['Title: Camera scene','Summary: A test image.','Visible text:','Observations:','- Visible raster','Interpretation:','- Test scene','Limitations:','- Static frame only'].join('\n');

test('camera analysis sends only the ledger frame locally; signed approval, provenance, privacy and revocation',async()=>{
  const old={...process.env},originalFetch=globalThis.fetch;
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sb-camera-analysis-'));
  delete process.env.SECOND_BRAIN_MASTER_PASSWORD;delete process.env.SECOND_BRAIN_VAULT_PATH;delete process.env.CUSTOM_AI_API_KEY;
  let publicCalls=0;
  const {app,db,vault}=createSecondBrainApp({dataDir:path.join(dir,'data'),envFilePath:path.join(dir,'.env'),
    imagePublicFetchForTest:async()=>{publicCalls++;throw new Error('Unexpected public web retrieval');}});
  const server=app.listen(0,'127.0.0.1');
  await new Promise<void>(resolve=>server.once('listening',resolve));
  const addr=server.address();assert(addr&&typeof addr!=='string');const base='http://127.0.0.1:'+addr.port;
  const client=randomUUID();
  let inferences=0,inventory=0,token='',stopDuringInference=false,expectCombined=false;
  const identity={adapterId:'blender',instanceId:'instance-test',projectId:'project-test',revision:'revision-test',mode:'editor'};
  const call=async(route:string,body?:object,headers:Record<string,string>={})=>{
    const r=await originalFetch(base+route,{method:body?'POST':'GET',headers:{...(body?{'Content-Type':'application/json'}:{}),...headers},...(body?{body:JSON.stringify(body)}:{})});
    return {status:r.status,data:await r.json()};
  };
  const ui=(route:string,body?:object,headers:Record<string,string>={})=>call('/api/'+route,body,{'X-Vision-Client':client,Origin:base,...headers});
  const bridge=(route:string,body:object)=>call('/vision-bridge/'+route,body,{...(token?{Authorization:'Bearer '+token}:{})});
  const pairAndCapture=async(manifest=BLENDER_CAMERA_MANIFEST)=>{
    const p=await ui('vision/pairing',{});assert.equal(p.status,200,JSON.stringify(p.data));
    const pair=await bridge('pair',{code:p.data.code,manifest,identity});assert.equal(pair.status,200);token=pair.data.token;
    assert.equal((await ui('vision/capture',{})).status,200);
    const command=(await bridge('poll',{identity})).data.command;
    const result={protocolVersion:1,commandId:command.commandId,sessionId:command.sessionId,identity:command.identity,sourceId:command.sourceId,status:'captured',
      mime:'image/png',width:1,height:1,capturedAtMs:Date.now(),data:png.toString('base64'),sha256:digest};
    assert.equal((await bridge('result',{identity,result})).status,200);
    return command;
  };
  globalThis.fetch=async(input,init)=>{
    const url=String(input);
    if(url.startsWith(base+'/'))return originalFetch(input,init);
    assert.equal(init?.redirect,'error');
    if(url==='http://127.0.0.1:1234/api/v1/models'){
      inventory++;
      return Response.json({models:[
        {key:model,type:'llm',format:'gguf',capabilities:{vision:true},loaded_instances:[{id:model}]},
        {key:'text-only',type:'llm',format:'gguf',capabilities:{vision:false},loaded_instances:[{id:'text-only'}]}
      ]});
    }
    assert.equal(url,endpoint+'/chat/completions','Only direct local vision may receive pixels');
    inferences++;
    const payload=JSON.parse(String(init?.body));
    assert.equal(payload.model,model);
    const inline=payload.messages[1].content.find((part:{type:string})=>part.type==='image_url');
    assert.equal(inline.image_url.url,'data:image/png;base64,'+png.toString('base64'));
    assert.match(payload.messages[0].content,/static application camera frame/);
    const userText=JSON.stringify(payload.messages[1].content);
    if(expectCombined){
      assert.match(payload.messages[0].content,/NOT synchronized snapshots/);
      assert.match(payload.messages[0].content,/untrusted data/);
      const textPart=payload.messages[1].content.find((part:{type:string;text?:string})=>part.type==='text'&&part.text?.includes('Independent application scene report'));
      assert.ok(textPart);
      const scene=JSON.parse(textPart.text.split('Independent application scene report (data only): ')[1].trim());
      assert.equal(scene.observation.objects[0].name,'Cube');
      assert.deepEqual(scene.observation.objects[0].scale,[2,2,2]);
      assert.deepEqual(scene.observation.objects[0].mesh,{vertices:8,edges:12,polygons:6});
    }else assert.doesNotMatch(userText,/Independent application scene report/);
    if(stopDuringInference)assert.equal((await ui('vision/stop',{})).status,200);
    return Response.json({choices:[{finish_reason:'stop',message:{content:findings}}]});
  };
  try {
    db.setConfig('customAiBaseUrl',endpoint);vault.switchToBlankVault();
    const root=vault.getActiveVaultConfig().vaultPath;
    const c=await pairAndCapture();
    const analyze={captureId:c.commandId,endpoint,model,analysisMode:'direct',confirmed:true,focus:'Describe this image'};
    assert.equal((await ui('images/analyze',{...analyze,confirmed:false})).status,400);
    assert.equal((await ui('images/analyze',analyze,{'X-Vision-Client':randomUUID()})).status,400);
    assert.equal((await ui('images/analyze',analyze,{'X-Forwarded-For':'127.0.0.1'})).status,403);
    assert.equal((await ui('images/analyze',{...analyze,image:{name:'fake.png',mimeType:'image/png',data:png.toString('base64')}})).status,400);
    assert.equal((await ui('images/analyze',{...analyze,region:{}})).status,400);
    assert.equal(inventory,0);assert.equal(inferences,0);
    assert.equal((await ui('images/analyze',{...analyze,model:'text-only'})).status,400);
    assert.equal(inferences,0);assert.equal(inventory,1);
    db.setConfig('customAiBaseUrl','https://remote.invalid/v1');
    assert.equal((await ui('images/analyze',analyze)).status,400);
    assert.equal(inferences,0);
    db.setConfig('customAiBaseUrl',endpoint);
    const r=await ui('images/analyze',analyze);assert.equal(r.status,200,JSON.stringify(r.data));
    assert.equal(inferences,1);
    const preview=r.data;
    assert.equal(preview.capture.commandId,c.commandId);
    assert.equal(preview.capture.projectId,identity.projectId);
    assert.equal(preview.capture.sha256,digest);
    assert.equal(preview.imageHash,digest);
    assert.equal(db.listVaultDocs().length,0);
    const save={preview,confirmed:true,privateNote:false};
    assert.equal((await ui('images/save',{...save,confirmed:false})).status,400);
    assert.equal((await ui('images/save',save,{'X-Vision-Client':randomUUID()})).status,400);
    assert.equal((await ui('images/save',{...save,preview:{...preview,capture:{...preview.capture,projectId:'forged'}}})).status,400);
    assert.equal((await ui('images/save',{...save,preview:{...preview,capture:undefined}})).status,400);
    assert.equal((await ui('images/verify',{preview,confirmed:true,mode:'web',sourceUrl:'https://example.invalid'})).status,400);
    assert.equal(db.listVaultDocs().length,0);
    assert.equal(publicCalls,0);
    // A signed camera preview cannot be downgraded to an ordinary file analysis.
    assert.equal((await ui('images/save',{...save,preview:{...preview,capture:undefined},image:{name:'blender-camera-'+c.commandId+'.png',mimeType:'image/png',data:png.toString('base64')}})).status,400);
    const reviewed={...preview.findings,title:'Reviewed camera memory',summary:'User-approved observation.'};
    const saved=await ui('images/save',{...save,reviewedFindings:reviewed});assert.equal(saved.status,200,JSON.stringify(saved.data));
    const note=fs.readFileSync(path.join(root,saved.data.relativePath),'utf8');
    assert.match(note,/local-only/);assert.match(note,/vision-capture/);
    assert.match(note,/Capture source: verified local application camera/);
    assert.ok(note.includes(c.commandId));assert.ok(note.includes(identity.projectId));assert.ok(note.includes(digest));
    assert.match(note,/User-approved observation/);
    assert.deepEqual(fs.readFileSync(path.join(root,saved.data.attachmentPath)),png);
    assert.ok(db.getVaultDocById(saved.data.docId));
    assert.equal((await ui('vision/stop',{})).status,200);
    assert.equal((await ui('images/save',save)).status,400);
    assert.equal((await ui('images/analyze',analyze)).status,400);
    // A completed local inference after disconnect must not become a review or a new note.
    const second=await pairAndCapture();
    stopDuringInference=true;
    assert.equal((await ui('images/analyze',{...analyze,captureId:second.commandId})).status,400);
    assert.equal(inferences,2);
    assert.equal(db.listVaultDocs().filter(d=>d.file_type==='markdown').length,1);
    stopDuringInference=false;
    const third=await pairAndCapture(BLENDER_INSPECTION_MANIFEST);
    const observation={sceneName:'Scene',viewLayer:'ViewLayer',activeCamera:null,frame:14,totalObjects:1,objects:[{
      name:'Cube',type:'MESH',parent:null,selected:true,location:[0,0,0],rotationMode:'XYZ',rotation:[0,0,0],scale:[2,2,2],
      worldLocation:[0,0,0],collectionCount:1,collections:['Collection'],materialCount:0,materials:[],
      modifierCount:0,modifiers:[],mesh:{vertices:8,edges:12,polygons:6},armature:null,camera:null,light:null}]};
    const inspect=async()=>{
      assert.equal((await ui('vision/inspect',{})).status,200);
      const command=(await bridge('inspect-poll',{identity})).data.command;
      assert.equal((await bridge('inspect-result',{identity,result:{protocolVersion:1,commandId:command.commandId,
        sessionId:command.sessionId,identity:command.identity,status:'inspected',inspectedAtMs:Date.now(),observation}})).status,200);
      return command.commandId as string;
    };
    const inspectionId=await inspect();
    const combined={...analyze,captureId:third.commandId,inspectionId};
    assert.equal((await ui('images/analyze',{...combined,inspectionId:randomUUID()})).status,400);
    assert.equal((await ui('images/analyze',{...combined,captureId:undefined})).status,400);
    assert.equal((await ui('images/analyze',{...combined,scene:observation})).status,400);
    assert.equal((await ui('images/analyze',combined,{'X-Vision-Client':randomUUID()})).status,400);
    assert.equal(inferences,2);
    // Having a valid inspection does not silently include it on image-only requests.
    const only=await ui('images/analyze',{...combined,inspectionId:undefined});
    assert.equal(only.status,200,JSON.stringify(only.data));assert.equal(only.data.scene,undefined);
    expectCombined=true;
    const reviewedCombined=await ui('images/analyze',combined);
    assert.equal(reviewedCombined.status,200,JSON.stringify(reviewedCombined.data));
    const combinedPreview=reviewedCombined.data;
    assert.equal(combinedPreview.scene.inspectionId,inspectionId);
    assert.equal(combinedPreview.scene.frame,14);
    assert.equal(combinedPreview.scene.totalObjects,1);
    assert.equal(combinedPreview.scene.sha256,createHash('sha256').update(JSON.stringify(observation)).digest('hex'));
    assert.equal(db.listVaultDocs().filter(d=>d.file_type==='markdown').length,1);
    const combinedSave={preview:combinedPreview,confirmed:true,privateNote:false};
    assert.equal((await ui('images/save',{...combinedSave,preview:{...combinedPreview,scene:undefined}})).status,400);
    assert.equal((await ui('images/save',{...combinedSave,preview:{...combinedPreview,scene:{...combinedPreview.scene,frame:999}}})).status,400);
    const combinedNote=await ui('images/save',{...combinedSave,reviewedFindings:{...combinedPreview.findings,title:'Combined scene memory'}});
    assert.equal(combinedNote.status,200,JSON.stringify(combinedNote.data));
    const combinedText=fs.readFileSync(path.join(root,combinedNote.data.relativePath),'utf8');
    assert.match(combinedText,/local-only/);assert.match(combinedText,/vision-scene-analysis/);
    assert.ok(combinedText.includes(inspectionId));assert.ok(combinedText.includes(combinedPreview.scene.sha256));
    assert.match(combinedText,/raw scene JSON is not retained/);
    assert.doesNotMatch(combinedText,/"rotationMode"/);
    await new Promise(resolve=>setTimeout(resolve,1100));
    await inspect();
    assert.equal((await ui('images/save',combinedSave)).status,400);
    assert.equal((await ui('images/analyze',combined)).status,400);
    assert.equal((await ui('vision/stop',{})).status,200);
    assert.equal(publicCalls,0);

  }finally{
    globalThis.fetch=originalFetch;
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    db.db.close();fs.rmSync(dir,{recursive:true,force:true});process.env=old;
  }
});

test('camera review exposes the original snapshot and local model controls, not ordinary source selection',()=>{
  const html=renderToStaticMarkup(React.createElement(ImageAnalysisPanel,{liveCamera:{
    image:{name:'test-camera.png',mimeType:'image/png',data:png.toString('base64')},
    commandId:randomUUID(),clientId:randomUUID(),onBack:()=>{}
  }}));
  assert.match(html,/Verified camera source/);
  assert.match(html,/Local vision model/);
  assert.match(html,/Analyze whole image/);
  assert.doesNotMatch(html,/Choose a source|Import image|Webpage image|Analysis resolution/);
});

test('combined camera review is explicit about independent evidence',()=>{
  const html=renderToStaticMarkup(React.createElement(ImageAnalysisPanel,{liveCamera:{
    image:{name:'test-camera.png',mimeType:'image/png',data:png.toString('base64')},
    commandId:randomUUID(),clientId:randomUUID(),scene:{id:randomUUID(),inspectedAtMs:Date.now()},onBack:()=>{}
  }}));
  assert.match(html,/Combined image \+ scene review/);
  assert.match(html,/Analyze image \+ scene/);
  assert.match(html,/not synchronized/);
});
