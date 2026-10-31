package io.ohmate

import com.google.gson.JsonObject
import io.ohmate.service.QualityTask
import io.ohmate.ui.WorkbenchUiState
import org.junit.Test
import kotlin.test.*

class WorkbenchStateTest {
    private fun report(id: String) = JsonObject().apply {
        addProperty("runId", id); addProperty("taskType", "integration"); addProperty("status", "completed")
    }
    @Test fun `报告和取消目标跟随所选任务而非最新后台任务`() {
        val state = WorkbenchUiState()
        val selected = QualityTask("文档", false, "docs").apply { transition("running") }
        val other = QualityTask("工程扫描", false).apply { transition("running") }
        state.select(selected)
        assertSame(selected, state.selectedTask)
        assertTrue(state.active)
        assertNull(state.report)
        other.transition("completed")
        selected.result = report("selected"); selected.transition("completed")
        assertSame(selected.result, state.report)
        assertFalse(state.active)
        assertFalse(state.statusText.contains("0%"))
    }
    @Test fun `选择归档报告不借用当前结果的写入资格`() {
        val latest = report("latest")
        val archived = QualityTask("归档", false, "integration", true).apply {
            status = "completed"; result = latest.deepCopy()
        }
        val state = WorkbenchUiState().apply { select(archived) }
        assertTrue(state.statusText.contains("归档"))
        assertFalse(state.canApply(latest))
        val current = QualityTask("预览", false, "integration").apply { status = "completed"; result = latest }
        state.select(current)
        assertTrue(state.canApply(latest))
        assertFalse(state.canApply(report("new")))
    }
    @Test fun `失败取消和不完整保持可见且不能显示成功百分比`() {
        val state = WorkbenchUiState()
        listOf("failed" to "失败", "cancelled" to "取消", "incomplete" to "不完整").forEach { (status, label) ->
            state.select(QualityTask("任务", false).apply { this.status = status; progress = 1.0 })
            assertTrue(state.statusText.contains(label), state.statusText)
            assertFalse(state.statusText.contains("%"))
            assertFalse(state.active)
        }
    }
}
