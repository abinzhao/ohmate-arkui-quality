import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';

const hash = data => createHash('sha256').update(data).digest('hex');
const limit = 100 * 1024 * 1024;
const sourceDirectory = root => path.join(root, 'packages/core/resources/knowledge');
const safePath = value => typeof value === 'string' && value.length > 0 && !value.includes('\\') &&
  !value.startsWith('/') && !value.split('/').some(part => !part || part === '.' || part === '..');
const lfsPointer = text => text.startsWith('version https://git-lfs.github.com/spec/v1');
const kinds = new Set(['skill-guidance', 'diagnostic-reference', 'supporting-example', 'bundled-reference', 'skill-reference']);

export async function loadKnowledgeSources(root) {
  const directory = sourceDirectory(root);
  const manifest = JSON.parse(await fs.readFile(path.join(directory, 'manifest.json'), 'utf8'));
  const bytes = await fs.readFile(path.join(directory, 'skills.json.gz'));
  if (manifest.schemaVersion !== 1 || manifest.file !== 'skills.json.gz' ||
    bytes.length > 24 * 1024 * 1024 || hash(bytes) !== manifest.sha256) throw Error('KNOWLEDGE_SOURCE_HASH');
  const data = JSON.parse(gunzipSync(bytes, { maxOutputLength: limit }));
  if (data.schemaVersion !== 1 || !Array.isArray(data.sources) || !data.sources.length ||
    !Array.isArray(data.inventory?.skills) || !Array.isArray(data.inventory?.skipped) || !Array.isArray(data.rawSources) ||
    !Array.isArray(manifest.licenses) || manifest.licenses.some(item =>
      !safePath(item.path) || typeof item.text !== 'string' || hash(item.text) !== item.sha256) ||
    data.inventory.skills.some(name => !safePath(name) || name.includes('/')) ||
    data.inventory.skipped.some(item => !safePath(item.path) || typeof item.reason !== 'string') ||
    manifest.sources !== data.sources.length || manifest.skills !== data.inventory.skills.length)
    throw Error('KNOWLEDGE_SOURCE_SCHEMA');
  const hashes = new Set(), paths = new Set();
  const damaged = new Map();
  let documents = 0, textBytes = 0;
  for (const source of data.sources) {
    if (typeof source.text !== 'string' || Buffer.byteLength(source.text) > 4 * 1024 * 1024 ||
      lfsPointer(source.text) || hash(source.text) !== source.hash || hashes.has(source.hash) ||
      !kinds.has(source.kind) || !Array.isArray(source.paths) || !source.paths.length ||
      source.paths.some(name => !safePath(name) || paths.has(name))) throw Error('KNOWLEDGE_SOURCE_CONTENT');
    hashes.add(source.hash);
    for (const name of source.paths) paths.add(name);
    if (source.decodingIssues !== undefined) {
      if (!Array.isArray(source.decodingIssues)) throw Error('KNOWLEDGE_SOURCE_ENCODING');
      for (const issue of source.decodingIssues) {
        if (!source.paths.includes(issue.path) || damaged.has(issue.path)) throw Error('KNOWLEDGE_SOURCE_ENCODING');
        damaged.set(issue.path, { hash: issue.rawHash, text: source.text });
      }
    }
    documents += source.paths.length;
    textBytes += Buffer.byteLength(source.text) * source.paths.length;
  }
  if (textBytes > limit || manifest.documents !== documents || manifest.textBytes !== textBytes)
    throw Error('KNOWLEDGE_SOURCE_SIZE');
  for (const raw of data.rawSources) {
    const expected = damaged.get(raw.path);
    if (!expected || typeof raw.base64 !== 'string') throw Error('KNOWLEDGE_SOURCE_ENCODING');
    const original = Buffer.from(raw.base64, 'base64');
    if (hash(original) !== expected.hash || original.toString('utf8') !== expected.text ||
      original.equals(Buffer.from(expected.text))) throw Error('KNOWLEDGE_SOURCE_ENCODING');
    damaged.delete(raw.path);
  }
  if (damaged.size) throw Error('KNOWLEDGE_SOURCE_ENCODING');
  return data;
}

