import path from 'node:path';
import { contentHash, stableHash, CORE_VERSION, type SkillDescriptor } from '@ohmate/contracts';
import { managedDirectory, readBounded } from '../storage/files.js';

export type SkillScope = 'builtin' | 'project' | 'user';
export interface SkillSource {
  scope: SkillScope; enabled?: boolean; descriptors: SkillDescriptor[];
  read: (path: string) => Promise<string>;
}
export interface SkillEntry extends SkillDescriptor { key: string; scope: SkillScope }
const rank: Record<SkillScope, number> = { builtin: 0, project: 1, user: 2 };
export function skillPath(value: string): string[] {
  if (typeof value !== 'string' || value.length > 512 ||
    !value.split('/').every(part => /^[A-Za-z0-9_.-]+$/.test(part) && part !== '.' && part !== '..'))
    throw Error('SKILL_PATH');
  return value.split('/');
}
/** Called only with a host-selected, enabled source; model parameters cannot register directories. */
export function skillFileReader(root: string): SkillSource['read'] {
  return async relative => {
    const parts = skillPath(relative), name = parts.pop()!;
    const directory = await managedDirectory(root, parts);
    return new TextDecoder('utf-8', { fatal: true }).decode(await readBounded(path.join(directory, name), 32768));
  };
}
function validate(raw: SkillDescriptor): SkillDescriptor {
  const value = structuredClone(raw);
  if (!value || Object.keys(value).some(key => !['id', 'version', 'name', 'description', 'source', 'contentHash',
    'entry', 'references', 'requiredTools', 'compatibility'].includes(key)) ||
    !/^[a-z0-9][a-z0-9-]{1,63}$/.test(value.id) || !/^\d+\.\d+\.\d+$/.test(value.version) ||
    typeof value.name !== 'string' || !value.name || value.name.length > 100 ||
    typeof value.description !== 'string' || !value.description || value.description.length > 1000 ||
    typeof value.source !== 'string' || !value.source || value.source.length > 500 ||
    !/^[a-f0-9]{64}$/.test(value.contentHash) || !Array.isArray(value.references) || value.references.length > 32 ||
    !Array.isArray(value.requiredTools) || value.requiredTools.length > 32 ||
    value.requiredTools.some(tool => typeof tool !== 'string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(tool)))
    throw Error('SKILL_DESCRIPTOR');
  skillPath(value.entry);
  if (!value.compatibility || value.compatibility.runtime !== CORE_VERSION) throw Error('SKILL_VERSION');
  if (Object.keys(value.compatibility).some(key => !['runtime', 'minApi'].includes(key)) ||
    value.compatibility.minApi !== undefined && (!Number.isInteger(value.compatibility.minApi) || value.compatibility.minApi < 1))
    throw Error('SKILL_DESCRIPTOR');
  const paths = new Set([value.entry]);
  for (const reference of value.references) {
    if (!reference || Object.keys(reference).some(key => !['path', 'contentHash'].includes(key)) ||
      !/^[a-f0-9]{64}$/.test(reference.contentHash)) throw Error('SKILL_DESCRIPTOR');
    skillPath(reference.path);
    if (paths.has(reference.path)) throw Error('SKILL_REFERENCE');
    paths.add(reference.path);
  }
  return value;
}
/** Directory metadata is separate from text: no body is read or added to prompts by catalog/select. */
export class SkillLibrary {
  private readonly entries = new Map<string, { entry: SkillEntry; read: SkillSource['read'] }>();
  add(source: SkillSource): void {
    if (!Object.hasOwn(rank, source.scope)) throw Error('SKILL_SCOPE');
    if (source.scope !== 'builtin' && source.enabled !== true) return;
    if (!Array.isArray(source.descriptors) || this.entries.size + source.descriptors.length > 256) throw Error('SKILL_LIMIT');
    const pending = new Map<string, { entry: SkillEntry; read: SkillSource['read'] }>();
    for (const raw of source.descriptors) {
      const descriptor = validate(raw), key = `${descriptor.id}:${contentHash(descriptor.source).slice(0, 24)}`;
      if (this.entries.has(key) || pending.has(key)) throw Error('SKILL_DUPLICATE');
      pending.set(key, { entry: { ...descriptor, key, scope: source.scope }, read: source.read });
    }
    for (const [key, value] of pending) this.entries.set(key, value);
  }
  snapshot(): SkillLibrary {
    const copy = new SkillLibrary();
    for (const [key, { entry, read }] of this.entries) copy.entries.set(key, { entry: structuredClone(entry), read });
    return copy;
  }
  catalog(): SkillEntry[] {
    return structuredClone([...this.entries.values()].map(value => value.entry)
      .sort((a, b) => rank[a.scope] - rank[b.scope] || a.key.localeCompare(b.key)));
  }
  get identity(): string { return stableHash(this.catalog()); }
  select(keys: string[]): SkillEntry[] {
    if (!Array.isArray(keys) || keys.length > 8 || keys.some(key => typeof key !== 'string' || key.length > 128))
      throw Error('SKILL_SELECTION');
    const selected = new Map<string, SkillEntry>();
    for (const key of keys) {
      const direct = this.entries.get(key);
      const matches = direct ? [direct.entry] : this.catalog().filter(entry => entry.id === key);
      if (!matches.length) throw Error('SKILL_NOT_FOUND');
      if (matches.length !== 1) throw Error('SKILL_AMBIGUOUS: 请按来源选择');
      selected.set(matches[0].key, matches[0]);
    }
    return structuredClone([...selected.values()]);
  }
  suggest(query: string): SkillEntry[] {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return this.catalog().filter(entry => words.some(word =>
      `${entry.id} ${entry.name} ${entry.description}`.toLowerCase().includes(word))).slice(0, 8);
  }
  async read(key: string, reference?: string): Promise<{ key: string; path: string; contentHash: string; text: string }> {
    const source = this.entries.get(key);
    if (!source) throw Error('SKILL_NOT_FOUND');
    const entry = source.entry, file = reference ?? entry.entry;
    const hash = file === entry.entry ? entry.contentHash : entry.references.find(ref => ref.path === file)?.contentHash;
    if (!hash) throw Error('SKILL_REFERENCE');
    const text = await source.read(file);
    if (typeof text !== 'string' || Buffer.byteLength(text) > 32768) throw Error('SKILL_SIZE');
    if (contentHash(text) !== hash) throw Error('SKILL_STALE');
    return { key, path: file, contentHash: hash, text };
  }
  static async fromBundle(file: string): Promise<SkillLibrary> {
    const bundle = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readBounded(file, 1024 * 1024)));
    if (!bundle || bundle.schemaVersion !== 1 || !Array.isArray(bundle.skills) ||
      !bundle.files || typeof bundle.files !== 'object' || Array.isArray(bundle.files)) throw Error('SKILL_BUNDLE');
    const library = new SkillLibrary();
    library.add({ scope: 'builtin', descriptors: bundle.skills, read: async name => {
      if (!Object.hasOwn(bundle.files, name)) throw Error('SKILL_REFERENCE');
      return bundle.files[name];
    } });
    return library;
  }
}
