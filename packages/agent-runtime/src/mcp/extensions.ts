import os from 'node:os';
import path from 'node:path';
import { fileIdentity } from '@ohmate/toolchain';
import { ConfigStore } from '../storage/config.js';
import { ExtensionStore } from '../extensions/store.js';
import type { McpRegistration } from './client.js';

/** Registrations are installed manifests enabled by the host, never arbitrary model-supplied commands. */
export async function prepareExtensionMcp(root: string, id: string, signal: AbortSignal): Promise<McpRegistration> {
  const config = await new ConfigStore(root).read();
  const matches: { store: ExtensionStore; extension: string; selected: string; hash: string }[] = [];
  for (const selected of config.enabledExtensions) {
    const user = selected.startsWith('user:'), extension = user ? selected.slice(5) : selected;
    const store = new ExtensionStore(user ? os.homedir() : root), state = await store.list();
    const installed = Object.hasOwn(state.extensions, extension) ? state.extensions[extension] : undefined;
    if (!installed) continue;
    const bundle = await store.bundle(installed.hash);
    if (bundle.manifest.mcpServers.some(server => server.id === id))
      matches.push({ store, extension, selected, hash: installed.hash });
  }
  signal.throwIfAborted();
  if (matches.length !== 1) throw Error(matches.length ? 'MCP_SOURCE_AMBIGUOUS' : 'MCP_ADAPTER_UNAVAILABLE');
  const source = matches[0], bundle = await source.store.bundle(source.hash);
  const server = bundle.manifest.mcpServers.find(server => server.id === id)!;
  const executable = await fileIdentity(server.command), base = path.basename(executable.realPath).toLowerCase();
  // Package managers can install on startup, and shell/eval trampolines defeat the fixed-command boundary.
  if (/^(?:ba|z|da|c|tc|fi)?sh$|^(?:cmd|powershell|pwsh|npm|npx|pnpm|yarn|bunx|uvx|uv|python\d*|ruby|perl)$/.test(base) ||
    server.args.some(arg => /^(?:-e|-c|--eval|--print|--require|--import|--loader|--experimental-loader)(?:=|$)/.test(arg)))
    throw Error('MCP_EXECUTABLE_UNVERIFIED');
  if (executable.hash !== server.executableHash) throw Error('MCP_IDENTITY');
  const files = [executable];
  if (/^node(?:js)?$/.test(base)) {
    const script = server.args[0];
    if (!script || !path.isAbsolute(script) || !/\.(?:mjs|cjs|js)$/.test(script) ||
      /(?:secret|credential|password|token|\.env)/i.test(script)) throw Error('MCP_SCRIPT_UNVERIFIED');
    files.push(await fileIdentity(script));
  }
  return { projectRoot: root, configRevision: config.revision, sourceIdentity: source.hash,
    config: { ...server, enabled: true }, files, verify: async () => {
      const current = await new ConfigStore(root).read();
      const state = await source.store.list();
      if (current.revision !== config.revision || !current.enabledExtensions.includes(source.selected) ||
        !current.enabledMcpServers.includes(id) || state.extensions[source.extension]?.hash !== source.hash)
        throw Error('MCP_EXTENSION_CHANGED');
      await source.store.bundle(source.hash);
    } };
}
