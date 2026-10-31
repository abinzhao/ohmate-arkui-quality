package io.ohmate.service

import com.intellij.openapi.application.PathManager
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.TimeUnit

data class NodeTool(val path: String, val version: String)

/** 与 Bridge 共用的有界工具查询；仅在后台运行，不启动 shell。 */
object ToolDiscovery {
    fun node(configuredPath: String = ""): NodeTool {
        val explicit = configuredPath.takeIf { it.isNotEmpty() } ?: System.getProperty("ohmate.node") ?: System.getenv("OHMATE_NODE")
        val names = if (explicit != null) listOf(explicit) else
            listOf(Path.of(PathManager.getHomePath(), "tools/node/bin/node").toString()) +
                (System.getenv("PATH") ?: "").split(java.io.File.pathSeparator).take(32).map { Path.of(it, "node").toString() }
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
        error("找不到 Node 22+，请在设置中指定安装路径")
    }
    fun parser(): String {
        val home = Path.of(PathManager.getHomePath())
        val candidates = listOfNotNull(System.getenv("OHMATE_ARKTS_PARSER")?.let(Path::of),
            home.resolve("tools/arktsdoc/node_modules/typescript"),
            home.resolve("plugins/openharmony/ace-server/node_modules/typescript"),
            System.getenv("DEVECO_SDK_HOME")?.let { Path.of(it, "default/openharmony/ets/build-tools/ets-loader/node_modules/typescript") })
        val actual = candidates.firstOrNull { Files.isRegularFile(it.resolve("package.json")) }
            ?: return "未发现，需检查工程 SDK"
        val metadata = actual.resolve("package.json")
        if (Files.size(metadata) > 64 * 1024) return "包元数据超过读取上限"
        val version = com.google.gson.JsonParser.parseString(Files.readString(metadata)).asJsonObject.get("version")?.asString ?: "版本未知"
        return "$version\n$actual · API 能力由实际任务解析核验"
    }
}
