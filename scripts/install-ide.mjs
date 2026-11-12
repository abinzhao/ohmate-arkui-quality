import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
const root = path.resolve(import.meta.dirname, '..');
const windows = process.platform === 'win32';
const home = process.env.DEVECO_HOME || (windows ?
  path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Huawei', 'DevEco Studio') :
  '/Applications/DevEco-Studio.app/Contents');
const info = [path.join(home, 'Resources/product-info.json'), path.join(home, 'product-info.json')]
  .find(file => fs.existsSync(file));
if (!info) throw Error('DEVECO_HOME 必须指向真实 DevEco Studio 安装目录');
const meta = JSON.parse(fs.readFileSync(info, 'utf8'));
const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const parentCandidates = windows ? [
  path.join(appData, 'Huawei', meta.dataDirectoryName, 'plugins'),
  path.join(appData, 'Huawei', 'DevEcoStudio', 'plugins')
] : [path.join(os.homedir(), 'Library/Application Support/Huawei', meta.dataDirectoryName, 'plugins')];
const parent = parentCandidates.find(folder => fs.existsSync(folder));
if (!parent) throw Error('找不到当前宿主用户插件目录');
const target = path.join(parent, 'quallens');
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const release = path.join(root, `dist/quallens-${version}/quallens-deveco-plugin-${version}.zip`);
const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--zip' || !path.isAbsolute(args[1])))
  throw Error('用法：pnpm install:ide [--zip <插件 ZIP 绝对路径>]');
const zip = args.length ? args[1] : fs.existsSync(release) ? release :
  path.join(root, `adapters/deveco/build/distributions/quallens-deveco-plugin-${version}.zip`);
if (!fs.existsSync(zip)) throw Error('请先运行 pnpm build:dist 生成发行包');
const zipSha256 = createHash('sha256').update(fs.readFileSync(zip)).digest('hex');
const backups = path.join(path.dirname(parent), 'quallens-backups');
const staging = fs.mkdtempSync(path.join(path.dirname(parent), 'quallens-install-'));
try {
  const result = windows ? spawnSync('powershell.exe', ['-NoProfile', '-Command',
    `Expand-Archive -LiteralPath '${zip.replaceAll("'", "''")}' -DestinationPath '${staging.replaceAll("'", "''")}' -Force`],
  { stdio: 'inherit', windowsHide: true }) : spawnSync('/usr/bin/unzip', ['-q', zip, '-d', staging], { stdio: 'inherit' });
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
// DevEco may load the cached plugin ZIP instead of the expanded user-plugin directory.
// Keep both locations on the same release so restarting cannot resurrect an older build.
const cachedPlugins = windows ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
  'Huawei', meta.dataDirectoryName, 'plugins') : path.join(os.homedir(), 'Library/Caches/Huawei', meta.dataDirectoryName, 'plugins');
if (fs.existsSync(cachedPlugins)) fs.copyFileSync(zip, path.join(cachedPlugins, 'quallens.zip'));
console.log(`已安装 QualLens 到 ${meta.name} ${meta.version} 用户插件目录。重启宿主生效。\nZIP SHA-256: ${zipSha256}`);
