import fs from 'node:fs/promises';
import { channel } from 'node:diagnostics_channel';
import path from 'node:path';
import { stableHash, type TextSnapshot } from '@quallens/contracts';
import { scanChildWalker, type ArkParser, type AstNode } from './parser.js';
import { QualityReader, qualityLimits, checkCancelled } from './quality-inputs.js';
import { firstStudioRoot } from './studio.js';
import { meetsPlatformVersion, parseApiLevel } from './api-version.js';
import { simpleTypeNames } from './quality-arguments.js';

interface ValueOverload { types?: string[]; deprecated: boolean }
interface AttributeDeclaration {
  name: string; file: string; since?: string; methods: ReadonlySet<string>; methodSince: ReadonlyMap<string, string>; bases: readonly string[];
  valueOverloads?: ReadonlyMap<string, ValueOverload[]>;
}
// 只保留最近一次小型声明投影，不保留 AST 或原始文本。重新读取文件后用字节哈希判断是否还可复用。
let recentProjection: { kinds: ArkParser['SyntaxKind']; parserVersion: string; filesHash: string;
  declarations: ReadonlyMap<string, AttributeDeclaration> } | undefined;
const MAX_PROJECTED_DECLARATION_BYTES = 3 * 1024 * 1024;
function declarationText(text: string): string {
  // AST 的短字符串可能是整份声明的切片；索引仅保留独立字节，避免延长 SDK 原文驻留。
  return Buffer.from(text, 'utf8').toString('utf8');
}
export interface QualitySdk {
  hash: string; version: string | null; api: string | null;
  /** 实际 SDK 元数据中的平台补丁版本，如 26.0.0。 */
  platformVersion: string | null;
  files: Omit<TextSnapshot, 'text'>[];
  missing: string[]; missingEn: string[]; declarations: ReadonlyMap<string, AttributeDeclaration>;
  supports(component: string, property: string): boolean | undefined;
  valueOverloads(component: string, property: string): { file: string; signatures: readonly ValueOverload[] } | undefined;
  memberVersion(component: string, property: string): { since: string; file: string } | undefined;
  memberCompatible(component: string, property: string): boolean | undefined;
}
export type ScanSdkFile = [file: string, hash: string | null];
// 部分 DevEco SDK 的公共组件声明超过 1 MiB，仅为这个必读文件预留读取余量。
export const COMMON_SDK_DECLARATION = { file: 'common.d.ts', maxBytes: 2 * 1024 * 1024 } as const;
export function observedSdkFiles(reader: QualityReader): ScanSdkFile[] {
  const hashes = new Map(reader.identities.map(file => [file.file, file.contentHash]));
  return reader.attemptedFiles.map(file => [file, hashes.get(file) ?? null]);
}
export function since(node: AstNode): string | undefined {
  let earliest: string | undefined, level = Number.MAX_SAFE_INTEGER;
  for (const doc of node.jsDoc ?? []) for (const tag of doc.tags ?? []) {
    if (tag.tagName?.text !== 'since' || typeof tag.comment !== 'string') continue;
    const version = tag.comment.trim();
    if (!/^\d+(?:\.\d+)*$/.test(version)) continue;
    const api = parseApiLevel(version) ?? Number.MAX_SAFE_INTEGER;
    if (earliest === undefined || api < level) { earliest = version; level = api; }
  }
  return earliest;
}
export function rootUiCall(node: AstNode, parser: ArkParser): AstNode {
  const k = parser.SyntaxKind;
  while (node?.kind === k.CallExpression && node.expression?.kind === k.PropertyAccessExpression) node = node.expression.expression;
  return node;
}
export function isLocalSourceName(kind: number, k: ArkParser['SyntaxKind']): boolean {
  return kind === k.StructDeclaration || kind === k.ClassDeclaration || kind === k.FunctionDeclaration ||
    kind === k.ImportSpecifier || kind === k.ImportClause;
}
export function sourceNames(parser: ArkParser, source: AstNode): { used: Set<string>; local: Set<string> } {
  const k = parser.SyntaxKind, used = new Set<string>(), local = new Set<string>();
  const children = scanChildWalker(parser, visit);
  function visit(node: AstNode) {
    const kind = node.kind;
    if (isLocalSourceName(kind, k) && node.name) local.add(node.name.getText(source));
    if (kind === k.EtsComponentExpression && node.expression?.kind === k.Identifier) used.add(node.expression.getText(source));
    // ETS leaf components remain CallExpression nodes.
    if (kind === k.CallExpression && node.expression?.kind === k.Identifier) {
      const name = node.expression.getText(source);
      const first = name.charCodeAt(0);
      if (first >= 65 && first <= 90) used.add(name);
    }
    children(node);
  }
  visit(source);
  for (const name of local) used.delete(name);
  return { used, local };
}
/** Component declaration root; shared so cache identity and analysis read the same SDK. */
export function qualitySdkRoot(explicit?: string): string {
  return explicit ?? (process.env.DEVECO_SDK_HOME ? path.join(process.env.DEVECO_SDK_HOME, 'default/openharmony/ets/component') :
    path.join(firstStudioRoot(), 'sdk/default/openharmony/ets/component'));
}
/**
 * Subset-independent SDK identity: declaration file names, sizes and mtimes.
 * A per-run `sdk.hash` only covers the components that run used, so it cannot
 * key a cache shared by batches with different component subsets.
 */
