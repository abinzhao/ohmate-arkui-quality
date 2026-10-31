import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
const root = path.resolve(import.meta.dirname, '..');
const output = path.join(root, 'build/repro-verification');
await fs.mkdir(output, { recursive: true });
const source = await fs.mkdtemp(path.join(output, 'source-'));
const omitted = new Set(['.git', '.idea', '.gradle', '.kotlin', '.hvigor',
  'node_modules', 'oh_modules', 'build', 'dist', '.ohmate', '.test', '.preview', '__pycache__', 'BuildProfile.ets', '.DS_Store']);
const sourceFiles = [];
async function digest(directory, list = []) {
  for (const entry of (await fs.readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (omitted.has(entry.name)) continue;
    const candidate = path.join(directory, entry.name);
    if (entry.isDirectory()) await digest(candidate, list);
    else if (entry.isFile()) list.push([path.relative(source, candidate), createHash('sha256').update(await fs.readFile(candidate)).digest('hex')]);
    else throw Error(`REPRO_SOURCE_LINK: ${candidate}`);
  }
  return list;
}
async function run(args, log) {
  const handle = await fs.open(path.join(output, log), 'w');
  try {
    await new Promise((resolve, reject) => {
      const child = spawn('pnpm', args, { cwd: source, stdio: ['ignore', handle.fd, handle.fd],
        env: { ...process.env, OHMATE_SKILLS_ROOT: process.env.OHMATE_SKILLS_ROOT ?? path.resolve(root, '../.trae/skills') } });
      child.on('error', reject);
      child.on('exit', code => code === 0 ? resolve() : reject(Error(`REPRO_COMMAND_EXIT ${code}: pnpm ${args.join(' ')}`)));
    });
  } finally { await handle.close(); }
}
try {
  // 只复制实际构建输入；验收历史、测试fixture和长日志不参与发行编译。
  for (const entry of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'LICENSE', 'tsconfig.json',
    'packages', 'adapters', 'scripts', 'docs/acceptance/IDE-expansion-20261031/official']) {
    await fs.cp(path.join(root, entry), path.join(source, entry), { recursive: true, filter: candidate =>
      !path.relative(root, candidate).split(path.sep).some(p => omitted.has(p)) });
  }
  sourceFiles.push(...await digest(source));
  await run(['install', '--frozen-lockfile', '--offline'], 'dependencies.log');
  await run(['build:ide'], 'build.log');
  const metadata = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  const relative = `adapters/deveco/build/distributions/ohmate-deveco-plugin-${metadata.version}.zip`;
  const hash = async file => createHash('sha256').update(await fs.readFile(file)).digest('hex');
  const original = await hash(path.join(root, relative)), rebuilt = await hash(path.join(source, relative));
  // Official HAR archives include build timestamps and nondeterministic SourceMap key order.
  // Compare every payload without rewriting compiler output; raw manifests remain authoritative.
  const payload = JSON.parse(execFileSync('python3', [path.join(root, 'scripts/verify-repro-payload.py'),
    path.join(root, relative), path.join(source, relative)], { encoding: 'utf8', maxBuffer: 1024 * 1024 }));
  assert.equal(payload.status, 'passed');
  await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ status: 'passed',
    contentIdentity: original, rebuiltIdentity: rebuilt, sourceIdentity: createHash('sha256').update(JSON.stringify(sourceFiles)).digest('hex'),
    files: sourceFiles.length, payload, cases: ['clean-source-locked-offline-dependencies', 'clean-rebuild-compiled-payload-identical'],
    limitations: ['干净副本来自未提交工作区，未创建Git提交；本机工具链与缓存依赖仍为前提',
      '官方HAR含归档时间和SourceMap键顺序差异；ZIP不承诺字节相同。逐包manifest校验原始HAR，未修改编译产物。'] }, null, 2));
  console.log(`干净源码与锁定依赖重建: passed；编译内容身份 ${payload.harPayloadIdentity}；ZIP字节一致 ${payload.zipByteIdentical}`);
} catch (error) {
  await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ status: 'failed', error: String(error) }, null, 2));
  throw error;
} finally {
  await fs.rm(source, { recursive: true, force: true });
}
