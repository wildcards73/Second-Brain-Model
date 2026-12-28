import { parentPort, workerData } from 'node:worker_threads';

// Only visual PDF requests arrive through a dedicated Node process.
const input = parentPort ? workerData : await new Promise(resolve => process.once('message',resolve));
const { bytes, ext, visual, inventory } = input;
function reply(result) {
  if (parentPort) parentPort.postMessage(result);
  else process.send(result, () => { if (process.connected) process.disconnect(); });
}
const visuals = [];
const pageTexts = [];
let image;
const maxImage = 5 * 1024 * 1024;
const limit = 150000;
function reject(message) {
  throw Object.assign(new Error(message), { userFacing: true });
}
function check(text) {
  if (text.length > limit) reject('More than 150,000 characters. Split the document into smaller files.');
  return text;
}
const decode = data => new TextDecoder('utf-8', { fatal: true }).decode(data);

async function unpack(entry, maximum) {
  const chunks = [];
  let size = 0;
  await new Promise((resolve, fail) => {
    const stream = entry.internalStream('nodebuffer');
    stream.on('data', chunk => {
      size += chunk.length;
      if (size > maximum) {
        stream.pause();
        fail(Object.assign(new Error('This Word component exceeds its size limit.'), {userFacing:true}));
        return;
      }
      chunks.push(chunk);
    }).on('error', fail).on('end', resolve).resume();
  });
  return Buffer.concat(chunks);
}

async function readWord() {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(bytes);
  const entry = zip.file('word/document.xml');
  if (!entry || !zip.file('[Content_Types].xml') || zip.file('word/vbaProject.bin')) {
    reject('Choose a standard Word .docx document without macros.');
  }
  const xml = decode(await unpack(entry, 8000000));
  if (/<!DOCTYPE/i.test(xml)) reject('Unsupported Word XML.');
  const { load } = await import('cheerio');
  const $ = load(xml, { xml: true });
  const body = $('w\\:body');
  body.find('w\\:del, w\\:instrText').remove();
  body.find('w\\:tab').replaceWith('\t');
  body.find('w\\:br, w\\:cr').replaceWith('\n');
  body.find('w\\:p').append('\n');
  const rels = zip.file('word/_rels/document.xml.rels');
  if (rels && (inventory || visual)) {
    const relXml = decode(await unpack(rels, 1000000));
    if (/<!DOCTYPE/i.test(relXml)) reject('Unsupported Word relationships.');
    const rel = load(relXml, { xml: true });
    const targets = new Map();
    rel('Relationship').each((_, el) => {
      const { Id, Target, TargetMode, Type } = el.attribs;
      if ((!TargetMode || TargetMode === 'Internal') && Type?.endsWith('/image') &&
          /^(?:\/word\/)?media\/[^/\\:]+\.(png|jpe?g|webp)$/i.test(Target)) {
        targets.set(Id, Target.startsWith('/') ? Target.slice(1) : 'word/' + Target);
      }
    });
    const seen = new Set();
    body.find('a\\:blip, v\\:imagedata').each((_, el) => {
      const key = targets.get(el.attribs['r:embed'] || el.attribs['r:id']);
      if (!key || seen.has(key) || !zip.file(key)) return;
      seen.add(key);
      if (seen.size > 200) reject('More than 200 embedded pictures. Split the Word file first.');
      visuals.push('Image ' + seen.size + ' · ' + key.slice(11, 91));
    });
    if (visual) {
      const path = [...seen][visual - 1];
      if (!path) reject('Image unavailable.');
      const format = path.split('.').pop().toLowerCase().replace(/^jpg$/, 'jpeg');
      image = { mimeType: 'image/' + format, data: (await unpack(zip.file(path), maxImage)).toString('base64') };
      return '';
    }
  }
  return check(body.text().replace(/\n[ \t]+/g, '\n'));
}

async function readPdf() {
  if (visual) {
    const canvas = await import('@napi-rs/canvas');
    globalThis.DOMMatrix = canvas.DOMMatrix;
    globalThis.Path2D = canvas.Path2D;
    globalThis.ImageData = canvas.ImageData;
  }
  const { getDocumentProxy } = await import('unpdf');
  // unpdf resolves standard_fonts and packed CMaps from the pinned local pdfjs-dist.
  // Keep system font substitution and network fetching disabled for both paths.
  const doc = await getDocumentProxy(bytes, { useSystemFonts: false, useWorkerFetch: false, disableFontFace: true });
  if (doc.numPages > 200) reject('PDF exceeds 200 pages. Split it before importing.');
  for (let i = 1; i <= doc.numPages; i++) visuals.push('Page ' + i);
  if (visual) {
    const { renderPageAsImage } = await import('unpdf');
    const page = await doc.getPage(visual);
    const view = page.getViewport({scale:1});
    const scale = 1800 / Math.max(view.width, view.height);
    if (!Number.isFinite(scale) || Math.min(view.width, view.height) * scale < 1) reject('Invalid page dimensions.');
    const rendered = await renderPageAsImage(doc, visual, {
      canvasImport: () => import('@napi-rs/canvas'), scale, format:'jpeg', quality:0.94, maxCanvasPixels:16000000
    });
    if (rendered.length > maxImage) reject('Rendered page exceeds 5 MiB.');
    image = { mimeType:'image/jpeg', data:Buffer.from(rendered).toString('base64') };
    return '';
  }
  const pages = [];
  let total = 0;
  let count = 0;
  for (let i = 1; i <= doc.numPages; ++i) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const text = content.items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('').trim();
    page.cleanup();
    pageTexts.push(text);
    if (text) count++;
    pages.push('Page ' + i + '\n' + (text || '[No extractable text on this page]'));
    total += pages.at(-1).length;
    if (total > limit) reject("PDF text exceeds 150,000 characters. Split the document.");
  }
  if (!count && inventory) return '';
  if (!count) reject('No selectable PDF text. For scans, import a page screenshot under Image Analysis.');
  return check(pages.join('\n\n'));
}

try {
  const raw = ext === 'pdf' ? await readPdf() : ext === 'docx' ? await readWord() : check(decode(bytes));
  if (/[\x00-\x08\x0b\x0e-\x1f]/.test(raw)) reject('File contains binary data. Choose a text document.');
  const text = raw.replace(/\r\n?|\f/g,'\n').trim();
  if (!text && !image && !(inventory && visuals.length)) reject('No readable text was found in this document.');
  reply({ text, visuals, image, pageTexts });
} catch (err) {
  reply({ error: err.userFacing ? err.message :
    visual ? 'Could not render this visual. Check the local canvas installation or try another page.' : ext === 'txt' ? 'Choose a UTF-8 text file.' : 'Unable to extract text. Check the format and remove password protection.' });
}
