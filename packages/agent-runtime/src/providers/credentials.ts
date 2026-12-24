import type { ModelCredentialReference, ProviderConfig } from '@quallens/contracts';
import { AsyncLocalStorage } from 'node:async_hooks';
import { providerKeyGroup } from './endpoints.js';
import { ModelSettingsStore, validateModelKey } from '../storage/model-settings.js';

const turnCredential = new AsyncLocalStorage<{ group: string; key: string | undefined }>();
export function validateCredential(value: unknown): ModelCredentialReference {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('MODEL_CREDENTIAL');
  const ref = value as ModelCredentialReference;
  if (ref.source === 'vault' && Object.keys(value).length === 1) return { source: 'vault' };
  // 兼容读旧设置，运行时从不解析旧引用。
  if (Object.keys(value).some(key => !['source', 'name'].includes(key)) ||
    !['env', 'keychain'].includes(ref.source) || typeof ref.name !== 'string' ||
    !(ref.source === 'env' ? /^[A-Za-z_][A-Za-z0-9_]{0,127}$/ : /^[A-Za-z0-9_.:-]{1,128}$/).test(ref.name))
    throw Error('MODEL_CREDENTIAL: 凭据引用无效');
  return { ...ref };
}
export function modelRequestKey(value: Buffer): string {
  return validateModelKey(value.toString('utf8'));
}
export async function providerCredential(config: ProviderConfig, signal: AbortSignal, expectedRevision?: number): Promise<string | undefined> {
  signal.throwIfAborted();
  const scoped = turnCredential.getStore();
  if (expectedRevision === undefined && scoped?.group === providerKeyGroup(config)) return scoped.key;
  const key = await new ModelSettingsStore().credential(config, expectedRevision);
  signal.throwIfAborted();
  if (!key && config.type !== 'local') throw Error('MODEL_CREDENTIAL: 请在模型设置配置 API Key');
  return key;
}
/** 接收输入前确定凭据；用户随后修改默认项或 Key 时，仅影响新会话轮次。 */
export async function withModelCredential<T>(config: ProviderConfig, revision: number, signal: AbortSignal,
  run: () => Promise<T>): Promise<T> {
  const key = await providerCredential(config, signal, revision);
  return turnCredential.run({ group: providerKeyGroup(config), key }, run);
}
export function modelHttpError(status: number): string {
  const hint = status === 401 || status === 403 ? '；请检查 API Key 或服务权限'
    : status === 429 ? '；服务限流或额度不足' : '';
  return `MODEL_HTTP: ${status}${hint}`;
}
export function modelHeaders(config: ProviderConfig, key?: string): Record<string, string> {
  return { 'content-type': 'application/json',
    ...(config.type === 'anthropic' ? { 'anthropic-version': '2023-06-01', 'x-api-key': key! }
      : key ? { authorization: `Bearer ${key}` } : {}) };
}
