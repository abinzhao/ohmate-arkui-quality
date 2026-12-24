import type { ReadStream } from 'node:tty';
import { ModelSettingsStore, previewLegacyModels, listProviderModels, ConversationContext, providerCapabilities } from '@quallens/agent-runtime';
import type { Command } from './arguments.js';
import { outcome, readInput, type CliIO } from './io.js';

/** 在真实终端中读取，恢复回显后才返回；不经过命令行、管道或终端历史。 */
async function masked(io: CliIO, prompt: string): Promise<Buffer> {
  const tty = io.input as ReadStream;
  if (!tty.isTTY || !io.error.isTTY || typeof tty.setRawMode !== 'function' || tty.listenerCount('data') > 0)
    throw Error('MODEL_SETTINGS_TTY_REQUIRED: 请在真实终端输入 API Key');
  const wasRaw = tty.isRaw, bytes = Buffer.alloc(4096);
  let length = 0;
  io.signal.throwIfAborted();
  tty.setRawMode(true);
  try {
    io.error.write(prompt);
    return await new Promise<Buffer>((resolve, reject) => {
      const finish = (error?: Error) => {
        tty.off('data', read); tty.off('end', abort); tty.off('error', abort); tty.pause();
        io.signal.removeEventListener('abort', abort);
        if (error) reject(error); else resolve(Buffer.from(bytes.subarray(0, length)));
      };
      const abort = () => finish(Error('CANCELLED'));
      const read = (chunk: Buffer | string) => {
        const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        for (const value of data) {
          if (value === 3 || value === 4 || value === 27) { abort(); return; }
          if (value === 10 || value === 13) { finish(); return; }
          if (value === 127 || value === 8) {
            if (length) {
              do { length--; } while (length > 0 && (bytes[length]! & 0xc0) === 0x80);
            }
          } else if (value >= 32) {
            if (length >= bytes.length) { finish(Error('MODEL_CREDENTIAL')); return; }
            bytes[length++] = value;
          }
        }
      };
      io.signal.addEventListener('abort', abort, { once: true });
      tty.on('data', read); tty.once('end', abort); tty.once('error', abort); tty.resume();
    });
  } finally { tty.setRawMode(wasRaw); bytes.fill(0); io.error.write('\n'); }
}
export async function modelCommand(command: Command, root: string, io: CliIO) {
  const store = new ModelSettingsStore(), config = await store.read();
  const models = config.models.map(({ hasKey: _key, ...item }) => item);
  const selected = models.find(item => item.id === (command.options.model ?? config.defaultModelId));
  if (command.name === 'context compact') {
    const context = new ConversationContext(root, command.args[0]!);
    return outcome(await context.compact(selected ? providerCapabilities(selected.provider) : { contextTokens: null }, io.signal));
  }
  if (command.name === 'model list') {
    if (!selected) throw Error('MODEL_REQUIRED');
    return outcome(await listProviderModels(selected.provider, io.signal));
  }
  const operation = command.args[0];
  if (operation === 'status') return outcome(config);
  if (operation === 'import') {
    const preview = await previewLegacyModels(root);
    if (!command.options.apply) return outcome(preview);
    if (String(preview.revision) !== command.options.revision) throw Error('MODEL_SETTINGS_CONFLICT: 请先预览并带上 --revision');
    if (preview.revision !== config.revision) throw Error('MODEL_SETTINGS_CONFLICT');
    if (!preview.available.length) return outcome(config);
    io.signal.throwIfAborted();
    return outcome(await store.update(root, config.revision, [...models, ...preview.available], config.defaultModelId));
  }
  if (operation === 'save') {
    if (typeof command.options.input !== 'string') throw Error('CLI_ARGUMENT: 需要 --input 指定仅含模型参数的 JSON');
    let next: { models: unknown; defaultModelId: unknown };
    try { next = JSON.parse(await readInput(command.options.input, io, 256 * 1024)); }
    catch { throw Error('MODEL_SETTINGS_FORMAT'); }
    if (!next || !Array.isArray(next.models) || Object.keys(next).some(key => key !== 'models' && key !== 'defaultModelId'))
      throw Error('MODEL_SETTINGS_FORMAT');
    if (!command.options.apply) return outcome({ revision: config.revision }, 'requiresApproval', 'APPROVAL_REQUIRED',
      ['确认文件内容后添加 --apply --revision <版本>；Key 请在终端单独录入。']);
    if (String(config.revision) !== command.options.revision) throw Error('MODEL_SETTINGS_CONFLICT');
    io.signal.throwIfAborted();
    return outcome(await store.update(root, config.revision, next.models, next.defaultModelId));
  }
  if (operation !== 'set' && operation !== 'clear') throw Error('CLI_ARGUMENT: model settings 支持 status、save、import、set、clear');
  if (!selected) throw Error('MODEL_REQUIRED');
  const target = new URL(selected.provider.endpoint).origin;
  if (!command.options.apply) return outcome({ operation, target, modelId: selected.id }, 'requiresApproval', 'APPROVAL_REQUIRED',
    ['添加 --apply 并在真实终端完成操作。']);
  const value = await masked(io, operation === 'set' ? `为 ${target} 录入 API Key：` : `输入 clear 确认清除 ${target} 的共用 Key：`);
  try {
    io.signal.throwIfAborted();
    if (operation === 'clear' && !value.equals(Buffer.from('clear'))) throw Error('APPROVAL_REQUIRED');
    const keyChange = operation === 'set' ? { modelId: selected.id, action: 'replace', apiKey: value.toString('utf8') }
      : { modelId: selected.id, action: 'clear' };
    return outcome(await store.update(root, config.revision, models, config.defaultModelId, keyChange));
  } finally { value.fill(0); }
}
