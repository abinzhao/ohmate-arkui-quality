package io.quallens.ui

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.io.File
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test

class ReportReadingTest {
    @Test fun `与 CLI 和 DSH 使用同一组范围和完成状态`() {
        val cases = JsonParser.parseString(File("../../packages/QualLensDebugKit/validation/report-reading-cases.json").readText()).asJsonArray
        for (sample in cases) {
            val input = sample.asJsonObject
            val expected = input.getAsJsonObject("expected")
            val run = JsonObject().apply { add("status", input.get("status")); add("report", JsonObject().apply {
                add("status", input.get("status"))
                if (input.get("legacy")?.asBoolean != true) {
                    add("reading", expected)
                    add("verification", JsonObject().apply { addProperty("status", "not-run") })
                }
            }) }
            val observed = ReportReading.read(run)
            assertEquals(listOf("scope","execution","coverage","verification").map { expected.get(it).asString },
                listOf(observed.scope, observed.execution, observed.coverage, observed.verification), input.get("label").asString)
            if (observed.coverage == "complete") {
                run.getAsJsonObject("report").getAsJsonObject("verification").addProperty("status", "verified")
                run.getAsJsonObject("report").getAsJsonObject("reading").addProperty("verification", "verified")
                run.addProperty("status", "cancelled")
                assertEquals("unknown", ReportReading.read(run).coverage)
                assertEquals("unknown", ReportReading.read(run).verification)
                run.addProperty("status", "completed")
                run.getAsJsonObject("report").add("execution", JsonObject().apply { addProperty("truncated", true) })
                assertEquals("unknown", ReportReading.read(run).verification)
            }
        }
    }
}
