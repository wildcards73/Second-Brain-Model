import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createSecondBrainApp } from '../server/appFactory.ts';

test('Second Brain MCP uses real SDK discovery, permissions, vault writes, and privacy boundaries', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-mcp-'));
  const old = { ...process.env };
  delete process.env.SECOND_BRAIN_MASTER_PASSWORD;
  delete process.env.SECOND_BRAIN_VAULT_PATH;
  const { app, db, vault, security } = createSecondBrainApp({ dataDir: root, envFilePath: path.join(root, '.env') });
  const listener = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => listener.once('listening', resolve));
  const address = listener.address();
  assert(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  let token = '';
  let client: Client | undefined;
  let organizer: Client | undefined;
  const api = (name: string, method = 'GET', body?: object, auth?: string) => fetch(base + '/api/' + name, {
    method, headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: 'Bearer ' + auth } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const rawMcp = (auth?: string, headers?: object, endpoint = '/mcp') => fetch(base + endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(auth ? { Authorization: 'Bearer ' + auth } : {}), ...headers },
    body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } }}),
  });
  const connect = async () => {
    if (client) await client.close();
    client = new Client({ name: 'second-brain-test', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(base + '/mcp'), { requestInit: { headers: { Authorization: 'Bearer ' + token } } }));
    return client;
  };
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client!.callTool({ name, arguments: args });
    const content = result.content as Array<{ type: string; text: string }>;
    return { isError: result.isError, data: result.isError ? content[0].text : JSON.parse(content[0].text) };
  };
  try {
    vault.switchToBlankVault();
    const publicNote = vault.saveQuickNote({ title: 'Orchid Public', text: 'Orchid fictional public knowledge. Bearer abcdefghijklmnopqrstuvwxyz012345', explicitFolder: 'Inbox', tags: ['plants'] });
    const privateNote = vault.saveQuickNote({ title: 'Orchid Private', text: 'Orchid confidential content', explicitFolder: 'Inbox', tags: ['private'] });
    const lockedNodeNote = vault.saveQuickNote({ title: 'Orchid linked secret', text: 'Orchid linked private domain', explicitFolder: 'Inbox' });
    const staleNote = vault.saveQuickNote({ title: 'Orchid stale', text: 'Orchid external edit', explicitFolder: 'Inbox' });
    fs.appendFileSync(path.join(vault.getActiveVaultConfig().vaultPath, staleNote.relativePath), '\n#private');
    db.setConfig('brainWorkspace:my-brain', JSON.stringify({
      profile: {}, domains: [{ id: 'secret-domain', privateLocalOnly: true }, { id: 'child-domain', parentDomainId: 'secret-domain' }],
      nodes: [
        { id: 'graph-1', title: 'Orchid graph', content: 'Orchid notes in a graph', tags: ['plants'], domainId: 'ideas', summary: 'Graph note', kind: 'satellite' },
        { id: 'private-node', title: 'Orchid linked vault', content: 'Secret', tags: [], domainId: 'child-domain', vaultRelativePath: lockedNodeNote.relativePath },
        { id: 'graph-2', title: 'Orchid private graph', content: 'Secret', tags: [], domainId: 'child-domain' },
      ],
    }));
    assert.equal((await rawMcp()).status, 503);
    const initial = await api('mcp/status').then(r => r.json());
    assert.equal(initial.readOnly, true); assert.equal(initial.enabled, false);
    const names = initial.tools.map((t: { name: string }) => t.name);
    assert.equal((await api('mcp/config', 'PUT', { enabled: true, readOnly: true, allowedTools: names })).status, 400);
    const generated = await api('mcp/rotate-token', 'POST').then(r => r.json());
    token = generated.token; assert.match(token, /^[a-f0-9]{64}$/);
    assert(!db.getConfig('secondBrainMcpConfig')!.includes(token));
    assert.equal((await api('mcp/config', 'PUT', { enabled: true, readOnly: true, allowedTools: names })).status, 200);
    assert.equal((await rawMcp()).status, 401);
    assert.equal((await rawMcp('a'.repeat(64))).status, 401);
    assert.equal((await rawMcp(token, { Origin: 'https://evil.invalid' })).status, 403);
    const badHost = await new Promise<number>((resolve, reject) => {
      const req = http.request(base + '/mcp', { method: 'POST', headers: { Host: 'evil.invalid', Authorization: 'Bearer ' + token } }, res => { res.resume(); resolve(res.statusCode!); });
      req.on('error', reject); req.end();
    });
    assert.equal(badHost, 403);
    const active = await connect();
    const list = (await active.listTools()).tools.map(t => t.name);
    assert.deepEqual(list.sort(), ['get_note', 'get_system_status', 'list_folders', 'search_knowledge'].sort());
    assert.equal((await call('get_system_status')).data.connected, true);
    const search = await call('search_knowledge', { query: 'Orchid' });
    const ids = search.data.matches.map((n: { id: string }) => n.id);
    assert(ids.includes(publicNote.docId)); assert(ids.includes('graph:graph-1'));
    for (const id of [privateNote.docId, lockedNodeNote.docId, staleNote.docId, 'graph:graph-2']) {
      assert(!ids.includes(id)); assert.equal((await call('get_note', { id })).isError, true);
    }
    const publicRead = await call('get_note', { id: publicNote.docId });
    assert.match(publicRead.data.body, /\[REDACTED_TOKEN\]/);
    assert(!publicRead.data.body.includes('abcdefghijklmnopqrstuvwxyz012345'));
    assert.equal((await call('get_note', { id: 'graph:graph-1' })).data.kind, 'graph');
    assert.equal((await call('create_note', { title: 'Never', text: 'Never' })).isError, true);
    assert.equal((await api('mcp/config', 'PUT', { enabled: true, readOnly: false, allowedTools: names })).status, 200);
    assert((await active.listTools()).tools.some(t => t.name === 'create_note'));
    // Dedicated organizer token has a separate read-only endpoint even while primary writes are enabled.
    const organizerEndpoint = '/mcp/organizer';
    const generatedOrganizer = await api('mcp/organizer/rotate-token', 'POST').then(r => r.json());
    const organizerToken = generatedOrganizer.token;
    assert.match(organizerToken, /^[a-f0-9]{64}$/);
    assert.notEqual(organizerToken, token);
    assert(!db.getConfig('secondBrainMcpConfig')!.includes(organizerToken));
    assert.equal((await rawMcp(token, undefined, organizerEndpoint)).status, 401);
    assert.equal((await rawMcp(organizerToken)).status, 401);
    assert.equal((await rawMcp(undefined, undefined, organizerEndpoint)).status, 401);
    organizer = new Client({ name: 'organizer-test', version: '1' });
    await organizer.connect(new StreamableHTTPClientTransport(new URL(base + organizerEndpoint), {
      requestInit: { headers: { Authorization: 'Bearer ' + organizerToken } }
    }));
    const orgCall = async (name: string, args: Record<string, unknown> = {}) => {
      const result = await organizer!.callTool({ name, arguments: args });
      return { isError: result.isError, data: result.isError ? null : JSON.parse((result.content as {text:string}[])[0].text) };
    };
    assert.deepEqual((await organizer.listTools()).tools.map(t => t.name).sort(), ['get_system_status','list_folders','list_notes','search_knowledge','get_note'].sort());
    assert(!(await active.listTools()).tools.some(t => t.name === 'list_notes'));
    assert.deepEqual((await orgCall('get_system_status')).data, { connected: true, vaultMode: 'local', readOnly: true, credential: 'organizer' });
    const first = (await orgCall('list_notes', { limit: 1 })).data;
    assert.equal(first.notes.length, 1);
    assert.equal(first.nextAfter, first.notes[0].id);
    const second = (await orgCall('list_notes', { limit: 1, after: first.nextAfter })).data;
    assert.equal(second.notes.length, 1); assert.equal(second.nextAfter, null);
    assert.deepEqual([...first.notes, ...second.notes].map(n => n.id).sort(), ['graph:graph-1', publicNote.docId].sort());
    assert([...first.notes, ...second.notes].every(n => !('body' in n)));
    assert.equal((await orgCall('get_note', { id: privateNote.docId })).isError, true);
    const before = (await orgCall('get_note', { id: publicNote.docId })).data;
    assert.match(before.body, /\[REDACTED_TOKEN\]/);
    assert.equal((await orgCall('create_note', { title: 'Forbidden', text: 'Forbidden' })).isError, true);
    assert.equal((await orgCall('update_note', { id: publicNote.docId, expectedHash: before.contentHash, text: 'Forbidden' })).isError, true);
    assert.equal((await orgCall('get_note', { id: publicNote.docId })).data.contentHash, before.contentHash);
    assert.equal((await api('mcp/config', 'PUT', { enabled: true, readOnly: false, allowedTools: names.filter((name:string)=>name!=='search_knowledge') })).status, 200);
    assert(!(await organizer.listTools()).tools.some(t => t.name === 'list_notes'));
    assert.equal((await api('mcp/config', 'PUT', { enabled: true, readOnly: false, allowedTools: names })).status, 200);
    security.updatePolicy({ blockAllCloudAi: true });
    assert.equal((await rawMcp(organizerToken, undefined, organizerEndpoint)).status, 403);
    security.updatePolicy({ blockAllCloudAi: false });
    const rotatedOrganizer = (await api('mcp/organizer/rotate-token', 'POST').then(r => r.json())).token;
    assert.equal((await rawMcp(organizerToken, undefined, organizerEndpoint)).status, 401);
    assert.equal((await rawMcp(rotatedOrganizer, undefined, organizerEndpoint)).status, 200);
    assert.equal((await api('mcp/organizer/revoke-token', 'POST', { confirmed: true })).status, 200);
    assert.equal((await rawMcp(rotatedOrganizer, undefined, organizerEndpoint)).status, 401);
    assert.equal((await rawMcp(token)).status, 200);
    assert((await active.listTools()).tools.some(t => t.name === 'create_note'));

    const hiddenCollision = await call('create_note', { title: 'Orchid Private', text: 'Different harmless text' });
    assert.equal(hiddenCollision.isError, undefined);
    assert.notEqual(hiddenCollision.data.docId, privateNote.docId);
    assert.equal(hiddenCollision.data.duplicatePrevented, undefined);
    const created = await call('create_note', { title: 'Hermes research', text: 'Fictional research findings', tags: ['research'] });
    assert.equal(created.isError, undefined);
    assert.match(created.data.relativePath, /^Inbox\//);
    const createdNote = await call('get_note', { id: created.data.docId });
    assert.match(createdNote.data.body, /Fictional research findings/);
    const mismatch = await call('update_note', { id: created.data.docId, expectedHash: '0'.repeat(16), text: 'Must not append' });
    assert.equal(mismatch.isError, true);
    const unsafe = await call('update_note', { id: privateNote.docId, expectedHash: '0'.repeat(16), text: 'Must not append' });
    assert.equal(unsafe.isError, true);
    const update = await call('update_note', { id: created.data.docId, expectedHash: createdNote.data.contentHash, text: 'New research' });
    assert.equal(update.isError, undefined);
    const updated = await call('get_note', { id: created.data.docId });
    assert.match(updated.data.body, /Fictional research findings/);
    assert.match(updated.data.body, /New research/);
    assert.notEqual(updated.data.contentHash, createdNote.data.contentHash);
    assert.equal((await api('mcp/config', 'PUT', { enabled: true, readOnly: false, allowedTools: ['get_system_status'] })).status, 200);
    assert.deepEqual((await active.listTools()).tools.map(t => t.name), ['get_system_status']);
    const replacement = await api('mcp/rotate-token', 'POST').then(r => r.json());
    assert.equal((await rawMcp(token)).status, 401);
    token = replacement.token;
    await connect();
    security.updatePolicy({ blockAllCloudAi: true });
    assert.equal((await rawMcp(token)).status, 403);
    security.updatePolicy({ blockAllCloudAi: false });
    security.setupMasterPassword({ password: 'example password 12345' });
    security.lock();
    assert.equal((await rawMcp(token)).status, 423);
    assert.equal((await api('mcp/status')).status, 401);
    assert.equal((await api('mcp/status', 'GET', undefined, token)).status, 401);
    const unlocked = security.unlock('example password 12345');
    assert.equal((await rawMcp(token)).status, 200);
    assert.equal((await api('mcp/status', 'GET', undefined, unlocked.token)).status, 200);
    assert(db.listSecurityAuditEvents(100).some(e => e.event_type === 'second_brain_mcp'));
    assert(!JSON.stringify(db.listSecurityAuditEvents(100)).includes('Fictional research findings'));
  } finally {
    await organizer?.close().catch(() => {});
    await client?.close().catch(() => {});
    await new Promise<void>(resolve => listener.close(() => resolve()));
    db.db.close();
    fs.rmSync(root, { recursive: true, force: true });
    for (const k of Object.keys(process.env)) if (!(k in old)) delete process.env[k];
    Object.assign(process.env, old);
  }
});
