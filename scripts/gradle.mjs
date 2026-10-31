import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
const root = path.resolve(import.meta.dirname, '..');
const deveco = process.env.DEVECO_HOME || '/Applications/DevEco-Studio.app/Contents';
if (!fs.existsSync(path.join(deveco, 'Resources/product-info.json'))) throw Error('DEVECO_HOME 必须指向真实宿主 Contents');
const child = spawn(path.join(root, 'adapters/deveco/gradlew'), process.argv.slice(2).concat(['--console=plain']), {
  cwd: path.join(root, 'adapters/deveco'),
  env: { ...process.env, DEVECO_HOME: deveco, JAVA_HOME: process.env.JAVA_HOME || path.join(deveco, 'jbr/Contents/Home') },
  stdio: 'inherit'
});
child.on('error', e => { console.error(e.message); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
