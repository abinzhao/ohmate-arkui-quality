import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import * as runtime from '../../agent-runtime/src/index.ts';
import { contentHash, stableHash } from '../../contracts/src/index.ts';
import { KnowledgeIndex, auditDataset, truthHash } from '../../core/src/index.ts';

const knowledge = new KnowledgeIndex({ schemaVersion: '1.0', sources: [] });
const signal = () => new AbortController().signal;
async function fixture(action) {
  assert.equal(typeof runtime.EvolutionService, 'function', 'shared candidate lifecycle is required');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-evolution-'));
  const app = new runtime.ProjectRuntime(root);
  try {
    await fs.writeFile(path.join(root, 'source.ts'), 'export const limit = 1;');
    let calls = 0;
    const report = await app.run({ threadId: 'origin', turnId: 'first', generation: 1, inputHash: contentHash('input') },
      { projectRoot: root, prompt: '读取限制约定' }, { knowledge, model: { async complete(messages) {
        return calls++ === 0 ? { type: 'tool', text: '读取', tool: 'source.read', arguments: { path: 'source.ts' }, citations: [] } :
          { type: 'final', text: '检查限制前先读取来源源码。', tool: '', arguments: {},
            citations: [/工具观察 ([^\s]+) /.exec(messages.at(-1).content)[1]] };
      } } });
    assert.equal(report.status, 'completed');
    const service = new runtime.EvolutionService(root, () => Promise.resolve(knowledge));
    await action({ root, app, report, service });
  } finally { await app.close(); await fs.rm(root, { recursive: true, force: true }); }
}
const extract = (service, extra = {}) => service.preview({ action: 'extract', threadId: 'origin', turnId: 'first',
  kind: 'memory', name: '限制读取', trigger: '检查源码限制时', ...extra });
async function apply(service, plan, approve = true) {
  const policy = new runtime.ApprovalPolicy();
  const registry = new runtime.ToolRegistry({ policy, locks: new runtime.ResourceLocks(await fs.realpath(service.root)) });
  try {
    await service.register(registry, plan);
    const waiting = (await registry.execute('candidate-op', 'evolution.apply', {}, signal())).result;
    assert.equal(waiting.status, 'requiresApproval');
    if (!approve) return waiting;
    policy.respond(waiting.data.id, 'approve');
    const result = (await registry.execute('candidate-approved', 'evolution.apply', {}, signal())).result;
    assert.equal(result.status, 'completed', JSON.stringify(result));
    return result.data;
  } finally { policy.close(); }
}
async function enable(service) { await apply(service, await service.preview({ action: 'enable' })); }

test('approved candidates are selected by the current question instead of injected into unrelated chat', async () =>
  fixture(async ({ root, service, app }) => {
    await enable(service);
    const saved = await apply(service, await extract(service)), id = saved.candidates[0].id;
    await apply(service, await service.preview({ action: 'replay', id }));
    await apply(service, await service.preview({ action: 'activate', id }));
    let seen;
    const model = { async complete(messages) {
      seen = JSON.stringify(messages);
      return { type: 'final', text: '回答。', tool: '', arguments: {}, citations: [] };
    } };
    const run = prompt => app.run({ threadId: 'matching', turnId: contentHash(prompt), generation: 1, inputHash: contentHash(prompt) },
      { projectRoot: root, prompt }, { knowledge, model });
    const unrelated = await run('网络请求超时如何处理');
    assert.ok(!seen.includes('检查限制前先读取来源源码'));
    assert.equal(unrelated.data.memory.evolution.matches[0].selected, false);
    const related = await run('源码限制检查有什么约定');
    assert.ok(seen.includes('检查限制前先读取来源源码'));
    assert.equal(related.data.memory.evolution.matches[0].selected, true);
    assert.ok(related.data.memory.evolution.matches[0].terms.length > 0);
    assert.ok(Buffer.byteLength(seen) < 64 * 1024);
  }));

