package io.quallens.ui

import com.google.gson.JsonObject
import com.intellij.ide.plugins.cl.PluginAwareClassLoader
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextArea
import com.intellij.util.ui.JBUI
import io.quallens.service.QualLensPreferences
import io.quallens.service.AgentConfigCodec
import io.quallens.service.SettingsSaveFailure
import io.quallens.service.UiPreferences
import java.awt.*
import java.nio.charset.CodingErrorAction
import java.nio.file.Files
import java.util.UUID
import javax.swing.*
import javax.swing.filechooser.FileNameExtensionFilter
import javax.swing.event.DocumentEvent
import javax.swing.event.DocumentListener

class PreferencesPanel @JvmOverloads constructor(private val save: (QualLensPreferences.Options) -> java.util.concurrent.CompletableFuture<QualLensPreferences.Options>,
                       private val toolAction: (String) -> Unit = {},
                       private val probe: (JsonObject) -> java.util.concurrent.CompletableFuture<JsonObject> =
                           { java.util.concurrent.CompletableFuture.failedFuture(IllegalStateException("连接测试不可用")) },
                       private val onToggleUi: (String, Boolean) -> Unit = { _, _ -> },
                       private val onDefaultScope: (String) -> Unit = {},
                       private val onRetention: (Int) -> Unit = {},
                       private val onClearRecords: () -> Unit = {},
                       private val onResetSettings: () -> Unit = {},
                       private val loadSkills: () -> java.util.concurrent.CompletableFuture<JsonObject> =
                           { java.util.concurrent.CompletableFuture.failedFuture(IllegalStateException("技能目录不可用")) },
                       private val applySkills: (JsonObject) -> java.util.concurrent.CompletableFuture<JsonObject> =
                           { java.util.concurrent.CompletableFuture.failedFuture(IllegalStateException("技能设置不可用")) },
                       private val undoMemory: () -> java.util.concurrent.CompletableFuture<JsonObject> =
                           { java.util.concurrent.CompletableFuture.failedFuture(IllegalStateException("记忆撤销不可用")) }) : JPanel(BorderLayout()) {
    private fun text(zh: String, en: String) = WorkbenchText.text(zh, en)
    private fun input(id: String) = object : JTextField() {
        override fun updateUI() { super.updateUI(); font = WorkbenchStyles.font(12f) }
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            copy.color = background; copy.fillRoundRect(0, 0, width, height, WorkbenchMetrics.px(16), WorkbenchMetrics.px(16))
            copy.color = if (hasFocus()) WorkbenchStyles.accent else WorkbenchStyles.line
            copy.drawRoundRect(0, 0, width - 1, height - 1, WorkbenchMetrics.px(16), WorkbenchMetrics.px(16))
            copy.dispose(); super.paintComponent(g)
        }
    }.apply {
        name = id; isOpaque = false; font = WorkbenchStyles.font(12f)
        background = WorkbenchStyles.canvas; foreground = WorkbenchStyles.text
        border = WorkbenchMetrics.inset(9, 10)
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
    val endpoint = input("quallens.settings-endpoint")
    val model = input("quallens.settings-model")
    val modelName = input("quallens.settings-model-name")
    private val contextTokens = input("quallens.settings-model-context")
    private var modelDuplicates: Set<String> = emptySet()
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
                label.text = if (item == null) text("暂无模型", "No models") else ModelDisplay.trigger(item, modelDuplicates)
                label.toolTipText = item?.let(ModelDisplay::full)
                return label
            }
        }
    }
    val activeModel = check(text("设为当前模型", "Use as active model"), "quallens.settings-active-model")
    val memoryEnabled = WorkbenchSwitch(text("在模型建议中使用记忆", "Use memory"), "quallens.settings-memory-enabled")
    val globalMemoryEnabled = WorkbenchSwitch(text("启用全局记忆", "Enable global memory"), "quallens.settings-global-memory-enabled")
    private val autoExtract = WorkbenchSwitch(text("任务完成后静默提取项目记忆", "Extract project memory silently after tasks"), "quallens.settings-memory-auto-extract")
    private val memoryBudget = JComboBox(arrayOf(text("标准 32 KiB", "Standard 32 KiB"), text("紧凑 16 KiB", "Compact 16 KiB"), text("最小 8 KiB", "Minimal 8 KiB"))).apply {
        name = "quallens.settings-memory-budget"; font = WorkbenchStyles.font(12f)
        accessibleContext.accessibleName = text("记忆预算", "Memory budget")
    }
    private val rulesLength = JComboBox(arrayOf(
        text("效果优先", "Effect first"), text("精简优先", "Compact"))).apply {
        name = "quallens.settings-rules-length"; font = WorkbenchStyles.font(12f)
        accessibleContext.accessibleName = text("规则长度限制", "Rules length")
    }
    val globalMemory = editor("quallens.settings-global-memory", text("跨工程个人偏好与协作习惯", "Cross-project personal preferences and habits"))
    val memory = editor("quallens.settings-memory", text("工程背景、约定或长期偏好", "Project background, conventions or preferences"))
    val error = WorkbenchStyles.note("").apply { name = "quallens.settings-error" }
    val summary = WorkbenchStyles.note("").apply { name = "quallens.settings-summary" }
    private val state = SettingsDraft()
    private val modelCards = SettingsCard().apply { name = "quallens.settings-model-cards" }
    private val globalMemorySummary = WorkbenchStyles.note("").apply { name = "quallens.settings-global-memory-summary" }
    private val memorySummary = WorkbenchStyles.note("").apply { name = "quallens.settings-memory-summary" }
    private val rulesSummary = WorkbenchStyles.note("").apply { name = "quallens.settings-rules-summary" }
    private val globalRulesSummary = WorkbenchStyles.note("").apply { name = "quallens.settings-global-rules-summary" }
    private val settingsStatus = WorkbenchStyles.note("").apply { name = "quallens.settings-status"; isVisible = false }
    private val skillsStatus = WorkbenchStyles.note("").apply { name = "quallens.settings-skills-status" }
    private val skillsQuery = JTextField().apply {
        name = "quallens.settings-skills-search"; minimumSize = Dimension(0, 28)
        accessibleContext.accessibleName = text("搜索 Skill", "Search skills")
        toolTipText = text("搜索 Skill、分类或触发条件", "Search skills, categories or triggers")
    }
    private val skillsHost = JPanel().apply {
        name = "quallens.settings-skills"; isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
    }
    private val skillsMode = SettingsSegmented(
        listOf(text("自动", "Auto"), text("手动", "Manual"), text("关闭", "Off")),
        listOf("auto", "manual", "off")) { index ->
        if (!loading && !skillsRendering && !skillsLoading && !skillsSaving) {
            skillsModeValue = listOf("auto", "manual", "off")[index.coerceIn(0, 2)]
            saveSkills()
        }
    }.apply { name = "quallens.settings-skills-mode" }
    private val progress = WorkbenchLoading().apply { name = "quallens.settings-loading" }
    private val rulesLengthHint = WorkbenchStyles.note("").apply { name = "quallens.settings-rules-length-hint" }
    private val globalRulesHost = JPanel(BorderLayout())
    private val rulesHost = JPanel(BorderLayout())
    private val ruleTitle = input("quallens.settings-rule-title")
    /** 单一设置页的“常规”页签：检查、AI、数据与页脚。 */
    private val generalAuto = WorkbenchSwitch(text("保存文件时自动检查", "Check on save"), "quallens.settings-general-auto")
    private val generalNotify = WorkbenchSwitch(text("检查完成后提醒", "Notify when finished"), "quallens.settings-general-notify")
    private val generalAi = WorkbenchSwitch(text("使用 AI 解释与复核", "Use AI for explanations"), "quallens.settings-general-ai")
    private val generalAiRow = SettingsRow(text("使用 AI 解释与复核", "Use AI for explanations"),
        generalAiDescription(false), generalAi).apply { name = "quallens.settings-general-ai-status" }
    private fun generalAiDescription(enabled: Boolean) = if (enabled)
        text("已启用；上架审核仍需在任务中单独勾选。", "Enabled; AppGallery review still requires a per-run choice.")
    else text("未启用；上架审核仍需在任务中单独勾选。", "Disabled; AppGallery review still requires a per-run choice.")
    private val generalScope = WorkbenchKit.segment(
        listOf("file" to text("当前文件", "Current file"), "project" to text("当前产品", "Current product"),
            "changed" to text("本次修改", "Recent changes")),
        "project", "quallens.settings-general-scope") { onDefaultScope(it) }
    private val generalRetention = WorkbenchKit.segment(
        listOf("7" to text("7 天", "7 days"), "30" to text("30 天", "30 days"), "90" to text("90 天", "90 days")),
        "30", "quallens.settings-general-retention") { onRetention(it.toIntOrNull() ?: 30) }
    private val generalModel = QualityText("", 10.5f).apply { foreground = WorkbenchStyles.muted; name = "quallens.settings-general-model" }
    private val generalProject = QualityText("", 9.5f).apply { foreground = WorkbenchStyles.tertiary; name = "quallens.settings-general-project" }
    private val generalVersion = QualityText("", 10.5f).apply {
        name = "quallens.settings-general-version"
        foreground = WorkbenchStyles.muted
    }
    private val contextSources = WorkbenchStyles.note("").apply { name = "quallens.settings-context-sources" }
    private val memoryGlobalState = QualityText("", 12f, true).apply { foreground = WorkbenchStyles.text }
    private val memoryProjectState = QualityText("", 12f, true).apply { foreground = WorkbenchStyles.text }
    private val memoryBudgetState = QualityText("", 12f, true).apply { foreground = WorkbenchStyles.text }
    /** 三列概览在 260px/150% 下会把数值压到 32px；不足 420px 时改为单列堆叠并按真实列宽测量高度。 */
    private val memoryOverview = object : JPanel() {
        private val gap = WorkbenchMetrics.px(8)
        init {
            isOpaque = false; layout = null; border = WorkbenchMetrics.inset(0, 0, 16, 0); alignmentX = 0f
            add(memoryCell(text("全局记忆", "Global memory"), memoryGlobalState))
            add(memoryCell(text("项目记忆", "Project memory"), memoryProjectState))
            add(memoryCell(text("记忆预算", "Memory budget"), memoryBudgetState))
        }
        private fun columns() = if (width >= WorkbenchMetrics.px(420)) 3 else 1
        private fun measure(apply: Boolean): Int {
            val columns = columns()
            val columnWidth = (if (columns == 1) width else (width - gap * (columns - 1)) / columns).coerceAtLeast(1)
            var y = 0; var index = 0
            while (index < componentCount) {
                var rowHeight = 0
                for (column in 0 until columns) {
                    if (index >= componentCount) break
                    val cell = getComponent(index)
                    cell.setSize(columnWidth, cell.height.coerceAtLeast(1))
                    val height = cell.preferredSize.height.coerceAtLeast(WorkbenchMetrics.px(40))
                    if (apply) cell.setBounds(column * (columnWidth + gap), y, columnWidth, height)
                    rowHeight = maxOf(rowHeight, height); index++
                }
                y += rowHeight + gap
            }
            return (y - gap).coerceAtLeast(0)
        }
        override fun doLayout() { measure(true) }
        override fun getPreferredSize() = Dimension(width.takeIf { it > 0 } ?: WorkbenchMetrics.px(320), measure(false))
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }
    private var skillsLoaded = false
    private var skillsLoading = false
    private var skillsSaving = false
    private var skillsPendingSave = false
    private var skillsRendering = false
    private var skillsRevision = 0L
    private var skillsModeValue = "auto"
    private val skillItems = linkedMapOf<String, JsonObject>()
    private val skillEnabled = linkedMapOf<String, Boolean>()
    private var generalUi = UiPreferences.Options()
    private var loading = false
    private var dialogOpen = false
    private lateinit var addModelButton: JButton
    private lateinit var disableModelButton: JButton
    private val sections = linkedMapOf<String, Int>()
    private val sectionScrolls = linkedMapOf<String, JBScrollPane>()
    var onSectionSelected: ((String) -> Unit)? = null
    /** 由控制器注入：读取内置默认规则并在本页展示。 */
    var onViewDefaultRules: (() -> Unit)? = null
    val currentSection: String get() = sections.entries.firstOrNull { it.value == tabs.selectedIndex }?.key ?: "general"

    // 宽窗在侧边显示页签，窄窗在顶部保留更多正文宽度。
    private val tabs = object : JTabbedPane(TOP, WRAP_TAB_LAYOUT) {
        override fun getMinimumSize() = Dimension(0, 0)
        override fun updateUI() {
            setUI(object : javax.swing.plaf.basic.BasicTabbedPaneUI() {
                override fun installDefaults() {
                    super.installDefaults()
                    selectedTabPadInsets = JBUI.emptyInsets()
                }
                override fun getTabInsets(placement: Int, index: Int) =
                    if (placement == LEFT) JBUI.insets(9, 14) else JBUI.insets(8, 8)
                override fun getTabAreaInsets(placement: Int) =
                    if (placement == LEFT) JBUI.insets(0, 0, 0, 8) else JBUI.insets(0, 0, 8, 0)
                override fun getContentBorderInsets(placement: Int) =
                    if (placement == LEFT) JBUI.insetsLeft(1) else JBUI.insetsTop(1)
                override fun layoutLabel(placement: Int, metrics: FontMetrics, index: Int, title: String,
                                         icon: Icon?, tabRect: Rectangle, iconRect: Rectangle, textRect: Rectangle, selected: Boolean) {
                    super.layoutLabel(placement, metrics, index, title, icon, tabRect, iconRect, textRect, selected)
                    if (placement == LEFT) {
                        iconRect.x = tabRect.x + WorkbenchMetrics.px(14)
                        textRect.x = iconRect.x + (icon?.iconWidth?.plus(WorkbenchMetrics.px(6)) ?: 0)
                    }
                }
                override fun paintTabBackground(g: Graphics, placement: Int, index: Int, x: Int, y: Int, w: Int, h: Int, selected: Boolean) {
                    if (!selected && index != getRolloverTab()) return
                    if (selected && placement == LEFT || index == getRolloverTab() && !selected) {
                        val copy = g.create() as Graphics2D
                        copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                        copy.color = if (selected) WorkbenchStyles.selection else WorkbenchStyles.hover
                        copy.fillRoundRect(x + WorkbenchMetrics.px(2), y + WorkbenchMetrics.px(2), w - WorkbenchMetrics.px(4), h - WorkbenchMetrics.px(4),
                            WorkbenchMetrics.px(8), WorkbenchMetrics.px(8))
                        copy.dispose()
                    }
                }
                override fun paintTabBorder(g: Graphics, placement: Int, index: Int, x: Int, y: Int, w: Int, h: Int, selected: Boolean) {}
                override fun paintFocusIndicator(g: Graphics, placement: Int, rects: Array<Rectangle>, index: Int,
                                                 iconRect: Rectangle, textRect: Rectangle, selected: Boolean) {
                    if (!tabPane.isFocusOwner || !selected) return
                    g.color = WorkbenchStyles.accent
                    g.drawRoundRect(rects[index].x, rects[index].y + WorkbenchMetrics.px(3), rects[index].width - WorkbenchMetrics.px(5),
                        rects[index].height - WorkbenchMetrics.px(7), WorkbenchMetrics.px(7), WorkbenchMetrics.px(7))
                }
                override fun paintText(g: Graphics, placement: Int, font: Font, metrics: FontMetrics, index: Int, title: String,
                                       textRect: Rectangle, selected: Boolean) {
                    val copy = g.create() as Graphics2D
                    copy.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON)
                    copy.font = WorkbenchStyles.font(12f, selected)
                    copy.color = if (selected) WorkbenchStyles.accent else WorkbenchStyles.muted
                    val fm = copy.fontMetrics
                    val x = if (placement == LEFT) textRect.x else textRect.x + (textRect.width - fm.stringWidth(title)) / 2
                    copy.drawString(title, x,
                        textRect.y + (textRect.height - fm.height) / 2 + fm.ascent)
                    copy.dispose()
                }
                // 选中项加粗；按加粗字宽计算标签宽度，切换时不挤压相邻标签。
                override fun calculateTabWidth(placement: Int, index: Int, metrics: FontMetrics): Int {
                    val width = super.calculateTabWidth(placement, index, tabPane.getFontMetrics(WorkbenchStyles.font(12f, true)))
                    return if (placement == LEFT) maxOf(width, WorkbenchMetrics.px(WorkbenchTokens.settingsNavWidth)) else width
                }
                override fun paintContentBorder(g: Graphics, placement: Int, selectedIndex: Int) {
                    if (selectedIndex < 0 || selectedIndex >= tabPane.tabCount) return
                    val bounds = getTabBounds(tabPane, selectedIndex) ?: return
                    g.color = WorkbenchStyles.line
                    if (placement == LEFT) {
                        val area = calculateTabAreaWidth(placement, runCount, maxTabWidth)
                        g.fillRect(area - WorkbenchMetrics.px(1), 0, WorkbenchMetrics.px(1), tabPane.height)
                        g.color = WorkbenchStyles.accent
                        g.fillRect(area - WorkbenchMetrics.px(2), bounds.y + WorkbenchMetrics.px(5), WorkbenchMetrics.px(2),
                            (bounds.height - WorkbenchMetrics.px(10)).coerceAtLeast(0))
                    } else {
                        val area = calculateTabAreaHeight(placement, runCount, maxTabHeight)
                        g.fillRect(0, area - WorkbenchMetrics.px(1), tabPane.width, WorkbenchMetrics.px(1))
                        g.color = WorkbenchStyles.accent
                        g.fillRect(bounds.x + WorkbenchMetrics.px(4), area - WorkbenchMetrics.px(2),
                            (bounds.width - WorkbenchMetrics.px(8)).coerceAtLeast(0), WorkbenchMetrics.px(2))
                    }
                }
                override fun getTabRunOverlay(placement: Int) = 0
                override fun shouldRotateTabRuns(placement: Int) = false
            })
            font = WorkbenchStyles.font(12f); foreground = WorkbenchStyles.muted
        }
    }.apply { name = "quallens.settings-tabs"; isOpaque = false }

    init {
        name = "quallens.preferences"; background = WorkbenchStyles.canvas
        val body = JPanel(BorderLayout()).apply { isOpaque = false; border = WorkbenchMetrics.inset(14, 12, 0, 12) }
        add(WorkbenchColumn(body, WorkbenchTokens.settingsWidth), BorderLayout.CENTER)
        addModelButton = WorkbenchStyles.primary(WorkbenchStyles.button(text("新增模型", "Add model"), "quallens.settings-model-add") { editModel(null) })
        disableModelButton = WorkbenchStyles.quiet(WorkbenchStyles.button(text("不使用模型", "No model"), "quallens.settings-model-disable") { change { activeModelId = "" } })

        section("general", text("常规", "General"), "") { page ->
            page.add(SettingsSection(text("检查与提醒", "Checks & notifications"),
                text("保存后立即生效。", "Applies immediately."))); gap(page)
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

            page.add(SettingsSection(text("AI 与模型", "AI & model"), "")); gap(page)
            page.add(fullWidth(SettingsCard().apply {
                addRow(generalAiRow)
                addRow(SettingsRow(text("当前模型", "Current model"), "",
                    WorkbenchKit.vertical(generalModel, WorkbenchKit.smallGhost(text("管理", "Manage"), "settings",
                        "quallens.settings-general-models") { sections["models"]?.let { tabs.selectedIndex = it } })))
            })); gap(page)

            page.add(SettingsSection(text("数据", "Data"),
                text("报告和分析记录只保存在本机。", "Reports and analysis records stay on this machine."))); gap(page)
            page.add(fullWidth(SettingsCard().apply {
                addRow(SettingsRow(text("报告保留时间", "Report retention"),
                    text("超过时间的本地报告会自动清理。", "Older local reports are removed automatically."),
                    generalRetention))
                addRow(SettingsRow(text("清理本地记录", "Clear local records"),
                    text("删除本机报告与分析缓存，不改动工程代码。", "Remove local reports and analysis caches without touching project code."),
                    WorkbenchStyles.button(text("清理", "Clear"), "quallens.settings-general-clear") {
                        val confirmed = JOptionPane.showConfirmDialog(this@PreferencesPanel,
                            text("确定清理本机检查报告和分析缓存？此操作不可撤销。", "Remove local check reports and analysis caches? This cannot be undone."),
                            text("清理本地记录", "Clear local records"), JOptionPane.OK_CANCEL_OPTION) == JOptionPane.OK_OPTION
                        if (confirmed) onClearRecords()
                    }.apply { foreground = WorkbenchStyles.danger }))
            })); gap(page)

            val installedVersion = (PreferencesPanel::class.java.classLoader as? PluginAwareClassLoader)?.pluginDescriptor?.version
            generalVersion.text = listOfNotNull("QualLens", installedVersion).joinToString(" ")
            page.add(actions(
                WorkbenchStyles.quiet(WorkbenchStyles.button(text("恢复默认设置", "Restore defaults"),
                    "quallens.settings-general-reset") {
                    val confirmed = JOptionPane.showConfirmDialog(this@PreferencesPanel,
                        text("确定恢复所有设置为默认值？", "Restore all settings to defaults?"),
                        text("恢复默认设置", "Restore defaults"), JOptionPane.OK_CANCEL_OPTION) == JOptionPane.OK_OPTION
                    if (confirmed) onResetSettings()
                })))
            page.add(WorkbenchStyles.note(text("设置自动保存。", "Settings save automatically.")))
            page.add(generalProject)
            page.add(generalVersion)
        }

        section("models", text("模型", "Models"), "") { page ->
            page.add(summary); gap(page)
            page.add(fullWidth(modelCards)); gap(page)
            page.add(actions(addModelButton, disableModelButton,
                WorkbenchStyles.quiet(WorkbenchStyles.button(text("按 URL 添加", "Add by URL"), "quallens.settings-model-url-add") { editModel(null, focusUrl = true) }))); gap(page)
            page.add(WorkbenchStyles.note(text("最多 16 个模型。远端模型会接收脱敏上下文。",
                "Up to 16 models. Remote models receive redacted context.")))
        }

        contextSection("memory", text("记忆", "Memory"), text("项目记忆", "Project memory"), memoryEnabled, memorySummary, memory,
            text("启用项目记忆", "Enable project memory"),
            text("仅保存在当前工程 · 最多 16 KiB · 自动提取默认开启",
                "This project only · Up to 16 KiB · Auto extraction is on by default"))
        skillsSection()
        rulesSection()

        body.add(tabs, BorderLayout.CENTER)
        body.add(JPanel(BorderLayout()).apply {
            isOpaque = false; border = WorkbenchMetrics.inset(8, 0)
            add(progress, BorderLayout.NORTH); add(error, BorderLayout.CENTER)
            // 状态条常驻页脚：常规、模型、规则等页签的保存/导入反馈不再只写在记忆页。
            add(settingsStatus, BorderLayout.SOUTH)
        }, BorderLayout.SOUTH)
        modelChoice.addActionListener {
            if (!loading) { restoreEditors(); refreshSummary() }
        }
        generalAuto.addItemListener {
            if (!loading && it.stateChange == java.awt.event.ItemEvent.ITEM_STATE_CHANGED)
                change { automatic = generalAuto.isSelected }
        }
        generalNotify.addItemListener {
            if (!loading && it.stateChange == java.awt.event.ItemEvent.ITEM_STATE_CHANGED)
                onToggleUi("notifyOnDone", generalNotify.isSelected)
        }
        generalAi.addItemListener {
            generalAiRow.updateDescription(generalAiDescription(generalAi.isSelected))
            if (!loading && it.stateChange == java.awt.event.ItemEvent.ITEM_STATE_CHANGED)
                onToggleUi("aiAssist", generalAi.isSelected)
        }
        memoryEnabled.addItemListener { if (!loading) change {
            memoryEnabled = this@PreferencesPanel.memoryEnabled.isSelected
            if (memoryEnabled) memoryMigrationNotice = false
        } }
        globalMemoryEnabled.addItemListener { if (!loading) change { globalMemoryEnabled = this@PreferencesPanel.globalMemoryEnabled.isSelected } }
        autoExtract.addItemListener { if (!loading) change { autoExtract = this@PreferencesPanel.autoExtract.isSelected } }
        memoryBudget.addActionListener {
            if (!loading) change { memoryBudget = when (this@PreferencesPanel.memoryBudget.selectedIndex) {
                1 -> "compact"; 2 -> "minimal"; else -> "standard" } }
            refreshSummary()
        }
        rulesLength.addActionListener {
            if (!loading) change { rulesLength = if (this@PreferencesPanel.rulesLength.selectedIndex == 1) "compact" else "full" }
            refreshRulesHint()
        }
        tabs.addChangeListener {
            if (loading) return@addChangeListener
            val section = currentSection
            onSectionSelected?.invoke(section)
            if (section == "skills") loadSkillsPage()
            // 进入页签时从顶部开始，避免上一次读取把列表滚动位置留在中间。
            SwingUtilities.invokeLater { sectionScrolls[section]?.verticalScrollBar?.value = 0 }
        }
        addComponentListener(object : java.awt.event.ComponentAdapter() {
            override fun componentResized(e: java.awt.event.ComponentEvent) = updateTabPlacement()
        })
        load(QualLensPreferences.Options())
        SwingUtilities.invokeLater { updateTabPlacement() }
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
        border = WorkbenchMetrics.inset(6, 8)
    }
    private fun fullWidth(component: JComponent) = object : JPanel(BorderLayout()) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply {
        isOpaque = false; alignmentX = 0f; add(component)
    }
    private fun actions(vararg buttons: JButton) = object : JPanel(WrapLayout().apply { hgap = WorkbenchMetrics.px(6) }) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    }.apply { isOpaque = false; alignmentX = 0f; buttons.forEach(::add) }
    private fun gap(panel: JPanel) { panel.add(Box.createVerticalStrut(WorkbenchMetrics.px(6))) }
    private fun section(id: String, tab: String, heading: String, action: JButton? = null, configure: (JPanel) -> Unit) {
        val page = WorkbenchScrollPanel().apply {
            name = "quallens.settings-section-$id"; isOpaque = false
            layout = BoxLayout(this, BoxLayout.Y_AXIS); border = WorkbenchMetrics.inset(12, 0, 10, 4)
            if (heading.isNotEmpty()) add(fullWidth(JPanel(BorderLayout(WorkbenchMetrics.px(8), 0)).apply {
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
    override fun doLayout() {
        updateTabPlacement()
        super.doLayout()
    }

    private fun updateTabPlacement() {
        // 窄工具窗下单行滚动，避免 5 个页签折成多行挤占正文。
        val policy = if (width < WorkbenchMetrics.px(360)) JTabbedPane.SCROLL_TAB_LAYOUT else JTabbedPane.WRAP_TAB_LAYOUT
        if (tabs.tabLayoutPolicy != policy) {
            tabs.tabLayoutPolicy = policy
            tabs.revalidate(); tabs.repaint()
        }
        // Hysteresis keeps the tab placement stable around the threshold instead of flapping on resize.
        val next = when (tabs.tabPlacement) {
            JTabbedPane.LEFT -> if (width < WorkbenchMetrics.px(WorkbenchTokens.settingsSideNavExit)) JTabbedPane.TOP else JTabbedPane.LEFT
            else -> if (width >= WorkbenchMetrics.px(WorkbenchTokens.settingsSideNavEnter)) JTabbedPane.LEFT else JTabbedPane.TOP
        }
        if (tabs.tabPlacement != next) {
            tabs.tabPlacement = next
            sectionScrolls.values.forEach {
                it.viewportBorder = if (next == JTabbedPane.LEFT) JBUI.Borders.emptyLeft(WorkbenchTokens.settingsNavGutter) else null
            }
            tabs.revalidate(); tabs.repaint()
        }
    }

    private fun addSectionTab(id: String, tab: String, page: JComponent) {
        sections[id] = tabs.tabCount
        val scroll = JBScrollPane(page).apply {
            name = "quallens.settings-scroll-$id"; border = WorkbenchMetrics.inset()
            viewport.isOpaque = false; isOpaque = false
            horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
            // Reserve the gutter so showing/hiding the bar never reflows the content width.
            verticalScrollBarPolicy = ScrollPaneConstants.VERTICAL_SCROLLBAR_ALWAYS
            verticalScrollBar.unitIncrement = WorkbenchMetrics.px(18)
        }
        sectionScrolls[id] = scroll
        tabs.addTab(tab, sectionIcon(id), scroll)
    }
    private fun sectionIcon(id: String): javax.swing.Icon = when (id) {
        "general" -> WorkbenchIcons.get("sliders", 12, WorkbenchStyles.muted)
        "models" -> WorkbenchIcons.get("spark", 12, WorkbenchStyles.muted)
        "memory" -> WorkbenchIcons.get("book", 12, WorkbenchStyles.muted)
        "skills" -> WorkbenchIcons.get("zap", 12, WorkbenchStyles.muted)
        else -> WorkbenchIcons.get("file-code", 12, WorkbenchStyles.muted)
    }

    private fun contextSection(id: String, tab: String, title: String, enabled: JComponent, preview: JTextArea, editor: JBTextArea,
                               enableLabel: String = text("启用记忆", "Enable memory"), note: String = "") {
        section(id, tab, "") { page ->
            if (id == "memory") {
                page.add(fullWidth(memoryOverview))
                page.add(SettingsSection(text("全局记忆", "Global memory"),
                    text("个人风格（跨工程）", "Personal style (cross-project)"))); gap(page)
                page.add(fullWidth(SettingsCard().apply {
                    addRow(SettingsRow(text("启用全局记忆", "Enable global memory"), "", globalMemoryEnabled))
                    addRow(settingsFullWidth(JPanel(BorderLayout(0, WorkbenchMetrics.px(8))).apply {
                        isOpaque = false; border = WorkbenchMetrics.inset(10, 12)
                        add(globalMemorySummary, BorderLayout.CENTER)
                        add(actions(WorkbenchStyles.button(text("编辑全局记忆", "Edit global memory"),
                            "quallens.settings-global-memory-edit") {
                            editContext("global-memory", text("全局记忆", "Global memory"), globalMemory)
                        }), BorderLayout.SOUTH)
                    }))
                })); gap(page)
                page.add(WorkbenchStyles.note(text("跨工程生效 · 最多 64 KiB · 保存后写入 ~/.agents/AGENTS.md",
                    "Cross-project · Up to 64 KiB · Saved to ~/.agents/AGENTS.md"))); gap(page)
            }
            page.add(SettingsSection(title, "")); gap(page)
            page.add(fullWidth(SettingsCard().apply {
                addRow(SettingsRow(enableLabel, "", enabled))
                addRow(settingsFullWidth(JPanel(BorderLayout(0, WorkbenchMetrics.px(8))).apply {
                    isOpaque = false; border = WorkbenchMetrics.inset(10, 12)
                    add(preview, BorderLayout.CENTER)
                    val editButton = WorkbenchStyles.button(text("编辑内容", "Edit content"), "quallens.settings-$id-edit") {
                        editContext(id, title, editor)
                    }
                    val reviewButton = WorkbenchStyles.quiet(WorkbenchStyles.button(text("复核版本", "Review version"), "quallens.settings-$id-review") {
                        toolAction("$id-review")
                    })
                    add(if (id == "global-memory") actions(editButton) else actions(editButton, reviewButton), BorderLayout.SOUTH)
                }))
            })); gap(page)
            if (note.isNotEmpty()) page.add(WorkbenchStyles.note(note))
            if (id == "memory") {
                val memoryOptions = state.snapshot()
                if (memoryOptions.memoryMigrationNotice && !memoryOptions.memoryEnabled) {
                    page.add(SettingsSection(text("记忆默认开启", "Memory is on by default"),
                        text("你之前关闭过记忆。是否保持关闭？", "Memory was disabled previously. Keep it disabled?"))); gap(page)
                    page.add(actions(
                        WorkbenchStyles.button(text("开启记忆", "Enable memory"), "quallens.settings-memory-migration-enable") {
                            change { memoryEnabled = true; memoryMigrationNotice = false }
                        },
                        WorkbenchStyles.quiet(WorkbenchStyles.button(text("保持关闭", "Keep disabled"), "quallens.settings-memory-migration-keep") {
                            change { memoryMigrationNotice = false }
                        }))); gap(page)
                }
                page.add(SettingsSection(text("自动提取", "Auto extraction"),
                    text("任务完成后由当前模型判断是否写入项目记忆；没有模型时跳过。",
                        "The active model decides whether to write project memory after a task; skipped without a model."))); gap(page)
                page.add(fullWidth(SettingsCard().apply {
                    addRow(SettingsRow(text("静默提取", "Silent extraction"), "", autoExtract))
                    addRow(SettingsRow(text("记忆预算", "Memory budget"), "", memoryBudget))
                    addRow(SettingsRow(text("自动记忆", "Auto memory"), "", WorkbenchStyles.quiet(WorkbenchStyles.button(
                        text("撤销最近一条", "Undo last"), "quallens.settings-memory-undo") {
                        busy(text("正在撤销自动记忆…", "Undoing auto memory…"))
                        undoMemory().whenComplete { result, failure ->
                            ApplicationManager.getApplication().invokeLater {
                                idle()
                                if (failure != null) showFailure(failure)
                                else if (result?.get("undone")?.asBoolean == true) status(text("已撤销最近一条自动记忆", "Undid the last auto memory"))
                                else status(text("没有可撤销的自动记忆", "No auto memory to undo"))
                            }
                        }
                    })))
                })); gap(page)
                page.add(WorkbenchStyles.note(text("运行时 Skill 已移至 skill 页管理。",
                    "Runtime skills are managed on the skill tab."))); gap(page)
                page.add(SettingsSection(text("工程上下文", "Project context"),
                    text("只读加载工程约定；具体采用情况在对话中查看。",
                        "Read-only project conventions; actual use appears in conversations."))); gap(page)
                page.add(fullWidth(SettingsCard().apply {
                    addRow(settingsFullWidth(JPanel(BorderLayout()).apply {
                        isOpaque = false; border = WorkbenchMetrics.inset(12); add(contextSources)
                    }))
                })); gap(page)
                page.add(WorkbenchStyles.note(text("工程经验与候选方案在“改进候选”中管理。",
                    "Project learnings and candidates are managed in Improvement candidates.")))
            }
        }
    }
    private fun skillsSection() {
        section("skills", text("skill", "skill"), "") { page ->
            page.add(SettingsSection(text("路由模式", "Routing mode"),
                text("自动根据输入选择 Skill；手动只使用启用的 Skill；关闭后不注入。",
                    "Choose skills automatically, use only enabled skills in manual mode, or disable injection."))); gap(page)
            page.add(fullWidth(SettingsCard().apply {
                addRow(SettingsRow(text("选择方式", "Routing"), "", skillsMode))
            })); gap(page)
            page.add(SettingsSection(text("Skill 目录", "Skill catalog"),
                text("Skill 是开发指导，不授予权限。", "Skills are guidance, not permissions."))); gap(page)
            page.add(fullWidth(WorkbenchStyles.searchField(skillsQuery))); gap(page)
            page.add(fullWidth(skillsHost)); gap(page)
            page.add(skillsStatus)
            skillsQuery.document.addDocumentListener(object : DocumentListener {
                override fun insertUpdate(e: DocumentEvent) = renderSkills()
                override fun removeUpdate(e: DocumentEvent) = renderSkills()
                override fun changedUpdate(e: DocumentEvent) = renderSkills()
            })
        }
    }

    private fun loadSkillsPage() {
        if (skillsLoaded || skillsLoading) return
        skillsLoading = true
        skillsStatus.text = text("正在加载 Skill…", "Loading skills…")
        loadSkills().whenComplete { result, failure ->
            ApplicationManager.getApplication().invokeLater {
                skillsLoading = false
                if (failure != null) {
                    skillsStatus.text = failure.message ?: text("加载 Skill 失败", "Failed to load skills")
                    return@invokeLater
                }
                skillsLoaded = true
                val state = result?.getAsJsonObject("state")
                skillsRevision = state?.get("revision")?.asLong ?: 0L
                skillsModeValue = state?.get("mode")?.asString?.takeIf { it in setOf("auto", "manual", "off") } ?: "auto"
                skillsRendering = true
                try {
                    skillsMode.select(listOf("auto", "manual", "off").indexOf(skillsModeValue).coerceAtLeast(0))
                } finally { skillsRendering = false }
                skillItems.clear(); skillEnabled.clear()
                result?.getAsJsonArray("skills")?.forEach { element ->
                    val skill = element.asJsonObject
                    val id = skill.get("id")?.asString ?: return@forEach
                    skillItems[id] = skill
                    skillEnabled[id] = skill.get("enabled")?.asBoolean == true
                }
                renderSkills()
                refreshSkillsStatus()
            }
        }
    }

    private fun renderSkills() {
        if (skillsHost.componentCount == 0 && !skillsLoaded) return
        skillsRendering = true
        try {
            skillsHost.removeAll()
            val query = skillsQuery.text.trim()
            val filtered = skillItems.values.filter { skill ->
                query.isBlank() || listOf("name", "category", "description").any {
                    skill.get(it)?.asString?.contains(query, true) == true
                }
            }
            if (filtered.isEmpty()) {
                skillsHost.add(SettingsEmptyState(
                    if (skillItems.isEmpty()) text("暂无可用 Skill", "No skills available")
                    else text("没有匹配的 Skill", "No matching skills")))
            } else {
                filtered.groupBy { it.get("category")?.asString?.takeIf { value -> value.isNotBlank() }
                    ?: text("其他", "Other") }.forEach { (category, skills) ->
                    skillsHost.add(WorkbenchStyles.label(category, -3, true).apply {
                        foreground = WorkbenchStyles.tertiary
                        border = WorkbenchMetrics.inset(4, 4); alignmentX = 0f
                    })
                    val card = SettingsCard()
                    skills.forEach { card.addRow(skillRow(it)) }
                    skillsHost.add(fullWidth(card)); skillsHost.add(Box.createVerticalStrut(WorkbenchMetrics.px(10)))
                }
            }
            skillsHost.revalidate(); skillsHost.repaint()
        } finally { skillsRendering = false }
    }

    private fun skillRow(skill: JsonObject): JComponent {
        val id = skill.get("id")?.asString.orEmpty()
        val name = skill.get("name")?.asString?.takeIf { it.isNotBlank() } ?: id
        val description = skill.get("description")?.asString.orEmpty()
        val rules = skill.getAsJsonArray("ruleIds")?.size() ?: 0
        val subtitle = listOf(description,
            if (rules > 0) text("支撑 $rules 条规则", "$rules linked rules") else "")
            .filter { it.isNotBlank() }.joinToString(" · ")
        val toggle = WorkbenchSwitch(text("启用 Skill", "Enable skill"), "quallens.settings-skill-$id").apply {
            isSelected = skillEnabled[id] == true
            addItemListener {
                if (loading || skillsRendering || skillsSaving) return@addItemListener
                skillEnabled[id] = isSelected
                saveSkills()
            }
        }
        val icon = JLabel(WorkbenchIcons.get("zap", 14, WorkbenchStyles.accent)).apply {
            verticalAlignment = SwingConstants.CENTER
        }
        return SettingsRow(name, subtitle, toggle, icon).apply {
            this.name = "quallens.settings-skill-row-$id"
            getAccessibleContext().accessibleName = listOf(name, subtitle).filter { it.isNotBlank() }.joinToString(" ")
        }
    }

    private fun saveSkills() {
        if (skillsLoading || skillsRendering) return
        if (skillsSaving) { skillsPendingSave = true; return }
        skillsSaving = true
        val enabled = if (skillsModeValue == "manual") skillItems.keys.filter { skillEnabled[it] == true } else emptyList()
        val disabled = if (skillsModeValue == "auto") skillItems.keys.filter { skillEnabled[it] != true } else emptyList()
        val payload = JsonObject().apply {
            addProperty("revision", skillsRevision)
            addProperty("mode", skillsModeValue)
            add("enabled", com.google.gson.JsonArray().apply { enabled.forEach { add(it) } })
            add("disabled", com.google.gson.JsonArray().apply { disabled.forEach { add(it) } })
        }
        skillsStatus.text = text("正在保存 Skill…", "Saving skills…")
        applySkills(payload).whenComplete { result, failure ->
            ApplicationManager.getApplication().invokeLater {
                skillsSaving = false
                if (failure != null) {
                    skillsStatus.text = failure.message ?: text("保存 Skill 失败", "Failed to save skills")
                    if (skillsPendingSave) { skillsPendingSave = false; saveSkills() }
                    return@invokeLater
                }
                val state = result?.getAsJsonObject("state")
                state?.get("revision")?.asLong?.let { skillsRevision = it }
                state?.get("mode")?.asString?.takeIf { it in setOf("auto", "manual", "off") }?.let { skillsModeValue = it }
                refreshSkillsStatus()
                if (skillsPendingSave) { skillsPendingSave = false; saveSkills() }
            }
        }
    }

    private fun refreshSkillsStatus() {
        skillsStatus.text = text("${skillItems.size} 个 Skill · ${skillEnabled.count { it.value }} 个已启用",
            "${skillItems.size} skills · ${skillEnabled.count { it.value }} enabled")
        skillsStatus.revalidate(); skillsStatus.repaint()
    }

    private fun rulesSection() {
        globalRulesHost.isOpaque = false; rulesHost.isOpaque = false
        section("rules", text("规则", "Rules"), "") { page ->
            page.add(fullWidth(SettingsCard().apply {
                addRow(SettingsRow(text("规则长度限制", "Rules length"), "", rulesLength))
            })); page.add(rulesLengthHint); gap(page)

            page.add(SettingsSection(text("个人与默认规则", "Personal and default rules"),
                text("适用于所有工程。工程内的专用约定放在下方。", "Applies across projects. Put project-specific conventions below.")))
            page.add(WorkbenchKit.horizontal(
                settingsLink(text("查看内置默认规则", "View built-in rules"), "quallens.settings-rules-default") { onViewDefaultRules?.invoke() },
                settingsLink(text("新增规则", "Add rule"), "quallens.settings-global-rules-create") { editRule(true, null) }))
            page.add(fullWidth(globalRulesHost)); page.add(globalRulesSummary); gap(page)

            page.add(SettingsSection(text("工程规则", "Project rules"),
                text("仅当前工程；SDK 或来源变化后需复核。",
                    "This project only; review after SDK or source changes.")))
            page.add(WorkbenchKit.horizontal(
                settingsLink(text("新增规则", "Add rule"), "quallens.settings-rules-create") { editRule(false, null) },
                settingsLink(text("导入规则", "Import rules"), "quallens.settings-rules-import", ::importRules)))
            page.add(fullWidth(rulesHost)); page.add(rulesSummary); gap(page)
            page.add(WorkbenchStyles.note(text("每条最多 16 KiB，每组最多 64 条；不会保存凭据或设备标识。",
                "Up to 16 KiB each and 64 per group; credentials and device identifiers are rejected.")))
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
            host.add(SettingsEmptyState(text("当前暂无规则", "No rules yet")))
        } else {
            val card = SettingsCard()
            entries.forEach { entry -> card.addRow(ruleRow(entry, global)) }
            host.add(fullWidth(card), BorderLayout.CENTER)
        }
        host.revalidate(); host.repaint()
    }

    private fun ruleRow(entry: QualLensPreferences.RuleOptions, global: Boolean): JComponent {
        val actions = JPanel(WrapLayout().apply { hgap = WorkbenchMetrics.px(5); vgap = WorkbenchMetrics.px(3) }).apply {
            isOpaque = false
            if (entry.builtin) add(WorkbenchStyles.tag(text("内置", "Built-in")))
            add(WorkbenchSwitch(text("启用", "Enabled"), "quallens.settings-rule-toggle-${entry.id}").apply {
                isSelected = entry.enabled
                addItemListener {
                    if (loading || it.stateChange != java.awt.event.ItemEvent.ITEM_STATE_CHANGED) return@addItemListener
                    change { setRuleEnabled(global, entry.id, isSelected) }
                }
            })
            add(WorkbenchStyles.button(text("编辑", "Edit"), "quallens.settings-rule-edit-${entry.id}") { editRule(global, entry) })
            if (!entry.builtin) add(WorkbenchStyles.button(text("删除", "Delete"),
                "quallens.settings-rule-remove-${entry.id}") {
                val confirmed = JOptionPane.showConfirmDialog(this@PreferencesPanel,
                    text("确定删除规则“${entry.title}”？", "Delete rule \"${entry.title}\"?"),
                    text("删除规则", "Delete rule"), JOptionPane.OK_CANCEL_OPTION) == JOptionPane.OK_OPTION
                if (confirmed) change { val list = if (global) globalRules else rules; list.removeIf { it.id == entry.id } }
            }.apply { foreground = WorkbenchStyles.danger })
        }
        val summary = entry.text.lineSequence().map { it.trim() }
            .firstOrNull { it.isNotBlank() && !it.startsWith("#") }?.trimStart('-', '*', ' ')?.let {
                if (it.length > 110) "${it.take(109)}…" else it
            }.orEmpty()
        return SettingsRow(entry.title, summary, actions).apply { name = "quallens.settings-rule-${entry.id}" }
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
            border = WorkbenchMetrics.inset(6, 8)
        }
        val form = dialogForm()
        field(form, text("规则标题", "Rule title"), ruleTitle)
        form.add(WorkbenchStyles.label(text("规则正文", "Rule content"), -1)); gap(form)
        form.add(JBScrollPane(body).apply {
            preferredSize = JBUI.size(420, 200)
            horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
        })
        gap(form); form.add(WorkbenchStyles.note(if (global) text(
            "写可跨工程复用的约定，例如沟通语言或验证偏好。不要填写凭据。",
            "Use for cross-project conventions, such as language or verification preferences. Keep credentials out.")
            else text("写当前工程的约定，例如构建命令或模块约束。每条最多 16 KiB。",
                "Use for project conventions, such as build commands or module constraints. Up to 16 KiB per rule.")))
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
            text("仅注入必要规则，减少 Token；复杂工程可能缺少部分约束。", "Only essential rules are injected to reduce tokens; complex projects may miss some constraints.")
        else text("注入更多规则以提升效果；可能消耗更多 Token。",
            "Injects more rules for better results; may consume more tokens.")
        rulesLengthHint.revalidate(); rulesLengthHint.repaint()
    }
    fun scrollToTop() {
        val section = currentSection
        SwingUtilities.invokeLater { sectionScrolls[section]?.verticalScrollBar?.value = 0 }
    }
    /** 设置页内的分区跳转。 */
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
                        state.saveFailed(failure, rollback)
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
        modelName.text = selected?.name ?: ""
        endpoint.text = selected?.endpoint ?: ""; model.text = selected?.model ?: ""
        activeModel.isSelected = selected != null && selected.id == options.activeModelId
        memory.text = options.memory
        globalMemory.text = options.globalMemory
    }
    private fun refresh() {
        val selectedId = selectedModel()?.id
        val options = state.snapshot()
        loading = true
        try {
            modelChoice.removeAllItems(); options.models.forEach(modelChoice::addItem)
            modelChoice.selectedItem = options.models.firstOrNull { it.id == selectedId }
                ?: options.activeModel() ?: options.models.firstOrNull()
            memoryEnabled.isSelected = options.memoryEnabled
            globalMemoryEnabled.isSelected = options.globalMemoryEnabled
            autoExtract.isSelected = options.autoExtract
            memoryBudget.selectedIndex = when (options.memoryBudget) { "compact" -> 1; "minimal" -> 2; else -> 0 }
            generalAuto.isSelected = options.automatic
            generalNotify.isSelected = generalUi.notifyOnDone; generalAi.isSelected = generalUi.aiAssist
            selectSegment(generalScope, generalUi.defaultScope)
            selectSegment(generalRetention, generalUi.reportRetentionDays.toString())
            val active = options.activeModel()
            generalModel.text = if (active == null) text("未配置模型；本地检查仍可使用。", "No model configured; local checks still work.")
                else text("当前使用 ${active.name.ifBlank { active.model }}", "Using ${active.name.ifBlank { active.model }}")
            rulesLength.selectedIndex = if (options.rulesLength == "compact") 1 else 0
            restoreEditors()
        } finally { loading = false }
        refreshRulesHint()
        refreshSummary()
        renderRules()
    }
    private fun refreshSummary() {
        val section = currentSection
        val scroll = sectionScrolls[section]?.verticalScrollBar?.value ?: 0
        val options = state.snapshot()
        val active = options.activeModel()?.name ?: text("不使用模型", "Disabled")
        summary.text = if (options.models.isEmpty()) text("暂无模型。扫描和组件/方法文档仍可使用。",
            "No models. Scans and component/method docs remain available.")
        else text("${options.models.size}/16 个模型 · 当前：$active", "${options.models.size}/16 models · Active: $active")
        renderModels(options)
        fun contextSummary(value: String, limit: Int) = if (value.isEmpty()) text("尚未填写内容", "No content yet")
            else value.lineSequence().take(3).joinToString("\n").take(240) + (if (value.length > 240) "…" else "") +
                "\n" + text("${value.toByteArray(Charsets.UTF_8).size} / $limit 字节",
                    "${value.toByteArray(Charsets.UTF_8).size} / $limit bytes")
        globalMemorySummary.text = contextSummary(options.globalMemory, 65536) +
            (if (options.globalMemoryPath.isNotEmpty()) "\n" + options.globalMemoryPath else "")
        memorySummary.text = contextSummary(options.memory, 16384) +
            if (options.memory.isNotEmpty()) contextStatus(options, "memory") else ""
        renderContextSources(options.contextStatus)
        memoryGlobalState.text = if (options.globalMemoryEnabled) text("已启用", "Enabled") else text("已关闭", "Off")
        val memoryState = options.contextStatus?.getAsJsonObject("contexts")?.getAsJsonObject("memory")
            ?.get("status")?.asString
        memoryProjectState.text = when {
            !options.memoryEnabled -> text("已关闭", "Off")
            memoryState == "needs-review" -> text("需要复核", "Review")
            memoryState == "active" || options.memory.isNotBlank() -> text("已启用", "Enabled")
            else -> text("未填写", "Empty")
        }
        val memoryBytes = options.memory.toByteArray(Charsets.UTF_8).size
        memoryBudgetState.text = String.format(java.util.Locale.ROOT, "%.1f / 16 KiB", memoryBytes / 1024.0)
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
        SwingUtilities.invokeLater {
            sectionScrolls[section]?.verticalScrollBar?.let { it.value = scroll.coerceAtMost(it.maximum) }
        }
    }
    private fun memoryCell(label: String, value: JComponent): JComponent = WorkbenchSurface(8).apply {
        background = WorkbenchStyles.card; border = WorkbenchMetrics.inset(10, 12)
        layout = BorderLayout(0, WorkbenchMetrics.px(3))
        add(QualityText(label, 10.5f).apply { foreground = WorkbenchStyles.tertiary }, BorderLayout.NORTH)
        add(value, BorderLayout.CENTER)
    }

    private fun contextStatus(options: QualLensPreferences.Options, kind: String): String {
        val view = options.contextStatus?.getAsJsonObject("contexts")?.getAsJsonObject(kind) ?: return ""
        val label = when (view.get("status")?.asString) {
            "active" -> text("有效 · 下一次请求使用", "Valid · Used on next request")
            "disabled" -> text("已关闭 · 保留原文", "Disabled · Text retained")
            "needs-review" -> text("需要复核 · 暂不注入", "Needs review · Not injected")
            else -> text("未填写", "Empty")
        }
        val reasons = view.getAsJsonArray("reasons")?.joinToString(" / ") { it.asString } ?: ""
        return "\n$label" + (if (reasons.isNotEmpty()) "\n$reasons" else "")
    }
    private fun renderModels(options: QualLensPreferences.Options) {
        modelDuplicates = ModelDisplay.duplicateNames(options.models)
        modelCards.removeAll()
        if (options.models.isEmpty()) {
            modelCards.addRow(SettingsRow(
                text("还没有模型", "No models yet"),
                text("可新增本地或远端模型，之后在输入区切换。",
                    "Add a local or remote model, then switch in the composer.")))
        }
        options.models.sortedBy { it.id != options.activeModelId }.forEach { item ->
            val active = item.id == options.activeModelId
            val provider = when (QualLensPreferences.providerType(item.endpoint, item.type)) {
                "deepseek" -> text("DeepSeek 官方", "DeepSeek official")
                "openai" -> "OpenAI"
                "anthropic" -> "Anthropic"
                else -> text("OpenAI 兼容 · 本地", "OpenAI-compatible · local")
            }
            val actions = JPanel(WrapLayout().apply { hgap = WorkbenchMetrics.px(4); vgap = WorkbenchMetrics.px(3) }).apply {
                isOpaque = false
                if (!active) add(WorkbenchStyles.button(text("使用模型", "Use model"),
                    "quallens.settings-model-use-${item.id}") { change { activeModelId = item.id } })
                add(WorkbenchStyles.button(text("编辑", "Edit"), "quallens.settings-model-edit-${item.id}") { editModel(item.id) })
                val more = WorkbenchStyles.quiet(WorkbenchStyles.button(text("更多", "More"), "quallens.settings-model-more-${item.id}") {})
                more.addActionListener {
                    JPopupMenu().apply {
                        add(JMenuItem(text("删除模型", "Delete model")).apply {
                            addActionListener {
                                if (JOptionPane.showConfirmDialog(this@PreferencesPanel,
                                        text("删除「${ModelDisplay.primary(item)}」的配置？", "Delete the configuration for ${ModelDisplay.primary(item)}?"),
                                        text("删除模型", "Delete model"), JOptionPane.OK_CANCEL_OPTION) == JOptionPane.OK_OPTION) {
                                    change { models.removeIf { it.id == item.id }; if (activeModelId == item.id) activeModelId = "" }
                                }
                            }
                        })
                    }.show(more, 0, more.height)
                }
                add(more)
            }
            val description = listOfNotNull(text("当前模型", "Active").takeIf { active }, provider,
                ModelDisplay.secondary(item).takeIf { ModelDisplay.primary(item).lowercase() in modelDuplicates })
                .filter { it.isNotBlank() }.distinct().joinToString(" · ")
            modelCards.addRow(SettingsRow(ModelDisplay.primary(item), description, actions).apply {
                name = "quallens.settings-model-card-${item.id}"
                accessibleContext.accessibleName = if (active)
                    text("${ModelDisplay.primary(item)} · 当前模型", "${ModelDisplay.primary(item)} · Active model")
                    else ModelDisplay.primary(item)
            })
        }
        modelCards.revalidate(); modelCards.repaint()
    }
    fun status(value: String) { settingsStatus.text = value; settingsStatus.isVisible = value.isNotEmpty() }
    fun busy(message: String) { busyCount++; progress.start(message) }
    fun idle() { busyCount = (busyCount - 1).coerceAtLeast(0); if (busyCount == 0) progress.stop() }
    fun showDefaultRules(result: JsonObject) {
        val name = result.get("name")?.asString ?: "harmonyos-default.md"
        val content = result.get("text")?.asString.orEmpty()
        JOptionPane.showMessageDialog(this,
            JBScrollPane(WorkbenchHtmlPane().apply {
                this.text = WorkbenchStyles.html(TaskCommand.markdown(content))
                caretPosition = 0
                accessibleContext.accessibleName = text("默认规则正文", "Default rules content")
            }).apply { preferredSize = JBUI.size(560, 390) }, name, JOptionPane.PLAIN_MESSAGE)
    }

    private fun field(form: JPanel, label: String, editor: JTextField) {
        form.add(WorkbenchStyles.label(label, -1).apply { foreground = WorkbenchStyles.muted })
        form.add(Box.createVerticalStrut(WorkbenchMetrics.px(4)))
        form.add(fullWidth(JPanel(BorderLayout()).apply { isOpaque = false; add(editor) }))
        editor.accessibleContext.accessibleName = label
        gap(form)
    }
    private fun choice(form: JPanel, label: String, editor: JComboBox<*>) {
        form.add(WorkbenchStyles.label(label, -1).apply { foreground = WorkbenchStyles.muted })
        form.add(Box.createVerticalStrut(WorkbenchMetrics.px(4)))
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
        isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS); border = WorkbenchMetrics.inset(4)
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
        val providerChoice = JComboBox(modelPresets.toTypedArray()).apply {
            name = "quallens.settings-model-provider"; font = WorkbenchStyles.font(12f)
            maximumRowCount = 6
            val match = if (endpoint.text.isBlank()) modelPresets.indexOfFirst { it.id == "custom" }
                else modelPresets.indexOfFirst { it.endpoint == endpoint.text }
            selectedIndex = (if (match >= 0) match else modelPresets.indexOfFirst { it.id == "custom" }).coerceAtLeast(0)
        }
        val description = WorkbenchStyles.note("")
        val auth = WorkbenchStyles.note("").apply { name = "quallens.settings-model-auth" }
        var custom = focusUrl || endpoint.text.isEmpty() || modelPresets.none { it.endpoint == endpoint.text }
        fun describeProvider() {
            description.text = if (custom) text("选择接口协议，填写 API 基础地址与模型目录。",
                "Choose an API protocol, base address and model catalog.")
            else text("从内置服务选择提供商；模型仍在统一目录中管理。",
                "Select a built-in provider; models remain in the shared catalog.")
            auth.text = if (protocol.selectedItem == "deepseek")
                text("API 密钥 · 环境认证\n使用 DEEPSEEK_API_KEY 或 macOS 钥匙串 io.quallens.deepseek / default。\n测试连接时才校验认证；密钥不保存在工程中。",
                    "API key · Environment authentication\nUse DEEPSEEK_API_KEY or macOS Keychain io.quallens.deepseek / default.\nAuthentication is checked only on connection tests. Keys are not stored in the project.")
            else if (protocol.selectedItem == "local") text("本机接口 · 默认无需认证；需要认证时选择凭据来源。",
                "Local API · No authentication by default; select a credential source when required.")
            else {
                val keyName = if (protocol.selectedItem == "anthropic") "ANTHROPIC_API_KEY" else "OPENAI_API_KEY"
                val uri = runCatching { java.net.URI(endpoint.text.trim()) }.getOrNull()
                val host = uri?.host
                val official = (protocol.selectedItem == "anthropic" && host == "api.anthropic.com" ||
                    protocol.selectedItem == "openai" && host == "api.openai.com") &&
                    (uri?.port == -1 || uri?.port == 443)
                if (official) text("远端官方接口 · 默认读取 $keyName。\n凭据将发送至 $host；只填写凭据引用名称，不填写 Key。",
                    "Remote official API · Defaults to $keyName.\nCredentials are sent to $host; enter a credential reference name, never a key.")
                else text("自定义远端接口 · 必须显式选择环境变量或钥匙串凭据。\n凭据将发送至 ${host ?: "所填地址"}；只填写凭据引用名称，不填写 Key。",
                    "Custom remote API · Select an environment or Keychain credential explicitly.\nCredentials are sent to ${host ?: "the configured address"}; enter a credential reference name, never a key.")
            }
            credentialName.isEnabled = authSource.selectedIndex != 0
            form.revalidate(); form.repaint()
        }
        form.add(description); gap(form)
        choice(form, text("服务商", "Provider"), providerChoice)
        field(form, text("API 地址", "API address"), endpoint)
        providerChoice.addActionListener {
            val next = providerChoice.selectedItem as ModelPreset
            if (next.id != "custom") {
                if (endpoint.text.trim() != next.endpoint) {
                    authSource.selectedIndex = 0
                    credentialName.text = ""
                }
                endpoint.text = next.endpoint
                if (next.name.isNotEmpty()) modelName.text = next.name
                model.text = next.model
                protocol.selectedItem = QualLensPreferences.providerType(next.endpoint, next.protocol)
            }
            custom = next.id == "custom"
            describeProvider()
        }
        protocol.addActionListener { describeProvider() }
        authSource.addActionListener { if (authSource.selectedIndex == 0) credentialName.text = ""; describeProvider() }
        describeProvider()
        endpoint.document.addDocumentListener(object : DocumentListener {
            override fun insertUpdate(e: DocumentEvent) { describeProvider() }
            override fun removeUpdate(e: DocumentEvent) { describeProvider() }
            override fun changedUpdate(e: DocumentEvent) { describeProvider() }
        })
        form.add(SettingsSection(text("模型", "Model"), ""))
        val modelEntry = dialogForm().apply {
            field(this, text("模型 ID", "Model ID"), model)
            field(this, text("显示名称", "Display name"), modelName)
        }
        form.add(fullWidth(modelEntry))
        form.add(activeModel); gap(form)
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
        choice(advanced, text("接口协议", "API protocol"), protocol)
        choice(advanced, text("认证来源", "Credential source"), authSource)
        field(advanced, text("凭据引用名称", "Credential reference"), credentialName)
        advanced.add(auth); gap(advanced)
        choice(advanced, text("原生工具调用", "Native tool calling"), toolsChoice)
        choice(advanced, text("推理档位", "Reasoning level"), reasoningChoice)
        contextTokens.text = item?.contextTokens?.toString().orEmpty()
        field(advanced, text("上下文窗口（可选）", "Context window (optional)"), contextTokens)
        field(advanced, text("最大输出 token 数（可选）", "Maximum output tokens (optional)"), output)
        advanced.add(WorkbenchStyles.note(text("留空使用任务默认值。当前仅支持文本输入。",
            "Leave blank for task defaults. Text inputs only.")))
        var expanded = false
        val expand = WorkbenchStyles.quiet(WorkbenchStyles.button(text("高级设置", "Advanced settings"),
            "quallens.settings-model-expand") { })
        expand.addActionListener {
            expanded = !expanded
            advanced.isVisible = expanded
            expand.text = if (expanded) text("收起高级设置", "Hide advanced settings") else text("高级设置", "Advanced settings")
            expand.toolTipText = expand.text
            expand.accessibleContext.accessibleName = expand.text
            form.revalidate(); form.repaint()
        }
        advanced.isVisible = false
        form.add(actions(expand))
        form.add(fullWidth(advanced)); gap(form)
        val explicit = item?.tools != null || item?.reasoningCapability != null || item?.contextTokens != null
        advanced.add(WorkbenchStyles.note(text(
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
        fun invalidateProbe() { probeRevision++; probeStatus.text = "" }
        val probeEditors = listOf(endpoint, model, credentialName, contextTokens, output)
        val probeListener = object : DocumentListener {
            override fun insertUpdate(e: DocumentEvent) = invalidateProbe()
            override fun removeUpdate(e: DocumentEvent) = invalidateProbe()
            override fun changedUpdate(e: DocumentEvent) = invalidateProbe()
        }
        probeEditors.forEach { it.document.addDocumentListener(probeListener) }
        listOf(protocol, authSource, toolsChoice, reasoningChoice).forEach { it.addActionListener { invalidateProbe() } }
        val probeButton = WorkbenchStyles.button(text("测试连接", "Test connection"), "quallens.settings-model-probe") { }
        probeButton.addActionListener {
            val selected = runCatching { dialogModel() }
            val revision = ++probeRevision
            if (selected.isFailure) { probeStatus.text = selected.exceptionOrNull()?.message } else {
                probeButton.isEnabled = false
                probeStatus.text = text("正在测试连接…", "Testing connection…")
                val request = runCatching { probe(AgentConfigCodec.provider(selected.getOrThrow())) }
                    .getOrElse { java.util.concurrent.CompletableFuture.failedFuture(it) }
                request.whenComplete { result, failure ->
                    SwingUtilities.invokeLater {
                        probeButton.isEnabled = true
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
        }
        form.add(actions(probeButton))
        form.add(probeStatus)
        form.add(WorkbenchStyles.note(text("选用远端模型后，脱敏上下文会发送至所选 HTTPS 服务。认证引用与能力参数随模型保存；密钥不保存在工程中。\nAnthropic 当前支持文本和工具调用，不支持签名推理续接。",
            "Selecting a remote model sends redacted context to the chosen HTTPS service. Credential references and capabilities are saved with the model; keys are not stored in the project.\nAnthropic supports text and tool calls; signed thinking replay is unavailable.")))
        try {
            showEditor("model", when {
                id != null -> text("编辑模型", "Edit model")
                focusUrl -> text("按 URL 添加模型", "Add model by URL")
                else -> text("添加模型", "Add model")
            }, form, if (focusUrl) endpoint else if (id == null && !custom) providerChoice else modelName) {
                state.proposeModel(dialogModel(), activeModel.isSelected)
            }
        } finally {
            probeRevision++
            probeEditors.forEach { it.document.removeDocumentListener(probeListener) }
        }
        val edited = state.snapshot().models.firstOrNull { next ->
            if (id == null) options.models.none { it.id == next.id } else next.id == id
        }
        edited?.let { modelChoice.selectedItem = it }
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
    private fun editContext(id: String, title: String, editor: JBTextArea) {
        if (dialogOpen) return
        val options = state.snapshot()
        val global = id == "global-memory"
        editor.text = if (global) options.globalMemory else options.memory
        editor.accessibleContext.accessibleName = title
        val form = dialogForm()
        form.add(JBScrollPane(editor).apply {
            preferredSize = JBUI.size(420, 220)
            horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
        })
        gap(form); form.add(WorkbenchStyles.note(if (global) text("最多 64 KiB（UTF-8），保存后写入 ~/.agents/AGENTS.md。",
            "Up to 64 KiB (UTF-8). Saved to ~/.agents/AGENTS.md.") else text("最多 16 KiB（UTF-8），取消不会修改内容。",
            "Up to 16 KiB (UTF-8). Cancel leaves the content unchanged.")))
        showEditor(id, title, form, editor) {
            val next = state.snapshot()
            if (global) next.copy(globalMemory = editor.text) else next.copy(memory = editor.text)
        }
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
                        if (id != "memory") preferredSize = Dimension(WorkbenchMetrics.px(420), preferredSize.height)
                    }
                    form.border = WorkbenchMetrics.inset(18)
                    val surface = object : WorkbenchSurface(16, false), Scrollable {
                        override fun getPreferredScrollableViewportSize() = preferredSize
                        override fun getScrollableTracksViewportWidth() = true
                        override fun getScrollableTracksViewportHeight() = false
                        override fun getScrollableUnitIncrement(r: Rectangle, orientation: Int, direction: Int) = WorkbenchMetrics.px(20)
                        override fun getScrollableBlockIncrement(r: Rectangle, orientation: Int, direction: Int) = maxOf(WorkbenchMetrics.px(20), r.height - WorkbenchMetrics.px(20))
                    }.apply {
                        layout = BorderLayout(); background = WorkbenchStyles.card; border = WorkbenchMetrics.inset()
                        add(form)
                    }
                    return JBScrollPane(surface).apply {
                        name = "quallens.settings-model-scroll"; border = WorkbenchMetrics.inset()
                        viewport.isOpaque = false; isOpaque = false
                        horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
                        verticalScrollBar.unitIncrement = WorkbenchMetrics.px(20)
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
        generateSequence(failure) { it.cause }.filterIsInstance<SettingsSaveFailure>().firstOrNull()?.let { return it.message.orEmpty() }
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
        "项目记忆最多 16 KiB" -> text("项目记忆最多 16 KiB", "Project memory is limited to 16 KiB.")
        "项目记忆含无效字符" -> text("项目记忆含无效字符", "Project memory contains an invalid character.")
        "全局记忆最多 64 KiB" -> text("全局记忆最多 64 KiB", "Global memory is limited to 64 KiB.")
        "全局记忆含无效字符" -> text("全局记忆含无效字符", "Global memory contains an invalid character.")
        "记忆预算必须是 standard/compact/minimal" -> text("记忆预算必须是 standard/compact/minimal", "Memory budget must be standard, compact or minimal.")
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
        // 文本在页面可见后才变长时，窄窗布局需要再测量一次行高；异步执行避免在
        // 当前布局/渲染过程中触发 validateTree。
        SwingUtilities.invokeLater {
            generalProject.revalidate()
            generalProject.parent?.revalidate()
        }
    }

    private fun renderContextSources(snapshot: JsonObject?) {
        val files = snapshot?.getAsJsonObject("projectFiles")
        val budget = snapshot?.getAsJsonObject("budget")
        val entries = files?.getAsJsonArray("files")?.toList().orEmpty()
        contextSources.text = if (entries.isEmpty()) {
            text("未发现工程约定文件。", "No project convention files found.")
        } else {
            text("已加载 ${entries.size} 项工程约定", "Loaded ${entries.size} project conventions") +
                " · ${budget?.get("usedBytes")?.asInt ?: 0} / ${budget?.get("limitBytes")?.asInt ?: 16384} " +
                text("字节", "bytes") +
                if (budget?.get("truncated")?.asBoolean == true) text(" · 已按预算裁剪", " · Budget applied") else ""
        }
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
