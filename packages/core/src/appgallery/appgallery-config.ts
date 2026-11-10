import JSON5 from 'json5';
import { relativePath } from '../quality-inputs.js';

/** 用户材料只接受规范路径；不能把凭据文件当作审核材料。 */
export function appGalleryPath(value: string) {
  relativePath(value);
  if (/(?:^|[/_.-])(?:credentials?|secrets?|tokens?|passwords?|keystore|signing)(?:[/_.-]|$)/i.test(value))
    throw Error('APPGALLERY_SENSITIVE_PATH');
  return value;
}

export interface AppGalleryConfiguration {
  enabled: boolean; failOn: 'none' | 'blocker'; ai: 'none' | 'optional';
  metadata?: string; privacyPolicy?: string; portfolio?: string; screenshots?: string[]; artifact?: string;
  includeDevelopmentModules?: boolean;
}
export function appGalleryConfiguration(text: string): AppGalleryConfiguration {
  const root = JSON5.parse(text);
  if (!root || typeof root !== 'object' || Array.isArray(root)) throw Error('APPGALLERY_CONFIG');
  const config = root.appgallery;
  if (config === undefined) return { enabled: false, failOn: 'none', ai: 'none' };
  if (!config || typeof config !== 'object' || Array.isArray(config) || Object.keys(config).some(k =>
    !['enabled', 'metadata', 'privacyPolicy', 'screenshots', 'portfolio', 'artifact', 'includeDevelopmentModules', 'failOn', 'ai'].includes(k)) ||
    (config.ai !== undefined && !['none', 'optional'].includes(config.ai)) ||
    (config.enabled !== undefined && typeof config.enabled !== 'boolean') ||
    (config.includeDevelopmentModules !== undefined && typeof config.includeDevelopmentModules !== 'boolean') ||
    (config.failOn !== undefined && !['none', 'blocker'].includes(config.failOn))) throw Error('APPGALLERY_CONFIG');
  for (const key of ['metadata', 'privacyPolicy', 'portfolio', 'artifact'] as const) if (config[key] !== undefined) {
    if (typeof config[key] !== 'string') throw Error('APPGALLERY_CONFIG');
    appGalleryPath(config[key]);
  }
  if (config.screenshots !== undefined) {
    if (!Array.isArray(config.screenshots) || config.screenshots.length > 20 ||
      config.screenshots.some((v: unknown) => typeof v !== 'string')) throw Error('APPGALLERY_CONFIG');
    config.screenshots.forEach(appGalleryPath);
  }
  return { enabled: false, failOn: 'none', ai: 'none', ...config };
}