// Only this explicit maintenance command reads an external import directory.
export async function importKnowledgeSources(root, skills) {
  skills = await fs.realpath(skills);
  const sources = new Map();
  const inventory = { skills: [], skipped: [],
    evaluationPolicy: 'full-reference-corpus; previously held sources are exposed and cannot qualify as independent' };
  const licenses = [];
  const rawSources = [];
  let documents = 0, textBytes = 0;
  const walk = async dir => {
    for (const entry of (await fs.readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(dir, entry.name);
      const relative = path.relative(skills, file).replaceAll('\\', '/');
      if (entry.isSymbolicLink() || ['node_modules', '.git', 'build', 'linter-cache', '__pycache__'].includes(entry.name)) {
        inventory.skipped.push({ path: relative, reason: entry.isSymbolicLink() ? 'symbolic-link' : 'dependency-or-generated' });
      } else if (entry.isDirectory()) await walk(file);
      else if (entry.isFile()) {
        if (/^licen[cs]e(?:\.[\w-]+)?$/i.test(entry.name)) {
          const text = await fs.readFile(file, 'utf8');
          if (Buffer.byteLength(text) > 1024 * 1024 || lfsPointer(text)) throw Error(`KNOWLEDGE_LICENSE: ${relative}`);
          licenses.push({ path: relative, sha256: hash(text), text });
        }
        if (/(?:^|\/)(?:[^/]*_index|INDEX|stage-catalog-[^/]+)\.json$/.test(relative)) {
          inventory.skipped.push({ path: relative, reason: 'generated-navigation-index; original-documents-included' });
        } else if (entry.name.endsWith('.md') ||
          /\/(?:references|docs|text|assets|examples)\//.test(relative) && /\.(json|txt|ets|ts|cpp|h|js)$/.test(entry.name)) {
          const buffer = await fs.readFile(file), text = buffer.toString('utf8');
          if (lfsPointer(text)) throw Error(`KNOWLEDGE_LFS_POINTER: ${relative}`);
          if (buffer.length > 4 * 1024 * 1024) throw Error(`KNOWLEDGE_SIZE: ${relative}`);
          const digest = hash(text);
          const decodingIssues = buffer.equals(Buffer.from(text)) ? [] : [{ path: relative, rawHash: hash(buffer) }];
          if (decodingIssues.length) rawSources.push({ path: relative, base64: buffer.toString('base64') });
          textBytes += Buffer.byteLength(text);
          if (textBytes > limit) throw Error('KNOWLEDGE_SIZE');
          const kind = /^(?:SUB_)?SKILL\.md$/.test(entry.name) ? 'skill-guidance' :
            !entry.name.endsWith('.md') ? /\/(?:error_codes|api_chain)\.json$/.test(relative) ? 'diagnostic-reference' : 'supporting-example' :
              relative.includes('/docs/') ? 'bundled-reference' : 'skill-reference';
          const existing = sources.get(digest);
          if (existing) {
            existing.paths.push(relative);
            if (decodingIssues.length) existing.decodingIssues = [...(existing.decodingIssues ?? []), ...decodingIssues];
            if (kind === 'skill-guidance') existing.kind = kind;
          } else sources.set(digest, { paths: [relative], hash: digest, kind,
            ...(decodingIssues.length ? { decodingIssues } : {}), text });
          documents++;
        } else inventory.skipped.push({ path: relative, reason: 'operational-code-config-or-binary' });
      }
    }
  };
  for (const entry of (await fs.readdir(skills, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isDirectory() && !entry.isSymbolicLink()) {
      inventory.skills.push(entry.name);
      await walk(path.join(skills, entry.name));
    }
  }
  if (!documents) throw Error('KNOWLEDGE_EMPTY');
  const data = gzipSync(JSON.stringify({ schemaVersion: 1, inventory, sources: [...sources.values()], rawSources }), { level: 9 });
  const directory = sourceDirectory(root);
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(directory, 'skills.json.gz'), data);
  await fs.writeFile(path.join(directory, 'manifest.json'), JSON.stringify({
    schemaVersion: 1, file: 'skills.json.gz', sha256: hash(data), documents, sources: sources.size,
    skills: inventory.skills.length, textBytes,
    provenance: 'Imported reference text and examples; original relative paths and content hashes are retained in the snapshot.',
    license: 'Third-party material retains upstream terms. See NOTICE and README.md; no blanket Apache-2.0 relicensing.',
    licenses
  }, null, 2) + '\n');
  await loadKnowledgeSources(root);
  console.log(`知识源快照：${inventory.skills.length} 个来源目录，${documents} 条路径，${sources.size} 份正文，${data.length} bytes`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  if (process.argv.length !== 4 || process.argv[2] !== '--import-sources')
    throw Error('用法：pnpm knowledge:import <资料目录>');
  await importKnowledgeSources(path.resolve(import.meta.dirname, '..'), process.argv[3]);
}
