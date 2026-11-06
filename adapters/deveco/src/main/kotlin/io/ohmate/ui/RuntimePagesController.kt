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

/**
 * 页面读取按目标区分世代：知识、改进候选、扩展管理以及设置内的技能/MCP。
 * 设置页签切换会替换当前读取目标；离开页面仍统一取消。
 */
class RuntimePagesController(private val service: OhmateProjectService, private val panel: WorkbenchPanel,
                             private val start: (String, JsonObject) -> Unit,
                             private val runInline: (String, JsonObject) -> Boolean) : Disposable {
    private var request: BridgeRequest? = null
    private var generation = 0L
    private var disposed = false
    private var pendingReload = false
    private enum class Target { KNOWLEDGE, EVOLUTION, EXTENSIONS, SKILLS, MCP, RULES }
    private var target: Target? = null
    fun open(page: String) {
        cancelRead(); panel.showPage(page)
        when (page) {
            "runtime-tools" -> Unit
            "knowledge" -> query(JsonObject().apply { addProperty("operation", "knowledge.catalog") })
            "evolution" -> query(JsonObject().apply { addProperty("operation", "evolution.list") })
            "extensions" -> query(JsonObject().apply { addProperty("operation", "extensions.list") })
        }
    }
    fun loadSkills() { query(JsonObject().apply { addProperty("operation", "skills.list") }) }
    fun loadMcp() { query(JsonObject().apply { addProperty("operation", "extensions.list") }) }
    fun loadRulesDefault() { query(JsonObject().apply { addProperty("operation", "rules.default") }) }
    /** 审批类变更完成后由控制器调用，只在目标页面仍可见时刷新一次。 */
    fun reloadIfPending() {
        if (!pendingReload || disposed) return
        if (service.tasks.any { it.type in setOf("runtime", "mcp") && it.status in setOf("queued", "running") }) return
        pendingReload = false
        panel.preferences.mcp.loading(false, "")
        panel.preferences.status("")
        if (panel.page == "settings" && panel.preferences.currentSection == "mcp") loadMcp()
        if (panel.page == "settings" && panel.preferences.currentSection == "skills") loadSkills()
        if (panel.page == "extensions") query(JsonObject().apply { addProperty("operation", "extensions.list") })
    }
    fun importExtension() {
        val chooser = JFileChooser().apply { dialogTitle = WorkbenchText.text("导入声明式扩展 JSON", "Import declarative extension JSON") }
        if (chooser.showOpenDialog(panel) == JFileChooser.APPROVE_OPTION)
            query(JsonObject().apply { addProperty("operation", "extensions.import"); addProperty("file", chooser.selectedFile.absolutePath) })
    }
    /** 设置页内的执行动作不跳转对话结果页；审批由 WorkbenchController 在设置页确认。 */
    private fun execute(label: String, payload: JsonObject, loading: String) {
        if (panel.page != "settings") { start(label, payload); return }
        pendingReload = true
        val mcpOperation = payload.get("operation")?.asString in setOf("mcp.execute", "mcp.stop")
        if (mcpOperation) panel.preferences.mcp.loading(true, loading) else panel.preferences.status(loading)
        if (!runInline(label, payload)) {
            pendingReload = false
            if (mcpOperation) panel.preferences.mcp.loading(false, "") else panel.preferences.status("")
        }
    }
    fun query(payload: JsonObject) {
        if (disposed) return
        val operation = payload.get("operation").asString
        if (operation in setOf("mcp.execute", "mcp.stop", "toolchain.execute")) {
            require(service.tasks.none { it.type in setOf("runtime", "mcp") && it.status in setOf("queued", "running") }) { "已有工具任务运行中，请等待或停止后再试" }
            execute(if (operation == "mcp.stop") WorkbenchText.text("断开外部工具", "Disconnect tool")
                else if (operation == "mcp.execute") WorkbenchText.text("连接外部工具", "Connect tool")
                else panel.runtimeTools.title(payload.get("toolId")?.asString.orEmpty()), payload,
                if (operation == "mcp.stop") WorkbenchText.text("正在断开外部工具…", "Disconnecting the external tool…")
                else if (operation == "mcp.execute") WorkbenchText.text("正在启动并核验外部工具；审批后继续…", "Starting and verifying the external tool; approval follows…")
                else WorkbenchText.text("正在执行工具…", "Running the tool…"))
            return
        }
        if (operation == "market.apply") {
            require(service.tasks.none { it.type in setOf("runtime", "mcp") && it.status in setOf("queued", "running") }) { "已有工具任务运行中，请等待或停止后再试" }
            execute(WorkbenchText.text("市场安装", "Market install"), payload,
                WorkbenchText.text("正在安装已确认的市场条目…", "Installing the approved market entry…"))
            return
        }
        val next = when (operation) {
            "skills.list", "skills.read", "market.skills" -> Target.SKILLS
            "market.mcps" -> Target.MCP
            "market.preview" -> if (payload.get("kind")?.asString == "mcp") Target.MCP else Target.SKILLS
            "rules.default" -> Target.RULES
            "extensions.list" -> if (panel.page == "settings") Target.MCP else Target.EXTENSIONS
            "mcp.status", "mcp.stop", "extensions.import", "extensions.preview" -> if (panel.page == "settings") Target.MCP else Target.EXTENSIONS
            "evolution.list" -> Target.EVOLUTION
            else -> Target.KNOWLEDGE
        }
        cancelRead(); val current = generation; target = next
        when (next) {
            Target.SKILLS -> if (operation.startsWith("market."))
                panel.preferences.skills.marketLoading(true, WorkbenchText.text("正在连接技能市场…", "Contacting the skill market…"))
            else panel.preferences.skills.loading(true, WorkbenchText.text("正在读取技能目录…", "Reading skills…"))
            Target.MCP -> if (operation.startsWith("market."))
                panel.preferences.mcp.marketLoading(true, WorkbenchText.text("正在连接 MCP 市场…", "Contacting the MCP market…"))
            else panel.preferences.mcp.loading(true, WorkbenchText.text("正在核验本地工具…", "Checking local tools…"))
            Target.KNOWLEDGE -> panel.knowledge.loading(true, WorkbenchText.text("正在读取…", "Reading…"))
            Target.EVOLUTION -> panel.evolution.loading(true, WorkbenchText.text("正在核验…", "Checking…"))
            Target.EXTENSIONS -> panel.extensions.loading(true, WorkbenchText.text("正在核验本地状态…", "Checking local state…"))
            Target.RULES -> Unit
        }
        val pending = service.bridge.request("runtime", payload); request = pending
        pending.result.orTimeout(90, TimeUnit.SECONDS).whenCompleteAsync { result, failure ->
            // 格式化大计划在回调线程完成，EDT只展示已准备好的内容。
            val preview = (result?.getAsJsonObject("plan")
                ?: result?.getAsJsonObject("market")?.getAsJsonObject("plan"))
                ?.let { GsonBuilder().setPrettyPrinting().create().toJson(it) }
            ApplicationManager.getApplication().invokeLater {
                if (disposed || current != generation || target != next) return@invokeLater
                request = null
                if (failure != null) {
                    service.bridge.cancel(pending.id)
                    val message = failure.cause?.message ?: failure.message ?: "Runtime failed"
                    when (next) {
                        Target.SKILLS -> if (operation.startsWith("market.")) panel.preferences.skills.marketLoading(false, message)
                        else panel.preferences.skills.loading(false, message)
                        Target.MCP -> if (operation.startsWith("market.")) panel.preferences.mcp.marketLoading(false, message)
                        else panel.preferences.mcp.loading(false, message)
                        Target.KNOWLEDGE -> panel.knowledge.failure(message)
                        Target.EVOLUTION -> panel.evolution.loading(false, message)
                        Target.EXTENSIONS -> panel.extensions.loading(false, message)
                        Target.RULES -> panel.preferences.status(message)
                    }
                } else when (next) {
                    Target.SKILLS -> {
                        panel.preferences.skills.loading(false, "")
                        when {
                            result.has("skills") -> panel.preferences.skills.showCatalog(result)
                            result.has("skill") -> panel.preferences.skills.showBody(result.getAsJsonObject("skill"))
                            result.has("page") -> panel.preferences.skills.showMarket(result.getAsJsonObject("page"))
                            result.has("market") ->
                                if (preview == null) panel.preferences.skills.marketLoading(false,
                                    WorkbenchText.text("市场条目缺少可安装计划。", "The market entry has no install plan."))
                                else panel.preferences.skills.marketLoading(false, "")
                        }
                        if (result.has("skills") || result.has("page")) panel.preferences.scrollToTop()
                    }
                    Target.MCP -> {
                        panel.preferences.mcp.loading(false, "")
                        when {
                            result.has("mcp") -> panel.preferences.mcp.showMcp(result.getAsJsonObject("mcp"))
                            result.has("page") -> {
                                panel.preferences.mcp.marketLoading(false, "")
                                panel.preferences.mcp.showMarket(result.getAsJsonObject("page"))
                                panel.preferences.scrollToTop()
                            }
                            result.has("market") ->
                                if (preview == null) panel.preferences.mcp.marketLoading(false,
                                    WorkbenchText.text("该市场条目不提供可安装计划，请核对启动方式后手动导入。",
                                        "This market entry has no installable plan; review its launch command and import it manually."))
                                else panel.preferences.mcp.marketLoading(false, "")
                            result.has("extensions") || result.has("revision") -> {
                                panel.preferences.mcp.showCatalog(result)
                                panel.preferences.scrollToTop()
                                query(JsonObject().apply { addProperty("operation", "mcp.status") })
                            }
                        }
                    }
                    Target.KNOWLEDGE -> panel.knowledge.showResult(result)
                    Target.EVOLUTION -> {
                        panel.evolution.loading(false, "")
                        if (result.has("candidates")) panel.evolution.showCatalog(result)
                    }
                    Target.EXTENSIONS -> {
                        panel.extensions.loading(false, "")
                        if (result.has("extensions")) {
                            panel.extensions.showCatalog(result)
                            query(JsonObject().apply { addProperty("operation", "mcp.status") })
                        } else result.getAsJsonObject("mcp")?.let(panel.extensions::showMcp)
                    }
                    Target.RULES -> panel.preferences.showDefaultRules(result)
                }
                if (preview != null) showPlan(operation, result, preview)
            }
        }
    }
    private fun showPlan(operation: String, result: JsonObject, preview: String) {
        val market = result.getAsJsonObject("market")
        val plan = result.getAsJsonObject("plan") ?: market?.getAsJsonObject("plan") ?: return
        val memory = operation == "memory.preview"
        val evolution = operation == "evolution.preview"
        val content = JBTextArea(preview, 22, 60).apply {
            isEditable = false; lineWrap = true; wrapStyleWord = true
            accessibleContext.accessibleName = when {
                evolution -> WorkbenchText.text("候选差异与回放计划", "Candidate diff and replay plan")
                memory -> WorkbenchText.text("记忆复核计划原文", "Context review plan")
                market != null -> WorkbenchText.text("市场安装计划原文", "Market install plan")
                else -> WorkbenchText.text("扩展变更计划原文", "Extension change plan")
            }
        }
        if (JOptionPane.showConfirmDialog(panel, JBScrollPane(content),
                WorkbenchText.text("核对变更 · 下一步审批执行", "Review changes · Approval follows"),
                JOptionPane.OK_CANCEL_OPTION) == JOptionPane.OK_OPTION) {
            execute(if (evolution) WorkbenchText.text("候选变更", "Candidate change") else if (memory) WorkbenchText.text("记忆复核", "Context review")
                else if (market != null) WorkbenchText.text("市场安装", "Market install") else WorkbenchText.text("扩展变更", "Extension change"),
                JsonObject().apply {
                    addProperty("operation", if (evolution) "evolution.apply" else if (memory) "memory.review"
                        else if (market != null) "market.apply" else "extensions.apply")
                    add("plan", plan.deepCopy())
                    // 远程 MCP 的安装计划绑定精确包版本，审批前保持同一身份。
                    market?.getAsJsonObject("install")?.let { add("package", it.deepCopy()) }
                }, WorkbenchText.text("正在执行已确认的变更…", "Applying the approved change…"))
        }
    }
    fun cancelRead() { generation++; request?.let { service.bridge.cancel(it.id) }; request = null; target = null }
    override fun dispose() { disposed = true; cancelRead() }
}