export async function sdkDeclarationFingerprint(explicit?: string, etsRoot?: string): Promise<string> {
  const roots = [qualitySdkRoot(explicit), ...(etsRoot ? [etsRoot] : [])];
  const entries: [string, number, number][] = [];
  for (const root of roots) for (const directory of ['', 'api', 'kits']) {
    const target = directory ? path.join(root, directory) : root;
    let names: string[];
    try { names = await fs.readdir(target); }
    catch { entries.push([`${path.basename(root)}/${directory || '.'}:missing`, -1, -1]); continue; }
    const selected = names.filter(item => /\.d\.(ts|ets)$/.test(item)).sort().slice(0, 2000);
    // 限制同时在途的文件查询；最终仍按完整路径和原有字段计算跨批次身份。
    for (let start = 0; start < selected.length; start += 16) {
      await Promise.all(selected.slice(start, start + 16).map(async name => {
        const key = `${path.basename(root)}/${directory}/${name}`;
        try {
          const stat = await fs.lstat(path.join(target, name));
          entries.push([key, stat.size, Math.round(stat.mtimeMs)]);
        } catch { entries.push([key + ':unreadable', -1, -1]); }
      }));
    }
  }
  return stableHash(entries.sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0));
}
/** Parse the actual declaration inheritance graph; an absent SDK is missing coverage, not unsupported API. */
export async function qualitySdk(parser: ArkParser, names: Set<string>, explicit?: string, signal?: AbortSignal,
  observed?: { components?: ScanSdkFile[]; metadata?: ScanSdkFile[] }): Promise<QualitySdk> {
  const root = qualitySdkRoot(explicit);
  const reader = new QualityReader(root, qualityLimits({ maxFiles: 128, maxBytes: 16 * 1024 * 1024 }), [], signal);
  // 声明读取失败时应提示修复 SDK 配置，避免用户误换已识别的工程根。
  const rootFailure = {
    zh: 'SDK 声明目录不可用或为符号链接；请检查 DevEco SDK 安装及 DEVECO_SDK_HOME',
    en: 'SDK declarations directory is unavailable or is a symbolic link; check the DevEco SDK installation and DEVECO_SDK_HOME'
  };
  let declarations: ReadonlyMap<string, AttributeDeclaration> = new Map();
  let version: string | null = null, api: string | null = null, platformVersion: string | null = null;
  if (await reader.init(rootFailure)) {
    await reader.read(COMMON_SDK_DECLARATION.file, true, false, COMMON_SDK_DECLARATION.maxBytes);
    for (const name of [...names].sort().slice(0, 120)) {
      checkCancelled(signal);
      const file = name === 'PanGesture' ? 'gesture.d.ts' : name === 'GridItem' ? 'gridItem.d.ts' :
        name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase() + '.d.ts';
      if (/^[a-zA-Z0-9_]+\.d\.ts$/.test(file)) await reader.read(file);
    }
    if (names.size > 120) reader.missingInput('.', '组件声明数量达到上限', 'Component declaration limit reached');
    const metadata = new QualityReader(path.dirname(root), qualityLimits(), [], signal);
    if (await metadata.init(rootFailure)) {
      const raw = await metadata.read('oh-uni-package.json', true);
      if (raw) try {
        const meta = JSON.parse(raw.toString('utf8'));
        version = typeof meta.version === 'string' ? meta.version : null;
        api = typeof meta.apiVersion === 'string' ? meta.apiVersion : null;
        platformVersion = typeof meta.platformVersion === 'string' ? meta.platformVersion :
          typeof meta.platformVersion === 'number' ? String(meta.platformVersion) : null;
        reader.files.push(...metadata.files);
      } catch { reader.missingInput('oh-uni-package.json', 'SDK 版本元数据无效', 'Invalid SDK version metadata'); }
    }
    reader.missing.push(...metadata.missing); reader.missingEn.push(...metadata.missingEn);
    if (observed) {
      observed.components = observedSdkFiles(reader);
      observed.metadata = observedSdkFiles(metadata);
    }
    const declarationFiles = reader.files.filter(file => file.file.endsWith('.d.ts'));
    const filesHash = stableHash(declarationFiles.map(file => [file.file, file.contentHash]));
    const parserVersion = `${parser.version}:${parser.sdkVersion}`;
    if (recentProjection?.kinds === parser.SyntaxKind && recentProjection.parserVersion === parserVersion &&
      recentProjection.filesHash === filesHash) {
      declarations = recentProjection.declarations;
    } else {
      const projected = new Map<string, AttributeDeclaration>();
      let parsedAll = true;
      for (const snapshot of declarationFiles) {
        checkCancelled(signal);
        // 声明投影只读取节点、文档标签与显式源码位置，不需要反向父节点。
        const source = parser.parse(snapshot.file, snapshot.text, false);
        if (source.parseDiagnostics.length) {
          parsedAll = false;
          reader.missingInput(snapshot.file, 'SDK 声明无法解析', 'SDK declaration could not be parsed');
          continue;
        }
        for (const node of source.statements ?? []) {
          if (node.kind !== parser.SyntaxKind.ClassDeclaration || !node.name) continue;
          const methodSince = new Map<string, string>(), methods = new Set<string>();
          let overloads: Map<string, ValueOverload[]> | undefined;
          for (const member of node.members ?? []) if (member.kind === parser.SyntaxKind.MethodDeclaration && member.name) {
            const version = since(member), name = declarationText(member.name.getText(source));
            methods.add(name);
            if (name === 'clip' || name === 'mask') {
              const list = (overloads ??= new Map()).get(name) ?? [];
              const types = member.parameters.length === 1 ?
                simpleTypeNames(member.parameters[0].type, parser.SyntaxKind, () => true)?.map(declarationText) : undefined;
              list.push({ types, deprecated: (member.jsDoc ?? []).some((doc: AstNode) =>
                doc.tags?.some((tag: AstNode) => tag.tagName?.text === 'deprecated')) });
              overloads.set(name, list);
            }
            if (version && (!methodSince.has(name) ||
              (parseApiLevel(version) ?? Number.MAX_SAFE_INTEGER) <
              (parseApiLevel(methodSince.get(name)!) ?? Number.MAX_SAFE_INTEGER)))
              methodSince.set(name, declarationText(version));
          }
          const name = declarationText(node.name.text), version = since(node);
          projected.set(name, { name, file: snapshot.file,
            since: version === undefined ? undefined : declarationText(version), methodSince, methods,
            ...(overloads ? { valueOverloads: overloads } : {}),
            bases: (node.heritageClauses ?? []).flatMap((clause: AstNode) =>
              clause.types.map((base: AstNode) => declarationText(base.expression.getText(source)))) });
        }
      }
      declarations = projected;
      if (parsedAll && declarationFiles.reduce((bytes, file) => bytes + Buffer.byteLength(file.text), 0) <= MAX_PROJECTED_DECLARATION_BYTES)
        recentProjection = { kinds: parser.SyntaxKind, parserVersion, filesHash, declarations };
    }
  }
  function memberVersion(name: string, property: string, visited?: Set<string>): { since: string; file: string } | undefined {
    if (visited?.has(name)) return;
    const declaration = declarations.get(name);
    if (!declaration) return;
    const version = declaration.methodSince.get(property);
    if (version) return { since: version, file: declaration.file };
    if (!visited && !declaration.bases.length) return;
    (visited ??= new Set()).add(name);
    for (const base of declaration.bases) {
      const inherited = memberVersion(base, property, visited);
      if (inherited) return inherited;
    }
  }
  function has(name: string, property: string, visited?: Set<string>): boolean | undefined {
    if (visited?.has(name)) return undefined;
    visited?.add(name);
    const declaration = declarations.get(name);
    if (!declaration) return undefined;
    if (declaration.methods.has(property)) return true;
    if (!declaration.bases.length) return false;
    if (!visited) visited = new Set([name]);
    let unknown = false;
    for (const base of declaration.bases) {
      const inherited = has(base, property, visited);
      if (inherited) return true;
      if (inherited === undefined) unknown = true;
    }
    return unknown ? undefined : false;
  }
  function valueOverloads(name: string, property: string, visited = new Set<string>()): ReturnType<QualitySdk['valueOverloads']> {
    const declaration = declarations.get(name);
    if (!declaration || visited.has(name)) return;
    visited.add(name);
    const signatures = declaration.valueOverloads?.get(property);
    if (signatures) return { file: declaration.file, signatures };
    for (const base of declaration.bases) {
      const result = valueOverloads(base, property, visited);
      if (result) return result;
    }
  }
  const memoryPhases = channel('quallens.scan.memory');
  if (memoryPhases.hasSubscribers) memoryPhases.publish({ stage: 'sdk-declarations-parsed', sdkFiles: reader.files.length,
    sdkTextBytes: reader.files.reduce((bytes, snapshot) => bytes + Buffer.byteLength(snapshot.text), 0) });
  return { hash: stableHash({ root: path.resolve(root), version, api, platformVersion,
    files: reader.files.map(f => [f.file, f.contentHash]), missing: reader.missing }), version, api, platformVersion,
    // 声明解析已完成，证据仅需身份，避免整个扫描期间继续持有 SDK 原文。
    files: reader.files.map(({ file, revision, contentHash }) => ({ file, revision, contentHash })),
    missing: reader.missing, missingEn: reader.missingEn, declarations,
    supports: (component, property) => has(`${component}Attribute`, property),
    valueOverloads: (component, property) => valueOverloads(`${component}Attribute`, property),
    memberVersion: (component, property) => memberVersion(`${component}Attribute`, property),
    memberCompatible: (component, property) => {
      const declaration = memberVersion(`${component}Attribute`, property);
      return declaration && /^\d+\.\d+\.\d+$/.test(declaration.since)
        ? meetsPlatformVersion(platformVersion, declaration.since) : undefined;
    } };
}
