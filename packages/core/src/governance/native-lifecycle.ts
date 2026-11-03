import { GovernanceAnalysis } from './model.js';

const pairs = [
  { create: 'napi_create_reference', release: 'napi_delete_reference', out: 3, input: 1, kind: 'NAPI引用' },
  { create: 'napi_create_async_work', release: 'napi_delete_async_work', out: 6, input: 1, kind: 'NAPI异步工作' },
  { create: 'napi_open_handle_scope', release: 'napi_close_handle_scope', out: 1, input: 1, kind: 'NAPI句柄作用域' },
  { create: 'napi_open_escapable_handle_scope', release: 'napi_close_escapable_handle_scope', out: 1, input: 1, kind: 'NAPI可逃逸作用域' },
  { create: 'napi_create_threadsafe_function', release: 'napi_release_threadsafe_function', out: 10, input: 0, kind: 'NAPI线程安全函数' }
];
const handlePattern = /^[A-Za-z_]\w*(?:(?:\.|->)[A-Za-z_]\w*)*$/;
/** Lexical candidates, never a C++ semantic or leak proof. Pair only in the same exact block. */
export function nativeLifecycle(a: GovernanceAnalysis) {
  const resources: { file: string; line: number; kind: string; handle: string; environment: string;
    releaseSites: number[]; start: number; end: number }[] = [];
  for (const snapshot of a.files.filter(f => /\.(cpp|cc|cxx|c|hpp|h)$/.test(f.file))) {
    let text = snapshot.text.replace(/R"([^ ()\\\t\r\n]{0,16})\([\s\S]*?\)\1"|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g,
      m => m.replace(/[^\r\n]/g, ' '));
    if (/\/\*|["']/.test(text)) { a.missing(`${snapshot.file}：Native注释或字符串不完整，未解析`); continue; }
    if (/^\s*#\s*(?:if|define)/m.test(text)) a.missing(`${snapshot.file}：宏与条件编译未展开，Native调用仅为候选`);
    text = text.replace(/^[ \t]*#[^\r\n]*(?:\\\r?\n[^\r\n]*)*/gm, m => m.replace(/[^\r\n]/g, ' '));
    const tokens = [...text.matchAll(/[A-Za-z_]\w*|->|::|[^\s]/g)].map(m => ({ text: m[0], start: m.index, end: m.index + m[0].length }));
    if (tokens.length > 200000) { a.missing(`${snapshot.file}：Native词法项达到上限`); continue; }
    const opening: number[] = [], ends = new Map<number, number>();
    let malformed = false;
    for (const [i, token] of tokens.entries()) {
      if (['(', '{', '['].includes(token.text)) opening.push(i);
      else if ([')', '}', ']'].includes(token.text)) {
        const j = opening.pop();
        if (j === undefined || '({['[')}]'.indexOf(token.text)] !== tokens[j].text) { malformed = true; break; }
        ends.set(j, i);
      }
    }
    if (malformed || opening.length) { a.missing(`${snapshot.file}：Native括号未配对，未解析`); continue; }
    const calls: { api: string; args: string[]; block: number; start: number; end: number; line: number }[] = [], blocks: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      a.input.signal?.throwIfAborted();
      const token = tokens[i];
      if (token.text === '{') blocks.push(i);
      if (token.text === '}') blocks.pop();
      if (!blocks.length || !pairs.some(p => [p.create, p.release].includes(token.text)) || tokens[i + 1]?.text !== '(' ||
        ['.', '->', '::'].includes(tokens[i - 1]?.text)) continue;
      const end = ends.get(i + 1);
      if (end === undefined || tokens[end + 1]?.text === '{') continue;
      const args: string[] = [];
      let start = i + 2;
      for (let j = start; j <= end; j++) {
        if (j === end || tokens[j].text === ',') {
          args.push(tokens.slice(start, j).map(t => t.text).join('')); start = j + 1;
        } else if (ends.has(j)) j = ends.get(j)!;
      }
      calls.push({ api: token.text, args, block: blocks.at(-1)!, start: token.start, end: tokens[end].end,
        line: text.slice(0, token.start).split('\n').length });
    }
    const pending = new Map<string, typeof resources[number]>();
    for (const call of calls) {
      const pair = pairs.find(p => p.create === call.api || p.release === call.api)!;
      const create = pair.create === call.api;
      const raw = call.args[create ? pair.out : pair.input] ?? '';
      const handle = create && raw.startsWith('&') ? raw.slice(1) : create ? '' : raw;
      const environment = pair.input === 0 ? '(句柄绑定)' : call.args[0] ?? '';
      if (!handlePattern.test(handle) || pair.input !== 0 && !handlePattern.test(environment)) {
        a.missing(`${snapshot.file}:${call.line} ${call.api} 的句柄或环境无法静态绑定`); continue;
      }
      const key = `${call.block}:${environment}:${pair.kind}:${handle}`;
      if (create) {
        if (resources.length >= 2000) { a.missing('Native资源候选达到2000项上限'); break; }
        if (pending.has(key)) a.add(snapshot, 'NATIVE-RESOURCE-OVERWRITE', `${pair.kind} 在未见释放前再次写入 ${handle}`,
          '核对调用成功条件及旧句柄所有权，不能把后一次释放计给前一次创建。', {
            getStart: () => call.start, getEnd: () => call.end
          }, 0.6);
        const item = { file: snapshot.file, line: call.line, kind: pair.kind, handle, environment,
          releaseSites: [] as number[], start: call.start, end: call.end };
        resources.push(item); pending.set(key, item);
      } else {
        pending.get(key)?.releaseSites.push(call.line); pending.delete(key);
      }
    }
    for (const item of resources.filter(r => r.file === snapshot.file && !r.releaseSites.length))
      a.add(snapshot, 'NATIVE-RESOURCE-UNPAIRED', `${item.kind} 未见同块、同环境、同句柄释放`,
        '核对finalizer、取消、异常和跨函数所有权；宏、模板、返回状态及引用计数需编译器和动态快照验证。词法候选不证明泄漏。',
        { getStart: () => item.start, getEnd: () => item.end }, 0.55);
  }
  a.section('Native资源候选', ['源码', '申请行', '资源', '句柄', '环境', '释放行'],
    resources.map(r => [r.file, r.line, r.kind, r.handle, r.environment, r.releaseSites.join(',') || '未见']));
  if (resources.length) a.missing('Native配对仅覆盖NAPI直接调用的同词法块；不证明宏展开、分支释放、线程安全或动态持有关系');
  return resources;
}
