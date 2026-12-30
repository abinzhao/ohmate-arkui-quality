import { CORE_VERSION, contentHash, stableHash } from '@quallens/contracts';
import { ConfigStore, validateConfig, type ProjectAgentConfig } from './storage/config.js';
import { ModelSettingsStore, previewLegacyModels } from './storage/model-settings.js';
import { ProjectMemory } from './memory/project.js';
import { readGlobalStyle, projectStore } from './memory/store.js';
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
export async function configurationRequest(root: string, payload: Record<string, unknown>,
  expectedMemory?: { revision: number; hash: string }): Promise<Record<string, unknown>> {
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
  const next = previous && projectSettingsCandidate(previous, payload.config);
  const text = next?.memory.text ?? '', memoryStore = projectStore(root);
  const editing = !!next && (expectedMemory !== undefined || Boolean(text.trim()) && text !== previous!.memory.text);
  const document = editing ? await memoryStore.read() : undefined;
  const config = next ? await store.update(payload.expectedRevision as number, next, document ? async () => {
    const revision = document.meta?.revision ?? 0, hash = contentHash(document.text);
    if (expectedMemory && (expectedMemory.revision !== revision || expectedMemory.hash !== hash) ||
      !expectedMemory && document.reconciliation) throw Error('MEMORY_STALE: 请重新读取并核对项目记忆');
    if (text !== document.text || document.reconciliation)
      await memoryStore.writeMarkdown(text, expectedMemory?.revision ?? revision, expectedMemory?.hash ?? hash);
  } : undefined) : await store.read();
  const { userContext: _text, ...memory } = await new ProjectMemory(root).resolve([], config);
  const globalMemory = await readGlobalStyle(undefined, DEFAULT_GLOBAL_MEMORY);
  const projectMemory = await projectStore(root).read();
  const modelSettings = await models.read().catch(error => ({
    revision: -1, defaultModelId: '', models: [], error: (error as Error).message
  }));
  return { config: projectSettingsView(config), memory, globalMemory, projectMemory, modelSettings };
}
