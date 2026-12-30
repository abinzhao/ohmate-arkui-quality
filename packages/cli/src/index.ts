import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CORE_VERSION, CRASH_COMPARE_CAPABILITY, CRASH_REVIEW_CAPABILITY, type Finding, type QualityRun, type ToolResult } from '@quallens/contracts';
import { ConfigStore, ModelSettingsStore, projectSettingsView, projectSettingsCandidate, probeModel,
  redactSecretsValue, registerConfigOperation, validateConfig } from '@quallens/agent-runtime';
import { AnalysisInputs, applyBaseline, archiveReport, archiveScan, buildBaseline, compareArchivedReport, compareArchivedScan, crash, finalizeTask, listArchivedReports, mergeOfficialFindings,
  parseApiVersion, parseCompatSdkVersion, projectContext, readArchivedReport,
  readBaseline, testGuidance, writeBaseline, type QualityGatePolicy } from '@quallens/core';
import { parseArguments, commands, commandGroups, commonCommands, commandOptions, commandAbout, commandUsage, required, integer, duration, type Command } from './arguments.js';
import { CliHost, type CliResources } from './host.js';
import { TerminalControls, readInput, emit, outcome, failure, exitCode, codeHint, type CliIO, type CliResult } from './io.js';
import { agentCommand, AgentOutput } from './agent.js';
import { ciCommand } from './ci.js';
import { threadsCommand } from './threads.js';
import { appgalleryCommand } from './appgallery.js';
import { skillReviewCommand } from './skill-review.js';
import { preflightCommand } from './preflight.js';
import { designCommand } from './design.js';
import { assetsCommand } from './assets.js';
import { captureOptions, captureShots } from './capture.js';
import { verifyCommand } from './verify.js';
import { fixCommand } from './fix.js';
import { initCommand } from './init.js';
import { runtimeCommand } from './runtime.js';
import { memoryCommand } from './memory.js';
import { skillsCommand } from './skills.js';
import { evolutionCommand } from './evolution.js';
import { environmentCommand } from './environment.js';
import { decorate, findDiagnosis, findRun, scanRuleView } from './report.js';
import { trendCommand } from './trend.js';
import { renderText } from './render.js';
import { explainError } from './errors.js';
import { serveMcp } from './mcp.js';
import { crashCompareCommand } from './crash-compare.js';
import { exportReport, reportPath } from './export-report.js';
import { modelCommand } from './model-settings.js';
export type { CliResources, CliIO, CliResult };
export { parseArguments };

