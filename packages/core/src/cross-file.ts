import path from 'node:path';
import type { TextSnapshot } from '@quallens/contracts';
import type { QualityAnalysis } from './quality-analysis.js';

/**
 * 工程级轻量跨文件符号/类型/状态消费者索引。
 * 只读取调用者提供的源码快照，不做额外文件系统访问，不执行用户代码。
 */
export interface CrossFileExport {
  name: string; file: string; kind: 'component' | 'class' | 'function' | 'type';
  requiredParams: string[];
  stateFields: { name: string; decorator: string }[];
}
export interface CrossFileStateConsumer {
  typeName: string; declaredIn: string; consumer: string; fields: string[];
}
export interface CrossFileIndex {
  files: string[];
  exports: Map<string, CrossFileExport>;
  imports: Map<string, Map<string, CrossFileExport>>;
  stateConsumers: CrossFileStateConsumer[];
  findings: { file: string; ruleId: string; start: number; end: number; message: string; messageEn: string;
    suggestion: string; suggestionEn: string; confidence: number; evidence: { file: string; symbol: string } }[];
}

const IDENT = '[A-Za-z_$][\\w$]*';
const DECORATOR = `@${IDENT}(?:\\([^)\\n]*\\))?`;
const COMPONENT_DECORATORS = new Set(['Component', 'ComponentV2', 'Entry', 'Observed', 'ObservedV2', 'ReusableV2']);
const STATE_DECORATORS = new Set(['State', 'Local', 'Param', 'Prop', 'Link', 'ObjectLink', 'Provide', 'Consume', 'Trace', 'Track']);

function moduleKeys(file: string): string[] {
  const normalized = file.replace(/\\/g, '/').replace(/^\.\//, '');
  const keys = [normalized];
  const withoutExt = normalized.replace(/\.(?:ets|ts)$/, '');
  if (withoutExt !== normalized) keys.push(withoutExt, `${withoutExt}/Index`);
  else keys.push(`${normalized}/Index`);
  return [...new Set(keys)];
}

function braceBody(text: string, open: number): { start: number; end: number } | undefined {
  if (text[open] !== '{') return undefined;
  let depth = 0, quote = '';
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '/' && text[i + 1] === '/') { const line = text.indexOf('\n', i + 2); i = line < 0 ? text.length : line; continue; }
    if (ch === '/' && text[i + 1] === '*') { const end = text.indexOf('*/', i + 2); i = end < 0 ? text.length : end + 1; continue; }
    if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return { start: open, end: i };
  }
  return undefined;
}

function decoratorsBefore(text: string, offset: number): { text: string; decorators: string[] } {
  // 只回看同一声明前的注释/装饰器区域，避免把上一个成员的装饰器误算到当前成员。
  const limit = Math.max(0, offset - 600);
  const raw = text.slice(limit, offset);
  const last = Math.max(raw.lastIndexOf(';'), raw.lastIndexOf('}'), raw.lastIndexOf('{'));
  const tail = raw.slice(last + 1);
  const decorators: string[] = [];
  for (const match of tail.matchAll(new RegExp(DECORATOR, 'g'))) decorators.push(match[0].slice(1).split('(')[0]);
  return { text: tail, decorators };
}

