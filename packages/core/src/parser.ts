import { createRequire } from 'node:module';
import fs from 'node:fs';
import asyncFs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { studioRoots } from './studio.js';

const require = createRequire(import.meta.url);
const loadedFingerprints = new WeakMap<object, string>();
// 最近一次工具链最多复用两个合法 JSONC 解析结果；每次仍读取磁盘并比较原文。
const recentConfigs = new Map<string, { parser: object; text: string; options: any }>();
// ETS 的新增 AST kind 不在 npm TypeScript 声明内；动态边界仅限此适配模块。
export type AstNode = any;
export interface ArkParser {
  version: string;
  sdkVersion: string;
  configWarnings: readonly string[];
  SyntaxKind: Record<string, number>;
  forEachChild(node: AstNode, visitor: (node: AstNode) => void): void;
  childWalker?(visitor: (node: AstNode) => void): (node: AstNode) => void;
  parse(file: string, text: string, setParentNodes?: boolean): AstNode;
  cacheFingerprint?(): Promise<string | undefined>;
}
export function scanChildWalker(parser: ArkParser, visitor: (node: AstNode) => void): (node: AstNode) => void {
  return parser.childWalker?.(visitor) ?? (node => parser.forEachChild(node, visitor));
}
/** 读取工具链实际解析器；不复制 SDK，也不以普通 TS 解析降级成成功。 */
export function discoverParser(explicit?: string): ArkParser {
  const studios = studioRoots();
  const candidates = [
    explicit, process.env.QUALLENS_ARKTS_PARSER,
    process.env.DEVECO_SDK_HOME && path.join(process.env.DEVECO_SDK_HOME, 'default/openharmony/ets/build-tools/ets-loader/node_modules/typescript'),
    ...studios.flatMap(studio => [
      path.join(studio, 'sdk/default/openharmony/ets/build-tools/ets-loader/node_modules/typescript'),
      path.join(studio, 'tools/arktsdoc/node_modules/typescript'),
      path.join(studio, 'plugins/openharmony/ace-server/node_modules/typescript')
    ])
  ].filter((s): s is string => !!s);
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue;
    let t;
    try { t = require(candidate); }
    catch { throw Error(`PARSER_LOAD: 无法加载 ETS 解析器 ${candidate}；请检查工具链安装或 QUALLENS_ARKTS_PARSER`); }
    if (t.ScriptKind?.ETS !== 8 || typeof t.SyntaxKind?.StructDeclaration !== 'number') continue;
    const metaPath = path.join(candidate, 'package.json');
    let version: string;
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      if (typeof meta?.version !== 'string' || !meta.version) throw Error('version');
      version = meta.version;
    } catch { throw Error(`PARSER_LOAD: 无法读取 ETS 解析器版本 ${metaPath}；请检查工具链安装`); }
    const loader = path.resolve(candidate, '../..');
    const configPath = path.join(loader, 'tsconfig.json');
    const configWarnings: string[] = [];
    const readEtsOptions = (file: string) => {
      let reason = '';
      try {
        const text = fs.readFileSync(file, 'utf8');
        const previous = recentConfigs.get(file);
        if (previous && previous.parser === t && previous.text === text) return previous.options;
        const parsed = t.parseConfigFileTextToJson(file, text);
        if (parsed.error) reason = `TS${parsed.error.code}`;
        else {
          const ets = parsed.config?.compilerOptions?.ets;
          if (ets === undefined || (ets && typeof ets === 'object' && !Array.isArray(ets))) {
            if (text.length <= 128 * 1024) {
              if (!recentConfigs.has(file) && recentConfigs.size >= 2) recentConfigs.delete(recentConfigs.keys().next().value!);
              recentConfigs.set(file, { parser: t, text, options: ets });
            }
            return ets;
          }
          reason = 'compilerOptions.ets 格式无效';
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
        reason = '读取或解析失败';
      }
      configWarnings.push(`PARSER_CONFIG: ${file}（${reason}）；已跳过该配置并继续分析，请检查 DevEco SDK 安装`);
      return undefined;
    };
    let options: any = { ets: { render: { method: ['build', 'pageTransition'], decorator: 'Builder' },
      styles: { decorator: 'Styles', component: { name: 'Common', type: 'T', instance: 'CommonInstance' } } } };
    const configured = readEtsOptions(configPath);
    if (configured) options = { ets: structuredClone(configured) };
    const extension = path.resolve(loader, '../../../../hms/ets/build-tools/ets-loader/components/externalconfig.json');
    const extra = readEtsOptions(extension);
    const combine = (base: unknown, overlay: unknown[]) => [...(Array.isArray(base) ? base : []), ...overlay];
    if (Array.isArray(extra?.components)) options.ets.components = combine(options.ets.components, extra.components);
    if (Array.isArray(extra?.extend?.components)) {
      options.ets.extend = { ...options.ets.extend,
        components: combine(options.ets.extend?.components, extra.extend.components) };
    }
    // ETS variants share a language version but differ in decorator option shape and component metadata.
    const optionHash = createHash('sha256').update(JSON.stringify(options)).digest('hex').slice(0, 16);
    return {
      version: t.version, sdkVersion: `${version}+${optionHash}`, SyntaxKind: t.SyntaxKind, configWarnings,
      async cacheFingerprint() {
        try {
          const entry = require.resolve(candidate);
          const hash = createHash('sha256').update(await asyncFs.readFile(entry)).digest('hex');
          const previous = loadedFingerprints.get(t);
          if (previous !== undefined && previous !== hash) return;
          loadedFingerprints.set(t, hash);
          return `${entry}:${version}:${t.version}:${optionHash}:${hash}`;
        } catch { return undefined; }
      },
      forEachChild: (node, fn) => { t.forEachChild(node, (child: AstNode) => { fn(child); }); },
      childWalker(fn) {
        // SDK 遍历会因回调的真值返回而提前结束；每次遍历只封装一次。
        const visit = (child: AstNode) => { fn(child); };
        return node => { t.forEachChild(node, visit); };
      },
      parse: (file, text, setParentNodes = true) => t.createSourceFile(file, text, t.ScriptTarget.Latest, setParentNodes,
        file.endsWith('.ets') ? t.ScriptKind.ETS : t.ScriptKind.TS,
        options)
    };
  }
  throw Error('PARSER_MISSING: 未找到兼容的 ETS TypeScript 解析器；请检查 DevEco Studio、DEVECO_SDK_HOME 或 QUALLENS_ARKTS_PARSER');
}