function fromTool(result: ToolResult): CliResult {
  const unavailable = result.error && /UNAVAILABLE|INCOMPLETE|_REQUIRED$/.test(result.error.code);
  const code = result.error?.code ??
    (result.status === 'completed' ? 'OK' : result.status === 'requiresApproval' ? 'REQUIRES_APPROVAL' : 'INCOMPLETE');
  const hint = codeHint(code);
  return outcome(result, unavailable ? 'incomplete' : result.status, code,
    hint && !result.missing.includes(hint) ? [...result.missing, hint] : result.missing);
}
const globalHelp = () => ({
  version: CORE_VERSION, commands, commandGroups, common: commonCommands, about: commandAbout, commandOptions,
  usage: 'quallens <command> [--project <root>] [--format json|text]',
  approval: '副作用需TTY审阅。安装/配置默认只预览，--apply开启TTY确认；不支持--yes。',
  input: 'analyze --input <文本文件|问题包.zip|->；logs必须提供--device与--bundle；agent --events支持stdin JSON steer/cancel；docs --source deveco 不支持 --offset/--limit/--hash。',
  runtime: 'runtime install <已解包目录> --release <精确版本> --manifest-hash <manifest.json的SHA256> [--home <安装基目录>] [--apply]；默认~/.quallens/runtime。check核验，use <hash>回退，remove解除活动版本，recover恢复未完成事务。',
  formats: '普通JSON为schemaVersion1.0；agent --events为Bridge2.1 NDJSON。'
});
function commandHelp(name: string) {
  const option = commandOptions[name];
  return {
    version: CORE_VERSION, command: name, about: commandAbout[name], usage: commandUsage(name),
    flags: option.flags, values: option.values, positional: option.positional,
    global: ['--project <root>', '--format json|text'],
    ...(option.flags.includes('apply') ? { approval: '需 --apply 且真实 TTY 确认；不支持 --yes。' } : {})
  };
}
/** 扫描报告内层载荷；不是质量扫描时返回 undefined，而不是猜测结构。 */
function scanRun(result: CliResult): QualityRun | undefined {
  const tool = result.data as ToolResult | null;
  const run = tool && typeof tool === 'object' ? tool.data as QualityRun : undefined;
  return run && typeof run === 'object' && typeof run.runId === 'string' && Array.isArray(run.findings) ? run : undefined;
}
/** 基线只在显式请求时生效；缺文件是用户错误，不能静默退化成全量发现。 */
async function scanWithBaseline(result: CliResult, root: string, o: Record<string, string | boolean>): Promise<CliResult> {
  const requested = typeof o['baseline-file'] === 'string' ? o['baseline-file'] : undefined;
  if (o.baseline !== true && requested === undefined) return result;
  const run = scanRun(result);
  if (!run) throw Error('BASELINE_TARGET: 当前结果不是质量扫描报告；--baseline 仅用于 scan 与 ci');
  const loaded = await readBaseline(root, requested, { required: true });
  const applied = applyBaseline(run, loaded.file, loaded.relative);
  return { ...result, data: { ...(result.data as ToolResult), data: applied.run } };
}
async function baselineWrite(command: Command, host: CliHost, signal: AbortSignal): Promise<CliResult> {
  const o = command.options;
  const result = fromTool(await host.projectScan({}, signal));
  const run = scanRun(result);
  if (!run) throw Error(`BASELINE_TARGET: 工程扫描未返回质量报告${result.missing.length ? `：${result.missing.join('；')}` : ''}`);
  const requested = typeof o.file === 'string' ? o.file : undefined;
  const loaded = await readBaseline(host.root, requested);
  const previous = loaded.file;
  const baseline = buildBaseline(run, { previous,
    ...(typeof o.expires === 'string' ? { expiresAt: String(o.expires) } : {}),
    ...(typeof o.reason === 'string' ? { reason: String(o.reason) } : {}) });
  if (o['dry-run']) return outcome({ file: loaded.relative, preview: true, entries: baseline.entries.length,
    findings: run.findings.length, scanStatus: run.status, previous: applyBaseline(run, previous).summary, proposed: baseline.entries });
  const relative = await writeBaseline(host.root, baseline, requested);
  return outcome({ file: relative, entries: baseline.entries.length, findings: run.findings.length,
    scanStatus: run.status, rulesVersion: baseline.source.rulesVersion ?? null, updatedAt: baseline.updatedAt },
  'completed', 'OK', run.status === 'incomplete' ? ['扫描不完整：基线只覆盖本轮实际观察到的发现'] : []);
}
async function deterministic(command: Command, host: CliHost, io: CliIO, terminal: TerminalControls,
  capture?: (run: QualityRun, policy: QualityGatePolicy) => void): Promise<CliResult> {
  const o = command.options;
  if (command.name.startsWith('runtime ')) return runtimeCommand(command, host, io);
  if (command.name.startsWith('environment ')) return environmentCommand(command, host, io);
  if (command.name.startsWith('memory ')) return memoryCommand(command, host, io);
  if (command.name.startsWith('skills ')) return skillsCommand(command, host);
  if (command.name.startsWith('evolution ')) return evolutionCommand(command, host, io);
  if (command.name === 'skill inspect') return skillReviewCommand(command);
  if (command.name.startsWith('appgallery ')) return appgalleryCommand(command, host, io, terminal);
  if (command.name === 'preflight') return preflightCommand(command, host, io);
  if (command.name.startsWith('assets ')) return assetsCommand(command, host, io);
  const call = async (id: string, args: Record<string, unknown> = {}) => fromTool(await host.call(id, args, io.signal));
  if (command.name === 'verify run') return verifyCommand(command, host, io);
  if (command.name === 'design verify') {
    if (command.options.apply !== true || !host.approval) {
      return outcome({ command: 'design verify', requires: '--apply 与真实 TTY 批准' }, 'requiresApproval',
        'REQUIRES_APPROVAL', ['真机校验会启动应用并读取设备布局；请在真实终端加 --apply 后批准']);
    }
    if (command.options.launch === true && command.options['no-launch'] === true)
      throw Error('CLI_ARGUMENT: --launch 与 --no-launch 不能同时使用');
    const device = command.options.device === undefined ? undefined : String(command.options.device).trim();
    if (device && (device.length > 128 || /[\u0000-\u001f]/.test(device)))
      throw Error('CLI_ARGUMENT: --device 必须是 1–128 字符且不含控制字符');
    const density = command.options.density === undefined ? undefined : Number(command.options.density);
    if (density !== undefined && (!Number.isInteger(density) || density < 120 || density > 1200))
      throw Error('CLI_ARGUMENT: --density 必须是 120–1200 的整数');
    const labels = command.options.labels === undefined ? [] :
      String(command.options.labels).split(/[,，]/).map(item => item.trim()).filter(Boolean);
    if (labels.length > 8) throw Error('CLI_ARGUMENT: --labels 最多 8 项');
    if (labels.some(label => label.length > 64)) throw Error('CLI_ARGUMENT: 单个 --labels 项不能超过 64 字符');
    const fold = command.options.fold === undefined ? [] :
      String(command.options.fold).split(/[,，]/).map(item => item.trim()).filter(Boolean);
    if (fold.length > 6) throw Error('CLI_ARGUMENT: --fold 最多 6 项');
    if (fold.some(state => state.length > 40)) throw Error('CLI_ARGUMENT: 单个 --fold 状态不能超过 40 字符');
    const theme = command.options.theme === undefined ? undefined : String(command.options.theme);
    if (theme !== undefined && !['current', 'light', 'dark', 'both'].includes(theme))
      throw Error('CLI_ARGUMENT: --theme 仅支持 current/light/dark/both');
    return call('design.verify', { ...(device ? { device } : {}), ...(density !== undefined ? { density } : {}),
      ...(labels.length ? { labels } : {}), ...(fold.length ? { fold } : {}), ...(theme ? { theme } : {}),
      launch: command.options['no-launch'] !== true });
  }
  if (command.name.startsWith('design ')) return designCommand(command, host, io, terminal);
  if (command.name.startsWith('govern ')) {
    const args: Record<string, unknown> = {};
    for (const key of ['report', 'baseline', 'archive', 'product']) if (o[key] !== undefined) args[key] = o[key];
    if (o['matrix-device'] !== undefined) args.matrixDevice = o['matrix-device'];
    if (o['matrix-source'] !== undefined) args.matrixSource = o['matrix-source'];
    if (o.offset !== undefined) args.offset = integer(command, 'offset', 0,
      args.matrixDevice !== undefined || args.matrixSource !== undefined ? Number.MAX_SAFE_INTEGER : 2000);
    if (o.limit !== undefined) args.limit = integer(command, 'limit', 1, 50);
    if (o['page-key'] !== undefined) args.pageKey = o['page-key'];
    if (o['baseline-archive']) args.baselineArchive = o['baseline-archive'];
    if (o.changed) args.changedFiles = String(o.changed).split(',').map(value => value.trim()).filter(Boolean);
    if (o.locales) args.requiredLocales = String(o.locales).split(',').map(value => value.trim()).filter(Boolean);
    return call(command.name.replace(' ', '.'), args);
  }
  if (command.name.startsWith('deep ')) {
    const args: Record<string, unknown> = { input: required(command, 'input') };
    for (const [flag, key] of [['baseline', 'baseline'], ['map', 'map'], ['identity', 'identity'], ['name-cache', 'nameCache']])
      if (o[flag] !== undefined) args[key] = o[flag];
    if (o['node-ids'] !== undefined) {
      const ids = String(o['node-ids']).split(',');
      if (ids.some(s => !/^\d+$/.test(s) || !Number.isSafeInteger(Number(s))) || ids.length > 16) throw Error('CLI_ARGUMENT: 对象ID应为逗号分隔的非负整数，最多16项');
      args.nodeIds = ids.map(Number);
    }
    if (o.pid !== undefined) args.pid = integer(command, 'pid', 1, 2147483647);
    if (o['frame-budget'] !== undefined) {
      const budget = Number(o['frame-budget']);
      if (!Number.isFinite(budget) || budget < 1 || budget > 1000) throw Error('CLI_ARGUMENT: 帧预算应为1–1000毫秒');
      args.frameBudgetMs = budget;
    }
    return call(command.name.replace(' ', '.'), args);
  }
  if (command.name.startsWith('heavy ')) {
    const operation = command.name.split(' ')[1].replace('native-stacks', 'nativeStacks').replace('match-so', 'matchSo');
    const args: Record<string, unknown> = operation === 'status' ? {} : { input: required(command, 'input') };
    for (const [flag, key] of [['analysis-mode', 'mode'], ['baseline', 'baseline'], ['database', 'database'], ['map', 'map'],
      ['node-ids', 'nodeIds'], ['offset', 'offset'], ['build-id', 'buildId']])
      if (o[flag] !== undefined) args[key] = o[flag];
    return call(`heavy.${operation}`, args);
  }
  if (command.name === 'project' || command.name === 'status') {
    const context = await projectContext(host.root);
    const status = context.status === 'ready' ? 'completed' : context.status === 'not-project' ? 'failed' : 'incomplete';
    return outcome(context, status, status === 'completed' ? 'OK' : status === 'failed' ? 'PROJECT_NOT_FOUND' : 'PROJECT_INCOMPLETE',
      [...context.missing, ...context.errors]);
  }
  if (command.name === 'doctor') return fromTool(await host.runTool('toolchain.doctor',
    (registry, signal) => host.toolchain.register(registry, 'toolchain.doctor', signal), io.signal));
  if (command.name === 'check') return call('quality.devecoCheck', {
    ...(o.path ? { path: String(o.path) } : {}), ...(o['check-mode'] ? { mode: String(o['check-mode']) } : {}) });
  if (command.name === 'check scanner')
    return call('quality.devecoScanner', { ...(o.mode ? { mode: String(o.mode) } : {}) });
  if (command.name === 'check compat') {
    if (command.args[0] === 'versions') {
      if (o['source-version'] !== undefined || o['target-version'] !== undefined)
        throw Error('CLI_ARGUMENT: check compat versions 不接受 --source-version/--target-version');
      return call('quality.devecoCompatVersions', {});
    }
    if (command.args.length) throw Error('CLI_ARGUMENT: check compat 仅支持 versions 子命令');
    return call('quality.devecoCompat', {
      sourceVersion: required(command, 'source-version'), targetVersion: required(command, 'target-version') });
  }
  if (command.name === 'scan') {
    let raw = o.file ? await call('quality.scan', {
      path: o.file, ...(o.archive || o.output || o.official || o.codescanner || o['compat-target'] || o.baseline || o['baseline-file'] ? { fullReport: true } : {})
    }) : fromTool(await host.projectScan({
      // 归档结果必须来自本次冷扫描，不能复用可写磁盘缓存中的发现。
      ...(o.cache === true && o.archive !== true ? { cache: true } : {}),
      ...(o.batch !== undefined ? { batch: integer(command, 'batch', 1, 5000) } : {})
    }, io.signal));
    const observed = scanRun(raw);
    const marker = (observed?.data as { observation?: { schemaVersion?: string } } | undefined)?.observation;
    if (observed?.report && marker?.schemaVersion === 'quallens.scan-observation/1') {
      // CLI 的 TaskReport 可独立读取；工具传输只存一份行数据，在离开工具预算后恢复同一份行。
      observed.report = { ...observed.report, findings: observed.findings, evidence: observed.evidence };
    }
    if (o.official === true) {
      const scan = scanRun(raw);
      if (!scan) throw Error('OFFICIAL_TARGET: 当前结果不是质量扫描报告；--official 仅用于 scan');
      const official = await call('quality.devecoCheck', { mode: 'both' });
      const toolResult = official.data as ToolResult | null;
      const data = toolResult?.data as { findings?: Finding[] } | undefined;
      const merged = mergeOfficialFindings(scan, Array.isArray(data?.findings) ? data.findings : [], {
        status: !toolResult || toolResult.status !== 'completed' ? 'unavailable' :
          data?.findings?.length ? 'completed' : 'incomplete',
        missing: [...(toolResult?.missing ?? []), ...official.missing]
      });
      if (raw.data && typeof raw.data === 'object') (raw.data as ToolResult).data = merged.run;
      raw = { ...raw, status: merged.run.status === 'completed' ? raw.status : 'incomplete',
        missing: [...new Set([...raw.missing, ...merged.summary.missing])] };
    }
    if (o.codescanner === true) {
      const scan = scanRun(raw);
      if (!scan) throw Error('CODESCANNER_TARGET: 当前结果不是质量扫描报告；--codescanner 仅用于 scan');
      const scanner = await call('quality.devecoScanner', {});
      const toolResult = scanner.data as ToolResult | null;
      const data = toolResult?.data as { findings?: Finding[] } | undefined;
      const merged = mergeOfficialFindings(scan, Array.isArray(data?.findings) ? data.findings : [], {
        status: !toolResult || toolResult.status === 'failed' || toolResult.status === 'cancelled' ? 'unavailable' :
          toolResult.status === 'completed' && data?.findings?.length ? 'completed' : 'incomplete',
        sources: ['codescanner'],
        missing: [...(toolResult?.missing ?? []), ...scanner.missing,
          ...(!data?.findings?.length ? ['CodeScanner 未返回资源泄漏发现时只表示未检出，不代表规则全部通过'] : [])]
      });
      if (raw.data && typeof raw.data === 'object') (raw.data as ToolResult).data = merged.run;
      raw = { ...raw, status: merged.run.status === 'completed' ? raw.status : 'incomplete',
        missing: [...new Set([...raw.missing, ...merged.summary.missing])] };
    }
    if (o['compat-target'] !== undefined) {
      if (o.file !== undefined) throw Error('COMPAT_TARGET: --compat-target 只用于工程扫描，单文件扫描请使用 check compat');
      const scan = scanRun(raw);
      if (!scan) throw Error('COMPAT_TARGET: 当前结果不是质量扫描报告；--compat-target 仅用于 scan');
      const target = String(o['compat-target']);
      let source = o['compat-source'] === undefined ? '' : String(o['compat-source']);
      const gaps: string[] = [];
      if (!source) {
        const context = await projectContext(host.root);
        const product = context.products.find(item => item.name === scan.environment.product) ??
          (context.products.length === 1 ? context.products[0] : undefined);
        const api = product?.targetApi;
        if (!api) gaps.push('无法确定当前产品的源 SDK 版本；请传 --compat-source');
        else {
          const listed = await call('quality.devecoCompatVersions', {});
          const listing = listed.data as ToolResult | null;
          const versions = (listing?.data as { versions?: string[] } | undefined)?.versions ?? [];
          const platform = parseApiVersion(product?.targetSdkVersion)?.platform;
          const candidates = [...new Set(versions)].filter(name => {
            const version = parseCompatSdkVersion(name);
            return version?.api === api && version.beta === null && (!platform || version.platform === platform);
          });
          if (listed.status !== 'completed' || !versions.length) {
            gaps.push(...listed.missing, '未取得可用的官方兼容版本列表；请传 --compat-source');
          } else if (candidates.length === 1) source = candidates[0]!;
          else if (candidates.length > 1) {
            gaps.push(`API ${api} 对应多个 Release 版本（${candidates.slice(0, 8).join('、')}）；请传 --compat-source`);
          } else gaps.push(`官方兼容版本列表中没有与 ${platform ? `${platform}（API ${api}）` : `API ${api}`} 匹配的 Release；请传 --compat-source`);
        }
      }
      const compat = source ? await call('quality.devecoCompat', { sourceVersion: source, targetVersion: target }) : undefined;
      const toolResult = compat?.data as ToolResult | undefined;
      const data = toolResult?.data as { findings?: Finding[] } | undefined;
      const merged = mergeOfficialFindings(scan, Array.isArray(data?.findings) ? data.findings : [], {
        status: toolResult?.status === 'completed' ? 'completed' : toolResult?.status === 'incomplete' ? 'incomplete' : 'unavailable',
        sources: ['compat'], truncated: toolResult?.truncated,
        missing: [...new Set([...gaps, ...(compat?.missing ?? []), ...(toolResult?.error ? [toolResult.error.message] : [])])]
      });
      const status = merged.run.status === 'completed' ? raw.status : 'incomplete';
      if (raw.data && typeof raw.data === 'object') {
        const tool = raw.data as ToolResult;
        tool.data = merged.run;
        if (status === 'incomplete' && tool.status === 'completed') tool.status = 'incomplete';
        if (toolResult?.truncated) tool.truncated = true;
      }
      raw = { ...raw, status, code: status === 'incomplete' && raw.code === 'OK' ? 'INCOMPLETE' : raw.code,
        missing: [...new Set([...raw.missing, ...merged.summary.missing])] };
    }
    const run = scanRun(raw);
    const result = await scanWithBaseline(raw, host.root, o);
    if (o.archive && run) {
      try { await archiveScan(host.root, redactSecretsValue(run) as QualityRun); }
      catch { return { ...result, status: 'failed', code: 'REPORT_ARCHIVE_WRITE',
        missing: [...result.missing, `归档无法完成（扫描状态：${run.status}）；请检查归档目录` ] }; }
    }
    return result;
  }
  if (command.name === 'baseline write') return baselineWrite(command, host, io.signal);
  if (command.name === 'ci') return ciCommand(command, host, io, capture);
  if (command.name.startsWith('rules ')) return call('knowledge.rules', command.name === 'rules read' ?
    { id: command.args[0], ...(o.hash ? { sourceHash: o.hash } : {}) } :
    { offset: integer(command, 'offset', 0, 10000, 0), limit: integer(command, 'limit', 1, 100, 40) });
  if (command.name.startsWith('docs ')) {
    const operation = command.name.split(' ')[1], local = o.source === 'deveco', prefix = local ? 'localDocs' : 'knowledge';
    if (operation === 'search') return call(`${prefix}.search`, { query: command.args[0] });
    if (operation === 'generate') return call('quality.docs', { path: required(command, 'file') });
    if (operation === 'catalog') {
      if (local && (o.offset !== undefined || o.limit !== undefined))
        throw Error('CLI_ARGUMENT: 本机 DevEco 文档目录不支持 --offset/--limit');
      return call(`${prefix}.catalog`, local ? {} : {
        offset: integer(command, 'offset', 0, 12000, 0), limit: integer(command, 'limit', 1, 100, 40) });
    }
    if (local) {
      if (o.hash !== undefined) throw Error('CLI_ARGUMENT: 本机 DevEco 文档读取不支持 --hash');
      return call(`${prefix}.read`, { id: command.args[0] });
    }
    const id = command.args[0], embeddedHash = /^kbdoc-\d+-([a-f0-9]{64})$/.exec(id)?.[1];
    if (!embeddedHash) throw Error('CLI_ARGUMENT: 请使用docs catalog/search返回的document id');
    const startLine = integer(command, 'start', 1, Number.MAX_SAFE_INTEGER, 1)!;
    return call('knowledge.read', { id, sourceHash: o.hash ?? embeddedHash, startLine,
      endLine: integer(command, 'end', startLine, startLine + 199, startLine + 119) });
  }
  if (command.name === 'probe') {
    const config = await new ModelSettingsStore().read();
    const active = config.models.find(model => model.id === (o.model ?? config.defaultModelId));
    if (!active) throw Error('MODEL_REQUIRED: 请先配置模型');
    const probe = await probeModel(active.provider, io.signal);
    return outcome(probe, probe.ok ? 'completed' : 'failed', probe.ok ? 'OK' : 'MODEL_PROBE',
      probe.error ? [probe.error] : []);
  }
  if (command.name === 'report trend') return trendCommand(host.root, integer(command, 'limit', 1, 100, 20)!);
  if (command.name === 'report summary') {
    const text = await readInput(required(command, 'input'), io, 8 * 1024 * 1024);
    let value: unknown;
    try { value = JSON.parse(text); } catch { throw Error('REPORT_JSON: 输入不是 JSON'); }
    const source = findRun(value) ?? findDiagnosis(value);
    if (!source) throw Error('REPORT_INPUT: 未找到 QualityRun 或 quallens.diagnosis/1 报告');
    const status = typeof source.status === 'string' ? source.status : 'incomplete';
    const missing = Array.isArray(source.missing) ? source.missing.filter((item): item is string => typeof item === 'string') : [];
    if (o['rule-id'] !== undefined) {
      const run = findRun(value);
      if (!run) throw Error('REPORT_INPUT: --rule-id 仅用于已有扫描报告');
      return outcome(scanRuleView(run, String(o['rule-id'])), status, status === 'completed' ? 'OK' : 'INCOMPLETE', missing);
    }
    return decorate(outcome(source, status, status === 'completed' ? 'OK' : 'INCOMPLETE', missing));
  }
  if (command.name === 'report list') {
    const { items, missing } = await listArchivedReports(host.root, integer(command, 'limit', 1, 100, 20));
    return outcome({ items },
    missing.length ? 'incomplete' : 'completed', missing.length ? 'REPORT_ARCHIVE_PARTIAL' : 'OK', missing);
  }
  if (command.name === 'report show') return outcome(await readArchivedReport(host.root, command.args[0]));
  if (command.name === 'report archive') {
    const text = await readInput(required(command, 'input'), io, 8 * 1024 * 1024);
    let value: unknown;
    try { value = JSON.parse(text); } catch { throw Error('REPORT_JSON: 输入不是 JSON'); }
    const source = findRun(value);
    if (!source) throw Error('REPORT_INPUT: 未找到 QualityRun');
    await archiveReport(host.root, redactSecretsValue(source) as QualityRun);
    return outcome({ runId: source.runId, taskType: source.taskType, status: source.status });
  }
  if (command.name === 'report compare') {
    const archived = await readArchivedReport(host.root, command.args[0]);
    if (archived.archiveKind !== undefined) throw Error('REPORT_INPUT: 工具归档不支持比较');
    const source = archived as QualityRun;
    const comparison = source.taskType === 'scan' ? await compareArchivedScan(host.root, source, 'previous') :
      ['design-review', 'appgallery', 'preflight'].includes(source.taskType) ? await compareArchivedReport(host.root, source) :
        { available: false as const, reason: '该报告类型没有可比较身份' };
    const data = { runId: archived.runId, ...comparison };
    return comparison.available ? outcome(data) : outcome(data, 'incomplete', 'INCOMPLETE');
  }
  if (command.name === 'diagnose') {
    const args: Record<string, unknown> = {};
    if (o.product !== undefined) args.product = o.product;
    if (o.changed !== undefined) args.changedFiles = String(o.changed).split(',').map(value => value.trim()).filter(Boolean);
    const file = o['fault-log'];
    if (file !== undefined && o.input !== undefined) throw Error('CLI_ARGUMENT: --input 与 --fault-log 只能选一个');
    for (const [flag, field] of [['freeze-sample', 'freezeSample'], ['freeze-proof', 'freezeProof']]) {
      if (o[flag] === undefined) continue;
      if (file === undefined && o.input === undefined) throw Error(`CLI_ARGUMENT: --${flag} 需要故障原件`);
      args[field] = required(command, flag);
    }
    if (file !== undefined) {
      const inputs = new AnalysisInputs(host.root, io.signal);
      args.crashText = await inputs.text(required(command, 'fault-log'), 2 * 1024 * 1024);
      await inputs.verify();
    } else if (o.input !== undefined) args.crashText = await readInput(String(o.input), io, 2 * 1024 * 1024);
    if (o.artifact !== undefined) {
      const operation = String(o.artifact);
      if (!['heap', 'trace', 'freeze', 'fd'].includes(operation)) throw Error('CLI_ARGUMENT: --artifact 仅支持 heap/trace/freeze/fd');
      const input = required(command, 'artifact-input');
      args.artifact = { operation, input, ...(o.baseline !== undefined ? { baseline: o.baseline } : {}) };
    } else if (o['artifact-input'] !== undefined || o.baseline !== undefined)
      throw Error('CLI_ARGUMENT: --artifact-input/--baseline 需要同时提供 --artifact');
    if (o.compact === true) args.limits = { maxFindings: 50, maxEvidence: 20, maxEvidenceChars: 500 };
    return call('diagnosis.run', args);
  }
  if (command.name === 'analyze') {
    const freezeSample = typeof o['freeze-sample'] === 'string' ? o['freeze-sample'] : undefined;
    const freezeProof = typeof o['freeze-proof'] === 'string' ? o['freeze-proof'] : undefined;
    if (freezeProof !== undefined && !freezeProof.trim()) throw Error('CLI_ARGUMENT: --freeze-proof 需要有效路径');
    const freezeEvidence = freezeSample || freezeProof;
    if (freezeEvidence && (o.kind === 'diagnostics' || o.kind === 'build'))
      throw Error('CLI_ARGUMENT: --freeze-sample/--freeze-proof 仅用于 Freeze 故障日志');
    const input = required(command, 'input');
    const textOnly = o.kind === 'diagnostics' || o.kind === 'build';
    const nativeLog = typeof o['native-log'] === 'string' ? o['native-log'] : undefined;
    const map = typeof o['source-map'] === 'string' ? o['source-map'] : undefined;
    const identity = typeof o['symbol-identity'] === 'string' ? o['symbol-identity'] : undefined;
    const nameCache = typeof o['name-cache'] === 'string' ? o['name-cache'] : undefined;
    const hstack = typeof o.hstack === 'string' ? o.hstack : undefined;
    const hstackMapping = typeof o['hstack-mapping'] === 'string' ? o['hstack-mapping'] : undefined;
    if (hstack !== undefined && (!hstack.trim() || textOnly || freezeEvidence || nativeLog))
      throw Error('CLI_ARGUMENT: --hstack 需要有效路径，仅用于崩溃发布态还原');
    if (hstack !== undefined && !hstackMapping?.trim())
      throw Error('CLI_ARGUMENT: --hstack 需要同时提供 --hstack-mapping');
    if (hstackMapping !== undefined && !hstack?.trim())
      throw Error('CLI_ARGUMENT: --hstack-mapping 仅与 --hstack 一起使用');
    if (hstack !== undefined && map !== undefined)
      throw Error('CLI_ARGUMENT: --hstack 与 --source-map 不能同时使用');
    const deviceRetest = typeof o['device-retest'] === 'string' ? o['device-retest'] : undefined;
    if (deviceRetest !== undefined && (!deviceRetest.trim() || textOnly || freezeEvidence || nativeLog))
      throw Error('CLI_ARGUMENT: --device-retest 需要有效路径，仅用于 ArkTS 故障设备复测');
    const staticRescan = typeof o['static-rescan'] === 'string' ? o['static-rescan'] : undefined;
    if (staticRescan !== undefined && (!staticRescan.trim() || textOnly || freezeEvidence || nativeLog))
      throw Error('CLI_ARGUMENT: --static-rescan 需要有效路径，仅用于 ArkTS 故障静态复扫');
    if ((identity !== undefined || nameCache !== undefined) && !map?.trim())
      throw Error('CLI_ARGUMENT: --symbol-identity/--name-cache 需要同时提供 --source-map');
    if (map !== undefined && (!map.trim() || textOnly || freezeEvidence))
      throw Error('CLI_ARGUMENT: --source-map 需要有效路径，仅用于崩溃符号补证');
    if (nativeLog !== undefined && (textOnly || freezeEvidence))
      throw Error('CLI_ARGUMENT: --native-log 仅用于 Native 故障补证');
    const structured = !textOnly && (input.endsWith('.zip') || input.endsWith('.json'));
    if (typeof o.model === 'string') {
      if (o['no-model'] || textOnly || structured || freezeEvidence || nativeLog !== undefined || map !== undefined ||
        hstack !== undefined || deviceRetest !== undefined || staticRescan !== undefined)
        throw Error('CLI_ARGUMENT: --model 仅用于普通崩溃文本；问题包请使用 crash compare');
      const config = await new ModelSettingsStore().read();
      const selected = config.models.find(item => item.id === o.model);
      if (!selected) throw Error('MODEL_REQUIRED: 未配置所选模型');
      const text = await readInput(input, io, 2 * 1024 * 1024);
      const run = await host.analysis.execute('crash', { projectRoot: host.root, text, provider: selected.provider,
        modelPolicy: 'required', configRevision: config.revision }, io.signal);
      return outcome(run, run.status, run.status === 'completed' ? 'OK' : 'INCOMPLETE', [...run.missing, ...run.errors]);
    }
    if (structured || nativeLog !== undefined || map !== undefined || hstack !== undefined || deviceRetest !== undefined || staticRescan !== undefined) {
      const hstackOutput = hstack ? await readInput(hstack, io, 8 * 1024 * 1024) : undefined;
      const payload = { projectRoot: host.root, modelPolicy: 'none',
        ...(structured ? { importPath: path.resolve(input) } : { text: await readInput(input, io, 2 * 1024 * 1024) }),
        ...(freezeSample ? { freezeSample } : {}), ...(freezeProof ? { freezeProof } : {}),
        ...(nativeLog !== undefined ? { nativeLog } : {}),
        ...(deviceRetest !== undefined ? { deviceRetest } : {}),
        ...(staticRescan !== undefined ? { staticRescan } : {}),
        ...(map !== undefined ? { symbols: { map, identity, nameCache } } :
          hstack ? { symbols: { map: hstackMapping!, identity, nameCache, mode: 'hstack' as const, hstackOutput } } : {}) };
      const run = finalizeTask(await crash({ ...payload, signal: io.signal }, await host.loadKnowledge()), payload);
      return outcome(run, run.status, run.status === 'completed' ? 'OK' : 'INCOMPLETE', [...run.missing, ...run.errors]);
    }
    const text = await readInput(input, io, textOnly ? 32000 : 2 * 1024 * 1024);
    return call(o.kind === 'diagnostics' ? 'diagnostics.analyze' : o.kind === 'build' ? 'build.analyze' : 'crash.analyze',
      { text, ...(freezeSample ? { freezeSample } : {}), ...(freezeProof ? { freezeProof } : {}),
        ...(o['no-model'] || freezeEvidence ? { modelPolicy: 'none' } : {}) });
  }
  if (command.name === 'test run') {
    if (command.options.apply !== true || !host.approval)
      return outcome({ command: 'test run', requires: '--apply 与真实 TTY 批准' }, 'requiresApproval', 'REQUIRES_APPROVAL',
        ['执行测试会构建/安装并运行用例；请在真实终端加 --apply 后批准']);
    const args = { module: required(command, 'module'), type: command.options.type ?? 'local',
      coverage: command.options.coverage !== 'false', ...(command.options.scope ? { scope: command.options.scope } : {}),
      ...(command.options.asan ? { asan: true } : {}) };
    const result = fromTool(await host.runTool('toolchain.test',
      (registry, signal) => host.toolchain.register(registry, 'toolchain.test', signal), io.signal, args));
    const data = result.data && typeof result.data === 'object' ? result.data as { report?: unknown } : undefined;
    if (data?.report) result.data = { ...data, guidance: testGuidance(data.report) };
    return result;
  }
  if (command.name === 'test service') {
    const action = command.args[0] ?? '';
    if (!['list', 'run'].includes(action)) throw Error('CLI_ARGUMENT: 动作仅支持 list/run');
    if (action === 'list') return call('test.serviceList');
    const service = required(command, 'service');
    if (!/^[A-Za-z][\w.-]{0,63}$/.test(service)) throw Error('CLI_ARGUMENT: --service 必须是检测服务的 ServiceKey');
    const bundle = required(command, 'bundle');
    if (!/^[A-Za-z][\w]*(?:\.[A-Za-z][\w]*){1,15}$/.test(bundle)) throw Error('CLI_ARGUMENT: --bundle 必须是合法包名');
    const device = o.device === undefined ? undefined : String(o.device).trim();
    if (device && (device.length > 128 || /[\u0000-\u001f]/.test(device)))
      throw Error('CLI_ARGUMENT: --device 必须是 1–128 字符且不含控制字符');
    const duration = o.duration === undefined ? undefined : integer(command, 'duration', 1, 1440);
    const type = o.type === undefined ? undefined : String(o.type).trim();
    if (type !== undefined && !/^[a-z][a-z0-9-]{0,31}(?:,[a-z][a-z0-9-]{0,31}){0,7}$/.test(type))
      throw Error('CLI_ARGUMENT: --type 必须是逗号分隔的小写检测类型');
    if (command.options.apply !== true || !host.approval)
      return outcome({ command: 'test service run', requires: '--apply 与真实 TTY 批准' }, 'requiresApproval',
        'REQUIRES_APPROVAL', ['DevEco Testing 会在设备上执行检测服务；请在真实终端加 --apply 后批准']);
    return call('test.serviceRun', { service, bundleName: bundle, ...(device ? { device } : {}),
      ...(duration !== undefined ? { duration } : {}), ...(type ? { type } : {}) });
  }
  if (command.name === 'sync' || command.name === 'build') return fromTool(await host.runTool(`toolchain.${command.name}`,
    (registry, signal) => host.toolchain.register(registry, `toolchain.${command.name}`, signal), io.signal));
  if (command.name === 'serve mcp') return serveMcp(host, io);
  if (command.name === 'device capture') {
    if (command.options.apply !== true || !host.approval) {
      return outcome({ command: 'device capture', requires: '--apply 与真实 TTY 批准' }, 'requiresApproval',
        'REQUIRES_APPROVAL', ['抓图会启动/重装应用并点击页面；请在真实终端加 --apply 后批准']);
    }
    const capture = await captureShots(host, io, captureOptions(command));
    // `fromTool` owns status/code/hint projection; expose the capture payload
    // itself rather than nesting the whole ToolResult under `data`.
    return { ...fromTool(capture.result), data: capture.result.data };
  }
  if (command.name === 'device list' || command.name === 'emulator list') return call(command.name.replace(' ', '.'));
  if (command.name === 'device displays') {
    const device = command.options.device === undefined ? undefined : String(command.options.device).trim();
    if (device && (device.length > 128 || /[\u0000-\u001f]/.test(device)))
      throw Error('CLI_ARGUMENT: --device 必须是 1–128 字符且不含控制字符');
    return call('device.displays', { ...(device ? { device } : {}) });
  }
  if (command.name === 'emulator start' || command.name === 'emulator stop')
    return call(command.name.replace(' ', '.'), { name: required(command, 'name') });
  if (command.name === 'device network') {
    const action = command.args[0] ?? '';
    if (!['start', 'stop', 'list'].includes(action)) throw Error('CLI_ARGUMENT: 动作仅支持 start/stop/list');
    const device = command.options.device === undefined ? undefined : String(command.options.device).trim();
    if (device && (device.length > 128 || /[\u0000-\u001f]/.test(device)))
      throw Error('CLI_ARGUMENT: --device 必须是 1–128 字符且不含控制字符');
    const id = command.options.id === undefined ? undefined : integer(command, 'id', 1, 9999);
    if (action === 'start' && id === undefined) throw Error('CLI_ARGUMENT: start 需要 --id <场景ID>');
    if (action === 'list') return call('device.networkList', { ...(device ? { device } : {}) });
    if (command.options.apply !== true || !host.approval)
      return outcome({ command: 'device network', requires: '--apply 与真实 TTY 批准' }, 'requiresApproval',
        'REQUIRES_APPROVAL', ['弱网模拟会修改设备全局网络状态；请在真实终端加 --apply 后批准']);
    return call('device.environment', { action: `network-${action}`, ...(device ? { device } : {}),
      ...(id !== undefined ? { scenarioId: id } : {}) });
  }
  if (command.name === 'device location') {
    const action = command.args[0] ?? '';
    if (!['set', 'clear'].includes(action)) throw Error('CLI_ARGUMENT: 动作仅支持 set/clear');
    const device = command.options.device === undefined ? undefined : String(command.options.device).trim();
    if (device && (device.length > 128 || /[\u0000-\u001f]/.test(device)))
      throw Error('CLI_ARGUMENT: --device 必须是 1–128 字符且不含控制字符');
    const lat = command.options.lat === undefined ? undefined : Number(String(command.options.lat));
    const lng = command.options.lng === undefined ? undefined : Number(String(command.options.lng));
    if (action === 'set') {
      if (lat === undefined || lng === undefined || !Number.isFinite(lat) || !Number.isFinite(lng))
        throw Error('CLI_ARGUMENT: set 需要 --lat 与 --lng');
      if (lat < -90 || lat > 90 || lng < -180 || lng > 180)
        throw Error('CLI_ARGUMENT: --lat 需在 -90–90、--lng 在 -180–180');
    }
    if (command.options.apply !== true || !host.approval)
      return outcome({ command: 'device location', requires: '--apply 与真实 TTY 批准' }, 'requiresApproval',
        'REQUIRES_APPROVAL', ['模拟定位会修改设备全局位置；请在真实终端加 --apply 后批准']);
    if (action === 'clear') return call('device.environment', { action: 'location-clear', ...(device ? { device } : {}) });
    return call('device.environment', { action: 'location-set', latitude: lat!, longitude: lng!,
      ...(device ? { device } : {}) });
  }
  if (command.name === 'emulator create') {
    const name = command.args[0] ?? '';
    if (!name) throw Error('CLI_ARGUMENT: 需要模拟器名称');
    const imageRoot = required(command, 'image-root');
    if (command.options.apply !== true || !host.approval)
      return outcome({ command: 'emulator create', requires: '--apply 与真实 TTY 批准' }, 'requiresApproval',
        'REQUIRES_APPROVAL', ['创建模拟器会写入本地实例目录；请在真实终端加 --apply 后批准']);
    return call('emulator.create', { name, imageRoot,
      ...(command.options['screen-profile'] !== undefined ? { screenProfile: String(command.options['screen-profile']) } : {}),
      ...(command.options.storage !== undefined ? { storage: integer(command, 'storage', 2, 1023) } : {}),
      ...(command.options.memory !== undefined ? { memory: integer(command, 'memory', 2, 32) } : {}),
      ...(command.options.force === true ? { force: true } : {}) });
  }
  if (command.name === 'crash analyze') {
    if (o.mode !== undefined && !['crash', 'stack'].includes(String(o.mode)))
      throw Error('CLI_ARGUMENT: --mode 仅支持 crash/stack');
    return call('crash.inspect', { path: required(command, 'path'),
      ...(o.mode !== undefined ? { mode: String(o.mode) } : {}),
      ...(o.limit !== undefined ? { limit: integer(command, 'limit', 1, 100, 20) } : {}) });
  }
  if (command.name === 'crash collect') {
    const fromSeconds = duration(command, 'from', 1, 86400, 600)!;
    const toSeconds = duration(command, 'to', 0, 86399, 0)!;
    if (toSeconds >= fromSeconds) throw Error('CLI_ARGUMENT: --to 必须小于 --from');
    return call('crash.collect', {
      device: required(command, 'device'), bundleName: required(command, 'bundle'),
      ...(o['max-faultlogs'] !== undefined ? { maxFaultLogs: integer(command, 'max-faultlogs', 1, 8, 4) } : {}),
      fromSeconds, toSeconds
    });
  }
  if (command.name === 'logs') {
    if (o.level !== undefined && !['D', 'I', 'W', 'E', 'F'].includes(String(o.level)))
      throw Error('CLI_ARGUMENT: --level 仅支持 D/I/W/E/F');
    return call('device.logs', {
      device: required(command, 'device'), bundleName: required(command, 'bundle'), level: o.level ?? 'I',
      tail: integer(command, 'tail', 1, 2000, 200), followSeconds: integer(command, 'follow', 0, 300, 0),
      fromSeconds: integer(command, 'from', 1, 86400, 60), toSeconds: integer(command, 'to', 0, 86399, 0)
    });
  }
  if (command.name === 'scaffold preview') return call('scaffold.preview', {
    name: required(command, 'name'), target: path.resolve(required(command, 'target')),
    apiLevel: integer(command, 'api', 17, 999, 26), deviceType: o['device-type'] ?? 'phone',
    ...(o.bundle ? { bundleName: o.bundle } : {})
  });
  if (command.name === 'config show') {
    const config = await new ConfigStore(host.root).read();
    return outcome(redactSecretsValue(projectSettingsView(config)));
  }
  if (command.name === 'config update') {
    const current = await new ConfigStore(host.root).read();
    const candidate = validateConfig(JSON.parse(await readInput(required(command, 'input'), io, 256 * 1024)));
    projectSettingsCandidate(current, candidate);
    const revision = integer(command, 'revision', 0, Number.MAX_SAFE_INTEGER);
    if (revision === undefined) throw Error('CLI_ARGUMENT: 需要 --revision');
    if (revision !== current.revision) throw Error('CONFIG_CONFLICT');
    const plan = { operation: 'config.update', expectedRevision: revision, config: candidate, before: projectSettingsView(current) };
    if (!(o.apply === true && host.approval)) return outcome({ plan }, 'requiresApproval', 'REQUIRES_APPROVAL');
    io.error.write(JSON.stringify(redactSecretsValue({ plan }), null, 2) + '\n');
    const result = await host.runTool('config.update', async registry => {
      await registerConfigOperation(registry, host.root, candidate, revision, '更新当前工程Agent配置');
    }, io.signal);
    return fromTool(result);
  }
  throw Error('CLI_ARGUMENT: 未知命令');
}

