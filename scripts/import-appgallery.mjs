import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

// 仅维护固定官方来源。新快照按日期版本保存，普通构建不运行浏览器或联网。
const rows = [
  ['value', '0201206192415036916'], ['homogeneity', '0203208799677262255'],
  ['user-rights', '0201211195735638814'], ['app-info', '0208214242209847008'],
  ['privacy', '0203216472487348064'], ['release', '0201218124295377819']
];
const root = path.resolve(import.meta.dirname, '../packages/core/resources/official/appgallery');
const acquiredAt = new Date().toISOString();
const version = acquiredAt.slice(0, 10).replaceAll('-', '');
const browser = (...args) => {
  const result = spawnSync('agent-browser', ['--session', 'appgallery-sources', ...args], {
    encoding: 'utf8', timeout: 40000, maxBuffer: 1024 * 1024
  });
  if (result.status !== 0) throw Error(`SOURCE_BROWSER: ${result.stderr?.slice(0, 500)}`);
  return result.stdout;
};
await fs.mkdir(path.join(root, 'text'), { recursive: true });
const sources = [];
try {
  for (const [name, topic] of rows) {
    const url = `https://developer.huawei.com/consumer/cn/forum/topic/${topic}`;
    browser('open', url);
    browser('wait', '--fn', 'document.querySelector(".cke-article")?.innerText.length > 500');
    const response = JSON.parse(browser('--json', 'eval',
      '({title:document.querySelector("h1").innerText,text:document.querySelector(".cke-article").innerText,links:Array.from(document.querySelectorAll(".cke-article a")).map(a=>({text:a.innerText,url:a.href}))})'));
    const data = response.data?.result ?? response.data ?? response;
    const article = typeof data === 'string' ? JSON.parse(data) : data;
    if (typeof article.text !== 'string' || article.text.length < 500) throw Error('SOURCE_BODY_MISSING');
    const text = `# ${article.title}\n\n${article.text}\n\n原文链接：\n` +
      article.links.map(link => `${link.text}: ${link.url}`).join('\n') + '\n';
    const slug = `${name}-${version}`;
    // wx 保留旧版，阻止重复导入静默改写。
    await fs.writeFile(path.join(root, 'text', `${slug}.md`), text, { flag: 'wx' });
    sources.push({ slug, name, url, title: article.title, acquiredAt,
      textHash: createHash('sha256').update(text).digest('hex') });
    console.log(`${name}: ${text.length} characters`);
  }
  await fs.writeFile(path.join(root, `sources-${version}.json`), JSON.stringify(sources, null, 2) + '\n', { flag: 'wx' });
  await fs.writeFile(path.join(root, 'sources.json'), JSON.stringify(sources, null, 2) + '\n');
} finally { browser('close'); }
