import nodeTest from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { PassThrough } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { ApplicationTools, ConfigStore, ModelSettingsStore, defaultConfig, ProjectRuntime } from '../../agent-runtime/src/index.ts';
import { quallensQuality } from '../../hvigor-plugin/src/index.ts';
import { parseArguments } from '../../cli/src/arguments.ts';
import { renderText } from '../../cli/src/render.ts';
import { normalizeScan } from '../../dsh-plugin/src/normalize.ts';
import { serveMcp } from '../../cli/src/mcp.ts';
import { KnowledgeIndex, verifyFix, htmlReport, markdownReport, reportSummary } from '../../core/src/index.ts';
import { archiveScan } from '../../core/src/report-archive.ts';
import { firstStudioRoot } from '../../core/src/studio.ts';
import { discoverFiles, discoverParser, qualityTaskContext, readScanBuildInputs, resolveQualityScope, RULE_VERSION } from '../../core/src/index.ts';
import { CORE_VERSION, SCHEMA_VERSION, stableHash } from '../../contracts/src/index.ts';
import { contentHash, EventCursor, validateRuntimeMessage } from '../../contracts/src/index.ts';
import { zipBuffer } from '../../../scripts/zip-archive.mjs';
const { build } = createRequire(path.resolve('package.json'))('esbuild');
const source = path.resolve('packages/cli/src/main.ts');
const packageVersion = JSON.parse(await fs.readFile(path.resolve('package.json'), 'utf8')).version;
const live = process.argv.includes('--live-cli');
const listCases = process.argv.includes('--list-cases');
const caseAt = process.argv.indexOf('--case');
const onlyCase = caseAt < 0 ? undefined : process.argv[caseAt + 1];
const caseNames = [];
const test = (name, run) => {
  caseNames.push(name);
  if (!live && !listCases && (onlyCase === undefined || onlyCase === name)) nodeTest(name, run);
};
test('build text renders the first structured diagnostic without dumping tool output', () => {
  const output = renderText('build', { status: 'failed', code: 'INCOMPLETE', missing: [],
    data: { toolId: 'toolchain.build', data: { exitCode: 1, diagnosticCoverage: 'partial',
      firstDiagnostic: { severity: 'error', step: '构建', message: 'Type mismatch', code: '10605008',
        location: { file: 'entry/Index.ets', line: 9, column: 2 } },
      steps: [{ status: 'failed', stderr: 'raw preview should not be in the summary' }] } } }, CORE_VERSION);
  assert.match(output, /构建.*10605008.*Type mismatch/);
  assert.match(output, /entry\/Index\.ets:9:2/);
  assert.match(output, /不完整/);
  assert.doesNotMatch(output, /raw preview/);
});
test('report rule ID reads an existing scan with original coverage and leaves the report unchanged', async () => {
  const context = await environment();
  try {
    const report = { schemaVersion: '1.0', taskType: 'scan', runId: 'fixture', status: 'incomplete',
      scope: ['entry/A.ets'], missing: ['fixture coverage gap'], errors: [], findings: [
        { id: 'a', ruleId: 'ARKUI-LIST-UNSTABLE-KEY', severity: 'low', evidence: [], applicableVersions: 'SDK list key', message: 'key',
          file: 'entry/A.ets', range: { start: 0, end: 4 } },
        { id: 'b', ruleId: 'OTHER', severity: 'high', evidence: [], file: 'entry/A.ets', range: { start: 5, end: 8 } }
      ], data: { ruleDetails: { 'ARKUI-LIST-UNSTABLE-KEY': { phase: '列表键求值', nearMiss: '业务 ID', example: '直接调用时间' } } } };
    const input = JSON.stringify(report);
    const args = ['report', 'summary', '--input', '-', '--rule-id', 'ARKUI-LIST-UNSTABLE-KEY', '--format', 'json'];
    const response = await context.command(args, input);
    assert.equal(response.code, 2, response.stdout + response.stderr);
    const result = JSON.parse(response.stdout);
    assert.equal(result.data.schemaVersion, 'quallens.scan-rule-view/1');
    assert.equal(result.data.originalStatus, 'incomplete');
    assert.equal(result.data.totalFindings, 2);
    assert.deepEqual(result.data.matches.map(f => f.id), ['a']);
    assert.equal(result.data.detail?.nearMiss, '业务 ID');
    assert.deepEqual(result.missing, ['fixture coverage gap']);
    const nonMatch = await context.command(args.map(a => a === 'ARKUI-LIST-UNSTABLE-KEY' ? 'UNKNOWN-RULE' : a), input);
    assert.deepEqual(JSON.parse(nonMatch.stdout).data.matches, []);
    assert.equal(report.findings.length, 2);
  } finally { await context.close(); }
});
test('offline build log import shares signature guidance without trusting a historical source location', async () => {
  const context = await environment();
  try {
    const text = "> hvigor ERROR: 10605008 ArkTS Compiler Error\nError Message: Type 'string' is not assignable to type 'number'. At File: Fixture.ets:1:1\n> hvigor ERROR: BUILD FAILED in 1 s";
    const result = await context.command(['analyze', '--kind', 'build', '--input', '-', '--format', 'json'], text);
    assert.equal(result.code, 0);
    assert.equal(result.value.data.data.build.buildOutcome, 'failed');
    assert.equal(result.value.data.data.build.firstDiagnostic.guidance.kind, 'type-mismatch');
    assert.equal(result.value.data.data.build.firstDiagnostic.location, undefined);
  } finally { await context.close(); }
});
test('the crash analyze file entry rejects foreign JSON and accepts a hashed QualLens Crash Case', async () => {
  const context = await environment();
  try {
    const input = path.join(context.root, 'case.json');
    await fs.writeFile(input, JSON.stringify({ origin: 'synthetic-alpha-metrics', faultType: 'unknown', evidence: { exception: '', frames: [] } }));
    const args = ['analyze', '--input', input, '--format', 'json'];
    const foreign = await context.command(args);
    assert.equal(foreign.code, 1, foreign.stdout);
    assert.match(JSON.stringify(foreign.value), /CRASH_CASE.*faultlog/i);
    const text = 'Reason: TypeError: test input\nStacktrace:\n  at f (Fixture.ets:2:1)';
    await fs.writeFile(input, JSON.stringify({ schemaVersion: '1.0', kind: 'quallens-crash-case', log: { text, contentHash: contentHash(text) } }));
    const local = await context.command(args);
    assert.notEqual(local.code, 1, local.stdout);
    assert.equal(local.value.data.data.facts.errorName, 'TypeError');
  } finally { await context.close(); }
});

async function environment(environmentOverrides = {}) {
  assert.ok(await fs.stat(source).catch(() => null), 'CLI must have a runnable product entry');
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-cli-')));
  const userHome = `${root}-home`;
  const assets = path.join(root, 'assets');
  await Promise.all([fs.mkdir(assets), fs.mkdir(userHome)]);
  const entry = path.join(assets, 'quallens.mjs'), api = path.join(assets, 'api.mjs');
  for (const [input, outfile] of [[source, entry], ['packages/cli/src/index.ts', api]]) {
    await build({ entryPoints: [input], outfile, bundle: true, platform: 'node', format: 'esm', target: 'node22',
      banner: { js: 'import { createRequire as __r } from "node:module"; const require = __r(import.meta.url);' } });
  }
  const text = '# Offline document\nPermission error 201 belongs to the calling API.';
  await fs.writeFile(path.join(assets, 'knowledge.json.gz'), gzipSync(JSON.stringify({
    schemaVersion: '1.0', sources: [{ paths: ['official/offline.md'], kind: 'reference', text, hash: contentHash(text) }]
  })));
  const children = new Set();
  const processEnvironment = () => ({ ...process.env, QUALLENS_HOME: userHome, QUALLENS_MEMORY_EXTRACTION: 'off', ...environmentOverrides });
  const launch = args => {
    const child = spawn(process.execPath, [entry, ...args], { cwd: root, stdio: ['pipe', 'pipe', 'pipe'],
      env: processEnvironment() });
    children.add(child);
    let stdout = '', stderr = '';
    child.stdout.on('data', bytes => { stdout += bytes; });
    child.stderr.on('data', bytes => { stderr += bytes; });
    const done = once(child, 'close').then(([code, signal]) => {
      children.delete(child); return { code, signal, stdout, stderr };
    });
    return { child, done };
  };
  const command = async (args, stdin = '') => {
    const call = launch(args);
    call.child.stdin.end(stdin);
    const result = await call.done;
    return { ...result, value: JSON.parse(result.stdout) };
  };
  return { root, assets, entry, api, launch, command, userHome, processEnvironment, async close() {
    for (const child of children) child.kill('SIGTERM');
    await Promise.all([...children].map(child => once(child, 'close')));
    await fs.rm(root, { force: true, recursive: true });
    await fs.rm(userHome, { force: true, recursive: true });
  } };
}

test('离线技能清单区分来源路径冲突、普通失效链接和人工规则', async () => {
  const env = await environment();
  try {
    const args = ['skills', 'list', '--project', env.root];
    const json = await env.command([...args, '--format', 'json']);
    assert.equal(json.code, 0, json.stderr);
    const data = json.value.data;
    assert.ok(data.sourceReview, '发行 CLI 需要给出固定快照的链接处置');
    assert.equal(data.sourceReview.revision, data.sourceRevision);
    const rows = Object.entries(data.sourceReview.dispositions);
    const casing = rows.find(([key]) => key.endsWith(' -> ./mvvm-scenario-development_V2.md'));
    assert.equal(casing?.[1].conflict, 'path-case');
    assert.ok(casing[1].replacement.endsWith('/mvvm-scenario-development_v2.md'));
    const retired = rows.find(([key]) => key.endsWith(' -> {url}'));
    assert.equal(retired?.[1].status, 'retired');
    assert.equal(retired[1].conflict, undefined);
    assert.equal(data.sourceReview.teamRules.countsAsAutomatic, false);
    const call = env.launch([...args, '--format', 'text']);
    call.child.stdin.end();
    const text = await call.done;
    assert.equal(text.code, 0, text.stderr);
    assert.match(text.stdout, /来源路径大小写冲突/);
    assert.match(text.stdout, /mvvm-scenario-development_v2\.md/);
    assert.match(text.stdout, /退役/);
    assert.match(text.stdout, /团队规则.*人工/);
    assert.ok(text.stdout.includes(data.skills.at(-1).id), '完整技能名单仍可查看');
  } finally { await env.close(); }
});

test('standalone crash compare keeps rules offline and sends only an explicitly confirmed plan', async () => {
  const env = await environment();
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const bytes of req) chunks.push(bytes);
    const data = JSON.parse(JSON.parse(Buffer.concat(chunks)).messages[1].content);
    requests.push(data);
    const candidate = data.candidates[0];
    res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
      patternId: candidate.pattern.id, evidenceIds: candidate.evidenceIds
    }) } }] }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const config = defaultConfig();
    config.models = [{ id: 'mine', name: '测试模型', provider: {
      type: 'local', endpoint: `http://127.0.0.1:${server.address().port}/v1`, model: 'fixture'
    } }];
    await new ModelSettingsStore(env.userHome).update(env.root, 0, config.models, '');
    const log = 'Reason:Signal:SIGABRT(SI_TKILL)\nFault thread info:\nTid:7, Name:worker\n#00 pc 0001 libc.so\n';
    await fs.writeFile(path.join(env.root, 'sample.log'), log + 'UNSENT_RAW_FIXTURE\n');
    const args = ['crash', 'compare', '--input', 'sample.log', '--format', 'json'];
    const rules = await env.command(args);
    assert.equal(rules.code, 0, 'CRASH_COMPARE_STANDALONE_RED: ' + rules.stdout);
    assert.equal(rules.value.data.schemaVersion, 'quallens.crash-comparison/2');
    assert.equal(rules.value.data.review.status, 'not-requested');
    assert.equal(rules.value.data.model, null);
    const model = [...args, '--model', 'mine'];
    const plan = await env.command([...model, '--plan']);
    assert.equal(plan.code, 0, plan.stdout);
    assert.equal(plan.value.data.schemaVersion, 'quallens.crash-review-send/1');
    assert.equal(plan.value.data.model.origin, `http://127.0.0.1:${server.address().port}`);
    assert.match(plan.value.data.planHash, /^[a-f0-9]{64}$/);
    assert.equal(plan.value.data.payloads.length, 1);
    const textPlan = env.launch([...args.slice(0, -2), '--format', 'text', '--model', 'mine', '--plan']);
    textPlan.child.stdin.end();
    const rendered = await textPlan.done;
    assert.equal(rendered.code, 0);
    assert.match(rendered.stdout, /外发预览 · 尚未发送[\s\S]*计划哈希：/);
    const unapproved = await env.command(model, `approve ${plan.value.data.planHash}\n`);
    assert.equal(unapproved.value.code, 'APPROVAL_REQUIRED', unapproved.stdout);
    assert.equal(unapproved.value.data.cases[0].rule.answer.patternId, 'NATIVE-SIGABRT');
    for (const flag of ['--dsh-review', '--dsh-approval']) {
      const mixed = await env.command([...model, flag, '--compact', '--save', '--confirm-plan', plan.value.data.planHash]);
      assert.equal(mixed.value.code, 'CLI_ARGUMENT', mixed.stdout);
    }
    assert.equal(requests.length, 0);
    await fs.appendFile(path.join(env.root, 'sample.log'), 'changed\n');
    const stale = await env.command([...model, '--confirm-plan', plan.value.data.planHash, '--save']);
    assert.equal(stale.value.code, 'CRASH_COMPARE_STALE', stale.stdout);
    assert.equal(stale.value.data.review.status, 'stale');
    assert.equal(stale.value.data.cases[0].rule.answer.patternId, 'NATIVE-SIGABRT');
    assert.equal(requests.length, 0);
    await assert.rejects(fs.stat(path.join(env.root, '.quallens', 'crash-comparisons')), { code: 'ENOENT' });
    const next = await env.command([...model, '--plan']);
    assert.notEqual(next.value.data.planHash, plan.value.data.planHash);
    const confirmed = await env.command([...model, '--confirm-plan', next.value.data.planHash]);
    assert.equal(confirmed.code, 0, confirmed.stdout);
    const report = confirmed.value.data;
    assert.equal(report.review.status, 'approved');
    assert.equal(report.cases[0].inputHash, stale.value.data.cases[0].inputHash);
    assert.equal(report.cases[0].rule.inputHash, report.cases[0].model.inputHash);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].schemaVersion, 'quallens.crash-review-evidence/1');
    assert.doesNotMatch(JSON.stringify(requests), /UNSENT_RAW_FIXTURE|sample\.log|libc\.so/);
  } finally { await new Promise(resolve => server.close(resolve)); await env.close(); }
});

