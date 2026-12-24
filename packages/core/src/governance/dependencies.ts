import path from 'node:path';
import { GovernanceAnalysis, record } from './model.js';
import { relativePath } from '../quality-inputs.js';
import { analyzeSdkApis } from './sdk-api.js';
import { measureInstallations, type InstalledReference } from './install-size.js';

function projectRelative(owner: string, value: string, allowRoot = false): string {
  if (!value || path.win32.isAbsolute(value) || value.includes('\\')) throw Error('PATH');
  const resolved = path.posix.normalize(path.posix.join(owner, value));
  return allowRoot && resolved === '.' ? resolved : relativePath(resolved);
}

export async function analyzeDependencies(a: GovernanceAnalysis) {
  const declarations: { file: string; name: string; version: string; scope: string }[] = [];
  const installed: InstalledReference[] = [];
  const components: { name: string; version: string; source: string; integrity: string; owner: string }[] = [];
  const graph = new Map<string, Set<string>>();
  const manifests = a.files.filter(f => f.file.endsWith('oh-package.json5'));
  const manifestDirs = new Set(manifests.map(f => path.posix.dirname(f.file)));
  const locks = new Map<string, { unified: boolean; versions: Map<string, Set<string>>;
    specifiers: Record<string, unknown>; packages: Record<string, unknown> }>();
  for (const snapshot of a.files.filter(f => f.file.endsWith('oh-package-lock.json5'))) {
    const lock = a.json(snapshot);
    if (!lock || ![2, 3].includes(Number(lock.lockfileVersion))) { a.missing(`${snapshot.file}：未支持的锁文件版本`); continue; }
    const packages = record(lock.packages ?? {});
    const versions = new Map<string, Set<string>>();
    const optionalObject = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value) ? record(value) : {};
    locks.set(path.posix.dirname(snapshot.file), { unified: optionalObject(lock.meta).enableUnifiedLockfile === true,
      versions, specifiers: optionalObject(lock.specifiers), packages });
    for (const raw of Object.values(packages)) {
      const pkg = record(raw);
      if (typeof pkg.name !== 'string' || typeof pkg.version !== 'string') { a.missing(`${snapshot.file}：锁定记录缺少名称/版本`); continue; }
      components.push({ name: pkg.name, version: pkg.version, source: String(pkg.registryType ?? 'unknown'),
        integrity: String(pkg.integrity ?? ''), owner: snapshot.file });
      const found = versions.get(pkg.name) ?? new Set<string>();
      found.add(pkg.version);
      versions.set(pkg.name, found);
      if (pkg.registryType === 'ohpm' && !pkg.integrity)
        a.add(snapshot, 'DEPENDENCY-INTEGRITY', `${pkg.name}@${pkg.version} 缺少完整性记录`, '使用当前 ohpm 重核，不手工填写校验值。');
    }
  }
  for (const snapshot of manifests) {
    const manifest = a.json(snapshot); if (!manifest) continue;
    const owner = path.posix.dirname(snapshot.file), edges = new Set<string>(); graph.set(owner, edges);
    let parameters: Record<string, unknown> | undefined;
    if (typeof manifest.parameterFile === 'string') {
      try {
        const file = projectRelative(owner, manifest.parameterFile);
        const source = a.files.find(f => f.file === file);
        if (source) parameters = a.json(source); else a.missing(`${snapshot.file}：参数文件未读取`);
      } catch { a.missing(`${snapshot.file}：参数文件不是工程内可核验的相对路径`); }
    }
    const unified = locks.get('.');
    const lock = locks.get(owner) ?? (unified?.unified ? unified : undefined);
    for (const scope of ['dependencies', 'devDependencies', 'dynamicDependencies']) {
      if (!manifest[scope]) continue;
      for (const [name, raw] of Object.entries(record(manifest[scope]))) {
        if (typeof raw !== 'string') { a.missing(`${snapshot.file}：${name} 规格无效`); continue; }
        let version = raw;
        if (raw.startsWith('@param:')) {
          let value: unknown = parameters;
          for (const part of raw.slice(7).split('.')) value = value && typeof value === 'object' && Object.hasOwn(value, part) ? (value as Record<string, unknown>)[part] : undefined;
          if (typeof value === 'string') version = value; else a.missing(`${snapshot.file}：${name} 参数版本未解析`);
        }
        declarations.push({ file: snapshot.file, name, version, scope });
        const installation: InstalledReference = { file: snapshot.file, name, scope, specifier: version };
        installed.push(installation);
        if (version.startsWith('file:')) {
          try {
            const target = projectRelative(owner, version.slice(5), true);
            if (manifestDirs.has(target)) edges.add(target);
            else a.missing(`${snapshot.file}：${name} 本地归档或模块依赖需单独核验`);
          } catch { a.missing(`${snapshot.file}：${name} 本地依赖不是工程内可核验的相对路径`); }
        } else {
          const key = `${name}@${version}`;
          const selected = lock?.specifiers[key];
          const direct = typeof selected === 'string' && Object.hasOwn(lock!.packages, selected) ?
            record(lock!.packages[selected]) : undefined;
          const localVersions = lock?.versions.get(name);
          const locked = direct?.name === name && typeof direct.version === 'string' ? direct.version :
            selected === undefined && localVersions?.size === 1 ? [...localVersions][0] : undefined;
          if (locked && !version.startsWith('@param:')) {
            installation.lockedVersion = locked;
            installation.lockOwner = locks.has(owner) ? owner : '.';
          }
          if (!locked) a.missing(`${snapshot.file}：${name} 没有已读锁定版本（或声明未能唯一匹配）`);
          if (/^\d+\.\d+\.\d+(?:[-+].*)?$/.test(version) && locked && locked !== version)
            a.add(snapshot, 'DEPENDENCY-DRIFT', `${name} 声明版本与锁记录不一致`, '在对应模块核对声明和锁定版本，再执行官方依赖同步。');
          if (/^(?:\*|latest|next|https?:|git[:+])/.test(version))
            a.add(snapshot, 'DEPENDENCY-UNPINNED', `${name} 使用不固定来源`, '使用明确版本与受核验的锁文件；不自动升级依赖。');
        }
      }
    }
  }
  for (const name of new Set(components.map(c => c.name))) if (new Set(components.filter(c => c.name === name).map(c => c.version)).size > 1) {
    const source = a.files.find(f => f.file === components.find(c => c.name === name)!.owner)!;
    a.add(source, 'DEPENDENCY-DUPLICATE', `${name} 存在多个锁定版本`, '评估模块隔离与升级兼容性；多个版本不证明最终包内重复。');
  }
  for (const [owner, edges] of graph) {
    const pending = [...edges], visited = new Set<string>(); let cycle = false;
    while (pending.length) {
      const next = pending.pop()!; if (next === owner) { cycle = true; break; }
      if (!visited.has(next)) { visited.add(next); pending.push(...graph.get(next) ?? []); }
    }
    if (cycle) a.add(manifests.find(f => path.posix.dirname(f.file) === owner)!, 'DEPENDENCY-CYCLE',
      `${owner} 参与本地依赖循环`, '通过公开契约调整依赖方向，复验所有受影响模块。');
  }
  const installation = await measureInstallations(a.input.projectRoot, installed, a.input.signal);
  a.result.details = { declarations, sbom: { schema: 'quallens.sbom/1', components }, edges: [...graph].map(([from, to]) => ({ from, to: [...to] })), installation };
  a.section('锁定依赖', ['名称', '版本', '来源', '完整性', '所属锁文件'], components.map(c => [c.name, c.version, c.source, c.integrity ? '已记录' : '缺失', c.owner]));
  const stateLabels = { measured: '已测', 'identity-unknown': '锁或工程身份未知', 'not-installed': '未发现安装根',
    'missing-directory': '找不到安装目录', 'outside-project': '工程外链接', 'identity-mismatch': '安装与锁不符',
    denied: '无权读取', 'unsupported-entry': '类型或链接不受支持', budget: '超出测量预算', changed: '读期间变化或无法核验',
    'local-source': '本地来源未计入安装占用' } as const;
  a.section('依赖安装占用', ['声明来源', '依赖与范围', '锁定版本', '状态', '逻辑字节'],
    installation.references.map(ref => [ref.file, ref.name + ' · ' + ref.scope, ref.lockedVersion ?? null, stateLabels[ref.state], ref.bytes]));
  const unknown = installation.references.filter(ref => !['measured', 'local-source'].includes(ref.state)).length + installation.omittedReferences;
  if (unknown) a.missing(`${unknown} 项依赖引用的安装占用未核实`);
  if (installation.dedupLimited) a.missing('部分文件缺少可用的物理身份，无法完全核实硬链接去重');
  a.result.notes.push(`安装目录去重后的已测逻辑字节：${installation.uniqueMeasuredBytes ?? '未知'}；不代表磁盘分配或设备安装占用。`);
  await analyzeSdkApis(a);
  a.missing('未取得漏洞数据库；不能宣称依赖无漏洞');
}
