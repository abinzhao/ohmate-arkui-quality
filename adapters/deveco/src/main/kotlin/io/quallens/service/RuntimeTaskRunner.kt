package io.quallens.service

import com.google.gson.JsonObject
import io.quallens.bridge.CoreBridgeClient
import java.util.concurrent.TimeUnit

/** 无模型工具任务共用Bridge审批；不将工具结果注入源码诊断缓存。 */
class RuntimeTaskRunner @JvmOverloads constructor(private val bridge: CoreBridgeClient, private val changed: () -> Unit,
                        private val onApproval: ((QualityTask, JsonObject) -> Unit)? = null,
                        private val settled: () -> Unit = {}) {
    fun start(task: QualityTask, payload: JsonObject) {
        if (!task.transition("running")) return
        val request = bridge.request("runtime", payload.deepCopy(), onEvent = { event ->
            synchronized(task) {
                if (task.status == "running") {
                    task.interaction.accept(event); task.message = event.get("text")?.asString.orEmpty()
                    if (event.get("phase")?.asString == "approval-request")
                        event.getAsJsonObject("approval")?.let { onApproval?.invoke(task, it) }
                }
            }
            changed()
        })
        task.requestId = request.id
        task.stop = { bridge.cancel(request.id) }
        request.result.orTimeout(480, TimeUnit.SECONDS).whenComplete { response, failure ->
            if (failure != null) bridge.cancel(request.id)
            val projection = if (failure == null) runCatching { RuntimeReport.from(response, task.label) } else null
            val error = failure ?: projection?.exceptionOrNull()
            synchronized(task) {
                if (task.status != "running") return@whenComplete
                if (error != null) {
                    task.message = error.cause?.message ?: error.message ?: "Runtime failed"; task.transition("failed")
                } else {
                    val result = response.getAsJsonObject("toolResult")
                    val status = result?.get("status")?.asString ?: "completed"
                    task.runtimeResult = response.deepCopy()
                    task.runtimeReport = projection?.getOrNull()
                    task.message = task.runtimeReport?.summary.orEmpty()
                    task.transition(if (status == "requiresApproval") "incomplete" else status)
                }
            }
            settled()
            changed()
        }
        changed()
    }
}
