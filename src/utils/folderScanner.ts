import {
  FileEncodingKind,
  readBrowserFilePayload,
} from './universalFileReader';

export interface ScannedFolderFile {
  id: string;
  fileName: string;
  relativePath: string;
  mimeType: string;
  formatLabel: string;
  size: number;
  lastModified: number;
  encoding: FileEncodingKind;
  data: string;
  content: string;
  truncated: boolean;
  rawFile?: File;
}

export interface FolderScanResult {
  folderName: string;
  files: ScannedFolderFile[];
  skippedCount: number;
  totalSeen: number;
}

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.cache',
  '__pycache__',
  '.venv',
  'venv',
  'coverage',
  '.idea',
  '.vscode',
]);

const IGNORED_SYSTEM_FILES = new Set([
  '.ds_store',
  'thumbs.db',
  'desktop.ini',
]);

const MAX_SCAN_FILE_BYTES = 100 * 1024 * 1024;
const MAX_SCAN_FILES = 80;

export function isSupportedKnowledgeFile(fileName: string, size: number): boolean {
  const lower = fileName.toLowerCase();
  if (IGNORED_SYSTEM_FILES.has(lower) || lower.startsWith('._')) return false;
  if (size > MAX_SCAN_FILE_BYTES) return false;
  return true;
}

function shouldSkipPath(relativePath: string): boolean {
  const parts = relativePath.split('/');
  return parts.some((part, idx) => idx < parts.length - 1 && IGNORED_DIRS.has(part));
}

function makeFileId(relativePath: string, index: number): string {
  const slug = relativePath.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 32);
  return `f-${index}-${slug}-${Math.random().toString(36).slice(2, 6)}`;
}

