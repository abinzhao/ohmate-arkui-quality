import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

// Takes previously retrieved official captures, never executes their code.
const [captureDir, outputDir] = process.argv.slice(2).map(value => path.resolve(value));
if (!captureDir || !outputDir) throw Error('Usage: prepare-dataset.mjs CAPTURES OUTPUT');
const repo = path.resolve(import.meta.dirname, '../../..');
const official = path.join(repo, 'packages/core/resources/official/best-practices');
const sha = text => createHash('sha256').update(text).digest('hex');
const normalize = text => text.replace(/\s+/g, '');
const catalog = JSON.parse(await fs.readFile(path.join(captureDir, 'sources.json'), 'utf8'));
const held = new Set(['bpta-best-practices-long-list', 'bpta-component-nesting-optimization',
  'bpta-lazyforeach-optimization', 'bpta-waterflow-performance-optimization', 'bpta-improve_grid_performance',
  'bpta-swiper_high_performance_development_guide', 'bpta-application-latency-optimization-cases',
  'bpta-scenario-stability-jscrash', 'bpta-scenario-stability-cppcrash']);
const exclusions = { schemaVersion: '1.0', reason: 'Public-source holdout candidates, not independently reviewed acceptance data',
  urls: [], sourceHashes: [], codeHashes: [], windowHashes: [] };
const cases = [], knowledge = [], seen = new Set();
await fs.mkdir(outputDir, { recursive: true });
await fs.mkdir(path.join(outputDir, 'inputs'), { recursive: true });
await fs.mkdir(path.join(outputDir, 'evidence'), { recursive: true });
for (const item of catalog) {
  if (!/^bpta-[a-z0-9_-]+$/.test(item.slug) ||
    !/^https:\/\/developer\.huawei\.com\/consumer\/cn\/doc\/doccenter-(app-quality|app-security|engineering-tools|multi-device)\/bpta-[a-z0-9_-]+$/.test(item.url))
    throw Error('SOURCE_URL');
  const capture = JSON.parse(await fs.readFile(path.join(captureDir, `${item.slug}.json`), 'utf8'));
  if (capture.url !== item.url || sha(capture.text) !== item.textHash || capture.textHash !== item.textHash) throw Error('SOURCE_HASH');
  if (!held.has(item.slug)) {
    await fs.writeFile(path.join(official, `${item.slug}.json`), JSON.stringify(capture, null, 2) + '\n');
    knowledge.push(item); continue;
  }
  exclusions.urls.push(item.url); exclusions.sourceHashes.push(item.textHash);
  await fs.writeFile(path.join(outputDir, 'evidence', `${item.slug}.json`), JSON.stringify(capture, null, 2) + '\n');
  let ordinal = 0;
  for (const block of capture.text.matchAll(/^```([^\n]*)\n([\s\S]*?)^```[ \t]*$/gm)) {
    const body = block[2], language = block[1].trim(), bodyHash = sha(body);
    if (normalize(body).length >= 80) exclusions.codeHashes.push(sha(normalize(body)));
    const lines = body.split('\n').map(line => normalize(line)).filter(Boolean);
    for (let n = 0; n + 8 <= lines.length; n++) {
      const window = lines.slice(n, n + 8).join('');
      if (window.length >= 120) exclusions.windowHashes.push(sha(window));
    }
    const isCrash = item.slug.includes('stability');
    // Short error messages are not full crash evidence. Preserve the original multi-line fault log.
    if (isCrash ? !/(Stacktrace:|Fault thread info:|Reason:Signal)/i.test(body) :
      !/\b(struct|@Component|build\s*\(|ForEach|LazyForEach|Column\s*\()/m.test(body)) continue;
    if (seen.has(bodyHash)) continue;
    seen.add(bodyHash); ordinal++;
    const task = isCrash ? 'crash' : 'scan', id = `${task}-${item.slug.slice(5)}-${ordinal}`;
    const before = capture.text.slice(0, block.index);
    const sections = [...before.matchAll(/^(#{1,3}) (.+)$/gm)].slice(-4).map(m => m[2]);
    const sourceOffset = block.index + block[0].indexOf('\n') + 1;
    const sourceLine = capture.text.slice(0, sourceOffset).split('\n').length;
    const extension = isCrash ? 'log' : 'ets.txt';
    const input = `inputs/${id}.${extension}`;
    await fs.writeFile(path.join(outputDir, input), body);
    cases.push({ id, task, input, inputHash: bodyHash,
      provenance: { url: item.url, sourceHash: item.textHash, acquiredAt: item.acquiredAt,
        independent: false, contamination: ['PUBLIC_DOCUMENT_EXAMPLE', 'MODEL_PRETRAINING_EXPOSURE_UNKNOWN',
          'LOCAL_KNOWLEDGE_OVERLAP_REQUIRES_REVIEW'], reviewerId: '', reviewedAt: '', truthHash: '' },
      annotation: {
        status: 'pending-independent-review', origin: 'verbatim-public-document',
        sourceFile: `evidence/${item.slug}.json`, sourceLine, sourceOffset, sourceLength: body.length,
        language, sections, hypothesis: sections.join(' / '),
        contextBefore: before.slice(-1600),
        contextAfter: capture.text.slice(block.index + block[0].length, block.index + block[0].length + 1600),
        completeness: isCrash ? 'Original documented log; runtime/build/source context must be checked' :
          'Original snippet; dependencies and full-file scan ranges require review',
        required: isCrash ? ['independentReviewer', 'rootCauseTaxonomy', 'sourceContext', 'negativeOrAmbiguousControls'] :
          ['independentReviewer', 'completeSourceContext', 'allFindingRanges', 'negativeControls', 'ruleIdMapping']
      } });
  }
}
for (const key of ['urls', 'sourceHashes', 'codeHashes', 'windowHashes']) exclusions[key] = [...new Set(exclusions[key])].sort();
await fs.writeFile(path.join(official, 'sources.json'), JSON.stringify(knowledge, null, 2) + '\n');
await fs.writeFile(path.join(official, 'holdout-exclusions.json'), JSON.stringify(exclusions, null, 2) + '\n');
const dataset = { schemaVersion: '1.0', id: 'quallens-public-holdout-candidates-20261102',
  frozenAt: null, createdAt: new Date().toISOString(), status: 'candidate-not-acceptance',
  authorIds: ['quallens-rule-author'], cases };
await fs.writeFile(path.join(outputDir, 'dataset.json'), JSON.stringify(dataset, null, 2) + '\n');
await fs.writeFile(path.join(outputDir, 'source-index.json'), JSON.stringify(catalog, null, 2) + '\n');
await fs.writeFile(path.join(outputDir, 'holdout-exclusions.json'), JSON.stringify(exclusions, null, 2) + '\n');
await fs.writeFile(path.join(outputDir, 'review.csv'), '\uFEFFid,task,source_url,source_line,status,reviewer,expected_pattern,notes\n' +
  cases.map(c => [c.id, c.task, c.provenance.url, c.annotation.sourceLine, c.annotation.status, '', '', '']
    .map(v => `"${String(v).replaceAll('"', '""')}"`).join(',')).join('\n') + '\n');
console.log(JSON.stringify({ knowledgeSources: knowledge.length, heldOutSources: held.size,
  scanCandidates: cases.filter(c => c.task === 'scan').length, crashCandidates: cases.filter(c => c.task === 'crash').length,
  eligibleIndependentCases: 0, outputDir }, null, 2));
