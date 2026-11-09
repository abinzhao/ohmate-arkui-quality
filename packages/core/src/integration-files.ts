import fs from 'node:fs/promises';
import path from 'node:path';
import JSON5 from 'json5';

export const KIT_FILE = '.quallens/quallens-debug-kit.har';
export const PLAN_BYTES = 6 * 1024 * 1024;
/** 随附 Hvigor 插件会随规则增长；接入单文件上限必须高于当前生成体积。 */
export const INTEGRATION_BYTES = 2 * 1024 * 1024;
export interface IntegrationFile {
  path: string; expectedText: string | null; newText: string | null;
  encoding?: 'base64'; expectedDocumentText?: string;
}
const fixed = new Set(['hvigorfile.ts', '.quallens/hvigor-plugin.cjs', '.quallens/integration.json',
  'quallens.config.json5', KIT_FILE, '.quallens/recovery.json']);
export function integrationModule(relative: string, readOnly = false): string | undefined {
  if (typeof relative !== 'string' || relative.split('/').some(p => !p.length || p.startsWith('.') ||
    /[\\\x00-\x1f]/.test(p) || ['node_modules', 'oh_modules', 'build'].includes(p))) return undefined;
  const match = /^(.*)\/(?:oh-package\.json5|src\/main\/ets\/(?:pages\/.+\.ets|quallens\/DebugKitStartup\.ets))$/.exec(relative);
  if (match) return match[1];
  if (readOnly) return /^(.*)\/src\/main\/(?:module\.json5|ets\/.+\.ets|resources\/base\/profile\/[^/]+\.json)$/.exec(relative)?.[1];
  return undefined;
}
export function managedPath(relative: string): boolean {
  return typeof relative === 'string' && (fixed.has(relative) || integrationModule(relative) !== undefined);
}
/** HAR始终按原始字节比较；协议仅该路径允许规范base64，其他文件仍为UTF-8。 */
export function integrationBytes(file: IntegrationFile, text: string | null): Buffer | null {
  if (!managedPath(file.path) || (file.path === KIT_FILE ? file.encoding !== 'base64' : file.encoding !== undefined))
    throw Error('ENCODING: 文件编码与路径不匹配');
  if (text === null) return null;
  if (typeof text !== 'string') throw Error('ENCODING: 文件正文必须是字符串或null');
  const bytes = Buffer.from(text, file.encoding ?? 'utf8');
  if (file.encoding === 'base64' && bytes.toString('base64') !== text) throw Error('ENCODING: 非规范base64');
  if (bytes.length > (file.path === '.quallens/recovery.json' ? PLAN_BYTES : INTEGRATION_BYTES))
    throw Error(`SIZE: 接入文件超限: ${file.path}`);
  return bytes;
}
/** 新建文件检查每一级目录；模块清单必须属于实际modules，禁止任意扩大恢复范围。 */
export async function integrationPath(root: string, relative: string, readOnly = false) {
  if (!fixed.has(relative) && !integrationModule(relative, readOnly)) throw Error('PATH: 不在接入管理范围');
  let target = await fs.realpath(root);
  if (!fixed.has(relative)) {
    const profile = JSON5.parse(await fs.readFile(path.join(target, 'build-profile.json5'), 'utf8'));
    if (!profile.modules?.some((m: { srcPath?: string }) => typeof m.srcPath === 'string' &&
      path.posix.normalize(m.srcPath) === integrationModule(relative, readOnly))) throw Error('PATH: 非工程模块');
  }
  for (const part of relative.split('/')) {
    target = path.join(target, part);
    const stat = await fs.lstat(target).catch(e => { if (e.code === 'ENOENT') return null; throw e; });
    if (stat?.isSymbolicLink()) throw Error('PATH: 接入拒绝符号链接');
  }
  return target;
}
export async function readIntegrationFile(root: string, relative: string, readOnly = false) {
  const file = await integrationPath(root, relative, readOnly);
  const stat = await fs.stat(file).catch(e => { if (e.code === 'ENOENT') return null; throw e; });
  if (!stat) return null;
  if (!stat.isFile() || stat.size > (relative === '.quallens/recovery.json' ? PLAN_BYTES : INTEGRATION_BYTES))
    throw Error(`SIZE: 接入文件超限: ${relative}`);
  return (await fs.readFile(file)).toString(relative === KIT_FILE ? 'base64' : 'utf8');
}
