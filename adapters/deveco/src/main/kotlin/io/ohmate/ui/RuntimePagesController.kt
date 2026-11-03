package io.ohmate.ui

import com.google.gson.GsonBuilder
import com.google.gson.JsonObject
import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationManager
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextArea
import io.ohmate.bridge.BridgeRequest
import io.ohmate.service.OhmateProjectService
import java.util.concurrent.TimeUnit
import javax.swing.JFileChooser
import javax.swing.JOptionPane

/** 每个页面请求有独立世代；离开和新查询取消旧读取，副作用任务交给工程服务持有。 */
class RuntimePagesController(private val service: OhmateProjectService, private val panel: WorkbenchPanel,
                             private val start: (String, JsonObject) -> Unit) : Disposable {
    private var request: BridgeRequest? = null
    private var generation = 0L
    private var disposed = false
    fun open(page: String) {
        cancelRead(); panel.showPage(page)
        if (page == "runtime-tools") return
        query(JsonObject().apply { addProperty("operation", when (page) {
            "knowledge" -> "knowledge.catalog"; "evolution" -> "evolution.list"; "capabilities" -> "skills.list"; else -> "extensions.list"
        }) })
    }
    fun importExtension() {
        val chooser = JFileChooser().apply { dialogTitle = WorkbenchText.text("导入声明式扩展 JSON", "Import declarative extension JSON") }
        if (chooser.showOpenDialog(panel) == JFileChooser.APPROVE_OPTION)
            query(JsonObject().apply { addProperty("operation", "extensions.import"); addProperty("file", chooser.selectedFile.absolutePath) })
    }
    fun query(payload: JsonObject) {
        if (disposed) return
        val operation = payload.get("operation").asString
        if (operation in setOf("mcp.execute", "mcp.stop", "toolchain.execute")) {
            require(service.tasks.none { it.type in setOf("runtime", "mcp") && it.status in setOf("queued", "running") }) { "已有工具任务运行中，请等待或停止后再试" }
            start(if (operation == "mcp.stop") "断开外部工具" else if (operation == "mcp.execute") "连接外部工具"
                else panel.runtimeTools.title(payload.get("toolId")?.asString.orEmpty()), payload)
            return
        }
        cancelRead(); val current = generation; val page = panel.page
        if (page == "knowledge") panel.knowledge.loading(true, WorkbenchText.text("正在读取…", "Reading…"))
        else if (page == "capabilities") panel.capabilities.loading(true, WorkbenchText.text("正在读取…", "Reading…"))
        else if (page == "evolution") panel.evolution.loading(true, WorkbenchText.text("正在核验…", "Checking…"))
        else if (page == "settings") panel.preferences.runtimeStatus(WorkbenchText.text("正在核验记忆来源…", "Checking context sources…"))
        else panel.extensions.loading(true, WorkbenchText.text("正在核验本地状态…", "Checking local state…"))
        val pending = service.bridge.request("runtime", payload); request = pending
        pending.result.orTimeout(90, TimeUnit.SECONDS).whenCompleteAsync { result, failure ->
            // 格式化大计划在回调线程完成，EDT只展示已准备好的内容。
            val preview = result?.getAsJsonObject("plan")?.let { GsonBuilder().setPrettyPrinting().create().toJson(it) }
            ApplicationManager.getApplication().invokeLater {
                if (disposed || current != generation || page != panel.page) return@invokeLater
                request = null
                if (failure != null) {
                    service.bridge.cancel(pending.id)
                    val message = failure.cause?.message ?: failure.message ?: "Runtime failed"
                    if (page == "knowledge") panel.knowledge.failure(message)
                    else if (page == "capabilities") panel.capabilities.loading(false, message)
                    else if (page == "evolution") panel.evolution.loading(false, message)
                    else if (page == "settings") panel.preferences.runtimeStatus(message)
                    else panel.extensions.loading(false, message)
                } else if (page == "knowledge") panel.knowledge.showResult(result)
                else if (page == "capabilities") {
                    panel.capabilities.loading(false, "")
                    when {
                        result.has("skills") -> panel.capabilities.showCatalog(result)
                        result.has("skill") -> panel.capabilities.showBody(result.getAsJsonObject("skill"))
                        result.has("mcp") -> panel.capabilities.showMcp(result.getAsJsonObject("mcp"))
                    }
                }
                else {
                    if (page == "settings") panel.preferences.runtimeStatus("")
                    else if (page == "evolution") panel.evolution.loading(false, "") else panel.extensions.loading(false, "")
                    if (preview != null) {
                        val memory = operation == "memory.preview"
                        val evolution = operation == "evolution.preview"
                        val content = JBTextArea(preview, 22, 60).apply {
                            isEditable = false; lineWrap = true; wrapStyleWord = true
                            accessibleContext.accessibleName = if (evolution) WorkbenchText.text("候选差异与回放计划", "Candidate diff and replay plan")
                                else if (memory) WorkbenchText.text("记忆复核计划原文", "Context review plan")
                                else WorkbenchText.text("扩展变更计划原文", "Extension change plan")
                        }
                        if (JOptionPane.showConfirmDialog(panel, JBScrollPane(content),
                                WorkbenchText.text("核对变更 · 下一步审批执行", "Review changes · Approval follows"),
                                JOptionPane.OK_CANCEL_OPTION) == JOptionPane.OK_OPTION) {
                            start(if (evolution) WorkbenchText.text("候选变更", "Candidate change") else if (memory) WorkbenchText.text("记忆复核", "Context review") else WorkbenchText.text("扩展变更", "Extension change"), JsonObject().apply {
                                addProperty("operation", if (evolution) "evolution.apply" else if (memory) "memory.review" else "extensions.apply")
                                add("plan", result.getAsJsonObject("plan").deepCopy())
                            })
                        }
                    } else if (result.has("candidates")) panel.evolution.showCatalog(result)
                    else if (result.has("extensions")) {
                        panel.extensions.showCatalog(result)
                        query(JsonObject().apply { addProperty("operation", "mcp.status") })
                    } else result.getAsJsonObject("mcp")?.let(panel.extensions::showMcp)
                }
            }
        }
    }
    fun cancelRead() { generation++; request?.let { service.bridge.cancel(it.id) }; request = null }
    override fun dispose() { disposed = true; cancelRead() }
}
