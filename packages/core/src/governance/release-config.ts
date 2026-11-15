import path from 'node:path';
import type { AstNode } from '../parser.js';
import type { TextSnapshot } from '@quallens/contracts';
import { GovernanceAnalysis, list, record, string } from './model.js';

interface RuleOptions { module: string; at: string; mode?: string; value: Record<string, unknown>; snapshot: TextSnapshot; }
interface Rules { flags: Set<string>; lines: { flag: string; line: number }[]; }

const keyFlags = ['-enable-property-obfuscation', '-enable-string-property-obfuscation', '-enable-toplevel-obfuscation',
  '-enable-export-obfuscation', '-enable-filename-obfuscation', '-enable-bytecode-obfuscation',
  '-enable-bytecode-obfuscation-debugging'];
const keepFlags = ['-keep-property-name', '-keep-global-name', '-keep-file-name', '-keep-export', '-keep', '-keep-dts', '-keep-uncompact'];

function collect(value: unknown, at: string, out: RuleOptions[], module: string, snapshot: TextSnapshot, mode?: string) {
  if (Array.isArray(value)) { value.forEach((child, index) => collect(child, `${at}[${index}]`, out, module, snapshot, mode)); return; }
  if (!value || typeof value !== 'object') return;
  const own = record(value);
  const nextMode = typeof own.name === 'string' ? own.name : mode;
  for (const [key, child] of Object.entries(own)) {
    if (key === 'ruleOptions' && child && typeof child === 'object' && !Array.isArray(child))
      out.push({ module, at: `${at}.${key}`, ...(nextMode ? { mode: nextMode } : {}), value: record(child), snapshot });
    else collect(child, `${at}.${key}`, out, module, snapshot, nextMode);
  }
}

