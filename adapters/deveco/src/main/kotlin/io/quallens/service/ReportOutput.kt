package io.quallens.service

import com.google.gson.JsonObject
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.AtomicMoveNotSupportedException
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

/** Publish complete report bytes; readers never observe the created-but-empty destination. */
object ReportOutput {
    fun write(target: Path, content: String) {
        publish(target, true) { temporary -> Files.writeString(temporary, content, Charsets.UTF_8) }
    }

    /** One archive publishes the whole site at once and never leaves old detail pages behind. */
    fun writeSite(target: Path, site: JsonObject) {
        require(site.has("index.html") && site.size() in 1..600) { "DOCS_SITE_CONTENT" }
        val entryName = Regex("(?:[A-Za-z0-9_-]+/)?[A-Za-z0-9_][A-Za-z0-9._-]{0,160}\\.(?:html|json)")
        publish(target, false) { temporary ->
            ZipOutputStream(Files.newOutputStream(temporary)).use { archive ->
                var total = 0L
                site.entrySet().sortedBy { it.key }.forEach { (name, value) ->
                    require(entryName.matches(name) && value.isJsonPrimitive && value.asJsonPrimitive.isString) { "DOCS_SITE_ENTRY" }
                    val bytes = value.asString.toByteArray(Charsets.UTF_8)
                    total += bytes.size
                    require(bytes.isNotEmpty() && total <= 24L * 1024 * 1024) { "DOCS_SITE_SIZE" }
                    archive.putNextEntry(ZipEntry(name).apply { time = 0 })
                    archive.write(bytes)
                    archive.closeEntry()
                }
            }
        }
    }

    private fun publish(target: Path, allowFallback: Boolean, prepare: (Path) -> Unit) {
        val output = target.toAbsolutePath().normalize()
        require(!Files.isSymbolicLink(output)) { "EXPORT_PATH" }
        val temporary = Files.createTempFile(output.parent, ".quallens-report-", ".tmp")
        try {
            prepare(temporary)
            try { Files.move(temporary, output, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE) }
            catch (error: AtomicMoveNotSupportedException) {
                if (!allowFallback) throw error
                Files.move(temporary, output, StandardCopyOption.REPLACE_EXISTING)
            }
        } finally { Files.deleteIfExists(temporary) }
    }
}
