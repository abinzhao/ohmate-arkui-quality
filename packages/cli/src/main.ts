#!/usr/bin/env node
import { isMainThread, workerData } from 'node:worker_threads';
import { runAnalysisWorker } from '@ohmate/agent-runtime';
import { runCli } from './index.js';

if (!isMainThread) await runAnalysisWorker(workerData);
else {
  const controller = new AbortController(), cancel = () => controller.abort(Error('CANCELLED'));
  process.on('SIGINT', cancel); process.on('SIGTERM', cancel);
  process.stdout.on('error', cancel); process.stderr.on('error', cancel);
  try {
    if (Number(process.versions.node.split('.')[0]) < 22) throw Error('NODE_VERSION: 需要Node22+');
    process.exitCode = await runCli(process.argv.slice(2), {
      input: process.stdin, output: process.stdout, error: process.stderr, signal: controller.signal
    });
  } catch {
    process.exitCode = controller.signal.aborted ? 130 : 1;
    if (!controller.signal.aborted) process.stderr.write('CLI_OUTPUT_OR_STARTUP_FAILED\n');
  } finally {
    process.off('SIGINT', cancel); process.off('SIGTERM', cancel);
    process.stdout.off('error', cancel); process.stderr.off('error', cancel);
  }
}
