import fs from 'node:fs/promises';
import { CORE_VERSION, type ToolDescriptor } from '@quallens/contracts';
import { isTestPath, qualityExcludeMatch, qualityExcludeSummary, readQualityExclude, type QualityExcludeMatch } from '@quallens/core';
import { codeScannerIdentity, diagnosticsToFindings, runCodeScanner, type ProcessRunner,
  type ToolchainResolver, type ToolchainSnapshot } from '@quallens/toolchain';
import type { RegisteredTool } from './toolchain.js';

export async function prepareCodeScannerTool(root: string, runner: ProcessRunner, snapshot: ToolchainSnapshot,
  revision: number, verify: () => Promise<void>): Promise<RegisteredTool> {
  const descriptor: ToolDescriptor = {
    id: 'quality.devecoScanner', version: CORE_VERSION,
    description: '运行 DevEco CodeScanner 资源泄漏扫描（ArkTS/C++），返回可定位的 Finding；只读源码，不修改工程',
    inputSchema: { type: 'object', additionalProperties: false, properties: {
      mode: { enum: ['arkts', 'cpp', 'both'] }
    } }, outputSchema: {}, effect: 'read',
    requiredCapabilities: ['quality.devecoScanner'],
    timeoutMs: 300000, outputLimit: 1024 * 1024, resourceLocks: ['toolchain']
  };
  return { descriptor, binding: { projectRoot: await fs.realpath(root), targets: [await fs.realpath(root)],
    executableHash: snapshot.identity, configRevision: revision, verify },
  handler: async (args, runSignal) => {
    await verify();
    const mode = args.mode === 'arkts' || args.mode === 'cpp' ? args.mode : 'both';
    const scanner = await runCodeScanner(runner, snapshot, root, runSignal, mode);
    const exclusion = await readQualityExclude(root);
    const configuredMatches: QualityExcludeMatch[] = [];
    let testRemoved = 0;
    const diagnostics = scanner.diagnostics.filter(item => {
      if (isTestPath(item.file)) { testRemoved += 1; return false; }
      const match = qualityExcludeMatch(item.file, exclusion.config);
      if (match) { configuredMatches.push(match); return false; }
      return true;
    });
    const excluded = qualityExcludeSummary(configuredMatches, testRemoved);
    const findings = await diagnosticsToFindings(root, diagnostics, scanner.discovery.version ?? 'unknown', 'DevEco CodeScanner');
    const status = scanner.result.status === 'cancelled' ? 'cancelled' :
      scanner.result.status !== 'completed' ? 'failed' :
        scanner.result.truncated || scanner.missing.length || exclusion.gap ? 'incomplete' : 'completed';
    return { data: { diagnostics, findings, excluded, excludedTestFindings: excluded.test,
      discovery: scanner.discovery, identity: codeScannerIdentity(scanner.discovery), sarif: scanner.sarif,
      exitCode: scanner.result.exitCode, truncated: scanner.result.truncated,
      toolchainIdentity: snapshot.identity },
      status, exitCode: scanner.result.exitCode, truncated: scanner.result.truncated,
      missing: [...scanner.missing, ...(exclusion.gap ? [exclusion.gap] : [])] };
  } };
}
