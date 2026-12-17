import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const allowed = {
  contracts: [], core: ['contracts'], toolchain: ['contracts'],
  'agent-runtime': ['contracts', 'core', 'toolchain'],
  'core-bridge': ['contracts', 'core', 'agent-runtime', 'toolchain'],
  cli: ['contracts', 'core', 'agent-runtime', 'toolchain'],
  'dsh-plugin': [],
  'hvigor-plugin': ['contracts', 'core']
};
const shortName = name => name.replace('@quallens/', '');
const coreRuntimeInputs = new Map([
  ['src/crash-report.ts', new Set(['./reports.js'])],
  ['src/docs-report.ts', new Set(['node:crypto', './reports.js', './syntax.js', './docs-site-browser.js'])],
  ['src/docs-project.ts', new Set(['node:fs/promises', 'node:path', '@quallens/contracts', 'json5', './context.js'])],
  ['src/scan-arkui-rules.ts', new Set(['@quallens/contracts', './quality-rule-registry.js'])],
  ['src/quality-rule-registry.ts', new Set(['./quality-rule-sources.js', './quality-rule-severity.js'])]
]);
function imports(text, file, runtimeOnly = false) {
  const result = [];
  const ast = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  function visit(node) {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier) &&
      (!runtimeOnly || !(ts.isImportDeclaration(node) ? node.importClause?.isTypeOnly : node.isTypeOnly)))
      result.push(node.moduleSpecifier.text);
    if (ts.isImportEqualsDeclaration(node) && (!runtimeOnly || !node.isTypeOnly) && ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteralLike(node.moduleReference.expression)) result.push(node.moduleReference.expression.text);
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      ts.isIdentifier(node.expression) && node.expression.text === 'require') &&
      node.arguments.length === 1 && ts.isStringLiteralLike(node.arguments[0])) result.push(node.arguments[0].text);
    if (!runtimeOnly && ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteralLike(node.argument.literal)) result.push(node.argument.literal.text);
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return result;
}
function exported(manifest, subpath) {
  if (typeof manifest.exports === 'string') return subpath === '';
  if (!manifest.exports) return false;
  const keys = Object.keys(manifest.exports);
  return keys.some(key => key === (subpath ? `.${subpath}` : '.'));
}
/** 输入源码而非正则扫描示例文本；检查类型导入、重导出和静态动态导入。 */
export function checkImportGraph(packages, files) {
  const errors = [], edges = new Map(packages.map(p => [p.name, new Set()]));
  const byName = new Map(packages.map(p => [p.name, p]));
  function edge(owner, dependency) {
    edges.get(owner.name).add(dependency);
    if (!(allowed[shortName(owner.name)] ?? []).includes(shortName(dependency)))
      errors.push(`DIRECTION ${owner.name} → ${dependency}`);
  }
  for (const owner of packages) {
    if (!Object.hasOwn(allowed, shortName(owner.name))) errors.push(`PACKAGE_UNREGISTERED ${owner.name}`);
    for (const dependency of Object.keys(owner.dependencies ?? {}))
      if (byName.has(dependency)) edge(owner, dependency);
  }
  for (const { file, text } of files) {
    const owner = packages.find(p => file.startsWith(p.directory + path.sep));
    if (!owner) { errors.push(`OWNER ${file}`); continue; }
    const coreInputs = shortName(owner.name) === 'core'
      ? coreRuntimeInputs.get(path.relative(owner.directory, file).split(path.sep).join('/')) : undefined;
    if (coreInputs) for (const specifier of imports(text, file, true))
      if (!coreInputs.has(specifier)) errors.push(`CORE_DOMAIN_DIRECTION ${file} → ${specifier}`);
    for (const specifier of imports(text, file)) {
      if (specifier.startsWith('.')) {
        const target = path.resolve(path.dirname(file), specifier);
        if (!target.startsWith(owner.directory + path.sep)) errors.push(`RELATIVE_ESCAPE ${file} → ${specifier}`);
        continue;
      }
      if (!specifier.startsWith('@quallens/')) continue;
      const name = specifier.split('/').slice(0, 2).join('/');
      const target = byName.get(name);
      if (!target) { errors.push(`PACKAGE_MISSING ${file} → ${name}`); continue; }
      if (name === owner.name) { errors.push(`SELF_IMPORT ${file}`); continue; }
      edge(owner, name);
      if (!Object.hasOwn(owner.dependencies ?? {}, name)) errors.push(`UNDECLARED ${file} → ${name}`);
      if (!exported(target, specifier.slice(name.length))) errors.push(`PRIVATE_IMPORT ${file} → ${specifier}`);
    }
  }
  const visited = new Set(), visiting = new Set();
  function visit(name, chain) {
    if (visiting.has(name)) { errors.push(`CYCLE ${[...chain, name].join(' → ')}`); return; }
    if (visited.has(name)) return;
    visiting.add(name);
    for (const dependency of edges.get(name) ?? []) visit(dependency, [...chain, name]);
    visiting.delete(name); visited.add(name);
  }
  for (const name of edges.keys()) visit(name, []);
  return [...new Set(errors)];
}
if (path.basename(process.argv[1] ?? '') === 'check-boundaries.mjs') {
  const root = path.resolve(import.meta.dirname, '..'), packages = [], files = [];
  for (const dir of fs.readdirSync(path.join(root, 'packages'), { withFileTypes: true })) {
    if (!dir.isDirectory() || dir.name === 'QualLensDebugKit') continue;
    const directory = path.join(root, 'packages', dir.name);
    packages.push({ ...JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8')), directory });
    function walk(folder) {
      if (!fs.existsSync(folder)) return;
      for (const item of fs.readdirSync(folder, { withFileTypes: true })) {
        const file = path.join(folder, item.name);
        if (item.isSymbolicLink()) throw Error(`SYMLINK_SOURCE ${file}`);
        if (item.isDirectory()) walk(file);
        else if (/\.(?:ts|mts|cts|js|mjs|cjs)$/.test(item.name)) files.push({ file, text: fs.readFileSync(file, 'utf8') });
      }
    }
    walk(path.join(directory, 'src'));
  }
  const errors = checkImportGraph(packages, files);
  if (errors.length) throw Error(errors.join('\n'));
  console.log(`真实导入图检查通过：${packages.length}个包、${files.length}份源码；唯一验证工程允许读取产品测试入口`);
}
