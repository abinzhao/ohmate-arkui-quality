import { constants, createCipheriv, createDecipheriv, generateKeyPairSync, privateDecrypt, randomBytes,
  randomUUID, scrypt, type KeyObject } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { homeDirectory } from '../memory/store.js';
import { atomicText, isMissing, managedDirectory, readBounded } from '../storage/files.js';
import { ResourceLocks } from '../storage/locks.js';

const derive = promisify(scrypt);
const MAX_FILE = 512 * 1024, MAX_KEYS = 64;
const context = 'QualLens model vault v1';
type Box = { nonce: string; data: string; tag: string };
type VaultDocument = Box & { version: 1; salt: string };
const failure = (code: string) => Error(`MODEL_VAULT_${code}`);
const validId = (id: string) => /^[a-f0-9]{64}$/.test(id);
function bytes(value: unknown, max: number, exact?: number): Buffer {
  if (typeof value !== 'string' || !value.length || value.length > Math.ceil(max / 3) * 4 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) throw failure('FORMAT');
  const result = Buffer.from(value, 'base64');
  if (result.length > max || exact !== undefined && result.length !== exact) throw failure('FORMAT');
  return result;
}
function encrypt(key: Buffer, plaintext: Buffer, aad: string): Box {
  const nonce = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(aad));
  const data = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return { nonce: nonce.toString('base64'), data: data.toString('base64'), tag: cipher.getAuthTag().toString('base64') };
}
function decrypt(key: Buffer, box: Box, aad: string, max: number): Buffer {
  const cipher = createDecipheriv('aes-256-gcm', key, bytes(box.nonce, 12, 12));
  cipher.setAAD(Buffer.from(aad));
  cipher.setAuthTag(bytes(box.tag, 16, 16));
  return Buffer.concat([cipher.update(bytes(box.data, max)), cipher.final()]);
}
function validateKey(value: string): string {
  if (!/^[!-~]{1,4096}$/.test(value)) throw failure('KEY_FORMAT');
  return value;
}