function rules(snapshot: TextSnapshot): Rules {
  const flags = new Set<string>(), lines: { flag: string; line: number }[] = [];
  snapshot.text.split('\n').forEach((raw, index) => {
    const line = raw.replace(/(^|\s)(#|\/\/).*$/, '').trim();
    if (!line.startsWith('-')) return;
    const flag = line.split(/\s+/)[0];
    flags.add(flag); lines.push({ flag, line: index + 1 });
  });
  return { flags, lines };
}

function lineRange(snapshot: TextSnapshot, index: number): { start: number; end: number } {
  const start = snapshot.text.lastIndexOf('\n', Math.max(0, index)) + 1;
  const next = snapshot.text.indexOf('\n', index);
  return { start, end: next < 0 ? snapshot.text.length : next };
}

function filesOf(value: Record<string, unknown>, key: string): string[] {
  const raw = value[key];
  return Array.isArray(raw) ? raw.filter(item => typeof item === 'string') as string[] : [];
}

/** Locate a rule file referenced by a module build profile. */
function ruleFile(a: GovernanceAnalysis, module: string, relative: string): TextSnapshot | undefined {
  const normalized = path.posix.normalize(relative.replace(/^\.\//, ''));
  const file = module === '.' ? normalized : `${module}/${normalized}`;
  const snapshot = a.files.find(item => item.file === file);
  if (!snapshot) a.missing(`${file}: 混淆规则文件未读取，无法核对 keep 规则`);
  return snapshot;
}

export function analyzeReleaseConfig(a: GovernanceAnalysis) {
  const profiles = a.files.filter(file => file.file === 'build-profile.json5' || file.file.endsWith('/build-profile.json5'));
  if (!profiles.length) { a.missing('未找到 build-profile.json5，无法读取发布混淆配置'); return; }
  const options: RuleOptions[] = [];
  for (const snapshot of profiles) {
    const value = a.json(snapshot);
    if (!value) continue;
    const module = path.posix.dirname(snapshot.file) || '.';
    collect(value, '$', options, module, snapshot);
  }
  if (!options.length) {
    a.result.notes.push('未发现 arkOptions.obfuscation.ruleOptions；不把“未配置混淆”判定为缺陷。');
    a.section('构建配置', ['模块', '构建模式', '混淆开关', '规则文件', '消费者规则'],
      profiles.map(snapshot => [path.posix.dirname(snapshot.file) || '.', '—', '未配置', '—', '—']));
    return;
  }
  const configRows: (string | number)[][] = [], flagRows: (string | number)[][] = [];
  for (const option of options) {
    const enabled = option.value.enable === true;
    const ruleFiles = filesOf(option.value, 'files');
    const consumerFiles = filesOf(option.value, 'consumerFiles');
    configRows.push([option.module, option.mode ?? 'default', enabled ? '已开启' : '未开启',
      ruleFiles.join(', ') || '—', consumerFiles.join(', ') || '—']);
    if (option.mode && option.mode !== 'release') continue;
    const parsed = ruleFiles.map(file => ruleFile(a, option.module, file)).filter(Boolean) as TextSnapshot[];
    const merged: Rules = { flags: new Set(), lines: [] };
    for (const snapshot of parsed) {
      const current = rules(snapshot);
      for (const flag of current.flags) merged.flags.add(flag);
      merged.lines.push(...current.lines);
    }
    for (const flag of keyFlags) flagRows.push([option.module, flag, merged.flags.has(flag) ? '已配置' : '未配置']);
    const enableIndex = option.snapshot.text.indexOf('"enable"');
    const enableRange = lineRange(option.snapshot, enableIndex < 0 ? 0 : enableIndex);
    if (enabled && !ruleFiles.length)
      a.addRange(option.snapshot, 'RELEASE-OBFUSCATION-RULES-MISSING',
        `${option.module} 的 release 混淆已开启，但未配置规则文件`, '补充 obfuscation-rules.txt 并核对当前构建产物；不要只依赖模板默认值。',
        enableRange.start, enableRange.end, 0.9);
    if (enabled && a.input.targetApi !== undefined && a.input.targetApi < 10)
      a.addRange(option.snapshot, 'RELEASE-OBFUSCATION-API-VERSION',
        `${option.module} 目标 API ${a.input.targetApi} 低于源码混淆要求的 API 10`, '核对目标 SDK；源码混淆 API 10+，字节码混淆 API 20+。',
        enableRange.start, enableRange.end, 0.85);
    if (merged.flags.has('-enable-bytecode-obfuscation') && a.input.targetApi !== undefined && a.input.targetApi < 20)
      a.addRange(option.snapshot, 'RELEASE-OBFUSCATION-API-VERSION',
        `${option.module} 启用字节码混淆，但目标 API ${a.input.targetApi} 低于 API 20`, '核对目标 SDK；字节码混淆 API 20+。',
        enableRange.start, enableRange.end, 0.85);

    // Source signals are candidates: they show where a keep rule may be
    // required, not that the current release build is broken.
    type Signal = { node: AstNode; snapshot: TextSnapshot };
    let dynamicImport: Signal | undefined, route: Signal | undefined, json: Signal | undefined, publicExport: Signal | undefined;
    const routerBindings = new Set<string>();
    for (const { snapshot, ast } of a.sources) {
      if (option.module !== '.' && !snapshot.file.startsWith(`${option.module}/`)) continue;
      for (const statement of ast.statements ?? []) {
        if (statement.kind !== a.parser!.SyntaxKind.ImportDeclaration) continue;
        if (statement.moduleSpecifier?.text === '@ohos.router' && statement.importClause?.name)
          routerBindings.add(statement.importClause.name.text);
      }
      a.walk(ast, (node: AstNode) => {
        const k = a.parser!.SyntaxKind, text = node.getText(ast);
        if (node.kind === k.CallExpression && node.expression?.kind === k.ImportKeyword && !dynamicImport) dynamicImport = { node, snapshot };
        if (node.kind === k.CallExpression && node.expression?.kind === k.PropertyAccessExpression) {
          const name = node.expression.name?.text, receiver = node.expression.expression;
          if (receiver?.kind === k.Identifier && routerBindings.has(receiver.text) &&
            ['push', 'pushUrl', 'replaceUrl', 'pushNamedRoute'].includes(name) && !route) route = { node, snapshot };
          if (receiver?.kind === k.Identifier && receiver.text === 'JSON' &&
            ['parse', 'stringify'].includes(name) && !json) json = { node, snapshot };
        }
        if (!publicExport && /(^|\/)Index\.ets$/.test(snapshot.file) &&
          (node.kind === k.ExportDeclaration || node.kind === k.ExportAssignment)) publicExport = { node, snapshot };
        if (!publicExport && /(^|\/)Index\.ets$/.test(snapshot.file) &&
          [k.FunctionDeclaration, k.ClassDeclaration, k.InterfaceDeclaration, k.EnumDeclaration].includes(node.kind) &&
          (node.modifiers ?? []).some((m: AstNode) => m.kind === k.ExportKeyword)) publicExport = { node, snapshot };
      });
    }
    if (enabled && merged.flags.has('-enable-filename-obfuscation') && (dynamicImport || route) && !merged.flags.has('-keep-file-name')) {
      const signal = dynamicImport ?? route!;
      a.add(signal.snapshot, 'RELEASE-KEEP-FILE-NAME-MISSING',
        `${option.module} 启用文件名混淆，但存在动态导入或路由字符串，未见 -keep-file-name`, '核对动态导入、路由表和运行时路径，补充最小 keep 白名单；不要关闭混淆代替核对。', signal.node, 0.7);
    }
    if (enabled && merged.flags.has('-enable-property-obfuscation') && json && !merged.flags.has('-keep-property-name'))
      a.add(json.snapshot, 'RELEASE-KEEP-PROPERTY-MISSING',
        `${option.module} 启用属性混淆，但源码存在 JSON 序列化/解析，未见 -keep-property-name`,
        '核对 JSON 字段、数据库字段和动态属性，补充最小 keep 白名单；静态线索不证明运行失败。', json.node, 0.65);
    if (enabled && merged.flags.has('-enable-export-obfuscation') && publicExport &&
      !merged.flags.has('-keep-global-name') && !merged.flags.has('-keep-export'))
      a.add(publicExport.snapshot, 'RELEASE-KEEP-EXPORT-MISSING',
        `${option.module} 启用导入导出混淆，但模块 Index.ets 存在公开导出，未见 -keep-global-name/-keep-export`,
        '核对 HAR/HSP 对外接口和属性，补充消费者需要的 keep 规则。', publicExport.node, 0.6);
    const moduleJson = a.files.find(file => file.file === `${option.module}/src/main/module.json5`);
    const moduleValue = moduleJson ? a.json(moduleJson) : undefined;
    const moduleRecord = moduleValue?.module && typeof moduleValue.module === 'object' ?
      moduleValue.module as Record<string, unknown> : moduleValue;
    const moduleType = typeof moduleRecord?.type === 'string' ? moduleRecord.type : undefined;
    if (enabled && ['har', 'shared'].includes(moduleType ?? '') && publicExport && !consumerFiles.length)
      a.addRange(option.snapshot, 'RELEASE-CONSUMER-RULES-MISSING',
        `${option.module} 是 ${moduleType} 且存在公开导出，但未配置 consumerFiles`, '为直接消费者提供最小 consumer-rules.txt，并在消费工程构建验证。',
        enableRange.start, enableRange.end, 0.7);
  }
  a.section('构建配置', ['模块', '构建模式', '混淆开关', '规则文件', '消费者规则'], configRows);
  a.section('关键开关', ['模块', '开关', '状态'], flagRows);
  if (!a.result.findings.length) a.result.notes.push('未发现需要整改的混淆配置线索；本项不证明混淆强度或安全收益。');
  a.result.details.releaseConfig = { options: options.length, flags: flagRows.length };
}
