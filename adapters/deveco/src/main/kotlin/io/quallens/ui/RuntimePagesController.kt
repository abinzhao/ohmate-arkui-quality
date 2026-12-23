package io.quallens.ui

import com.google.gson.GsonBuilder
import com.google.gson.JsonObject
import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationManager
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextArea
import io.quallens.bridge.BridgeRequest
import io.quallens.service.QualLensProjectService
import java.awt.Dialog
import java.awt.Dimension
import java.awt.event.WindowAdapter
import java.awt.event.WindowEvent
import java.util.concurrent.TimeUnit
import javax.swing.JComponent
import javax.swing.JDialog
import javax.swing.JOptionPane
import javax.swing.KeyStroke
import javax.swing.SwingUtilities
import com.intellij.util.ui.JBUI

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
    private enum class Target { OTHER, EVOLUTION, RULES }
    private var target: Target? = null
    private var knowledgeWindow: JDialog? = null
    private var knowledgeRequest: BridgeRequest? = null
    private val knowledgePanel = lazy { KnowledgePanel(::queryKnowledge) }
    private val knowledge by knowledgePanel
    private var knowledgeLoaded = false

    fun themeChanged() {
        if (!disposed && knowledgePanel.isInitialized()) knowledge.themeChanged()
    }

    fun openKnowledge() {
        if (disposed) return
        knowledgeWindow?.let { it.toFront(); it.requestFocus(); return }
        val opener = java.awt.KeyboardFocusManager.getCurrentKeyboardFocusManager().focusOwner
        val owner = SwingUtilities.getWindowAncestor(panel)
        val dialog = JDialog(owner, WorkbenchText.text("QualLens 知识库", "QualLens Knowledge"), Dialog.ModalityType.MODELESS)
        knowledgeWindow = dialog
        dialog.defaultCloseOperation = JDialog.DISPOSE_ON_CLOSE
        dialog.contentPane = knowledge
        dialog.minimumSize = Dimension(JBUI.scale(680), JBUI.scale(420))
        dialog.setSize(JBUI.scale(1000), JBUI.scale(680))
        dialog.setLocationRelativeTo(owner)
        dialog.rootPane.registerKeyboardAction({ dialog.dispose() }, KeyStroke.getKeyStroke("ESCAPE"),
            JComponent.WHEN_IN_FOCUSED_WINDOW)
        dialog.addWindowListener(object : WindowAdapter() {
            override fun windowClosed(e: WindowEvent) {
                if (knowledgeWindow === dialog) knowledgeWindow = null
                if (!disposed && opener?.isShowing == true) opener.requestFocusInWindow()
            }
        })
        dialog.isVisible = true
        knowledge.query.requestFocusInWindow()
        if (!knowledgeLoaded && knowledgeRequest == null) knowledge.catalog()
    }

    private fun queryKnowledge(payload: JsonObject) {
        if (disposed) return
        knowledgeRequest?.let { service.bridge.cancel(it.id) }
        knowledgeRequest = null
        knowledge.loading(true, WorkbenchText.text("正在读取…", "Reading…"))
        val pending = try { service.bridge.request("runtime", payload) } catch (failure: Exception) {
            knowledge.failure(failure.message ?: "Runtime failed")
            return
        }
        knowledgeRequest = pending
        pending.result.orTimeout(90, TimeUnit.SECONDS).whenCompleteAsync { result, failure ->
            ApplicationManager.getApplication().invokeLater {
                if (disposed || knowledgeRequest !== pending) return@invokeLater
                knowledgeRequest = null
                if (failure != null) {
                    service.bridge.cancel(pending.id)
                    knowledge.failure(failure.cause?.message ?: failure.message ?: "Runtime failed")
                } else {
                    if (result.has("items")) knowledgeLoaded = true
                    knowledge.showResult(result)
                }
            }
        }
    }

    fun open(page: String) {
        cancelRead(); panel.showPage(page)
        when (page) {
            "runtime-tools" -> Unit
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
        if (operation.startsWith("knowledge.")) { queryKnowledge(payload); return }
        if (operation == "toolchain.execute") {
            require(service.tasks.none { it.type == "runtime" && it.status in setOf("queued", "running") }) { "已有工具任务运行中，请等待或停止后再试" }
            execute(panel.runtimeTools.title(payload.get("toolId")?.asString.orEmpty()), payload,
                WorkbenchText.text("正在执行工具…", "Running the tool…"))
            return
        }
        val next = when (operation) {
            "rules.default" -> Target.RULES
            "evolution.list" -> Target.EVOLUTION
            else -> Target.OTHER
        }
        cancelRead(); val current = generation; target = next
        when (next) {
            Target.OTHER -> Unit
            Target.EVOLUTION -> panel.evolution.loading(true, WorkbenchText.text("正在核验…", "Checking…"))
            Target.RULES -> panel.preferences.busy(WorkbenchText.text("正在读取全局规则…", "Loading global rules…"))
        }
        val pending = try {
            service.bridge.request("runtime", payload)
        } catch (failure: Throwable) {
            val message = failure.message ?: "Runtime failed"
            when (next) {
                Target.OTHER -> panel.showError(message)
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
                        Target.OTHER -> panel.showError(message)
                        Target.EVOLUTION -> panel.evolution.loading(false, message)
                        Target.RULES -> { panel.preferences.idle(); panel.preferences.status(message) }
                    }
                } else when (next) {
                    Target.OTHER -> Unit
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
    override fun dispose() {
        disposed = true
        cancelRead()
        knowledgeRequest?.let { service.bridge.cancel(it.id) }
        knowledgeRequest = null
        knowledgeWindow?.dispose()
        knowledgeWindow = null
    }
}
