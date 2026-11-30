import { ResolvedCopyFormat } from '../types/brain';
import {
  decryptBytesFromIdb,
  decryptStringFromIdb,
  encryptBytesForIdb,
  encryptStringForIdb,
  isBrowserCryptoKeyActive,
  type EncryptedBytesEnvelope,
} from './securityClient';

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

interface PersistedStoredFileCopyRecord {
  copyId: string;
  originalFileName: string;
  originalMimeType: string;
  originalBlob?: Blob;
  encryptedOriginalBlob?: EncryptedBytesEnvelope;
  convertedFormat: ResolvedCopyFormat;
  convertedFileName: string;
  convertedContent: string;
  encryptedConvertedContent?: EncryptedBytesEnvelope;
  convertedMimeType: string;
  createdAt: string;
  encrypted?: boolean;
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
    let payload: PersistedStoredFileCopyRecord = { ...record };

    if (isBrowserCryptoKeyActive()) {
      const encContent = await encryptStringForIdb(record.convertedContent);
      let encBlob: EncryptedBytesEnvelope | undefined;
      if (record.originalBlob) {
        const ab = await record.originalBlob.arrayBuffer();
        const maybeEnc = await encryptBytesForIdb(new Uint8Array(ab));
        if (maybeEnc) encBlob = maybeEnc;
      }

      if (encContent) {
        payload = {
          copyId: record.copyId,
          originalFileName: record.originalFileName,
          originalMimeType: record.originalMimeType,
          convertedFormat: record.convertedFormat,
          convertedFileName: record.convertedFileName,
          convertedContent: '',
          encryptedConvertedContent: encContent,
          ...(encBlob ? { encryptedOriginalBlob: encBlob } : {}),
          convertedMimeType: record.convertedMimeType,
          createdAt: record.createdAt,
          encrypted: true,
        };
      }
    }

    const db = await openCopiesDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(COPY_STORE_NAME, 'readwrite');
      tx.objectStore(COPY_STORE_NAME).put(payload);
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
    const raw = await new Promise<PersistedStoredFileCopyRecord | null>((resolve, reject) => {
      const tx = db.transaction(COPY_STORE_NAME, 'readonly');
      const req = tx.objectStore(COPY_STORE_NAME).get(copyId);
      req.onsuccess = () => resolve((req.result as PersistedStoredFileCopyRecord) ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (!raw) return null;

    if (!raw.encrypted) {
      return raw;
    }

    if (!isBrowserCryptoKeyActive()) {
      return null;
    }

    const convertedContent = raw.encryptedConvertedContent
      ? await decryptStringFromIdb(raw.encryptedConvertedContent)
      : raw.convertedContent;

    let originalBlob = raw.originalBlob;
    if (!originalBlob && raw.encryptedOriginalBlob) {
      const plainBytes = await decryptBytesFromIdb(raw.encryptedOriginalBlob);
      const copy = new Uint8Array(plainBytes);
      originalBlob = new Blob([copy.buffer], {
        type: raw.originalMimeType || 'application/octet-stream',
      });
    }

    return {
      copyId: raw.copyId,
      originalFileName: raw.originalFileName,
      originalMimeType: raw.originalMimeType,
      originalBlob,
      convertedFormat: raw.convertedFormat,
      convertedFileName: raw.convertedFileName,
      convertedContent,
      convertedMimeType: raw.convertedMimeType,
      createdAt: raw.createdAt,
    };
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

export async function clearAllStoredFileCopies(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openCopiesDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(COPY_STORE_NAME, 'readwrite');
      tx.objectStore(COPY_STORE_NAME).clear();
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
