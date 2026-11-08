import path from 'node:path';
import { createRequire } from 'node:module';
import type { Command } from './arguments.js';
import type { CliHost } from './host.js';
import type { CliResult } from './io.js';
import { outcome } from './io.js';
import type { TerminalControls } from './io.js';
import { approvalRequest, confirm } from './approval.js';

interface IntegrationFile { path: string; expectedText: string | null; newText: string | null }
interface IntegrationPlan { planHash?: string; action: string; files: IntegrationFile[]; kit?: unknown }
interface PluginApi {
  integrationPlan(root: string, options: Record<string, unknown>): Promise<IntegrationPlan>;
  applyIntegration(root: string, plan: IntegrationPlan): Promise<void>;
}

/** 复用发行包内 Hvigor 插件的接入计划与应用实现，CLI 不重复拼装接入逻辑。 */
function plugin(host: CliHost): PluginApi {
  const require = createRequire(path.join(host.resources.resources, 'hvigor-plugin.cjs'));
  return require('./hvigor-plugin.cjs') as PluginApi;
}

/** `init` 默认只预览；`--apply` 需真实 TTY 批准，且计划哈希必须仍匹配。 */
export async function initCommand(command: Command, host: CliHost, terminal: TerminalControls): Promise<CliResult> {
  const action = typeof command.options.action === 'string' ? String(command.options.action) : 'apply';
  if (!['apply', 'remove', 'recover'].includes(action)) throw Error('INIT_ACTION');
  const product = typeof command.options.product === 'string' ? String(command.options.product) : undefined;
  const modules = command.options['kit-modules'];
  const kitModules = typeof modules === 'string'
    ? String(modules).split(',').map(value => value.trim()).filter(Boolean) : undefined;
  const api = plugin(host);
  const plan = await api.integrationPlan(host.root, {
    action, product, kitModules, packageRoot: host.resources.resources
  });
  const summary = {
    planHash: plan.planHash,
    action: plan.action,
    files: plan.files.map(file => ({
      path: file.path,
      change: file.newText === null ? 'remove' : file.expectedText === null ? 'create' : 'update'
    })),
    kit: plan.kit
  };
  if (command.options.apply !== true)
    return outcome(summary, 'requiresApproval', 'REQUIRES_APPROVAL', ['需要 --apply 并在真实 TTY 中批准']);
  const expected = typeof command.options['plan-hash'] === 'string' ? String(command.options['plan-hash']) : undefined;
  if (expected && expected !== plan.planHash) throw Error('INIT_PLAN_CHANGED');
  await confirm(terminal, approvalRequest(host.root, plan.files.map(file => path.resolve(host.root, file.path)),
    'quality.init', `工程接入（${action}）`, { action, product, kitModules, planHash: plan.planHash }));
  await api.applyIntegration(host.root, plan);
  return outcome({ ...summary, applied: true });
}
