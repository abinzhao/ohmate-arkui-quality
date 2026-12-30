import fs from 'node:fs/promises';
import path from 'node:path';
import { contentHash, stableHash, CORE_VERSION, type TextSnapshot } from '@quallens/contracts';
import { redact } from '@quallens/core';
import { composeRulesText, ConfigStore, type ProjectAgentConfig } from '../storage/config.js';
import type { ToolRegistry } from '../tools/registry.js';
import { contextReasons, privateContext, type ContextKind, type ContextMetadata, type ContextSetting } from './metadata.js';
import { memoryEnvironment } from './environment.js';
import { evolutionMemory } from '../evolution/active.js';
import { projectLearnings, type ProjectLearnings } from './learnings.js';
import { readGlobalPersonalStyle, readProjectTeamLaw, type GlobalPersonalStyle, type ProjectTeamLaw } from './agents-md.js';
import { DEFAULT_GLOBAL_MEMORY } from './default-global-memory.js';
import { clipContext, matchContext, queryIdentity, type MemoryQuery } from './relevance.js';
import { homeDirectory, projectStore, globalStylePath, projectMemoryPath, renderGroups } from './store.js';
import { memoryBudget, type MemoryBudget, type MemoryEntry, type MemoryFileReview } from './types.js';

const TEAM_LAW_LIMIT = 12 * 1024;
const PERSONAL_LIMIT = 4 * 1024;
const REFERENCE_LIMIT = 16 * 1024;
const COMPACT_TEAM_LIMIT = 6 * 1024;
const COMPACT_PERSONAL_LIMIT = 2 * 1024;
const COMPACT_REFERENCE_LIMIT = 8 * 1024;
const MINIMAL_TEAM_LIMIT = 4 * 1024;
const MINIMAL_PERSONAL_LIMIT = 1024;
const MINIMAL_REFERENCE_LIMIT = 4 * 1024;
const TINY_TEAM_LIMIT = 4 * 1024;
const TINY_PERSONAL_LIMIT = 1024;
const TINY_REFERENCE_LIMIT = 2 * 1024;

export interface ContextView {
  metadata: ContextMetadata | null; enabled: boolean; injected: boolean;
  status: 'empty' | 'active' | 'disabled' | 'needs-review'; reasons: string[];
}
export interface MemorySnapshot {
  identity: string; configRevision: number; contexts: Record<ContextKind, ContextView>;
  global: GlobalPersonalStyle & { injected: boolean };
  teamLaw: ProjectTeamLaw & { injected: boolean };
  personalStyle: { text: string; injected: boolean; truncated: boolean; usedDefault: boolean };
  projectKnowledge: { path: string; entries: MemoryEntry[]; text: string; injected: boolean; truncated: boolean; legacy: boolean;
    reconciliation?: 'needed' };
  projectFiles: { files: { path: string; hash: string; bytes: number; injected: boolean }[]; injected: boolean; truncated: boolean };
  learnings: ProjectLearnings & { injected: boolean };
  evolution?: Awaited<ReturnType<typeof evolutionMemory>>['snapshot'];
  budget: { limitBytes: number; usedBytes: number; truncated: boolean; tier: MemoryBudget['tier'];
    totalLimitBytes: number; segments: { kind: string; bytes: number; availableBytes: number; truncated: boolean }[] };
  queryHash: string;
  rulesUsage: { limitBytes: number; usedBytes: number; teamLaw: Usage; personal: Usage; project: Usage; global: Usage };
  autoExtract: boolean;
  migrationNotice: boolean;
  paths: { global: string; project: string };
}
interface Usage { bytes: number; availableBytes: number; truncated: boolean }

