import fs from 'node:fs/promises';
import path from 'node:path';

/** 键集合必须与声明完全一致；未知字段不能进入受管事务。 */
export function exact(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('RUNTIME_ARGUMENT');
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) if (!keys.includes(key)) throw Error('RUNTIME_ARGUMENT');
  return record;
}
/** 原子替换后同步父目录，使真实断电边界与文件写入一致。 */
export async function syncParent(file: string): Promise<void> {
  const handle = await fs.open(path.dirname(file), 'r');
  try { await handle.sync(); } finally { await handle.close(); }
}