test('crash compare runs in a child process, exports reports and reads back a compact summary', async () => {
  const env = await environment();
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const bytes of req) chunks.push(bytes);
    const value = JSON.parse(Buffer.concat(chunks).toString());
    const data = JSON.parse(value.messages[1].content);
    requests.push({ url: req.url, data });
    const candidate = data.candidates[0];
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
      patternId: candidate.pattern.id, evidenceIds: candidate.evidenceIds,
      ...(!data.schemaVersion ? { confidence: 0.8, explanation: 'MODEL_REPLY_SENTINEL', suggestions: ['UNTRUSTED_ADVICE'] } : {})
    }) } }] }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const config = defaultConfig();
    config.models = [{ id: 'mine', name: '测试模型', provider: { type: 'local', endpoint: `http://127.0.0.1:${server.address().port}/v1`, model: 'fixture' } }];
    await new ModelSettingsStore(env.userHome).update(env.root, 0, config.models, '');
    const log = 'Reason:Signal:SIGABRT(SI_TKILL)\nFault thread info:\nTid:7, Name:worker\n#00 pc 0001 libc.so\n';
    await fs.writeFile(path.join(env.root, 'first.log'), log + 'RAW_INPUT_SENTINEL\n');
    await fs.writeFile(path.join(env.root, 'second.log'), log + '与第一例不同的输入\n');
    const manifest = { schemaVersion: 'quallens.crash-compare-manifest/1', cases: [
      { caseId: 'first', input: 'first.log', truth: { expectedPattern: 'NATIVE-SIGABRT',
        repairLocation: { file: 'src/fault.cpp', line: 19 }, verification: 'TRUTH_ONLY_SENTINEL' } },
      { caseId: 'second', input: 'second.log' }
    ] };
    await fs.writeFile(path.join(env.root, 'batch.json'), JSON.stringify(manifest));
    const args = ['crash', 'compare', '--manifest', 'batch.json', '--model', 'mine', '--format', 'json'];
    const unattended = await env.command([...args, '--dsh-approval', '--save', '--compact']);
    assert.equal(unattended.value.code, 'APPROVAL_REQUIRED');
    assert.equal(requests.length, 0);
    const ptyDriver = String.raw`import os,pty,re,select,subprocess,sys,time
master,slave=pty.openpty()
p=subprocess.Popen(sys.argv[1:],stdin=slave,stderr=slave,stdout=subprocess.PIPE)
os.close(slave)
data=b""
deadline=time.monotonic()+12
try:
 while p.poll() is None and time.monotonic()<deadline:
  ready,_,_=select.select([master],[],[],0.2)
  if ready:
   try: data+=os.read(master,65536)
   except OSError: break
   match=re.search(rb"approve ([a-f0-9-]{36})",data)
   if match:
    if not any(flag in sys.argv for flag in ("--dsh-review","--dsh-approval")):
     assert b"127.0.0.1" in data and b"fixture" in data and b"QL-CRASH-REVIEW:" not in data
    print("ready",flush=True)
    decision=sys.stdin.buffer.readline().strip()
    os.write(master,decision+b" "+match.group(1)+b"\n")
    break
 p.wait(timeout=12)
 sys.stdout.buffer.write(p.stdout.read())
finally:
 if p.poll() is None: p.kill();p.wait()
 os.close(master)
`;
    for (const mode of ['reject', 'changed', 'allowed']) {
      const child = spawn('python3', ['-c', ptyDriver, process.execPath, env.entry, ...args,
        '--project', env.root, '--dsh-approval', '--save', '--compact'], { stdio: ['pipe', 'pipe', 'pipe'],
        env: env.processEnvironment() });
      const closed = once(child, 'close');
      const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
      try {
        assert.equal((await lines.next()).value, 'ready');
        assert.equal(requests.length, 0, '真实 TTY 批准前不得连接模型');
        if (mode === 'changed') await fs.appendFile(path.join(env.root, 'second.log'), 'changed during approval\n');
        child.stdin.end(mode === 'reject' ? 'reject\n' : 'approve\n');
        const envelope = JSON.parse((await lines.next()).value);
        if (mode === 'allowed') {
          assert.equal(envelope.status, 'completed', JSON.stringify(envelope));
          assert.equal(envelope.data.summary.samples, 2);
          assert.equal(requests.length, 2);
          assert.doesNotMatch(JSON.stringify(envelope), /cases|TRUTH_ONLY_SENTINEL|RAW_INPUT_SENTINEL/);
          const legacy = await env.command(['crash', 'compare', 'show', envelope.data.reportId, '--format', 'json']);
          assert.equal(legacy.value.data.schemaVersion, 'quallens.crash-comparison/1');
          assert.deepEqual(legacy.value.data.summary, envelope.data.summary);
        } else {
          assert.equal(envelope.code, mode === 'reject' ? 'APPROVAL_REJECTED' : 'CRASH_COMPARE_STALE');
          assert.equal(requests.length, 0, '拒绝或身份变化时均不得连接模型');
        }
      } finally {
        child.stdin.end();
        await closed;
      }
    }
    requests.length = 0;
    const approvedArgs = async args => {
      const plan = await env.command([...args, '--plan']);
      assert.equal(plan.code, 0, plan.stdout);
      return [...args, '--confirm-plan', plan.value.data.planHash];
    };
    const combined = await env.command([...await approvedArgs(args), '--save', '--output', 'result.json']);
    assert.equal(combined.code, 0, combined.stdout + combined.stderr);
    const exported = JSON.parse(await fs.readFile(path.join(env.root, 'result.json'), 'utf8'));
    assert.equal(exported.schemaVersion, 'quallens.crash-comparison/2');
    assert.equal(exported.cases[0].rule.inputHash, exported.cases[0].model.inputHash);
    assert.equal(exported.cases[0].truth.repairLocation.line, 19);
    assert.equal(exported.summary.accuracy.samples, 1);
    assert.equal(exported.summary.accuracy.modelHits, 1);
    assert.equal(exported.summary.timing.enhanced.samples, 2);
    assert.equal(requests.length, 2);
    assert.equal(requests[0].url, '/v1/chat/completions');
    assert.doesNotMatch(JSON.stringify(requests), /TRUTH_ONLY_SENTINEL|RAW_INPUT_SENTINEL/);
    assert.doesNotMatch(JSON.stringify(exported), /MODEL_REPLY_SENTINEL|UNTRUSTED_ADVICE|RAW_INPUT_SENTINEL/);
    const shown = await env.command(['crash', 'compare', 'show', exported.reportId, '--format', 'json']);
    assert.equal(shown.code, 0, shown.stdout);
    assert.deepEqual(shown.value.data.summary, exported.summary);
    assert.doesNotMatch(shown.stdout, /src\/fault\.cpp|TRUTH_ONLY_SENTINEL|evidenceIds/);
    const markdown = await env.command([...await approvedArgs(['crash', 'compare', '--input', 'first.log', '--model', 'mine', '--format', 'json']),
      '--output', 'result.md', '--report-format', 'markdown']);
    assert.equal(markdown.code, 0, markdown.stdout);
    assert.match(await fs.readFile(path.join(env.root, 'result.md'), 'utf8'), /P50\/P95[\s\S]*NATIVE-SIGABRT/);
    assert.equal((await env.command([...args, '--output', 'first.log'])).code, 1);
    assert.equal(await fs.readFile(path.join(env.root, 'first.log'), 'utf8'), log + 'RAW_INPUT_SENTINEL\n');
    assert.equal(requests.length, 3, '输出目标冲突应在模型调用之前被拒绝');
    const version = await env.command(['--version', '--format', 'json']);
    assert.ok(version.value.data.capabilities.includes('crash-compare/v1'));
    assert.ok(version.value.data.capabilities.includes('crash-compare/v2'));
    const dsh = ['--dsh-review', '--compact'];
    requests.length = 0;
    const localRules = await env.command(['crash', 'compare', '--input', 'first.log', '--format', 'json', ...dsh]);
    assert.equal(localRules.value.data.schemaVersion, 'quallens.crash-comparison/2');
    assert.equal(localRules.value.data.reviewStatus, 'not-requested');
    assert.equal(localRules.value.data.reportId, undefined);
    const noTerminal = await env.command([...args, ...dsh]);
    assert.equal(noTerminal.value.code, 'APPROVAL_REQUIRED', noTerminal.stdout);
    assert.equal(requests.length, 0);
    for (const mode of ['reject', 'changed', 'allowed']) {
      const child = spawn('python3', ['-c', ptyDriver, process.execPath, env.entry, ...args, '--project', env.root,
        ...dsh, '--save'], { stdio: ['pipe', 'pipe', 'pipe'], env: env.processEnvironment() });
      const closed = once(child, 'close');
      const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
      try {
        assert.equal((await lines.next()).value, 'ready');
        assert.equal(requests.length, 0, '新版也必须等真实终端批准');
        if (mode === 'changed') await fs.appendFile(path.join(env.root, 'second.log'), 'new v2 contents\n');
        child.stdin.end(mode === 'reject' ? 'reject\n' : 'approve\n');
        const envelope = JSON.parse((await lines.next()).value);
        assert.equal(envelope.data.summary.samples, 2);
        assert.equal(envelope.data.reviewStatus, { reject: 'rejected', changed: 'stale', allowed: 'approved' }[mode]);
        assert.doesNotMatch(JSON.stringify(envelope), /caseId|sourceHash|planHash|TRUTH_ONLY_SENTINEL|RAW_INPUT_SENTINEL/);
        if (mode === 'allowed') {
          assert.equal(requests.length, 2);
          const show = await env.command(['crash', 'compare', 'show', envelope.data.reportId, '--format', 'json']);
          assert.equal(show.value.data.reviewStatus, 'approved', show.stdout);
          assert.deepEqual(show.value.data.summary, envelope.data.summary);
        } else {
          assert.equal(requests.length, 0);
          assert.equal(envelope.data.reportId, undefined);
        }
      } finally { child.stdin.end(); await closed; }
    }
    requests.length = 0;
    for (const mode of ['reject', 'allowed']) {
      const child = spawn('python3', ['-c', ptyDriver, process.execPath, env.entry, ...args, '--project', env.root],
        { stdio: ['pipe', 'pipe', 'pipe'], env: env.processEnvironment() });
      const closed = once(child, 'close');
      const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
      try {
        assert.equal((await lines.next()).value, 'ready');
        assert.equal(requests.length, 0);
        child.stdin.end(mode === 'reject' ? 'reject\n' : 'approve\n');
        const envelope = JSON.parse((await lines.next()).value);
        assert.equal(envelope.data.review.status, mode === 'reject' ? 'rejected' : 'approved');
        assert.equal(envelope.data.cases[0].rule.answer.patternId, 'NATIVE-SIGABRT');
        assert.equal(requests.length, mode === 'reject' ? 0 : 2);
      } finally { child.stdin.end(); await closed; }
    }
  } finally { await new Promise(resolve => server.close(resolve)); await env.close(); }
});

test('crash compare rejects unsafe inputs and redirects, and keeps partial results on cancellation', async () => {
  let proxyCalls = 0, redirectCalls = 0, requests = 0, cancel;
  const proxy = createServer((_req, res) => { proxyCalls++; res.writeHead(502).end(); });
  const server = createServer(async (req, res) => {
    if (req.url === '/escape') { redirectCalls++; res.writeHead(500).end(); return; }
    const chunks = [];
    for await (const bytes of req) chunks.push(bytes);
    requests++;
    if (req.url.startsWith('/redirect')) {
      res.writeHead(307, { location: `http://127.0.0.1:${server.address().port}/escape` }).end();
      return;
    }
    if (req.url.startsWith('/cancel')) { cancel?.(); return; }
    if (req.url.startsWith('/broken')) { res.end('!'); return; }
    const value = JSON.parse(Buffer.concat(chunks).toString());
    const candidate = JSON.parse(value.messages[1].content).candidates[0];
    res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
      patternId: candidate.pattern.id, evidenceIds: candidate.evidenceIds
    }) } }] }));
  });
  proxy.listen(0, '127.0.0.1'); server.listen(0, '127.0.0.1');
  await Promise.all([once(proxy, 'listening'), once(server, 'listening')]);
  const address = `http://127.0.0.1:${proxy.address().port}`;
  const env = await environment({ NODE_USE_ENV_PROXY: '1', HTTP_PROXY: address, http_proxy: address,
    NO_PROXY: '', no_proxy: '' });
  try {
    const config = defaultConfig();
    config.models = ['good', 'redirect', 'broken', 'cancel'].map(id => ({
      id, name: id, provider: { type: 'local', endpoint: `http://127.0.0.1:${server.address().port}/${id}`, model: 'fixture' }
    }));
    config.models.push({ id: 'remote', name: '远端', provider: { type: 'deepseek', endpoint: 'https://api.deepseek.com', model: 'fixture' } });
    await new ModelSettingsStore(env.userHome).update(env.root, 0, config.models, '');
    const log = 'Reason:Signal:SIGABRT(SI_TKILL)\nFault thread info:\nTid:7, Name:worker\n#00 pc 0001 libc.so\n';
    await fs.writeFile(path.join(env.root, 'fault.log'), log);
    await fs.writeFile(path.join(env.root, 'copy.log'), log);
    await fs.symlink('fault.log', path.join(env.root, 'link.log'));
    const compare = (input, id) => ['crash', 'compare', '--input', input, '--model', id, '--format', 'json'];
    const approvedArgs = async args => {
      const plan = await env.command([...args, '--plan']);
      assert.equal(plan.code, 0, plan.stdout);
      return [...args, '--confirm-plan', plan.value.data.planHash];
    };
    for (const args of [compare('link.log', 'good'), compare('../fault.log', 'good'),
      compare('missing.log', 'good'), [...compare('fault.log', 'good'), '--manifest', 'batch.json']]) {
      assert.equal((await env.command(args)).code, 1, args.join(' '));
    }
    const remotePlan = await env.command([...compare('fault.log', 'remote'), '--plan']);
    assert.equal(remotePlan.value.data.model.origin, 'https://api.deepseek.com', remotePlan.stdout);
    assert.equal(remotePlan.value.data.model.provider, 'deepseek');
    assert.equal(requests, 0);
    const redirected = await env.command(await approvedArgs(compare('fault.log', 'redirect')));
    assert.equal(redirected.code, 2);
    assert.equal(redirected.value.data.cases[0].model.status, 'unavailable');
    assert.equal(redirected.value.data.cases[0].rule.answer.patternId, 'NATIVE-SIGABRT');
    assert.equal(redirectCalls, 0);
    const broken = await env.command(await approvedArgs(compare('fault.log', 'broken')));
    assert.equal(broken.code, 2);
    assert.equal(broken.value.data.cases[0].model.status, 'invalid');
    await fs.writeFile(path.join(env.root, 'batch.json'), JSON.stringify({
      schemaVersion: 'quallens.crash-compare-manifest/1', cases: ['fault', 'copy', 'missing'].map(caseId => ({
        caseId, input: `${caseId}.log`, truth: { expectedPattern: 'NATIVE-SIGABRT' }
      }))
    }));
    const duplicates = await env.command([...await approvedArgs(['crash', 'compare', '--manifest', 'batch.json', '--model', 'good', '--format', 'json']),
      '--save', '--compact']);
    assert.equal(duplicates.code, 2);
    assert.equal(duplicates.value.data.summary.inputStatuses.duplicate, 1);
    assert.equal(duplicates.value.data.summary.accuracy.samples, 2);
    assert.equal(duplicates.value.data.summary.accuracy.modelHits, 1);
    assert.equal(duplicates.value.data.cases, undefined);
    const reportId = duplicates.value.data.reportId;
    await fs.mkdir(path.join(env.root, 'other'));
    assert.equal((await env.command(['crash', 'compare', 'show', reportId, '--project', 'other', '--format', 'json'])).code, 1);
    const archive = path.join(env.root, '.quallens', 'crash-comparisons', `${reportId}.json`);
    await fs.appendFile(archive, 'malformed');
    assert.equal((await env.command(['crash', 'compare', 'show', reportId, '--format', 'json'])).code, 1);
    const running = env.launch([...await approvedArgs(compare('fault.log', 'cancel')), '--output', 'cancelled.json']);
    cancel = () => running.child.kill('SIGINT');
    running.child.stdin.end();
    const final = await running.done;
    assert.equal(final.code, 130, final.stdout + final.stderr);
    const partial = JSON.parse(final.stdout);
    assert.equal(partial.data.cases[0].rule.answer.patternId, 'NATIVE-SIGABRT');
    assert.equal(partial.data.cases[0].model.status, 'cancelled');
    await assert.rejects(fs.stat(path.join(env.root, 'cancelled.json')), { code: 'ENOENT' });
    assert.equal(proxyCalls, 0);
  } finally {
    proxy.closeAllConnections(); server.closeAllConnections();
    await Promise.all([new Promise(resolve => proxy.close(resolve)), new Promise(resolve => server.close(resolve)), env.close()]);
  }
});

test('CLI help, validation and offline documents do not require a HarmonyOS project or SDK', async () => {
  const env = await environment();
  try {
    const help = await env.command(['--help', '--format', 'json']);
    assert.equal(help.code, 0); assert.ok(help.value.data.commands.includes('diagnose'));
    assert.ok(help.value.data.commands.includes('project'));
    assert.ok(help.value.data.commands.includes('govern release-config'));
    assert.ok(help.value.data.commands.includes('govern multidevice'));
    assert.ok(help.value.data.commands.includes('govern app-config'));
    assert.ok(help.value.data.commands.includes('test run'));
    const testRun = await env.command(['test', 'run', '--module', 'entry', '--format', 'json']);
    assert.equal(testRun.code, 2); assert.equal(testRun.value.code, 'REQUIRES_APPROVAL');
    const version = await env.command(['--version', '--format', 'json']);
    assert.equal(version.value.data.version, packageVersion);
    const project = await env.command(['project', '--project', env.root, '--format', 'json']);
    assert.equal(project.code, 1); assert.equal(project.value.code, 'PROJECT_NOT_FOUND');
    const status = await env.command(['status', '--project', path.resolve('packages/QualLensDebugKit'), '--format', 'json']);
    assert.equal(status.code, 0);
    assert.deepEqual(status.value.data.debugKitSupport.map(row => row.state),
      ['out-of-scope', 'limited', 'conditional', 'declared', 'unverified']);
    const readable = await env.command(['status', '--project', path.resolve('packages/QualLensDebugKit')]);
    assert.match(readable.stdout, /API 20–22.*内存 Mock/);
    const compact = await env.command(['diagnose', '--compact', '--project', env.root, '--format', 'json']);
    assert.notEqual(compact.value.code, 'CLI_ARGUMENT');
    assert.ok(Buffer.byteLength(compact.stdout) < 1024 * 1024);
    for (const args of [['doctor', '--yes'], ['docs', 'search', 'x', '--approved', 'true'],
      ['sync', '--project', env.root, '--project', env.root], ['build', '--mode', 'invalid']]) {
      const result = await env.command([...args, '--format', 'json']);
      assert.equal(result.code, 1); assert.equal(result.value.code, 'CLI_ARGUMENT');
    }
    const catalog = await env.command(['docs', 'catalog', '--format', 'json']);
    assert.equal(catalog.code, 0);
    const read = await env.command(['docs', 'read', catalog.value.data.data.items[0].id, '--format', 'json']);
    assert.equal(read.code, 0); assert.match(JSON.stringify(read.value.data), /Permission error 201/);
    await fs.unlink(path.join(env.assets, 'knowledge.json.gz'));
    assert.equal((await env.command(['--help', '--format', 'json'])).code, 0);
    const missing = await env.command(['docs', 'search', 'permission', '--format', 'json']);
    assert.equal(missing.code, 2); assert.equal(missing.value.code, 'KNOWLEDGE_UNAVAILABLE');
  } finally { await env.close(); }
});

test('CLI exports a local image preparation page without invoking a model or replacing files', async () => {
  const env = await environment();
  try {
    const args = ['appgallery', 'prepare-images', '--output', 'review', '--format', 'json'];
    const made = await env.command(args);
    assert.equal(made.code, 0, made.stdout + made.stderr);
    assert.equal(made.value.data.file, 'review/appgallery-image-editor.html');
    const file = path.join(env.root, made.value.data.file);
    const page = await fs.readFile(file, 'utf8');
    assert.match(page, /connect-src 'none'/);
    assert.match(page, /type="file" accept="image\/png,image\/jpeg"/);
    assert.doesNotMatch(page, /data:image\/|https?:\/\//);
    assert.equal((await env.command(args)).code, 1);
    assert.equal(await fs.readFile(file, 'utf8'), page);
    await fs.symlink(env.assets, path.join(env.root, 'linked'));
    assert.equal((await env.command(['appgallery', 'prepare-images', '--output', 'linked', '--format', 'json'])).code, 1);
    assert.equal(await fs.stat(path.join(env.assets, 'appgallery-image-editor.html')).catch(() => null), null);
  } finally { await env.close(); }
});

test('CLI imports Debug Kit ZIP evidence locally and rejects altered attachments', async () => {
  const env = await environment();
  try {
    const data = Buffer.from('Process name: com.example.fixture\nReason: TypeError\n' +
      'Error name: TypeError\nError message: Cannot read properties of undefined\nStacktrace:\n' +
      '    at readValue (entry/src/main/ets/Index.ets:10:5)\n');
    const manifest = { schemaVersion: 1, kitVersion: '0.2.7', id: 'fixture-crash', session: '',
      bundle: 'com.example.fixture', build: '', scope: 'device-faultlog', redaction: 'structured', missing: [],
      attachments: [{ name: 'faultlog.txt', bytes: data.length, sha256: contentHash(data.toString()) }] };
    const archive = payload => zipBuffer([{ name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest)) },
      { name: 'faultlog.txt', data: payload }]);
    const target = path.join(env.root, 'issue.zip');
    const original = archive(data);
    await fs.writeFile(target, original);
    const result = await env.command(['analyze', '--input', 'issue.zip', '--format', 'json']);
    assert.equal(result.code, 2, result.stdout);
    assert.equal(result.value.spec.execution.modelPolicy, 'none');
    assert.equal(result.value.data.data.reproduction.captureSource, 'issue-package');
    assert.equal(result.value.data.data.issue.bundle, manifest.bundle);
    assert.deepEqual(await fs.readFile(target), original);
    const altered = Buffer.from(data);
    altered[0] ^= 1;
    await fs.writeFile(target, archive(altered));
    const rejected = await env.command(['analyze', '--input', 'issue.zip', '--format', 'json']);
    assert.equal(rejected.code, 1);
    assert.equal(rejected.value.code, 'ISSUE_ATTACHMENT_HASH');
  } finally { await env.close(); }
});

test('CLI preserves Native callback frames from a linked Debug Kit issue without treating them as a full faultlog', async () => {
  const env = await environment();
  try {
    const timestamp = Date.parse('2026-11-30T12:00:00.123Z');
    const identity = { session: 'session-test', bundle: 'com.example.fixture', build: 'test-build', module: 'entry', startedAt: timestamp - 1000 };
    const session = { schemaVersion: 1, identity, flushedAt: timestamp + 1000, closedAt: timestamp + 1000, events: [],
      stats: { count: 0, bytes: 0, overwritten: 0, dropped: 0, truncated: 0, oldestTimestamp: 0, windowMs: 60000 } };
    const exception = { signal: { signo: 6, code: -6 }, tid: 100, thread_name: 'main',
      frames: [{ pc: '0x1234', file: '/system/lib64/libc.so', symbol: 'abort' },
        { pc: 'not-hex', file: '/other/stale.so' }, { pc: '0050', file: '/data/libfixture.so' }],
      threads: [{ tid: 101, frames: [{ pc: '5678', file: '/other/other-thread.so' }] }] };
    const archive = stack => {
      const crash = { id: 'crash-test', timestamp, receivedAt: timestamp + 500, session: identity.session,
        bundle: identity.bundle, build: identity.build, type: 'NativeCrash', stack, lastFlushedAt: timestamp - 100, missing: [] };
      const files = [{ name: 'session.json', data: Buffer.from(JSON.stringify(session)) },
        { name: 'crashes.json', data: Buffer.from(JSON.stringify([crash])) }];
      const manifest = { schemaVersion: 1, kitVersion: '0.2.7', id: 'fixture-native', session: identity.session, bundle: identity.bundle,
        build: identity.build, scope: 'single-hap', redaction: 'structured', missing: [],
        attachments: files.map(({ name, data }) => ({ name, bytes: data.length, sha256: contentHash(data.toString()) })) };
      return zipBuffer([{ name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest)) }, ...files]);
    };
    const run = async stack => {
      const bytes = archive(stack), file = path.join(env.root, 'linked.zip');
      await fs.writeFile(file, bytes);
      const result = await env.command(['analyze', '--input', 'linked.zip', '--format', 'json']);
      assert.deepEqual(await fs.readFile(file), bytes);
      return result;
    };
    const cb = await run(JSON.stringify(exception));
    assert.equal(cb.code, 2, cb.stdout);
    const data = cb.value.data.data;
    assert.equal(data.facts.signal, 'SIGABRT');
    assert.equal(data.facts.at, new Date(timestamp).toISOString());
    assert.deepEqual(data.facts.frames.map(frame => frame.raw), [
      '#00 pc 1234 /system/lib64/libc.so (abort)', '#01 pc 0050 /data/libfixture.so'
    ]);
    assert.match(cb.value.missing.join('\n'), /HiAppEvent.*完整/);
    assert.match(data.redactedLog, /HiAppEvent exception summary/);
    assert.equal(data.location.triggerSite, undefined);
    const full = await run(JSON.stringify(exception) + '\nReason: Signal:SIGABRT(SI_TKILL)\nFault thread info:\n' +
      '#00 pc 9999 /system/lib64/whole.so\n');
    assert.deepEqual(full.value.data.data.facts.frames.map(frame => frame.raw), ['#00 pc 9999 /system/lib64/whole.so']);
  } finally { await env.close(); }
});

