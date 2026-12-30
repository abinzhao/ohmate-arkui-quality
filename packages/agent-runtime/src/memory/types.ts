/** Shared, bounded memory records for global personal style and project knowledge. */
export const MEMORY_SCHEMA_VERSION = 1;
export type MemoryScope = 'global' | 'project';
export type MemoryLayer = 'personal-style' | 'team-law' | 'project-knowledge';
export type MemoryKind = 'preference' | 'convention' | 'environment' | 'decision' | 'lesson' | 'open-question';
export type MemoryStatus = 'active' | 'pending' | 'rejected' | 'stale';
export type MemoryOrigin = 'user' | 'auto' | 'legacy';

export interface MemorySource {
  threadId?: string;
  turnId?: string;
  runId?: string;
  files?: string[];
  hashes?: Record<string, string>;
}

export interface MemoryEntry {
  id: string;
  scope: MemoryScope;
  layer: MemoryLayer;
  kind: MemoryKind;
  text: string;
  trigger?: string;
  tags: string[];
  source?: MemorySource;
  confidence: number;
  status: MemoryStatus;
  origin: MemoryOrigin;
  createdAt: string;
  updatedAt: string;
  supersedes?: string;
}

export interface MemoryMeta {
  schemaVersion: number;
  revision: number;
  scope: MemoryScope;
  contentHash: string;
  updatedAt: string;
  entries: MemoryEntry[];
}

export interface MemoryDocument {
  path: string;
  text: string;
  entries: MemoryEntry[];
  meta: MemoryMeta | null;
  exists: boolean;
  truncated: boolean;
  reconciliation?: 'needed';
  missingMarkdown?: true;
}

export interface MemoryFileReview {
  hash: string;
  revision: number;
  text: string;
  pending?: Pick<MemoryEntry, 'id' | 'text' | 'trigger' | 'supersedes'>[];
  metadataOnly?: MemoryEntry[];
}

export interface MemoryBudget {
  tier: 'standard' | 'compact' | 'minimal' | 'tiny';
  teamLawBytes: number;
  personalStyleBytes: number;
  projectKnowledgeBytes: number;
  learningsBytes: number;
  candidateBytes: number;
  totalBytes: number;
}

export const MEMORY_BUDGETS: Record<MemoryBudget['tier'], MemoryBudget> = {
  standard: { tier: 'standard', teamLawBytes: 12 * 1024, personalStyleBytes: 4 * 1024,
    projectKnowledgeBytes: 12 * 1024, learningsBytes: 2 * 1024, candidateBytes: 2 * 1024, totalBytes: 32 * 1024 },
  compact: { tier: 'compact', teamLawBytes: 6 * 1024, personalStyleBytes: 2 * 1024,
    projectKnowledgeBytes: 6 * 1024, learningsBytes: 1024, candidateBytes: 1024, totalBytes: 16 * 1024 },
  minimal: { tier: 'minimal', teamLawBytes: 4 * 1024, personalStyleBytes: 1024,
    projectKnowledgeBytes: 2 * 1024, learningsBytes: 512, candidateBytes: 512, totalBytes: 8 * 1024 },
  tiny: { tier: 'tiny', teamLawBytes: 2 * 1024, personalStyleBytes: 512,
    projectKnowledgeBytes: 2 * 1024, learningsBytes: 256, candidateBytes: 256, totalBytes: 4 * 1024 }
};

export const MEMORY_LIMITS = {
  entryBytes: 2 * 1024,
  projectEntries: 200,
  globalEntries: 200,
  projectStoreBytes: 16 * 1024,
  globalStoreBytes: 64 * 1024,
  autoEntriesPerRun: 3,
  autoBytesPerRun: 3 * 1024
} as const;

export function memoryBudget(value: unknown): MemoryBudget {
  const tier = value === 'compact' || value === 'minimal' || value === 'tiny' ? value : 'standard';
  return MEMORY_BUDGETS[tier];
}

export function isMemoryKind(value: unknown): value is MemoryKind {
  return value === 'preference' || value === 'convention' || value === 'environment' ||
    value === 'decision' || value === 'lesson' || value === 'open-question';
}

export function isMemoryStatus(value: unknown): value is MemoryStatus {
  return value === 'active' || value === 'pending' || value === 'rejected' || value === 'stale';
}
