import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
const output = path.resolve('docs/ui-workbench-2026-10-30'), records = [];
function browser(...args) {
  const p = spawnSync('agent-browser', ['--session', 'ohmate-docs-final', '--json', ...args], { encoding: 'utf8' });
  assert.equal(p.status, 0, p.stderr || p.stdout);
  const r = JSON.parse(p.stdout); assert.equal(r.success, true, r.error);
  return r.data;
}
const evaluate = text => browser('eval', '-b', Buffer.from(text).toString('base64')).result;
browser('open', `file://${output}/components.html`);
for (const width of [260, 390, 760, 1440]) {
  browser('set', 'viewport', String(width), width === 1440 ? '900' : '844');
  evaluate('scrollTo(0,0)');
  const state = evaluate(`({
    width: innerWidth, overflow: document.documentElement.scrollWidth - innerWidth,
    titles: Array.from(document.querySelectorAll('main section h2')).map(n=>n.textContent),
    brokenLinks: Array.from(document.querySelectorAll('a[href^="#"]')).filter(a=>!document.getElementById(a.hash.slice(1))).length,
    scripts: document.scripts.length, externalResources: document.querySelectorAll('img,iframe,link,video').length,
    text: document.querySelector('main').innerText
  })`);
  assert.equal(state.overflow, 0); assert.equal(state.brokenLinks, 0);
  assert.equal(state.scripts, 0); assert.equal(state.externalResources, 0);
  for (const name of ['QualityCard', 'add', 'echo', 'format', 'scale', 'Tools.nested.double', 'Service.parse'])
    assert.ok(state.titles.includes(name));
  assert.equal((state.text.match(/编译通过/g) ?? []).length, 12);
  assert.match(state.text, /参数、事件与插槽/);
  records.push({ width, state: { ...state, text: undefined } });
  if ([390, 1440].includes(width)) browser('screenshot', path.join(output, `html-${width}.png`));
  const anchor = evaluate(`Array.from(document.querySelectorAll('nav a')).find(a=>a.textContent==='Tools.nested.double').hash`);
  browser('click', `nav a[href="${anchor}"]`);
  const target = evaluate(`({ hash: location.hash, top: document.getElementById(location.hash.slice(1)).getBoundingClientRect().top,
    headerBottom: document.querySelector('header').getBoundingClientRect().bottom })`);
  assert.equal(target.hash, anchor); assert.ok(target.top >= target.headerBottom, JSON.stringify(target));
  records.push({ width, target });
  evaluate(`document.getElementById('${anchor.slice(1)}').querySelector('a.back').click()`);
  assert.equal(evaluate('location.hash'), '#overview');
}
browser('close');
fs.writeFileSync(path.join(output, 'html-browser-result.json'), JSON.stringify({ status: 'passed', records,
  limitations: ['目录用实际点击；返回用浏览器DOM链接click，CLI坐标点击在长页面未可靠命中'] }, null, 2));
console.log('HTML目录/参数/12编译状态/锚点返回/260–1440px无溢出：passed');
