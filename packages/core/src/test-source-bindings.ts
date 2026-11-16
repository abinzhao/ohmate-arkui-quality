import type { TextSnapshot } from '@quallens/contracts';
import { GovernanceAnalysis } from './governance/model.js';
export async function testSourceBindings(files: TextSnapshot[], signal?: AbortSignal): Promise<{
  cases: { suite: string; name: string; file: string }[]; missing: string[];
}> {
  const a = new GovernanceAnalysis({ operation: 'tests', files, signal }); await a.parse();
  const cases: { suite: string; name: string; file: string }[] = [];
  for (const { snapshot, ast } of a.sources) {
    const imports = a.imports(ast), k = a.parser!.SyntaxKind;
    a.walk(ast, n => {
      if (n.kind !== k.CallExpression || a.api(n, imports) !== '@ohos/hypium:it') return;
      const name = n.arguments?.[0];
      if (name?.kind !== k.StringLiteral) { a.missing(`${snapshot.file}：动态用例名称未绑定`); return; }
      for (let p = n.parent; p; p = p.parent) if (p.kind === k.CallExpression && a.api(p, imports) === '@ohos/hypium:describe') {
        const suite = p.arguments?.[0];
        if (suite?.kind === k.StringLiteral) cases.push({ suite: suite.text, name: name.text, file: snapshot.file });
        else a.missing(`${snapshot.file}：动态套件名称未绑定`);
        return;
      }
      a.missing(`${snapshot.file}：用例不在可绑定的 Hypium 套件内`);
    });
  }
  return { cases, missing: a.result.missing };
}
