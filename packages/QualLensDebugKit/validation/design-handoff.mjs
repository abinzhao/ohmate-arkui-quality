import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as core from '../../core/src/index.ts';

if (!process.argv.includes('--live-build')) throw Error('Use --live-build to compile generated ArkTS pages');
const root = path.resolve('packages/QualLensDebugKit');
const pagesFile = path.join(root, 'entry/src/main/resources/base/profile/main_pages.json');
const pagesDirectory = path.join(root, 'entry/src/main/ets/pages');
const originalPages = await fs.readFile(pagesFile);
const generated = [];
try {
  const run = await core.design({ projectRoot: root, mode: 'generate', devices: ['phone', 'tablet'],
    brief: '验证设计合同生成的 ArkTS 页面提案可以真实编译' });
  assert.equal(run.taskType, 'design');
  assert.equal(run.data.codeStatus, 'parse-passed');
  assert.ok(run.data.codeFiles.length > 0, 'design must emit at least one ArkTS proposal');
  const pages = JSON.parse(originalPages.toString('utf8'));
  for (const file of run.data.codeFiles.slice(0, 8)) {
    const artifact = run.data.artifacts.find(item => item.id === file.artifactId);
    assert.ok(artifact, `missing code artifact: ${file.fileName}`);
    const target = path.join(pagesDirectory, file.fileName);
    await fs.writeFile(target, await core.readManagedArtifact(root, artifact));
    generated.push(target);
    const route = `pages/${file.fileName.replace(/\.ets$/, '')}`;
    if (!pages.src.includes(route)) pages.src.push(route);
  }
  await fs.writeFile(pagesFile, JSON.stringify(pages, null, 2) + '\n');
  let output = '';
  try {
    output = execFileSync('devecocli', ['build', '--modules', 'entry', '--build-mode', 'debug'], {
      cwd: root, encoding: 'utf8', timeout: 180000, maxBuffer: 32 * 1024 * 1024,
      env: { ...process.env, DEVECO_CLI_DISABLE_UPDATE: 'all', DEVECO_CLI_DISABLE_TELEMETRY: '1' }
    });
  } catch (error) {
    await fs.writeFile('/tmp/quallens-design-handoff-build.log', `${error.stdout ?? ''}\n${error.stderr ?? ''}`);
    for (const file of generated) await fs.copyFile(file, path.join('/tmp', path.basename(file)));
    throw error;
  }
  assert.match(output, /BUILD SUCCESSFUL|Build completed successfully/i);
  console.log(JSON.stringify({ status: 'passed', pages: generated.length, artifacts: run.data.artifacts.length }, null, 2));
} finally {
  await fs.writeFile(pagesFile, originalPages);
  for (const file of generated) await fs.rm(file, { force: true });
}
