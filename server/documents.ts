import {createInterface} from 'node:readline';
import {knowledgeHistory} from './knowledgeHistory.ts';
import {knowledgeChat} from './knowledgeChat.ts';
import { askDocument, localDocumentModels } from './documentQuestions.ts';
import { savedDocuments } from './savedDocuments.ts';
import type { LocalBrainDatabase } from './db.ts';
import { validateImage } from './imageAnalysis.ts';
import type { AnalysisImage } from '../src/types/imageAnalysis.ts';
import { renderPdfPage } from './pdfRenderer.ts';
import { Worker } from 'node:worker_threads';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { Express, Request, Response } from 'express';
import { vaultHash } from './researchStorage.ts';
import { resolveVaultPath, type VaultManager } from './vaultManager.ts';
import type { SecurityManager } from './security.ts';
import {learningPlans} from './learningPlans.ts';

const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

export function extractDocument(bytes: Buffer, ext: string): Promise<string> {
  return processDocument(bytes, ext, false).then(result => result.text);
}

// PDF.js workers are short-lived. Rate-limit only repeated TrueType hint diagnostics
// in the parent so reopening a document does not flood the terminal.
export function pdfWarningReporter(write:(line:string)=>void,now=Date.now){
  const seen=new Set<string>();
  let reset=now()+60000;
  return (line:string)=>{
    if(!/^Warning: TT: undefined function: \d{1,5}$/.test(line))return write(line);
    const time=now();
    if(time>=reset){seen.clear();reset=time+60000;}
    if(seen.has(line))return;
    if(seen.size<128)seen.add(line);
    write(line);
  };
}
const reportPdfWarning=pdfWarningReporter(line=>console.warn(line));

type Extraction = {pageTexts?:string[]; text:string; visuals:string[]; image?:Omit<AnalysisImage,'name'>};
function processDocument(bytes:Buffer, ext:string, inventory:boolean, visual?:number):Promise<Extraction> {
  if (ext === 'pdf' && visual !== undefined) return renderPdfPage(bytes, visual);
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./documentWorker.mjs', import.meta.url), {
      stderr:ext==='pdf',
      workerData: { bytes: Uint8Array.from(bytes), ext, inventory, visual }, execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: 192 },
    });
    if(ext==='pdf')createInterface({input:worker.stderr,crlfDelay:Infinity}).on('line',reportPdfWarning);
    const timer = setTimeout(() => {
      reject(new Error('Extraction timed out. Try a smaller document.'));
      void worker.terminate();
    }, 30000);
    worker.once('message', result => {
      clearTimeout(timer);
      if (result.error) reject(new Error(result.error));
      else resolve(result);
      void worker.terminate();
    });
    worker.once('error', () => reject(new Error('Document processor failed. Check dependencies and file size.')));
    worker.once('exit', () => {
      clearTimeout(timer);
      reject(new Error('Document processor stopped unexpectedly.'));
    });
  });
}

