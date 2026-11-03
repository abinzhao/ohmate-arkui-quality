import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { stableHash, type ProviderConfig } from '@ohmate/contracts';
import { validateProvider } from '../providers/index.js';
import { legacyXmlOptions } from './legacy-xml.js';
import { validateContextMetadata, contextMetadata, privateContext, type ContextSetting, type ContextKind } from '../memory/metadata.js';
import { memoryEnvironment } from '../memory/environment.js';
export type { ContextSetting } from '../memory/metadata.js';

export interface ModelEntry { id: string; name: string; provider: ProviderConfig }
export interface ProjectAgentConfig {
  schemaVersion: 1; revision: number; models: ModelEntry[]; activeModelId: string;
  memory: ContextSetting; rules: ContextSetting; tools: { nodePath: string; cliPath: string };
  selection: { automatic: boolean; product: string; buildMode: 'debug' | 'release'; debugKitRequest: 'auto' | 'on' | 'off' };
  enabledSkills: string[]; enabledMcpServers: string[]; enabledExtensions: string[];
  migration?: { source: 'idea/ohmate.xml'; contentHash: string };
}
export function defaultConfig(): ProjectAgentConfig {
  return { schemaVersion: 1, revision: 0, models: [], activeModelId: '', memory: { text: '', enabled: false },
    rules: { text: '', enabled: false }, tools: { nodePath: '', cliPath: '' },
    selection: { automatic: true, product: '', buildMode: 'debug', debugKitRequest: 'auto' },
    enabledSkills: [], enabledMcpServers: [], enabledExtensions: [] };
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('CONFIG_OBJECT');
  return value as Record<string, unknown>;
}
function exact(value: unknown, keys: string[]): Record<string, unknown> {
  const result = object(value);
  if (Object.keys(result).some(key => !keys.includes(key))) throw Error('CONFIG_FIELD');
  return result;
}
function text(value: unknown, max: number, empty = true): string {
  if (typeof value !== 'string' || value.includes('\0') || Buffer.byteLength(value) > max || !empty && !value.trim())
    throw Error('CONFIG_TEXT');
  return value;
}
function identifier(value: unknown): string {
  const result = text(value, 128, false);
  if (!/^[A-Za-z0-9_.:-]+$/.test(result)) throw Error('CONFIG_ID');
  return result;
}
function context(value: unknown): ContextSetting {
  const v = exact(value, ['text', 'enabled', 'metadata']);
  if (typeof v.enabled !== 'boolean') throw Error('CONFIG_ENABLED');
  return { text: text(v.text, 16384), enabled: v.enabled,
    ...(v.metadata !== undefined ? { metadata: validateContextMetadata(v.metadata) } : {}) };
}
function absolute(value: unknown): string {
  const v = text(value, 4096);
  if (v && (!path.isAbsolute(v) || /[\r\n]/.test(v))) throw Error('CONFIG_PATH');
  return v;
}
function identifiers(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 256) throw Error('CONFIG_LIST');
  const ids = value.map(identifier);
  if (new Set(ids).size !== ids.length) throw Error('CONFIG_DUPLICATE');
  return ids;
}
export function validateConfig(value: unknown): ProjectAgentConfig {
  const v = exact(value, ['schemaVersion', 'revision', 'models', 'activeModelId', 'memory', 'rules', 'tools', 'selection',
    'enabledSkills', 'enabledMcpServers', 'enabledExtensions', 'migration']);
  if (v.schemaVersion !== 1 || !Number.isSafeInteger(v.revision) || (v.revision as number) < 0) throw Error('CONFIG_VERSION');
  if (!Array.isArray(v.models) || v.models.length > 16) throw Error('CONFIG_MODELS');
  const models = v.models.map(value => {
    const m = exact(value, ['id', 'name', 'provider']), id = identifier(m.id), name = text(m.name, 400, false);
    if (id === 'trae-cli' || name.length > 100 || /[\x00-\x1f\x7f]/.test(name)) throw Error('CONFIG_MODEL');
    return { id, name, provider: validateProvider(m.provider) };
  });
  if (new Set(models.map(m => m.id)).size !== models.length) throw Error('CONFIG_DUPLICATE');
  const activeModelId = text(v.activeModelId, 128);
  if (activeModelId && !models.some(m => m.id === activeModelId)) throw Error('CONFIG_ACTIVE_MODEL');
  const tools = exact(v.tools, ['nodePath', 'cliPath']), selection = exact(v.selection, ['automatic', 'product', 'buildMode', 'debugKitRequest']);
  if (typeof selection.automatic !== 'boolean' || !['debug', 'release'].includes(String(selection.buildMode)) ||
    !['auto', 'on', 'off'].includes(String(selection.debugKitRequest))) throw Error('CONFIG_SELECTION');
  const result: ProjectAgentConfig = { schemaVersion: 1, revision: v.revision as number, models, activeModelId,
    memory: context(v.memory), rules: context(v.rules), tools: { nodePath: absolute(tools.nodePath), cliPath: absolute(tools.cliPath) },
    selection: { automatic: selection.automatic, product: text(selection.product, 200),
      buildMode: selection.buildMode as 'debug' | 'release', debugKitRequest: selection.debugKitRequest as 'auto' | 'on' | 'off' },
    enabledSkills: identifiers(v.enabledSkills), enabledMcpServers: identifiers(v.enabledMcpServers),
    enabledExtensions: identifiers(v.enabledExtensions) };
  if (v.migration !== undefined) {
    const migration = exact(v.migration, ['source', 'contentHash']);
    if (migration.source !== 'idea/ohmate.xml' || !/^[a-f0-9]{64}$/.test(String(migration.contentHash))) throw Error('CONFIG_MIGRATION');
    result.migration = { source: migration.source, contentHash: migration.contentHash as string };
  }
  return result;
}
/** 只迁移已知配置；未知 XML 内容留在原文件，不把它提升为工具或权限。 */
export function migrateLegacyOptions(value: unknown): ProjectAgentConfig {
  const v = object(value), result = defaultConfig();
  if (v.models !== undefined && !Array.isArray(v.models)) throw Error('CONFIG_MODELS');
  const models: unknown[] = [...(v.models as unknown[] ?? [])];
  let selected = typeof v.activeModelId === 'string' ? v.activeModelId : '';
  if (!models.length && typeof v.endpoint === 'string' && v.endpoint && selected !== 'trae-cli') {
    models.push({ id: 'legacy', name: v.model, endpoint: v.endpoint, model: v.model }); selected = 'legacy';
  }
  result.models = models.filter(m => object(m).id !== 'trae-cli').map(m => {
    const item = object(m);
    return { id: item.id as string, name: item.name as string,
      provider: { type: /^https:\/\/api\.deepseek\.com(?::443)?(?:\/v1)?\/?$/.test(String(item.endpoint)) ? 'deepseek' : 'local',
        endpoint: item.endpoint as string, model: item.model as string } };
  });
  result.activeModelId = selected !== 'trae-cli' && result.models.some(m => m.id === selected) ? selected : '';
  result.memory = { text: v.memory === undefined ? '' : v.memory as string, enabled: v.memoryEnabled === true };
  result.rules = { text: v.rules === undefined ? '' : v.rules as string, enabled: v.rulesEnabled === true };
  if (v.nodePath !== undefined) result.tools.nodePath = v.nodePath as string;
  if (v.product !== undefined) result.selection.product = v.product as string;
  if (v.automatic !== undefined) result.selection.automatic = v.automatic as boolean;
  if (v.buildMode !== undefined) result.selection.buildMode = v.buildMode as 'debug' | 'release';
  if (v.debugKitRequest !== undefined) result.selection.debugKitRequest = v.debugKitRequest as 'auto' | 'on' | 'off';
  return validateConfig(result);
}
function isMissing(error: unknown): boolean { return (error as NodeJS.ErrnoException).code === 'ENOENT'; }
async function directory(parent: string, name: string, create: boolean): Promise<string> {
  const target = path.join(parent, name);
  if (create) await fs.mkdir(target, { mode: 0o700 }).catch(error => {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  });
  const stat = await fs.lstat(target);
  if (stat.isSymbolicLink()) throw Error('CONFIG_SYMLINK');
  if (!stat.isDirectory()) throw Error('CONFIG_DIRECTORY');
  return target;
}
export class ConfigStore {
  constructor(private readonly projectRoot: string) {}
  private async folder(create = false): Promise<string> {
    const root = await fs.realpath(this.projectRoot);
    return directory(await directory(root, '.ohmate', create), 'agent', create);
  }
  async read(): Promise<ProjectAgentConfig> {
    const existing = await this.existing();
    if (existing) {
      if (!this.needsMetadata(existing)) return existing;
      return this.locked(async file => {
        const current = await this.readFile(file);
        if (!current) throw Error('CONFIG_CONFLICT');
        if (!this.needsMetadata(current)) return current;
        return this.write(file, await this.migrateContext({ ...current, revision: current.revision + 1 }), current);
      });
    }
    const legacy = await this.legacy();
    if (!legacy) return defaultConfig();
    return this.locked(async file => {
      const current = await this.readFile(file);
      if (current) return current;
      if ((await this.legacy())?.migration?.contentHash !== legacy.migration!.contentHash) throw Error('CONFIG_CONFLICT');
      return this.write(file, await this.migrateContext({ ...legacy, revision: 1 }), null);
    });
  }
  private needsMetadata(config: ProjectAgentConfig): boolean {
    return (['memory', 'rules'] as const).some(key => config[key].text && !config[key].metadata);
  }
  private async migrateContext(config: ProjectAgentConfig): Promise<ProjectAgentConfig> {
    const environment = await memoryEnvironment(this.projectRoot, config);
    for (const key of ['memory', 'rules'] as const) if (config[key].text && !config[key].metadata)
      config[key] = { ...config[key], metadata: contextMetadata(config[key], environment, 'legacy-user') };
    return config;
  }
  private async existing(): Promise<ProjectAgentConfig | null> {
    try { return await this.readFile(path.join(await this.folder(), 'config.json')); }
    catch (error) { if (isMissing(error)) return null; throw error; }
  }
  private async legacy(): Promise<ProjectAgentConfig | null> {
    let handle: Awaited<ReturnType<typeof fs.open>>;
    try {
      const folder = await directory(await fs.realpath(this.projectRoot), '.idea', false);
      const file = path.join(folder, 'ohmate.xml'), stat = await fs.lstat(file);
      if (stat.isSymbolicLink()) throw Error('CONFIG_SYMLINK');
      if (!stat.isFile() || stat.size > 256 * 1024) throw Error('CONFIG_XML_SIZE');
      handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    } catch (error) { if (isMissing(error)) return null; throw error; }
    try {
      const bytes = await handle.readFile();
      if (bytes.length > 256 * 1024) throw Error('CONFIG_XML_SIZE');
      const legacy = migrateLegacyOptions(legacyXmlOptions(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
      return { ...legacy, migration: { source: 'idea/ohmate.xml', contentHash: createHash('sha256').update(bytes).digest('hex') } };
    } catch { throw Error('CONFIG_XML: 旧配置无法迁移，原 XML 已保留'); }
    finally { await handle.close(); }
  }
  private async readFile(file: string): Promise<ProjectAgentConfig | null> {
    let handle: Awaited<ReturnType<typeof fs.open>>;
    try {
      const stat = await fs.lstat(file);
      if (stat.isSymbolicLink()) throw Error('CONFIG_SYMLINK');
      handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    } catch (error) { if (isMissing(error)) return null; throw error; }
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > 256 * 1024) throw Error('CONFIG_SIZE');
      return validateConfig(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await handle.readFile())));
    } catch { throw Error('CONFIG_CORRUPT: 配置未通过完整性校验，原文件已保留'); }
    finally { await handle.close(); }
  }
  /** 乐观 revision + 独占锁；失败仅清理本次临时文件，绝不覆盖较新配置。 */
  async update(expectedRevision: number, value: unknown): Promise<ProjectAgentConfig> {
    const candidate = validateConfig(value);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw Error('CONFIG_REVISION');
    await this.read();
    return this.locked(async file => {
      const stored = await this.readFile(file), current = stored ?? defaultConfig();
      if (current.revision !== expectedRevision) throw Error('CONFIG_CONFLICT');
      const next = validateConfig({ ...candidate, migration: current.migration, revision: expectedRevision + 1 });
      let environment: Awaited<ReturnType<typeof memoryEnvironment>> | undefined;
      for (const key of ['memory', 'rules'] as const) {
        const before = current[key], after = next[key];
        if (after.metadata && stableHash(after.metadata) !== stableHash(before.metadata ?? null)) throw Error('CONTEXT_PROVENANCE');
        if (after.text !== before.text) {
          if (privateContext(after.text)) throw Error('CONTEXT_PRIVATE: 请移除凭据、联系方式或设备标识后保存');
          environment ??= await memoryEnvironment(this.projectRoot, next);
          after.metadata = contextMetadata(after, environment, 'user', before.metadata);
        } else if (before.metadata) after.metadata = structuredClone(before.metadata);
      }
      return this.write(file, next, stored);
    });
  }
  /** Host-only reviewed operation; config.update cannot replace source provenance or rebind stale content. */
  async reviewContext(kind: ContextKind, expectedRevision: number, files: string[], expectedEnvironment?: string): Promise<ProjectAgentConfig> {
    if (!['memory', 'rules'].includes(kind) || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw Error('CONFIG_REVISION');
    await this.read();
    return this.locked(async file => {
      const stored = await this.readFile(file), current = stored ?? defaultConfig();
      if (current.revision !== expectedRevision) throw Error('CONFIG_CONFLICT');
      if (privateContext(current[kind].text)) throw Error('CONTEXT_PRIVATE');
      const environment = await memoryEnvironment(this.projectRoot, current, files, [], true);
      if (expectedEnvironment && stableHash(environment) !== expectedEnvironment) throw Error('MEMORY_STALE');
      const next = structuredClone(current);
      next.revision++;
      next[kind].metadata = contextMetadata(next[kind], environment, 'user', current[kind].metadata);
      // Re-read immediately before the atomic write; a review must not approve a changed file baseline.
      if (stableHash(await memoryEnvironment(this.projectRoot, current, files, [], true)) !== stableHash(environment))
        throw Error('MEMORY_STALE');
      return this.write(file, next, stored);
    });
  }
  private async write(file: string, next: ProjectAgentConfig, current: ProjectAgentConfig | null): Promise<ProjectAgentConfig> {
    const temp = path.join(path.dirname(file), `config-${randomUUID()}.tmp`);
    try {
      const output = await fs.open(temp, 'wx', 0o600);
      try { await output.writeFile(JSON.stringify(next, null, 2) + '\n'); await output.sync(); } finally { await output.close(); }
      if (JSON.stringify(await this.readFile(file)) !== JSON.stringify(current)) throw Error('CONFIG_CONFLICT');
      await fs.rename(temp, file);
      return next;
    } finally { await fs.rm(temp, { force: true }); }
  }
  private async locked<T>(action: (file: string) => Promise<T>): Promise<T> {
    const folder = await this.folder(true), file = path.join(folder, 'config.json'), lock = path.join(folder, 'config.lock');
    let handle: Awaited<ReturnType<typeof fs.open>>;
    try { handle = await fs.open(lock, 'wx', 0o600); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw Error('CONFIG_BUSY'); throw error; }
    try {
      await handle.writeFile(JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() }));
      return await action(file);
    } finally {
      await handle.close(); await fs.unlink(lock);
    }
  }
}
