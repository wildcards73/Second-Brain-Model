import {learningGuidance} from '../server/learningGuidance.ts';
import {isLearningMode} from '../src/types/learning.ts';
import {contextIndex,contextSources,isFollowUp} from '../src/types/knowledgeContext.ts';
import {suggestedVisual} from '../src/types/documentQuestionPlan.ts';
import test from 'node:test';
import {selectPassages, checkedAnswer, documentAnswer} from '../server/documentQuestions.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import JSZip from 'jszip';
import { createSecondBrainApp } from '../server/appFactory.ts';
import { Worker } from 'node:worker_threads';
import { extractDocument, pdfWarningReporter } from '../server/documents.ts';

function pdf(text:string) {
  const stream = 'BT /F1 12 Tf 30 80 Td ('+text+') Tj ET';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream'];
  let data = '%PDF-1.4\n';
  let table = 'xref\n0 6\n0000000000 65535 f \n';
  objects.forEach((value,i)=>{
    table += String(data.length).padStart(10,'0')+' 00000 n \n';
    data += (i+1)+' 0 obj\n'+value+'\nendobj\n';
  });
  return Buffer.from(data+table+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+data.length+'\n%%EOF');
}

test('PDF text has page markers and blank pages alone cannot produce a note',async()=>{
  assert.match(await extractDocument(pdf('Valve calibration'),'pdf'),/Page 1\nValve calibration/);
  await assert.rejects(extractDocument(pdf(''),'pdf'),/No selectable/);
});

test('PDF extraction resolves built-in fonts locally without PDF.js asset warnings',async()=>{
  const worker=new Worker(new URL('../server/documentWorker.mjs',import.meta.url),{
    workerData:{bytes:Uint8Array.from(pdf('Standard font proof')),ext:'pdf',inventory:true},
    execArgv:[],stderr:true
  });
  let diagnostics='';
  worker.stderr.setEncoding('utf8').on('data',chunk=>{diagnostics+=chunk;});
  let result:{text:string}|undefined;
  worker.once('message',value=>{result=value;});
  const code=await new Promise<number>((resolve,reject)=>{
    worker.once('error',reject);
    worker.once('exit',resolve);
  });
  assert.equal(code,0);
  assert.match(result?.text||'',/Standard font proof/);
  assert.doesNotMatch(diagnostics,/standardFontDataUrl|Unable to load .*font/i);
});

test('only identical TrueType hint warnings are limited within a minute',()=>{
  const log:string[]=[];
  let time=0;
  const report=pdfWarningReporter(line=>log.push(line),()=>time);
  const tt='Warning: TT: undefined function: 32';
  const other='Warning: TT: undefined function: 21';
  const missing='Warning: UnknownErrorException: Ensure that the `standardFontDataUrl` API parameter is provided.';
  for(const line of [tt,tt,other,missing,missing])report(line);
  time=60000;
  report(tt);
  assert.deepEqual(log,[tt,other,missing,missing,tt]);
});

test('DOCX body includes text beyond the previous preview limit and skips deleted runs',async()=>{
  const zip = new JSZip();
  zip.file('[Content_Types].xml','<Types/>');
  zip.file('word/document.xml','<w:document xmlns:w="urn:test"><w:body><w:p><w:r><w:t>'+
    'x'.repeat(13000)+'</w:t></w:r></w:p><w:p><w:del><w:t>Hidden</w:t></w:del><w:r><w:t>Valve &amp; pump</w:t></w:r></w:p></w:body></w:document>');
  const result = await extractDocument(await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'}),'docx');
  assert.ok(result.endsWith('\nValve & pump'));
  assert.ok(!result.includes('Hidden'));
});

test('invalid and oversized text fails without silent truncation',async()=>{
  await assert.rejects(extractDocument(Buffer.from([255]),'txt'),/UTF-8/);
  await assert.rejects(extractDocument(Buffer.from('a'.repeat(150001)),'txt'),/150,000/);
});

test('local document approval binds original, preserves edits and indexes only the approved note',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sb-doc-'));
  const old={...process.env};
  delete process.env.SECOND_BRAIN_MASTER_PASSWORD;
  delete process.env.SECOND_BRAIN_VAULT_PATH;
  const {app,db,vault}=createSecondBrainApp({dataDir:path.join(dir,'data'),envFilePath:path.join(dir,'.env')});
  const server=app.listen(0,'127.0.0.1');
  await new Promise<void>(resolve=>server.once('listening',resolve));
  const address=server.address(); assert(address && typeof address!=='string');
  const base='http://127.0.0.1:'+address.port;
  const post=async(route:string,body:object,origin=base)=>{
    const res=await fetch(base+'/api/documents/'+route,{method:'POST',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify(body)});
    return {status:res.status,data:await res.json()};
  };
  try {
    const bytes=Buffer.from('ConfidentialOriginal\r\nValve instructions');
    const file={name:'Maintenance.txt',data:bytes.toString('base64')};
    assert.equal((await post('preview',file)).status,400);
    vault.switchToBlankVault();
    const root=vault.getActiveVaultConfig().vaultPath;
    assert.equal((await post('preview',file,'https://example.org')).status,403);
    const result=await post('preview',file);
    assert.equal(result.status,200,JSON.stringify(result.data));
    assert.equal(result.data.text,'ConfidentialOriginal\nValve instructions');
    const approval={...file,token:result.data.token,privateNote:true,confirmed:true,text:'CorrectedValve instructions'};
    assert.equal((await post('save',{...approval,confirmed:false})).status,400);
    assert.equal((await post('save',{...approval,data:'YQ=='})).status,400);
    assert.ok(!fs.existsSync(path.join(root,'Sources/Document Attachments')));
    const saved=await post('save',approval);
    assert.equal(saved.status,200,JSON.stringify(saved.data));
    assert.deepEqual(fs.readFileSync(path.join(root,saved.data.attachmentPath)),bytes);
    assert.match(fs.readFileSync(path.join(root,saved.data.relativePath),'utf8'),/local-only/);
    assert.equal((await post('save',approval)).status,400);
    vault.rebuildIndex();
    assert.equal(db.searchFts('CorrectedValve').length,1);
    assert.equal(db.searchFts('ConfidentialOriginal').length,0);
  } finally {
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    db.db.close();fs.rmSync(dir,{recursive:true,force:true});process.env=old;
  }
});