test('CLI Freeze supplement emits the local comparison and keeps an incomplete root cause', async () => {
  const env = await environment();
  try {
    const header = 'Reason: THREAD_BLOCK_6S\nProcess name: com.example.fixture:worker\nBuild: fixture-1\n' +
      'Pid: 100\nTid: 100\nFault time: 2026-11-12T10:00:00Z\n';
    const sample = time => `${header}SnapshotTime: ${time}\nTid:100, Name: main\n#00 at block (Index.ets:1:1)`;
    await fs.writeFile(path.join(env.root, 'fault.txt'), sample('2026-11-12T09:59:58Z'));
    await fs.writeFile(path.join(env.root, 'sample.txt'), sample('2026-11-12T10:00:01Z'));
    const result = await env.command(['analyze', '--input', 'fault.txt', '--freeze-sample', 'sample.txt', '--format', 'json']);
    assert.equal(result.code, 2);
    assert.equal(result.value.spec?.execution.modelPolicy, 'none', result.value.code);
    assert.equal(result.value.data.data.data.freezeSupplement.status, 'accepted');
    assert.deepEqual(result.value.data.data.data.freezeSupplement.after, { sampleCount: 2, comparison: 'stable' });
    assert.deepEqual(result.value.report.coverage.find(item => item.id === 'freeze-samples')?.metrics, { before: 1, after: 2 });
    const original = [sample('2026-11-12T09:59:58Z'), sample('2026-11-12T10:00:01Z').slice(header.length)]
      .join('\n').replace('Build: fixture-1\n', '');
    const sha = contentHash(original), buildId = `sha256:${'a'.repeat(64)}`;
    await fs.writeFile(path.join(env.root, 'fault.txt'), original);
    await fs.writeFile(path.join(env.root, 'proof.json'), JSON.stringify({
      schema: 'quallens.freeze-build-proof/1', buildId, faultSha256: sha, sampleSha256: sha
    }));
    const proofOnly = await env.command(['analyze', '--input', 'fault.txt', '--freeze-proof', 'proof.json', '--format', 'json']);
    assert.equal(proofOnly.code, 2);
    assert.equal(proofOnly.value.spec.execution.modelPolicy, 'none');
    assert.equal(proofOnly.value.data.data.data.reproduction.build, buildId);
    const freeze = proofOnly.value.data.data.data.freezeSupplement;
    assert.equal(freeze.status, 'already-available');
    assert.equal(freeze.input, undefined);
    assert.deepEqual(freeze.after, { sampleCount: 2, comparison: 'stable' });
    assert.ok(proofOnly.value.spec.inputs.some(item => item.role === 'config' && item.ref === 'proof.json' &&
      item.contentHash === freeze.buildProof.contentHash));
  } finally { await env.close(); }
});

test('compact diagnosis accepts project-local Freeze evidence and preserves its receipt', async () => {
  const env = await environment();
  try {
    const header = 'Reason: THREAD_BLOCK_6S\nProcess name: com.example.fixture\nPid: 100\nTid: 100\n' +
      'Fault time: 2026-11-12T10:00:00Z\n';
    const stack = (time, fn) => `${header}SnapshotTime: ${time}\nTid:100, Name: main\n#00 at ${fn} (Index.ets:1:1)\n`;
    const original = stack('2026-11-12T09:59:58Z', 'first') + 'x'.repeat(40000);
    const sample = stack('2026-11-12T10:00:01Z', 'second');
    await fs.writeFile(path.join(env.root, 'fault.log'), original);
    await fs.writeFile(path.join(env.root, 'sample.log'), sample);
    await fs.writeFile(path.join(env.root, 'proof.json'), JSON.stringify({
      schema: 'quallens.freeze-build-proof/1', buildId: 'sha256:' + 'b'.repeat(64),
      faultSha256: contentHash(original), sampleSha256: contentHash(sample)
    }));
    const run = (...args) => env.command(['diagnose', '--compact', '--project', env.root, ...args, '--format', 'json']);
    const result = await run('--fault-log', 'fault.log', '--freeze-sample', 'sample.log', '--freeze-proof', 'proof.json');
    assert.equal(result.code, 2, result.stdout);
    const report = result.value.data.data;
    assert.equal(report.modelPolicy, 'none');
    const receipt = report.coverage.find(item => item.id === 'crash').summary.freezeSupplement;
    assert.equal(receipt.status, 'accepted');
    assert.deepEqual(receipt.before, { sampleCount: 1, comparison: 'unavailable' });
    assert.deepEqual(receipt.after, { sampleCount: 2, comparison: 'changed' });
    assert.equal(receipt.buildProof.path, 'proof.json');
    assert.deepEqual(await fs.readFile(path.join(env.root, 'fault.log'), 'utf8'), original);
    await fs.symlink(env.root, path.join(env.root, 'alias'));
    const invalid = await run('--fault-log', 'alias/fault.log');
    assert.equal(invalid.code, 1);
    assert.match(invalid.value.missing.join('\n'), /ANALYSIS_INPUT_SYMLINK/);
    assert.equal((await run('--freeze-sample', 'sample.log')).code, 1);
    assert.equal((await run('--input', '-', '--fault-log', 'fault.log')).code, 1);
  } finally { await env.close(); }
});

test('CLI review rules work offline and explicit AI without an active model retains local report and four exports', async () => {
  const env = await environment();
  try {
    const rules = await env.command(['appgallery', 'rules', '--limit', '49', '--format', 'json']);
    assert.equal(rules.code, 0);
    assert.equal(rules.value.data.data.rules.length, 49);
    const rule = await env.command(['appgallery', 'rule', 'AG-PR-02', '--format', 'json']);
    assert.equal(rule.value.data.data.rules[0].id, 'AG-PR-02');
    const local = await env.command(['appgallery', 'check', '--format', 'json']);
    assert.equal(local.code, 2);
    assert.equal(local.value.report.kind, 'appgallery');
    assert.equal(local.value.spec.execution.modelPolicy, 'none');
    const ai = await env.command(['appgallery', 'check', '--ai', '--output', 'review', '--format', 'json']);
    assert.equal(ai.code, 2); assert.equal(ai.value.code, 'MODEL_REQUIRED');
    assert.equal(ai.value.spec.execution.modelPolicy, 'required');
    assert.ok(ai.value.report.coverage.length === 7);
    const full = JSON.parse(await fs.readFile(path.join(env.root, 'review/appgallery.json'), 'utf8'));
    assert.equal(full.data.ai.status, 'unavailable');
    assert.equal(full.inputHash, ai.value.data.data.inputHash);
    assert.deepEqual(full.data.results, { compliant: [], nonCompliant: [], missing: [] },
      'an empty directory cannot trigger invented business or manual checks');
    assert.deepEqual(full.report.coverageSummary, { checked: 0, total: 0, missing: 0 });
    assert.ok(full.missing.some(item => item.includes('build-profile.json5')), 'unread project inputs remain explicit gaps');
    for (const file of ['appgallery.md', 'appgallery.sarif', 'appgallery-checklist.md'])
      assert.ok((await fs.stat(path.join(env.root, 'review', file))).size);
    const bad = await env.command(['appgallery', 'check', '--metadata', '../outside.json', '--format', 'json']);
    assert.equal(bad.code, 1);
    await fs.symlink(env.assets, path.join(env.root, 'output-link'));
    const linked = await env.command(['appgallery', 'check', '--output', 'output-link', '--format', 'json']);
    assert.equal(linked.code, 1);
    const text = await env.launch(['appgallery', 'check', '--format', 'text']).done;
    assert.match(text.stdout, /上架审核/);
    assert.match(text.stdout, /已触发 0 条规则/);
    assert.match(text.stdout, /build-profile\.json5.*ENOENT/);
  } finally { await env.close(); }
});
test('CLI design and release assets use the same analysis worker and export reviewable artifacts', async () => {
  const env = await environment();
  try {
    const project = path.join(env.root, 'design-project');
    const write = async (relative, content) => {
      const target = path.join(project, relative); await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, content);
    };
    const json = value => JSON.stringify(value, null, 2);
    await write('build-profile.json5', json({ app: { products: [{ name: 'default', targetSdkVersion: '26', compatibleSdkVersion: '20' }] },
      modules: [{ name: 'entry', srcPath: './entry', targets: [{ name: 'default', applyToProducts: ['default'] }] }] }));
    await write('oh-package.json5', json({ name: 'design-cli', version: '1.0.0' }));
    await write('hvigorfile.ts', 'export default { plugins: [] };\n');
    await write('AppScope/app.json5', json({ app: { bundleName: 'com.example.designcli', label: '$string:app_name' } }));
    await write('entry/oh-package.json5', json({ name: 'entry', version: '1.0.0' }));
    await write('entry/src/main/module.json5', json({ module: { name: 'entry', type: 'entry', deviceTypes: ['phone'], pages: '$profile:main_pages' } }));
    await write('entry/src/main/resources/base/profile/main_pages.json', json({ src: ['pages/Index'] }));
    await write('entry/src/main/resources/base/element/string.json', json({ string: [{ name: 'app_name', value: 'Design CLI' }] }));
    await write('entry/src/main/ets/pages/Index.ets', `@Entry\n@ComponentV2\nstruct Index { build() { Column() { Text('Hello') } } }\n`);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
    await fs.writeFile(path.join(project, 'shot.png'), png);
    await fs.writeFile(path.join(project, 'logo.png'), png);
    const design = await env.command(['design', 'preview', '--project', project, '--output', 'design-out', '--format', 'json']);
    assert.equal(design.code, 0);
    assert.equal(design.value.data.taskType, 'design-review');
    assert.ok((await fs.stat(path.join(project, 'design-out/design-review.md'))).size);
    assert.ok((await fs.stat(path.join(project, 'design-out/design-review.html'))).size);
    assert.ok((await fs.stat(path.join(project, 'design-out/design-review.json'))).size);
    const prior = design.value.data.runId;
    const repeat = await env.command(['design', 'preview', '--project', project, '--previous', prior, '--format', 'json']);
    assert.equal(repeat.code, 0, JSON.stringify(repeat.value));
    assert.equal(repeat.stderr, '');
    assert.deepEqual(repeat.value.data.audit.comparison, {
      previous: prior, available: true, fresh: 0, open: design.value.data.audit.findings, absent: 0
    });
    const different = await env.command(['design', 'preview', '--project', project,
      '--devices', 'tablet', '--previous', prior, '--format', 'json']);
    assert.equal(different.code, 0);
    assert.equal(different.value.data.audit.comparison.available, false);
    const componentArgs = ['design', 'component', '--project', project, '--name', 'DeviceField', '--template', 'form-field'];
    const component = await env.command([...componentArgs, '--format', 'json']);
    assert.equal(component.code, 0, JSON.stringify(component.value));
    assert.equal(component.value.data.compileStatus, 'unverified');
    assert.match(component.value.data.source, /@Event onValueChange/);
    const nonTty = await env.command([...componentArgs, '--apply', '--preview-hash', component.value.data.previewHash, '--format', 'json']);
    assert.equal(nonTty.code, 2);
    assert.equal(nonTty.value.status, 'requiresApproval');
    await assert.rejects(fs.readdir(path.join(project, '.quallens/artifacts/native-component')), { code: 'ENOENT' });
    for (const [index, name] of ['two.png', 'three.png'].entries())
      await fs.writeFile(path.join(project, name), Buffer.concat([png, Buffer.from([index + 1])]));
    // Capture-first is the default when no screenshots were supplied; outside
    // a real TTY it must fail closed with an approval request, not hang or
    // silently generate an empty series.
    const capture = await env.command(['assets', 'poster', '--project', project, '--format', 'json']);
    assert.equal(capture.code, 2);
    assert.equal(capture.value.status, 'requiresApproval');
    assert.ok(capture.value.missing.some(text => /TTY|抓图|批准/.test(text)));
    // design verify must not fall through to the design review dispatch: without
    // --apply it has to fail closed with an approval request.
    const designVerify = await env.command(['design', 'verify', '--project', project, '--format', 'json']);
    assert.equal(designVerify.code, 2);
    assert.equal(designVerify.value.code, 'REQUIRES_APPROVAL');
    assert.ok(designVerify.value.missing.some(text => /TTY|布局|批准/.test(text)));
    // Functional verification drives the UI, so it fails closed outside a real TTY.
    const verifyRun = await env.command(['verify', 'run', '--project', project, '--test-plan', '打开首页并确认可见', '--format', 'json']);
    assert.equal(verifyRun.code, 2);
    assert.equal(verifyRun.value.code, 'REQUIRES_APPROVAL');
    assert.ok(verifyRun.value.missing.some(text => /TTY|批准/.test(text)));
    const help = await env.command(['help']);
    assert.ok(help.value.data.commands.includes('verify run'));
    assert.ok(help.value.data.commandOptions['design verify'].values.includes('fold'));
    const deviceCapture = await env.command(['device', 'capture', '--project', project, '--format', 'json']);
    assert.equal(deviceCapture.code, 2);
    assert.equal(deviceCapture.value.code, 'REQUIRES_APPROVAL');
    const storeCapture = await env.command(['appgallery', 'check', '--project', project, '--capture', '--format', 'json']);
    assert.equal(storeCapture.code, 2);
    assert.equal(storeCapture.value.status, 'requiresApproval');
    assert.ok(storeCapture.value.missing.some(text => /TTY|抓图|批准/.test(text)));
    // New device environment commands must fail closed before touching the device.
    const networkStart = await env.command(['device', 'network', 'start', '--id', '3', '--device', '127.0.0.1:5555',
      '--project', project, '--format', 'json']);
    assert.equal(networkStart.code, 2);
    assert.equal(networkStart.value.code, 'REQUIRES_APPROVAL');
    const networkMissingId = await env.command(['device', 'network', 'start', '--project', project, '--format', 'json']);
    assert.equal(networkMissingId.code, 1);
    assert.equal(networkMissingId.value.code, 'CLI_ARGUMENT');
    const locationSet = await env.command(['device', 'location', 'set', '--lat', '39.9', '--lng', '116.4',
      '--device', '127.0.0.1:5555', '--project', project, '--format', 'json']);
    assert.equal(locationSet.code, 2);
    assert.equal(locationSet.value.code, 'REQUIRES_APPROVAL');
    const locationRange = await env.command(['device', 'location', 'set', '--lat', '200', '--lng', '0',
      '--project', project, '--format', 'json']);
    assert.equal(locationRange.code, 1);
    assert.equal(locationRange.value.code, 'CLI_ARGUMENT');
    const emulatorCreate = await env.command(['emulator', 'create', 'QualLensTest', '--image-root', '/tmp/images',
      '--project', project, '--format', 'json']);
    assert.equal(emulatorCreate.code, 2);
    assert.equal(emulatorCreate.value.code, 'REQUIRES_APPROVAL');
    const themedCapture = await env.command(['device', 'capture', '--theme', 'both', '--reset-state', 'clear-data',
      '--display', '2', '--project', project, '--format', 'json']);
    assert.equal(themedCapture.code, 2);
    assert.equal(themedCapture.value.code, 'REQUIRES_APPROVAL');
    const themedDesign = await env.command(['design', 'verify', '--theme', 'dark', '--fold', 'foldable,triplefold',
      '--project', project, '--format', 'json']);
    assert.equal(themedDesign.code, 2);
    assert.equal(themedDesign.value.code, 'REQUIRES_APPROVAL');
    const assets = await env.command(['assets', 'poster', '--project', project,
      '--shots', 'shot.png,two.png,three.png', '--title', 'Clear quality', '--subtitle', 'Local evidence for HarmonyOS',
      '--theme', 'light', '--devices', 'phone', '--output', 'assets-out', '--format', 'json']);
    assert.ok([0, 2].includes(assets.code));
    assert.ok((await fs.stat(path.join(project, 'assets-out/poster-manifest.json'))).size);
    assert.ok((await fs.stat(path.join(project, 'assets-out/appgallery-phone-1-light.svg'))).size);
    assert.ok((await fs.stat(path.join(project, 'assets-out/appgallery-phone-1-light.html'))).size);
    assert.ok((await fs.stat(path.join(project, 'assets-out/upload-checklist.md'))).size);
    if (process.platform === 'darwin') {
      assert.equal(assets.code, 0, 'macOS sips must produce PNG');
      assert.ok((await fs.stat(path.join(project, 'assets-out/phone/appgallery-phone-1-light.png'))).size);
    }
    const previousRasterizer = process.env.QUALLENS_SVG_RASTERIZER;
    process.env.QUALLENS_SVG_RASTERIZER = 'disabled';
    try {
      const noRaster = await env.command(['assets', 'poster', '--project', project,
        '--shots', 'shot.png,two.png,three.png', '--theme', 'light', '--devices', 'phone',
        '--output', 'assets-no-raster', '--format', 'json']);
      assert.equal(noRaster.code, 2, JSON.stringify(noRaster.value));
      assert.equal(noRaster.value.status, 'incomplete');
      assert.ok(noRaster.value.missing.some(text => /栅格化/.test(text)));
      assert.ok((await fs.stat(path.join(project, 'assets-no-raster/appgallery-phone-1-light.svg'))).size);
      assert.ok((await fs.stat(path.join(project, 'assets-no-raster/appgallery-phone-1-light.html'))).size);
    } finally {
      if (previousRasterizer === undefined) delete process.env.QUALLENS_SVG_RASTERIZER;
      else process.env.QUALLENS_SVG_RASTERIZER = previousRasterizer;
    }
    const { captureFailure } = await import('../../cli/src/capture.ts');
    const approval = captureFailure({ status: 'requiresApproval', missing: ['原始缺口'] }, { replacement: '--shots' });
    assert.equal(approval.status, 'requiresApproval');
    assert.ok(approval.missing[0].includes('--shots'));
    assert.equal(captureFailure({ status: 'failed', missing: [] }, { replacement: '--shots' }).status, 'failed');
    assert.equal(captureFailure({ status: 'incomplete', missing: [] }, { files: 0, replacement: '--shots' }).code, 'DEVICE_CAPTURE_EMPTY');
    assert.equal(captureFailure({ status: 'incomplete', missing: ['应用启动未完成'] }, { files: 1, replacement: '--shots' }).code, 'DEVICE_CAPTURE_BLOCKED');
  } finally { await env.close(); }
});
test('CLI review never selects a saved inactive model and preserves active model reasoning and configuration revision', async () => {
  const requests = [];
  const server = createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    requests.push(JSON.parse(text));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: {
      content: '{"schemaVersion":"quallens.appgallery-ai/1.0","assessments":[],"missing":[]}' } }] }));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const env = await environment();
  try {
    // 当前 AI 预检仅发送实际触发的候选；空目录不能验证模型选择与推理配置。
    // 仅提供可解析资源，不创建另一份 HarmonyOS 工程标记。
    const resource = path.join(env.root, 'AppScope/resources/base/element');
    await fs.mkdir(resource, { recursive: true });
    await fs.writeFile(path.join(resource, 'string.json'), JSON.stringify({
      string: [{ name: 'invite_notice', value: '必须使用邀请码才能登录' }]
    }));
    const config = defaultConfig();
    config.models = [{ id: 'saved', name: '已保存模型', provider: { type: 'local', model: 'fixture',
      endpoint: `http://127.0.0.1:${server.address().port}`, reasoning: 'high', capabilities: { reasoning: true } } }];
    const store = new ModelSettingsStore(env.userHome);
    await store.update(env.root, 0, config.models, '');
    const inactive = await env.command(['appgallery', 'check', '--ai', '--format', 'json']);
    assert.equal(inactive.value.code, 'MODEL_REQUIRED'); assert.equal(requests.length, 0);
    const selected = await store.read();
    const active = await store.update(env.root, selected.revision, config.models, 'saved');
    const local = await env.command(['appgallery', 'check', '--format', 'json']);
    assert.equal(local.value.spec.execution.modelPolicy, 'none'); assert.equal(requests.length, 0);
    const ai = await env.command(['appgallery', 'check', '--ai', '--format', 'json']);
    assert.ok(ai.value.data.data.data.ai.requested.includes('AG-UR-05:invite-text'), 'resource input must actually trigger the reviewed candidate');
    assert.ok(requests.length >= 2 && requests.length <= 3, 'missing assessments trigger bounded retries');
    assert.equal(requests[0].reasoning_effort, 'high');
    const model = ai.value.data.data.data.ai.model;
    assert.equal(model.configuration.reasoning, 'high');
    assert.equal(model.configuration.capabilities.reasoning, true);
    assert.equal(model.configRevision, active.revision);
  } finally { await env.close(); await new Promise(resolve => server.close(resolve)); }
});

