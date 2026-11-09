package io.quallens.service

import com.google.gson.JsonObject
import io.quallens.bridge.Protocol
import java.util.concurrent.Future

/** 任务终态和交互状态由同一个任务持有，页面切换不影响其生命周期。 */
class QualityTask(val label: String, val automatic: Boolean, val type: String = "scan", val archived: Boolean = false) {
    @Volatile var status = "queued"
    @Volatile var message = ""
    @Volatile var requestId: String? = null
    @Volatile var result: JsonObject? = null
    @Volatile var job: Future<*>? = null
    @Volatile var progress = 0.0
    /** 任务可上报真实阶段（名称+说明）；为空时运行页使用默认阶段。 */
    @Volatile var stageLabels: List<Pair<String, String>> = emptyList()
    @Volatile var stop: (() -> Unit)? = null
    @Volatile var uiMutationMs: Double? = null
    @Volatile var childPid: Long? = null
    @Volatile var inputEpoch = -1L
    @Volatile var inputSources = -1L
    @Volatile var inputDependencies = -1L
    @Volatile var usesDependencyInputs = false
    @Volatile var refreshingInputs = false
    @Volatile var usesProjectInputs = true
    @Volatile var conversation: JsonObject? = null
    @Volatile var crashInput: JsonObject? = null
    @Volatile var runtimeResult: JsonObject? = null
    @Volatile var runtimeReport: RuntimeReport? = null
    @Volatile var approvalGuard: (() -> Boolean)? = null
    val interaction = SessionInteraction()
    val agentEvents: List<JsonObject> get() = interaction.events
    @Synchronized fun transition(next: String): Boolean {
        if (!Protocol.canTransition(status, next)) return false
        status = next
        if (next !in setOf("queued", "running")) interaction.finish()
        return true
    }
    override fun toString() = "$label · $status${if (message.isEmpty()) "" else " · $message"}"
}
