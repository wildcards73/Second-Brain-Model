import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { createSecondBrainApp } from '../server/appFactory.ts';
import { validateImage, discoverImageCandidates } from '../server/imageAnalysis.ts';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+M7XcAAAAASUVORK5CYII=','base64');
const image={name:'diagram.png',mimeType:'image/png',data:png.toString('base64')};
const findings={canInspectImage:true,title:'Test valve diagram',summary:'A schematic of a valve.',visibleText:'VALVE FLOW 42 psi',observations:['Valve symbol and label'],interpretation:['Possibly a flow diagram'],limitations:['Small labels are uncertain']};
const page='https://example.com/guide',webImage='https://example.com/diagram.png';
const html='<main><figure><img src="/diagram.png" alt="Valve"><figcaption>Flow diagram</figcaption></figure><img src="/diagram.png"><img src="/bad.svg"><img src="/secret.png?key=x"><img width="16" src="/logo.png"><img data-src="/diagram2.webp"></main><footer><img src="/other.png"></footer>';

test('bounded image headers and static image discovery',()=>{
  assert.deepEqual(validateImage('image/png',png),{width:1,height:1});
  assert.throws(()=>validateImage('image/png',Buffer.from('<svg/>')));
  assert.throws(()=>validateImage('image/jpeg',png));
  const large=Buffer.from(png);large.writeUInt32BE(6001,16);
  assert.throws(()=>validateImage('image/png',large),/dimensions/);
  const oversized=Buffer.alloc(5*1024*1024+1);
  assert.throws(()=>validateImage('image/png',oversized),/5 MiB/);
  assert.deepEqual(discoverImageCandidates(html,page),[
    {url:webImage,caption:'Valve — Flow diagram'},
    {url:'https://example.com/diagram2.webp',caption:''},
  ]);
});

