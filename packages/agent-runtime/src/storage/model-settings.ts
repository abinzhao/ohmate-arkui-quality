import fs from 'node:fs/promises';
import path from 'node:path';
import { homeDirectory } from '../memory/store.js';
import type { ProviderConfig } from '@quallens/contracts';
import { providerKeyGroup } from '../providers/endpoints.js';
import { ConfigStore, validateModels, type ModelEntry } from './config.js';
import { validateProvider } from '../providers/index.js';
import { atomicText, isMissing, managedDirectory, readBounded } from './files.js';
import { ResourceLocks } from './locks.js';

interface ModelDocument {
  schemaVersion: 1; revision: number; models: ModelEntry[]; defaultModelId: string; keys: Record<string, string>;
}
export interface ModelSettings {
  revision: number; models: (ModelEntry & { hasKey: boolean })[]; defaultModelId: string;
}
export function validateModelKey(key: unknown): string {
  if (typeof key !== 'string' || !/^[!-~]{1,4096}$/.test(key)) throw Error('MODEL_CREDENTIAL: API Key 格式无效');
  return key;
}
function modelsWithoutReferences(value: unknown): ModelEntry[] {
  return validateModels(value).map(({ provider: { credential: _legacy, capabilities, ...provider }, ...item }) => ({
    ...item, provider: { ...provider, ...(capabilities && Object.keys(capabilities).length ? { capabilities } : {}) }
  }));
}
function defaultId(value: unknown, models: ModelEntry[]): string {
  if (typeof value !== 'string' || (value && !models.some(model => model.id === value))) throw Error('MODEL_SETTINGS_DEFAULT');
  return value;
}
function view(document: ModelDocument): ModelSettings {
  return { revision: document.revision, defaultModelId: document.defaultModelId,
    models: document.models.map(item => ({ ...item, hasKey: Boolean(document.keys[providerKeyGroup(item.provider)]) })) };
}
function settingsHome(): string {
  const local = process.env.LOCALAPPDATA;
  if (process.platform === 'win32' && !process.env.QUALLENS_HOME && local && path.isAbsolute(local)) return local;
  return homeDirectory();
}
async function privatePath(file: string, type: 'directory' | 'file'): Promise<void> {
  const stat = await fs.lstat(file);
  if (stat.isSymbolicLink() || (type === 'file' ? !stat.isFile() || stat.nlink !== 1 : !stat.isDirectory()))
    throw Error('MODEL_SETTINGS_PATH');
  if (process.platform !== 'win32' && ((stat.mode & 0o777) !== (type === 'file' ? 0o600 : 0o700) ||
    stat.uid !== process.getuid?.())) throw Error('MODEL_SETTINGS_PERMISSIONS');
}
function storageError(error: unknown): Error {
  if (error instanceof Error && /^MODEL_SETTINGS_[A-Z_]+$/.test(error.message)) return error;
  return Error('MODEL_SETTINGS_READ: 无法读取本机模型设置，请检查文件格式和访问权限');
}
export class ModelSettingsStore {
  constructor(private readonly home = settingsHome()) {}
  private async folder(create = false): Promise<string> {
    const root = await fs.lstat(this.home);
    if (!root.isDirectory() || root.isSymbolicLink()) throw Error('MODEL_SETTINGS_PATH');
    const folder = await managedDirectory(this.home, ['.quallens', 'models'], create);
    await privatePath(folder, 'directory');
    return folder;
  }
  private async readDocument(): Promise<ModelDocument> {
    try {
      const file = path.join(await this.folder(), 'config.json');
      await privatePath(file, 'file');
      const raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readBounded(file, 384 * 1024))) as ModelDocument;
      if (!raw || raw.schemaVersion !== 1 || !Number.isSafeInteger(raw.revision) || raw.revision < 0 ||
        !raw.keys || typeof raw.keys !== 'object' || Array.isArray(raw.keys)) throw Error('MODEL_SETTINGS_FORMAT');
      const models = modelsWithoutReferences(raw.models);
      const groups = new Set(models.map(model => providerKeyGroup(model.provider)));
      const keys: Record<string, string> = {};
      for (const [group, key] of Object.entries(raw.keys)) {
        if (!groups.has(group)) throw Error('MODEL_SETTINGS_FORMAT');
        keys[group] = validateModelKey(key);
      }
      return { schemaVersion: 1, revision: raw.revision, models, defaultModelId: defaultId(raw.defaultModelId, models), keys };
    } catch (error) {
      if (isMissing(error)) return { schemaVersion: 1, revision: 0, models: [], defaultModelId: '', keys: {} };
      throw storageError(error);
    }
  }
  async read(): Promise<ModelSettings> { return view(await this.readDocument()); }
  async credential(provider: ProviderConfig, expectedRevision?: number): Promise<string | undefined> {
    const doc = await this.readDocument();
    if (expectedRevision !== undefined && doc.revision !== expectedRevision) throw Error('MODEL_SETTINGS_CHANGED');
    return doc.keys[providerKeyGroup(provider)];
  }
  async reveal(id: unknown, expectedRevision?: unknown, editedProvider?: unknown): Promise<string | undefined> {
    const doc = await this.readDocument();
    if (expectedRevision !== undefined && expectedRevision !== doc.revision) throw Error('MODEL_SETTINGS_CONFLICT');
    const item = doc.models.find(item => item.id === id);
    if (!item) throw Error('MODEL_SETTINGS_MODEL');
    const group = providerKeyGroup(item.provider);
    if (editedProvider !== undefined && providerKeyGroup(validateProvider(editedProvider)) !== group) return undefined;
    return doc.keys[group];
  }
  async update(projectRoot: string, revision: unknown, models: unknown, selected: unknown, change?: unknown): Promise<ModelSettings> {
    const next = modelsWithoutReferences(models);
    const defaultModelId = defaultId(selected, next);
    let group: string | undefined, value: string | undefined;
    if (change !== undefined) {
      if (!change || typeof change !== 'object' || Array.isArray(change)) throw Error('MODEL_SETTINGS_KEY');
      const input = change as Record<string, unknown>;
      const model = next.find(item => item.id === input.modelId);
      if (!model || !['replace', 'clear'].includes(String(input.action)) ||
        Object.keys(input).some(key => !['modelId', 'action', 'apiKey'].includes(key)) ||
        (input.action === 'clear' && Object.hasOwn(input, 'apiKey'))) throw Error('MODEL_SETTINGS_KEY');
      group = providerKeyGroup(model.provider);
      if (input.action === 'replace') value = validateModelKey(input.apiKey);
    }
    const project = await fs.realpath(projectRoot), home = await fs.realpath(this.home);
    const relative = path.relative(project, path.join(home, '.quallens', 'models'));
    if (!relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`)))
      throw Error('MODEL_SETTINGS_PATH');
    let folder: string;
    try { folder = await this.folder(true); }
    catch (error) { throw storageError(error); }
    const lease = await new ResourceLocks(this.home).acquireTransaction('model-settings');
    try {
      const previous = await this.readDocument();
      if (revision !== previous.revision || previous.revision === Number.MAX_SAFE_INTEGER) throw Error('MODEL_SETTINGS_CONFLICT');
      const groups = new Set(next.map(model => providerKeyGroup(model.provider)));
      const keys = Object.fromEntries(Object.entries(previous.keys).filter(([id]) => groups.has(id)));
      if (group && value) keys[group] = value;
      else if (group) delete keys[group];
      const document: ModelDocument = { schemaVersion: 1, revision: previous.revision + 1, models: next, defaultModelId, keys };
      try { await atomicText(path.join(folder, 'config.json'), JSON.stringify(document) + '\n', process.platform !== 'win32'); }
      catch { throw Error('MODEL_SETTINGS_WRITE: 无法保存本机模型设置'); }
      return view(document);
    } finally { await lease.release(); }
  }
}

/** 预览旧工程模型，仅保留公开参数；不写工程，也不读取旧加密库。 */
export async function previewLegacyModels(root: string) {
  const legacy = await new ConfigStore(root).readSnapshot();
  const settings = await new ModelSettingsStore().read();
  const models = modelsWithoutReferences(legacy.models);
  const identity = (model: ModelEntry) => `${providerKeyGroup(model.provider)}:${model.provider.model}`;
  const known = new Set(settings.models.map(identity)), ids = new Set(settings.models.map(model => model.id));
  const available: ModelEntry[] = [], duplicates: ModelEntry[] = [];
  for (const model of models) {
    const key = identity(model);
    if (known.has(key)) { duplicates.push(model); continue; }
    known.add(key);
    let id = model.id, suffix = 1;
    while (ids.has(id)) id = `${model.id.slice(0, 118)}-import-${suffix++}`;
    ids.add(id); available.push({ ...model, id });
  }
  return { revision: settings.revision, available, duplicates, previousDefaultModelId: legacy.activeModelId };
}
