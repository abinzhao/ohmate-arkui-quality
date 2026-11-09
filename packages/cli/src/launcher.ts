import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { RuntimeStore } from '@quallens/agent-runtime';

// 版本错误独立于受管版本校验，避免 Node 18 被误报为 RUNTIME_UNAVAILABLE。
if (Number(process.versions.node.split('.')[0]) < 22) {
  process.stderr.write('NODE_VERSION: 需要 Node 22+，当前 ' + process.version + '\n');
  process.exit(1);
}
/** 安装后的包装入口位于<home>/.quallens/runtime；每次启动固定一份已校验的版本快照。 */
try {
  const store = new RuntimeStore(path.resolve(import.meta.dirname, '../..'));
  const { entry } = await store.check();
  if (!entry) throw Error('RUNTIME_NOT_INSTALLED');
  await import(pathToFileURL(entry).href);
} catch {
  process.stderr.write('RUNTIME_UNAVAILABLE: 受管版本缺失或校验失败，请用原始发行包执行 runtime check/recover。\n');
  process.exitCode = 1;
}
