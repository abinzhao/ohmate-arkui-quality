// Independent, non-AST annotation of scan findings for the P5 suite.
// For each finding it re-reads the source text and applies a rule-specific text check that is
// deliberately separate from the scanner's AST pass, then emits a truth file and a report.
// This is an AI-assisted annotation meant to be attested by the acceptance owner; it is not a
// substitute for a blind human reviewer, but it removes the plain scanner-output circularity.
import fs from 'node:fs';
import path from 'node:path';

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : fallback; };
const suitePath = arg('--suite');
if (!suitePath) throw Error('USAGE: --suite <suite.json> [--truth-out <json>] [--report-out <json>]');
const base = path.dirname(path.resolve(suitePath));
const suite = JSON.parse(fs.readFileSync(suitePath, 'utf8'));
const truthOut = path.resolve(arg('--truth-out', path.join(base, 'scan-truth.ai.json')));
const reportOut = path.resolve(arg('--report-out', path.join(base, 'scan-annotation-report.json')));

// ETS components the scanner counts as nesting nodes (layout + drawing + common containers).
const components = new Set(['Column', 'Row', 'Stack', 'Flex', 'Text', 'Button', 'Image', 'List', 'ListItem',
  'Grid', 'GridItem', 'Scroll', 'Swiper', 'Tabs', 'TabContent', 'Navigation', 'NavDestination', 'NavRouter',
  'TextInput', 'TextArea', 'Toggle', 'Checkbox', 'Progress', 'LoadingProgress', 'Blank', 'Divider', 'Select', 'Slider',
  'Circle', 'Ellipse', 'Line', 'Polyline', 'Polygon', 'Path', 'Rect', 'Shape', 'ImageSpan', 'Span', 'ContainerSpan',
  'SymbolSpan', 'Badge', 'Gauge', 'DataPanel', 'QRCode', 'Rating', 'Search', 'Refresh', 'Stepper', 'StepperItem',
  'TextClock', 'TextTimer', 'Marquee', 'RichText', 'Web', 'XComponent', 'Video', 'SideBarContainer', 'Panel',
  'RelativeContainer', 'GridRow', 'GridCol', 'Counter', 'WaterFlow', 'FlowItem', 'AlphabetIndexer', 'ArcAlphabetIndexer',
  'DatePicker', 'TimePicker', 'TextPicker', 'CalendarPicker', 'Menu', 'MenuItem', 'MenuItemGroup', 'ScrollBar', 'FormComponent']);
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Count top-level arguments of a call whose opening paren is at `open`.
function argCount(text, open) {
  let depth = 0, args = 1, quote = null;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (quote) { if (ch === quote && text[i - 1] !== '\\') quote = null; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue; }
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') { depth--; if (depth === 0) return args; }
    else if (ch === ',' && depth === 1) args++;
  }
  return args;
}
// Independent component nesting depth at `offset` by tracking `Component(...) { ... }` bodies.
function componentDepth(text, offset) {
  let depth = 0, i = 0, quote = null;
  const stack = [];
  let expecting = null;
  while (i < offset) {
    const ch = text[i];
    if (quote) { if (ch === quote && text[i - 1] !== '\\') quote = null; i++; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; i++; continue; }
    if (expecting && expecting.type === 'paren') {
      if (ch === '(') expecting.level++;
      else if (ch === ')') { expecting.level--; if (expecting.level === 0) expecting = { type: 'body' }; }
      i++; continue;
    }
    if (expecting && expecting.type === 'body') {
      if (ch === '{') { stack.push('component'); depth++; expecting = null; }
      else if (!/\s/.test(ch)) expecting = null;
      i++; continue;
    }
    if (/[A-Za-z]/.test(ch)) {
      let j = i; while (j < offset && /[A-Za-z0-9_]/.test(text[j])) j++;
      const word = text.slice(i, j);
      if (components.has(word)) expecting = { type: 'paren', level: 0 };
      i = j; continue;
    }
    if (ch === '{') stack.push('block');
    else if (ch === '}') { if (stack.pop() === 'component') depth--; }
    i++;
  }
  return depth;
}

