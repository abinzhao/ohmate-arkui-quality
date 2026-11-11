package io.quallens.ui

import com.google.gson.JsonObject
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextArea
import com.intellij.util.ui.JBUI
import io.quallens.service.QualLensPreferences
import io.quallens.service.AgentConfigCodec
import io.quallens.service.UiPreferences
import java.awt.*
import java.nio.charset.CodingErrorAction
import java.nio.file.Files
import java.util.UUID
import javax.swing.*
import javax.swing.filechooser.FileNameExtensionFilter

class PreferencesPanel @JvmOverloads constructor(private val save: (QualLensPreferences.Options) -> java.util.concurrent.CompletableFuture<QualLensPreferences.Options>,
                       discover: () -> Unit,
                       private val toolAction: (String) -> Unit = {},
                       private val probe: (JsonObject) -> java.util.concurrent.CompletableFuture<JsonObject> =
                           { java.util.concurrent.CompletableFuture.failedFuture(IllegalStateException("连接测试不可用")) },
                       private val onToggleUi: (String, Boolean) -> Unit = { _, _ -> },
                       private val onDefaultScope: (String) -> Unit = {},
                       private val onRetention: (Int) -> Unit = {},
                       private val onClearRecords: () -> Unit = {},
                       private val onResetSettings: () -> Unit = {},
                       private val onReloadLearnings: () -> Unit = {}) : JPanel(BorderLayout()) {
    private fun text(zh: String, en: String) = WorkbenchText.text(zh, en)
    private fun input(id: String) = object : JTextField() {
        override fun updateUI() { super.updateUI(); font = WorkbenchStyles.font(12f) }
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            copy.color = background; copy.fillRoundRect(0, 0, width, height, JBUI.scale(16), JBUI.scale(16))
            copy.color = if (hasFocus()) WorkbenchStyles.accent else WorkbenchStyles.line
            copy.drawRoundRect(0, 0, width - 1, height - 1, JBUI.scale(16), JBUI.scale(16))
            copy.dispose(); super.paintComponent(g)
        }
    }.apply {
        name = id; isOpaque = false; font = WorkbenchStyles.font(12f)
        background = WorkbenchStyles.canvas; foreground = WorkbenchStyles.text
        border = JBUI.Borders.empty(9, 10)
    }
    /**
     * 服务商预设使用数字回环或官方 HTTPS 地址；
     * 本地预设仅填充 OpenAI 兼容的 /v1 地址，模型 ID 由用户按实际服务填写。
     */
    private data class ModelPreset(val id: String, val label: String, val name: String,
                                   val endpoint: String, val model: String, val protocol: String = "") {
        override fun toString() = label
    }
    private val modelPresets = listOf(
        ModelPreset("deepseek", text("DeepSeek 官方", "DeepSeek"), "DeepSeek", "https://api.deepseek.com", "deepseek-flash"),
        ModelPreset("openai", "OpenAI", "OpenAI", "https://api.openai.com/v1", "", "openai"),
        ModelPreset("anthropic", "Anthropic", "Anthropic", "https://api.anthropic.com/v1", "", "anthropic"),
        ModelPreset("ollama", "Ollama", "Ollama", "http://127.0.0.1:11434/v1", ""),
        ModelPreset("lmstudio", "LM Studio", "LM Studio", "http://127.0.0.1:1234/v1", ""),
        ModelPreset("vllm", "vLLM", "vLLM", "http://127.0.0.1:8000/v1", ""),
        ModelPreset("custom", text("自定义 URL", "Custom URL"), "", "", "")
    )
    // Stable editor handles for the host harness. Only a validated dialog confirmation commits them.
    val node = input("quallens.settings-node")
    val cli = input("quallens.settings-cli")
    val endpoint = input("quallens.settings-endpoint")
    val model = input("quallens.settings-model")
    val modelName = input("quallens.settings-model-name")
    private val contextTokens = input("quallens.settings-model-context")
    val modelChoice = object : JComboBox<QualLensPreferences.ModelOptions>() {
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply {
        name = "quallens.settings-model-choice"; font = WorkbenchStyles.font(12f)
        accessibleContext.accessibleName = text("所选模型", "Selected model")
        renderer = object : DefaultListCellRenderer() {
            init { putClientProperty("html.disable", true) }
            override fun getListCellRendererComponent(list: JList<*>?, value: Any?, index: Int, selected: Boolean, focus: Boolean): Component {
                val label = super.getListCellRendererComponent(list, value, index, selected, focus) as JLabel
                val item = value as? QualLensPreferences.ModelOptions
                val name = item?.name?.ifBlank { item.model }.orEmpty()
                label.text = when {
                    item == null -> text("暂无模型", "No models")
                    item.model.isBlank() || item.model == name -> name
                    else -> "$name · ${item.model}"
                }
                return label
            }
        }
    }
    val activeModel = check(text("设为当前模型", "Use as active model"), "quallens.settings-active-model")
    val auto = WorkbenchSwitch(text("自动检查编辑文件", "Check edited files"), "quallens.settings-auto")
    val memoryEnabled = WorkbenchSwitch(text("在模型建议中使用记忆", "Use memory"), "quallens.settings-memory-enabled")
    val buildMode = JComboBox(arrayOf("debug", "release")).apply {
        name = "quallens.settings-build-mode"; font = WorkbenchStyles.font(12f)
        accessibleContext.accessibleName = text("构建模式", "Build mode")
    }
    val debugKitRequest = JComboBox(arrayOf("auto", "on", "off")).apply {
        name = "quallens.settings-kit-request"; font = WorkbenchStyles.font(12f)
        accessibleContext.accessibleName = text("Debug Kit 构建请求", "Debug Kit build request")
    }
    private val rulesLength = JComboBox(arrayOf(
        text("效果优先", "Effect first"), text("精简优先", "Compact"))).apply {
        name = "quallens.settings-rules-length"; font = WorkbenchStyles.font(12f)
        accessibleContext.accessibleName = text("规则长度限制", "Rules length")
    }
    val memory = editor("quallens.settings-memory", text("工程背景、约定或长期偏好", "Project background, conventions or preferences"))
    val tools = WorkbenchStyles.note("").apply { name = "quallens.settings-tools" }
    private val toolsSummary = WorkbenchStyles.note("").apply { name = "quallens.settings-tools-summary" }
    val error = WorkbenchStyles.note("").apply { name = "quallens.settings-error" }
    val summary = WorkbenchStyles.note("").apply { name = "quallens.settings-summary" }
    private val state = SettingsDraft()
    private val modelCards = JPanel().apply {
        name = "quallens.settings-model-cards"; isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
    }
    private val memorySummary = WorkbenchStyles.note("").apply { name = "quallens.settings-memory-summary" }
    private val rulesSummary = WorkbenchStyles.note("").apply { name = "quallens.settings-rules-summary" }
    private val globalRulesSummary = WorkbenchStyles.note("").apply { name = "quallens.settings-global-rules-summary" }
    private val settingsStatus = WorkbenchStyles.note("").apply { name = "quallens.settings-status"; isVisible = false }
    private val progress = WorkbenchLoading().apply { name = "quallens.settings-loading" }
    private val rulesLengthHint = WorkbenchStyles.note("").apply { name = "quallens.settings-rules-length-hint" }
    private val globalRulesHost = JPanel(BorderLayout())
    private val rulesHost = JPanel(BorderLayout())
    private val ruleTitle = input("quallens.settings-rule-title")
    /** 单一设置页的“常规”页签：外观、检查、AI、数据与关于。 */
    private val generalAuto = WorkbenchSwitch(text("保存文件时自动检查", "Check on save"), "quallens.settings-general-auto")
    private val generalNotify = WorkbenchSwitch(text("检查完成后提醒", "Notify when finished"), "quallens.settings-general-notify")
    private val generalAi = WorkbenchSwitch(text("使用 AI 解释与复核", "Use AI for explanations"), "quallens.settings-general-ai")
    private val generalScope = WorkbenchKit.segment(
        listOf("file" to text("当前文件", "Current file"), "project" to text("当前产品", "Current product"),
            "changed" to text("本次修改", "Recent changes")),
        "project", "quallens.settings-general-scope") { onDefaultScope(it) }
    private val generalRetention = WorkbenchKit.segment(
        listOf("7" to text("7 天", "7 days"), "30" to text("30 天", "30 days"), "90" to text("90 天", "90 days")),
        "30", "quallens.settings-general-retention") { onRetention(it.toIntOrNull() ?: 30) }
    private val generalModel = QualityText("", 10.5f).apply { foreground = WorkbenchStyles.muted; name = "quallens.settings-general-model" }
    private val generalProject = QualityText("", 9.5f).apply { foreground = WorkbenchStyles.tertiary; name = "quallens.settings-general-project" }
    private val generalVersion = QualityText("", 10.5f).apply { foreground = WorkbenchStyles.muted }
    private val learningsSummary = WorkbenchStyles.note("").apply { name = "quallens.settings-learnings" }
    private val contextSources = WorkbenchStyles.note("").apply { name = "quallens.settings-context-sources" }
    private val candidateMatches = WorkbenchStyles.note("").apply { name = "quallens.settings-candidate-matches" }
    private val learningSearch = input("quallens.settings-learnings-search").apply {
        accessibleContext.accessibleName = text("搜索经验规则、文件或报告", "Search rules, files or reports")
        putClientProperty("JTextField.placeholderText", text("搜索规则、文件或报告", "Search rules, files or reports"))
    }
    private val learningCards = JPanel().apply { isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS) }
    private var learned: JsonObject? = null
    private var generalUi = UiPreferences.Options()
    private var syncingSwitch = false
    private val nodePathRow = SettingsPathRow(text("Node 运行路径", "Node runtime path"), "",
        "quallens.settings-node-clear", "quallens.settings-node-edit", { change { nodePath = "" } }, { choosePath("node") })
    private val cliPathRow = SettingsPathRow(text("DevEco CLI 路径", "DevEco CLI path"), "",
        "quallens.settings-cli-clear", "quallens.settings-cli-edit", { change { cliPath = "" } }, { choosePath("cli") })
    private var loading = false
    private var dialogOpen = false
    private lateinit var addModelButton: JButton
    private lateinit var disableModelButton: JButton
    private val sections = linkedMapOf<String, Int>()
    private val sectionScrolls = linkedMapOf<String, JBScrollPane>()
    var onSectionSelected: ((String) -> Unit)? = null
    /** 由控制器注入：读取内置默认规则并在本页展示。 */
    var onViewDefaultRules: (() -> Unit)? = null
    val currentSection: String get() = sections.entries.firstOrNull { it.value == tabs.selectedIndex }?.key ?: "models"

    // 参考图二/图四：纯文字 Tab，选中项蓝色加粗并带 2px 下划线。
    // 固定换行布局：SCROLL 布局在窄窗口下不会把程序选中的页签滚入可视区，
    // 选中态会完全不可见；换行保证任一宽度下选中页签完整可见。
    private val tabs = object : JTabbedPane(TOP, WRAP_TAB_LAYOUT) {
        override fun getMinimumSize() = Dimension(0, 0)
        override fun updateUI() {
            setUI(object : javax.swing.plaf.basic.BasicTabbedPaneUI() {
                override fun installDefaults() {
                    super.installDefaults()
                    tabInsets = JBUI.insets(8, 12); selectedTabPadInsets = JBUI.emptyInsets()
                    tabAreaInsets = JBUI.insets(0, 0, 12, 0); contentBorderInsets = JBUI.insetsTop(1)
                }
                override fun paintTabBackground(g: Graphics, placement: Int, index: Int, x: Int, y: Int, w: Int, h: Int, selected: Boolean) {
                    if (!selected && index != getRolloverTab()) return
                    if (index == getRolloverTab() && !selected) {
                        val copy = g.create() as Graphics2D
                        copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                        copy.color = WorkbenchStyles.hover
                        copy.fillRoundRect(x, y + JBUI.scale(3), w - JBUI.scale(4), h - JBUI.scale(6), JBUI.scale(7), JBUI.scale(7))
                        copy.dispose()
                    }
                }
                override fun paintTabBorder(g: Graphics, placement: Int, index: Int, x: Int, y: Int, w: Int, h: Int, selected: Boolean) {}
                override fun paintFocusIndicator(g: Graphics, placement: Int, rects: Array<Rectangle>, index: Int,
                                                 iconRect: Rectangle, textRect: Rectangle, selected: Boolean) {
                    if (!tabPane.isFocusOwner || !selected) return
                    g.color = WorkbenchStyles.accent
                    g.drawRoundRect(rects[index].x, rects[index].y + JBUI.scale(3), rects[index].width - JBUI.scale(5),
                        rects[index].height - JBUI.scale(7), JBUI.scale(7), JBUI.scale(7))
                }
                override fun paintText(g: Graphics, placement: Int, font: Font, metrics: FontMetrics, index: Int, title: String,
                                       textRect: Rectangle, selected: Boolean) {
                    val copy = g.create() as Graphics2D
                    com.intellij.util.ui.UIUtil.applyRenderingHints(copy)
                    copy.font = WorkbenchStyles.font(12.5f, selected)
                    copy.color = if (selected) WorkbenchStyles.accent else WorkbenchStyles.muted
                    val fm = copy.fontMetrics
                    copy.drawString(title, textRect.x + (textRect.width - fm.stringWidth(title)) / 2,
                        textRect.y + (textRect.height - fm.height) / 2 + fm.ascent)
                    copy.dispose()
                }
                // 选中项加粗；按加粗字宽计算标签宽度，切换时不挤压相邻标签。
                override fun calculateTabWidth(placement: Int, index: Int, metrics: FontMetrics) =
                    super.calculateTabWidth(placement, index, tabPane.getFontMetrics(WorkbenchStyles.font(12.5f, true)))
                override fun paintContentBorder(g: Graphics, placement: Int, selectedIndex: Int) {
                    val area = calculateTabAreaHeight(placement, runCount, maxTabHeight)
                    g.color = WorkbenchStyles.line
                    g.fillRect(0, area - JBUI.scale(1), tabPane.width, JBUI.scale(1))
                    if (selectedIndex < 0 || selectedIndex >= tabPane.tabCount) return
                    val bounds = getTabBounds(tabPane, selectedIndex) ?: return
                    g.color = WorkbenchStyles.accent
                    g.fillRect(bounds.x + JBUI.scale(4), area - JBUI.scale(2), (bounds.width - JBUI.scale(8)).coerceAtLeast(0), JBUI.scale(2))
                }
                override fun getTabRunOverlay(placement: Int) = 0
                override fun shouldRotateTabRuns(placement: Int) = false
            })
            font = WorkbenchStyles.font(12.5f); foreground = WorkbenchStyles.muted
        }
    }.apply { name = "quallens.settings-tabs"; isOpaque = false }

    init {
        name = "quallens.preferences"; background = WorkbenchStyles.canvas
        val body = JPanel(BorderLayout()).apply { isOpaque = false; border = JBUI.Borders.empty(14, 20, 0, 20) }
        add(WorkbenchColumn(body, WorkbenchTokens.contentWidth + 40), BorderLayout.CENTER)
        addModelButton = WorkbenchStyles.primary(WorkbenchStyles.button(text("新增模型", "Add model"), "quallens.settings-model-add") { editModel(null) })
        disableModelButton = WorkbenchStyles.button(text("不使用模型", "No model"), "quallens.settings-model-disable") { change { activeModelId = "" } }

        section("general", text("常规", "General"), "") { page ->
            page.add(SettingsSection(text("外观", "Appearance"),
                text("跟随 DevEco 的主题、字号与界面语言。", "Follows the DevEco theme, font size and language."))); gap(page)
            page.add(fullWidth(SettingsCard().apply {
                addRow(SettingsRow(text("主题", "Theme"),
                    text("由 DevEco 统一管理，不单独保存主题。", "Managed by DevEco; no separate theme is stored."),
                    WorkbenchStyles.tag(text("跟随 DevEco", "Follow DevEco"), WorkbenchStyles.tertiary)))
            })); gap(page)

            page.add(SettingsSection(text("检查", "Checks"),
                text("常用选项会自动保存，不需要手动确认。", "Common options save automatically."))); gap(page)
            page.add(fullWidth(SettingsCard().apply {
                addRow(SettingsRow(text("保存文件时自动检查", "Check automatically on save"),
                    text("保存后检查当前文件，不打断编辑。", "Check the current file after save without interrupting editing."),
                    generalAuto))
                addRow(SettingsRow(text("检查完成后提醒", "Notify when a check finishes"),
                    text("完成后在右下角提示结果，不弹窗。", "Show a result notification without a dialog."),
                    generalNotify))
                addRow(SettingsRow(text("默认检查范围", "Default check scope"),
                    text("打开检查页时默认选中的范围。", "Scope selected when the check page opens."),
                    generalScope))
            })); gap(page)

            page.add(SettingsSection(text("AI 辅助", "AI assistance"),
                text("仅控制固定任务的附加 AI 复核；普通文字对话使用当前已选择模型。", "Controls task AI review; plain text uses the selected model."))); gap(page)
            page.add(fullWidth(SettingsCard().apply {
                addRow(SettingsRow(text("使用 AI 解释与复核", "Use AI for explanations"),
                    text("任务复核默认关闭；上架审核还需在本轮勾选 AI 复核。", "Off by default; AppGallery also requires per-run AI review."),
                    generalAi))
                addRow(SettingsRow(text("模型服务", "Model service"), "",
                    WorkbenchKit.vertical(generalModel, WorkbenchKit.smallGhost(text("管理", "Manage"), "settings",
                        "quallens.settings-general-models") { sections["models"]?.let { tabs.selectedIndex = it } })))
            })); gap(page)

            page.add(SettingsSection(text("数据与隐私", "Data and privacy"),
                text("报告与分析记录默认只保存在本机。", "Reports and analysis records stay on this machine by default."))); gap(page)
            page.add(fullWidth(SettingsCard().apply {
                addRow(SettingsRow(text("报告保留时间", "Report retention"),
                    text("超过时间的本地报告会自动清理。", "Older local reports are removed automatically."),
                    generalRetention))
                addRow(SettingsRow(text("清理本地记录", "Clear local records"),
                    text("删除检查报告和分析缓存，不影响工程代码。", "Remove check reports and analysis caches without touching project code."),
                    WorkbenchStyles.button(text("清理", "Clear"), "quallens.settings-general-clear") {
                        val confirmed = JOptionPane.showConfirmDialog(this@PreferencesPanel,
                            text("确定清理本机检查报告和分析缓存？此操作不可撤销。", "Remove local check reports and analysis caches? This cannot be undone."),
                            text("清理本地记录", "Clear local records"), JOptionPane.OK_CANCEL_OPTION) == JOptionPane.OK_OPTION
                        if (confirmed) onClearRecords()
                    }))
                addRow(SettingsRow(text("恢复默认", "Restore defaults"),
                    text("恢复自动检查、提醒、检查范围与 AI 辅助设置。", "Restore automatic checks, notifications, scope and AI assistance."),
                    WorkbenchStyles.button(text("恢复", "Restore"), "quallens.settings-general-reset") {
                        val confirmed = JOptionPane.showConfirmDialog(this@PreferencesPanel,
                            text("确定恢复所有设置为默认值？", "Restore all settings to defaults?"),
                            text("恢复默认设置", "Restore defaults"), JOptionPane.OK_CANCEL_OPTION) == JOptionPane.OK_OPTION
                        if (confirmed) onResetSettings()
                    }))
            })); gap(page)
            page.add(WorkbenchStyles.note(text("检查报告和调试数据默认只保存在本机，不会上传。",
                "Reports and debug data stay on this machine and are not uploaded."))); gap(page)

            page.add(SettingsSection(text("关于", "About"), "")); gap(page)
            generalVersion.text = "QualLens " + (com.intellij.ide.plugins.PluginManagerCore.getPlugin(
                com.intellij.openapi.extensions.PluginId.getId("io.quallens.arkui.quality"))?.version ?: "0.1.0")
            page.add(fullWidth(SettingsCard().apply {
                addRow(SettingsRow("QualLens", text("本地代码检查与调试助手。", "Local code checking and debugging assistant."),
                    WorkbenchStyles.tag(text("本地运行", "Local"), WorkbenchStyles.success)))
                addRow(settingsFullWidth(JPanel(BorderLayout(0, JBUI.scale(3))).apply {
                    isOpaque = false; border = JBUI.Borders.empty(10, 12)
                    add(QualityText(text("当前工程", "Current project"), 12f).apply { foreground = WorkbenchStyles.text }, BorderLayout.NORTH)
                    add(generalProject, BorderLayout.CENTER)
                }))
                addRow(SettingsRow(text("版本", "Version"), "", generalVersion))
            })); gap(page)
            page.add(WorkbenchStyles.note(text("设置会自动保存，下次打开继续生效。",
                "Settings save automatically and apply next time.")))
        }

        section("models", text("模型", "Models"), "", addModelButton) { page ->
            page.add(summary); gap(page)
            page.add(fullWidth(modelCards)); gap(page)
            page.add(actions(addModelButton, disableModelButton,
                WorkbenchStyles.button(text("按 URL 添加", "Add by URL"), "quallens.settings-model-url-add") { editModel(null, focusUrl = true) })); gap(page)
            page.add(WorkbenchStyles.note(text("最多 16 个模型 · 确认后自动保存\n支持本地接口、DeepSeek、OpenAI 与 Anthropic；扫描与文档无需模型。选用远端模型后，脱敏日志、问题、引用及启用的记忆/规则会发送至所选服务。",
                "Up to 16 models · Saved on confirmation\nLocal endpoints, DeepSeek, OpenAI and Anthropic. Scans and docs need no model. Remote models receive redacted logs, questions, references and enabled context.")))
        }

        section("tools", text("工具", "Tools"), "") { page ->
            page.add(SettingsSection(text("运行环境", "Runtime"),
                text("自动识别 DevEco 自带工具，也可指定本机 Node 与 CLI。", "Detect DevEco tools automatically, or choose a local Node and CLI."))); gap(page)
            page.add(fullWidth(SettingsCard().apply {
                addRow(nodePathRow)
                addRow(cliPathRow)
                addRow(SettingsRow(text("自动检查编辑文件", "Check edited files automatically"), "", auto))
            })); gap(page)
            page.add(actions(
                WorkbenchStyles.button(text("重新识别", "Detect"), "quallens.settings-discover") {
                    node.text = state.snapshot().nodePath; discover()
                })); gap(page)

            page.add(SettingsSection(text("诊断依赖", "Diagnostic dependencies"),
                text("缺少 Node 时先准备 22.22.0，再审阅安装 DevEco CLI 与文档 1.3.5（191 项依赖）。", "Bootstrap Node 22.22.0 if missing, then review the DevEco CLI and docs 1.3.5 (191 dependencies)."))); gap(page)
            page.add(fullWidth(SettingsCard().apply {
                addRow(settingsFullWidth(JPanel(BorderLayout(0, JBUI.scale(4))).apply {
                    isOpaque = false; border = JBUI.Borders.empty(10, 12)
                    add(QualityText(text("依赖状态", "Dependency status"), 12f).apply { foreground = WorkbenchStyles.text }, BorderLayout.NORTH)
                    add(toolsSummary, BorderLayout.CENTER)
                    add(actions(WorkbenchStyles.button(text("查看详情", "View details"), "quallens.settings-tools-view") { showToolDetails() }), BorderLayout.SOUTH)
                }))
                addRow(SettingsRow(text("环境与依赖", "Environment and dependencies"),
                    text("来自官方固定来源，写入 ~/.quallens/toolchains；至少 2 GiB 空间。", "Fixed official sources under ~/.quallens/toolchains; at least 2 GiB free."),
                    actions(
                        WorkbenchStyles.button(text("配置诊断环境", "Set up environment"), "quallens.settings-environment-install") { toolAction("environment-install") },
                        WorkbenchStyles.button(text("依赖详情", "Dependency details"), "quallens.settings-environment-check") { toolAction("environment-check") })))
                addRow(SettingsRow(text("离线与取消", "Offline and cancel"), "",
                    actions(
                        WorkbenchStyles.button(text("导入离线依赖", "Use offline dependencies"), "quallens.settings-environment-offline") { toolAction("environment-offline") },
                        WorkbenchStyles.button(text("取消环境引导", "Cancel bootstrap"), "quallens.settings-environment-cancel") { toolAction("environment-cancel") })))
            })); gap(page)

            page.add(SettingsSection(text("内置能力", "Built-in capabilities"))); gap(page)
            page.add(fullWidth(SettingsCard().apply {
                addRow(SettingsRow(text("本地知识", "Local knowledge"), text("随插件提供的 HarmonyOS 与 ArkUI 资料。", "Bundled HarmonyOS and ArkUI references."),
                    actions(WorkbenchStyles.button(text("打开", "Open"), "quallens.settings-knowledge") { toolAction("knowledge") })))
                addRow(SettingsRow(text("分析与工具", "Analysis and tools"), text("深度诊断、治理与设备工具表单。", "Deep diagnostics, governance and device tool forms."),
                    actions(WorkbenchStyles.button(text("打开", "Open"), "quallens.settings-runtime-tools") { toolAction("runtime-tools") })))
            })); gap(page)

            page.add(SettingsSection(text("构建策略", "Build policy"))); gap(page)
            page.add(fullWidth(SettingsCard().apply {
                addRow(SettingsRow(text("上架审核默认材料", "AppGallery defaults"),
                    text("工程配置 appgallery.metadata / privacyPolicy / screenshots / portfolio。CLI、IDE 与 Hvigor 共用；路径为空时显示待补充。",
                        "Shared project defaults: metadata, privacyPolicy, screenshots and portfolio; missing inputs stay incomplete."),
                    actions(WorkbenchStyles.button(text("编辑工程配置", "Edit project config"), "quallens.settings-appgallery-config") { toolAction("appgallery-config") })))
            })); gap(page)
            page.add(fullWidth(SettingsCard().apply {
                addRow(SettingsRow(text("构建模式", "Build mode"), "", buildMode))
                addRow(SettingsRow(text("Debug Kit 构建请求", "Debug Kit request"), text("auto 跟随工程；release 独立执行生产排除。", "auto follows the project; release enforces production exclusion."), debugKitRequest))
            })); gap(page)
            page.add(WorkbenchStyles.note(text("Release 独立执行生产排除；on 无法覆盖生产策略。缺少行为或体积证据时显示未完成。",
                "Release enforces Kit exclusion independently. on cannot override production policy. Missing runtime or size evidence stays incomplete."))); gap(page)

            page.add(SettingsSection(text("工程", "Project"))); gap(page)
            page.add(fullWidth(SettingsCard().apply {
                addRow(SettingsRow(text("选择产品", "Select product"), text("检查工程配置后，选择质量检查与构建使用的产品。", "After checking project context, choose a product for quality and build checks."),
                    actions(WorkbenchStyles.button(text("选择", "Select"), "quallens.settings-tool-product") { toolAction("product") })))
                addRow(SettingsRow(text("接入 Debug Kit", "Integrate Debug Kit"), text("选择业务模块，预览 HAR 与配置变更 · API20+。", "Select modules and preview HAR and configuration changes · API20+."),
                    actions(WorkbenchStyles.button(text("接入", "Integrate"), "quallens.settings-tool-kit") { toolAction("kit") })))
                addRow(SettingsRow(text("仅移除 Kit", "Remove Kit only"), text("保留质量检查接入。", "Keeps quality check integration."),
                    actions(WorkbenchStyles.button(text("仅移除 Kit", "Remove Kit only"), "quallens.settings-tool-kit-remove") { toolAction("kit-remove") })))
            }))
        }

        contextSection("memory", text("记忆", "Memory"), text("工程记忆", "Project memory"), memoryEnabled, memorySummary, memory)
        rulesSection()

        body.add(tabs, BorderLayout.CENTER)
        body.add(JPanel(BorderLayout()).apply {
            isOpaque = false; border = JBUI.Borders.empty(8, 0)
            add(progress, BorderLayout.NORTH); add(error, BorderLayout.CENTER)
        }, BorderLayout.SOUTH)
        modelChoice.addActionListener {
            if (!loading) { restoreEditors(); refreshSummary() }
        }
        auto.addItemListener {
            if (loading || syncingSwitch) return@addItemListener
            syncingSwitch = true
            generalAuto.isSelected = auto.isSelected
            syncingSwitch = false
            change { automatic = auto.isSelected }
        }
        generalAuto.addItemListener {
            if (loading || syncingSwitch) return@addItemListener
            syncingSwitch = true
            auto.isSelected = generalAuto.isSelected
            syncingSwitch = false
            change { automatic = generalAuto.isSelected }
        }
        generalNotify.addItemListener {
            if (!loading && it.stateChange == java.awt.event.ItemEvent.ITEM_STATE_CHANGED)
                onToggleUi("notifyOnDone", generalNotify.isSelected)
        }
        generalAi.addItemListener {
            if (!loading && it.stateChange == java.awt.event.ItemEvent.ITEM_STATE_CHANGED)
                onToggleUi("aiAssist", generalAi.isSelected)
        }
        buildMode.addActionListener { if (!loading) change { buildMode = this@PreferencesPanel.buildMode.selectedItem.toString() } }
        debugKitRequest.addActionListener { if (!loading) change { debugKitRequest = this@PreferencesPanel.debugKitRequest.selectedItem.toString() } }
        memoryEnabled.addItemListener { if (!loading) change { memoryEnabled = this@PreferencesPanel.memoryEnabled.isSelected } }
        rulesLength.addActionListener {
            if (!loading) change { rulesLength = if (this@PreferencesPanel.rulesLength.selectedIndex == 1) "compact" else "full" }
            refreshRulesHint()
        }
        tabs.addChangeListener {
            if (loading) return@addChangeListener
            val section = currentSection
            onSectionSelected?.invoke(section)
            // 进入页签时从顶部开始，避免上一次读取把列表滚动位置留在中间。
            SwingUtilities.invokeLater { sectionScrolls[section]?.verticalScrollBar?.value = 0 }
        }
        tools.document.addDocumentListener(object : javax.swing.event.DocumentListener {
            override fun insertUpdate(event: javax.swing.event.DocumentEvent) = updateToolsSummary()
            override fun removeUpdate(event: javax.swing.event.DocumentEvent) = updateToolsSummary()
            override fun changedUpdate(event: javax.swing.event.DocumentEvent) = updateToolsSummary()
        })
        updateToolsSummary()
        load(QualLensPreferences.Options())
    }

    private fun check(label: String, id: String) = object : JCheckBox(label) {
        override fun updateUI() { super.updateUI(); font = WorkbenchStyles.font(11.5f) }
    }.apply {
        name = id; isOpaque = false; font = WorkbenchStyles.font(11.5f)
    }
    private fun editor(id: String, hint: String) = object : JBTextArea(8, 0) {
        override fun updateUI() { super.updateUI(); font = WorkbenchStyles.font(12f) }
    }.apply {
        name = id; lineWrap = true; wrapStyleWord = true; font = WorkbenchStyles.font(12f)
        emptyText.text = hint; background = WorkbenchStyles.canvas; foreground = WorkbenchStyles.text
        border = JBUI.Borders.empty(6, 8)
    }
    private fun fullWidth(component: JComponent) = object : JPanel(BorderLayout()) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply {
        isOpaque = false; alignmentX = 0f; add(component)
    }
    private fun actions(vararg buttons: JButton) = object : JPanel(WrapLayout().apply { hgap = JBUI.scale(6) }) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    }.apply { isOpaque = false; alignmentX = 0f; buttons.forEach(::add) }
    private fun gap(panel: JPanel) { panel.add(Box.createVerticalStrut(JBUI.scale(8))) }
    private fun section(id: String, tab: String, heading: String, action: JButton? = null, configure: (JPanel) -> Unit) {
        val page = WorkbenchScrollPanel().apply {
            name = "quallens.settings-section-$id"; isOpaque = false
            layout = BoxLayout(this, BoxLayout.Y_AXIS); border = JBUI.Borders.empty(14, 0, 12, 4)
            if (heading.isNotEmpty()) add(fullWidth(JPanel(BorderLayout(JBUI.scale(8), 0)).apply {
                isOpaque = false
                add(WorkbenchStyles.label(heading, 0, true), BorderLayout.CENTER)
                action?.let { add(WorkbenchStyles.centered(it), BorderLayout.EAST) }
            }))
            if (heading.isNotEmpty()) gap(this)
            configure(this); add(Box.createVerticalGlue())
            components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
        }
        addSectionTab(id, tab, page)
    }
    private fun addSectionTab(id: String, tab: String, page: JComponent) {
        sections[id] = tabs.tabCount
        val scroll = JBScrollPane(page).apply {
            name = "quallens.settings-scroll-$id"; border = JBUI.Borders.empty()
            viewport.isOpaque = false; isOpaque = false
            horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
        }
        sectionScrolls[id] = scroll
        tabs.addTab(tab, scroll)
    }
    private fun contextSection(id: String, tab: String, title: String, enabled: JComponent, preview: JTextArea, editor: JBTextArea) {
        section(id, tab, "") { page ->
            page.add(SettingsSection(title, if (id == "memory")
                text("记录工程背景、约定与长期偏好，供所选模型参考。", "Project background, conventions and preferences for the selected model.")
                else text("为模型建议补充工程约束，不改变确定性质量检查。",
                    "Project constraints for local suggestions. Deterministic quality checks are unchanged."))); gap(page)
            page.add(fullWidth(SettingsCard().apply {
                addRow(SettingsRow(title, "", enabled))
                addRow(settingsFullWidth(JPanel(BorderLayout(0, JBUI.scale(8))).apply {
                    isOpaque = false; border = JBUI.Borders.empty(10, 12)
                    add(preview, BorderLayout.CENTER)
                    add(actions(WorkbenchStyles.button(text("编辑内容", "Edit content"), "quallens.settings-$id-edit") {
                        editContext(id, title, editor)
                    }, WorkbenchStyles.button(text("复核版本", "Review version"), "quallens.settings-$id-review") {
                        toolAction("$id-review")
                    }), BorderLayout.SOUTH)
                }))
            })); gap(page)
            page.add(WorkbenchStyles.note(text("仅保存在当前工程 · 最多 16 KiB · 确认后自动保存",
                "This project only · Up to 16 KiB · Saved on confirmation")))
            page.add(settingsStatus)
            if (id == "memory") {
                page.add(SettingsSection(text("工程上下文", "Project context"),
                    text("只读加载工程约定；按问题匹配经验与已启用候选。下方为配置预览，具体采用情况在每轮对话中查看。",
                        "Read project conventions and match learnings and active candidates to the question. This is a configuration preview; each conversation records actual use."))); gap(page)
                page.add(fullWidth(SettingsCard().apply {
                    addRow(settingsFullWidth(JPanel(BorderLayout()).apply {
                        isOpaque = false; border = JBUI.Borders.empty(12); add(contextSources)
                    }))
                })); gap(page)
                page.add(SettingsSection(text("工程经验", "Project learnings"),
                    text("按报告去重并保留来源；文件变化后保留记录、停止采用。经验仅作参考。",
                        "Deduplicated reports retain their sources. Changed files keep the record but stop its use. Learnings remain reference material."))); gap(page)
                page.add(fullWidth(SettingsCard().apply {
                    addRow(SettingsRow(text("已积累的经验", "Learned locally"), "", WorkbenchStyles.button(text("刷新", "Refresh"),
                        "quallens.settings-learnings-refresh") { onReloadLearnings() }))
                    addRow(settingsFullWidth(JPanel(BorderLayout()).apply {
                        isOpaque = false; border = JBUI.Borders.empty(10, 12)
                        add(learningsSummary, BorderLayout.CENTER)
                    }))
                    addRow(settingsFullWidth(JPanel(BorderLayout()).apply {
                        isOpaque = false; border = JBUI.Borders.empty(10, 12); add(learningSearch)
                    }))
                    addRow(settingsFullWidth(learningCards))
                })); gap(page)
                learningSearch.document.addDocumentListener(object : javax.swing.event.DocumentListener {
                    override fun insertUpdate(e: javax.swing.event.DocumentEvent) = renderLearnings()
                    override fun removeUpdate(e: javax.swing.event.DocumentEvent) = renderLearnings()
                    override fun changedUpdate(e: javax.swing.event.DocumentEvent) = renderLearnings()
                })
                page.add(SettingsSection(text("候选方案", "Candidate guidance"),
                    text("按名称、触发条件与来源文件匹配；提取、回放和启用分别确认。",
                        "Match names, triggers and source files. Extraction, replay and activation are confirmed separately."))); gap(page)
                page.add(fullWidth(SettingsCard().apply {
                    addRow(SettingsRow(text("管理候选与版本", "Manage candidates and versions"), "",
                        WorkbenchStyles.button(text("改进候选", "Candidates"), "quallens.settings-evolution") { toolAction("evolution") }))
                    addRow(settingsFullWidth(JPanel(BorderLayout()).apply {
                        isOpaque = false; border = JBUI.Borders.empty(10, 12); add(candidateMatches)
                    }))
                }))
            }
        }
    }
    private fun rulesSection() {
        globalRulesHost.isOpaque = false; rulesHost.isOpaque = false
        section("rules", text("规则", "Rules"), "") { page ->
            page.add(fullWidth(SettingsCard().apply {
                addRow(SettingsRow(text("规则长度限制", "Rules length"), "", rulesLength))
            })); page.add(rulesLengthHint); gap(page)

            page.add(SettingsSection(text("全局规则", "Global rules"),
                text("普通对话与 Agent 共用；逐条启用或停用，不改变工具权限与扫描结论。",
                    "Shared by conversations and Agents. Toggle each rule; tool permissions and scan results stay unchanged."),
                JPanel(FlowLayout(FlowLayout.RIGHT, JBUI.scale(8), 0)).apply {
                    isOpaque = false
                    add(settingsLink(text("查看内置默认规则", "View built-in rules"), "quallens.settings-rules-default") {
                        onViewDefaultRules?.invoke()
                    })
                    add(settingsLink(text("新增规则", "Add rule"), "quallens.settings-global-rules-create") { editRule(true, null) })
                })); gap(page)
            page.add(fullWidth(SettingsCard().apply {
                add(settingsFullWidth(globalRulesHost))
            })); page.add(globalRulesSummary); gap(page)

            page.add(SettingsSection(text("工程规则", "Project rules"),
                text("仅当前工程；有效规则优先保留，SDK 或来源变化后需复核。",
                    "This project only. Valid project rules keep budget priority; SDK or source changes require review."),
                JPanel(FlowLayout(FlowLayout.RIGHT, JBUI.scale(8), 0)).apply {
                    isOpaque = false
                    add(settingsLink(text("新增规则", "Add rule"), "quallens.settings-rules-create") { editRule(false, null) })
                    add(settingsLink(text("导入规则", "Import rules"), "quallens.settings-rules-import", ::importRules))
                })); gap(page)
            page.add(fullWidth(SettingsCard().apply {
                add(settingsFullWidth(rulesHost))
            })); page.add(rulesSummary); gap(page)
            page.add(WorkbenchStyles.note(text("每条规则最多 16 KiB（UTF-8），每组最多 64 条；保存前会拒绝凭据、联系方式与设备标识。",
                "Each rule is limited to 16 KiB (UTF-8), up to 64 per group; credentials, contact details and device identifiers are rejected.")))
            renderRules()
        }
    }
    private fun renderRules() {
        if (loading) return
        val options = state.snapshot()
        renderRuleGroup(globalRulesHost, options.globalRules, true)
        renderRuleGroup(rulesHost, options.rules, false)
        rulesSummary.revalidate(); rulesSummary.repaint()
    }
    private fun renderRuleGroup(host: JPanel, entries: List<QualLensPreferences.RuleOptions>, global: Boolean) {
        host.removeAll()
        if (entries.isEmpty()) {
            val links = mutableListOf(settingsLink(text("新增规则", "Add rule"),
                if (global) "quallens.settings-global-rules-create" else "quallens.settings-rules-create") { editRule(global, null) })
            if (!global) links += settingsLink(text("导入规则", "Import rules"), "quallens.settings-rules-import", ::importRules)
            host.add(SettingsEmptyState(text("当前暂无规则", "No rules yet"), *links.toTypedArray()))
        } else {
            host.add(JPanel().apply {
                isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
                entries.forEach { entry ->
                    add(fullWidth(ruleCard(entry, global))); add(Box.createVerticalStrut(JBUI.scale(8)))
                }
            }, BorderLayout.CENTER)
        }
        host.revalidate(); host.repaint()
    }
    private fun ruleCard(entry: QualLensPreferences.RuleOptions, global: Boolean) = WorkbenchSurface(8).apply {
        name = "quallens.settings-rule-${entry.id}"
        layout = BoxLayout(this, BoxLayout.Y_AXIS)
        add(SettingsHeader(entry.title, JPanel(FlowLayout(FlowLayout.RIGHT, JBUI.scale(6), 0)).apply {
            isOpaque = false
            if (entry.builtin) add(WorkbenchStyles.tag(text("内置", "Built-in")))
            add(WorkbenchSwitch(text("启用", "Enabled"), "quallens.settings-rule-toggle-${entry.id}").apply {
                isSelected = entry.enabled
                addItemListener {
                    if (!loading && it.stateChange != java.awt.event.ItemEvent.ITEM_STATE_CHANGED) return@addItemListener
                    if (!loading) change { setRuleEnabled(global, entry.id, isSelected) }
                }
            })
        }))
        gap(this)
        add(WorkbenchStyles.note(entry.text.take(280) + if (entry.text.length > 280) "…" else ""))
        gap(this)
        val buttons = mutableListOf(
            WorkbenchStyles.button(text("编辑", "Edit"), "quallens.settings-rule-edit-${entry.id}") { editRule(global, entry) })
        if (!entry.builtin) buttons += WorkbenchStyles.button(text("删除", "Delete"),
            "quallens.settings-rule-remove-${entry.id}") {
            change { val list = if (global) globalRules else rules; list.removeIf { it.id == entry.id } }
        }.apply { foreground = WorkbenchStyles.danger }
        add(actions(*buttons.toTypedArray()))
        components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
    }
    private fun QualLensPreferences.Options.setRuleEnabled(global: Boolean, id: String, enabled: Boolean) {
        val list = if (global) globalRules else rules
        val index = list.indexOfFirst { it.id == id }
        if (index >= 0) list[index] = list[index].copy(enabled = enabled)
    }
    private fun editRule(global: Boolean, entry: QualLensPreferences.RuleOptions?) {
        if (dialogOpen) return
        ruleTitle.text = entry?.title ?: text("新规则", "New rule")
        val body = object : JBTextArea(8, 0) {
            override fun updateUI() { super.updateUI(); font = WorkbenchStyles.font(12f) }
        }.apply {
            name = "quallens.settings-rule-text"; text = entry?.text ?: ""
            lineWrap = true; wrapStyleWord = true; font = WorkbenchStyles.font(12f)
            background = WorkbenchStyles.canvas; foreground = WorkbenchStyles.text
            border = JBUI.Borders.empty(6, 8)
        }
        val form = dialogForm()
        field(form, text("规则标题", "Rule title"), ruleTitle)
        form.add(WorkbenchStyles.label(text("规则正文", "Rule content"), -1)); gap(form)
        form.add(JBScrollPane(body).apply {
            preferredSize = JBUI.size(420, 200)
            horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
        })
        gap(form); form.add(WorkbenchStyles.note(text("最多 16 KiB（UTF-8），取消不会修改内容。",
            "Up to 16 KiB (UTF-8). Cancel leaves the content unchanged.")))
        showEditor("rule", if (entry == null) text("新增规则", "Add rule") else text("编辑规则", "Edit rule"), form, ruleTitle) {
            state.snapshot().apply {
                val list = if (global) globalRules else rules
                val next = QualLensPreferences.RuleOptions(entry?.id ?: java.util.UUID.randomUUID().toString(),
                    ruleTitle.text.trim(), body.text, entry?.enabled ?: true, entry?.builtin ?: false)
                val index = list.indexOfFirst { it.id == next.id }
                if (index >= 0) list[index] = next else list.add(next)
            }
        }
    }
    private fun refreshRulesHint() {
        rulesLengthHint.text = if (rulesLength.selectedIndex == 1)
            text("仅填充必要规则，减少 Token 消耗；复杂工程可能缺少部分约束。", "Only essential rules are injected to reduce tokens; complex projects may miss some constraints.")
        else text("生成代码时自动填充更多规则内容，帮助 AI 获得更好的回答效果（可能消耗更多 Token）。",
            "Injects more rule content for better results (may consume more tokens).")
        rulesLengthHint.revalidate(); rulesLengthHint.repaint()
    }
    fun scrollToTop() {
        val section = currentSection
        SwingUtilities.invokeLater { sectionScrolls[section]?.verticalScrollBar?.value = 0 }
    }
    /** 从首页诊断入口直达工具页签。 */
    fun showSection(section: String) {
        sections[section]?.let { tabs.selectedIndex = it; scrollToTop() }
    }
    private fun selectedModel() = modelChoice.selectedItem as? QualLensPreferences.ModelOptions

    private fun change(update: QualLensPreferences.Options.() -> Unit) {
        val previous = state.snapshot()
        runCatching { persist(state.snapshot().apply(update), previous) }.onFailure { showFailure(it) }
    }
    private var saving = false
    private var busyCount = 0
    private fun showFailure(failure: Throwable) {
        error.text = validationMessage(failure); error.isVisible = true; revalidate()
    }
    private fun persist(candidate: QualLensPreferences.Options,
                        rollback: QualLensPreferences.Options? = null): java.util.concurrent.CompletableFuture<QualLensPreferences.Options> {
        check(!saving) { "CONFIG_BUSY" }
        state.commit(candidate)
        saving = true
        busy(text("正在保存设置…", "Saving settings…"))
        val completion = java.util.concurrent.CompletableFuture<QualLensPreferences.Options>()
        try {
            save(state.snapshot()).whenComplete { saved, failure ->
                SwingUtilities.invokeLater {
                    saving = false; idle()
                    if (failure == null) { state.load(saved); error.text = ""; completion.complete(saved) }
                    else {
                        // 即时开关保存失败时回滚显示值；表单草稿仍保留给用户重试。
                        rollback?.let { state.load(it) }
                        showFailure(failure); completion.completeExceptionally(failure)
                    }
                    refresh()
                }
            }
        } catch (failure: Throwable) {
            saving = false; idle(); showFailure(failure); completion.completeExceptionally(failure)
        }
        return completion
    }
    fun saveDraft() { runCatching { persist(state.snapshot()) }.onFailure { showFailure(it) } }
    private fun restoreEditors() {
        val options = state.snapshot()
        val selected = options.models.firstOrNull { it.id == selectedModel()?.id }
        node.text = options.nodePath; cli.text = options.cliPath
        modelName.text = selected?.name ?: ""
        endpoint.text = selected?.endpoint ?: ""; model.text = selected?.model ?: ""
        activeModel.isSelected = selected != null && selected.id == options.activeModelId
        memory.text = options.memory
    }
    private fun refresh() {
        val selectedId = selectedModel()?.id
        val options = state.snapshot()
        loading = true
        try {
            modelChoice.removeAllItems(); options.models.forEach(modelChoice::addItem)
            modelChoice.selectedItem = options.models.firstOrNull { it.id == selectedId }
                ?: options.activeModel() ?: options.models.firstOrNull()
            auto.isSelected = options.automatic; memoryEnabled.isSelected = options.memoryEnabled
            generalAuto.isSelected = options.automatic
            generalNotify.isSelected = generalUi.notifyOnDone; generalAi.isSelected = generalUi.aiAssist
            selectSegment(generalScope, generalUi.defaultScope)
            selectSegment(generalRetention, generalUi.reportRetentionDays.toString())
            val active = options.activeModel()
            generalModel.text = if (active == null) text("未配置模型；本地检查仍可使用。", "No model configured; local checks still work.")
                else text("当前使用 ${active.name.ifBlank { active.model }}", "Using ${active.name.ifBlank { active.model }}")
            buildMode.selectedItem = options.buildMode; debugKitRequest.selectedItem = options.debugKitRequest
            rulesLength.selectedIndex = if (options.rulesLength == "compact") 1 else 0
            restoreEditors()
        } finally { loading = false }
        refreshRulesHint()
        refreshSummary()
        renderRules()
    }
    private fun refreshSummary() {
        val options = state.snapshot()
        val active = options.activeModel()?.name ?: text("不使用模型", "Disabled")
        summary.text = if (options.models.isEmpty()) text("暂无模型。扫描和组件/方法文档仍可使用。",
            "No models. Scans and component/method docs remain available.")
        else text("${options.models.size}/16 个模型 · 当前：$active", "${options.models.size}/16 models · Active: $active")
        renderModels(options)
        nodePathRow.update(options.nodePath)
        cliPathRow.update(options.cliPath)
        fun contextSummary(value: String) = if (value.isEmpty()) text("尚未填写内容", "No content yet")
            else value.take(600) + (if (value.length > 600) "…" else "") + "\n\n" +
                text("${value.toByteArray(Charsets.UTF_8).size} / 16384 字节", "${value.toByteArray(Charsets.UTF_8).size} / 16384 bytes")
        memorySummary.text = contextSummary(options.memory) + contextStatus(options, "memory")
        renderContextSources(options.contextStatus)
        val ruleBytes = options.rules.sumOf { it.text.toByteArray(Charsets.UTF_8).size }
        rulesSummary.text = text("${options.rules.size} 条规则 · ${options.rules.count { it.enabled && it.text.isNotEmpty() }} 条启用 · $ruleBytes / 65536 字节",
            "${options.rules.size} rules · ${options.rules.count { it.enabled && it.text.isNotEmpty() }} enabled · $ruleBytes / 65536 bytes") +
            contextStatus(options, "rules")
        val globalBytes = options.globalRules.sumOf { it.text.toByteArray(Charsets.UTF_8).size }
        globalRulesSummary.text = text("${options.globalRules.size} 条规则 · ${options.globalRules.count { it.enabled && it.text.isNotEmpty() }} 条启用 · $globalBytes / 65536 字节",
            "${options.globalRules.size} rules · ${options.globalRules.count { it.enabled && it.text.isNotEmpty() }} enabled · $globalBytes / 65536 bytes")
        addModelButton.isEnabled = options.models.size < 16
        disableModelButton.isVisible = options.activeModelId.isNotEmpty()
        error.isVisible = error.text.isNotEmpty()
        revalidate(); repaint()
    }
    private fun contextStatus(options: QualLensPreferences.Options, kind: String): String {
        val view = options.contextStatus?.getAsJsonObject("contexts")?.getAsJsonObject(kind) ?: return ""
        val label = when (view.get("status")?.asString) {
            "active" -> text("有效 · 下一次请求使用", "Valid · Used on next request")
            "disabled" -> text("已关闭 · 保留原文", "Disabled · Text retained")
            "needs-review" -> text("需要复核 · 暂不注入", "Needs review · Not injected")
            else -> text("未填写", "Empty")
        }
        val metadata = view.get("metadata")?.takeUnless { it.isJsonNull }?.asJsonObject
        val details = metadata?.let { m ->
            "\n" + text("版本：", "Version: ") + m.get("version").asInt +
                "\n" + text("来源：", "Origin: ") + m.get("origin").asString +
                "\n" + text("工程身份：", "Project identity: ") + m.get("scope").asString +
                "\n" + text("更新：", "Updated: ") + m.get("updatedAt").asString +
                "\n" + text("来源任务：", "Source runs: ") + m.get("sourceRunIds").toString() +
                "\n" + text("适用版本：", "Applicability: ") + m.get("validFor").toString() +
                "\n" + text("来源文件：", "Source files: ") + m.get("sourceHashes").toString()
        } ?: ""
        val reasons = view.getAsJsonArray("reasons")?.joinToString(" / ") { it.asString } ?: ""
        return "\n\n$label" + (if (reasons.isNotEmpty()) "\n$reasons" else "") + details
    }
    private fun renderModels(options: QualLensPreferences.Options) {
        modelCards.removeAll()
        if (options.models.isEmpty()) {
            modelCards.add(WorkbenchStyles.note(text("还没有模型\n可新增本地或远端模型，之后在输入区切换。",
                "No models yet\nAdd a local or remote model, then switch in the composer.")))
        }
        options.models.forEach { item ->
            val active = item.id == options.activeModelId
            modelCards.add(fullWidth(WorkbenchSurface(8).apply {
                name = "quallens.settings-model-card-${item.id}"
                layout = BoxLayout(this, BoxLayout.Y_AXIS)
                add(QualityText(item.name, 12.5f, true).apply { foreground = WorkbenchStyles.text })
                gap(this)
                add(JPanel(WrapLayout().apply { hgap = JBUI.scale(6); vgap = JBUI.scale(6) }).apply {
                    isOpaque = false; alignmentX = 0f
                    add(WorkbenchStyles.tag(when (QualLensPreferences.providerType(item.endpoint, item.type)) {
                        "deepseek" -> text("DeepSeek 官方", "DeepSeek official")
                        "openai" -> "OpenAI"
                        "anthropic" -> "Anthropic"
                        else -> text("OpenAI 兼容 · 本地", "OpenAI-compatible · local")
                    }))
                    if (item.tools == true) add(WorkbenchStyles.tag(text("原生工具", "Native tools")))
                    if (item.reasoning.isNotBlank())
                        add(WorkbenchStyles.tag(text("推理 ${item.reasoning}", "Reasoning ${item.reasoning}")))
                    if (item.tools != null || item.reasoningCapability != null || item.contextTokens != null)
                        add(WorkbenchStyles.tag(text("能力覆盖", "Capability override")))
                    if (active) add(WorkbenchStyles.tag(text("当前模型", "Active")))
                })
                gap(this)
                val address = runCatching {
                    QualLensPreferences.validate("", item.endpoint, item.model, item.type, item.reasoning,
                        item.tools, item.reasoningCapability, item.contextTokens); item.endpoint
                }.getOrElse { text("地址或能力无效，请编辑", "Invalid endpoint or capabilities. Please edit.") }
                add(WorkbenchStyles.note("${item.model}\n$address"))
                gap(this)
                add(actions(
                    WorkbenchStyles.button(if (active) text("使用中", "In use") else text("使用模型", "Use model"),
                        "quallens.settings-model-use-${item.id}") { change { activeModelId = item.id } }.apply { isEnabled = !active },
                    WorkbenchStyles.button(text("编辑", "Edit"), "quallens.settings-model-edit-${item.id}") { editModel(item.id) },
                    WorkbenchStyles.button(text("删除", "Delete"), "quallens.settings-model-remove-${item.id}") {
                        change { models.removeIf { it.id == item.id }; if (activeModelId == item.id) activeModelId = "" }
                    }.apply { foreground = WorkbenchStyles.danger }
                ))
                components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
            }))
            modelCards.add(Box.createVerticalStrut(JBUI.scale(10)))
        }
    }
    fun status(value: String) { settingsStatus.text = value; settingsStatus.isVisible = value.isNotEmpty() }
    fun busy(message: String) { busyCount++; progress.start(message) }
    fun idle() { busyCount = (busyCount - 1).coerceAtLeast(0); if (busyCount == 0) progress.stop() }
    private fun updateToolsSummary() {
        toolsSummary.text = tools.text.lineSequence().firstOrNull { it.isNotBlank() } ?: text("尚未识别工具", "No tools detected")
        toolsSummary.revalidate(); toolsSummary.repaint()
    }
    private fun showToolDetails() {
        JOptionPane.showMessageDialog(this,
            JBScrollPane(JBTextArea(tools.text, 20, 60).apply {
                isEditable = false; lineWrap = true; wrapStyleWord = true
                caretPosition = 0
                accessibleContext.accessibleName = text("工具识别详情", "Detected tool details")
            }), text("工具识别详情", "Detected tool details"), JOptionPane.PLAIN_MESSAGE)
    }
    fun showDefaultRules(result: JsonObject) {
        val name = result.get("name")?.asString ?: "harmonyos-default.md"
        val content = result.get("text")?.asString.orEmpty()
        JOptionPane.showMessageDialog(this,
            JBScrollPane(JBTextArea(content, 20, 60).apply {
                isEditable = false; lineWrap = true; wrapStyleWord = true
                accessibleContext.accessibleName = text("默认规则正文", "Default rules content")
            }), name, JOptionPane.PLAIN_MESSAGE)
    }

    private fun field(form: JPanel, label: String, editor: JTextField) {
        form.add(WorkbenchStyles.label(label, -1).apply { foreground = WorkbenchStyles.muted })
        form.add(Box.createVerticalStrut(JBUI.scale(4)))
        form.add(fullWidth(JPanel(BorderLayout()).apply { isOpaque = false; add(editor) }))
        editor.accessibleContext.accessibleName = label
        gap(form)
    }
    private fun choice(form: JPanel, label: String, editor: JComboBox<*>) {
        form.add(WorkbenchStyles.label(label, -1).apply { foreground = WorkbenchStyles.muted })
        form.add(Box.createVerticalStrut(JBUI.scale(4)))
        form.add(fullWidth(JPanel(BorderLayout()).apply { isOpaque = false; add(editor) }))
        editor.accessibleContext.accessibleName = label
        gap(form)
    }
    private fun toolsOf(choice: JComboBox<*>): Boolean? = when (choice.selectedIndex) { 1 -> true; 2 -> false; else -> null }
    private fun reasoningOf(choice: JComboBox<*>): String = when (choice.selectedIndex) {
        1 -> "off"; 2 -> "low"; 3 -> "medium"; 4 -> "high"; 5 -> "max"; else -> ""
    }
    /** 连接测试只携带表单当前值，不读取或写入已保存配置。 */
    private fun dialogForm() = WorkbenchScrollPanel().apply {
        isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS); border = JBUI.Borders.empty(4)
    }
    private fun editModel(id: String?, preset: ModelPreset? = null, focusUrl: Boolean = false) {
        if (dialogOpen) return
        if (id == null && state.snapshot().models.size >= 16) {
            error.text = text("最多配置 16 个模型", "Up to 16 models"); return
        }
        val options = state.snapshot()
        val item = options.models.firstOrNull { it.id == id }
        val initialPreset = preset ?: if (id == null && !focusUrl) modelPresets.first() else null
        modelName.text = item?.name ?: initialPreset?.name?.takeIf { it.isNotEmpty() }
            ?: text("模型 ${options.models.size + 1}", "Model ${options.models.size + 1}")
        endpoint.text = item?.endpoint ?: initialPreset?.endpoint.orEmpty()
        model.text = item?.model ?: initialPreset?.model.orEmpty()
        activeModel.isSelected = item?.id == options.activeModelId || options.models.isEmpty()
        val form = dialogForm()
        val protocol = JComboBox(arrayOf("local", "deepseek", "openai", "anthropic")).apply {
            name = "quallens.settings-model-protocol"; font = WorkbenchStyles.font(12f)
            selectedItem = QualLensPreferences.providerType(endpoint.text, item?.type ?: initialPreset?.protocol.orEmpty())
        }
        val authSource = JComboBox(arrayOf(text("默认来源", "Default source"), text("环境变量", "Environment variable"),
            text("macOS 钥匙串", "macOS Keychain"))).apply {
            name = "quallens.settings-model-credential-source"; font = WorkbenchStyles.font(12f)
            selectedIndex = when (item?.credentialSource) { "env" -> 1; "keychain" -> 2; else -> 0 }
        }
        val credentialName = input("quallens.settings-model-credential-name").apply { text = item?.credentialName.orEmpty() }
        val output = input("quallens.settings-model-output").apply { text = item?.maxOutputTokens?.toString().orEmpty() }
        val catalogProviders = modelPresets.dropLast(1)
        val providerChoice = JComboBox(catalogProviders.toTypedArray()).apply {
            name = "quallens.settings-model-provider"; font = WorkbenchStyles.font(12f)
            maximumRowCount = 4
            selectedIndex = catalogProviders.indexOfFirst { it.endpoint == endpoint.text }.coerceAtLeast(0)
        }
        val description = WorkbenchStyles.note("")
        val auth = WorkbenchStyles.note("").apply { name = "quallens.settings-model-auth" }
        val providerRow = dialogForm().apply { choice(this, text("提供商", "Provider"), providerChoice) }
        var custom = focusUrl || endpoint.text.isEmpty() || catalogProviders.none { it.endpoint == endpoint.text }
        var initializingMode = true
        fun describeProvider() {
            providerRow.isVisible = !custom
            description.text = if (custom) text("选择接口协议，填写 API 基础地址与模型目录。",
                "Choose an API protocol, base address and model catalog.")
            else text("从内置目录选择提供商，模型仍在统一目录中管理。",
                "Select a built-in provider and manage its models in the shared catalog.")
            auth.text = if (protocol.selectedItem == "deepseek")
                text("API 密钥 · 环境认证\n使用 DEEPSEEK_API_KEY 或 macOS 钥匙串 io.quallens.deepseek / default。\n测试连接时才校验认证；密钥不保存在工程中。",
                    "API key · Environment authentication\nUse DEEPSEEK_API_KEY or macOS Keychain io.quallens.deepseek / default.\nAuthentication is checked only on connection tests. Keys are not stored in the project.")
            else if (protocol.selectedItem == "local") text("本机接口 · 默认无需认证；需要认证时选择凭据来源。",
                "Local API · No authentication by default; select a credential source when required.")
            else text("远端接口 · 默认读取 ${if (protocol.selectedItem == "anthropic") "ANTHROPIC_API_KEY" else "OPENAI_API_KEY"}。\n只填写凭据引用名称，不填写 Key。",
                "Remote API · Defaults to ${if (protocol.selectedItem == "anthropic") "ANTHROPIC_API_KEY" else "OPENAI_API_KEY"}.\nEnter a credential reference name, never a key.")
            credentialName.isEnabled = authSource.selectedIndex != 0
            form.revalidate(); form.repaint()
        }
        val modes = SettingsSegmented(listOf(text("第三方模型提供商", "Model providers"), text("自定义模型 API", "Custom model API")),
            listOf("quallens.settings-model-provider-mode", "quallens.settings-model-custom-mode")) { index ->
            custom = index == 1
            if (!custom && !initializingMode) {
                val next = providerChoice.selectedItem as ModelPreset
                endpoint.text = next.endpoint; model.text = next.model; modelName.text = next.name
                protocol.selectedItem = QualLensPreferences.providerType(next.endpoint, next.protocol)
            }
            describeProvider()
        }
        // 分段选项超过视口时可水平滚动；提供商改为键盘可选的下拉目录。
        form.add(fullWidth(JBScrollPane(modes).apply {
            name = "quallens.settings-model-tabs-scroll"; border = JBUI.Borders.empty()
            isOpaque = false; viewport.isOpaque = false
            verticalScrollBarPolicy = ScrollPaneConstants.VERTICAL_SCROLLBAR_NEVER
            horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_AS_NEEDED
            preferredSize = JBUI.size(0, 44); minimumSize = JBUI.size(0, 44)
        })); gap(form)
        form.add(description); gap(form)
        form.add(fullWidth(providerRow)); form.add(auth); gap(form)
        providerChoice.addActionListener {
            val next = providerChoice.selectedItem as ModelPreset
            endpoint.text = next.endpoint
            if (next.name.isNotEmpty()) modelName.text = next.name
            model.text = next.model
            protocol.selectedItem = QualLensPreferences.providerType(next.endpoint, next.protocol)
            describeProvider()
        }
        modes.select(if (custom) 1 else 0)
        initializingMode = false
        choice(form, text("接口协议", "API protocol"), protocol)
        field(form, text("API 地址", "API address"), endpoint)
        choice(form, text("认证来源", "Credential source"), authSource)
        field(form, text("凭据引用名称", "Credential reference"), credentialName)
        protocol.addActionListener { describeProvider() }
        authSource.addActionListener { if (authSource.selectedIndex == 0) credentialName.text = ""; describeProvider() }
        describeProvider()
        form.add(WorkbenchStyles.note(text("地址为 API 基础地址（如 /v1），请求路径由协议补齐。钥匙串账号为 default。",
            "Enter an API base URL (such as /v1). The protocol adds the request path. Keychain account: default."))); gap(form)
        form.add(SettingsSection(text("模型目录", "Model catalog"),
            text("填写模型 ID 与显示名称；保存后可在输入区切换。", "Enter a model ID and display name; switch models in the composer after saving.")))
        val modelEntry = dialogForm().apply {
            field(this, text("模型 ID", "Model ID"), model)
            field(this, text("显示名称", "Display name"), modelName)
        }
        val toolsChoice = JComboBox(arrayOf(text("默认", "Default"), text("启用", "Enabled"), text("禁用", "Disabled"))).apply {
            name = "quallens.settings-model-tools"; font = WorkbenchStyles.font(12f)
            selectedIndex = when (item?.tools) { true -> 1; false -> 2; else -> 0 }
        }
        val reasoningChoice = JComboBox(arrayOf(text("默认", "Default"), text("关闭", "Off"), "low", "medium", "high", "max")).apply {
            name = "quallens.settings-model-reasoning"; font = WorkbenchStyles.font(12f)
            selectedIndex = when (item?.reasoning) {
                "off" -> 1; "low" -> 2; "medium" -> 3; "high" -> 4; "max" -> 5; else -> 0
            }
        }
        val advanced = dialogForm()
        choice(advanced, text("原生工具调用", "Native tool calling"), toolsChoice)
        choice(advanced, text("推理档位", "Reasoning level"), reasoningChoice)
        contextTokens.text = item?.contextTokens?.toString().orEmpty()
        field(advanced, text("上下文窗口（可选）", "Context window (optional)"), contextTokens)
        field(advanced, text("最大输出 token 数（可选）", "Maximum output tokens (optional)"), output)
        advanced.add(WorkbenchStyles.note(text("留空使用 4096。实际可用上限取决于所选服务与模型。",
            "Defaults to 4096. The usable limit depends on the selected service and model.")))
        advanced.add(fullWidth(JPanel(WrapLayout()).apply {
            isOpaque = false
            add(check(text("文本", "Text"), "quallens.settings-model-input-text").apply { isSelected = true; isEnabled = false })
            add(check(text("图片（暂不支持）", "Images (unavailable)"), "quallens.settings-model-input-image").apply { isSelected = false; isEnabled = false })
        }))
        var expanded = true
        val expand = WorkbenchStyles.quiet(WorkbenchStyles.button(text("自定义设置", "Custom settings"),
            "quallens.settings-model-expand") { expanded = !expanded; advanced.isVisible = expanded; form.revalidate() })
        modelEntry.add(expand); modelEntry.add(fullWidth(advanced))
        form.add(fullWidth(WorkbenchSurface(12).apply {
            layout = BorderLayout(); background = WorkbenchStyles.card; border = JBUI.Borders.empty(12)
            add(modelEntry)
        })); gap(form)
        val explicit = item?.tools != null || item?.reasoningCapability != null || item?.contextTokens != null
        form.add(WorkbenchStyles.note(text(
            "能力来源：${if (explicit) "显式覆盖" else "适配器默认"}",
            "Capability source: ${if (explicit) "explicit override" else "adapter default"}")))
        val probeStatus = WorkbenchStyles.note("").apply { name = "quallens.settings-model-probe-status" }
        fun dialogModel(): QualLensPreferences.ModelOptions {
            val rawContext = contextTokens.text.trim()
            val rawOutput = output.text.trim()
            require(rawContext.isEmpty() || rawContext.toIntOrNull() != null) {
                text("上下文上限必须是整数", "Context tokens must be an integer")
            }
            require(rawOutput.isEmpty() || rawOutput.toIntOrNull() != null) {
                text("最大输出 token 数必须是整数", "Output tokens must be an integer")
            }
            return QualLensPreferences.ModelOptions(id ?: UUID.randomUUID().toString(), modelName.text.trim(),
                endpoint.text.trim(), model.text.trim(), protocol.selectedItem as String, reasoningOf(reasoningChoice),
                toolsOf(toolsChoice), item?.reasoningCapability, rawContext.toIntOrNull(), rawOutput.toIntOrNull(),
                when (authSource.selectedIndex) { 1 -> "env"; 2 -> "keychain"; else -> "" },
                if (authSource.selectedIndex == 0) "" else credentialName.text.trim()).also { next ->
                QualLensPreferences.validate("", next.endpoint, next.model, next.type, next.reasoning, next.tools,
                    next.reasoningCapability, next.contextTokens, next.maxOutputTokens, next.credentialSource, next.credentialName)
            }
        }
        var probeRevision = 0L
        form.add(actions(WorkbenchStyles.button(text("测试连接", "Test connection"), "quallens.settings-model-probe") {
            val selected = runCatching { dialogModel() }
            val revision = ++probeRevision
            if (selected.isFailure) { probeStatus.text = selected.exceptionOrNull()?.message } else {
                probeStatus.text = text("正在测试连接…", "Testing connection…")
                probe(AgentConfigCodec.provider(selected.getOrThrow())).whenComplete { result, failure ->
                    SwingUtilities.invokeLater {
                        if (revision != probeRevision || !dialogOpen) return@invokeLater
                        probeStatus.text = if (failure != null)
                            text("连接测试失败：${failure.message ?: "未知错误"}", "Connection test failed: ${failure.message ?: "unknown"}")
                        else if (result.get("ok")?.asBoolean != true)
                            text("连接测试失败：${result.get("error")?.asString ?: "MODEL_TRANSPORT"}",
                                "Connection test failed: ${result.get("error")?.asString ?: "MODEL_TRANSPORT"}")
                        else text("连接成功 · ${result.get("latencyMs")?.asLong ?: 0}ms · 工具=${if (result.get("tools")?.asBoolean == true) "是" else "否"}",
                            "Connected · ${result.get("latencyMs")?.asLong ?: 0}ms · tools=${if (result.get("tools")?.asBoolean == true) "yes" else "no"}")
                    }
                }
            }
        }))
        form.add(probeStatus)
        form.add(activeModel); gap(form)
        form.add(WorkbenchStyles.note(text("选用远端模型后，脱敏上下文会发送至所选 HTTPS 服务。认证引用与能力参数随模型保存；密钥不保存在工程中。\nAnthropic 当前支持文本和工具调用，不支持签名推理续接。",
            "Selecting a remote model sends redacted context to the chosen HTTPS service. Credential references and capabilities are saved with the model; keys are not stored in the project.\nAnthropic supports text and tool calls; signed thinking replay is unavailable.")))
        showEditor("model", when {
            id != null -> text("编辑模型", "Edit model")
            focusUrl -> text("按 URL 添加模型", "Add model by URL")
            else -> text("添加模型", "Add model")
        }, form, if (focusUrl) endpoint else if (id == null && !custom) providerChoice else modelName) {
            state.proposeModel(dialogModel(), activeModel.isSelected)
        }
        probeRevision++
        val edited = state.snapshot().models.firstOrNull { next ->
            if (id == null) options.models.none { it.id == next.id } else next.id == id
        }
        edited?.let { modelChoice.selectedItem = it }
    }
    private fun editPath(kind: String) {
        if (dialogOpen) return
        val isNode = kind == "node"
        val editor = if (isNode) node else cli
        editor.text = if (isNode) state.snapshot().nodePath else state.snapshot().cliPath
        val form = dialogForm()
        field(form, if (isNode) text("Node 绝对路径", "Absolute Node path") else text("DevEco CLI 绝对路径", "Absolute DevEco CLI path"), editor)
        form.add(WorkbenchStyles.note(if (isNode) text("留空自动发现 Node 22+。", "Leave empty to discover Node 22+.")
        else text("留空使用宿主安装的 DevEco CLI。", "Leave empty to use the host DevEco CLI.")))
        showEditor(if (isNode) "node" else "cli", if (isNode) text("Node 路径", "Node path") else text("DevEco CLI 路径", "DevEco CLI path"), form, editor) {
            if (isNode) state.snapshot().copy(nodePath = editor.text) else state.snapshot().copy(cliPath = editor.text)
        }
    }
    private fun importRules() {
        if (dialogOpen) return
        val chooser = JFileChooser().apply {
            dialogTitle = text("导入规则文件（Markdown / 文本，≤16 KiB）", "Import a rules file (Markdown / text, ≤16 KiB)")
            fileFilter = FileNameExtensionFilter(text("规则文本（.md / .txt）", "Rules text (.md / .txt)"), "md", "txt")
        }
        if (chooser.showOpenDialog(this) != JFileChooser.APPROVE_OPTION) return
        runCatching {
            val bytes = Files.readAllBytes(chooser.selectedFile.toPath())
            require(bytes.size <= 16384) { text("规则文件超过 16 KiB", "Rules file exceeds 16 KiB") }
            val decoded = Charsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT)
                .decode(java.nio.ByteBuffer.wrap(bytes)).toString()
            require(!decoded.contains('\u0000')) { text("规则文件包含无效字符", "Rules file contains an invalid character") }
            decoded
        }.onSuccess { content ->
            val title = chooser.selectedFile.nameWithoutExtension.trim().take(100)
                .ifBlank { text("导入规则", "Imported rule") }
            change {
                rules.add(QualLensPreferences.RuleOptions(java.util.UUID.randomUUID().toString(), title, content, true))
            }
            status(text("已导入规则文件", "Rules file imported"))
        }.onFailure { showFailure(it) }
    }
    private fun choosePath(kind: String) {
        val chooser = JFileChooser().apply {
            dialogTitle = if (kind == "node") text("选择 Node 可执行文件", "Select the Node executable")
            else text("选择 DevEco CLI 可执行文件", "Select the DevEco CLI executable")
            fileSelectionMode = JFileChooser.FILES_ONLY
        }
        if (chooser.showOpenDialog(this) != JFileChooser.APPROVE_OPTION) return
        val path = chooser.selectedFile.absolutePath
        change { if (kind == "node") nodePath = path else cliPath = path }
    }
    private fun editContext(id: String, title: String, editor: JBTextArea) {
        if (dialogOpen) return
        val options = state.snapshot()
        editor.text = options.memory
        editor.accessibleContext.accessibleName = title
        val form = dialogForm()
        form.add(JBScrollPane(editor).apply {
            preferredSize = JBUI.size(420, 220)
            horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
        })
        gap(form); form.add(WorkbenchStyles.note(text("最多 16 KiB（UTF-8），取消不会修改内容。",
            "Up to 16 KiB (UTF-8). Cancel leaves the content unchanged.")))
        showEditor(id, title, form, editor) { state.snapshot().copy(memory = editor.text) }
    }
    private fun showEditor(id: String, title: String, form: JPanel, focus: JComponent, candidate: () -> QualLensPreferences.Options) {
        if (dialogOpen) return
        dialogOpen = true
        try {
            val dialog = object : DialogWrapper(this@PreferencesPanel, true) {
                init {
                    this.title = title
                    setOKButtonText(text("保存", "Save")); setCancelButtonText(text("取消", "Cancel"))
                    form.name = "quallens.settings-$id-dialog"; init()
                    rootPane.name = "quallens.settings-dialog"
                    getButton(okAction)?.name = "quallens.settings-dialog-confirm"
                    getButton(cancelAction)?.name = "quallens.settings-dialog-cancel"
                }
                override fun createCenterPanel(): JComponent {
                    form.components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
                    if (id != "model") return form.apply {
                        if (id != "memory") preferredSize = Dimension(JBUI.scale(420), preferredSize.height)
                    }
                    form.border = JBUI.Borders.empty(18)
                    val surface = object : WorkbenchSurface(16, false), Scrollable {
                        override fun getPreferredScrollableViewportSize() = preferredSize
                        override fun getScrollableTracksViewportWidth() = true
                        override fun getScrollableTracksViewportHeight() = false
                        override fun getScrollableUnitIncrement(r: Rectangle, orientation: Int, direction: Int) = JBUI.scale(20)
                        override fun getScrollableBlockIncrement(r: Rectangle, orientation: Int, direction: Int) = maxOf(JBUI.scale(20), r.height - JBUI.scale(20))
                    }.apply {
                        layout = BorderLayout(); background = WorkbenchStyles.card; border = JBUI.Borders.empty()
                        add(form)
                    }
                    return JBScrollPane(surface).apply {
                        name = "quallens.settings-model-scroll"; border = JBUI.Borders.empty()
                        viewport.isOpaque = false; isOpaque = false
                        horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
                        verticalScrollBar.unitIncrement = JBUI.scale(20)
                        preferredSize = JBUI.size(540, 580)
                        minimumSize = JBUI.size(320, 240)
                    }
                }
                override fun getPreferredFocusedComponent(): JComponent = focus
                override fun doOKAction() {
                    if (saving) return
                    val request = runCatching { persist(candidate()) }
                    if (request.isFailure) { setErrorText(validationMessage(request.exceptionOrNull()!!)); return }
                    isOKActionEnabled = false; cancelAction.isEnabled = false
                    request.getOrThrow().whenComplete { _, failure ->
                        if (failure == null) close(OK_EXIT_CODE)
                        else {
                            isOKActionEnabled = true; cancelAction.isEnabled = true
                            setErrorText(validationMessage(failure))
                        }
                    }
                }
                override fun doCancelAction() { if (!saving) super.doCancelAction() }
            }
            if (dialog.showAndGet()) error.text = ""
        } finally {
            dialogOpen = false; refresh()
        }
    }
    private fun validationMessage(failure: Throwable): String {
        val message = failure.cause?.message ?: failure.message ?: ""
        if ("CONFIG_CONFLICT" in message) return text("配置已被另一窗口更新；草稿已保留，请重新载入并比较。",
            "Settings changed in another window. Your draft is retained; reload and compare.")
        if ("CONFIG_BUSY" in message) return text("配置正在保存，请稍后重试。", "Settings are being saved. Try again shortly.")
        if ("CONFIG_NOT_READY" in message) return text("共享配置尚未加载，请检查 Core 连接。", "Shared settings are not loaded. Check Core.")
        if ("CONFIG_PRIVATE" in message || "CONTEXT_PRIVATE" in message) return text("规则包含凭据、联系方式或设备标识，请移除后保存。",
            "Rules contain credentials, contact details or device identifiers. Remove them before saving.")
        if ("CONFIG_RULES" in message) return text("规则长度设置无效，请重新选择。", "Invalid rules length setting.")
        if ("CONFIG_" in message) return text("配置未保存，草稿已保留。请检查配置文件或 Core 连接。",
            "Settings were not saved. Your draft is retained. Check the config file or Core connection.")
        return when (message) {
        "Node 请填写绝对路径或留空自动发现" -> text("Node 请填写绝对路径或留空自动发现", "Enter an absolute Node path or leave it empty.")
        "DevEco CLI 请填写绝对路径或留空自动发现" -> text("DevEco CLI 请填写绝对路径或留空自动发现", "Enter an absolute CLI path or leave it empty.")
        "最多配置 16 个模型" -> text("最多配置 16 个模型", "Up to 16 models.")
        "模型标识不能重复" -> text("模型标识不能重复", "Model identifiers must be unique.")
        "请填写模型名称、地址与 ID" -> text("请填写模型名称、地址与 ID", "Enter a model name, endpoint and ID.")
        "模型地址只允许 127.0.0.1 或 ::1，无认证、查询或片段" ->
            text("模型地址只允许 127.0.0.1 或 ::1，无认证、查询或片段", "Use 127.0.0.1 or ::1, without credentials, query or fragment.")
        "请填写有效模型 ID" -> text("请填写有效模型 ID", "Enter a valid model ID.")
        "本地协议使用数字回环；远端协议使用 HTTPS，地址不含认证、查询或片段" ->
            text("本地协议使用 127.0.0.1 或 ::1；远端协议使用 HTTPS。地址不能包含凭据、查询参数或片段。",
                "Local protocols use 127.0.0.1 or ::1; remote protocols use HTTPS. Remove credentials, query parameters and fragments.")
        "模型协议无效" -> text("请选择支持的接口协议", "Select a supported API protocol.")
        "当前协议不支持所选推理档位" -> text("当前协议不支持所选推理档位，请重新选择", "Select a reasoning level supported by this protocol.")
        "Anthropic 签名推理续接尚未支持" -> text("Anthropic 暂不支持签名推理续接，请关闭推理能力覆盖",
            "Anthropic signed reasoning replay is unavailable. Disable the reasoning override.")
        "上下文上限无效" -> text("上下文上限需在 1–10000000，或留空", "Context limit must be 1–10000000, or empty.")
        "最大输出 token 数需在 1–1000000" -> text("最大输出 token 数需在 1–1000000，或留空",
            "Maximum output tokens must be 1–1000000, or empty.")
        "凭据引用无效；仅填写环境变量名或钥匙串服务名" ->
            text("仅填写有效的环境变量名或钥匙串服务名；不要填写 API Key。",
                "Enter a valid environment variable or keychain service name; never an API key.")
        "模型地址仅允许数字回环或 DeepSeek 官方 HTTPS，无认证、查询或片段" ->
            text("模型地址仅允许数字回环或 DeepSeek 官方 HTTPS，无认证、查询或片段",
                "Use a numeric loopback address or official DeepSeek HTTPS without credentials, query or fragment.")
        "活动模型不存在，请重新选择" -> text("活动模型不存在，请重新选择", "Select an existing active model.")
        "记忆最多 16 KiB" -> text("记忆最多 16 KiB", "Memory is limited to 16 KiB.")
        "记忆含无效字符" -> text("记忆含无效字符", "Memory contains an invalid character.")
        "全局规则最多 64 条", "工程规则最多 64 条" -> text("每组规则最多 64 条", "Up to 64 rules per group.")
        "全局规则标识不能重复", "工程规则标识不能重复" -> text("规则标识不能重复", "Rule identifiers must be unique.")
        "全局规则请填写规则标题", "工程规则请填写规则标题" -> text("请填写规则标题", "Enter a rule title.")
        "每条规则正文最多 16 KiB" -> text("每条规则正文最多 16 KiB", "Each rule is limited to 16 KiB.")
        "全局规则正文合计最多 64 KiB", "工程规则正文合计最多 64 KiB" ->
            text("每组规则正文合计最多 64 KiB", "Rules in a group are limited to 64 KiB in total.")
        "模型名称、地址与 ID 不能含控制字符" ->
            text("模型名称、地址与 ID 不能含控制字符", "Model fields must not contain control characters.")
        "模型不存在，请重新选择" -> text("模型不存在，请重新选择", "Select an existing model.")
        else -> WorkbenchText.localize(text("配置无效或保存失败，草稿已保留", "Invalid settings or save failed. Your draft is retained."))
        }
    }

    /** 常规页签由控制器在刷新时同步；不覆盖未保存的表单草稿。 */
    fun updateGeneral(options: QualLensPreferences.Options, sdk: String, configured: Boolean,
                      ui: UiPreferences.Options, projectName: String) {
        if (state.dirty()) return
        generalUi = ui
        loading = true
        try {
            generalAuto.isSelected = options.automatic
            auto.isSelected = options.automatic
            generalNotify.isSelected = ui.notifyOnDone
            generalAi.isSelected = ui.aiAssist
            memoryEnabled.isSelected = options.memoryEnabled
            selectSegment(generalScope, ui.defaultScope)
            selectSegment(generalRetention, ui.reportRetentionDays.toString())
            val model = options.activeModel()
            generalModel.text = if (model == null) text("未配置模型；本地检查仍可使用。", "No model configured; local checks still work.")
                else text("当前使用 ${model.name.ifBlank { model.model }}", "Using ${model.name.ifBlank { model.model }}")
            generalProject.text = listOf(projectName, sdk,
                if (configured) "" else text("工程配置待检查", "Project configuration not inspected"))
                .filter { it.isNotBlank() }.joinToString(" · ")
                .ifBlank { text("未读取工程信息", "Project information unavailable") }
        } finally { loading = false }
        revalidate(); repaint()
    }

    /** 工程经验摘要只读展示；学习记录由后台分析任务维护。 */
    fun learningsLoading() {
        learningsSummary.text = text("正在读取工程经验…", "Loading project learnings…")
    }

    fun updateLearnings(value: JsonObject?) {
        learned = value?.deepCopy()
        val runs = value?.get("runs")?.takeIf { it.isJsonPrimitive }?.asInt ?: 0
        if (runs <= 0) {
            learningsSummary.text = text(
                "尚未积累工程经验。完成一次检查或故障分析后，这里会自动汇总常见规则与文件。",
                "No project learnings yet. A completed check or fault analysis builds this summary automatically.")
            renderLearnings()
            return
        }
        val rules = value?.getAsJsonArray("rules")?.mapNotNull { item ->
            val rule = item.takeIf { it.isJsonObject }?.asJsonObject ?: return@mapNotNull null
            val id = rule.get("ruleId")?.takeIf { it.isJsonPrimitive }?.asString ?: return@mapNotNull null
            id to (rule.get("count")?.takeIf { it.isJsonPrimitive }?.asInt ?: 0)
        }.orEmpty().take(5)
        val top = rules.joinToString(text("、", ", ")) { "${it.first} ×${it.second}" }
        learningsSummary.text = text(
            "已从 $runs 份本机报告积累经验${if (top.isBlank()) "" else "；常见规则：$top"}。仅用于解释和定位参考，不改变扫描结论。",
            "Learned from $runs local reports${if (top.isBlank()) "" else "; common rules: $top"}. Used only for explanations and localization, not scan results.")
        renderLearnings()
    }

    private fun renderLearnings() {
        learningCards.removeAll()
        val query = learningSearch.text.trim().lowercase()
        val sources = learned?.getAsJsonArray("sources")?.mapNotNull { it.takeIf { it.isJsonObject }?.asJsonObject }.orEmpty()
        val visible = sources.filter { source ->
            query.isEmpty() || listOf("runId", "files", "ruleIds").any { key ->
                source.get(key)?.toString()?.lowercase()?.contains(query) == true
            }
        }.sortedByDescending { it.get("createdAt")?.asString.orEmpty() }.take(40)
        visible.forEach { source ->
            val stale = source.get("stale")?.asBoolean == true
            val historical = source.get("historical")?.asBoolean == true
            val status = when {
                stale -> text("来源已变化", "Source changed")
                historical -> text("历史参考", "Historical")
                else -> text("来源已绑定", "Source bound")
            }
            learningCards.add(fullWidth(SettingsCard().apply {
                name = "quallens.settings-learning-${source.get("runId")?.asString.orEmpty()}"
                border = JBUI.Borders.empty(0, 0, 8, 0)
                addRow(SettingsRow(source.get("runId")?.asString.orEmpty(),
                    "${source.get("taskType")?.asString.orEmpty()} · ${source.get("createdAt")?.asString.orEmpty()}",
                    WorkbenchStyles.tag(status, if (stale) WorkbenchStyles.warning else WorkbenchStyles.muted)))
                addRow(settingsFullWidth(JPanel(BorderLayout()).apply {
                    isOpaque = false; border = JBUI.Borders.empty(0, 12, 10, 12)
                    add(WorkbenchStyles.note(listOf("files", "ruleIds").mapNotNull { key ->
                        source.getAsJsonArray(key)?.joinToString(" · ") { it.asString }?.takeIf { it.isNotBlank() }
                    }.joinToString("\n") + if (stale) text("\n暂不进入对话上下文。", "\nExcluded from conversation context.") else ""))
                }))
            }))
        }
        if (visible.isEmpty()) learningCards.add(WorkbenchStyles.note(if (query.isNotEmpty())
            text("没有匹配的经验记录", "No matching learning records") else text("暂无来源记录", "No source records yet")))
        learningCards.revalidate(); learningCards.repaint()
    }

    private fun renderContextSources(snapshot: JsonObject?) {
        val files = snapshot?.getAsJsonObject("projectFiles")
        val budget = snapshot?.getAsJsonObject("budget")
        contextSources.text = buildString {
            append(text("参考上下文预算：", "Reference context budget: "))
            append("${budget?.get("usedBytes")?.asInt ?: 0} / ${budget?.get("limitBytes")?.asInt ?: 16384} ")
            append(text("字节（配置预览）", "bytes (configuration preview)"))
            if (budget?.get("truncated")?.asBoolean == true) append(text(" · 已按预算裁剪", " · Budget applied"))
            val entries = files?.getAsJsonArray("files")?.toList().orEmpty()
            if (entries.isEmpty()) append(text("\n未发现工程约定文件。", "\nNo project convention files found."))
            entries.take(8).forEach { raw ->
                val file = raw.asJsonObject
                append("\n${file.get("path")?.asString.orEmpty()} · ${file.get("hash")?.asString.orEmpty().take(12)}")
                append(if (file.get("injected")?.asBoolean == true) text(" · 预览可用", " · Available in preview")
                    else text(" · 未采用", " · Not included"))
            }
            append(text("\n约定最多 8 份 / 8 KiB；经验按问题选最多 6 份 / 2 KiB。",
                "\nConventions: up to 8 files / 8 KiB. Matched learnings: up to 6 reports / 2 KiB."))
        }
        val evolution = snapshot?.getAsJsonObject("evolution")
        candidateMatches.text = if (evolution?.get("unavailable")?.asBoolean == true)
            text("候选缓存无法验证 · 已停止采用并保留原件，请在候选页面核对来源与工程身份。",
                "Candidate cache cannot be verified. Use is stopped and original records are retained; review source and project identity in the candidate page.")
        else if (evolution?.get("enabled")?.asBoolean == true)
            text("已开启 · 仅匹配来源有效的已启用版本；每轮对话可查看采用或排除原因。",
                "Enabled · Only active versions with valid sources are matched. Each conversation shows inclusion or exclusion reasons.")
        else text("已关闭 · 既有候选与手写记忆仍保留。", "Disabled · Existing candidates and authored memory are retained.")
    }

    private fun selectSegment(panel: JComponent, key: String) {
        panel.components.filterIsInstance<SegmentChoice>().forEach {
            it.isSelected = it.name?.endsWith("-$key") == true
            it.repaint()
        }
    }

    fun load(options: QualLensPreferences.Options) {
        if (saving) return
        state.load(options); error.text = ""; refresh()
    }
    fun draft(): QualLensPreferences.Options = state.snapshot()
    fun dirty(): Boolean = state.dirty()
}
