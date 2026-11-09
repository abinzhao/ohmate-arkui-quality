import JSON5 from 'json5';
import { discoverParser } from './parser.js';

export interface ManagedJsonEdit { path: string; before: string; after: string }
/** 仅修改所需属性片段；comments、缩进、其他字段保留。撤销时片段不匹配即冲突。 */
export function insertManagedJson(text: string, keys: string[], value: unknown, file: string) {
  JSON5.parse(text);
  const parser = discoverParser(), prefix = 'const config = (';
  const ast = parser.parse('quallens-config.ts', prefix + text + '\n);'), k = parser.SyntaxKind;
  if (ast.parseDiagnostics.length) throw Error(`CONFIG: 无法安全编辑 ${file}`);
  let node = ast.statements[0]?.declarationList?.declarations[0]?.initializer?.expression;
  const marker = `/* QualLens managed ${keys.join('.')} */`;
  if (text.includes(marker)) throw Error(`CONFLICT: 未管理的配置片段 ${file}`);
  for (let index = 0; index < keys.length; index++) {
    if (node?.kind !== k.ObjectLiteralExpression) throw Error(`CONFIG: ${file} 的 ${keys[index]} 父字段不是对象`);
    const matches = node.properties.filter((p: any) => p.name?.text === keys[index]);
    if (matches.length > 1) throw Error(`CONFIG: ${file} 重复属性`);
    const property = matches[0];
    if (!property) {
      let nested = value;
      for (const key of keys.slice(index + 1).reverse()) nested = { [key]: nested };
      const eol = text.includes('\r\n') ? '\r\n' : '\n';
      const after = `${eol}  ${marker} ${JSON.stringify(keys[index])}: ${JSON.stringify(nested)},`;
      const start = node.getStart(ast) + 1 - prefix.length;
      return { text: text.slice(0, start) + after + text.slice(start), edit: { path: file, before: '', after } };
    }
    if (index === keys.length - 1) {
      const start = property.initializer.getStart(ast) - prefix.length, end = property.initializer.end - prefix.length;
      const before = text.slice(start, end);
      // 现有同名HAR依赖属于用户，不接管；debugKit.enabled则保留并恢复原值。
      if (keys[0] === 'dependencies') throw Error(`CONFLICT: 已有非管理Kit依赖 ${file}`);
      const after = `${marker} ${JSON.stringify(value)} /* QualLens end */`;
      return { text: text.slice(0, start) + after + text.slice(end), edit: { path: file, before, after } };
    }
    node = property.initializer;
  }
  throw Error('CONFIG: 空属性路径');
}
export function removeManagedJson(text: string, edit: ManagedJsonEdit): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const normalize = (value: string) => value.replace(/\r\n?/g, '\n').replace(/\n/g, eol);
  const after = normalize(edit.after);
  if (!after || text.split(after).length !== 2) throw Error(`CONFLICT: 受管理配置被修改 ${edit.path}`);
  return text.replace(after, normalize(edit.before));
}
