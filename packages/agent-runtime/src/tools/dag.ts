import { stableHash, type ToolEffect, type ToolResult } from '@quallens/contracts';

export interface ToolDagNode {
  id: string;
  toolId: string;
  args: Record<string, unknown>;
  dependsOn?: string[];
  effect?: ToolEffect;
  resourceLocks?: string[];
  idempotent?: boolean;
  maxRetries?: number;
  /** 依赖节点完成后，用其结果解析本轮参数（如引用前序产物）。 */
  resolveArgs?: (completed: Record<string, unknown>) => Record<string, unknown>;
}
export type ToolDagNodeStatus = 'queued' | 'waiting' | 'running' | 'retry' | ToolResult['status'] | 'skipped';
export interface ToolDagProgress {
  nodeId: string; toolId: string; status: ToolDagNodeStatus; attempt: number;
  dependsOn: string[]; completed: number; total: number;
}
export interface ToolDagOutcome<T> {
  id: string;
  status: ToolResult['status'] | 'skipped';
  attempts: number;
  result?: T;
  error?: string;
  duplicateOf?: string;
}
export interface ToolDagResult<T> {
  outcomes: Record<string, ToolDagOutcome<T>>;
  order: string[];
  duplicates: string[];
  stats: { nodes: number; completed: number; failed: number; skipped: number; incomplete: number; requiresApproval: number;
    cancelled: number; retries: number; maxConcurrent: number; parallelBatches: number };
}
export interface ToolDagOptions<T> {
  signal?: AbortSignal;
  maxConcurrent?: number;
  maxNodes?: number;
  defaultRetries?: number;
  onProgress?: (progress: ToolDagProgress) => void;
  onOutcome?: (outcome: ToolDagOutcome<T>) => void;
  /** Plain values use promise semantics. Tool executors explicitly classify their result envelopes. */
  resultStatus?: (result: T) => ToolResult['status'];
  /** After a failure only independent, unlocked reads may opt in to starting. Cancellation always stops admission. */
  continueIndependentReads?: boolean;
  isRetryable?: (error: unknown, node: ToolDagNode) => boolean;
}

const NODE_ID = /^[A-Za-z0-9_.:-]{1,128}$/;
const DEFAULT_NODE_LIMIT = 32;
const isRead = (node: ToolDagNode) => node.effect === 'read';
const isExclusive = (node: ToolDagNode) => !isRead(node) || Boolean(node.resourceLocks?.length);

/**
 * 显式依赖 DAG 调度器：只读节点可并行，副作用/资源锁节点独占且按依赖顺序执行；
 * 支持幂等去重、有界重试、依赖失败跳过与逐节点进度事件。安全边界不因并行放宽。
 */
