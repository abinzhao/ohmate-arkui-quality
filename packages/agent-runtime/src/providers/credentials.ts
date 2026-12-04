import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { ModelCredentialReference, ProviderConfig } from '@quallens/contracts';
import { officialProviderHost } from './endpoints.js';

const execute = promisify(execFile);
export function validateCredential(value: unknown): ModelCredentialReference {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('MODEL_CREDENTIAL');
  const ref = value as ModelCredentialReference;
  if (Object.keys(value).some(key => !['source', 'name'].includes(key)) ||
    !['env', 'keychain'].includes(ref.source) || typeof ref.name !== 'string' ||
    !(ref.source === 'env' ? /^[A-Za-z_][A-Za-z0-9_]{0,127}$/ : /^[A-Za-z0-9_.:-]{1,128}$/).test(ref.name))
    throw Error('MODEL_CREDENTIAL: 凭据引用无效');
  return { ...ref };
}
async function readCredential(ref: ModelCredentialReference, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  let key: string | undefined;
  if (ref.source === 'env') key = process.env[ref.name];
  else if (process.platform === 'darwin') {
    try {
      const result = await execute('/usr/bin/security',
        ['find-generic-password', '-s', ref.name, '-a', 'default', '-w'],
        { encoding: 'utf8', timeout: 5000, maxBuffer: 8192, signal });
      key = result.stdout.trim();
    } catch {
      if (signal.aborted) signal.throwIfAborted();
      throw Error('MODEL_CREDENTIAL: 钥匙串凭据不可用');
    }
  } else if (process.platform === 'win32') {
    try {
      const script = `$ErrorActionPreference='Stop'; ` +
        `[Windows.Security.Credentials.PasswordVault,Windows.Security.Credentials,ContentType=WindowsRuntime] | Out-Null; ` +
        `$v=New-Object Windows.Security.Credentials.PasswordVault; ` +
        `$c=$v.Retrieve('${ref.name}','default'); $c.RetrievePassword(); [Console]::Out.Write($c.Password)`;
      const result = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
        { encoding: 'utf8', timeout: 5000, maxBuffer: 8192, signal, windowsHide: true });
      key = result.stdout.trim();
    } catch {
      if (signal.aborted) signal.throwIfAborted();
      throw Error('MODEL_CREDENTIAL: Windows 凭据管理器凭据不可用');
    }
  }
  if (!key || key.length > 4096 || /[\s\0]/.test(key)) throw Error('MODEL_CREDENTIAL: 凭据缺失或格式无效');
  return key;
}
export async function deepseekCredential(signal: AbortSignal): Promise<string> {
  if (process.env.DEEPSEEK_API_KEY) return readCredential({ source: 'env', name: 'DEEPSEEK_API_KEY' }, signal);
  return readCredential({ source: 'keychain', name: 'io.quallens.deepseek' }, signal);
}
export async function providerCredential(config: ProviderConfig, signal: AbortSignal): Promise<string | undefined> {
  if (config.credential) return readCredential(validateCredential(config.credential), signal);
  if (config.type === 'deepseek') return deepseekCredential(signal);
  if (config.type === 'local') return undefined;
  if (officialProviderHost(config)) {
    return readCredential({ source: 'env', name: config.type === 'anthropic' ? 'ANTHROPIC_API_KEY' : 'OPENAI_API_KEY' }, signal);
  }
  // 自定义 Origin 不继承官方环境变量，避免把官方 Key 发给代理或误配地址。
  const host = (() => { try { return new URL(config.endpoint).host; } catch { return '自定义端点'; } })();
  throw Error(`MODEL_CREDENTIAL: 自定义端点 ${host} 必须显式配置凭据引用`);
}
export function modelHeaders(config: ProviderConfig, key?: string): Record<string, string> {
  return { 'content-type': 'application/json',
    ...(config.type === 'anthropic' ? { 'anthropic-version': '2023-06-01', 'x-api-key': key! }
      : key ? { authorization: `Bearer ${key}` } : {}) };
}
