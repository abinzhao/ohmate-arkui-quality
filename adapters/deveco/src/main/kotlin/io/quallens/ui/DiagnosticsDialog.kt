package io.quallens.ui

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.ui.components.JBScrollPane
import com.intellij.util.ui.JBUI
import io.quallens.service.QualLensPreferences
import java.awt.*
import java.util.concurrent.CompletableFuture
import javax.swing.*

/**
 * 运行环境诊断：从首页“配置诊断环境”进入，不再占用设置页签。
 * 只负责 Node/CLI 路径和依赖引导；知识、工具与工程接入仍走各自页面。
 */
class DiagnosticsDialog(
    parent: Component,
    private val options: QualLensPreferences.Options,
    toolsText: String,
    private val save: (QualLensPreferences.Options) -> CompletableFuture<QualLensPreferences.Options>,
    private val discover: (String) -> Unit,
    private val toolAction: (String) -> Unit
) : DialogWrapper(parent, true) {
    private var nodePath = options.nodePath
    private var cliPath = options.cliPath
    private lateinit var nodeRow: SettingsPathRow
    private lateinit var cliRow: SettingsPathRow
    private val status = WorkbenchStyles.note("").apply { name = "quallens.settings-tools-summary" }
    private val error = WorkbenchStyles.note("").apply { name = "quallens.settings-error" }
    private val progress = WorkbenchLoading().apply { name = "quallens.settings-loading" }
    private var saving = false

    init {
        title = WorkbenchText.text("配置诊断环境", "Set up environment")
        setOKButtonText(WorkbenchText.text("保存", "Save"))
        setCancelButtonText(WorkbenchText.text("关闭", "Close"))
        nodeRow = SettingsPathRow(
            WorkbenchText.text("Node 运行路径", "Node runtime path"), "",
            "quallens.settings-node-clear", "quallens.settings-node-edit",
            { nodePath = ""; nodeRow.update("") }, { choosePath("node") })
        cliRow = SettingsPathRow(
            WorkbenchText.text("DevEco CLI 路径", "DevEco CLI path"), "",
            "quallens.settings-cli-clear", "quallens.settings-cli-edit",
            { cliPath = ""; cliRow.update("") }, { choosePath("cli") })
        updateRows()
        updateTools(toolsText)
        init()
        getButton(okAction)?.name = "quallens.diagnostics-save"
        getButton(cancelAction)?.name = "quallens.diagnostics-close"
    }

    override fun createCenterPanel(): JComponent {
        val body = JPanel().apply {
            isOpaque = false
            layout = BoxLayout(this, BoxLayout.Y_AXIS)
            border = JBUI.Borders.empty(10, 14)
        }
        body.add(SettingsSection(WorkbenchText.text("运行环境", "Runtime"),
            WorkbenchText.text("自动识别 DevEco 自带工具，也可指定本机 Node 与 CLI。",
                "Detect DevEco tools automatically, or choose a local Node and CLI.")))
        body.add(fullWidth(SettingsCard().apply {
            addRow(nodeRow)
            addRow(cliRow)
        }))
        body.add(Box.createVerticalStrut(JBUI.scale(8)))
        body.add(WorkbenchStyles.actions(
            WorkbenchStyles.button(WorkbenchText.text("重新识别", "Detect"), "quallens.settings-discover") {
                discover(nodePath)
            }))
        body.add(Box.createVerticalStrut(JBUI.scale(12)))

        body.add(SettingsSection(WorkbenchText.text("诊断依赖", "Diagnostic dependencies"),
            WorkbenchText.text("缺少 Node 时先准备 22.22.0；DevEco CLI 默认安装 QualLens 推荐稳定版。",
                "Bootstrap Node 22.22.0 if missing; DevEco CLI defaults to the stable version recommended by QualLens.")))
        body.add(fullWidth(SettingsCard().apply {
            addRow(settingsFullWidth(JPanel(BorderLayout(0, JBUI.scale(4))).apply {
                isOpaque = false; border = JBUI.Borders.empty(10, 12)
                add(QualityText(WorkbenchText.text("依赖状态", "Dependency status"), 12f).apply {
                    foreground = WorkbenchStyles.text
                }, BorderLayout.NORTH)
                add(status, BorderLayout.CENTER)
            }))
            addRow(SettingsRow(WorkbenchText.text("环境与依赖", "Environment and dependencies"),
                WorkbenchText.text("从官方 npm 下载固定版本，写入 ~/.quallens/toolchains；至少 2 GiB 空间。",
                    "Download the pinned version from npm into ~/.quallens/toolchains; at least 2 GiB free."),
                WorkbenchStyles.actions(
                    WorkbenchStyles.button(WorkbenchText.text("配置诊断环境", "Set up environment"),
                        "quallens.settings-environment-install") { close(CANCEL_EXIT_CODE); toolAction("environment-install") },
                    WorkbenchStyles.button(WorkbenchText.text("依赖详情", "Dependency details"),
                        "quallens.settings-environment-check") { close(CANCEL_EXIT_CODE); toolAction("environment-check") })))
            addRow(SettingsRow(WorkbenchText.text("离线与取消", "Offline and cancel"), "",
                WorkbenchStyles.actions(
                    WorkbenchStyles.button(WorkbenchText.text("导入离线依赖", "Use offline dependencies"),
                        "quallens.settings-environment-offline") { close(CANCEL_EXIT_CODE); toolAction("environment-offline") },
                    WorkbenchStyles.button(WorkbenchText.text("取消环境引导", "Cancel bootstrap"),
                        "quallens.settings-environment-cancel") { close(CANCEL_EXIT_CODE); toolAction("environment-cancel") })))
        }))
        body.add(Box.createVerticalStrut(JBUI.scale(10)))
        body.add(progress)
        body.add(error)
        return JBScrollPane(body).apply {
            name = "quallens.diagnostics-scroll"
            border = JBUI.Borders.empty()
            viewport.isOpaque = false
            isOpaque = false
            horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
            preferredSize = JBUI.size(520, 520)
            minimumSize = JBUI.size(320, 260)
        }
    }

    fun updateTools(value: String) {
        status.text = value.lineSequence().firstOrNull { it.isNotBlank() }
            ?: WorkbenchText.text("尚未识别工具", "No tools detected")
        status.revalidate(); status.repaint()
    }

    fun showStatus(message: String) {
        error.text = message
        error.isVisible = message.isNotBlank()
        error.revalidate(); error.repaint()
    }

    override fun doOKAction() {
        if (saving) return
        val candidate = options.copy(nodePath = nodePath, cliPath = cliPath)
        val request = runCatching { save(candidate) }
        if (request.isFailure) {
            setErrorText(request.exceptionOrNull()?.message ?: WorkbenchText.text("保存失败", "Save failed"))
            return
        }
        saving = true
        isOKActionEnabled = false
        cancelAction.isEnabled = false
        progress.start(WorkbenchText.text("正在保存路径…", "Saving paths…"))
        request.getOrThrow().whenComplete { _, failure ->
            ApplicationManager.getApplication().invokeLater {
                saving = false
                progress.stop()
                isOKActionEnabled = true
                cancelAction.isEnabled = true
                if (failure == null) close(OK_EXIT_CODE)
                else setErrorText(failure.message ?: WorkbenchText.text("保存失败", "Save failed"))
            }
        }
    }

    private fun updateRows() {
        nodeRow.update(nodePath)
        cliRow.update(cliPath)
    }

    private fun choosePath(kind: String) {
        val chooser = JFileChooser().apply {
            dialogTitle = if (kind == "node") WorkbenchText.text("选择 Node 可执行文件", "Select the Node executable")
            else WorkbenchText.text("选择 DevEco CLI 可执行文件", "Select the DevEco CLI executable")
            fileSelectionMode = JFileChooser.FILES_ONLY
        }
        if (chooser.showOpenDialog(contentPanel) != JFileChooser.APPROVE_OPTION) return
        if (kind == "node") {
            nodePath = chooser.selectedFile.absolutePath
            nodeRow.update(nodePath)
        } else {
            cliPath = chooser.selectedFile.absolutePath
            cliRow.update(cliPath)
        }
    }

    private fun fullWidth(component: JComponent) = object : JPanel(BorderLayout()) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply {
        isOpaque = false; alignmentX = 0f; add(component)
    }

    private fun settingsFullWidth(component: JComponent) = fullWidth(component)
}
