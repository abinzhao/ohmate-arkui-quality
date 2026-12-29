package io.quallens.service

import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import io.quallens.bridge.Protocol
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.StandardOpenOption
import java.nio.file.attribute.BasicFileAttributes

/** 工程质量输入的后台重核；逐级排除符号链接，限制读入字节，不在 EDT 调用。 */
object QualityInputFiles {
    /** Disk hash remains raw; FileDocumentManager presents saved line separators as LF. */
    fun savedDocumentMatches(raw: String, editor: String): Boolean =
        raw.replace("\r\n", "\n").replace('\r', '\n') == editor
    private val configurationNames = setOf("quallens.config.json5", "build-profile.json5", "oh-package.json5",
        "module.json5", "app.json5", "hvigorfile.ts")
    private val dependencyNames = setOf("oh-package-lock.json5")
    private val generatedExamples = Regex("(?:^|/)src/main/ets/quallens_examples(?:/|$)")
    fun configuration(path: String) = path.substringAfterLast('/') in configurationNames
    private val profile = Regex("(?:^|/)src/main/resources/base/profile/[A-Za-z0-9_-]+\\.json$")
    /** 仅判断文档资源变化，不将页面表加入扫描配置或未保存快照的读取范围。 */
    fun docsProfile(path: String) = profile.containsMatchIn(path)
    fun savedDocsSnapshot(root: Path, relative: String, bytes: Long, editor: String): Pair<String, String> {
        val (raw, hash) = text(root, relative, bytes)
        require(raw != null && savedDocumentMatches(raw, editor)) { "STALE: 文档源码已变化" }
        return raw to hash
    }
    /** 依赖锁由构建/同步生成；只有依赖分析使用它，不应使文档、配置或 Crash 报告失效。 */
    fun dependencies(path: String) = path.substringAfterLast('/') in dependencyNames
    fun relevant(path: String) = configuration(path) ||
        Regex("/src/main/resources/(?:[^/]+/)*element/[^/]+\\.json$").containsMatchIn(path) ||
        path.endsWith(".har") || path.endsWith(".hsp")
    /** 预览示例由 QualLens 生成并维护，不进入质量输入；其创建/保存不能使当前报告失效。 */
    fun generatedExample(path: String) = generatedExamples.containsMatchIn(path.replace('\\', '/'))
    /** 只有 ArkTS/TypeScript 源码内容变化才改变源码输入世代；导出的 HTML/JSON/Markdown 等产物不是输入。 */
    fun source(path: String) = path.substringAfterLast('.', "").lowercase() in setOf("ets", "ts")
    fun guarded(root: Path, relative: String): Path {
        require(relative.isNotEmpty() && !relative.contains('\\') && !relative.contains('\u0000')) { "PATH" }
        val part = Path.of(relative)
        require(!part.isAbsolute && part.none { it.toString() in setOf(".", "..") }) { "PATH" }
        val base = root.toRealPath()
        var target = base
        part.forEach {
            check(!Thread.currentThread().isInterrupted) { "CANCELLED" }
            target = target.resolve(it)
            require(!Files.isSymbolicLink(target)) { "SYMLINK" }
        }
        require(target.toRealPath().startsWith(base)) { "PATH" }
        return target
    }
    fun text(root: Path, relative: String, expectedBytes: Long, archive: Boolean = false): Pair<String?, String> {
        require(expectedBytes in 0..32L * 1024 * 1024 && (archive || expectedBytes <= 1024 * 1024)) { "SIZE" }
        val bytes = readBytes(root, relative, expectedBytes)
        val text = if (archive) null else bytes.toString(Charsets.UTF_8)
        return text to (text?.let(Protocol::hash) ?: Protocol.hash(bytes))
    }
    /** 核对磁盘元数据后比较依赖图；无法解析时保留字节级判断。 */
    fun dependencyHash(root: Path, relative: String, bytes: Long, timestamp: Long): String? = runCatching {
        require(dependencies(relative) && bytes in 0..1024L * 1024) { "SIZE" }
        val raw = readBytes(root, relative, bytes, timestamp)
        val canonical = runCatching {
            val lock = JsonParser.parseString(raw.toString(Charsets.UTF_8)).asJsonObject
            check(lock.get("lockfileVersion").asInt in 2..3)
            val packages = lock.getAsJsonObject("packages")
            packages.entrySet().forEach { (_, value) ->
                if (value.isJsonObject) {
                    val pkg = value.asJsonObject
                    val bookkeeping = pkg.get("maskedByOverrideDependencyMap")
                    // 本地包的这项记录不改变 specifier、实际路径或包内容；其它输入照常纳入比较。
                    if (pkg.get("registryType")?.takeIf { it.isJsonPrimitive }?.asString == "local" &&
                        bookkeeping?.isJsonPrimitive == true && bookkeeping.asJsonPrimitive.isBoolean) {
                        pkg.remove("maskedByOverrideDependencyMap")
                    }
                }
            }
            ordered(lock).toString()
        }.getOrNull()
        if (canonical == null) "raw:" + Protocol.hash(raw) else "lock:" + Protocol.hash(canonical)
    }.getOrNull()
    private fun ordered(value: JsonElement): JsonElement = when {
        value.isJsonObject -> JsonObject().apply {
            value.asJsonObject.entrySet().sortedBy { it.key }.forEach { (key, item) -> add(key, ordered(item)) }
        }
        value.isJsonArray -> JsonArray().apply { value.asJsonArray.forEach { add(ordered(it)) } }
        else -> value
    }
    private fun readBytes(root: Path, relative: String, expectedBytes: Long, timestamp: Long? = null): ByteArray {
        val target = guarded(root, relative)
        val before = Files.readAttributes(target, BasicFileAttributes::class.java, LinkOption.NOFOLLOW_LINKS)
        require(before.isRegularFile && before.size() == expectedBytes &&
            (timestamp == null || before.lastModifiedTime().toMillis() == timestamp)) { "STALE" }
        val buffer = ByteBuffer.allocate(expectedBytes.toInt() + 1)
        FileChannel.open(target, StandardOpenOption.READ, LinkOption.NOFOLLOW_LINKS).use { channel ->
            while (buffer.hasRemaining()) {
                check(!Thread.currentThread().isInterrupted) { "CANCELLED" }
                if (channel.read(buffer) < 0) break
            }
        }
        val after = Files.readAttributes(guarded(root, relative), BasicFileAttributes::class.java, LinkOption.NOFOLLOW_LINKS)
        require(buffer.position().toLong() == expectedBytes && before.size() == after.size() &&
            before.lastModifiedTime() == after.lastModifiedTime() && before.fileKey() == after.fileKey()) { "STALE" }
        return buffer.array().copyOf(expectedBytes.toInt())
    }
}
