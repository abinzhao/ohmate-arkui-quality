import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const source = path.join(root, 'packages/dsh-plugin');
const nodeBuild = path.join(root, 'build/node');
const staging = path.join(root, 'build/dsh/package');
const destination = path.join(root, 'dist/dsh');
const meta = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const runtimeFiles = ['quallens.mjs', 'knowledge.json.gz', 'heavy-tools.json.gz', 'LICENSE', 'NOTICE'];

function hash(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

fs.rmSync(path.join(root, 'build/dsh'), { recursive: true, force: true });
fs.mkdirSync(path.join(staging, 'lib'), { recursive: true });
fs.mkdirSync(path.join(staging, 'runtime'), { recursive: true });
fs.mkdirSync(path.join(staging, 'docs'), { recursive: true });
fs.copyFileSync(path.join(root, 'docs/user/dsh-plugin.md'), path.join(staging, 'docs/dsh-plugin.md'));
fs.mkdirSync(destination, { recursive: true });

for (const name of ['index', 'service', 'tools', 'skill']) {
  await build({
    entryPoints: [path.join(source, 'src', `${name}.ts`)],
    outfile: path.join(staging, 'lib', `${name}.js`),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    external: ['@deepseek-ai/*'],
    legalComments: 'none',
  });
}

// Client half: the DSH module loader executes this bundle in the web renderer.
const client = await build({
  entryPoints: [path.join(source, 'src', 'client', 'index.tsx')],
  bundle: true,
  write: false,
  platform: 'browser',
  format: 'cjs',
  target: 'es2022',
  jsx: 'automatic',
  external: ['react', 'react/jsx-runtime', 'react-dom'],
  legalComments: 'none',
});
const clientCode = client.outputFiles[0].text;
const clientBundle = `window.__ModuleLoader__.load({\n  id: "@quallens/dsh-plugin",\n  factory: (require) => {\n    var module = { exports: {} };\n    var exports = module.exports;\n${clientCode}\n    return module.exports;\n  },\n});\n`;
fs.writeFileSync(path.join(staging, 'lib', 'client.js'), clientBundle);

// The staged manifest is the npm artifact. Keep the repository package private,
// but publish this package publicly so DSH can resolve it by name.
const dshPackage = JSON.parse(fs.readFileSync(path.join(source, 'package.json'), 'utf8'));
delete dshPackage.private;
dshPackage.publishConfig = { access: 'public' };
fs.writeFileSync(path.join(staging, 'package.json'), JSON.stringify(dshPackage, null, 2) + '\n');
for (const file of ['cordis.patch.yml', 'README.md']) {
  fs.copyFileSync(path.join(source, file), path.join(staging, file));
}
fs.cpSync(path.join(source, 'skills'), path.join(staging, 'skills'), { recursive: true });
fs.copyFileSync(path.join(root, 'LICENSE'), path.join(staging, 'LICENSE'));
fs.copyFileSync(path.join(root, 'NOTICE'), path.join(staging, 'NOTICE'));
for (const file of runtimeFiles) fs.copyFileSync(path.join(nodeBuild, file), path.join(staging, 'runtime', file));
const manifest = {
  schemaVersion: '1.0',
  version: meta.version,
  entry: 'quallens.mjs',
  files: Object.fromEntries(runtimeFiles.map(file => [file, hash(path.join(staging, 'runtime', file))])),
};
fs.writeFileSync(path.join(staging, 'runtime', 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

const packed = JSON.parse(execFileSync('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', destination], {
  cwd: staging, encoding: 'utf8',
}));
if (packed.length !== 1) throw Error('DSH_PACK_COUNT');
const tgz = path.join(destination, packed[0].filename);
const entries = execFileSync('tar', ['-tzf', tgz], { encoding: 'utf8' }).trim().split('\n');
for (const required of ['package/package.json', 'package/cordis.patch.yml', 'package/lib/index.js',
  'package/lib/service.js', 'package/lib/tools.js', 'package/lib/skill.js',
  'package/skills/quallens-harmonyos/SKILL.md', 'package/runtime/quallens.mjs', 'package/runtime/manifest.json']) {
  if (!entries.includes(required)) throw Error(`DSH_PACK_MISSING ${required}`);
}
console.log(JSON.stringify({
  status: 'completed', artifact: path.relative(root, tgz), bytes: fs.statSync(tgz).size,
  files: entries.length, runtime: manifest.files,
}, null, 2));
