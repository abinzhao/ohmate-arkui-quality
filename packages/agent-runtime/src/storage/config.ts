import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { stableHash, type ProviderConfig } from '@quallens/contracts';
import { validateProvider } from '../providers/index.js';
import { legacyXmlOptions } from './legacy-xml.js';
import { validateContextMetadata, contextMetadata, contextReasons, privateContext, type ContextSetting, type ContextKind } from '../memory/metadata.js';
import { memoryEnvironment } from '../memory/environment.js';
import { DEFAULT_GLOBAL_RULES, LEGACY_DEFAULT_GLOBAL_RULES, PREVIOUS_DEFAULT_GLOBAL_RULES } from '../memory/default-rules.js';
export type { ContextSetting } from '../memory/metadata.js';

export interface ModelEntry { id: string; name: string; provider: ProviderConfig }
export type RulesLength = 'full' | 'compact';
/** 规则条目是独立可编辑单元；启用与停用只影响注入，不改写原文。 */
export interface RuleEntry { id: string; title: string; text: string; enabled: boolean; builtin?: boolean }
export interface RuleGroup { entries: RuleEntry[]; metadata?: import('../memory/metadata.js').ContextMetadata }
export interface MemorySettings { autoExtract: boolean; budget: 'standard' | 'compact' | 'minimal'; globalMemory: boolean; migrationNotice: boolean }
/** 已下线能力的旧配置只保留原值供回退核验，不参与校验、注入或任何执行路径。 */
export type RetiredFields = Partial<Record<'enabledSkills' | 'enabledMcpServers' | 'enabledExtensions', unknown>>;
export const RETIRED_FIELDS = ['enabledSkills', 'enabledMcpServers', 'enabledExtensions'] as const;
export interface ProjectAgentConfig {
  schemaVersion: 2; revision: number; models: ModelEntry[]; activeModelId: string;
  memory: ContextSetting; memoryConfig: MemorySettings; globalRules: RuleGroup; rules: RuleGroup; tools: { nodePath: string; cliPath: string };
  rulesLength: RulesLength;
  selection: { automatic: boolean; product: string; buildMode: 'debug' | 'release'; debugKitRequest: 'auto' | 'on' | 'off' };
  migration?: { source: 'idea/quallens.xml'; contentHash: string };
  retiredFields?: RetiredFields;
}
/** 合并启用条目；停用条目保留原文但不进入模型上下文。 */
export function composeRulesText(group: RuleGroup): string {
  return group.entries.filter(entry => entry.enabled && entry.text).map(entry => entry.text).join('\n\n');
}
function validateChangedRules(previous: RuleGroup, next: RuleGroup) {
  const old = new Map(previous.entries.map(entry => [entry.id, entry]));
  for (const entry of next.entries) {
    const before = old.get(entry.id);
    if ((entry.title !== before?.title && privateContext(entry.title)) ||
        (entry.text !== before?.text && privateContext(entry.text)))
      throw Error('CONTEXT_PRIVATE: 请移除凭据、联系方式或设备标识后保存');
  }
}
export function defaultGlobalEntry(): RuleEntry {
  return { id: 'global-default', title: 'HarmonyOS 默认规则', text: DEFAULT_GLOBAL_RULES, enabled: true, builtin: true };
}
export function defaultConfig(): ProjectAgentConfig {
  return { schemaVersion: 2, revision: 0, models: [], activeModelId: '', memory: { text: '', enabled: true },
    memoryConfig: { autoExtract: true, budget: 'standard', globalMemory: true, migrationNotice: false },
    globalRules: { entries: [defaultGlobalEntry()] }, rules: { entries: [] },
    tools: { nodePath: '', cliPath: '' }, rulesLength: 'full',
    selection: { automatic: true, product: '', buildMode: 'debug', debugKitRequest: 'auto' } };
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
function memorySettings(value: unknown): MemorySettings {
  if (value === undefined) return { autoExtract: true, budget: 'standard', globalMemory: true, migrationNotice: false };
  const v = exact(value, ['autoExtract', 'budget', 'globalMemory', 'migrationNotice']);
  if (typeof v.autoExtract !== 'boolean' || typeof v.globalMemory !== 'boolean' ||
    typeof v.migrationNotice !== 'boolean' || !['standard', 'compact', 'minimal'].includes(String(v.budget)))
    throw Error('CONFIG_MEMORY');
  return { autoExtract: v.autoExtract, budget: v.budget as MemorySettings['budget'],
    globalMemory: v.globalMemory, migrationNotice: v.migrationNotice };
}
function ruleEntry(value: unknown): RuleEntry {
  const v = exact(value, ['id', 'title', 'text', 'enabled', 'builtin']);
  const id = identifier(v.id), title = text(v.title, 100, false), body = text(v.text, 16384);
  if (/[\x00-\x1f\x7f]/.test(title) || typeof v.enabled !== 'boolean' || (v.builtin !== undefined && typeof v.builtin !== 'boolean'))
    throw Error('CONFIG_RULE');
  return { id, title, text: body, enabled: v.enabled, ...(v.builtin === true ? { builtin: true } : {}) };
}
/** 规则组最多 64 条、单条 16KiB、原文合计 64KiB；注入时再按 16KiB 预算裁剪。 */
function ruleGroup(value: unknown): RuleGroup {
  const v = exact(value, ['entries', 'metadata']);
  if (!Array.isArray(v.entries) || v.entries.length > 64) throw Error('CONFIG_RULES');
  const entries = v.entries.map(ruleEntry);
  if (new Set(entries.map(entry => entry.id)).size !== entries.length) throw Error('CONFIG_DUPLICATE');
  if (entries.reduce((total, entry) => total + Buffer.byteLength(entry.text), 0) > 65536) throw Error('CONFIG_RULES');
  return { entries, ...(v.metadata !== undefined ? { metadata: validateContextMetadata(v.metadata) } : {}) };
}
function absolute(value: unknown): string {
  const v = text(value, 4096);
  if (v && (!path.isAbsolute(v) || /[\r\n]/.test(v))) throw Error('CONFIG_PATH');
  return v;
}
/** 旧能力开关只按原值保留；键名白名单与 64KiB 上限避免它成为任意数据通道。 */
function retired(value: unknown): RetiredFields | undefined {
  const v = object(value), result: Record<string, unknown> = {};
  if (Object.keys(v).some(key => !(RETIRED_FIELDS as readonly string[]).includes(key))) throw Error('CONFIG_RETIRED');
  for (const key of RETIRED_FIELDS) if (Object.prototype.hasOwnProperty.call(v, key)) result[key] = v[key];
  if (!Object.keys(result).length) return undefined;
  if (Buffer.byteLength(JSON.stringify(result)) > 65536) throw Error('CONFIG_RETIRED');
  return result as RetiredFields;
}
/** schemaVersion 1 只有单个规则文本框；升级时把原文放进一条工程规则，保留元数据与全局开关。 */
function upgradeV1(raw: Record<string, unknown>): Record<string, unknown> {
  const oldRules = object(raw.rules ?? { text: '', enabled: false });
  const enabled = raw.globalRulesEnabled === undefined ? true : raw.globalRulesEnabled === true;
  const body = typeof oldRules.text === 'string' ? oldRules.text : '';
  const { globalRulesEnabled: _legacySwitch, ...rest } = raw;
  return { ...rest, schemaVersion: 2,
    globalRules: { entries: [{ ...defaultGlobalEntry(), enabled }] },
    rules: { entries: body ? [{ id: 'project-rules', title: '工程规则', text: body, enabled: oldRules.enabled === true }] : [],
      ...(oldRules.metadata !== undefined ? { metadata: oldRules.metadata } : {}) } };
}
export function validateModels(value: unknown): ModelEntry[] {
  if (!Array.isArray(value) || value.length > 16) throw Error('CONFIG_MODELS');
  const models = value.map(value => {
    const m = exact(value, ['id', 'name', 'provider']), id = identifier(m.id), name = text(m.name, 400, false);
    if (id === 'trae-cli' || name.length > 100 || /[\x00-\x1f\x7f]/.test(name)) throw Error('CONFIG_MODEL');
    return { id, name, provider: validateProvider(m.provider) };
  });
  if (new Set(models.map(m => m.id)).size !== models.length) throw Error('CONFIG_DUPLICATE');
  return models;
}
export function validateConfig(value: unknown): ProjectAgentConfig {
  const raw = object(value), source = raw.schemaVersion === 1 ? upgradeV1(raw) : raw;
  // 已下线能力的旧字段不再静默丢弃：原值迁移到 retiredFields 供回退核验，但不参与校验、注入或执行。
  const carried: Record<string, unknown> = {};
  for (const key of RETIRED_FIELDS) if (Object.prototype.hasOwnProperty.call(source, key)) carried[key] = source[key];
  const { enabledSkills: _skills, enabledMcpServers: _mcp, enabledExtensions: _extensions, ...current } = source;
  const v = exact(current, ['schemaVersion', 'revision', 'models', 'activeModelId', 'memory', 'memoryConfig', 'globalRules', 'rules', 'tools',
    'selection', 'rulesLength', 'migration', 'retiredFields']);
  if (v.schemaVersion !== 2 || !Number.isSafeInteger(v.revision) || (v.revision as number) < 0) throw Error('CONFIG_VERSION');
  const rulesLength = v.rulesLength === undefined ? 'full' : v.rulesLength;
  if (!['full', 'compact'].includes(String(rulesLength))) throw Error('CONFIG_RULES');
  const models = validateModels(v.models);
  const activeModelId = text(v.activeModelId, 128);
  if (activeModelId && !models.some(m => m.id === activeModelId)) throw Error('CONFIG_ACTIVE_MODEL');
  const tools = exact(v.tools, ['nodePath', 'cliPath']), selection = exact(v.selection, ['automatic', 'product', 'buildMode', 'debugKitRequest']);
  if (typeof selection.automatic !== 'boolean' || !['debug', 'release'].includes(String(selection.buildMode)) ||
    !['auto', 'on', 'off'].includes(String(selection.debugKitRequest))) throw Error('CONFIG_SELECTION');
  const result: ProjectAgentConfig = { schemaVersion: 2, revision: v.revision as number, models, activeModelId,
    memory: context(v.memory), memoryConfig: memorySettings(v.memoryConfig),
    globalRules: ruleGroup(v.globalRules), rules: ruleGroup(v.rules),
    tools: { nodePath: absolute(tools.nodePath), cliPath: absolute(tools.cliPath) },
    rulesLength: rulesLength as RulesLength,
    selection: { automatic: selection.automatic, product: text(selection.product, 200),
      buildMode: selection.buildMode as 'debug' | 'release', debugKitRequest: selection.debugKitRequest as 'auto' | 'on' | 'off' } };
  // 顶层旧字段（迁移前的写法）优先于已迁移的 retiredFields，避免旧版本回退后再次写入被覆盖丢失。
  const storedRetired = v.retiredFields === undefined ? undefined : retired(v.retiredFields);
  const carriedRetired = Object.keys(carried).length ? retired(carried) : undefined;
  const mergedRetired = storedRetired || carriedRetired
    ? { ...(storedRetired ?? {}), ...(carriedRetired ?? {}) } : undefined;
  if (mergedRetired) result.retiredFields = mergedRetired;
  if (v.migration !== undefined) {
    const migration = exact(v.migration, ['source', 'contentHash']);
    if (migration.source !== 'idea/quallens.xml' || !/^[a-f0-9]{64}$/.test(String(migration.contentHash))) throw Error('CONFIG_MIGRATION');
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
  if (v.memoryEnabled === false) result.memoryConfig.migrationNotice = true;
  // 新版本 Options 序列化为 RuleOptions 列表；旧文件只有一段 rules 正文。
  // 空列表通常表示旧版本尚未配置全局规则；保留产品内置默认规则。
  if (Array.isArray(v.globalRules) && v.globalRules.length) result.globalRules = { entries: v.globalRules as RuleEntry[] };
  if (Array.isArray(v.rules)) result.rules = { entries: v.rules as RuleEntry[] };
  else {
    const projectText = v.rules === undefined ? '' : v.rules as string;
    result.rules = { entries: projectText ? [{ id: 'project-rules', title: '工程规则', text: projectText, enabled: v.rulesEnabled === true }] : [] };
  }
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
    return directory(await directory(root, '.quallens', create), 'agent', create);
  }
  /** 对照只读取快照，不迁移配置或改动用户当前模型。 */
  async readSnapshot(): Promise<ProjectAgentConfig> {
    return (await this.existing())?.config ?? await this.legacy() ?? defaultConfig();
  }
  async read(): Promise<ProjectAgentConfig> {
    const existing = await this.existing();
    if (existing) {
      if (!this.needsUpgrade(existing.config, existing.raw)) return existing.config;
      return this.locked(async file => {
        const current = await this.readFile(file);
        if (!current) throw Error('CONFIG_CONFLICT');
        if (!this.needsUpgrade(current.config, current.raw)) return current.config;
        return this.write(file, await this.migrateContext({ ...current.config, revision: current.config.revision + 1 }), current.config);
      });
    }
    const legacy = await this.legacy();
    if (!legacy) return defaultConfig();
    return this.locked(async file => {
      const current = await this.readFile(file);
      if (current) return current.config;
      if ((await this.legacy())?.migration?.contentHash !== legacy.migration!.contentHash) throw Error('CONFIG_CONFLICT');
      return this.write(file, await this.migrateContext({ ...legacy, revision: 1 }), null);
    });
  }
  private needsUpgrade(config: ProjectAgentConfig, raw: unknown): boolean {
    const source = object(raw);
    if (source.schemaVersion !== 2) return true;
    // 顶层旧能力字段需要一次性重写为 retiredFields，避免每次读取都重复迁移。
    if (RETIRED_FIELDS.some(key => Object.prototype.hasOwnProperty.call(source, key))) return true;
    if (config.memory.text && !config.memory.metadata) return true;
    if (source.memoryConfig === undefined) return true;
    if (config.globalRules.entries.some(entry => entry.builtin && entry.id === 'global-default' &&
      [LEGACY_DEFAULT_GLOBAL_RULES, PREVIOUS_DEFAULT_GLOBAL_RULES].includes(entry.text))) return true;
    return Boolean(composeRulesText(config.rules) && !config.rules.metadata);
  }
  private async migrateContext(config: ProjectAgentConfig): Promise<ProjectAgentConfig> {
    if (config.memory.enabled === false && !config.memoryConfig.migrationNotice)
      config.memoryConfig = { ...config.memoryConfig, migrationNotice: true };
    config.globalRules = { ...config.globalRules, entries: config.globalRules.entries.map(entry =>
      entry.builtin && entry.id === 'global-default' && [LEGACY_DEFAULT_GLOBAL_RULES, PREVIOUS_DEFAULT_GLOBAL_RULES].includes(entry.text)
        ? { ...entry, text: DEFAULT_GLOBAL_RULES } : entry) };
    const environment = await memoryEnvironment(this.projectRoot, config);
    if (config.memory.text && !config.memory.metadata)
      config.memory = { ...config.memory, metadata: contextMetadata(config.memory, environment, 'legacy-user') };
    const rules = composeRulesText(config.rules);
    if (rules && !config.rules.metadata)
      config.rules = { ...config.rules, metadata: contextMetadata({ text: rules, enabled: true }, environment, 'legacy-user') };
    return config;
  }
  private async existing(): Promise<{ config: ProjectAgentConfig; raw: unknown } | null> {
    try { return await this.readFile(path.join(await this.folder(), 'config.json')); }
    catch (error) { if (isMissing(error)) return null; throw error; }
  }
  private async legacy(): Promise<ProjectAgentConfig | null> {
    let handle: Awaited<ReturnType<typeof fs.open>>;
    try {
      const folder = await directory(await fs.realpath(this.projectRoot), '.idea', false);
      const file = path.join(folder, 'quallens.xml'), stat = await fs.lstat(file);
      if (stat.isSymbolicLink()) throw Error('CONFIG_SYMLINK');
      if (!stat.isFile() || stat.size > 256 * 1024) throw Error('CONFIG_XML_SIZE');
      handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    } catch (error) { if (isMissing(error)) return null; throw error; }
    try {
      const bytes = await handle.readFile();
      if (bytes.length > 256 * 1024) throw Error('CONFIG_XML_SIZE');
      const legacy = migrateLegacyOptions(legacyXmlOptions(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
      return { ...legacy, migration: { source: 'idea/quallens.xml', contentHash: createHash('sha256').update(bytes).digest('hex') } };
    } catch { throw Error('CONFIG_XML: 旧配置无法迁移，原 XML 已保留'); }
    finally { await handle.close(); }
  }
  private async readFile(file: string): Promise<{ config: ProjectAgentConfig; raw: unknown } | null> {
    let handle: Awaited<ReturnType<typeof fs.open>>;
    try {
      const stat = await fs.lstat(file);
      if (stat.isSymbolicLink()) throw Error('CONFIG_SYMLINK');
      handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    } catch (error) { if (isMissing(error)) return null; throw error; }
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > 256 * 1024) throw Error('CONFIG_SIZE');
      const raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await handle.readFile()));
      return { config: validateConfig(raw), raw };
    } catch { throw Error('CONFIG_CORRUPT: 配置未通过完整性校验，原文件已保留'); }
    finally { await handle.close(); }
  }
  /** 乐观 revision + 独占锁；失败仅清理本次临时文件，绝不覆盖较新配置。 */
  async update(expectedRevision: number, value: unknown, beforeCommit?: () => Promise<void>): Promise<ProjectAgentConfig> {
    const candidate = validateConfig(value);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw Error('CONFIG_REVISION');
    await this.read();
    return this.locked(async file => {
      const stored = await this.readFile(file), current = stored?.config ?? defaultConfig();
      if (current.revision !== expectedRevision) throw Error('CONFIG_CONFLICT');
      const next = validateConfig({ ...candidate, migration: current.migration,
        retiredFields: candidate.retiredFields ?? current.retiredFields, revision: expectedRevision + 1 });
      let environment: Awaited<ReturnType<typeof memoryEnvironment>> | undefined;
      const beforeRules = composeRulesText(current.rules), afterRules = composeRulesText(next.rules);
      if (next.memory.metadata && stableHash(next.memory.metadata) !== stableHash(current.memory.metadata ?? null)) throw Error('CONTEXT_PROVENANCE');
      if (next.rules.metadata && stableHash(next.rules.metadata) !== stableHash(current.rules.metadata ?? null)) throw Error('CONTEXT_PROVENANCE');
      validateChangedRules(current.rules, next.rules);
      validateChangedRules(current.globalRules, next.globalRules);
      if (next.memory.text !== current.memory.text) {
        if (privateContext(next.memory.text)) throw Error('CONTEXT_PRIVATE: 请移除凭据、联系方式或设备标识后保存');
        environment ??= await memoryEnvironment(this.projectRoot, next);
        next.memory.metadata = contextMetadata(next.memory, environment, 'user', current.memory.metadata);
      } else if (current.memory.metadata) next.memory.metadata = structuredClone(current.memory.metadata);
      if (afterRules !== beforeRules) {
        if (privateContext(afterRules)) throw Error('CONTEXT_PRIVATE: 请移除凭据、联系方式或设备标识后保存');
        environment ??= await memoryEnvironment(this.projectRoot, next);
        const previous = current.rules.metadata;
        const metadata = contextMetadata({ text: afterRules, enabled: true }, environment, 'user', previous);
        // 编辑和排序不替代显式复核；绑定来源仍保留上次确认的哈希。
        if (previous) {
          const prior = await memoryEnvironment(this.projectRoot, current, Object.keys(previous.sourceHashes));
          metadata.sourceHashes = previous.sourceHashes;
          if (contextReasons({ text: beforeRules, enabled: true, metadata: previous }, prior).length)
            metadata.status = 'needs-review';
        }
        next.rules.metadata = metadata;
      } else if (current.rules.metadata) next.rules.metadata = structuredClone(current.rules.metadata);
      else delete next.rules.metadata;
      const beforeGlobal = composeRulesText(current.globalRules), afterGlobal = composeRulesText(next.globalRules);
      if (afterGlobal !== beforeGlobal && privateContext(afterGlobal))
        throw Error('CONTEXT_PRIVATE: 请移除凭据、联系方式或设备标识后保存');
      await beforeCommit?.();
      return this.write(file, next, stored?.config ?? null);
    });
  }
  /** Host-only reviewed operation; config.update cannot replace source provenance or rebind stale content. */
  async reviewContext(kind: ContextKind, expectedRevision: number, files: string[], expectedEnvironment?: string,
    beforeCommit?: () => Promise<void>): Promise<ProjectAgentConfig> {
    if (!['memory', 'rules'].includes(kind) || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw Error('CONFIG_REVISION');
    await this.read();
    return this.locked(async file => {
      const stored = await this.readFile(file), current = stored?.config ?? defaultConfig();
      if (current.revision !== expectedRevision) throw Error('CONFIG_CONFLICT');
      const text = kind === 'memory' ? current.memory.text : composeRulesText(current.rules);
      if (privateContext(text)) throw Error('CONTEXT_PRIVATE');
      const environment = await memoryEnvironment(this.projectRoot, current, files, [], true);
      if (expectedEnvironment && stableHash(environment) !== expectedEnvironment) throw Error('MEMORY_STALE');
      const next = structuredClone(current);
      next.revision++;
      if (kind === 'memory') next.memory.metadata = contextMetadata(next.memory, environment, 'user', current.memory.metadata);
      else next.rules.metadata = contextMetadata({ text, enabled: true }, environment, 'user', current.rules.metadata);
      // Re-read immediately before the atomic write; a review must not approve a changed file baseline.
      if (stableHash(await memoryEnvironment(this.projectRoot, current, files, [], true)) !== stableHash(environment))
        throw Error('MEMORY_STALE');
      await beforeCommit?.();
      return this.write(file, next, stored?.config ?? null);
    });
  }
  private async write(file: string, next: ProjectAgentConfig, current: ProjectAgentConfig | null): Promise<ProjectAgentConfig> {
    const temp = path.join(path.dirname(file), `config-${randomUUID()}.tmp`);
    try {
      const output = await fs.open(temp, 'wx', 0o600);
      try { await output.writeFile(JSON.stringify(next, null, 2) + '\n'); await output.sync(); } finally { await output.close(); }
      if (JSON.stringify((await this.readFile(file))?.config ?? null) !== JSON.stringify(current)) throw Error('CONFIG_CONFLICT');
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
