import fs from 'node:fs/promises';
import path from 'node:path';
import { streamingModel } from '../../agent-runtime/src/providers/streaming.ts';
import { deepseekCredential } from '../../agent-runtime/src/providers/deepseek.ts';

// Live evidence is opt-in and never writes prompts, responses, credentials or endpoints.
const evidenceFile = path.resolve(process.cwd(),
  'packages/OHMateDebugKit/validation/evidence/live-providers.json');
const timeoutMs = 45000;

function skipped(provider, reason) {
  return { provider, status: 'skipped', executedAt: null, durationMs: null,
    errorCode: null, usageObserved: false, reason };
}

async function probe(provider, config, credential) {
  try { await credential(); }
  catch (error) {
    const reason = error instanceof Error && error.message.includes('MODEL_CREDENTIAL')
      ? error.message : '凭据不可用';
    return skipped(provider, reason);
  }
  const started = Date.now();
  try {
    const model = streamingModel(config, { toolCalling: false });
    const events = [];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      for await (const event of model.stream([{ role: 'user', content: 'Reply with only OK.' }], [], controller.signal))
        events.push(event);
    } finally { clearTimeout(timer); }
    const text = events.filter(event => event.type === 'text-delta').map(event => event.text).join('');
    if (!text.trim()) throw Error('MODEL_EMPTY');
    return { provider, status: 'success', executedAt: new Date().toISOString(),
      durationMs: Date.now() - started, errorCode: null,
      usageObserved: events.some(event => event.type === 'usage'), reason: null };
  } catch (error) {
    const code = error instanceof Error ? error.message.split(':')[0].replace(/[^A-Z_]/g, '').slice(0, 80) : '';
    return { provider, status: 'failed', executedAt: new Date().toISOString(),
      durationMs: Date.now() - started, errorCode: /^[A-Z_]+$/.test(code) ? code : 'MODEL_FAILED',
      usageObserved: false, reason: 'live probe failed; no prompt or response retained' };
  }
}

const signal = new AbortController().signal;
const runs = [
  await probe('deepseek', { type: 'deepseek', endpoint: 'https://api.deepseek.com', model: 'deepseek-flash' },
    () => deepseekCredential(signal)),
  process.env.ANTHROPIC_API_KEY
    ? await probe('anthropic', { type: 'anthropic', endpoint: 'https://api.anthropic.com', model: 'claude-3-5-haiku-latest' },
      async () => { if (!process.env.ANTHROPIC_API_KEY) throw Error('MODEL_CREDENTIAL'); })
    : skipped('anthropic', '未配置 ANTHROPIC_API_KEY')
];
await fs.mkdir(path.dirname(evidenceFile), { recursive: true });
await fs.writeFile(evidenceFile, JSON.stringify({
  schemaVersion: 'ohmate.live-evidence/1', generatedAt: new Date().toISOString(), runs
}, null, 2) + '\n');
console.log(JSON.stringify({ runs }, null, 2));
if (!runs.some(run => run.status === 'success')) process.exitCode = 2;
