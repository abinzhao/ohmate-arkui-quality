package io.quallens.service

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import io.quallens.bridge.Protocol
import io.quallens.ui.WorkbenchText
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.StandardCopyOption

/** 归档只保存机器结果；任何历史记录均不恢复到 Inspection 或当前门禁缓存。 */
class ReportArchive(private val root: Path) {
    private val projectId = Protocol.hash(root.toAbsolutePath().normalize().toString())
    private fun identity() = Protocol.hash(root.toRealPath().toString())
    private fun directory(): Path {
        val actualRoot = root.toRealPath()
        val directory = root.resolve(".quallens/runs")
        for (relative in listOf(".quallens", ".quallens/runs")) {
            val current = root.resolve(relative)
            require(!Files.isSymbolicLink(current)) { "归档目录不能是符号链接" }
            Files.createDirectories(current)
            require(current.toRealPath().startsWith(actualRoot)) { "归档路径越界" }
        }
        return directory
    }
    private fun valid(report: JsonObject) {
        require(report.get("schemaVersion")?.asString?.matches(Regex("1\\.\\d+")) == true) { "归档版本不兼容" }
        require(report.get("runId")?.asString?.matches(Regex("[a-zA-Z0-9-]{1,128}")) == true) { "非法归档 ID" }
        require(report.get("status")?.asString in setOf("completed", "incomplete", "failed", "cancelled")) { "只归档终态" }
        if (report.has("archiveKind")) {
            // mcp 为已下线能力的旧归档，只允许读取展示，不再由当前版本写入。
            require(report.get("archiveKind")?.asString == "runtime" &&
                report.get("taskType")?.asString in setOf("runtime", "mcp")) { "未知工具归档类型" }
            require(report.get("label")?.isJsonPrimitive == true && report.get("label").asString.length in 1..160) { "工具归档标题无效" }
            require(!report.has("runtimeResponse") || report.get("runtimeResponse").isJsonObject) { "工具归档结果无效" }
            require(report.get("taskType").asString == "mcp" ||
                report.get("status").asString in setOf("failed", "cancelled") || report.has("runtimeResponse")) { "工具归档缺少结果" }
        }
    }
    fun save(task: QualityTask) {
        require(task.type == "runtime" && !task.archived) { "仅保存当前工具任务" }
        val report = synchronized(task) {
            JsonObject().apply {
                addProperty("schemaVersion", "1.0"); addProperty("archiveKind", "runtime")
                addProperty("runId", task.reportId ?: error("工具任务缺少请求身份"))
                addProperty("taskType", task.type); addProperty("status", task.status)
                addProperty("label", task.label.take(160)); addProperty("message", task.message.take(1000))
                task.runtimeResult?.let { add("runtimeResponse", it.deepCopy()) }
            }
        }
        save(report)
    }
    @Synchronized fun save(report: JsonObject) {
        valid(report)
        val content = report.toString()
        require(content.toByteArray(Charsets.UTF_8).size <= Protocol.MAX_BYTES) { "归档大小超限" }
        val directory = directory()
        val envelope = JsonObject().apply {
            addProperty("schemaVersion", "1.0"); addProperty("projectId", identity())
            addProperty("contentHash", Protocol.hash(content)); add("report", report)
        }
        val target = directory.resolve("${report.get("runId").asString}.json")
        require(!Files.isSymbolicLink(target)) { "归档文件不能是符号链接" }
        val temporary = Files.createTempFile(directory, "report-", ".tmp")
        try {
            Files.writeString(temporary, envelope.toString())
            Files.move(temporary, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        } finally { Files.deleteIfExists(temporary) }
        val entries = entries(directory)
        entries.drop(100).filter { read(it) != null }.forEach(Files::deleteIfExists)
    }
    private fun entries(directory: Path): List<Path> = Files.list(directory).use { files ->
        files.filter { it.fileName.toString().matches(Regex("[a-zA-Z0-9-]{1,128}\\.json")) &&
            Files.isRegularFile(it, LinkOption.NOFOLLOW_LINKS) }
            .sorted(Comparator.comparing<Path, Long> { Files.getLastModifiedTime(it).toMillis() }.reversed())
            .limit(200).toList()
    }
    private fun read(file: Path): JsonObject? = runCatching {
        require(Files.size(file) <= Protocol.MAX_BYTES + 1024)
        val envelope = JsonParser.parseString(Files.readString(file)).asJsonObject
        require(envelope.get("schemaVersion").asString == "1.0" && envelope.get("projectId").asString in setOf(projectId, identity()))
        val report = envelope.getAsJsonObject("report"); valid(report)
        require(envelope.get("contentHash").asString == Protocol.hash(report.toString()))
        report
    }.getOrNull()
    private val rejectedFiles = LinkedHashSet<String>()
    /** 旧版本 schema、损坏或身份不符的报告不进入列表，但必须让用户知道有内容被跳过。 */
    @Volatile var rejectedCount = 0; private set
    fun rejectedNotice(): String = if (rejectedCount == 0) "" else {
        val names = rejectedFiles.take(3).joinToString("、")
        val suffix = if (rejectedFiles.size > 3) " 等" else ""
        WorkbenchText.text(
            "有 $rejectedCount 份旧版本、损坏或身份不符的报告未显示（$names$suffix）；请重新生成或清理归档。",
            "$rejectedCount old, damaged or foreign reports were skipped ($names$suffix); regenerate them or clear the archive.")
    }
    @Synchronized fun load(): List<JsonObject> = runCatching {
        rejectedFiles.clear()
        entries(directory()).mapNotNull { file ->
            read(file).also { if (it == null) rejectedFiles.add(file.fileName.toString()) }
        }.take(100)
    }.getOrDefault(emptyList()).also { rejectedCount = rejectedFiles.size }

    /** 只清理本工程归档目录中超过保留期的报告文件，不触碰源码、配置或用户其它资料。 */
    @Synchronized fun pruneOlderThan(days: Int) {
        require(days in setOf(7, 30, 90)) { "保留时间无效" }
        val cutoff = System.currentTimeMillis() - days.toLong() * 24 * 60 * 60 * 1000
        entries(directory()).forEach { file ->
            if (Files.getLastModifiedTime(file, LinkOption.NOFOLLOW_LINKS).toMillis() < cutoff && read(file) != null)
                Files.deleteIfExists(file)
        }
    }

    /** 清理本工程报告归档；返回删除数量，便于 UI 显示真实结果。 */
    @Synchronized fun clear(): Int {
        var removed = 0
        entries(directory()).forEach { file -> if (Files.deleteIfExists(file)) removed += 1 }
        return removed
    }
    fun loadTasks(): List<QualityTask> = load().mapNotNull { report -> runCatching {
        val runtime = report.get("archiveKind")?.asString == "runtime"
        val type = report.get("taskType").asString
        val legacyTool = runtime && type == "mcp"
        val title = report.get("label")?.asString?.takeIf { it.isNotBlank() } ?: report.get("runId").asString
        QualityTask(when {
            legacyTool -> WorkbenchText.text("历史外部工具 · $title", "Legacy external tool · $title")
            runtime -> title
            else -> "历史 $type"
        }, false, type, true).apply {
            transition("running"); transition(report.get("status").asString)
            if (runtime) {
                archivedReportId = report.get("runId").asString
                runtimeResult = report.getAsJsonObject("runtimeResponse")?.deepCopy()
                runtimeReport = runtimeResult?.let { RuntimeReport.from(it, label) }
                message = runtimeReport?.summary ?: report.get("message")?.asString.orEmpty()
            } else {
                result = report; message = "归档，仅供阅读，不能满足当前检查"
            }
            if (legacyTool) message = WorkbenchText.text(
                "历史外部工具归档：只读；该能力已下线，不进入新任务或检查缓存。",
                "Legacy external tool archive: read-only; this capability is retired and never enters new tasks or check caches.")
        }
    }.getOrNull() }
}
