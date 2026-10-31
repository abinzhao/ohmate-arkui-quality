package io.ohmate.service

import com.google.gson.JsonParser
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.testFramework.LightVirtualFile
import org.junit.Test
import kotlin.test.*

class ComponentPreviewTest {
    class HostPreview(var selected: VirtualFile? = null, var phase: String = "INITIAL") {
        var starts = 0
        fun getCurrentFile(): VirtualFile? = selected
        fun getPreviewStateEnum(): String = phase
        fun performPreview(file: VirtualFile) { starts++; selected = file; phase = "FINISHED" }
    }
    private fun native(host: HostPreview): NativePreview =
        NativePreview::class.java.getDeclaredConstructor(Any::class.java).apply { isAccessible = true }.newInstance(host)

    @Test fun `restored visible previewer without automatic task falls back to one native request`() {
        val host = HostPreview()
        val file = LightVirtualFile("Example.ets")
        assertEquals("FINISHED", native(host).render(file, true))
        assertEquals(1, host.starts)
        assertSame(file, host.selected)
    }
    @Test fun `matching host result is observed without a second compiler and explicit refresh starts once`() {
        val file = LightVirtualFile("Example.ets")
        val host = HostPreview(file, "FINISHED")
        assertEquals("FINISHED", native(host).render(file, true))
        assertEquals(0, host.starts)
        assertEquals("FINISHED", native(host).render(file, false))
        assertEquals(1, host.starts)
    }
    @Test fun `cancelled preview cannot start fallback compiler`() {
        val host = HostPreview()
        try {
            Thread.currentThread().interrupt()
            assertFailsWith<IllegalStateException> { native(host).render(LightVirtualFile("Example.ets"), true) }
            assertEquals(0, host.starts)
        } finally { Thread.interrupted() }
    }
    private fun report() = JsonParser.parseString("""{"taskType":"docs","inputHash":"current","data":{
        "symbols":[{"id":"0123456789abcdef01234567","kind":"component","file":"entry/src/main/ets/components/Card.ets"}],
        "examples":[{"symbolId":"0123456789abcdef01234567","inputHash":"current","status":"unverified",
        "file":"entry/src/main/ets/ohmate_examples/OHMate_0123456789ab.ets",
        "text":"import { Card as Subject } from '../components/Card';\n\n@ComponentV2\nexport struct OHMate_0123456789ab {\n  build() {\n    Column() { Subject() }\n  }\n}\n"}]}}""").asJsonObject
    @Test fun `native preview adds annotation to the real component example without modifying its contract`() {
        val report = report()
        val before = report.toString()
        val plan = ComponentPreviewPlan.from(report, "0123456789abcdef01234567")
        assertContains(plan.text, "@Preview\n@ComponentV2")
        assertContains(plan.text, "Subject()")
        assertEquals("entry/src/main/ets/ohmate_examples/OHMate_0123456789ab.ets", plan.relative)
        assertEquals(before, report.toString())
    }
    @Test fun `method preview uses a page entry and preserves explicit user invocation`() {
        val report = report()
        val data = report.getAsJsonObject("data")
        data.getAsJsonArray("symbols")[0].asJsonObject.addProperty("kind", "function")
        val sample = data.getAsJsonArray("examples")[0].asJsonObject
        sample.addProperty("text", sample.get("text").asString.replace("Column() { Subject() }",
            "Column() { Button('Run').onClick((): void => { Subject(); }) }"))
        val before = report.toString()
        val plan = ComponentPreviewPlan.from(report, "0123456789abcdef01234567")
        assertContains(plan.text, "@Entry\n@ComponentV2")
        assertFalse(plan.text.contains("@Preview"))
        assertContains(plan.text, ".onClick((): void => { Subject(); })")
        assertEquals(before, report.toString())
    }
    @Test fun `methods unsupported stale and escaping preview targets are rejected`() {
        for (change in listOf("method", "unsupported", "stale", "path")) {
            val report = report()
            val data = report.getAsJsonObject("data")
            val sample = data.getAsJsonArray("examples")[0].asJsonObject
            when (change) {
                "method" -> data.getAsJsonArray("symbols")[0].asJsonObject.addProperty("kind", "function")
                "unsupported" -> sample.addProperty("status", "unsupported")
                "stale" -> sample.addProperty("inputHash", "old")
                "path" -> sample.addProperty("file", "../other/OHMate_0123456789ab.ets")
            }
            assertFailsWith<IllegalArgumentException>(change) { ComponentPreviewPlan.from(report, "0123456789abcdef01234567") }
        }
    }
}
