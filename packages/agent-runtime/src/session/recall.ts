import { contentHash, type ArtifactReference } from '@quallens/contracts';
import { redact } from '@quallens/core';
import { ArtifactStore } from '../storage/artifacts.js';
import { readThreadRecords } from '../storage/journal.js';
import { isMissing } from '../storage/files.js';

export interface RecallMatch {
  turnId: string;
  role: 'user' | 'assistant' | 'tool';
  field: string;
  snippet: string;
  score: number;
  sourceHash: string;
}
export interface ThreadRecallResult {
  schemaVersion: 'quallens.thread-recall/1';
  threadId: string;
  queryHash: string;
  scannedTurns: number;
  matches: RecallMatch[];
  skippedArtifacts: number;
  partialTail: boolean;
  truncated: boolean;
}

function queryTerms(query: string): string[] {
  const terms = new Set<string>();
  for (const word of query.toLowerCase().match(/[a-z][a-z0-9_-]+|[\p{Script=Han}]+/gu) ?? []) {
    if (/\p{Script=Han}/u.test(word)) {
      if (word.length <= 3) terms.add(word);
      else for (let i = 0; i <= word.length - 2; i++) terms.add(word.slice(i, i + 2));
    } else terms.add(word);
  }
  return [...terms].slice(0, 24);
}

function snippetAround(text: string, term: string, max = 220): string {
  const lower = text.toLowerCase(), index = lower.indexOf(term);
  if (index < 0) return redact(text).slice(0, max);
  const start = Math.max(0, index - Math.floor(max / 3));
  return redact(text.slice(start, start + max));
}

function asArtifact(value: unknown): ArtifactReference | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  if (typeof item.id !== 'string' || typeof item.path !== 'string' || typeof item.contentHash !== 'string' ||
    !Number.isSafeInteger(item.bytes) || typeof item.mediaType !== 'string') return null;
  return { id: item.id, path: item.path, contentHash: item.contentHash, bytes: item.bytes as number, mediaType: item.mediaType };
}

/** 长线程检索：从已校验日志引用的受管产物中按查询词打分，不跨线程、不返回未验证内容。 */
export async function recallThread(root: string, threadId: string, query: string,
  options: { limit?: number; maxTurns?: number } = {}): Promise<ThreadRecallResult> {
  if (typeof query !== 'string' || !query.trim() || query.length > 500 || query.includes('\0')) throw Error('RECALL_QUERY');
  const limit = Math.max(1, Math.min(10, options.limit ?? 5));
  const maxTurns = Math.max(1, Math.min(100, options.maxTurns ?? 40));
  const terms = queryTerms(query);
  const { records, partialTail } = await readThreadRecords(root, threadId);
  const artifacts = new ArtifactStore(root, threadId);
  const turns = new Map<string, { promptRef?: ArtifactReference; reportRef?: ArtifactReference; order: number }>();
  for (const record of records) {
    const payload = record.payload;
    const entry = turns.get(record.identity.turnId) ?? { order: turns.size };
    if (record.type === 'turn-start') {
      const ref = asArtifact(payload.inputArtifact);
      if (ref) entry.promptRef = ref;
    }
    if (record.type === 'turn-end') {
      const ref = asArtifact(payload.report);
      if (ref) entry.reportRef = ref;
    }
    turns.set(record.identity.turnId, entry);
  }
  const ordered = [...turns.entries()].sort((left, right) => right[1].order - left[1].order).slice(0, maxTurns);
  const matches: RecallMatch[] = [];
  let skippedArtifacts = 0, readArtifacts = 0;
  const candidate = (turnId: string, role: RecallMatch['role'], field: string, text: string, sourceHash: string) => {
    const lower = text.toLowerCase();
    let score = 0, firstTerm = '';
    for (const term of terms) if (lower.includes(term)) { score++; if (!firstTerm) firstTerm = term; }
    if (!score) return;
    matches.push({ turnId, role, field, snippet: snippetAround(text, firstTerm || terms[0] || query), score, sourceHash });
  };
  for (const [turnId, entry] of ordered) {
    if (readArtifacts >= 48) break;
    for (const [kind, ref] of [['prompt', entry.promptRef], ['report', entry.reportRef]] as const) {
      if (!ref) continue;
      readArtifacts++;
      let text: string;
      try { text = await artifacts.read(ref); }
      catch (error) { if (isMissing(error) || /ARTIFACT|STORAGE/.test(String(error))) { skippedArtifacts++; continue; } throw error; }
      if (kind === 'prompt') {
        try {
          const input = JSON.parse(text) as Record<string, unknown>;
          if (typeof input.prompt === 'string') candidate(turnId, 'user', 'prompt', input.prompt, ref.contentHash);
          if (Array.isArray(input.history)) {
            input.history.slice(0, 12).forEach((message, index) => {
              if (message && typeof message === 'object' && typeof (message as Record<string, unknown>).content === 'string')
                candidate(turnId, 'user', `history[${index}]`, String((message as Record<string, unknown>).content), ref.contentHash);
            });
          }
        } catch { skippedArtifacts++; }
      } else {
        try {
          const run = JSON.parse(text) as Record<string, unknown>;
          const data = run.data && typeof run.data === 'object' && !Array.isArray(run.data)
            ? run.data as Record<string, unknown> : undefined;
          if (typeof data?.answer === 'string') candidate(turnId, 'assistant', 'answer', data.answer, ref.contentHash);
          if (Array.isArray(data?.steps)) {
            data.steps.slice(0, 16).forEach((step, index) => {
              if (step && typeof step === 'object' && typeof (step as Record<string, unknown>).observation === 'string') {
                const observation = String((step as Record<string, unknown>).observation);
                candidate(turnId, 'tool', `steps[${index}].${String((step as Record<string, unknown>).tool ?? 'tool')}`,
                  observation, ref.contentHash);
              }
            });
          }
        } catch { skippedArtifacts++; }
      }
    }
  }
  const seen = new Set<string>();
  const deduped = matches.filter(match => {
    const key = `${match.turnId}:${match.field}:${match.sourceHash}`;
    if (seen.has(key)) return false;
    seen.add(key); return true;
  }).sort((left, right) => right.score - left.score || right.turnId.localeCompare(left.turnId));
  return {
    schemaVersion: 'quallens.thread-recall/1',
    threadId,
    queryHash: contentHash(query),
    scannedTurns: ordered.length,
    matches: deduped.slice(0, limit),
    skippedArtifacts,
    partialTail,
    truncated: deduped.length > limit || ordered.length < turns.size
  };
}
