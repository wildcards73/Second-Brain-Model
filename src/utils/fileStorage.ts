import { ResolvedCopyFormat } from '../types/brain';

export interface StoredFileCopyRecord {
  copyId: string;
  originalFileName: string;
  originalMimeType: string;
  originalBlob?: Blob;
  convertedFormat: ResolvedCopyFormat;
  convertedFileName: string;
  convertedContent: string;
  convertedMimeType: string;
  createdAt: string;
}

const COPY_DB_NAME = 'second-brain-file-copies';
const COPY_STORE_NAME = 'copies';

function openCopiesDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(COPY_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(COPY_STORE_NAME)) {
        db.createObjectStore(COPY_STORE_NAME, { keyPath: 'copyId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function getConvertedMimeType(format: ResolvedCopyFormat): string {
  switch (format) {
    case 'json':
      return 'application/json';
    case 'csv':
      return 'text/csv';
    case 'markdown':
      return 'text/markdown';
    case 'text':
    default:
      return 'text/plain';
  }
}

export async function saveStoredFileCopy(record: StoredFileCopyRecord): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openCopiesDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(COPY_STORE_NAME, 'readwrite');
      tx.objectStore(COPY_STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore IndexedDB quota/availability errors gracefully
  }
}

export async function getStoredFileCopy(
  copyId: string
): Promise<StoredFileCopyRecord | null> {
  if (typeof indexedDB === 'undefined') return null;
  try {
    const db = await openCopiesDb();
    const record = await new Promise<StoredFileCopyRecord | null>((resolve, reject) => {
      const tx = db.transaction(COPY_STORE_NAME, 'readonly');
      const req = tx.objectStore(COPY_STORE_NAME).get(copyId);
      req.onsuccess = () => resolve((req.result as StoredFileCopyRecord) ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return record;
  } catch {
    return null;
  }
}

export async function deleteStoredFileCopy(copyId: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openCopiesDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(COPY_STORE_NAME, 'readwrite');
      tx.objectStore(COPY_STORE_NAME).delete(copyId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore
  }
}

export function triggerSafeDownload(
  fileName: string,
  payload: Blob | string,
  mimeType = 'text/plain;charset=utf-8'
): void {
  const blob =
    payload instanceof Blob ? payload : new Blob([payload], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