test('CLI stdin logs retain caller provenance, input bounds and deterministic missing evidence', async () => {
  const env = await environment();
  try {
    const text = 'Error: 201 Permission denied';
    const result = await env.command(['analyze', '--input', '-', '--kind', 'diagnostics', '--format', 'json'], text);
    assert.equal(result.code, 0);
    assert.ok(result.value.data.evidence.some(e => e.source === 'external-input' && e.contentHash === contentHash(text)));
    const largeCrash = await env.command(['analyze', '--input', '-', '--no-model', '--format', 'json'],
      'Reason: TypeError\nError message: Cannot read property name of undefined\nStacktrace:\n at render (page.ets:12:1)\n' + '\n'.repeat(50000));
    assert.notEqual(largeCrash.value.code, 'CLI_INPUT_LIMIT', 'normal system crash logs may exceed composer budgets');
    assert.ok([0, 2].includes(largeCrash.code));
    const oversizedCrash = await env.command(['analyze', '--input', '-', '--no-model', '--format', 'json'], 'x'.repeat(2 * 1024 * 1024 + 1));
    assert.equal(oversizedCrash.value.code, 'CLI_INPUT_LIMIT');
    const huge = await env.command(['analyze', '--input', '-', '--kind', 'diagnostics', '--format', 'json'], 'x'.repeat(33000));
    assert.equal(huge.code, 1); assert.equal(huge.value.code, 'CLI_INPUT_LIMIT');
    const invalid = await env.command(['analyze', '--input', '-', '--format', 'json'], Buffer.from([0xff]));
    assert.equal(invalid.value.code, 'CLI_INPUT_UTF8');
    const scan = await env.command(['scan', '--project', env.root, '--format', 'json']);
    assert.equal(scan.code, 2); assert.notEqual(scan.value.status, 'completed');
    const model = await env.command(['agent', '--prompt', 'Explain this error', '--format', 'json']);
    assert.equal(model.code, 2); assert.equal(model.value.code, 'MODEL_REQUIRED');
  } finally { await env.close(); }
});
test('CLI exposes unified task report projection and text output without changing exit codes', async () => {
  const env = await environment();
  try {
    const log = 'Reason: TypeError\nError message: Cannot read property name of undefined\nStacktrace:\n at render (page.ets:12:1)\n';
    const crash = await env.command(['analyze', '--input', '-', '--format', 'json'], log);
    assert.ok(crash.value.report, JSON.stringify(crash.value).slice(0, 1500));
    assert.equal(crash.value.report.schemaVersion, 'quallens.task-report/1.0');
    assert.equal(crash.value.report.kind, 'crash');
    assert.equal(crash.value.task, crash.value.report.taskId);
    assert.equal(crash.value.spec.taskId, crash.value.report.taskId);
    assert.match(crash.value.specHash, /^[a-f0-9]{64}$/);
    assert.equal(crash.value.spec.kind, 'crash');
    assert.ok(crash.value.spec.inputs.some(input => input.role === 'log' && input.ref === 'inline-text'));
    assert.ok(crash.value.spec.scope.projectId);
    assert.ok(crash.value.coverage && Number.isInteger(crash.value.coverage.checked) && Number.isInteger(crash.value.coverage.total));
    assert.ok(Array.isArray(crash.value.findings));
    assert.equal(crash.value.verified, false);
    assert.equal(crash.value.report.verification.status, 'not-run');
    const summary = await env.command(['report', 'summary', '--input', '-', '--format', 'json'],
      JSON.stringify(crash.value.data.data));
    assert.equal(summary.code, 0);
    assert.equal(summary.value.report.schemaVersion, 'quallens.task-report/1.0');
    assert.equal(summary.value.report.kind, 'crash');
    assert.match(summary.value.specHash, /^[a-f0-9]{64}$/);
    const call = env.launch(['analyze', '--input', '-', '--format', 'text']);
    call.child.stdin.end(log);
    const text = await call.done;
    assert.equal(text.code, crash.code);
    assert.match(text.stdout, /QualLens CLI/);
    assert.match(text.stdout, /覆盖：/);
    assert.match(text.stdout, /复验：未复验/);
    assert.match(text.stdout, /已识别故障模式[\s\S]*报错帧：.*page\.ets:12:1[\s\S]*业务调用线索：待补证[\s\S]*暂不能给出修复方案/);
    const native = env.launch(['analyze', '--input', '-', '--no-model', '--format', 'text']);
    native.child.stdin.end('Reason:Signal:SIGABRT(SI_TKILL)\nFault thread info:\n#00 pc 0001 libc.so(abort+20)\n' +
      '#01 at app (entry/src/main/ets/Example.ets:21:4)\n');
    const nativeText = await native.done;
    assert.match(nativeText.stdout, /故障线程源码参考.*Example\.ets:21:4[\s\S]*业务调用线索：待补证/);
    assert.match(nativeText.stdout, /暂不能给出修复方案/);
  } finally { await env.close(); }
});
test('CLI exposes structured fault rules without a corpus or SDK', async () => {
  const env = await environment();
  try {
    await fs.unlink(path.join(env.assets, 'knowledge.json.gz'));
    const catalog = await env.command(['rules', 'catalog', '--limit', '3']);
    assert.equal(catalog.code, 0);
    assert.equal(catalog.value.data.data.items.length, 3);
    const item = catalog.value.data.data.items[0];
    const read = await env.command(['rules', 'read', item.id, '--hash', item.sourceHash]);
    assert.equal(read.code, 0);
    assert.equal(read.value.data.data.rule.id, item.id);
    const stale = await env.command(['rules', 'read', item.id, '--hash', '0'.repeat(64)]);
    assert.notEqual(stale.code, 0);
  } finally { await env.close(); }
});

test('runtime commands inspect empty stores and require a specific offline package before approval', async () => {
  const env = await environment();
  try {
    const result = await env.command(['runtime', 'check', '--home', env.root]);
    assert.equal(result.code, 0);
    assert.equal(result.value.data.active, null);
    const missing = await env.command(['runtime', 'install', env.assets, '--home', env.root]);
    assert.equal(missing.value.code, 'CLI_ARGUMENT');
    const removed = await env.command(['runtime', 'remove', '--home', env.root, '--apply'], '{"approved":true}\n');
    assert.equal(removed.code, 2);
    await assert.rejects(fs.stat(path.join(env.root, '.quallens/runtime')), { code: 'ENOENT' });
  } finally { await env.close(); }
});

test('evolution CLI lists local candidates and never enables improvement from piped approval', async () => {
  const env = await environment();
  try {
    const list = await env.command(['evolution', 'list']);
    assert.equal(list.code, 0);
    assert.equal(list.value.data.enabled, false);
    const preview = await env.command(['evolution', 'enable', '--apply'], 'approve\n');
    assert.equal(preview.code, 2);
    assert.equal(preview.value.data.plan.request.action, 'enable');
    assert.equal((await env.command(['evolution', 'list'])).value.data.enabled, false);
    assert.equal((await env.command(['evolution', 'extract', '--thread', 'x', '--turn', 'y',
      '--name', 'test', '--trigger', 'test'])).value.code, 'EVOLUTION_DISABLED');
  } finally { await env.close(); }
});

test('configuration CLI rejects stale revisions and keeps secrets out of text output', async () => {
  const env = await environment();
  try {
    const config = defaultConfig();
    config.memory.text = 'password=super-secret-fixture';
    // Existing on-disk legacy private text must be preserved; new edits now reject this content.
    await fs.mkdir(path.join(env.root, '.quallens/agent'), { recursive: true });
    await fs.writeFile(path.join(env.root, '.quallens/agent/config.json'), JSON.stringify(config));
    await new ConfigStore(env.root).read();
    const input = path.join(env.root, 'candidate.json');
    await fs.writeFile(input, JSON.stringify(config));
    const stale = await env.command(['config', 'update', '--input', input, '--revision', '0', '--format', 'json']);
    assert.equal(stale.value.code, 'CONFIG_CONFLICT');
    const call = env.launch(['config', 'show', '--format', 'text']); call.child.stdin.end();
    const text = await call.done;
    assert.equal(text.code, 0);
    assert.ok(!text.stdout.includes('super-secret-fixture'), 'text mode must use the same redaction boundary as JSON');
    assert.equal((await new ConfigStore(env.root).read()).memory.text, 'password=super-secret-fixture');
  } finally { await env.close(); }
});

test('real CLI exposes current context metadata and never approves a piped review', async () => {
  const env = await environment();
  try {
    const store = new ConfigStore(env.root);
    const config = await store.update(0, { ...defaultConfig(), memory: { text: '工程约定', enabled: true } });
    const show = await env.command(['memory', 'show', '--format', 'json']);
    assert.equal(show.code, 0);
    assert.equal(show.value.data.contexts.memory.status, 'active');
    assert.equal(show.value.data.memory.metadata.version, 1);
    const plan = await env.command(['memory', 'review', 'memory', '--revision', '1', '--apply', '--format', 'json']);
    assert.equal(plan.code, 2);
    assert.equal(plan.value.code, 'REQUIRES_APPROVAL');
    assert.equal(plan.value.data.plan.before.text, '工程约定');
    assert.deepEqual(await store.read(), config);
    assert.equal((await env.command(['memory', 'review', 'other', '--format', 'json'])).value.code, 'CLI_ARGUMENT');
  } finally { await env.close(); }
});

test('real pseudo-terminal can approve a specific action without writing approval on stdout', async () => {
  const env = await environment();
  try {
    const store = new ConfigStore(env.root), config = await store.read();
    await store.update(config.revision, { ...config, memory: { text: 'PTY 复核上下文', enabled: true } });
    const script = `import os,pty,subprocess,sys,select,re,time
master,slave=pty.openpty()
p=subprocess.Popen([sys.argv[1],sys.argv[2],"memory","review","memory","--project",sys.argv[3],"--apply","--format","json"],stdin=slave,stderr=slave,stdout=subprocess.PIPE)
os.close(slave)
data=b""
deadline=time.monotonic()+15
try:
 while p.poll() is None and time.monotonic()<deadline:
  ready,_,_=select.select([master],[],[],0.2)
  if ready:
   try: data+=os.read(master,65536)
   except OSError: break
   match=re.search(rb"approve ([a-f0-9-]{36})",data)
   if match:
    os.write(master,b"approve "+match.group(1)+b"\\n")
    data=b""
 if p.poll() is None: p.wait(timeout=5)
 sys.stdout.buffer.write(p.stdout.read())
 sys.exit(p.returncode)
finally:
 if p.poll() is None: p.terminate();p.wait(timeout=5)
 os.close(master)
`;
    const child = spawn('python3', ['-c', script, process.execPath, env.entry, env.root], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', bytes => { stdout += bytes; }); child.stderr.on('data', bytes => { stderr += bytes; });
    const [code] = await once(child, 'close');
    assert.equal(code, 0, stderr);
    const result = JSON.parse(stdout);
    assert.equal(result.status, 'completed');
    assert.equal((await store.read()).memory.metadata.version, 2);
  } finally { await env.close(); }
});

test('TTY approval is bound to the pending action; memory and evolution use shared stores', async () => {
  const env = await environment();
  try {
    const { runCli } = await import(pathToFileURL(env.api));
    async function interactive(args, approve = true) {
      const input = new PassThrough(), output = new PassThrough(), error = new PassThrough();
      input.isTTY = true; error.isTTY = true;
      let stdout = '', stderr = '', supplied = false;
      output.on('data', bytes => { stdout += bytes; });
      error.on('data', bytes => {
        stderr += bytes;
        const match = /approve ([a-f0-9-]{36})/.exec(stderr);
        if (match && !supplied) {
          supplied = true; input.write('approve wrong-id\n');
          input.write(`${approve ? 'approve' : 'reject'} ${match[1]}\n`);
        }
      });
      const code = await runCli([...args, '--project', env.root, '--apply', '--format', 'json'],
        { input, output, error, signal: AbortSignal.timeout(10000) },
        { resources: env.assets, workerEntry: pathToFileURL(env.entry) });
      input.end();
      return { code, value: JSON.parse(stdout), stderr };
    }
    const store = new ConfigStore(env.root), config = await store.read();
    await store.update(config.revision, { ...config, memory: { text: 'TTY复核上下文', enabled: true } });
    assert.equal((await interactive(['memory', 'review', 'memory'], false)).code, 1);
    assert.equal((await store.read()).memory.metadata.version, 1);
    assert.equal((await interactive(['memory', 'review', 'memory'])).code, 0);
    assert.equal((await store.read()).memory.metadata.version, 2);
    assert.equal((await interactive(['evolution', 'enable'], false)).code, 1);
    assert.equal((await interactive(['evolution', 'enable'])).code, 0);
    await fs.writeFile(path.join(env.root, 'source.ts'), 'export const limit = 1;');
    const app = new ProjectRuntime(env.root);
    let calls = 0;
    try {
      const run = await app.run({ threadId: 'source-task', turnId: 'origin', generation: 1, inputHash: contentHash('origin') },
        { projectRoot: env.root, prompt: '读取约束' }, { knowledge: new KnowledgeIndex({ schemaVersion: '1.0', sources: [] }),
          model: { async complete(messages) {
            return calls++ === 0 ? { type: 'tool', text: '读取', tool: 'source.read', arguments: { path: 'source.ts' }, citations: [] } :
              { type: 'final', text: '先读取来源再判断约束。', tool: '', arguments: {},
                citations: [/工具观察 ([^\s]+) /.exec(messages.at(-1).content)[1]] };
          } } });
      assert.equal(run.status, 'completed');
    } finally { await app.close(); }
    const candidate = await interactive(['evolution', 'extract', '--thread', 'source-task', '--turn', 'origin',
      '--name', '读取约束', '--trigger', '检查约束时']);
    assert.equal(candidate.code, 0, candidate.stderr);
    const id = candidate.value.data.data.candidates[0].id;
    assert.equal((await interactive(['evolution', 'activate', id])).code, 2);
    const replay = await interactive(['evolution', 'replay', id]);
    assert.equal(replay.code, 0, replay.stderr);
    assert.equal(replay.value.data.data.candidates[0].replay.status, 'passed');
    assert.equal((await interactive(['evolution', 'activate', id])).code, 0);
    assert.equal((await env.command(['evolution', 'list'])).value.data.candidates[0].status, 'active');
    assert.equal((await interactive(['evolution', 'withdraw', id])).code, 0);
    assert.equal((await interactive(['evolution', 'disable'])).code, 0);
  } finally { await env.close(); }
});

test('CLI Agent events carry ordered identities, consume steer input and cancel active transport', async () => {
  const env = await environment();
  const received = [];
  let notify, hang = false, releaseFirst;
  const firstResponse = new Promise(resolve => { releaseFirst = resolve; });
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    received.push(JSON.parse(body)); notify?.();
    if (hang) return;
    if (received.length === 1) await firstResponse;
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ choices: [{ finish_reason: 'stop',
      message: { content: JSON.stringify({ type: 'final', text: 'Finished with supplied context', tool: '', arguments: {}, citations: [] }) } }] }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const config = defaultConfig();
    config.models = [{ id: 'test', name: 'test', provider: { type: 'local', model: 'test',
      endpoint: `http://127.0.0.1:${server.address().port}/v1/chat/completions` } }];
    await new ModelSettingsStore(env.userHome).update(env.root, 0, config.models, 'test');
    const run = env.launch(['agent', '--prompt', 'Original request', '--events']);
    const requestArrived = call => Promise.race([
      new Promise(resolve => { notify = resolve; }),
      call.done.then(result => { throw Error(`Agent exited before model request (exit ${result.code})`); })
    ]);
    if (!received.length) await requestArrived(run);
    // The malformed control message is an observable fence: terminal input is dispatched in order.
    const controlObserved = new Promise(resolve => {
      let text = '';
      const data = bytes => {
        text += bytes;
        if (text.includes('CLI_CONTROL_INVALID\n')) {
          run.child.stderr.off('data', data);
          resolve();
        }
      };
      run.child.stderr.on('data', data);
    });
    run.child.stdin.write('{"type":"steer","text":"Supplement from user"}\n{"type":"invalid"}\n');
    await Promise.race([controlObserved, run.done.then(result => {
      throw Error(`Agent exited before acknowledging control input (exit ${result.code})`);
    })]);
    releaseFirst();
    const result = await run.done;
    assert.equal(result.code, 0, result.stderr);
    assert.equal(received.length, 2);
    assert.match(JSON.stringify(received[1].messages), /Supplement from user/);
    const messages = result.stdout.trim().split('\n').map(line => validateRuntimeMessage(line));
    const cursor = new EventCursor(messages[0].requestId, messages[0].identity);
    const agentEvents = messages.filter(m => m.messageType === 'event');
    for (const message of agentEvents) assert.equal(cursor.accept(message), true);
    const phases = agentEvents.map(message => message.phase);
    assert.ok(phases.includes('planning') && phases.includes('verifying') && phases.includes('idle'), JSON.stringify(phases));
    assert.ok(agentEvents.some(message => message.payload?.agentEvent?.stage === 'execute'));
    assert.equal(messages.at(-1).messageType, 'result');
    hang = true; notify = undefined;
    const cancelledRun = env.launch(['agent', '--prompt', 'Cancel test', '--events']);
    await requestArrived(cancelledRun);
    cancelledRun.child.kill('SIGINT');
    const stopped = await cancelledRun.done;
    assert.equal(stopped.code, 130);
    assert.equal(stopped.stdout.trim().split('\n').map(JSON.parse).at(-1).result.status, 'cancelled');
  } finally { releaseFirst(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await env.close(); }
});

