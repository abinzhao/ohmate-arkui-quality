import path from 'node:path';
import { GovernanceAnalysis, record, list, string, count } from './model.js';
import { relativePath } from '../quality-inputs.js';
import type { AstNode } from '../parser.js';
import { nativeTestReport } from './test-report.js';
import { testGuidance } from '../test-guidance.js';

function impactScope(a: GovernanceAnalysis) {
  const changes = a.input.changedFiles ?? [];
  if (changes.length > 5000) throw Error('GOVERNANCE_CHANGES');
  changes.forEach(relativePath);
  if (!changes.length) a.missing('未指定变更文件；请选择本次新增、修改或删除的工程相对路径');
  const known = new Set([...a.files.map(f => f.file), ...changes]), edges: { from: string; to: string; basis: string }[] = [];
  const manifests = new Map(a.files.filter(f => f.file.endsWith('oh-package.json5'))
    .map(f => [path.posix.dirname(f.file), a.json(f)]));
  const packageStem = (from: string, spec: string): string | undefined => {
    const owner = [...manifests.keys()].filter(folder => folder === '.' || from.startsWith(folder + '/'))
      .sort((x, y) => y.length - x.length)[0];
    const manifest = manifests.get(owner);
    const dependencies = { ...record(manifests.get('.')?.dependencies ?? {}), ...record(manifest?.dependencies ?? {}),
      ...record(manifest?.devDependencies ?? {}) };
    const name = Object.keys(dependencies).filter(name => spec === name || spec.startsWith(name + '/')).sort((x, y) => y.length - x.length)[0];
    const target = dependencies[name];
    if (typeof target !== 'string' || !target.startsWith('file:')) {
      if (!spec.startsWith('@kit.') && !spec.startsWith('@ohos.') && !spec.startsWith('node:'))
        a.missing(`外部依赖 ${spec} 未展开；影响范围只覆盖已读本地源码`);
      return;
    }
    const folder = relativePath(path.posix.normalize(path.posix.join(owner ?? '.', target.slice(5))));
    const entry = manifests.get(folder)?.main;
    return relativePath(path.posix.normalize(path.posix.join(folder, spec !== name ? spec.slice(name.length + 1) : typeof entry === 'string' ? entry : 'Index.ets')));
  };
  for (const { snapshot, ast } of a.sources) {
    const k = a.parser!.SyntaxKind;
    a.walk(ast, n => {
      if ([k.ImportDeclaration, k.ExportDeclaration].includes(n.kind) && n.moduleSpecifier?.text) {
        const spec = n.moduleSpecifier.text as string;
        const stem = spec.startsWith('.') ? path.posix.normalize(path.posix.join(path.posix.dirname(snapshot.file), spec)) :
          packageStem(snapshot.file, spec);
        if (!stem) return;
        const matches = [stem, `${stem}.ets`, `${stem}.ts`, `${stem}/Index.ets`, `${stem}/index.ts`].filter(f => known.has(f));
        if (matches.length === 1) edges.push({ from: snapshot.file, to: matches[0], basis: spec });
        else a.missing(`${snapshot.file}：静态导入 ${spec} ${matches.length ? '存在歧义' : '不在已读范围'}`);
      }
      if (n.kind === k.CallExpression && n.expression?.kind === k.ImportKeyword)
        a.missing(`${snapshot.file}：动态 import 需要运行路径核对`);
      if (n.kind === k.CallExpression && n.expression?.getText() === '$r' && n.arguments?.[0]?.kind === k.StringLiteral) {
        const key = /^app\.(string|color)\.([\w]+)$/.exec(n.arguments[0].text);
        if (!key) return;
        const module = snapshot.file.split('/src/')[0];
        for (const resource of a.files.filter(f => f.file.startsWith(`${module}/src/main/resources/`) && /\/element\/[^/]+\.json$/.test(f.file))) {
          const entries = a.json(resource)?.[key[1]];
          if (Array.isArray(entries) && entries.some(e => e?.name === key[2]))
            edges.push({ from: snapshot.file, to: resource.file, basis: n.arguments[0].text });
        }
      }
    });
  }
  const affected = new Map(changes.map(file => [file, { file, via: '本次变更', depth: 0 }]));
  const queue = [...changes];
  for (let i = 0; i < queue.length; i++) for (const edge of edges.filter(e => e.to === queue[i])) {
    if (affected.has(edge.from)) continue;
    affected.set(edge.from, { file: edge.from, via: edge.to, depth: affected.get(edge.to)!.depth + 1 }); queue.push(edge.from);
  }
  const regression = [...affected.values()].map(item => ({ ...item, test: /\/(?:test|ohosTest)\//.test(item.file),
    action: /\/(?:test|ohosTest)\//.test(item.file) ? '重新运行此测试并导入结果' : '核对入口、成功/失败分支及资源释放，补充关联测试' }));
  return { affected: [...affected.values()], edges, regression };
}
export function analyzeImpact(a: GovernanceAnalysis) {
  const scope = impactScope(a), { regression } = scope;
  a.result.details = scope;
  a.section('影响范围', ['文件', '关联依据', '距离'], regression.map(f => [f.file, f.via, f.depth]));
  a.result.notes.push('范围基于已读静态导入和 string/color 资源引用；不构成完整影响图，不推断跨语言或反射调用。');
}
export function analyzeTests(a: GovernanceAnalysis) {
  const cases: { file: string; name: string; assertions: number; line: number }[] = [];
  for (const { snapshot, ast } of a.sources) {
    const k = a.parser!.SyntaxKind, imports = a.imports(ast);
    a.walk(ast, n => {
      if (n.kind !== k.CallExpression || !['@ohos/hypium:it', 'node:test', 'node:test:test'].includes(a.api(n, imports) ?? '')) return;
      const callback = [...n.arguments].reverse().find((arg: AstNode) => [k.ArrowFunction, k.FunctionExpression].includes(arg.kind));
      if (!callback) { a.missing(`${snapshot.file}：间接测试回调未展开`); return; }
      let assertions = 0;
      const inspect = (call: AstNode) => {
        if ([k.ArrowFunction, k.FunctionExpression, k.FunctionDeclaration, k.ClassDeclaration].includes(call.kind)) return;
        if (call.kind === k.CallExpression) {
          const e = call.expression;
          if (a.api(call, imports)?.startsWith('node:assert')) assertions++;
          if (e.kind === k.PropertyAccessExpression && /^assert/.test(e.name.text) &&
            e.expression?.kind === k.CallExpression && a.api(e.expression, imports) === '@ohos/hypium:expect') assertions++;
        }
        a.parser!.forEachChild(call, inspect);
      };
      inspect(callback.body);
      const name = typeof n.arguments[0]?.text === 'string' ? n.arguments[0].text : '动态测试名称';
      cases.push({ file: snapshot.file, name, assertions, line: ast.getLineAndCharacterOfPosition(n.getStart()).line + 1 });
      if (!assertions) a.add(snapshot, 'TEST-NO-ASSERTION', `用例“${name}”未见受支持断言`,
        '补充与行为结果有关的断言；间接 helper、自定义断言需人工确认。', n);
    });
  }
  const uncovered: { file: string; kind: string; line: number }[] = [];
  a.result.details = { cases, uncovered };
  if (a.input.changedFiles?.length) {
    const scope = impactScope(a);
    const changeCoverage = [...new Set(a.input.changedFiles)].map(file => {
      const reached = new Set([file]), pending = [file];
      for (let i = 0; i < pending.length; i++) for (const edge of scope.edges) {
        if (edge.to === pending[i] && !reached.has(edge.from)) { reached.add(edge.from); pending.push(edge.from); }
      }
      const tests = [...new Set(cases.filter(c => reached.has(c.file)).map(c => c.file))].sort();
      const source = a.files.find(f => f.file === file);
      if (!tests.length && source) a.add(source, 'TEST-CHANGE-UNCOVERED', '变更文件未关联到已识别测试入口',
        '从变更入口分别触发正常输入、边界输入与失败返回，核对结果和资源释放；补充直接或间接调用该入口的测试。', undefined, 0.65);
      return { file, tests, basis: '静态导入/资源可达，不等于执行覆盖' };
    });
    a.result.details.changeCoverage = changeCoverage;
    a.section('变更与测试关联', ['变更文件', '关联测试', '依据'],
      changeCoverage.map(c => [c.file, c.tests.join(' / ') || '未找到', c.basis]));
  }
  if (!cases.length) a.missing('已读源码未识别 Hypium 或 node:test 测试入口');
  if (a.input.report === undefined) a.missing('未导入测试执行结果，静态断言不代表测试通过');
  else {
    const report = record(a.input.report);
    if (report.schema !== 'quallens.tests/1') throw Error('GOVERNANCE_TEST_SCHEMA');
    a.result.details.guidance = testGuidance(report);
    const hashes = record(report.sourceHashes), files = new Map(a.files.map(f => [f.file, f]));
    const native = report.native === undefined ? undefined : nativeTestReport(report.native);
    if (native && report.cases !== undefined) throw Error('GOVERNANCE_TEST_AMBIGUOUS');
    if (native) a.result.details.reportOrigin = native.origin;
    const seen = new Set<string>();
    const results = list(native?.cases ?? report.cases).map(value => {
      const item = record(value), file = relativePath(string(item.file)), name = string(item.name), status = string(item.status);
      if (!['passed', 'failed', 'skipped', 'not-run'].includes(status)) throw Error('GOVERNANCE_TEST_STATUS');
      const suite = item.suite === undefined ? '' : string(item.suite);
      const key = JSON.stringify([file, suite, name]);
      if (seen.has(key)) throw Error('GOVERNANCE_TEST_DUPLICATE');
      seen.add(key);
      return { file, name, status, suite };
    });
    const coverage = report.coverage === undefined ? {} : record(report.coverage);
    const referenced = new Set([...results.map(r => r.file), ...Object.keys(coverage),
      ...a.files.filter(f => /\.(ets|ts)$/.test(f.file) && !/\.d\.ts$/.test(f.file)).map(f => f.file)]);
    let valid = true;
    for (const file of referenced) {
      relativePath(file);
      if (!files.has(file) || hashes[file] !== files.get(file)!.contentHash) {
        a.missing(`${file}：测试或覆盖证据过期/缺少源码身份`); valid = false;
      }
    }
    if (valid) {
      const execution = { passed: 0, failed: 0, skipped: 0, 'not-run': 0 };
      for (const item of results) execution[item.status as keyof typeof execution]++;
      a.result.details.execution = execution;
      a.result.details.results = results;
      for (const item of cases) if (!results.some(r => r.file === item.file && r.name === item.name)) a.missing(`${item.file}：用例 ${item.name} 无执行记录`);
      for (const [file, raw] of Object.entries(coverage)) {
        const c = record(raw), statements = record(c.statementMap), hits = record(c.s);
        for (const [key, location] of Object.entries(statements)) if (count(hits[key]) === 0)
          uncovered.push({ file, kind: 'statement', line: count(record(record(location).start).line) });
        const branches = record(c.branchMap ?? {}), branchHits = record(c.b ?? {});
        for (const [key, value] of Object.entries(branches)) {
          const locations = list(record(value).locations), hit = list(branchHits[key]);
          if (locations.length !== hit.length) throw Error('GOVERNANCE_COVERAGE');
          locations.forEach((loc, i) => { if (count(hit[i]) === 0) uncovered.push({ file, kind: 'branch', line: count(record(record(loc).start).line) }); });
        }
      }
    }
    if (!Object.keys(coverage).length) a.missing('未导入同版本 Istanbul 覆盖率；不能判断路径覆盖');
  }
  a.section('测试入口', ['源码', '用例', '断言数量', '行'], cases.map(c => [c.file, c.name, c.assertions, c.line]));
  a.section('未覆盖位置', ['源码', '类型', '行'], uncovered.map(c => [c.file, c.kind, c.line]));
  a.result.notes.push('断言计数仅为结构检查，不评判断言语义；报告由调用者导入，哈希一致不证明执行者身份。');
}
