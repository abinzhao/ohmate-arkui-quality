import JSON5 from 'json5';
import { stableHash } from '@quallens/contracts';

export const DEBUG_KIT_PACKAGE = '@quallens/debug-kit';
export interface BuildPolicy {
  schemaVersion: '1.0'; product: string; buildMode: string; request: 'auto' | 'on' | 'off';
  qualityEnabled: boolean; integrated: boolean; production: boolean; kitEnabled: boolean;
  productionProducts: string[]; guardRequired: boolean; identity: string;
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('CONFIG: 需要对象');
  return value as Record<string, unknown>;
}
/** 与IDE共享的确定性策略；不读取环境，不执行构建或变更工程。 */
export function buildPolicy(text: string, product: string, buildMode: string, request = 'auto'): BuildPolicy {
  if (text.length > 1024 * 1024) throw Error('CONFIG_SIZE');
  const config = object(JSON5.parse(text));
  if (config.schemaVersion !== undefined && config.schemaVersion !== '1.0') throw Error('SCHEMA: 不支持的构建策略版本');
  const kit = object(config.debugKit ?? {}), quality = object(config.qualityChecks ?? {});
  for (const [key, value] of [['debugKit.enabled', kit.enabled], ['qualityChecks.enabled', quality.enabled]])
    if (value !== undefined && typeof value !== 'boolean') throw Error(`CONFIG: ${key} 必须为布尔值`);
  const products = kit.productionProducts ?? config.productionProducts ?? [];
  if (!Array.isArray(products) || products.length > 64 || products.some(p => typeof p !== 'string' || !p.trim()))
    throw Error('CONFIG: productionProducts');
  if (!['auto', 'on', 'off'].includes(request)) throw Error('ENVIRONMENT: QUALLENS_DEBUG_KIT 仅接受 auto/on/off');
  if (!['debug', 'release', 'test'].includes(buildMode))
    throw Error('BUILD_MODE: Kit仅支持明确debug/release/test模式');
  const production = buildMode === 'release' || products.includes(product);
  if (products.includes(product) && buildMode !== 'release') throw Error('PRODUCTION: 生产产品禁止debug构建');
  if (production && request === 'on') throw Error('PRODUCTION: 生产构建禁止强制开启Kit');
  if (kit.enabled !== true && request === 'on') throw Error('NOT_INTEGRATED: 工程尚未接入Kit');
  const policy: BuildPolicy = { schemaVersion: '1.0', product, buildMode, request: request as BuildPolicy['request'],
    qualityEnabled: quality.enabled !== false, integrated: kit.enabled === true, production,
    kitEnabled: !production && kit.enabled === true && request !== 'off', productionProducts: [...products],
    guardRequired: production && kit.enabled === true, identity: '' };
  policy.identity = stableHash(policy);
  return policy;
}

// Hvigor的公开配置是可扩展对象，复制后再变换，避免daemon内共享引用污染下一次构建。
export function transformKitModule(policy: BuildPolicy, profile: Record<string, any>, dependencies: Record<string, string>,
  dynamicDependencies: Record<string, string> = {}) {
  const next: Record<string, any> = JSON.parse(JSON.stringify(profile));
  const deps = { ...dependencies };
  const dynamic = { ...dynamicDependencies };
  const hasKit = Object.hasOwn(deps, DEBUG_KIT_PACKAGE) || Object.hasOwn(dynamic, DEBUG_KIT_PACKAGE);
  if (!policy.integrated && hasKit) throw Error('NOT_INTEGRATED: 存在Kit依赖但debugKit.enabled未声明');
  if (!policy.kitEnabled) {
    delete deps[DEBUG_KIT_PACKAGE];
    delete dynamic[DEBUG_KIT_PACKAGE];
  }
  function patch(option: Record<string, any>) {
    option.arkOptions ??= {};
    const ark = option.arkOptions;
    ark.buildProfileFields = { ...ark.buildProfileFields, QUALLENS_DEBUG_KIT: policy.kitEnabled };
    if (!policy.kitEnabled) {
      ark.branchElimination = true;
      if (ark.runtimeOnly?.packages)
        ark.runtimeOnly.packages = ark.runtimeOnly.packages.filter((p: string) => p !== DEBUG_KIT_PACKAGE);
    } else if (hasKit) {
      ark.runtimeOnly = { ...ark.runtimeOnly, packages: [...new Set([...(ark.runtimeOnly?.packages ?? []), DEBUG_KIT_PACKAGE])] };
    }
  }
  patch(next.buildOption ??= {});
  for (const option of next.buildOptionSet ?? []) patch(option);
  for (const target of next.targets ?? []) {
    // 当前HAR schema只允许targets[].config.buildOption；不凭宽泛d.ts新增非法同级字段。
    if (target.buildOption) patch(target.buildOption);
    if (target.config?.buildOption) patch(target.config.buildOption);
  }
  return { profile: next, dependencies: deps, dynamicDependencies: dynamic };
}