if (process.argv.includes('--live-cli')) nodeTest('real CLI queries bundled corpus, discovers local tools and scans only the unique validation project', async () => {
  const env = await environment();
  const project = await fs.realpath('packages/QualLensDebugKit');
  const configBefore = await new ConfigStore(project).read();
  const threads = path.join(project, '.quallens/agent/threads'), before = new Set(await fs.readdir(threads).catch(() => []));
  const callIds = new Set();
  try {
    await fs.copyFile('build/node/knowledge.json.gz', path.join(env.assets, 'knowledge.json.gz'));
    await fs.copyFile('build/node/hvigor-plugin.cjs', path.join(env.assets, 'hvigor-plugin.cjs'));
    const doctor = await env.command(['doctor', '--format', 'json']);
    assert.equal(doctor.code, 0, JSON.stringify(doctor.value));
    assert.match(doctor.value.data.data.tools.cli.version, /^\d+\.\d+\.\d+/);
    const search = await env.command(['docs', 'search', 'ListItemGroup', '--format', 'json']);
    assert.equal(search.code, 0);
    const hit = search.value.data.data[0]; assert.ok(hit.documentId);
    const read = await env.command(['docs', 'read', hit.documentId, '--hash', hit.sourceHash, '--format', 'json']);
    assert.equal(read.code, 0); assert.equal(read.value.data.data.sourceHash, hit.sourceHash);
    for (const args of [
      ['scan', '--file', 'entry/src/main/ets/entryability/EntryAbility.ets'],
      ['scan'], ['build', '--product', 'default', '--mode', 'release']
    ]) {
      const response = await env.command([...args, '--project', project, '--format', 'json']);
      if (response.value.data?.callId) callIds.add(response.value.data.callId);
      if (args[0] === 'build') {
        assert.equal(response.value.code, 'REQUIRES_APPROVAL', JSON.stringify(response.value));
        assert.match(response.value.data.data.presentation.description, /default\/release/);
      } else {
        assert.ok([0, 2].includes(response.code), JSON.stringify(response.value));
        assert.ok(response.value.data.data.findings);
        assert.equal(response.value.data.error, undefined);
      }
      console.log(JSON.stringify({ command: args.join(' '), exit: response.code, status: response.value.status,
        findings: response.value.data.data.findings?.length }));
    }
    assert.deepEqual(await new ConfigStore(project).read(), configBefore, 'CLI selection must not persist into IDE preferences');
  } finally {
    for (const name of await fs.readdir(threads).catch(() => [])) {
      if (before.has(name) || !/^external-[a-f0-9-]{36}$|^cli-[a-f0-9-]{36}$/.test(name)) continue;
      const records = (await fs.readFile(path.join(threads, name, 'events.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
      if (records.length && records.every(record => callIds.has(`tool-${record.identity.turnId}`)))
        await fs.rm(path.join(threads, name), { force: true, recursive: true });
    }
    await env.close();
  }
});

async function ciProject(root, source) {
  const files = {
    'build-profile.json5': `{ app: { buildModeSet: [{ name: 'debug' }], products: [{ name: 'default', targetSdkVersion: '6.0.0(20)',
      compatibleSdkVersion: '6.0.0(20)' }] }, modules: [{ name: 'entry', srcPath: './entry',
      targets: [{ name: 'default', applyToProducts: ['default'] }] }] }`,
    'oh-package.json5': `{ name: 'ci-fixture', version: '1.0.0' }`,
    'hvigorfile.ts': 'export default {}',
    'AppScope/app.json5': `{ app: { bundleName: 'io.quallens.ci' } }`,
    'entry/src/main/module.json5': `{ module: { name: 'entry', type: 'entry' } }`,
    'entry/oh-package.json5': `{ name: 'entry', version: '1.0.0' }`,
    'entry/src/main/resources/base/element/string.json': `{ "string": [{ "name": "module_desc", "value": "ci" }] }`,
    'entry/src/main/ets/pages/Index.ets': source
  };
  for (const [name, text] of Object.entries(files)) {
    const target = path.join(root, name);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, text);
  }
}

const compatApi20 = 'HarmonyOS_6.0.0(20)_Release';
const compatApi26 = 'HarmonyOS_26.0.0_Release';
const compatApi261 = 'HarmonyOS_26.0.1_Release';

async function compatibilityFixture() {
  const overrides = {};
  const context = await environment(overrides);
  try {
    const cli = path.join(context.assets, 'devecocli.mjs');
    await fs.writeFile(cli, `
import fs from 'node:fs';
const args = process.argv.slice(2);
const value = name => args[args.indexOf(name) + 1];
if (args[0] === '--version') console.log('1.3.12');
else if (args.includes('--help')) console.log('Usage: devecocli ' + args.slice(0, -1).join(' ') +
  '\\n --format --source-version --target-version --output-path');
else if (args[2] === 'versions') console.log(JSON.stringify({
  versions: ${JSON.stringify([compatApi261, compatApi20, 'HarmonyOS_26.0.0_Beta2', compatApi26])}
}));
else {
  const source = value('--source-version'), target = value('--target-version');
  const output = value('--output-path');
  if (target === '${compatApi20}') {
    console.error('目标版本必须晚于源版本');
    process.exitCode = 8;
  } else if (target === 'HarmonyOS_27.0.0_Release') {
    console.error('Error: SDK definition not indexed; password=quallens-fixture-secret');
    process.exitCode = 9;
  } else if (target !== 'HarmonyOS_26.0.4_Release') {
    const count = target === 'HarmonyOS_26.0.3_Release' ? 0 :
      target === 'HarmonyOS_26.0.2_Release' ? 500 : source === '${compatApi20}' ? 501 : 1;
    const records = Array.from({ length: count }, (_, i) => ({
      changeId: i + 1, title: source, changeType: 'Changed', codeLocation: 'entry/src/main/ets/pages/Index.ets:2:1'
    }));
    fs.writeFileSync(output, JSON.stringify({ count, records }));
  }
}
`);
    overrides.QUALLENS_DEVECO_CLI = cli;
    await ciProject(context.root, "@Entry\n@ComponentV2\nstruct Index { build() { Text('ok') } }");
    return context;
  } catch (error) { await context.close(); throw error; }
}

test('compatibility refuses a downgrade and explains an official process failure safely', async () => {
  const context = await compatibilityFixture();
  try {
    const check = target => context.command(['check', 'compat', '--source-version', compatApi26,
      '--target-version', target, '--format', 'json']);
    const reverse = await check(compatApi20);
    assert.equal(reverse.code, 1);
    assert.equal(reverse.value.data.data.stage, 'version-order');
    assert.equal(reverse.value.data.exitCode, null);
    assert.match(reverse.value.missing.join(' '), /目标版本必须晚于源版本/);
    const failure = await check('HarmonyOS_27.0.0_Release');
    assert.equal(failure.code, 1);
    assert.equal(failure.value.data.data.stage, 'official-check');
    assert.equal(failure.value.data.exitCode, 9);
    assert.match(failure.value.missing.join(' '), /SDK definition not indexed/);
    assert.doesNotMatch(failure.stdout, /quallens-fixture-secret/);
  } finally { await context.close(); }
});

test('compatibility distinguishes truncated, complete empty and absent reports in the CLI', async () => {
  const context = await compatibilityFixture();
  try {
    const check = target => context.command(['check', 'compat', '--source-version', compatApi20,
      '--target-version', target, '--format', 'json']);
    const truncated = await check(compatApi261);
    assert.equal(truncated.code, 2);
    assert.equal(truncated.value.status, 'incomplete');
    assert.equal(truncated.value.data.exitCode, 0);
    assert.equal(truncated.value.data.truncated, true);
    assert.equal(truncated.value.data.data.recordCount, 501);
    assert.equal(truncated.value.data.data.diagnostics.length, 500);
    assert.equal(truncated.value.data.data.diagnostics[0].line, 2);
    const exact = await check('HarmonyOS_26.0.2_Release');
    assert.equal(exact.code, 0);
    assert.equal(exact.value.data.truncated, false);
    assert.equal(exact.value.data.data.recordCount, 500);
    const empty = await check('HarmonyOS_26.0.3_Release');
    assert.equal(empty.code, 0);
    assert.equal(empty.value.data.data.recordCount, 0);
    const absent = await check('HarmonyOS_26.0.4_Release');
    assert.equal(absent.code, 2);
    assert.equal(absent.value.data.data.stage, 'report');
    assert.equal(absent.value.data.data.recordCount, null);
  } finally { await context.close(); }
});

test('scan uses the selected SDK patch, preserves truncated coverage, and reports ambiguous Release names', async () => {
  const context = await compatibilityFixture();
  const profile = path.join(context.root, 'build-profile.json5');
  const select = async targetSdkVersion => fs.writeFile(profile, JSON.stringify({
    app: { products: [{ name: 'default', targetSdkVersion: '6.0.0(20)', compatibleSdkVersion: '6.0.0(20)' },
      { name: 'review', targetSdkVersion, compatibleSdkVersion: '6.0.0(20)' }] },
    modules: [{ name: 'entry', srcPath: './entry', targets: [{ name: 'default', applyToProducts: ['default', 'review'] }] }]
  }));
  try {
    const scan = (product, ...extra) => context.command(['scan', '--product', product,
      '--compat-target', compatApi261, '--format', 'json', ...extra]);
    await select('26.0.0');
    const selected = await scan('review');
    assert.equal(selected.value.data.data.data.officialSources.compat.status, 'completed');
    assert.ok(selected.value.data.data.findings.some(finding => finding.ruleId.startsWith('DEVECO-COMPAT-') &&
      finding.message.includes(compatApi26)));
    const oldFormat = await scan('default');
    assert.equal(oldFormat.code, 2);
    assert.equal(oldFormat.value.code, 'INCOMPLETE');
    assert.equal(oldFormat.value.data.data.data.officialSources.compat.status, 'incomplete');
    assert.equal(oldFormat.value.data.data.data.officialSources.compat.truncated, true);
    await select(26);
    const ambiguous = await scan('review');
    assert.equal(ambiguous.code, 2);
    assert.match(ambiguous.value.missing.join(' '), /多个.*Release.*--compat-source/);
    assert.match(ambiguous.value.missing.join(' '), /HarmonyOS_26\.0\.1_Release/);
    const explicit = await scan('review', '--compat-source', compatApi261);
    assert.equal(explicit.code, 2);
    assert.match(explicit.value.missing.join(' '), /目标版本必须晚于源版本/);
  } finally { await context.close(); }
});

test('Hvigor distinguishes unknown products, missing selection and invalid configuration before writing a report', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-hvigor-product-'));
  try {
    await ciProject(root, "@Entry\n@ComponentV2\nstruct Index { build() { Text('ok') } }");
    const configFile = path.join(root, 'build-profile.json5');
    const reportDirectory = path.join(root, '.quallens', 'reports');
    const run = async product => {
      const registered = [];
      quallensQuality({ required: false, product }).apply({ getNodeDir: () => ({ filePath: root }),
        registerTask: task => registered.push(task) });
      await registered.find(task => task.name === 'quallensScan').run();
    };
    await assert.rejects(run('missing-release'), /未知产品.*missing-release.*default/);
    await fs.writeFile(configFile, JSON.stringify({ app: { products: ['default', 'review'].map(name => ({
      name, targetSdkVersion: '26', compatibleSdkVersion: '20'
    })), buildModeSet: [{ name: 'debug' }] }, modules: [{ name: 'entry', srcPath: './entry', targets: [
      { name: 'default', applyToProducts: ['default', 'review'] }
    ] }] }));
    await assert.rejects(run(), /多产品.*选择产品.*default.*review/);
    const profile = (await fs.readFile(configFile, 'utf8')).replace('./entry', 'missing/../entry');
    await fs.writeFile(configFile, profile);
    await assert.rejects(run(), /配置不完整.*模块路径/);
    await fs.writeFile(configFile, '{ app:');
    await assert.rejects(run('missing-release'), /配置不完整.*build-profile\.json5/);
    await assert.rejects(fs.stat(reportDirectory), { code: 'ENOENT' });
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('Hvigor reuses only complete scan inputs without parsing', async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-hvigor-cache-')));
  const oldParser = process.env.QUALLENS_ARKTS_PARSER, oldSdk = process.env.DEVECO_SDK_HOME;
  const require = createRequire(import.meta.url);
  try {
    const actualParser = oldParser ?? path.join(oldSdk ?? path.join(firstStudioRoot(), 'sdk'),
      'default/openharmony/ets/build-tools/ets-loader/node_modules/typescript');
    const parser = path.join(root, 'loader/node_modules/count-parser');
    const sdk = path.join(root, 'sdk');
    const ets = path.join(sdk, 'default/openharmony/ets');
    const common = path.join(ets, 'component/common.d.ts');
    await fs.mkdir(parser, { recursive: true });
    await fs.mkdir(path.dirname(common), { recursive: true });
    await fs.writeFile(path.join(parser, 'package.json'), '{"version":"1.0.0","main":"index.cjs"}');
    await fs.writeFile(path.join(parser, 'index.cjs'), `const real = require(${JSON.stringify(actualParser)});
let calls = 0;
module.exports = { ...real, count: () => calls, createSourceFile(...args) { calls++; return real.createSourceFile(...args); } };`);
    const parserCounter = require(parser);
    process.env.QUALLENS_ARKTS_PARSER = parser;
    process.env.DEVECO_SDK_HOME = sdk;
    await fs.writeFile(common, 'declare class CommonAttribute {}\n');
    const roundedSecond = new Date('2025-01-01T00:00:00Z');
    await fs.utimes(common, roundedSecond, roundedSecond);
    await fs.writeFile(path.join(ets, 'oh-uni-package.json'), '{"version":"6.0.0","apiVersion":"20"}');
    await ciProject(root, "@Entry\n@Component\nstruct Index { build() { Column() { Text('ok') } } }");
    const registrations = [];
    quallensQuality({ required: true }).apply({ getNodeDir: () => ({ filePath: root }),
      registerTask: task => registrations.push(task) });
    const run = registrations.find(task => task.name === 'quallensScan').run;
    const report = async () => JSON.parse(await fs.readFile(path.join(root, '.quallens/reports/scan.json'), 'utf8'));
    let previous = '';
    const verify = async (miss, invocation = run) => {
      const before = parserCounter.count();
      const started = performance.now();
      await invocation();
      const elapsed = performance.now() - started;
      const current = await report();
      assert.equal(current.runId !== previous, miss);
      assert.equal(parserCounter.count() > before, miss, 'a cache hit must make zero createSourceFile calls');
      previous = current.runId;
      return elapsed;
    };
    await verify(true);
    const output = path.join(root, '.quallens/reports');
    const artifacts = ['scan.json', 'scan.cache.json', 'scan.md', 'scan.junit.xml', 'scan.sarif'];
    const originalOutputs = await Promise.all(artifacts.map(name => fs.readFile(path.join(output, name))));
    await Promise.all(artifacts.map(name => fs.utimes(path.join(output, name), roundedSecond, roundedSecond)));
    const realpath = fs.realpath;
    let profileChecks = 0;
    fs.realpath = function (file, ...args) {
      if (file === path.join(root, 'build-profile.json5')) profileChecks++;
      return realpath.call(this, file, ...args);
    };
    try { await verify(false); } finally { fs.realpath = realpath; }
    assert.equal(profileChecks, 4, '热任务保留两次受保护读取的前后路径校验');
    const reportText = originalOutputs[0].toString('utf8');
    const parse = JSON.parse;
    let repeatedParses = 0;
    JSON.parse = function (text, ...args) {
      if (text === reportText) repeatedParses++;
      return parse(text, ...args);
    };
    try { await run(); } finally { JSON.parse = parse; }
    assert.equal(repeatedParses, 0, '同一插件已核过的主报告和三个派生文件仍完全一致时，不应重新解析整份报告');
    assert.deepEqual(await Promise.all(artifacts.map(async name => (await fs.stat(path.join(output, name))).mtimeMs)),
      artifacts.map(() => roundedSecond.getTime()), 'a cache hit must leave identical artifacts untouched');
    await fs.unlink(path.join(output, 'scan.md'));
    const changedSarif = Buffer.from(originalOutputs[4]);
    changedSarif[0] = 0x20;
    await fs.writeFile(path.join(output, 'scan.sarif'), changedSarif);
    await fs.utimes(path.join(output, 'scan.sarif'), roundedSecond, roundedSecond);
    await verify(false);
    assert.deepEqual(await Promise.all(artifacts.map(name => fs.readFile(path.join(output, name)))), originalOutputs);
    for (const name of ['scan.json', 'scan.cache.json', 'scan.junit.xml']) {
      assert.equal((await fs.stat(path.join(output, name))).mtimeMs, roundedSecond.getTime(),
        'repairing one artifact must leave other valid artifacts untouched');
    }
    // 按未绑定 AST 语义的基线算法重建整份缓存，报告字节和 SDK 身份均有效。
    const cachePath = path.join(root, '.quallens/reports/scan.cache.json');
    const cached = JSON.parse(await fs.readFile(cachePath, 'utf8'));
    const { context, qualityOptions } = await qualityTaskContext(root);
    const scope = await resolveQualityScope(root, { context, product: 'default', mode: 'product' });
    const files = await discoverFiles(root, { roots: scope.sourceRoots });
    const ark = discoverParser();
    const legacyInputs = { context: context.inputHash, product: 'default', targetApi: context.products[0].targetApi,
      buildMode: 'debug', targets: context.modules.map(m => m.targets),
      files: files.files.map(f => [f.file, f.contentHash, f.revision]), missing: files.missing,
      core: CORE_VERSION, rules: RULE_VERSION, schema: SCHEMA_VERSION,
      parser: { languageVersion: ark.version, sdkVersion: ark.sdkVersion, fingerprint: await ark.cacheFingerprint() },
      node: process.version, options: { required: true }, moduleScope: scope.inputHash,
      scanInputs: await readScanBuildInputs(root, scope, qualityOptions) };
    for (const fields of [{}, { astSemantics: 3 }, { astSemantics: 4 }]) {
      const legacyKey = stableHash({ ...legacyInputs, ...fields });
      const receipt = JSON.parse(await fs.readFile(cachePath, 'utf8'));
      await fs.writeFile(cachePath, JSON.stringify({ ...receipt, key: stableHash({ key: legacyKey, sdkInputs: cached.sdkInputs }) }));
      await verify(true);
      await verify(false);
    }
    const resource = path.join(root, 'entry/src/main/resources/base/element/string.json');
    await fs.writeFile(resource, '{"string":[{"name":"module_desc","value":"changed"}]}');
    await verify(true);
    await fs.writeFile(path.join(root, 'oh-package-lock.json5'), '{lockfileVersion: 3, packages: {}}');
    await verify(true);
    await fs.writeFile(path.join(root, '.quallens/quality-exclude.json'),
      '{"schemaVersion":"quallens.quality-exclude/1.0","paths":[],"globs":[],"reasons":{}}');
    await verify(true);
    const original = await fs.stat(common);
    await fs.writeFile(common, 'declare class CustomAttribute {}\n');
    await fs.utimes(common, roundedSecond, roundedSecond);
    const mutated = await fs.stat(common);
    assert.deepEqual([mutated.size, mutated.mtimeMs], [original.size, original.mtimeMs]);
    await verify(true);
    await fs.writeFile(path.join(ets, 'component/text.d.ts'), 'declare class TextAttribute {}\n');
    await verify(true);
    await fs.writeFile(path.join(root, 'loader/tsconfig.json'),
      '{"compilerOptions":{"ets":{"render":{"method":["build"],"decorator":"Builder"}}}}');
    await verify(true);
    await verify(false);
    const reportFile = path.join(root, '.quallens/reports/scan.json');
    await fs.appendFile(reportFile, '\n');
    await verify(true);
    const samples = [];
    for (let i = 0; i < 30; i++) samples.push(await verify(false));
    samples.sort((a, b) => a - b);
    console.log(JSON.stringify({ hvigorCacheHitMs: samples, p95: samples[28] }));
    await fs.unlink(common);
    await verify(true, () => assert.rejects(run(), /QUALITY: incomplete/));
    await verify(true, () => assert.rejects(run(), /QUALITY: incomplete/));
    await fs.writeFile(common, 'declare class CommonAttribute {}\n');
    await fs.writeFile(path.join(root, 'entry/src/main/ets/pages/Index.ets'),
      "@Entry\n@Component\nstruct Index { @State count: number = 0; aboutToAppear() { this.count = this.count; } build() { Column() { Text('bad') } } }");
    await verify(true, () => assert.rejects(run(), /QUALITY: completed/));
    await verify(false, () => assert.rejects(run(), /QUALITY: completed/));

    // 用实际解析器及声明安装测量任务入口，避免小包装模块的文件尺寸美化耗时。
    process.env.QUALLENS_ARKTS_PARSER = actualParser;
    if (oldSdk === undefined) delete process.env.DEVECO_SDK_HOME; else process.env.DEVECO_SDK_HOME = oldSdk;
    await assert.rejects(run(), /QUALITY: completed/);
    const stableRun = (await report()).runId;
    const actualSamples = [];
    for (let i = 0; i < 30; i++) {
      const started = performance.now();
      await assert.rejects(run(), /QUALITY: completed/);
      actualSamples.push(performance.now() - started);
      assert.equal((await report()).runId, stableRun);
    }
    const sorted = actualSamples.toSorted((a, b) => a - b);
    console.log(JSON.stringify({ hvigorRealSdkCacheHitMs: actualSamples, p50: sorted[14], p95: sorted[28], max: sorted[29] }));
  } finally {
    if (oldParser === undefined) delete process.env.QUALLENS_ARKTS_PARSER; else process.env.QUALLENS_ARKTS_PARSER = oldParser;
    if (oldSdk === undefined) delete process.env.DEVECO_SDK_HOME; else process.env.DEVECO_SDK_HOME = oldSdk;
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('CLI and CI reports preserve all finding locations above the Agent output cap', async () => {
  const env = await environment();
  try {
    const project = path.join(env.root, 'many-findings');
    await ciProject(project, `@Entry\n@Component\nstruct Index {\n  build() { Column() { Text('ok') } }\n}\n`);
    for (let index = 0; index < 55; index += 1)
      await fs.writeFile(path.join(project, `entry/src/main/ets/pages/Issue${index}.ets`),
        `@Component\nstruct Issue${index} {\n  @State count: number = 0;\n` +
        `  aboutToAppear() { this.count = this.count; }\n  build() { Text('${index}') }\n}\n`);
    const ci = await env.command(['ci', '--project', project, '--format', 'json']);
    assert.equal(ci.code, 1, ci.stdout);
    assert.equal(ci.value.code, 'QUALITY_GATE');
    const report = JSON.parse(await fs.readFile(path.join(project, '.quallens/ci/scan.json'), 'utf8'));
    const scan = await env.command(['scan', '--project', project, '--format', 'json']);
    assert.equal(scan.code, 0, scan.stdout);
    const findings = report.findings;
    assert.ok(findings.length >= 55);
    const location = ({ ruleId, file, line, column }) => [ruleId, file, line, column];
    assert.deepEqual(scan.value.data.data.findings.map(location), findings.map(location));
    const sarif = JSON.parse(await fs.readFile(path.join(project, '.quallens/ci/scan.sarif'), 'utf8'));
    assert.equal(sarif.runs[0].results.length, findings.length);
    const tasks = [];
    quallensQuality({ required: true }).apply({ getNodeDir: () => ({ filePath: project }),
      registerTask: task => tasks.push(task) });
    await assert.rejects(tasks.find(task => task.name === 'quallensScan').run(), /QUALITY: completed/);
    const hvigor = JSON.parse(await fs.readFile(path.join(project, '.quallens/reports/scan.json'), 'utf8'));
    assert.equal(report.status, hvigor.status);
    assert.equal(report.environment.moduleScopeHash, hvigor.environment.moduleScopeHash);
    assert.equal(report.environment.targetApi, hvigor.environment.targetApi);
    assert.deepEqual(hvigor.scope, report.scope);
    assert.deepEqual(hvigor.findings.map(location), findings.map(location));
    const tools = new ApplicationTools(project, { knowledge: () => KnowledgeIndex.load(path.join(env.assets, 'knowledge.json.gz')) });
    try {
      const bounded = await tools.call('quality.projectScan', {}, new AbortController().signal);
      assert.equal(bounded.status, 'incomplete');
      assert.equal(bounded.data.findings.length, 50);
      assert.equal(bounded.data.report.reading.execution, 'incomplete');
      assert.equal(bounded.data.report.reading.coverage, 'partial');
      assert.equal(bounded.data.report.execution.truncated, true);
      assert.equal(bounded.data.data.actionSummary.rawFindingCount, findings.length);
      assert.equal(bounded.truncated, true);
      assert.equal(bounded.data.data.observation.findings, findings.length);
      assert.equal(bounded.data.report.findings, undefined, '工具结果只传输一次已展示的发现');
      assert.equal(bounded.data.report.evidence, undefined, '证据行只在顶层传输一次');
    } finally { await tools.close(); }
  } finally { await env.close(); }
});

test('QL-41 default single-file CLI preserves the actual static scope, capability limits and original action totals', async () => {
  const env = await environment();
  try {
    const project = path.join(env.root,'file-reading');
    await ciProject(project, '@Entry\n@ComponentV2\nstruct Index { build(){ Column(){ ForEach([1], (i:number)=>{Text(String(i))},(i:number)=>JSON.stringify(i)) } } }');
    const scan = await env.command(['scan','--project',project,'--file','entry/src/main/ets/pages/Index.ets','--format','json']);
    const run = scan.value.data.data;
    assert.equal(scan.code,0);
    assert.equal(scan.value.report?.reading.scope,'current-file');
    assert.equal(scan.value.report.reading.coverage,'complete','readable file with no missing static input');
    assert.equal(run.report.coverage.some(c=>c.status==='partial'||c.status==='missing'),true,'device/undeclared capabilities still visible');
    assert.equal(run.data.actionSummary.rawFindingCount,run.findings.length);
    assert.ok(run.data.actionSummary.actionCount < run.data.actionSummary.rawFindingCount);
    assert.deepEqual(scan.value.report.findings.map(f => f.id), run.findings.map(f => f.id));
    assert.deepEqual(scan.value.report.evidence.map(e => e.id), run.evidence.map(e => e.id));
    const keys = [];
    for (const scope of ['file','project']) {
      const args = ['scan','--project',project,'--format','json', ...(scope === 'file' ? ['--file','entry/src/main/ets/pages/Index.ets'] : [])];
      const first = scope === 'file' ? scan : await env.command(args);
      const second = await env.command(args);
      const facts = [first,second].map(response => {
        assert.equal(response.code,0);
        return normalizeScan(response.value, { root:project, maxFindings:1, scope }).facts;
      });
      assert.equal(facts[0].coverage,'complete', scope);
      assert.match(facts[0].comparisonKey ?? '', /^[a-f0-9]{64}$/, scope);
      assert.equal(facts[0].comparisonKey,facts[1].comparisonKey);
      assert.equal(facts[0].total, first.value.data.data.findings.length);
      assert.equal(facts[0].actionCount, first.value.data.data.data.actionSummary.actionCount);
      keys.push(facts[0].comparisonKey);
    }
    assert.notEqual(keys[0],keys[1]);
  } finally { await env.close(); }
});

test('project scan preserves all scanned paths in the deterministic CLI report', async () => {
  const env = await environment();
  try {
    const project = path.join(env.root, 'wide');
    await ciProject(project, `@Entry\n@Component\nstruct Index {\n  build() { Column() { Text('ok') } }\n}\n`);
    for (let index = 0; index < 500; index += 1)
      await fs.writeFile(path.join(project, `entry/src/main/ets/pages/Page${index}.ets`),
        `@Component\nstruct Page${index} {\n  build() { Text('${index}') }\n}\n`);
    const scan = await env.command(['scan', '--project', project, '--format', 'json']);
    assert.equal(scan.code, 0, JSON.stringify(scan.value));
    const total = scan.value.data.data.scope.length;
    assert.ok(total > 500);
    assert.deepEqual(scan.value.report.coverageSummary, { checked: total, total, missing: 0 },
      'coverage must keep the real analyzed total');
  } finally { await env.close(); }
});

test('CI gate writes SARIF and JUnit inside the project and blocks high findings', async () => {
  const env = await environment();
  try {
    const clean = path.join(env.root, 'clean');
    await ciProject(clean, `@Entry\n@Component\nstruct Index {\n  build() { Column() { Text('ok') } }\n}\n`);
    const passed = await env.command(['ci', '--project', clean, '--format', 'json']);
    assert.equal(passed.code, 0, JSON.stringify(passed.value));
    assert.equal(passed.value.data.gate, true);
    assert.equal(passed.value.data.gatePolicy, 'high');
    const invalidGate = await env.command(['ci', '--project', clean, '--gate', 'low', '--format', 'json']);
    assert.equal(invalidGate.code, 1);
    assert.equal(invalidGate.value.code, 'CLI_ARGUMENT');
    const output = path.join(clean, '.quallens/ci');
    for (const name of ['scan.json', 'scan.md', 'scan.sarif', 'quallens.junit.xml'])
      assert.ok(await fs.stat(path.join(output, name)), name);
    const report = JSON.parse(await fs.readFile(path.join(output, 'scan.json'), 'utf8'));
    assert.match(report.inputHash, /^[a-f0-9]{64}$/);
    const document = JSON.parse(await fs.readFile(path.join(output, 'scan.sarif'), 'utf8'));
    assert.equal(document.version, '2.1.0');
    assert.equal(document.runs[0].tool.driver.name, 'QualLens');
    assert.equal(document.runs[0].columnKind, 'utf16CodeUnits');
    assert.match(await fs.readFile(path.join(output, 'quallens.junit.xml'), 'utf8'), /tests="1" failures="0"/);

    const bad = path.join(env.root, 'bad');
    await ciProject(bad, `@Entry\n@Component\nstruct Index {\n  @State count: number = 0;\n` +
      `  aboutToAppear() { this.count = this.count; }\n  build() { Column() { Text('bad') } }\n}\n`);
    const failed = await env.command(['ci', '--project', bad, '--format', 'json']);
    assert.equal(failed.code, 1, JSON.stringify(failed.value));
    assert.equal(failed.value.code, 'QUALITY_GATE');
    assert.equal(failed.value.data.gate, false);
    assert.equal(failed.value.data.gatePolicy, 'high');
    assert.ok(failed.value.data.high >= 1, JSON.stringify(failed.value));
    assert.match(await fs.readFile(path.join(bad, '.quallens/ci/quallens.junit.xml'), 'utf8'), /failures="1"/);
    const badSarif = JSON.parse(await fs.readFile(path.join(bad, '.quallens/ci/scan.sarif'), 'utf8'));
    assert.ok(badSarif.runs[0].results.some(item => item.locations[0].physicalLocation.region.startLine === 5));

    const blocked = await env.command(['ci', '--project', clean, '--output', '../outside', '--format', 'json']);
    assert.equal(blocked.code, 1);
    assert.equal(blocked.value.code, 'CLI_ARGUMENT');
    await assert.rejects(fs.stat(path.join(env.root, 'outside')));

    const projectless = await env.command(['ci', '--project', env.root, '--format', 'json']);
    assert.equal(projectless.code, 2, JSON.stringify(projectless.value));
    assert.equal(projectless.value.code, 'CI_PROJECT');
    await assert.rejects(fs.stat(path.join(env.root, '.quallens/ci')));
  } finally { await env.close(); }
});

test('explicit report output keeps stdout documents separate and does not overwrite files', async () => {
  const env = await environment();
  try {
    const root = path.join(env.root, 'project');
    await ciProject(root, "@Entry\n@Component\nstruct Index { build() { Column() { Text('ok') } } }");
    const args = ['scan', '--project', root, '--report-format', 'sarif', '--output', 'reports/scan.sarif'];
    const saved = await env.command(args);
    assert.equal(saved.code, 0, saved.stdout);
    const file = path.join(root, 'reports/scan.sarif');
    const doc = JSON.parse(await fs.readFile(file, 'utf8'));
    assert.equal(doc.version, '2.1.0');
    assert.equal(saved.value.data.runId, doc.runs[0].properties.runId);
    const again = await env.command(args);
    assert.equal(again.code, 1);
    assert.equal(again.value.code, 'REPORT_OUTPUT');
    const unsafe = await env.command(['scan', '--project', root, '--output', '../outside.json']);
    assert.equal(unsafe.value.code, 'REPORT_OUTPUT');
    const ci = env.launch(['ci', '--project', root, '--output', '-', '--report-format', 'junit']);
    ci.child.stdin.end();
    const xml = await ci.done;
    assert.equal(xml.code, 0, xml.stderr);
    assert.match(xml.stdout, /^<\?xml[\s\S]*<\/testsuite>\n$/);
    await assert.rejects(fs.stat(path.join(root, '.quallens/ci')));
  } finally { await env.close(); }
});

test('size report paths and scan archive switches use their command-specific argument types', () => {
  const size = parseArguments(['govern', 'size', '--archive', 'entry.hap', '--baseline=previous.json']);
  assert.equal(size.options.archive, 'entry.hap');
  assert.equal(size.options.baseline, 'previous.json');
  assert.equal(parseArguments(['scan', '--archive', '--baseline']).options.archive, true);
  assert.equal(parseArguments(['scan', '--archive', '--official']).options.official, true);
  assert.throws(() => parseArguments(['scan', '--archive=entry.hap']), /不接受值/);
  assert.throws(() => parseArguments(['govern', 'size', '--archive']), /缺少值/);
});

for (const [command, flag] of [
  ['test run', 'asan'],
  ['verify run', 'no-fresh-start'],
  ['appgallery check', 'include-development-modules']
]) {
  test(`${command} accepts --${flag} as a switch`, () => {
    const words = command.split(' ');
    assert.equal(parseArguments([...words, `--${flag}`, '--help']).options[flag], true);
    assert.equal(parseArguments([`--${flag}`, ...words, '--help']).options[flag], true);
    assert.throws(() => parseArguments([...words, `--${flag}=true`, '--help']), /不接受值/);
  });
}

test('scan archives only by request and report reads reject modified envelopes', async () => {
  const env = await environment();
  try {
    const root = path.join(env.root, 'project');
    await ciProject(root, "@Entry\n@Component\nstruct Index { build() { Column() { Text('one').width(10).width(10); Text('two').height(10).height(10) } } }");
    const run = await env.command(['scan', '--project', root]);
    assert.equal(run.code, 0);
    const folder = path.join(root, '.quallens/runs');
    await assert.rejects(fs.stat(folder));
    const saved = await env.command(['scan', '--archive', '--project', root]);
    assert.equal(saved.code, 0, saved.stdout);
    const id = saved.value.task;
    const list = await env.command(['report', 'list', '--project', root]);
    assert.equal(list.value.data.items[0].runId, id);
    const shown = await env.command(['report', 'show', id, '--project', root]);
    assert.equal(shown.code, 0, shown.stdout);
    assert.equal(shown.value.data.runId, id);
    const projection = report => report.findings.map(item => [item.id, item.file, item.range.start]);
    assert.equal(run.value.data.data.findings.filter(item => item.ruleId === 'ARKUI-DUPLICATE-ATTRIBUTE').length, 2);
    assert.deepEqual(projection(shown.value.data), projection(run.value.data.data));
    assert.deepEqual(projection(shown.value.data), projection(saved.value.data.data));
    assert.equal(shown.value.data.inputHash, saved.value.data.data.inputHash);
    const file = path.join(folder, `${id}.json`);
    const envelope = JSON.parse(await fs.readFile(file, 'utf8'));
    envelope.report.status = 'failed';
    await fs.writeFile(file, JSON.stringify(envelope));
    assert.equal((await env.command(['report', 'show', id, '--project', root])).value.code, 'REPORT_ARCHIVE_INVALID');
    const trend = await env.command(['report', 'trend', '--project', root]);
    assert.equal(trend.value.data.runs, 0, 'a damaged shared envelope must not enter trend statistics');
  } finally { await env.close(); }
});

async function trendArchive(root, runId, findings, time) {
  const directory = path.join(root, '.quallens/runs');
  await fs.mkdir(directory, { recursive: true });
  const report = { schemaVersion: '1.0', runId, taskType: 'scan', status: 'completed', findings,
    projectId: contentHash(root), producer: 'core@test', inputHash: contentHash(runId),
    scope: ['entry/src/main/ets/pages/Index.ets'], environment: { coreVersion: 'test', rulesVersion: 'test', targetApi: 26, product: 'default' },
    errors: [], missing: [], evidence: [] };
  const file = path.join(directory, `${runId}.json`);
  await fs.writeFile(file, JSON.stringify({ schemaVersion: '1.0', projectId: contentHash(root),
    contentHash: contentHash(JSON.stringify(report)), report }));
  await fs.utimes(file, time, time);
}

test('report compare reads shared archives and explains when a scan has no matching baseline', async () => {
  const env = await environment();
  try {
    const root = env.root;
    const run = (runId, second, product, findings = []) => ({
      schemaVersion: '1.1', runId, taskType: 'scan', producer: 'core@test', projectId: contentHash(root),
      scope: ['entry/Index.ets'], inputHash: 'a'.repeat(64), status: 'completed',
      startedAt: '2026-01-01T00:00:00Z', finishedAt: `2026-01-01T00:00:0${second}Z`,
      findings, evidence: [], errors: [], missing: [], data: { scanScope: 'project' },
      environment: { coreVersion: packageVersion, rulesVersion: '1.0.0', targetApi: 20,
        sdkDeclarationsHash: 'sdk', contextHash: 'config', product }
    });
    const finding = (id, ruleId) => ({ id, ruleId, file: 'entry/Index.ets',
      range: { start: 1, end: 2 }, severity: 'high', message: ruleId, evidence: [] });
    await archiveScan(root, run('previous', 1, 'default', [finding('old', 'R1'), finding('kept', 'R2')]));
    await archiveScan(root, run('current', 2, 'default', [finding('same', 'R2'), finding('new', 'R3')]));
    await archiveScan(root, run('other-product', 3, 'another'));
    const result = await env.command(['report', 'compare', 'current', '--project', root]);
    assert.equal(result.code, 0, JSON.stringify(result.value));
    assert.deepEqual(result.value.data, {
      runId: 'current', available: true, ids: ['new'], fresh: 1, open: 1, absent: 1, previous: 'previous'
    });
    const mismatch = await env.command(['report', 'compare', 'other-product', '--project', root]);
    assert.equal(mismatch.code, 2, JSON.stringify(mismatch.value));
    assert.equal(mismatch.value.data.available, false);
    assert.match(mismatch.value.data.reason, /范围.*规则.*SDK/);
  } finally { await env.close(); }
});

test('report trend aggregates archived runs read-only and never claims a real fix', async () => {
  const env = await environment();
  try {
    const project = path.join(env.root, 'trend');
    const finding = { ruleId: 'ARKUI-NESTING-DEPTH', severity: 'medium', file: 'entry/src/main/ets/pages/Index.ets',
      message: 'nesting', start: 0, end: 1 };
    await trendArchive(project, 'run-1', [finding], 1_700_000_001);
    await trendArchive(project, 'run-2', [], 1_700_000_002);
    await trendArchive(project, 'run-3', [finding], 1_700_000_003);
    const result = await env.command(['report', 'trend', '--project', project, '--format', 'json']);
    assert.equal(result.code, 0, JSON.stringify(result.value));
    const data = result.value.data;
    assert.equal(data.runs, 3);
    assert.equal(data.rules[0].ruleId, 'ARKUI-NESTING-DEPTH');
    assert.equal(data.rules[0].runs, 2);
    assert.equal(data.rules[0].hits, 2);
    assert.equal(data.fixes.fixed, 1);
    assert.equal(data.fixes.open, 1);
    assert.equal(data.fixes.recurred, 1);
    assert.equal(data.fixes.fixRate, 0.5);
    assert.equal(data.fixes.recurrenceRate, 1);
    assert.match(data.boundary, /不证明真实修复或复发/);
    assert.equal(data.latest.runId, 'run-3');
    const before = await fs.readFile(path.join(project, '.quallens/runs/run-1.json'), 'utf8');
    assert.equal(JSON.parse(before).report.runId, 'run-1');

    const empty = await env.command(['report', 'trend', '--project', env.root, '--format', 'json']);
    assert.equal(empty.code, 2, JSON.stringify(empty.value));
    assert.equal(empty.value.code, 'TREND_EMPTY');
    assert.ok(empty.value.missing.length >= 1);
  } finally { await env.close(); }
});

test('CLI rejects ambiguous input and keeps structured URLs and paths usable', async () => {
  const env = await environment();
  try {
    const typo = await env.command(['scanx', '--version', '--format', 'json']);
    assert.equal(typo.code, 1, JSON.stringify(typo.value));
    assert.match(typo.value.missing[0], /未知命令：scanx/);

    const missing = await env.command(['scan', '--project', path.join(env.root, 'missing-project'), '--format', 'json']);
    assert.equal(missing.code, 1, JSON.stringify(missing.value));
    assert.equal(missing.value.code, 'PROJECT_PATH');
    assert.match(missing.value.missing[0], /--project/);

    const localDocs = await env.command(['docs', 'catalog', '--source', 'deveco', '--offset', '2', '--format', 'json']);
    assert.equal(localDocs.code, 1, JSON.stringify(localDocs.value));
    assert.match(localDocs.value.missing[0], /不支持 --offset/);

    const level = await env.command(['logs', '--device', 'x', '--bundle', 'y', '--level', 'X', '--format', 'json']);
    assert.equal(level.code, 1, JSON.stringify(level.value));
    assert.match(level.value.missing[0], /--level/);

    const modules = await env.command(['init', '--kit-modules', ',', '--format', 'json']);
    assert.equal(modules.code, 1, JSON.stringify(modules.value));
    assert.match(modules.value.missing[0], /--kit-modules/);

    const target = path.join(env.root, 'scaffold');
    const scaffold = await env.command(['scaffold', 'preview', '--name', 'DemoApp', '--target', target, '--format', 'json']);
    assert.equal(scaffold.code, 0, JSON.stringify(scaffold.value));
    assert.equal(scaffold.value.data.data.target, target);
    assert.ok(scaffold.value.data.data.arguments.includes(target), scaffold.value.data.data.arguments.join(' '));

    const rules = await env.command(['appgallery', 'rules', '--limit', '1', '--format', 'json']);
    assert.equal(rules.code, 0, JSON.stringify(rules.value));
    assert.match(rules.stdout, /https:\/\//, 'structured source URLs must not be redacted');
  } finally { await env.close(); }
});

test('ephemeral tool threads do not exhaust the conversation thread budget', async () => {
  const env = await environment();
  try {
    const threads = path.join(env.root, '.quallens/agent/threads');
    await fs.mkdir(threads, { recursive: true });
    for (let index = 0; index < 120; index += 1)
      await fs.mkdir(path.join(threads, `external-fixture-${String(index).padStart(3, '0')}`));
    const result = await env.command(['docs', 'catalog', '--project', env.root, '--format', 'json']);
    assert.equal(result.code, 0, JSON.stringify(result.value));
    assert.equal(result.value.data.toolId, 'knowledge.catalog');
  } finally { await env.close(); }
});

test('threads list and prune keep sessions and only plan ephemeral cleanup', async () => {
  const env = await environment();
  try {
    const folder = path.join(env.root, '.quallens/agent/threads');
    await fs.mkdir(path.join(folder, 'external-old'), { recursive: true });
    await fs.mkdir(path.join(folder, 'ide-turn-old'), { recursive: true });
    await fs.mkdir(path.join(folder, 'cli-session'), { recursive: true });
    const old = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    await fs.utimes(path.join(folder, 'external-old'), old, old);
    await fs.utimes(path.join(folder, 'ide-turn-old'), old, old);
    const list = await env.command(['threads', 'list', '--project', env.root, '--format', 'json']);
    assert.equal(list.code, 0, JSON.stringify(list.value));
    assert.equal(list.value.data.sessions, 1);
    assert.equal(list.value.data.ephemeral, 2);
    const plan = await env.command(['threads', 'prune', '--project', env.root, '--older-than', '7', '--format', 'json']);
    assert.equal(plan.code, 2, JSON.stringify(plan.value));
    assert.equal(plan.value.code, 'REQUIRES_APPROVAL');
    assert.deepEqual(plan.value.data.remove, ['external-old', 'ide-turn-old']);
    assert.ok(await fs.stat(path.join(folder, 'external-old')), 'preview must not delete');
    assert.ok(await fs.stat(path.join(folder, 'cli-session')), 'sessions must be kept');
  } finally { await env.close(); }
});

test('CLI SourceMap supplements require matching build evidence and keep inputs intact', async () => {
  const env = await environment();
  try {
    const file = 'entry/src/main/ets/Index.ets';
    await fs.mkdir(path.join(env.root, path.dirname(file)), { recursive: true });
    for (const [relative, text] of [[file, 'export const value: number = 1;'],
      ['entry/oh-package.json5', '{}'], ['entry/src/main/module.json5', '{}']])
      await fs.writeFile(path.join(env.root, relative), text);
    const map = JSON.stringify({ version: 3, file: 'entry.js', sources: [file], names: [], mappings: 'AAAA' });
    const build = { bundleName: 'com.example.fixture', versionName: '1.0', versionCode: 1,
      module: 'entry', product: 'default', mode: 'debug', buildId: 'known-build' };
    const log = 'Process name: com.example.fixture\nError name: TypeError\nError message: Cannot read property title of undefined\n' +
      'Stacktrace:\n    at build (entry.js:1:1)\nApplication build ID: known-build';
    await fs.writeFile(path.join(env.root, 'entry.map'), map);
    const writeIdentity = text => fs.writeFile(path.join(env.root, 'identity.json'),
      JSON.stringify({ schema: 'quallens.symbols/1', fault: build, symbols: build,
        logHash: contentHash(text), mapHash: contentHash(map) }));
    const invoke = (text, ...flags) => env.command(['analyze', '--input', '-', '--format', 'json', ...flags], text);
    await writeIdentity(log);
    const good = await invoke(log, '--source-map', 'entry.map', '--symbol-identity', 'identity.json');
    assert.equal(good.value.data?.data?.evidenceSupplement?.status, 'accepted', good.value.code);
    assert.equal(good.value.data.data.evidenceSupplement.afterSite.file, file);
    assert.equal(good.value.data.data.ai.status, 'not-configured');
    assert.equal(good.value.spec.execution.modelPolicy, 'none');
    const zip = zipBuffer([{ name: 'manifest.json', data: Buffer.from(JSON.stringify({
      schemaVersion: 1, kitVersion: '0.2.7', id: 'fixture-map', session: '', bundle: build.bundleName,
      build: build.buildId, scope: 'device-faultlog', redaction: 'structured', missing: [],
      attachments: [{ name: 'faultlog.txt', bytes: Buffer.byteLength(log), sha256: contentHash(log) }]
    })) }, { name: 'faultlog.txt', data: Buffer.from(log) }]);
    await fs.writeFile(path.join(env.root, 'issue.zip'), zip);
    const archived = await env.command(['analyze', '--input', 'issue.zip', '--source-map', 'entry.map',
      '--symbol-identity', 'identity.json', '--format', 'json']);
    assert.equal(archived.value.data?.data?.evidenceSupplement?.afterSite?.file, file);
    assert.deepEqual(await fs.readFile(path.join(env.root, 'issue.zip')), zip);
    const noProof = await invoke(log, '--source-map', 'entry.map');
    assert.equal(noProof.value.data.data.evidenceSupplement.status, 'insufficient');
    const conflict = log.replace('known-build', 'other-build');
    await writeIdentity(conflict);
    const wrong = await invoke(conflict, '--source-map', 'entry.map', '--symbol-identity', 'identity.json');
    assert.equal(wrong.value.data.data.evidenceSupplement.status, 'rejected');
    assert.equal(wrong.value.data.data.location.triggerSite, undefined);
    for (const flags of [['--symbol-identity', 'identity.json'], ['--source-map', 'entry.map', '--kind', 'build'],
      ['--source-map', 'entry.map', '--freeze-sample', 'sample.log']])
      assert.equal((await invoke(log, ...flags)).value.code, 'CLI_ARGUMENT');
    assert.equal(await fs.readFile(path.join(env.root, 'entry.map'), 'utf8'), map);
  } finally { await env.close(); }
});

test('CLI binds device retest evidence without upgrading the fault verdict', async () => {
  const env = await environment();
  try {
    const file = 'entry/src/main/ets/Index.ets';
    await fs.mkdir(path.join(env.root, path.dirname(file)), { recursive: true });
    for (const [relative, text] of [[file, 'export const value: number = 1;'],
      ['entry/oh-package.json5', '{}'], ['entry/src/main/module.json5', '{}']])
      await fs.writeFile(path.join(env.root, relative), text);
    const log = 'Error name: TypeError\nError message: Cannot read property title of undefined\n' +
      `Stacktrace:\n    at build (${file}:1:1)\n`;
    const checks = await Promise.all(['original-trigger', 'normal', 'negative'].map(async role => {
      const text = `test fixture: ${role}`, file = `${role}.txt`;
      await fs.writeFile(path.join(env.root, file), text);
      return { role, outcome: 'pass', path: file, sha256: contentHash(text) };
    }));
    const receipt = { schema: 'quallens.device-retest/1', faultSha256: contentHash(log), modeId: 'JS-UNDEFINED-READ',
      candidateBuildId: 'sha256:' + 'a'.repeat(64), originalInputSha256: 'b'.repeat(64), replayInputSha256: 'b'.repeat(64),
      window: { start: '2026-11-30T10:00:00Z', end: '2026-11-30T10:00:20Z' }, newFaults: 0, checks };
    const apply = async (value, exit = 0) => {
      await fs.writeFile(path.join(env.root, 'receipt.json'), JSON.stringify(value));
      const result = await env.command(['analyze', '--input', '-', '--device-retest', 'receipt.json', '--format', 'json'], log);
      assert.equal(result.code, exit);
      return result.value.data.data;
    };
    const good = await apply(receipt);
    assert.equal(good.deviceRetest.status, 'attached');
    assert.equal(good.deviceRetest.outcome, 'reported-pass');
    assert.equal(good.location.changeSite, undefined);
    assert.equal(good.repairPlan.verificationStages.staticRescan, 'not-run');
    assert.match(good.html, /记录通过，未独立验证/);
    assert.match(good.html, /业务根因尚未复现确认/);
    assert.equal((await apply({ ...receipt, newFaults: 1 })).deviceRetest.outcome, 'reported-failure');
    assert.equal((await apply({ ...receipt, replayInputSha256: 'c'.repeat(64) }, 2)).deviceRetest.reason, 'identity-mismatch');
    assert.equal((await apply({ ...receipt, checks: checks.slice(0, 2) }, 2)).deviceRetest.reason, 'incomplete');
    await fs.appendFile(path.join(env.root, checks[0].path), ' tampered');
    assert.equal((await apply(receipt, 2)).deviceRetest.reason, 'identity-mismatch');
  } finally { await env.close(); }
});

test('CLI binds a static rescan receipt to the candidate file and current bytes', async () => {
  const env = await environment();
  try {
    const file = 'entry/src/main/ets/Index.ets';
    const before = 'export const value: number = 1;\nexport const other: number = 2;\n';
    const after = 'export const value: number = 1;\nexport const other: number = 3;\n';
    await fs.mkdir(path.join(env.root, path.dirname(file)), { recursive: true });
    for (const [relative, text] of [[file, after], ['entry/oh-package.json5', '{}'], ['entry/src/main/module.json5', '{}']])
      await fs.writeFile(path.join(env.root, relative), text);
    const log = 'Error name: TypeError\nError message: value is not callable\n' +
      `Stacktrace:\n    at build (${file}:1:1)\n`;
    const receipt = verifyFix({ file, ruleId: 'FIXTURE-RULE', findingId: 'f1',
      plan: { file, revision: 1, contentHash: contentHash(before), edits: [] },
      beforeText: before, afterText: after,
      beforeFindings: [{ id: 'f1', ruleId: 'FIXTURE-RULE', file, message: 'fixture' }],
      afterRun: { findings: [], contentHash: contentHash(after) } });
    const apply = async (value, exit = 0) => {
      await fs.writeFile(path.join(env.root, 'receipt.json'), JSON.stringify(value));
      const result = await env.command(['analyze', '--input', '-', '--static-rescan', 'receipt.json', '--format', 'json'], log);
      assert.equal(result.code, exit);
      return result.value.data.data;
    };
    const good = await apply(receipt);
    assert.equal(good.repairPlan.verificationStages.staticRescan, 'attached');
    assert.equal(good.staticRescan.ruleId, 'FIXTURE-RULE');
    assert.equal(good.staticRescan.outcome, 'reported-cleared');
    assert.match(good.html, /修复前 1 → 修复后 0/);
    assert.equal(good.repairPlan.verificationStages.deviceRetest, 'not-run');
    await fs.appendFile(path.join(env.root, file), '\n');
    assert.equal((await apply(receipt, 2)).staticRescan.reason, 'stale');
    assert.match((await apply(receipt, 2)).markdown, /回执未采用/);
  } finally { await env.close(); }
});

test('CLI mode flags stay command-scoped for build/sync and crash analyze', () => {
  assert.equal(parseArguments(['crash', 'analyze', '--path', 'a.log', '--mode', 'crash']).options.mode, 'crash');
  assert.equal(parseArguments(['crash', 'analyze', '--path', 'a.log', '--mode', 'stack']).options.mode, 'stack');
  assert.equal(parseArguments(['build', '--mode', 'release']).options.mode, 'release');
  assert.throws(() => parseArguments(['build', '--mode', 'crash']), /--mode 仅支持 debug\/release/);
  assert.throws(() => parseArguments(['crash', 'analyze', '--path', 'a.log', '--mode', 'debug']), /--mode/);
});

test('serve mcp exposes only read-only tools over stdio JSON-RPC', async () => {
  const env = await environment();
  try {
    const call = env.launch(['serve', 'mcp', '--project', env.root]);
    const frames = [
      { jsonrpc: '2.0', id: 1, method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'knowledge_search', arguments: { query: 'Permission' }, _meta: { progressToken: 'p1' } } },
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'device_capture', arguments: {} } },
      { jsonrpc: '2.0', id: 5, method: 'no/such/method' },
      { jsonrpc: '2.0', id: 6, method: 'resources/list' },
      { jsonrpc: '2.0', id: 7, method: 'resources/read', params: { uri: 'quallens://project/context' } },
      { jsonrpc: '2.0', id: 8, method: 'resources/read', params: { uri: 'quallens://missing' } },
      { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'knowledge_search', arguments: { query: 'Permission' } } }
    ];
    call.child.stdin.end(frames.map(frame => JSON.stringify(frame)).join('\n') + '\n');
    const result = await call.done;
    assert.equal(result.code, 0, result.stderr);
    const messages = result.stdout.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
    const byId = new Map(messages.filter(message => message.id !== undefined).map(message => [message.id, message]));
    assert.equal(byId.get(1).result.serverInfo.name, 'quallens');
    assert.equal(byId.get(1).result.protocolVersion, '2025-06-18');
    const tools = byId.get(2).result.tools;
    assert.ok(tools.some(tool => tool.name === 'knowledge_search'));
    assert.ok(!tools.some(tool => tool.name === 'device_capture'), 'write tools stay out of the MCP catalog');
    assert.ok(tools.every(tool => tool.inputSchema?.type === 'object'));
    assert.ok(tools.every(tool => tool.annotations?.readOnlyHint === true));
    assert.ok(tools.every(tool => !Object.hasOwn(tool, 'outputSchema')), '只返回文本的工具不声明结构化结果');
    assert.match(byId.get(3).result.content[0].text, /Permission error 201/);
    assert.equal(byId.get(4).error.code, -32602);
    assert.equal(byId.get(5).error.code, -32601);
    assert.equal(byId.get(1).result.capabilities.resources.listChanged, false);
    const resources = byId.get(6).result.resources;
    assert.ok(resources.some(item => item.uri === 'quallens://project/context'));
    assert.equal(byId.get(7).result.contents[0].mimeType, 'application/json');
    assert.match(byId.get(7).result.contents[0].text, /product|project|status/);
    assert.equal(byId.get(8).error.code, -32602);
    const cached = JSON.parse(byId.get(9).result.content[0].text);
    assert.equal(cached.cached, true, '重复只读查询应命中受控缓存');
    assert.ok(messages.some(message => message.method === 'notifications/progress' && message.params?.progressToken === 'p1'));
    // No CLI result frame may leak into the JSON-RPC stream.
    assert.ok(messages.every(message => message.jsonrpc === '2.0'));
  } finally { await env.close(); }
});

/** Complete ToolResult-shaped double for the slow controlled host calls. */
function mcpFakeResult(toolId) {
  return { callId: `fake-${toolId}`, toolId, status: 'completed', exitCode: 0, truncated: false,
    data: { ok: true }, evidence: [], artifacts: [], missing: [] };
}

/**
 * Drives the real production serveMcp in-process with PassThrough streams and a host whose
 * read-tool calls stay pending until the test resolves them. No project or child process needed.
 */
function startMcpTransport(toolIds = []) {
  const input = new PassThrough();
  const output = new PassThrough();
  const error = new PassThrough();
  error.resume();
  const ac = new AbortController();
  const messages = [];
  let lineBuffer = '';
  output.setEncoding('utf8');
  output.on('data', chunk => {
    lineBuffer += chunk;
    let index;
    while ((index = lineBuffer.indexOf('\n')) >= 0) {
      const line = lineBuffer.slice(0, index).trim();
      lineBuffer = lineBuffer.slice(index + 1);
      if (line) messages.push(JSON.parse(line));
    }
  });
  const calls = new Map();
  let stopping = false;
  const descriptor = id => ({ id, effect: 'read', description: id,
    inputSchema: { type: 'object' }, outputSchema: { type: 'object' } });
  const host = {
    root: os.tmpdir(),
    app: { catalog: async () => toolIds.map(descriptor) },
    call(toolId, args, signal) {
      if (signal.aborted) return Promise.reject(new Error('CANCELLED'));
      // Queued jobs released during shutdown drain settle immediately instead of leaking pending promises.
      if (stopping) return Promise.resolve(mcpFakeResult(toolId));
      const tag = typeof args?.tag === 'string' ? args.tag : `${toolId}#${calls.size}`;
      return new Promise((resolve, reject) => {
        calls.set(tag, { toolId, args, signal, resolve, reject });
        signal.addEventListener('abort', () => {
          const aborted = new Error('CANCELLED');
          aborted.name = 'AbortError';
          reject(aborted);
        }, { once: true });
      });
    }
  };
  const done = serveMcp(host, { input, output, error, signal: ac.signal });
  const api = { input, output, messages, calls, done, fatal: undefined, cancel: () => ac.abort() };
  // A broken transport must surface through stop(), not as an unhandled rejection that kills the case.
  done.catch(failure => { api.fatal = failure; });
  const send = frame => input.write(`${JSON.stringify(frame)}\n`);
  api.send = send;
  async function waitFor(predicate, label, timeoutMs = 3000) {
    const deadline = Date.now() + timeoutMs;
    let lastError;
    while (Date.now() < deadline) {
      try { if (predicate()) return; } catch (error) { lastError = error; }
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail(`MCP wait timed out (${label}): ${lastError?.message ?? ''}; ` +
      `messages=${JSON.stringify(messages)} calls=[${[...calls.keys()].join(',')}]`);
  }
  api.waitFor = waitFor;
  async function stop() {
    stopping = true;
    for (const entry of calls.values()) entry.resolve(mcpFakeResult(entry.toolId));
    input.end();
    ac.abort();
    let timer;
    try {
      await Promise.race([done.catch(() => {}),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('serveMcp did not settle')), 5000); })]);
    } finally {
      clearTimeout(timer);
      input.destroy(); output.destroy(); error.destroy();
    }
  }
  api.stop = stop;
  return api;
}