/** 按实际拼入的字节计量；精简档只限制规则，较小的本轮上下文仍可进一步收紧。 */
function composeRules(config: ProjectAgentConfig, projectRules: string, projectReady: boolean,
  teamLawText: string, personalText: string, tier: MemoryBudget['tier']) {
  const compact = tier === 'compact' || config.rulesLength === 'compact';
  const teamLimit = tier === 'tiny' ? TINY_TEAM_LIMIT : tier === 'minimal' ? MINIMAL_TEAM_LIMIT :
    compact ? COMPACT_TEAM_LIMIT : TEAM_LAW_LIMIT;
  const personalLimit = tier === 'tiny' ? TINY_PERSONAL_LIMIT : tier === 'minimal' ? MINIMAL_PERSONAL_LIMIT :
    compact ? COMPACT_PERSONAL_LIMIT : PERSONAL_LIMIT;
  const rulesLimit = teamLimit + personalLimit;
  const join = (...parts: string[]) => parts.filter(Boolean).join('\n\n');
  const append = (prefix: string, body: string, limit: number) =>
    clipContext(body, limit - Buffer.byteLength(prefix) - (prefix && body ? 2 : 0));
  const project = projectReady ? clipContext(projectRules, teamLimit) : '';
  const sources = append(project, teamLawText, teamLimit);
  const team = join(project, sources);
  const personalBudget = Math.min(personalLimit, rulesLimit - Buffer.byteLength(team) - (team ? 2 : 0));
  const global = config.globalRules.entries.filter(entry => entry.enabled && !privateContext(entry.text));
  const customText = join(...global.filter(entry => !entry.builtin).map(entry => entry.text));
  const defaultText = join(...global.filter(entry => entry.builtin).map(entry => entry.text));
  const custom = clipContext(customText, personalBudget);
  const style = append(custom, personalText, personalBudget);
  const defaults = append(join(custom, style), defaultText, personalBudget);
  const personal = join(custom, style, defaults);
  const text = join(team, personal) || undefined;
  const usage = (before: string, after: string, ready = true): Usage => ({ bytes: Buffer.byteLength(after),
    availableBytes: Buffer.byteLength(before), truncated: ready && Buffer.byteLength(after) < Buffer.byteLength(before) });
  return { text, usage: { limitBytes: rulesLimit, usedBytes: Buffer.byteLength(text ?? ''),
    teamLaw: usage(teamLawText, sources), personal: usage(personalText, style),
    project: usage(projectRules, project, projectReady), global: usage(join(customText, defaultText), join(custom, defaults)) },
    sources };
}

/** Single context policy for IDE, CLI and future adapters. No model can edit this store. */
export class ProjectMemory {
  constructor(readonly root: string, readonly home = homeDirectory()) {}