test('candidate extraction is source-bound, preview-only, deduplicated and rejected suggestions stay suppressed', async () =>
  fixture(async ({ root, service, report }) => {
    await assert.rejects(extract(service), /EVOLUTION_DISABLED/);
    await enable(service);
    const before = await service.catalog(), plan = await extract(service);
    assert.equal(plan.candidate.text, report.data.answer);
    assert.equal(plan.candidate.source.reportHash.length, 64);
    assert.deepEqual(await service.catalog(), before);
    await apply(service, plan, false);
    assert.deepEqual(await service.catalog(), before);
    const saved = await apply(service, plan);
    assert.equal(saved.candidates.length, 1);
    await apply(service, await extract(service));
    assert.equal((await service.catalog()).candidates.length, 1);
    const id = saved.candidates[0].id;
    await apply(service, await service.preview({ action: 'reject', id }));
    assert.equal((await extract(service)).suppressed, true);
    await apply(service, await extract(service));
    assert.equal((await service.catalog()).candidates[0].status, 'rejected');
    assert.equal((await new runtime.ProjectMemory(root).resolve()).userContext.memory, undefined);
  }));

test('real deterministic replay gates activation, keeps provenance, and withdrawal restores base memory', async () =>
  fixture(async ({ root, service }) => {
    const config = await new runtime.ConfigStore(root).update(0, { ...runtime.defaultConfig(),
      memory: { text: '原有手写约定', enabled: true } });
    await enable(service);
    const saved = await apply(service, await extract(service)), id = saved.candidates[0].id;
    await assert.rejects(service.preview({ action: 'activate', id }), /REPLAY_REQUIRED/);
    const replay = await apply(service, await service.preview({ action: 'replay', id }));
    const receipt = replay.candidates[0].replay;
    assert.equal(receipt.status, 'passed');
    assert.equal(receipt.knowledgeHash, knowledge.identity);
    assert.equal(receipt.results[0].tool, 'source.read');
    assert.equal(receipt.results[0].matched, true);
    const plan = await service.preview({ action: 'activate', id });
    assert.equal(plan.diff.after.text, '检查限制前先读取来源源码。');
    assert.deepEqual(plan.diff.after.requiredTools, ['source.read']);
    await apply(service, plan);
    const memory = await new runtime.ProjectMemory(root).resolve();
    assert.match(memory.userContext.memory, /原有手写约定/);
    assert.match(memory.userContext.memory, /检查限制前先读取来源源码/);
    assert.equal(memory.evolution.candidates[0].sourceRunId.length > 0, true);
    assert.deepEqual(await new runtime.ConfigStore(root).read(), config);
    await apply(service, await service.preview({ action: 'withdraw', id }));
    assert.equal((await new runtime.ProjectMemory(root).resolve()).userContext.memory, '原有手写约定');
    assert.ok((await runtime.readDevelopmentExposure(root)).hashes.includes(contentHash('export const limit = 1;')));
  }));

test('development inputs are recorded before candidate extraction and persist even if only previewed', async () =>
  fixture(async ({ root, report, service }) => {
    const exposure = await runtime.readDevelopmentExposure(root);
    assert.ok(exposure.hashes.includes(report.inputHash));
    assert.ok(exposure.hashes.includes(contentHash('export const limit = 1;')));
    await enable(service);
    await extract(service);
    assert.ok((await runtime.readDevelopmentExposure(root)).hashes.includes(report.inputHash));
  }));

test('changed source artifacts stop injection; corrupt candidate state is isolated from ordinary context', async () =>
  fixture(async ({ root, service }) => {
    await new runtime.ConfigStore(root).update(0, { ...runtime.defaultConfig(), memory: { text: '基础约定', enabled: true } });
    await enable(service);
    const saved = await apply(service, await extract(service)), candidate = saved.candidates[0];
    await apply(service, await service.preview({ action: 'replay', id: candidate.id }));
    await apply(service, await service.preview({ action: 'activate', id: candidate.id }));
    const file = path.join(root, candidate.source.report.path), bytes = await fs.readFile(file);
    await fs.writeFile(file, 'changed');
    assert.equal((await new runtime.ProjectMemory(root).resolve()).userContext.memory, '基础约定');
    assert.equal((await service.catalog()).candidates[0].effective, 'needs-review');
    await fs.writeFile(file, bytes);
    await fs.writeFile(path.join(root, '.quallens/agent/evolution/state.json'), 'corrupt');
    assert.equal((await new runtime.ProjectMemory(root).resolve()).userContext.memory, '基础约定');
    await assert.rejects(service.catalog());
  }));