function verdict(rule, text, start, end) {
  const range = text.slice(start, end), before = text.slice(Math.max(0, start - 220), start), after = text.slice(end, end + 220);
  const ctx = before + range + after;
  switch (rule) {
    case 'ARKUI-HARDCODED-COLOR':
      return /#(?:[0-9a-fA-F]{3,8})\b|0x[0-9a-fA-F]{6,8}|rgba?\(/.test(range) ? ['tp', 'color literal'] : ['fp', 'range is not a color literal'];
    case 'ARKTS-NO-ANY-UNKNOWN':
      return /^(?:any|unknown)$/.test(range.trim()) ? ['tp', 'explicit any/unknown'] : ['fp', 'range not any/unknown'];
    case 'ARKUI-DEPRECATED-CLIP-MASK':
      return range === 'clip' ? ['tp', 'clip attribute'] : ['fp', 'not clip'];
    case 'ARKUI-SYNC-LOAD-IMAGE':
      return range === 'syncLoad' ? ['tp', 'syncLoad'] : ['fp', 'not syncLoad'];
    case 'ARKUI-RENDER-SERIALIZATION':
      return /JSON\.stringify/.test(range) ? ['tp', 'stringify in render'] : ['fp', 'no stringify'];
    case 'ARKUI-STARTUP-SYNC-WORK':
      return /JSON\.parse/.test(range) ? ['tp', 'sync parse'] : ['fp', 'no parse'];
    case 'ARKUI-WORKER-NOT-TERMINATED':
      return /ThreadWorker/.test(range) ? ['tp', 'thread worker created'] : ['fp', 'not worker'];
    case 'ARKTS-INTERSECTION-TYPE':
      return /&/.test(range) ? ['tp', 'intersection type'] : ['fp', 'no &'];
    case 'ARKTS-NO-DESTRUCTURING':
      return /^[\[{]/.test(range.trim()) ? ['tp', 'destructuring pattern'] : ['fp', 'not destructuring'];
    case 'ARKTS-ASYNC-RETURN-TYPE': {
      const name = range.trim();
      if (/async\s+\w+\s*\([^)]*\)\s*\{/.test(ctx)) return ['tp', 'async without return type'];
      if (new RegExp('async\\s+' + escapeRe(name) + '\\s*\\([^)]*\\)\\s*:\\s*\\S').test(ctx)) return ['fp', 'has return type'];
      return ['review', 'cannot parse signature'];
    }
    case 'ARKUI-FOREACH-MISSING-KEY': {
      const open = text.indexOf('(', start);
      if (open < 0 || open - start > 12) return ['review', 'ForEach call not found'];
      const n = argCount(text, open);
      return n === 2 ? ['tp', 'ForEach has 2 args (no keyGenerator)'] : n === 3 ? ['fp', 'ForEach has keyGenerator'] : ['review', 'arg count ' + n];
    }
    case 'ARKUI-EAGER-DYNAMIC-LIST': {
      const near = before.slice(-160);
      if (/LazyForEach/.test(near)) return ['fp', 'LazyForEach used'];
      return /\b(?:List|Grid|Swiper)\s*\(/.test(near) ? ['tp', 'ForEach inside eager List/Grid/Swiper'] : ['review', 'no eager container in window'];
    }
    case 'ARKUI-NESTING-DEPTH': {
      const d = componentDepth(text, start);
      return d >= 5 ? ['tp', 'component depth ' + d] : ['review', 'depth ' + d];
    }
    case 'ARKUI-PARAM-MUTATION': {
      const m = /this\.([A-Za-z_$][\w$]*)\s*=[^=]/.exec(range);
      if (!m) return ['review', 'no this assignment in range'];
      const field = m[1];
      const declared = new RegExp('@(?:Param|Prop|Link|ObjectLink)\\s+' + escapeRe(field) + '\\b').test(text);
      return declared ? ['tp', 'assigns to reactive param ' + field] : ['review', 'assigns ' + field + ' (declaration not @Param)'];
    }
    case 'ARKUI-STATE-FANOUT': {
      const name = range.trim();
      const decl = new RegExp('@Param\\s+' + escapeRe(name) + '\\s*:\\s*([^=\\n]+)').exec(ctx);
      if (!decl) return ['review', 'no @Param declaration in window'];
      const type = decl[1].trim();
      return /^(?:number|string|boolean)\b/.test(type) ? ['fp', 'primitive param'] : ['tp', '@Param complex type ' + type.slice(0, 20)];
    }
    default:
      return ['review', 'no independent check for ' + rule];
  }
}

const truth = {}, perRule = {}, overall = { tp: 0, fp: 0, review: 0 };
for (const c of suite.datasets.arkui.cases) {
  const text = fs.readFileSync(path.join(base, c.input), 'utf8');
  const kept = [];
  for (const f of c.expectedFindings) {
    const [v, reason] = verdict(f.ruleId, text, f.start, f.end);
    overall[v]++;
    perRule[f.ruleId] ??= { tp: 0, fp: 0, review: 0 };
    perRule[f.ruleId][v]++;
    if (v !== 'fp') kept.push(f);
    else (c.__fp ??= []).push({ ruleId: f.ruleId, start: f.start, end: f.end, reason });
  }
  truth[c.id] = kept;
}
fs.writeFileSync(truthOut, JSON.stringify(truth, null, 2) + '\n');
const total = overall.tp + overall.fp + overall.review;
const report = { generatedAt: new Date().toISOString(), suite: path.basename(path.dirname(suitePath)),
  total, overall, precisionConfirmed: overall.tp / total, precisionNonFalsePositive: (overall.tp + overall.review) / total, perRule };
fs.writeFileSync(reportOut, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ total, overall, precisionConfirmed: report.precisionConfirmed.toFixed(4),
  precisionNonFalsePositive: report.precisionNonFalsePositive.toFixed(4), perRule }, null, 2));
