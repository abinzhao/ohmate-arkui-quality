import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { validateLocalEndpoint, redact } from '@ohmate/core';
import { validateDecision, redactValue, type AgentModel, type AgentDecision } from './agent.js';
import { deepseekTextModel } from './deepseek.js';
export { deepseekTextModel };

export function deepseekModel(config: { endpoint: string; model: string }): AgentModel {
  const transport = deepseekTextModel(config);
  return { async complete(messages, signal) { return decision(await transport.complete(messages, signal)); } };
}

const argumentsProperties = {
  path: { type: ['string', 'null'] }, query: { type: ['string', 'null'] }, text: { type: ['string', 'null'] },
  startLine: { type: ['integer', 'null'] }, endLine: { type: ['integer', 'null'] }
};
export const decisionSchema = {
  type: 'object', additionalProperties: false, required: ['type', 'text', 'tool', 'arguments', 'citations'],
  properties: {
    type: { enum: ['tool', 'final'] }, text: { type: 'string' }, tool: { type: 'string' },
    arguments: { type: 'object', additionalProperties: false, properties: argumentsProperties, required: Object.keys(argumentsProperties) },
    citations: { type: 'array', items: { type: 'string' } }
  }
};
function decision(text: string): AgentDecision {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 64000) throw Error('MODEL_OUTPUT_LIMIT');
  let value;
  try { value = JSON.parse(text); } catch { throw Error('MODEL_JSON: 模型未返回有效结构化结果'); }
  const result = validateDecision(value);
  result.arguments = Object.fromEntries(Object.entries(result.arguments).filter(([, item]) => item !== null));
  return result;
}
export function localModel(config: { endpoint: string; model: string }): AgentModel {
  const url = validateLocalEndpoint(config.endpoint);
  if (!config.model || config.model.length > 200 || /[\r\n\0]/.test(config.model)) throw Error('MODEL_ID');
  return { async complete(messages, signal) {
    const response = await fetch(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: config.model, messages: redactValue(messages), temperature: 0,
        max_tokens: 4096, response_format: { type: 'json_object' } })
    });
    if (!response.ok || !response.body) throw Error(`MODEL_HTTP: ${response.status}`);
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if ((bytes += value.length) > 256 * 1024) throw Error('MODEL_OUTPUT_LIMIT');
        chunks.push(value);
      }
    } finally { await reader.cancel(); }
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return decision(body.choices?.[0]?.message?.content);
  } };
}
export interface TraeConfig { enabled: boolean; path?: string; model?: string }
export async function discoverTrae(explicit = ''): Promise<string> {
  if (explicit && (!path.isAbsolute(explicit) || /[\r\n\0]/.test(explicit))) throw Error('TRAE_PATH: 请填写绝对路径');
  const candidates = explicit ? [explicit] : [
    path.join(os.homedir(), '.local/bin/trae-cli'), path.join(os.homedir(), '.local/bin/traecli'),
    path.join(os.homedir(), '.local/bin/traex'),
    ...(process.env.PATH ?? '').split(path.delimiter).filter(Boolean).flatMap(dir =>
      ['trae-cli', 'traecli', 'traex'].map(name => path.join(dir, name)))
  ];
  for (const candidate of candidates) {
    try {
      await fs.access(candidate, fs.constants.X_OK);
      if ((await fs.stat(candidate)).isFile()) return await fs.realpath(candidate);
    } catch { /* only automatic discovery may try the next known executable */ }
  }
  throw Error('TRAE_UNAVAILABLE: 未找到可执行的 TRAE CLI，请在设置中指定路径');
}
/** Only the model transport runs here. Native CLI tools and workspace access are disabled. */
export function traeModel(config: TraeConfig, onProcess: (pid: number, active: boolean) => void = () => {}): AgentModel {
  const transport = traeTextModel(config, decisionSchema, onProcess);
  return { async complete(messages, signal) { return decision(await transport.complete(messages, signal)); } };
}
export function traeTextModel(config: TraeConfig, outputSchema: object,
  onProcess: (pid: number, active: boolean) => void = () => {}) {
  if (config.enabled !== true) throw Error('TRAE_DISABLED: 实验通道尚未启用');
  if (config.model && (config.model.length > 200 || /[\r\n\0]/.test(config.model))) throw Error('TRAE_MODEL');
  return { async complete(messages: { role: string; content: string }[], signal: AbortSignal): Promise<string> {
    const executable = await discoverTrae(config.path);
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-trae-'));
    try {
      if (signal.aborted) throw Error('CANCELLED');
      const schema = path.join(dir, 'response.schema.json');
      await fs.writeFile(schema, JSON.stringify(outputSchema), { mode: 0o600 });
      const args = ['exec', '--json', '--ephemeral', '--ignore-user-config', '--ignore-rules',
        '--skip-git-repo-check', '--sandbox', 'read-only', '--disallowed-tool', '*',
        '-c', 'project_doc_max_bytes=0', '--output-schema', schema, '--color', 'never'];
      if (config.model) args.push('--model', config.model);
      args.push('-');
      const env = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'TRAE_HOME', 'CODEX_HOME']
        .filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]!]));
      const input = JSON.stringify(redactValue(messages));
      if (Buffer.byteLength(input) > 192 * 1024) throw Error('TRAE_INPUT_LIMIT');
      return await new Promise<string>((resolve, reject) => {
        const child = spawn(executable, args, { cwd: dir, env, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
        let pending = '', bytes = 0, stderrBytes = 0, answer = '', completed = false, diagnostic = '', failure: Error | undefined;
        const stop = () => {
          if (!child.pid) return;
          try { if (process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); } catch { child.kill('SIGKILL'); }
        };
        const fail = (message: string) => { failure ??= Error(message); stop(); };
        const abort = () => fail('CANCELLED');
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
        if (child.pid) onProcess(child.pid, true);
        const timeout = setTimeout(() => fail('TRAE_TIMEOUT: 单轮超过45秒'), 45000);
        const line = (value: string) => {
          let item;
          try { item = JSON.parse(value); } catch { fail('TRAE_PROTOCOL: 无效JSONL'); return; }
          if (typeof item.type !== 'string') { fail('TRAE_PROTOCOL'); return; }
          if (item.item?.type === 'error') {
            // CLI uses item.error for nonfatal notices too (e.g. skill description truncation).
            diagnostic = redact(String(item.item.message ?? 'CLI未提供错误描述')).slice(0, 500); return;
          }
          if (item.type.startsWith('item.') && item.item &&
            !['agent_message', 'reasoning', 'plan'].includes(item.item.type)) {
            const kind = String(item.item.type).replace(/[^a-z_]/g, '').slice(0, 80);
            fail(`TRAE_TOOL_DENIED: 模型通道返回不允许的事件 ${kind}`); return;
          }
          if (item.type === 'item.completed' && item.item?.type === 'agent_message') {
            if (typeof item.item.text !== 'string' || item.item.text.length > 64000) fail('TRAE_OUTPUT_LIMIT');
            else answer = item.item.text;
          }
          if (item.type === 'turn.completed') completed = true;
          if (item.type === 'turn.failed' || item.type === 'error') fail('TRAE_FAILED: 请检查 CLI 登录状态和模型可用性');
        };
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', chunk => {
          if (failure) return;
          bytes += Buffer.byteLength(chunk);
          if (bytes > 512 * 1024) { fail('TRAE_OUTPUT_LIMIT'); return; }
          pending += chunk;
          let index;
          while ((index = pending.indexOf('\n')) >= 0) {
            const current = pending.slice(0, index); pending = pending.slice(index + 1);
            if (current.trim()) line(current);
          }
        });
        child.stderr.on('data', chunk => {
          // CLI diagnostics may include auth data; expose a stable error category, never raw stderr.
          stderrBytes += chunk.length;
          if (stderrBytes > 64 * 1024) fail('TRAE_DIAGNOSTIC_LIMIT');
        });
        child.on('error', () => { failure ??= Error('TRAE_START_FAILED'); });
        child.stdin.on('error', () => { failure ??= Error('TRAE_INPUT_FAILED'); });
        child.once('close', code => {
          clearTimeout(timeout); signal.removeEventListener('abort', abort); stop();
          if (child.pid) onProcess(child.pid, false);
          if (pending.trim() && !failure) line(pending);
          if (failure) reject(failure);
          else if (code !== 0 || !completed || !answer) reject(Error(diagnostic ? `TRAE_MODEL_ERROR: ${diagnostic}` : `TRAE_INCOMPLETE: exit=${code}`));
          else resolve(answer);
        });
        child.stdin.end(input);
      });
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  } };
}
