package io.quallens.service

import com.google.gson.JsonParser
import io.quallens.bridge.Protocol
import java.nio.file.Files
import java.nio.file.Path
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

object BundleExporter {
    private val allowed = setOf("bridge.mjs", "quallens.mjs", "launcher.mjs", "hvigor-plugin.cjs", "restore.mjs", "LICENSE", "NOTICE", "knowledge.json.gz", "heavy-tools.json.gz", "quallens-debug-kit.har")
    fun limit(name: String) = (when (name) { "knowledge.json.gz" -> 24; "heavy-tools.json.gz" -> 8; else -> 4 }) * 1024 * 1024
    fun validateFiles(files: Map<String, ByteArray>) {
        require(files.keys == allowed + "manifest.json") { "PACKAGE_FILES" }
        val manifest = JsonParser.parseString(String(files.getValue("manifest.json"), Charsets.UTF_8)).asJsonObject
        require(manifest.get("schemaVersion").asString == "1.0" &&
            Regex("^\\d+\\.\\d+\\.\\d+(?:[-+][0-9A-Za-z.-]+)?$").matches(manifest.get("version").asString)) { "PACKAGE_VERSION" }
        val kit = manifest.getAsJsonObject("kit")
        require(kit.get("available").asBoolean && kit.get("name").asString == "@quallens/debug-kit" &&
            kit.get("minimumApi").asInt == 20 && kit.get("byteCodeHar").asBoolean) { "PACKAGE_KIT" }
        val entries = manifest.getAsJsonObject("files")
        require(entries.keySet() == allowed) { "PACKAGE_FILES" }
        allowed.forEach { name ->
            val bytes = files.getValue(name)
            require(bytes.size <= limit(name)) { "PACKAGE_SIZE" }
            require(Protocol.hash(bytes) == entries.get(name).asString) { "PACKAGE_HASH" }
        }
    }
    fun validate(root: Path): Map<String, ByteArray> {
        require(!Files.isSymbolicLink(root)) { "PACKAGE_PATH" }
        val manifestPath = root.resolve("manifest.json")
        require(!Files.isSymbolicLink(manifestPath) && Files.size(manifestPath) < 65536) { "PACKAGE_MANIFEST" }
        val text = Files.readString(manifestPath)
        val manifest = JsonParser.parseString(text).asJsonObject
        require(manifest.get("schemaVersion").asString == "1.0" &&
            Regex("^\\d+\\.\\d+\\.\\d+(?:[-+][0-9A-Za-z.-]+)?$").matches(manifest.get("version").asString)) { "PACKAGE_VERSION" }
        val entries = manifest.getAsJsonObject("files")
        require(entries.keySet() == allowed) { "PACKAGE_FILES" }
        val files = linkedMapOf("manifest.json" to text.toByteArray(Charsets.UTF_8))
        allowed.sorted().forEach { name ->
            val file = root.resolve(name)
            require(!Files.isSymbolicLink(file) && Files.size(file) <= limit(name)) { "PACKAGE_PATH" }
            val bytes = Files.readAllBytes(file)
            require(Protocol.hash(bytes) == entries.get(name).asString) { "PACKAGE_HASH" }
            files[name] = bytes
        }
        validateFiles(files)
        return files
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
