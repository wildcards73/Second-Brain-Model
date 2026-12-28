import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WorkspaceNavigation, workspaceLocation, workspaceNavigation } from '../src/components/WorkspaceNavigation';
import { WorkspaceViewport } from '../src/components/WorkspaceViewport';
import { AgentConnectionSettings } from '../src/components/AgentConnectionSettings';
import { KnowledgeMaintenance } from '../src/components/KnowledgeMaintenance';
import { SettingsWorkspace, PreferencesPanel } from '../src/components/SettingsWorkspace';
import { AgentsWorkspace } from '../src/components/HermesAgentCenter';
import { VaultSearchView } from '../src/components/VaultSearchView';
import { PluginsBackupView } from '../src/components/PluginsBackupView';
import { SecuritySettings } from '../src/components/SecurityModal';
import { AiRouterView } from '../src/components/AiRouterView';
import { SecondBrainMcpPanel } from '../src/components/SecondBrainMcpPanel';
import { createBlankBrainState, DEFAULT_AI_PROVIDERS } from '../src/data/initialBrainData';
import type { CenterTab, SettingsSection } from '../src/types/brain';

const noop = () => {};
const render = renderToStaticMarkup;
const h = React.createElement;

test('Application Settings has seven sections and maps the MCP credential link to Connections', () => {
  const sections: Record<SettingsSection, string> = {
    providers: 'AI Providers', connections: 'Connections', mcp: 'Connections', 'agent-defaults': 'Agent Defaults', security: 'Security &amp; Privacy',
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
  const search = render(h(VaultSearchView, { onOpenStorageSettings: noop, onCreateNote: noop, onImportFiles: noop }));
  assert.match(search, /Search filenames, headings, body, tags/);
  assert.match(search, /Vault &amp; Storage settings/);
  assert.match(search, /Refresh Index/);
  assert.match(search, /New note/);
  assert.match(search, /Import files/);
  assert.doesNotMatch(search, /Knowledge Maintenance/);
  assert.match(render(h(KnowledgeMaintenance,{onBack:noop})), /Knowledge maintenance/);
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
  const agents = render(h(AgentsWorkspace, { section: 'library', onOpenTasks: noop, onOpenSettings: noop, children: h('div', null, 'Native agents') }));
  assert.match(agents, /Manage connections/);
  assert.doesNotMatch(agents, /Agents sections|Research execution default|New task/);
  assert.match(agents, /Native agents/);
  assert.doesNotMatch(agents, /Second Brain MCP|API Keys|Portable Vault Backup/);
});

test('navigation exposes every existing destination exactly once with current-page semantics', () => {
  const expected: CenterTab[] = ['home','knowledge-map','ask-chat','vault-search','learning','maintenance','sources-web','vision','timeline','projects','goals','agents','tasks','approvals','context-engine','insights','settings','analytics'];
  const all = workspaceNavigation.flatMap(group => group.items.map(item => item.id));
  assert.deepEqual([...all].sort(), [...expected].sort());
  assert.equal(new Set(all).size, expected.length);
  for (const current of expected) {
    for (const collapsed of [false,true]) {
      const html = render(h(WorkspaceNavigation,{active:current,collapsed,onToggle:noop,onNavigate:noop}));
      assert.equal((html.match(/aria-current="page"/g)||[]).length,1);
      for (const id of expected) assert.ok(html.includes('title="'+workspaceLocation(id).label.replaceAll('&','&amp;')+'"'));
      assert.match(html, collapsed ? /Expand navigation/ : /Collapse navigation/);
    }
  }
  assert.deepEqual(workspaceLocation('maintenance'),{group:'Knowledge',label:'Maintenance'});
  assert.deepEqual(workspaceLocation('tasks'),{group:'Tasks & Agents',label:'Task Center'});
});
test('Task Center is directly renderable; settings no longer duplicate agent navigation',()=>{
  const task = render(h(AgentsWorkspace,{section:'tasks',onOpenTasks:noop,onOpenSettings:noop,children:h('div',null,'Native agent library content')}));
  assert.match(task,/Task Center/);
  assert.match(task,/Task queue/);
  assert.match(task,/New task/);
  assert.match(task,/Advanced execution settings/);
  assert.match(task,/General task/);
  assert.match(task,/Research task/);
  assert.match(task,/Organize vault/);
  assert.doesNotMatch(task,/Native agent library content|Agents sections|Research execution default/);
  const settings = render(h(AgentConnectionSettings,{view:'agent-defaults',onOpenTasks:noop,onOpenSettings:noop}));
  assert.match(settings,/Research execution default/);
  assert.match(settings,/Open Task Center/);
  assert.doesNotMatch(settings,/Task queue|New task/);
});

test('maintenance and navigation own their overflow within the bounded workspace', () => {
  const html = render(h(KnowledgeMaintenance,{onBack:noop}));
  assert.match(html, /class="h-full min-h-0 min-w-0 overflow-y-auto overflow-x-hidden[^"]*maintenance-viewport/);
  assert.match(html, /Back to Notes &amp; Search/);
  const navigation = render(h(WorkspaceNavigation,{active:'maintenance',collapsed:false,onToggle:noop,onNavigate:noop}));
  assert.match(navigation, /lg:max-h-full lg:flex lg:flex-col/);
  assert.match(navigation, /lg:flex-1 lg:min-h-0 lg:overflow-y-auto/);
});


