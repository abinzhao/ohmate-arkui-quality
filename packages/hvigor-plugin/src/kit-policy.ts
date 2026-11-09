import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { buildPolicy, transformKitModule, DEBUG_KIT_PACKAGE, type BuildPolicy } from '@quallens/core';
import type { QualityNode } from './index.js';
import { verifyKitSources, verifyRelease } from './release-guard.js';

interface KitContext {
  getCurrentProduct?(): { getProductName(): string };
  getBuildMode(): string;
  getModuleName?(): string;
  getModuleType?(): string;
  getBuildProfileOpt(): Record<string, any>;
  setBuildProfileOpt(value: Record<string, any>): void;
  getDependenciesOpt(): Record<string, string>;
  setDependenciesOpt(value: Record<string, string>): void;
  getDynamicDependenciesOpt(): Record<string, string>;
  setDynamicDependenciesOpt(value: Record<string, string>): void;
  getAllDependencyInfo(): Record<string, { name: string; dependencies: Record<string, string> }>;
  targets?(callback: (target: { getTargetName(): string; getBuildTargetOutputPath(): string }) => void): void;
}
export interface KitModuleState {
  name: string; type: string; root: string; context: KitContext;
  originalDependencies: string[]; effectiveDependencies: string[];
}
export interface KitBuildState { policy?: BuildPolicy; modules: KitModuleState[]; qualityEnabled: boolean }

/** 配置回调只做有界读取和内存变换；所有报告和源码检查留在任务执行阶段。 */
export function registerKitPolicy(node: QualityNode): KitBuildState {
  const root = node.getNodeDir().filePath;
  const file = path.join(root, 'quallens.config.json5');
  let text = '{}';
  if (fs.existsSync(file)) {
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 1024 * 1024) throw Error('CONFIG: 非法构建策略文件');
    text = fs.readFileSync(file, 'utf8');
  }
  const state: KitBuildState = { modules: [], qualityEnabled: true };
  // 提前校验开关字段，实际产品身份必须来自配置后的公开context。
  const preliminary = buildPolicy(text, '', 'debug', 'auto');
  state.qualityEnabled = preliminary.qualityEnabled;
  node.registerTask({ name: 'quallensBuildPolicy', run: async () => {
    if (!state.policy && preliminary.integrated) throw Error('KIT_CONTEXT: 缺少真实Hvigor上下文');
    if (state.policy?.integrated) await verifyKitSources(state);
    const output = path.join(root, '.quallens/reports');
    fs.mkdirSync(output, { recursive: true });
    fs.writeFileSync(path.join(output, 'build-policy.json'), JSON.stringify({ policy: state.policy ?? preliminary,
      modules: state.modules.map(m => ({ name: m.name, type: m.type,
        dependencies: m.effectiveDependencies, graph: Object.values(m.context.getAllDependencyInfo()).map(d =>
          ({ name: d.name, dependencies: Object.keys(d.dependencies ?? {}) })) })) }, null, 2));
  } });
  if (!node.afterNodeEvaluate || !node.subNodes) return state;
  node.afterNodeEvaluate(() => {
    const app = node.getContext?.('com.ohos.app') as unknown as KitContext | undefined;
    if (!app) throw Error('KIT_CONTEXT: 仅支持真实工程根接入');
    state.policy = buildPolicy(text, app.getCurrentProduct!().getProductName(), app.getBuildMode(), process.env.QUALLENS_DEBUG_KIT);
    node.subNodes!(child => child.afterNodeEvaluate?.(() => {
      const context = ['com.ohos.hap', 'com.ohos.har', 'com.ohos.hsp'].map(id =>
        child.getContext?.(id) as unknown as KitContext | undefined).find(Boolean);
      if (!context) return;
      const dependencies = context.getDependenciesOpt();
      const profile = context.getBuildProfileOpt();
      // 对无Kit工程不改写配置；已配置工程所有业务模块使用相同构建值。
      if (state.policy!.integrated || dependencies[DEBUG_KIT_PACKAGE]) {
        if (!state.policy!.integrated && dependencies[DEBUG_KIT_PACKAGE])
          throw Error('NOT_INTEGRATED: 存在Kit依赖但debugKit.enabled未声明');
        const next = transformKitModule(state.policy!, profile, dependencies);
        context.setBuildProfileOpt(next.profile);
        context.setDependenciesOpt(next.dependencies);
        const dynamic = { ...context.getDynamicDependenciesOpt() };
        if (!state.policy!.kitEnabled) delete dynamic[DEBUG_KIT_PACKAGE];
        context.setDynamicDependenciesOpt(dynamic);
        state.modules.push({ name: context.getModuleName!(), type: context.getModuleType!(), context,
          root: child.getNodeDir().filePath, originalDependencies: Object.keys(dependencies),
          effectiveDependencies: Object.keys(next.dependencies) });
      }
    }));
  });
  const { hvigor } = createRequire(import.meta.url)('@ohos/hvigor') as {
    hvigor: { nodesEvaluated(callback: () => void): void };
  };
  hvigor.nodesEvaluated(() => {
    const guards: string[] = [];
    node.subNodes!(child => {
      const module = state.modules.find(m => m.root === child.getNodeDir().filePath);
      if (!module) return;
      const prebuild: string[] = [];
      module.context.targets?.(target => {
        const name = target.getTargetName();
        prebuild.push(`${name}@PreBuild`);
        if (state.policy?.guardRequired && module.type !== 'har') {
          const guard = `${name}@QualLensReleaseGuard`;
          guards.push(`${module.name}:${guard}`);
          child.registerTask({ name: guard, dependencies: [`${name}@Package${module.type === 'shared' ? 'Hsp' : 'Hap'}`],
            postDependencies: [`${name}@Sign${module.type === 'shared' ? 'Hsp' : 'Hap'}`],
            run: () => verifyRelease(root, state, module, name, target.getBuildTargetOutputPath()) });
        }
      });
      if (prebuild.length) child.registerTask({ name: 'quallensPolicyGate', dependencies: ['::quallensBuildPolicy'],
        postDependencies: prebuild, run: async () => {} });
    });
    node.registerTask({ name: 'quallensReleaseGuard', dependencies: guards, run: async () => {
      if (state.policy?.guardRequired && !guards.length) throw Error('RELEASE_GUARD: 缺少可验证的HAP/HSP target');
    } });
    node.registerTask({ name: 'quallensGate', dependencies: [...(state.qualityEnabled ? ['quallensQuality'] : []), 'quallensReleaseGuard'],
      run: async () => {
        const output = path.join(root, '.quallens/reports');
        fs.mkdirSync(output, { recursive: true });
        fs.writeFileSync(path.join(output, 'gate.json'), JSON.stringify({ schemaVersion: '1.0', status: 'completed',
          policyIdentity: state.policy?.identity, quality: state.qualityEnabled ? 'completed' : 'disabled',
          releaseGuard: state.policy?.guardRequired ? 'completed' : 'not-required' }, null, 2));
      } });
  });
  return state;
}
