import JSZip from 'jszip';

export interface IncomingFilePayload {
  id?: string;
  fileName?: string;
  relativePath?: string;
  mimeType?: string;
  size?: number;
  encoding?: 'text' | 'base64' | 'metadata-only';
  data?: string;
  content?: string; // legacy text field support
  targetFormat?: string;
}

export interface ExtractedFileForAI {
  id: string;
  fileName: string;
  relativePath: string;
  mimeType: string;
  formatLabel: string;
  size: number;
  textSummary: string;
  inlinePart?: {
    inlineData: {
      mimeType: string;
      data: string;
    };
  };
}

const GEMINI_INLINE_MIME_ALIASES: Record<string, string> = {
  'application/pdf': 'application/pdf',
  'image/png': 'image/png',
  'image/jpeg': 'image/jpeg',
  'image/jpg': 'image/jpeg',
  'image/webp': 'image/webp',
  'image/gif': 'image/gif',
  'image/heic': 'image/heic',
  'image/heif': 'image/heif',
  'audio/mpeg': 'audio/mpeg',
  'audio/mp3': 'audio/mpeg',
  'audio/wav': 'audio/wav',
  'audio/x-wav': 'audio/wav',
  'audio/wave': 'audio/wav',
  'audio/ogg': 'audio/ogg',
  'audio/aac': 'audio/aac',
  'audio/flac': 'audio/flac',
  'audio/mp4': 'audio/mp4',
  'audio/x-m4a': 'audio/mp4',
  'audio/m4a': 'audio/mp4',
  'audio/webm': 'audio/webm',
  'video/mp4': 'video/mp4',
  'video/webm': 'video/webm',
  'video/quicktime': 'video/quicktime',
  'video/mpeg': 'video/mpeg',
};

const OFFICE_AND_ARCHIVE_EXTS = new Set([
  'docx',
  'xlsx',
  'pptx',
  'odt',
  'ods',
  'odp',
  'epub',
  'zip',
]);