test('workspace layers have distinct identities and only the selected layer is visible', () => {
  const destinations = workspaceNavigation.flatMap(group => group.items.map(item => item.id));
  const pages = destinations.flatMap(active => [
    { active, programToolsOpen: false },
    ...(active === 'ask-chat' ? [{active, programToolsOpen: true}] : []),
  ]);
  for (const {active, programToolsOpen} of pages) {
    const props = {
      active, programToolsOpen, workspaceMode: 'my-brain' as const,
      page: active === 'maintenance'
        ? h(KnowledgeMaintenance, {onBack: noop})
        : h('div', null, 'Current destination ' + active),
      agents: h('div', null, 'Persistent task draft'),
      programTools: h('div', null, 'Persistent program tools'),
    };
    const tree = WorkspaceViewport(props);
    const layers = tree.props.children as React.ReactElement<{hidden: boolean; 'data-workspace-layer':string}>[];
    assert.equal(layers.length, 3);
    assert.equal(new Set(layers.map(layer => layer.key)).size, 3);
    assert.deepEqual(layers.map(layer => layer.key), [
      'page:my-brain:' + active, 'agents:my-brain', 'program-tools:my-brain',
    ]);
    const expected = active === 'agents' || active === 'tasks' ? 'agents'
      : active === 'ask-chat' && programToolsOpen ? 'program-tools' : 'page';
    assert.deepEqual(layers.filter(layer => !layer.props.hidden).map(layer => layer.props['data-workspace-layer']), [expected]);
    const html = render(tree);
    assert.equal((html.match(/hidden=""/g) || []).length, 2);
    assert.match(html, /Persistent task draft/);
    assert.match(html, /Persistent program tools/);
    if (active === 'maintenance') assert.match(html, /Knowledge maintenance/);
    else assert.doesNotMatch(html, /Knowledge maintenance/);
  }
});

import { TutorInventory,toolReport } from '../src/components/TutorInventory';

test('tutor review displays all names, omits gateway metadata and keeps uncertain access blocked',()=>{
  const toolNames=[...Array.from({length:16},(_,i)=>'mobile_'+i),'web_search','web_extract'];
  const inventory={available:true,enabledToolsets:['mobile_device','web'],toolNames,raw:'private payload'};
  const cap={connected:true,runs:true,stop:true,approval:false,events:true,message:'private message',inventory};
  const panel=(changes={})=>render(h(TutorInventory,{cap:{...cap,...changes}}));
  const html=panel();
  assert.match(html,/Standard Tutor blocked/);
  assert.match(html,/Mobile · Exclude from tutoring \(16\)/);
  assert.match(html,/Research approval needed \(2\)/);
  for(const name of toolNames)assert.ok(html.includes(name));
  assert.doesNotMatch(html,/private/);
  assert.equal(toolReport(inventory).split('\n').length,22);
  assert.doesNotMatch(toolReport({...inventory,enabledToolsets:['secret with spaces']}),/secret|private/);
  assert.match(panel({inventory:{...inventory,toolNames:[]}}),/Standard Tutor blocked/);
  assert.match(panel({inventory:{...inventory,available:false}}),/Tutor blocked/);
  assert.match(panel({stop:false}),/Tutor blocked/);
  assert.match(panel({inventory:{available:true,toolNames:[],enabledToolsets:[]}}),/Verify Hermes settings/);
});

test('Interactive Lab runs bounded numeric exercises with fresh memory and no host commands',async()=>{
  const {practiceLab}=await import('../src/types/practiceLab.ts');
  assert.equal(practiceLab('x = 10\ny = 3\nprint(y / x * 100)\nprint(-(x + y) * 2)'),'30\n-26');
  assert.equal(practiceLab('print(5 + 4 * 3)'),'17');
  for(const input of ['print(x)','print(1/0)','import os','print(fetch(1))','while True:','1'.repeat(2001),'print('+ '-'.repeat(100)+'1)'])
    assert.throws(()=>practiceLab(input));
});
