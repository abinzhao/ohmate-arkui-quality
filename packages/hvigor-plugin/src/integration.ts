import fs from 'node:fs/promises';
import path from 'node:path';
import { CORE_VERSION, SCHEMA_VERSION } from '@ohmate/contracts';
import { projectContext } from '@ohmate/core';
import { integrationPlanHash, integrationPath, integrationBytes, PLAN_BYTES, readIntegrationFile as read, type IntegrationPlan, type IntegrationFile } from '../../core/src/integration.js';

/** 无 IDE 接入/恢复属于消费者；Core 只生成纯数据计划，不写用户工程。 */
export async function applyIntegration(root: string, plan: IntegrationPlan) {
  const context = await projectContext(root);
  if (plan.schemaVersion !== SCHEMA_VERSION || plan.version !== CORE_VERSION || plan.projectId !== context.projectId ||
    plan.planHash !== integrationPlanHash(plan) || new Set(plan.files.map(f => f.path)).size !== plan.files.length ||
    Buffer.byteLength(JSON.stringify(plan)) > PLAN_BYTES) throw Error('PLAN: 身份无效');
  for (const file of plan.files) {
    if (file.path === '.ohmate/recovery.json' && plan.action !== 'recover') throw Error('PLAN: 日志不可写入');
    integrationBytes(file, file.expectedText); integrationBytes(file, file.newText);
    if (await read(root, file.path) !== file.expectedText) throw Error(`STALE: ${file.path}`);
  }
  for (const input of plan.inputs ?? [])
    if (await read(root, input.path, true) !== input.expectedText) throw Error(`STALE: ${input.path}`);
  if (plan.contextHash !== context.inputHash) throw Error('PLAN: 工程配置身份已变化');
  if (!plan.files.length) return;
  const journal = await integrationPath(root, '.ohmate/recovery.json');
  await fs.mkdir(path.dirname(journal), { recursive: true });
  if (plan.action !== 'recover') await fs.writeFile(journal, JSON.stringify(plan), { flag: 'wx' });
  const applied: IntegrationFile[] = [];
  async function write(file: IntegrationFile, text: string | null) {
    const target = await integrationPath(root, file.path);
    if (text === null) await fs.unlink(target);
    else { await fs.mkdir(path.dirname(target), { recursive: true }); await fs.writeFile(target, integrationBytes(file, text)!); }
  }
  try {
    for (const file of plan.files) {
      for (const input of plan.inputs ?? [])
        if (await read(root, input.path, true) !== input.expectedText) throw Error(`STALE: ${input.path}`);
      if (await read(root, file.path) !== file.expectedText) throw Error(`STALE: ${file.path}`);
      await write(file, file.newText); applied.push(file);
    }
    if (plan.action !== 'recover') await fs.unlink(journal);
  } catch (error) {
    for (const file of applied.reverse())
      if (await read(root, file.path) === file.newText) await write(file, file.expectedText);
    throw error;
  }
}
