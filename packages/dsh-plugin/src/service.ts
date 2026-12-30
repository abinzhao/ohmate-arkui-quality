import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Service, type Context } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
import type { ToolRunContext } from '@deepseek-ai/dsh-tools';
import { ToolArgsError } from './schema.js';
import type { FileSystem } from '@deepseek-ai/dsh-fs';
import type { SandboxExecutionPolicy } from '@deepseek-ai/dsh-sandbox';
import type { SandboxPolicyService } from '@deepseek-ai/dsh-sandbox-policy';
import type { DshEnvironment } from '@deepseek-ai/dsh-shell';
import type {} from '@deepseek-ai/dsh-shell-env';
import type { SubprocessRuntime, SubprocessTerminalHandle } from '@deepseek-ai/dsh-subprocess';
import type { ApprovalOutcome, ApprovalService } from '@deepseek-ai/dsh-user-approval';
import type {} from '@deepseek-ai/dsh-working-directory';
import { writeResultArtifact } from './artifacts.js';
import { QuallensError } from './errors.js';
import {
  asString, envelopeFromTerminal, failureEnvelope, normalizeAppGallery, normalizeAssets, normalizeCheck, normalizeDeep,
  normalizeDesignReview, normalizeDevice, normalizeDiagnose, normalizeGovern, normalizeHeavy, normalizeQuery, normalizeScan,
  normalizeStatus, normalizeUiDesign, parseEnvelope, payloadOf, redactText, stripAnsi, truncate,
  normalizePreflight, normalizeDesignEvidence, normalizeSkillPreflight, normalizeFaultPreflight, normalizeTask,
  normalizeCrashCompare, CRASH_COMPARE_ID, isRecord,
  type CliEnvelope, type DshResult, type TaskProgressView,
} from './normalize.js';
import { findProjectRoot } from './project.js';
import { reviewPages, validPageSelectors } from './review-pages.js';
import type { GovernOperation } from './operations.js';
import { buildCommand } from './shell.js';
import { registerResultRoutes } from './routes.js';
import { clampInteger, queryArguments, requireCliValue } from './query-arguments.js';
import { isSupportedCliVersion, MAX_CLI_VERSION_EXCLUSIVE, MIN_CLI_VERSION } from './version.js';

export interface Config {
  /** Empty uses the packaged runtime; otherwise a script/executable path or PATH command. */
  cliPath?: string;
  /** Empty resolves the nearest HarmonyOS project from the session cwd. */
  projectRoot?: string;
  timeoutMs?: number;
  maxFindings?: number;
  maxArtifactBytes?: number;
  checkEnvironment?: boolean;
}

export const Config = Schema.object({
  cliPath: Schema.string().default(''),
  projectRoot: Schema.string().default(''),
  timeoutMs: Schema.number().min(5000).max(1800000).default(600000),
  maxFindings: Schema.number().min(1).max(50).default(20),
  maxArtifactBytes: Schema.number().min(1024 * 1024).max(16 * 1024 * 1024).default(8 * 1024 * 1024),
  checkEnvironment: Schema.boolean().default(false),
});

interface ResolvedConfig {
  cliPath: string;
  projectRoot: string;
  timeoutMs: number;
  maxFindings: number;
  maxArtifactBytes: number;
  checkEnvironment: boolean;
}

type CliTarget = { kind: 'script' | 'executable'; path: string };

