import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSecondBrainApp } from '../server/appFactory.ts';
import { HermesAdapter, type AdapterExecuteInput } from '../server/providers/adapters.ts';
import { withHermesProvider } from '../src/data/initialBrainData.ts';
import { resolveBackendIdFromRouterProvider } from '../src/utils/aiProviderSync.ts';

test('Hermes is added to saved provider lists without replacing existing providers', () => {
  const original = withHermesProvider().filter(p => p.id !== 'hermes');
  const merged = withHermesProvider(original);
  assert.equal(merged.length, original.length + 1);
  assert.deepEqual(merged.slice(0, -1), original);
  assert.equal(resolveBackendIdFromRouterProvider(merged.at(-1)), 'hermes');
  assert.equal(withHermesProvider(merged), merged);
});

test('Hermes uses separate authenticated loopback gateway and confirmed direct chat only', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-hermes-'));
  const prior = { ...process.env };
  const requests: Array<{ authorization?: string; path?: string; body: string }> = [];
  let redirect = false;
  let rejected = false;
  const gateway = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push({ authorization: req.headers.authorization, path: req.url, body });
    res.setHeader('Content-Type', 'application/json');
    if (rejected) { res.statusCode = 401; res.end(JSON.stringify({ secret: 'not-for-client' })); return; }
    if (redirect) { res.writeHead(302, { Location: '/other' }); res.end(); return; }
    if (req.url === '/v1/models') { res.end(JSON.stringify({ data: [{ id: 'hermes-agent' }] })); return; }
    if (req.url === '/v1/chat/completions') {
      res.end(JSON.stringify({ choices: [{ message: { content: 'HERMES_CONNECTED' } }], usage: { prompt_tokens: 5, completion_tokens: 3 } }));
      return;
    }
    res.statusCode = 404; res.end('{}');
  });
  await new Promise<void>(resolve => gateway.listen(0, '127.0.0.1', resolve));
  const address = gateway.address();
  assert(address && typeof address !== 'string');
  process.env.HERMES_API_BASE_URL = `http://127.0.0.1:${address.port}/v1`;
  process.env.HERMES_API_KEY = 'test-hermes-secret';
  process.env.CUSTOM_AI_API_KEY = 'different-custom-key';
  const adapter = new HermesAdapter();
  const services = createSecondBrainApp({ dataDir: root, envFilePath: path.join(root, '.env') });
  const app = services.app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => app.once('listening', resolve));
  const appAddress = app.address();
  assert(appAddress && typeof appAddress !== 'string');
  const endpoint = `http://127.0.0.1:${appAddress.port}/api/chat/send`;
  const post = (body: object) => fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const input: AdapterExecuteInput = {
    modelId: 'hermes-agent', question: 'Reply with HERMES_CONNECTED', passages: [],
    history: [{ role: 'assistant', content: 'private previous chat' }],
    customBaseUrl: 'https://example.invalid/v1',
  };
  try {
    const status = await adapter.inspectStatus();
    assert.equal(status.verified, true);
    assert.equal(status.models[0].id, 'hermes-agent');
    assert(!JSON.stringify(status).includes('test-hermes-secret'));
    const before = requests.length;
    await assert.rejects(adapter.execute(input), /confirmed Direct Chat/);
    await assert.rejects(adapter.execute({ ...input, allowAgentExecution: true, isAskMyNotes: true }), /confirmed Direct Chat/);
    await assert.rejects(services.providers.executeStructuredJsonTask({
      providerId: 'hermes', systemInstruction: 'Organize notes', userPrompt: 'private vault',
    }), /reserved for explicit Direct Chat/);
    const payload = { providerId: 'hermes', modelId: input.modelId, question: input.question, history: input.history };
    assert.equal((await post(payload)).status, 400);
    assert.equal((await post({ ...payload, confirmAgentSend: true, isAskMyNotes: true })).status, 400);
    assert.equal((await post({ ...payload, confirmAgentSend: true, passages: [{ snippet: 'secret' }] })).status, 400);
    assert.equal(requests.length, before);
    services.security.updatePolicy({ blockAllCloudAi: true });
    assert.equal((await post({ ...payload, confirmAgentSend: true })).status, 403);
    assert(!requests.some(r => r.path === '/v1/chat/completions'));
    services.security.updatePolicy({ blockAllCloudAi: false });
    const response = await post({ ...payload, confirmAgentSend: true, customBaseUrl: input.customBaseUrl });
    assert.equal(response.status, 200, await response.clone().text());
    const result = await response.json();
    assert.equal(result.answer, 'HERMES_CONNECTED');
    assert.equal(result.telemetry.inputTokens, 5);
    const actions = requests.filter(r => r.path === '/v1/chat/completions');
    assert.equal(actions.length, 1);
    assert.deepEqual(JSON.parse(actions[0].body), { model: 'hermes-agent', stream: false, messages: [{ role: 'user', content: input.question }] });
    assert(requests.every(r => r.authorization === 'Bearer test-hermes-secret'));
    await assert.rejects(adapter.execute({ ...input, allowAgentExecution: true, modelId: 'unknown-model' }), /advertised/);
    process.env.HERMES_API_BASE_URL = 'https://example.invalid/v1';
    const n = requests.length;
    assert.equal((await adapter.inspectStatus()).verified, false);
    assert.equal(requests.length, n);
    process.env.HERMES_API_BASE_URL = `http://127.0.0.1:${address.port}/v1`;
    redirect = true;
    assert.equal((await adapter.inspectStatus()).verified, false);
    assert(!requests.some(r => r.path === '/other'));
    redirect = false;
    rejected = true;
    const offline = await adapter.inspectStatus();
    assert.equal(offline.verified, false);
    assert(!JSON.stringify(offline).includes('not-for-client'));
    rejected = false;
    delete process.env.HERMES_API_KEY;
    const noKey = requests.length;
    assert.equal((await adapter.inspectStatus()).credentialsConfigured, false);
    assert.equal(requests.length, noKey);
  } finally {
    await new Promise<void>(resolve => app.close(() => resolve()));
    await new Promise<void>(resolve => gateway.close(() => resolve()));
    services.db.db.close();
    fs.rmSync(root, { recursive: true, force: true });
    for (const key of ['HERMES_API_KEY', 'HERMES_API_BASE_URL', 'CUSTOM_AI_API_KEY']) {
      if (prior[key] === undefined) delete process.env[key];
      else process.env[key] = prior[key];
    }
  }
});