test('visual previews bind to the file, allow scans and return only referenced internal Word images', async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sb-visual-'));
  const old={...process.env};
  delete process.env.SECOND_BRAIN_MASTER_PASSWORD;
  delete process.env.SECOND_BRAIN_VAULT_PATH;
  const {app,db,vault}=createSecondBrainApp({dataDir:path.join(dir,'data'),envFilePath:path.join(dir,'.env')});
  const server=app.listen(0,'127.0.0.1');
  await new Promise<void>(resolve=>server.once('listening',resolve));
  const address=server.address(); assert(address && typeof address!=='string');
  const base='http://127.0.0.1:'+address.port;
  const post=async(route:string,body:object,expected=200)=>{
    const res=await fetch(base+'/api/documents/'+route,{method:'POST',headers:{'Content-Type':'application/json',Origin:base},body:JSON.stringify(body)});
    const result=await res.json();
    assert.equal(res.status,expected,result.error);
    return result;
  };
  try {
    vault.switchToBlankVault();
    const root=vault.getActiveVaultConfig().vaultPath;
    const scan={name:'scan.pdf',data:pdf('').toString('base64')};
    const preview=await post('preview',scan);
    assert.equal(preview.text,'');
    assert.deepEqual(preview.visuals,['Page 1']);
    const page={...scan,token:preview.token,index:1};
    await post('visual',{...page,data:pdf('other').toString('base64')},400);
    await post('visual',{...page,index:2},400);
    const rendered=await post('visual',page);
    assert.equal(rendered.mimeType,'image/jpeg');
    assert.equal(Buffer.from(rendered.data,'base64').readUInt16BE(),0xffd8);
    const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+M7XcAAAAASUVORK5CYII=';
    const zip=new JSZip();
    zip.file('[Content_Types].xml','<Types/>');
    zip.file('word/document.xml','<w:document xmlns:w="w" xmlns:r="r" xmlns:a="a"><w:body><w:p><a:blip r:embed="one"/><a:blip r:embed="one"/><a:blip r:embed="outside"/></w:p></w:body></w:document>');
    zip.file('word/_rels/document.xml.rels','<Relationships><Relationship Id="one" Type="r/image" Target="media/a.png"/><Relationship Id="outside" Type="r/image" Target="media/b.png" TargetMode="External"/></Relationships>');
    for (const file of ['a','b','unused']) zip.file('word/media/'+file+'.png',png,{base64:true});
    const word={name:'figure.docx',data:await zip.generateAsync({type:'base64'})};
    const doc=await post('preview',word);
    assert.deepEqual(doc.visuals,['Image 1 · a.png']);
    const selected={...word,token:doc.token,index:1};
    assert.equal((await post('visual',selected)).data,png);
    await post('visual',{...selected,token:preview.token},400);
    assert.ok(!fs.existsSync(path.join(root,'Sources/Document Attachments')));
    await post('save',{...selected,confirmed:true,privateNote:true,text:'Reviewed diagram evidence'});
    await post('visual',selected,400);
    assert.equal(db.searchFts('diagram evidence').length,1);
  } finally {
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    db.db.close();fs.rmSync(dir,{recursive:true,force:true});process.env=old;
  }
});

