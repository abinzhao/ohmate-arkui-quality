package io.ohmate.service

import com.intellij.openapi.application.PathManager
import io.ohmate.bridge.Protocol
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption

/** Core belongs to the JAR, including installations without an adjacent core directory. */
object BundledCore {
    private val names = listOf("manifest.json", "bridge.mjs", "ohmate.mjs", "launcher.mjs", "hvigor-plugin.cjs", "restore.mjs", "LICENSE", "NOTICE", "skills.json", "knowledge.json.gz", "heavy-tools.json.gz", "ohmate-debug-kit.har")
    fun files(): Map<String, ByteArray> = names.associateWith { name ->
        val limit = if (name == "manifest.json") 65535 else BundleExporter.limit(name)
        val bytes = requireNotNull(javaClass.getResourceAsStream("/core/$name")) { "随附 Core 资源缺失，请重新安装完整插件" }
            .use { it.readNBytes(limit + 1) }
        require(bytes.isNotEmpty() && bytes.size <= limit) { "PACKAGE_SIZE" }
        bytes
    }.also(BundleExporter::validateFiles)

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
    fun directory(cache: Path = Path.of(PathManager.getSystemPath(), "ohmate")): Path {
        val files = files()
        require(!Files.isSymbolicLink(cache)) { "PACKAGE_PATH" }
        Files.createDirectories(cache)
        val identity = Protocol.hash(String(files.getValue("manifest.json"), Charsets.UTF_8))
        val root = cache.resolve("core-$identity")
        require(!Files.isSymbolicLink(root)) { "PACKAGE_PATH" }
        Files.createDirectories(root)
        // Repair partial or damaged caches using the embedded, validated bytes; never fetch code.
        files.forEach { (name, bytes) ->
            val target = root.resolve(name)
            require(!Files.isSymbolicLink(target)) { "PACKAGE_PATH" }
            val current = Files.isRegularFile(target) && Files.size(target) == bytes.size.toLong() &&
                Files.readAllBytes(target).contentEquals(bytes)
            if (!current) {
                val temp = Files.createTempFile(root, ".$name-", ".pending")
                try {
                    Files.write(temp, bytes)
                    Files.move(temp, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
                } finally { Files.deleteIfExists(temp) }
            }
        }
        BundleExporter.validate(root)
        return root
    }
}
