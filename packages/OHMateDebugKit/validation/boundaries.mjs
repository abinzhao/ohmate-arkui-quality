import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const boundaries = await import(pathToFileURL(path.resolve('scripts/check-boundaries.mjs')).href);

test('import graph detects deep imports, reverse edges, relative escapes and package cycles', () => {
  assert.equal(typeof boundaries.checkImportGraph, 'function');
  const packages = [
    { directory: '/repo/packages/contracts', name: '@ohmate/contracts', exports: './src/index.ts', dependencies: {} },
    { directory: '/repo/packages/core', name: '@ohmate/core', exports: './src/index.ts', dependencies: { '@ohmate/contracts': '*' } },
    { directory: '/repo/packages/core-bridge', name: '@ohmate/core-bridge', dependencies: { '@ohmate/core': '*' } }
  ];
  const check = (source, owner = 'core') => boundaries.checkImportGraph(packages,
    [{ file: `/repo/packages/${owner}/src/a.ts`, text: source }]);
  assert.deepEqual(check("import type { X } from '@ohmate/contracts';"), []);
  for (const source of [
    "export * from '@ohmate/contracts/src/identity';",
    "import { X } from '../../contracts/src/index.ts';",
    "const x = import('@ohmate/core-bridge');",
    "const x = require('@ohmate/core-bridge');"
  ]) assert.ok(check(source).length, source);
  assert.deepEqual(check("// import { X } from '@ohmate/core-bridge';\nconst example = \"import('@ohmate/core-bridge')\";"), []);
  const cycle = structuredClone(packages);
  cycle[0].dependencies = { '@ohmate/core': '*' };
  assert.ok(boundaries.checkImportGraph(cycle, [
    { file: '/repo/packages/contracts/src/a.ts', text: "import {} from '@ohmate/core';" },
    { file: '/repo/packages/core/src/a.ts', text: "import {} from '@ohmate/contracts';" }
  ]).some(e => e.includes('CYCLE')));
});