test('an abrupt renderer exit leaves the parent able to render another page', async()=>{
  const {renderPdfPage}=await import('../server/pdfRenderer.ts');
  const {pathToFileURL}=await import('node:url');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sb-render-exit-'));
  try {
    const script=path.join(dir,'exit.mjs');
    fs.writeFileSync(script,"process.once('message',()=>process.exit(73));");
    await assert.rejects(renderPdfPage(pdf('First'),1,pathToFileURL(script)),/renderer exited.*73/);
    for (const title of ['Second','Third']) {
      const result=await renderPdfPage(pdf(title),1);
      assert.equal(Buffer.from(result.image.data,'base64').readUInt16BE(),0xffd8);
    }
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

test('saved document citations use original bytes, bind to the vault and reject changed attachments',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sb-cite-'));
  const old={...process.env};
  delete process.env.SECOND_BRAIN_MASTER_PASSWORD;
  delete process.env.SECOND_BRAIN_VAULT_PATH;
  const {app,db,vault}=createSecondBrainApp({dataDir:path.join(dir,'data'),envFilePath:path.join(dir,'.env')});
  const server=app.listen(0,'127.0.0.1');
  await new Promise<void>(resolve=>server.once('listening',resolve));
  const address=server.address();assert(address&&typeof address!=='string');
  const base='http://127.0.0.1:'+address.port;
  const post=async(route:string,body:object,expected=200)=>{
    const res=await fetch(base+'/api/documents/'+route,{method:'POST',headers:{'Content-Type':'application/json',Origin:base},body:JSON.stringify(body)});
    const data=await res.json();
    assert.equal(res.status,expected,data.error);
    return data;
  };
  try {
    await post('list',{},400);
    vault.switchToBlankVault();
    const root=vault.getActiveVaultConfig().vaultPath;
    const input={name:'Valve.pdf',data:pdf('Original 35 psi').toString('base64')};
    const preview=await post('preview',input);
    assert.equal(preview.duplicate,false);
    const saved=await post('save',{...input,token:preview.token,confirmed:true,privateNote:true,text:'Edited 38 psi'});
    const again=await post('preview',{...input,name:'Other.pdf'});
    assert.equal(again.duplicate,true);
    const {items}=await post('list',{});
    assert.equal(items.length,1);
    const target=items[0];
    const doc=await post('open',{target});
    assert.equal(doc.reviewed,'Edited 38 psi');
    const originalFetch=globalThis.fetch;
    const endpoint='http://127.0.0.1:1234/v1';
    db.setConfig('customAiBaseUrl',endpoint);
    let calls=0;
    let native=false,vision=false;
    let generated='The pressure is 35 psi [S1].';
    globalThis.fetch=async(url,init)=>{
      if(String(url).startsWith(base+'/'))return originalFetch(url,init);
      assert.equal(init?.redirect,'error');
      if(String(url)==='http://127.0.0.1:1234/api/v1/models'){
        return Response.json({models:[
          {type:'llm',format:'gguf',capabilities:native?{vision,reasoning:{allowed_options:['off','on']}}:{vision},loaded_instances:[{id:'test-llm'}]},
          {type:'embedding',format:'gguf',loaded_instances:[{id:'embedding'}]},
          {type:'llm',format:'gguf',loaded_instances:[]}
        ]});
      }
      if(native){
        assert.equal(String(url),'http://127.0.0.1:1234/api/v1/chat');
        const request=JSON.parse(String(init?.body));
        assert.equal(request.reasoning,'off');
        assert.equal(request.store,false);
        assert.deepEqual(request.integrations,[]);
        if(Array.isArray(request.input)){
          assert.equal(request.input[0].type,'text');
          assert.match(request.input[0].content,/Original 35 psi/);
          const context=JSON.parse(request.input[0].content);
          if(context.question==='What should I learn next?'){
            assert.match(request.system_prompt,/Guided Learning/);
            assert.match(request.system_prompt,/BETWEEN boxes/);
            assert.doesNotMatch(request.system_prompt,/Ignore side branches/);
            return Response.json({output:[{type:'message',content:'CLARIFY_STEP'}]});
          }
          if(context.question==='Show the diagram'){
            assert.equal(context.previous.question,'What is the valve pressure?');
            assert.equal(context.previous.answer,'35 psi [S1].');
            assert.ok(context.excerpts.some((p:any)=>p.title==='Valve check'));
            assert.ok(context.excerpts.every((p:any)=>!p.sourceId));
          }
          assert.equal(request.input[1].type,'image');
          assert.match(request.input[1].data_url,/^data:image\/jpeg;base64,/);
          return Response.json({output:[{type:'message',content:'Pressure [V1] [S1].'}]});
        }
        assert.match(request.input,/Original 35 psi/);
        assert.doesNotMatch(request.input,/Edited 38/);
        return Response.json({output:[{type:'message',content:'35 psi [S1].'}],stats:{total_output_tokens:12}});
      }
      assert.equal(String(url),endpoint+'/chat/completions');
      const payload=JSON.parse(String(init?.body));
      assert.equal(payload.model,'test-llm');
      assert.equal(payload.max_tokens,3072);
      assert.equal(payload.messages.length,2);
      if(Array.isArray(payload.messages[1].content)){
        const [text,image]=payload.messages[1].content;
        assert.match(text.text,/Original 35 psi/);
        assert.match(image.image_url.url,/^data:image\/jpeg;base64,/);
        return Response.json({choices:[{finish_reason:'stop',message:{content:'Pressure [V1].'}}]});
      }
      assert.match(payload.messages[1].content,/Original 35 psi/);
      assert.doesNotMatch(payload.messages[1].content,/Edited 38|Valve.pdf/);
      assert.ok(!payload.tools);
      calls++;
      return Response.json({choices:[{finish_reason:'stop',message:{content:generated}}]});
    };
    try {
      assert.deepEqual((await post('models',{})).models,['test-llm']);
      const question={target,endpoint,model:'test-llm',confirmed:true,question:'What pressure?'};
      await post('ask',{...question,confirmed:false},400);
      await post('ask',{...question,model:'missing'},400);
      await post('ask',{...question,onlyPage:3},400);
      await post('ask',{...question,endpoint:'https://example.org/v1'},400);
      assert.equal(calls,0);
      const answer=await post('ask',question);
      assert.equal(answer.citations[0].text,'Original 35 psi');
      assert.equal(answer.citations[0].page,1);
      generated='Unsupported [S8]';
      await post('ask',question,400);
      generated='NOT_FOUND';
      assert.deepEqual((await post('ask',question)).citations,[]);
      assert.equal(calls,3);
      const visual={...question,mode:'auto',question:'What is in the diagram?',visualConfirmed:true,visualIndex:1};
      await post('ask',visual,400);
      vision=true;
      await post('ask',{...visual,visualConfirmed:false},400);
      await post('ask',{...visual,visualIndex:2},400);
      await post('ask',{...visual,mode:'text'},400);
      assert.equal((await post('ask',visual)).citations[0].visual,true);
      native=true;
      assert.deepEqual((await post('ask',{...visual,mode:'visual'})).citations.map((p:any)=>p.id),['V1','S1']);
      assert.equal((await post('ask',question)).answer,'35 psi [S1].');
      vault.saveQuickNote({title:'Valve check',text:'Valve threshold confirmed locally.',explicitFolder:'Inbox'});
      const catalog=await post('catalog',{});
      const note=catalog.items.find((s:any)=>s.title==='Valve check');
      assert.ok(note&&!note.document);
      const query={question:'What is the valve pressure?',mode:'text'};
      await post('knowledge-preview',{...query,question:'What should I learn next?'},400);
      const auto=await post('knowledge-preview',query);
      assert.equal(auto.sources.length,2);
      assert.equal(auto.picture,undefined);
      assert.ok(auto.passages.some((p:any)=>p.text.includes('Original 35 psi')));
      assert.ok(auto.passages.some((p:any)=>p.text.includes('threshold')));
      const config={model:'test-llm',endpoint,confirmed:true};
      const send={...query,...config,fingerprint:auto.fingerprint};
      await post('knowledge-ask',{...send,confirmed:false},400);
      await post('knowledge-ask',{...send,question:'Another valve question'},400);
      await post('knowledge-ask',{...send,visualIndex:1},400);
      await post('knowledge-preview',{...query,targets:[note,note]},400);
      await post('knowledge-preview',{...query,targets:[{...note,vaultId:'other'}]},400);
      await post('knowledge-preview',{...query,targets:[note],mode:'visual'},400);
      await post('knowledge-preview',{...query,question:'zxcvnonsense'},400);
      const response=await post('knowledge-ask',send);
      assert.ok(response.citations[0].sourceId);
      const follow={targets:[target,note],mode:'auto',question:'Show the diagram',previous:{question:query.question,answer:response.answer}};
      const next=await post('knowledge-preview',follow);
      assert.deepEqual(next.picture,{id:target.id,index:1});
      const confirm={...follow,...config,picture:next.picture,visualIndex:1,visualConfirmed:true,fingerprint:next.fingerprint};
      await post('knowledge-ask',{...confirm,visualConfirmed:false},400);
      await post('knowledge-ask',{...confirm,previous:undefined},400);
      const combined=await post('knowledge-ask',confirm);
      assert.equal(combined.citations[0].visual,true);
      assert.equal(combined.citations[1].sourceId,target.id);
      const learn={...follow,learning:'guided',question:'What should I learn next?',picture:next.picture};
      const guided=await post('knowledge-preview',learn);
      const sendGuided={...confirm,...learn,fingerprint:guided.fingerprint};
      await post('knowledge-ask',{...sendGuided,learning:'main'},400);
      await post('knowledge-preview',{...learn,learning:'invalid'},400);
      await post('ask',{...question,learning:'invalid'},400);
      const clarification=await post('knowledge-ask',sendGuided);
      assert.equal(clarification.clarify,true);
      assert.deepEqual(clarification.citations,[]);
      assert.match(clarification.answer,/Which topic/);
      fs.appendFileSync(path.join(root,note.path),'Changed');
      await post('knowledge-ask',confirm,400);
      assert.equal((await post('open',{target})).reviewed,doc.reviewed);
    } finally { globalThis.fetch=originalFetch; }
    assert.deepEqual(doc.pages,['Original 35 psi']);
    assert.equal((await post('page',{target,index:1})).mimeType,'image/jpeg');
    await post('open',{target:{...target,vaultId:'other'}},400);
    await post('page',{target,index:0},400);
    await post('open',{target:{...target,contentHash:'stale'}},400);
    fs.writeFileSync(path.join(root,saved.attachmentPath),pdf('changed'));
    await post('open',{target},400);
    await post('page',{target,index:1},400);
    assert.equal((await post('list',{})).items.length,1);
  } finally {
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    db.db.close();fs.rmSync(dir,{recursive:true,force:true});process.env=old;
  }
});

test('document retrieval bounds, source offsets, selected pages and answer validation',()=>{
  const pages=['One','Other text '.repeat(1600)+'calibration', 'Other unique'];
  const ranked=selectPassages(pages,'What is calibration?');
  assert.equal(ranked.passages.length,8);
  assert.equal(ranked.partial,true);
  const first=ranked.passages[0];
  assert.equal(first.page,2);
  assert.equal(first.text,pages[1].slice(first.start,first.start+1200));
  assert.match(first.text,/calibration/);
  const selected=selectPassages(pages,'calibration',3);
  assert.deepEqual(selected.passages.map(p=>p.text),['Other unique']);
  assert.throws(()=>checkedAnswer('Unsupported assertion',selected.passages));
  assert.throws(()=>checkedAnswer('Unknown [S1] [S2]',selected.passages));
  assert.equal(checkedAnswer('Supported [S1] [S1]',selected.passages).citations.length,1);
});

test('document answers reject cutoffs and reasoning-only messages without exposing reasoning',()=>{
  const cutoff={choices:[{finish_reason:'length',message:{content:'partial [S1]',reasoning_content:'private'}}],usage:{completion_tokens:1536,completion_tokens_details:{reasoning_tokens:1486}}};
  assert.throws(()=>documentAnswer(cutoff,false,3072),/Document answer reached/);
  assert.throws(()=>documentAnswer({output:[{type:'reasoning',content:'private'}]},true,1536),/complete document answer/);
  assert.throws(()=>documentAnswer({output:[{type:'message',content:'partial [S1]'}],stats:{total_output_tokens:1536}},true,1536),/output limit/);
  assert.equal(documentAnswer({output:[{type:'reasoning',content:'private'},{type:'message',content:'Answer [S1]'}]},true,1536),'Answer [S1]');
});

test('visual selection and mixed missing-answer markers',()=>{
  const pages=['Introduction','More information','AI Agents Related Roadmaps'];
  const q='What is the frist thing on the roadmap.';
  assert.equal(suggestedVisual(q,pages,true,3,'auto'),3);
  assert.equal(suggestedVisual(q,pages,true,3,'text'),0);
  assert.equal(suggestedVisual(q,pages,true,3,'auto',2),2);
  assert.equal(suggestedVisual('Diagram on page 1',pages,true,3,'auto'),1);
  assert.equal(suggestedVisual('Summarize',[''],true,1,'auto'),1);
  assert.equal(suggestedVisual('Summarize',pages,true,3,'auto'),0);
  assert.equal(suggestedVisual('Summarize',pages,false,2,'visual',undefined,2),2);
  const {passages}=selectPassages(pages,q);
  assert.equal(checkedAnswer('Unclear [S2]. NOT_FOUND',passages).answer,'Unclear [S2].');
  assert.deepEqual(checkedAnswer('Unclear. NOT_FOUND',passages).citations,[]);
  assert.throws(()=>checkedAnswer('Invented [V1]',passages));
});

test('roadmap start ignores site navigation and requires visual evidence when an image was sent',()=>{
  const question='What is the first thing on the roadmap?';
  const header='Login Sign Up Join 3.2M + members learning through roadmaps Sign up free Roadmaps AI Tutor Courses ← All Roadmaps';
  const pages=[header,'Start here → Foundations','AI Agents Related Roadmaps'];
  assert.equal(suggestedVisual(question,pages,true,3,'auto'),2);
  assert.equal(suggestedVisual(question,[header,'Introduction','AI Agents Related Roadmaps'],true,3,'auto'),3);
  assert.equal(suggestedVisual(question,pages,true,3,'auto',1),1);
  assert.equal(suggestedVisual(question,[header+' Start here → Basics','Related Roadmaps'],true,2,'auto'),1);
  const {passages,partial}=selectPassages(pages,question,undefined,2);
  assert.equal(partial,true);
  assert.equal(passages[0].page,2);
  assert.ok(!passages.some(p=>p.text.includes('Login')));
  const sources=[...passages,{id:'V1',visual:true,page:1,text:'',start:0}];
  const bad='The first thing listed is "Login," which appears as a navigation option [S1] and at the top right of the page image [V1].';
  assert.deepEqual(checkedAnswer(bad,sources,question,true).citations,[]);
  assert.deepEqual(checkedAnswer('Foundations [S1]',sources,question,true).citations,[]);
  assert.equal(checkedAnswer('Foundations [V1]',sources,question,true).citations.length,1);
  assert.equal(checkedAnswer(bad,sources,'What is the first navigation option on this roadmap?',true).answer,bad);
});

test('short follow-ups stay with cited evidence and named questions start fresh',()=>{
  const q='What should I learn next?';
  assert.ok(isFollowUp(q));
  assert.ok(isFollowUp('What comes after that?'));
  assert.ok(isFollowUp('What is next?'));
  assert.ok(!isFollowUp('What should I learn next about Python?'));
  const sources=[{id:'electronics'},{id:'roadmap'},{id:'languages'}];
  const cited=[{sourceId:'electronics'},{visual:true}];
  assert.deepEqual(contextSources(q,sources,cited,'roadmap'),[sources[1]]);
  assert.deepEqual(contextSources('Explain that',sources,cited,'roadmap'),sources.slice(0,2));
  assert.deepEqual(contextSources(q,sources,[{sourceId:'languages'}]),[sources[2]]);
});

test('learning guidance separates prerequisites, intermediate labels and milestones',()=>{
  const adaptive=learningGuidance('What should I learn next?','adaptive',true,'What is first on the roadmap?');
  assert.match(adaptive,/immediate learning topic/);
  assert.match(adaptive,/BETWEEN boxes/);
  assert.match(adaptive,/Never infer mastery/);
  assert.match(adaptive,/required or optional only when the source supports/);
  assert.match(adaptive,/CLARIFY_STEP/);
  const manual=learningGuidance('Walk me through this procedure','guided',false);
  assert.match(manual,/Check readiness/);
  assert.match(manual,/explicit textual ordering/);
  const main=learningGuidance('What is the next lesson?','main',true);
  assert.match(main,/omit optional branches/);
  assert.match(main,/Preserve mandatory steps/);
  assert.equal(learningGuidance('What is the valve pressure?','guided',false),'');
  assert.ok(isLearningMode('guided'));
  assert.ok(!isLearningMode('unexpected'));
});
test('learning choices reuse context only for short replies',()=>{
  for(const q of ['Review prerequisites','Continue along the main path','What are the prerequisites?','Explain the basics']){
    assert.ok(isFollowUp(q),q);
  }
  assert.ok(!isFollowUp('Explain the basics of Python'));
});

test('saved knowledge chats survive restart, respect vault and lock, and reject stale edits',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sb-history-'));
  const old={...process.env};
  delete process.env.SECOND_BRAIN_MASTER_PASSWORD;
  delete process.env.SECOND_BRAIN_VAULT_PATH;
  async function start(){
    const {app,db,vault}=createSecondBrainApp({dataDir:path.join(dir,'data'),envFilePath:path.join(dir,'.env')});
    const server=app.listen(0,'127.0.0.1');
    await new Promise<void>(resolve=>server.once('listening',resolve));
    const addr=server.address();assert(addr&&typeof addr!=='string');
    const base='http://127.0.0.1:'+addr.port;
    async function post(route:string,body:object,expected=200,token=''){
      const res=await fetch(base+'/api/'+route,{method:'POST',headers:{Origin:base,'Content-Type':'application/json',
        ...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});
      const data=await res.json();
      assert.equal(res.status,expected,data.error);
      return data;
    }
    async function stop(){
      await new Promise<void>(resolve=>server.close(()=>resolve()));
      db.db.close();
    }
    const raw=()=>String(db.db.prepare('SELECT payload FROM knowledge_chats').get()?.payload);
    const studyRaw=()=>String(db.db.prepare('SELECT payload FROM learning_plans').get()?.payload);
    return {post,vault,stop,raw,studyRaw};
  }
  let api=await start();
  try{
    api.vault.switchToBlankVault();
    const {vault}=await api.post('documents/catalog',{});
    const history=(body:object,status=200,token='')=>api.post('documents/history',{vault,...body},status,token);
    const source={id:'doc',vaultId:vault,contentHash:'hash',title:'Local manual',path:'Sources/manual.md',document:true,pdf:true,visuals:['Page 1']};
    const turn={question:'Which step?',answer:'Start here [V1] [S1]',learning:'guided',model:'test',
      citations:[{id:'V1',page:1,text:'',visual:true},{id:'S1',text:'Cited excerpt',sourceId:source.id,page:1}],
      plan:{count:2,partial:false,picture:{id:source.id,index:1},sources:[source],passages:['uncited evidence']}};
    const chat={title:'Private lesson',learning:'guided',turns:[turn]};
    const save={action:'save',confirmed:true,chat};
    assert.deepEqual((await history({action:'list'})).items,[]);
    await history({...save,confirmed:false},400);
    await history({...save,vault:'other'},400);
    const created=await history(save);
    assert.ok(!api.raw().includes('uncited evidence'));
    assert.equal((await history({action:'list',query:'START HERE'})).items.length,1);
    const edit={...save,current:created,chat:{...chat,title:'Updated lesson',turns:[turn,{...turn,replyTo:0}]}};
    const updated=await history(edit);
    await history(edit,400);
    await history({action:'delete',...created,confirmed:true},400);
    await history({action:'open',id:created.id,vault:'other'},400);
    const study=(body:object,status=200,token='')=>api.post('documents/learning',{vault,...body},status,token);
    const plan={goal:'Private study goal',cards:[{prompt:'First?',answer:'Learn [S1]',refs:[{id:'S1',text:'Study excerpt',label:'Manual'}],
      prerequisite:true,status:'New',due:0,interval:0}]};
    const make={action:'save',plan,confirmed:true};
    await study({...make,confirmed:false},400);
    await study({...make,vault:'wrong'},400);
    await study({...make,plan:{...plan,cards:[]}},400);
    const original=await study(make);
    const rated={...plan,cards:[{...plan.cards[0],reviews:[{at:1000,rating:'Practice'}]}]};
    const revised=await study({...make,plan:rated,current:original});
    await study({...make,current:original},400);
    await study({action:'delete',...original,confirmed:true},400);
    assert.equal((await study({action:'list'})).items[0].due,1);
    assert.ok(api.studyRaw().includes(plan.goal));
    const password='TestPassword!2026';
    const auth=await api.post('security/setup',{password,idleTimeoutMinutes:10});
    assert.ok(!api.raw().includes('Updated lesson')&&!api.raw().includes('Cited excerpt'));
    await api.post('security/lock',{},200,auth.token);
    assert.ok(!api.studyRaw().includes(plan.goal));
    await study({action:'list'},401,auth.token);
    await history({action:'list'},401,auth.token);
    await api.stop();
    api=await start();
    const {token}=await api.post('security/unlock',{password});
    assert.deepEqual((await study({action:'open',id:original.id},200,token)).plan,rated);
    await study({action:'delete',...revised,confirmed:true},200,token);
    assert.equal((await study({action:'list'},200,token)).items.length,0);
    const reopened=await history({action:'open',id:updated.id},200,token);
    assert.equal(reopened.chat.learning,'guided');
    assert.equal(reopened.chat.turns.length,2);
    assert.equal(reopened.chat.turns[1].replyTo,0);
    assert.deepEqual(reopened.chat.turns[1].citations,turn.citations);
    assert.equal(reopened.chat.turns[0].plan.picture.index,1);
    const latest=await history({...save,current:updated},200,token);
    assert.ok(!api.raw().includes('Private lesson'));
    await history({action:'delete',...latest,confirmed:true},200,token);
    await history({action:'open',id:latest.id},400,token);
    assert.deepEqual((await history({action:'list'},200,token)).items,[]);
  }finally{
    await api.stop();fs.rmSync(dir,{recursive:true,force:true});process.env=old;
  }
});

test('top items prefer the start of the central path over adjacent roadmaps',()=>{
  const q='What are the top 3 item on the AI roadmap?';
  const pages=['Login Sign Up Join members learning through roadmaps','Course navigation',
    'AI Agents Related Roadmaps AI Engineer Introduction Learn the Pre-requisites LLM Basics Transformers & LLMs',
    'Evaluation','Tools','Top related roadmaps AI Engineer Inference Eng. Prompt & Context Eng.','About'];
  assert.equal(suggestedVisual(q,pages,true,7,'auto'),3);
  assert.equal(suggestedVisual(q+' Page 6',pages,true,7,'auto'),6);
  assert.equal(suggestedVisual(q,pages,true,7,'text'),0);
  const answer=checkedAnswer('The three adjacent tracks are AI Engineer and others [V1].',
    [{id:'V1',page:6,start:0,text:'',visual:true}],q);
  assert.deepEqual(answer.citations,[]);
  assert.match(learningGuidance(q,'adaptive',true),/first items in path order/);
  assert.doesNotMatch(learningGuidance('What are the top 3 related roadmaps?','adaptive',true),/first items in path order/);
});

test('starting-point follow-ups preserve the cited subject, including common typing errors',()=>{
  const q='What would be the easiest wat to start?';
  for(const text of [q,'What would be the easiest way to start?', 'Where do I begin?', 'How can I get started?']){
    assert.ok(isFollowUp(text),text);
  }
  for(const text of ['How can I get started with electronics?', 'What would be the easiest way to start Python?','What do i need to learn to me a AI Engineer?']){
    assert.equal(isFollowUp(text),false,text);
  }
  const cited=contextSources(q,[{id:'roadmap'},{id:'terms'},{id:'electronics'}],[{sourceId:'terms'},{sourceId:'roadmap'}]);
  assert.deepEqual(cited.map(x=>x.id),['roadmap','terms']);
  assert.match(learningGuidance(q,'adaptive',false,'What do i need to learn to me a AI Engineer?'),/beginner-friendly/);
});

test('repeated starting questions recover the original subject in older saved chats',()=>{
  const turn=(question:string,...ids:string[])=>({question,plan:{},citations:ids.map(sourceId=>({sourceId}))});
  const q='What would be the easiest way to start?';
  const history=[
    turn('What are the top 3 item on the AI roadmap?','roadmap'),
    turn('What do i need to learn to me a AI Engineer?','terms','roadmap'),
    turn('What would be the easiest wat to start?','electronics'),
    turn(q,'review','python'),turn(q,'review','python')
  ];
  assert.equal(contextIndex(history,q,'auto',false),1);
  assert.equal(contextIndex(history,'Tell me more','auto',false),1);
  assert.equal(contextIndex(history,q,'continue',false),4);
  assert.equal(contextIndex(history,q,'new',false),-1);
  assert.equal(contextIndex(history,q,'auto',true),-1);
  assert.equal(contextIndex(history,q,'turn-0',false),0);
  assert.equal(contextIndex([...history,{...turn(q,'roadmap'),replyTo:0}],q,'auto',false),0);
  assert.equal(contextIndex([...history,{...turn(q,'python'),replyTo:null}],q,'auto',false),5);
  assert.equal(contextIndex([...history,turn('What is next?','roadmap')],'What is next?','auto',false),5);
  assert.equal(contextIndex([turn(q,'other')],q,'auto',false),-1);
  assert.equal(contextIndex(history,'How do I start with Python?','auto',false),-1);
});

test('study cards keep cited evidence, prioritize prerequisites and space self-assessed practice',async()=>{
  const {draftCards,assess,nextCard,finished}=await import('../src/types/study.ts');
  const cards=draftCards({question:'What comes first?',vault:'local',
    answer:'Then study **LLMs** with a glossary [S1].\nPrerequisites include Git [S2].\nUncited comment',
    refs:[{id:'S1',label:'Glossary',text:'Terms'},{id:'S2',label:'Roadmap',text:'Git'}]});
  assert.equal(cards.length,2);
  assert.equal(cards[0].refs[0].text,'Git');
  assert.ok(!cards[1].prompt.includes('LLMs'));
  const again=assess(cards[0],'Practice',100);
  assert.equal(again.due,600100);
  assert.equal(nextCard([again,cards[1]],100),1);
  const learned=assess(again,'Learning',600100);
  assert.equal(learned.interval,1);
  assert.equal(assess(learned,'Learning').interval,3);
  assert.equal(assess({...learned,interval:81},'Learning').interval,90);
  assert.ok(!finished(learned));
  assert.equal(nextCard([assess(learned,'Mastered'),assess(again,'Complete')]),-1);
});