test('serve mcp rejects non-object JSON-RPC frames with -32600 and keeps serving', async () => {
  const server = startMcpTransport([]);
  try {
    server.send(null);
    server.send([1, 2, 3]);
    server.send({});
    server.send({ jsonrpc: '2.0', id: 'bad-method', method: 42 });
    server.send({ jsonrpc: '2.0', id: { nested: true }, method: 'ping' });
    server.send({ jsonrpc: '2.0', id: 'alive', method: 'ping' });
    await server.waitFor(() => server.messages.some(message => message.id === 'alive' && message.result && !message.error),
      'ping after invalid frames');
    const invalid = server.messages.filter(message => message.error?.code === -32600);
    assert.equal(invalid.length, 5, JSON.stringify(server.messages));
    assert.equal(invalid[0].id, null, 'JSON null frame cannot carry an id');
    assert.equal(invalid[1].id, null, 'array frame is not a request object');
    assert.equal(invalid[2].id, null, 'empty object has no identifiable id');
    assert.equal(invalid[3].id, 'bad-method', 'valid id is echoed when only method is invalid');
    assert.equal(invalid[4].id, null, 'non-scalar id is replaced with null');
    const alive = server.messages.find(message => message.id === 'alive');
    assert.deepEqual(alive.result, {});
    assert.ok(server.messages.every(message => message.jsonrpc === '2.0'));
    assert.equal(server.fatal, undefined);
  } finally { await server.stop(); }
});

