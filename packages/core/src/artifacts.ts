import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

export type ManagedArtifactRole = 'manifest' | 'markdown' | 'html' | 'json' | 'svg' | 'screenshot' | 'logo' | 'code';

export interface ManagedArtifact {
  id: string;
  role: ManagedArtifactRole;
  name: string;
  path: string;
  contentType: string;
  contentHash: string;
  bytes: number;
  variantId?: string;
}

export interface ManagedArtifactInput {
  name: string;
  role: ManagedArtifactRole;
  contentType: string;
  content: string | Buffer;
  variantId?: string;
}

export interface ManagedArtifactSet {
  root: string;
  artifacts: ManagedArtifact[];
}

const MAX_ARTIFACT_BYTES = 32 * 1024 * 1024;
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,160}$/;

function safeName(value: string): string {
  if (!SAFE_NAME.test(value) || value.includes('..')) throw Error('ARTIFACT_NAME');
  return value;
}

async function ordinaryDirectory(parent: string, name: string): Promise<string> {
  const target = path.join(parent, name);
  await fs.mkdir(target, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
  const stat = await fs.lstat(target);
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw Error('ARTIFACT_PATH');
  return target;
}

/** 结果只携带引用；大图、SVG 与导出文档落在工程受管目录，不进入 Bridge 消息。 */
export async function writeManagedArtifacts(projectRoot: string, namespace: string, runId: string,
  inputs: ManagedArtifactInput[], signal?: AbortSignal): Promise<ManagedArtifactSet> {
  if (!/^[a-z][a-z0-9-]{0,31}$/.test(namespace) || !/^[A-Za-z0-9-]{8,128}$/.test(runId)) throw Error('ARTIFACT_ID');
  const root = await fs.realpath(projectRoot);
  let directory = root;
  for (const part of ['.quallens', 'artifacts', namespace, runId]) directory = await ordinaryDirectory(directory, part);
  const artifacts: ManagedArtifact[] = [];
  for (const input of inputs) {
    signal?.throwIfAborted();
    const name = safeName(input.name);
    const content = Buffer.isBuffer(input.content) ? input.content : Buffer.from(input.content, 'utf8');
    if (!content.length || content.length > MAX_ARTIFACT_BYTES) throw Error(`ARTIFACT_SIZE: ${name}`);
    const target = path.join(directory, name);
    const handle = await fs.open(target, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try { await handle.writeFile(content); await handle.sync(); } finally { await handle.close(); }
    const relative = path.relative(root, target).split(path.sep).join('/');
    const hash = createHash('sha256').update(content).digest('hex');
    const identity = createHash('sha256').update(`${input.role}\0${name}\0${hash}`).digest('hex');
    artifacts.push({ id: `artifact-${identity.slice(0, 24)}`, role: input.role, name,
      path: relative, contentType: input.contentType, contentHash: hash, bytes: content.length,
      ...(input.variantId ? { variantId: input.variantId } : {}) });
  }
  return { root: path.relative(root, directory).split(path.sep).join('/'), artifacts };
}

export async function readManagedArtifact(projectRoot: string, artifact: ManagedArtifact,
  maxBytes = MAX_ARTIFACT_BYTES, signal?: AbortSignal): Promise<Buffer> {
  signal?.throwIfAborted();
  if (!artifact || typeof artifact.path !== 'string' || path.isAbsolute(artifact.path) ||
    artifact.path.split(/[\\/]/).includes('..') || artifact.path.includes('\0')) throw Error('ARTIFACT_PATH');
  const root = await fs.realpath(projectRoot), target = path.resolve(root, artifact.path), actual = await fs.realpath(target);
  if (!actual.startsWith(root + path.sep)) throw Error('ARTIFACT_PATH');
  const stat = await fs.lstat(actual);
  if (stat.isSymbolicLink() || !stat.isFile() || stat.size > maxBytes || stat.size !== artifact.bytes) throw Error('ARTIFACT_FILE');
  const handle = await fs.open(actual, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const content = await handle.readFile();
    if (createHash('sha256').update(content).digest('hex') !== artifact.contentHash) throw Error('ARTIFACT_HASH');
    return content;
  } finally { await handle.close(); }
}

export async function copyManagedArtifact(projectRoot: string, artifact: ManagedArtifact, target: string,
  maxBytes = MAX_ARTIFACT_BYTES, signal?: AbortSignal): Promise<void> {
  const content = await readManagedArtifact(projectRoot, artifact, maxBytes, signal);
  const temporary = `${target}.${randomUUID()}.tmp`;
  const handle = await fs.open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try { await handle.writeFile(content); await handle.sync(); } finally { await handle.close(); }
  await fs.rename(temporary, target);
}
