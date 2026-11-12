import path from 'node:path';
import { stableHash } from '@quallens/contracts';
import { SKILL_CATALOG } from '@quallens/core';
import { atomicText, isMissing, managedDirectory, readBounded } from '../storage/files.js';
import { ResourceLocks } from '../storage/locks.js';

export type SkillMode = 'auto' | 'manual' | 'off';
export interface SkillState { schemaVersion: 1; revision: number; mode: SkillMode; enabled: string[]; disabled: string[] }
const DEFAULT: SkillState = { schemaVersion: 1, revision: 0, mode: 'auto', enabled: [], disabled: [] };
const IDS = new Set(SKILL_CATALOG.map(skill => skill.id));
const directory = ['.quallens', 'agent'];
const file = 'skills.json';

export function defaultSkillState(): SkillState { return { ...DEFAULT, enabled: [], disabled: [] }; }

/** 只允许目录内的技能 ID；停用/启用不会改变技能正文或工具权限。 */
export function validateSkillState(value: unknown): SkillState {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('SKILL_STATE');
  const raw = { ...(value as Record<string, unknown>) };
  if (raw.disabled === undefined) raw.disabled = [];
  if (Object.keys(raw).some(key => !['schemaVersion', 'revision', 'mode', 'enabled', 'disabled'].includes(key)) ||
    raw.schemaVersion !== 1 || !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 0 ||
    !['auto', 'manual', 'off'].includes(String(raw.mode)) || !Array.isArray(raw.enabled) || !Array.isArray(raw.disabled) ||
    raw.enabled.length > 64 || raw.disabled.length > 64 ||
    [...raw.enabled, ...raw.disabled].some(id => typeof id !== 'string' || !IDS.has(id)) ||
    new Set(raw.enabled).size !== raw.enabled.length || new Set(raw.disabled).size !== raw.disabled.length) throw Error('SKILL_STATE');
  return { schemaVersion: 1, revision: raw.revision as number, mode: raw.mode as SkillMode,
    enabled: [...new Set(raw.enabled as string[])].sort(), disabled: [...new Set(raw.disabled as string[])].sort() };
}

export class SkillStore {
  constructor(readonly projectRoot: string) {}
  private async folder(create = false): Promise<string> {
    return managedDirectory(this.projectRoot, directory, create);
  }
  async read(): Promise<SkillState> {
    try {
      const folder = await this.folder();
      const raw = await readBounded(path.join(folder, file), 64 * 1024);
      return validateSkillState(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)));
    } catch (error) {
      if (isMissing(error)) return defaultSkillState();
      throw error;
    }
  }
  /** 乐观 revision + 独占锁；只在正文变化时递增 revision。 */
  async update(expectedRevision: number, value: unknown): Promise<SkillState> {
    const candidate = validateSkillState(value);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw Error('SKILL_REVISION');
    const locks = new ResourceLocks(this.projectRoot), lease = await locks.acquire(['skill-state']);
    try {
      const current = await this.read();
      if (current.revision !== expectedRevision) throw Error('SKILL_CONFLICT');
      const next = validateSkillState({ ...candidate, revision: expectedRevision + 1 });
      const folder = await this.folder(true);
      await atomicText(path.join(folder, file), JSON.stringify(next, null, 2) + '\n');
      return next;
    } finally { await lease.release(); }
  }
  /** Host-only 摘要；不读取或回显技能正文。 */
  async snapshot(): Promise<{ state: SkillState; identity: string }> {
    const state = await this.read();
    return { state, identity: stableHash(state) };
  }
}
