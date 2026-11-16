import { GovernanceAnalysis } from './model.js';
import type { AstNode } from '../parser.js';

const source = 'harmonyos-arkweb/SKILL.md';
const jsbridgeSource = 'harmonyos-arkweb/text/06-jsbridge-and-web-message.md';
const networkSource = 'harmonyos-arkweb/text/08-network-security-and-interception.md';
/** Match imported controller identities or receivers explicitly bound to a real Web component. */
export function analyzeWebSecurity(a: GovernanceAnalysis) {
  const rows: (string | number)[][] = [];
  for (const { snapshot, ast } of a.sources) {
    const k = a.parser!.SyntaxKind, text = (n: AstNode) => n?.getText(ast) ?? '';
    const imports = a.imports(ast), controllers = new Set<string>(), configs = new Map<string, {
      fileAccess: Set<string>; mixed: Set<string>; universal: boolean; bridge: boolean;
    }>();
    const debug = new Set<string>();
    const owner = (n: AstNode) => {
      for (let p = n.parent; p; p = p.parent) if ([k.ClassDeclaration, k.StructDeclaration].includes(p.kind)) return p.getStart();
      return 0;
    };
    const receiver = (n: AstNode, site: AstNode): string => {
      const label = text(n);
      if (n?.kind === k.Identifier) for (let p = site.parent; p; p = p.parent) {
        const param = p.parameters?.find((item: AstNode) => text(item.name) === label);
        if (param) return `binding:${param.getStart()}`;
        for (const s of p.statements ?? []) if (s.kind === k.VariableStatement) {
          const d = s.declarationList.declarations.find((item: AstNode) => text(item.name) === label);
          if (d) return `binding:${d.getStart()}`;
        }
      }
      return `${owner(site)}:${label}`;
    };
    const sdkClass = (n: AstNode, site: AstNode): boolean => {
      if (n?.kind === k.Identifier) {
        const origin = imports.get(text(n));
        return !a.shadowed(text(n), site) && /^(?:@kit\.ArkWeb|@ohos\.web\.webview):WebviewController$/.test(origin ?? '');
      }
      if (n?.kind !== k.PropertyAccessExpression || text(n.name) !== 'WebviewController' || n.expression?.kind !== k.Identifier) return false;
      const name = text(n.expression), origin = imports.get(name);
      return !a.shadowed(name, site) && /^(?:@kit\.ArkWeb:webview|@ohos\.web\.webview)$/.test(origin ?? '');
    };
    const rootCall = (n: AstNode): AstNode => n?.kind === k.CallExpression && n.expression?.kind === k.PropertyAccessExpression
      ? rootCall(n.expression.expression) : n;
    const webRoot = (n: AstNode): AstNode => {
      const root = rootCall(n);
      return [k.EtsComponentExpression, k.CallExpression].includes(root?.kind) && root.expression?.kind === k.Identifier &&
        text(root.expression) === 'Web' && !a.shadowed('Web', root) &&
        (!imports.has('Web') || imports.get('Web') === '@kit.ArkUI:Web') ? root : undefined;
    };
    const config = (key: string) => {
      if (!configs.has(key)) configs.set(key, { fileAccess: new Set(), mixed: new Set(), universal: false, bridge: false });
      return configs.get(key)!;
    };
    const literal = (n: AstNode): string | undefined => n?.kind === k.StringLiteral ? n.text : undefined;
    const property = (n: AstNode, name: string): AstNode => n?.kind === k.ObjectLiteralExpression
      ? n.properties?.find((p: AstNode) => text(p.name) === name)?.initializer : undefined;
    a.walk(ast, n => {
      if ([k.VariableDeclaration, k.PropertyDeclaration, k.Parameter].includes(n.kind)) {
        const constructor = n.initializer?.kind === k.NewExpression ? n.initializer.expression : undefined;
        const type = n.type?.typeName;
        if (sdkClass(constructor, n) || sdkClass(type, n)) controllers.add(n.kind === k.PropertyDeclaration
          ? `${owner(n)}:this.${text(n.name)}` : `binding:${n.getStart()}`);
      }
      const root = webRoot(n);
      if (root !== n) return;
      const args = root.arguments?.[0], control = property(args, 'controller');
      const key = control ? receiver(control, root) : `web:${root.getStart()}`;
      config(key);
      const url = property(args, 'src');
      if (/^http:\/\//i.test(literal(url) ?? '')) a.add(snapshot, 'WEB-CLEARTEXT-URL', 'Web 组件使用明文 http:// 地址',
        '生产页面使用 HTTPS；本地调试地址不要进入发布配置。', url, 0.85);
    });
    const registrations: { node: AstNode; key: string; name?: string }[] = [];
    const deletions = new Set<string>();
    a.walk(ast, n => {
      if (n.kind !== k.CallExpression || n.expression?.kind !== k.PropertyAccessExpression) return;
      const name = text(n.expression.name), arg = n.arguments?.[0], root = webRoot(n);
      const control = root && property(root.arguments?.[0], 'controller');
      const key = root ? control ? receiver(control, root) : `web:${root.getStart()}` : receiver(n.expression.expression, n);
      const isController = controllers.has(key), cfg = configs.get(key);
      if (name === 'loadUrl' && isController && /^http:\/\//i.test(literal(arg) ?? ''))
        a.add(snapshot, 'WEB-CLEARTEXT-URL', 'WebviewController.loadUrl 使用明文 http:// 地址', '生产页面使用 HTTPS，核对重定向与证书校验。', arg, 0.85);
      if (name === 'setWebDebuggingAccess' && sdkClass(n.expression.expression, n)) {
        debug.add(arg?.kind === k.TrueKeyword ? '开启' : arg?.kind === k.FalseKeyword ? '关闭' : '未知');
        if (arg?.kind === k.TrueKeyword) a.add(snapshot, 'WEB-DEBUGGING', '开启 Web 调试访问', '发布构建关闭调试访问。', arg, 0.8);
      }
      if (cfg && !isController && ['loadUrl', 'registerJavaScriptProxy', 'deleteJavaScriptRegister'].includes(name))
        a.missing(`${snapshot.file}：Web 绑定控制器的 SDK 身份未解析，未推断 ${name}`);
      if (root && name === 'mixedMode') {
        const enumName = arg?.kind === k.PropertyAccessExpression && arg.expression?.kind === k.Identifier ? text(arg.expression) : '';
        const enumOrigin = imports.get(enumName);
        const sdkEnum = !!enumName && !a.shadowed(enumName, n) &&
          (enumName === 'MixedMode' && !enumOrigin || enumOrigin === '@kit.ArkUI:MixedMode');
        const value = sdkEnum && ['All', 'None', 'Compatible'].includes(text(arg.name)) ? text(arg.name) : '未知';
        cfg?.mixed.add(value);
        if (value === '未知') a.missing(`${snapshot.file}：mixedMode 不是已解析的 SDK 枚举值`);
        if (value === 'All') a.add(snapshot, 'WEB-MIXED-MODE', 'Web mixedMode 设置为 All', '优先 HTTPS 并核对资源来源。', arg, 0.8);
      }
      if (root && name === 'fileAccess') cfg?.fileAccess.add(arg?.kind === k.TrueKeyword ? '开启' : arg?.kind === k.FalseKeyword ? '关闭' : '未知');
      if (isController && name === 'setPathAllowingUniversalAccess') {
        if (cfg) cfg.universal = true;
        if (arg?.kind === k.ArrayLiteralExpression && arg.elements.some((e: AstNode) => ['/', ''].includes(literal(e) ?? 'not-literal')))
          a.add(snapshot, 'WEB-UNIVERSAL-ACCESS', 'setPathAllowingUniversalAccess 包含根目录或空路径', '仅允许必要的沙箱子目录。', n, 0.8);
        else if (arg?.kind !== k.ArrayLiteralExpression) a.missing(`${snapshot.file}：通用访问路径不是字面量，范围未核验`);
      }
      if (name === 'javaScriptProxy' && root || name === 'registerJavaScriptProxy' && isController) {
        if (cfg) cfg.bridge = true;
        const proxyName = name === 'javaScriptProxy' ? literal(property(arg, 'name')) : literal(n.arguments?.[1]);
        const permission = name === 'javaScriptProxy' ? property(arg, 'permission') : n.arguments?.[4];
        if (!permission || literal(permission) === '') a.add(snapshot, 'WEB-JS-BRIDGE-PERMISSION', `${name} 未提供 permission 约束`,
          '为代理对象核对 URL/方法级 permission 并最小化暴露方法。', n, 0.75);
        if (name === 'registerJavaScriptProxy') registrations.push({ node: n, key, name: proxyName });
      }
      if (isController && name === 'deleteJavaScriptRegister' && literal(arg) !== undefined) deletions.add(`${key}:${literal(arg)}`);
    });
    for (const r of registrations) {
      if (r.name === undefined) a.missing(`${snapshot.file}：代理名称不是字面量，注销配对未核验`);
      else if (!deletions.has(`${r.key}:${r.name}`)) a.add(snapshot, 'WEB-JS-BRIDGE-DELETE-MISSING', '同一控制器/代理名称未见 deleteJavaScriptRegister 调用',
        '在代理不再使用时注销；静态配对不证明销毁路径实际执行。', r.node, 0.7);
    }
    const state = (values: Set<string>) => values.size === 1 ? [...values][0] : '未知';
    for (const cfg of configs.values()) rows.push([snapshot.file, cfg.bridge ? '有' : '未知', state(cfg.fileAccess), state(cfg.mixed), state(debug), cfg.universal ? '有' : '未知']);
  }
  a.section('Web 配置', ['源码', 'JSBridge', 'fileAccess', 'mixedMode', '调试', '通用访问'], rows);
  a.result.details.webSecurity = { files: new Set(rows.map(row => row[0])).size, findings: a.result.findings.length };
  a.result.details.scopeFiles = [...new Set([...rows.map(row => String(row[0])), ...a.result.findings.map(f => f.file)])];
  a.result.notes.push(`依据：${source}、${jsbridgeSource}、${networkSource}；表中未观察到的状态为未知，不推断默认关闭。`);
  a.result.notes.push('调用须有实际 Web 绑定或 SDK 导入身份；注销仅同控制器/字面量名称配对。未覆盖跨文件控制器别名、真实销毁路径、TLS/H5/运行时注入。');
}
