import path from 'node:path';
import { stableHash } from '@quallens/contracts';
import { readQualityExclude, type QualityExcludeLoad } from './quality-exclude.js';
import { qualityLimits, QualityReader, type QualityOptions } from './quality-inputs.js';
import { sdkEtsRoot } from './quality-deprecated.js';
import { readQualityProject } from './quality-project.js';
import { COMMON_SDK_DECLARATION, observedSdkFiles, qualitySdkRoot, type ScanSdkFile } from './quality-sdk.js';
import type { ModuleScope } from './module-scope.js';

export interface ScanBuildInputs {
  project: string;
  exclusion: string;
  sdk: { components: ScanSdkFile[]; metadata: ScanSdkFile[]; api: ScanSdkFile[] };
}

export function scanExclusionIdentity(value: QualityExcludeLoad | undefined): string {
  return stableHash([value?.present ?? false, value?.hash ?? null, value?.gap ?? null]);
}

/** 与全量扫描共用项目读取器，新增资源/锁文件和不可读输入都纳入重验。 */
export async function readScanBuildInputs(root: string, scope: ModuleScope, options?: QualityOptions) {
  const [{ reader }, exclusion] = await Promise.all([
    readQualityProject(path.resolve(root), qualityLimits(options), [], undefined, true, false,
      scope.selectedModules.map(module => module.path), scope.nativeDeclarations),
    readQualityExclude(path.resolve(root))
  ]);
  return {
    project: stableHash({ files: reader.identities, missing: reader.missing, missingEn: reader.missingEn }),
    exclusion: scanExclusionIdentity(exclusion),
    sdkRoots: [path.resolve(qualitySdkRoot()), path.resolve(sdkEtsRoot())],
    complete: !reader.missing.length && !exclusion.gap
  };
}

/** 无需 AST：复核上次实际读取的声明，包括当时不存在的可选文件。 */
export async function matchScanBuildSdk(expected: unknown): Promise<boolean> {
  if (!expected || typeof expected !== 'object') return false;
  const entries = expected as Partial<ScanBuildInputs['sdk']>;
  const component = qualitySdkRoot();
  async function matches(value: unknown, root: string, limit: number, bytes: number, pattern: RegExp,
    required?: { file: string; maxBytes?: number }) {
    if (!Array.isArray(value) || value.length > limit * 2) return false;
    if (!value.every(item => Array.isArray(item) && item.length === 2 && typeof item[0] === 'string' &&
      pattern.test(item[0]) && (item[1] === null || (typeof item[1] === 'string' && /^[a-f0-9]{64}$/.test(item[1]))))) return false;
    if (required && !value.some(item => item[0] === required.file && item[1] !== null)) return false;
    if (!value.length) return true;
    const reader = new QualityReader(root, qualityLimits({ maxFiles: limit, maxBytes: bytes }));
    if (!await reader.init()) return false;
    for (const [file] of value) {
      const isRequired = file === required?.file;
      await reader.read(file, isRequired, false, isRequired ? required?.maxBytes : undefined);
    }
    return !reader.missing.length && stableHash(observedSdkFiles(reader)) === stableHash(value);
  }
  return (await Promise.all([
    matches(entries.components, component, 128, 16 * 1024 * 1024, /^[a-zA-Z0-9_]+\.d\.ts$/, COMMON_SDK_DECLARATION),
    matches(entries.metadata, path.dirname(component), 1, 1024 * 1024, /^oh-uni-package\.json$/, { file: 'oh-uni-package.json' }),
    matches(entries.api, sdkEtsRoot(), 80, 12 * 1024 * 1024, /^(?:kits\/@kit\.[a-zA-Z0-9_.]+\.d\.ts|api\/@ohos\.[a-zA-Z0-9_.]+\.d\.(?:ets|ts))$/)
  ])).every(Boolean);
}
