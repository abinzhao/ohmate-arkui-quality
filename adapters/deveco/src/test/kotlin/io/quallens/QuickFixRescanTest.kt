package io.quallens

import com.google.gson.JsonParser
import io.quallens.service.QualityTask
import io.quallens.service.quickFixRescanCount
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test

class QuickFixRescanTest {
    @Test
    fun `rule counts must come from the completed rescan itself`() {
        val relative = "entry/src/main/ets/pages/Test.ets"
        val rule = "ARKUI-DUPLICATE-ATTRIBUTE"
        val complete = JsonParser.parseString("""{"status":"completed","findings":[
            {"file":"$relative","ruleId":"$rule"},{"file":"Other.ets","ruleId":"$rule"}]}""").asJsonObject
        val cleared = JsonParser.parseString("""{"status":"completed","findings":[]}""").asJsonObject
        val incomplete = cleared.deepCopy().apply { addProperty("status", "incomplete") }
        val task = QualityTask("Quick Fix", false).apply { status = "completed"; result = complete }
        assertEquals(1, quickFixRescanCount(task, complete, relative, rule))
        assertEquals(-1, quickFixRescanCount(task, cleared, relative, rule), "other scan overwrote the cache")
        task.result = cleared
        assertEquals(0, quickFixRescanCount(task, cleared, relative, rule))
        task.result = incomplete
        assertEquals(-1, quickFixRescanCount(task, incomplete, relative, rule), "an incomplete report cannot prove absence")
        task.status = "incomplete"
        assertEquals(-1, quickFixRescanCount(task, incomplete, relative, rule))
        task.result = null
        for (status in listOf("queued", "running", "failed", "cancelled")) {
            task.status = status
            assertEquals(-1, quickFixRescanCount(task, cleared, relative, rule), status)
        }
    }
}
