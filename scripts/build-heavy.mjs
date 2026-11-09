import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export async function buildHeavy(root, out) {
  const source = path.join(root, 'packages/toolchain/resources/heavy');
  const upstream = JSON.parse(await fs.readFile(path.join(source, 'manifest.json')));
  const files = [];
  const add = (name, bytes, executable = false) => files.push({ path: name, sha256: hash(bytes),
    bytes: bytes.length, executable, body: Buffer.from(bytes).toString('base64') });
  for (const entry of upstream.files) {
    const bytes = await fs.readFile(path.join(source, entry.path));
    if (hash(bytes) !== entry.sha256 || bytes.length !== entry.bytes) throw Error(`HEAVY_SOURCE_HASH: ${entry.path}`);
    add(entry.path, bytes, entry.path.includes('rawheap_translator'));
  }
  add('upstream-manifest.json', Buffer.from(JSON.stringify(upstream)));
  const apache = await fs.readFile(path.join(source, 'LICENSE-APACHE-2.0.txt'));
  if (createHash('sha1').update(`blob ${apache.length}\0`).update(apache).digest('hex') !== 'd2c171df74e931892e20f9395041bf8529e45330')
    throw Error('HEAVY_APACHE_LICENSE_HASH');
  add('LICENSE-APACHE-2.0.txt', apache);
  // Keep CommonJS __dirname semantics; no browser launch or TypeScript config loading is exposed.
  const result = await build({ stdin: { contents: 'exports.core = require("@memlab/core"); exports.heap = require("@memlab/heap-analysis");',
    resolveDir: root, sourcefile: 'quallens-memlab.cjs' }, bundle: true, platform: 'node', format: 'cjs',
    target: 'node22', minify: true, metafile: true, write: false,
    plugins: [{ name: 'unsupported-browser-features', setup(api) {
      api.onResolve({ filter: /^(sleep|typescript)$/ }, args => ({ path: args.path, namespace: 'unsupported' }));
      api.onLoad({ filter: /.*/, namespace: 'unsupported' }, args => ({
        contents: `throw Error("HEAVY_UNSUPPORTED_BROWSER_FEATURE: ${args.path}");`, loader: 'js'
      }));
    } }] });
  const node = 'hmos-jsleak-analysis/scripts/node/';
  add(node + 'memlab.cjs', result.outputFiles[0].contents);
  for (const [name, key] of [['core', 'core'], ['heap-analysis', 'heap']]) {
    add(node + `node_modules/@memlab/${name}/package.json`, Buffer.from(JSON.stringify({ name: `@memlab/${name}`,
      version: '2.0.3', main: 'index.cjs' })));
    const exports = key === 'heap' ? ['getFullHeapFromFile'] : ['TraceFinder', 'utils'];
    add(node + `node_modules/@memlab/${name}/index.cjs`, Buffer.from(exports.map(member =>
      `exports.${member} = require('../../../memlab.cjs').${key}.${member};`).join('\n') + '\n'));
  }
  const licenses = new Map();
  for (const input of Object.keys(result.metafile.inputs)) {
    if (!input.includes('node_modules/')) continue;
    let folder = path.dirname(path.resolve(root, input));
    while (true) {
      const info = await fs.readFile(path.join(folder, 'package.json'), 'utf8').then(JSON.parse, () => null);
      if (info?.name && info?.version) break;
      const parent = path.dirname(folder);
      if (parent === folder) throw Error(`HEAVY_DEPENDENCY_PACKAGE: ${input}`);
      folder = parent;
    }
    const info = JSON.parse(await fs.readFile(path.join(folder, 'package.json')));
    const key = `${info.name}@${info.version}`;
    if (licenses.has(key)) continue;
    const licenseFiles = (await fs.readdir(folder)).filter(name => /^licen[sc]e(?:[.-].*)?$/i.test(name)).sort();
    if (licenseFiles.length) licenses.set(key, (await Promise.all(licenseFiles.map(name => fs.readFile(path.join(folder, name), 'utf8')))).join('\n'));
    else if (/^(puppeteer|puppeteer-core|@puppeteer\/browsers)$/.test(info.name) && info.license === 'Apache-2.0')
      licenses.set(key, apache.toString());
    else if (key === 'degenerator@5.0.1') {
      const readme = await fs.readFile(path.join(folder, 'README.md'), 'utf8');
      const start = readme.indexOf('(The MIT License)');
      if (start < 0) throw Error(`HEAVY_DEPENDENCY_LICENSE: ${key}`);
      licenses.set(key, readme.slice(start));
    } else throw Error(`HEAVY_DEPENDENCY_LICENSE: ${key}`);
  }
  const notice = [...licenses].sort(([a], [b]) => a.localeCompare(b)).map(([name, text]) => `--- ${name} ---\n${text}\n`).join('\n');
  add('DEPENDENCY-LICENSES.txt', Buffer.from(notice));
  const bytes = gzipSync(JSON.stringify({ schemaVersion: 1, upstreamRevision: upstream.revision, sourceFiles: upstream.files.length, files }), { level: 9 });
  if (bytes.length > 8 * 1024 * 1024) throw Error('HEAVY_BUNDLE_SIZE');
  await fs.writeFile(path.join(out, 'heavy-tools.json.gz'), bytes);
  return notice;
}