test('serve mcp answers ping while a read tool call is still running', async () => {
  const server = startMcpTransport(['slow.tool']);
  try {
    server.send({ jsonrpc: '2.0', id: 10, method: 'tools/call',
      params: { name: 'slow_tool', arguments: { tag: 'blocker' } } });
    await server.waitFor(() => server.calls.has('blocker'), 'slow tool starts');
    server.send({ jsonrpc: '2.0', id: 11, method: 'ping' });
    await server.waitFor(() => server.messages.some(message => message.id === 11 && message.result),
      'ping answered while tool is in flight');
    assert.equal(server.messages.some(message => message.id === 10), false,
      'tool response must wait for the slow host call');
    server.calls.get('blocker').resolve(mcpFakeResult('slow.tool'));
    await server.waitFor(() => server.messages.some(message => message.id === 10 && message.result?.content),
      'tool result after host resolves');
    const reply = server.messages.find(message => message.id === 10);
    assert.equal(reply.error, undefined);
    assert.equal(reply.result.isError, undefined);
    assert.match(reply.result.content[0].text, /"status": "completed"/);
  } finally { await server.stop(); }
});

test('serve mcp cancels the running tools/call matching requestId without cancelling others', async () => {
  const server = startMcpTransport(['slow.tool']);
  try {
    server.send({ jsonrpc: '2.0', id: 'a', method: 'tools/call',
      params: { name: 'slow_tool', arguments: { tag: 'a' } } });
    await server.waitFor(() => server.calls.has('a'), 'target call starts');
    // Pipeline a second in-flight request before cancelling a.
    server.send({ jsonrpc: '2.0', id: 'b', method: 'tools/call',
      params: { name: 'slow_tool', arguments: { tag: 'b' } } });
    server.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'a' } });
    await server.waitFor(() => server.messages.some(message => message.id === 'a' && message.error?.code === -32800),
      'cancelled request gets -32800');
    assert.equal(server.calls.get('a').signal.aborted, true, 'matching host call receives abort');
    await server.waitFor(() => server.calls.has('b'), 'other request starts');
    assert.equal(server.calls.get('b').signal.aborted, false, 'other in-flight request is untouched');
    assert.equal(server.messages.some(message => message.id === 'b'), false);
    // Cancellation for an unknown/finished requestId is a notification no-op, never an error frame.
    server.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'missing' } });
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(server.messages.some(message => message.id === 'missing'), false);
    server.calls.get('b').resolve(mcpFakeResult('slow.tool'));
    await server.waitFor(() => server.messages.some(message => message.id === 'b' && message.result?.content),
      'untouched call still completes');
    const reply = server.messages.find(message => message.id === 'b');
    assert.equal(reply.error, undefined);
    assert.equal(reply.result.isError, undefined);
    assert.match(reply.result.content[0].text, /"status": "completed"/);
  } finally { await server.stop(); }
});

