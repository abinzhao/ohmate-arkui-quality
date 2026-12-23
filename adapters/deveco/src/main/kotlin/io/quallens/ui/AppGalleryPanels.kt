package io.quallens.ui

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.intellij.ui.components.JBTextField
import com.intellij.util.ui.JBUI
import io.quallens.service.QualityTask
import java.awt.BorderLayout
import java.nio.file.Path
import java.nio.file.Files
import javax.swing.*

/** 材料路径只是本轮输入，不修改 AGC 或工程配置；空值使用工程审核配置。 */
class AppGalleryFormPanel @JvmOverloads constructor(private val start: (JsonObject) -> Unit, back: () -> Unit,
                                                   private val projectRoot: String = "",
                                                   private val capture: ((String?, List<String>, (Result<List<String>>) -> Unit) -> Unit)? = null) :
    WorkbenchPage("appgallery-form", "quallens.appgallery-form-scroll") {
    val metadata = JBTextField().apply { name = "quallens.appgallery-metadata" }
    val policy = JBTextField().apply { name = "quallens.appgallery-policy" }
    val portfolio = JBTextField().apply { name = "quallens.appgallery-portfolio" }
    val screenshots: JTextArea = QualityText("", 11f).apply { isEditable = true; rows = 3; name = "quallens.appgallery-screenshots" }
    val artifact = JBTextField().apply { name = "quallens.appgallery-artifact"; emptyText.text = WorkbenchKit.text("提审 HAP 的工程内相对路径", "Project-relative path to the submission HAP") }
    val appanalyzer = JBTextField().apply {
        name = "quallens.appgallery-appanalyzer"
        emptyText.text = WorkbenchKit.text("官方 AppAnalyzer JSON 报告（可选）", "Official AppAnalyzer JSON report (optional)")
    }
    val includeDevelopmentModules = JCheckBox(WorkbenchKit.text("包含开发/测试模块", "Include development/test modules")).apply {
        isOpaque = false; name = "quallens.appgallery-include-development"; isSelected = false; font = WorkbenchStyles.font(10.5f)
    }
    val aiReview = JCheckBox(WorkbenchKit.text("本轮增加 AI 语义复核（仅文本）", "Add AI text review for this run")).apply {
        isOpaque = false; name = "quallens.appgallery-ai"; isSelected = false; font = WorkbenchStyles.font(11f)
    }
    private var aiUsable = false
    private val captureDevice = JBTextField().apply {
        name = "quallens.appgallery-capture-device"
        emptyText.text = WorkbenchKit.text("设备或模拟器名称（留空自动选择唯一设备）", "Device or emulator name (optional)")
    }
    private val captureLabels = JBTextField().apply {
        name = "quallens.appgallery-capture-labels"
        emptyText.text = WorkbenchKit.text("页面入口，逗号分隔（首屏自动抓取）", "Page entry labels, comma-separated (first screen is automatic)")
    }
    private val captureStatus = WorkbenchKit.description("")
    private val captureButton: javax.swing.JButton = WorkbenchStyles.button(
        WorkbenchKit.text("抓取截图", "Capture screenshots"), "quallens.appgallery-capture") {
        val handler = capture ?: return@button
        captureButton.isEnabled = false
        captureStatus.text = WorkbenchKit.text("正在启动应用并抓取截图…", "Launching the app and capturing screenshots…")
        val labels = captureLabels.text.split(',', '，').map { it.trim() }.filter { it.isNotEmpty() }.take(8)
        handler(captureDevice.text.trim().ifBlank { null }, labels) { result ->
            captureButton.isEnabled = true
            result.onSuccess { files ->
                if (files.isEmpty()) {
                    captureStatus.text = WorkbenchKit.text("没有抓到截图：请确认模拟器已启动或真机已连接。",
                        "No screenshots: start an emulator or connect a device.")
                } else {
                    val current = screenshots.text.lines().map { it.trim() }.filter { it.isNotEmpty() }
                    screenshots.text = (current + files).distinct().take(20).joinToString("\n")
                    captureStatus.text = WorkbenchKit.text("已加入 ${files.size} 张截图，可开始审核。",
                        "Added ${files.size} screenshots; ready to review.")
                }
            }.onFailure {
                captureStatus.text = (it.message ?: WorkbenchKit.text("抓取失败", "Capture failed")).take(200)
            }
        }
    }
    private val message = WorkbenchKit.description("")
    private val startButton = WorkbenchStyles.primary(WorkbenchStyles.button(
        WorkbenchKit.text("开始审核当前工程", "Review current project"), "quallens.appgallery-start") {
        runCatching { start(input()); aiReview.isSelected = false; updateStart() }.onFailure {
            message.text = it.message ?: WorkbenchKit.text("输入无效，材料路径已保留", "Invalid input; paths preserved")
        }
    })
    init {
        column.add(WorkbenchKit.description(WorkbenchKit.text(
            "从当前产品入口沿依赖链扫描工程，优先检查会直接导致驳回的配置、权限、发布产物和素材问题。",
            "Scan the current product and its dependency chain for configuration, permission, release-artifact and asset issues.")))
        column.add(WorkbenchKit.description(WorkbenchKit.text(
            "材料不是开始审核的前置条件；没有材料也能扫描当前工程，补充材料只会增强对应证据。",
            "Materials are not a prerequisite. The project scan runs without them; extra evidence only strengthens matching checks.")))
        val project = WorkbenchKit.vertical(
            WorkbenchKit.label(WorkbenchKit.text("扫描范围", "Scan scope"), 10.5f, true, WorkbenchStyles.text),
            WorkbenchKit.description(WorkbenchKit.text(
                "当前产品 → entry/feature 依赖链；默认排除 debug、test、mock、fixture 和 generated 模块。",
                "Current product → entry/feature dependency chain; debug, test, mock, fixture and generated modules are excluded by default.")),
            WorkbenchKit.gap(6), includeDevelopmentModules,
            WorkbenchKit.gap(6),
            WorkbenchKit.description(WorkbenchKit.text(
                "留空时仅采用当前产品、模块和 target 输出清单中的唯一 HAP。存在多个候选或清单不符时，请指定提审文件。",
                "When empty, use only a unique HAP matching the current product, module and target output list. Select the submission file if ambiguous."))).apply { border = JBUI.Borders.empty(10, 12) }
        column.add(WorkbenchKit.card(project))
        column.add(WorkbenchKit.gap(10)); column.add(startButton); column.add(WorkbenchKit.gap(4)); column.add(message)
        column.add(WorkbenchKit.gap(12))
        val materials = WorkbenchKit.vertical().apply { border = JBUI.Borders.empty(10, 12) }
        fun field(label: String, hint: String, input: JComponent, directory: Boolean = false) {
            materials.add(WorkbenchKit.label(label, 10.5f, true, WorkbenchStyles.text))
            materials.add(WorkbenchKit.gap(4))
            input.accessibleContext.accessibleName = label; input.toolTipText = hint
            if (input is JBTextField) input.emptyText.text = hint
            materials.add(object : JPanel(BorderLayout(JBUI.scale(6), 0)) {
                override fun getMaximumSize() = java.awt.Dimension(Int.MAX_VALUE, preferredSize.height)
                override fun getMinimumSize() = java.awt.Dimension(0, preferredSize.height)
            }.apply {
                isOpaque = false
                val field = WorkbenchSurface(10).apply {
                    layout = BorderLayout(); background = WorkbenchStyles.card; border = JBUI.Borders.empty(6, 8)
                    input.isOpaque = false; input.border = JBUI.Borders.empty(2)
                    add(if (input is JTextArea) com.intellij.ui.components.JBScrollPane(input).apply {
                        border = JBUI.Borders.empty(); viewport.isOpaque = false; isOpaque = false
                        preferredSize = JBUI.size(100, 72)
                    } else input, BorderLayout.CENTER)
                }
                add(field, BorderLayout.CENTER)
                add(WorkbenchStyles.button(WorkbenchKit.text("选择", "Browse"), "${input.name}-choose") {
                    runCatching {
                        require(projectRoot.isNotBlank()) { "工程路径不可用" }
                        val root = Path.of(projectRoot).toRealPath()
                        val picker = JFileChooser(root.toFile()).apply {
                            fileSelectionMode = if (directory) JFileChooser.FILES_AND_DIRECTORIES else JFileChooser.FILES_ONLY
                        }
                        if (picker.showOpenDialog(this@AppGalleryFormPanel) == JFileChooser.APPROVE_OPTION) {
                            val path = picker.selectedFile.toPath().toAbsolutePath().normalize()
                            require(path.startsWith(root) && path.toRealPath().startsWith(root) && !Files.isSymbolicLink(path)) { "请选择工程内普通文件或目录" }
                            val relative = root.relativize(path).toString().replace('\\', '/')
                            if (input is JTextField) input.text = relative
                            else if (input is JTextArea) input.text = (input.text.lines() + relative).filter { it.isNotBlank() }.distinct().joinToString("\n")
                        }
                    }.onFailure { message.text = it.message ?: "文件选择失败，输入已保留" }
                }, BorderLayout.EAST)
            })
            materials.add(WorkbenchKit.gap(4)); materials.add(WorkbenchKit.description(hint)); materials.add(WorkbenchKit.gap(12))
        }
        field(WorkbenchKit.text("构建产物", "Build artifact"), WorkbenchKit.text("HAP · 留空自动发现", "HAP · auto-discovered when empty"), artifact)
        field(WorkbenchKit.text("AppAnalyzer 报告", "AppAnalyzer report"),
            WorkbenchKit.text("JSON · 工程内路径，例如 .appanalyzer/report.json", "JSON · project-relative path, e.g. .appanalyzer/report.json"), appanalyzer)
        field(WorkbenchKit.text("AGC 元数据", "AGC metadata"), "JSON / JSON5 · review/metadata.json", metadata)
        field(WorkbenchKit.text("隐私政策", "Privacy policy"), "MD / HTML / TXT · review/privacy.md", policy)
        field(WorkbenchKit.text("同开发者应用清单", "Developer app portfolio"), "JSON / JSON5 · review/portfolio.json", portfolio)
        field(WorkbenchKit.text("截图文件或目录", "Screenshot files or folders"),
            WorkbenchKit.text("仅在本地检查原图；每行一个工程内相对路径，最多 20 项",
                "Images are checked locally only. One project-relative path per line, up to 20"), screenshots, true)
        materials.add(WorkbenchKit.label(WorkbenchKit.text("从设备抓取截图", "Capture screenshots from a device"), 10.5f, true, WorkbenchStyles.text))
        materials.add(WorkbenchKit.gap(4)); materials.add(captureDevice)
        materials.add(WorkbenchKit.gap(4)); materials.add(captureLabels)
        materials.add(WorkbenchKit.gap(6)); materials.add(captureButton)
        materials.add(WorkbenchKit.gap(3)); materials.add(captureStatus)
        materials.add(WorkbenchKit.gap(12))
        column.add(WorkbenchKit.disclosure(WorkbenchKit.text("补充 AGC 材料与构建产物（可选）", "Add AGC materials and build artifact (optional)"),
            WorkbenchKit.text("只增强对应检查", "Only strengthens matching checks"), "quallens.appgallery-materials", WorkbenchKit.card(materials)))
        column.add(WorkbenchKit.gap(8)); column.add(WorkbenchKit.section(WorkbenchKit.text("高级检查", "Advanced checks")))
        column.add(WorkbenchKit.disclosure(WorkbenchKit.text("AI 语义复核", "AI semantic review"), WorkbenchKit.text("默认关闭", "Off by default"),
            "quallens.appgallery-advanced", WorkbenchKit.card(WorkbenchKit.vertical(
            WorkbenchKit.label(WorkbenchKit.text("本地规则 · 默认开启", "Local rules · always enabled"), 11f, true, WorkbenchStyles.text),
            WorkbenchKit.description(WorkbenchKit.text("检查配置、权限、文本和素材线索，断网可用。", "Check configuration, permissions, text and asset clues offline.")),
            WorkbenchKit.gap(8), aiReview,
            WorkbenchKit.description(WorkbenchKit.text(
                "启用后向当前模型发送候选摘要、证据引用和限长脱敏文本线索，可包含已启用的规则与记忆上下文。不发送截图原图。",
                "Sends candidate summaries, evidence references and bounded redacted text to the active model. Enabled rules and memory may be included. No screenshot images are sent."))).apply {
            border = JBUI.Borders.empty(10, 12)
        })))
        column.add(WorkbenchKit.gap(8)); column.add(WorkbenchKit.description(WorkbenchKit.text(
            "材料路径留空时沿用工程审核配置。源码按已保存内容检查，配置采用当前编辑器快照。",
            "Empty paths use project review configuration. Source is read from saved files; configuration uses current editor snapshots.")))
        column.add(WorkbenchKit.link(WorkbenchKit.text("返回", "Back"), "quallens.appgallery-back", back))
        aiReview.addActionListener { updateStart() }
    }
    fun input(): JsonObject = JsonObject().apply {
        listOf("metadata" to metadata.text, "privacyPolicy" to policy.text, "portfolio" to portfolio.text).forEach { (key, value) ->
            if (value.isNotBlank()) addProperty(key, value.trim())
        }
        if (artifact.text.isNotBlank()) addProperty("artifact", artifact.text.trim())
        if (appanalyzer.text.isNotBlank()) addProperty("appanalyzer", appanalyzer.text.trim())
        addProperty("includeDevelopmentModules", includeDevelopmentModules.isSelected)
        val paths = screenshots.text.lines().map { it.trim() }.filter { it.isNotEmpty() }
        require(paths.size <= 20) { "截图路径最多20项" }
        val all = listOf(metadata.text, policy.text, portfolio.text, artifact.text, appanalyzer.text).map { it.trim() }.filter { it.isNotEmpty() } + paths
        require(all.all(TaskCommand::validReference)) { "材料必须为工程内相对路径，不接受上级路径或绝对路径" }
        if (paths.isNotEmpty()) add("screenshots", JsonArray().apply { paths.forEach { add(it) } })
        addProperty("aiReview", aiReview.isSelected && aiUsable)
    }
    fun update(aiConfigured: Boolean, aiEnabled: Boolean) {
        message.text = if (aiConfigured && aiEnabled) WorkbenchKit.text(
            "重试仅在本地检查。需要 AI 复核时，请在表单中重新勾选并开始审核。",
            "Retries run locally. To use AI again, select text review in the form and start a new review.")
            else WorkbenchKit.text("AI 不可用：请在设置中选择模型，并开启任务 AI 辅助。", "Select a model and enable task AI assistance in Settings.")
        aiUsable = aiConfigured && aiEnabled
        aiReview.isEnabled = aiUsable
        // 保留用户勾选；不可用时本轮不发送 AI 请求，避免刷新时静默丢失选择。
        updateStart()
    }
    private fun updateStart() {
        startButton.text = if (aiReview.isSelected && aiUsable) WorkbenchKit.text("审核当前工程 + AI 复核", "Review current project + AI review")
            else WorkbenchKit.text("开始审核当前工程", "Review current project")
        startButton.accessibleContext.accessibleName = startButton.text
    }
}
