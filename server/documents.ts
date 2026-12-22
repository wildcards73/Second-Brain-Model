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

const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

export function extractDocument(bytes: Buffer, ext: string): Promise<string> {
  return processDocument(bytes, ext, false).then(result => result.text);
}

type Extraction = {text:string; visuals:string[]; image?:Omit<AnalysisImage,'name'>};
function processDocument(bytes:Buffer, ext:string, inventory:boolean, visual?:number):Promise<Extraction> {
  if (ext === 'pdf' && visual !== undefined) return renderPdfPage(bytes, visual);
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./documentWorker.mjs', import.meta.url), {
      workerData: { bytes: Uint8Array.from(bytes), ext, inventory, visual }, execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: 192 },
    });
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
  sameOrigin: (req: Request, res: Response) => boolean) {
  const previews = new Map<string, { binding: string; expires: number; textHash: string; count:number }>();
  let busy = false;
  app.post(['/api/documents/preview', '/api/documents/visual', '/api/documents/save'], async (req, res) => {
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
          res.json({token:key, text:extracted, visuals});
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