test('local vision, explicit online retrieval, verified save, searchable note, privacy and vault binding',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sb-image-'));
  const originalFetch=globalThis.fetch;
  const old={...process.env};
  delete process.env.SECOND_BRAIN_MASTER_PASSWORD;delete process.env.SECOND_BRAIN_VAULT_PATH;delete process.env.CUSTOM_AI_API_KEY;
  const endpoint='http://127.0.0.1:1234/v1';
  let calls:string[]=[],webCalls:string[]=[],inspect=true;
  const {app,db,vault,security}=createSecondBrainApp({
    dataDir:path.join(dir,'data'),envFilePath:path.join(dir,'.env'),
    imagePublicFetchForTest:async(url,opts)=>{
      assert.equal(opts?.maxRedirects,0);webCalls.push(url);
      if(url===page)return {response:new Response(html,{headers:{'Content-Type':'text/html'}}),finalUrl:url};
      assert.equal(url,webImage);
      return {response:new Response(new Uint8Array(png),{headers:{'Content-Type':'image/png'}}),finalUrl:url};
    }
  });
  const server=app.listen(0,'127.0.0.1');
  await new Promise<void>(resolve=>server.once('listening',resolve));
  const addr=server.address();assert(addr&&typeof addr!=='string');
  const base='http://127.0.0.1:'+addr.port;
  let token:string|undefined;
  globalThis.fetch=async(input,init)=>{
    const url=String(input);
    if(url.startsWith(base+'/'))return originalFetch(input,init);
    assert.ok(url===endpoint+'/chat/completions'||url===endpoint+'/models','Unexpected network request: '+url);
    calls.push(url);assert.equal(init?.redirect,'error');
    if(url.endsWith('/models'))return Response.json({data:[{id:'test-vision'}]});
    const req=JSON.parse(String(init?.body));
    assert.equal(req.model,'test-vision');
    assert.equal(req.max_tokens,4096);
    assert.equal(req.response_format.type,'json_schema');
    assert.ok(req.response_format.json_schema.schema.required.includes('canInspectImage'));
    assert.equal(req.messages[1].content.find((p:{type:string})=>p.type==='image_url').image_url.url,'data:image/png;base64,'+image.data);
    return Response.json({choices:[{message:{content:JSON.stringify(inspect?findings:{canInspectImage:false})}}]});
  };
  const api=async(route:string,body?:object,origin=base)=>{
    const res=await fetch(base+'/api/images/'+route,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',Origin:origin,...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})});
    return {status:res.status,data:await res.json()};
  };
  try{
    db.setConfig('customAiBaseUrl',endpoint);
    const sample=await api('runtime');assert.equal(sample.status,400);
    vault.switchToBlankVault();
    const root=vault.getActiveVaultConfig().vaultPath;
    assert.equal((await api('runtime')).data.endpoint,endpoint);
    assert.equal((await api('prepare',{image})).status,200);
    assert.equal((await api('prepare',{image:{...image,data:'PHN2Zz4='}})).status,400);
    assert.equal((await api('discover',{url:page,confirmed:false})).status,400);
    assert.equal((await api('discover',{url:page+'?key=secret',confirmed:true})).status,400);
    assert.equal((await api('discover',{url:page,confirmed:true},'http://evil.example')).status,403);
    assert.equal(webCalls.length,0);
    let r=await api('discover',{url:page,confirmed:true});assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(r.data.candidates.length,2);
    assert.deepEqual(webCalls,[page]);
    r=await api('fetch',{url:webImage,pageUrl:page,caption:'Valve',confirmed:true});assert.equal(r.status,200,JSON.stringify(r.data));
    const sourceImage=r.data;
    assert.deepEqual(webCalls,[page,webImage]);assert.equal(sourceImage.data,image.data);
    assert.equal((await api('models',{endpoint,confirmed:false})).status,400);
    assert.equal((await api('models',{endpoint:'http://127.0.0.1:9999/v1',confirmed:true})).status,400);
    assert.equal(calls.length,0);
    assert.deepEqual((await api('models',{endpoint,confirmed:true})).data.models,['test-vision']);
    const request={image:sourceImage,model:'test-vision',endpoint,analysisMode:'detailed',confirmed:true};
    assert.equal((await api('analyze',{...request,confirmed:false})).status,400);
    db.setConfig('customAiBaseUrl','https://remote.example/v1');
    assert.equal((await api('analyze',request)).status,400);
    db.setConfig('customAiBaseUrl',endpoint);
    assert.equal(calls.length,1);
    security.updatePolicy({blockAllCloudAi:true});
    assert.equal((await api('fetch',{url:webImage,confirmed:true})).status,400);
    assert.equal(webCalls.length,2);
    inspect=false;
    assert.equal((await api('analyze',request)).status,400);
    inspect=true;
    r=await api('analyze',request);assert.equal(r.status,200,JSON.stringify(r.data));
    const preview=r.data;
    assert.equal(db.listVaultDocs().length,0);
    assert.equal(fs.existsSync(path.join(root,'Sources','Image Attachments')),false);
    const save={image:sourceImage,preview,confirmed:true,privateNote:false};
    assert.equal((await api('save',{...save,confirmed:false})).status,400);
    assert.equal((await api('save',{...save,preview:{...preview,findings:{...preview.findings,visibleText:'tampered'}}})).status,400);
    assert.equal((await api('save',{...save,image:{...sourceImage,name:'tampered.png'}})).status,400);
    const second=path.join(dir,'other');vault.openOrCreateVault(second,'create');
    assert.equal((await api('save',save)).status,400);
    vault.openOrCreateVault(root,'open');
    r=await api('save',save);assert.equal(r.status,200,JSON.stringify(r.data));
    const saved=r.data;
    const expectedHash=createHash('sha256').update(png).digest('hex');
    assert.match(saved.attachmentPath,new RegExp(expectedHash+'\\.png$'));
    assert.deepEqual(fs.readFileSync(path.join(root,saved.attachmentPath)),png);
    const note=fs.readFileSync(path.join(root,saved.relativePath),'utf8');
    assert.match(note,/VALVE FLOW 42 psi/);assert.ok(note.includes(webImage)&&note.includes(page)&&note.includes(expectedHash));
    assert.equal(db.searchFts('VALVE FLOW').length,1);
    assert.ok(db.getVaultDocById(saved.docId));
    assert.equal((await api('save',save)).data.duplicatePrevented,true);
    assert.equal(db.listVaultDocs().length,1);
    // Offline import and local-only default are independent of online source retrieval.
    r=await api('analyze',{...request,image});assert.equal(r.status,200);
    r=await api('save',{image,preview:r.data,confirmed:true});assert.equal(r.status,200,JSON.stringify(r.data));
    assert.match(fs.readFileSync(path.join(root,r.data.relativePath),'utf8'),/local-only/);
    assert.deepEqual(webCalls,[page,webImage]);
    token=security.setupMasterPassword({password:'test-password-123'}).token;
    assert.equal((await api('runtime')).status,200);security.lock();
    assert.notEqual((await api('runtime')).status,200);
  }finally{
    globalThis.fetch=originalFetch;
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    db.db.close();fs.rmSync(dir,{recursive:true,force:true});process.env=old;
  }
});