  async resolve(snapshots: TextSnapshot[] = [], acceptedConfig?: ProjectAgentConfig, query?: MemoryQuery): Promise<MemorySnapshot & { userContext: { memory?: string; rules?: string } }> {
    const config = acceptedConfig ?? await new ConfigStore(this.root).read();
    const files = [...new Set([...(config.memory.enabled ? Object.keys(config.memory.metadata?.sourceHashes ?? {}) : []),
      ...Object.keys(config.rules.metadata?.sourceHashes ?? {})])];
    const environment = await memoryEnvironment(this.root, config, files, snapshots);
    const tier: MemoryBudget['tier'] = query?.contextTokens !== undefined && query.contextTokens <= 8 * 1024 ? 'tiny' :
      query?.contextTokens !== undefined && query.contextTokens <= 16 * 1024 ? 'minimal' :
      query?.contextTokens !== undefined && query.contextTokens <= 32 * 1024 ? 'compact' : config.memoryConfig.budget;
    const budget = memoryBudget(tier);

    const currentFile = query?.files?.[0];
    const referenceLimit = tier === 'tiny' ? TINY_REFERENCE_LIMIT : tier === 'minimal' ? MINIMAL_REFERENCE_LIMIT :
      tier === 'compact' ? COMPACT_REFERENCE_LIMIT : REFERENCE_LIMIT;
    const projectRules = composeRulesText(config.rules);
    const ruleReasons = projectRules ? contextReasons({ text: projectRules, enabled: true,
      metadata: config.rules.metadata }, environment) : [];
    const ruleStatus: ContextView['status'] = !projectRules ? 'empty' : ruleReasons.length ? 'needs-review' : 'active';
    const team: ProjectTeamLaw = await readProjectTeamLaw(this.root, currentFile);
    const emptyGlobal: GlobalPersonalStyle = { text: '', files: [], truncated: false, usedDefault: false };
    const global = config.memoryConfig.globalMemory
      ? await readGlobalPersonalStyle(this.home, DEFAULT_GLOBAL_MEMORY) : emptyGlobal;
    const personalText = privateContext(global.text) ? '' : global.text;
    const rules = composeRules(config, projectRules, ruleStatus === 'active',
      [team.teamLawText, team.guidanceText].filter(Boolean).join('\n\n'), personalText, tier);

    const readMemory = config.memory.enabled && referenceLimit > 0;
    const projectDoc = !readMemory
      ? { path: projectMemoryPath(this.root), text: '', entries: [], meta: null, exists: false, truncated: false }
      : await projectStore(this.root).read();
    // 文件一旦存在就是事实源；清空条目后不能让旧的 config.memory.text 重新注入。
    const useLegacy = readMemory && !projectDoc.exists && Boolean(config.memory.text);
    const legacy = useLegacy;
    // 注入正文不含受管文件的标题和说明；空文件视为没有项目知识。
    const projectEntries = useLegacy ? [] : projectDoc.exists ? projectDoc.entries : [];
    const ranked = new Map<number, typeof projectEntries>();
    for (const entry of projectEntries) {
      if (entry.status !== 'active' || privateContext(entry.text + '\n' + (entry.trigger ?? ''))) continue;
      const score = entry.trigger ? matchContext(query, entry.trigger, entry.source?.files, true).score : 0;
      if (entry.trigger && !score) continue;
      const group = ranked.get(score) ?? [];
      group.push(entry);
      ranked.set(score, group);
    }
    // 先消耗高相关度条目的预算，同分组内保留原有分类与顺序。
    const projectText = useLegacy ? config.memory.text : [...ranked].sort(([a], [b]) => b - a)
      .map(([, entries]) => renderGroups(entries)).join('\n\n');
    const emptyLearnings: ProjectLearnings = { schemaVersion: 2, runs: 0, updatedAt: '', rules: [], files: [], sources: [],
      selection: { queryHash: queryIdentity(query), selected: [], skipped: 0, truncated: false } };
    const learned = readMemory ? await projectLearnings(this.root, query, snapshots) : emptyLearnings;
    const emptyEvolution = { blocks: [], snapshot: { revision: -1, enabled: false, unavailable: false, candidates: [],
      matches: [], queryHash: queryIdentity(query), identity: stableHash({ skipped: true }) } };
    const evolution = readMemory ? await evolutionMemory(this.root, config, snapshots, query) : emptyEvolution;
    const segments: MemorySnapshot['budget']['segments'] = [];
    let combined = '';
    const append = (kind: string, text: string, whole = false, limit = referenceLimit) => {
      const separator = combined ? '\n\n' : '';
      const remaining = Math.max(0, limit - Buffer.byteLength(combined + separator));
      const body = whole && Buffer.byteLength(text) > remaining ? '' : clipContext(text, remaining);
      const bytes = Buffer.byteLength(body), availableBytes = Buffer.byteLength(text);
      segments.push({ kind, bytes, availableBytes, truncated: bytes < availableBytes });
      if (body) combined += separator + body;
      return body;
    };
    const memoryReasons = config.memory.metadata ? contextReasons(config.memory, environment) :
      (privateContext(config.memory.text) || privateContext(projectText) ? ['private'] : []);
    const memoryReady = config.memory.enabled && !memoryReasons.length;
    const knowledgeText = memoryReady ? append('project-knowledge', projectText) : '';
    const learnedText = memoryReady ? append('learnings', learned.text ?? '', true) : '';
    if (memoryReady) for (const block of evolution.blocks) if (!append(`candidate:${block.id}`, block.text, true)) {
      evolution.snapshot.candidates = evolution.snapshot.candidates.filter(c => c.id !== block.id);
      const match = evolution.snapshot.matches.find(m => m.id === block.id);
      if (match) { match.selected = false; match.reason = 'budget'; }
    }
    const userContext: { memory?: string; rules?: string } = {};
    if (rules.text) userContext.rules = redact(rules.text);
    if (combined) userContext.memory = combined;
    evolution.snapshot.identity = stableHash({ ...evolution.snapshot, identity: undefined });

    const memoryHasText = Boolean(projectText || learned.text || evolution.blocks.length);
    const memoryStatus: ContextView['status'] = !config.memory.enabled ? 'disabled' : !memoryHasText ?
      (projectDoc.reconciliation ? 'needs-review' : 'empty') : memoryReasons.length ? 'needs-review' : 'active';
    const contexts = {
      memory: { metadata: config.memory.metadata ?? null, enabled: config.memory.enabled, status: memoryStatus,
        reasons: memoryReasons, injected: memoryStatus === 'active' && Boolean(userContext.memory) },
      rules: { metadata: config.rules.metadata ?? null, enabled: true, status: ruleStatus,
        reasons: ruleReasons, injected: rules.usage.project.bytes > 0 }
    };

    const projectFiles = { files: team.files.map(file => ({ ...file,
      injected: rules.sources.includes(`## ${file.path}\n`) })), injected: Boolean(rules.sources),
      truncated: team.truncated || rules.usage.teamLaw.truncated };
    const learnings = { ...learned, injected: Boolean(learnedText),
      selection: { ...learned.selection, selected: learnedText ? learned.selection.selected : [],
        skipped: learnedText ? learned.selection.skipped : learned.sources.length,
        truncated: learned.selection.truncated || Boolean(learned.text && !learnedText) } };
    const usedBytes = Buffer.byteLength(combined);
    const identity = stableHash({ configRevision: config.revision, contexts, environment, userContext,
      teamLaw: team.teamLawText, global: global.text, projectFiles, rulesUsage: rules.usage, learnings, budget: {
        limitBytes: referenceLimit, usedBytes, truncated: segments.some(s => s.truncated), segments
      }, queryHash: queryIdentity(query), evolution: evolution.snapshot });
    return {
      configRevision: config.revision, contexts, userContext,
      global: { ...global, injected: rules.usage.personal.bytes > 0 },
      teamLaw: { ...team, injected: Boolean(team.teamLawText && rules.sources) },
      personalStyle: { text: personalText, injected: rules.usage.personal.bytes > 0,
        truncated: global.truncated || rules.usage.personal.truncated, usedDefault: global.usedDefault },
      projectKnowledge: { path: projectMemoryPath(this.root), entries: projectEntries, text: projectText,
        ...(projectDoc.reconciliation ? { reconciliation: projectDoc.reconciliation } : {}),
        injected: Boolean(knowledgeText), truncated: projectDoc.truncated || knowledgeText.length < projectText.length, legacy },
      projectFiles, learnings, evolution: evolution.snapshot,
      budget: { limitBytes: referenceLimit, usedBytes, truncated: segments.some(s => s.truncated),
        tier: budget.tier, totalLimitBytes: budget.totalBytes, segments },
      queryHash: queryIdentity(query), rulesUsage: rules.usage,
      autoExtract: config.memoryConfig.autoExtract, migrationNotice: config.memoryConfig.migrationNotice,
      paths: { global: globalStylePath(this.home), project: projectMemoryPath(this.root) }, identity
    };
  }

