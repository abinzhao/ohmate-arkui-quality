package io.ohmate

import com.google.gson.JsonParser
import io.ohmate.service.ReportArchive
import org.junit.Test
import java.nio.file.Files
import kotlin.test.*

class ArchiveTest {
    @Test fun `重启归档可读但篡改不兼容和跨项目报告被拒绝`() {
        val root = Files.createTempDirectory("ohmate-archive-test")
        try {
            val archive = ReportArchive(root)
            val report = JsonParser.parseString("""{"schemaVersion":"1.0","runId":"case-1","status":"completed","taskType":"scan","inputHash":"input","findings":[],"evidence":[],"missing":[],"errors":[]}""").asJsonObject
            archive.save(report)
            assertEquals("case-1", ReportArchive(root).load().single().get("runId").asString)
            val file = root.resolve(".ohmate/runs/case-1.json")
            Files.writeString(file, Files.readString(file).replace("input", "tampered"))
            assertTrue(archive.load().isEmpty())
            report.addProperty("schemaVersion", "2.0")
            assertFails { archive.save(report) }
            Files.deleteIfExists(file)
        } finally {
            Files.walk(root).use { it.sorted(Comparator.reverseOrder()).forEach(Files::deleteIfExists) }
        }
    }
    @Test fun `符号链接归档目录不得向工程外写入`() {
        val root = Files.createTempDirectory("ohmate-archive-test")
        val outside = Files.createTempDirectory("ohmate-archive-outside")
        try {
            Files.createSymbolicLink(root.resolve(".ohmate"), outside)
            assertFails { ReportArchive(root).save(JsonParser.parseString("""{"schemaVersion":"1.0","runId":"a","status":"completed"}""").asJsonObject) }
            assertTrue(Files.list(outside).use { it.findAny().isEmpty })
        } finally { Files.deleteIfExists(root.resolve(".ohmate")); Files.deleteIfExists(root); Files.deleteIfExists(outside) }
    }
}
