import { CORE_VERSION, contentHash } from '@ohmate/contracts';
import { relativePath, type ExtensionBundle } from '../extensions/bundle.js';
import { readArchive } from './zip.js';
import type { MarketSkill } from './client.js';

const FILE_LIMIT = 32768, FILES = 256, TOTAL = 4 * 1024 * 1024, REFERENCES = 32;
const kept = /\.(?:md|txt|toml|json)$/i;
const semver = /^\d+\.\d+\.\d+$/;

export interface SkillArchive { enName: string; name: string; version: string; description: string; repository: string; digest: string }

/** Market skill ids become extension ids; invalid ids are rejected instead of silently rewritten. */
export function marketSkillId(enName: string): string {
  const value = enName.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 63);
  if (!/^[a-z0-9][a-z0-9-]{1,63}$/.test(value)) throw Error('MARKET_SKILL_ID');
  return value;
}
function frontMatter(document: string): Record<string, string> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(document);
  if (!match) return {};
  const result: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const field = /^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.+)$/.exec(line);
    if (field) result[field[1].toLowerCase()] = field[2].replace(/^["']|["']$/g, '').trim();
  }
  return result;
}
function source(value: string): string {
  return /^https?:\/\/[^\s]{1,480}$/.test(value) ? value : 'https://matrix.openharmony.cn/#/skillSquare?tag=HMOS';
}
/** Convert a market skill archive into the declarative extension bundle the runtime already validates. */
export function buildSkillBundle(meta: SkillArchive, archive: Buffer): ExtensionBundle {
  const files = readArchive(archive), id = marketSkillId(meta.enName);
  const entry = [...files.keys()].find(name => !name.includes('/') && name.toLowerCase() === 'skill.md');
  if (!entry) throw Error('MARKET_SKILL_ENTRY');
  const decode = new Map<string, string>();
  for (const [name, content] of files) {
    if (!kept.test(name)) continue;
    try { relativePath(name); } catch { continue; }
    if (content.length > FILE_LIMIT) continue;
    try { decode.set(name, new TextDecoder('utf-8', { fatal: true }).decode(content)); } catch { continue; }
  }
  const body = decode.get(entry);
  if (!body) throw Error('MARKET_SKILL_ENTRY');
  const front = frontMatter(body);
  const references = [...decode.keys()].filter(name => name !== entry && /\.md$/i.test(name)).sort()
    .slice(0, REFERENCES).map(name => ({ path: name, contentHash: contentHash(decode.get(name)!) }));
  const ordered = [entry, ...references.map(reference => reference.path),
    ...[...decode.keys()].filter(name => name !== entry && !references.some(reference => reference.path === name)).sort()];
  const bundled: Record<string, string> = {};
  let total = 0;
  for (const name of ordered) {
    if (Object.keys(bundled).length >= FILES) break;
    const content = decode.get(name)!, size = Buffer.byteLength(content);
    if (total + size > TOTAL) continue;
    bundled[name] = content;
    total += size;
  }
  return {
    schemaVersion: 1,
    manifest: {
      schemaVersion: 1, id, version: semver.test(meta.version) ? meta.version : '1.0.0',
      name: (front.name || meta.name || id).slice(0, 100),
      source: source(meta.repository), license: 'NOASSERTION',
      skills: [{
        id, version: semver.test(meta.version) ? meta.version : '1.0.0',
        name: (front.name || meta.name || id).slice(0, 100),
        description: (front.description || meta.description || meta.name || id).slice(0, 1000),
        source: `market:${meta.enName}@${meta.version}`, contentHash: contentHash(body), entry,
        references, requiredTools: [], compatibility: { runtime: CORE_VERSION }
      }],
      mcpServers: [], tools: []
    },
    files: bundled
  };
}
