export type FileEncodingKind = 'text' | 'base64' | 'metadata-only';

export interface UniversalFilePayload {
  fileName: string;
  relativePath: string;
  mimeType: string;
  size: number;
  lastModified: number;
  encoding: FileEncodingKind;
  data: string;
  truncated: boolean;
  formatLabel: string;
}

const EXTENSION_MIME_MAP: Record<string, string> = {
  md: 'text/markdown',
  markdown: 'text/markdown',
  txt: 'text/plain',
  log: 'text/plain',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  json: 'application/json',
  yaml: 'text/yaml',
  yml: 'text/yaml',
  toml: 'text/plain',
  xml: 'application/xml',
  html: 'text/html',
  htm: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  jsx: 'text/javascript',
  ts: 'text/typescript',
  tsx: 'text/typescript',
  py: 'text/x-python',
  rs: 'text/plain',
  go: 'text/plain',
  java: 'text/plain',
  c: 'text/plain',
  cpp: 'text/plain',
  h: 'text/plain',
  sql: 'text/sql',
  sh: 'text/x-shellscript',
  svg: 'image/svg+xml',
  rtf: 'application/rtf',
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  heic: 'image/heic',
  heif: 'image/heif',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  epub: 'application/epub+zip',
  zip: 'application/zip',
  doc: 'application/msword',
  xls: 'application/vnd.ms-excel',
  ppt: 'application/vnd.ms-powerpoint',
  sqlite: 'application/x-sqlite3',
  db: 'application/x-sqlite3',
};

const KNOWN_TEXT_EXTENSIONS = new Set([
  'md',
  'markdown',
  'txt',
  'json',
  'jsonl',
  'csv',
  'tsv',
  'log',
  'yaml',
  'yml',
  'toml',
  'xml',
  'html',
  'htm',
  'ts',
  'tsx',
  'js',
  'mjs',
  'cjs',
  'jsx',
  'py',
  'rs',
  'go',
  'java',
  'c',
  'cpp',
  'h',
  'hpp',
  'cs',
  'rb',
  'php',
  'swift',
  'kt',
  'sql',
  'sh',
  'bash',
  'zsh',
  'ps1',
  'bat',
  'org',
  'rst',
  'tex',
  'css',
  'scss',
  'less',
  'svg',
  'rtf',
  'ini',
  'cfg',
  'conf',
  'env',
  'example',
  'gitignore',
  'dockerfile',
  'graphql',
  'gql',
  'prisma',
]);

const KNOWN_BINARY_EXTENSIONS = new Set([
  'pdf',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'bmp',
  'ico',
  'heic',
  'heif',
  'mp3',
  'wav',
  'ogg',
  'm4a',
  'aac',
  'flac',
  'mp4',
  'webm',
  'mov',
  'avi',
  'mkv',
  'docx',
  'xlsx',
  'pptx',
  'odt',
  'ods',
  'odp',
  'epub',
  'zip',
  'tar',
  'gz',
  '7z',
  'rar',
  'doc',
  'xls',
  'ppt',
  'sqlite',
  'db',
  'parquet',
  'bin',
  'exe',
  'dll',
  'so',
  'dylib',
  'woff',
  'woff2',
  'ttf',
  'otf',
  'psd',
]);

export const MAX_INLINE_BINARY_BYTES = 10 * 1024 * 1024; // 10 MB per file for base64 multimodal/office parsing
const MAX_TEXT_CHARS = 45000;

export function getFileExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot >= 0 ? fileName.slice(dot + 1).toLowerCase() : '';
}

export function inferMimeType(fileName: string, browserMimeType?: string): string {
  if (browserMimeType && browserMimeType.trim() && browserMimeType !== 'application/octet-stream') {
    return browserMimeType.toLowerCase();
  }
  const ext = getFileExtension(fileName);
  return EXTENSION_MIME_MAP[ext] ?? 'application/octet-stream';
}

export function describeFileFormat(fileName: string, mimeType: string): string {
  const ext = getFileExtension(fileName);
  if (ext) return `.${ext.toUpperCase()}`;
  if (mimeType && mimeType !== 'application/octet-stream') return mimeType;
  return 'FILE';
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode.apply(null, Array.from(slice)));
  }
  return btoa(parts.join(''));
}

async function detectBinaryBySampling(file: File): Promise<boolean> {
  const ext = getFileExtension(file.name);
  if (KNOWN_BINARY_EXTENSIONS.has(ext)) return true;
  if (KNOWN_TEXT_EXTENSIONS.has(ext)) return false;

  const mime = inferMimeType(file.name, file.type);
  if (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    mime === 'image/svg+xml'
  ) {
    return false;
  }

  // Inspect first 4KB bytes for null bytes or heavy non-printable control chars
  const sampleBuf = await file.slice(0, 4096).arrayBuffer();
  const sample = new Uint8Array(sampleBuf);
  if (sample.length === 0) return false;

  let suspicious = 0;
  for (let i = 0; i < sample.length; i++) {
    const b = sample[i];
    if (b === 0) return true;
    if (b < 7 || (b > 14 && b < 32 && b !== 27)) {
      suspicious++;
    }
  }
  return suspicious / sample.length > 0.1;
}

