package io.quallens.service

import com.intellij.openapi.application.PathManager
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.TimeUnit

data class NodeTool(val path: String, val version: String)

/** Bridge 尚未启动时的最小 Node 引导；完整工具发现只由共享 Runtime 提供。 */
object ToolDiscovery {
    fun node(configuredPath: String = ""): NodeTool {
        val explicit = configuredPath.takeIf { it.isNotEmpty() } ?: System.getProperty("quallens.node") ?: System.getenv("QUALLENS_NODE")
        val executable = if (System.getProperty("os.name").lowercase().contains("win")) "node.exe" else "node"
        val names = if (explicit != null) listOf(explicit) else
            listOfNotNull(NodeBootstrap.managed()?.toString(), Path.of(PathManager.getHomePath(), "tools/node/bin/$executable").toString()) +
                (System.getenv("PATH") ?: "").split(java.io.File.pathSeparator).take(32).map { Path.of(it, executable).toString() }
        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10)
        for (name in names.distinct()) {
            check(!Thread.currentThread().isInterrupted) { "工具识别已取消" }
            if (!Files.isRegularFile(Path.of(name)) || !Files.isExecutable(Path.of(name))) {
                check(name != explicit) { "显式 Node 路径不存在或不可执行；请修正设置或留空自动发现" }
                continue
            }
            if (System.nanoTime() > deadline) break
            val process = ProcessBuilder(name, "--version").redirectErrorStream(true).start()
            try {
                if (!process.waitFor(2, TimeUnit.SECONDS)) {
                    check(name != explicit) { "显式 Node 版本查询超时" }; continue
                }
                val version = process.inputStream.readNBytes(128).toString(Charsets.UTF_8).trim()
                val major = Regex("^v(\\d+)\\.\\d+\\.\\d+$").matchEntire(version)?.groupValues?.get(1)?.toIntOrNull()
                if (process.exitValue() == 0 && major != null && major >= 22) return NodeTool(name, version)
                check(name != explicit) { "显式 Node 配置不满足 22+" }
            } finally { if (process.isAlive) process.destroyForcibly() }
        }
        error("找不到 Node 22+；请在首页点击“配置诊断环境”，或指定已有Node路径")
    }
}
