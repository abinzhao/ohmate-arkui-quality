# 真实宿主导出包的无 IDE 验证

`node scripts/verify-bundle.mjs <真实宿主导出的ZIP>` 退出0，4条路径通过，见 `result.json` 和各命令日志：

- 宿主导出5个文件，版本/哈希与当前 `build/node` 完全相同，Kit available=false。
- 临时真实工程只预览不写入；应用、重复预览0变更；真实 Hvigor `ohmateQuality` 执行，Scan/Docs 完成。
- 撤销接入保留用户追加注释，两个侧文件删除。
- 随附包被篡改时，恢复入口在写入前拒绝。

开发 Node22，真实宿主工具链 DevEco26/API26。此验证不含 IDE、模型、HAR 或签名；部分写入/零写入恢复由 `tests/integration.test.ts` 独立覆盖。可复现 ZIP 与干净依赖重建仍须另验。
