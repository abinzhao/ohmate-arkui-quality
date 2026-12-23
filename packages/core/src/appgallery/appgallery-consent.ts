import type { AppGalleryAnalysisInput } from './appgallery-types.js';

/** 在编码和实际发送两处使用同一授权范围；旧调用方没有此字段即为仅文本。 */
export function approvedImageFiles(input: Pick<AppGalleryAnalysisInput, 'imageConsent' | 'modelPolicy' | 'modelTransport'>) {
  const consent = input.imageConsent, target = input.modelTransport?.identity;
  if (!consent || !target || target.images !== true || !['optional', 'required'].includes(input.modelPolicy ?? '') ||
    target.provider !== consent.provider || target.endpoint !== consent.endpoint || target.model !== consent.model ||
    !Array.isArray(consent.files) || consent.files.length < 1 || consent.files.length > 3 ||
    !consent.files.every(f => f && typeof f.file === 'string' && typeof f.contentHash === 'string' && /^[0-9a-f]{64}$/.test(f.contentHash)) ||
    new Set(consent.files.map(f => f.file)).size !== consent.files.length) return [];
  return consent.files;
}
