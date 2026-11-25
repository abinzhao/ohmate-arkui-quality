package io.quallens

import com.google.gson.JsonObject
import io.quallens.service.QualityTask
import io.quallens.service.ReportArchive
import io.quallens.service.TaskHistory
import io.quallens.bridge.Protocol
import java.nio.file.Files
import java.nio.file.Path
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir

class TaskHistoryTest {
    private fun scan(id: String, date: String, archived: Boolean = false, automatic: Boolean = false) =
        QualityTask(id, automatic, "scan", archived).apply {
            result = JsonObject().apply {
                addProperty("runId", id)
                addProperty("finishedAt", date)
            }
            transition("running")
            transition("completed")
        }

    @Test fun `home includes restored results once and sorts completed work`() {
        val archive = scan("restored", "2026-11-25T16:00:00Z", archived = true)
        val current = scan("restored", "2026-11-25T16:00:00Z")
        val early = scan("old", "2026-11-25T15:00:00Z", archived = true)
        val automatic = scan("automatic", "2026-11-25T18:00:00Z", automatic = true)
        assertEquals(listOf(archive), TaskHistory.recentReports(listOf(archive)))
        assertEquals(listOf(current, early), TaskHistory.recentReports(listOf(early, archive, automatic, current,
            QualityTask("in progress", false))))
    }

    @Test fun `only live manual terminal tasks produce one completion notification`() {
        val background = QualityTask("background", false, "crash")
        background.transition("running")
        assertFalse(background.takeCompletionNotice())
        background.transition("incomplete")
        assertTrue(background.takeCompletionNotice())
        assertFalse(background.takeCompletionNotice())
        assertFalse(scan("archive", "", archived = true).takeCompletionNotice())
        assertFalse(scan("auto", "", automatic = true).takeCompletionNotice())
        val cancelled = QualityTask("cancelled", false)
        cancelled.transition("cancelled")
        assertFalse(cancelled.takeCompletionNotice())
    }

    @Test fun `node can read JVM archive including escaped Unicode`(@TempDir project: Path) {
        val root = project.toRealPath()
        val report = JsonObject().apply {
            addProperty("schemaVersion", "1.0")
            addProperty("runId", "jvm-golden")
            addProperty("status", "completed")
            addProperty("taskType", "docs")
            addProperty("projectId", Protocol.hash(root.toString()))
            addProperty("inputHash", Protocol.hash("golden"))
            addProperty("producer", "core@test")
            addProperty("startedAt", "2026-11-25T16:00:00Z")
            addProperty("finishedAt", "2026-11-25T16:00:01Z")
            add("environment", JsonObject().apply { addProperty("coreVersion", "test") })
            listOf("findings", "scope", "missing", "errors", "evidence").forEach {
                add(it, com.google.gson.JsonArray())
            }
            addProperty("notes", "文本\u2028分隔\u2029和 😀")
            add("metrics", JsonObject().apply { addProperty("elapsed", 1.0); addProperty("small", 1.2e-5) })
        }
        val archive = ReportArchive(root)
        archive.save(report)
        val cli = Path.of("../../build/node/quallens.mjs").toAbsolutePath().normalize()
        assertTrue(Files.isRegularFile(cli), "test:ide builds the bundled CLI")
        val command = ProcessBuilder("node", cli.toString(), "report", "show", "jvm-golden", "--project", root.toString())
            .redirectErrorStream(true).start()
        try {
            assertTrue(command.waitFor(15, java.util.concurrent.TimeUnit.SECONDS), "CLI archive read timed out")
            val text = command.inputStream.bufferedReader().readText()
            assertEquals(0, command.exitValue(), text)
            assertEquals(report.get("notes").asString,
                com.google.gson.JsonParser.parseString(text).asJsonObject.getAsJsonObject("data").get("notes").asString)
        } finally { command.destroyForcibly() }
    }
}
