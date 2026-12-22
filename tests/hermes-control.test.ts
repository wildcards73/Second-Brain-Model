import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSecondBrainApp } from '../server/appFactory.ts';
import { LocalBrainDatabase } from '../server/db.ts';
import { SecurityManager, isEncryptedEnvelope } from '../server/security.ts';
import { HermesControl, filterHermesEvent } from '../server/hermesControl.ts';
import type { HermesTask, HermesTaskList } from '../src/types/hermes.ts';

test('Agent Center filters tool events rather than forwarding raw payloads or reasoning', () => {
  assert.deepEqual(filterHermesEvent('tool.started', { tool: 'terminal', preview: 'private token' }),
    { event: 'tool.started', tool: 'terminal', error: false });
  assert.equal(filterHermesEvent('reasoning.delta', { text: 'private reasoning' }), null);
  assert.equal(filterHermesEvent('message.delta', { text: 'private output' }), null);
});

test('Hermes Agent Center queues, controls, continues, authenticates and persists native runs', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-hermes-control-'));
  const prior = { ...process.env };
  const requests: Array<{ path: string; method: string; auth?: string; idempotency?: string; body: Record<string, unknown> }> = [];
  let runsCapable = true;
  let stopCapable = true;
  let nextRun = 0;
  let rejectSubmission = false;
  let status = 'running';
  let currentSession = '';
  let pendingControls: unknown[] = [];
  let approvalReceived: Record<string, unknown> | undefined;
  const gateway = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    requests.push({ path: req.url || '', method: req.method || '', auth: req.headers.authorization,
      idempotency: typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'] : undefined, body });
    res.setHeader('Content-Type', 'application/json');
    if (req.headers.authorization !== 'Bearer control-test-secret') { res.writeHead(401); res.end('{}'); return; }
    const reply = (data: unknown, httpStatus = 200) => { res.statusCode = httpStatus; res.end(JSON.stringify(data)); };
    if (req.url === '/v1/capabilities') {
      reply({ features: { run_submission: runsCapable, run_status: runsCapable, run_stop: stopCapable, run_events_sse: true, run_approval: true } }); return;
    }
    if (req.url === '/v1/runs' && req.method === 'POST') {
      if (rejectSubmission) { reply({}, 503); return; }
      nextRun++;
      status = 'running';
      currentSession = String(body.session_id);
      reply({ run_id: 'run_' + nextRun, status: 'started', session_id: currentSession }, 202); return;
    }
    if (req.url === '/v1/runs/run_' + nextRun + '/stop') { status = 'stopping'; reply({ status }); return; }
    if (req.url === '/v1/runs/run_' + nextRun + '/approval') {
      approvalReceived = body; status = 'running'; pendingControls = []; reply({ status }); return;
    }
    if (req.url === '/v1/runs/run_' + nextRun + '/events') {
      res.setHeader('Content-Type', 'text/event-stream');
      res.end('event: tool.started\ndata: {"tool":"terminal","preview":"SECRET TOOL ARGUMENT"}\n\nevent: reasoning.delta\ndata: {"text":"SECRET REASONING"}\n\nevent: tool.completed\ndata: {"tool":"terminal","error":false,"preview":"SECRET RESULT"}\n\n');
      return;
    }
    if (req.url === '/v1/runs/run_' + nextRun && req.method === 'GET') {
      reply({ run_id: 'run_' + nextRun, session_id: currentSession, status, pending_controls: pendingControls,
        ...(status === 'completed' ? { output: 'TEST OUTPUT', usage: { input_tokens: 12, output_tokens: 6 }, runtime: { provider: 'custom', model: 'qwen-local' } } : {}) }); return;
    }
    reply({}, 404);
  });
  await new Promise<void>(resolve => gateway.listen(0, '127.0.0.1', resolve));
  const gatewayAddress = gateway.address();
  assert(gatewayAddress && typeof gatewayAddress !== 'string');
  process.env.HERMES_API_BASE_URL = `http://127.0.0.1:${gatewayAddress.port}/v1`;
  process.env.HERMES_API_KEY = 'control-test-secret';
  delete process.env.SECOND_BRAIN_MASTER_PASSWORD;
  const services = createSecondBrainApp({ dataDir: root, envFilePath: path.join(root, '.env') });
  const app = services.app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => app.once('listening', resolve));
  const address = app.address();
  assert(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}/api`;
  let auth: string | undefined;
  const get = (url: string) => fetch(base + url, { headers: auth ? { Authorization: auth } : {} });
  const post = (url: string, body: unknown) => fetch(base + url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: auth } : {}) }, body: JSON.stringify(body),
  });
  const queue = async (body: object): Promise<HermesTask> => {
    const r = await post('/hermes/tasks', body); assert.equal(r.status, 201, await r.clone().text()); return r.json();
  };
  const action = (task: HermesTask, name: string, body: object = { confirmed: true }) => post(`/hermes/tasks/${task.id}/${name}`, body);
  const poll = async (task: HermesTask): Promise<HermesTask> => {
    const r = await get('/hermes/tasks?detailId=' + task.id); assert.equal(r.status, 200, await r.clone().text());
    return ((await r.json()) as HermesTaskList).tasks.find(t => t.id === task.id)!;
  };
  try {
    // Queueing is local only; extra client fields cannot override the gateway.
    const first = await queue({ prompt: 'Read a fictional test file', workingFolder: 'C:\\Test', customBaseUrl: 'https://invalid.example', history: ['private note'] });
    const second = await queue({ prompt: 'Second test task' });
    assert.equal(requests.length, 0);
    assert.equal((await action(first, 'start', {})).status, 400);
    assert.equal(requests.length, 0);
    runsCapable = false;
    assert.equal((await action(first, 'start')).status, 409);
    runsCapable = true; stopCapable = false;
    assert.equal((await action(first, 'start')).status, 409);
    stopCapable = true;
    services.security.updatePolicy({ blockAllCloudAi: true });
    assert.equal((await action(first, 'start')).status, 403);
    services.security.updatePolicy({ blockAllCloudAi: false });
    assert(!requests.some(r => r.path === '/v1/runs'));

    const submit = await action(first, 'start');
    assert.equal(submit.status, 200, await submit.clone().text());
    const admitted = await submit.json() as HermesTask;
    assert.equal(admitted.status, 'running');
    assert.equal(admitted.runId, 'run_1');
    const creation = requests.find(r => r.path === '/v1/runs')!;
    assert.equal(creation.idempotency, first.id);
    assert.deepEqual(Object.keys(creation.body).sort(), ['input', 'session_id']);
    assert.match(String(creation.body.input), /C:\\Test/);
    assert(!JSON.stringify(creation.body).includes('private note'));
    assert.equal((await action(second, 'start')).status, 409);
    assert.equal((await action(first, 'start')).status, 409);
    // Existing Phase 1 direct chat must not compete with an admitted run.
    assert.equal((await post('/chat/send', { question: 'test', providerId: 'hermes', confirmAgentSend: true })).status, 409);

    const stream = await get(`/hermes/tasks/${first.id}/events`);
    assert.equal(stream.status, 200);
    const events = await stream.text();
    assert(events.includes('tool.started') && events.includes('tool.completed'));
    assert(!events.includes('SECRET'));
    assert.equal((await get('/hermes/tasks/not-ours/events')).status, 404);
    status = 'waiting_for_approval';
    pendingControls = [{ kind: 'approval', prompt_id: 'review-1', execution_generation: 3, description: 'Read test file only' }];
    const waiting = await poll(first);
    assert.equal(waiting.status, 'waiting_for_approval');
    assert.equal(waiting.approvals[0].requestId, 'review-1');
    assert.equal((await action(first, 'approval', { confirmed: true, choice: 'once', requestId: 'review-1', generation: 2 })).status, 409);
    assert.equal(approvalReceived, undefined);
    assert.equal((await action(first, 'approval', { confirmed: true, choice: 'deny', requestId: 'review-1', generation: 3 })).status, 200);
    assert.deepEqual(approvalReceived, { request_id: 'review-1', execution_generation: 3, choice: 'deny' });

    status = 'completed';
    const completed = await poll(first);
    assert.equal(completed.status, 'completed');
    assert.equal(completed.output, 'TEST OUTPUT');
    assert.deepEqual(completed.usage, { inputTokens: 12, outputTokens: 6 });
    assert.equal(completed.runtime?.model, 'qwen-local');
    const restoredDb = new LocalBrainDatabase(root);
    try {
      const restored = new HermesControl(restoredDb, new SecurityManager(restoredDb));
      assert.equal((await restored.list(first.id)).tasks.find(t => t.id === first.id)?.output, 'TEST OUTPUT');
    } finally { restoredDb.db.close(); }
    const continued = await queue({ prompt: 'Continue the test', continueTaskId: first.id });
    assert.equal(continued.sessionId, first.sessionId);
    const continuation = await action(continued, 'start');
    assert.equal(continuation.status, 200);
    assert.equal((await continuation.json()).runId, 'run_2');
    assert.equal(requests.filter(r => r.path === '/v1/runs').at(-1)?.body.session_id, first.sessionId);
    assert.equal((await action(continued, 'stop', {})).status, 400);
    const stop = await action(continued, 'stop');
    assert.equal(stop.status, 200);
    assert.equal((await stop.json()).status, 'stopping');
    assert.equal((await poll(continued)).status, 'stopping');
    assert.equal((await action(second, 'start')).status, 409);
    status = 'cancelled';
    assert.equal((await poll(continued)).status, 'cancelled');

    rejectSubmission = true;
    const uncertain = await action(second, 'start');
    assert.equal(uncertain.status, 200);
    assert.equal((await uncertain.json()).status, 'unknown');
    const third = await queue({ prompt: 'Third test' });
    assert.equal((await action(third, 'start')).status, 409);
    assert.equal((await action(second, 'acknowledge', {})).status, 409);
    assert.equal((await action(second, 'acknowledge')).status, 200);
    const removed = await action(third, 'stop');
    assert.equal((await removed.json()).status, 'cancelled');
    assert.equal((await action(third, 'remove')).status, 200);
    assert(requests.every(r => r.auth === 'Bearer control-test-secret'));

    // Existing password migration must cover Phase 2 prompts and output.
    const rowBefore = services.db.db.prepare('SELECT payload FROM hermes_tasks WHERE id = ?').get(first.id) as { payload: string };
    assert(rowBefore.payload.includes('TEST OUTPUT'));
    const setup = services.security.setupMasterPassword({ password: 'test-only-password', idleTimeoutMinutes: 0 });
    auth = 'Bearer ' + setup.token;
    const rowAfter = services.db.db.prepare('SELECT payload FROM hermes_tasks WHERE id = ?').get(first.id) as { payload: string };
    assert(isEncryptedEnvelope(rowAfter.payload));
    assert(!rowAfter.payload.includes('TEST OUTPUT'));
    assert.equal((await poll(first)).output, 'TEST OUTPUT');
    auth = undefined;
    assert.equal((await get('/hermes/tasks')).status, 401);
  } finally {
    await new Promise<void>(resolve => app.close(() => resolve()));
    await new Promise<void>(resolve => gateway.close(() => resolve()));
    services.db.db.close();
    fs.rmSync(root, { recursive: true, force: true });
    for (const key of ['HERMES_API_KEY', 'HERMES_API_BASE_URL', 'SECOND_BRAIN_MASTER_PASSWORD']) {
      if (prior[key] === undefined) delete process.env[key]; else process.env[key] = prior[key];
    }
  }
});

test('passive Hermes polling does not extend master-password idle timeout', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-hermes-idle-'));
  const db = new LocalBrainDatabase(root);
  const originalNow = Date.now;
  const originalPassword = process.env.SECOND_BRAIN_MASTER_PASSWORD;
  delete process.env.SECOND_BRAIN_MASTER_PASSWORD;
  try {
    const security = new SecurityManager(db);
    const setup = security.setupMasterPassword({ password: 'test-only-password', idleTimeoutMinutes: 1 });
    const initial = Date.now();
    Date.now = () => initial + 45_000;
    assert.equal(security.validateSession('Bearer ' + setup.token, false), true);
    Date.now = () => initial + 65_000;
    assert.equal(security.validateSession('Bearer ' + setup.token, false), false);
    assert.equal(security.isLocked(), true);
  } finally {
    Date.now = originalNow;
    if (originalPassword !== undefined) process.env.SECOND_BRAIN_MASTER_PASSWORD = originalPassword;
    else delete process.env.SECOND_BRAIN_MASTER_PASSWORD;
    db.db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
