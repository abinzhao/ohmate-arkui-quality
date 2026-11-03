import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { build } from 'esbuild';

export async function buildKnowledge(root, out) {
  const skills = path.resolve(process.env.OHMATE_SKILLS_ROOT ?? path.join(root, '../.trae/skills'));
  const sources = new Map();
  const bestPractices = path.join(root, 'packages/core/resources/official/best-practices');
  const holdout = JSON.parse(await fs.readFile(path.join(bestPractices, 'holdout-exclusions.json'), 'utf8'));
  if (holdout.schemaVersion !== '1.0' || ['urls', 'sourceHashes', 'codeHashes', 'windowHashes'].some(key =>
    !Array.isArray(holdout[key]) || holdout[key].some(value => typeof value !== 'string'))) throw Error('KNOWLEDGE_HOLDOUT_SCHEMA');
  const heldHashes = new Set(holdout.sourceHashes), codeHashes = new Set(holdout.codeHashes), windows = new Set(holdout.windowHashes);
  const digest = text => createHash('sha256').update(text).digest('hex');
  const heldOut = (text, hash) => {
    if (heldHashes.has(hash)) return true;
    for (const block of text.matchAll(/^```[^\n]*\n([\s\S]*?)^```[ \t]*$/gm)) {
      if (codeHashes.has(digest(block[1].replace(/\s+/g, '')))) return true;
      const lines = block[1].split('\n').map(line => line.replace(/\s+/g, '')).filter(Boolean);
      for (let i = 0; i + 8 <= lines.length; i++)
        if (windows.has(digest(lines.slice(i, i + 8).join('')))) return true;
    }
    return false;
  };
  let documents = 0, bytes = 0, exposed = 0;
  const inventory = { skills: [], skipped: [], evaluationPolicy: 'full-reference-corpus; previously held sources are exposed and cannot qualify as independent' };
  const walk = async dir => {
    for (const entry of (await fs.readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(dir, entry.name);
      const relative = path.relative(skills, file).replaceAll('\\', '/');
      if (entry.isSymbolicLink() || ['node_modules', '.git', 'build', 'linter-cache', '__pycache__'].includes(entry.name)) {
        inventory.skipped.push({ path: relative, reason: entry.isSymbolicLink() ? 'symbolic-link' : 'dependency-or-generated' });
        continue;
      }
      if (entry.isDirectory()) await walk(file);
      else if (entry.isFile() && /(?:^|\/)(?:[^/]*_index|INDEX|stage-catalog-[^/]+)\.json$/.test(relative)) {
        inventory.skipped.push({ path: relative, reason: 'generated-navigation-index; original-documents-included' });
      } else if (entry.isFile() && (entry.name.endsWith('.md') ||
        /\/(?:references|docs|text|assets|examples)\//.test(relative) && /\.(json|txt|ets|ts|cpp|h|js)$/.test(entry.name))) {
        const buffer = await fs.readFile(file);
        if (buffer.length > 4 * 1024 * 1024) throw Error(`KNOWLEDGE_SIZE: ${path.relative(skills, file)}`);
        const text = buffer.toString('utf8'), hash = createHash('sha256').update(text).digest('hex');
        const decodingIssues = buffer.equals(Buffer.from(text)) ? [] :
          [{ path: relative, rawHash: createHash('sha256').update(buffer).digest('hex') }];
        const evaluationExposure = heldOut(text, hash);
        if (evaluationExposure) exposed++;
        bytes += buffer.length;
        if (bytes > 100 * 1024 * 1024) throw Error('KNOWLEDGE_SIZE');
        const kind = /^(?:SUB_)?SKILL\.md$/.test(entry.name) ? 'skill-guidance' :
          !entry.name.endsWith('.md') ? /\/(?:error_codes|api_chain)\.json$/.test(relative) ? 'diagnostic-reference' : 'supporting-example' :
            relative.includes('/docs/') ? 'bundled-reference' : 'skill-reference';
        const existing = sources.get(hash);
        if (existing) {
          existing.paths.push(relative);
          if (decodingIssues.length) existing.decodingIssues = [...(existing.decodingIssues ?? []), ...decodingIssues];
          if (kind === 'skill-guidance') existing.kind = kind;
        }
        else sources.set(hash, { paths: [relative], hash, kind, evaluationExposure,
          ...(decodingIssues.length ? { decodingIssues } : {}), body: gzipSync(text, { level: 9 }).toString('base64') });
        documents++;
      } else if (entry.isFile()) inventory.skipped.push({ path: relative, reason: 'operational-code-config-or-binary' });
    }
  };
  for (const entry of (await fs.readdir(skills, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isDirectory() && !entry.isSymbolicLink()) {
      inventory.skills.push(entry.name);
      await walk(path.join(skills, entry.name));
    }
  }
  // These captures were reviewed one URL at a time; only the exact hashed article body is evidence.
  const official = path.join(root, 'packages/core/resources/official/deveco');
  const catalog = JSON.parse(await fs.readFile(path.join(official, 'sources.json'), 'utf8'));
  for (const item of catalog) {
    if (!/^ide-[a-z0-9-]+$/.test(item.slug) ||
      item.url !== `https://developer.huawei.com/consumer/cn/doc/doccenter-deveco-studio/${item.slug}`)
      throw Error('KNOWLEDGE_OFFICIAL_PATH');
    const capture = JSON.parse(await fs.readFile(path.join(official, `${item.slug}.json`), 'utf8'));
    const text = capture.text, hash = createHash('sha256').update(text).digest('hex');
    if (capture.url !== item.url || capture.title !== item.title || capture.textHash !== hash || item.textHash !== hash)
      throw Error('KNOWLEDGE_OFFICIAL_HASH');
    bytes += Buffer.byteLength(text);
    if (Buffer.byteLength(text) > 4 * 1024 * 1024 || bytes > 100 * 1024 * 1024) throw Error('KNOWLEDGE_SIZE');
    const relative = `official/deveco/${item.slug}.md`;
    sources.set(`official:${hash}`, { paths: [relative], hash, kind: 'official-reference',
      url: item.url, acquiredAt: item.acquiredAt, body: gzipSync(text, { level: 9 }).toString('base64') });
    documents++;
  }
  const practiceCatalog = JSON.parse(await fs.readFile(path.join(bestPractices, 'sources.json'), 'utf8'));
  const seen = new Set();
  for (const item of practiceCatalog) {
    if (!/^bpta-[a-z0-9_-]+$/.test(item.slug) || seen.has(item.slug) ||
      !/^https:\/\/developer\.huawei\.com\/consumer\/cn\/doc\/doccenter-(app-quality|app-security|engineering-tools|multi-device)\/bpta-[a-z0-9_-]+$/.test(item.url) ||
      item.url.split('/').at(-1) !== item.slug) throw Error('KNOWLEDGE_OFFICIAL_PATH');
    seen.add(item.slug);
    const file = path.join(bestPractices, `${item.slug}.json`);
    if (!(await fs.lstat(file)).isFile()) throw Error('KNOWLEDGE_OFFICIAL_FILE');
    const capture = JSON.parse(await fs.readFile(file, 'utf8')), text = capture.text;
    if (typeof text !== 'string') throw Error('KNOWLEDGE_OFFICIAL_BODY');
    const hash = digest(text);
    if (capture.url !== item.url || capture.title !== item.title || capture.textHash !== hash || item.textHash !== hash ||
      !Number.isFinite(Date.parse(item.acquiredAt))) throw Error('KNOWLEDGE_OFFICIAL_HASH');
    const evaluationExposure = holdout.urls.includes(item.url) || heldOut(text, hash);
    if (evaluationExposure) exposed++;
    bytes += Buffer.byteLength(text);
    if (Buffer.byteLength(text) > 4 * 1024 * 1024 || bytes > 100 * 1024 * 1024) throw Error('KNOWLEDGE_SIZE');
    sources.set(`official:${hash}`, { paths: [`official/best-practices/${item.slug}.md`], hash,
      kind: 'official-reference', url: item.url, acquiredAt: item.acquiredAt, evaluationExposure, body: gzipSync(text, { level: 9 }).toString('base64') });
    documents++;
  }
  // OpenHarmony captures are supplements, not version-verified HarmonyOS SDK documentation.
  const openHarmony = path.join(root, 'packages/core/resources/official/openharmony');
  const supplementCatalog = JSON.parse(await fs.readFile(path.join(openHarmony, 'sources.json'), 'utf8'));
  if (!Array.isArray(supplementCatalog)) throw Error('KNOWLEDGE_OFFICIAL_PATH');
  for (const item of supplementCatalog) {
    if (item.slug !== 'errorcode-data-rdb' || seen.has(item.slug) ||
      item.url !== 'https://gitee.com/openharmony/docs/raw/master/zh-cn/application-dev/reference/apis-arkdata/errorcode-data-rdb.md')
      throw Error('KNOWLEDGE_OFFICIAL_PATH');
    seen.add(item.slug);
    const file = path.join(openHarmony, `${item.slug}.json`);
    if (!(await fs.lstat(file)).isFile()) throw Error('KNOWLEDGE_OFFICIAL_FILE');
    const capture = JSON.parse(await fs.readFile(file, 'utf8')), text = capture.text;
    if (typeof text !== 'string' || text.includes('\uFFFD')) throw Error('KNOWLEDGE_OFFICIAL_BODY');
    const hash = digest(text);
    if (capture.url !== item.url || capture.title !== item.title || capture.textHash !== hash || item.textHash !== hash ||
      capture.acquiredAt !== item.acquiredAt || !Number.isFinite(Date.parse(item.acquiredAt)) ||
      typeof item.versionScope !== 'string' || !item.versionScope.trim() || item.versionScope.length > 500 ||
      capture.versionScope !== item.versionScope) throw Error('KNOWLEDGE_OFFICIAL_HASH');
    const evaluationExposure = holdout.urls.includes(item.url) || heldOut(text, hash);
    if (evaluationExposure) exposed++;
    bytes += Buffer.byteLength(text);
    if (Buffer.byteLength(text) > 4 * 1024 * 1024 || bytes > 100 * 1024 * 1024) throw Error('KNOWLEDGE_SIZE');
    sources.set(`official:${hash}`, { paths: [`official/openharmony/${item.slug}.md`], hash,
      kind: 'openharmony-reference', url: item.url, acquiredAt: item.acquiredAt, versionScope: item.versionScope,
      evaluationExposure, body: gzipSync(text, { level: 9 }).toString('base64') });
    documents++;
  }
  if (!documents) throw Error('KNOWLEDGE_EMPTY: 请设置 OHMATE_SKILLS_ROOT');
  const module = await build({ entryPoints: [path.join(root, 'packages/core/src/knowledge-search.ts')],
    bundle: true, write: false, platform: 'node', format: 'esm', target: 'node22' });
  const { buildKnowledgeSearch, packKnowledgeSearch } = await import(`data:text/javascript;base64,${Buffer.from(module.outputFiles[0].text).toString('base64')}`);
  // Source text is already supported by schema1; compressing the whole corpus avoids double-gzip/base64 overhead.
  const records = [...sources.values()].map(({ body, ...source }) =>
    ({ ...source, text: gunzipSync(Buffer.from(body, 'base64')).toString('utf8') }));
  const search = packKnowledgeSearch(buildKnowledgeSearch(records));
  const data = gzipSync(JSON.stringify({ schemaVersion: '1.0', inventory, sources: records, search }), { level: 9 });
  if (data.length > 24 * 1024 * 1024) throw Error('KNOWLEDGE_BUNDLE_SIZE');
  await fs.writeFile(path.join(out, 'knowledge.json.gz'), data);
  console.log(`知识资料 ${documents} 份，去重 ${sources.size} 份，压缩 ${data.length} bytes；${inventory.skills.length} 个技能；${exposed} 份原保留来源现已暴露，禁止用于独立验收`);
}
