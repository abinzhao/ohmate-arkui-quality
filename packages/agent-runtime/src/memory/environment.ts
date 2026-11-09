import fs from 'node:fs/promises';
import path from 'node:path';
import { contentHash, stableHash, CORE_VERSION, type TextSnapshot } from '@quallens/contracts';
import { discoverParser, projectContext } from '@quallens/core';
import type { ProjectAgentConfig } from '../storage/config.js';
import { composeRulesText } from '../storage/config.js';
import { managedDirectory, readBounded } from '../storage/files.js';
import { sourcePath } from '../tools/source.js';
import type { MemoryEnvironment } from './metadata.js';

/** No process launch or model access. SDK identity follows the parser metadata used by deterministic analysis. */
export async function memoryEnvironment(root: string, config: ProjectAgentConfig,
  files: string[] = [], snapshots: TextSnapshot[] = [], strict = false): Promise<MemoryEnvironment> {
  root = await fs.realpath(root);
  const context = await projectContext(root);
  let parser: string | null = null;
  if (context.status !== 'not-project') {
    try { const found = discoverParser(); parser = `${found.version}/${found.sdkVersion}`; }
    catch { parser = 'unavailable'; }
  }
  const sourceHashes: Record<string, string> = {};
  if (files.length > 64 || new Set(files).size !== files.length) throw Error('CONTEXT_SOURCE_LIMIT');
  for (const file of files) {
    try {
      const parts = sourcePath(file).split('/'), name = parts.pop()!;
      const folder = await managedDirectory(root, parts);
      const bytes = await readBounded(path.join(folder, name), 512 * 1024);
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      sourceHashes[file] = snapshots.find(s => s.file === file)?.contentHash ?? contentHash(text);
    } catch (error) { if (strict) throw error; }
  }
  return { scope: contentHash(root), sdkHash: stableHash({ parser, products: context.products, status: context.status }),
    rulesHash: stableHash({ text: composeRulesText(config.rules), core: CORE_VERSION,
      policy: context.configuration, policyHash: context.configurationHashes['quallens.config.json5'] ?? null }), sourceHashes };
}
