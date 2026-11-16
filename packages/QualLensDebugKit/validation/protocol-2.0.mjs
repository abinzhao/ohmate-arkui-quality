import { validationEvidence } from '../../../scripts/validation-evidence.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';

const root = process.cwd(), project = path.resolve(root, 'packages/QualLensDebugKit');
const bridgeFile = path.resolve(root, 'build/node/bridge.mjs');
const evidenceRoot = await validationEvidence(root, 'protocol');
const evidence = path.join(evidenceRoot, 'host-ui');
const hash = async file => createHash('sha256').update(await fs.readFile(file)).digest('hex');

test('Bridge 2.1 rejects a 2.0 client with a protocol error and no result', async () => {
  await fs.mkdir(evidence, { recursive: true });
  const child = spawn(process.execPath, [bridgeFile], { cwd: project, stdio: ['pipe', 'pipe', 'pipe'] });
  let buffer = '', stderr = '';
  const lines = [];
  child.stdout.on('data', chunk => {
    buffer += String(chunk);
    const parts = buffer.split('\n'); buffer = parts.pop() ?? '';
    for (const part of parts) if (part.trim()) lines.push(JSON.parse(part));
  });
  child.stderr.on('data', chunk => { stderr += String(chunk); });
  try {
    const deadline = Date.now() + 15000;
    while (!lines.some(line => line.messageType === 'hello')) {
      assert.ok(Date.now() < deadline, `bridge hello timeout: ${stderr}`);
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    const hello = lines.find(line => line.messageType === 'hello');
    assert.equal(hello.schemaVersion, '2.1');
    child.stdin.write(JSON.stringify({ schemaVersion: '2.0', requestId: 'old-client', messageType: 'request',
      taskType: 'scan', payload: { projectRoot: project } }) + '\n');
    while (!lines.some(line => line.messageType === 'error' &&
      ['PROTOCOL_INVALID', 'VERSION'].includes(line.error?.code))) {
      assert.ok(Date.now() < deadline, `bridge rejection timeout: ${stderr}`);
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    const error = lines.find(line => line.messageType === 'error' &&
      ['PROTOCOL_INVALID', 'VERSION'].includes(line.error?.code));
    assert.ok(!lines.some(line => line.requestId === 'old-client' && line.messageType === 'result'));
    await fs.writeFile(path.join(evidence, 'protocol-2.0.json'), JSON.stringify({
      schemaVersion: 'quallens.protocol-evidence/1', generatedAt: new Date().toISOString(),
      bridge: { path: path.relative(root, bridgeFile), sha256: await hash(bridgeFile) },
      hello: { schemaVersion: hello.schemaVersion, coreVersion: hello.payload?.coreVersion },
      rejected: { schemaVersion: '2.0', code: error.error?.code, message: error.error?.message },
      limitations: ['transport-level rejection only; does not prove every old client UI state']
    }, null, 2) + '\n');
    const acceptanceFile = path.join(evidenceRoot, 'host-acceptance.json');
    const acceptance = JSON.parse(await fs.readFile(acceptanceFile, 'utf8'));
    const item = acceptance.items.find(value => value.id === 'protocol-2.1-rejects-old');
    if (item) { item.status = 'verified'; item.evidence = ['host-ui/protocol-2.0.json'];
      item.reason = 'real build/node/bridge.mjs subprocess rejected schemaVersion 2.0';
      item.verification = 'current-package-rerun'; item.verifiedAt = new Date().toISOString(); }
    acceptance.lastRun = { ...(acceptance.lastRun ?? {}), at: new Date().toISOString(), protocol: 'passed' };
    await fs.writeFile(acceptanceFile, JSON.stringify(acceptance, null, 2) + '\n');
  } finally {
    child.kill('SIGTERM');
  }
});
