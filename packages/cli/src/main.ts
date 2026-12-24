#!/usr/bin/env node
import { isMainThread, workerData } from 'node:worker_threads';
import { modelVault, runAnalysisWorker } from '@quallens/agent-runtime';
import { runCli } from './index.js';

// 版本检查必须早于 CLI 主体，并保留明确错误，不落入通用启动失败。
if (Number(process.versions.node.split('.')[0]) < 22) {
  process.stderr.write('NODE_VERSION: 需要 Node 22+，当前 ' + process.version + '\n');
  process.exit(1);
}
if (!isMainThread) await runAnalysisWorker(workerData);
else {
  const controller = new AbortController(), cancel = () => controller.abort(Error('CANCELLED'));
  process.on('SIGINT', cancel); process.on('SIGTERM', cancel);
  process.stdout.on('error', cancel); process.stderr.on('error', cancel);
  try {
    process.exitCode = await runCli(process.argv.slice(2), {
      input: process.stdin, output: process.stdout, error: process.stderr, signal: controller.signal
    });
  } catch {
    process.exitCode = controller.signal.aborted ? 130 : 1;
    if (!controller.signal.aborted) process.stderr.write('CLI_OUTPUT_OR_STARTUP_FAILED\n');
  } finally {
    modelVault.lock();
    process.off('SIGINT', cancel); process.off('SIGTERM', cancel);
    process.stdout.off('error', cancel); process.stderr.off('error', cancel);
  }
}
