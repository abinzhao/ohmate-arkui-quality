# HAR 分发与工程接入

本次核对真实API26 Debug byteCodeHar随JAR和导出包分发、按模块接入、恢复及原生Undo。尚未包含设备运行或生产行为/体积两层证据。

| 验证 | 结果 | 原始证据 |
| --- | --- | --- |
| 删除Kit源码模块，仅依赖随附HAR的Entry消费构建 | 官方CLI成功；HAP包含运行时代码；撤销还原依赖 | [结果](./consumer-result.json)、[构建日志](./consumer-build.log) |
| 原生配置不静默保存、HAR原字节、单次Undo/Redo、重复接入 | 通过 | [宿主结果](./native-result.json) |
| 仅移除Kit、Undo重建被删配置、整体撤销 | 通过 | 同上 |
| 宿主导出内容与manifest一致；无IDE质量任务、Kit接入/移除；损坏包拒绝 | 5组通过 | [导出包结果](./export-result.json) |
| 原生回归 | 61项通过，无失败/跳过 | `node scripts/gradle.mjs pluginZip test hostVerificationJar` |
| Core接入/Hvigor/生产规则 | 10项通过 | `pnpm exec tsx --test tests/integration.test.ts tests/hvigor.test.ts tests/build-policy.test.ts tests/release-guard.test.ts` |
| Bridge、Agent回归 | 6项、11项通过 | `pnpm test:bridge && pnpm test:agent` |

原始失败[记录](../kit-integration-before.json)说明：删除配置文件后Undo只更新了旧Document，没有重建对应VFS文件。恢复分支现仅在Document仍属于当前VirtualFile时使用Document更新，否则重建文件；实际宿主重跑完整事务通过。

JSON5编辑保留注释和非管理字段；现有同名依赖或受管理片段发生变化时拒绝覆盖。最低API校验涵盖所选模块的全部产品，兼容API不能以更高targetAPI代替。构建前由官方CLI生成HAR，不依赖旧构建目录。

`verify-host-kit-integration.mjs`使用隔离宿主命令槽；`verify-har-consumer.mts`使用临时真实工程副本；`verify-bundle.mjs`消费原生导出的ZIP。独立消费验证只证明编译和打包成功，不代表设备功能已通过。原生首次文件创建会触发宿主监听器，其性能预算仍需独立复测。
