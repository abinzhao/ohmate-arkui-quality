package io.ohmate.service

import com.google.gson.JsonObject
import com.google.gson.GsonBuilder
import io.ohmate.bridge.CoreBridgeClient
import java.util.concurrent.TimeUnit

/** 无模型工具任务共用Bridge审批；不将工具结果注入源码诊断缓存。 */
class RuntimeTaskRunner @JvmOverloads constructor(private val bridge: CoreBridgeClient, private val changed: () -> Unit,
                        private val settled: () -> Unit = {}) {
    fun start(task: QualityTask, payload: JsonObject) {
        if (!task.transition("running")) return
        val request = bridge.request("runtime", payload.deepCopy(), onEvent = { event ->
            synchronized(task) {
                if (task.status == "running") {
                    task.interaction.accept(event); task.message = event.get("text")?.asString.orEmpty()
                }
            }
            changed()
        })
        task.requestId = request.id
        task.stop = { bridge.cancel(request.id) }
        request.result.orTimeout(480, TimeUnit.SECONDS).whenComplete { response, failure ->
            if (failure != null) bridge.cancel(request.id)
            synchronized(task) {
                if (task.status != "running") return@whenComplete
                if (failure != null) {
                    task.message = failure.cause?.message ?: failure.message ?: "Runtime failed"; task.transition("failed")
                } else {
                    val result = response.getAsJsonObject("toolResult")
                    val status = result?.get("status")?.asString ?: "completed"
                    val raw = GsonBuilder().setPrettyPrinting().create().toJson(result ?: response)
                    task.runtimeResult = response.deepCopy()
                    task.message = if (raw.length > 64000) raw.take(64000) + "\n[显示已截断 / Display truncated]" else raw
                    task.transition(if (status == "requiresApproval") "incomplete" else status)
                }
            }
            settled()
            changed()
        }
        changed()
    }
}
