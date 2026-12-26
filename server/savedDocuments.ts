import fs from 'node:fs';
import {createHash} from 'node:crypto';
import type {LocalBrainDatabase, VaultDocRow} from './db.ts';
import {parseMarkdownNote, resolveVaultPath, sha256, type VaultManager} from './vaultManager.ts';
import {vaultHash} from './researchStorage.ts';

type Target = {id:string; contentHash:string; vaultId:string};
export function savedDocuments(db:LocalBrainDatabase,vault:VaultManager,hidden:(path:string)=>boolean) {
  function eligible(doc:VaultDocRow) {
    if (!doc.searchable || doc.file_type!=='markdown' || !/\.md$/i.test(doc.relative_path)) return false;
    try {
      const tags=JSON.parse(doc.tags_json);
      return Array.isArray(tags) && tags.includes('document-import') && !hidden(doc.relative_path);
    } catch { return false; }
  }
  function list() {
    const vaultId=vaultHash(vault);
    return db.listVaultDocs().filter(eligible).map(doc=>({
      id:doc.id, contentHash:doc.content_hash, vaultId, title:doc.title, path:doc.relative_path
    }));
  }
  function load(target:Target) {
    if (!target || typeof target.id!=='string' || target.vaultId!==vaultHash(vault))
      throw new Error('Refresh saved documents in the active vault.');
    const doc=db.getVaultDocById(target.id);
    if (!doc || !eligible(doc) || doc.content_hash!==target.contentHash)
      throw new Error('Document changed or unavailable. Refresh saved documents.');
    const root=vault.getActiveVaultConfig().vaultPath;
    const file=resolveVaultPath(root,doc.relative_path);
    const stat=fs.lstatSync(file);
    if (!stat.isFile() || stat.size>1500000) throw new Error('Saved note is unavailable or too large.');
    const raw=fs.readFileSync(file,'utf8');
    if (sha256(raw)!==target.contentHash) throw new Error('Note changed. Refresh the vault index.');
    const body=parseMarkdownNote(raw,doc.relative_path).body;
    const boundary=body.indexOf('\n## Document text\n');
    if(boundary<0) throw new Error('Missing document text section.');
    const meta=body.slice(0,boundary);
    const match=meta.match(/^Attachment: (Sources\/Document Attachments\/([a-f0-9]{64})\.(pdf|docx|txt\.bin))$/m);
    if (!match || meta.match(/^SHA-256: ([a-f0-9]{64})$/m)?.[1]!==match[2] || hidden(match[1]))
      throw new Error('Invalid or unavailable original document reference.');
    const path=resolveVaultPath(root,match[1]);
    const info=fs.lstatSync(path);
    if (!info.isFile() || info.size>10485760) throw new Error('Original unavailable or too large.');
    const bytes=fs.readFileSync(path);
    if(createHash('sha256').update(bytes).digest('hex')!==match[2])
      throw new Error('The original file changed. Restore the matching attachment to verify citations.');
    return {bytes,ext:match[3].split('.')[0],digest:match[2],name:meta.match(/^Original filename: (.+)$/m)?.[1]||doc.title,
      reviewed:body.slice(boundary+'\n## Document text\n'.length).replace(/^    /gm,'').trim()};
  }
  return {list,load};
}
