import fs from 'node:fs/promises';
import { ConfigStore, ProjectMemory, projectLearnings, redactValue, homeDirectory,
  projectMemoryPath, globalStylePath, readGlobalStyle, projectStore, globalExtendedStore,
  migrateProjectMemory, migrateGlobalRules, previewGlobalSync, applyGlobalSync, isGlobalSyncTarget,
  type GlobalSyncPlan } from '@quallens/agent-runtime';
import type { CliHost } from './host.js';
import { integer, type Command } from './arguments.js';
import { outcome, type CliIO } from './io.js';
import { approvalRequest } from './approval.js';

async function exists(file: string): Promise<boolean> {
  try { await fs.lstat(file); return true; } catch { return false; }
}

async function confirmWrite(host: CliHost, plan: { path: string; identity: string }, description: string) {
  if (!host.approval) throw Error('REQUIRES_APPROVAL: 需要真实 TTY 确认');
  const request = approvalRequest(host.root, [plan.path], 'memory.sync', description, { identity: plan.identity });
  await new Promise<void>((resolve, reject) => {
    host.approval!(request, decision => decision === 'approve' ? resolve() : reject(Error('APPROVAL_REJECTED')));
  });
}

export async function memoryCommand(command: Command, host: CliHost, io: CliIO) {
  const memory = new ProjectMemory(host.root);
  if (command.name === 'memory learnings') return outcome({ learnings: await projectLearnings(host.root) });
  if (command.name === 'memory show') {
    const config = await new ConfigStore(host.root).read(), { userContext: _text, ...snapshot } = await memory.resolve([], config);
    return outcome({ ...snapshot, memory: config.memory, memoryConfig: config.memoryConfig,
      globalRules: config.globalRules, rules: config.rules, rulesLength: config.rulesLength });
  }
  if (command.name === 'memory path') {
    const scope = command.options.scope === 'global' ? 'global' : 'project';
    const file = scope === 'global' ? globalStylePath(homeDirectory()) : projectMemoryPath(host.root);
    return outcome({ scope, path: file, exists: await exists(file) });
  }
  if (command.name === 'memory migrate') {
    const config = await new ConfigStore(host.root).read();
    const project = await projectStore(host.root).read(), global = await globalExtendedStore(homeDirectory()).read();
    const plan = { projectPath: projectMemoryPath(host.root), projectEntries: project.entries.length,
      globalPath: globalStylePath(homeDirectory()), globalEntries: global.entries.length,
      wouldMigrateProject: !project.exists && Boolean(config.memory.text),
      wouldMigrateGlobal: !global.exists && config.globalRules.entries.some(entry => entry.enabled && entry.text && !entry.builtin),
      identity: `${config.revision}:${config.memory.text.length}` };
    if (!command.options.apply) return outcome(plan, 'requiresApproval', 'REQUIRES_APPROVAL', ['需要 --apply 并在真实 TTY 中批准']);
    await confirmWrite(host, { path: plan.projectPath, identity: plan.identity }, '迁移工程记忆与全局规则到可编辑文件');
    const migrated = await migrateProjectMemory(host.root, config);
    const globalMigrated = await migrateGlobalRules(config, homeDirectory());
    return outcome({ ...plan, ...migrated, ...globalMigrated });
  }
  if (command.name === 'memory sync') {
    const target = command.options.target;
    if (!isGlobalSyncTarget(target)) throw Error('CLI_ARGUMENT: --target 仅支持 codex/claude/cursor/copilot');
    const plan: GlobalSyncPlan = await previewGlobalSync(target, homeDirectory());
    if (!command.options.apply) return outcome({ plan: redactValue(plan) }, 'requiresApproval', 'REQUIRES_APPROVAL',
      ['需要 --apply 并在真实 TTY 中批准']);
    await confirmWrite(host, plan, `同步个人风格到 ${plan.path}`);
    const applied = await applyGlobalSync(plan, plan.identity);
    return outcome({ target: applied.target, path: applied.path, written: true });
  }
  if (command.name === 'memory extract') {
    const config = await new ConfigStore(host.root).read();
    return outcome({ enabled: config.memory.enabled, autoExtract: config.memoryConfig.autoExtract,
      modelRequired: true, note: '静默提取在任务完成后自动执行；无模型时跳过。' });
  }
  const kind = command.args[0];
  if (kind !== 'memory' && kind !== 'rules') throw Error('CLI_ARGUMENT: 请选择memory或rules');
  const revision = integer(command, 'revision', 0, Number.MAX_SAFE_INTEGER);
  const files = typeof command.options.sources === 'string'
    ? command.options.sources.split(',').map(value => value.trim()).filter(Boolean) : undefined;
  const plan = await memory.previewReview(kind, revision, files);
  if (!command.options.apply || !host.approval) return outcome({ plan }, 'requiresApproval', 'REQUIRES_APPROVAL');
  io.error.write(JSON.stringify(redactValue({ plan }), null, 2) + '\n');
  const result = await host.runTool('memory.review', async registry => { await memory.registerReview(registry, plan); }, io.signal);
  return outcome(result, result.status, result.error?.code ?? (result.status === 'completed' ? 'OK' : 'REQUIRES_APPROVAL'), result.missing);
}
