import fs from 'node:fs/promises';
import path from 'node:path';

export interface ScaffoldOptions { target: string; name: string; apiLevel: number; bundleName?: string; deviceType?: string }
export async function scaffoldPreview(options: ScaffoldOptions, available: boolean) {
  const { name, target, apiLevel, deviceType = 'phone' } = options;
  if (typeof name !== 'string' || !/^[A-Z][A-Za-z0-9]{0,49}$/.test(name)) throw Error('SCAFFOLD_NAME: 使用 UpperCamelCase ASCII 名称');
  const bundleName = options.bundleName ?? `com.example.${name.toLowerCase()}`;
  if (typeof target !== 'string' || !path.isAbsolute(target) || /[\0\r\n]/.test(target) ||
    target.split(path.sep).includes('..')) throw Error('SCAFFOLD_PATH');
  if (!Number.isInteger(apiLevel) || apiLevel < 17 || apiLevel > 999 ||
    !/^[A-Za-z]\w*(?:\.[A-Za-z]\w*){1,15}$/.test(bundleName) ||
    !['phone', 'tablet', '2in1', 'car', 'wearable', 'tv'].includes(deviceType)) throw Error('SCAFFOLD_OPTIONS');
  const destination = path.resolve(target);
  let ancestor = destination;
  while (true) {
    const stat = await fs.lstat(ancestor).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    const systemAlias = process.platform === 'darwin' && ['/var', '/tmp'].includes(ancestor);
    if (stat?.isSymbolicLink() && !systemAlias) throw Error('SCAFFOLD_SYMLINK');
    if (stat && !stat.isDirectory() && !systemAlias) throw Error('SCAFFOLD_PATH');
    if (ancestor === destination && stat && (await fs.readdir(ancestor)).length) throw Error('SCAFFOLD_NOT_EMPTY');
    if (ancestor === path.dirname(ancestor)) break;
    ancestor = path.dirname(ancestor);
  }
  await fs.access(path.dirname(destination)); // Missing parent is a distinct, reviewable failure.
  return { mode: 'preview-only', available, target: destination, template: 'official-create-default',
    name, bundleName, apiLevel, deviceType, executable: 'devecocli',
    arguments: ['create', '--project-path', destination, '--app-name', name, '--bundle-name', bundleName,
      '--api-level', String(apiLevel), '--device-types', deviceType],
    limitation: '仅检查目标并展示官方创建参数；本工具不创建文件、不安装依赖、不证明新工程可构建' };
}