test('serve mcp cancels a queued tools/call by requestId before the host call starts', async () => {
  const server = startMcpTransport(['slow.tool']);
  try {
    // Saturate the bounded execution slots; surplus calls wait in the bounded scheduler queue.
    for (let index = 0; index < 8; index++) {
      const tag = `block-${index}`;
      server.send({ jsonrpc: '2.0', id: `block-${index}`, method: 'tools/call',
        params: { name: 'slow_tool', arguments: { tag } } });
    }
    await server.waitFor(() => server.calls.size >= 1, 'blockers begin');
    await new Promise(resolve => setTimeout(resolve, 100));
    server.send({ jsonrpc: '2.0', id: 'queued', method: 'tools/call',
      params: { name: 'slow_tool', arguments: { tag: 'queued' } } });
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(server.calls.has('queued'), false, 'surplus request is queued, not dispatched unbounded');
    server.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'queued' } });
    await server.waitFor(() => server.messages.some(message => message.id === 'queued' && message.error?.code === -32800),
      'queued cancellation replies -32800');
    assert.equal(server.calls.has('queued'), false, 'cancelled queued call never reaches the host');
  } finally { await server.stop(); }
});

test('serve mcp rejects duplicate active request IDs without replacing the original call', async () => {
  const server = startMcpTransport(['slow.tool']);
  try {
    server.send({ jsonrpc: '2.0', id: 'duplicate', method: 'tools/call', params: { name: 'slow_tool', arguments: { tag: 'original' } } });
    await server.waitFor(() => server.calls.has('original'), 'original call starts');
    server.send({ jsonrpc: '2.0', id: 'duplicate', method: 'tools/call', params: { name: 'slow_tool', arguments: { tag: 'replacement' } } });
    await server.waitFor(() => server.messages.some(message => message.id === 'duplicate' && message.error?.code === -32600), 'duplicate is rejected');
    server.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'duplicate' } });
    await server.waitFor(() => server.messages.some(message => message.id === 'duplicate' && message.error?.code === -32800), 'original remains cancellable');
    assert.equal(server.calls.get('original').signal.aborted, true);
    assert.equal(server.calls.has('replacement'), false);
  } finally { await server.stop(); }
});

test('serve mcp bounds resource and tool requests together while control messages remain responsive', async () => {
  const server = startMcpTransport(['slow.tool']);
  try {
    server.send({ jsonrpc: '2.0', id: 'blocker', method: 'tools/call', params: { name: 'slow_tool', arguments: { tag: 'blocker' } } });
    await server.waitFor(() => server.calls.has('blocker'), 'host slot is occupied');
    for (let index = 0; index < 64; index++) server.send({ jsonrpc: '2.0', id: `resource-${index}`, method: 'resources/read',
      params: { uri: 'quallens://project/context' } });
    server.send({ jsonrpc: '2.0', id: 'overflow', method: 'tools/call', params: { name: 'slow_tool', arguments: { tag: 'overflow' } } });
    server.send({ jsonrpc: '2.0', id: 'ping', method: 'ping' });
    await server.waitFor(() => server.messages.some(message => message.id === 'resource-63' && message.error?.code === -32603), 'resource requests share the bound');
    await server.waitFor(() => server.messages.some(message => message.id === 'overflow' && message.error?.code === -32603), 'overflow tool is rejected');
    await server.waitFor(() => server.messages.some(message => message.id === 'ping' && message.result), 'ping bypasses the queue');
    assert.equal(server.calls.has('overflow'), false);
    assert.equal(server.calls.size, 1);
  } finally { await server.stop(); }
});

for (const shutdown of [false, true]) {
  test(`serve mcp ${shutdown ? 'shutdown' : 'service abort'} releases queued work and ends idle input`, async () => {
    const server = startMcpTransport(['slow.tool']);
    try {
      let terminal;
      server.done.then(result => { terminal = result; });
      server.send({ jsonrpc: '2.0', id: 'running', method: 'tools/call', params: { name: 'slow_tool', arguments: { tag: 'running' } } });
      await server.waitFor(() => server.calls.has('running'), 'running tool starts');
      server.send({ jsonrpc: '2.0', id: 'queued', method: 'resources/read', params: { uri: 'quallens://project/context' } });
      if (shutdown) server.send({ jsonrpc: '2.0', id: 'shutdown', method: 'shutdown' });
      else server.cancel();
      await server.waitFor(() => terminal !== undefined, 'service settles without stdin EOF');
      assert.equal(server.calls.get('running').signal.aborted, true);
      assert.equal(server.calls.size, 1, 'queued resource never reaches the host');
      assert.equal(server.input.destroyed, true);
      assert.equal(terminal.status, shutdown ? 'completed' : 'cancelled');
      assert.equal(server.fatal, undefined);
    } finally { await server.stop(); }
  });
}

test('new device commands validate arguments before asking for approval', async () => {
  const env = await environment();
  try {
    const invalid = [
      ['device', 'network', 'bogus'],
      ['device', 'network', 'start'],
      ['device', 'location', 'set', '--lat', '91', '--lng', '0'],
      ['device', 'location', 'set'],
      ['emulator', 'create', 'phone'],
      ['test', 'service', 'run', '--service', 'bad service', '--bundle', 'com.example.app'],
      ['test', 'service', 'run', '--service', 'MemLeakTest', '--bundle', 'nope'],
      ['test', 'service', 'bogus']
    ];
    for (const args of invalid) {
      const result = await env.command([...args, '--format', 'json']);
      assert.equal(result.code, 1, `${args.join(' ')} should be a CLI argument error`);
      assert.equal(result.value.code, 'CLI_ARGUMENT', args.join(' '));
    }
    // Listing weak-network scenarios is read-only: no TTY approval may be demanded.
    const list = await env.command(['device', 'network', 'list', '--format', 'json']);
    assert.notEqual(list.value.code, 'REQUIRES_APPROVAL');
    const approved = await env.command(['device', 'network', 'start', '--id', '3', '--format', 'json']);
    assert.equal(approved.value.code, 'REQUIRES_APPROVAL');
    const testRun = await env.command(['test', 'service', 'run', '--service', 'MemLeakTest',
      '--bundle', 'com.example.app', '--format', 'json']);
    assert.equal(testRun.value.code, 'REQUIRES_APPROVAL');
  } finally { await env.close(); }
});

test('verify run text output keeps the negative verdict and its evidence', async () => {
  const { renderText } = await import('../../cli/src/render.ts');
  const text = renderText('verify run', {
    schemaVersion: '1.0', status: 'failed', code: 'VERIFY_FAILED', missing: [], data: {
      conclusion: 'failed', reason: '末帧截图中未出现「云同步已开启」', taskId: 'task-1',
      device: { name: 'Phone', serial: '127.0.0.1:5555', kind: 'device' },
      preconditions: ['模拟定位 39.9,116.4 已启用'],
      screenshots: [{ file: 'a.jpeg', bytes: 10 }], log: { file: 'device.log', bytes: 2048 },
      artifactsRoot: '.quallens/verify/1'
    }
  }, packageVersion);
  assert.match(text, /功能验证 · 未通过/);
  assert.match(text, /原因：末帧截图中未出现/);
  assert.match(text, /环境前置：模拟定位/);
  assert.match(text, /截图：1 张/);
  assert.doesNotMatch(text, /命令失败/);
});



test('local scan handoff binds replay scope and original issues without exporting machine or witness data', async () => {
  const { exportReport } = await import('../../cli/src/export-report.ts');
  const { baselineKey } = await import('../../core/src/baseline.ts');
  const runId = 'e2451eba-c13b-43f3-982a-f631fc45bc50';
  const file = 'entry/src/main/ets/检查 页面.ets';
  const finding = { id: 'old', ruleId: 'ARKUI-EXAMPLE', severity: 'medium', file, line: 12, column: 7,
    range: { start: 24, end: 30 }, message: '合成样例', evidence: ['LOCAL_WITNESS_ONLY'] };
  const run = { schemaVersion: '1.1', taskType: 'scan', runId, status: 'incomplete', scope: [file],
    environment: { coreVersion: '0.8.7', rulesVersion: '0.12.0', targetApi: 26, product: 'phone',
      sdkPath: '/Users/private-person/sdk', serial: 'DEVICE_PRIVATE' }, inputHash: 'a'.repeat(64),
    data: { scanScope: 'current-file', qualityDimensions: [{ id: 'dependencies', status: 'missing', checkedFiles: [] },
      { id: 'nesting', status: 'checked', checkedFiles: [file] }] },
    missing: ['SDK: /Users/private-person/sdk', 'LOCAL_WITNESS_ONLY'], errors: [], findings: [finding] };
  const render = async (source, format = 'md') => {
    const envelope = { data: source, status: source.status, code: 'INCOMPLETE', missing: source.missing };
    const result = await exportReport(envelope, '-', format);
    assert.equal(result.result, envelope, 'a draft never changes the scan verdict');
    return result.document;
  };
  const draft = async source => {
    const parts = (await render(source)).split('\n## 本地整改草稿\n');
    assert.equal(parts.length, 2, 'explicit Markdown export must include one separately copyable draft');
    return parts[1];
  };
  const input = JSON.stringify(run);
  const text = await draft(run);
  for (const term of ['这次查了什么', '未查什么', '下一步', '如何验证', '负责人', '新 runId', runId,
    '0.8.7', '0.12.0', 'API 26', 'dependencies', 'ARKUI-EXAMPLE', file + ':12:7', baselineKey(finding),
    '人工', '真机', '未复验', 'nesting', stableHash([file])]) assert.ok(text.includes(term), term);
  const fileCommand = "quallens scan --file '" + file + "' --product 'phone' --archive";
  assert.ok(text.includes(fileCommand), 'rerun exactly the selected file, even with spaces');
  assert.doesNotMatch(text, /LOCAL_WITNESS_ONLY|private-person|DEVICE_PRIVATE/);
  assert.equal(JSON.stringify(run), input);
  assert.deepEqual(JSON.parse(await render(run, 'json')), run, 'existing machine report is unchanged');
  const fixed = await draft({ ...run, runId: 'b1ae96a7-dcb7-4fa4-8585-378e42ce10f6',
    findings: [{ ...finding, line: 42, id: 'moved' }] });
  assert.ok(fixed.includes(baselineKey(finding)), 'issue reference survives movement between receipts');

  const project = { ...run, scope: [file, 'entry/Index.ets'], data: { scanScope: 'project',
    officialSources: { 'lint+arkts': { sources: ['lint', 'arkts'] }, codescanner: { sources: ['codescanner'] } },
    baseline: { file: '.quallens/baseline.json' } } };
  const projectDraft = await draft(project);
  assert.ok(projectDraft.includes("quallens scan --product 'phone' --official --codescanner --baseline-file '.quallens/baseline.json' --archive"));
  const fingerprint = stableHash([...project.scope].sort());
  assert.ok(projectDraft.includes(fingerprint));
  assert.ok((await draft({ ...project, scope: [...project.scope].reverse() })).includes(fingerprint));
  assert.ok(!(await draft({ ...project, scope: [file, 'entry/Other.ets'] })).includes(fingerprint));
  for (const blocked of [
    { ...run, scope: ['/Users/private-person/secret.ets'], findings: [{ ...finding, file: 'C:\\Users\\private-person\\a.ets' }] },
    { ...run, scope: ['../private-person/a.ets'] }, { ...run, scope: [file, 'also.ets'] },
    { ...run, data: {} }, { ...run, environment: { ...run.environment, sourceMode: 'arkui-body' } },
    { ...project, data: { ...project.data, officialSources: { compat: { sources: ['compat'] } } } },
    { ...project, data: { ...project.data, batches: [{}] } },
    { ...project, environment: { ...run.environment, product: 'phone; LOCAL_WITNESS_ONLY' } }
  ]) {
    const safe = await draft(blocked);
    assert.doesNotMatch(safe, /quallens scan\b|private-person|LOCAL_WITNESS_ONLY/);
    assert.match(safe, /待补/);
  }
});
test('local scan handoff replays the recorded file and product from a real scan in the existing kit', async () => {
  const { exportReport } = await import('../../cli/src/export-report.ts');
  const { executeTask } = await import('../../core/src/index.ts');
  const projectRoot = path.resolve('packages/QualLensDebugKit');
  const scanFile = async (file, product) => {
    const text = await fs.readFile(path.join(projectRoot, file), 'utf8'), hash = contentHash(text);
    return executeTask('scan', { projectRoot, product, scanScope: 'current-file', files: [
      { file, text, revision: hash, contentHash: hash }
    ] });
  };
  const before = await scanFile('entry/src/main/ets/components/LabExamples.ets', 'default');
  const source = { status: before.status, data: before, missing: before.missing, code: 'OK' };
  const { document } = await exportReport(source, '-', 'markdown');
  const cmd = document.match(/^quallens scan .+$/m)?.[0];
  assert.ok(cmd, 'provide the replay command for this real input');
  const args = parseArguments(cmd.slice('quallens '.length).match(/'[^']*'|[^ ]+/g).map(word => word.replace(/^'|'$/g, '')));
  assert.equal(args.name, 'scan');
  assert.equal(args.options.archive, true);
  const after = await scanFile(args.options.file, args.options.product);
  assert.notEqual(after.runId, before.runId);
  assert.equal(after.inputHash, before.inputHash);
  assert.deepEqual(after.scope, before.scope);
  assert.equal(after.environment.product, before.environment.product);
  assert.deepEqual(after.findings.map(f => [f.ruleId, f.file, f.line, f.column]),
    before.findings.map(f => [f.ruleId, f.file, f.line, f.column]));
});
test('scan reports share conclusion, source positions and gaps across text, markdown, html and json', async () => {
  const { reportDocument } = await import('../../cli/src/export-report.ts');
  const { renderText } = await import('../../cli/src/render.ts');
  const longPath = 'entry/src/main/ets/features/very/long/nested/module/path/components/VeryLongComponentNameForResponsiveReport.ets';
  const findings = Array.from({ length: 23 }, (_, index) => ({
    id: `finding-${index}`, ruleId: index === 0 ? 'ARKUI-LONG-RULE-ID' : 'ARKUI-EXAMPLE', category: 'performance',
    severity: index === 0 ? 'high' : 'medium', confidence: 1, file: longPath, range: { start: 0, end: 1 },
    line: 12 + index, column: 3, message: `问题 ${index} <script>alert(1)</script>`, suggestion: '按建议修改',
    applicableVersions: 'API 20+', evidence: ['evidence'], fixCapability: 'manual', status: 'open'
  }));
  const run = { schemaVersion: '1.1', runId: 'run-1', taskType: 'scan', producer: 'core@test', projectId: 'p',
    inputHash: 'hash123', scope: [longPath], environment: { coreVersion: 'x', rulesVersion: '0.12.0', targetApi: 26 },
    status: 'incomplete', startedAt: '2026-12-18T00:00:00.000Z', finishedAt: '2026-12-18T00:00:01.000Z',
    findings, evidence: [], missing: ['运行时图片尺寸尚未提供'], errors: [], data: {} };
  const summary = reportSummary(run);
  assert.match(summary.conclusion, /结果不完整/);
  assert.ok(summary.conclusion.includes(longPath), '统一结论保留完整首要路径');
  const markdown = reportDocument(run, 'markdown');
  const html = reportDocument(run, 'html');
  const json = JSON.parse(reportDocument(run, 'json'));
  const text = renderText('scan', { schemaVersion: '1.0', status: 'incomplete', code: 'INCOMPLETE', data: run,
    findings, missing: run.missing, summary: summary.conclusion }, 'test');
  for (const output of [markdown, html, text]) {
    assert.ok(output.includes(longPath), '长路径不得静默截断');
    assert.ok(output.includes('运行时图片尺寸尚未提供'), '缺口不得静默丢失');
    assert.ok(output.includes('12:3'), '首要源码位置应在各格式可见');
  }
  assert.ok(markdown.includes(`结论：${summary.conclusion}`));
  assert.ok(markdown.includes('### 23.') && html.includes('问题 22'), 'Markdown/HTML 保留全部发现');
  assert.equal(json.findings.length, 23);
  assert.ok(html.startsWith('<!doctype html>') && html.includes('name="viewport"'));
  assert.ok(html.includes('@media (max-width:420px)') && html.includes('@media (max-width:300px)'));
  assert.ok(html.includes('overflow-x:auto') && html.includes('overflow-wrap:anywhere'));
  assert.ok(!html.includes('<script>alert(1)</script>') && html.includes('&lt;script&gt;alert(1)'));
  assert.ok(text.includes(`结论：${summary.conclusion}`));
  assert.match(text, /其余 3 项见 --format json/);
  assert.equal(markdownReport(run), markdown);
  assert.equal(htmlReport(run), html);
  assert.equal(parseArguments(['scan', '--output', 'report.html', '--report-format', 'html']).options['report-format'], 'html');
  assert.equal(parseArguments(['scan', '--output', 'report.md', '--report-format', 'markdown']).options['report-format'], 'markdown');
});
assert.equal(new Set(caseNames).size, caseNames.length, 'Duplicate CLI validation case');
if (listCases) console.log(JSON.stringify(caseNames));
if (caseAt >= 0) assert.ok(onlyCase && caseNames.includes(onlyCase), 'Unknown CLI validation case');
