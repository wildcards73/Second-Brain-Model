import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import JSZip from 'jszip';
import { createSecondBrainApp } from '../server/appFactory.ts';
import { resolveVaultPath } from '../server/vaultManager.ts';

test('backup validates metadata and refuses to overwrite an existing file', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-backup-regression-'));
  const services = createSecondBrainApp({ dataDir: path.join(root, 'data') });
  try {
    const target = path.join(root, 'vault');
    fs.mkdirSync(target);
    fs.writeFileSync(path.join(target, 'note.md'), 'original');
    const zip = new JSZip();
    zip.file('vault/note.md', 'replacement');
    zip.file('metadata/filing-rules.json', '[]');
    let payload = await zip.generateAsync({ type: 'base64' });
    await assert.rejects(services.backup.restoreBackupZip({ zipBase64: payload, targetVaultPath: target }), /overwrite/);
    assert.equal(fs.readFileSync(path.join(target, 'note.md'), 'utf8'), 'original');
    zip.file('vault/new.md', 'new');
    zip.file('metadata/filing-rules.json', '{broken');
    payload = await zip.generateAsync({ type: 'base64' });
    await assert.rejects(services.backup.restoreBackupZip({ zipBase64: payload, targetVaultPath: target }));
    assert.equal(fs.existsSync(path.join(target, 'new.md')), false);
  } finally {
    services.db.db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('API rejects cross-origin and unrecognized host requests', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-api-regression-'));
  const services = createSecondBrainApp({ dataDir: root });
  const server = services.app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  try {
    const address = server.address();
    assert(address && typeof address !== 'string');
    const url = `http://127.0.0.1:${address.port}/api/vault/status`;
    assert.equal((await fetch(url, { headers: { Origin: 'http://evil.example' } })).status, 403);
    const hostStatus = await new Promise<number | undefined>((resolve, reject) => {
      http.get(url, { headers: { Host: 'evil.example' } }, (response) => {
        response.resume();
        resolve(response.statusCode);
      }).on('error', reject);
    });
    assert.equal(hostStatus, 403);
    assert.equal((await fetch(url)).status, 200);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    services.db.db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('vault paths reject junctions into other folders', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-link-regression-'));
  try {
    const vault = path.join(root, 'vault');
    const outside = path.join(root, 'outside');
    fs.mkdirSync(vault);
    fs.mkdirSync(outside);
    try { fs.symlinkSync(outside, path.join(vault, 'link'), 'junction'); }
    catch { t.skip('Creating a junction is unavailable'); return; }
    assert.throws(() => resolveVaultPath(vault, 'link/note.md'), /symbolic link or junction/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('backup restores chat sessions and message details', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-chat-regression-'));
  const source = createSecondBrainApp({ dataDir: path.join(root, 'source') });
  const destination = createSecondBrainApp({ dataDir: path.join(root, 'destination') });
  try {
    const session = source.db.createOrGetChatSession(undefined, 'local', 'model', 'Test chat');
    source.db.addChatMessage({ session_id: session.id, role: 'user', content: 'hello', provider_id: 'local', model_id: 'model', citations_json: '[]', sections_json: '{"a":1}' });
    const backup = await source.backup.createBackupZip();
    await destination.backup.restoreBackupZip({ zipBase64: backup.buffer.toString('base64'), targetVaultPath: path.join(root, 'vault') });
    assert.equal(destination.db.listChatSessions().find((item) => item.id === session.id)?.title, 'Test chat');
    assert.equal(destination.db.listChatMessages(session.id)[0].sections_json, '{"a":1}');
  } finally {
    source.db.db.close();
    destination.db.db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
