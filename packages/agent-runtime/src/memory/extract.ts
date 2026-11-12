import type { ProviderConfig, QualityRun } from '@quallens/contracts';
import type { CrashModelTransport } from '@quallens/core';
import { redact } from '@quallens/core';
import { createTextModel } from '../providers/index.js';
import { ConfigStore } from '../storage/config.js';
import { ResourceLocks } from '../storage/locks.js';
import { appendAudit, globalExtendedStore, memoryEntryId, normalizeMemoryText, normalizeMemoryTrigger, projectStore } from './store.js';
import { mergeEntries } from './merge.js';
import { MEMORY_LIMITS, isMemoryKind, type MemoryEntry, type MemoryKind } from './types.js';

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
}

const SYSTEM = `你是 QualLens 的静默记忆提取器。只输出一个 JSON 对象，不要 Markdown。
判断本轮任务是否包含“可复用”的项目知识或个人偏好；一次性任务细节、临时路径、失败尝试、模型猜测、秘密、联系方式、设备标识都不要提取。
输出格式：{"shouldRemember":true,"entries":[{"scope":"project|global","kind":"preference|convention|environment|decision|lesson|open-question","text":"","trigger":"","confidence":0.0,"sensitivity":"none|low|high","evidence":""}]}
规则：
- project：当前仓库可复用的架构、命令、坑、决策、环境事实、经验。
- global：跨工程稳定的个人偏好、沟通习惯、工具使用习惯。
- 每条 text 不超过 1800 字节；每次最多 3 条。
- 团队法则（必须/禁止/流程）只能作为 project 的 convention 候选，不能直接改写 AGENTS.md。
- 不确定时 shouldRemember=false。`;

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

function entryFrom(raw: Record<string, unknown>, options: ExtractionOptions): MemoryEntry | null {
  if (!isMemoryKind(raw.kind) || typeof raw.text !== 'string' || !raw.text.trim()) return null;
  const text = normalizeMemoryText(redact(raw.text));
  if (!text || Buffer.byteLength(text) > 1800) return null;
  if (raw.sensitivity === 'high') return null;
  const scope = raw.scope === 'global' ? 'global' : 'project';
  const kind = raw.kind as MemoryKind;
  const confidence = typeof raw.confidence === 'number' && Number.isFinite(raw.confidence)
    ? Math.max(0, Math.min(1, raw.confidence)) : 0.6;
  const trigger = typeof raw.trigger === 'string' ? normalizeMemoryTrigger(redact(raw.trigger)).slice(0, 1000) : '';
  const now = new Date().toISOString();
  return {
    id: memoryEntryId(scope, kind, text, trigger), scope,
    layer: scope === 'global' ? 'personal-style' : 'project-knowledge', kind, text,
    ...(trigger ? { trigger } : {}), tags: [kind], confidence,
    status: confidence >= 0.75 ? 'active' : 'pending', origin: 'auto',
    source: { ...(options.threadId ? { threadId: options.threadId } : {}),
      ...(options.turnId ? { turnId: options.turnId } : {}), runId: '', files: [] },
    createdAt: now, updatedAt: now
  };
}

/** Best-effort silent extraction. It never changes the task result and never writes AGENTS.md. */
export async function extractProjectMemory(root: string, run: QualityRun, options: ExtractionOptions = {}): Promise<ExtractionResult> {
  if (!options.model && !options.transport) return { status: 'skipped', reason: 'no-model', entries: [], written: 0 };
  const config = await new ConfigStore(root).read();
  if (!config.memory.enabled || !config.memoryConfig.autoExtract)
    return { status: 'skipped', reason: 'disabled', entries: [], written: 0 };
  const lease = await new ResourceLocks(root).acquire(['memory-extract'], options.signal);
  try {
    const model = options.transport ?? createTextModel(options.model!, 'chat');
    const boundedSignal = AbortSignal.any([options.signal ?? new AbortController().signal, AbortSignal.timeout(20000)]);
    let answer: string;
    try {
      answer = await model.complete([{ role: 'system', content: SYSTEM }, { role: 'user', content: runContext(run, options) }], boundedSignal);
    } catch (error) {
      await appendAudit(root, { event: 'extract-failed', runId: run.runId, reason: String(error).slice(0, 500) });
      return { status: 'failed', reason: 'model', entries: [], written: 0 };
    }
    const parsed = parseJson(answer);
    if (!parsed || parsed.shouldRemember !== true || !Array.isArray(parsed.entries)) {
      await appendAudit(root, { event: 'extract-empty', runId: run.runId });
      return { status: 'completed', entries: [], written: 0 };
    }
    const entries = parsed.entries.slice(0, MEMORY_LIMITS.autoEntriesPerRun)
      .flatMap(value => value && typeof value === 'object' && !Array.isArray(value)
        ? [entryFrom(value as Record<string, unknown>, options)].filter((entry): entry is MemoryEntry => entry !== null) : [])
      .slice(0, MEMORY_LIMITS.autoEntriesPerRun);
    for (const entry of entries) if (entry.source) entry.source.runId = run.runId;
    const total = entries.reduce((sum, entry) => sum + Buffer.byteLength(entry.text), 0);
    if (total > MEMORY_LIMITS.autoBytesPerRun) entries.length = 0;
    if (options.dryRun) return { status: 'completed', entries, written: 0 };
    let written = 0;
    for (const entry of entries) {
      if (entry.scope === 'project') {
        const store = projectStore(root), current = await store.read();
        await store.write(mergeEntries(current.entries, [entry]), current.meta?.revision ?? 0);
      } else {
        const store = globalExtendedStore(options.home), current = await store.read();
        await store.write(mergeEntries(current.entries, [{ ...entry, status: 'pending' }]), current.meta?.revision ?? 0);
      }
      written++;
      await appendAudit(root, { event: 'extract-entry', runId: run.runId, entryId: entry.id,
        scope: entry.scope, kind: entry.kind, status: entry.status, text: entry.text });
    }
    return { status: 'completed', entries, written };
  } finally { await lease.release(); }
}
