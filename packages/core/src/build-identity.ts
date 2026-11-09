/**
 * 构建身份核对：只在调用方提供完整清单时记录 buildId/module/sourceHash。
 * 缺清单或字段不完整时显式返回未验证，不从文件名、ZIP 名称或堆栈行号推断关联。
 */
export interface BuildIdentityManifest {
  schema: 'quallens.build-identity/1'; buildId: string; module: string; sourceHash: string;
}
export type BuildIdentityResult =
  | { status: 'verified'; buildId: string; module: string; sourceHash: string }
  | { status: 'unverified'; reason: string };

const HASH = /^[a-f0-9]{64}$/;
const MODULE = /^[A-Za-z][\w-]{0,80}$/;

export function verifyBuildIdentity(value: unknown): BuildIdentityResult {
  if (value === undefined) return { status: 'unverified', reason: '未提供构建身份清单；不推断关联' };
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return { status: 'unverified', reason: '构建身份清单格式不支持；不推断关联' };
  const manifest = value as Record<string, unknown>;
  const keys = Object.keys(manifest).sort().join(',');
  if (keys !== 'buildId,module,schema,sourceHash' || manifest.schema !== 'quallens.build-identity/1')
    return { status: 'unverified', reason: '构建身份清单字段或版本不支持；不推断关联' };
  const { buildId, module, sourceHash } = manifest;
  if (typeof buildId !== 'string' || !buildId.trim() || buildId.length > 200 || /[\0\r\n]/.test(buildId))
    return { status: 'unverified', reason: 'BuildId 无效；不推断关联' };
  if (typeof module !== 'string' || !MODULE.test(module))
    return { status: 'unverified', reason: '模块名无效；不推断关联' };
  if (typeof sourceHash !== 'string' || !HASH.test(sourceHash))
    return { status: 'unverified', reason: '源码 hash 不是 SHA-256；不推断关联' };
  return { status: 'verified', buildId: buildId.trim(), module, sourceHash };
}
