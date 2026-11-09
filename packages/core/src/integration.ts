import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { CORE_VERSION, SCHEMA_VERSION, contentHash, stableHash } from '@quallens/contracts';
import { projectContext } from './context.js';
import { discoverParser } from './parser.js';
import { KIT_FILE, PLAN_BYTES, managedPath, integrationBytes, readIntegrationFile } from './integration-files.js';
import { insertManagedJson, removeManagedJson, type ManagedJsonEdit } from './integration-json.js';
import { planStartup, removeStartup, type StartupEdits, type StartupStatus } from './integration-startup.js';
import type { IntegrationFile } from './integration-files.js';
export { integrationPath, readIntegrationFile, integrationBytes, PLAN_BYTES } from './integration-files.js';
export type { IntegrationFile } from './integration-files.js';

export interface IntegrationPlan {
  schemaVersion: string; version: string; projectId: string; contextHash: string; planHash: string;
  action: string; files: IntegrationFile[]; inputs?: IntegrationInput[];
  kit: { available: boolean; reason?: string; minimumApi?: number; modules?: string[]; startup?: StartupStatus };
}
export interface IntegrationInput { path: string; expectedText: string | null; expectedDocumentText?: string }
export const integrationPlanHash = (plan: Pick<IntegrationPlan, 'files' | 'inputs'>) =>
  plan.inputs?.length ? stableHash({ files: plan.files, inputs: plan.inputs }) : stableHash(plan.files);