/** 单条CLI输出与Agent事件流分开；关闭资源失败时不能输出成功。 */
export async function runCli(argv: string[], io: CliIO, resources: CliResources = {
  resources: fileURLToPath(new URL('.', import.meta.url)), workerEntry: new URL('./quallens.mjs', import.meta.url)
}): Promise<number> {
  const controller = new AbortController();
  io = { ...io, signal: AbortSignal.any([io.signal, controller.signal]) };
  const terminal = new TerminalControls(io, () => controller.abort(Error('CANCELLED')));
  let command: Command | undefined, host: CliHost | undefined, result: CliResult = outcome(null);
  let agent: AgentOutput | undefined, report: QualityRun | undefined, document: string | undefined;
  let documentMode = false;
  try {
    command = parseArguments(argv);
    io.signal.throwIfAborted();
    if (command.options.help && command.name !== 'help') result = outcome(commandHelp(command.name));
    else if (command.name === 'help') {
      // 子命令名可能由两个词组成（如 fix apply、baseline write），按完整词序列解析。
      const topic = command.args.join(' ');
      if (!topic) result = outcome(globalHelp());
      else if (commandOptions[topic]) result = outcome(commandHelp(topic));
      else throw Error(`CLI_ARGUMENT: 未知命令：${topic}；使用 --help 查看入口`);
    }
    else if (command.name === 'explain') {
      const code = command.args[0];
      if (!code) throw Error('CLI_ARGUMENT: 需要错误码，例如 quallens explain PROJECT_PATH');
      result = outcome(explainError(code));
    }
    else if (command.name === 'version') result = outcome({ version: CORE_VERSION, capabilities: [CRASH_COMPARE_CAPABILITY, CRASH_REVIEW_CAPABILITY] });
    else {
      const requested = path.resolve(String(command.options.project ?? process.cwd()));
      let root: string;
      try { root = await fs.realpath(requested); }
      catch { throw Error(`PROJECT_PATH: --project 路径不存在或不可读：${requested}`); }
      if (!(await fs.stat(root)).isDirectory()) throw Error(`PROJECT_PATH: --project 必须指向目录：${requested}`);
      // Capture is the default poster path when no screenshots were supplied;
      // it still goes through the same TTY approval as any other device write.
      const wantsCapture = (command.name === 'assets poster' && command.options['no-capture'] !== true &&
        (command.options.capture === true || (!command.options.shots && !command.options['dark-shots']))) ||
        (command.name === 'appgallery check' && command.options.capture === true);
      const interactive = terminal.interactive &&
        (command.options.apply === true || command.name === 'agent' || wantsCapture);
      host = new CliHost(root, resources, {
        ...(command.options.product ? { product: String(command.options.product) } : {}),
        ...(command.options.mode ? { buildMode: command.options.mode as 'debug' | 'release' } : {})
      }, interactive ? terminal.approve : undefined);
      if (command.name === 'agent') {
        agent = new AgentOutput(host, command, io);
        report = await agentCommand(command, host, io, terminal, agent);
        result = outcome(report, report.status, report.status === 'completed' ? 'OK' : 'INCOMPLETE', report.missing);
      } else if (command.name.startsWith('fix ')) result = await fixCommand(command, host, terminal, io);
      else if (command.name === 'init') result = await initCommand(command, host, terminal);
      else if (command.name.startsWith('threads ')) result = await threadsCommand(command, host, terminal);
      else if (command.name.startsWith('model ') || command.name === 'context compact')
        result = await modelCommand(command, root, io);
      else {
        const output = commandOptions[command.name]?.values.includes('report-format') && typeof command.options.output === 'string'
          ? command.options.output : undefined;
        documentMode = output === '-';
        const target = output && !documentMode && command.name !== 'ci' ? await reportPath(root, output, false) : undefined;
        let ciRun: QualityRun | undefined, gate: QualityGatePolicy | undefined;
        result = command.name === 'crash compare' ? await crashCompareCommand(command, host, io, terminal)
          : await deterministic(command, host, io, terminal, documentMode && command.name === 'ci' ?
            (run, policy) => { ciRun = run; gate = policy; } : undefined);
        if (output && (target || documentMode) &&
          !(command.name === 'crash compare' && !['completed', 'incomplete'].includes(result.status))) {
          io.signal.throwIfAborted();
          ({ result, document } = await exportReport(result, output, String(command.options['report-format'] ?? 'json'), target, ciRun, gate));
        }
      }
    }
  } catch (error) { result = failure(error, io.signal, command?.name); }
  finally {
    terminal.close();
    try { await host?.close(); } catch (error) { report = undefined; result = failure(error, new AbortController().signal); }
  }
  if (io.signal.aborted && result.status !== 'failed' && !(command?.name === 'crash compare' && result.status === 'cancelled'))
    result = outcome(report ?? null, 'cancelled', 'CANCELLED');
  // The MCP server owns stdout as a JSON-RPC channel; a CLI result frame would corrupt it.
  if (command?.name === 'serve mcp') return exitCode(result.status);
  if (command?.name !== 'report show') result = decorate(result);
  try {
    if (documentMode) {
      if (document !== undefined && result.status !== 'cancelled')
        await new Promise<void>((resolve, reject) => io.output.write(document, error => error ? reject(error) : resolve()));
      else await emit(io.error, result);
    } else if (command?.options.events && agent) {
      if (report) await agent.finish(report); else await agent.fail(result.code, result.status === 'cancelled');
    } else if (command?.options.format === 'text' || (io.output.isTTY === true && command?.options.format !== 'json')) {
      const text = renderText(command?.name ?? '', result, CORE_VERSION);
      await new Promise<void>((resolve, reject) => io.output.write(text, error => error ? reject(error) : resolve()));
    } else await emit(io.output, result);
  } catch (error) {
    // 输出失败时仍要让调用方拿到任务终态；不能只剩通用启动失败。
    try {
      io.error.write(JSON.stringify({ schemaVersion: '1.0', status: result.status, code: 'CLI_OUTPUT_FAILED',
        data: null, missing: [String(error).slice(0, 200)] }) + '\n');
    } catch { /* stderr 也失败时保持原退出码。 */ }
    return 1;
  }
  return exitCode(result.status);
}
