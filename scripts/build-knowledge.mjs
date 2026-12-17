import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { build } from 'esbuild';
import { loadKnowledgeSources } from './knowledge-sources.mjs';

export async function buildKnowledge(root, out) {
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
  const snapshot = await loadKnowledgeSources(root);
  const inventory = snapshot.inventory;
  for (const source of snapshot.sources) {
    const evaluationExposure = heldOut(source.text, source.hash);
    if (evaluationExposure) exposed += source.paths.length;
    bytes += Buffer.byteLength(source.text) * source.paths.length;
    documents += source.paths.length;
    sources.set(source.hash, { ...source, evaluationExposure });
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
  // HarmonyOS capability guides are official detection and log-specification references.
  const capabilities = path.join(root, 'packages/core/resources/official/capabilities');
  const capabilityCatalog = JSON.parse(await fs.readFile(path.join(capabilities, 'sources.json'), 'utf8'));
  if (!Array.isArray(capabilityCatalog)) throw Error('KNOWLEDGE_OFFICIAL_PATH');
  const capabilitySeen = new Set();
  for (const item of capabilityCatalog) {
    if (!/^[a-z0-9_-]+$/.test(item.slug) || capabilitySeen.has(item.slug) ||
      item.url !== `https://developer.huawei.com/consumer/cn/doc/doccenter-capabilities/${item.slug}`)
      throw Error('KNOWLEDGE_OFFICIAL_PATH');
    capabilitySeen.add(item.slug);
    const file = path.join(capabilities, `${item.slug}.json`);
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
    const relative = `official/capabilities/${item.slug}.md`;
    sources.set(`official:${hash}`, { paths: [relative], hash, kind: 'official-capability-reference',
      url: item.url, acquiredAt: item.acquiredAt, versionScope: item.versionScope,
      evaluationExposure, body: gzipSync(text, { level: 9 }).toString('base64') });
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
    const hash = digest(text), relative = `official/best-practices/${item.slug}.md`;
    if (capture.url !== item.url || capture.title !== item.title || capture.textHash !== hash || item.textHash !== hash ||
      !Number.isFinite(Date.parse(item.acquiredAt))) throw Error('KNOWLEDGE_OFFICIAL_HASH');
    const decodingIssues = Array.isArray(capture.decodingIssues) ? capture.decodingIssues : undefined;
    if (decodingIssues && (!decodingIssues.length || decodingIssues.some(issue =>
      !issue || issue.path !== relative || !/^[a-f0-9]{64}$/.test(issue.rawHash)))) throw Error('KNOWLEDGE_OFFICIAL_BODY');
    const evaluationExposure = holdout.urls.includes(item.url) || heldOut(text, hash);
    if (evaluationExposure) exposed++;
    bytes += Buffer.byteLength(text);
    if (Buffer.byteLength(text) > 4 * 1024 * 1024 || bytes > 100 * 1024 * 1024) throw Error('KNOWLEDGE_SIZE');
    sources.set(`official:${hash}`, { paths: [relative], hash,
      kind: 'official-reference', url: item.url, acquiredAt: item.acquiredAt, evaluationExposure,
      ...(decodingIssues ? { decodingIssues } : {}), body: gzipSync(text, { level: 9 }).toString('base64') });
    documents++;
  }
  // Index the screenshot section of the existing, attributed review snapshot.
  const appGallery = path.join(root, 'packages/core/resources/official/appgallery');
  const galleryCatalog = JSON.parse(await fs.readFile(path.join(appGallery, 'sources.json'), 'utf8'));
  const gallery = galleryCatalog.find(item => item.name === 'app-info');
  if (gallery?.slug !== 'app-info-20261109' ||
    gallery.url !== 'https://developer.huawei.com/consumer/cn/forum/topic/0208214242209847008' ||
    !Number.isFinite(Date.parse(gallery.acquiredAt))) throw Error('KNOWLEDGE_APPGALLERY_SOURCE');
  const galleryFile = path.join(appGallery, 'text', `${gallery.slug}.md`);
  if (!(await fs.lstat(galleryFile)).isFile()) throw Error('KNOWLEDGE_OFFICIAL_FILE');
  const article = await fs.readFile(galleryFile, 'utf8');
  if (digest(article) !== gallery.textHash || article.includes('\uFFFD')) throw Error('KNOWLEDGE_OFFICIAL_HASH');
  const section = /^TOP2：应用截图不符合规范[^\n]*\n[\s\S]*?(?=^TOP3：)/m.exec(article)?.[0].trimEnd();
  if (!section) throw Error('KNOWLEDGE_APPGALLERY_SECTION');
  const galleryText = `# AppGallery 截图：应用市场审核参考\n\n${section}\n`;
  const galleryHash = digest(galleryText);
  const galleryExposure = holdout.urls.includes(gallery.url) || heldOut(article, gallery.textHash) || heldOut(galleryText, galleryHash);
  if (galleryExposure) exposed++;
  bytes += Buffer.byteLength(galleryText);
  sources.set(`official:${galleryHash}`, { paths: [`official/appgallery/${gallery.slug}-screenshots.md`], hash: galleryHash,
    kind: 'official-reference', url: gallery.url, acquiredAt: gallery.acquiredAt, evaluationExposure: galleryExposure,
    versionScope: '华为开发者论坛审核经验；摘录截图小节，当前提交要求以审核指南和 AGC 规格为准。',
    text: galleryText });
  documents++;

  // Curated API26/AppAnalyzer/Skill/design/community summaries with explicit URLs and boundaries.
  const policy = path.join(root, 'packages/core/resources/official/policy');
  const policyCatalog = JSON.parse(await fs.readFile(path.join(policy, 'sources.json'), 'utf8'));
  if (!Array.isArray(policyCatalog) || !policyCatalog.length) throw Error('KNOWLEDGE_POLICY_SOURCE');
  for (const item of policyCatalog) {
    if (!/^[a-z0-9-]+$/.test(item.slug) ||
      !/^https:\/\/(developer\.huawei\.com|device\.harmonyos\.com)\//.test(item.url) ||
      typeof item.title !== 'string' || !item.title.trim() || typeof item.versionScope !== 'string' || !item.versionScope.trim() ||
      item.versionScope.length > 500 || !Number.isFinite(Date.parse(item.acquiredAt))) throw Error('KNOWLEDGE_POLICY_SOURCE');
    const file = path.join(policy, `${item.slug}.json`);
    if (!(await fs.lstat(file)).isFile()) throw Error('KNOWLEDGE_POLICY_FILE');
    const capture = JSON.parse(await fs.readFile(file, 'utf8')), text = capture.text;
    if (typeof text !== 'string' || text.includes('\uFFFD')) throw Error('KNOWLEDGE_POLICY_BODY');
    const hash = digest(text), relative = `official/policy/${item.slug}.md`;
    if (capture.url !== item.url || capture.title !== item.title || capture.textHash !== hash || item.textHash !== hash ||
      capture.acquiredAt !== item.acquiredAt || capture.versionScope !== item.versionScope) throw Error('KNOWLEDGE_POLICY_HASH');
    const evaluationExposure = holdout.urls.includes(item.url) || heldOut(text, hash);
    if (evaluationExposure) exposed++;
    bytes += Buffer.byteLength(text);
    if (Buffer.byteLength(text) > 4 * 1024 * 1024 || bytes > 100 * 1024 * 1024) throw Error('KNOWLEDGE_SIZE');
    sources.set(`official:${hash}`, { paths: [relative], hash, kind: 'official-reference', url: item.url,
      acquiredAt: item.acquiredAt, versionScope: item.versionScope, evaluationExposure,
      body: gzipSync(text, { level: 9 }).toString('base64') });
    documents++;
  }

  // OpenHarmony captures are supplements, not version-verified HarmonyOS SDK documentation.
  const openHarmony = path.join(root, 'packages/core/resources/official/openharmony');
  const supplementCatalog = JSON.parse(await fs.readFile(path.join(openHarmony, 'sources.json'), 'utf8'));
  if (!Array.isArray(supplementCatalog)) throw Error('KNOWLEDGE_OFFICIAL_PATH');
  for (const item of supplementCatalog) {
    const errorReference = /^errorcode-[a-z0-9-]+$/.test(item.slug) &&
      /^https:\/\/gitee\.com\/openharmony\/docs\/raw\/master\/zh-cn\/application-dev\/reference\/apis-[a-z0-9-]+\/errorcode-[a-z0-9-]+\.md$/.test(item.url) &&
      item.url.split('/').at(-1) === `${item.slug}.md`;
    const onCreateReference = item.slug === 'uiability-oncreate' &&
      item.url === 'https://raw.githubusercontent.com/openharmony/docs/master/zh-cn/application-dev/reference/apis-ability-kit/js-apis-app-ability-uiAbility.md';
    if (seen.has(item.slug) || (!errorReference && !onCreateReference)) throw Error('KNOWLEDGE_OFFICIAL_PATH');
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
  if (!documents) throw Error('KNOWLEDGE_EMPTY');
  const module = await build({ entryPoints: [path.join(root, 'packages/core/src/knowledge-search.ts')],
    bundle: true, write: false, platform: 'node', format: 'esm', target: 'node22' });
  const { buildKnowledgeSearch, packKnowledgeSearch } = await import(`data:text/javascript;base64,${Buffer.from(module.outputFiles[0].text).toString('base64')}`);
  const records = [...sources.values()].map(({ body, ...source }) =>
    ({ ...source, text: source.text ?? gunzipSync(Buffer.from(body, 'base64')).toString('utf8') }));
  const search = packKnowledgeSearch(buildKnowledgeSearch(records));
  // 问题目录与 API 词表在构建期算好：运行时不需解压全部正文即可检索错误码。
  const issueModule = await build({ entryPoints: [path.join(root, 'packages/core/src/knowledge-issues.ts')],
    bundle: true, write: false, platform: 'node', format: 'esm', target: 'node22' });
  const { extractIssues, apiTermsFromJson, parseKnowledgeJson, packKnowledgeIssues } =
    await import(`data:text/javascript;base64,${Buffer.from(issueModule.outputFiles[0].text).toString('base64')}`);
  const issues = [];
  const serialized = records.map(({ text, ...source }) => {
    const warnings = [];
    let apiTerms;
    if (source.paths[0].endsWith('/api_chain.json') && !source.decodingIssues?.length) {
      try { apiTerms = apiTermsFromJson(parseKnowledgeJson(text, source.paths[0], warnings)); } catch { apiTerms = undefined; }
    }
    if (!source.decodingIssues?.length) issues.push(...extractIssues(source, text, warnings));
    return { ...source, body: gzipSync(text, { level: 9 }).toString('base64'), ...(apiTerms?.length ? { apiTerms } : {}) };
  });
  const issuesPacked = packKnowledgeIssues(issues);
  const pack = await build({ entryPoints: [path.join(root, 'packages/core/src/knowledge-pack.ts')],
    bundle: true, write: false, platform: 'node', format: 'esm', target: 'node22' });
  const { encodeIndexedKnowledge } = await import(`data:text/javascript;base64,${Buffer.from(pack.outputFiles[0].text).toString('base64')}`);
  const data = encodeIndexedKnowledge({ schemaVersion: '1.0', inventory, sources: serialized, issues: issuesPacked, search });
  await fs.writeFile(path.join(out, 'knowledge.json.gz'), data);
  console.log(`知识资料 ${documents} 份，去重 ${sources.size} 份，压缩 ${data.length} bytes；${inventory.skills.length} 个资料目录；${exposed} 份原保留来源现已暴露，禁止用于独立验收`);
}