const read = readIntegrationFile;
const byteHash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
async function bundled(packageRoot?: string) {
  const candidates = packageRoot ? [packageRoot] : [path.dirname(fileURLToPath(import.meta.url)),
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../build/node')];
  for (const root of candidates) {
    try {
      const manifest = JSON.parse(await fs.readFile(path.join(root, 'manifest.json'), 'utf8'));
      const text = await fs.readFile(path.join(root, 'hvigor-plugin.cjs'), 'utf8');
      // 包清单 schemaVersion 表示随附包格式（与 restore.mjs/package-dist 一致），
      // 不是报告 schema；不能用 SCHEMA_VERSION 绑定，否则接入计划会误拒有效发行包。
      if (manifest.schemaVersion !== '1.0' || manifest.version !== CORE_VERSION ||
        manifest.files['hvigor-plugin.cjs'] !== contentHash(text)) throw Error('PACKAGE_HASH: 随附包不兼容或被篡改');
      let kit: { text: string; hash: string; minimumApi: number } | undefined;
      if (manifest.kit?.available) {
        const bytes = await fs.readFile(path.join(root, 'quallens-debug-kit.har'));
        const hash = byteHash(bytes);
        if (bytes.length > 1024 * 1024 || manifest.kit.name !== '@quallens/debug-kit' ||
          manifest.kit.minimumApi !== 20 || manifest.files['quallens-debug-kit.har'] !== hash)
          throw Error('PACKAGE_HASH: HAR随附包不兼容或被篡改');
        kit = { text: bytes.toString('base64'), hash, minimumApi: manifest.kit.minimumApi };
      }
      return { text, hash: contentHash(text), kit };
    } catch (e) { if (packageRoot || (e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  }
  throw Error('PACKAGE_MISSING: 缺少已构建随附 Hvigor 包');
}
export async function integrationPlan(root: string, options: {
  product?: string; action?: 'apply' | 'remove' | 'recover'; packageRoot?: string;
  configurationFiles?: Record<string, string>; kitModules?: string[];
  sourceFiles?: Record<string, string>;
} = {}): Promise<IntegrationPlan> {
  const context = await projectContext(root, options.configurationFiles);
  if (context.status !== 'ready') throw Error('CONTEXT: 需要完整工程');
  const product = context.products.find(p => p.name === options.product) ??
    (context.products.length === 1 ? context.products[0] : undefined);
  if (!product?.targetApi) throw Error('PRODUCT: 请明确目标产品和 API');
  const action = options.action ?? 'apply';
  if (!['apply', 'remove', 'recover'].includes(action)) throw Error('ACTION: 不支持的接入操作');
  const files: IntegrationFile[] = [];
  const inputs = new Map<string, IntegrationInput>();
  const sources = new Map<string, string | null>();
  const readSource = async (file: string) => {
    const expectedText = await read(root, file, true);
    const snapshot = options.sourceFiles?.[file] ?? options.configurationFiles?.[file];
    if (snapshot !== undefined && (typeof snapshot !== 'string' || Buffer.byteLength(snapshot) > 1024 * 1024))
      throw Error('SIZE: 启动点快照无效');
    inputs.set(file, { path: file, expectedText, expectedDocumentText: snapshot ?? expectedText?.replace(/\r\n?/g, '\n') });
    return sources.has(file) ? sources.get(file)! : snapshot ?? expectedText;
  };
  let kitInfo: IntegrationPlan['kit'] = { available: false, reason: '本计划不新增Kit' };
  const current = await read(root, 'hvigorfile.ts');
  if (!current) throw Error('CONTEXT: 缺少 hvigorfile.ts');
  const recordText = await read(root, '.quallens/integration.json');
  const recovery = await read(root, '.quallens/recovery.json');
  if (recovery && action !== 'recover') throw Error('RECOVERY: 存在未完成事务，先预览恢复');
  if (action === 'recover') {
    if (!recovery) throw Error('RECOVERY: 无待恢复事务');
    const pending = JSON.parse(recovery) as IntegrationPlan;
    if (pending.schemaVersion !== SCHEMA_VERSION || pending.version !== CORE_VERSION ||
      pending.projectId !== context.projectId || !Array.isArray(pending.files) ||
      pending.files.some(f => !managedPath(f.path) || f.path === '.quallens/recovery.json') ||
      new Set(pending.files.map(f => f.path)).size !== pending.files.length ||
      pending.planHash !== integrationPlanHash(pending)) throw Error('RECOVERY: 无效日志');
    for (const f of pending.files) {
      integrationBytes(f, f.expectedText); integrationBytes(f, f.newText);
      const actual = await read(root, f.path);
      if (actual !== f.expectedText && actual !== f.newText) throw Error(`CONFLICT: ${f.path}`);
      if (actual !== f.expectedText) files.push({ path: f.path, expectedText: actual, newText: f.expectedText, ...(f.encoding ? { encoding: f.encoding } : {}) });
    }
    files.push({ path: '.quallens/recovery.json', expectedText: recovery, newText: null });
  } else {
    let next = options.configurationFiles?.['hvigorfile.ts'] ?? current;
    let record: { schemaVersion: string; version: string; packageHash: string; importBlock: string; entryBlock: string;
      kit?: { hash: string; modules: string[]; edits: ManagedJsonEdit[]; createdConfig: boolean; startup?: StartupEdits } } | undefined;
    if (recordText) {
      record = JSON.parse(recordText);
      if (record!.schemaVersion !== SCHEMA_VERSION || !record!.importBlock || !record!.entryBlock) throw Error('CONFLICT: 接入记录不兼容');
      const installed = await read(root, '.quallens/hvigor-plugin.cjs');
      if (!installed || contentHash(installed) !== record!.packageHash) throw Error('CONFLICT: 随附包被用户修改');
      // 编辑器 Document 的 LF 与磁盘 CRLF 分别保留 hash；仅片段识别对齐当前输入的换行。
      const lineBreak = next.includes('\r\n') ? '\r\n' : '\n';
      record!.importBlock = record!.importBlock.replace(/\r\n?/g, '\n').replace(/\n/g, lineBreak);
      record!.entryBlock = record!.entryBlock.replace(/\r\n?/g, '\n').replace(/\n/g, lineBreak);
      for (const block of [record!.importBlock, record!.entryBlock])
        if (next.split(block).length !== 2) throw Error('CONFLICT: 受管理片段被修改');
      next = next.replace(record!.importBlock, '').replace(record!.entryBlock, '');
    }
    const jsonFiles = new Map<string, string | null>();
    if (record?.kit) {
      const installed = await read(root, KIT_FILE);
      if (!installed || byteHash(Buffer.from(installed, 'base64')) !== record.kit.hash) throw Error('CONFLICT: HAR被用户修改');
      if (record.kit.startup) {
        const startup = record.kit.startup;
        const source = await readSource(startup.page);
        if (source === null) throw Error('CONFLICT: 启动页已删除');
        sources.set(startup.page, removeStartup(source, startup));
        if (await readSource(startup.helper) !== startup.helperText) throw Error('CONFLICT: 启动辅助文件被修改');
        sources.set(startup.helper, null);
      }
      for (const edit of [...record.kit.edits].reverse()) {
        const source = jsonFiles.get(edit.path) ?? options.configurationFiles?.[edit.path] ?? await read(root, edit.path);
        if (source === null) throw Error(`CONFLICT: 配置已删除 ${edit.path}`);
        jsonFiles.set(edit.path, removeManagedJson(source, edit));
      }
      // 新建配置被用户补充时保留其正文，仅移除本工具的字段。
      if (record.kit.createdConfig && jsonFiles.get('quallens.config.json5') === '{}')
        jsonFiles.set('quallens.config.json5', null);
    }
    let newKit: NonNullable<typeof record>['kit'];
    const modules = action === 'remove' ? [] : options.kitModules ?? record?.kit?.modules ?? [];
    if (!Array.isArray(modules) || modules.length > 32 || modules.some(m => typeof m !== 'string') ||
      new Set(modules).size !== modules.length) throw Error('KIT_MODULE: 模块列表无效');
    if (modules.length) {
      const bundle = await bundled(options.packageRoot);
      if (!bundle.kit) throw Error('KIT_MISSING: 未随附真实HAR');
      // 字节码HAR不能靠高targetSdk掩盖较低compatibleSdk；多产品共享模块逐项检查。
      const selected = modules.map(name => context.modules.find(m => m.name === name));
      if (selected.some(m => !m || !['entry', 'feature', 'shared', 'har'].includes(m.type))) throw Error('KIT_MODULE: 需要真实业务模块');
      for (const module of selected) {
        const products = new Set(module!.targets.flatMap(t => t.products));
        const consumers = products.size ? context.products.filter(p => products.has(p.name)) : context.products;
        if (!consumers.length || consumers.some(p => !p.compatibleApi || p.compatibleApi < bundle.kit!.minimumApi ||
          !p.targetApi || p.targetApi < bundle.kit!.minimumApi)) throw Error(`KIT_API: 选中模块的全部产品最低兼容API必须为${bundle.kit.minimumApi}`);
      }
      if (!record?.kit && await read(root, KIT_FILE) !== null) throw Error('CONFLICT: 未管理的同名HAR');
      const edits: ManagedJsonEdit[] = [];
      const configPath = 'quallens.config.json5';
      const config = jsonFiles.has(configPath) ? jsonFiles.get(configPath)! : options.configurationFiles?.[configPath] ?? await read(root, configPath);
      const patched = insertManagedJson(config ?? '{}', ['debugKit', 'enabled'], true, configPath);
      jsonFiles.set(configPath, patched.text); edits.push(patched.edit);
      for (const module of selected) {
        const file = `${module!.path}/oh-package.json5`;
        const source = jsonFiles.get(file) ?? options.configurationFiles?.[file] ?? await read(root, file);
        if (source === null) throw Error(`KIT_MODULE: 缺少 ${file}`);
        const relative = path.posix.relative(module!.path, KIT_FILE);
        const result = insertManagedJson(source, ['dependencies', '@quallens/debug-kit'], `file:${relative}`, file);
        jsonFiles.set(file, result.text); edits.push(result.edit);
      }
      newKit = { hash: bundle.kit.hash, modules, edits, createdConfig: config === null };
      const startup = await planStartup(context, modules, readSource);
      if (startup.edits) {
        newKit.startup = startup.edits;
        sources.set(startup.edits.page, startup.text!);
        sources.set(startup.edits.helper, startup.edits.helperText);
      }
      const expectedText = await read(root, KIT_FILE);
      if (expectedText !== bundle.kit.text) files.push({ path: KIT_FILE, expectedText, newText: bundle.kit.text, encoding: 'base64' });
      kitInfo = { available: true, minimumApi: bundle.kit.minimumApi, modules, startup: startup.status };
    } else if (record?.kit) files.push({ path: KIT_FILE, expectedText: await read(root, KIT_FILE), newText: null, encoding: 'base64' });
    // Remove startup references before dependencies on withdrawal; all files remain one undo/recovery transaction.
    for (const [file, text] of [...sources].reverse()) {
      const expectedText = await read(root, file);
      if (expectedText !== text) files.unshift({ path: file, expectedText, newText: text });
    }
    for (const [file, text] of jsonFiles) {
      const expectedText = await read(root, file);
      if (expectedText !== text) files.push({ path: file, expectedText, newText: text });
    }
    if (action === 'remove') {
      if (record) files.push({ path: 'hvigorfile.ts', expectedText: current, newText: next },
        { path: '.quallens/hvigor-plugin.cjs', expectedText: await read(root, '.quallens/hvigor-plugin.cjs'), newText: null },
        { path: '.quallens/integration.json', expectedText: recordText, newText: null });
    } else {
      const bundle = await bundled(options.packageRoot);
      if (!modules.length) kitInfo = { available: !!bundle.kit, minimumApi: bundle.kit?.minimumApi, modules: [],
        ...(!bundle.kit ? { reason: '未随附真实HAR' } : {}) };
      if (!record && await read(root, '.quallens/hvigor-plugin.cjs') !== null) throw Error('CONFLICT: 未管理的同名包');
      const parser = discoverParser(), ast = parser.parse('hvigorfile.ts', next), k = parser.SyntaxKind;
      if (ast.parseDiagnostics.length) throw Error('CONFIG: hvigorfile.ts 无法解析');
      const declaration = ast.statements.find((s: any) => s.kind === k.ExportAssignment)?.expression;
      const plugins = declaration?.properties?.find((p: any) => p.name?.getText(ast) === 'plugins')?.initializer;
      if (declaration?.kind !== k.ObjectLiteralExpression || plugins?.kind !== k.ArrayLiteralExpression)
        throw Error('CONFIG: 仅支持明确 export default 对象及 plugins 数组；保留其他形态供人工接入');
      if (next.includes('quallensQuality') || next.includes('.quallens/hvigor-plugin.cjs')) throw Error('CONFLICT: 已有非管理接入');
      const eol = next.includes('\r\n') ? '\r\n' : '\n';
      const importBlock = `// QualLens managed import ${CORE_VERSION}${eol}import { quallensQuality as quallensQuality } from './.quallens/hvigor-plugin.cjs';${eol}`;
      const entryBlock = `${eol}    /* QualLens managed ${CORE_VERSION} */ quallensQuality({ product: ${JSON.stringify(product.name)} }),`;
      next = importBlock + next.slice(0, plugins.getStart(ast) + 1) + entryBlock + next.slice(plugins.getStart(ast) + 1);
      const newRecord = JSON.stringify({ schemaVersion: SCHEMA_VERSION, version: CORE_VERSION, packageHash: bundle.hash,
        importBlock, entryBlock, ...(newKit ? { kit: newKit } : {}) }, null, 2);
      for (const file of [{ path: 'hvigorfile.ts', text: next }, { path: '.quallens/hvigor-plugin.cjs', text: bundle.text },
        { path: '.quallens/integration.json', text: newRecord }]) {
        const expectedText = await read(root, file.path);
        if (expectedText !== file.text) files.push({ path: file.path, expectedText, newText: file.text });
      }
    }
  }
  for (const file of files) {
    integrationBytes(file, file.expectedText); integrationBytes(file, file.newText);
    if (!file.encoding && (file.path === 'hvigorfile.ts' || /\.(json5|ets)$/.test(file.path)) && file.expectedText !== null)
      file.expectedDocumentText = options.sourceFiles?.[file.path] ?? options.configurationFiles?.[file.path] ?? file.expectedText.replace(/\r\n?/g, '\n');
  }
  const sourceInputs = [...inputs.values()].filter(input => !files.some(file => file.path === input.path));
  const plan = { schemaVersion: SCHEMA_VERSION, version: CORE_VERSION, projectId: context.projectId, contextHash: context.inputHash,
    planHash: integrationPlanHash({ files, inputs: sourceInputs }), action, files,
    ...(sourceInputs.length ? { inputs: sourceInputs } : {}), kit: kitInfo };
  if (Buffer.byteLength(JSON.stringify(plan)) > PLAN_BYTES) throw Error('SIZE: 接入计划超过6MiB，请减少选择模块');
  return plan;
}
