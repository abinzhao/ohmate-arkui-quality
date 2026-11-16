/** 所有 pnpm 入口共用的 Node 22 前置检查；先于 import.meta.dirname 读取给出明确错误。 */
const major = Number(process.versions.node.split('.')[0]);
if (!Number.isInteger(major) || major < 22) {
  process.stderr.write(`NODE_VERSION: 需要 Node 22+，当前 ${process.version}\n`);
  process.exit(1);
}
