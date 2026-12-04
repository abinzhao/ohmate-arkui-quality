/** 所有 pnpm 入口共用的 Node 前置检查；直接检查原生 TypeScript 类型剥离能力。 */
const typescript = process.features && process.features.typescript;
if (!typescript) {
  process.stderr.write(`NODE_VERSION: 需要 Node 22.18+（原生 TypeScript 类型剥离），当前 ${process.version}\n`);
  process.exit(1);
}