test('editable findings, crop and preset provenance, source quote checks, and append-only saved reanalysis',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sb-image-review-'));
  const originalFetch=globalThis.fetch,old={...process.env};
  delete process.env.SECOND_BRAIN_MASTER_PASSWORD;delete process.env.SECOND_BRAIN_VAULT_PATH;delete process.env.CUSTOM_AI_API_KEY;
  const endpoint='http://127.0.0.1:1234/v1';
  const original={name:'chart.png',mimeType:'image/png',data:'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg=='};
  const region={x:1,y:1,width:1,height:1,sourceWidth:2,sourceHeight:2,data:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC'};
  const excerpt='The batch size is 512. The relative reward measure is not absolute accuracy.';
  let calls=0,publicCalls=0,lastPayload:any;
  const {app,db,vault,security}=createSecondBrainApp({
    dataDir:path.join(dir,'data'),envFilePath:path.join(dir,'.env'),
    imagePublicFetchForTest:async(url,opts)=>{
      assert.equal(url,page);assert.equal(opts?.maxRedirects,0);publicCalls++;
      return {response:new Response(excerpt,{headers:{'Content-Type':'text/plain'}}),finalUrl:url};
    }
  });
  const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));
  const addr=server.address();assert(addr&&typeof addr!=='string');const base='http://127.0.0.1:'+addr.port;
  globalThis.fetch=async(input,init)=>{
    const url=String(input);if(url.startsWith(base+'/'))return originalFetch(input,init);
    assert.equal(url,endpoint+'/chat/completions');assert.equal(init?.redirect,'error');calls++;
    lastPayload=JSON.parse(String(init?.body));
    const comparison=lastPayload.messages[0].content.includes('Compare the proposed image findings');
    const reply=comparison?{
      supported:[{claim:'512 is the batch size',evidence:'The batch size is 512.'},{claim:'Fabricated claim',evidence:'This quotation is invented.'}],
      conflicts:[{claim:'Reward equals accuracy',evidence:'The relative reward measure is not absolute accuracy.'}],
      unconfirmed:['Different model checkpoints'],
    }:findings;
    return Response.json({choices:[{message:{content:JSON.stringify(reply)}}]});
  };
  const api=async(route:string,body?:object)=>{
    const response=await fetch(base+'/api/images/'+route,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',Origin:base},...(body?{body:JSON.stringify(body)}:{})});
    return {status:response.status,data:await response.json()};
  };
  try{
    db.setConfig('customAiBaseUrl',endpoint);vault.switchToBlankVault();const root=vault.getActiveVaultConfig().vaultPath;
    const analyze={image:original,region,model:'test-vision',endpoint,preset:'chart',analysisMode:'detailed',confirmed:true};
    assert.equal((await api('analyze',{...analyze,region:{...region,x:2}})).status,400);
    assert.equal((await api('analyze',{...analyze,region:{...region,width:2,x:0}})).status,400);
    assert.equal(calls,0);
    let r=await api('analyze',analyze);assert.equal(r.status,200,JSON.stringify(r.data));
    const preview=r.data;
    assert.equal(preview.preset,'chart');assert.equal(preview.region.width,1);
    assert.match(lastPayload.messages[0].content,/each panel, axes/);
    assert.equal(lastPayload.messages[1].content.find((p:any)=>p.type==='image_url').image_url.url,'data:image/png;base64,'+region.data);
    const reviewedFindings={...preview.findings,title:'Corrected valve chart',summary:'Corrected by the user',visibleText:'Corrected text 512'};
    const draft={image:original,region,preview,reviewedFindings,confirmed:true};
    assert.equal((await api('save',{...draft,preview:{...preview,preset:'photo'}})).status,400);
    assert.equal((await api('save',{...draft,region:undefined})).status,400);
    assert.equal((await api('save',{...draft,region:{...region,x:0}})).status,400);
    // Source review sends only one explicit request, followed by direct local inference.
    const verificationRequest={...draft,mode:'web',sourceUrl:page};
    assert.equal((await api('verify',{...verificationRequest,confirmed:false})).status,400);
    assert.equal(publicCalls,0);
    security.updatePolicy({blockAllCloudAi:true});
    assert.equal((await api('verify',verificationRequest)).status,400);assert.equal(publicCalls,0);
    security.updatePolicy({blockAllCloudAi:false});
    r=await api('verify',verificationRequest);assert.equal(r.status,200,JSON.stringify(r.data));
    const verification=r.data;
    assert.equal(publicCalls,1);
    assert.equal(verification.supported.length,1);assert.match(verification.unconfirmed.join(' '),/Fabricated claim/);
    assert.equal(verification.conflicts.length,1);
    assert.equal(db.listVaultDocs().length,0);
    assert.ok(lastPayload.messages[1].content.some((p:any)=>p.type==='text'&&p.text.includes('Corrected text 512')));
    assert.equal((await api('save',{...draft,verification:{...verification,conflicts:[]}})).status,400);
    assert.equal((await api('save',{...draft,verification,reviewedFindings:{...reviewedFindings,title:'Edited after comparison'}})).status,400);
    r=await api('save',{...draft,verification});assert.equal(r.status,200,JSON.stringify(r.data));const saved=r.data;
    const file=path.join(root,saved.relativePath),first=fs.readFileSync(file,'utf8');
    assert.match(first,/user-edited findings/);assert.match(first,/Corrected text 512/);assert.doesNotMatch(first,/VALVE FLOW 42 psi/);
    assert.match(first,/Scope: selected region only/);assert.match(first,/Potential conflicts/);assert.doesNotMatch(first,/This quotation is invented/);
    assert.equal(db.searchFts('Corrected text 512').length,1);
    const cropHash=createHash('sha256').update(Buffer.from(region.data,'base64')).digest('hex');
    assert.deepEqual(fs.readFileSync(path.join(root,'Sources','Image Attachments',cropHash+'.png')),Buffer.from(region.data,'base64'));
    assert.deepEqual(fs.readFileSync(path.join(root,saved.attachmentPath)),Buffer.from(original.data,'base64'));
    assert.equal((await api('save',{...draft,verification})).data.duplicatePrevented,true);
    assert.equal((await api('save',{...draft,reviewedFindings:{...reviewedFindings,title:'Different approval'}})).status,400);

    // Saved images reopen offline; the current note hash and protected tags are enforced.
    r=await api('saved');assert.equal(r.data.notes.length,1);
    const target={id:r.data.notes[0].id,contentHash:r.data.notes[0].contentHash};
    r=await api('saved/load',{target});assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(r.data.networkAllowed,false);
    const reopened=r.data.image;assert.equal(reopened.data,original.data);
    assert.equal((await api('analyze',{...analyze,target,image:{...reopened,name:'replaced.png'}})).status,400);
    // Downscaled whole-image review retains full scope, original bytes, and exact derivative.
    const fullCopy={...region,x:0,y:0,width:2,height:2,renderWidth:1,renderHeight:1};
    assert.equal((await api('analyze',{...analyze,image:reopened,target,region:{...fullCopy,renderHeight:undefined}})).status,400);
    assert.equal((await api('analyze',{...analyze,image:reopened,target,region:{...fullCopy,renderWidth:3}})).status,400);
    r=await api('analyze',{...analyze,image:reopened,target,region:fullCopy,preset:'document'});
    assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(r.data.target.id,target.id);
    assert.equal(r.data.region.renderWidth,1);
    assert.equal(r.data.region.renderHeight,1);
    assert.doesNotMatch(lastPayload.messages[0].content,/Only a selected crop/);
    assert.match(lastPayload.messages[0].content,/input is resized/);
    const secondDraft={image:reopened,region:fullCopy,preview:r.data,reviewedFindings:{...r.data.findings,summary:'New approved full image review'},confirmed:true};
    assert.equal((await api('save',{...secondDraft,region:{...fullCopy,renderWidth:undefined,renderHeight:undefined}})).status,400);
    assert.equal((await api('verify',{...secondDraft,mode:'web',sourceUrl:page})).status,400);
    assert.equal(publicCalls,1);
    security.updatePolicy({blockAllCloudAi:true});
    r=await api('verify',{...secondDraft,mode:'pasted',sourceText:excerpt,sourceUrl:page});
    assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(r.data.mode,'pasted');assert.equal(publicCalls,1);
    const offlineCheck=r.data;
    r=await api('save',{...secondDraft,verification:offlineCheck,privateNote:false});
    assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(r.data.reanalysis,true);assert.equal(r.data.docId,saved.docId);
    const after=fs.readFileSync(file,'utf8');assert.ok(after.startsWith(first));assert.match(after,/Approved image reanalysis/);assert.match(after,/New approved full image review/);
    assert.match(after,/Scope: whole image \(browser-generated analysis copy\)/);
    assert.match(after,/Model input dimensions: 1×1/);
    assert.deepEqual(fs.readFileSync(path.join(root,saved.attachmentPath)),Buffer.from(original.data,'base64'));
    assert.match(after.slice(0,after.indexOf('\n---\n')),/local-only/);
    // Nonsearchable binary attachments may now be indexed; count Markdown only.
    assert.equal(db.listVaultDocs().filter(d=>d.file_type==='markdown').length,1);
    assert.equal((await api('save',{...secondDraft,verification:offlineCheck})).status,400);
    assert.equal((await api('saved/load',{target})).status,400);
    const latest=(await api('saved')).data.notes[0];
    fs.appendFileSync(path.join(root,saved.attachmentPath),'tampered');
    assert.equal((await api('saved/load',{target:{id:latest.id,contentHash:latest.contentHash}})).status,400);
    // Prior Phase 1 notes use the same original provenance fields and can reopen.
    const oldHash=createHash('sha256').update(png).digest('hex'),oldRel='Sources/Image Attachments/'+oldHash+'.png';
    fs.writeFileSync(path.join(root,oldRel),png);
    const oldNote=vault.saveQuickNote({title:'Phase 1 image',text:['## Image provenance','- Original: old.png','- Local attachment (vault-relative): '+oldRel,'- Image SHA-256: '+oldHash,'## Summary','Prior analysis'].join('\n\n'),explicitFolder:'Sources',tags:['image-analysis','visual-source']});
    const oldDoc=db.getVaultDocById(oldNote.docId)!;
    assert.equal((await api('saved/load',{target:{id:oldDoc.id,contentHash:oldDoc.content_hash}})).data.image.data,png.toString('base64'));
  }finally{
    globalThis.fetch=originalFetch;await new Promise<void>(resolve=>server.close(()=>resolve()));
    db.db.close();fs.rmSync(dir,{recursive:true,force:true});process.env=old;
  }
});

