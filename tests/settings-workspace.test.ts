import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SettingsWorkspace, PreferencesPanel } from '../src/components/SettingsWorkspace';
import { AgentsWorkspace } from '../src/components/HermesAgentCenter';
import { VaultSearchView } from '../src/components/VaultSearchView';
import { PluginsBackupView } from '../src/components/PluginsBackupView';
import { SecuritySettings } from '../src/components/SecurityModal';
import { AiRouterView } from '../src/components/AiRouterView';
import { SecondBrainMcpPanel } from '../src/components/SecondBrainMcpPanel';
import { createBlankBrainState, DEFAULT_AI_PROVIDERS } from '../src/data/initialBrainData';
import type { SettingsSection } from '../src/types/brain';

const noop = () => {};
const render = renderToStaticMarkup;
const h = React.createElement;

test('Application Settings exposes six sections with exactly one active section', () => {
  const sections: Record<SettingsSection, string> = {
    providers: 'AI Providers', mcp: 'MCP', security: 'Security &amp; Privacy',
    storage: 'Vault &amp; Storage', plugins: 'Plugins &amp; Updates', preferences: 'Preferences',
  };
  for (const [section, label] of Object.entries(sections)) {
    const html = render(h(SettingsWorkspace, {
      section: section as SettingsSection, onChange: noop, children: h('div', null, 'Selected settings content'),
    }));
    for (const otherLabel of Object.values(sections)) assert.ok(html.includes(otherLabel));
    assert.equal((html.match(/aria-pressed="true"/g) || []).length, 1);
    assert.match(html, new RegExp('aria-pressed="true"[^>]*>' + label + '</button>'));
    assert.match(html, /Selected settings content/);
  }
});

test('Vault search and vault settings render their separate controls', () => {
  const search = render(h(VaultSearchView, { onOpenStorageSettings: noop }));
  assert.match(search, /Search filenames, headings, body, tags/);
  assert.match(search, /Vault &amp; Storage settings/);
  assert.match(search, /Refresh Index/);
  assert.match(search, /Knowledge Maintenance/);
  assert.doesNotMatch(search, /Open Existing Folder|Create Starter Vault|Automatic Filing Rules|Rebuild FTS5/);
  const settings = render(h(VaultSearchView, { mode: 'settings' }));
  assert.match(settings, /Open Existing Folder/);
  assert.match(settings, /Create Starter Vault/);
  assert.match(settings, /Automatic Filing Rules/);
  assert.match(settings, /Rebuild FTS5/);
  assert.doesNotMatch(settings, /Search filenames, headings, body, tags|Knowledge Maintenance/);
});

test('Vault storage contains backup and restore; Plugins & Updates retains plugins and GitHub updates', () => {
  const storage = render(h(PluginsBackupView, { section: 'storage' }));
  assert.match(storage, /Portable Vault Backup &amp; Restore/);
  assert.match(storage, /Export Encrypted ZIP/);
  assert.match(storage, /Choose Backup/);
  assert.doesNotMatch(storage, /GitHub App Updates|Declarative Extensions/);

  const plugins = render(h(PluginsBackupView, { section: 'plugins' }));
  assert.match(plugins, /GitHub App Updates/);
  assert.match(plugins, /Declarative Extensions/);
  assert.match(plugins, /Windows PC Setup &amp; Updates/);
  assert.doesNotMatch(plugins, /Export Encrypted ZIP|Choose Backup/);
});

test('Security settings retain all security tabs as inline content', () => {
  const html = render(h(SecuritySettings, {
    status: null, domains: [], nodes: [], onStatusUpdated: noop,
    onToggleDomainLocalOnlyPrivacy: noop, onLockNow: async () => {},
  }));
  assert.match(html, /Master Password &amp; Encryption/);
  assert.match(html, /Local-Only AI Locks/);
  assert.match(html, /MFA Readiness &amp; Audit Log/);
  assert.match(html, /Set Up Local Master Password/);
  assert.doesNotMatch(html, /Close security modal|fixed inset-0/);
});

test('Provider controls and MCP remain available in the centralized Settings sections', () => {
  const blank = createBlankBrainState();
  const providers = render(h(AiRouterView, {
    providers: DEFAULT_AI_PROVIDERS, activeProviderId: DEFAULT_AI_PROVIDERS[0].id,
    nodes: blank.nodes, domains: blank.domains, objectives: blank.objectives, profile: blank.profile,
    onSelectProvider: noop, onAddProvider: noop, onRemoveProvider: noop, onRunProviderQuery: noop,
  }));
  assert.match(providers, /AI Providers &amp; Models/);
  assert.match(providers, /API Keys/);
  assert.match(providers, /Add AI Engine/);

  // The existing MCP panel constructs its local endpoint from the browser URL.
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { port: '3000', protocol: 'http:' } } });
  try {
    const mcp = render(h(SecondBrainMcpPanel, { onVaultChanged: noop }));
    assert.match(mcp, /Second Brain MCP/);
    assert.match(mcp, /Refresh MCP status/);
  } finally {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('Preferences expose existing controls and Agent Library stays independent', () => {
  const preferences = render(h(PreferencesPanel, {
    focusMode: true, onToggleFocusMode: noop, motto: 'Example motto', onUpdateMotto: noop, onEditProfile: noop,
  }));
  assert.match(preferences, /Focus mode/);
  assert.match(preferences, /Header motto/);
  assert.match(preferences, /Example motto/);
  assert.match(preferences, /Edit profile/);
  const agents = render(h(AgentsWorkspace, { onOpenSettings: noop, children: h('div', null, 'Native agents') }));
  assert.match(agents, /Agent Library/);
  assert.match(agents, /Task Center/);
  assert.match(agents, /Connections/);
  assert.match(agents, /Native agents/);
  assert.doesNotMatch(agents, /Second Brain MCP|API Keys|Portable Vault Backup/);
});
