import { ConfigStore } from './storage/config.js';
import { ProjectMemory } from './memory/project.js';
import { DEFAULT_GLOBAL_RULES, DEFAULT_GLOBAL_RULES_NAME } from './memory/default-rules.js';

/** IDE 与 CLI 的配置用例；工程来自宿主绑定，调用参数不能切换工程。 */
export async function configurationRequest(root: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (payload.operation === 'rules.default') {
    if (Object.keys(payload).length !== 1) throw Error('RUNTIME_ARGUMENT');
    return { name: DEFAULT_GLOBAL_RULES_NAME, text: DEFAULT_GLOBAL_RULES };
  }
  const keys = payload.operation === 'config.read' ? ['operation'] : ['operation', 'expectedRevision', 'config'];
  if (!['config.read', 'config.update'].includes(String(payload.operation)) ||
    Object.keys(payload).length !== keys.length || keys.some(key => !Object.hasOwn(payload, key)))
    throw Error('RUNTIME_ARGUMENT');
  const store = new ConfigStore(root);
  const config = payload.operation === 'config.read' ? await store.read() :
    await store.update(payload.expectedRevision as number, payload.config);
  const { userContext: _text, ...memory } = await new ProjectMemory(root).resolve([], config);
  return { config, memory };
}
