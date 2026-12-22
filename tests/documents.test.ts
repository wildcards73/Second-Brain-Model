import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import JSZip from 'jszip';
import { createSecondBrainApp } from '../server/appFactory.ts';
import { extractDocument } from '../server/documents.ts';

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