test('source edits invalidate replay and approvals; forged plans and unknown dependencies are rejected', async () =>
  fixture(async ({ root, service }) => {
    await enable(service);
    await assert.rejects(extract(service, { text: 'token=synthetic-private' }), /CONTEXT_PRIVATE/);
    await assert.rejects(extract(service, { requiredTools: ['toolchain.build'] }), /EVOLUTION_ARGUMENT/);
    await assert.rejects(extract(service, { turnId: 'absent' }), /EVOLUTION_SOURCE/);
    const plan = await extract(service);
    await assert.rejects(service.register(new runtime.ToolRegistry(), { ...plan, revision: 99 }), /EVOLUTION_STALE/);
    const saved = await apply(service, plan), id = saved.candidates[0].id;
    await apply(service, await service.preview({ action: 'replay', id }));
    const activation = await service.preview({ action: 'activate', id });
    await fs.writeFile(path.join(root, 'source.ts'), 'export const limit = 2;');
    await assert.rejects(service.register(new runtime.ToolRegistry(), activation), /EVOLUTION_STALE/);
    const replay = await apply(service, await service.preview({ action: 'replay', id }));
    assert.equal(replay.candidates[0].replay.status, 'failed');
    await assert.rejects(service.preview({ action: 'activate', id }), /REPLAY_REQUIRED/);
  }));

test('approved memory candidates load only while enabled and unmodified; disabling evolution leaves base context intact', async () =>
  fixture(async ({ root, service }) => {
    await new runtime.ConfigStore(root).update(0, { ...runtime.defaultConfig(), memory: { text: '基础记忆', enabled: true } });
    await enable(service);
    const saved = await apply(service, await extract(service)), id = saved.candidates[0].id;
    await apply(service, await service.preview({ action: 'replay', id }));
    await apply(service, await service.preview({ action: 'activate', id }));
    assert.match((await new runtime.ProjectMemory(root).resolve()).userContext.memory, /用户确认的候选/);
    await apply(service, await service.preview({ action: 'disable' }));
    assert.equal((await new runtime.ProjectMemory(root).resolve()).userContext.memory, '基础记忆');
    assert.equal((await service.catalog()).candidates.length, 1);
  }));

test('version replacement preserves withdrawn versions and an approved rollback creates a new activation version', async () =>
  fixture(async ({ root, service }) => {
    await enable(service);
    const saved = await apply(service, await extract(service)), first = saved.candidates[0].id;
    await apply(service, await service.preview({ action: 'replay', id: first }));
    await apply(service, await service.preview({ action: 'activate', id: first }));
    const changed = await extract(service, { text: '读取限制后核对调用点。' });
    assert.equal(changed.diff.before.id, first);
    const second = changed.candidate.id;
    await apply(service, changed);
    await apply(service, await service.preview({ action: 'replay', id: second }));
    await apply(service, await service.preview({ action: 'activate', id: second }));
    assert.match((await new runtime.ProjectMemory(root).resolve()).userContext.memory, /读取限制后核对调用点/);
    let catalog = await service.catalog();
    assert.equal(catalog.candidates.find(c => c.id === first).status, 'withdrawn');
    assert.equal(catalog.candidates.find(c => c.id === second).version, 2);
    await apply(service, await service.preview({ action: 'activate', id: first }));
    catalog = await service.catalog();
    assert.equal(catalog.candidates.find(c => c.id === first).version, 3);
    assert.equal(catalog.candidates.find(c => c.id === second).status, 'withdrawn');
  }));

