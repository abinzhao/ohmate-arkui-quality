import fs from 'node:fs';
import path from 'node:path';
import { appGalleryConfiguration, appGalleryBlockers, appGalleryMarkdown, executeTask, verifyAppGalleryInputs, type AppGalleryData } from '@quallens/core';
import { contentHash } from '@quallens/contracts';
import type { QualityNode } from './index.js';

function configuration(root: string) {
  const file = path.join(root, 'quallens.config.json5');
  if (!fs.existsSync(file)) return '{}';
  const stat = fs.lstatSync(file);
  if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 1024 * 1024) throw Error('APPGALLERY_CONFIG_PATH');
  return fs.readFileSync(file, 'utf8');
}
/** 构建默认不增加审核依赖；显式开启后始终做本地检查，不读取模型凭据。 */
export function registerAppGallery(node: QualityNode, product?: string): boolean {
  const root = node.getNodeDir().filePath, text = configuration(root), config = appGalleryConfiguration(text);
  node.registerTask({ name: 'quallensAppGallery', run: async () => {
    if (contentHash(configuration(root)) !== contentHash(text)) throw Error('APPGALLERY_CONFIG_CHANGED');
    if (!config.enabled) return;
    const input = { projectRoot: root, product: node.getContext?.('com.ohos.app')?.getCurrentProduct().getProductName() ?? product,
      metadata: config.metadata, privacyPolicy: config.privacyPolicy, portfolio: config.portfolio,
      screenshots: config.screenshots, artifact: config.artifact, includeDevelopmentModules: config.includeDevelopmentModules,
      modelPolicy: 'none' as const };
    const run = await executeTask('appgallery', input);
    await verifyAppGalleryInputs(run, input);
    if (((run.data as AppGalleryData).inputs ?? []).some(i =>
      ['.quallens/reports/appgallery.json', '.quallens/reports/appgallery.md'].includes(i.path) ||
      i.kind === 'directory' && '.quallens/reports'.startsWith(i.path)))
      throw Error('APPGALLERY_OUTPUT_INPUT_COLLISION');
    let folder = root;
    for (const part of ['.quallens', 'reports']) {
      folder = path.join(folder, part);
      try { fs.mkdirSync(folder, { mode: 0o700 }); } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
      const stat = fs.lstatSync(folder);
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw Error('APPGALLERY_OUTPUT_PATH');
    }
    for (const [name, document] of [['appgallery.json', JSON.stringify(run, null, 2)], ['appgallery.md', appGalleryMarkdown(run)]]) {
      const file = path.join(folder, name);
      if (fs.existsSync(file)) {
        const stat = fs.lstatSync(file);
        if (stat.isSymbolicLink() || !stat.isFile()) throw Error('APPGALLERY_OUTPUT_PATH');
      }
      const descriptor = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | fs.constants.O_NOFOLLOW, 0o600);
      try { fs.writeFileSync(descriptor, document); fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
    }
    if (config.failOn === 'blocker' && appGalleryBlockers(run).length)
      throw Error(`APPGALLERY_GATE: ${appGalleryBlockers(run).length} 条静态阻断风险；报告 .quallens/reports/appgallery.json`);
  } });
  return config.enabled;
}
