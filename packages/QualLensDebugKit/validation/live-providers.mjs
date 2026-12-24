import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { streamingModel } from '../../agent-runtime/src/providers/streaming.ts';
import { providerCredential } from '../../agent-runtime/src/providers/credentials.ts';
import { isolatedModelSettings, verificationModelKey } from './model-settings-fixture.mjs';

// Live evidence is opt-in and never writes prompts, responses, credentials or endpoints.
const evidenceFile = path.resolve(process.cwd(),
  'packages/QualLensDebugKit/validation/evidence/live-providers.json');
const timeoutMs = 45000;
const liveModel = process.env.QUALLENS_LIVE_MODEL || 'deepseek-flash';
const packageVersion = JSON.parse(await fs.readFile(path.resolve('package.json'), 'utf8')).version;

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
    if (events.at(-1)?.type !== 'finish' || events.at(-1)?.reason !== 'stop') throw Error('MODEL_INCOMPLETE');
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
const config = { type: 'deepseek', endpoint: 'https://api.deepseek.com', model: liveModel };
let isolated;
if (process.argv.includes('--credential-file')) {
  const key = await verificationModelKey();
    try { isolated = await isolatedModelSettings(undefined, config, key); }
  finally { key.fill(0); }
}
let runs;
try {
  runs = [await probe('deepseek', config, () => providerCredential(config, signal))];
} finally { await isolated?.dispose(); }
const plugin = path.resolve(process.cwd(), `adapters/deveco/build/distributions/quallens-deveco-plugin-${packageVersion}.zip`);
const pluginSha256 = await fs.readFile(plugin).then(bytes => createHash('sha256').update(bytes).digest('hex'), () => null);
await fs.mkdir(path.dirname(evidenceFile), { recursive: true });
await fs.writeFile(evidenceFile, JSON.stringify({
  schemaVersion: 'quallens.live-evidence/1', generatedAt: new Date().toISOString(), pluginSha256, runs
}, null, 2) + '\n');
console.log(JSON.stringify({ runs }, null, 2));
if (!runs.some(run => run.status === 'success')) process.exitCode = 2;
