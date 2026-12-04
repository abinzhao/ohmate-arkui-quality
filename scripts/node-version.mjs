/** 所有 pnpm 入口共用的 Node 22 前置检查；先于 import.meta.dirname 读取给出明确错误。 */
const [major, minor] = process.versions.node.split('.').map(Number);
if (!Number.isInteger(major) || !Number.isInteger(minor) || major < 22 || major === 22 && minor < 18) {
  process.stderr.write(`NODE_VERSION: 需要 Node 22.18+，当前 ${process.version}\n`);
  process.exit(1);
}