export function installDocuments(app: Express, vault: VaultManager, security: SecurityManager,
  sameOrigin: (req: Request, res: Response) => boolean, db:LocalBrainDatabase, hidden:(path:string)=>boolean) {
  const chat=knowledgeChat(db,vault,hidden,processDocument);
  const savedFiles=savedDocuments(db,vault,hidden);
  const previews = new Map<string, { binding: string; expires: number; textHash: string; count:number }>();
  let busy = false;
  app.post(['/api/documents/learning','/api/documents/history','/api/documents/catalog','/api/documents/knowledge-preview','/api/documents/knowledge-ask','/api/documents/models', '/api/documents/ask', '/api/documents/list', '/api/documents/open', '/api/documents/page', '/api/documents/preview', '/api/documents/visual', '/api/documents/save'], async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!sameOrigin(req, res)) return;
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress || '') ||
        !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host || '') ||
        req.headers['x-forwarded-for'] || req.headers['x-forwarded-host'] ||
        (!security.isConfigured() && req.headers.authorization)) {
      res.status(403).json({error:'Open Second Brain on this computer to import documents.'});
      return;
    }
    try {
      const guard = () => {
        if (security.isLocked() || (security.isConfigured() && !security.validateSession(req.headers.authorization, false)))
          throw new Error('Unlock Second Brain first.');
        if (vault.getActiveVaultConfig().isSampleVault) throw new Error('Switch to My Brain first.');
        return vaultHash(vault);
      };
      const id = guard();
      if(req.path.endsWith('/learning')){
        if(req.body?.vault!==id)throw new Error('Active vault changed. Reopen Learning Agent.');
        res.json(learningPlans(db,security,id,req.body));
        return;
      }
      if(req.path.endsWith('/history')){
        if(req.body?.vault!==id)throw new Error('Active vault changed. Reopen Knowledge Chat.');
        res.json(knowledgeHistory(db,security,id,req.body));
        return;
      }
      if(req.path.endsWith('/list')) {
        res.json({items:savedFiles.list()});
        return;
      }
      if(req.path.endsWith('/models')){
        const inventory=await localDocumentModels(db);
        if(guard()!==id)throw new Error('Vault changed.');
        res.json(inventory);
        return;
      }
      if(req.path.endsWith('/catalog')){res.json({items:chat.catalog(),vault:id,protected:security.isConfigured()});return;}
      if(req.path.endsWith('/knowledge-preview')||req.path.endsWith('/knowledge-ask')){
        if(busy)throw new Error('Document processor busy. Try again shortly.');
        const controller=new AbortController();
        const cancel=()=>controller.abort();
        res.once('close',cancel);
        busy=true;
        try{
          const check=()=>{if(guard()!==id)throw new Error('Vault changed.');};
          const result=await chat.run(req.body,req.path.endsWith('/knowledge-ask'),check,controller.signal);
          check();
          if(!res.destroyed)res.json(result);
        }finally{busy=false;res.off('close',cancel);}
        return;
      }
      const asking=req.path.endsWith('/ask');
      if(asking || req.path.endsWith('/open') || req.path.endsWith('/page')) {
        if(busy) throw new Error('Document processor busy. Try again shortly.');
        const {target,index}=req.body || {};
        const {bytes,ext,digest,name,reviewed}=savedFiles.load(target);
        const page=req.path.endsWith('/page');
        if(page && (ext==='txt' || !Number.isInteger(index) || index<1 || index>200))
          throw new Error('Invalid page or picture number.');
        busy=true;
        try {
          const result=await processDocument(bytes,ext,true,page?index:undefined);
          if(guard()!==id || savedFiles.load(target).digest!==digest) throw new Error('Source changed during review.');
          if(asking) {
            const controller=new AbortController();
            const cancel=()=>controller.abort();
            res.once('close',cancel);
            try {
              if(res.destroyed) return;
              const check=()=>{
                if(guard()!==id || savedFiles.load(target).digest!==digest)throw new Error('Source changed during the question.');
              };
              const answer=await askDocument(db,ext==='pdf'?result.pageTexts||[]:[result.text],req.body,check,controller.signal,{
                pdf:ext==='pdf',count:result.visuals.length,
                async render(index){
                  const {image}=await processDocument(bytes,ext,true,index);
                  if(!image)throw new Error('Unable to render the selected visual.');
                  validateImage(image.mimeType,Buffer.from(image.data,'base64'));
                  return 'data:'+image.mimeType+';base64,'+image.data;
                }
              });
              res.json(answer);
            } finally {res.off('close',cancel);}
          } else if(page) {
            if(!result.image) throw new Error('Unable to display this visual.');
            validateImage(result.image.mimeType,Buffer.from(result.image.data,'base64'));
            res.json(result.image);
          } else {
            res.json({name,ext,digest,reviewed,visuals:result.visuals,
              pages:ext==='pdf'?result.pageTexts:[result.text]});
          }
        } finally { busy=false; }
        return;
      }
      const { name, data, token, confirmed, privateNote, text } = req.body || {};
      if (typeof name !== 'string' || !/^[^/\\\x00-\x1f]{1,200}\.(pdf|docx|txt)$/i.test(name))
        throw new Error('Choose a PDF, DOCX or TXT file.');
      if (typeof data !== 'string' || !data || data.length > 13981016)
        throw new Error('Choose a nonempty document up to 10 MiB.');
      const bytes = Buffer.from(data, 'base64');
      if (bytes.length > 10485760 || bytes.toString('base64') !== data) throw new Error('Invalid document data or size.');
      const ext = name.split('.').pop()!.toLowerCase();
      if (ext === 'pdf' && !bytes.subarray(0,1024).includes('%PDF-')) throw new Error('Invalid PDF header.');
      const digest = hash(bytes);
      const binding = hash(JSON.stringify([id, req.headers.authorization, name, digest]));
      for (const [key, item] of previews) if (item.expires <= Date.now()) previews.delete(key);
      if (req.path.endsWith('/preview')) {
        if (busy) throw new Error('Another document is being extracted. Try again shortly.');
        busy = true;
        try {
          const {text:extracted, visuals} = await processDocument(bytes, ext, true);
          if (guard() !== id) throw new Error('Vault changed. Choose your file again.');
          const key = randomUUID();
          if (previews.size >= 32) previews.delete(previews.keys().next().value!);
          previews.set(key, { binding, expires: Date.now() + 900000, textHash: hash(extracted), count:visuals.length });
          const attachment='Sources/Document Attachments/'+digest+'.'+ext+(ext==='txt'?'.bin':'');
          const duplicate=!hidden(attachment) && fs.existsSync(resolveVaultPath(vault.getActiveVaultConfig().vaultPath,attachment));
          res.json({token:key, text:extracted, visuals, duplicate});
        } finally { busy = false; }
        return;
      }
      const preview = previews.get(token);
      if (req.path.endsWith('/visual')) {
        const index = req.body.index;
        if (!preview || preview.binding !== binding || !Number.isInteger(index) || index < 1 || index > preview.count)
          throw new Error('Choose a valid visual from the active document preview.');
        if (busy) throw new Error('Document processor busy. Try again shortly.');
        busy = true;
        try {
          const {image} = await processDocument(bytes, ext, true, index);
          if (!image || guard() !== id || previews.get(token) !== preview || preview.expires <= Date.now())
            throw new Error('The preview changed or expired. Reopen the document.');
          validateImage(image.mimeType, Buffer.from(image.data,'base64'));
          res.json({...image,name:name+' · '+(ext==='pdf'?'page ':'image ')+index});
        } finally { busy = false; }
        return;
      }
      if (confirmed !== true || typeof privateNote !== 'boolean' || !preview || preview.binding !== binding)
        throw new Error('Approval requires a matching, unexpired preview in this vault. Preview the file again.');
      if (typeof text !== 'string' || !text.trim() || text.length > 150000 || text.includes('\0'))
        throw new Error('Review the text before saving. The limit is 150,000 characters.');
      const tags = ['document-import', ext];
      if (privateNote) {
        const protectedTag = security.getPolicy().localOnlyTags[0];
        if (!protectedTag) throw new Error('Configure a local-only privacy tag before saving privately.');
        tags.push('local-only', protectedTag);
      }
      const root = vault.getActiveVaultConfig().vaultPath;
      const dir = 'Sources/Document Attachments';
      const rel = dir + '/' + digest + '.' + ext + (ext === 'txt' ? '.bin' : '');
      fs.mkdirSync(resolveVaultPath(root, dir), {recursive:true});
      const file = resolveVaultPath(root, rel);
      try { fs.writeFileSync(file, bytes, {flag:'wx'}); }
      catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
        const stat = fs.lstatSync(file);
        if (!stat.isFile() || stat.size !== bytes.length || hash(fs.readFileSync(file)) !== digest)
          throw new Error('The existing attachment differs. No overwrite performed.');
      }
      const title = name.slice(0,-ext.length-1).replace(/[^\p{L}\p{N} ._-]/gu, ' ').trim().slice(0,100) || 'Imported document';
      const body = ['Original filename: ' + name.replace(/[<>\[\]]/g, '_'), 'Attachment: ' + rel, 'SHA-256: ' + digest,
        'Imported: ' + new Date().toISOString(), hash(text) === preview.textHash ? 'Reviewed extraction' : 'Reviewed extraction with user edits',
        '## Document text', text.split(/\r\n?|\n/).map(line => '    ' + line).join('\n')].join('\n\n');
      const saved = vault.saveQuickNote({title, text:body, tags, explicitFolder:'Sources', clientNoteToken:'doc:' + token});
      previews.delete(token);
      res.json({relativePath:saved.relativePath, attachmentPath:rel});
    } catch (error) {
      res.status(400).json({error:error instanceof Error && !('code' in error) ? error.message : 'Could not import this document. Check vault permissions.'});
    }
  });
}
