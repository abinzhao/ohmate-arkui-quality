import fs from 'node:fs';
import path from 'node:path';

const ENTRY = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/u;

function parse(text) {
  const values = new Map();
  for (const raw of text.split(/\r?\n/u)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const match = ENTRY.exec(line);
    if (!match) continue;
    const name = match[1];
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
      value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/u, '').trim();
    values.set(name, value);
  }
  return values;
}

/**
 * Read the ignored repository-root `.constant` file.
 * A non-empty environment variable always wins over the file.
 * Values are never logged by this module.
 */
export function loadLocalConfig(root) {
  const file = path.join(root, '.constant');
  let values = new Map();
  try {
    values = parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return {
    file,
    has: name => values.has(name),
    get(name) {
      const env = process.env[name];
      if (typeof env === 'string' && env.trim() !== '') return env.trim();
      return (values.get(name) ?? '').trim();
    },
    source(name) {
      const env = process.env[name];
      if (typeof env === 'string' && env.trim() !== '') return `env:${name}`;
      return values.get(name)?.trim() ? `file:.constant#${name}` : 'missing';
    }
  };
}

/** First non-empty value, preserving the caller's precedence order. */
export function first(...values) {
  for (const value of values)
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
  return '';
}
