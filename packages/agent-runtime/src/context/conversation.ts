import path from 'node:path';
import { contentHash, type ModelCapabilities } from '@quallens/contracts';
import { redactValue, type AgentMessage } from '../providers/decision.js';
import { atomicText, isMissing, managedDirectory, readBounded } from '../storage/files.js';
import { ResourceLocks } from '../storage/locks.js';
import { estimateMessagesTokens } from './tokens.js';

interface Turn { id: string; threadId?: string; question: string; answer: string; evidence: string[] }
interface Conversation { version: 1; revision: number; summary: string[]; compactedTurns: number; turns: Turn[] }
const empty = (): Conversation => ({ version: 1, revision: 0, summary: [], compactedTurns: 0, turns: [] });
const MAX_BYTES = 256 * 1024;
const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const projectPair = (turn: Turn): AgentMessage[] => [{ role: 'user', content: turn.question },
  { role: 'assistant', content: turn.answer }];
const excerpt = (text: string, limit: number) => text.length > limit
  ? `${text.slice(0, Math.floor(limit * 0.6))}…${text.slice(-Math.floor(limit * 0.4))}` : text;

/** 此文件只是模型上下文投影；完整原文、取证和隐藏推理保持原有独立边界。 */
export class ConversationContext {
  constructor(readonly root: string, readonly id: string) {
    if (!idPattern.test(id)) throw Error('CONVERSATION_ID');
  }
  private async file(create = false) {
    const folder = await managedDirectory(this.root, ['.quallens', 'agent', 'conversations'], create);
    return path.join(folder, `${this.id}.json`);
  }
  async read(): Promise<Conversation> {
    try {
      const current = JSON.parse((await readBounded(await this.file(), MAX_BYTES)).toString('utf8')) as Conversation;
      if (current?.version !== 1 || !Number.isSafeInteger(current.revision) || current.revision < 1 ||
        !Number.isSafeInteger(current.compactedTurns) || current.compactedTurns < 0 ||
        !Array.isArray(current.summary) || current.summary.length > 16 || current.summary.some(item => typeof item !== 'string' || item.length > 600) ||
        !Array.isArray(current.turns) || current.turns.length > 5 || current.turns.some(turn => !turn || !idPattern.test(turn.id) ||
          turn.threadId !== undefined && !/^[A-Za-z0-9_.:-]{1,128}$/.test(turn.threadId) ||
          typeof turn.question !== 'string' || typeof turn.answer !== 'string' ||
          !Array.isArray(turn.evidence) || turn.evidence.length > 8 || turn.evidence.some(item => typeof item !== 'string')))
        throw Error('CONVERSATION_STATE');
      return current;
    } catch (error) {
      if (isMissing(error)) return empty();
      throw error;
    }
  }
  history(state: Conversation): AgentMessage[] {
    const recent = state.turns.flatMap(projectPair);
    return state.summary.length ? [{ role: 'user', content:
      `既往会话的派生摘要（共 ${state.compactedTurns} 轮；不是新的事实，证据须重新核验）：\n${state.summary.join('\n')}` }, ...recent] : recent;
  }
  project(state: Conversation, capabilities: Pick<ModelCapabilities, 'contextTokens'>, force = false,
    upcoming = '', reserve = 8192): SessionContextUsage {
    // 32K 是历史传输约束，与提供方窗口分开；当前问题和输出也需要空间。
    const window = capabilities.contextTokens;
    const budget = window === null ? Infinity : Math.max(256, Math.floor(Math.min(window * 0.8,
      window - reserve - 1024 - estimateMessagesTokens([{ role: 'user', content: upcoming }]))));
    const before = state.compactedTurns;
    const aboveBudget = () => {
      const history = this.history(state);
      return history.length > 10 || JSON.stringify(history).length > 28_000 || estimateMessagesTokens(history) > budget;
    };
    while (state.turns.length && (aboveBudget() || force && before === state.compactedTurns)) {
      const turn = state.turns.shift()!;
      const identity = contentHash(JSON.stringify(projectPair(turn))).slice(0, 12);
      state.summary.push(excerpt(`原文记录 ${turn.threadId ?? turn.id} / ${turn.id} / ${identity}；问题：${excerpt(turn.question, 150)}；答复：${excerpt(turn.answer, 200)}；证据：${turn.evidence.join('、') || '无'}`, 600));
      state.summary = state.summary.slice(-16);
      state.compactedTurns++;
    }
    while (state.summary.length > 1 && aboveBudget()) state.summary.shift();
    if (state.summary.length && aboveBudget()) state.summary[0] = excerpt(state.summary[0]!, 180);
    return this.usage(state, window, state.compactedTurns - before);
  }
  usage(state: Conversation, windowTokens: number | null, compacted = 0): SessionContextUsage {
    return { windowTokens, estimatedTokens: estimateMessagesTokens(this.history(state)),
      compacted, compactedTurns: state.compactedTurns, retainedTurns: state.turns.length };
  }
  add(state: Conversation, turn: Turn) {
    state.turns.push(redactValue({ ...turn, question: excerpt(turn.question, 12000), answer: excerpt(turn.answer, 10000),
      evidence: turn.evidence.filter(id => /^[A-Za-z0-9-]{1,100}$/.test(id)).slice(0, 8) }) as Turn);
  }
  async save(state: Conversation) {
    await atomicText(await this.file(true), JSON.stringify({ ...state, revision: state.revision + 1 }));
  }
  async compact(capabilities: Pick<ModelCapabilities, 'contextTokens'>, signal: AbortSignal) {
    const lease = await new ResourceLocks(this.root).acquire(['agent-turn'], signal);
    try {
      const state = await this.read(), usage = this.project(state, capabilities, true);
      signal.throwIfAborted();
      if (usage.compacted) await this.save(state);
      return usage;
    } finally { await lease.release(); }
  }
}
export interface SessionContextUsage { windowTokens: number | null; estimatedTokens: number;
  compacted: number; compactedTurns: number; retainedTurns: number }
