// Client-side security state, in-memory Bearer session management,
// authenticated fetch wrapper for /api/* routes, and Web Crypto AES-GCM helpers
// for IndexedDB encryption & localStorage hardening.
//
// Security invariant: Bearer tokens and derived CryptoKeys live strictly in
// JavaScript memory and are never persisted to localStorage or sessionStorage.

const IDB_SALT_KEY = 'second-brain-idb-salt-v1';

export const PLAINTEXT_WORKSPACE_STORAGE_KEYS = [
  'second-brain-os-v1',
  'second-brain-os-mybrain-v1',
  'second-brain-os-simulation-v1',
] as const;

let memoryAuthToken: string | null = null;
let browserCryptoKey: CryptoKey | null = null;
let fetchInterceptorInstalled = false;
let originalFetchRef: typeof window.fetch | null = null;
let onAuthLockedCallback: (() => void) | null = null;

export function setMemoryAuthToken(token: string | null): void {
  memoryAuthToken = token && token.trim() ? token.trim() : null;
}

export function getMemoryAuthToken(): string | null {
  return memoryAuthToken;
}

export function clearMemoryAuthToken(): void {
  memoryAuthToken = null;
}

export function isBrowserCryptoKeyActive(): boolean {
  return browserCryptoKey !== null;
}

export function clearBrowserCryptoKey(): void {
  browserCryptoKey = null;
}

function getOrCreateBrowserSalt(): Uint8Array {
  try {
    const existing = localStorage.getItem(IDB_SALT_KEY);
    if (existing) {
      const bin = atob(existing);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) {
        out[i] = bin.charCodeAt(i);
      }
      if (out.length >= 16) return out;
    }
    const fresh = new Uint8Array(16);
    crypto.getRandomValues(fresh);
    let str = '';
    for (let i = 0; i < fresh.length; i += 1) {
      str += String.fromCharCode(fresh[i]);
    }
    localStorage.setItem(IDB_SALT_KEY, btoa(str));
    return fresh;
  } catch {
    return new Uint8Array(16).fill(7);
  }
}

export async function deriveBrowserCryptoKeyFromPassword(password: string): Promise<void> {
  if (
    typeof window === 'undefined' ||
    !window.crypto?.subtle ||
    !password
  ) {
    return;
  }
  try {
    const encoder = new TextEncoder();
    const keyMaterial = await window.crypto.subtle.importKey(
      'raw',
      encoder.encode(password),
      { name: 'PBKDF2' },
      false,
      ['deriveKey']
    );
    const salt = getOrCreateBrowserSalt();
    const saltCopy = new Uint8Array(salt);
    browserCryptoKey = await window.crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: saltCopy.buffer,
        iterations: 100_000,
        hash: 'SHA-256',
      },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  } catch {
    browserCryptoKey = null;
  }
}

export interface EncryptedBytesEnvelope {
  iv: string; // base64 12-byte IV
  data: string; // base64 ciphertext
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function encryptBytesForIdb(
  plainBytes: Uint8Array
): Promise<EncryptedBytesEnvelope | null> {
  if (!browserCryptoKey || typeof window === 'undefined' || !window.crypto?.subtle) {
    return null;
  }
  const iv = new Uint8Array(12);
  window.crypto.getRandomValues(iv);
  const inputCopy = new Uint8Array(plainBytes);
  const encryptedBuf = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: new Uint8Array(iv).buffer },
    browserCryptoKey,
    inputCopy.buffer
  );
  return {
    iv: uint8ToBase64(iv),
    data: uint8ToBase64(new Uint8Array(encryptedBuf)),
  };
}

export async function decryptBytesFromIdb(
  envelope: EncryptedBytesEnvelope
): Promise<Uint8Array> {
  if (!browserCryptoKey || typeof window === 'undefined' || !window.crypto?.subtle) {
    throw new Error('Browser storage encryption key is locked.');
  }
  const iv = new Uint8Array(base64ToUint8(envelope.iv));
  const ciphertext = new Uint8Array(base64ToUint8(envelope.data));
  const decryptedBuf = await window.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv.buffer },
    browserCryptoKey,
    ciphertext.buffer
  );
  return new Uint8Array(decryptedBuf);
}

