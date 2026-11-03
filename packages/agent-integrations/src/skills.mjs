import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

const hash = value => createHash('sha256').update(value).digest('hex');
/** Build-time packer: the same authored workflows ship to Runtime and external Agent adapters. */
export async function buildBuiltinSkills(root, version) {
  const metadata = JSON.parse(await fs.readFile(path.join(root, 'catalog.json'), 'utf8'));
  const files = Object.create(null), skills = [];
  if (!Array.isArray(metadata) || metadata.length !== 7) throw Error('BUILTIN_SKILL_CATALOG');
  for (const item of metadata) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item.id)) throw Error('BUILTIN_SKILL_NAME');
    const entry = `${item.id}/SKILL.md`, references = [];
    for (const relative of [entry, ...(item.references ?? []).map(name => `${item.id}/references/${name}`)]) {
      if (relative.split('/').some(part => !/^[A-Za-z0-9_.-]+$/.test(part) || part === '..' || part === '.'))
        throw Error('BUILTIN_SKILL_PATH');
      let file = root;
      for (const segment of relative.split('/')) {
        file = path.join(file, segment);
        if ((await fs.lstat(file)).isSymbolicLink()) throw Error('BUILTIN_SKILL_SYMLINK');
      }
      const bytes = await fs.readFile(file);
      if (bytes.length > 32768) throw Error('BUILTIN_SKILL_SIZE');
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      files[relative] = text;
      if (relative !== entry) references.push({ path: relative, contentHash: hash(bytes) });
    }
    const match = /^---\nname: ([a-z0-9-]+)\ndescription: ([^\n]+)\n---\n([\s\S]+)$/.exec(files[entry]);
    if (!match || match[1] !== item.id || /: |[<>]|TODO/.test(match[2]) || !match[3].trim())
      throw Error('BUILTIN_SKILL_FRONTMATTER');
    skills.push({ id: item.id, version, name: match[1], description: match[2], source: 'builtin:ohmate',
      contentHash: hash(files[entry]), entry, references, requiredTools: item.requiredTools,
      compatibility: { runtime: version } });
  }
  return { schemaVersion: 1, skills, files };
}
