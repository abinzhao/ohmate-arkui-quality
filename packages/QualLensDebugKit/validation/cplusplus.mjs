import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = process.cwd();
const project = path.join(root, 'packages/QualLensDebugKit');
const modulePath = 'entry/src/main/cpp';
const source = path.join(project, modulePath, 'napi_init.cpp');
const agent = '/Applications/DevEco-Studio.app/Contents/plugins/codescanner/code-scanner-agent/index.js';
const sdk = '/Applications/DevEco-Studio.app/Contents/sdk/default/openharmony';

test('官方 CodeScanner 在唯一验证工程的真实 C++ 模块检出资源泄漏', async () => {
  await fs.access(agent);
  const text = await fs.readFile(source, 'utf8');
  assert.match(text, /napi_create_reference\(env, args\[0\], 1, &jsRef\);/);
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-cpp-'));
  try {
    // 官方扫描器在扫描范围内刷新编译索引；将同一原生源码放进临时目录以保留工程输入。
    const isolated = path.join(temporary, 'project');
    const cpp = path.join(isolated, modulePath);
    await fs.mkdir(cpp, { recursive: true });
    const input = path.join(cpp, path.basename(source));
    await fs.copyFile(source, input);
    const commands = [{
      directory: cpp,
      file: input,
      command: `/Applications/DevEco-Studio.app/Contents/sdk/default/openharmony/native/llvm/bin/clang++ --target=aarch64-linux-ohos --gcc-toolchain=${sdk}/native/llvm --sysroot=${sdk}/native/sysroot -I${sdk}/native/sysroot/usr/include -I/Applications/DevEco-Studio.app/Contents/sdk/default/hms/native/sysroot/usr/include -std=c++17 -c napi_init.cpp`
    }];
    await fs.writeFile(path.join(cpp, 'compile_commands.json'), JSON.stringify(commands, null, 1));
    await run(process.execPath, [agent, '--sdkPath', sdk, '--projectPath', isolated, '--scope', cpp,
      '--outputDir', path.join(temporary, 'out'), '--logDir', path.join(temporary, 'log'),
      '--nodePath', process.execPath, '--no-arktsRules'], { cwd: isolated, timeout: 120000, maxBuffer: 8 * 1024 * 1024 });
    const sarif = JSON.parse(await fs.readFile(path.join(temporary, 'out/merged.sarif'), 'utf8'));
    const results = sarif.runs.flatMap(run => run.results ?? []);
    const leak = results.find(result => result.ruleId === 'MEM.LEAK');
    assert.ok(leak, '真实工程 C++ 模块应检出 MEM.LEAK');
    const location = leak.locations[0].physicalLocation;
    assert.match(location.artifactLocation.uri, /entry\/src\/main\/cpp\/napi_init\.cpp$/);
    assert.equal(location.region.startLine, 13);
    assert.match(leak.message.text, /jsRef/);
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
});
