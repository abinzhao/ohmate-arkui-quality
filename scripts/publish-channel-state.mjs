/** 已存在的版本同样必须与准备回执绑定的 tarball 一致。 */
export function verifiedNpmIntegrity(name, integrity, expected) {
  if (typeof integrity !== 'string' || integrity !== expected) throw Error(`PUBLISH_NPM_INTEGRITY: ${name}`);
  return integrity;
}

/** 候选可以携带发现索引；只有公开 npm 包一致时才更新稳定索引。 */
export async function applyStableDshIndex({ name, version, integrity, frozen, update, readPublic, write }) {
  if (!update || !/^\d+\.\d+\.\d+$/u.test(version)) return { status: 'candidate-only' };
  const published = await readPublic(name, version);
  if (published?.name !== name || published?.version !== version) return { status: 'pending-public' };
  verifiedNpmIntegrity(name, published.dist?.integrity, integrity);
  await write(frozen);
  return { status: 'written', integrity };
}

/** 只将匿名市场列表中的确切版本判为公开。 */
export async function marketplaceVersionState({ version, readPublic, readSubmitted }) {
  const xml = await readPublic();
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (xml && new RegExp(`<version>\\s*${escaped}\\s*</version>`, 'u').test(xml)) return 'public';
  const versions = await readSubmitted?.();
  return Array.isArray(versions) && versions.some(item => item?.version === version) ? 'submitted' : 'missing';
}
