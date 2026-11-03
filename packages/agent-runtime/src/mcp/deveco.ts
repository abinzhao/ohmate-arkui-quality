import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ProcessRunner, ToolchainResolver } from '@ohmate/toolchain';
import { stableHash } from '@ohmate/contracts';
import { ConfigStore } from '../storage/config.js';
import { sourcePath, SourceReader } from '../tools/source.js';
import type { McpRegistration, McpClient } from './client.js';

/** 1.3.5 has no language flags on serve mcp; CPP_ENABLED is verified in its installed implementation. */
export async function prepareDevEcoMcp(root: string, signal: AbortSignal): Promise<McpRegistration> {
  const config = await new ConfigStore(root).read(), runner = new ProcessRunner();
  const resolver = new ToolchainResolver(runner, { node: config.tools.nodePath || undefined, cli: config.tools.cliPath || undefined });
  try {
    const snapshot = await resolver.discover(signal), { cli, node } = snapshot.tools;
    if (!cli || !node || cli.version !== '1.3.5' || !(await resolver.capability(snapshot, 'serve.mcp', signal)).available)
      throw Error('MCP_DEVECO_VERSION_UNVERIFIED');
    await resolver.verify(snapshot);
    const script = /\.(?:m?js|cjs)$/.test(cli.realPath);
    return { projectRoot: await fs.realpath(root), configRevision: config.revision,
      config: { id: 'deveco', command: script ? node.realPath : cli.realPath,
        args: [...(script ? [cli.realPath] : []), 'serve', 'mcp'], enabled: true,
        executableHash: script ? node.hash : cli.hash,
        // Only ArkTS queries are granted. Restart is not a read operation; C++ inputs stay disabled.
        toolPermissions: { check: 'read', hover: 'read', definition: 'read', declaration: 'read', references: 'read',
          implementation: 'read', workspaceSymbol: 'read', documentSymbol: 'read', callHierarchy: 'read' } },
      files: [...new Map([cli, ...cli.files, ...node.files, ...snapshot.metadata]
        .map(file => [file.realPath, { path: file.path, realPath: file.realPath, hash: file.hash }])).values()],
      environment: { ...resolver.environment(snapshot), DEVECO_CLI_CPP_ENABLED: 'false' },
      verify: async () => {
        if ((await new ConfigStore(root).read()).revision !== config.revision) throw Error('CONFIG_CHANGED');
        await resolver.verify(snapshot);
      },
      validateArguments: (tool, args) => validateDevEcoArguments(root, tool, args) };
  } finally { await runner.close(); }
}
export async function validateDevEcoArguments(root: string, tool: string, args: Record<string, unknown>) {
  root = await fs.realpath(root);
  const allowed = tool === 'workspaceSymbol' ? ['query'] : tool === 'check' ? ['files'] :
    tool === 'documentSymbol' ? ['file'] : ['file', 'line', 'character', ...(tool === 'callHierarchy' ? ['direction'] : [])];
  if (Object.keys(args).some(key => !allowed.includes(key))) throw Error('MCP_ARGUMENT_UNVERIFIED');
  for (const key of ['line', 'character']) if (args[key] !== undefined && (!Number.isInteger(args[key]) || Number(args[key]) < 0))
    throw Error('MCP_ARGUMENT_UNVERIFIED');
  if (args.query !== undefined && (typeof args.query !== 'string' || args.query.length > 200)) throw Error('MCP_ARGUMENT_UNVERIFIED');
  const reader = new SourceReader(root, []);
  const values = args.file !== undefined ? [args.file] : args.files ?? [];
  if (!Array.isArray(values) || values.length > 32) throw Error('MCP_PATH');
  for (const value of values) {
    if (typeof value !== 'string') throw Error('MCP_PATH');
    let candidate = value;
    if (candidate.startsWith('file:')) candidate = fileURLToPath(candidate);
    else if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(candidate)) throw Error('MCP_PATH');
    if (!candidate.endsWith('.ets')) throw Error('MCP_LANGUAGE_UNVERIFIED');
    const relative = path.isAbsolute(candidate) ? path.relative(root, candidate) : candidate;
    await reader.read(sourcePath(relative));
  }
  return { identity: stableHash([tool, args, [...reader.hashes]]), verify: async () => {
    if ((await reader.verify()).length) throw Error('MCP_SOURCE_CHANGED');
  } };
}
/** Keep the initialization action/resource lease alive until the upstream dependency/LSP pipeline settles. */
export async function waitDevEcoReady(client: McpClient, outer: AbortSignal): Promise<void> {
  const signal = AbortSignal.any([outer, AbortSignal.timeout(120000)]);
  try {
    for (let attempt = 0; attempt < 12; attempt++) {
      signal.throwIfAborted();
      const result = await client.callReadonly('workspaceSymbol', { query: '__ohmate_readiness_probe__' }, client.snapshot().identity, signal);
      if (result.status === 'completed') return;
      const text = JSON.stringify(result.data);
      // This is a verified 1.3.5 initialization state, not a general retry of failed MCP calls.
      if (!/ArkTS init|LSP is initializing|dependency parse|Pipeline:/.test(text) || /failed|exception/i.test(text))
        throw Error('MCP_INITIALIZATION_FAILED');
      const delay = Math.min(15000, Math.max(500, Number(/Retry in (\d+)s/.exec(text)?.[1] ?? 1) * 1000));
      await new Promise<void>((resolve, reject) => {
        const abort = () => { clearTimeout(timer); reject(signal.reason); };
        const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, delay);
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
      });
    }
    throw Error('MCP_INITIALIZATION_TIMEOUT');
  } catch (error) { await client.close(); throw error; }
}
