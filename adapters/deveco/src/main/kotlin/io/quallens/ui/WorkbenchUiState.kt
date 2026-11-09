package io.quallens.ui

import com.google.gson.JsonObject
import io.quallens.service.QualityTask

/** 页面选择独立于后台任务队列；没有报告的任务不能回退到另一任务的报告。 */
class WorkbenchUiState {
    var selectedTask: QualityTask? = null
        private set
    val report: JsonObject? get() = selectedTask?.result
    val active: Boolean get() = selectedTask?.status in setOf("queued", "running")
    val statusText: String get() {
        val task = selectedTask ?: return "尚未检查"
        val label = when (task.status) {
            "queued" -> "任务已排队"
            "running" -> "正在执行"
            "completed" -> "已完成"
            "incomplete" -> "结果不完整"
            "failed" -> "任务失败"
            "cancelled" -> "已取消"
            else -> "未知状态"
        }
        val progress = if (task.status == "running" && task.progress > 0 && task.progress < 1)
            " · ${(task.progress * 100).toInt()}%" else ""
        return "$label$progress${if (task.archived) " · 历史归档，仅供阅读" else ""}"
    }
    fun select(task: QualityTask?) { selectedTask = task }
    fun canApply(latest: JsonObject?): Boolean = selectedTask?.archived == false &&
        selectedTask?.status == "completed" && report?.get("taskType")?.asString == "integration" &&
        latest?.get("runId")?.asString == report?.get("runId")?.asString &&
        latest?.get("status")?.asString == "completed"
}
