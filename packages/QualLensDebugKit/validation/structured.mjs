import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import path from 'node:path';
import { createRequire } from 'node:module';

const { build } = createRequire(path.resolve('package.json'))('esbuild');
const bundle = await build({
  entryPoints: [path.resolve('packages/QualLensDebugKit/debugkit/src/main/ets/JsonOutline.ets')],
  bundle: true, write: false, platform: 'node', format: 'cjs', target: 'node22',
  loader: { '.ets': 'ts' }, resolveExtensions: ['.ets', '.ts']
});
const sandbox = { module: { exports: {} }, console };
vm.runInNewContext(bundle.outputFiles[0].text, sandbox);
const { JsonOutline } = sandbox.module.exports;

test('parses object/array/scalar nodes and exposes copy paths', () => {
  const outline = JsonOutline.parse('{"a":1,"b":[true,null,"x"],"c":{"d":2}}');
  assert.equal(outline.error, '');
  assert.equal(outline.root.kind, 'object');
  assert.equal(outline.root.children.length, 3);
  assert.equal(outline.root.children[0].path, '$.a');
  assert.equal(outline.root.children[1].children[2].path, '$.b[2]');
  assert.equal(outline.root.children[1].children[2].valueText, 'x');
});

test('flatten follows expanded paths and search expands ancestors', () => {
  const outline = JsonOutline.parse('{"a":1,"b":[true,null,"x"],"c":{"d":2}}');
  const rootOnly = outline.flatten([], '');
  assert.equal(rootOnly.length, 1);
  const firstLevel = outline.flatten(['$'], '');
  assert.equal(firstLevel.length, 4, 'root + three children');
  const expanded = outline.flatten(['$', '$.b'], '');
  assert.equal(expanded.length, 1 + 3 + 3, 'root + three children + three b children');
  const searched = outline.flatten([], 'x');
  assert.ok(searched.some(node => node.path === '$.b[2]'));
  assert.ok(searched.some(node => node.path === '$.b'), 'ancestor is included');
});

test('invalid and oversized inputs are reported without fabricating a tree', () => {
  const invalid = JsonOutline.parse('{oops');
  assert.notEqual(invalid.error, '');
  assert.equal(invalid.root, undefined);
  const huge = JsonOutline.parse(JSON.stringify(Array.from({ length: 5000 }, (_, i) => i)));
  assert.equal(huge.truncated, true);
  assert.ok(huge.nodeCount <= 3000);
  assert.equal(JsonOutline.parse('').error, '空内容');
});
