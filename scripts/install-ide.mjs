import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const root = path.resolve(import.meta.dirname, '..');
const home = process.env.DEVECO_HOME || '/Applications/DevEco-Studio.app/Contents';
const meta = JSON.parse(fs.readFileSync(path.join(home, 'Resources/product-info.json'), 'utf8'));
const parent = path.join(os.homedir(), 'Library/Application Support/Huawei', meta.dataDirectoryName, 'plugins');
if (!fs.existsSync(parent)) throw Error('找不到当前宿主用户插件目录');
const target = path.join(parent, 'quallens');
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const release = path.join(root, `dist/quallens-${version}/quallens-deveco-plugin-${version}.zip`);
const zip = fs.existsSync(release) ? release :
  path.join(root, `adapters/deveco/build/distributions/quallens-deveco-plugin-${version}.zip`);
if (!fs.existsSync(zip)) throw Error('请先运行 pnpm build:dist 生成发行包');
const backups = path.join(path.dirname(parent), 'quallens-backups');
const staging = fs.mkdtempSync(path.join(path.dirname(parent), 'quallens-install-'));
try {
  const result = spawnSync('/usr/bin/unzip', ['-q', zip, '-d', staging], { stdio: 'inherit' });
  if (result.status !== 0 || !fs.existsSync(path.join(staging, 'quallens/lib', `quallens-deveco-plugin-${version}.jar`)))
    throw Error('安装 ZIP 解包失败');
  const installed = [
    ...(fs.existsSync(target) ? ['quallens'] : []),
    ...fs.readdirSync(parent).filter(name => /^quallens-deveco-plugin-[a-zA-Z0-9.-]+\.jar$/.test(name))
  ];
  if (installed.length) {
    // 也处理宿主直接安装的单 JAR；备份放在插件目录之外，避免重复 plugin ID。
    fs.mkdirSync(backups, { recursive: true });
    const backup = fs.mkdtempSync(path.join(backups, 'quallens-'));
    installed.forEach(name => fs.renameSync(path.join(parent, name), path.join(backup, name)));
    try { fs.renameSync(path.join(staging, 'quallens'), target); }
    catch (error) {
      installed.forEach(name => fs.renameSync(path.join(backup, name), path.join(parent, name)));
      throw error;
    }
  } else fs.renameSync(path.join(staging, 'quallens'), target);
} finally {
  fs.rmSync(staging, { recursive: true, force: true });
}
console.log(`已安装 QualLens 到 ${meta.name} ${meta.version} 用户插件目录。重启宿主生效。`);
