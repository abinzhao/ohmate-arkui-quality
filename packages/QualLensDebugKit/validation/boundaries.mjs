import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const boundaries = await import(pathToFileURL(path.resolve('scripts/check-boundaries.mjs')).href);

test('workbench pages reference the metrics token layer instead of raw JBUI scaling', async () => {
  const root = 'adapters/deveco/src/main/kotlin/io/quallens/ui';
  const pages = ['TaskHomePanel.kt', 'TaskResultPanel.kt', 'PreferencesPanel.kt', 'DesignPanels.kt',
    'SecondaryPages.kt', 'ConversationPanel.kt', 'CheckPanels.kt', 'AppGalleryResultPanel.kt'];
  for (const page of pages) {
    const text = await fs.readFile(path.join(root, page), 'utf8');
    assert.ok(!text.includes('JBUI.scale('), `${page} must use WorkbenchMetrics.px instead of JBUI.scale`);
    assert.ok(!text.includes('JBUI.Borders.empty('), `${page} must use WorkbenchMetrics.inset instead of JBUI.Borders.empty`);
    assert.ok(text.includes('WorkbenchMetrics.'), `${page} must reference WorkbenchMetrics tokens`);
  }
});

test('import graph detects deep imports, reverse edges, relative escapes and package cycles', () => {
  assert.equal(typeof boundaries.checkImportGraph, 'function');
  const packages = [
    { directory: '/repo/packages/contracts', name: '@quallens/contracts', exports: './src/index.ts', dependencies: {} },
    { directory: '/repo/packages/core', name: '@quallens/core', exports: './src/index.ts', dependencies: { '@quallens/contracts': '*' } },
    { directory: '/repo/packages/core-bridge', name: '@quallens/core-bridge', dependencies: { '@quallens/core': '*' } }
  ];
  const check = (source, owner = 'core') => boundaries.checkImportGraph(packages,
    [{ file: `/repo/packages/${owner}/src/a.ts`, text: source }]);
  assert.deepEqual(check("import type { X } from '@quallens/contracts';"), []);
  for (const source of [
    "export * from '@quallens/contracts/src/identity';",
    "import { X } from '../../contracts/src/index.ts';",
    "const x = import('@quallens/core-bridge');",
    "const x = require('@quallens/core-bridge');"
  ]) assert.ok(check(source).length, source);
  assert.deepEqual(check("// import { X } from '@quallens/core-bridge';\nconst example = \"import('@quallens/core-bridge')\";"), []);
  const cycle = structuredClone(packages);
  cycle[0].dependencies = { '@quallens/core': '*' };
  assert.ok(boundaries.checkImportGraph(cycle, [
    { file: '/repo/packages/contracts/src/a.ts', text: "import {} from '@quallens/core';" },
    { file: '/repo/packages/core/src/a.ts', text: "import {} from '@quallens/contracts';" }
  ]).some(e => e.includes('CYCLE')));
});

test('Core rendering and rules may read input types but cannot load their task entry points', () => {
  const core = { directory: '/repo/packages/core', name: '@quallens/core', exports: './src/index.ts', dependencies: {} };
  for (const [module, entry] of [['crash-report', 'crash'], ['docs-report', 'docs'], ['scan-arkui-rules', 'scan']]) {
    const check = text => boundaries.checkImportGraph([core], [{ file: `${core.directory}/src/${module}.ts`, text }]);
    assert.deepEqual(check(`import type { Input } from './${entry}.js';`), []);
    assert.match(check(`import { task } from './${entry}.js';`).join('\n'), /CORE_DOMAIN_DIRECTION/);
    assert.match(check(`const task = import('./${entry}.js');`).join('\n'), /CORE_DOMAIN_DIRECTION/);
  }
});
