import path from 'node:path';
import { GovernanceAnalysis, list, record } from './model.js';
import type { TextSnapshot } from '@quallens/contracts';

const appSource = 'harmonyos-app-config/text/01-module-json5.md';
const validTypes = new Set(['entry', 'feature', 'har', 'shared']);

function keyRange(snapshot: TextSnapshot, key: string): { start: number; end: number } {
  const pattern = new RegExp(`["']?${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']?\\s*:`);
  const match = pattern.exec(snapshot.text);
  if (!match) return { start: 0, end: Math.min(snapshot.text.length, 120) };
  const start = snapshot.text.lastIndexOf('\n', match.index) + 1;
  const next = snapshot.text.indexOf('\n', match.index);
  return { start, end: next < 0 ? snapshot.text.length : next };
}

function stringRefs(value: unknown): string[] {
  if (typeof value !== 'string' || !value.startsWith('$string:')) return [];
  return [value.slice('$string:'.length)];
}

/**
 * Structural app/module configuration review. It does not replace AppGallery
 * policy checks or a real install; it catches declarations that cannot resolve
 * inside the current project.
 */
export function analyzeAppConfig(a: GovernanceAnalysis) {
  const appFile = a.files.find(file => file.file === 'AppScope/app.json5');
  const appValue = appFile ? a.json(appFile) : undefined;
  const app = appValue?.app && typeof appValue.app === 'object' ? record(appValue.app) : undefined;
  if (!appFile) a.missing('未找到 AppScope/app.json5');
  else if (!app) a.missing('AppScope/app.json5 缺少 app 对象');

  const stringNames = new Set<string>();
  for (const file of a.files.filter(item => /\/resources\/[^/]+\/element\/string\.json$/.test(item.file))) {
    const value = a.json(file);
    for (const raw of list(value?.string ?? [])) {
      const item = record(raw);
      if (typeof item.name === 'string') stringNames.add(item.name);
    }
  }
  const definitions = a.input.permissionDefinitions && typeof a.input.permissionDefinitions === 'object' ?
    record(a.input.permissionDefinitions) : undefined;
  const userGrant = new Set<string>();
  if (definitions) for (const raw of list(definitions.definePermissions ?? [])) {
    const permission = record(raw);
    if (permission.grantMode === 'user_grant' && typeof permission.name === 'string') userGrant.add(permission.name);
  } else a.missing('未读取 PermissionDefinitions.json，未核对 user_grant 权限的 reason/usedScene');

  const checkRef = (snapshot: TextSnapshot, key: string, value: unknown) => {
    for (const name of stringRefs(value)) {
      if (stringNames.size && !stringNames.has(name))
        a.addRange(snapshot, 'CONFIG-RESOURCE-REF', `${key} 引用的 $string:${name} 未在 string.json 中找到`,
          '核对资源名、限定目录和合并来源；静态检查只覆盖已读取的 element/string.json。', ...Object.values(keyRange(snapshot, key)) as [number, number], 0.8);
    }
  };

  if (appFile && app) {
    if (typeof app.bundleName !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$/.test(app.bundleName)) {
      const range = keyRange(appFile, 'bundleName');
      a.addRange(appFile, 'CONFIG-BUNDLE-NAME', 'bundleName 缺失或格式不合法', '使用反向域名形式的稳定 bundleName；变更会影响升级与签名身份。', range.start, range.end, 0.9);
    }
    if (typeof app.versionCode !== 'number' || typeof app.versionName !== 'string') {
      const range = keyRange(appFile, 'versionCode');
      a.addRange(appFile, 'CONFIG-VERSION', 'versionCode/versionName 缺失或类型不合法', '同时维护递增的 versionCode 与可读 versionName。', range.start, range.end, 0.85);
    }
    if (typeof app.icon !== 'string' || typeof app.label !== 'string') {
      const range = keyRange(appFile, 'icon');
      a.addRange(appFile, 'CONFIG-ICON-LABEL', '应用 icon/label 缺失', '补齐应用图标与名称资源，并核对深浅色/多语言限定目录。', range.start, range.end, 0.85);
    }
    checkRef(appFile, 'icon', app.icon);
    checkRef(appFile, 'label', app.label);
  }

  const modules = a.files.filter(file => file.file.endsWith('/src/main/module.json5'));
  if (!modules.length) a.missing('未找到模块 src/main/module.json5');
  const rows: (string | number)[][] = [];
  for (const snapshot of modules) {
    const value = a.json(snapshot);
    const module = value?.module && typeof value.module === 'object' ? record(value.module) : undefined;
    if (!module) { a.missing(`${snapshot.file}: 缺少 module 对象`); continue; }
    const modulePath = snapshot.file.slice(0, -'/src/main/module.json5'.length);
    const type = typeof module.type === 'string' ? module.type : '';
    const deviceTypes = Array.isArray(module.deviceTypes) ? module.deviceTypes.filter((item): item is string => typeof item === 'string') : [];
    const abilities = Array.isArray(module.abilities) ? module.abilities.map(item => record(item)) : [];
    const names = new Set(abilities.flatMap(ability => typeof ability.name === 'string' ? [ability.name] : []));
    const mainElement = typeof module.mainElement === 'string' ? module.mainElement : '';
    rows.push([modulePath, type || '未声明', deviceTypes.join(', ') || '未声明', mainElement || '—', abilities.length]);
    if (!validTypes.has(type)) {
      const range = keyRange(snapshot, 'type');
      a.addRange(snapshot, 'CONFIG-MODULE-TYPE', `${modulePath} 的 module.type 缺失或不是 entry/feature/har/shared`,
        '核对模块类型；HAR/HSP 与 HAP 的构建和发布行为不同。', range.start, range.end, 0.85);
    }
    if (!deviceTypes.length) {
      const range = keyRange(snapshot, 'deviceTypes');
      a.addRange(snapshot, 'CONFIG-DEVICE-TYPES', `${modulePath} 未声明 deviceTypes`, '至少声明实际支持的设备类型；多设备布局还需要设备矩阵验证。', range.start, range.end, 0.8);
    }
    if (type === 'entry' && (!mainElement || !names.has(mainElement))) {
      const range = keyRange(snapshot, 'mainElement');
      a.addRange(snapshot, 'CONFIG-MAIN-ELEMENT', `${modulePath} 的 mainElement 缺失或不在 abilities 中`,
        'entry 模块必须指向一个已声明 ability；核对名称与 srcEntry。', range.start, range.end, 0.85);
    }
    for (const ability of abilities) {
      const srcEntry = typeof ability.srcEntry === 'string' ? ability.srcEntry : '';
      if (!srcEntry) {
        a.add(snapshot, 'CONFIG-ABILITY-SRC', `${modulePath} 的 ability ${typeof ability.name === 'string' ? ability.name : '未命名'} 缺少 srcEntry`,
          '补齐 ability 入口文件；入口缺失会导致安装后无法启动。', undefined, 0.8);
        continue;
      }
      const normalized = path.posix.normalize(srcEntry.replace(/^\.\//, ''));
      const file = `${modulePath}/src/main/${normalized}`;
      if (!a.files.some(item => item.file === file || item.file === `${modulePath}/${normalized}` || item.file === normalized))
        a.add(snapshot, 'CONFIG-ABILITY-SRC', `${modulePath} 的 srcEntry ${srcEntry} 未在当前源码范围读取到`,
          '核对入口路径、构建变体和源码范围；静态检查不证明运行时加载成功。', undefined, 0.7);
    }
    const permissions = Array.isArray(module.requestPermissions) ? module.requestPermissions.map(item => record(item)) : [];
    for (const permission of permissions) {
      if (typeof permission.name !== 'string' || !userGrant.has(permission.name)) continue;
      if (typeof permission.reason !== 'string' || !permission.usedScene)
        a.add(snapshot, 'CONFIG-PERMISSION-REASON', `${permission.name} 缺少 reason 或 usedScene`,
          '为 user_grant 权限补齐用途说明与使用场景；静态结构检查不证明授权流程正确。', undefined, 0.75);
      else checkRef(snapshot, permission.name, permission.reason);
    }
  }
  a.section('应用配置', ['文件', 'bundleName', 'versionCode', 'versionName', 'bundleType'],
    appFile && app ? [[appFile.file, String(app.bundleName ?? '—'), String(app.versionCode ?? '—'), String(app.versionName ?? '—'), String(app.bundleType ?? '—')]] : []);
  a.section('模块配置', ['模块', 'type', 'deviceTypes', 'mainElement', 'abilities'], rows);
  a.result.notes.push(`依据：${appSource}；资源引用只核对已读取的 element/string.json，profile/media 与构建变体需人工复核。`);
  a.result.details.appConfig = { modules: modules.length, strings: stringNames.size };
}