function exportsOf(snapshot: TextSnapshot): CrossFileExport[] {
  const result: CrossFileExport[] = [];
  const text = snapshot.text;
  const declaration = new RegExp(`(?:export\\s+(?:default\\s+)?)?(?:abstract\\s+)?(struct|class|function|type|interface)\\s+(${IDENT})`, 'g');
  for (const match of text.matchAll(declaration)) {
    const kindText = match[1], name = match[2];
    const before = decoratorsBefore(text, match.index!);
    // `@ComponentV2 export struct X` 与 `export struct X` 都是导出；只有显式 export 的声明才进入跨文件解析。
    if (!/\bexport\b/.test(match[0])) continue;
    const isComponent = before.decorators.some(item => item === 'Component' || item === 'ComponentV2' || item === 'Entry');
    const stateFields: CrossFileExport['stateFields'] = [];
    const requiredParams: string[] = [];
    if (kindText === 'struct' || kindText === 'class') {
      const open = text.indexOf('{', match.index! + match[0].length);
      const body = open < 0 ? undefined : braceBody(text, open);
      if (body) {
        const inner = text.slice(body.start + 1, body.end);
        for (const member of inner.matchAll(new RegExp(`((?:${DECORATOR}\\s*)+)(?:(?:readonly|private|protected|public|static)\\s+)*(${IDENT})\\s*(\\??\\s*[:=(])`, 'g'))) {
          const decorators = [...member[1].matchAll(new RegExp(DECORATOR, 'g'))].map(item => item[0].slice(1).split('(')[0]);
          if (decorators.includes('Require') && decorators.some(item => item === 'Param' || item === 'Prop'))
            requiredParams.push(member[2]);
          for (const decorator of decorators) if (STATE_DECORATORS.has(decorator))
            stateFields.push({ name: member[2], decorator });
        }
      }
    }
    result.push({ name, file: snapshot.file.replace(/\\/g, '/'), kind: isComponent ? 'component' :
      kindText === 'class' ? 'class' : kindText === 'function' ? 'function' : 'type',
      requiredParams: [...new Set(requiredParams)], stateFields: [...new Map(stateFields.map(item => [item.name, item])).values()] });
  }
  return result;
}

function importsOf(snapshot: TextSnapshot, exports: Map<string, CrossFileExport>, byFile: Map<string, string[]>): Map<string, CrossFileExport> {
  const result = new Map<string, CrossFileExport>();
  const baseDir = path.posix.dirname(snapshot.file.replace(/\\/g, '/'));
  for (const match of snapshot.text.matchAll(/import\s+(?:type\s+)?\{([^}]+)\}\s+from\s+['"](\.[^'"]+)['"]/g)) {
    const spec = match[2];
    const base = path.posix.normalize(path.posix.join(baseDir, spec)).replace(/^\.\//, '');
    const candidates = byFile.get(base) ?? [];
    if (!candidates.length) continue;
    for (const binding of match[1].split(',')) {
      const [imported, local = imported] = binding.trim().split(/\s+as\s+/).map(item => item.trim());
      if (!imported || !local || imported === 'type') continue;
      const exported = exports.get(`${candidates[0]}:${imported}`);
      if (exported) result.set(local, exported);
    }
  }
  return result;
}

function callArguments(text: string, openParen: number): { keys: string[]; unknown: boolean; end: number } | undefined {
  let i = openParen + 1;
  while (/\s/.test(text[i] ?? '')) i++;
  if (text[i] === ')') return { keys: [], unknown: false, end: i + 1 };
  if (text[i] !== '{') return { keys: [], unknown: true, end: i + 1 };
  const body = braceBody(text, i);
  if (!body) return undefined;
  const inner = text.slice(i + 1, body.end);
  if (/\.\.\./.test(inner)) return { keys: [], unknown: true, end: body.end + 1 };
  const keys: string[] = [];
  let depth = 0, quote = '';
  for (let p = 0; p < inner.length; p++) {
    const ch = inner[p];
    if (quote) {
      if (ch === '\\') p++;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) depth--;
    else if (depth === 0) {
      const key = new RegExp(`^\\s*(${IDENT})\\s*[:?]`).exec(inner.slice(p));
      if (key) { keys.push(key[1]); p += key[0].length - 1; }
      else if (inner[p] === ',') continue;
      else {
        // 非标识符键（计算属性、展开、方法简写）使“缺失”判断不成立，保守跳过。
        if (!/^\s*[,}\n]/.test(inner.slice(p))) return { keys: [], unknown: true, end: body.end + 1 };
      }
    }
  }
  return { keys: [...new Set(keys)], unknown: false, end: body.end + 1 };
}

/**
 * 构建跨文件索引并在 project 扫描中为消费者文件补充确定性契约发现。
 * 不改变单文件/压力扫描的默认结果（无跨文件 import 时不产生发现）。
 */
