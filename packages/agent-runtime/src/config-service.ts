import { CORE_VERSION, stableHash } from '@quallens/contracts';
import { ConfigStore, validateConfig, type ProjectAgentConfig } from './storage/config.js';
import { ModelSettingsStore, previewLegacyModels } from './storage/model-settings.js';
import { ProjectMemory } from './memory/project.js';
import { readGlobalStyle, projectStore, parseMemoryMarkdown } from './memory/store.js';
import { DEFAULT_GLOBAL_MEMORY } from './memory/default-global-memory.js';
import { DEFAULT_GLOBAL_RULES, DEFAULT_GLOBAL_RULES_NAME } from './memory/default-rules.js';
import type { ToolRegistry } from './tools/registry.js';

export function projectSettingsView(config: ProjectAgentConfig): ProjectAgentConfig {
  return { ...config, models: [], activeModelId: '' };
}
export function projectSettingsCandidate(previous: ProjectAgentConfig, candidate: unknown): ProjectAgentConfig {
  const next = validateConfig(candidate);
  if (next.activeModelId || next.models.length) throw Error('MODEL_SETTINGS_SCOPE: 请通过本机模型设置修改模型');
  return { ...next, models: previous.models, activeModelId: previous.activeModelId };
}
/** 配置写入绑定旧 revision 和候选 hash；审批后再次核对，避免覆盖并发修改。 */
export async function registerConfigOperation(registry: ToolRegistry, root: string, candidate: unknown,
  revision: number, description: string): Promise<string> {
  const store = new ConfigStore(root), id = 'config.update';
  const config = projectSettingsCandidate(await store.read(), structuredClone(candidate));
  registry.register({ id, version: CORE_VERSION, description,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }, outputSchema: {},
    effect: 'install', requiredCapabilities: ['config:write'], resourceLocks: ['config-operation'],
    timeoutMs: 30000, outputLimit: 256 * 1024
  }, async () => ({ data: projectSettingsView(await store.update(revision, config)) }), {
    projectRoot: root, targets: [root + '/.quallens/agent/config.json'], configRevision: revision,
    executableHash: stableHash({ version: CORE_VERSION, candidate: config }),
    verify: async () => { if ((await store.read()).revision !== revision) throw Error('CONFIG_CONFLICT'); }
  });
  return id;
}

/** IDE 与 CLI 的配置用例；工程来自宿主绑定，调用参数不能切换工程。 */
export async function configurationRequest(root: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  const models = new ModelSettingsStore();
  const only = (...keys: string[]) => {
    if (Object.keys(payload).some(key => key !== 'operation' && !keys.includes(key))) throw Error('RUNTIME_ARGUMENT');
  };
  if (payload.operation === 'model.settings.save') {
    only('expectedRevision', 'models', 'defaultModelId', 'keyChange');
    return { modelSettings: await models.update(root, payload.expectedRevision, payload.models, payload.defaultModelId, payload.keyChange) };
  }
  if (payload.operation === 'model.settings.reveal') {
    only('modelId', 'expectedRevision', 'provider');
    return { apiKey: await models.reveal(payload.modelId, payload.expectedRevision, payload.provider) ?? '' };
  }
  if (payload.operation === 'model.settings.importPreview') {
    only();
    return previewLegacyModels(root);
  }
  if (payload.operation === 'rules.default') {
    if (Object.keys(payload).length !== 1) throw Error('RUNTIME_ARGUMENT');
    return { name: DEFAULT_GLOBAL_RULES_NAME, text: DEFAULT_GLOBAL_RULES };
  }
  const keys = payload.operation === 'config.read' ? ['operation'] : ['operation', 'expectedRevision', 'config'];
  if (!['config.read', 'config.update'].includes(String(payload.operation)) ||
    Object.keys(payload).length !== keys.length || keys.some(key => !Object.hasOwn(payload, key)))
    throw Error('RUNTIME_ARGUMENT');
  const store = new ConfigStore(root);
  const previous = payload.operation === 'config.update' ? await store.read() : undefined;
  const config = previous ? await store.update(payload.expectedRevision as number, projectSettingsCandidate(previous, payload.config))
    : await store.read();
  if (payload.operation === 'config.update') {
    // 项目记忆文件是事实源：只有正文相对上一次配置真的改了才重写，
    // 这样设置页无改动保存、CLI 回显旧字段或空正文都不会覆盖自动条目的来源、状态和审计。
    const memoryStore = projectStore(root), document = await memoryStore.read(), next = config.memory.text;
    if (next !== (previous?.memory.text ?? '') && next.trim() && next !== document.text)
      await memoryStore.write(parseMemoryMarkdown(next, 'project'), document.meta?.revision ?? 0);
  }
  const { userContext: _text, ...memory } = await new ProjectMemory(root).resolve([], config);
  const globalMemory = await readGlobalStyle(undefined, DEFAULT_GLOBAL_MEMORY);
  const projectMemory = await projectStore(root).read();
  const modelSettings = await models.read().catch(error => ({
    revision: -1, defaultModelId: '', models: [], error: (error as Error).message
  }));
  return { config: projectSettingsView(config), memory, globalMemory, projectMemory, modelSettings };
}
