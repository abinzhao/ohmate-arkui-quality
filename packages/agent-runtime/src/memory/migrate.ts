import type { ProjectAgentConfig } from '../storage/config.js';
import { globalExtendedStore, memoryEntryId, projectStore } from './store.js';
import type { MemoryEntry } from './types.js';

function legacyEntries(text: string, scope: 'global' | 'project', layer: MemoryEntry['layer']): MemoryEntry[] {
  const now = new Date().toISOString();
  return text.split(/\n{2,}/).map(part => part.trim()).filter(Boolean).flatMap(part => {
    const chunks = part.length > 1800 ? part.match(/[\s\S]{1,1800}/g) ?? [] : [part];
    return chunks.map(chunk => ({ id: memoryEntryId(scope, 'convention', chunk), scope, layer, kind: 'convention' as const,
      text: chunk, tags: ['legacy'], confidence: 1, status: 'active' as const, origin: 'legacy' as const,
      createdAt: now, updatedAt: now }));
  }).slice(0, scope === 'global' ? 100 : 200);
}

/** One-time migration from config.memory.text; never deletes the legacy value. */
export async function migrateProjectMemory(root: string, config: ProjectAgentConfig): Promise<{ migrated: boolean; entries: number }> {
  const store = projectStore(root), current = await store.read();
  if (current.exists && current.entries.length) return { migrated: false, entries: current.entries.length };
  const entries = legacyEntries(config.memory.text, 'project', 'project-knowledge');
  if (!entries.length) return { migrated: false, entries: 0 };
  await store.write(entries, 0);
  return { migrated: true, entries: entries.length };
}

/** Migrate user-authored global rules into the extended global memory once. */
export async function migrateGlobalRules(config: ProjectAgentConfig, home: string): Promise<{ migrated: boolean; entries: number }> {
  const store = globalExtendedStore(home), current = await store.read();
  if (current.exists && current.entries.length) return { migrated: false, entries: current.entries.length };
  const text = config.globalRules.entries.filter(entry => entry.enabled && entry.text && !entry.builtin)
    .map(entry => entry.text.trim()).filter(Boolean).join('\n\n');
  if (!text) return { migrated: false, entries: 0 };
  const entries = legacyEntries(text, 'global', 'personal-style');
  if (!entries.length) return { migrated: false, entries: 0 };
  await store.write(entries, 0);
  return { migrated: true, entries: entries.length };
}