export async function executeToolDag<T>(nodes: ToolDagNode[], execute: (node: ToolDagNode, signal: AbortSignal) => Promise<T>,
  options: ToolDagOptions<T> = {}): Promise<ToolDagResult<T>> {
  const maxNodes = Math.min(64, Math.max(1, options.maxNodes ?? DEFAULT_NODE_LIMIT));
  if (!Array.isArray(nodes)) throw Error('TOOL_DAG_INVALID');
  if (nodes.length > maxNodes) throw Error('TOOL_DAG_LIMIT');
  const byId = new Map<string, ToolDagNode>();
  for (const node of nodes) {
    if (!node || typeof node.id !== 'string' || !NODE_ID.test(node.id) || typeof node.toolId !== 'string' || !node.toolId ||
      !node.args || typeof node.args !== 'object' || Array.isArray(node.args)) throw Error('TOOL_DAG_INVALID');
    if (byId.has(node.id)) throw Error('TOOL_DAG_DUPLICATE');
    byId.set(node.id, node);
  }
  for (const node of nodes) {
    for (const dependency of node.dependsOn ?? []) {
      if (dependency === node.id) throw Error('TOOL_DAG_CYCLE');
      if (!byId.has(dependency)) throw Error('TOOL_DAG_DEPENDENCY');
    }
  }
  // 先做全图环检测，保证错误在第一次执行之前出现。
  const visiting = new Set<string>(), visited = new Set<string>(), topological: ToolDagNode[] = [];
  const visit = (id: string) => {
    if (visited.has(id)) return;
    if (visiting.has(id)) throw Error('TOOL_DAG_CYCLE');
    visiting.add(id);
    for (const dependency of byId.get(id)!.dependsOn ?? []) visit(dependency);
    visiting.delete(id); visited.add(id); topological.push(byId.get(id)!);
  };
  for (const node of nodes) visit(node.id);

  // 幂等去重：同工具同参数且读/显式幂等时只执行一次，后续节点复用前序结果。
  const signatures = new Map<string, string>();
  const duplicates: string[] = [];
  const duplicateOf = new Map<string, string>();
  const writesBefore = new Map<string, Set<string>>();
  // 加入的每条边只指向拓扑序中已处理的节点，因此不会制造依赖环。
  for (const node of topological) {
    const writes = new Set<string>();
    for (const id of node.dependsOn ?? []) {
      for (const prior of writesBefore.get(id)!) writes.add(prior);
      if (!isRead(byId.get(id)!)) writes.add(id);
    }
    writesBefore.set(node.id, writes);
    if (node.resolveArgs || isExclusive(node) && node.idempotent !== true) continue;
    const key = stableHash([node.toolId, node.args, node.effect, [...(node.resourceLocks ?? [])].sort(), [...writes].sort()]);
    const existing = signatures.get(key);
    if (existing && (isRead(node) || node.idempotent === true)) {
      duplicates.push(node.id); duplicateOf.set(node.id, existing); continue;
    }
    if (!existing) signatures.set(key, node.id);
  }
  const dependencies = new Map<string, string[]>();
  for (const node of nodes) {
    const deps = [...new Set(node.dependsOn ?? [])];
    const canonical = duplicateOf.get(node.id);
    if (canonical && !deps.includes(canonical)) deps.push(canonical);
    dependencies.set(node.id, deps);
  }

  const signal = options.signal ?? new AbortController().signal;
  const maxConcurrent = Math.max(1, Math.min(8, options.maxConcurrent ?? 4));
  const total = nodes.length;
  const outcomes: Record<string, ToolDagOutcome<T>> = {};
  const results: Record<string, unknown> = {};
  const order: string[] = [];
  let resolvedCount = 0, retries = 0, maxConcurrentSeen = 0, parallelBatches = 0;
  let stopped = false, cancelled = false;
  const mayStart = (node: ToolDagNode) => !cancelled && (!stopped || (options.continueIndependentReads && !isExclusive(node)));
  const emit = (node: ToolDagNode, status: ToolDagNodeStatus, attempt = 0) => {
    options.onProgress?.({
      nodeId: node.id, toolId: node.toolId, status, attempt,
      dependsOn: [...(node.dependsOn ?? [])], completed: resolvedCount, total
    });
  };
  const resolve = (node: ToolDagNode, outcome: ToolDagOutcome<T>) => {
    outcomes[node.id] = outcome;
    if (outcome.status === 'completed' && outcome.result !== undefined) results[node.id] = outcome.result;
    if (outcome.status !== 'completed' && outcome.status !== 'skipped') stopped = true;
    if (outcome.status === 'cancelled') cancelled = true;
    resolvedCount++;
    options.onOutcome?.(outcome);
  };
  const executeNode = async (node: ToolDagNode): Promise<void> => {
    const args = node.resolveArgs ? node.resolveArgs({ ...results }) : node.args;
    const resolvedNode = args === node.args ? node : { ...node, args };
    const retryLimit = Math.max(0, Math.min(3, node.maxRetries ?? options.defaultRetries ?? 0));
    let attempt = 0;
    for (;;) {
      signal.throwIfAborted();
      attempt++;
      emit(node, attempt === 1 ? 'running' : 'retry', attempt);
      let outcome: ToolDagOutcome<T>, cause: unknown;
      try {
        const result = await execute(resolvedNode, signal);
        signal.throwIfAborted();
        const status = options.resultStatus?.(result) ?? 'completed';
        outcome = { id: node.id, status, attempts: attempt, result };
        cause = result;
      } catch (error) {
        if (signal.aborted) {
          resolve(node, { id: node.id, status: 'cancelled', attempts: attempt, error: 'CANCELLED' });
          emit(node, 'cancelled', attempt);
          throw signal.reason ?? Error('CANCELLED');
        }
        outcome = { id: node.id, status: 'failed', attempts: attempt, error: String(error).slice(0, 500) };
        cause = error;
      }
      if (outcome.status === 'failed' && mayStart(node) && attempt <= retryLimit && (isRead(node) || node.idempotent) &&
        (options.isRetryable?.(cause, node) ?? true)) { retries++; continue; }
      if (outcome.status === 'completed') order.push(node.id);
      resolve(node, outcome);
      emit(node, outcome.status, attempt);
      return;
    }
  };

  for (const node of nodes) emit(node, node.dependsOn?.length ? 'waiting' : 'queued');
  const pending = new Set(nodes.map(node => node.id));
  const active = new Map<string, Promise<void>>();
  const settleReady = () => {
    let changed = true;
    while (changed) {
      changed = false;
      for (const id of [...pending]) {
        if (active.has(id)) continue;
        const node = byId.get(id)!;
        const deps = dependencies.get(id) ?? [];
        const failed = deps.find(dep => outcomes[dep] && outcomes[dep].status !== 'completed');
        if (failed || !mayStart(node)) {
          pending.delete(id);
          resolve(node, { id, status: 'skipped', attempts: 0, error: failed ? 'TOOL_DEPENDENCY_FAILED' : 'TOOL_NOT_EXECUTED' });
          emit(node, 'skipped');
          changed = true; continue;
        }
        const canonical = duplicateOf.get(id);
        if (canonical && deps.every(dep => outcomes[dep]?.status === 'completed')) {
          pending.delete(id);
          const source = outcomes[canonical];
          if (source.status === 'completed') resolve(node, { id, status: 'completed', attempts: 0, duplicateOf: canonical,
            ...(source.result !== undefined ? { result: source.result } : {}) });
          else resolve(node, { id, status: 'skipped', attempts: 0, duplicateOf: canonical, error: 'TOOL_DEPENDENCY_FAILED' });
          emit(node, source.status === 'completed' ? 'completed' : 'skipped');
          changed = true;
        }
      }
    }
  };

  try {
    while (pending.size || active.size) {
      signal.throwIfAborted();
      settleReady();
      const ready = [...pending].filter(id => !active.has(id) && !duplicateOf.has(id) &&
        (dependencies.get(id) ?? []).every(dep => outcomes[dep]?.status === 'completed')).map(id => byId.get(id)!);
      const exclusive = ready.find(node => isExclusive(node));
      const slots = maxConcurrent - active.size;
      const exclusiveRunning = [...active.keys()].some(id => isExclusive(byId.get(id)!));
      const selected = exclusiveRunning ? [] : exclusive ? active.size ? [] : [exclusive] : slots > 0 ? ready.slice(0, slots) : [];
      if (!selected.length) {
        if (!active.size) {
          if (!pending.size) break;
          throw Error('TOOL_DAG_CYCLE');
        }
        await Promise.race(active.values());
        continue;
      }
      if (!exclusive && selected.length > 1) parallelBatches++;
      for (const node of selected) {
        pending.delete(node.id);
        maxConcurrentSeen = Math.max(maxConcurrentSeen, active.size + 1);
        const promise = executeNode(node).finally(() => { active.delete(node.id); });
        active.set(node.id, promise);
      }
      await Promise.race(active.values());
    }
  } finally {
    await Promise.allSettled(active.values());
  }
  for (const id of pending) {
    if (!outcomes[id]) resolve(byId.get(id)!, { id, status: 'skipped', attempts: 0, error: 'TOOL_DAG_INCOMPLETE' });
  }
  const list = Object.values(outcomes);
  return {
    outcomes, order, duplicates,
    stats: {
      nodes: total,
      completed: list.filter(item => item.status === 'completed').length,
      failed: list.filter(item => item.status === 'failed').length,
      incomplete: list.filter(item => item.status === 'incomplete').length,
      requiresApproval: list.filter(item => item.status === 'requiresApproval').length,
      cancelled: list.filter(item => item.status === 'cancelled').length,
      skipped: list.filter(item => item.status === 'skipped').length,
      retries, maxConcurrent: maxConcurrentSeen, parallelBatches
    }
  };
}
