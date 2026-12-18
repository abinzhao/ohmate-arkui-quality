import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { buildKnowledge } from './build-knowledge.mjs';
import { ensureKit } from './build-kit.mjs';
import { buildHeavy } from './build-heavy.mjs';
const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'build/node');
// Gradle复制整个目录；先移除旧输出，防止过期文件混入JAR/ZIP。
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
await buildKnowledge(root, out);
const heavyLicenses = await buildHeavy(root, out);
const bundles = [];
bundles.push(await build({
  entryPoints: [path.join(root, 'packages/core-bridge/src/main.ts')], outfile: path.join(out, 'bridge.mjs'),
  bundle: true, platform: 'node', format: 'esm', target: 'node22', metafile: true,
  banner: { js: "import { createRequire as __quallensRequire } from 'node:module'; const require = __quallensRequire(import.meta.url);" }
}));
for (const [source, name] of [['main.ts', 'quallens.mjs'], ['launcher.ts', 'launcher.mjs']]) {
  bundles.push(await build({
    entryPoints: [path.join(root, 'packages/cli/src', source)], outfile: path.join(out, name),
    bundle: true, platform: 'node', format: 'esm', target: 'node22', metafile: true,
    banner: { js: "import { createRequire as __quallensRequire } from 'node:module'; const require = __quallensRequire(import.meta.url);" }
  }));
}
bundles.push(await build({
  entryPoints: [path.join(root, 'packages/hvigor-plugin/src/index.ts')], outfile: path.join(out, 'hvigor-plugin.cjs'),
  bundle: true, platform: 'node', format: 'cjs', target: 'node22', metafile: true,
  define: { 'import.meta.url': '__quallensUrl' },
  banner: { js: 'const __quallensUrl = require("node:url").pathToFileURL(__filename).href;' },
  // Hvigor daemon保留外部CJS缓存；升级后在下一次配置时只重新载入本工具拥有的整包。
  footer: { js: `
const __quallensFileHash = () => require("node:crypto").createHash("sha256").update(require("node:fs").readFileSync(__filename)).digest("hex");
const __quallensLoadedHash = __quallensFileHash();
const __quallensOriginalFactory = module.exports.quallensQuality;
module.exports = { ...module.exports, quallensQuality: (...args) => {
  if (__quallensFileHash() !== __quallensLoadedHash) {
    delete require.cache[__filename];
    return require(__filename).quallensQuality(...args);
  }
  return __quallensOriginalFactory(...args);
} };
` }
}));
fs.copyFileSync(path.join(root, 'LICENSE'), path.join(out, 'LICENSE'));
// 根据真正进入bundle的依赖保留许可原文，新增运行时依赖不能漏过发行检查。
const dependencies = new Map();
for (const result of bundles) for (const input of Object.keys(result.metafile.inputs)) {
  if (!input.includes('node_modules/')) continue;
  let folder = path.dirname(path.resolve(root, input));
  while (!fs.existsSync(path.join(folder, 'package.json'))) {
    const parent = path.dirname(folder);
    if (parent === folder) throw Error(`DEPENDENCY_LICENSE: ${input}`);
    folder = parent;
  }
  const info = JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8'));
  const key = `${info.name}@${info.version}`;
  if (dependencies.has(key)) continue;
  const license = fs.readdirSync(folder).find(name => /^licen[sc]e(?:\.md|\.txt)?$/i.test(name));
  if (!license) throw Error(`DEPENDENCY_LICENSE: ${key}`);
  dependencies.set(key, fs.readFileSync(path.join(folder, license), 'utf8'));
}
fs.writeFileSync(path.join(out, 'NOTICE'), fs.readFileSync(path.join(root, 'NOTICE'), 'utf8') +
  '\nAppGallery official forum reference snapshots (Huawei/author copyright retained; redistribution permission pending):\n' +
  JSON.parse(fs.readFileSync(path.join(root, 'packages/core/resources/official/appgallery/sources.json'), 'utf8'))
    .map(item => `${item.url} | ${item.acquiredAt} | SHA256 ${item.textHash}\n`).join('') +
  '\nLicense files supplied with bundled reference sources:\n' +
  JSON.parse(fs.readFileSync(path.join(root, 'packages/core/resources/knowledge/manifest.json'), 'utf8'))
    .licenses.map(item => `\n--- ${item.path} ---\n${item.text}\n`).join('') +
  '\nHeavy analyzer dependencies (license text preserved):\n' + heavyLicenses +
  '\nBundled JavaScript dependencies (license text preserved):\n' +
  [...dependencies].sort(([a], [b]) => a.localeCompare(b)).map(([name, text]) => `\n--- ${name} ---\n${text}\n`).join(''));
fs.copyFileSync(path.join(root, 'scripts/restore.mjs'), path.join(out, 'restore.mjs'));
const meta = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const kitFiles = ['bridge.mjs', 'quallens.mjs', 'launcher.mjs', 'hvigor-plugin.cjs', 'LICENSE', 'NOTICE', 'restore.mjs', 'knowledge.json.gz', 'heavy-tools.json.gz'];
if (process.argv.includes('--js-only')) {
  // 便携 CI 只需可执行的 JS 与知识包；不构建 Debug Kit HAR，也不声明 kit 可用。
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify({ schemaVersion: '1.0', version: meta.version,
    kit: { available: false },
    files: Object.fromEntries(kitFiles.map(name =>
      [name, createHash('sha256').update(fs.readFileSync(path.join(out, name))).digest('hex')])) }, null, 2));
  console.log(`CI JS 构建完成（未构建 Debug Kit HAR）；${dependencies.size}项依赖许可原文已收录`);
} else {
  const har = ensureKit(root);
  const kitMeta = JSON.parse(execFileSync('tar', ['-xOzf', har, 'package/oh-package.json5'], { encoding: 'utf8', maxBuffer: 65536 }));
  if (kitMeta.name !== '@quallens/debug-kit' || kitMeta.version !== meta.version || kitMeta.compatibleSdkVersion !== 20 ||
    kitMeta.metadata?.byteCodeHar !== true || kitMeta.metadata?.debug !== true || fs.statSync(har).size > 1024 * 1024)
    throw Error('KIT_IDENTITY: HAR身份与发行版本不一致');
  fs.copyFileSync(har, path.join(out, 'quallens-debug-kit.har'));
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify({ schemaVersion: '1.0', version: meta.version,
    kit: { available: true, name: kitMeta.name, minimumApi: kitMeta.compatibleSdkVersion, byteCodeHar: true },
    files: Object.fromEntries([...kitFiles, 'quallens-debug-kit.har'].map(name =>
      [name, createHash('sha256').update(fs.readFileSync(path.join(out, name))).digest('hex')])) }, null, 2));
  console.log(`随附 Bridge/Core/CLI 构建完成；${dependencies.size}项依赖许可原文已收录`);
}
