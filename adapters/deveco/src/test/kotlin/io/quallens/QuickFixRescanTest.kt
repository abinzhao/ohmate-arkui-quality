package io.quallens

import com.google.gson.JsonParser
import com.google.gson.JsonObject
import io.quallens.service.InputIdentity
import io.quallens.service.QualityTask
import io.quallens.service.quickFixRescanCount
import io.quallens.service.awaitQuickFixRescan
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import java.util.concurrent.CompletableFuture

class QuickFixRescanTest {
    private val relative = "entry/src/main/ets/pages/Test.ets"
    private val rule = "ARKUI-DUPLICATE-ATTRIBUTE"
    private val input = InputIdentity("file:///$relative", relative, 42, "b".repeat(64), 3)

    private fun report(): JsonObject = JsonParser.parseString("""{"status":"completed","scope":["$relative"],
        "data":{"scanScope":"current-file"},"evidence":[{"source":"$relative","sourceVersion":"42",
        "contentHash":"${input.hash}","result":"parsed"}],"findings":[
        {"file":"$relative","ruleId":"$rule"},{"file":"Other.ets","ruleId":"$rule"}]}""").asJsonObject

    @Test
    fun `rule counts must come from the completed rescan itself`() {
        val task = QualityTask("Quick Fix", false).apply {
            quickFixRecheck = true; status = "completed"; inputEpoch = input.epoch; result = report()
        }
        val other = QualityTask("自动检查", true).apply {
            status = "completed"; inputEpoch = input.epoch
            result = report().apply { add("findings", com.google.gson.JsonArray()) }
        }
        assertEquals(1, quickFixRescanCount(task, input, rule))
        assertEquals(-1, quickFixRescanCount(other, input, rule), "同版源码的自动扫描不能用作本次复验")
        assertEquals(1, quickFixRescanCount(task, input, rule), "其他任务的报告不参与复验")
        for (status in listOf("incomplete", "queued", "running", "failed", "cancelled")) {
            other.status = status
            assertEquals(-1, quickFixRescanCount(other, input, rule), status)
        }
    }

    @Test
    fun `absence requires a complete single file parse of the same revision and bytes`() {
        val task = QualityTask("Quick Fix", false).apply { quickFixRecheck = true; status = "completed"; inputEpoch = input.epoch }
        task.result = report().apply { addProperty("status", "incomplete") }
        assertEquals(-1, quickFixRescanCount(task, input, rule))
        task.result = report().apply { getAsJsonArray("scope").add("Other.ets") }
        assertEquals(-1, quickFixRescanCount(task, input, rule))
        task.result = report().apply { getAsJsonObject("data").addProperty("scanScope", "project") }
        assertEquals(-1, quickFixRescanCount(task, input, rule))
        task.result = report().apply { getAsJsonArray("evidence")[0].asJsonObject.addProperty("result", "incomplete") }
        assertEquals(-1, quickFixRescanCount(task, input, rule))
        task.result = report()
        assertEquals(-1, quickFixRescanCount(task, input.copy(revision = 43), rule))
        assertEquals(-1, quickFixRescanCount(task, input.copy(hash = "c".repeat(64)), rule))
        assertEquals(-1, quickFixRescanCount(task, input.copy(epoch = 4), rule))
    }

    @Test
    fun `cancelled and timed out verification reject a report delivered late`() {
        val delivery = CompletableFuture<Unit>()
        val task = QualityTask("Quick Fix", false).apply {
            quickFixRecheck = true; inputEpoch = input.epoch
            transition("running"); job = delivery
        }
        assertFalse(awaitQuickFixRescan(task, 0), "未交付的扫描超时时不能判定成功")
        assertTrue(task.transition("cancelled"))
        task.result = report()
        assertFalse(task.transition("completed"), "迟到报告不得覆盖取消终态")
        delivery.complete(Unit)
        assertFalse(awaitQuickFixRescan(task, 0))
        assertEquals(-1, quickFixRescanCount(task, input, rule))

        val retry = QualityTask("Quick Fix retry", false).apply {
            quickFixRecheck = true; inputEpoch = input.epoch
            transition("running"); result = report(); transition("completed")
            job = CompletableFuture.completedFuture(Unit)
        }
        assertTrue(awaitQuickFixRescan(retry, 0))
        assertEquals(1, quickFixRescanCount(retry, input, rule))
    }
}