  async review(kind: ContextKind, revision: number, files?: string[]) {
    if (!['memory', 'rules'].includes(kind)) throw Error('CONTEXT_KIND');
    const config = await new ConfigStore(this.root).read();
    return new ConfigStore(this.root).reviewContext(kind, revision, files ?? Object.keys(config[kind].metadata?.sourceHashes ?? {}));
  }

  async previewReview(kind: ContextKind, revision?: number, files?: string[]): Promise<MemoryReviewPlan> {
    if (!['memory', 'rules'].includes(kind)) throw Error('CONTEXT_KIND');
    const config = await new ConfigStore(this.root).read();
    if (revision !== undefined && revision !== config.revision) throw Error('CONFIG_CONFLICT');
    const current: ContextSetting = kind === 'memory' ? config.memory
      : { text: composeRulesText(config.rules), enabled: config.rules.entries.some(entry => entry.enabled && entry.text),
        metadata: config.rules.metadata };
    if (privateContext(current.text)) throw Error('CONTEXT_PRIVATE');
    const environment = await memoryEnvironment(this.root, config,
      files ?? Object.keys(current.metadata?.sourceHashes ?? {}), [], true);
    const store = projectStore(this.root), doc = kind === 'memory' ? await store.read() : undefined;
    const fileReview = doc && (doc.reconciliation || doc.entries.some(e => e.status === 'pending')) ? store.previewMarkdown(doc) : undefined;
    if (fileReview && (privateContext(fileReview.text) || fileReview.metadataOnly?.some(e => privateContext(e.text + '\n' + (e.trigger ?? '')))))
      throw Error('CONTEXT_PRIVATE');
    const body = { kind, revision: config.revision, scope: environment.scope, environmentHash: stableHash(environment),
      ...(fileReview ? { fileReview } : {}),
      sourceHashes: environment.sourceHashes, before: { text: current.text, metadata: current.metadata ?? null } };
    return { ...body, identity: stableHash(body) };
  }