export async function encryptStringForIdb(
  plaintext: string
): Promise<EncryptedBytesEnvelope | null> {
  const encoded = new TextEncoder().encode(plaintext);
  return encryptBytesForIdb(encoded);
}

export async function decryptStringFromIdb(
  envelope: EncryptedBytesEnvelope
): Promise<string> {
  const bytes = await decryptBytesFromIdb(envelope);
  return new TextDecoder().decode(bytes);
}

export function purgePlaintextWorkspaceStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    for (const key of PLAINTEXT_WORKSPACE_STORAGE_KEYS) {
      localStorage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }
}

export function clearAllBrowserSecrets(): void {
  clearMemoryAuthToken();
  clearBrowserCryptoKey();
}

function isSameOriginApiRequest(input: RequestInfo | URL): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    if (rawUrl.startsWith('/api/')) return true;
    const parsed = new URL(rawUrl, window.location.origin);
    return parsed.origin === window.location.origin && parsed.pathname.startsWith('/api/');
  } catch {
    return false;
  }
}

function isSecurityLifecycleUrl(input: RequestInfo | URL): boolean {
  try {
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const parsed = new URL(rawUrl, window.location.origin);
    return (
      parsed.pathname === '/api/security/status' ||
      parsed.pathname === '/api/security/setup' ||
      parsed.pathname === '/api/security/unlock' ||
      parsed.pathname === '/api/security/lock' ||
      parsed.pathname === '/api/health'
    );
  } catch {
    return false;
  }
}

async function executeAuthenticatedFetch(
  baseFetch: typeof fetch,
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  if (!isSameOriginApiRequest(input)) {
    return baseFetch(input, init);
  }

  const headers = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined)
  );
  if (memoryAuthToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${memoryAuthToken}`);
  }

  const response = await baseFetch(input, {
    ...init,
    headers,
  });

  if (response.status === 401 && !isSecurityLifecycleUrl(input)) {
    try {
      const clone = response.clone();
      const data = (await clone.json()) as { errorCode?: string; locked?: boolean };
      if (data?.errorCode === 'AUTH_LOCKED' || data?.locked === true) {
        clearAllBrowserSecrets();
        onAuthLockedCallback?.();
      }
    } catch {
      // ignore JSON parse issues
    }
  }

  return response;
}

export async function apiFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  if (typeof window === 'undefined') {
    return fetch(input, init);
  }
  const baseFetch = originalFetchRef ?? window.fetch.bind(window);
  return executeAuthenticatedFetch(baseFetch, input, init);
}

export function installAuthenticatedFetch(onAuthLocked: () => void): void {
  onAuthLockedCallback = onAuthLocked;
  if (typeof window === 'undefined' || fetchInterceptorInstalled) return;
  const nativeFetch = window.fetch.bind(window);
  originalFetchRef = nativeFetch;
  fetchInterceptorInstalled = true;

  const wrappedFetch: typeof fetch = (input, init) =>
    executeAuthenticatedFetch(nativeFetch, input, init);

  try {
    const desc = Object.getOwnPropertyDescriptor(window, 'fetch');
    if (desc && !desc.writable && !desc.configurable) {
      return;
    }
    if (!desc || desc.configurable) {
      Object.defineProperty(window, 'fetch', {
        value: wrappedFetch,
        writable: true,
        configurable: true,
      });
    } else if (desc.writable) {
      window.fetch = wrappedFetch;
    }
  } catch {
    // Some iframe/browser environments make window.fetch a getter-only property;
    // explicit apiFetch() calls still attach Bearer auth and handle AUTH_LOCKED.
  }
}

