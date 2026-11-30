import fs from 'fs';
import path from 'path';
import readline from 'readline';
import dotenv from 'dotenv';

const KEY_SPECS = [
  { key: 'GEMINI_API_KEY', label: 'Google Gemini API Key' },
  { key: 'OPENAI_API_KEY', label: 'OpenAI API Key' },
  { key: 'ANTHROPIC_API_KEY', label: 'Anthropic Claude API Key' },
  { key: 'CUSTOM_AI_API_KEY', label: 'Custom OpenAI-Compatible Endpoint Key' },
  { key: 'YOUTUBE_API_KEY', label: 'YouTube Data API v3 Key (Viewer Comments)' },
];

function updateEnvText(existingContent, updates) {
  const lines = existingContent ? existingContent.split(/\r?\n/) : [];
  const handled = new Set();
  const nextLines = lines.map((line) => {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    if (!match) return line;
    const key = match[1];
    if (!(key in updates)) return line;
    handled.add(key);
    const val = updates[key];
    return `${key}=${val === null ? '' : val}`;
  });
  for (const [key, val] of Object.entries(updates)) {
    if (handled.has(key)) continue;
    nextLines.push(`${key}=${val === null ? '' : val}`);
  }
  return `${nextLines.join('\n').replace(/\n+$/, '')}\n`;
}

function maskStatus(value) {
  const clean = (value || '').trim();
  if (!clean) return 'Not set';
  const tail = clean.length >= 4 ? clean.slice(-4) : '****';
  return `Configured (ending ...${tail})`;
}

function promptLine(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

async function main() {
  const envPath = path.resolve(process.cwd(), '.env');
  const existingContent = fs.existsSync(envPath)
    ? fs.readFileSync(envPath, 'utf8')
    : fs.existsSync(path.resolve(process.cwd(), '.env.example'))
      ? fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf8')
      : '';

  const currentEnv = dotenv.parse(existingContent);
  console.log('\n=== Second Brain OS — Local Backend API Key Manager ===');
  console.log(`Target file: ${envPath}`);
  console.log('Keys stay strictly in local .env and hot-reload into the running server immediately.');
  console.log('Press Enter to keep current value, or type CLEAR to remove a key.\n');

  const updates = {};
  for (const spec of KEY_SPECS) {
    const status = maskStatus(currentEnv[spec.key]);
    const raw = await promptLine(`${spec.label} [${spec.key}: ${status}]: `);
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (trimmed.toUpperCase() === 'CLEAR') {
      updates[spec.key] = '';
    } else {
      updates[spec.key] = trimmed;
    }
  }

  if (Object.keys(updates).length === 0) {
    console.log('\nNo changes made.');
    return;
  }

  const nextText = updateEnvText(existingContent, updates);
  fs.writeFileSync(envPath, nextText, { encoding: 'utf8', mode: 0o600 });
  console.log(`\nSaved ${Object.keys(updates).length} update(s) to .env.`);
  console.log('If Second Brain OS is already running, click the Refresh icon in ASK & CHAT to re-probe immediately.');
}

main().catch((err) => {
  console.error('Failed to update local keys:', err);
  process.exit(1);
});
