import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
const root = path.resolve(import.meta.dirname, '..');
const deveco = process.env.DEVECO_HOME || (process.platform === 'darwin' ? '/Applications/DevEco-Studio.app/Contents' :
  process.platform === 'win32' ? path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Huawei', 'DevEco Studio') :
    '/opt/deveco-studio');
if (![path.join(deveco, 'Resources/product-info.json'), path.join(deveco, 'product-info.json')].some(file => fs.existsSync(file)))
  throw Error('DEVECO_HOME 必须指向真实 DevEco Studio 安装目录');
const wrapper = path.join(root, 'adapters/deveco', process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
const javaHome = process.platform === 'win32' ? path.join(deveco, 'jbr') : path.join(deveco, 'jbr/Contents/Home');
const child = spawn(wrapper, process.argv.slice(2).concat(['--console=plain']), {
  cwd: path.join(root, 'adapters/deveco'),
  env: { ...process.env, DEVECO_HOME: deveco, JAVA_HOME: process.env.JAVA_HOME || javaHome },
  shell: process.platform === 'win32', windowsHide: process.platform === 'win32',
  stdio: 'inherit'
});
child.on('error', e => { console.error(e.message); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
