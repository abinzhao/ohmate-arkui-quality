import type { Context } from '@deepseek-ai/cordis';
import { defineTool } from './schema.js';
import type {} from './service.js';
import { cardMeta } from './card.js';
import { GOVERN_OPERATIONS, type GovernOperation } from './operations.js';
import { renderResult, type DshResult } from './normalize.js';

export const name = 'quallens-tools';
export const inject = ['tools', 'quallens'];

const resultSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string', required: true, const: 'quallens.dsh-result/1.0' },
    operation: { type: 'string', required: true,
      enum: ['status', 'scan', 'query', 'diagnose', 'govern', 'deep', 'design_review', 'ui_design',
        'appgallery', 'assets', 'device', 'heavy', 'check', 'preflight', 'design_evidence',
        'skill_preflight', 'fault_preflight', 'task', 'crash_compare'] },
    status: { type: 'string', required: true, enum: ['completed', 'incomplete', 'failed', 'cancelled', 'requiresApproval'] },
    code: { type: 'string', required: true },
    summary: { type: 'string', required: true },
    project: {
      type: 'object', additionalProperties: false,
      properties: {
        root: { type: 'string', required: true },
        status: { type: 'string' },
        bundleType: { type: 'string' },
        product: { type: 'string' },
        targetApi: { type: 'integer' },
        products: { type: 'array', items: {
          type: 'object', additionalProperties: false,
          properties: { name: { type: 'string', required: true }, targetApi: { type: 'integer' }, compatibleApi: { type: 'integer' } },
        } },
        modules: { type: 'array', items: {
          type: 'object', additionalProperties: false,
          properties: { name: { type: 'string', required: true }, path: { type: 'string', required: true }, type: { type: 'string', required: true } },
        } },
      },
    },
    facts: { type: 'object', additionalProperties: false, properties: {
      coverage: { type: 'string', required: true, enum: ['complete', 'partial', 'unknown'] },
      evidenceGaps: { type: 'array', maxItems: 8, items: { type: 'string', maxLength: 500 } },
      verification: { type: 'string', enum: ['not-run', 'verified', 'stale', 'partial', 'unknown'] },
      scope: { type: 'string', enum: ['current-file', 'project', 'changed', 'unknown'] },
      execution: { type: 'string', enum: ['queued', 'running', 'completed', 'incomplete', 'failed', 'cancelled'] },
      comparisonKey: { type: 'string', pattern: '^[a-f0-9]{64}$' },
      ...Object.fromEntries(['total', 'actionCount', 'high', 'medium', 'low', 'safeLocal', 'manual', 'plannedCrossFile', 'none']
        .map(key => [key, { type: 'integer', minimum: 0 }])),
    } },
    counts: { type: 'object', additionalProperties: true },
    findings: { type: 'array', required: true, items: {
      type: 'object', additionalProperties: false,
      properties: {
        id: { type: 'string' }, ruleId: { type: 'string', required: true },
        severity: { type: 'string', required: true, enum: ['high', 'medium', 'low'] },
        confidence: { type: 'number' }, file: { type: 'string', required: true },
        semanticAnchor: { type: 'string' }, rangeStart: { type: 'integer' }, line: { type: 'integer' }, column: { type: 'integer' },
        message: { type: 'string', required: true }, suggestion: { type: 'string' },
        fixCapability: { type: 'string', enum: ['safe-local', 'manual'] },
        fixPlan: {
          type: 'object', additionalProperties: false,
          properties: {
            file: { type: 'string', required: true },
            edits: { type: 'integer', required: true },
            preview: { type: 'string' },
            diffFragment: { type: 'string' },
          },
        },
      },
    } },
    coverage: { type: 'array', required: true, items: {
      type: 'object', additionalProperties: false,
      properties: {
        id: { type: 'string', required: true }, label: { type: 'string', required: true },
        status: { type: 'string', required: true }, checked: { type: 'integer' },
        total: { type: 'integer' }, missing: { type: 'integer' },
      },
    } },
    timeline: { type: 'array', items: {
      type: 'object', additionalProperties: false,
      properties: {
        id: { type: 'string', required: true }, kind: { type: 'string', required: true },
        status: { type: 'string', required: true, enum: ['done', 'warn', 'missing'] },
        count: { type: 'number', required: true }, total: { type: 'number' },
        refs: { type: 'array', required: true, items: {
          type: 'object', additionalProperties: false,
          properties: {
            id: { type: 'string', required: true }, source: { type: 'string', required: true },
            kind: { type: 'string', required: true, enum: ['file', 'sdk', 'input', 'other'] },
          },
        } },
      },
    } },
    stages: { type: 'array', items: {
      type: 'object', additionalProperties: false,
      properties: {
        id: { type: 'string', required: true }, status: { type: 'string', required: true },
        detail: { type: 'string' },
      },
    } },
    gaps: { type: 'array', required: true, items: { type: 'string' } },
    items: { type: 'array', required: true, items: {
      type: 'object', additionalProperties: false,
      properties: { id: { type: 'string', required: true }, title: { type: 'string', required: true },
        source: { type: 'string' }, score: { type: 'number' }, snippet: { type: 'string' } },
    } },
    text: { type: 'string' },
    artifacts: { type: 'array', required: true, items: {
      type: 'object', additionalProperties: false,
      properties: { role: { type: 'string', required: true, enum: ['report', 'other'] },
        path: { type: 'string', required: true }, contentHash: { type: 'string' }, bytes: { type: 'integer' } },
    } },
    details: { type: 'json', required: true },
    verification: { type: 'string', required: true, enum: ['not-run', 'verified', 'stale', 'partial', 'unknown'] },
    truncated: { type: 'boolean', required: true },
    nextActions: { type: 'array', required: true, items: { type: 'string' } },
  },
} as const satisfies { type: 'object'; additionalProperties: false; properties: Record<keyof DshResult, unknown> };

