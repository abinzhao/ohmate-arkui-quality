package io.quallens.service

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import io.quallens.bridge.Protocol
import java.nio.file.Files
import java.nio.file.Path
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

object BundleExporter {
    internal val resourceNames = listOf("manifest.json", "bridge.mjs", "quallens.mjs", "launcher.mjs", "hvigor-plugin.cjs", "restore.mjs", "LICENSE", "NOTICE", "knowledge.json.gz", "heavy-tools.json.gz", "quallens-debug-kit.har")
    private val allowed = resourceNames.drop(1).toSet()
    private val sha256 = Regex("[a-f0-9]{64}")
    fun limit(name: String) = (when (name) { "knowledge.json.gz" -> 24; "heavy-tools.json.gz" -> 8; else -> 4 }) * 1024 * 1024
    internal fun validateManifest(bytes: ByteArray): JsonObject {
        require(bytes.isNotEmpty() && bytes.size < 65536) { "PACKAGE_MANIFEST" }
        val manifest = JsonParser.parseString(String(bytes, Charsets.UTF_8)).asJsonObject
        require(manifest.get("schemaVersion").asString == "1.0" &&
            Regex("^\\d+\\.\\d+\\.\\d+(?:[-+][0-9A-Za-z.-]+)?$").matches(manifest.get("version").asString)) { "PACKAGE_VERSION" }
        val kit = manifest.getAsJsonObject("kit")
        require(kit.get("available").asBoolean && kit.get("name").asString == "@quallens/debug-kit" &&
            kit.get("minimumApi").asInt == 20 && kit.get("byteCodeHar").asBoolean) { "PACKAGE_KIT" }
        val entries = manifest.getAsJsonObject("files")
        require(entries.keySet() == allowed) { "PACKAGE_FILES" }
        require(entries.entrySet().all { (_, value) -> value.isJsonPrimitive && value.asJsonPrimitive.isString &&
            value.asString.matches(sha256) }) { "PACKAGE_HASH" }
        return manifest
    }
    fun validateFiles(files: Map<String, ByteArray>) {
        require(files.keys == allowed + "manifest.json") { "PACKAGE_FILES" }
        val entries = validateManifest(files.getValue("manifest.json")).getAsJsonObject("files")
        allowed.forEach { name ->
            val bytes = files.getValue(name)
            require(bytes.size <= limit(name)) { "PACKAGE_SIZE" }
            require(Protocol.hash(bytes) == entries.get(name).asString) { "PACKAGE_HASH" }
        }
    }
    fun export(target: Path) {
        val files = BundledCore.files()
        ZipOutputStream(Files.newOutputStream(target, java.nio.file.StandardOpenOption.CREATE_NEW)).use { zip ->
            files.forEach { (name, bytes) ->
                zip.putNextEntry(ZipEntry(name).apply { time = 0 }); zip.write(bytes); zip.closeEntry()
            }
        }
    }
}