  async registerReview(registry: ToolRegistry, raw: MemoryReviewPlan): Promise<string> {
    const plan = structuredClone(raw), { identity, ...body } = plan, root = await fs.realpath(this.root);
    if (stableHash(body) !== identity || contentHash(root) !== plan.scope) throw Error('MEMORY_STALE');
    const verify = async () => {
      const current = await this.previewReview(plan.kind, plan.revision, Object.keys(plan.sourceHashes));
      if (current.identity !== identity) throw Error('MEMORY_STALE');
    };
    await verify();
    registry.register({ id: 'memory.review', version: CORE_VERSION,
      description: `复核工程${plan.kind === 'memory' ? '记忆' : '规则'}，绑定当前SDK/规则及${Object.keys(plan.sourceHashes).length}个来源文件` +
        (plan.fileReview?.pending?.length ? `；启用预览列出的 ${plan.fileReview.pending.length} 条待确认记忆` : '') +
        (plan.fileReview?.metadataOnly?.length ? `；以正文为准，移除仅元数据保留的 ${plan.fileReview.metadataOnly.length} 条旧记录` : ''),
      inputSchema: { type: 'object', additionalProperties: false, properties: {} }, outputSchema: {},
      effect: 'install', requiredCapabilities: ['memory:write'], timeoutMs: 30000, outputLimit: 256 * 1024,
      resourceLocks: ['config-operation'] }, async (_args, signal) => {
      signal.throwIfAborted(); await verify();
      const edit = plan.fileReview;
      const config = await new ConfigStore(root).reviewContext(plan.kind, plan.revision, Object.keys(plan.sourceHashes), plan.environmentHash,
        edit ? async () => { await projectStore(root).reviewMarkdown(edit); } : undefined);
      return { data: { config, memory: await this.resolve() } };
    }, { projectRoot: root, targets: [path.join(root, '.quallens/agent/config.json'),
      ...(plan.fileReview ? [projectStore(root).file, projectStore(root).metaFile] : [])], configRevision: plan.revision,
      executableHash: stableHash({ version: CORE_VERSION, plan: plan.identity }), verify });
    return 'memory.review';
  }
}

export interface MemoryReviewPlan {
  identity: string; kind: ContextKind; revision: number; scope: string; environmentHash: string;
  fileReview?: MemoryFileReview;
  sourceHashes: Record<string, string>; before: { text: string; metadata: ContextMetadata | null };
}
