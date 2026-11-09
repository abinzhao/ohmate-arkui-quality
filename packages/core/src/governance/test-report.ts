import { contentHash } from '@quallens/contracts';
import { record, string } from './model.js';
import { relativePath } from '../quality-inputs.js';

interface XmlNode { tag: string; attributes: Record<string, string>; children: XmlNode[] }
/** Bounded JUnit subset. DTDs and external entities are never resolved. Malformed reports fail closed. */
function junitXml(text: string): XmlNode {
  const fail = () => { throw Error('GOVERNANCE_JUNIT_XML'); };
  if (Buffer.byteLength(text) > 8 * 1024 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(text)) fail();
  const entity = (s: string): string => s.replace(/&([^;]*);|&/g, (full, name: string | undefined) => {
    const fixed: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    if (name && Object.hasOwn(fixed, name)) return fixed[name];
    if (name && /^#(?:x[0-9a-fA-F]+|\d+)$/.test(name)) {
      const code = name[1] === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      if (code === 9 || code === 10 || code === 13 || code >= 32 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff))
        return String.fromCodePoint(code);
    }
    return fail() as never;
  });
  const root: XmlNode = { tag: '', attributes: {}, children: [] }, stack = [root];
  const tokens = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?xml\s[^?]*\?>|<\/?[A-Za-z_][^<>]*>|[^<]+/gy;
  let offset = 0, count = 0, declaration = false;
  while (offset < text.length) {
    tokens.lastIndex = offset;
    const match = tokens.exec(text); if (!match || ++count > 100000) fail();
    const token = match![0]; offset = tokens.lastIndex;
    if (token.startsWith('<!--')) continue;
    if (token.startsWith('<?')) {
      if (declaration || root.children.length || stack.length !== 1) fail();
      declaration = true; continue;
    }
    if (token.startsWith('<![CDATA[')) { if (stack.length === 1) fail(); continue; }
    if (!token.startsWith('<')) {
      if (stack.length === 1 && token.trim()) fail();
      entity(token); continue;
    }
    if (token.startsWith('</')) {
      const close = /^<\/([A-Za-z_][\w.:-]*)\s*>$/.exec(token);
      if (!close || stack.length === 1 || stack.pop()!.tag !== close[1]) fail();
      continue;
    }
    const open = /^<([A-Za-z_][\w.:-]*)([\s\S]*?)(\/?)>$/.exec(token); if (!open) fail();
    const node: XmlNode = { tag: open![1], attributes: Object.create(null), children: [] };
    let rest = open![2];
    while (rest.trim()) {
      const attribute = /^\s+([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(rest);
      if (!attribute || Object.hasOwn(node.attributes, attribute[1])) fail();
      node.attributes[attribute![1]] = entity(attribute![2] ?? attribute![3]);
      rest = rest.slice(attribute![0].length);
    }
    if (stack.length > 64) fail();
    stack.at(-1)!.children.push(node);
    if (!open![3]) stack.push(node);
  }
  if (stack.length !== 1 || root.children.length !== 1 || !['testsuites', 'testsuite'].includes(root.children[0].tag)) fail();
  return root.children[0];
}

export function nativeTestReport(value: unknown) {
  const report = record(value);
  if (report.format !== 'junit' || typeof report.text !== 'string' || report.contentHash !== contentHash(report.text))
    throw Error('GOVERNANCE_JUNIT_IDENTITY');
  const files = record(report.suiteFiles ?? {}), root = junitXml(report.text);
  const cases: { file: string; suite: string; name: string; status: string }[] = [];
  const visit = (node: XmlNode, parentSuite = ''): number => {
    const a = node.attributes, suite = node.tag === 'testsuite' ? a.name ?? parentSuite : parentSuite;
    if (node.tag === 'testcase') {
      const source = a.file ?? files[a.classname ?? suite];
      if (typeof source !== 'string') throw Error('GOVERNANCE_JUNIT_SOURCE');
      const status = node.children.some(c => ['failure', 'error'].includes(c.tag)) || a.result === 'false' ? 'failed' :
        node.children.some(c => c.tag === 'skipped') || a.result === 'skipped' ? 'skipped' :
          ['notrun', 'disabled'].includes(a.status) || a.result === 'suppressed' ? 'not-run' : 'passed';
      if (a.status !== undefined && !['run', 'notrun', 'disabled', 'passed'].includes(a.status)) throw Error('GOVERNANCE_JUNIT_STATUS');
      if (cases.length >= 20000) throw Error('GOVERNANCE_JUNIT_LIMIT');
      cases.push({ file: relativePath(source), suite: a.classname || suite || '(unnamed)', name: string(a.name), status });
      return 1;
    }
    if (!['testsuites', 'testsuite'].includes(node.tag)) return 0;
    const total = node.children.reduce((sum, c) => sum + visit(c, suite), 0);
    if (a.tests !== undefined && (!/^\d+$/.test(a.tests) || Number(a.tests) !== total)) throw Error('GOVERNANCE_JUNIT_COUNT');
    return total;
  };
  visit(root);
  return { cases, origin: { format: 'junit', contentHash: report.contentHash, file: report.file ?? null } };
}