const present = (title: string, kind: 'read' | 'search') => (args: unknown) => ({ card: 'generic' as const, title, kind, rawInput: args });

/** Shared output declaration: model text plus the compact payload rendered by the client tool view. */
const resultOutput = {
  schema: resultSchema,
  render: (_args: unknown, value: unknown) => [{ type: 'text' as const, text: renderResult(value as DshResult) }],
  presentationMeta: (_args: unknown, value: unknown) => cardMeta(value as DshResult) as never,
};

interface LocalInvocation { commandId: string; rawInput: string; signal: AbortSignal; agent: object }
interface LocalHost {
  get?(name: 'commands'): { register(definition: { name: string; description: string; input: { hint: string };
    handler(invocation: LocalInvocation): Promise<{ kind: 'success' | 'error'; text: string }> }): void } | undefined;
  tools: { execute?(batch: { calls: { type: 'tool-call'; id: string; name: string; arguments: string }[];
    agent: object; signal: AbortSignal }): Promise<{ results: { result: { isError: boolean; value?: DshResult } }[] }> };
}
export function registerLocalCommand(host: LocalHost): void {
  let commands: ReturnType<NonNullable<LocalHost['get']>>;
  try { commands = host.get?.('commands'); } catch { return; }
  if (!commands || typeof host.tools.execute !== 'function') return;
  commands.register({ name: 'quallens-local', description: 'Run a read-only QualLens check in this session',
    input: {hint: 'status | scan'}, async handler(invocation) {
      const action = invocation.rawInput.trim();
      if (!invocation.agent || !['status', 'scan'].includes(action)) return { kind: 'error', text: 'Expected status or scan' };
      const batch = await host.tools.execute!({agent: invocation.agent, signal: invocation.signal, calls: [{
        type: 'tool-call', id: invocation.commandId, name: 'quallens_' + action,
        arguments: JSON.stringify(action === 'scan' ? {scope: 'project'} : {})
      }]});
      const result = batch.results[0]?.result;
      if (!result || result.isError || result.value?.operation !== action) return {kind:'error', text:'QualLens: ' + action + ' failed'};
      const card = cardMeta(result.value);
      const payload = JSON.stringify(card);
      if (Buffer.byteLength(payload) <= 256 * 1024) return { kind: 'success', text: payload };
      return { kind: 'success', text: JSON.stringify({ v: card.v, op: card.op, status: card.status,
        code: card.code, summary: card.summary, project: card.project, facts: card.facts, truncated: true }) };
    } });
}
export function apply(ctx: Context): void {
  // 命令服务可以在工具插件之后挂载，交给宿主在服务就绪时注册和卸载。
  if (typeof ctx.inject === 'function') {
    ctx.inject(['commands', 'tools'], scope => registerLocalCommand(scope as unknown as LocalHost));
  }
  ctx.tools.register(defineTool({
    name: 'quallens_status',
    description: 'Check QualLens CLI and the current HarmonyOS project context (products, modules, SDK). Read-only; use before other QualLens tools.',
    parameters: { checkEnvironment: { type: 'boolean', description: 'Also check DevEco CLI and local tool versions; may perform a version lookup.' } },
    output: resultOutput,
    timeoutMs: 60000,
    async execute(args, exec) {
      const result = await ctx.quallens.status(exec, {
        ...(args.checkEnvironment !== undefined ? { checkEnvironment: args.checkEnvironment } : {}),
      });
      return result as unknown as never;
    },
    presentCall: present('QualLens status', 'read'),
  }));

  ctx.tools.register(defineTool({
    name: 'quallens_scan',
    description: 'Run QualLens deterministic ArkTS/ArkUI static analysis on one project-relative file or the current product. Returns bounded findings, coverage, gaps, and an artifact path. Read-only; never edits source.',
    parameters: {
      scope: { type: 'string', required: true, enum: ['file', 'project'] as const, description: 'Scan one file or the current product.' },
      file: { type: 'string', description: 'Project-relative .ets/.ts path; required when scope=file.' },
      product: { type: 'string', description: 'HarmonyOS product name for multi-product projects.' },
      maxFindings: { type: 'integer', description: 'Maximum findings returned to the model.' },
    },
    output: resultOutput,
    timeoutMs: 180000,
    async execute(args, exec) {
      const result = await ctx.quallens.scan({
        scope: args.scope as 'file' | 'project',
        ...(args.file ? { file: args.file } : {}),
        ...(args.product ? { product: args.product } : {}),
        ...(args.maxFindings !== undefined ? { maxFindings: args.maxFindings } : {}),
      }, exec);
      return result as unknown as never;
    },
    presentCall: present('QualLens scan', 'search'),
  }));

  ctx.tools.register(defineTool({
    name: 'quallens_diagnose',
    description: 'Run QualLens deterministic unified diagnosis (static scan, lifecycle, dependencies, optional changed-impact, crash log, and deep artifact). Uses compact output; returns bounded findings, coverage, gaps, and an artifact path. Read-only.',
    parameters: {
      product: { type: 'string', description: 'HarmonyOS product name for multi-product projects.' },
      changedFiles: { type: 'array', items: { type: 'string' }, description: 'Project-relative changed files for impact analysis.' },
      crashText: { type: 'string', description: 'Crash or fault log text, at most 32000 UTF-8 bytes.' },
      faultLog: { type: 'string', description: 'Project-relative raw fault log (up to 2 MiB); use instead of crashText.' },
      freezeSample: { type: 'string', description: 'Project-relative additional Freeze sample for the same incident.' },
      freezeProof: { type: 'string', description: 'Project-relative Freeze build proof that binds the fault log and sample hashes.' },
      artifact: {
        type: 'object', additionalProperties: false,
        properties: {
          operation: { type: 'string', required: true, enum: ['heap', 'trace', 'freeze', 'fd'] as const },
          input: { type: 'string', required: true, description: 'Project-relative artifact path.' },
          baseline: { type: 'string', description: 'Optional project-relative baseline path.' },
        },
      },
    },
    output: resultOutput,
    timeoutMs: 600000,
    async execute(args, exec) {
      const result = await ctx.quallens.diagnose({
        ...(args.product ? { product: args.product } : {}),
        ...(args.changedFiles ? { changedFiles: args.changedFiles } : {}),
        ...(args.crashText !== undefined ? { crashText: args.crashText } : {}),
        ...(args.faultLog !== undefined ? { faultLog: args.faultLog } : {}),
        ...(args.freezeSample !== undefined ? { freezeSample: args.freezeSample } : {}),
        ...(args.freezeProof !== undefined ? { freezeProof: args.freezeProof } : {}),
        ...(args.artifact ? { artifact: {
          operation: args.artifact.operation as 'heap' | 'trace' | 'freeze' | 'fd',
          input: args.artifact.input,
          ...(args.artifact.baseline ? { baseline: args.artifact.baseline } : {}),
        } } : {}),
      }, exec);
      return result as unknown as never;
    },
    presentCall: present('QualLens diagnose', 'search'),
  }));

  ctx.tools.register(defineTool({
    name: 'quallens_govern',
    description: 'Run one QualLens read-only governance analysis: impact, tests, privacy, size, dependencies, accessibility, lifecycle, power, release-config, multidevice, app-config, migration, architecture, or web-security. Returns bounded findings, coverage, gaps, and an artifact path.',
    parameters: {
      operation: { type: 'string', required: true, enum: GOVERN_OPERATIONS },
      product: { type: 'string' },
      changedFiles: { type: 'array', items: { type: 'string' } },
      report: { type: 'string', description: 'Project-relative test/build report path.' },
      baseline: { type: 'string', description: 'Project-relative baseline path.' },
      archive: { type: 'string', description: 'Project-relative HAP/HSP path for size analysis.' },
      baselineArchive: { type: 'string', description: 'Project-relative baseline archive path.' },
      locales: { type: 'array', items: { type: 'string' }, description: 'Required locales for accessibility analysis.' },
    },
    output: resultOutput,
    timeoutMs: 180000,
    async execute(args, exec) {
      const result = await ctx.quallens.govern({
        operation: args.operation as GovernOperation,
        ...(args.product ? { product: args.product } : {}),
        ...(args.changedFiles ? { changedFiles: args.changedFiles } : {}),
        ...(args.report ? { report: args.report } : {}),
        ...(args.baseline ? { baseline: args.baseline } : {}),
        ...(args.archive ? { archive: args.archive } : {}),
        ...(args.baselineArchive ? { baselineArchive: args.baselineArchive } : {}),
        ...(args.locales ? { locales: args.locales } : {}),
      }, exec);
      return result as unknown as never;
    },
    presentCall: present('QualLens govern', 'read'),
  }));

  ctx.tools.register(defineTool({
    name: 'quallens_deep',
    description: 'Run one QualLens read-only deep analysis on a project-relative artifact: sourcemap, freeze, fd, heap, or trace. Returns bounded findings, coverage, gaps, and an artifact path.',
    parameters: {
      operation: { type: 'string', required: true, enum: ['sourcemap', 'freeze', 'fd', 'heap', 'trace'] as const },
      input: { type: 'string', required: true, description: 'Project-relative input artifact path.' },
      map: { type: 'string', description: 'Project-relative source map for sourcemap analysis.' },
      baseline: { type: 'string', description: 'Project-relative baseline for fd/heap/trace.' },
      identity: { type: 'string', description: 'Capture or build identity.' },
      nameCache: { type: 'string', description: 'Project-relative V8 name cache path.' },
      nodeIds: { type: 'array', items: { type: 'integer' }, description: 'Heap node ids, at most 16.' },
      pid: { type: 'integer', description: 'Trace process id.' },
      frameBudgetMs: { type: 'number', description: 'Trace frame budget in milliseconds, 1–1000.' },
    },
    output: resultOutput,
    timeoutMs: 180000,
    async execute(args, exec) {
      const result = await ctx.quallens.deep({
        operation: args.operation as 'sourcemap' | 'freeze' | 'fd' | 'heap' | 'trace',
        input: args.input,
        ...(args.map ? { map: args.map } : {}),
        ...(args.baseline ? { baseline: args.baseline } : {}),
        ...(args.identity ? { identity: args.identity } : {}),
        ...(args.nameCache ? { nameCache: args.nameCache } : {}),
        ...(args.nodeIds ? { nodeIds: args.nodeIds } : {}),
        ...(args.pid !== undefined ? { pid: args.pid } : {}),
        ...(args.frameBudgetMs !== undefined ? { frameBudgetMs: args.frameBudgetMs } : {}),
      }, exec);
      return result as unknown as never;
    },
    presentCall: present('QualLens deep', 'read'),
  }));


  ctx.tools.register(defineTool({
    name: 'quallens_design_review',
    description: 'Run the QualLens H7 design review over the current HarmonyOS product: UI/theme/color/component/accessibility risk from source and resources. Read-only; reports stay in the managed QualLens artifact store and never replace real-device, screen-reader, contrast, font-scale, RTL or ATS verification.',
    parameters: {
      product: { type: 'string', description: 'HarmonyOS product name for multi-product projects.' },
      pages: { type: 'array', minItems: 1, items: { type: 'string' },
        description: 'Omit for the whole product; otherwise supply 1-64 distinct selectors. Commas, full-width commas and newlines separate selectors.' },
      devices: { type: 'array', items: { type: 'string', enum: ['phone', 'foldable', 'tablet', 'pc', 'wearable', 'tv'] as const },
        description: 'Target device classes; defaults to the product deviceTypes.' },
    },
    output: resultOutput,
    timeoutMs: 180000,
    async execute(args, exec) {
      const result = await ctx.quallens.designReview({
        ...(args.product ? { product: args.product } : {}),
        ...(args.pages ? { pages: args.pages } : {}),
        ...(args.devices ? { devices: args.devices } : {}),
      }, exec);
      return result as unknown as never;
    },
    presentCall: present('QualLens design review', 'read'),
  }));

  ctx.tools.register(defineTool({
    name: 'quallens_ui_design',
    description: 'Turn a product requirement into a HarmonyOS-style UI design with the project design system: the model names pages, sections and items, and the renderer produces a preview HTML, an explanation document and a spec JSON. Call once without spec/document to learn which requirement fields are missing, then call again with the structure. Never pass HTML, CSS or SVG.',
    parameters: {
      requirement: { type: 'string', required: true, description: "The user's own words, verbatim; used for the brief check and echoed back." },
      spec: {
        type: 'object', additionalProperties: true,
        description: 'One page: {title, pageType, subtitle?, hero?, sections[], primaryAction?, assumptions?}. pageType is home/list/detail/form/dashboard/settings/onboarding; each section is metrics/cards/list/timeline/form/notice/empty with at most 4 sections and 6 items each.',
      },
      document: {
        type: 'object', additionalProperties: true,
        description: 'A page set: {title, summary?, targetUsers?, pages[2-6], flow?, assumptions?}; each page carries id, title, pageType, primaryTask, states and componentHints.',
      },
      parentDesignId: { type: 'string', description: 'Design id of the previous version when the user asks for a revision.' },
      devices: { type: 'array', items: { type: 'string', enum: ['phone', 'foldable', 'tablet', 'pc'] as const },
        description: 'Target devices, at most 4; defaults to phone.' },
      theme: { type: 'string', enum: ['system', 'light', 'dark'] as const, description: 'Colour mode; defaults to system.' },
      style: { type: 'string', enum: ['native', 'spatial', 'professional', 'immersive'] as const, description: 'Visual style; defaults to native.' },
      palette: { type: 'string', enum: ['harmony', 'sea-blue', 'teal', 'amber', 'coral', 'jade', 'custom'] as const,
        description: 'Accent palette; defaults to harmony.' },
      scope: { type: 'string', enum: ['auto', 'single', 'suite'] as const, description: 'One page or a page set; defaults to auto.' },
      locale: { type: 'string', enum: ['zh-CN', 'en'] as const, description: 'Design copy language; defaults to zh-CN.' },
    },
    output: resultOutput,
    timeoutMs: 180000,
    async execute(args, exec) {
      const result = await ctx.quallens.uiDesign({
        requirement: args.requirement,
        ...(args.spec ? { spec: args.spec } : {}),
        ...(args.document ? { document: args.document } : {}),
        ...(args.parentDesignId ? { parentDesignId: args.parentDesignId } : {}),
        ...(args.devices ? { devices: args.devices } : {}),
        ...(args.theme ? { theme: args.theme } : {}),
        ...(args.style ? { style: args.style } : {}),
        ...(args.palette ? { palette: args.palette } : {}),
        ...(args.scope ? { scope: args.scope } : {}),
        ...(args.locale ? { locale: args.locale } : {}),
      }, exec);
      return result as unknown as never;
    },
    presentCall: present('QualLens UI design', 'read'),
  }));

  ctx.tools.register(defineTool({
    name: 'quallens_appgallery',
    description: 'Query QualLens AppGallery review rules or run the AppGallery precheck. The precheck is deterministic (never uses a model) and completed does not mean Huawei approved the app. Read-only analysis that may write reports and managed artifacts.',
    parameters: {
      action: { type: 'string', required: true, enum: ['check', 'rules', 'rule'] as const,
        description: 'check runs the precheck; rules lists the catalog; rule reads one rule.' },
      id: { type: 'string', description: 'Rule id such as AG-PR-02; required for action=rule.' },
      offset: { type: 'integer', description: 'Catalog offset for action=rules.' },
      limit: { type: 'integer', description: 'Catalog page size for action=rules, 1–100.' },
      metadata: { type: 'string', description: 'Project-relative metadata/app.json5 path for action=check.' },
      privacyPolicy: { type: 'string', description: 'Project-relative privacy policy path for action=check.' },
      screenshots: { type: 'array', items: { type: 'string' }, description: 'Project-relative screenshot paths, 1–20.' },
      portfolio: { type: 'string', description: 'Project-relative portfolio document path for action=check.' },
      artifact: { type: 'string', description: 'Project-relative HAP/app artifact path for action=check.' },
      output: { type: 'string', description: 'Optional project-relative directory for exported reports.' },
      product: { type: 'string', description: 'HarmonyOS product name for multi-product projects.' },
      includeDevelopmentModules: { type: 'boolean', description: 'Include development modules in the check scope.' },
    },
    output: resultOutput,
    timeoutMs: 180000,
    async execute(args, exec) {
      const result = await ctx.quallens.appGallery({
        action: args.action as 'check' | 'rules' | 'rule',
        ...(args.id ? { id: args.id } : {}),
        ...(args.offset !== undefined ? { offset: args.offset } : {}),
        ...(args.limit !== undefined ? { limit: args.limit } : {}),
        ...(args.metadata ? { metadata: args.metadata } : {}),
        ...(args.privacyPolicy ? { privacyPolicy: args.privacyPolicy } : {}),
        ...(args.screenshots ? { screenshots: args.screenshots } : {}),
        ...(args.portfolio ? { portfolio: args.portfolio } : {}),
        ...(args.artifact ? { artifact: args.artifact } : {}),
        ...(args.output ? { output: args.output } : {}),
        ...(args.product ? { product: args.product } : {}),
        ...(args.includeDevelopmentModules !== undefined ? { includeDevelopmentModules: args.includeDevelopmentModules } : {}),
      }, exec);
      return result as unknown as never;
    },
    presentCall: present('QualLens AppGallery', 'read'),
  }));

  ctx.tools.register(defineTool({
    name: 'quallens_assets',
    description: 'Generate device poster variants (SVG/HTML/PNG plus manifest) or validate existing poster specs. When the user has not supplied screenshots, first call quallens_device action=capture and pass its project-relative image files as shots; do not ask the user for screenshots. poster writes files under the chosen project-relative output directory (default .quallens/dsh/assets); validate only reports.',
    parameters: {
      action: { type: 'string', required: true, enum: ['poster', 'validate'] as const },
      shots: { type: 'array', items: { type: 'string' }, description: 'Project-relative light-theme screenshots, at most 20.' },
      darkShots: { type: 'array', items: { type: 'string' }, description: 'Project-relative dark-theme screenshots, at most 20.' },
      title: { type: 'string', description: 'Poster title, at most 160 characters.' },
      subtitle: { type: 'string', description: 'Poster subtitle, at most 160 characters.' },
      cta: { type: 'string', description: 'Call-to-action line, at most 160 characters.' },
      annotations: { type: 'array', items: { type: 'string' }, description: 'Per-shot annotation captions, at most 10.' },
      fontScale: { type: 'number', description: 'Font scale from 0.8 to 2.' },
      theme: { type: 'string', enum: ['light', 'dark', 'both'] as const, description: 'Poster theme; defaults to both.' },
      devices: { type: 'array', items: { type: 'string', enum: ['phone', 'tablet', 'pc'] as const }, description: 'Poster device targets.' },
      brand: {
        type: 'object', additionalProperties: false,
        properties: {
          accent: { type: 'string', description: 'Hex accent color.' },
          surface: { type: 'string', description: 'Hex surface color.' },
          text: { type: 'string', description: 'Hex text color.' },
          fontFamily: { type: 'string', description: 'Brand font family.' },
          logo: { type: 'string', description: 'Project-relative logo path.' },
          logoLight: { type: 'string', description: 'Project-relative light-theme logo path.' },
          logoDark: { type: 'string', description: 'Project-relative dark-theme logo path.' },
        },
      },
      locale: { type: 'string', description: 'Poster locale tag: zh-CN or en.' },
      output: { type: 'string', description: 'Project-relative output directory for poster; defaults to .quallens/dsh/assets.' },
    },
    output: resultOutput,
    timeoutMs: 300000,
    async execute(args, exec) {
      const brand = args.brand;
      const result = await ctx.quallens.assets({
        action: args.action as 'poster' | 'validate',
        ...(args.shots ? { shots: args.shots } : {}),
        ...(args.darkShots ? { darkShots: args.darkShots } : {}),
        ...(args.title ? { title: args.title } : {}),
        ...(args.subtitle ? { subtitle: args.subtitle } : {}),
        ...(args.cta ? { cta: args.cta } : {}),
        ...(args.annotations ? { annotations: args.annotations } : {}),
        ...(args.fontScale !== undefined ? { fontScale: args.fontScale } : {}),
        ...(args.theme ? { theme: args.theme } : {}),
        ...(args.devices ? { devices: args.devices } : {}),
        ...(brand ? { brand: {
          ...(brand.accent ? { accent: brand.accent } : {}),
          ...(brand.surface ? { surface: brand.surface } : {}),
          ...(brand.text ? { text: brand.text } : {}),
          ...(brand.fontFamily ? { fontFamily: brand.fontFamily } : {}),
          ...(brand.logo ? { logo: brand.logo } : {}),
          ...(brand.logoLight ? { logoLight: brand.logoLight } : {}),
          ...(brand.logoDark ? { logoDark: brand.logoDark } : {}),
        } } : {}),
        ...(args.locale ? { locale: args.locale } : {}),
        ...(args.output ? { output: args.output } : {}),
      }, exec);
      return result as unknown as never;
    },
    presentCall: present('QualLens assets', 'read'),
  }));

  ctx.tools.register(defineTool({
    name: 'quallens_device',
    description: 'Inspect HarmonyOS devices/emulators, capture screenshots, analyze a project faultlog, or run a device action. list, emulator_list, and crash_analyze are read-only. capture, emulator_start, emulator_stop, logs, and crash_collect require DSH approval and run in a real PTY so the QualLens TTY gate is satisfied; a denial means nothing ran. crash_collect defaults to the last 10 minutes and scopes hilog to the app PID. capture launches the app, grabs the first screen and one screen per label, and returns project-relative image paths for quallens_assets.',
    parameters: {
      action: { type: 'string', required: true,
        enum: ['list', 'emulator_list', 'capture', 'emulator_start', 'emulator_stop', 'logs', 'crash_collect', 'crash_analyze'] as const },
      name: { type: 'string', description: 'Emulator instance name for emulator_start/emulator_stop.' },
      path: { type: 'string', description: 'Project-relative faultlog or stack file for crash_analyze.' },
      mode: { type: 'string', enum: ['crash', 'stack'] as const, description: 'crash_analyze mode; defaults to crash.' },
      limit: { type: 'integer', description: 'crash_analyze stack frame limit, 1–100.' },
      device: { type: 'string', description: 'Device serial for capture/logs/crash_collect.' },
      labels: { type: 'array', maxItems: 8, items: { type: 'string' }, description: 'capture page entry labels; each label is clicked once after the first screen, so N labels produce N+1 images.' },
      launch: { type: 'boolean', description: 'capture: launch the app before the first screenshot; defaults to true.' },
      reinstall: { type: 'boolean', description: 'capture: uninstall and reinstall before launching. Off by default so the system privacy dialog is not re-triggered on every capture.' },
      bundle: { type: 'string', description: 'Bundle name for logs/crash_collect.' },
      tail: { type: 'integer', description: 'Log tail line count, 1–2000.' },
      level: { type: 'string', enum: ['D', 'I', 'W', 'E', 'F'] as const, description: 'Minimum log level.' },
      fromSeconds: { type: 'integer', description: 'Log/crash hilog look-back start in seconds, 1–86400; crash_collect defaults to 600.' },
      toSeconds: { type: 'integer', description: 'Log/crash hilog look-back end in seconds, 0–86399; 0 means now.' },
      followSeconds: { type: 'integer', description: 'Continuous observation seconds, 0–300.' },
      maxFaultLogs: { type: 'integer', description: 'Fault log count for crash_collect, 1–8.' },
    },
    output: resultOutput,
    timeoutMs: 600000,
    async execute(args, exec) {
      const result = await ctx.quallens.device({
        action: args.action as 'list' | 'emulator_list' | 'capture' | 'emulator_start' | 'emulator_stop' | 'logs' | 'crash_collect' | 'crash_analyze',
        ...(args.name ? { name: args.name } : {}),
        ...(args.labels ? { labels: args.labels } : {}),
        ...(args.launch !== undefined ? { launch: args.launch } : {}),
        ...(args.reinstall !== undefined ? { reinstall: args.reinstall } : {}),
        ...(args.path ? { path: args.path } : {}),
        ...(args.mode ? { mode: args.mode } : {}),
        ...(args.limit !== undefined ? { limit: args.limit } : {}),
        ...(args.device ? { device: args.device } : {}),
        ...(args.bundle ? { bundle: args.bundle } : {}),
        ...(args.tail !== undefined ? { tail: args.tail } : {}),
        ...(args.level ? { level: args.level } : {}),
        ...(args.fromSeconds !== undefined ? { fromSeconds: args.fromSeconds } : {}),
        ...(args.toSeconds !== undefined ? { toSeconds: args.toSeconds } : {}),
        ...(args.followSeconds !== undefined ? { followSeconds: args.followSeconds } : {}),
        ...(args.maxFaultLogs !== undefined ? { maxFaultLogs: args.maxFaultLogs } : {}),
      }, exec);
      return result as unknown as never;
    },
    presentCall: present('QualLens device', 'read'),
  }));


  ctx.tools.register(defineTool({
    name: 'quallens_heavy',
    description: 'Run one local heavy analysis on a project-relative artifact: status, heap clustering, heap compare, native crash extraction, faultlog hilog, rawheap conversion, heap native stacks, address symbolization, or SO build-id matching. Deterministic and offline; outputs are copies in the managed heavy workspace.',
    parameters: {
      action: { type: 'string', required: true,
        enum: ['status', 'heap', 'compare', 'native', 'hilog', 'rawheap', 'native_stacks', 'symbolize', 'match_so'] as const },
      input: { type: 'string', description: 'Project-relative input artifact; required except for status.' },
      baseline: { type: 'string', description: 'Project-relative baseline for compare.' },
      mode: { type: 'string', description: 'heap: single|batch|multi; compare: standard|experimental.' },
      database: { type: 'string', description: 'Project-relative native hook DB for native_stacks.' },
      map: { type: 'string', description: 'Project-relative JS address map for native_stacks.' },
      nodeIds: { type: 'array', items: { type: 'integer' }, description: 'Heap node ids for native_stacks, at most 64.' },
      offset: { type: 'string', description: 'Hexadecimal PC offset for symbolize.' },
      buildId: { type: 'string', description: 'Hexadecimal build id for match_so.' },
    },
    output: resultOutput,
    timeoutMs: 240000,
    async execute(args, exec) {
      const result = await ctx.quallens.heavy({
        action: args.action as 'status' | 'heap' | 'compare' | 'native' | 'hilog' | 'rawheap' | 'native_stacks' | 'symbolize' | 'match_so',
        ...(args.input ? { input: args.input } : {}),
        ...(args.baseline ? { baseline: args.baseline } : {}),
        ...(args.mode ? { mode: args.mode } : {}),
        ...(args.database ? { database: args.database } : {}),
        ...(args.map ? { map: args.map } : {}),
        ...(args.nodeIds ? { nodeIds: args.nodeIds } : {}),
        ...(args.offset ? { offset: args.offset } : {}),
        ...(args.buildId ? { buildId: args.buildId } : {}),
      }, exec);
      return result as unknown as never;
    },
    presentCall: present('QualLens heavy', 'read'),
  }));

  ctx.tools.register(defineTool({
    name: 'quallens_check',
    description: 'Run official DevEco CLI static checks (Code Linter / ArkTS) on the current product or one project-relative path, or compare API compatibility between two SDK versions. Read-only; returns locatable findings.',
    parameters: {
      action: { type: 'string', required: true, enum: ['official', 'compat'] as const },
      path: { type: 'string', description: 'Project-relative file or directory for action=official; defaults to the product.' },
      mode: { type: 'string', enum: ['lint', 'arkts', 'both'] as const, description: 'Check mode for action=official.' },
      sourceVersion: { type: 'string', description: 'Source SDK version for action=compat.' },
      targetVersion: { type: 'string', description: 'Target SDK version for action=compat.' },
    },
    output: resultOutput,
    timeoutMs: 180000,
    async execute(args, exec) {
      const result = await ctx.quallens.check({
        action: args.action as 'official' | 'compat',
        ...(args.path ? { path: args.path } : {}),
        ...(args.mode ? { mode: args.mode } : {}),
        ...(args.sourceVersion ? { sourceVersion: args.sourceVersion } : {}),
        ...(args.targetVersion ? { targetVersion: args.targetVersion } : {}),
      }, exec);
      return result as unknown as never;
    },
    presentCall: present('QualLens check', 'read'),
  }));

  ctx.tools.register(defineTool({
    name: 'quallens_preflight',
    description: 'Run read-only QualLens preflight over the current HarmonyOS product: code, design, AppGallery and existing fault evidence summarized together. Never an official audit or pass result; no device calls, builds or file writes.',
    parameters: {
      product: { type: 'string', description: 'HarmonyOS product name for multi-product projects.' },
      appanalyzer: { type: 'string', description: 'Optional project-relative official AppAnalyzer JSON report.' },
    },
    output: resultOutput,
    timeoutMs: 300000,
    async execute(args, exec) {
      const result = await ctx.quallens.preflight({
        ...(args.product ? { product: args.product } : {}),
        ...(args.appanalyzer ? { appanalyzer: args.appanalyzer } : {}),
      }, exec);
      return result as unknown as never;
    },
    presentCall: present('QualLens preflight', 'read'),
  }));

  ctx.tools.register(defineTool({
    name: 'quallens_design_evidence',
    description: 'Validate and merge a project-relative design device-evidence JSON (from design verify) into the H7 design review. Read-only; never calls a device or pretends screen reader/focus/contrast checks passed.',
    parameters: {
      evidence: { type: 'string', required: true, description: 'Project-relative design evidence JSON path.' },
      contract: { type: 'string', description: 'Optional project-relative design contract JSON to recheck.' },
      product: { type: 'string', description: 'HarmonyOS product name for multi-product projects.' },
      pages: { type: 'array', minItems: 1, items: { type: 'string' }, description: 'Optional page route filters; omit for all pages.' },
      devices: { type: 'array', items: { type: 'string', enum: ['phone', 'foldable', 'tablet', 'pc', 'wearable', 'tv'] as const },
        description: 'Target device classes; defaults to the product deviceTypes.' },
    },
    output: resultOutput,
    timeoutMs: 180000,
    async execute(args, exec) {
      const result = await ctx.quallens.designEvidence({
        evidence: args.evidence,
        ...(args.contract ? { contract: args.contract } : {}),
        ...(args.product ? { product: args.product } : {}),
        ...(args.pages ? { pages: args.pages } : {}),
        ...(args.devices ? { devices: args.devices } : {}),
      }, exec);
      return result as unknown as never;
    },
    presentCall: present('QualLens design evidence', 'read'),
  }));

  ctx.tools.register(defineTool({
    name: 'quallens_skill_preflight',
    description: 'Run the read-only Skill/Agent listing material preflight on a project-relative directory: manifest, AgentCard, intents, AIGC declaration and security-material gaps. Never executes skill code or claims an audit pass.',
    parameters: {
      path: { type: 'string', description: 'Project-relative skill directory or file; defaults to the project root.' },
    },
    output: resultOutput,
    timeoutMs: 120000,
    async execute(args, exec) {
      const result = await ctx.quallens.skillPreflight({ ...(args.path ? { path: args.path } : {}) }, exec);
      return result as unknown as never;
    },
    presentCall: present('QualLens skill preflight', 'read'),
  }));

  ctx.tools.register(defineTool({
    name: 'quallens_fault_preflight',
    description: 'List matching built-in fault-rule references from the rule catalog before a diagnosis. Read-only and bounded; it never diagnoses, selects a root cause or fabricates logs.',
    parameters: {
      query: { type: 'string', description: 'Optional keyword or rule-id fragment, at most 120 characters.' },
      classification: { type: 'string', enum: ['mechanism', 'signal', 'faultClassification', 'staticRisk', 'procedure'] as const,
        description: 'Optional rule classification filter.' },
    },
    output: resultOutput,
    timeoutMs: 60000,
    async execute(args, exec) {
      const result = await ctx.quallens.faultPreflight({
        ...(args.query ? { query: args.query } : {}),
        ...(args.classification ? { classification: args.classification } : {}),
      }, exec);
      return result as unknown as never;
    },
    presentCall: present('QualLens fault rule preflight', 'search'),
  }));

  ctx.tools.register(defineTool({
    name: 'quallens_crash_compare',
    description: 'Run local crash rules for a project-relative sample or a manifest of up to five cases. An explicit configured model ID starts optional review and requires native allow-once approval in the current sandbox. Show reads an existing report ID in the current project. Returns aggregate status, counts and timing only.',
    parameters: {
      action: { type: 'string', required: true, enum: ['run', 'show'] as const, description: 'Run a fresh comparison or show a saved summary.' },
      input: { type: 'string', description: 'Project-relative crash log or problem bundle; mutually exclusive with manifest.' },
      manifest: { type: 'string', description: 'Project-relative comparison manifest, up to five cases.' },
      model: { type: 'string', description: 'Optional explicitly selected QualLens model configuration ID; omit for offline rules.' },
      reportId: { type: 'string', description: 'Report ID for show.' },
    },
    output: resultOutput,
    timeoutMs: 600000,
    async execute(args, exec) {
      return await ctx.quallens.crashCompare(args, exec) as unknown as never;
    },
    presentCall: () => ({ card: 'generic' as const, title: 'QualLens crash comparison', kind: 'read' as const }),
  }));

  ctx.tools.register(defineTool({
    name: 'quallens_task',
    description: 'Inspect progress or cancel active QualLens analysis and crash comparison calls in the current project. Cancel targets an exact taskId and only aborts that DSH-started CLI call; it never kills arbitrary processes or rolls back side effects.',
    parameters: {
      action: { type: 'string', required: true, enum: ['progress', 'cancel'] as const, description: 'progress lists active tasks; cancel aborts one taskId.' },
      taskId: { type: 'string', description: 'Task id returned by action=progress; required for cancel.' },
    },
    output: resultOutput,
    timeoutMs: 30000,
    async execute(args, exec) {
      const result = await ctx.quallens.taskControl({
        action: args.action as 'progress' | 'cancel',
        ...(args.taskId ? { taskId: args.taskId } : {}),
      }, exec);
      return result as unknown as never;
    },
    presentCall: present('QualLens task progress', 'read'),
  }));

  ctx.tools.register(defineTool({
    name: 'quallens_query',
    description: 'Search or read QualLens bundled HarmonyOS/ArkUI documentation and fault rules. Returns source hashes and bounded text; use for official guidance and rule evidence.',
    parameters: {
      kind: { type: 'string', required: true, enum: ['docs', 'rules'] as const },
      action: { type: 'string', required: true, enum: ['search', 'catalog', 'read'] as const },
      query: { type: 'string', description: 'Search query for docs search.' },
      id: { type: 'string', description: 'Document or rule id returned by catalog/search.' },
      source: { type: 'string', enum: ['builtin', 'deveco'] as const, description: 'Documentation source; defaults to builtin.' },
      hash: { type: 'string', description: 'Optional source hash for docs read.' },
      startLine: { type: 'integer', description: 'First line for docs read.' },
      endLine: { type: 'integer', description: 'Last line for docs read; at most startLine + 199.' },
      offset: { type: 'integer', description: 'Catalog offset.' },
      limit: { type: 'integer', description: 'Catalog page size.' },
    },
    output: resultOutput,
    timeoutMs: 60000,
    async execute(args, exec) {
      const result = await ctx.quallens.query({
        kind: args.kind as 'docs' | 'rules',
        action: args.action as 'search' | 'catalog' | 'read',
        ...(args.query ? { query: args.query } : {}),
        ...(args.id ? { id: args.id } : {}),
        ...(args.source ? { source: args.source as 'builtin' | 'deveco' } : {}),
        ...(args.hash ? { hash: args.hash } : {}),
        ...(args.startLine !== undefined ? { startLine: args.startLine } : {}),
        ...(args.endLine !== undefined ? { endLine: args.endLine } : {}),
        ...(args.offset !== undefined ? { offset: args.offset } : {}),
        ...(args.limit !== undefined ? { limit: args.limit } : {}),
      }, exec);
      return result as unknown as never;
    },
    presentCall: present('QualLens query', 'search'),
  }));
}