test('changed knowledge identity requires a fresh replay and cancellation cannot publish an approved candidate', async () =>
  fixture(async ({ root, service }) => {
    await enable(service);
    const saved = await apply(service, await extract(service)), id = saved.candidates[0].id;
    await apply(service, await service.preview({ action: 'replay', id }));
    const other = new KnowledgeIndex({ schemaVersion: '1.0', sources: [
      { paths: ['changed.md'], kind: 'reference', text: 'changed', hash: contentHash('changed') }
    ] });
    await assert.rejects(new runtime.EvolutionService(root, async () => other).preview({ action: 'activate', id }), /EVOLUTION_STALE/);
    const plan = await service.preview({ action: 'activate', id }), policy = new runtime.ApprovalPolicy();
    const registry = new runtime.ToolRegistry({ policy, locks: new runtime.ResourceLocks(await fs.realpath(root)) });
    try {
      await service.register(registry, plan);
      const waiting = (await registry.execute('pending', 'evolution.apply', {}, signal())).result;
      policy.respond(waiting.data.id, 'approve');
      await assert.rejects(registry.execute('cancelled', 'evolution.apply', {}, AbortSignal.abort()));
      assert.equal((await service.catalog()).candidates[0].status, 'pending');
    } finally { policy.close(); }
  }));

test('persisted development exposure prevents independent scoring after rejection or withdrawal', async () =>
  fixture(async ({ root, service }) => {
    await enable(service);
    const saved = await apply(service, await extract(service)), id = saved.candidates[0].id;
    await apply(service, await service.preview({ action: 'reject', id }));
    const exposure = await runtime.readDevelopmentExposure(root);
    const item = { id: 'held-out', task: 'scan', input: 'source.ts', inputHash: contentHash('export const limit = 1;'),
      expectedFindings: [], provenance: { url: 'https://example.org/independent', sourceHash: contentHash('different source'),
        acquiredAt: '2020-01-01', independent: true, contamination: [], reviewerId: 'reviewer',
        reviewedAt: '2020-01-02', truthHash: '' } };
    item.provenance.truthHash = truthHash(item);
    const cases = [item], audit = auditDataset({ schemaVersion: '1.0', id: 'frozen', frozenAt: '2020-01-03',
      cases, denominatorHash: stableHash(cases) }, { evaluatedAt: '2020-01-04', knowledgeHashes: [], knowledgeUrls: [],
      developmentHashes: exposure.hashes, authorIds: ['author'] });
    assert.equal(audit.eligible, false);
    assert.ok(audit.cases[0].missing.includes('KNOWLEDGE_OR_DEVELOPMENT_OVERLAP'));
    const contextual = structuredClone(item);
    contextual.inputHash = contentHash('different input');
    contextual.contextHash = item.inputHash;
    contextual.provenance.truthHash = truthHash(contextual);
    const contextAudit = auditDataset({ schemaVersion: '1.0', id: 'context', frozenAt: '2020-01-03',
      cases: [contextual], denominatorHash: stableHash([contextual]) }, { evaluatedAt: '2020-01-04',
      knowledgeHashes: [], knowledgeUrls: [], developmentHashes: exposure.hashes, authorIds: ['author'] });
    assert.equal(contextAudit.eligible, false, 'exposed source context must also disqualify an independent case');
    const dataset = { schemaVersion: '1.0', id: 'frozen', frozenAt: '2020-01-03', cases,
      denominatorHash: stableHash(cases), authorIds: ['author'] };
    await fs.writeFile(path.join(root, 'dataset.json'), JSON.stringify(dataset));
    await fs.writeFile(path.join(root, 'knowledge.gz'), gzipSync(JSON.stringify({ schemaVersion: '1.0', sources: [] })));
    const evaluated = spawnSync(process.execPath, ['packages/QualLensDebugKit/validation/run.mjs', 'evaluate.mjs',
      path.join(root, 'dataset.json'), '-', path.join(root, 'knowledge.gz'), root], { encoding: 'utf8', timeout: 30000 });
    assert.equal(evaluated.status, 2, evaluated.stdout + evaluated.stderr);
    const result = JSON.parse(evaluated.stdout);
    assert.equal(result.audit.eligible, false);
    assert.equal(result.exposure.hash, exposure.hash);
  }));