test('crop coordinates clamp to displayed pixel rectangle in either drag direction',async()=>{
  const {regionBetween}=await import('../src/components/ImageRegionViewer.tsx');
  assert.deepEqual(regionBetween({x:90,y:75},{x:10,y:20},100,100),{x:10,y:20,width:80,height:55,sourceWidth:100,sourceHeight:100});
  assert.deepEqual(regionBetween({x:-5,y:130},{x:110,y:-5},100,100),{x:0,y:0,width:100,height:100,sourceWidth:100,sourceHeight:100});
});

test('vision JSON reliability: truncation, schema fallback, malformed responses and bounded retries',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sb-image-json-'));
  const originalFetch=globalThis.fetch,old={...process.env};
  delete process.env.SECOND_BRAIN_MASTER_PASSWORD;delete process.env.SECOND_BRAIN_VAULT_PATH;delete process.env.CUSTOM_AI_API_KEY;
  const endpoint='http://127.0.0.1:1234/v1';
  const replies:Array<()=>Response>=[];
  const requests:any[]=[];
  let webRequests=0;
  const {app,db,vault,security}=createSecondBrainApp({
    dataDir:path.join(dir,'data'),envFilePath:path.join(dir,'.env'),
    imagePublicFetchForTest:async(url,opts)=>{
      assert.equal(url,page);assert.equal(opts?.maxRedirects,0);webRequests++;
      return {response:new Response('Source: the valve is open.',{headers:{'Content-Type':'text/plain'}}),finalUrl:url};
    },
  });
  const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));
  const addr=server.address();assert(addr&&typeof addr!=='string');const base='http://127.0.0.1:'+addr.port;
  globalThis.fetch=async(input,init)=>{
    const url=String(input);if(url.startsWith(base+'/'))return originalFetch(input,init);
    assert.equal(url,endpoint+'/chat/completions');assert.equal(init?.redirect,'error');
    const payload=JSON.parse(String(init?.body));requests.push(payload);
    assert.equal(payload.messages[1].content.find((p:any)=>p.type==='image_url').image_url.url,'data:image/png;base64,'+image.data);
    const next=replies.shift();assert.ok(next,'Unexpected extra model request');return next();
  };
  const modelResponse=(content:unknown,finish_reason='stop',reasoning_content?:string)=>Response.json({choices:[{finish_reason,message:{content,reasoning_content}}]});
  const api=async(route:string,body:object)=>{
    const response=await fetch(base+'/api/images/'+route,{method:'POST',headers:{'Content-Type':'application/json',Origin:base},body:JSON.stringify(body)});
    return {status:response.status,data:await response.json()};
  };
  try{
    db.setConfig('customAiBaseUrl',endpoint);vault.switchToBlankVault();
    const payload={image,endpoint,model:'test-vision',preset:'chart',analysisMode:'detailed',confirmed:true};
    // Reported cutoff triggers exactly one fresh compact attempt with a higher token allowance.
    replies.push(()=>modelResponse('{"canInspectImage":true,"title":"unfinished','length'),
      ()=>modelResponse('<think>discard internal reasoning {"fake":"not a finding"}</think>\n```json\n'+JSON.stringify(findings)+'\n```'));
    let r=await api('analyze',payload);assert.equal(r.status,200,JSON.stringify(r.data));
    assert.equal(requests.length,2);assert.equal(requests[0].max_tokens,4096);assert.equal(requests[1].max_tokens,6144);
    assert.equal(requests[0].response_format.type,'json_schema');assert.equal(requests[0].response_format.json_schema.name,'image_findings');
    assert.match(requests[1].messages[0].content,/RETRY/);
    assert.equal(r.data.findings.title,findings.title);assert.doesNotMatch(JSON.stringify(r.data),/internal reasoning|not a finding/);
    assert.equal(db.listVaultDocs().length,0);

    // Older runtimes that reject schema support fall back without dropping the image.
    requests.length=0;
    replies.push(()=>Response.json({error:'unsupported schema'},{status:422}),
      ()=>Response.json({error:'unsupported format'},{status:400}),
      ()=>modelResponse(JSON.stringify(findings)));
    r=await api('analyze',payload);assert.equal(r.status,200,JSON.stringify(r.data));
    assert.deepEqual(requests.map(req=>req.response_format?.type),['json_schema','json_object',undefined]);
    const preview=r.data;

    // An apparently valid object with missing fields is not approved.
    requests.length=0;replies.push(()=>modelResponse('{"canInspectImage":true}'),()=>modelResponse(JSON.stringify(findings)));
    assert.equal((await api('analyze',payload)).status,200);assert.equal(requests.length,2);
    assert.equal(requests[1].max_tokens,4096);

    // Never parse a separate reasoning field or fabricate a valid JSON ending.
    requests.length=0;
    replies.push(()=>modelResponse('', 'stop', JSON.stringify(findings)),()=>modelResponse('<think>'+JSON.stringify(findings),'length'));
    r=await api('analyze',payload);assert.equal(r.status,400);assert.match(r.data.error,/after two attempts/);assert.match(r.data.error,/output-limit/);
    assert.equal(requests.length,2);assert.equal(db.listVaultDocs().length,0);

    // Explicit inability to see image is not a formatting retry.
    requests.length=0;replies.push(()=>modelResponse('{"canInspectImage":false}'));
    r=await api('analyze',payload);assert.equal(r.status,400);assert.match(r.data.error,/could not inspect/);assert.equal(requests.length,1);

    // A user-confirmed source is fetched once, not again on retry.
    requests.length=0;
    replies.push(()=>modelResponse('{"supported":[', 'length'),()=>modelResponse(JSON.stringify({
      supported:[{claim:'Valve is open',evidence:'the valve is open.'}],conflicts:[],unconfirmed:[],
    })));
    r=await api('verify',{image,preview,mode:'web',sourceUrl:page,confirmed:true});
    assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(r.data.supported.length,1);
    assert.equal(webRequests,1);assert.equal(requests.length,2);
    assert.equal(requests[0].response_format.json_schema.name,'source_comparison');
    assert.equal(db.listVaultDocs().length,0);

    // Changed local endpoint after incomplete response must not be contacted.
    requests.length=0;replies.push(()=>{db.setConfig('customAiBaseUrl','http://127.0.0.1:9999/v1');return modelResponse('{"unfinished":','length');});
    r=await api('analyze',payload);assert.equal(r.status,400);assert.match(r.data.error,/endpoint changed/);assert.equal(requests.length,1);
    db.setConfig('customAiBaseUrl',endpoint);security.updatePolicy({blockAllCloudAi:true});
    requests.length=0;replies.push(()=>modelResponse(JSON.stringify(findings)));
    r=await api('analyze',payload);assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(webRequests,1);assert.equal(requests.length,1);
    // Qwen 3.5 vision never receives JSON grammar parameters, including on retries.
    requests.length=0;
    const qwen={...payload,model:'qwen/qwen3.5-9b'};
    replies.push(()=>modelResponse('', 'stop', JSON.stringify(findings)),()=>modelResponse(JSON.stringify(findings)));
    r=await api('analyze',qwen);assert.equal(r.status,200,JSON.stringify(r.data));
    assert.equal(requests.length,2);
    for(const req of requests){
      assert.equal(req.response_format,undefined);
      assert.equal(req.temperature,undefined);
      assert.equal(req.max_tokens,4096);
      assert.equal(req.messages[1].content.find((p:any)=>p.type==='image_url').image_url.url,'data:'+image.mimeType+';base64,'+image.data);
    }
    const qwenPreview=r.data;
    requests.length=0;replies.push(()=>modelResponse(JSON.stringify({supported:[],conflicts:[],unconfirmed:[]})));
    r=await api('verify',{image,preview:qwenPreview,mode:'pasted',sourceText:'Local excerpt.',confirmed:true});
    assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(requests.length,1);
    assert.equal(requests[0].response_format,undefined);
    // HTTP rejection of prompt-only mode does not repeat an identical request.
    requests.length=0;replies.push(()=>Response.json({error:'model unavailable'},{status:400}));
    assert.equal((await api('analyze',qwen)).status,400);assert.equal(requests.length,1);
    assert.equal(replies.length,0);assert.equal(db.listVaultDocs().length,0);

    // Normal image use needs no custom focus, JSON grammar or thinking setting.
    const direct={...qwen,analysisMode:undefined,focus:undefined};
    const directAnswer=[
      '**Title:** Test valve diagram','**Summary:** A schematic of a valve.','**Visible text:** VALVE FLOW 42 psi',
      '**Observations:**','- Valve symbol and label','**Interpretation:**','- Possibly a flow diagram',
      '**Limitations:**','- Small labels are uncertain',
    ].join('\n');
    requests.length=0;replies.push(()=>modelResponse(directAnswer));
    r=await api('analyze',direct);assert.equal(r.status,200,JSON.stringify(r.data));
    assert.equal(r.data.analysisMode,'direct');assert.equal(r.data.findings.title,findings.title);
    assert.equal(r.data.findings.visibleText,findings.visibleText);
    assert.deepEqual(r.data.findings.observations,findings.observations);
    assert.equal(requests.length,1);assert.equal(requests[0].response_format,undefined);
    assert.equal(requests[0].temperature,undefined);assert.equal(requests[0].max_tokens,1536);
    assert.doesNotMatch(requests[0].messages[0].content,/OUTPUT FORMAT|valid JSON/);
    assert.match(requests[0].messages[1].content[0].text,/chart title, axes, legends, and three visible observations/);
    assert.doesNotMatch(requests[0].messages[1].content[0].text,/Extra focus/);
    const directPreview=r.data;

    // Completed free-form prose is retained verbatim instead of fabricated into categories.
    const naturalAnswer='Chart Title: Test valve diagram\nAxes: pressure and flow.\nThe chart includes a valve symbol.';
    requests.length=0;replies.push(()=>modelResponse(naturalAnswer));
    r=await api('analyze',{...direct,model:'test-vision',focus:'Read valve labels'});
    assert.equal(r.status,200,JSON.stringify(r.data));
    assert.equal(r.data.findings.summary,naturalAnswer);
    assert.equal(r.data.findings.visibleText,'');assert.deepEqual(r.data.findings.observations,[]);
    assert.match(r.data.findings.limitations[0],/not separated/);assert.equal(requests.length,1);
    assert.match(requests[0].messages[1].content[0].text,/Extra focus: Read valve labels/);
    assert.equal(requests[0].response_format,undefined);

    // Direct mode never retries or saves incomplete output, refusal, or internal reasoning.
    for(const reply of [
      ()=>modelResponse('Partial content','length'),
      ()=>modelResponse('','stop','internal reasoning must not be saved'),
      ()=>modelResponse('<think>unfinished thought','stop'),
      ()=>modelResponse('CANNOT_INSPECT_IMAGE'),
    ]){
      requests.length=0;replies.push(reply);
      r=await api('analyze',direct);assert.equal(r.status,400,JSON.stringify(r.data));
      assert.equal(requests.length,1);assert.equal(db.listVaultDocs().length,0);
    }
    // Mode is included in the signed preview and approved note provenance.
    assert.equal((await api('save',{image,preview:{...directPreview,analysisMode:'detailed'},confirmed:true})).status,400);
    assert.equal(db.listVaultDocs().length,0);
    r=await api('save',{image,preview:directPreview,confirmed:true,privateNote:true});
    assert.equal(r.status,200,JSON.stringify(r.data));
    const savedText=fs.readFileSync(path.join(vault.getActiveVaultConfig().vaultPath,r.data.relativePath),'utf8');
    assert.match(savedText,/Analysis mode: direct/);assert.match(savedText,/VALVE FLOW 42 psi/);
    assert.equal(replies.length,0);
  }finally{
    globalThis.fetch=originalFetch;await new Promise<void>(resolve=>server.close(()=>resolve()));
    db.db.close();fs.rmSync(dir,{recursive:true,force:true});process.env=old;
  }
});

