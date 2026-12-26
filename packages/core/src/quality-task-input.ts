import path from 'node:path';
import JSON5 from 'json5';
import { contentHash, stableHash } from '@quallens/contracts';
import { projectContext, projectContextFromDiskReads, type ProjectContext } from './context.js';
import { QualityReader, qualityLimits, validateSnapshots, type QualityOptions } from './quality-inputs.js';

/** Guard context inputs before the legacy context consumer can resolve project symlinks. */
export async function qualityTaskContext(root: string, configurationFiles: Record<string, string> = {}) {
  const overrides = validateSnapshots(Object.entries(configurationFiles).map(([file, text]) => ({
    file, text, revision: 'configuration', contentHash: typeof text === 'string' ? contentHash(text) : ''
  })));
  const reader = new QualityReader(path.resolve(root), qualityLimits(), overrides);
  const empty: ProjectContext = { root: path.resolve(root), projectId: contentHash(path.resolve(root)), inputHash: '',
    status: 'incomplete', products: [], modules: [], buildModes: [], productionProducts: [], configurationHashes: {},
    configuration: { maxDepth: 5, maxBuildComponents: 80, docsRoots: ['components', 'component', 'utils'], commitPolicy: 'advisory' },
    missing: [], errors: [] };
  if (await reader.init()) {
    for (const name of ['build-profile.json5', 'oh-package.json5', 'hvigorfile.ts', 'AppScope/app.json5']) await reader.read(name, true);
    await reader.read('quallens.config.json5');
    const profile = reader.files.find(file => file.file === 'build-profile.json5');
    if (profile) try {
      const value = JSON5.parse(profile.text);
      if (!Array.isArray(value.modules) || value.modules.length > 256) throw Error('MODULES');
      for (const module of value.modules) {
        if (typeof module.srcPath !== 'string' || path.isAbsolute(module.srcPath)) throw Error('PATH');
        const relative = path.posix.normalize(module.srcPath);
        await reader.read(`${relative}/src/main/module.json5`, true);
      }
    } catch { reader.missingInput('build-profile.json5', '模块配置不完整', 'Module configuration is incomplete'); }
  }
  if (reader.missing.length) {
    empty.missing = reader.missing; empty.inputHash = stableHash({ files: reader.identities, missing: reader.missing });
    return { context: empty, qualityOptions: undefined, overrides };
  }
  const context = overrides.length === 0 ? await projectContextFromDiskReads(reader) :
    await projectContext(root, Object.fromEntries(reader.files.map(file => [file.file, file.text])));
  const config = reader.files.find(file => file.file === 'quallens.config.json5');
  let qualityOptions: QualityOptions | undefined;
  if (config) try {
    const value = JSON5.parse(config.text);
    if (value.quality !== undefined) {
      if (!value.quality || typeof value.quality !== 'object' || Array.isArray(value.quality)) throw Error('QUALITY_CONFIG');
      qualityLimits(value.quality);
      qualityOptions = value.quality;
    }
  } catch {
    context.missing.push('quallens.config.json5: 质量配置无效'); context.status = 'incomplete';
  }
  return { context, qualityOptions, overrides };
}
