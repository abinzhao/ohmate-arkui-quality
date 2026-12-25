import { GovernanceAnalysis, record, list } from './model.js';
import type { AstNode } from '../parser.js';
import type { TextSnapshot } from '@quallens/contracts';
import { relativePath } from '../quality-inputs.js';

// Each row is serialized in details, the report table, and exported Markdown.
const MAX_ACCESSIBILITY_MATRIX_ROWS = 500;

export function analyzeAccessibility(a: GovernanceAnalysis) {
  const pages = new Set<string>();
  for (const { snapshot, ast } of a.sources) {
    const k = a.parser!.SyntaxKind;
    // 焦点遍历规则适用于任意组件，因此在类型过滤前收集 id 与 accessibilityNextFocusId。
    const focus = new Map<string, { next?: string; node: AstNode }>();
    a.walk(ast, n => {
      if (![k.CallExpression, k.EtsComponentExpression].includes(n.kind) || n.expression?.kind !== k.Identifier ||
        a.shadowed(n.expression.text, n)) return;
      const attributes = new Map<string, AstNode>(); let root = n;
      while (root.parent?.kind === k.PropertyAccessExpression && root.parent.expression === root) {
        const attribute = root.parent, call = attribute.parent;
        if (call?.kind !== k.CallExpression || call.expression !== attribute || typeof attribute.name?.text !== 'string') break;
        attributes.set(attribute.name.text, call);
        root = call;
      }
      const idValue = attributes.get('id')?.arguments?.[0];
      const nextValue = attributes.get('accessibilityNextFocusId')?.arguments?.[0];
      if (idValue?.kind === k.StringLiteral)
        focus.set(idValue.text, { next: nextValue?.kind === k.StringLiteral ? nextValue.text : undefined, node: nextValue ?? idValue });
      if (!['Button', 'Image', 'Text', 'TextInput', 'Checkbox', 'Toggle', 'SymbolGlyph'].includes(n.expression.text)) return;
      pages.add(snapshot.file);
      const name = n.expression.text, arg = n.arguments?.[0];
      const named = attributes.has('accessibilityText') || name === 'TextInput' ||
        name === 'Button' && (arg?.kind === k.StringLiteral && arg.text.trim() || arg?.kind === k.CallExpression && arg.expression?.getText() === '$r');
      if (!named && (attributes.has('onClick') || ['Checkbox', 'Toggle'].includes(name)))
        a.add(snapshot, 'A11Y-NAME-MISSING', `${name} 可交互节点未见明确的无障碍名称`,
          '补充有意义名称，或核对父级组合语义和子文本；用读屏实际确认，不为装饰图强加名称。', n, 0.7);
      for (const key of ['width', 'height']) {
        const value = attributes.get(key)?.arguments?.[0];
        if (attributes.has('onClick') && value?.kind === k.NumericLiteral && Number(value.text) < 40)
          a.add(snapshot, 'A11Y-TOUCH-REVIEW', `${name} 的 ${key} 小于40vp内部审查阈值`,
            '核对实际热区、设备类型和相邻控件间隔；此阈值不是平台硬限制。', value, 0.65);
      }
      const font = attributes.get('fontSize')?.arguments?.[0];
      if (font?.kind === k.StringLiteral && /(?:px|vp)$/.test(font.text))
        a.add(snapshot, 'A11Y-FONT-SCALE', '文本字号使用固定物理/布局单位', '核对字体缩放偏好，用大字号实测截断与可操作性。', font);
      for (const key of ['margin', 'padding', 'position', 'offset']) {
        const value = attributes.get(key)?.arguments?.[0];
        if (value?.kind === k.ObjectLiteralExpression && value.properties.some((p: AstNode) => ['left', 'right'].includes(p.name?.text)))
          a.add(snapshot, 'A11Y-RTL-REVIEW', `${key} 使用左右方向属性`, '在 RTL 语言核对方向语义；需要跟随语言时评估 start/end。', value, 0.6);
      }
    });
    for (const [id, item] of focus) {
      if (!item.next) continue;
      if (item.next === id)
        a.add(snapshot, 'A11Y-FOCUS-SELF-LOOP', `焦点遍历 id=${id} 指向自身`,
          '移除自指或改为下一个真实节点；用读屏确认遍历顺序。来源：harmonyos-accessibility-aging/SKILL.md「焦点与遍历」。', item.node, 0.85);
      else if (focus.get(item.next)?.next === id && id < item.next)
        a.add(snapshot, 'A11Y-FOCUS-CYCLE', `焦点遍历 id=${id} 与 id=${item.next} 互相指向，形成循环`,
          '改为单向遍历链；双向引用会让读屏焦点在两个节点间往返。来源：harmonyos-accessibility-aging/SKILL.md「焦点与遍历」。', item.node, 0.8);
    }
  }
  const groups = new Map<string, Map<string, { value: unknown; snapshot: TextSnapshot }>>();
  for (const snapshot of a.files) {
    const match = /^(.*)\/src\/main\/resources\/([^/]+)\/element\/[^/]+\.json$/.exec(snapshot.file);
    if (!match) continue;
    const value = a.json(snapshot); if (!value) continue;
    for (const type of ['string', 'color']) if (value[type] !== undefined) {
      const key = `${match[1]}:${match[2]}:${type}`, group = groups.get(key) ?? new Map();
      for (const raw of list(value[type])) {
        const item = record(raw);
        if (typeof item.name !== 'string') { a.missing(`${snapshot.file}：资源名不合法`); continue; }
        if (group.has(item.name)) a.add(snapshot, 'LOCALE-DUPLICATE-KEY', `资源 ${item.name} 重复定义`, '核对资源合并优先级并移除歧义。');
        group.set(item.name, { value: item.value, snapshot });
      }
      groups.set(key, group);
    }
  }
  const locales = new Set(a.input.requiredLocales ?? []);
  for (const key of groups.keys()) {
    const locale = key.split(':')[1]; if (locale !== 'base' && locale !== 'dark') locales.add(locale);
  }
  if (!locales.size) a.missing('未声明或发现目标语言；仅检查默认资源');
  const placeholders = (text: string) => {
    let implicit = 0;
    return [...text.replace(/%%/g, '').matchAll(/%(?:(\d+)\$)?([sdif])/g)]
      .map(m => `${m[1] ?? ++implicit}:${m[2]}`).sort().join(',');
  };
  for (const [key, base] of groups) if (key.endsWith(':base:string')) {
    const owner = key.slice(0, -':base:string'.length);
    for (const locale of locales) {
      const translated = groups.get(`${owner}:${locale}:string`);
      for (const [name, entry] of base) {
        const counterpart = translated?.get(name);
        if (!counterpart || typeof counterpart.value !== 'string' || !counterpart.value.trim())
          a.add(entry.snapshot, 'LOCALE-MISSING', `${locale} 缺少字符串 ${name}`, '系统回退默认语言不代表翻译完整，补充目标语言后实测。');
        else if (typeof entry.value === 'string' && placeholders(entry.value) !== placeholders(counterpart.value))
          a.add(counterpart.snapshot, 'LOCALE-PLACEHOLDERS', `${locale}/${name} 的占位符参数与默认语言不一致`, '核对参数顺序、类型和数量；显式位置参数可以重新排序。');
      }
    }
  }
  for (const [key, base] of groups) if (key.endsWith(':base:color')) {
    const dark = groups.get(key.replace(':base:', ':dark:'));
    for (const [name, entry] of base) if (typeof entry.value === 'string' && entry.value.startsWith('#') && !dark?.has(name))
      a.add(entry.snapshot, 'A11Y-DARK-REVIEW', `固定颜色 ${name} 未见深色覆盖`, '核对设计意图和真机对比度；允许有意保持不变的颜色。', undefined, 0.65);
  }
  const languages = [...new Set(['base', ...locales])], themes = ['light', 'dark'];
  const fonts = ['standard', 'large'], inputs = ['touch', 'keyboard', 'screen-reader'];
  const { matrixDevice: device, matrixSource: requested } = a.input;
  const source = requested === undefined ? undefined : relativePath(requested);
  const selected = source !== undefined || device !== undefined;
  const declarations = new Map<string, string>();
  for (const snapshot of a.files) {
    const match = /^(.*)\/src\/main\/module\.json5$/.exec(snapshot.file);
    if (match) declarations.set(match[1], snapshot.file);
  }
  const types = new Map<string, unknown[]>();
  const declarationFor = (page: string): string | undefined => {
    const owner = page.split('/src/')[0], file = declarations.get(owner);
    if (!file || !device) return file;
    if (!types.has(file)) {
      const snapshot = a.files.find(item => item.file === file);
      const module = snapshot ? a.json(snapshot)?.module as { deviceTypes?: unknown } | undefined : undefined;
      types.set(file, Array.isArray(module?.deviceTypes) ? module.deviceTypes : []);
    }
    return types.get(file)?.includes(device === 'pc' ? '2in1' : device === 'foldable' ? 'phone' : device) ? file : undefined;
  };
  if (device !== undefined && !['phone', 'foldable', 'tablet', 'pc'].includes(device))
    throw Error('INPUT: matrixDevice 应为 phone、foldable、tablet 或 pc');
  const selectedPages = [...pages].sort().filter(page => (source === undefined || page === source) &&
    (!device || declarationFor(page) !== undefined));
  const dimensions = languages.length * themes.length * fonts.length * inputs.length;
  const matrixTotal = selectedPages.length * dimensions;
  const offset = selected ? a.input.matrixOffset ?? 0 : 0;
  const limit = selected ? a.input.matrixLimit ?? 50 : MAX_ACCESSIBILITY_MATRIX_ROWS;
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > MAX_ACCESSIBILITY_MATRIX_ROWS)
    throw Error('INPUT: 体验矩阵分页范围无效');
  const matrix: { page: string; locale: string; theme: string; font: string; input: string; status: 'unverified' }[] = [];
  // 直接求页内坐标，不为大工程先分配全量体验矩阵。
  for (let index = offset; index < Math.min(offset + limit, matrixTotal); index++) {
    const page = selectedPages[Math.floor(index / dimensions)];
    let rest = index % dimensions;
    const input = inputs[rest % inputs.length]; rest = Math.floor(rest / inputs.length);
    const font = fonts[rest % fonts.length]; rest = Math.floor(rest / fonts.length);
    const theme = themes[rest % themes.length]; rest = Math.floor(rest / themes.length);
    matrix.push({ page, locale: languages[rest], theme, font, input, status: 'unverified' });
  }
  if (!selected && matrixTotal > matrix.length)
    a.missing(`体验矩阵共 ${matrixTotal} 项，仅展示 ${matrix.length} 项，另有 ${matrixTotal - matrix.length} 项未展示`);
  const end = offset + matrix.length;
  a.result.details = { matrix, matrixTotal, ...(selected ? { matrixPage: {
    total: matrixTotal, offset, end, nextOffset: end < matrixTotal ? end : null, device, source,
    rows: matrix.map(row => ({ ...row, ...(device ? { device, declaration: declarationFor(row.page) } : {}) })),
    basis: device === 'foldable' ? 'phone 声明仅用于列出折叠屏待验用例' : '源码与模块设备声明；每行仍待设备核验'
  } } : {}) };
  if (selected && !matrixTotal) a.missing('所选页面和设备没有匹配的体验用例');
  a.section('体验核对矩阵', ['页面', '语言', '主题', '字体', '输入', '状态'],
    matrix.map(m => [m.page, m.locale, m.theme, m.font, m.input, '待确认']));
  a.missing('静态检查不能证明读屏顺序、焦点移动、真实对比度和RTL布局；需要在 DevEco/设备执行体验矩阵');
}
