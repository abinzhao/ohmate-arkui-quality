import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const require = createRequire(import.meta.url);
// ETS 的新增 AST kind 不在 npm TypeScript 声明内；动态边界仅限此适配模块。
export type AstNode = any;
export interface ArkParser {
  version: string;
  sdkVersion: string;
  SyntaxKind: Record<string, number>;
  forEachChild(node: AstNode, visitor: (node: AstNode) => void): void;
  parse(file: string, text: string): AstNode;
}
/** 读取工具链实际解析器；不复制 SDK，也不以普通 TS 解析降级成成功。 */
export function discoverParser(explicit?: string): ArkParser {
  const studio = process.env.DEVECO_HOME || (process.platform === 'darwin' ? '/Applications/DevEco-Studio.app/Contents' : '');
  const candidates = [
    explicit, process.env.QUALLENS_ARKTS_PARSER,
    process.env.DEVECO_SDK_HOME && path.join(process.env.DEVECO_SDK_HOME, 'default/openharmony/ets/build-tools/ets-loader/node_modules/typescript'),
    studio && path.join(studio, 'sdk/default/openharmony/ets/build-tools/ets-loader/node_modules/typescript'),
    studio && path.join(studio, 'tools/arktsdoc/node_modules/typescript'),
    studio && path.join(studio, 'plugins/openharmony/ace-server/node_modules/typescript')
  ].filter((s): s is string => !!s);
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue;
    const t = require(candidate);
    if (t.ScriptKind?.ETS !== 8 || typeof t.SyntaxKind?.StructDeclaration !== 'number') continue;
    const meta = JSON.parse(fs.readFileSync(path.join(candidate, 'package.json'), 'utf8'));
    const loader = path.resolve(candidate, '../..');
    const configPath = path.join(loader, 'tsconfig.json');
    let options: any = { ets: { render: { method: ['build', 'pageTransition'], decorator: 'Builder' },
      styles: { decorator: 'Styles', component: { name: 'Common', type: 'T', instance: 'CommonInstance' } } } };
    if (fs.existsSync(configPath)) {
      const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      if (config.compilerOptions?.ets) options = { ets: config.compilerOptions.ets };
      const extension = path.resolve(loader, '../../../../hms/ets/build-tools/ets-loader/components/externalconfig.json');
      if (fs.existsSync(extension)) {
        const extra = JSON.parse(fs.readFileSync(extension, 'utf8')).compilerOptions?.ets;
        if (Array.isArray(extra?.components)) options.ets.components = [...(options.ets.components ?? []), ...extra.components];
        if (Array.isArray(extra?.extend?.components)) options.ets.extend.components.push(...extra.extend.components);
      }
    }
    // ETS variants share a language version but differ in decorator option shape and component metadata.
    const optionHash = createHash('sha256').update(JSON.stringify(options)).digest('hex').slice(0, 16);
    return {
      version: t.version, sdkVersion: `${meta.version}+${optionHash}`, SyntaxKind: t.SyntaxKind,
      forEachChild: (node, fn) => { t.forEachChild(node, (child: AstNode) => { fn(child); }); },
      parse: (file, text) => t.createSourceFile(file, text, t.ScriptTarget.Latest, true,
        file.endsWith('.ets') ? t.ScriptKind.ETS : t.ScriptKind.TS,
        options)
    };
  }
  throw Error('PARSER_MISSING: 需要工具链的 ETS TypeScript 解析器');
}
