package io.quallens.ui

import com.google.gson.JsonObject
import com.google.gson.JsonArray
import io.quallens.service.QualityTask

/** 页面选择独立于后台任务队列；没有报告的任务不能回退到另一任务的报告。 */
class WorkbenchUiState {
    private var newConversationId = java.util.UUID.randomUUID().toString()
    var compactUsage: JsonObject? = null
    fun conversationId(): String = (conversationTask?.result?.getAsJsonObject("data") ?: conversationTask?.conversation)
        ?.get("conversationId")?.asString ?: newConversationId
    fun conversationUsage(): JsonObject? = compactUsage
        ?: conversationTask?.result?.getAsJsonObject("data")?.getAsJsonObject("conversationContext")
    var conversationTask: QualityTask? = null
        private set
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
    fun select(task: QualityTask?) {
        selectedTask = task
        if (task?.type == "agent") selectConversation(task)
    }
    // Returning to a report must not replace the current chat or its draft.
    internal fun restoreReportSelection(task: QualityTask?) { selectedTask = task }
    fun selectConversation(task: QualityTask?) {
        if (conversationTask !== task || task == null) compactUsage = null
        if (task == null) newConversationId = java.util.UUID.randomUUID().toString()
        conversationTask = task
    }
    fun conversationHistory(): JsonArray {
        val data = conversationTask?.result?.getAsJsonObject("data") ?: conversationTask?.conversation ?: return JsonArray()
        val history = data.getAsJsonArray("history")?.deepCopy() ?: JsonArray()
        val prompt = data.get("prompt")?.asString.orEmpty()
        val answer = data.get("answer")?.asString.orEmpty()
        if (prompt.isNotBlank() && answer.isNotBlank()) {
            val consumed = data.getAsJsonArray("supplements")?.joinToString("\n") { it.asJsonObject.get("text")?.asString.orEmpty() }.orEmpty()
            history.add(JsonObject().apply {
                addProperty("role", "user"); addProperty("content", (prompt + if (consumed.isBlank()) "" else "\n用户补充：\n$consumed").take(8000))
            })
            history.add(JsonObject().apply { addProperty("role", "assistant"); addProperty("content", answer.take(8000)) })
        }
        // 历史按完整轮次淘汰，不留孤立的 assistant。
        while (history.size() > 10 || history.toString().length > 24000) {
            history.remove(0)
            if (history.size() > 0 && history[0].asJsonObject.get("role")?.asString == "assistant") history.remove(0)
        }
        return history
    }
    fun canApply(latest: JsonObject?): Boolean = selectedTask?.archived == false &&
        selectedTask?.status == "completed" && report?.get("taskType")?.asString == "integration" &&
        latest?.get("runId")?.asString == report?.get("runId")?.asString &&
        latest?.get("status")?.asString == "completed"
}
