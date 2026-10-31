import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { integrationPlan } from '../packages/core/src/integration.js';
import { applyIntegration } from '../packages/hvigor-plugin/src/integration.js';

const repo = process.cwd(), signedSource = process.env.OHMATE_DEVICE_PROJECT;
assert.ok(signedSource, '需要已有授权调试签名的测试工程路径');
const evidence = JSON.parse(await fs.readFile(path.join(repo, 'build/har-consumer-verification/result.json'), 'utf8'));
assert.equal(evidence.status, 'passed');
const root: string = evidence.fixture;
await fs.access(root); await fs.access(path.join(root, 'entry/src/main/module.json5'));
// Reuse the authorized test identity as a whole; never display or persist its values in reports.
await fs.copyFile(path.join(signedSource, 'build-profile.json5'), path.join(root, 'build-profile.json5'));
const JSON5 = createRequire(path.join(repo, 'packages/core/package.json'))('json5');
const profile = JSON5.parse(await fs.readFile(path.join(root, 'build-profile.json5'), 'utf8'));
profile.modules = profile.modules.filter((module: { name: string }) => module.name !== 'debugkit');
await fs.writeFile(path.join(root, 'build-profile.json5'), JSON.stringify(profile, null, 2));
await applyIntegration(root, await integrationPlan(root, { kitModules: ['entry'] }));
assert.equal(await fs.stat(path.join(root, 'debugkit')).then(() => true, () => false), false);
console.log(root);
