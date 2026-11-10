package io.quallens.ui

import com.google.gson.GsonBuilder
import com.google.gson.JsonObject
import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationManager
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextArea
import io.quallens.bridge.BridgeRequest
import io.quallens.bridge.Protocol
import io.quallens.service.QualLensProjectService
import java.util.concurrent.TimeUnit
import javax.swing.JOptionPane

/**
 * 页面读取按目标区分世代：知识、改进候选与规则。
 * 设置页签切换会替换当前读取目标；离开页面仍统一取消。
 */
class RuntimePagesController(private val service: QualLensProjectService, private val panel: WorkbenchPanel,
                             private val start: (String, JsonObject) -> Unit,
                             private val runInline: (String, JsonObject) -> Boolean) : Disposable {
    private var request: BridgeRequest? = null
    private var generation = 0L
    private var disposed = false
    private var pendingReload = false
    private enum class Target { KNOWLEDGE, EVOLUTION, RULES }
    private var target: Target? = null
    fun open(page: String) {
        cancelRead(); panel.showPage(page)
        when (page) {
            "runtime-tools" -> Unit
            "knowledge" -> query(JsonObject().apply { addProperty("operation", "knowledge.catalog") })
            "evolution" -> query(JsonObject().apply { addProperty("operation", "evolution.list") })
        }
    }
    fun loadRulesDefault() { query(JsonObject().apply { addProperty("operation", "rules.default") }) }
    /** 审批类变更完成后由控制器调用，只在目标页面仍可见时刷新一次。 */
    fun reloadIfPending() {
        if (!pendingReload || disposed) return
        if (service.tasks.any { it.type == "runtime" && it.status in setOf("queued", "running") }) return
        pendingReload = false
        panel.preferences.idle()
        panel.preferences.status("")
    }
    /** 设置页内的执行动作不跳转对话结果页；审批由 WorkbenchController 在设置页确认。 */
    private fun execute(label: String, payload: JsonObject, loading: String) {
        if (panel.page != "settings") { start(label, payload); return }
        pendingReload = true
        panel.preferences.busy(loading)
        if (!runInline(label, payload)) {
            pendingReload = false
            panel.preferences.idle()
        }
    }
    fun query(payload: JsonObject) {
        if (disposed) return
        val operation = payload.get("operation").asString
        if (operation == "toolchain.execute") {
            require(service.tasks.none { it.type == "runtime" && it.status in setOf("queued", "running") }) { "已有工具任务运行中，请等待或停止后再试" }
            execute(panel.runtimeTools.title(payload.get("toolId")?.asString.orEmpty()), payload,
                WorkbenchText.text("正在执行工具…", "Running the tool…"))
            return
        }
        val next = when (operation) {
            "rules.default" -> Target.RULES
            "evolution.list" -> Target.EVOLUTION
            else -> Target.KNOWLEDGE
        }
        cancelRead(); val current = generation; target = next
        when (next) {
            Target.KNOWLEDGE -> panel.knowledge.loading(true, WorkbenchText.text("正在读取…", "Reading…"))
            Target.EVOLUTION -> panel.evolution.loading(true, WorkbenchText.text("正在核验…", "Checking…"))
            Target.RULES -> panel.preferences.busy(WorkbenchText.text("正在读取全局规则…", "Loading global rules…"))
        }
        val pending = try {
            service.bridge.request("runtime", payload)
        } catch (failure: Throwable) {
            val message = failure.message ?: "Runtime failed"
            when (next) {
                Target.KNOWLEDGE -> panel.knowledge.failure(message)
                Target.EVOLUTION -> panel.evolution.loading(false, message)
                Target.RULES -> { panel.preferences.idle(); panel.preferences.status(message) }
            }
            target = null
            return
        }
        request = pending
        pending.result.orTimeout(90, TimeUnit.SECONDS).whenCompleteAsync { result, failure ->
            // 格式化大计划在回调线程完成，EDT只展示已准备好的内容。
            val preview = result?.getAsJsonObject("plan")
                ?.let { GsonBuilder().setPrettyPrinting().create().toJson(it) }
            ApplicationManager.getApplication().invokeLater {
                if (disposed || current != generation || target != next) return@invokeLater
                request = null
                // 展示目录会同步请求首条详情；先释放当前目标，避免清掉新一代读取。
                target = null
                if (failure != null) {
                    service.bridge.cancel(pending.id)
                    val message = failure.cause?.message ?: failure.message ?: "Runtime failed"
                    when (next) {
                        Target.KNOWLEDGE -> panel.knowledge.failure(message)
                        Target.EVOLUTION -> panel.evolution.loading(false, message)
                        Target.RULES -> { panel.preferences.idle(); panel.preferences.status(message) }
                    }
                } else when (next) {
                    Target.KNOWLEDGE -> panel.knowledge.showResult(display(result))
                    Target.EVOLUTION -> {
                        panel.evolution.loading(false, "")
                        if (result.has("candidates")) panel.evolution.showCatalog(result)
                    }
                    Target.RULES -> { panel.preferences.idle(); panel.preferences.showDefaultRules(result) }
                }
                if (preview != null) showPlan(operation, result, preview)
            }
        }
    }
    /** 审核规则目录不是知识文档；投影为同一只读 Markdown 页面。 */
    private fun display(result: JsonObject): JsonObject {
        val data = result.getAsJsonObject("toolResult")?.getAsJsonObject("data")
            ?: result.takeIf { it.has("rules") }
            ?: return result
        val rules = data.getAsJsonArray("rules") ?: return result
        val text = buildString {
            append("# 上架审核规则\n\n")
            append("共 ").append(data.get("total")?.asInt ?: rules.size()).append(" 项；仅本地线索，不替代华为审核。\n\n")
            rules.forEach { item ->
                val rule = item.asJsonObject
                append("## ").append(rule.get("id")?.asString ?: "").append(" · ")
                    .append(rule.get("title")?.asString ?: "").append("\n\n")
                rule.get("clause")?.asString?.takeIf { it.isNotBlank() }?.let { append("- 条款：").append(it).append("\n") }
                rule.get("severity")?.asString?.takeIf { it.isNotBlank() }?.let { append("- 严重度：").append(it).append("\n") }
                rule.get("applicability")?.asString?.takeIf { it.isNotBlank() }?.let { append("- 适用：").append(it).append("\n") }
                append("\n")
            }
        }
        val lines = text.count { it == '\n' } + 1
        return JsonObject().apply {
            addProperty("text", text)
            addProperty("source", WorkbenchText.text("上架审核规则目录", "AppGallery review rules"))
            addProperty("sourceHash", Protocol.hash(text))
            addProperty("startLine", 1); addProperty("endLine", lines); addProperty("totalLines", lines)
            addProperty("versionScope", data.get("version")?.asString ?: "")
        }
    }
    private fun showPlan(operation: String, result: JsonObject, preview: String) {
        val plan = result.getAsJsonObject("plan") ?: return
        val memory = operation == "memory.preview"
        val evolution = operation == "evolution.preview"
        val content = JBTextArea(preview, 22, 60).apply {
            isEditable = false; lineWrap = true; wrapStyleWord = true
            accessibleContext.accessibleName = when {
                evolution -> WorkbenchText.text("候选差异与回放计划", "Candidate diff and replay plan")
                memory -> WorkbenchText.text("记忆复核计划原文", "Context review plan")
                else -> WorkbenchText.text("变更计划原文", "Change plan")
            }
        }
        if (JOptionPane.showConfirmDialog(panel, JBScrollPane(content),
                WorkbenchText.text("核对变更 · 下一步审批执行", "Review changes · Approval follows"),
                JOptionPane.OK_CANCEL_OPTION) == JOptionPane.OK_OPTION) {
            execute(if (evolution) WorkbenchText.text("候选变更", "Candidate change") else WorkbenchText.text("记忆复核", "Context review"),
                JsonObject().apply {
                    addProperty("operation", if (evolution) "evolution.apply" else "memory.review")
                    add("plan", plan.deepCopy())
                }, WorkbenchText.text("正在执行已确认的变更…", "Applying the approved change…"))
        }
    }
    fun cancelRead() {
        if (target == Target.RULES) panel.preferences.idle()
        generation++; request?.let { service.bridge.cancel(it.id) }; request = null; target = null
    }
    override fun dispose() { disposed = true; cancelRead() }
}
