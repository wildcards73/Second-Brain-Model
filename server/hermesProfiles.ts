// Local connection registry. Credentials are never returned or included in vault
// backups/task payloads. They remain available to the watchdog while the UI locks,
// just like the existing backend .env gateway credential.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { hermesBaseUrl } from './providers/adapters.ts';
import type { HermesProfile, HermesProfilePurpose, HermesProfiles } from '../src/types/hermes.ts';

type Registered = Omit<HermesProfile, 'keyConfigured' | 'routing'> & { routing: 'shared' | 'standalone'; key: string };
type Settings = { profiles: Registered[]; researchDefault: string | null };
const purposes = ['general','research','knowledge','learning','learning_web','development','mobile','custom'] as const;
const slug = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const uuid = /^[a-f0-9-]{36}$/;
const keyValid = (key: unknown): key is string => typeof key === 'string' && key.length >= 1 && key.length <= 4096 && /^[\x21-\x7e]+$/.test(key);
const labelValid = (label: unknown): label is string => typeof label === 'string' && label.trim().length > 0 && label.length <= 80 && !/[\x00-\x1f\x7f]/.test(label);
export function validateProfileBase(value: string): string {
  const url = new URL(value);
  // Literal loopback, canonical path, no redirect, no URL credentials/query.
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password || url.search || url.hash
      || !/^\/(?:p\/[a-z0-9][a-z0-9_-]{0,63}\/)?v1$/.test(url.pathname) || url.href !== value) throw new Error('Invalid local Hermes profile endpoint.');
  return url.href;
}
export class HermesProfilesStore {
  private readonly filename: string;
  constructor(dataDir: string) { this.filename = path.join(dataDir, '.hermes-profiles.json'); }
  private read(): Settings {
    if (!fs.existsSync(this.filename)) return { profiles: [], researchDefault: null };
    try {
      const stat = fs.lstatSync(this.filename);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 512 * 1024) throw new Error();
      const data = JSON.parse(fs.readFileSync(this.filename, 'utf8')) as Settings;
      if (!Array.isArray(data.profiles) || data.profiles.length > 32) throw new Error();
      const ids = new Set<string>(), endpoints = new Set<string>();
      for (const p of data.profiles) {
        if (!p || !uuid.test(p.id) || !slug.test(p.name) || p.name === 'default' || !labelValid(p.label)
          || !purposes.includes(p.purpose) || !keyValid(p.key) || !['shared','standalone'].includes(p.routing)
          || validateProfileBase(p.endpoint) !== p.endpoint || (p.routing === 'shared' ? !p.endpoint.endsWith('/p/' + p.name + '/v1') : !p.endpoint.endsWith('/v1') || p.endpoint.includes('/p/'))
          || ids.has(p.id) || endpoints.has(p.endpoint)) throw new Error();
        ids.add(p.id); endpoints.add(p.endpoint);
      }
      if (data.researchDefault !== null && !data.profiles.some(p => p.id === data.researchDefault && p.purpose === 'research')) throw new Error();
      return data;
    } catch { throw new Error('Hermes profile registry is unreadable. Restore its local settings; no fallback will be used.'); }
  }
  private write(data: Settings) {
    const temporary = this.filename + '.' + randomUUID() + '.tmp';
    try {
      fs.writeFileSync(temporary, JSON.stringify(data, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, this.filename);
    } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
  }
  private public(p: Registered): HermesProfile {
    const {key, ...metadata} = p;
    return { ...metadata, keyConfigured: Boolean(key) };
  }
  list(): HermesProfiles {
    const data = this.read();
    let endpoint = ''; try { endpoint = hermesBaseUrl(); } catch {}
    return { profiles: [{id:'default', name:'default', label:'Default Hermes', purpose:'general', routing:'default', endpoint,
      keyConfigured: Boolean(process.env.HERMES_API_KEY?.trim())}, ...data.profiles.map(p => this.public(p))],
      researchDefault: data.researchDefault };
  }
  get(profileId: string): { id: string; endpoint: string; key: string; label: string; purpose: HermesProfilePurpose } {
    if (profileId === 'default') return {id:'default', endpoint: validateProfileBase(hermesBaseUrl()), key:process.env.HERMES_API_KEY?.trim() || '', label:'Default Hermes', purpose:'general'};
    const p = this.read().profiles.find(p => p.id === profileId);
    if (!p) throw new Error('Selected Hermes profile is not registered. No fallback to the default gateway.');
    // Never direct a secondary's token to the current unprefixed default route.
    let defaultEndpoint: string | undefined; try { defaultEndpoint = hermesBaseUrl(); } catch {}
    if (p.endpoint === defaultEndpoint) throw new Error('Profile endpoint now overlaps the default gateway. Restore its original route.');
    return { id:p.id, endpoint:p.endpoint, key:p.key, label:p.label, purpose:p.purpose };
  }
  add(body: Record<string,unknown>): HermesProfile {
    const { name, label, purpose, routing, port, key } = body;
    if (typeof name !== 'string' || !slug.test(name) || name === 'default' || !labelValid(label)
       || typeof purpose !== 'string' || !purposes.includes(purpose as HermesProfilePurpose)
       || (routing !== 'shared' && routing !== 'standalone') || !keyValid(key)) throw new Error('Enter a valid named profile, label, purpose, route and separate API key.');
    const defaultBase = hermesBaseUrl();
    let endpoint: string;
    if (routing === 'shared') endpoint = new URL(defaultBase).origin + '/p/' + name + '/v1';
    else {
      if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Enter the local standalone port (1–65535).');
      endpoint = 'http://127.0.0.1:' + port + '/v1';
    }
    endpoint = new URL(endpoint).href;
    validateProfileBase(endpoint);
    const data = this.read();
    if (endpoint === defaultBase || data.profiles.some(p => p.endpoint === endpoint || p.name === name)) throw new Error('This Hermes name or endpoint is already registered.');
    if (data.profiles.length >= 32) throw new Error('Maximum 32 secondary profiles.');
    if (key === process.env.HERMES_API_KEY?.trim() || data.profiles.some(p => p.key === key)) throw new Error('Use a distinct API_SERVER_KEY for each Hermes profile.');
    const p: Registered = {id:randomUUID(), name, label:label.trim(), purpose:purpose as HermesProfilePurpose, routing, endpoint, key};
    data.profiles.push(p); this.write(data); return this.public(p);
  }
  rotate(id: string, key: unknown) {
    if (!keyValid(key)) throw new Error('Enter a valid profile API key.');
    const data = this.read(), p = data.profiles.find(p => p.id === id);
    if (!p) throw new Error('Named profile not found. Manage the default API key in Settings > AI Providers.');
    if (key === process.env.HERMES_API_KEY?.trim() || data.profiles.some(p => p.id !== id && p.key === key)) throw new Error('Use a distinct API_SERVER_KEY for each Hermes profile.');
    p.key = key; this.write(data);
  }
  researchDefault(id: unknown) {
    const data = this.read();
    if (id !== null && !data.profiles.some(p => p.id === id && p.purpose === 'research')) throw new Error('Select a registered Research profile or no default.');
    data.researchDefault = id as string | null; this.write(data);
  }
  remove(id: string) {
    const data = this.read();
    if (!data.profiles.some(p => p.id === id)) throw new Error('Named profile not found. The default connection cannot be removed.');
    data.profiles = data.profiles.filter(p => p.id !== id);
    if (data.researchDefault === id) data.researchDefault = null;
    this.write(data);
  }
}
