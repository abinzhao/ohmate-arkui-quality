import fs from 'node:fs';
import path from 'node:path';

// Keep the shipped version sources in lockstep without reformatting JSON/JSON5 files.
// `--check` verifies the current tree; `--version` rewrites only the version fields
// and the user-facing artifact names that release-check validates.
const root = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const flag = name => args.includes(`--${name}`);
const value = name => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith('--') ? args[index + 1] : undefined;
};
const target = value('version');
if (!target || !/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(target))
  throw Error('VERSION_ARG: 需要 --version X.Y.Z');
const rootPackage = path.join(root, 'package.json');
const previous = JSON.parse(fs.readFileSync(rootPackage, 'utf8')).version;
const files = [
  'package.json',
  ...fs.readdirSync(path.join(root, 'packages'))
    .map(name => `packages/${name}/package.json`)
    .filter(file => fs.existsSync(path.join(root, file))),
  'packages/QualLensDebugKit/debugkit/oh-package.json5',
  'packages/QualLensDebugKit/entry/oh-package.json5'
];
const textFiles = [
  'adapters/deveco/build.gradle.kts',
  'adapters/deveco/src/main/resources/META-INF/plugin.xml',
  'packages/contracts/src/index.ts',
  'README.md',
  'README.en.md',
  'docs/_generated/facts.md',
  'sbom.json'
];
const appScope = 'packages/QualLensDebugKit/AppScope/app.json5';
const kitVersionFile = 'packages/QualLensDebugKit/debugkit/src/main/ets/DebugKit.ets';
const kitVersionLine = /^(export const KIT_VERSION: string = ')([^']+)(';)$/m;
const changes = [];
const mismatch = [];
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const write = (file, text) => {
  if (text !== read(file)) { fs.writeFileSync(path.join(root, file), text); changes.push(file); }
};

if (flag('check')) {
  for (const file of files) {
    const data = JSON.parse(read(file));
    if (data.version !== target) mismatch.push(`${file}: ${data.version}`);
  }
  const app = JSON.parse(read(appScope));
  if (app.app?.versionName !== target) mismatch.push(`${appScope}: ${app.app?.versionName}`);
  const kitVersion = read(kitVersionFile).match(kitVersionLine)?.[2];
  if (kitVersion !== target) mismatch.push(`${kitVersionFile}: ${kitVersion ?? '缺少 KIT_VERSION'}`);
  for (const file of textFiles) {
    if (!read(file).includes(target)) mismatch.push(`${file}: 缺少 ${target}`);
  }
  if (mismatch.length) throw Error(`VERSION_MISMATCH\n${mismatch.join('\n')}`);
  console.log(JSON.stringify({ status: 'ok', version: target, files: files.length + textFiles.length + 2 }, null, 2));
  process.exit(0);
}

const kitSource = read(kitVersionFile);
if (!kitVersionLine.test(kitSource)) throw Error(`VERSION_MISMATCH: ${kitVersionFile} 缺少 KIT_VERSION`);
for (const file of files) {
  const data = read(file);
  const next = data.replaceAll(`"version": "${previous}"`, `"version": "${target}"`);
  write(file, next);
}
write(kitVersionFile, kitSource.replace(kitVersionLine, (_, prefix, _version, suffix) => prefix + target + suffix));
const app = JSON.parse(read(appScope));
if (app.app) {
  app.app.versionName = target;
  if (!flag('keep-code')) app.app.versionCode = Math.max(Number(app.app.versionCode ?? 0) + 1, 1000007);
  write(appScope, JSON.stringify(app, null, 2) + '\n');
}
const replacements = [
  ['adapters/deveco/build.gradle.kts', `version = "${previous}"`, `version = "${target}"`],
  ['adapters/deveco/src/main/resources/META-INF/plugin.xml', `<version>${previous}</version>`, `<version>${target}</version>`],
  ['packages/contracts/src/index.ts', `CORE_VERSION = '${previous}'`, `CORE_VERSION = '${target}'`]
];
for (const [file, from, to] of replacements) {
  if (read(file).includes(from)) write(file, read(file).replaceAll(from, to));
}
for (const file of ['README.md', 'README.en.md', 'docs/_generated/facts.md', 'sbom.json']) {
  if (read(file).includes(previous)) write(file, read(file).replaceAll(previous, target));
}
console.log(JSON.stringify({ status: 'updated', from: previous, to: target, changed: changes }, null, 2));
