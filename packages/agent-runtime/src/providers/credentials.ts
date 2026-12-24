import { stableHash, type ModelCredentialReference, type ProviderConfig } from '@quallens/contracts';
import { providerUrl } from './endpoints.js';
import { modelVault } from './vault.js';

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
/** 密钥绑定完整规范化 API 入口及协议，切换模型共享凭据，改地址必须重新配置。 */
export function providerVaultId(config: ProviderConfig): string {
  const url = providerUrl(config);
  if (config.type === 'deepseek') url.pathname = '/chat/completions';
  return stableHash({ type: config.type, api: url.href });
}
export function modelRequestKey(value: Buffer): string {
  const key = value.toString('utf8');
  if (!/^[!-~]{1,4096}$/.test(key)) throw Error('MODEL_CREDENTIAL: 密钥格式无效');
  return key;
}
export async function providerCredential(config: ProviderConfig, signal: AbortSignal): Promise<string | undefined> {
  signal.throwIfAborted();
  if (config.credential && config.credential.source !== 'vault') throw Error('MODEL_CREDENTIAL: 请在模型设置重新录入密钥');
  if (config.type === 'local' && !config.credential) return undefined;
  const key = await modelVault.credential(providerVaultId(config));
  signal.throwIfAborted();
  if (!key) throw Error('MODEL_CREDENTIAL: 此提供方未配置密钥');
  return key;
}
export function modelHeaders(config: ProviderConfig, key?: string): Record<string, string> {
  return { 'content-type': 'application/json',
    ...(config.type === 'anthropic' ? { 'anthropic-version': '2023-06-01', 'x-api-key': key! }
      : key ? { authorization: `Bearer ${key}` } : {}) };
}
