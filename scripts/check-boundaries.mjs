import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..');
for (const name of ['contracts', 'core']) {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'packages', name, 'package.json'), 'utf8'));
  for (const dependency of Object.keys(manifest.dependencies ?? {})) {
    if (/adapter|bridge|hvigor|debug-kit/.test(dependency)) throw Error(`反向依赖：${name} → ${dependency}`);
  }
}
console.log('Core/Contracts manifest 依赖方向通过');