/** 解锁材料只在当前运行时保留；分析线程共享可被原地清零的派生密钥。 */
export class ModelVault {
  private key?: SharedArrayBuffer;
  private generation = 0;
  constructor(private readonly home: () => string = homeDirectory) {}
  private async file(create = false): Promise<string> {
    const dir = await managedDirectory(this.home(), ['.quallens', 'model-vault'], create);
    const stat = await fs.lstat(dir);
    if (process.platform !== 'win32' && (stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0))
      throw failure('PERMISSIONS');
    return path.join(dir, 'keys.json');
  }
  private async document(): Promise<VaultDocument | undefined> {
    try {
      const file = await this.file(), stat = await fs.lstat(file);
      if (!stat.isFile() || process.platform !== 'win32' && (stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0))
        throw failure('PERMISSIONS');
      const raw = await readBounded(file, MAX_FILE);
      let value: VaultDocument;
      try { value = JSON.parse(raw.toString('utf8')); } catch { throw failure('FORMAT'); }
      if (value?.version !== 1) throw failure('FORMAT');
      bytes(value.salt, 16, 16);
      return value;
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
  }
  private readEntries(doc: VaultDocument, key: Buffer): Record<string, string> {
    let plain: Buffer | undefined;
    try {
      plain = decrypt(key, doc, `${context}:${doc.salt}`, MAX_FILE);
      const parsed: unknown = JSON.parse(plain.toString('utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw failure('FORMAT');
      const entries = Object.entries(parsed);
      if (entries.length > MAX_KEYS || entries.some(([id, value]) => !validId(id) || typeof value !== 'string'))
        throw failure('FORMAT');
      return Object.fromEntries(entries.map(([id, value]) => [id, validateKey(value as string)]));
    } catch { throw failure('UNLOCK'); }
    finally { plain?.fill(0); }
  }
  private async write(file: string, salt: string, key: Buffer, entries: Record<string, string>) {
    const plain = Buffer.from(JSON.stringify(entries));
    try { await atomicText(file, JSON.stringify({ version: 1, salt, ...encrypt(key, plain, `${context}:${salt}`) })); }
    finally { plain.fill(0); }
  }
  async unlock(passphrase: Buffer): Promise<void> {
    if (passphrase.length < 12 || passphrase.length > 1024) throw failure('PASSPHRASE');
    const revision = this.generation;
    const lease = await new ResourceLocks(this.home()).acquire(['model-vault']);
    let key: Buffer | undefined;
    try {
      const doc = await this.document(), salt = doc?.salt ?? randomBytes(16).toString('base64');
      key = await derive(passphrase, bytes(salt, 16, 16), 32) as Buffer;
      if (doc) this.readEntries(doc, key);
      if (revision !== this.generation) throw failure('LOCKED');
      if (!doc) await this.write(await this.file(true), salt, key, {});
      if (revision !== this.generation) throw failure('LOCKED');
      this.lock();
      this.key = new SharedArrayBuffer(32);
      Buffer.from(this.key).set(key);
    } finally { key?.fill(0); await lease.release(); }
  }
  lock(): void { this.generation++; if (this.key) Buffer.from(this.key).fill(0); this.key = undefined; }
  session(): SharedArrayBuffer | undefined {
    return this.key && Buffer.from(this.key).some(value => value !== 0) ? this.key : undefined;
  }
  attach(key: SharedArrayBuffer): void { this.lock(); this.key = key; }
  async status(id?: string): Promise<{ initialized: boolean; unlocked: boolean; configured: boolean | null }> {
    const doc = await this.document(), session = this.session();
    const unlocked = Boolean(doc && session);
    return { initialized: Boolean(doc), unlocked,
      configured: id && doc && session ? Object.hasOwn(this.readEntries(doc, Buffer.from(session)), id) : null };
  }
  async credential(id: string): Promise<string | undefined> {
    if (!validId(id)) throw failure('ID');
    const doc = await this.document(), session = this.session();
    if (!doc || !session) throw failure('LOCKED');
    return this.readEntries(doc, Buffer.from(session))[id];
  }
  async update(id: string, value?: Buffer): Promise<void> {
    if (!validId(id)) throw failure('ID');
    const lease = await new ResourceLocks(this.home()).acquire(['model-vault']);
    try {
      const doc = await this.document(), session = this.session();
      if (!doc || !session) throw failure('LOCKED');
      const key = Buffer.from(session), entries = this.readEntries(doc, key);
      if (value) {
        if (!Object.hasOwn(entries, id) && Object.keys(entries).length >= MAX_KEYS) throw failure('LIMIT');
        entries[id] = validateKey(value.toString('utf8'));
      } else delete entries[id];
      const file = await this.file();
      if (this.session() !== session) throw failure('LOCKED');
      await this.write(file, doc.salt, key, entries);
    } finally { await lease.release(); }
  }
}
export const modelVault = new ModelVault();

type SecretOp = 'unlock' | 'save' | 'probe';
/** 一次性挑战把密文与当前连接、操作、提供方绑定；普通请求体和错误中没有明文。 */
export class ModelSecretChannel {
  private keys?: { publicKey: KeyObject; privateKey: KeyObject };
  private readonly pending = new Map<string, { aad: string; until: number }>();
  issue(action: SecretOp, id: string) {
    if (!['unlock', 'save', 'probe'].includes(action) || (action === 'unlock' ? id !== '' : !validId(id)))
      throw failure('SCOPE');
    const now = Date.now();
    for (const [token, item] of this.pending) if (item.until <= now) this.pending.delete(token);
    if (this.pending.size >= 32) throw failure('LIMIT');
    this.keys ??= generateKeyPairSync('rsa', { modulusLength: 2048 });
    const token = randomUUID(), aad = `${context}:${action}:${id}:${token}`;
    this.pending.set(token, { aad, until: now + 60_000 });
    return { token, aad, publicKey: this.keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64') };
  }
  open(action: SecretOp, id: string, input: unknown): Buffer {
    const envelope = input as Box & { token: string; key: string };
    const challenge = this.pending.get(envelope?.token);
    this.pending.delete(envelope?.token);
    if (!challenge || challenge.until <= Date.now() || challenge.aad !== `${context}:${action}:${id}:${envelope.token}`)
      throw failure('SCOPE');
    let key: Buffer | undefined;
    try {
      key = privateDecrypt({ key: this.keys!.privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
        bytes(envelope.key, 256, 256));
      if (key.length !== 32) throw failure('FORMAT');
      return decrypt(key, envelope, challenge.aad, 4096);
    } catch { throw failure('ENVELOPE'); }
    finally { key?.fill(0); }
  }
}
