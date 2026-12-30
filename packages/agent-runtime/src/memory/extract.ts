import { stableHash, type ProviderConfig, type QualityRun } from '@quallens/contracts';
import type { CrashModelTransport } from '@quallens/core';
import { redact } from '@quallens/core';
import { createTextModel } from '../providers/index.js';
import { ConfigStore } from '../storage/config.js';
import { ResourceLocks } from '../storage/locks.js';
import { appendAudit, globalExtendedStore, memoryEntryId, normalizeMemoryText, normalizeMemoryTrigger, projectStore } from './store.js';
import { MEMORY_LIMITS, isMemoryKind, type MemoryEntry, type MemoryKind } from './types.js';
import { PROMPT_REGISTRY_VERSION, detectLocale, memoryExtractionSystem, type PromptLocale } from '../prompts/registry.js';

export interface ExtractionOptions {
  model?: ProviderConfig;
  signal?: AbortSignal;
  threadId?: string;
  turnId?: string;
  dryRun?: boolean;
  home?: string;
  transport?: CrashModelTransport;
}

export interface ExtractionResult {
  status: 'completed' | 'skipped' | 'failed';
  reason?: string;
  entries: MemoryEntry[];
  written: number;
  prompt: { id: 'memory-extract'; version: string; locale: PromptLocale };
  rejected: Record<string, number>;
}