const DESIGN_DEVICES = ['phone', 'foldable', 'tablet', 'pc', 'wearable', 'tv'] as const;
const POSTER_DEVICES = ['phone', 'tablet', 'pc'] as const;
const POSTER_THEMES = ['light', 'dark', 'both'] as const;
const LOG_LEVELS = ['D', 'I', 'W', 'E', 'F'] as const;
const HEAVY_ACTIONS = ['status', 'heap', 'compare', 'native', 'hilog', 'rawheap', 'native_stacks', 'symbolize', 'match_so'] as const;
const CHECK_MODES = ['lint', 'arkts', 'both'] as const;
/** UI design surface: the values the project's design system accepts. */
const UI_DEVICES = ['phone', 'foldable', 'tablet', 'pc'] as const;
const UI_THEMES = ['system', 'light', 'dark'] as const;
const UI_STYLES = ['native', 'spatial', 'professional', 'immersive'] as const;
const UI_PALETTES = ['harmony', 'sea-blue', 'teal', 'amber', 'coral', 'jade', 'custom'] as const;
const UI_SCOPES = ['auto', 'single', 'suite'] as const;
const UI_LOCALES = ['zh-CN', 'en'] as const;
const CRASH_MODES = ['crash', 'stack'] as const;
/** Upper bound for terminal bytes kept in memory before the tail window slides. */
const TERMINAL_OUTPUT_LIMIT = 2 * 1024 * 1024;
/** QualLens prints `请求 ID：<uuid>` on stderr before waiting for a TTY decision. */
const APPROVAL_PROMPT = /请求 ID[：:]\s*([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/;
const CRASH_REVIEW_PREVIEW = /^QL-CRASH-REVIEW:([A-Za-z0-9_-]{1,2048})\r?$/gm;

function comparePolicy(policy?: SandboxExecutionPolicy): string {
  return JSON.stringify(policy && [policy.mode, policy.workspaceRoot, policy.sessionId,
    [...(policy.additionalWritableRoots ?? [])].sort()]);
}

function crashReviewReason(output: string, requestId: string, configId: string, save: boolean): string | undefined {
  const candidates = [...output.matchAll(CRASH_REVIEW_PREVIEW)];
  if (candidates.length !== 1) return;
  try {
    const value: unknown = JSON.parse(Buffer.from(candidates[0]![1]!, 'base64url').toString('utf8'));
    if (!isRecord(value) || value.requestId !== requestId || value.configId !== configId ||
      typeof value.origin !== 'string' || value.origin.length > 300 ||
      typeof value.model !== 'string' || !/^[A-Za-z0-9_.:@/+~-]{1,200}$/.test(value.model) ||
      typeof value.samples !== 'number' || !Number.isInteger(value.samples) || value.samples < 1 || value.samples > 5) return;
    const origin = new URL(value.origin);
    if (value.origin !== origin.origin || !(origin.protocol === 'https:' ||
      origin.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(origin.hostname))) return;
    return `向 ${origin.origin}（模型：${value.model}）发送 ${value.samples} 例结构化故障证据：故障分类、关键帧结构和规则匹配依据。原始日志、源码和附件留在本地。` +
      (save ? ' 批准后保存对照报告；会话只接收摘要。' : ' 当前只读模式只返回摘要，不留档。');
  } catch { return undefined; }
}

/** QualLens CLI adapter owned by the DSH host. */
export default class QuallensService extends Service {
  static inject = ['shell', 'shellEnv', 'workingDirectory'];
  static Config = Config;

  readonly settings: ResolvedConfig;
  private readonly cli: Promise<CliTarget>;
  private version?: CliEnvelope;
  /** Most recent project root a tool call resolved; the read-only route falls back to it. */
  private lastProjectRoot?: string;
  /** Active read-only CLI calls for progress/cancel scoped to the current project. */
  private activeTasks = new Map<string, { taskId: string; operation: string; projectRoot: string;
    startedAt: number; controller: AbortController; signal: AbortSignal }>();
  private taskCounter = 0;

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'quallens');
    this.settings = {
      cliPath: config.cliPath?.trim() ?? '',
      projectRoot: config.projectRoot?.trim() ?? '',
      timeoutMs: config.timeoutMs ?? 600000,
      maxFindings: Math.min(50, Math.max(1, config.maxFindings ?? 20)),
      maxArtifactBytes: Math.min(16 * 1024 * 1024, Math.max(1024 * 1024, config.maxArtifactBytes ?? 8 * 1024 * 1024)),
      checkEnvironment: config.checkEnvironment ?? false,
    };
    this.cli = this.discoverCli();
    // The panel's cold start reads last results from disk; without an HTTP server
    // it simply keeps using the cards the conversation already rendered. The web
    // server usually activates after this service, so wait for it — a one-shot
    // probe here found nothing and every `/api/quallens/*` request fell through
    // to the host's generic 404.
    try {
      ctx.inject(['webServer'], (scope: Context) => {
        scope.effect(() => registerResultRoutes(scope, () => this.lastProjectRoot) ?? (() => {}), 'quallens: results route');
      });
    } catch { /* no HTTP server in this composition */ }
  }

  async status(exec: ToolRunContext, options: { checkEnvironment?: boolean } = {}): Promise<DshResult> {
    const version = await this.ensureVersion(exec);
    const root = await this.resolveProjectRoot(exec, false);
    const project = root ? await this.runRaw(['project', '--project', root, '--format', 'json'], exec, 30000, root) : undefined;
    const environment = root && (options.checkEnvironment ?? this.settings.checkEnvironment)
      ? await this.runRaw(['environment', 'check', '--project', root, '--format', 'json'], exec, 60000, root)
      : undefined;
    return normalizeStatus({
      version,
      ...(project ? { project } : {}),
      ...(environment ? { environment } : {}),
      ...(root ? { root } : {}),
      ...(root ? {} : { gap: '未找到 HarmonyOS 工程标记（build-profile.json5 / oh-package.json5 / hvigorfile.ts）' }),
    });
  }

  async scan(args: { scope: 'file' | 'project'; file?: string; product?: string; maxFindings?: number }, exec: ToolRunContext): Promise<DshResult> {
    const root = await this.resolveProjectRoot(exec, true);
    if (!root) throw new QuallensError('未找到 HarmonyOS 工程根', 'QUALLENS_PROJECT');
    let file: string | undefined;
    if (args.scope === 'file') {
      if (!args.file) throw new ToolArgsError(['file is required when scope=file']);
      file = await this.validateRelative(root, args.file, exec);
    } else if (args.file) {
      throw new ToolArgsError(['file is only valid when scope=file']);
    }
    const maxFindings = Math.min(50, Math.max(1, args.maxFindings ?? this.settings.maxFindings));
    const argv = ['scan', '--project', root, '--format', 'json'];
    if (file) argv.push('--file', file);
    if (args.product?.trim()) argv.push('--product', requireCliValue(args.product, 'product', 128));
    const envelope = await this.run(argv, exec, 180000, root);
    const result = normalizeScan(envelope, { root, maxFindings, scope: args.scope });
    return this.withArtifactAndLines(result, exec, root);
  }

  async query(args: {
    kind: 'docs' | 'rules';
    action: 'search' | 'catalog' | 'read';
    query?: string;
    id?: string;
    source?: 'builtin' | 'deveco';
    hash?: string;
    startLine?: number;
    endLine?: number;
    offset?: number;
    limit?: number;
  }, exec: ToolRunContext): Promise<DshResult> {
    if (args.kind === 'rules' && args.action === 'search') {
      throw new ToolArgsError(['rules search is not supported; use catalog/read']);
    }
    const cwd = await this.cwd(exec);
    const argv = queryArguments(args);
    const envelope = await this.run(argv, exec, 60000, cwd);
    return normalizeQuery(envelope, { kind: args.kind, action: args.action });
  }

  async diagnose(args: {
    product?: string;
    changedFiles?: string[];
    crashText?: string;
    faultLog?: string;
    freezeSample?: string;
    freezeProof?: string;
    artifact?: { operation: 'heap' | 'trace' | 'freeze' | 'fd'; input: string; baseline?: string };
  }, exec: ToolRunContext): Promise<DshResult> {
    const root = await this.resolveProjectRoot(exec, true);
    if (!root) throw new QuallensError('未找到 HarmonyOS 工程根', 'QUALLENS_PROJECT');
    const argv = ['diagnose', '--compact', '--project', root, '--format', 'json'];
    if (args.product?.trim()) argv.push('--product', requireCliValue(args.product, 'product', 128));
    const changed = await this.relativeList(root, args.changedFiles, exec, 'changedFiles');
    if (changed.length) argv.push('--changed', changed.join(','));
    let stdin: string | undefined;
    if (args.faultLog !== undefined && args.crashText !== undefined)
      throw new ToolArgsError(['faultLog and crashText are mutually exclusive']);
    if (args.faultLog !== undefined) argv.push('--fault-log', await this.validateRelative(root, args.faultLog, exec));
    for (const [flag, file] of [['--freeze-sample', args.freezeSample], ['--freeze-proof', args.freezeProof]] as const) {
      if (file === undefined) continue;
      if (args.faultLog === undefined && args.crashText === undefined)
        throw new ToolArgsError([`${flag} requires faultLog or crashText`]);
      argv.push(flag, await this.validateRelative(root, file, exec));
    }
    if (args.crashText !== undefined) {
      if (!args.crashText.trim()) throw new ToolArgsError(['crashText must not be empty']);
      if (Buffer.byteLength(args.crashText, 'utf8') > 32000) throw new ToolArgsError(['crashText must be at most 32000 UTF-8 bytes']);
      argv.push('--input', '-');
      stdin = args.crashText;
    }
    if (args.artifact) {
      const input = await this.validateRelative(root, args.artifact.input, exec);
      argv.push('--artifact', args.artifact.operation, '--artifact-input', input);
      if (args.artifact.baseline) argv.push('--baseline', await this.validateRelative(root, args.artifact.baseline, exec));
    }
    const envelope = await this.run(argv, exec, 600000, root, stdin === undefined ? {} : { stdin });
    const result = normalizeDiagnose(envelope, { root, maxFindings: this.settings.maxFindings });
    return this.withArtifactAndLines(result, exec, root);
  }

  async govern(args: {
    operation: GovernOperation;
    product?: string;
    changedFiles?: string[];
    report?: string;
    baseline?: string;
    archive?: string;
    baselineArchive?: string;
    locales?: string[];
  }, exec: ToolRunContext): Promise<DshResult> {
    const root = await this.resolveProjectRoot(exec, true);
    if (!root) throw new QuallensError('未找到 HarmonyOS 工程根', 'QUALLENS_PROJECT');
    const operation = args.operation;
    const supportsChanged = operation === 'impact' || operation === 'tests';
    const supportsReport = ['tests', 'privacy', 'size', 'lifecycle', 'power'].includes(operation);
    const supportsBaseline = operation === 'size' || operation === 'power';
    if (args.changedFiles && !supportsChanged) throw new ToolArgsError(['changedFiles is only supported by impact/tests']);
    if (args.report && !supportsReport) throw new ToolArgsError(['report is not supported by this operation']);
    if (args.baseline && !supportsBaseline) throw new ToolArgsError(['baseline is not supported by this operation']);
    if ((args.archive || args.baselineArchive) && operation !== 'size') throw new ToolArgsError(['archive/baselineArchive is only supported by size']);
    if (args.locales && operation !== 'accessibility') throw new ToolArgsError(['locales is only supported by accessibility']);
    const argv = ['govern', operation, '--project', root, '--format', 'json'];
    if (args.product?.trim()) argv.push('--product', requireCliValue(args.product, 'product', 128));
    if (supportsChanged) {
      const changed = await this.relativeList(root, args.changedFiles, exec, 'changedFiles');
      if (changed.length) argv.push('--changed', changed.join(','));
    }
    if (args.report && supportsReport) argv.push('--report', await this.validateRelative(root, args.report, exec));
    if (args.baseline && supportsBaseline) argv.push('--baseline', await this.validateRelative(root, args.baseline, exec));
    if (args.archive && operation === 'size') argv.push('--archive', await this.validateRelative(root, args.archive, exec));
    if (args.baselineArchive && operation === 'size') argv.push('--baseline-archive', await this.validateRelative(root, args.baselineArchive, exec));
    if (args.locales && operation === 'accessibility') argv.push('--locales', this.validateLocales(args.locales).join(','));
    const envelope = await this.run(argv, exec, 180000, root);
    const result = normalizeGovern(envelope, { root, operation, maxFindings: this.settings.maxFindings });
    return this.withArtifactAndLines(result, exec, root);
  }

  async deep(args: {
    operation: 'sourcemap' | 'freeze' | 'fd' | 'heap' | 'trace';
    input: string;
    map?: string;
    baseline?: string;
    identity?: string;
    nameCache?: string;
    nodeIds?: number[];
    pid?: number;
    frameBudgetMs?: number;
  }, exec: ToolRunContext): Promise<DshResult> {
    const root = await this.resolveProjectRoot(exec, true);
    if (!root) throw new QuallensError('未找到 HarmonyOS 工程根', 'QUALLENS_PROJECT');
    const operation = args.operation;
    const input = await this.validateRelative(root, args.input, exec);
    if (operation === 'sourcemap' && !args.map) throw new ToolArgsError(['map is required for sourcemap']);
    if (operation !== 'sourcemap' && args.map) throw new ToolArgsError(['map is only supported by sourcemap']);
    if (args.baseline && !['fd', 'heap', 'trace'].includes(operation)) throw new ToolArgsError(['baseline is only supported by fd/heap/trace']);
    if (args.nodeIds && operation !== 'heap') throw new ToolArgsError(['nodeIds is only supported by heap']);
    if ((args.pid !== undefined || args.frameBudgetMs !== undefined) && operation !== 'trace') throw new ToolArgsError(['pid/frameBudgetMs is only supported by trace']);
    if (args.nodeIds && (args.nodeIds.length > 16 || args.nodeIds.some(value => !Number.isSafeInteger(value) || value < 0))) {
      throw new ToolArgsError(['nodeIds must contain at most 16 non-negative integers']);
    }
    if (args.pid !== undefined && (!Number.isInteger(args.pid) || args.pid < 1 || args.pid > 2147483647)) {
      throw new ToolArgsError(['pid must be an integer from 1 to 2147483647']);
    }
    if (args.frameBudgetMs !== undefined && (!Number.isFinite(args.frameBudgetMs) || args.frameBudgetMs < 1 || args.frameBudgetMs > 1000)) {
      throw new ToolArgsError(['frameBudgetMs must be between 1 and 1000']);
    }
    const argv = ['deep', operation, '--project', root, '--input', input, '--format', 'json'];
    if (args.map) argv.push('--map', await this.validateRelative(root, args.map, exec));
    if (args.baseline) argv.push('--baseline', await this.validateRelative(root, args.baseline, exec));
    if (args.identity) argv.push('--identity', args.identity.slice(0, 4096));
    if (args.nameCache) argv.push('--name-cache', await this.validateRelative(root, args.nameCache, exec));
    if (args.nodeIds?.length) argv.push('--node-ids', args.nodeIds.join(','));
    if (args.pid !== undefined) argv.push('--pid', String(args.pid));
    if (args.frameBudgetMs !== undefined) argv.push('--frame-budget', String(args.frameBudgetMs));
    const envelope = await this.run(argv, exec, 180000, root);
    const result = normalizeDeep(envelope, { root, operation, maxFindings: this.settings.maxFindings });
    return this.withArtifactAndLines(result, exec, root);
  }

  /** Read-only preflight summary over code, design, AppGallery and fault evidence. */
  async preflight(args: { product?: string; appanalyzer?: string }, exec: ToolRunContext): Promise<DshResult> {
    const root = await this.resolveProjectRoot(exec, true);
    if (!root) throw new QuallensError('未找到 HarmonyOS 工程根', 'QUALLENS_PROJECT');
    const argv = ['preflight', '--project', root, '--format', 'json'];
    if (args.product?.trim()) argv.push('--product', requireCliValue(args.product, 'product', 128));
    if (args.appanalyzer?.trim()) argv.push('--appanalyzer', await this.validateRelative(root, args.appanalyzer, exec));
    const envelope = await this.run(argv, exec, 300000, root);
    const result = normalizePreflight(envelope, { root, maxFindings: this.settings.maxFindings,
      ...(args.product?.trim() ? { product: args.product.trim() } : {}) });
    return this.withArtifactAndLines(result, exec, root);
  }

  /** Design device evidence merge: read-only; never calls a device or fabricates coverage. */
  async designEvidence(args: { evidence: string; contract?: string; product?: string; pages?: string[];
    devices?: string[] }, exec: ToolRunContext): Promise<DshResult> {
    const root = await this.resolveProjectRoot(exec, true);
    if (!root) throw new QuallensError('未找到 HarmonyOS 工程根', 'QUALLENS_PROJECT');
    const evidence = await this.validateRelative(root, args.evidence, exec);
    const contract = args.contract ? await this.validateRelative(root, args.contract, exec) : undefined;
    const argv = ['design', 'preview', '--project', root, '--evidence', evidence, '--format', 'json'];
    if (contract) argv.push('--contract', contract);
    if (args.product?.trim()) argv.push('--product', requireCliValue(args.product, 'product', 128));
    const pages = this.reviewPageFilter(args.pages);
    if (pages) argv.push('--pages', pages.join(','));
    const devices = this.validateEnumList(args.devices, 'devices', DESIGN_DEVICES);
    if (devices.length) argv.push('--devices', devices.join(','));
    const envelope = await this.run(argv, exec, 180000, root);
    const result = normalizeDesignEvidence(envelope, { root, maxFindings: this.settings.maxFindings, evidence, pages,
      ...(contract ? { contract } : {}) });
    return this.withArtifactAndLines(result, exec, root);
  }

  /** Skill and AgentCard material preflight: static checklist only, no skill execution. */
  async skillPreflight(args: { path?: string }, exec: ToolRunContext): Promise<DshResult> {
    const root = await this.resolveProjectRoot(exec, true);
    if (!root) throw new QuallensError('未找到 HarmonyOS 工程根', 'QUALLENS_PROJECT');
    const relative = args.path?.trim() || '.';
    await this.validateRelative(root, relative, exec);
    const target = path.resolve(root, relative);
    const envelope = await this.run(['skill', 'inspect', target, '--format', 'json'], exec, 120000, root);
    const result = normalizeSkillPreflight(envelope, { root, path: relative, maxFindings: this.settings.maxFindings });
    return this.withArtifactAndLines(result, exec, root);
  }

  /** Built-in fault rule catalog preflight; never diagnoses or picks a root cause. */
  async faultPreflight(args: { query?: string; classification?: 'mechanism' | 'signal' | 'faultClassification' | 'staticRisk' | 'procedure' },
    exec: ToolRunContext): Promise<DshResult> {
    const root = await this.resolveProjectRoot(exec, true);
    if (!root) throw new QuallensError('未找到 HarmonyOS 工程根', 'QUALLENS_PROJECT');
    const query = args.query?.trim().slice(0, 120);
    const envelope = await this.run(['rules', 'catalog', '--offset', '0', '--limit', '100', '--format', 'json'],
      exec, 60000, root);
    const result = normalizeFaultPreflight(envelope, { root, maxFindings: this.settings.maxFindings,
      ...(query ? { query } : {}), ...(args.classification ? { classification: args.classification } : {}) });
    return this.withArtifactAndLines(result, exec, root);
  }

  /** 模型复核只在当前沙箱内通过真实终端转发当次批准。 */
  async crashCompare(args: { action: string; input?: string; manifest?: string; model?: string; reportId?: string },
    exec: ToolRunContext): Promise<DshResult> {
    const unavailable = (code: string) => normalizeCrashCompare(failureEnvelope(code, ''));
    try {
      exec.signal.throwIfAborted();
      const root = await this.resolveProjectRoot(exec, true);
      if (!root) return unavailable('CRASH_COMPARE_INPUT');
      const version = payloadOf(await this.ensureVersion(exec));
      const capabilities = isRecord(version) && Array.isArray(version.capabilities) ? version.capabilities : [];
      const v2 = capabilities.includes('crash-compare/v2');
      if (!v2 && !capabilities.includes('crash-compare/v1'))
        return unavailable('QUALLENS_COMPARE_UNSUPPORTED');
      if (args.action === 'show') {
        if (!args.reportId || !CRASH_COMPARE_ID.test(args.reportId) || args.input !== undefined ||
          args.manifest !== undefined || args.model !== undefined) return unavailable('CRASH_COMPARE_REPORT');
        const envelope = await this.runRaw(['crash', 'compare', 'show', args.reportId, '--project', root, '--format', 'json'], exec, 30000, root);
        if (exec.signal.aborted) return unavailable('TASK_CANCELLED');
        const result = normalizeCrashCompare(envelope);
        return result.details.reportId !== undefined && result.details.reportId !== args.reportId
          ? unavailable('CRASH_COMPARE_REPORT') : result;
      }
      const model = args.model;
      if (args.action !== 'run' || args.reportId !== undefined || (args.input === undefined) === (args.manifest === undefined) ||
        (!v2 && model === undefined) || (model !== undefined &&
          (typeof model !== 'string' || !/^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,127}$/.test(model)))) return unavailable('CRASH_COMPARE_INPUT');
      const policy = this.resolveSandboxPolicy(exec);
      if (v2 ? !policy || Boolean(model && (!exec.agent || !this.ctx.get('approval') ||
        typeof this.ctx.get('subprocess')?.spawnTerminal !== 'function' ||
        policy.mode !== 'danger-full-access' && typeof this.ctx.get('sandbox')?.confine !== 'function'))
        : (policy && policy.mode !== 'danger-full-access') || !exec.agent || !this.ctx.get('approval') ||
          typeof this.ctx.get('subprocess')?.spawnTerminal !== 'function') return unavailable('QUALLENS_COMPARE_HOST');
      const selected = args.input ?? args.manifest!;
      if (!selected || selected.length > 4096 || path.isAbsolute(selected) ||
        /[\\\x00-\x1f\x7f]/.test(selected) || selected.startsWith('-')) return unavailable('CRASH_COMPARE_INPUT');
      const input = await this.validateRelative(root, selected, exec);
      const controller = new AbortController(), signal = AbortSignal.any([exec.signal, controller.signal]);
      if (signal.aborted) return unavailable('TASK_CANCELLED');
      const taskId = `task-${++this.taskCounter}`;
      this.activeTasks.set(taskId, { taskId, operation: 'crash compare', projectRoot: path.resolve(root),
        startedAt: Date.now(), controller, signal });
      try {
        const argsBase = ['crash', 'compare', args.input !== undefined ? '--input' : '--manifest', input,
          '--project', root, '--format', 'json', '--compact'];
        if (v2 && policy) {
          const save = policy.mode !== 'read-only';
          argsBase.push('--dsh-review', ...(save ? ['--save'] : []));
          const scope = { ...exec, signal };
          const result = model
            ? await this.runWithApproval([...argsBase, '--model', model], scope, 320000, root, '',
              'quallens_crash_compare', { policy, model, save })
            : await this.runRaw(argsBase, scope, 90000, root);
          return signal.aborted ? unavailable('TASK_CANCELLED') : normalizeCrashCompare(result);
        }
        const result = await this.runWithApproval(
          [...argsBase, '--model', model!, '--dsh-approval', '--save'],
          { ...exec, signal }, 550000, root,
          `对照工程 ${root} 的 ${input}，仅使用本机模型 ${model}。最多 5 例，批准后最多 5 分钟；会话只接收摘要。`,
          'quallens_crash_compare');
        return signal.aborted ? unavailable('TASK_CANCELLED') : normalizeCrashCompare(result);
      } catch {
        return unavailable(signal.aborted ? 'TASK_CANCELLED' : 'QUALLENS_COMPARE_FAILED');
      } finally { this.activeTasks.delete(taskId); }
    } catch {
      return unavailable(exec.signal.aborted ? 'TASK_CANCELLED' : 'QUALLENS_COMPARE_FAILED');
    }
  }

  /** Read-only progress and task-scoped cancel for active work in the current project. */
  async taskControl(args: { action: 'progress' | 'cancel'; taskId?: string }, exec: ToolRunContext): Promise<DshResult> {
    const root = await this.resolveProjectRoot(exec, true);
    if (!root) throw new QuallensError('未找到 HarmonyOS 工程根', 'QUALLENS_PROJECT');
    const projectRoot = path.resolve(root);
    const visible = (): TaskProgressView[] => [...this.activeTasks.values()]
      .filter(task => path.resolve(task.projectRoot) === projectRoot)
      .map(task => ({ taskId: task.taskId, operation: task.operation, projectRoot: task.projectRoot,
        startedAt: new Date(task.startedAt).toISOString(), elapsedMs: Math.max(0, Date.now() - task.startedAt),
        status: task.signal.aborted ? 'cancelling' : 'running' }));
    if (args.action === 'progress') return normalizeTask({ action: 'progress', root, tasks: visible() });
    const taskId = args.taskId?.trim();
    if (!taskId) throw new ToolArgsError(['taskId is required when action=cancel']);
    const task = this.activeTasks.get(taskId);
    if (!task || path.resolve(task.projectRoot) !== projectRoot) {
      return normalizeTask({ action: 'cancel', root, tasks: visible(), taskId, reason: 'TASK_NOT_FOUND' });
    }
    task.controller.abort(Error('CANCELLED_BY_USER'));
    return normalizeTask({ action: 'cancel', root, tasks: visible(), taskId, cancelRequested: true });
  }

  /** H7 design review over the current product; artifacts stay in the managed QualLens store. */
  async designReview(args: {
    product?: string;
    pages?: string[];
    devices?: string[];
  }, exec: ToolRunContext): Promise<DshResult> {
    const root = await this.resolveProjectRoot(exec, true);
    if (!root) throw new QuallensError('未找到 HarmonyOS 工程根', 'QUALLENS_PROJECT');
    const argv = ['design', 'preview', '--project', root, '--format', 'json'];
    if (args.product?.trim()) argv.push('--product', requireCliValue(args.product, 'product', 128));
    const pages = this.reviewPageFilter(args.pages);
    if (pages) argv.push('--pages', pages.join(','));
    const devices = this.validateEnumList(args.devices, 'devices', DESIGN_DEVICES);
    if (devices.length) argv.push('--devices', devices.join(','));
    const envelope = await this.run(argv, exec, 180000, root);
    const result = normalizeDesignReview(envelope, { root, maxFindings: this.settings.maxFindings, pages });
    return this.withArtifactAndLines(result, exec, root);
  }

  /** AppGallery precheck, rule catalog, and single-rule lookup. Never enables the model review. */
  async appGallery(args: {
    action: 'check' | 'rules' | 'rule';
    id?: string;
    offset?: number;
    limit?: number;
    metadata?: string;
    privacyPolicy?: string;
    screenshots?: string[];
    portfolio?: string;
    artifact?: string;
    output?: string;
    product?: string;
    includeDevelopmentModules?: boolean;
  }, exec: ToolRunContext): Promise<DshResult> {
    const action = args.action;
    const maxFindings = this.settings.maxFindings;
    if (action === 'rules') {
      const cwd = await this.cwd(exec);
      const offset = clampInteger(args.offset, 0, 10000, 0);
      const limit = clampInteger(args.limit, 1, 100, 40);
      const envelope = await this.run(['appgallery', 'rules', '--offset', String(offset), '--limit', String(limit), '--format', 'json'],
        exec, 60000, cwd);
      return normalizeAppGallery(envelope, { root: cwd, action, maxFindings });
    }
    if (action === 'rule') {
      const id = args.id?.trim();
      if (!id) throw new ToolArgsError(['id is required for appgallery rule']);
      if (!/^AG-[A-Z]{2,8}-[0-9]{1,3}$/.test(id)) throw new ToolArgsError(['id must look like AG-PR-02']);
      const cwd = await this.cwd(exec);
      const envelope = await this.run(['appgallery', 'rule', id, '--format', 'json'], exec, 60000, cwd);
      return normalizeAppGallery(envelope, { root: cwd, action, maxFindings });
    }
    const root = await this.resolveProjectRoot(exec, true);
    if (!root) throw new QuallensError('未找到 HarmonyOS 工程根', 'QUALLENS_PROJECT');
    const argv = ['appgallery', 'check', '--project', root, '--format', 'json'];
    for (const [flag, value] of [['--metadata', args.metadata], ['--privacy-policy', args.privacyPolicy],
      ['--portfolio', args.portfolio], ['--artifact', args.artifact]] as const) {
      if (value === undefined) continue;
      argv.push(flag, await this.validateRelative(root, value, exec));
    }
    const screenshots = await this.relativePaths(root, args.screenshots, exec, 'screenshots', 20);
    if (args.screenshots !== undefined && !screenshots.length) throw new ToolArgsError(['screenshots must not be empty']);
    if (screenshots.length) argv.push('--screenshots', screenshots.join(','));
    if (args.output !== undefined) argv.push('--output', await this.validateRelative(root, args.output, exec));
    if (args.product?.trim()) argv.push('--product', requireCliValue(args.product, 'product', 128));
    if (args.includeDevelopmentModules === true) argv.push('--include-development-modules');
    const envelope = await this.run(argv, exec, 180000, root);
    const result = normalizeAppGallery(envelope, { root, action, maxFindings });
    return this.withArtifactAndLines(result, exec, root);
  }

  /** Poster generation and poster validation. Poster output is an explicit project-relative directory. */
  async assets(args: {
    action: 'poster' | 'validate';
    shots?: string[];
    darkShots?: string[];
    title?: string;
    subtitle?: string;
    cta?: string;
    annotations?: string[];
    fontScale?: number;
    theme?: string;
    devices?: string[];
    brand?: { accent?: string; surface?: string; text?: string; fontFamily?: string; logo?: string; logoLight?: string; logoDark?: string };
    locale?: string;
    output?: string;
  }, exec: ToolRunContext): Promise<DshResult> {
    const root = await this.resolveProjectRoot(exec, true);
    if (!root) throw new QuallensError('未找到 HarmonyOS 工程根', 'QUALLENS_PROJECT');
    const action = args.action;
    const theme = this.validateEnumList(args.theme === undefined ? undefined : [args.theme], 'theme', POSTER_THEMES)[0] ?? 'both';
    const argv = ['assets', action, '--project', root, '--format', 'json', '--theme', theme];
    let shots = await this.relativePaths(root, args.shots, exec, 'shots', 20);
    // Validation is a second pass over the poster that just ran, so an explicit
    // `shots` is redundant: reuse the screenshots the last poster consumed.
    const autoShots = action === 'validate' && !shots.length;
    if (autoShots) shots = await this.discoverPosterShots(root, args.output?.trim() || '.quallens/dsh/assets');
    const darkShots = await this.relativePaths(root, args.darkShots, exec, 'darkShots', 20);
    if (shots.length) argv.push('--shots', shots.join(','));
    if (darkShots.length) argv.push('--dark-shots', darkShots.join(','));
    const devices = this.validateEnumList(args.devices, 'devices', POSTER_DEVICES);
    if (devices.length) argv.push('--devices', devices.join(','));
    for (const [flag, value, label] of [['--title', args.title, 'title'], ['--subtitle', args.subtitle, 'subtitle'],
      ['--cta', args.cta, 'cta']] as const) {
      if (value !== undefined) argv.push(flag, this.boundText(value, label, 160));
    }
    const annotations = this.validateTextList(args.annotations, 'annotations', 10, 160);
    if (annotations.length) argv.push('--annotations', annotations.join(','));
    if (args.fontScale !== undefined) {
      if (!Number.isFinite(args.fontScale) || args.fontScale < 0.8 || args.fontScale > 2) {
        throw new ToolArgsError(['fontScale must be between 0.8 and 2']);
      }
      argv.push('--font-scale', String(args.fontScale));
    }
    if (args.brand) {
      for (const [flag, value, label] of [['--accent', args.brand.accent, 'brand.accent'],
        ['--surface', args.brand.surface, 'brand.surface'], ['--text', args.brand.text, 'brand.text']] as const) {
        if (value !== undefined) argv.push(flag, this.validateColor(value, label));
      }
      if (args.brand.fontFamily !== undefined) argv.push('--font', this.boundText(args.brand.fontFamily, 'brand.fontFamily', 120));
      for (const [flag, value, label] of [['--logo', args.brand.logo, 'brand.logo'],
        ['--logo-light', args.brand.logoLight, 'brand.logoLight'], ['--logo-dark', args.brand.logoDark, 'brand.logoDark']] as const) {
        if (value !== undefined) argv.push(flag, await this.validateRelative(root, value, exec));
      }
    }
    // Poster copy accepts only the two locales the asset renderer knows; the
    // HarmonyOS `locales` pattern used by the accessibility report rejects a
    // hyphen, so it cannot be reused here.
    if (args.locale !== undefined) {
      const locale = typeof args.locale === 'string' ? args.locale.trim() : '';
      if (locale !== 'zh-CN' && locale !== 'en') throw new ToolArgsError(['locale must be zh-CN or en']);
      argv.push('--locale', locale);
    }
    if (action === 'validate') {
      if (args.output !== undefined) throw new ToolArgsError(['output is only supported by poster']);
    } else {
      const output = await this.validateRelative(root, args.output?.trim() || '.quallens/dsh/assets', exec);
      argv.push('--output', output);
    }
    const envelope = await this.run(argv, exec, action === 'poster' ? 300000 : 120000, root);
    const result = normalizeAssets(envelope, { root, action, maxFindings: this.settings.maxFindings });
    if (autoShots) {
      result.summary = `${result.summary}（未指定 shots，已复用上次海报的 ${shots.length} 张输入截图）`;
      result.details = { ...result.details, shots, shotsSource: 'auto' };
    }
    return this.withArtifactAndLines(result, exec, root);
  }

  /**
   * Find the screenshots the last poster run consumed.
   *
   * The poster writes a manifest beside its renders, and its `artifacts` list
   * names the exact inputs with their hashes; without one, the copied `inputs`
   * folder is the next best evidence.
   * @param root - project root.
   * @param output - poster output directory, project-relative.
   * @returns up to 20 project-relative screenshot paths.
   */
  private async discoverPosterShots(root: string, output: string): Promise<string[]> {
    const directory = path.join(root, output);
    const manifest = await fs.readFile(path.join(directory, 'poster-manifest.json'), 'utf8').catch(() => undefined);
    if (manifest) {
      try {
        const parsed = JSON.parse(manifest) as { artifacts?: { role?: string; path?: string }[] };
        const listed = (Array.isArray(parsed?.artifacts) ? parsed.artifacts : [])
          .filter(item => item?.role === 'screenshot' && typeof item?.path === 'string')
          .map(item => path.relative(root, path.resolve(root, item.path!)).split(path.sep).join('/'))
          .filter(Boolean);
        if (listed.length) return listed.slice(0, 20);
      } catch { /* an unreadable manifest falls back to the inputs folder */ }
    }
    const inputs = path.join(directory, 'inputs');
    const entries = await fs.readdir(inputs, { withFileTypes: true }).catch(() => []);
    const prefix = output.replace(/[\\/]+$/, '');
    return entries.filter(entry => entry.isFile() && /\.png$/i.test(entry.name))
      .map(entry => `${prefix}/inputs/${entry.name}`).sort().slice(0, 20);
  }

  /**
   * Render a HarmonyOS-style UI design from a model-authored structure.
   *
   * The model names pages, sections and items; the project's own design system
   * turns that into the preview HTML, the explanation document and the spec, so
   * no model text ever becomes markup. A request that carries no structure is
   * answered with the missing fields and a fill-in template instead.
   */
  async uiDesign(args: {
    requirement?: string;
    scope?: string;
    devices?: string[];
    theme?: string;
    style?: string;
    palette?: string;
    locale?: string;
    spec?: unknown;
    document?: unknown;
    parentDesignId?: string;
  }, exec: ToolRunContext): Promise<DshResult> {
    const root = await this.resolveProjectRoot(exec, true);
    if (!root) throw new QuallensError('未找到 HarmonyOS 工程根', 'QUALLENS_PROJECT');
    const options = {
      palette: this.validateEnumList(args.palette === undefined ? undefined : [args.palette], 'palette', UI_PALETTES)[0] ?? 'harmony',
      theme: this.validateEnumList(args.theme === undefined ? undefined : [args.theme], 'theme', UI_THEMES)[0] ?? 'system',
      style: this.validateEnumList(args.style === undefined ? undefined : [args.style], 'style', UI_STYLES)[0] ?? 'native',
      devices: this.validateEnumList(args.devices, 'devices', UI_DEVICES).slice(0, 4),
      scope: this.validateEnumList(args.scope === undefined ? undefined : [args.scope], 'scope', UI_SCOPES)[0] ?? 'auto',
      pageType: 'auto',
      locale: this.validateEnumList(args.locale === undefined ? undefined : [args.locale], 'locale', UI_LOCALES)[0] ?? 'zh-CN',
    };
    if (!options.devices.length) options.devices = ['phone'];
    const requirement = typeof args.requirement === 'string' ? this.boundText(args.requirement, 'requirement', 4000) : '';
    const parentDesignId = args.parentDesignId === undefined ? undefined : this.requireText(args.parentDesignId, 'parentDesignId', 128);
    if (parentDesignId && !/^[A-Za-z0-9-]{8,128}$/.test(parentDesignId)) {
      throw new ToolArgsError(['parentDesignId must be a design id returned by this tool']);
    }
    const payload: Record<string, unknown> = { options, ...(parentDesignId ? { parentDesignId } : {}) };
    if (args.spec !== undefined) payload.spec = args.spec;
    if (args.document !== undefined) payload.document = args.document;
    if (!args.spec && !args.document) {
      const envelope = await this.run(['design', 'brief', '--project', root, '--input', '-', '--format', 'json'],
        exec, 60000, root, { stdin: JSON.stringify({ requirement, options }) });
      return normalizeUiDesign(envelope, { root, action: 'brief' });
    }
    const envelope = await this.run(['design', 'generate', '--project', root, '--input', '-', '--format', 'json'],
      exec, 180000, root, { stdin: JSON.stringify(payload) });
    const result = normalizeUiDesign(envelope, { root, action: 'generate' });
    return this.withArtifactAndLines(result, exec, root);
  }

  /** Local heavy analysis; every input must be an existing project-relative artifact. */
  async heavy(args: {
    action: 'status' | 'heap' | 'compare' | 'native' | 'hilog' | 'rawheap' | 'native_stacks' | 'symbolize' | 'match_so';
    input?: string;
    baseline?: string;
    mode?: string;
    database?: string;
    map?: string;
    nodeIds?: number[];
    offset?: string;
    buildId?: string;
  }, exec: ToolRunContext): Promise<DshResult> {
    const root = await this.resolveProjectRoot(exec, true);
    if (!root) throw new QuallensError('未找到 HarmonyOS 工程根', 'QUALLENS_PROJECT');
    const action = args.action;
    const argv = ['heavy', action.replace('_', '-'), '--project', root, '--format', 'json'];
    const maxFindings = this.settings.maxFindings;
    if (action === 'status') {
      if (args.input !== undefined || args.baseline !== undefined || args.database !== undefined ||
        args.map !== undefined || args.nodeIds !== undefined || args.offset !== undefined || args.buildId !== undefined) {
        throw new ToolArgsError(['heavy status does not accept inputs']);
      }
      const envelope = await this.run(argv, exec, 60000, root);
      return normalizeHeavy(envelope, { root, action });
    }
    if (!args.input) throw new ToolArgsError(['input is required for heavy analysis']);
    argv.push('--input', await this.validateRelative(root, args.input, exec));
    if (action === 'compare') {
      if (!args.baseline) throw new ToolArgsError(['baseline is required for compare']);
      const mode = args.mode === undefined ? 'standard' : this.validateEnumList([args.mode], 'mode', ['standard', 'experimental'] as const)[0];
      argv.push('--baseline', await this.validateRelative(root, args.baseline, exec), '--analysis-mode', mode);
    } else if (args.baseline !== undefined) {
      throw new ToolArgsError(['baseline is only supported by compare']);
    }
    if (action === 'heap') {
      const mode = args.mode === undefined ? 'single' : this.validateEnumList([args.mode], 'mode', ['single', 'batch', 'multi'] as const)[0];
      argv.push('--analysis-mode', mode);
    } else if (action !== 'compare' && args.mode !== undefined) {
      throw new ToolArgsError(['mode is only supported by heap/compare']);
    }
    if (action === 'native_stacks') {
      if (!args.database || !args.map || !args.nodeIds?.length) {
        throw new ToolArgsError(['database, map and nodeIds are required for native_stacks']);
      }
      if (args.nodeIds.length > 64 || args.nodeIds.some(value => !Number.isSafeInteger(value) || value < 0)) {
        throw new ToolArgsError(['nodeIds must contain at most 64 non-negative integers']);
      }
      argv.push('--database', await this.validateRelative(root, args.database, exec),
        '--map', await this.validateRelative(root, args.map, exec), '--node-ids', args.nodeIds.join(','));
    } else if (args.database !== undefined || args.map !== undefined || args.nodeIds !== undefined) {
      throw new ToolArgsError(['database/map/nodeIds are only supported by native_stacks']);
    }
    if (action === 'symbolize') {
      if (!args.offset || !/^(?:0x)?[0-9a-fA-F]{1,16}$/.test(args.offset.trim())) {
        throw new ToolArgsError(['offset must be a hexadecimal address such as 0x1a2b']);
      }
      argv.push('--offset', args.offset.trim());
    } else if (args.offset !== undefined) {
      throw new ToolArgsError(['offset is only supported by symbolize']);
    }
    if (action === 'match_so') {
      if (!args.buildId || !/^[0-9a-fA-F]{8,64}$/.test(args.buildId.trim())) {
        throw new ToolArgsError(['buildId must be 8–64 hexadecimal characters']);
      }
      argv.push('--build-id', args.buildId.trim());
    } else if (args.buildId !== undefined) {
      throw new ToolArgsError(['buildId is only supported by match_so']);
    }
    const envelope = await this.run(argv, exec, 210000, root);
    return normalizeHeavy(envelope, { root, action });
  }

  /** Official DevEco static check and API compatibility locations (read-only). */
  async check(args: {
    action: 'official' | 'compat';
    path?: string;
    mode?: string;
    sourceVersion?: string;
    targetVersion?: string;
  }, exec: ToolRunContext): Promise<DshResult> {
    const root = await this.resolveProjectRoot(exec, true);
    if (!root) throw new QuallensError('未找到 HarmonyOS 工程根', 'QUALLENS_PROJECT');
    const maxFindings = this.settings.maxFindings;
    if (args.action === 'compat') {
      if (args.path !== undefined || args.mode !== undefined) {
        throw new ToolArgsError(['path/mode are only supported by the official check']);
      }
      const sourceVersion = this.requireText(args.sourceVersion, 'sourceVersion', 80);
      const targetVersion = this.requireText(args.targetVersion, 'targetVersion', 80);
      const envelope = await this.run(['check', 'compat', '--project', root, '--format', 'json',
        '--source-version', sourceVersion, '--target-version', targetVersion], exec, 180000, root,
        { env: { HOME: await this.checkHome(root) }, fullAccess: true });
      return this.withArtifactAndLines(normalizeCheck(envelope, { root, action: 'compat', maxFindings }), exec, root);
    }
    if (args.sourceVersion !== undefined || args.targetVersion !== undefined) {
      throw new ToolArgsError(['sourceVersion/targetVersion are only supported by compat']);
    }
    const argv = ['check', '--project', root, '--format', 'json'];
    if (args.path !== undefined) argv.push('--path', await this.validateRelative(root, args.path, exec));
    if (args.mode !== undefined) {
      argv.push('--check-mode', this.validateEnumList([args.mode], 'mode', CHECK_MODES)[0]);
    }
    // The official linter spawns its own helpers; the file sandbox denies that exec. HOME is
    // redirected into the project so the only writes stay inside the workspace.
    const envelope = await this.run(argv, exec, 180000, root,
      { env: { HOME: await this.checkHome(root) }, fullAccess: true });
    return this.withArtifactAndLines(normalizeCheck(envelope, { root, action: 'official', maxFindings }), exec, root);
  }

  /** Device inspection and device-mutating capture. Mutating actions need DSH approval and a real PTY. */
  async device(args: {
    action: 'list' | 'emulator_list' | 'capture' | 'emulator_start' | 'emulator_stop' | 'logs' | 'crash_collect' | 'crash_analyze';
    name?: string;
    path?: string;
    mode?: string;
    limit?: number;
    device?: string;
    labels?: string[];
    launch?: boolean;
    reinstall?: boolean;
    bundle?: string;
    tail?: number;
    level?: string;
    fromSeconds?: number;
    toSeconds?: number;
    followSeconds?: number;
    maxFaultLogs?: number;
  }, exec: ToolRunContext): Promise<DshResult> {
    const action = args.action;
    const maxFindings = this.settings.maxFindings;
    const root = action === 'list' || action === 'emulator_list'
      ? (await this.resolveProjectRoot(exec, false)) ?? await this.cwd(exec)
      : await this.resolveProjectRoot(exec, true);
    if (!root) throw new QuallensError('未找到 HarmonyOS 工程根', 'QUALLENS_PROJECT');
    if (action === 'list' || action === 'emulator_list') {
      const argv = action === 'list' ? ['device', 'list'] : ['emulator', 'list'];
      const envelope = await this.run([...argv, '--project', root, '--format', 'json'], exec, 60000, root);
      return this.withArtifactAndLines(normalizeDevice(envelope, { root, action, maxFindings }), exec, root,
        { file: `device-${action.replace(/_/g, '-')}`, mirror: 'device' });
    }
    if (action === 'capture') {
      const device = args.device === undefined ? undefined : this.requireText(args.device, 'device', 128);
      const labels = this.validateTextList(args.labels, 'labels', 8, 64);
      const argv = ['device', 'capture', '--project', root, '--format', 'json',
        ...(device ? ['--device', device] : []), ...(labels.length ? ['--labels', labels.join(',')] : []),
        ...(args.launch === false ? ['--no-launch'] : []),
        ...(args.reinstall === true ? ['--reinstall'] : []), '--apply'];
      const envelope = await this.runWithApproval(argv, exec, 300000, root,
        'QualLens 将在设备或模拟器上启动应用并抓取海报截图。', 'quallens_device');
      return this.withArtifactAndLines(normalizeDevice(envelope, { root, action, maxFindings }), exec, root,
        { file: 'device-capture', mirror: 'device' });
    }
    if (action === 'emulator_start' || action === 'emulator_stop') {
      const name = this.requireText(args.name, 'name', 200);
      const argv = ['emulator', action === 'emulator_start' ? 'start' : 'stop', '--name', name,
        '--apply', '--project', root, '--format', 'json'];
      const envelope = await this.runWithApproval(argv, exec, 300000, root,
        `QualLens 将${action === 'emulator_start' ? '启动' : '停止'}模拟器 ${name}；该动作会改变本机模拟器状态。`);
      return this.withArtifactAndLines(normalizeDevice(envelope, { root, action, maxFindings }), exec, root,
        { file: `device-${action.replace(/_/g, '-')}`, mirror: 'device' });
    }
    if (action === 'crash_analyze') {
      if (args.device !== undefined || args.bundle !== undefined || args.name !== undefined) {
        throw new ToolArgsError(['crash_analyze only accepts path/mode/limit']);
      }
      const file = await this.validateRelative(root, this.requireText(args.path, 'path', 1024), exec);
      const mode = this.validateEnumList(args.mode === undefined ? undefined : [args.mode], 'mode', CRASH_MODES)[0] ?? 'crash';
      const envelope = await this.run(['crash', 'analyze', '--path', file, '--mode', mode,
        '--limit', String(clampInteger(args.limit, 1, 100, 20)), '--project', root, '--format', 'json'],
        exec, 180000, root);
      return this.withArtifactAndLines(normalizeDevice(envelope, { root, action, maxFindings }), exec, root,
        { file: `device-${action.replace(/_/g, '-')}`, mirror: 'device' });
    }
    const device = this.requireText(args.device, 'device', 128);
    const bundle = this.requireText(args.bundle, 'bundle', 200);
    if (action === 'logs') {
      const level = this.validateEnumList(args.level === undefined ? undefined : [args.level], 'level', LOG_LEVELS)[0] ?? 'I';
      const followSeconds = clampInteger(args.followSeconds, 0, 300, 0);
      const argv = ['logs', '--device', device, '--bundle', bundle, '--level', level,
        '--tail', String(clampInteger(args.tail, 1, 2000, 200)),
        '--from', String(clampInteger(args.fromSeconds, 1, 86400, 60)),
        '--to', String(clampInteger(args.toSeconds, 0, 86399, 0)),
        '--follow', String(followSeconds), '--apply', '--project', root, '--format', 'json'];
      const envelope = await this.runWithApproval(argv, exec, 120000 + followSeconds * 1000, root,
        `QualLens 将采集设备 ${device} 上 ${bundle} 的脱敏日志（持续观察 ${followSeconds}s）。`);
      return this.withArtifactAndLines(normalizeDevice(envelope, { root, action, maxFindings }), exec, root,
        { file: `device-${action.replace(/_/g, '-')}`, mirror: 'device' });
    }
    const fromSeconds = clampInteger(args.fromSeconds, 1, 86400, 600);
    const toSeconds = clampInteger(args.toSeconds, 0, 86399, 0);
    if (toSeconds >= fromSeconds) throw new ToolArgsError(['--to must be less than --from']);
    const argv = ['crash', 'collect', '--device', device, '--bundle', bundle,
      '--max-faultlogs', String(clampInteger(args.maxFaultLogs, 1, 8, 4)),
      '--from', String(fromSeconds), '--to', String(toSeconds),
      '--apply', '--project', root, '--format', 'json'];
    const envelope = await this.runWithApproval(argv, exec, 300000, root,
      `QualLens 将从设备 ${device} 拉取 ${bundle} 的 faultlog/hilog 并生成复现报告。`);
    let result = normalizeDevice(envelope, { root, action, maxFindings });
    // A capture that found a faultlog is only half the answer: parse the newest
    // one now, so the reader gets the top project frame in the same turn.
    if ((result.counts.faultlogs ?? 0) > 0) {
      const directory = typeof result.details.outputDir === 'string' ? result.details.outputDir : '';
      const newest = result.items.find(item => item.source === 'faultlog')?.id;
      const file = directory && newest ? path.join(directory, newest) : '';
      if (file) {
        try {
          const analysisEnvelope = await this.run(
            ['crash', 'analyze', '--path', path.relative(root, file).split(path.sep).join('/'), '--format', 'json'],
            exec, 120000, root);
          const analysis = normalizeDevice(analysisEnvelope, { root, action: 'crash_analyze', maxFindings });
          result = {
            ...result,
            details: { ...result.details, analysis: { status: analysis.status, summary: analysis.summary,
              counts: analysis.counts, topProjectFrame: analysis.details.topProjectFrame ?? null,
              gaps: analysis.gaps.slice(0, 4) } },
            nextActions: ['已自动解析最新 faultlog；核对顶层工程帧是否指向本次改动，解析成功不等于根因已修复'],
          };
        } catch { /* a failed parse leaves the capture result as it was */ }
      }
    }
    return this.withArtifactAndLines(result, exec, root,
        { file: `device-${action.replace(/_/g, '-')}`, mirror: 'device' });
  }

  /**
   * Run one `--apply` CLI action inside a real terminal so the CLI's own TTY gate can be
   * satisfied: DSH asks the user first, and only `allowed-once` is relayed as
   * `approve <requestId>`. The CLI request id is scraped from the PTY output.
   */
  private async runWithApproval(args: string[], exec: ToolRunContext, timeoutMs: number, cwd: string,
    reason: string, toolName = 'quallens_device',
    review?: { policy: SandboxExecutionPolicy; model: string; save: boolean }): Promise<CliEnvelope> {
    await this.ensureVersion(exec);
    exec.signal.throwIfAborted();
    const subprocess = this.ctx.get('subprocess');
    if (!subprocess) return approvalEnvelope('QUALLENS_SUBPROCESS', '当前 DSH 组合未提供 ctx.subprocess，无法分配真实终端；设备操作未执行');
    const approval = this.ctx.get('approval');
    if (!approval) return approvalEnvelope('QUALLENS_APPROVAL', '当前 DSH 组合未提供 ctx.approval，设备操作默认拒绝');
    if (!exec.agent) return approvalEnvelope('QUALLENS_APPROVAL', '设备操作需要 DSH Agent 会话才能请求批准');
    const target = await this.cli;
    let argv: readonly string[] = target.kind === 'script' ? [this.nodeExecutable(exec), target.path, ...args] : [target.path, ...args];
    const sandboxIdentity = comparePolicy(review?.policy);
    if (review && review.policy.mode !== 'danger-full-access') {
      const sandbox = this.ctx.get('sandbox');
      if (!sandbox) return failureEnvelope('QUALLENS_COMPARE_HOST', '');
      try {
        const confined = await sandbox.confine(argv, { ...review.policy, mode: review.policy.mode }, exec.signal);
        if (confined.enforcement !== 'full') return failureEnvelope('QUALLENS_COMPARE_HOST', '');
        argv = confined.argv;
      } catch { return failureEnvelope('QUALLENS_COMPARE_HOST', ''); }
    }
    if (review && comparePolicy(this.resolveSandboxPolicy(exec)) !== sandboxIdentity)
      return failureEnvelope('QUALLENS_COMPARE_HOST', '');
    const dshEnv = this.ctx.shellEnv.collect(exec) as DshEnvironment;
    // Keep the DSH card and the CLI approval window on the same deadline. Without this,
    // an ignored card stays open after the CLI has already given up.
    const approvalTtlMs = Math.min(240000, Math.max(60000, timeoutMs - 60000));
    let handle: SubprocessTerminalHandle;
    try {
      handle = await subprocess.spawnTerminal({
        argv, cwd, env: { ...(dshEnv as Record<string, string>), ELECTRON_RUN_AS_NODE: '1',
          // 批准要经过 Agent UI 往返；给 CLI 留出比工具总超时更短、但足够人点一次的窗口。
          QUALLENS_APPROVAL_TTL_MS: String(approvalTtlMs) },
        rows: 40, cols: 400, terminalType: 'xterm-256color', graceMs: 5000, signal: exec.signal,
      });
    } catch (error) {
      return failureEnvelope('QUALLENS_TERMINAL', `无法分配终端：${truncate(redactText(String(error)), 500)}`);
    }
    let output = '';
    let overflow = false;
    const onData = (chunk: Buffer | string) => {
      output += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      if (output.length > TERMINAL_OUTPUT_LIMIT) {
        overflow = true;
        output = output.slice(-TERMINAL_OUTPUT_LIMIT);
      }
    };
    handle.output.on('data', onData);
    const ended = new Promise<void>(resolve => {
      handle.output.once('end', () => resolve());
      handle.output.once('close', () => resolve());
    });
    const exited = handle.done.then(() => true, () => true);
    const abort = () => { void handle.terminate().catch(() => undefined); };
    exec.signal.addEventListener('abort', abort, { once: true });
    try {
      exec.signal.throwIfAborted();
      const deadline = Date.now() + timeoutMs;
      let requestId: string | undefined;
      while (!requestId) {
        exec.signal.throwIfAborted();
        const match = APPROVAL_PROMPT.exec(stripAnsi(output));
        if (match) { requestId = match[1]; break; }
        if (await Promise.race([exited, delay(100).then(() => false)])) break;
        if (Date.now() > deadline) break;
      }
      if (!requestId) {
        await Promise.race([exited, delay(500)]);
        await Promise.race([ended, delay(1000)]);
        return envelopeFromTerminal(output) ?? failureEnvelope('QUALLENS_APPROVAL',
          `未捕获到 QualLens 审批请求${overflow ? '（终端输出已截断）' : ''}`);
      }
      if (review) {
        const scoped = crashReviewReason(stripAnsi(output), requestId, review.model, review.save);
        if (!scoped || overflow) return failureEnvelope('QUALLENS_COMPARE_HOST', '');
        reason = scoped;
      }
      let decision: ApprovalOutcome;
      const approvalAbort = new AbortController();
      const abortApproval = () => approvalAbort.abort();
      const approvalTimer = setTimeout(abortApproval, approvalTtlMs);
      exec.signal.addEventListener('abort', abortApproval, { once: true });
      let approvalTimedOut = false;
      const approvalDeadline = new Promise<never>((_, reject) => {
        approvalAbort.signal.addEventListener('abort', () => {
          approvalTimedOut = !exec.signal.aborted;
          reject(Error(approvalTimedOut ? 'APPROVAL_TIMEOUT' : 'APPROVAL_ABORTED'));
        }, { once: true });
      });
      try {
        exec.signal.throwIfAborted();
        decision = await Promise.race([approval.request({
          agent: exec.agent, toolName, callId: exec.callId, reason, signal: approvalAbort.signal,
        }), approvalDeadline, exited.then(() => {
          approvalAbort.abort();
          throw Error('APPROVAL_CLOSED');
        })]);
      } catch (error) {
        await handle.write(`reject ${requestId}\n`).catch(() => undefined);
        if (approvalTimedOut) return approvalEnvelope('QUALLENS_APPROVAL_REJECTED', 'DSH 审批超时；设备操作未执行');
        return approvalEnvelope('QUALLENS_APPROVAL', `无法请求 DSH 批准：${truncate(redactText(String(error)), 500)}`);
      } finally {
        clearTimeout(approvalTimer);
        exec.signal.removeEventListener('abort', abortApproval);
      }
      if (decision !== 'allowed-once') {
        await handle.write(`reject ${requestId}\n`).catch(() => undefined);
        if (review) {
          await Promise.race([exited, delay(2000)]);
          await Promise.race([ended, delay(1000)]);
          const denial = envelopeFromTerminal(output);
          if (denial?.code === 'APPROVAL_REJECTED') return denial;
        }
        return approvalEnvelope('QUALLENS_APPROVAL_REJECTED', `未获批准（${decision}）；设备操作未执行`);
      }
      exec.signal.throwIfAborted();
      if (review && comparePolicy(this.resolveSandboxPolicy(exec)) !== sandboxIdentity)
        return failureEnvelope('QUALLENS_COMPARE_HOST', '');
      try {
        await handle.write(`approve ${requestId}\n`);
      } catch {
        // The CLI may have exited (for example its 60s approval window closed).
        await Promise.race([ended, delay(500)]);
        return envelopeFromTerminal(output) ?? failureEnvelope('QUALLENS_APPROVAL',
          'QualLens 审批请求已结束，无法写入批准；未执行设备操作');
      }
      const remaining = Math.max(1000, deadline - Date.now());
      const timedOut = await Promise.race([exited.then(() => false), delay(remaining, undefined, { ref: false }).then(() => true)]);
      if (timedOut) return failureEnvelope('QUALLENS_TIMEOUT', `QualLens 设备操作超过 ${timeoutMs}ms`);
      await Promise.race([ended, delay(1000)]);
      return envelopeFromTerminal(output) ?? failureEnvelope('QUALLENS_OUTPUT',
        `QualLens 未返回可解析结果${overflow ? '（终端输出已截断）' : ''}`);
    } finally {
      exec.signal.removeEventListener('abort', abort);
      handle.output.off('data', onData);
      await handle.terminate().catch(() => undefined);
    }
  }

  /** The DevEco linter writes `~/.codelinter`; under a workspace sandbox HOME must stay inside the project. */
  private async checkHome(root: string): Promise<string> {
    const home = path.join(root, '.quallens', 'dsh', 'home');
    await fs.mkdir(home, { recursive: true, mode: 0o700 });
    return home;
  }

  private requireText(value: string | undefined, label: string, maxLength: number): string {
    const text = value?.trim();
    if (!text) throw new ToolArgsError([`${label} is required`]);
    if (text.length > maxLength || text.includes('\0') || text.startsWith('-')) {
      throw new ToolArgsError([`${label} must be a non-flag value of at most ${maxLength} characters`]);
    }
    return text;
  }

  private boundText(value: string, label: string, maxLength: number): string {
    const text = value.trim();
    if (!text) throw new ToolArgsError([`${label} must not be empty`]);
    if (text.length > maxLength || /[\0\r\n]/.test(text) || text.startsWith('-')) {
      throw new ToolArgsError([`${label} must be a single-line value of at most ${maxLength} characters`]);
    }
    return text;
  }

  private validateColor(value: string, label: string): string {
    const text = value.trim();
    if (!/^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(text)) {
      throw new ToolArgsError([`${label} must be a hex color such as #0A59F7`]);
    }
    return text;
  }

  private reviewPageFilter(values: string[] | undefined): string[] | undefined {
    if (values === undefined) return undefined;
    if (!Array.isArray(values) || !values.every(value => typeof value === 'string'))
      throw new ToolArgsError(['pages must be an array of strings']);
    const pages = reviewPages(values);
    if (!validPageSelectors(pages))
      throw new ToolArgsError(['pages requires 1-64 valid selectors of at most 200 characters; omit it for an unfiltered review']);
    return pages;
  }

  private validateTextList(values: string[] | undefined, label: string, max: number, maxLength: number): string[] {
    if (values === undefined) return [];
    if (!Array.isArray(values) || values.length > max) throw new ToolArgsError([`${label} must contain at most ${max} entries`]);
    const result: string[] = [];
    for (const value of values) {
      if (typeof value !== 'string' || !value.trim()) throw new ToolArgsError([`${label} entries must be non-empty strings`]);
      const text = value.trim();
      if (text.length > maxLength || text.includes(',') || text.includes('\0') || text.startsWith('-')) {
        throw new ToolArgsError([`${label} entries must be at most ${maxLength} characters and cannot contain commas`]);
      }
      result.push(text);
    }
    return [...new Set(result)];
  }

  private validateEnumList<T extends string>(values: string[] | undefined, label: string, allowed: readonly T[]): T[] {
    if (values === undefined) return [];
    if (!Array.isArray(values) || values.length > allowed.length) {
      throw new ToolArgsError([`${label} must contain at most ${allowed.length} entries`]);
    }
    const result: T[] = [];
    for (const value of values) {
      if (!allowed.includes(value as T)) throw new ToolArgsError([`${label} entries must be one of ${allowed.join('/')}`]);
      if (!result.includes(value as T)) result.push(value as T);
    }
    return result;
  }

  private async relativePaths(root: string, values: string[] | undefined, exec: ToolRunContext,
    label: string, max: number): Promise<string[]> {
    if (values === undefined) return [];
    if (!Array.isArray(values) || values.length > max) throw new ToolArgsError([`${label} must contain at most ${max} paths`]);
    return this.relativeList(root, values, exec, label);
  }

  private async withArtifactAndLines(result: DshResult, exec: ToolRunContext, root: string,
    files: { file?: string; mirror?: string } = {}): Promise<DshResult> {
    if (result.status === 'cancelled' && result.code === 'TASK_CANCELLED') return result;
    const fileSystem = this.ctx.get('fs') as FileSystem | undefined;
    if (!fileSystem) {
      return { ...result, gaps: [...result.gaps, '完整结果未落盘：当前 DSH 组合未提供 ctx.fs'].slice(0, 10) };
    }
    const enriched = await this.addLines(result, fileSystem, root, exec);
    const sandboxPolicy = this.resolveSandboxPolicy(exec);
    const written = await writeResultArtifact(enriched, {
      fs: fileSystem, root, operation: enriched.operation,
      maxBytes: this.settings.maxArtifactBytes, signal: exec.signal,
      ...(sandboxPolicy ? { sandboxPolicy } : {}),
      ...(files.file ? { file: files.file } : {}),
      ...(files.mirror ? { mirror: files.mirror } : {}),
    });
    if (!written.error) return written.result;
    return { ...written.result, gaps: [...written.result.gaps, `完整结果未写入：${written.error}`].slice(0, 10) };
  }

  private async addLines(result: DshResult, fileSystem: FileSystem, root: string, exec: ToolRunContext): Promise<DshResult> {
    const cache = new Map<string, string>();
    for (const finding of result.findings) {
      if (finding.line !== undefined || finding.rangeStart === undefined) continue;
      try {
        const target = await fileSystem.resolve(finding.file, { cwd: root, signal: exec.signal });
        const info = await fileSystem.stat(target, exec.signal);
        if (!info || info.type !== 'file' || (info.size ?? 0) > 1024 * 1024) continue;
        let text = cache.get(finding.file);
        if (text === undefined) {
          text = await fileSystem.readText(target, exec.signal);
          cache.set(finding.file, text);
        }
        const before = text.slice(0, finding.rangeStart);
        finding.line = before.split('\n').length;
        finding.column = before.length - before.lastIndexOf('\n');
      } catch { /* line mapping is optional; findings remain useful without it */ }
    }
    return result;
  }

  private async run(args: string[], exec: ToolRunContext, timeoutMs: number, cwd: string,
    options: { stdin?: string; env?: Record<string, string>; fullAccess?: boolean } = {}): Promise<CliEnvelope> {
    await this.ensureVersion(exec);
    return this.runRaw(args, exec, timeoutMs, cwd, options);
  }

  private trackableTask(args: string[]): boolean {
    const operation = args[0];
    if (['scan', 'diagnose', 'preflight', 'govern', 'deep', 'heavy', 'check'].includes(operation)) return true;
    return operation === 'design' && ['preview', 'brief', 'generate'].includes(args[1] ?? '');
  }

  private async runRaw(args: string[], exec: ToolRunContext, timeoutMs: number, cwd: string,
    options: { stdin?: string; env?: Record<string, string>; fullAccess?: boolean } = {}): Promise<CliEnvelope> {
    const target = await this.cli;
    const argv = target.kind === 'script' ? [this.nodeExecutable(exec), target.path, ...args] : [target.path, ...args];
    const command = buildCommand(argv);
    const dshEnv = this.ctx.shellEnv.collect(exec) as DshEnvironment;
    const sandboxPolicy = options.fullAccess
      ? { mode: 'danger-full-access' as const, workspaceRoot: cwd }
      : this.resolveSandboxPolicy(exec);
    const tracked = this.trackableTask(args);
    const controller = tracked ? new AbortController() : undefined;
    const taskId = tracked ? `task-${++this.taskCounter}` : undefined;
    const signal = controller ? AbortSignal.any([exec.signal, controller.signal]) : exec.signal;
    if (taskId && controller) {
      this.activeTasks.set(taskId, { taskId, operation: args[0] === 'design' ? `design ${args[1]}` : args[0]!,
        projectRoot: path.resolve(cwd), startedAt: Date.now(), controller, signal });
    }
    const cancellation = (): CliEnvelope => ({ schemaVersion: '1.0', status: 'cancelled', code: 'TASK_CANCELLED',
      data: { taskId } });
    try {
      if (taskId && signal.aborted) return cancellation();
      const spec = this.ctx.shell.resolve({
        command,
        workdir: cwd,
        timeoutMs,
        stdoutMaxBytes: 8 * 1024 * 1024,
        signal,
        dshEnv,
        env: { ELECTRON_RUN_AS_NODE: '1', ...(options.env ?? {}) },
        ...(options.stdin !== undefined ? { stdin: options.stdin } : {}),
        ...(sandboxPolicy ? { sandboxPolicy } : {}),
      });
      const execution = await this.ctx.shell.execute(spec);
      const result = await execution.result();
      if (taskId && (signal.aborted || (result.aborted && !result.timedOut))) return cancellation();
      if (result.aborted) throw exec.signal.reason ?? new Error('QualLens call aborted');
      if (result.timedOut) return failureEnvelope('QUALLENS_TIMEOUT', `QualLens 超过 ${timeoutMs}ms`);
      if (result.sandbox?.denied) return failureEnvelope('QUALLENS_SANDBOX', 'QualLens 被 DSH 文件沙箱拒绝');
      if (result.sandbox?.runnerFailed) return failureEnvelope('QUALLENS_SANDBOX', 'DSH 沙箱运行器失败');
      if (result.stdout.truncated) {
        return failureEnvelope('QUALLENS_OUTPUT_LIMIT',
          `QualLens 输出被截断${result.stdout.spillPath ? `：${result.stdout.spillPath}` : ''}`);
      }
      const stdout = result.stdout.text.trim();
      if (!stdout) {
        return failureEnvelope('QUALLENS_OUTPUT',
          result.stderr.text.trim().slice(0, 2000) || 'QualLens 未返回输出');
      }
      try { return parseEnvelope(stdout); }
      catch (error) {
        return failureEnvelope('QUALLENS_OUTPUT',
          `${String(error)}${result.stderr.text.trim() ? `；stderr: ${result.stderr.text.trim().slice(0, 1000)}` : ''}`);
      }
    } catch (error) {
      if (taskId && signal.aborted) return cancellation();
      throw error;
    } finally {
      if (taskId) this.activeTasks.delete(taskId);
    }
  }

  private async ensureVersion(exec: ToolRunContext): Promise<CliEnvelope> {
    if (this.version) return this.version;
    const cwd = await this.cwd(exec);
    const envelope = await this.runRaw(['--version', '--format', 'json'], exec, 30000, cwd);
    const data = payloadOf(envelope);
    const version = data && typeof data === 'object' && !Array.isArray(data)
      ? asString((data as Record<string, unknown>).version) : undefined;
    if (envelope.status !== 'completed' || !version) {
      throw new QuallensError(envelope.missing?.[0] ?? 'QualLens 版本检查失败', envelope.code || 'QUALLENS_VERSION');
    }
    if (!isSupportedCliVersion(version)) {
      throw new QuallensError(
        `QualLens 版本 ${version} 不受支持；需要 >=${MIN_CLI_VERSION} 且 <${MAX_CLI_VERSION_EXCLUSIVE}`,
        'QUALLENS_VERSION');
    }
    this.version = envelope;
    return envelope;
  }

  private nodeExecutable(exec: ToolRunContext): string {
    const env = this.ctx.shellEnv.collect(exec) as DshEnvironment;
    const node = (env as Record<string, string>).DSH_NODE_EXECUTABLE;
    if (!node) throw new QuallensError('当前 DSH 未提供 DSH_NODE_EXECUTABLE，无法运行 QualLens 运行时', 'QUALLENS_NODE');
    return node;
  }

  private async cwd(exec: ToolRunContext): Promise<string> {
    if (this.settings.projectRoot) return path.resolve(this.settings.projectRoot);
    if (!exec.agent) return process.cwd();
    try { return await this.ctx.workingDirectory.ensure(exec.agent, exec.signal); }
    catch { return process.cwd(); }
  }

  private async resolveProjectRoot(exec: ToolRunContext, required: boolean): Promise<string | undefined> {
    const base = await this.cwd(exec);
    const configured = this.settings.projectRoot;
    if (configured) {
      const root = path.resolve(base, configured);
      if (await this.isProjectRoot(root, exec)) { this.lastProjectRoot = root; return root; }
      if (required) throw new QuallensError(`配置的 projectRoot 不是 HarmonyOS 工程：${root}`, 'QUALLENS_PROJECT');
      return undefined;
    }
    const fileSystem = this.ctx.get('fs') as FileSystem | undefined;
    const root = await findProjectRoot(base, async candidate => {
      try {
        if (fileSystem) return (await fileSystem.lstat(candidate, undefined, exec.signal))?.type === 'file';
        return (await fs.stat(candidate)).isFile();
      } catch { return false; }
    });
    if (!root && required) throw new QuallensError('未找到 HarmonyOS 工程根', 'QUALLENS_PROJECT');
    if (root) this.lastProjectRoot = root;
    return root;
  }

  private async isProjectRoot(root: string, exec: ToolRunContext): Promise<boolean> {
    const fileSystem = this.ctx.get('fs') as FileSystem | undefined;
    return Boolean(await findProjectRoot(root, async candidate => {
      try {
        if (fileSystem) return (await fileSystem.lstat(candidate, undefined, exec.signal))?.type === 'file';
        return (await fs.stat(candidate)).isFile();
      } catch { return false; }
    }, 1));
  }

  private async validateRelative(root: string, relative: string, exec: ToolRunContext): Promise<string> {
    if (!relative || path.isAbsolute(relative) || relative.includes('\0') || relative.split(/[\\/]/).includes('..')) {
      throw new ToolArgsError(['file must be a project-relative path without ".."']);
    }
    const fileSystem = this.ctx.get('fs') as FileSystem | undefined;
    if (fileSystem) {
      const info = await fileSystem.lstat(relative, { cwd: root }, exec.signal);
      if (info?.type === 'symlink') throw new ToolArgsError(['file must not be a symbolic link']);
      if (info) {
        const rootTarget = await fileSystem.resolve(root, { signal: exec.signal });
        const target = await fileSystem.resolve(relative, { cwd: root, signal: exec.signal });
        if (!fileSystem.contains(rootTarget, target)) throw new ToolArgsError(['file must stay inside the project root']);
      }
    }
    return relative;
  }

  private resolveSandboxPolicy(exec: ToolRunContext): SandboxExecutionPolicy | undefined {
    const policy = this.ctx.get('sandboxPolicy') as SandboxPolicyService | undefined;
    if (!policy) return undefined;
    return policy.resolve(exec.agent ? { session: exec.agent.session } : {});
  }

  private async relativeList(root: string, values: string[] | undefined, exec: ToolRunContext, label: string): Promise<string[]> {
    if (values === undefined) return [];
    if (!Array.isArray(values) || values.length > 5000) throw new ToolArgsError([`${label} must contain at most 5000 paths`]);
    const result: string[] = [];
    for (const value of values) {
      if (typeof value !== 'string' || !value.trim()) throw new ToolArgsError([`${label} entries must be non-empty paths`]);
      if (value.includes(',')) throw new ToolArgsError([`${label} entries cannot contain commas`]);
      result.push(await this.validateRelative(root, value, exec));
    }
    return [...new Set(result)];
  }

  private validateLocales(values: string[]): string[] {
    if (!Array.isArray(values) || values.length > 64) throw new ToolArgsError(['locales must contain at most 64 entries']);
    if (values.some(value => typeof value !== 'string' || !/^[a-z]{2,3}(?:_[A-Za-z0-9]{2,8}){0,2}$/.test(value))) {
      throw new ToolArgsError(['locales entries must use forms such as zh, en_US, or zh_Hans_CN']);
    }
    return [...new Set(values)];
  }

  private async discoverCli(): Promise<CliTarget> {
    const configured = this.settings.cliPath;
    if (configured) {
      const resolved = configured.includes('/') || configured.includes('\\') ? path.resolve(configured) : configured;
      if (/\.(?:mjs|cjs|js)$/i.test(resolved)) {
        await fs.access(resolved);
        return { kind: 'script', path: resolved };
      }
      if (path.isAbsolute(resolved)) {
        await fs.access(resolved);
        return { kind: 'executable', path: resolved };
      }
      return { kind: 'executable', path: resolved };
    }
    const bundled = fileURLToPath(new URL('../runtime/quallens.mjs', import.meta.url));
    try { await fs.access(bundled); return { kind: 'script', path: bundled }; }
    catch { return { kind: 'executable', path: 'quallens' }; }
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    quallens: QuallensService;
  }
}

/** Fail-closed CLI envelope for a device action that never received a grant. */
function approvalEnvelope(code: string, message: string): CliEnvelope {
  return { schemaVersion: '1.0', status: 'requiresApproval', code, data: null, missing: [truncate(redactText(message), 2000)] };
}
