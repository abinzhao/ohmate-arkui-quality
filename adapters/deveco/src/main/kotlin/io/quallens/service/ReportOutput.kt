package io.quallens.service

import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.AtomicMoveNotSupportedException

/** Publish complete report bytes; readers never observe the created-but-empty destination. */
object ReportOutput {
    fun write(target: Path, content: String) {
        val output = target.toAbsolutePath().normalize()
        require(!Files.isSymbolicLink(output)) { "EXPORT_PATH" }
        val temporary = Files.createTempFile(output.parent, ".quallens-report-", ".tmp")
        try {
            Files.writeString(temporary, content, Charsets.UTF_8)
            try { Files.move(temporary, output, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE) }
            catch (_: AtomicMoveNotSupportedException) {
                Files.move(temporary, output, StandardCopyOption.REPLACE_EXISTING)
            }
        } finally { Files.deleteIfExists(temporary) }
    }
}
