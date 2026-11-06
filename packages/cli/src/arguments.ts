const definitions: Record<string, { flags?: string; values?: string; min?: number; max?: number }> = {
  doctor: {}, scan: { values: 'file product' },
  diagnose: { values: 'product changed input artifact artifact-input baseline' },
  'docs catalog': { values: 'source offset limit' }, 'docs search': { values: 'source', min: 1, max: 1 },
  'docs read': { values: 'source hash start end', min: 1, max: 1 },
  'report summary': { values: 'input' },
  'rules catalog': { values: 'offset limit' }, 'rules read': { values: 'hash', min: 1, max: 1 },
  analyze: { values: 'input kind', flags: 'no-model' }, probe: {}, agent: { flags: 'events', values: 'prompt model skill thread' },
  build: { values: 'product mode', flags: 'apply' }, sync: { values: 'product mode', flags: 'apply' },
  'device list': {}, 'emulator list': {},
  'emulator start': { values: 'name', flags: 'apply' }, 'emulator stop': { values: 'name', flags: 'apply' },
  logs: { values: 'device bundle tail level from to follow', flags: 'apply' },
  'skills list': {}, 'skills show': { values: 'path', min: 1, max: 1 },
  'mcp list': {}, 'mcp check': { min: 1, max: 1, flags: 'apply' },
  'plugins list': {}, 'plugins inspect': { min: 1, max: 1 },
  'plugins recover': { flags: 'apply' },
  'serve mcp': {}, 'scaffold preview': { values: 'name target api bundle device-type' },
  'config show': {}, 'config update': { values: 'input revision', flags: 'apply' },
  'memory show': {}, 'memory review': { min: 1, max: 1, values: 'revision sources', flags: 'apply' },
  'evolution list': {}, 'evolution enable': { flags: 'apply' }, 'evolution disable': { flags: 'apply' },
  'evolution extract': { values: 'thread turn target name trigger input', flags: 'apply' },
  'evolution replay': { min: 1, max: 1, flags: 'apply' }, 'evolution activate': { min: 1, max: 1, flags: 'apply' },
  'evolution reject': { min: 1, max: 1, flags: 'apply' }, 'evolution withdraw': { min: 1, max: 1, flags: 'apply' },
  'runtime check': { values: 'home' },
  'environment check': {},
  'heavy status': {},
  'deep sourcemap': { values: 'input map identity name-cache' },
  'deep freeze': { values: 'input' },
  'deep fd': { values: 'input baseline identity' },
  'deep heap': { values: 'input baseline identity node-ids' },
  'deep trace': { values: 'input baseline identity pid frame-budget' },
  'govern impact': { values: 'changed product' },
  'govern tests': { values: 'changed report product' },
  'govern privacy': { values: 'report product' },
  'govern size': { values: 'archive report baseline baseline-archive product' },
  'govern dependencies': { values: 'product' },
  'govern accessibility': { values: 'locales product' },
  'govern lifecycle': { values: 'report product' },
  'govern power': { values: 'report baseline product' },
  'heavy heap': { values: 'input analysis-mode' },
  'heavy compare': { values: 'input baseline analysis-mode' },
  'heavy native': { values: 'input' }, 'heavy hilog': { values: 'input' }, 'heavy rawheap': { values: 'input' },
  'heavy native-stacks': { values: 'input database map node-ids' },
  'heavy symbolize': { values: 'input offset' }, 'heavy match-so': { values: 'input build-id' },
  'environment install': { values: 'offline', flags: 'apply' },
  'environment download': { min: 1, max: 1, flags: 'apply' },
  'runtime install': { values: 'home release manifest-hash', flags: 'apply', min: 1, max: 1 },
  'runtime use': { values: 'home', flags: 'apply', min: 1, max: 1 },
  'runtime remove': { values: 'home', flags: 'apply' },
  'runtime recover': { values: 'home', flags: 'apply' },
  init: { flags: 'skill mcp plugin apply remove recover', values: 'agent path' }
};
for (const kind of ['skills', 'mcp', 'plugins']) {
  definitions[`${kind} install`] = { min: 1, max: 1, values: 'path prefix', flags: 'apply' };
  definitions[`${kind} remove`] = { min: 1, max: 1, values: 'target-key', flags: 'apply' };
  definitions[`${kind} enable`] = definitions[`${kind} disable`] = { min: 1, max: 1, flags: 'apply' };
}
export const commands = Object.keys(definitions);
export const commandOptions = Object.fromEntries(Object.entries(definitions).map(([name, definition]) =>
  [name, { flags: (definition.flags ?? '').split(' ').filter(Boolean),
    values: (definition.values ?? '').split(' ').filter(Boolean), positional: { min: definition.min ?? 0, max: definition.max ?? 0 } }]));