export function buildCrossFileIndex(files: TextSnapshot[]): CrossFileIndex {
  const normalized = files.map(snapshot => ({ ...snapshot, file: snapshot.file.replace(/\\/g, '/') }));
  const exports = new Map<string, CrossFileExport>();
  const byFile = new Map<string, string[]>();
  const fileExports = new Map<string, CrossFileExport[]>();
  for (const snapshot of normalized) {
    const list = exportsOf(snapshot);
    fileExports.set(snapshot.file, list);
    for (const item of list) exports.set(`${item.file}:${item.name}`, item);
    for (const key of moduleKeys(snapshot.file)) {
      if (!byFile.has(key)) byFile.set(key, []);
      byFile.get(key)!.push(snapshot.file);
    }
  }
  const imports = new Map<string, Map<string, CrossFileExport>>();
  const stateConsumers: CrossFileStateConsumer[] = [];
  const findings: CrossFileIndex['findings'] = [];
  for (const snapshot of normalized) {
    const imported = importsOf(snapshot, exports, byFile);
    imports.set(snapshot.file, imported);
    for (const [local, target] of imported) {
      if (target.kind === 'component' && target.requiredParams.length) {
        const pattern = new RegExp(`\\b${local}\\s*\\(`, 'g');
        for (const call of snapshot.text.matchAll(pattern)) {
          // 跳过 import 行、声明与类型位置；只检查组件调用实参对象。
          const linePrefix = snapshot.text.slice(snapshot.text.lastIndexOf('\n', call.index!) + 1, call.index!);
          if (/^\s*(?:import|export|type|class|interface)\b/.test(linePrefix) || /\bnew\s*$/.test(linePrefix)) continue;
          const args = callArguments(snapshot.text, call.index! + call[0].length - 1);
          if (!args || args.unknown) continue;
          const missing = target.requiredParams.filter(param => !args.keys.includes(param));
          if (!missing.length) continue;
          const start = call.index!, end = start + local.length;
          findings.push({ file: snapshot.file, ruleId: 'ARKUI-CROSS-FILE-REQUIRED-PARAM', start, end,
            message: `${local}({...}) 缺少跨文件组件 ${target.name} 声明的必填参数：${missing.join('、')}`,
            messageEn: `${local}({...}) is missing required parameters declared by ${target.name}: ${missing.join(', ')}`,
            suggestion: `在调用处补齐 ${missing.join('、')}，或与 ${target.file} 的 @Require @Param 契约对齐；当前仅报告可静态确定的缺失字段。`,
            suggestionEn: `Pass ${missing.join(', ')} at the call site or align the @Require @Param contract in ${target.file}; only statically certain omissions are reported.`,
            confidence: 0.9, evidence: { file: target.file, symbol: target.name } });
        }
      }
      if (target.stateFields.length) {
        const fields = target.stateFields.filter(field =>
          new RegExp(`\\.${field.name}\\b`).test(snapshot.text) ||
          new RegExp(`\\b${field.name}\\b`).test(snapshot.text)).map(field => field.name);
        if (fields.length) stateConsumers.push({ typeName: target.name, declaredIn: target.file,
          consumer: snapshot.file, fields });
      }
    }
  }
  return { files: normalized.map(snapshot => snapshot.file), exports, imports, stateConsumers, findings };
}

/** 仅向已有 QualityRun 追加可静态确定的跨文件契约发现；未知/动态参数保守不报。 */
export function analyzeCrossFile(quality: QualityAnalysis, files: TextSnapshot[],
  include?: (finding: CrossFileIndex['findings'][number]) => boolean): CrossFileIndex {
  const index = buildCrossFileIndex(files);
  const snapshots = new Map(files.map(snapshot => [snapshot.file.replace(/\\/g, '/'), snapshot]));
  for (const finding of index.findings) {
    if (include && !include(finding)) continue;
    const snapshot = snapshots.get(finding.file);
    if (!snapshot) continue;
    quality.add('component-spec', snapshot, { start: finding.start, end: finding.end }, finding.ruleId,
      'structure', finding.message, finding.messageEn, finding.suggestion, finding.suggestionEn,
      `Cross-file symbols; required params from ${finding.evidence.file}:${finding.evidence.symbol}; static call arguments only`,
      finding.confidence);
  }
  return index;
}
