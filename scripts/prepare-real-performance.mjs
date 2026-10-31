import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const source = await fs.realpath(process.argv[2] ?? '');
const folder = process.env.OHMATE_HOST_OUTPUT ?? '/tmp/ohmate-host-validation';
const target = path.join(folder, 'project-real-large');
assert.notEqual(source, target);
for (const name of ['build-profile.json5', 'oh-package.json5', 'hvigorfile.ts', 'AppScope/app.json5']) {
  assert.ok((await fs.stat(path.join(source, name))).isFile(), `真实工程缺少 ${name}`);
}
await assert.rejects(fs.stat(target), /ENOENT/, '只创建新副本，不覆盖已有工程');
const allowed = new Set(['entry', 'AppScope', 'hvigor', 'build-profile.json5', 'oh-package.json5',
  'hvigorfile.ts', 'code-linter.json5', 'AGENTS.md']);
const omitted = new Set(['.git', '.idea', '.hvigor', '.ohmate', 'build', 'node_modules', 'oh_modules',
  'local.properties', 'oh-package-lock.json5']);
await fs.cp(source, target, { recursive: true, filter: async candidate => {
  const relative = path.relative(source, candidate), parts = relative.split(path.sep);
  if (!relative) return true;
  if (!allowed.has(parts[0]) || parts.some(p => omitted.has(p)) || /\.(pem|p12|p7b|cer|keystore|jks)$/i.test(candidate)) return false;
  return !(await fs.lstat(candidate)).isSymbolicLink();
} });
const identities = [];
async function walk(directory) {
  for (const item of await fs.readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, item.name);
    if (item.isDirectory()) await walk(file);
    else if (/\.(ets|ts)$/.test(item.name)) {
      const bytes = await fs.readFile(file);
      identities.push({ file: path.relative(target, file), bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex') });
    }
  }
}
await walk(target); identities.sort((a, b) => a.file.localeCompare(b.file));
const record = { sourceProject: path.basename(source), kind: 'existing-business-source-copy',
  files: identities.length, sourceBytes: identities.reduce((n, f) => n + f.bytes, 0), identities,
  limitations: ['仅扫描副本并测试OHMate；不编译、运行或修改原业务工程，也不声明其业务或SDK验收通过'] };
await fs.writeFile(path.join(folder, 'real-project-input.json'), JSON.stringify(record, null, 2));
console.log(JSON.stringify({ project: target, files: record.files, sourceBytes: record.sourceBytes, limitations: record.limitations }));
