package io.ohmate.service

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import io.ohmate.bridge.Protocol
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.StandardCopyOption

/** 归档只保存机器结果；任何历史记录均不恢复到 Inspection 或当前门禁缓存。 */
class ReportArchive(private val root: Path) {
    private val projectId = Protocol.hash(root.toAbsolutePath().normalize().toString())
    private fun directory(): Path {
        val actualRoot = root.toRealPath()
        val directory = root.resolve(".ohmate/runs")
        for (relative in listOf(".ohmate", ".ohmate/runs")) {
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
    }
    @Synchronized fun save(report: JsonObject) {
        valid(report)
        val content = report.toString()
        require(content.toByteArray(Charsets.UTF_8).size <= Protocol.MAX_BYTES) { "归档大小超限" }
        val directory = directory()
        val envelope = JsonObject().apply {
            addProperty("schemaVersion", "1.0"); addProperty("projectId", projectId)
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
        require(envelope.get("schemaVersion").asString == "1.0" && envelope.get("projectId").asString == projectId)
        val report = envelope.getAsJsonObject("report"); valid(report)
        require(envelope.get("contentHash").asString == Protocol.hash(report.toString()))
        report
    }.getOrNull()
    @Synchronized fun load(): List<JsonObject> = runCatching {
        entries(directory()).mapNotNull(::read).take(100)
    }.getOrDefault(emptyList())
}
