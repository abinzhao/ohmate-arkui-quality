package io.quallens.service

import com.intellij.openapi.application.PathManager
import io.quallens.bridge.Protocol
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.security.MessageDigest
import java.util.HexFormat

/** Core belongs to the JAR, including installations without an adjacent core directory. */
object BundledCore {
    private fun limit(name: String) = if (name == "manifest.json") 65535 else BundleExporter.limit(name)

    private fun embedded(name: String): ByteArray {
        val limit = limit(name)
        val bytes = requireNotNull(javaClass.getResourceAsStream("/core/$name")) { "随附 Core 资源缺失，请重新安装完整插件" }
            .use { it.readNBytes(limit + 1) }
        require(bytes.isNotEmpty() && bytes.size <= limit) { "PACKAGE_SIZE" }
        return bytes
    }

    fun files(): Map<String, ByteArray> = BundleExporter.resourceNames.associateWith(::embedded).also(BundleExporter::validateFiles)

    /** 仅从校验通过的内嵌资源投影身份，调用方在后台读取。 */
    fun identity(): com.google.gson.JsonObject {
        val resources = files()
        val manifest = com.google.gson.JsonParser.parseString(String(resources.getValue("manifest.json"), Charsets.UTF_8)).asJsonObject
        return com.google.gson.JsonObject().apply {
            addProperty("version", manifest.get("version").asString)
            addProperty("manifestHash", Protocol.hash(resources.getValue("manifest.json")))
            add("resources", manifest.getAsJsonObject("files").deepCopy())
            add("kit", manifest.getAsJsonObject("kit").deepCopy())
        }
    }

    @Synchronized
    fun directory(cache: Path = Path.of(PathManager.getSystemPath(), "quallens")): Path {
        val manifestBytes = embedded("manifest.json")
        val entries = BundleExporter.validateManifest(manifestBytes).getAsJsonObject("files")
        val identity = Protocol.hash(manifestBytes)
        require(!Files.isSymbolicLink(cache)) { "PACKAGE_PATH" }
        Files.createDirectories(cache)
        val root = cache.resolve("core-$identity")
        require(!Files.isSymbolicLink(root)) { "PACKAGE_PATH" }
        Files.createDirectories(root)
        val buffer = ByteArray(64 * 1024)
        for (name in BundleExporter.resourceNames) {
            val target = root.resolve(name)
            val expected = if (name == "manifest.json") identity else entries.get(name).asString
            val limit = limit(name)
            // 内嵌清单是唯一校验依据。缓存每次核对字节，仅在缺失或损坏时读取对应的内嵌资源。
            if (!matches(target, limit, expected, buffer)) {
                val bytes = if (name == "manifest.json") manifestBytes else embedded(name)
                require(Protocol.hash(bytes) == expected) { "PACKAGE_HASH" }
                val temp = Files.createTempFile(root, ".$name-", ".pending")
                try {
                    Files.write(temp, bytes)
                    require(!Files.isSymbolicLink(target)) { "PACKAGE_PATH" }
                    Files.move(temp, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
                } finally { Files.deleteIfExists(temp) }
                require(matches(target, limit, expected, buffer)) { "PACKAGE_HASH" }
            }
        }
        return root
    }

    private fun matches(file: Path, limit: Int, expected: String, buffer: ByteArray): Boolean {
        require(!Files.isSymbolicLink(file)) { "PACKAGE_PATH" }
        if (!Files.exists(file, NOFOLLOW_LINKS)) return false
        require(Files.isRegularFile(file, NOFOLLOW_LINKS)) { "PACKAGE_PATH" }
        if (Files.size(file) !in 1L..limit.toLong()) return false
        val digest = MessageDigest.getInstance("SHA-256")
        var length = 0
        Files.newInputStream(file, NOFOLLOW_LINKS).use { input ->
            while (true) {
                val count = input.read(buffer, 0, minOf(buffer.size, limit - length + 1))
                if (count < 0) break
                length += count
                if (length > limit) return false
                digest.update(buffer, 0, count)
            }
        }
        return length > 0 && HexFormat.of().formatHex(digest.digest()) == expected
    }
}
