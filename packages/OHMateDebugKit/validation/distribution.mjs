import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { inspectRuntime } from '../../agent-runtime/src/index.ts';
import { contentHash } from '../../contracts/src/index.ts';

// Import the real build script without bundling its command-line main guard.
const packaging = await import(pathToFileURL(path.resolve('scripts/package-dist.mjs')).href);
test('portable Agent package binds Skill and MCP paths only after extraction', async () => {
  assert.equal(typeof packaging.packageAgentIntegration, 'function', 'Agent distribution must be packaged separately');
  const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-agent-dist-')));
  try {
    const version = JSON.parse(await fs.readFile('package.json', 'utf8')).version;
    const archive = await packaging.packageAgentIntegration(process.cwd(), temp, version);
    const extracted = path.join(temp, 'relocated package');
    await fs.mkdir(extracted);
    execFileSync('/usr/bin/unzip', ['-q', path.join(temp, archive), '-d', extracted]);
    assert.deepEqual((await fs.readdir(extracted)).sort(), ['README.md', 'runtime']);
    const source = path.join(extracted, 'runtime');
    const manifestHash = contentHash(await fs.readFile(path.join(source, 'manifest.json')));
    await inspectRuntime({ source, version, manifestHash });
    const cli = path.join(source, 'ohmate.mjs');
    const invoke = args => {
      const result = spawnSync(process.execPath, [cli, ...args, '--project', extracted],
        { encoding: 'utf8', timeout: 15000, maxBuffer: 4 * 1024 * 1024 });
      return { status: result.status, data: JSON.parse(result.stdout), stderr: result.stderr };
    };
    assert.equal(invoke(['--version']).data.data.version, version);
    const skill = invoke(['init', '--skill', '--agent', 'codex']);
    assert.equal(skill.status, 2, skill.stderr);
    assert.equal(skill.data.data.loaded, false);
    assert.match(JSON.stringify(skill.data.data.plan), /ohmate-quality-scan/);
    const mcp = invoke(['init', '--mcp', '--agent', 'codex']);
    assert.equal(mcp.status, 2, mcp.stderr);
    assert.ok(JSON.stringify(mcp.data.data.plan).includes('relocated package'));
    const native = invoke(['init', '--plugin', '--agent', 'qoder', '--path', path.join(temp, 'qoder-output')]);
    assert.equal(native.status, 2, native.stderr);
    assert.match(JSON.stringify(native.data.data.plan), /\.qoder-plugin/);
    await assert.rejects(fs.stat(path.join(extracted, '.agents')), { code: 'ENOENT' });
    await assert.rejects(fs.stat(path.join(extracted, '.codex')), { code: 'ENOENT' });
    await assert.rejects(fs.stat(path.join(temp, 'qoder-output')), { code: 'ENOENT' });
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});
