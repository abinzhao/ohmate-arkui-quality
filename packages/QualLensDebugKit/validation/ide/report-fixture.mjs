// 由隔离宿主的真实 CoreBridgeClient 启动；只生成合成报告，不读取工程文件。
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline';

const send = value => process.stdout.write(JSON.stringify({ schemaVersion: '2.1', ...value }) + '\n');
const hash = text => createHash('sha256').update(text).digest('hex');
send({ requestId: 'hello', messageType: 'hello', payload: {
  coreVersion: process.argv[2] || '0.7.1', node: process.version, maxMessageBytes: 8 * 1024 * 1024, schemaHash: hash('2.1')
} });
const findings = Array.from({ length: 2000 }, (_, i) => ({
  id: `perf03-${i}`, category: 'performance', severity: i % 2 === 0 ? 'high' : 'medium',
  ruleId: 'PERF03-FIXTURE', applicableVersions: ['26'], file: 'entry/src/main/ets/pages/Index.ets',
  range: { start: 0, end: 1 }, message: `检查项 ${i + 1} · Benchmark fixture finding`,
  suggestion: '核对本次输入快照', evidence: `sample:${i}`
}));
const evidence = findings.map(({ id }) => ({ id, source: 'synthetic', text: '可复验的合成证据'.repeat(55) }));
const held = new Map();
for await (const line of createInterface({ input: process.stdin })) {
  const { requestId, identity, taskType, messageType, payload } = JSON.parse(line);
  if (messageType === 'cancel' && held.has(requestId)) {
    // 先注入迟到的完整结果，再发取消确认；后续探针验证连接未因迟到帧而损坏。
    send(held.get(requestId));
    held.delete(requestId);
    send({requestId, messageType: 'cancelled'});
    continue;
  }
  if (messageType !== 'request') continue;
  const startedAt = '2026-12-16T00:00:00Z';
  const result = { schemaVersion: '1.0', runId: payload?.rel01Round ? requestId : 'perf03-host-report',
    taskType, producer: { version: '0.7.1' },
    projectId: 'perf03-fixture', inputHash: identity.inputHash, status: 'completed', startedAt, finishedAt: startedAt,
    scope: [], findings, evidence, missing: [], errors: [], environment: {}, data: { projectionPadding: '' } };
  const budget = 5 * 1024 * 1024 - Buffer.byteLength(JSON.stringify(result));
  result.data.projectionPadding = 'x'.repeat(budget);
  send({ requestId, identity, messageType: 'event', sequence: 1, status: 'running', phase: 'context', payload: { progress: 0.5 } });
  send({ requestId, identity, messageType: 'event', sequence: 2, status: 'completed', phase: 'idle', payload: {} });
  const response = { requestId, identity, taskType, messageType: 'result', result };
  if (payload?.rel01Cancel) held.set(requestId, response);
  else send(response);
}
