import { GovernanceAnalysis } from './model.js';
import type { AstNode } from '../parser.js';
import type { TextSnapshot } from '@quallens/contracts';

const source = 'harmonyos-arkweb/SKILL.md';
const jsbridgeSource = 'harmonyos-arkweb/text/06-jsbridge-and-web-message.md';
const networkSource = 'harmonyos-arkweb/text/08-network-security-and-interception.md';

/** ArkWeb security review. Findings are configuration candidates, not exploit proofs. */
export function analyzeWebSecurity(a: GovernanceAnalysis) {
  const rows: (string | number)[][] = [];
  for (const { snapshot, ast } of a.sources) {
    const k = a.parser!.SyntaxKind, text = (node: AstNode) => node?.getText(ast) ?? '';
    let web = false, bridge = false, fileAccess = false, mixed = false, debugging = false, universal = false;
    const register: AstNode[] = [];
    a.walk(ast, (node: AstNode) => {
      if (node.kind === k.EtsComponentExpression && text(node.expression) === 'Web') {
        web = true;
        const args = node.arguments?.[0];
        if (args?.kind === k.ObjectLiteralExpression) for (const property of args.properties ?? []) {
          if (text(property.name) === 'src' && property.initializer?.kind === k.StringLiteral &&
            /^http:\/\//i.test(property.initializer.text))
            a.add(snapshot, 'WEB-CLEARTEXT-URL', 'Web 组件使用明文 http:// 地址', '生产页面使用 HTTPS；本地调试地址不要进入发布配置。', property, 0.85);
        }
      }
      if (node.kind === k.CallExpression && node.expression?.kind === k.PropertyAccessExpression) {
        const name = text(node.expression.name), arg = node.arguments?.[0];
        if (name === 'loadUrl' && arg?.kind === k.StringLiteral && /^http:\/\//i.test(arg.text))
          a.add(snapshot, 'WEB-CLEARTEXT-URL', 'loadUrl 使用明文 http:// 地址', '生产页面使用 HTTPS；核对重定向、混合内容和证书校验。', arg, 0.85);
        if (name === 'mixedMode' && /(?:^|\.)All$/.test(text(arg))) {
          mixed = true;
          a.add(snapshot, 'WEB-MIXED-MODE', 'Web mixedMode 设置为 All', '仅在确有 HTTP 子资源需求时开启；优先 HTTPS 并核对来源。', arg ?? node, 0.8);
        }
        if (name === 'setWebDebuggingAccess' && arg?.kind === k.TrueKeyword)
          a.add(snapshot, 'WEB-DEBUGGING', '开启 Web 调试访问', '发布构建关闭调试访问；调试开关应受构建模式或白名单控制。', arg, 0.8);
        if (name === 'fileAccess' && arg?.kind === k.TrueKeyword) fileAccess = true;
        if (name === 'setPathAllowingUniversalAccess') {
          universal = true;
          const values = arg?.kind === k.ArrayLiteralExpression ? arg.elements : [];
          if (!values.length || values.some((item: AstNode) => item.kind === k.StringLiteral && ['/', ''].includes(item.text)))
            a.add(snapshot, 'WEB-UNIVERSAL-ACCESS', 'setPathAllowingUniversalAccess 允许范围过宽',
              '只加入必要的 filesDir/resourceDir 子目录；不要把根目录或空列表当作通用放行。', node, 0.8);
        }
        if (['javaScriptProxy', 'registerJavaScriptProxy'].includes(name)) {
          bridge = true;
          register.push(node);
          const object = arg?.kind === k.ObjectLiteralExpression ? arg : undefined;
          const hasPermission = object?.properties?.some((property: AstNode) => text(property.name) === 'permission');
          if (!hasPermission)
            a.add(snapshot, 'WEB-JS-BRIDGE-PERMISSION', `${name} 未提供 permission 约束`,
              '为代理对象配置 URL/方法级 permission；代理权限不是系统权限，仍需最小化暴露方法。', node, 0.75);
        }
      }
      if (node.kind === k.Identifier && text(node) === 'javaScriptProxy') bridge = true;
    });
    const deletes = a.sources.some(item => item.snapshot === snapshot) &&
      /deleteJavaScriptRegister\s*\(/.test(snapshot.text);
    if (register.length && !deletes)
      a.add(snapshot, 'WEB-JS-BRIDGE-DELETE-MISSING', 'registerJavaScriptProxy 后未见 deleteJavaScriptRegister',
        '代理对象不再使用时删除注册，避免页面销毁后仍持有 ArkTS 对象。', register[0], 0.7);
    if (web) rows.push([snapshot.file, bridge ? '有' : '—', fileAccess ? '开启' : '关闭', mixed ? 'All' : '默认',
      debugging ? '开启' : '关闭', universal ? '有' : '—']);
  }
  a.section('Web 配置', ['源码', 'JSBridge', 'fileAccess', 'mixedMode', '调试', '通用访问'], rows.slice(0, 200));
  a.result.details.webSecurity = { files: rows.length, findings: a.result.findings.length };
  a.result.details.scopeFiles = rows.map(row => String(row[0]));
  a.result.notes.push(`依据：${source}、${jsbridgeSource}、${networkSource}；静态配置检查不证明漏洞可利用性。`);
  a.result.notes.push('未覆盖：TLS 证书校验、服务端 CORS、H5 页面自身漏洞、运行时注入内容和真实设备网络策略。');
}
