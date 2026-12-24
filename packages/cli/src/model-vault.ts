import type { ReadStream } from 'node:tty';
import { timingSafeEqual } from 'node:crypto';
import { ConfigStore, modelVault, providerVaultId, listProviderModels, ConversationContext, providerCapabilities } from '@quallens/agent-runtime';
import type { Command } from './arguments.js';
import { outcome, type CliIO } from './io.js';

/** 在真实终端中读取，恢复回显后才返回；不经过命令行、管道或终端历史。 */
async function masked(io: CliIO, prompt: string): Promise<Buffer> {
  const tty = io.input as ReadStream;
  if (!tty.isTTY || !io.error.isTTY || typeof tty.setRawMode !== 'function' || tty.listenerCount('data') > 0)
    throw Error('MODEL_VAULT_TTY_REQUIRED: 请在真实终端输入');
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
            if (length >= bytes.length) { finish(Error('MODEL_VAULT_FORMAT')); return; }
            bytes[length++] = value;
          }
        }
      };
      io.signal.addEventListener('abort', abort, { once: true });
      tty.on('data', read); tty.once('end', abort); tty.once('error', abort); tty.resume();
    });
  } finally { tty.setRawMode(wasRaw); bytes.fill(0); io.error.write('\n'); }
}
export async function unlockModelVault(io: CliIO) {
  if (modelVault.session()) return;
  const status = await modelVault.status();
  const passphrase = await masked(io, status.initialized ? '模型加密库口令：' : '创建模型加密库口令（至少 12 字节）：');
  try {
    if (!status.initialized) {
      const confirmation = await masked(io, '再次输入新口令：');
      try {
        if (confirmation.length !== passphrase.length || !timingSafeEqual(confirmation, passphrase))
          throw Error('MODEL_VAULT_PASSPHRASE: 两次口令不一致');
      } finally { confirmation.fill(0); }
    }
    io.signal.throwIfAborted();
    await modelVault.unlock(passphrase);
  } finally { passphrase.fill(0); }
}
export async function modelCommand(command: Command, root: string, io: CliIO) {
  const config = await new ConfigStore(root).read();
  const selected = config.models.find(item => item.id === (command.options.model ?? config.activeModelId));
  if (command.name === 'context compact') {
    const context = new ConversationContext(root, command.args[0]!);
    return outcome(await context.compact(selected ? providerCapabilities(selected.provider) : { contextTokens: null }, io.signal));
  }
  if (command.name === 'model list') {
    if (!selected) throw Error('MODEL_REQUIRED');
    return outcome(await listProviderModels(selected.provider, io.signal));
  }
  const operation = command.args[0];
  if (operation === 'status') return outcome(await modelVault.status(selected ? providerVaultId(selected.provider) : undefined));
  if (operation !== 'set' && operation !== 'clear') throw Error('CLI_ARGUMENT: model vault 支持 status、set、clear');
  if (!selected) throw Error('MODEL_REQUIRED');
  const id = providerVaultId(selected.provider), target = new URL(selected.provider.endpoint).origin;
  if (!command.options.apply) return outcome({ operation, target, modelId: selected.id }, 'requiresApproval', 'APPROVAL_REQUIRED',
    ['添加 --apply 并在真实终端完成操作。']);
  await unlockModelVault(io);
  const value = await masked(io, operation === 'set' ? `为 ${target} 录入 API Key：` : `输入 clear 确认清除 ${target} 的共用 Key：`);
  try {
    io.signal.throwIfAborted();
    if (operation === 'clear' && !value.equals(Buffer.from('clear'))) throw Error('APPROVAL_REQUIRED');
    await modelVault.update(id, operation === 'set' ? value : undefined);
  } finally { value.fill(0); }
  return outcome({ target, ...(await modelVault.status(id)) });
}