test('vision model inventory and preference: local-only selection, availability, legacy compatibility, and safe preflight',async()=>{
  const {suggestedVisionModel,visionModelBlockReason}=await import('../src/types/imageAnalysis.ts');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sb-vision-models-'));
  const originalFetch=globalThis.fetch,old={...process.env};
  delete process.env.SECOND_BRAIN_MASTER_PASSWORD;delete process.env.SECOND_BRAIN_VAULT_PATH;delete process.env.CUSTOM_AI_API_KEY;
  process.env.CUSTOM_AI_API_KEY='local-test-key';
  const endpoint='http://127.0.0.1:1234/v1',nativeUrl='http://127.0.0.1:1234/api/v1/models';
  const qwen='qwen/qwen3.5-9b',alternate='other/vision-model',textOnly='text/model';
  const entry=(key:string,vision:boolean,loaded:boolean,format:string|null='gguf',type='llm')=>({
    key,type,format,capabilities:{vision},loaded_instances:loaded?[{id:key}]:[],
  });
  let catalog=[entry(qwen,true,true),entry(alternate,true,false),entry(textOnly,false,true),entry('embedding/model',false,true,'gguf','embedding'),entry('external/model',true,true,null)];
  let mode:'native'|'legacy'|'offline'='native',calls:string[]=[],inferences=0;
  let changeEndpoint=false;
  const {app,db,vault,security}=createSecondBrainApp({
    dataDir:path.join(dir,'data'),envFilePath:path.join(dir,'.env'),
    imagePublicFetchForTest:async()=>{throw new Error('Unexpected public network request');},
  });
  const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));
  const addr=server.address();assert(addr&&typeof addr!=='string');const base='http://127.0.0.1:'+addr.port;
  let token:string|undefined;
  globalThis.fetch=async(input,init)=>{
    const url=String(input);
    if(url.startsWith(base+'/'))return originalFetch(input,init);
    calls.push(url);assert.equal(init?.redirect,'error');
    assert.equal((init?.headers as Record<string,string>).Authorization,'Bearer local-test-key');
    if(url===nativeUrl){
      if(changeEndpoint){db.setConfig('customAiBaseUrl','http://127.0.0.1:9999/v1');}
      if(mode==='native')return Response.json({models:catalog});
      return new Response('',{status:mode==='legacy'?404:503});
    }
    if(url===endpoint+'/models'){
      assert.notEqual(mode,'native','Native catalog is sufficient');
      return mode==='legacy'?Response.json({data:[{id:qwen},{id:textOnly}]}):new Response('',{status:503});
    }
    assert.equal(url,endpoint+'/chat/completions','No downloads, loads, remote endpoints or other actions');
    inferences++;
    const body=JSON.parse(String(init?.body));assert.equal(body.model,qwen);
    return Response.json({choices:[{finish_reason:'stop',message:{content:'A clear image of a valve.'}}]});
  };
  const api=async(route:string,body?:object,origin=base)=>{
    const response=await fetch(base+'/api/images/'+route,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',Origin:origin,...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})});
    return {status:response.status,data:await response.json()};
  };
  const analyze={image,endpoint,model:qwen,confirmed:true,requireModelAvailable:true};
  const preference={endpoint,model:qwen,confirmed:true};
  try{
    db.setConfig('customAiBaseUrl',endpoint);db.setConfig('customAiModel',textOnly);
    assert.equal((await api('model-status')).status,400);assert.equal(calls.length,0);
    vault.switchToBlankVault();security.updatePolicy({blockAllCloudAi:true});
    assert.equal((await api('model-status',undefined,'http://evil.example')).status,403);assert.equal(calls.length,0);

    let r=await api('model-status');assert.equal(r.status,200,JSON.stringify(r.data));
    assert.deepEqual(calls,[nativeUrl]);assert.equal(r.data.inventorySource,'native');
    assert.equal(suggestedVisionModel(r.data),qwen);
    assert.equal(visionModelBlockReason(r.data,qwen),'');
    assert.match(visionModelBlockReason(r.data,textOnly),/does not support/);
    assert.match(visionModelBlockReason(r.data,alternate),/not loaded/);
    assert.equal(r.data.models.find((m:any)=>m.id==='external/model').capability,'unknown');
    assert.equal(inferences,0);
    const originalCatalog=catalog;
    catalog=[entry(qwen,true,true),entry(alternate,true,true),entry(textOnly,false,true)];
    r=await api('model-status');assert.equal(suggestedVisionModel(r.data),'');
    db.setConfig('customAiModel',alternate);
    r=await api('model-status');assert.equal(suggestedVisionModel(r.data),alternate);
    db.setConfig('customAiModel',textOnly);
    catalog=[...originalCatalog,{...entry('unknown-load-state',true,false),loaded_instances:null as any}];
    r=await api('model-status');assert.equal(suggestedVisionModel(r.data),qwen);
    assert.equal(r.data.models.find((m:any)=>m.id==='unknown-load-state').loaded,null);
    catalog=originalCatalog;

    assert.equal((await api('model-preference',{...preference,confirmed:false})).status,400);
    assert.equal((await api('model-preference',{...preference,endpoint:'http://127.0.0.1:9999/v1'})).status,400);
    assert.equal((await api('model-preference',preference)).data.preferredModel,qwen);
    assert.equal(JSON.parse(db.getConfig('imageVisionModelPreference')!).model,qwen);
    assert.equal(db.getConfig('customAiModel'),textOnly);

    // Loading a different vision model never silently replaces a remembered choice.
    catalog=[entry(qwen,true,false),entry(alternate,true,true),entry(textOnly,false,true)];
    r=await api('model-status');assert.equal(suggestedVisionModel(r.data),qwen);
    assert.match(visionModelBlockReason(r.data,qwen),/not loaded/);
    r=await api('analyze',analyze);assert.equal(r.status,400);assert.match(r.data.error,/not loaded/);assert.equal(inferences,0);
    catalog=[entry(alternate,true,true),entry(textOnly,false,true)];
    r=await api('model-status');assert.equal(suggestedVisionModel(r.data),qwen);assert.match(visionModelBlockReason(r.data,qwen),/not listed/);
    assert.equal((await api('analyze',analyze)).status,400);assert.equal(inferences,0);

    // Known incompatible or unloaded choices are blocked at the confirmed preflight.
    assert.equal((await api('analyze',{...analyze,model:textOnly})).status,400);assert.equal(inferences,0);
    // Legacy model list is useful for a remembered/manual choice, not proof of vision.
    mode='legacy';r=await api('model-status');assert.equal(r.data.inventorySource,'compatible');
    assert.equal(suggestedVisionModel(r.data),qwen);
    assert.deepEqual(r.data.models,[{id:qwen,capability:'unknown',loaded:null},{id:textOnly,capability:'unknown',loaded:null}]);
    assert.equal((await api('analyze',analyze)).status,200);assert.equal(inferences,1);
    assert.equal((await api('model-preference',{...preference,model:null})).data.preferredModel,null);
    r=await api('model-status');assert.equal(suggestedVisionModel(r.data),'');
    assert.equal((await api('model-preference',preference)).status,200);

    mode='offline';r=await api('model-status');assert.equal(r.data.inventorySource,'unavailable');
    assert.equal(suggestedVisionModel(r.data),qwen);assert.match(visionModelBlockReason(r.data,qwen),/unavailable/);
    assert.equal((await api('analyze',analyze)).status,400);assert.equal(inferences,1);

    // Remote/Hermes endpoint and endpoint changes fail closed before further requests.
    db.setConfig('customAiBaseUrl','https://example.com/v1');const count=calls.length;
    assert.equal((await api('model-status')).status,400);assert.equal(calls.length,count);
    db.setConfig('customAiBaseUrl','http://127.0.0.1:8642/v1');assert.equal((await api('model-status')).status,400);assert.equal(calls.length,count);
    db.setConfig('customAiBaseUrl',endpoint);mode='native';changeEndpoint=true;
    assert.equal((await api('model-status')).status,400);assert.equal(calls.length,count+1);
    changeEndpoint=false;db.setConfig('customAiBaseUrl',endpoint);
    assert.equal(db.getConfig('customAiModel'),textOnly);assert.equal(db.listVaultDocs().length,0);

    // Native aliases are selectable with their exact loaded IDs, not guessed model keys.
    catalog=[{...entry(qwen,true,false),loaded_instances:[{id:'vision-alias'}]}];
    assert.equal((await api('model-preference',{...preference,model:null})).status,200);
    r=await api('model-status');assert.equal(suggestedVisionModel(r.data),'vision-alias');
    assert.match(visionModelBlockReason(r.data,qwen),/not loaded/);
    token=security.setupMasterPassword({password:'test-password-123'}).token;security.lock();
    const lockedCalls=calls.length;
    assert.notEqual((await api('model-status')).status,200);assert.equal(calls.length,lockedCalls);
    assert.notEqual((await api('model-preference',preference)).status,200);assert.equal(calls.length,lockedCalls);
  }finally{
    globalThis.fetch=originalFetch;await new Promise<void>(resolve=>server.close(()=>resolve()));
    db.db.close();fs.rmSync(dir,{recursive:true,force:true});process.env=old;
  }
});