/** Check if native File System Access directory picker can be opened directly */
export function canUseNativeDirectoryPicker(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as { showDirectoryPicker?: unknown };
  const inIframe = (() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();
  return !inIframe && typeof win.showDirectoryPicker === 'function';
}

async function toScannedFolderFile(
  file: File,
  relativePath: string,
  index: number
): Promise<ScannedFolderFile> {
  const payload = await readBrowserFilePayload(file, relativePath);
  return {
    id: makeFileId(relativePath, index),
    fileName: payload.fileName,
    relativePath: payload.relativePath,
    mimeType: payload.mimeType,
    formatLabel: payload.formatLabel,
    size: payload.size,
    lastModified: payload.lastModified,
    encoding: payload.encoding,
    data: payload.data,
    content:
      payload.encoding === 'text'
        ? payload.data.slice(0, 4000)
        : `[${payload.formatLabel} · ${payload.mimeType} · ${payload.size.toLocaleString()} bytes]`,
    truncated: payload.truncated,
    rawFile: file,
  };
}

export async function scanFromFileList(fileList: FileList): Promise<FolderScanResult> {
  const all = Array.from(fileList);
  if (all.length === 0) {
    return { folderName: 'Selected Folder', files: [], skippedCount: 0, totalSeen: 0 };
  }

  const firstPath =
    (all[0] as File & { webkitRelativePath?: string }).webkitRelativePath || all[0].name;
  const rootFolder = firstPath.includes('/') ? firstPath.split('/')[0] : 'Selected Folder';

  const files: ScannedFolderFile[] = [];
  let skippedCount = 0;

  for (let i = 0; i < all.length; i++) {
    const file = all[i];
    const rawRel =
      (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const relativePath = rawRel.startsWith(`${rootFolder}/`)
      ? rawRel.slice(rootFolder.length + 1)
      : rawRel;

    if (
      files.length >= MAX_SCAN_FILES ||
      shouldSkipPath(relativePath) ||
      !isSupportedKnowledgeFile(file.name, file.size)
    ) {
      skippedCount++;
      continue;
    }

    try {
      const scanned = await toScannedFolderFile(file, relativePath, files.length);
      files.push(scanned);
    } catch {
      skippedCount++;
    }
  }

  return {
    folderName: rootFolder,
    files,
    skippedCount,
    totalSeen: all.length,
  };
}

interface DirectoryHandleLike {
  name: string;
  kind: 'directory' | 'file';
  values?: () => AsyncIterable<DirectoryHandleLike>;
  getFile?: () => Promise<File>;
  queryPermission?: (desc: { mode: 'read' }) => Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?: (desc: { mode: 'read' }) => Promise<'granted' | 'denied' | 'prompt'>;
}

export async function scanFromDirectoryHandle(
  dirHandle: DirectoryHandleLike
): Promise<FolderScanResult> {
  if (dirHandle.queryPermission) {
    const perm = await dirHandle.queryPermission({ mode: 'read' });
    if (perm !== 'granted' && dirHandle.requestPermission) {
      const next = await dirHandle.requestPermission({ mode: 'read' });
      if (next !== 'granted') {
        throw new Error(`Permission denied to read folder "${dirHandle.name}".`);
      }
    }
  }

  const files: ScannedFolderFile[] = [];
  let skippedCount = 0;
  let totalSeen = 0;

  async function walk(handle: DirectoryHandleLike, prefix: string) {
    if (!handle.values) return;
    for await (const entry of handle.values()) {
      if (entry.kind === 'directory') {
        if (IGNORED_DIRS.has(entry.name)) {
          continue;
        }
        await walk(entry, prefix ? `${prefix}/${entry.name}` : entry.name);
      } else if (entry.kind === 'file' && entry.getFile) {
        totalSeen++;
        const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (files.length >= MAX_SCAN_FILES) {
          skippedCount++;
          continue;
        }
        try {
          const file = await entry.getFile();
          if (!isSupportedKnowledgeFile(file.name, file.size)) {
            skippedCount++;
            continue;
          }
          const scanned = await toScannedFolderFile(file, relativePath, files.length);
          files.push(scanned);
        } catch {
          skippedCount++;
        }
      }
    }
  }

  await walk(dirHandle, '');

  return {
    folderName: dirHandle.name,
    files,
    skippedCount,
    totalSeen,
  };
}

interface WebkitEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (cb: (f: File) => void, err?: (e: unknown) => void) => void;
  createReader?: () => {
    readEntries: (cb: (entries: WebkitEntryLike[]) => void, err?: (e: unknown) => void) => void;
  };
}

async function readAllDirectoryEntries(entry: WebkitEntryLike): Promise<WebkitEntryLike[]> {
  if (!entry.createReader) return [];
  const reader = entry.createReader();
  const batches: WebkitEntryLike[] = [];
  while (true) {
    const chunk = await new Promise<WebkitEntryLike[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (chunk.length === 0) break;
    batches.push(...chunk);
  }
  return batches;
}

export async function scanFromDataTransfer(
  dataTransfer: DataTransfer
): Promise<FolderScanResult> {
  const items = Array.from(dataTransfer.items ?? []);
  const entries: WebkitEntryLike[] = [];
  for (const item of items) {
    const fn = (
      item as unknown as {
        webkitGetAsEntry?: () => WebkitEntryLike | null;
      }
    ).webkitGetAsEntry;
    const entry = typeof fn === 'function' ? fn.call(item) : null;
    if (entry) {
      entries.push(entry);
    }
  }

  if (entries.length === 0 && dataTransfer.files?.length) {
    return scanFromFileList(dataTransfer.files);
  }

  const rootDir = entries.find((e) => e.isDirectory);
  const folderName = rootDir ? rootDir.name : 'Dropped Folder';

  const files: ScannedFolderFile[] = [];
  let skippedCount = 0;
  let totalSeen = 0;

  async function walkEntry(entry: WebkitEntryLike, prefix: string, isRootDir = false) {
    if (entry.isDirectory) {
      if (!isRootDir && IGNORED_DIRS.has(entry.name)) return;
      const children = await readAllDirectoryEntries(entry);
      const nextPrefix = isRootDir ? '' : prefix ? `${prefix}/${entry.name}` : entry.name;
      for (const child of children) {
        await walkEntry(child, nextPrefix, false);
      }
    } else if (entry.isFile && entry.file) {
      totalSeen++;
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (files.length >= MAX_SCAN_FILES) {
        skippedCount++;
        return;
      }
      try {
        const file = await new Promise<File>((resolve, reject) => {
          entry.file!(resolve, reject);
        });
        if (!isSupportedKnowledgeFile(file.name, file.size)) {
          skippedCount++;
          return;
        }
        const scanned = await toScannedFolderFile(file, relativePath, files.length);
        files.push(scanned);
      } catch {
        skippedCount++;
      }
    }
  }

  for (const entry of entries) {
    await walkEntry(entry, '', entry === rootDir);
  }

  return {
    folderName,
    files,
    skippedCount,
    totalSeen,
  };
}

// IndexedDB persistence for native FileSystemDirectoryHandles (when available)
const HANDLE_DB_NAME = 'second-brain-folder-handles';
const HANDLE_STORE_NAME = 'handles';

function openHandlesDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(HANDLE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(HANDLE_STORE_NAME)) {
        db.createObjectStore(HANDLE_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveDirectoryHandle(
  folderId: string,
  handle: unknown
): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openHandlesDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(HANDLE_STORE_NAME, 'readwrite');
      tx.objectStore(HANDLE_STORE_NAME).put(handle, folderId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore IndexedDB storage failures
  }
}

export async function loadDirectoryHandle(
  folderId: string
): Promise<DirectoryHandleLike | null> {
  if (typeof indexedDB === 'undefined') return null;
  try {
    const db = await openHandlesDb();
    const result = await new Promise<DirectoryHandleLike | null>((resolve, reject) => {
      const tx = db.transaction(HANDLE_STORE_NAME, 'readonly');
      const req = tx.objectStore(HANDLE_STORE_NAME).get(folderId);
      req.onsuccess = () => resolve((req.result as DirectoryHandleLike) ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return result;
  } catch {
    return null;
  }
}

export async function deleteDirectoryHandle(folderId: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openHandlesDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(HANDLE_STORE_NAME, 'readwrite');
      tx.objectStore(HANDLE_STORE_NAME).delete(folderId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore
  }
}
