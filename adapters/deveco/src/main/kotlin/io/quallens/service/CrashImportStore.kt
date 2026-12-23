package io.quallens.service

import com.google.gson.JsonObject
import io.quallens.bridge.Protocol
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.time.Instant

/** 故障导入受控副本：分析只读取工程内副本，原件绝对路径不进入任务、归档或导出。 */
object CrashImportStore {
    const val LOG_LIMIT = 2L * 1024 * 1024
    const val ZIP_LIMIT = 16L * 1024 * 1024
    private val namePattern = Regex("[^A-Za-z0-9._-]")
    private val extensions = setOf("zip", "json", "log", "txt")

    data class Imported(val copy: Path, val contentHash: String, val size: Long, val name: String)

    fun import(projectRoot: Path, source: Path): Imported {
        require(Files.isRegularFile(source, NOFOLLOW_LINKS) && Files.isReadable(source)) { "故障文件不可读" }
        val size = Files.size(source)
        require(size <= limit(source)) { "故障文件超过导入上限" }
        val hash = hash(source)
        val name = safeName(source.fileName.toString())
        val directory = projectRoot.resolve(".quallens").resolve("imports").resolve(hash)
        Files.createDirectories(directory)
        val copy = directory.resolve(name)
        if (!Files.isRegularFile(copy, NOFOLLOW_LINKS) || Files.size(copy) != size || hash(copy) != hash) {
            val staging = Files.createTempFile(directory, ".stage-", ".tmp")
            try {
                Files.copy(source, staging, StandardCopyOption.REPLACE_EXISTING)
                require(hash(staging) == hash) { "故障文件在导入过程中发生变化" }
                Files.move(staging, copy, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
            } finally {
                Files.deleteIfExists(staging)
            }
        }
        val identity = JsonObject().apply {
            addProperty("schema", "quallens.crash-import/1")
            addProperty("contentHash", hash)
            addProperty("size", size)
            addProperty("name", name)
            addProperty("importedAt", Instant.now().toString())
        }
        Files.writeString(directory.resolve("identity.json"), identity.toString())
        return Imported(copy, hash, size, name)
    }

    fun verify(file: Path, expectedHash: String): Boolean = runCatching {
        Files.isRegularFile(file, NOFOLLOW_LINKS) && hash(file) == expectedHash
    }.getOrDefault(false)

    fun hash(file: Path): String {
        require(Files.isRegularFile(file, NOFOLLOW_LINKS)) { "受管故障副本不可用" }
        return Protocol.hash(Files.readAllBytes(file))
    }

    private fun limit(file: Path): Long =
        if (file.fileName.toString().endsWith(".zip", ignoreCase = true)) ZIP_LIMIT else LOG_LIMIT

    /** 只保留可定位文件名所需的 ASCII 片段与已知扩展名；不改写扩展名以免改变解析分支。 */
    private fun safeName(name: String): String {
        val extension = name.substringAfterLast('.', "").lowercase()
        val base = namePattern.replace(name, "_").trim('.', '_').take(96).ifBlank { "crash-input" }
        if (base.equals("identity.json", ignoreCase = true)) return "fault-identity.json"
        return if (extension in extensions && base.endsWith(".$extension", ignoreCase = true)) base
        else "$base${if (extension in extensions) ".$extension" else ".log"}"
    }
}
