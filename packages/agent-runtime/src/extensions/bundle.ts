import path from 'node:path';
import { stableHash, type PluginManifest } from '@ohmate/contracts';
import { SkillLibrary, skillPath } from '../skills/library.js';

export interface ExtensionBundle { schemaVersion: 1; manifest: PluginManifest; files: Record<string, string> }
export interface ExtensionTarget { host: string; root: string; directory: string; prefix: string }
export function exact(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key)))
    throw Error('EXTENSION_SCHEMA');
  return value as Record<string, unknown>;
}
export function extensionId(value: string): string {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9-]{1,63}$/.test(value)) throw Error('EXTENSION_ID');
  return value;
}
export function relativePath(value: string): string[] {
  try {
    const parts = skillPath(value);
    if (parts.some(part => part.startsWith('.ohmate') || /^(?:node_modules|\.git|\.\.|\.env)$/i.test(part)))
      throw Error();
    return parts;
  } catch { throw Error('EXTENSION_PATH'); }
}
export function validateTarget(raw: ExtensionTarget): ExtensionTarget {
  exact(raw, ['host', 'root', 'directory', 'prefix']);
  extensionId(raw.host);
  if (typeof raw.root !== 'string' || !path.isAbsolute(raw.root) || raw.root.length > 4096 || /[\0\r\n]/.test(raw.root))
    throw Error('EXTENSION_ROOT');
  relativePath(raw.directory);
  if (raw.prefix !== '') relativePath(raw.prefix);
  return structuredClone(raw);
}
/** Declarative data only: no install hooks or code is loaded into the product process. */
export async function validateBundle(raw: ExtensionBundle): Promise<ExtensionBundle> {
  exact(raw, ['schemaVersion', 'manifest', 'files']);
  const m = raw.manifest;
  exact(m, ['schemaVersion', 'id', 'version', 'name', 'source', 'license', 'skills', 'mcpServers', 'tools']);
  if (raw.schemaVersion !== 1 || m.schemaVersion !== 1 || !/^\d+\.\d+\.\d+$/.test(m.version) ||
    [m.name, m.source, m.license].some(text => typeof text !== 'string' || !text || text.length > 500) ||
    !Array.isArray(m.skills) || m.skills.length > 32 || !Array.isArray(m.mcpServers) || m.mcpServers.length > 16 ||
    !Array.isArray(m.tools) || m.tools.length > 64 || m.tools.some(id => !/^[A-Za-z0-9_.:-]{1,128}$/.test(id)))
    throw Error('EXTENSION_MANIFEST');
  extensionId(m.id);
  if (!raw.files || typeof raw.files !== 'object' || Array.isArray(raw.files) || Object.keys(raw.files).length > 256 ||
    Buffer.byteLength(JSON.stringify(raw)) > 4 * 1024 * 1024) throw Error('EXTENSION_SIZE');
  for (const [file, text] of Object.entries(raw.files)) {
    relativePath(file);
    if (typeof text !== 'string' || text.includes('\0') || Buffer.byteLength(text) > 32768 ||
      !/\.(md|json|txt|toml)$/.test(file)) throw Error('EXTENSION_FILE');
  }
  const servers = new Set<string>();
  for (const server of m.mcpServers) {
    exact(server, ['id', 'command', 'args', 'enabled', 'executableHash', 'toolPermissions']);
    if (!/^[a-z][a-z0-9_-]{1,47}$/.test(server.id) || /ohmate|deveco/i.test(server.id) || servers.has(server.id) ||
      server.enabled !== false || !path.isAbsolute(server.command) || /[\0\r\n]/.test(server.command) ||
      !/^[a-f0-9]{64}$/.test(server.executableHash) || !Array.isArray(server.args) || server.args.length > 32 ||
      server.args.some(arg => typeof arg !== 'string' || arg.length > 4096 || /[\0\r\n]/.test(arg)))
      throw Error('EXTENSION_MCP');
    servers.add(server.id);
    if (!server.toolPermissions || typeof server.toolPermissions !== 'object' || Array.isArray(server.toolPermissions) ||
      Object.keys(server.toolPermissions).length > 64 || Object.entries(server.toolPermissions).some(([id, effect]) =>
        !/^[A-Za-z0-9_-]{1,48}$/.test(id) || !['read', 'build', 'capture', 'install', 'ide-edit'].includes(effect)))
      throw Error('EXTENSION_MCP_PERMISSIONS');
  }
  const library = new SkillLibrary();
  library.add({ scope: 'project', enabled: true, descriptors: m.skills, read: async file => {
    if (!Object.hasOwn(raw.files, file)) throw Error('EXTENSION_FILE_MISSING');
    return raw.files[file];
  } });
  for (const entry of library.catalog()) {
    await library.read(entry.key);
    for (const reference of entry.references) await library.read(entry.key, reference.path);
  }
  return structuredClone(raw);
}
export const targetKey = (target: ExtensionTarget): string => stableHash([target.root, target.directory]);
export function targetFiles(bundle: ExtensionBundle, target: ExtensionTarget): Record<string, string> {
  const prefix = target.prefix ? target.prefix + '/' : '';
  const entries = Object.entries(bundle.files).filter(([file]) => file.startsWith(prefix))
    .map(([file, text]) => [file.slice(prefix.length), text]);
  if (!entries.length) throw Error('EXTENSION_TARGET_EMPTY');
  return { ...Object.fromEntries(entries), '.ohmate-extension.json': JSON.stringify({
    schemaVersion: 1, extensionId: bundle.manifest.id, bundleHash: stableHash(bundle), targetKey: targetKey(target)
  }) };
}
