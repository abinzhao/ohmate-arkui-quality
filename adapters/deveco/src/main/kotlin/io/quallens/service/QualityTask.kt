package io.quallens.service

import com.google.gson.JsonObject
import io.quallens.bridge.Protocol
import java.util.concurrent.Future
import java.util.concurrent.CompletableFuture

/** 任务终态和交互状态由同一个任务持有，页面切换不影响其生命周期。 */
class QualityTask(val label: String, val automatic: Boolean, val type: String = "scan", val archived: Boolean = false) {
    @Volatile var status = "queued"
    @Volatile var finishedAt: java.time.Instant? = null
        internal set
    private var completionNoticed = false
    @Volatile var message = ""
    @Volatile var requestId: String? = null
    @Volatile var result: JsonObject? = null
    internal var archivedReportId: String? = null
    val reportId: String?
        get() = result?.get("runId")?.asString ?: archivedReportId ?:
            requestId?.takeIf { type == "runtime" && !archived }?.let { "runtime-$it" }
    @Volatile var job: Future<*>? = null
    @Volatile var progress = 0.0
    /** 任务可上报真实阶段（名称+说明）；为空时运行页使用默认阶段。 */
    @Volatile var stageLabels: List<Pair<String, String>> = emptyList()
    @Volatile var stop: (() -> Unit)? = null
    @Volatile var uiMutationMs: Double? = null
    @Volatile var childPid: Long? = null
    @Volatile var inputEpoch = -1L
    @Volatile var inputSources = -1L
    @Volatile var docsEpoch = -1L
    @Volatile var inputDependencies = -1L
    @Volatile var usesDependencyInputs = false
    @Volatile var refreshingInputs = false
    @Volatile var usesProjectInputs = true
    /** safe-local 写入后触发的复检任务；写入自身产生的文档失效不得取消它。 */
    @Volatile var quickFixRecheck = false
    @Volatile var conversation: JsonObject? = null
    @Volatile var crashInput: JsonObject? = null
    @Volatile var appGalleryInput: JsonObject? = null
    @Volatile var runtimeResult: JsonObject? = null
    @Volatile var runtimeReport: RuntimeReport? = null
    @Volatile var approvalGuard: (() -> Boolean)? = null
    val interaction = SessionInteraction()
    val acceptedInput = CompletableFuture<Unit>()
    val agentEvents: List<JsonObject> get() = interaction.events
    @Synchronized fun transition(next: String): Boolean {
        if (!Protocol.canTransition(status, next)) return false
        status = next
        if (next !in setOf("queued", "running")) {
            if (!archived) finishedAt = java.time.Instant.now()
            interaction.finish()
            if (!acceptedInput.isDone) acceptedInput.completeExceptionally(IllegalStateException(message.ifBlank { "输入未确认接收，草稿已保留" }))
        }
        return true
    }
    @Synchronized fun takeCompletionNotice(): Boolean {
        if (automatic || archived || completionNoticed || status !in noticeStatuses || type !in noticeTypes) return false
        completionNoticed = true
        return true
    }
    override fun toString() = "$label · $status${if (message.isEmpty()) "" else " · $message"}"

    companion object {
        private val noticeStatuses = setOf("completed", "incomplete", "failed")
        private val noticeTypes = setOf("scan", "crash", "appgallery", "design-review", "assets", "docs")
    }
}
