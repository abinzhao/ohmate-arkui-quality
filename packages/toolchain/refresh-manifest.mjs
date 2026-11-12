// Release maintenance only: consume an npm-generated lock, never resolve versions at user install time.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
const lock = JSON.parse(await fs.readFile(process.argv[2], 'utf8'));
if (lock.lockfileVersion !== 3) throw Error('LOCK_VERSION');
const result = {};
for (const platform of ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64', 'win32-x64', 'win32-arm64']) {
  const [os, cpu] = platform.split('-'), selected = new Set();
  const visit = (key, optional = false) => {
    const pkg = lock.packages[key];
    if (!pkg) throw Error(`DEPENDENCY_MISSING: ${key}`);
    if (pkg.os && !pkg.os.includes(os) || pkg.cpu && !pkg.cpu.includes(cpu)) {
      if (optional) return;
      throw Error(`PLATFORM: ${key}`);
    }
    if (selected.has(key)) return;
    if (pkg.hasInstallScript) throw Error(`INSTALL_SCRIPT_REQUIRES_AUDIT: ${key}`);
    if (!pkg.resolved?.startsWith('https://registry.npmjs.org/') || !/^sha512-[a-zA-Z0-9+/]{86}==$/.test(pkg.integrity))
      throw Error(`SOURCE: ${key}`);
    selected.add(key);
    for (const name of new Set([...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.optionalDependencies ?? {})])) {
      let parent = key, target;
      while (true) {
        const candidate = parent ? `${parent}/node_modules/${name}` : `node_modules/${name}`;
        if (lock.packages[candidate]) { target = candidate; break; }
        if (!parent) throw Error(`UNRESOLVED: ${key} -> ${name}`);
        const i = parent.lastIndexOf('/node_modules/');
        parent = i === -1 ? '' : parent.slice(0, i);
      }
      visit(target, Object.hasOwn(pkg.optionalDependencies ?? {}, name));
    }
  };
  for (const name of ['@deveco/deveco-cli', '@deveco/deveco-cli-common', '@deveco/deveco-cli-knowledgebase'])
    visit(`node_modules/${name}`);
  result[platform] = [...selected].sort().map(key => {
    const pkg = lock.packages[key];
    return { path: key, version: pkg.version, url: pkg.resolved, integrity: pkg.integrity,
      file: createHash('sha256').update(pkg.integrity).digest('hex') + '.tgz',
      license: pkg.license ?? 'SEE PACKAGE LICENSE' };
  });
}
if (new Set(Object.values(result).map(value => JSON.stringify(value))).size !== 1) throw Error('PLATFORM_CLOSURE_CHANGED');
await fs.writeFile(new URL('./src/deveco-packages.json', import.meta.url),
  JSON.stringify({ platforms: Object.keys(result), packages: result['darwin-arm64'] }, null, 2) + '\n');
console.log(Object.fromEntries(Object.entries(result).map(([key, value]) => [key, value.length])));