export interface Command { name: string; options: Record<string, string | boolean>; args: string[] }
const argument = (message: string): never => { throw Error(`CLI_ARGUMENT: ${message}`); };
export function parseArguments(argv: string[]): Command {
  if (argv.length > 64 || argv.some(s => typeof s !== 'string' || s.includes('\0') || s.length > 32000))
    argument('参数超过限制');
  const options: Command['options'] = {}, words: string[] = [];
  const knownFlags = new Set(['help', 'version', 'apply', 'events', 'skill', 'mcp', 'plugin', 'remove', 'recover', 'no-model']);
  let positional = false;
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i];
    if (word === '--') { positional = true; continue; }
    if (positional || !word.startsWith('--')) { words.push(word); continue; }
    const match = /^--([a-z][a-z-]*)(?:=(.*))?$/.exec(word);
    if (!match) argument('无效选项');
    const [, name, inline] = match!;
    if (Object.hasOwn(options, name)) argument(`重复选项 --${name}`);
    if (knownFlags.has(name)) {
      if (inline !== undefined) argument(`--${name} 不接受值`);
      options[name] = true;
    } else {
      const value = inline ?? argv[++i];
      if (!value || value.startsWith('--')) argument(`--${name} 缺少值`);
      options[name] = value;
    }
  }
  const name = definitions[words.slice(0, 2).join(' ')] ? words.splice(0, 2).join(' ') :
    definitions[words[0]] ? words.shift()! : options.help ? 'help' : options.version ? 'version' : '';
  if (!name) argument('未知命令；使用 --help 查看入口');
  const definition = definitions[name] ?? {};
  const allowed = new Set(['format', 'project', 'help', 'version',
    ...(definition.flags ?? '').split(' '), ...(definition.values ?? '').split(' ')]);
  for (const key of Object.keys(options)) if (!allowed.has(key)) argument(`不支持 --${key}`);
  if (options.format !== undefined && !['json', 'text'].includes(String(options.format))) argument('--format 仅支持 json/text');
  if (!options.help && (words.length < (definition.min ?? 0) || words.length > (definition.max ?? 0))) argument('位置参数数量不符');
  if (options.mode !== undefined && !['debug', 'release'].includes(String(options.mode))) argument('--mode 仅支持 debug/release');
  if (options.source !== undefined && !['builtin', 'deveco'].includes(String(options.source))) argument('--source 仅支持 builtin/deveco');
  if (options.kind !== undefined && !['crash', 'diagnostics', 'build'].includes(String(options.kind))) argument('--kind 仅支持 crash/diagnostics/build');
  return { name: options.help ? 'help' : options.version ? 'version' : name, options, args: words };
}
export function required(command: Command, key: string): string {
  const value = command.options[key];
  if (typeof value !== 'string' || !value.trim()) argument(`需要 --${key}`);
  return value as string;
}
export function integer(command: Command, key: string, min: number, max: number, fallback?: number): number | undefined {
  const value = command.options[key];
  if (value === undefined) return fallback;
  const result = Number(value);
  if (!/^\d+$/.test(String(value)) || !Number.isSafeInteger(result) || result < min || result > max)
    argument(`--${key} 必须在 ${min}–${max} 范围内`);
  return result;
}
