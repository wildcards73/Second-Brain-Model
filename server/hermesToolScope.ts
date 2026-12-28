import {researchTutorReady} from '../src/types/hermesTutor.ts';
import type { HermesToolInventory, HermesToolScope } from '../src/types/hermes.ts';

const knowledge = ['get_system_status', 'search_knowledge', 'get_note', 'list_folders', 'create_note', 'update_note'].map(name => 'mcp__second_brain__' + name);
const web = ['web_search', 'web_extract', 'web_fetch'];
const organizer = ['get_system_status', 'search_knowledge', 'get_note', 'list_folders', 'list_notes'].map(name => 'mcp__second_brain__' + name);
export function parseToolInventory(raw: unknown): HermesToolInventory {
  // Hermes uses an OpenAI-style list envelope in current gateway builds.
  // Also accept the bare array shape shown in earlier API documentation.
  const envelope = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? raw as Record<string, unknown> : undefined;
  const entries = Array.isArray(raw) ? raw
    : envelope?.object === 'list' && envelope.platform === 'api_server' ? envelope.data : undefined;
  if (!Array.isArray(entries) || (!entries.length && Array.isArray(raw)) || entries.length > 1000) throw new Error('Gateway did not return a recognized toolset inventory.');
  const names = new Set<string>(), sets = new Set<string>();
  for (const entry of entries) {
    if (!entry || typeof entry.name !== 'string' || typeof entry.enabled !== 'boolean'
      || !Array.isArray(entry.tools) || entry.tools.some((t: unknown) => typeof t !== 'string' || !/^[\w.-]{1,200}$/.test(t)))
      throw new Error('Gateway did not return a recognized toolset inventory.');
    if (!entry.enabled) continue;
    sets.add(entry.name.slice(0, 200));
    for (const name of entry.tools) names.add(name);
  }
  return { available: true, toolNames: [...names].sort(), enabledToolsets: [...sets].sort() };
}

export const isProfileScope = (scope: HermesToolScope | undefined) => scope === 'profile_research' || scope === 'profile_knowledge' || scope === 'profile_organizer';
export const allowedScopeTools = (scope: HermesToolScope) => new Set(scope === 'tutor_web' ? ['web_search','web_extract'] : scope === 'tutor' ? [] : scope === 'profile_organizer' ? [...organizer,'tool_search','tool_describe'] : [...knowledge, ...(['research','profile_research'].includes(scope) ? web : [])]);

export function scopeProblem(scope: HermesToolScope, inventory: HermesToolInventory, requireStorage = false): string | undefined {
  if (scope === 'unrestricted') return;
  if (scope === 'tutor_web') return researchTutorReady(inventory) && !requireStorage ? undefined :
    'Research Tutor blocked. Only the web toolset with web_search and web_extract is allowed. Check the separate profile.';
  if (scope === 'tutor') {
    if (!inventory.available) return 'Learning Agent needs a current tool inventory. Test this connection again.';
    if (inventory.toolNames.length || inventory.enabledToolsets.length)
      return 'Learning Agent blocked. Disable tools and connectors for this profile in Hermes, then test again.';
    return;
  }
  if (scope === 'profile_organizer' && requireStorage) return 'Organizer tasks cannot write notes or require a storage receipt.';
  if (!inventory.available) return 'Tool inventory unavailable. Strict scope cannot be verified. Update/check Hermes or deliberately choose unrestricted.';
  const allowed = allowedScopeTools(scope);
  const extra = inventory.toolNames.filter(name => !allowed.has(name) && !(scope==='profile_organizer' && name==='tool_call'));
  if (extra.length) return 'Scope blocked: ' + extra.length + ' unrelated tools are enabled (' + extra.slice(0, 5).join(', ') + '). Apply the matching Hermes API toolset configuration and refresh.';
  if (isProfileScope(scope)) {
    const allowedSets = new Set(['mcp-second_brain','second_brain', ...(scope==='profile_research' ? ['web'] : scope==='profile_organizer' ? ['tool_search'] : [])]);
    const unknownSets = inventory.enabledToolsets.filter(set => !allowedSets.has(set));
    if (unknownSets.length) return 'Scope blocked: unrelated enabled toolset(s): ' + unknownSets.slice(0,5).join(', ') + '. Configure only the specialist profile.';
  }
  const required = ['mcp__second_brain__search_knowledge', 'mcp__second_brain__get_note'];
  if (requireStorage) required.push('mcp__second_brain__create_note', 'mcp__second_brain__update_note');
  if (!isProfileScope(scope) && required.some(name => !inventory.toolNames.includes(name))) return 'Scope blocked: required Second Brain MCP tools are missing. Check the connection and write permissions.';
  if (['research','profile_research'].includes(scope) && (!inventory.toolNames.includes('web_search') || !web.slice(1).some(name => inventory.toolNames.includes(name)))) return 'Scope blocked: web search or page extraction is missing.';
}
