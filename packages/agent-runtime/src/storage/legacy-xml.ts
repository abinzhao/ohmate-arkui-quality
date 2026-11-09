interface Node { name: string; attributes: Record<string, string>; children: Node[] }

function entity(value: string): string {
  if (/[<&]/.test(value.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);/g, '')))
    throw Error('CONFIG_XML_ENTITY');
  return value.replace(/&([^;]+);/g, (_, code: string) => {
    const predefined: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    if (predefined[code] !== undefined) return predefined[code];
    const n = code.startsWith('#x') ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    if (!Number.isInteger(n) || !(n === 9 || n === 10 || n === 13 || n >= 32 && n <= 0x10ffff) ||
      n >= 0xd800 && n <= 0xdfff || n === 0xfffe || n === 0xffff) throw Error('CONFIG_XML_ENTITY');
    return String.fromCodePoint(n);
  });
}

/** 只接受 XmlSerializer 的有界元素/属性格式，不解析 DTD、外部实体或任意 XML 指令。 */
function parse(xml: string): Node {
  const document: Node = { name: '#document', attributes: {}, children: [] }, stack = [document];
  let offset = 0, count = 0;
  xml = xml.replace(/^\uFEFF/, '').replace(/^<\?xml\s+version=["']1\.0["'](?:\s+encoding=["']UTF-8["'])?\s*\?>/i, '');
  const tokens = /<!--[\s\S]*?-->|<\/?[A-Za-z_][\w.-]*(?:\s+[A-Za-z_][\w.-]*\s*=\s*(?:"[^"<]*"|'[^'<]*'))*\s*\/?>/g;
  for (const match of xml.matchAll(tokens)) {
    if (xml.slice(offset, match.index).trim() || ++count > 4096) throw Error('CONFIG_XML_FORMAT');
    offset = match.index + match[0].length;
    const token = match[0];
    if (token.startsWith('<!--')) {
      if (token.slice(4, -3).includes('--')) throw Error('CONFIG_XML_COMMENT');
      continue;
    }
    const name = /^<\/?([\w.-]+)/.exec(token)![1];
    if (token.startsWith('</')) {
      if (!/^<\/[\w.-]+\s*>$/.test(token) || stack.length === 1 || stack.pop()!.name !== name)
        throw Error('CONFIG_XML_NESTING');
      continue;
    }
    const attributes: Record<string, string> = Object.create(null);
    for (const attribute of token.matchAll(/([\w.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      if (Object.hasOwn(attributes, attribute[1])) throw Error('CONFIG_XML_DUPLICATE');
      attributes[attribute[1]] = entity(attribute[2] ?? attribute[3]);
    }
    const node: Node = { name, attributes, children: [] };
    stack.at(-1)!.children.push(node);
    if (!token.endsWith('/>')) stack.push(node);
    if (stack.length > 16) throw Error('CONFIG_XML_DEPTH');
  }
  if (xml.slice(offset).trim() || stack.length !== 1 || document.children.length !== 1 ||
    document.children[0].name !== 'project') throw Error('CONFIG_XML_FORMAT');
  return document.children[0];
}
function options(node: Node): Map<string, Node> {
  const result = new Map<string, Node>();
  for (const option of node.children.filter(child => child.name === 'option')) {
    const name = option.attributes.name;
    if (!name || result.has(name)) throw Error('CONFIG_XML_DUPLICATE');
    result.set(name, option);
  }
  return result;
}
function scalar(option: Node): string {
  if (option.children.length || option.attributes.value === undefined) throw Error('CONFIG_XML_VALUE');
  return option.attributes.value;
}
export function legacyXmlOptions(xml: string): Record<string, unknown> {
  const components = parse(xml).children.filter(node => node.name === 'component' && node.attributes.name === 'QualLensPreferences');
  if (components.length > 1) throw Error('CONFIG_XML_DUPLICATE');
  if (!components.length) return {};
  const fields = options(components[0]), result: Record<string, unknown> = {};
  for (const key of ['nodePath', 'endpoint', 'model', 'product', 'activeModelId', 'memory', 'buildMode', 'debugKitRequest']) {
    if (fields.has(key)) result[key] = scalar(fields.get(key)!);
  }
  for (const key of ['automatic', 'memoryEnabled', 'rulesEnabled']) {
    if (!fields.has(key)) continue;
    const value = scalar(fields.get(key)!);
    if (!['true', 'false'].includes(value)) throw Error('CONFIG_XML_BOOLEAN');
    result[key] = value === 'true';
  }
  const models = fields.get('models');
  if (models) {
    if (models.children.length !== 1 || models.children[0].name !== 'list') throw Error('CONFIG_XML_MODELS');
    result.models = models.children[0].children.map(model => {
      if (model.name !== 'ModelOptions') throw Error('CONFIG_XML_MODEL');
      const values = options(model), entry: Record<string, string> = {};
      for (const key of ['id', 'name', 'endpoint', 'model']) entry[key] = values.has(key) ? scalar(values.get(key)!) : '';
      return entry;
    });
  }
  // V1 wrote rules as a scalar body; the current Options shape serializes RuleOptions lists.
  // Accept both so a file produced by the newer IDE still migrates without discarding rules.
  for (const key of ['rules', 'globalRules'] as const) {
    const field = fields.get(key);
    if (!field) continue;
    if (field.children.length === 0) {
      if (key === 'rules') result.rules = scalar(field);
      continue;
    }
    if (field.children.length !== 1 || field.children[0].name !== 'list') throw Error('CONFIG_XML_RULES');
    const items = field.children[0].children;
    if (items.length > 64) throw Error('CONFIG_XML_RULES');
    result[key] = items.map(item => {
      if (item.name !== 'RuleOptions') throw Error('CONFIG_XML_RULE');
      const values = options(item), entry: Record<string, unknown> = {};
      for (const name of ['id', 'title', 'text']) if (values.has(name)) entry[name] = scalar(values.get(name)!);
      for (const name of ['enabled', 'builtin']) {
        if (!values.has(name)) continue;
        const value = scalar(values.get(name)!);
        if (!['true', 'false'].includes(value)) throw Error('CONFIG_XML_BOOLEAN');
        entry[name] = value === 'true';
      }
      return entry;
    });
  }
  return result;
}
