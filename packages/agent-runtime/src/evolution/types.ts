import type { ArtifactReference } from '@ohmate/contracts';
import type { MemoryEnvironment } from '../memory/metadata.js';

export interface CandidateSource {
  threadId: string; turnId: string; runId: string; reportHash: string;
  inputHash: string; report: ArtifactReference; sourceHashes: Record<string, string>;
}
export interface ReplayReceipt {
  status: 'passed' | 'failed'; createdAt: string; runtimeVersion: string;
  environmentHash: string; knowledgeHash: string;
  results: { tool: string; expectedHash: string; actualHash: string; matched: boolean; status: string }[];
  missing: string[];
}
export interface Candidate {
  id: string; family: string; kind: 'memory' | 'skill'; name: string; trigger: string; text: string;
  requiredTools: string[]; source: CandidateSource; environment: MemoryEnvironment;
  status: 'pending' | 'active' | 'rejected' | 'withdrawn'; version: number;
  replay?: ReplayReceipt;
}
export interface EvolutionState {
  schemaVersion: 1; scope: string; revision: number; enabled: boolean; candidates: Candidate[];
}
export interface EvolutionRequest {
  action: 'enable' | 'disable' | 'extract' | 'replay' | 'activate' | 'reject' | 'withdraw';
  id?: string; threadId?: string; turnId?: string; kind?: 'memory' | 'skill';
  name?: string; trigger?: string; text?: string;
}
export interface EvolutionPlan {
  identity: string; request: EvolutionRequest; revision: number; scope: string; environmentHash: string;
  candidate: Candidate | null; suppressed: boolean;
  diff: { before: Candidate | null; after: Candidate | null };
  notice: string;
}
export const REPLAY_TOOLS = new Set(['source.read', 'source.search', 'project.context', 'knowledge.search',
  'knowledge.catalog', 'knowledge.read', 'knowledge.issues', 'quality.scan', 'quality.docs', 'quality.snippet',
  'crash.analyze', 'diagnostics.analyze', 'build.analyze']);