const NOISE_PATH = /(?:^|[\s"'`])(?:\/(?:tmp|var\/folders|private\/var)\/|[A-Za-z]:\\Users\\[^\\\s]+\\)/;
const SECRET_TEXT = /(?:api[_ -]?key|access[_ -]?token|password|passwd|secret|authorization)\s*[:=]\s*\S+|-----BEGIN [A-Z ]+PRIVATE KEY-----/i;
const CONTACT_TEXT = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

function bounded(value: unknown, max: number): string {
  return typeof value === 'string' ? redact(value).slice(0, max) : '';
}

function runContext(run: QualityRun, options: ExtractionOptions): string {
  const data = (run.data ?? {}) as Record<string, unknown>;
  const lines = [`任务类型：${run.taskType}`, `状态：${run.status}`, `runId：${run.runId}`];
  if (options.threadId) lines.push(`threadId：${options.threadId}`);
  if (options.turnId) lines.push(`turnId：${options.turnId}`);
  if (typeof data.prompt === 'string') lines.push(`用户目标：${bounded(data.prompt, 3000)}`);
  if (typeof data.answer === 'string') lines.push(`最终回答：${bounded(data.answer, 5000)}`);
  if (typeof data.summary === 'string') lines.push(`摘要：${bounded(data.summary, 3000)}`);
  if (Array.isArray(data.steps)) {
    const steps = data.steps.slice(-8).map(step => {
      const item = step as Record<string, unknown>;
      return `${String(item.tool ?? '')} ${String(item.status ?? '')} ${bounded(item.observation, 500)}`;
    });
    if (steps.length) lines.push(`工具观察：\n${steps.join('\n')}`);
  }
  if (Array.isArray(run.findings)) {
    lines.push(`发现：\n${run.findings.slice(0, 20).map(f => `${f.ruleId} ${f.severity} ${f.file} ${bounded(f.message, 200)}`).join('\n')}`);
  }
  if (Array.isArray(run.missing) && run.missing.length) lines.push(`缺口：${run.missing.slice(0, 12).map(item => bounded(item, 200)).join('；')}`);
  return lines.join('\n').slice(0, 16000);
}

function parseJson(text: string): Record<string, unknown> | null {
  const start = text.indexOf('{'), end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>; } catch { return null; }
}

function normalizedContext(text: string): string {
  return text.replace(/\s+/g, ' ').toLowerCase();
}

function entryFrom(raw: Record<string, unknown>, options: ExtractionOptions, context: string):
  { entry?: MemoryEntry; rejected?: string } {
  if (!isMemoryKind(raw.kind) || typeof raw.text !== 'string' || !raw.text.trim()) return { rejected: 'invalid' };
  if (raw.sensitivity === 'high' || SECRET_TEXT.test(raw.text) || CONTACT_TEXT.test(raw.text)) return { rejected: 'sensitive' };
  const text = normalizeMemoryText(redact(raw.text));
  if (!text || Buffer.byteLength(text) > 1800) return { rejected: 'invalid' };
  if (NOISE_PATH.test(raw.text) || NOISE_PATH.test(text)) return { rejected: 'noise' };
  if (typeof raw.evidence === 'string' && raw.evidence.trim()) {
    const evidence = normalizedContext(raw.evidence);
    if (!evidence || !normalizedContext(context).includes(evidence)) return { rejected: 'ungrounded' };
  }
  const scope = raw.scope === 'global' ? 'global' : 'project';
  const kind = raw.kind as MemoryKind;
  const confidence = typeof raw.confidence === 'number' && Number.isFinite(raw.confidence)
    ? Math.max(0, Math.min(1, raw.confidence)) : 0.6;
  const trigger = typeof raw.trigger === 'string' ? normalizeMemoryTrigger(redact(raw.trigger)).slice(0, 1000) : '';
  const now = new Date().toISOString();
  return { entry: {
    id: memoryEntryId(scope, kind, text, trigger), scope,
    layer: scope === 'global' ? 'personal-style' : 'project-knowledge', kind, text,
    ...(trigger ? { trigger } : {}), tags: [kind], confidence,
    status: confidence >= 0.75 ? 'active' : 'pending', origin: 'auto',
    source: { ...(options.threadId ? { threadId: options.threadId } : {}),
      ...(options.turnId ? { turnId: options.turnId } : {}), runId: '', files: [] },
    createdAt: now, updatedAt: now
  } };
}

function promptMeta(locale: PromptLocale) {
  return { id: 'memory-extract' as const, version: `${PROMPT_REGISTRY_VERSION}+memory.1`, locale };
}

/** Best-effort silent extraction. It never changes the task result and never writes AGENTS.md. */
export async function extractProjectMemory(root: string, run: QualityRun, options: ExtractionOptions = {}): Promise<ExtractionResult> {
  const data = (run.data ?? {}) as Record<string, unknown>;
  const locale = detectLocale(typeof data.prompt === 'string' && data.prompt.trim() ? data.prompt : '中文');
  const prompt = promptMeta(locale);
  if (!options.model && !options.transport)
    return { status: 'skipped', reason: 'no-model', entries: [], written: 0, prompt, rejected: {} };
  const config = await new ConfigStore(root).read();
  if (!config.memory.enabled || !config.memoryConfig.autoExtract)
    return { status: 'skipped', reason: 'disabled', entries: [], written: 0, prompt, rejected: {} };
  const lease = await new ResourceLocks(root).acquire(['memory-extract'], options.signal);
  try {
    const model = options.transport ?? createTextModel(options.model!, 'chat');
    const boundedSignal = AbortSignal.any([options.signal ?? new AbortController().signal, AbortSignal.timeout(20000)]);
    const context = runContext(run, options);
    let answer: string;
    try {
      answer = await model.complete([{ role: 'system', content: memoryExtractionSystem(locale) }, { role: 'user', content: context }], boundedSignal);
    } catch (error) {
      await appendAudit(root, { event: 'extract-failed', runId: run.runId, reason: String(error).slice(0, 500) });
      return { status: 'failed', reason: 'model', entries: [], written: 0, prompt, rejected: {} };
    }
    const parsed = parseJson(answer);
    if (!parsed || parsed.shouldRemember !== true || !Array.isArray(parsed.entries)) {
      await appendAudit(root, { event: 'extract-empty', runId: run.runId });
      return { status: 'completed', entries: [], written: 0, prompt, rejected: {} };
    }
    const rejected: Record<string, number> = {};
    const entries: MemoryEntry[] = [];
    for (const value of parsed.entries.slice(0, MEMORY_LIMITS.autoEntriesPerRun)) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) { rejected.invalid = (rejected.invalid ?? 0) + 1; continue; }
      const parsedEntry = entryFrom(value as Record<string, unknown>, options, context);
      if (!parsedEntry.entry) {
        const reason = parsedEntry.rejected ?? 'invalid';
        rejected[reason] = (rejected[reason] ?? 0) + 1;
        continue;
      }
      entries.push(parsedEntry.entry);
    }
    const boundedEntries = entries.slice(0, MEMORY_LIMITS.autoEntriesPerRun);
    for (const entry of boundedEntries) if (entry.source) entry.source.runId = run.runId;
    const total = boundedEntries.reduce((sum, entry) => sum + Buffer.byteLength(entry.text), 0);
    if (total > MEMORY_LIMITS.autoBytesPerRun) {
      rejected.overBudget = (rejected.overBudget ?? 0) + boundedEntries.length;
      boundedEntries.length = 0;
    }
    if (options.dryRun) return { status: 'completed', entries: boundedEntries, written: 0, prompt, rejected };
    const persisted: MemoryEntry[] = [];
    for (const entry of boundedEntries) {
      const store = entry.scope === 'project' ? projectStore(root) : globalExtendedStore(options.home);
      try {
        const result = await store.appendExtracted(entry.scope === 'project' ? entry : { ...entry, status: 'pending' });
        if (!result) {
          rejected.merged = (rejected.merged ?? 0) + 1;
          await appendAudit(root, { event: 'extract-merged', runId: run.runId, entryId: entry.id, scope: entry.scope });
          continue;
        }
        persisted.push(result);
        await appendAudit(root, { event: 'extract-entry', runId: run.runId, entryId: result.id,
          scope: result.scope, kind: result.kind, status: result.status, text: result.text, entryHash: stableHash(result) });
      } catch (error) {
        const reason = (error as Error).message.split(':')[0];
        if (!['MEMORY_CAPACITY', 'MEMORY_SIZE', 'MEMORY_STALE'].includes(reason)) throw error;
        rejected[reason] = (rejected[reason] ?? 0) + 1;
        await appendAudit(root, { event: 'extract-refused', runId: run.runId, entryId: entry.id, scope: entry.scope, reason });
      }
    }
    return { status: 'completed', entries: persisted, written: persisted.length, prompt, rejected };
  } finally { await lease.release(); }
}