export async function readBrowserFilePayload(
  file: File,
  relativePath?: string
): Promise<UniversalFilePayload> {
  const mimeType = inferMimeType(file.name, file.type);
  const formatLabel = describeFileFormat(file.name, mimeType);
  const relPath = relativePath || file.name;
  const isBinary = await detectBinaryBySampling(file);

  // Normalize browser-decodable image formats and oversized photos for vision APIs.
  if (mimeType.startsWith('image/') && mimeType !== 'image/svg+xml' &&
      (file.size > 2 * 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(mimeType))) {
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Image conversion unavailable');
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
      return { fileName: file.name, relativePath: relPath, mimeType: 'image/jpeg', size: file.size, lastModified: file.lastModified, encoding: 'base64', data: dataUrl.split(',')[1], truncated: false, formatLabel };
    } catch {
      if (file.size > MAX_INLINE_BINARY_BYTES || !['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(mimeType)) {
        return { fileName: file.name, relativePath: relPath, mimeType, size: file.size, lastModified: file.lastModified, encoding: 'metadata-only', data: '', truncated: true, formatLabel };
      }
    }
  }

  if (!isBinary) {
    const rawText = await file.text();
    const truncated = rawText.length > MAX_TEXT_CHARS;
    return {
      fileName: file.name,
      relativePath: relPath,
      mimeType,
      size: file.size,
      lastModified: file.lastModified,
      encoding: 'text',
      data: rawText.slice(0, MAX_TEXT_CHARS),
      truncated,
      formatLabel,
    };
  }

  if (file.size <= MAX_INLINE_BINARY_BYTES) {
    const buffer = await file.arrayBuffer();
    return {
      fileName: file.name,
      relativePath: relPath,
      mimeType,
      size: file.size,
      lastModified: file.lastModified,
      encoding: 'base64',
      data: arrayBufferToBase64(buffer),
      truncated: false,
      formatLabel,
    };
  }

  // Huge file > 10 MB: extract printable header snippet + metadata so it never crashes
  const headerSlice = await file.slice(0, 128 * 1024).arrayBuffer();
  const bytes = new Uint8Array(headerSlice);
  let headerStrings = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    headerStrings += (b >= 32 && b <= 126) || b === 10 ? String.fromCharCode(b) : ' ';
  }
  return {
    fileName: file.name,
    relativePath: relPath,
    mimeType,
    size: file.size,
    lastModified: file.lastModified,
    encoding: 'metadata-only',
    data: headerStrings.replace(/\s{3,}/g, ' ').trim().slice(0, 4000),
    truncated: true,
    formatLabel,
  };
}

// In-memory session cache of File objects from connected folders so "Open for Analysis" works
// immediately in the current session even inside an iframe without FileSystemDirectoryHandle.
const sessionFileCache = new Map<string, File>();

export function cacheSessionFile(
  folderId: string,
  relativePath: string,
  file: File
): void {
  sessionFileCache.set(`${folderId}::${relativePath}`, file);
}

export function getSessionFile(folderId: string, relativePath: string): File | null {
  return sessionFileCache.get(`${folderId}::${relativePath}`) ?? null;
}

export interface DirectoryHandleForRead {
  name: string;
  kind: 'directory' | 'file';
  queryPermission?: (desc: { mode: 'read' }) => Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?: (desc: { mode: 'read' }) => Promise<'granted' | 'denied' | 'prompt'>;
  getDirectoryHandle?: (name: string) => Promise<DirectoryHandleForRead>;
  getFileHandle?: (name: string) => Promise<{ getFile: () => Promise<File> }>;
}

export async function resolveFileFromDirectoryHandle(
  rootHandle: DirectoryHandleForRead,
  relativePath: string
): Promise<File> {
  if (rootHandle.queryPermission) {
    const perm = await rootHandle.queryPermission({ mode: 'read' });
    if (perm !== 'granted' && rootHandle.requestPermission) {
      const next = await rootHandle.requestPermission({ mode: 'read' });
      if (next !== 'granted') {
        throw new Error(`Read permission denied for folder "${rootHandle.name}".`);
      }
    }
  }

  const segments = relativePath.split('/').filter(Boolean);
  if (segments.length === 0) {
    throw new Error('Connected file path is empty.');
  }

  let currentDir = rootHandle;
  for (let i = 0; i < segments.length - 1; i++) {
    if (!currentDir.getDirectoryHandle) {
      throw new Error('Directory handle cannot traverse subdirectories.');
    }
    currentDir = await currentDir.getDirectoryHandle(segments[i]);
  }

  const targetName = segments[segments.length - 1];
  if (!currentDir.getFileHandle) {
    throw new Error('Directory handle cannot open file.');
  }
  const fileHandle = await currentDir.getFileHandle(targetName);
  return fileHandle.getFile();
}
