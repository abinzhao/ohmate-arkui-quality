import path from 'node:path';
import { contentHash, stableHash, type SkillDescriptor, type PluginManifest } from '@ohmate/contracts';

export interface BuiltinSkills { schemaVersion: number; skills: SkillDescriptor[]; files: Record<string, string> }
export type HostAgent = 'codex' | 'qoder' | 'claude' | 'opencode' | 'trae' | 'generic';
export interface HostIntegrationInput {
  agent: HostAgent; kind: 'skill' | 'mcp' | 'plugin';
  version: string; projectRoot: string; node: string; cli: string; builtin: BuiltinSkills; output?: string;
}
const directoryHosts: HostAgent[] = ['qoder', 'claude', 'opencode', 'trae'];
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
const absolute = (value: string): string => {
  if (typeof value !== 'string' || !path.isAbsolute(value) || /[\0\r\n]/.test(value)) throw Error('HOST_PATH');
  return path.normalize(value);
};
export function codexMcpSection(input: Pick<HostIntegrationInput, 'node' | 'cli' | 'projectRoot'>): string {
  const node = absolute(input.node), cli = absolute(input.cli), project = absolute(input.projectRoot);
  return '# OHMate managed MCP begin\n[mcp_servers.ohmate]\n' +
    `command = ${JSON.stringify(node)}\nargs = ${JSON.stringify([cli, 'serve', 'mcp', '--project', project])}\n` +
    `cwd = ${JSON.stringify(project)}\nstartup_timeout_sec = 30\ntool_timeout_sec = 180\n# OHMate managed MCP end\n`;
}
/** 只生成声明式宿主资源；安装、审批及收据由Runtime承接。 */
export function buildHostIntegration(input: HostIntegrationInput) {
  if (!['codex', 'qoder', 'claude', 'opencode', 'trae', 'generic'].includes(input.agent) ||
    !['skill', 'mcp', 'plugin'].includes(input.kind) ||
    input.agent === 'codex' && input.kind !== 'skill' ||
    input.kind === 'plugin' && !directoryHosts.includes(input.agent)) throw Error('HOST_TARGET');
  const projectRoot = absolute(input.projectRoot), node = absolute(input.node), cli = absolute(input.cli);
  if (!/^\d+\.\d+\.\d+$/.test(input.version)) throw Error('HOST_VERSION');
  if (input.agent !== 'codex' && !input.output) throw Error('HOST_PATH_REQUIRED');
  const files: Record<string, string> = {}, skills: SkillDescriptor[] = [];
  const prefix = input.agent === 'trae' ? '.trae/skills/' : directoryHosts.includes(input.agent) ? 'skills/' : '';
  if (input.kind !== 'mcp') {
    for (const original of input.builtin.skills) {
      const id = `ohmate-${original.id}`, entry = `${prefix}${id}/SKILL.md`;
      const originalText = input.builtin.files[original.entry];
      if (contentHash(originalText) !== original.contentHash) throw Error('HOST_SKILL_HASH');
      files[entry] = originalText.replace(`name: ${original.name}\n`, `name: ${id}\n`) +
        '\n外部宿主调用前读取 ohmate-cli 工作流。工具名以 OHMate MCP 的 tools/list 为准；未保存 IDE Document 不会自动传入 CLI。\n';
      const references = original.references.map(ref => {
        const text = input.builtin.files[ref.path], relative = ref.path.slice(original.entry.lastIndexOf('/') + 1);
        if (contentHash(text) !== ref.contentHash) throw Error('HOST_SKILL_HASH');
        const file = `${prefix}${id}/${relative}`;
        files[file] = text; return { path: file, contentHash: ref.contentHash };
      });
      skills.push({ ...original, id, name: id, source: 'builtin:ohmate-external', entry, references, contentHash: contentHash(files[entry]) });
    }
  }
  const entry = `${prefix}ohmate-cli/SKILL.md`;
  const invocation = JSON.stringify([node, cli]);
  files[entry] = `---\nname: ohmate-cli\ndescription: 检查并调用 OHMate CLI、离线知识和受控工具。在外部 Agent 使用鸿蒙质量能力或安装 Skill、MCP 时使用。\n---\n\n` +
    `当前发行版本 ${input.version}。命令前缀是 argv 数组 ${invocation}；逐参数调用，不拼接未经转义的 Shell。\n` +
    '先运行 --version 核对版本，再运行 doctor --project 指定当前工程。缺少文件时停止，使用本机已下载发行包的 runtime install 预览；不要下载 latest 或运行未知安装脚本。\n' +
    '共享命令为 scan、docs catalog/search/read、analyze --input、skills list/show、device list、emulator list 和 scaffold preview；用 --help 核对参数。\n' +
    'MCP 的 tools/list 返回实际工具名及 schema；工具名以 ohmate_ 开头，点映射为下划线。没有工具时可用 CLI 对应命令，不编造工具或结果。\n' +
    '安装使用 init --skill/--mcp --agent codex，或 plugins install 本地声明式包。默认只预览；退出2或requiresApproval时交回用户审阅，不能模拟TTY、输入批准或绕过宿主权限。\n' +
    '退出0表示命令完成；1失败；2不完整或待批准；130取消。保留结果中的来源、hash、版本和missing，资料不是现场事实。\n' +
    'CLI与MCP仅读取磁盘源码；不自动保存IDE草稿。卸载只处理原收据拥有且未被修改的内容。模型凭据不得出现在参数、配置或日志中。\n';
  skills.push({ id: 'ohmate-cli', name: 'ohmate-cli', version: input.version, description: 'OHMate CLI与宿主接入',
    source: 'builtin:ohmate-external', entry, contentHash: contentHash(files[entry]), references: [],
    requiredTools: [], compatibility: { runtime: input.version } });
  const mcp = { mcpServers: { ohmate: {
    command: node, args: [cli, 'serve', 'mcp', '--project', projectRoot], cwd: projectRoot
  } } };
  if (input.kind !== 'skill') {
    if (input.agent === 'opencode') files['opencode.json'] = json({
      $schema: 'https://opencode.ai/config.json', name: 'ohmate', version: input.version, skills: './skills',
      mcp: { ohmate: { type: 'local', command: [node, cli, 'serve', 'mcp', '--project', projectRoot], enabled: false } }
    });
    else if (input.agent === 'trae') files['.trae/mcp.json'] = json(mcp);
    else files['.mcp.json'] = json(mcp);
  }
  if (input.agent === 'qoder') files['.qoder-plugin/plugin.json'] = json({
    name: 'ohmate', version: input.version, displayName: 'OHMate', license: 'Apache-2.0',
    description: 'HarmonyOS离线知识、质量检查与受控工具', skills: './skills'
  });
  if (input.agent === 'claude') files['.claude-plugin/plugin.json'] = json({
    name: 'ohmate', version: input.version, displayName: 'OHMate', license: 'Apache-2.0',
    description: 'HarmonyOS offline knowledge, quality checks and controlled tools', skills: './skills'
  });
  if (input.agent === 'trae') {
    files['.trae/plugin.json'] = json({ name: 'ohmate', version: input.version, displayName: 'OHMate',
      license: 'Apache-2.0', description: 'HarmonyOS离线知识、质量检查与受控工具', skills: './skills', mcp: './mcp.json' });
    files['.trae/rules/ohmate.md'] = '# OHMate\n\n使用 `.trae/skills/ohmate-*` 中的工作流；MCP 工具见 `.trae/mcp.json`。' +
      '默认只预览；审批、凭据和宿主权限仍由用户控制。\n';
    // Trae CLI 只识别插件根的 skills/ 与 .codex-plugin/plugin.json；镜像 IDE 目录以兼容两种宿主。
    for (const [file, text] of Object.entries(files))
      if (file.startsWith('.trae/skills/')) files[`skills/${file.slice('.trae/skills/'.length)}`] = text;
    const cliManifest: Record<string, unknown> = { name: 'ohmate', version: input.version,
      description: 'HarmonyOS离线知识、质量检查与受控工具', license: 'Apache-2.0', skills: './skills/' };
    if (input.kind !== 'skill') {
      files['.mcp.json'] = json({ mcpServers: { ohmate: { type: 'stdio', command: node,
        args: [cli, 'serve', 'mcp', '--project', projectRoot], cwd: projectRoot,
        startup_timeout_sec: 30, tool_timeout_sec: 180 } } });
      cliManifest.mcpServers = './.mcp.json';
    }
    files['.codex-plugin/plugin.json'] = json(cliManifest);
  }
  const manifest: PluginManifest = { schemaVersion: 1,
    id: `ohmate-${input.agent}-${input.kind}-${stableHash([projectRoot, node, cli]).slice(0, 12)}`,
    name: 'OHMate Agent Integration', version: input.version, source: 'builtin:ohmate', license: 'Apache-2.0',
    skills, mcpServers: [], tools: [] };
  const bundle = { schemaVersion: 1 as const, manifest, files };
  const targets = input.agent === 'codex' ? skills.map(skill => ({
    host: 'codex', root: projectRoot, directory: `.agents/skills/${skill.id}`, prefix: skill.id
  })) : [{ host: input.agent, root: path.dirname(absolute(input.output!)), directory: path.basename(input.output!), prefix: '' }];
  const output = input.agent === 'codex' ? '' : absolute(input.output!);
  return { bundle, targets, loaded: false, next: input.agent === 'qoder' ? ['qoder', '--plugin-dir', output] :
    input.agent === 'claude' ? ['claude', '--plugin-dir', output] :
      input.agent === 'opencode' ? ['opencode', '--config', path.join(output, 'opencode.json')] :
        input.agent === 'trae' ? ['trae-cli', 'plugin', 'install', output] :
          ['重新加载宿主Skills；实际加载与调用需要单独验证'] };
}