function getExtension(fileName: string): string {
  const idx = fileName.lastIndexOf('.');
  return idx >= 0 ? fileName.slice(idx + 1).toLowerCase() : '';
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function stripXmlToReadableText(xml: string): string {
  const withBreaks = xml
    .replace(/<\/(w:p|w:tr|p|div|li|h[1-6]|tr|a:p|text:p|text:h)>/gi, '\n')
    .replace(/<(w:tab|tab)\b[^>]*\/?>/gi, '\t')
    .replace(/<(br|w:br)\b[^>]*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeXmlEntities(withBreaks)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function detectMagicSignature(buf: Buffer): string {
  if (buf.length < 4) return 'Small binary buffer';
  const hex4 = buf.subarray(0, 4).toString('hex').toUpperCase();
  const ascii8 = buf.subarray(0, 8).toString('ascii');
  if (ascii8.startsWith('%PDF-')) return 'PDF Document (%PDF)';
  if (hex4 === '504B0304') return 'ZIP / OpenXML Container (PK)';
  if (hex4 === '89504E47') return 'PNG Image';
  if (hex4.startsWith('FFD8FF')) return 'JPEG Image';
  if (ascii8.startsWith('GIF87a') || ascii8.startsWith('GIF89a')) return 'GIF Image';
  if (ascii8.startsWith('SQLite f')) return 'SQLite 3 Database';
  if (buf.subarray(0, 8).toString('hex').toUpperCase() === 'D0CF11E0A1B11AE1') {
    return 'Microsoft Legacy OLE2 Compound Document (.doc/.xls/.ppt)';
  }
  if (ascii8.startsWith('RIFF')) return 'RIFF Media Container (WAV/AVI/WEBP)';
  if (ascii8.startsWith('ID3') || hex4.startsWith('FFFB')) return 'MP3 Audio';
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') return 'ISO Base Media (MP4/MOV/M4A)';
  if (ascii8.startsWith('PAR1')) return 'Apache Parquet Columnar Data';
  if (hex4 === '7F454C46') return 'ELF Executable / Shared Library';
  if (buf.subarray(0, 2).toString('ascii') === 'MZ') return 'Windows PE Executable / DLL';
  return `Binary Stream (magic: 0x${hex4})`;
}

function extractPrintableStrings(buf: Buffer, maxChars = 7000): string {
  const chunks: string[] = [];
  const seen = new Set<string>();
  let total = 0;

  // Scan UTF-8 / ASCII printable runs
  let current = '';
  for (let i = 0; i < Math.min(buf.length, 512 * 1024); i++) {
    const b = buf[i];
    if ((b >= 32 && b <= 126) || b === 9 || b === 10 || b === 13) {
      current += String.fromCharCode(b);
    } else {
      const cleaned = current.trim();
      if (cleaned.length >= 5 && !seen.has(cleaned)) {
        seen.add(cleaned);
        chunks.push(cleaned);
        total += cleaned.length + 1;
        if (total >= maxChars) break;
      }
      current = '';
    }
  }
  if (current.trim().length >= 5 && total < maxChars) {
    chunks.push(current.trim());
  }

  // Also scan UTF-16LE strings (helpful for legacy .doc and Windows binaries)
  if (total < maxChars / 2) {
    let utf16 = '';
    const limit = Math.min(buf.length - 1, 256 * 1024);
    for (let i = 0; i < limit; i += 2) {
      const lo = buf[i];
      const hi = buf[i + 1];
      if (hi === 0 && lo >= 32 && lo <= 126) {
        utf16 += String.fromCharCode(lo);
      } else {
        const cleaned = utf16.trim();
        if (cleaned.length >= 6 && !seen.has(cleaned)) {
          seen.add(cleaned);
          chunks.push(cleaned);
          total += cleaned.length + 1;
          if (total >= maxChars) break;
        }
        utf16 = '';
      }
    }
  }

  return chunks.join('\n').slice(0, maxChars);
}

async function extractZipOrOfficeText(
  buf: Buffer,
  ext: string,
  fileName: string
): Promise<{ formatLabel: string; text: string }> {
  const zip = await JSZip.loadAsync(buf);
  const entryNames = Object.keys(zip.files).filter((name) => !zip.files[name].dir);

  if (ext === 'docx') {
    const xmlTargets = entryNames
      .filter((n) => /^word\/(document|header\d*|footer\d*|footnotes|comments)\.xml$/i.test(n))
      .sort();
    const parts: string[] = [];
    for (const target of xmlTargets) {
      const xml = await zip.files[target].async('string');
      const text = stripXmlToReadableText(xml);
      if (text) parts.push(text);
    }
    return {
      formatLabel: 'Word Document (.docx)',
      text: parts.join('\n\n').slice(0, 12000) || '(DOCX contains no extractable text)',
    };
  }

  if (ext === 'pptx') {
    const slideFiles = entryNames
      .filter((n) => /^ppt\/slides\/slide\d+\.xml$/i.test(n))
      .sort((a, b) => {
        const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
        const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
        return na - nb;
      });
    const slides: string[] = [];
    for (let i = 0; i < slideFiles.length && i < 60; i++) {
      const xml = await zip.files[slideFiles[i]].async('string');
      const text = stripXmlToReadableText(xml);
      if (text) slides.push(`[Slide ${i + 1}]\n${text}`);
    }
    return {
      formatLabel: 'PowerPoint Presentation (.pptx)',
      text: slides.join('\n\n').slice(0, 12000) || '(PPTX contains no extractable slide text)',
    };
  }

  if (ext === 'xlsx') {
    const sharedFile = zip.files['xl/sharedStrings.xml'];
    const sharedStrings: string[] = [];
    if (sharedFile) {
      const sharedXml = await sharedFile.async('string');
      const siMatches = sharedXml.match(/<si[\s\S]*?<\/si>/gi) ?? [];
      for (const si of siMatches) {
        sharedStrings.push(stripXmlToReadableText(si));
      }
    }

    const sheetFiles = entryNames
      .filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(n))
      .sort();
    const sheetTexts: string[] = [];
    for (const sf of sheetFiles.slice(0, 8)) {
      const sheetXml = await zip.files[sf].async('string');
      const rowMatches = sheetXml.match(/<row[\s\S]*?<\/row>/gi) ?? [];
      const rowsOut: string[] = [];
      for (const row of rowMatches.slice(0, 120)) {
        const cellMatches = row.match(/<c[\s\S]*?<\/c>/gi) ?? [];
        const vals: string[] = [];
        for (const cell of cellMatches) {
          const isShared = /t="s"/i.test(cell);
          const vMatch = cell.match(/<v>([\s\S]*?)<\/v>/i);
          const tMatch = cell.match(/<t[^>]*>([\s\S]*?)<\/t>/i);
          if (vMatch) {
            const rawVal = vMatch[1];
            vals.push(isShared ? (sharedStrings[Number(rawVal)] ?? rawVal) : rawVal);
          } else if (tMatch) {
            vals.push(decodeXmlEntities(tMatch[1]));
          }
        }
        if (vals.some((v) => v.trim())) {
          rowsOut.push(vals.join(', '));
        }
      }
      if (rowsOut.length > 0) {
        sheetTexts.push(`[${sf}]\n${rowsOut.join('\n')}`);
      }
    }
    return {
      formatLabel: 'Excel Spreadsheet (.xlsx)',
      text:
        sheetTexts.join('\n\n').slice(0, 12000) ||
        sharedStrings.slice(0, 200).join('\n').slice(0, 12000) ||
        '(XLSX contains no extractable cell data)',
    };
  }

  if (ext === 'odt' || ext === 'ods' || ext === 'odp') {
    const contentFile = zip.files['content.xml'];
    const xml = contentFile ? await contentFile.async('string') : '';
    return {
      formatLabel: `OpenDocument (.${ext})`,
      text: stripXmlToReadableText(xml).slice(0, 12000) || `(Empty .${ext} document)`,
    };
  }

  if (ext === 'epub') {
    const htmlEntries = entryNames
      .filter((n) => /\.(xhtml|html|htm|opf)$/i.test(n))
      .sort()
      .slice(0, 20);
    const chapters: string[] = [];
    for (const entry of htmlEntries) {
      const raw = await zip.files[entry].async('string');
      const cleaned = stripXmlToReadableText(raw);
      if (cleaned) chapters.push(`[${entry}]\n${cleaned.slice(0, 1500)}`);
    }
    return {
      formatLabel: 'EPUB E-Book (.epub)',
      text: chapters.join('\n\n').slice(0, 12000) || '(EPUB contains no readable text chapters)',
    };
  }

  // Generic ZIP archive
  const manifestLines = entryNames.slice(0, 80).map((name) => `- ${name}`);
  const sampleTexts: string[] = [];
  for (const name of entryNames) {
    if (sampleTexts.length >= 6) break;
    if (/\.(md|txt|json|csv|yaml|yml|xml|log|ts|js|py|html)$/i.test(name)) {
      try {
        const text = await zip.files[name].async('string');
        if (text.trim()) {
          sampleTexts.push(`[Archive Entry: ${name}]\n${text.slice(0, 1200)}`);
        }
      } catch {
        // Ignore unreadable zip entry
      }
    }
  }
  return {
    formatLabel: 'ZIP Archive (.zip)',
    text: [
      `Archive "${fileName}" contains ${entryNames.length} files:`,
      manifestLines.join('\n'),
      sampleTexts.length > 0 ? '\nSample Text Entries:\n' + sampleTexts.join('\n\n') : '',
    ]
      .filter(Boolean)
      .join('\n')
      .slice(0, 12000),
  };
}

export async function extractUniversalFileContent(
  input: IncomingFilePayload,
  fallbackIndex = 0
): Promise<ExtractedFileForAI> {
  const id = String(input.id ?? `file-${fallbackIndex}`);
  const fileName = String(input.fileName ?? 'untitled-file');
  const relativePath = String(input.relativePath ?? fileName);
  const mimeType = String(input.mimeType ?? 'application/octet-stream').toLowerCase();
  const size = Number(input.size ?? 0);
  const ext = getExtension(fileName);

  // Legacy text support or explicit text encoding
  const rawData =
    typeof input.data === 'string'
      ? input.data
      : typeof input.content === 'string'
      ? input.content
      : '';
  const encoding =
    input.encoding ?? (typeof input.content === 'string' ? 'text' : 'text');

  if (encoding === 'text') {
    const label = ext ? `${ext.toUpperCase()} Text File` : 'Text Document';
    return {
      id,
      fileName,
      relativePath,
      mimeType,
      formatLabel: label,
      size: size || rawData.length,
      textSummary: rawData.slice(0, 12000),
    };
  }

  if (encoding === 'metadata-only' || !rawData) {
    return {
      id,
      fileName,
      relativePath,
      mimeType,
      formatLabel: ext ? `${ext.toUpperCase()} Binary` : 'Binary File',
      size,
      textSummary: `[Large or binary file metadata]\nFile: ${relativePath}\nMIME: ${mimeType}\nSize: ${size} bytes\nSample/Header Notes:\n${rawData.slice(0, 4000)}`,
    };
  }

  const buffer = Buffer.from(rawData, 'base64');

  // Office / ZIP container extraction
  if (OFFICE_AND_ARCHIVE_EXTS.has(ext)) {
    try {
      const extracted = await extractZipOrOfficeText(buffer, ext, fileName);
      return {
        id,
        fileName,
        relativePath,
        mimeType,
        formatLabel: extracted.formatLabel,
        size: size || buffer.length,
        textSummary: extracted.text,
      };
    } catch {
      const strings = extractPrintableStrings(buffer, 5000);
      return {
        id,
        fileName,
        relativePath,
        mimeType,
        formatLabel: `${ext.toUpperCase()} File`,
        size: size || buffer.length,
        textSummary: strings || `[Unreadable ${ext.toUpperCase()} archive, ${buffer.length} bytes]`,
      };
    }
  }

  // Gemini native multimodal types (PDF, Image, Audio, Video)
  const normalizedGeminiMime =
    GEMINI_INLINE_MIME_ALIASES[mimeType] ??
    (ext === 'pdf'
      ? 'application/pdf'
      : ext === 'png'
      ? 'image/png'
      : ext === 'jpg' || ext === 'jpeg'
      ? 'image/jpeg'
      : ext === 'webp'
      ? 'image/webp'
      : ext === 'gif'
      ? 'image/gif'
      : ext === 'mp3'
      ? 'audio/mpeg'
      : ext === 'wav'
      ? 'audio/wav'
      : ext === 'ogg'
      ? 'audio/ogg'
      : ext === 'm4a'
      ? 'audio/mp4'
      : ext === 'aac'
      ? 'audio/aac'
      : ext === 'flac'
      ? 'audio/flac'
      : ext === 'mp4'
      ? 'video/mp4'
      : ext === 'webm'
      ? 'video/webm'
      : ext === 'mov'
      ? 'video/quicktime'
      : null);

  if (normalizedGeminiMime && buffer.length <= 14 * 1024 * 1024) {
    const kindLabel = normalizedGeminiMime.startsWith('image/')
      ? `Image (${ext.toUpperCase() || normalizedGeminiMime})`
      : normalizedGeminiMime.startsWith('audio/')
      ? `Audio (${ext.toUpperCase() || normalizedGeminiMime})`
      : normalizedGeminiMime.startsWith('video/')
      ? `Video (${ext.toUpperCase() || normalizedGeminiMime})`
      : 'PDF Document (.pdf)';

    return {
      id,
      fileName,
      relativePath,
      mimeType: normalizedGeminiMime,
      formatLabel: kindLabel,
      size: size || buffer.length,
      textSummary: `[Attached Multimodal Part for fileId="${id}" path="${relativePath}" (${kindLabel}, ${buffer.length} bytes). Inspect the attached binary/media part directly.]`,
      inlinePart: {
        inlineData: {
          mimeType: normalizedGeminiMime,
          data: rawData,
        },
      },
    };
  }

  // Universal fallback for ANY other binary format (.doc, .xls, .sqlite, .bin, .parquet, .dat, etc.)
  const signature = detectMagicSignature(buffer);
  const strings = extractPrintableStrings(buffer, 7000);
  return {
    id,
    fileName,
    relativePath,
    mimeType,
    formatLabel: ext ? `${ext.toUpperCase()} (${signature})` : signature,
    size: size || buffer.length,
    textSummary: [
      `[Universal Binary Inspection]`,
      `File: ${relativePath}`,
      `MIME Type: ${mimeType}`,
      `Detected Format: ${signature}`,
      `Size: ${buffer.length} bytes`,
      strings
        ? `Extracted Embedded Text / Strings:\n${strings}`
        : `No printable ASCII/UTF-16 text sequences found in binary payload.`,
    ].join('\n'),
  };
}
