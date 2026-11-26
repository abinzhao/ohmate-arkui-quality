import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
const require = createRequire(import.meta.url);
const packageRoot = import.meta.dirname;
const manifest = JSON.parse(await fs.readFile(path.join(packageRoot, 'manifest.json'), 'utf8'));
if (manifest.schemaVersion !== '1.0' || typeof manifest.version !== 'string' ||
    !/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(manifest.version)) throw Error('PACKAGE_VERSION');
const expected = ['bridge.mjs', 'quallens.mjs', 'launcher.mjs', 'hvigor-plugin.cjs', 'LICENSE', 'NOTICE',
  'restore.mjs', 'knowledge.json.gz', 'heavy-tools.json.gz', 'quallens-debug-kit.har'];
if (JSON.stringify(Object.keys(manifest.files ?? {}).sort()) !== JSON.stringify([...expected].sort())) throw Error('PACKAGE_MANIFEST');
for (const [name, hash] of Object.entries(manifest.files)) {
  if (!expected.includes(name)) throw Error('PACKAGE_PATH');
  const stat = await fs.lstat(path.join(packageRoot, name));
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > (name === 'knowledge.json.gz' ? 24 : 8) * 1024 * 1024 ||
    createHash('sha256').update(await fs.readFile(path.join(packageRoot, name))).digest('hex') !== hash) throw Error('PACKAGE_HASH');
}
const args = process.argv.slice(2);
const selection = args.filter(value => value.startsWith('--kit-modules='));
if (selection.length > 1) throw Error('KIT_MODULE: 重复模块选项');
const kitModules = selection.length ? selection[0].slice('--kit-modules='.length).split(',').filter(Boolean) : undefined;
const [root, action = 'apply', product, execute] = args.filter(value => !value.startsWith('--kit-modules='));
if (!root || !['apply', 'remove', 'recover'].includes(action) || execute && execute !== '--apply')
  throw Error('Usage: node restore.mjs <project> [apply|remove|recover] [product] [--apply] [--kit-modules=entry,feature]，默认只预览；空模块列表仅移除Kit');
const { integrationPlan, applyIntegration } = require('./hvigor-plugin.cjs');
const plan = await integrationPlan(path.resolve(root), { action, product, packageRoot, kitModules });
if (execute === '--apply') { await applyIntegration(path.resolve(root), plan); console.log('接入计划已应用；请运行 Hvigor quallensQuality 验证'); }
else console.log(JSON.stringify(plan, null, 2));
