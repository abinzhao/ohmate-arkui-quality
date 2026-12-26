package io.quallens.ui

import com.intellij.ui.components.JBList
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextArea
import com.intellij.util.ui.JBUI
import io.quallens.service.QualLensPreferences
import java.awt.*
import java.awt.event.*
import javax.swing.*
import javax.swing.event.DocumentEvent
import javax.swing.event.DocumentListener
import javax.swing.plaf.basic.BasicComboBoxUI
import javax.swing.plaf.basic.BasicComboPopup
import javax.swing.plaf.basic.ComboPopup

private data class Suggestion(val label: String, val value: String, val file: Boolean = false) {
    override fun toString() = label
}

class ComposerPanel @JvmOverloads constructor(private val submit: () -> Unit, private val files: (String, (List<String>) -> Unit) -> Unit,
                    private val referenceFile: (String) -> Unit, private val removeReference: () -> Unit,
                    selectModel: (String) -> Unit,
                    private val cancel: () -> Unit = {},
                    projectMenu: (JComponent) -> Unit = {},
                    moreMenu: (JComponent) -> Unit = {},
                    importAttachment: () -> Unit = {},
                    private val compactContext: () -> Unit = {}) : JPanel(BorderLayout(0, JBUI.scale(8))) {
    private val draft = ComposerDraft()
    private var modelDuplicates: Set<String> = emptySet()
    private var configuredModels = emptyList<QualLensPreferences.ModelOptions>()
    private var reasoningModelId = ""
    var reasoningOverride: String? = null; private set
    private var contextModel: QualLensPreferences.ModelOptions? = null
    private var contextUsage: com.google.gson.JsonObject? = null
    private var focusWithin = false
    private val contextIcon = JLabel(WorkbenchIcons.get("panel", 12, WorkbenchStyles.tertiary)).apply {
        name = "quallens.context-icon"
    }
    private var contextGroup: JPanel? = null
    private val card = object : JPanel(BorderLayout(0, 6)) {
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            val arc = WorkbenchMetrics.radiusCard
            copy.color = WorkbenchStyles.field
            copy.fillRoundRect(0, 0, width, height, arc, arc)
            copy.color = if (focusWithin) WorkbenchStyles.accent else WorkbenchStyles.line
            copy.stroke = BasicStroke(com.intellij.ui.scale.JBUIScale.scale(if (focusWithin) 1.5f else 1f))
            copy.drawRoundRect(0, 0, width - 1, height - 1, arc, arc)
            copy.dispose()
        }
    }.apply {
        name = "quallens.composer-card"; isOpaque = false; border = WorkbenchMetrics.inset(11, 12, 9, 12)
    }
    var draftRevision = 0L; private set
    private var active = false
    private var activeAgent = false
    private var sending = false
    private var designBriefVisible = false
    private var lastActive = false
    private var lastContextText = ""
    private var placeholderText = WorkbenchText.text(
        "直接与当前模型对话，/ 选择任务，@ 引用文件…",
        "Chat with the selected model, / for tasks, @ for files…")
    private val placeholder = object : JLabel() {
        override fun updateUI() { super.updateUI(); font = WorkbenchStyles.font(13f) }
    }.apply {
        name = "quallens.placeholder"; font = WorkbenchStyles.font(13f); foreground = WorkbenchStyles.tertiary
        isOpaque = false; isFocusable = false; isRequestFocusEnabled = false
    }
    val command = object : JBTextArea(2, 0) {
        override fun updateUI() {
            super.updateUI(); font = WorkbenchStyles.font(13f)
            // macOS Darcula installs caret-up/down in the local map on every UI update.
            // The composer actions exist only after construction has installed its bindings.
            if (actionMap.get("quallens.previous") != null)
                inputMap.put(KeyStroke.getKeyStroke(KeyEvent.VK_UP, 0), "quallens.previous")
            if (actionMap.get("quallens.next") != null)
                inputMap.put(KeyStroke.getKeyStroke(KeyEvent.VK_DOWN, 0), "quallens.next")
        }
    }.apply {
        name = "quallens.command"; lineWrap = true; wrapStyleWord = true
        accessibleContext.accessibleName = WorkbenchText.text("质量任务命令", "Quality task command")
        toolTipText = WorkbenchText.text("/ 选择命令 · @ 选择文件 · Enter 发送 · Shift+Enter 换行", "/ commands · @ files · Enter sends · Shift+Enter new line")
        emptyText.text = ""
        accessibleContext.accessibleDescription = placeholderText
        isOpaque = false; foreground = WorkbenchStyles.text; caretColor = WorkbenchStyles.accent
        font = WorkbenchStyles.font(13f); border = JBUI.Borders.empty(2, 4)
        add(placeholder)
        placeholder.addMouseListener(object : MouseAdapter() {
            override fun mousePressed(e: MouseEvent) { requestFocusInWindow() }
        })
    }
    val choices = TaskCommand.choices
    val task = JComboBox(choices.keys.toTypedArray()).apply { name = "quallens.task-choice" }
    private val sendIcon = WorkbenchIcons.get("arrow-up", 16, WorkbenchStyles.onAccent)
    private val disabledSendIcon by lazy { WorkbenchIcons.get("arrow-up", 16, WorkbenchStyles.tertiary) }
    private val stopIcon by lazy { WorkbenchIcons.get("stop", 12, WorkbenchStyles.onAccent) }
    val send = WorkbenchStyles.primary(WorkbenchStyles.icon(sendIcon,
        WorkbenchText.text("发送 · Enter", "Send · Enter"), "quallens.execute") { primaryAction() }).apply {
        putClientProperty("quallens.idle-primary", true); putClientProperty("quallens.compact", Dimension(32, 32))
        border = JBUI.Borders.empty()
    }
    /** 发送与停止共用一个主操作按钮；运行中只切换图标、名称和动作。 */
    val stop: JButton get() = send
    private fun primaryAction() { if (active) cancel() else submit() }
    /** 输入区工具条：附件、/ 任务、@ 文件在左侧；模型下拉与发送在右侧。 */
    private val attach = WorkbenchStyles.icon(WorkbenchIcons.get("attachment", 14, WorkbenchStyles.muted),
        WorkbenchText.text("导入文本/Markdown/日志或图片（文本≤16 KiB，图片≤3 MiB）",
            "Import text/Markdown/log or an image (text ≤16 KiB, image ≤3 MiB)"), "quallens.attach") {}
        .apply { putClientProperty("quallens.compact", Dimension(28, 28)); border = JBUI.Borders.empty() }
    private val slash = glyphButton("/", WorkbenchText.text("任务命令", "Task commands"), "quallens.slash")
    private val mention = glyphButton("@", WorkbenchText.text("引用工程文件", "Reference a project file"), "quallens.mention")
    /** 范围 chip：显示分析范围（当前工程 / 所选产品），点击打开范围菜单。 */
    val scope = WorkbenchStyles.button(WorkbenchText.text("当前工程", "This project"), "quallens.project-scope") { projectMenu(scopeAnchor()) }.apply {
        icon = WorkbenchIcons.get("folder", 12, WorkbenchStyles.accent); iconTextGap = JBUI.scale(5)
        putClientProperty("quallens.outline", true)
        foreground = WorkbenchStyles.text; font = WorkbenchStyles.font(11f); border = JBUI.Borders.empty(5, 8)
        toolTipText = WorkbenchText.text("分析范围：当前工程与产品", "Scope: this project and product")
    }
    private fun scopeAnchor(): JComponent = scope
    val context = WorkbenchStyles.label("", -3).apply { isVisible = false; foreground = WorkbenchStyles.muted }
    val reference = WorkbenchStyles.label("", -3).apply { name = "quallens.reference"; foreground = WorkbenchStyles.accent }
    private val commandTag = WorkbenchStyles.label("", -2, true).apply { foreground = WorkbenchStyles.accent }
    private val tags = JPanel(WrapLayout().apply { hgap = JBUI.scale(4); vgap = JBUI.scale(3) }).apply {
        name = "quallens.selected-tags"; isOpaque = false; isVisible = false
    }
    // 图三/需求：命令与正文同一行展示；命令只显示中文描述，原始标识保留在提示中。
    private val commandChip = chip(commandTag, "quallens.remove-command") {
        draft.removeCommand(); task.selectedIndex = -1; updateTags()
    }
    private val commandHost = JPanel(BorderLayout()).apply {
        isOpaque = false; add(commandChip, BorderLayout.NORTH)
    }
    private val fileChip = chip(reference, "quallens.remove-reference") { clearReference() }
    var attachment: io.quallens.service.TextAttachment? = null; private set
    var imageAttachment: io.quallens.service.ImageAttachment? = null; private set
    private val attachmentLabel = WorkbenchStyles.label("", -2)
    private val attachmentChip = chip(attachmentLabel, "quallens.remove-attachment") { attach(null) }
    private val imageLabel = WorkbenchStyles.label("", -2)
    private val imageChip = chip(imageLabel, "quallens.remove-image") { attachImage(null) }
    private fun modelLabel(item: Any?): String =
        ModelDisplay.trigger(item as? QualLensPreferences.ModelOptions, modelDuplicates)
    private fun modelRow(value: Any?, selected: Boolean): JComponent {
        val item = value as? QualLensPreferences.ModelOptions
        val noModel = item == null || item.id.isEmpty()
        val name = if (noModel) WorkbenchText.text("未选择模型", "Select a model") else ModelDisplay.primary(item)
        val id = if (noModel) null else ModelDisplay.secondary(item)
        val label = JLabel(name).apply {
            font = WorkbenchStyles.font(12f, !noModel)
            foreground = if (noModel) WorkbenchStyles.muted else WorkbenchStyles.text
        }
        val details = listOfNotNull(id, item?.takeUnless { noModel }?.let(ModelDisplay::provider),
            item?.takeUnless { noModel }?.let { ModelDisplay.distinction(it, configuredModels) }).joinToString(" · ")
        val line = JPanel(BorderLayout(0, JBUI.scale(3))).apply {
            isOpaque = false
            add(label, BorderLayout.NORTH)
            if (details.isNotEmpty()) add(JLabel(details).apply {
                font = WorkbenchStyles.font(11f); foreground = WorkbenchStyles.muted
            }, BorderLayout.CENTER)
        }
        val current = item?.id.orEmpty() == (model.selectedItem as? QualLensPreferences.ModelOptions)?.id.orEmpty()
        return JPanel(BorderLayout(JBUI.scale(8), 0)).apply {
            isOpaque = true
            background = if (selected) WorkbenchStyles.selection else WorkbenchStyles.surface
            border = JBUI.Borders.empty(8, 10)
            add(line, BorderLayout.CENTER)
            add(JLabel(if (current) "✓" else " ").apply {
                foreground = WorkbenchStyles.accent
                preferredSize = JBUI.size(16, 16)
            }, BorderLayout.EAST)
            accessibleContext.accessibleName = listOf(name, details,
                if (current) WorkbenchText.text("当前模型", "Current selection") else "").filter(String::isNotBlank).joinToString(" · ")
        }
    }
    /** 首次布局就按可用屏幕计算，保持 ComboBox 原生键盘导航和关闭逻辑。 */
    private inner class ModelPopup(owner: JComboBox<*>) : BasicComboPopup(owner as JComboBox<Any>) {
        override fun computePopupBounds(px: Int, py: Int, pw: Int, ph: Int): Rectangle {
            var content = JBUI.scale(264)
            val renderer = comboBox.renderer
            for (index in 0 until comboBox.itemCount) {
                val cell = renderer.getListCellRendererComponent(list, comboBox.getItemAt(index), index, false, false)
                content = maxOf(content, cell.preferredSize.width + JBUI.scale(18))
            }
            val gc = comboBox.graphicsConfiguration ?: return super.computePopupBounds(px, py, pw, ph)
            val screen = gc.bounds
            val safe = comboBox.toolkit.getScreenInsets(gc)
            val margin = JBUI.scale(8)
            val left = screen.x + safe.left + margin
            val right = screen.x + screen.width - safe.right - margin
            val target = maxOf(pw, content).coerceAtMost(minOf(JBUI.scale(400), (right - left).coerceAtLeast(1)))
            val anchor = comboBox.locationOnScreen.x
            val x = (anchor + comboBox.width - target).coerceIn(left, maxOf(left, right - target)) - anchor
            return super.computePopupBounds(x, py, target, ph)
        }
    }
    val model = object : JComboBox<QualLensPreferences.ModelOptions>() {
        override fun updateUI() {
            var choicesPopup: ModelPopup? = null
            setUI(object : BasicComboBoxUI() {
                override fun createArrowButton() = WorkbenchStyles.icon(WorkbenchIcons.get("chevron", 10, WorkbenchStyles.tertiary), "", "", {}).apply {
                    isFocusable = false; putClientProperty("quallens.ghost", true)
                }
                override fun createPopup(): ComboPopup = ModelPopup(comboBox).also { choicesPopup = it }
                override fun paintCurrentValueBackground(g: Graphics, bounds: Rectangle, hasFocus: Boolean) {}
                override fun paintCurrentValue(g: Graphics, bounds: Rectangle, hasFocus: Boolean) {
                    // 使用与宽度测量相同的字体，避免宿主 renderer 再应用内边距而提前省略。
                    g.font = comboBox.font
                    g.color = if ((comboBox.selectedItem as? QualLensPreferences.ModelOptions)?.id.isNullOrEmpty())
                        WorkbenchStyles.tertiary else WorkbenchStyles.text
                    val metrics = g.fontMetrics
                    val label = modelLabel(comboBox.selectedItem)
                    val available = (bounds.width - JBUI.scale(4)).coerceAtLeast(0)
                    var visible = label
                    if (metrics.stringWidth(visible) > available) {
                        while (visible.isNotEmpty() && metrics.stringWidth("$visible…") > available) visible = visible.dropLast(1)
                        visible = if (metrics.stringWidth("…") <= available) "$visible…" else ""
                    }
                    g.drawString(visible, bounds.x + JBUI.scale(2), bounds.y + (bounds.height - metrics.height) / 2 + metrics.ascent)
                }
            })
            // Moving the active row must not persist a model before Enter (or a mouse click).
            for ((key, delta) in listOf(KeyEvent.VK_UP to -1, KeyEvent.VK_DOWN to 1, KeyEvent.VK_ENTER to 0)) {
                val stroke = KeyStroke.getKeyStroke(key, 0)
                val input = getInputMap(JComponent.WHEN_ANCESTOR_OF_FOCUSED_COMPONENT)
                val fallback = SwingUtilities.getUIInputMap(this, JComponent.WHEN_ANCESTOR_OF_FOCUSED_COMPONENT)
                    ?.get(stroke)?.let { actionMap.get(it) }
                val action = "quallens.model.keyboard.$key"
                input.put(stroke, action)
                actionMap.put(action, object : AbstractAction() {
                    override fun actionPerformed(event: ActionEvent) {
                        val rows = choicesPopup?.list
                        if (!isPopupVisible || rows == null || rows.model.size == 0) {
                            fallback?.actionPerformed(event)
                            return
                        }
                        if (delta == 0) {
                            if (rows.selectedIndex >= 0) selectedIndex = rows.selectedIndex
                            hidePopup()
                        } else {
                            val next = (rows.selectedIndex + delta).coerceIn(0, rows.model.size - 1)
                            rows.selectedIndex = next
                            rows.ensureIndexIsVisible(next)
                        }
                    }
                })
            }
            font = WorkbenchStyles.font(11.5f)
        }
        override fun paintComponent(g: Graphics) {
            // 模型触发器是唯一的模型选择入口：中性表面 + 描边，避免抢过主操作。
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            val arc = WorkbenchMetrics.radiusControl
            copy.color = if (isPopupVisible) WorkbenchStyles.hover else WorkbenchStyles.card
            copy.fillRoundRect(0, 0, width, height, arc, arc)
            copy.color = if (isFocusOwner) WorkbenchStyles.accent else WorkbenchStyles.line
            copy.stroke = BasicStroke(JBUI.scale(if (isFocusOwner) 1.5f else 1f))
            copy.drawRoundRect(0, 0, width - 1, height - 1, arc, arc)
            super.paintComponent(copy); copy.dispose()
        }
        override fun getPreferredSize(): Dimension {
            val height = JBUI.scale(30)
            val natural = maxOf(JBUI.scale(70), getFontMetrics(font).stringWidth(modelLabel(selectedItem)) + height + JBUI.scale(22))
            return Dimension(minOf(JBUI.scale(180), natural), height)
        }
        override fun getMinimumSize() = JBUI.size(60, 26)
    }.apply {
        name = "quallens.model-choice"; accessibleContext.accessibleName = WorkbenchText.text("选择对话模型", "Choose conversation model")
        maximumRowCount = 7
        font = WorkbenchStyles.font(11.5f); isOpaque = false; border = JBUI.Borders.empty(0, 8, 0, 3)
    }
    val error = WorkbenchStyles.note("").apply { name = "quallens.command-error"; isVisible = false; foreground = WorkbenchStyles.danger }
    private var errorAction: (() -> Unit)? = null
    private val errorActionButton = WorkbenchStyles.quiet(WorkbenchStyles.button(
        "", "quallens.command-error-action") { errorAction?.invoke() }).apply {
        isVisible = false; font = WorkbenchStyles.font(10.5f)
    }
    private val errorRow = JPanel(BorderLayout(JBUI.scale(6), 0)).apply {
        isOpaque = false; isVisible = false
        add(error, BorderLayout.CENTER); add(errorActionButton, BorderLayout.EAST)
    }
    private val inputScroll = JBScrollPane(command).apply {
        border = JBUI.Borders.empty(); isOpaque = false; viewport.isOpaque = false
        horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
    }
    private val inputRow = JPanel(BorderLayout(0, JBUI.scale(6))).apply { isOpaque = false; name = "quallens.inline-input" }
    private val suggestions = JBList(DefaultListModel<Suggestion>()).apply {
        name = "quallens.completions"; isFocusable = false
        selectionMode = ListSelectionModel.SINGLE_SELECTION; font = WorkbenchStyles.font(11.5f)
        background = WorkbenchStyles.surface; selectionBackground = WorkbenchStyles.selection
        visibleRowCount = 7; border = JBUI.Borders.empty(4)
    }
    private val popup = JPopupMenu().apply { isFocusable = false; name = "quallens.completion-popup" }
    private var token: CompletionToken? = null
    private var completing = false
    private var refreshing = false
    private var completionGeneration = 0L
    private var composingText = false
    private var committedAt = 0L
    private val modelOptions = WorkbenchStyles.quiet(WorkbenchStyles.button(
        WorkbenchText.text("上下文", "Context"), "quallens.model-context") { })
    fun resetReasoning() { reasoningOverride = null; updateModelOptions() }
    private fun updateModelOptions() {
        val selected = contextModel
        modelOptions.isVisible = selected != null
        if (selected == null) return
        val maximum = ModelDisplay.contextWindow(selected)
        val prior = contextUsage?.get("estimatedTokens")?.takeUnless { it.isJsonNull }?.asInt ?: 0
        val input = prior + command.text.sumOf { c -> if (c.code in 0x2e80..0x9fff) 4 else 1 } / 4
        val readable = if (input >= 1000) "${(input + 500) / 1000}K" else input.toString()
        val capacity = maximum?.let { if (it == 1_000_000) "1M" else if (it >= 1000) "${it / 1000}K" else it.toString() } ?: "?"
        modelOptions.text = "$readable / $capacity"
        val effort = reasoningOverride ?: selected.reasoning.ifEmpty { WorkbenchText.text("默认", "Default") }
        modelOptions.toolTipText = WorkbenchText.text(
            "预估会话与草稿：$input tokens · 模型窗口：${maximum ?: "未知"} · 思考：$effort",
            "Estimated conversation and draft: $input tokens · Model window: ${maximum ?: "unknown"} · Reasoning: $effort")
        modelOptions.accessibleContext.accessibleName = modelOptions.toolTipText
    }
    private fun showModelOptions() {
        val selected = contextModel ?: return
        val type = QualLensPreferences.providerType(selected.endpoint, selected.type)
        val levels = ModelDisplay.reasoningLevels(type, selected.reasoningCapability)
        JPopupMenu().apply {
            name = "quallens.model-context-menu"
            if (levels.isNotEmpty()) {
                val group = ButtonGroup()
                (listOf("", "off") + levels).forEach { level ->
                    val label = when (level) {
                        "" -> WorkbenchText.text("使用模型默认思考档位", "Use model reasoning default")
                        "off" -> WorkbenchText.text("关闭思考", "Thinking off")
                        else -> level
                    }
                    add(JRadioButtonMenuItem(label, reasoningOverride.orEmpty() == level).apply {
                        name = "quallens.model-reasoning-${level.ifEmpty { "default" }}"
                        group.add(this)
                        addActionListener { reasoningOverride = level.ifEmpty { null }; updateModelOptions() }
                    })
                }
                addSeparator()
            }
            add(JMenuItem(WorkbenchText.text("压缩上下文", "Compact context")).apply {
                name = "quallens.model-context-compact"
                isEnabled = !active
                addActionListener { compactContext() }
            })
        }.show(modelOptions, 0, modelOptions.height)
    }
    init {
        name = "quallens.composer"; isOpaque = false; background = WorkbenchStyles.canvas
        val contextGroup = JPanel(BorderLayout(JBUI.scale(5), 0)).apply {
            name = "quallens.composer-context"; isOpaque = false; isVisible = false
            add(contextIcon, BorderLayout.WEST); add(context, BorderLayout.CENTER)
        }
        this.contextGroup = contextGroup
        // 上下文与范围固定同一行展示，窄窗口下也不拆成两行。
        val metaLeft = JPanel().apply {
            isOpaque = false; alignmentX = 0f
            layout = BoxLayout(this, BoxLayout.X_AXIS)
            add(contextGroup); add(Box.createHorizontalStrut(JBUI.scale(8))); add(scope)
        }
        val metaRow = JPanel(BorderLayout()).apply {
            name = "quallens.composer-meta"; isOpaque = false
            border = JBUI.Borders.empty(0, 2, 0, 2)
            add(metaLeft, BorderLayout.WEST)
            add(modelOptions, BorderLayout.EAST)
        }
        modelOptions.isVisible = false
        modelOptions.addActionListener { showModelOptions() }
        add(metaRow, BorderLayout.NORTH)

        val tagAndDesign = JPanel(BorderLayout()).apply {
            isOpaque = false
            add(tags, BorderLayout.NORTH)
        }
        inputRow.add(tagAndDesign, BorderLayout.NORTH); inputRow.add(commandHost, BorderLayout.WEST)
        inputRow.add(inputScroll, BorderLayout.CENTER)
        // 输入区工具条：左侧附件 / 命令 / 文件，右侧模型下拉与发送；窄宽度时模型单独占一行。
        val leading = listOf<JComponent>(attach, slash, mention)
        val toolGap = { JBUI.scale(2) }
        val trailingGap = { JBUI.scale(6) }
        val bottom = object : JPanel(null) {
            private fun trailingWidth() = send.preferredSize.width + trailingGap()
            private fun visibleLeading(): List<JComponent> = leading.filter { it.isVisible }
            private fun separateModelRow(available: Int): Boolean {
                val readable = minOf(model.preferredSize.width,
                    model.getFontMetrics(model.font).stringWidth(modelLabel(model.selectedItem)) + model.preferredSize.height + JBUI.scale(20))
                val visible = visibleLeading()
                val controls = visible.sumOf { it.preferredSize.width } + toolGap() * visible.size + trailingWidth() + JBUI.scale(12)
                return available < readable + controls
            }
            override fun getPreferredSize(): Dimension {
                val owner = parent
                val available = (owner?.width ?: width) - (owner?.insets?.left ?: 0) -
                    (owner?.insets?.right ?: 0) - insets.left - insets.right
                val actionsHeight = (leading + send).filter { it.isVisible }.maxOfOrNull { it.preferredSize.height } ?: 0
                val height = if (separateModelRow(available)) actionsHeight + model.preferredSize.height + JBUI.scale(6)
                    else maxOf(model.preferredSize.height, actionsHeight)
                return Dimension(0, height + insets.top + insets.bottom)
            }
            override fun doLayout() {
                val padding = insets
                val right = width - padding.right
                val visible = visibleLeading()
                val availableWidth = right - padding.left
                val separate = separateModelRow(availableWidth)
                val rowTop = padding.top + if (separate) model.preferredSize.height + JBUI.scale(6) else 0
                val rowHeight = height - rowTop - padding.bottom
                fun place(component: JComponent, x: Int, width: Int = component.preferredSize.width) = component.setBounds(
                    x, rowTop + (rowHeight - component.preferredSize.height) / 2, width.coerceAtLeast(0), component.preferredSize.height)
                var trailing = right - send.preferredSize.width
                place(send, trailing)
                var x = padding.left
                visible.forEach { component -> place(component, x); x += component.preferredSize.width + toolGap() }
                val modelRight = if (separate) right else trailing - trailingGap()
                val available = if (separate) right - padding.left else modelRight - (x - toolGap()) - JBUI.scale(8)
                val modelWidth = minOf(model.preferredSize.width, available.coerceAtLeast(0))
                model.setBounds(modelRight - modelWidth, if (separate) padding.top else rowTop + (rowHeight - model.preferredSize.height) / 2,
                    modelWidth, model.preferredSize.height)
            }
        }.apply {
            isOpaque = false
            border = JBUI.Borders.emptyTop(9)
        }
        model.background = WorkbenchStyles.field
        model.foreground = WorkbenchStyles.muted
        model.toolTipText = WorkbenchText.text("本地规则 · 扫描与文档无需模型", "Local rules · scans and docs need no model")
        leading.forEach(bottom::add); bottom.add(model)
        bottom.add(send)
        card.add(errorRow, BorderLayout.NORTH)
        card.add(inputRow, BorderLayout.CENTER)
        card.add(bottom, BorderLayout.SOUTH)
        add(card, BorderLayout.CENTER)
        attach.addActionListener { importAttachment() }
        attach.accessibleContext.accessibleName = WorkbenchText.text("导入日志或文本副本", "Import a log or text copy")
        tags.add(fileChip); tags.add(attachmentChip); updateTags()
        model.addActionListener { if (!refreshing) selectModel((model.selectedItem as? QualLensPreferences.ModelOptions)?.id ?: "") }
        model.renderer = ListCellRenderer { _, value, _, selected, _ -> modelRow(value, selected) }
        popup.add(JBScrollPane(suggestions).apply {
            border = JBUI.Borders.empty(); horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
        })
        suggestions.addMouseListener(object : MouseAdapter() {
            override fun mouseReleased(e: MouseEvent) {
                val i = suggestions.locationToIndex(e.point)
                if (i >= 0 && suggestions.getCellBounds(i, i).contains(e.point)) { suggestions.selectedIndex = i; acceptCompletion() }
            }
        })
        suggestions.addListSelectionListener { event ->
            if (!event.valueIsAdjusting && popup.isVisible) updateCompletionDescription()
        }
        popup.addPopupMenuListener(object : javax.swing.event.PopupMenuListener {
            override fun popupMenuWillBecomeVisible(e: javax.swing.event.PopupMenuEvent) { updateCompletionDescription() }
            override fun popupMenuWillBecomeInvisible(e: javax.swing.event.PopupMenuEvent) {
                command.accessibleContext.accessibleDescription = placeholderText
            }
            override fun popupMenuCanceled(e: javax.swing.event.PopupMenuEvent) {}
        })
        command.document.addDocumentListener(object : DocumentListener {
            override fun insertUpdate(e: DocumentEvent) = changed()
            override fun removeUpdate(e: DocumentEvent) = changed()
            override fun changedUpdate(e: DocumentEvent) = changed()
            private fun changed() {
                draftRevision++
                resizeInput(); updatePlaceholder(); updateSend(); updateModelOptions()
                SwingUtilities.invokeLater { if (!completing) complete() }
            }
        })
        command.addCaretListener { if (!completing) SwingUtilities.invokeLater { complete() } }
        command.addFocusListener(object : FocusAdapter() {
            override fun focusLost(e: FocusEvent) { popup.isVisible = false }
            override fun focusGained(e: FocusEvent) { token = null; complete() }
        })
        val focus = object : FocusAdapter() {
            override fun focusGained(e: FocusEvent) { focusWithin = true; card.repaint() }
            override fun focusLost(e: FocusEvent) {
                focusWithin = e.oppositeComponent?.let { SwingUtilities.isDescendingFrom(it, this@ComposerPanel) } == true
                card.repaint()
            }
        }
        listOf(command, model, send, scope, attach, slash, mention).forEach { it.addFocusListener(focus) }
        command.addInputMethodListener(object : InputMethodListener {
            override fun inputMethodTextChanged(event: InputMethodEvent) {
                composingText = event.text?.let { it.endIndex - it.beginIndex > event.committedCharacterCount } == true
                if (composingText) {
                    completionGeneration++; token = null; popup.isVisible = false
                }
                // Some IMEs commit before Swing dispatches the Enter that selected a candidate.
                if (event.committedCharacterCount > 0) committedAt = System.nanoTime()
                updatePlaceholder()
            }
            override fun caretPositionChanged(event: InputMethodEvent) {}
        })
        listOf(InputEvent.META_DOWN_MASK, InputEvent.CTRL_DOWN_MASK).forEach {
            command.inputMap.put(KeyStroke.getKeyStroke(KeyEvent.VK_ENTER, it), "quallens.execute")
        }
        bind("quallens.execute") { if (canSend()) { popup.isVisible = false; submit() } }
        for ((key, id, delta) in listOf(Triple(KeyEvent.VK_UP, "quallens.previous", -1), Triple(KeyEvent.VK_DOWN, "quallens.next", 1))) {
            val original = command.inputMap.get(KeyStroke.getKeyStroke(key, 0))
            command.inputMap.put(KeyStroke.getKeyStroke(key, 0), id)
            bind(id) {
                if (popup.isVisible) {
                    suggestions.selectedIndex = (suggestions.selectedIndex + delta).coerceIn(0, suggestions.model.size - 1)
                    suggestions.ensureIndexIsVisible(suggestions.selectedIndex)
                } else command.actionMap.get(original)?.actionPerformed(ActionEvent(command, 0, id))
            }
        }
        val enter = command.inputMap.get(KeyStroke.getKeyStroke(KeyEvent.VK_ENTER, 0))
        for (mask in listOf(InputEvent.SHIFT_DOWN_MASK, InputEvent.ALT_DOWN_MASK))
            command.inputMap.put(KeyStroke.getKeyStroke(KeyEvent.VK_ENTER, mask), enter)
        command.inputMap.put(KeyStroke.getKeyStroke(KeyEvent.VK_ENTER, 0), "quallens.accept")
        bind("quallens.accept") {
            if (canSend()) { if (popup.isVisible) acceptCompletion() else submit() }
        }
        command.inputMap.put(KeyStroke.getKeyStroke(KeyEvent.VK_ESCAPE, 0), "quallens.dismiss")
        bind("quallens.dismiss") {
            if (popup.isVisible || token != null) {
                completionGeneration++; token = null; popup.isVisible = false
            } else {
                SwingUtilities.getAncestorOfClass(WorkbenchPanel::class.java, this)?.let { (it as WorkbenchPanel).back() }
            }
        }
        addComponentListener(object : ComponentAdapter() { override fun componentResized(e: ComponentEvent) { resizeInput() } })
        resizeInput()
    }
    private fun glyphButton(glyph: String, tip: String, id: String) =
        WorkbenchStyles.button(glyph, id) { insertSymbol(glyph) }.apply {
            font = Font(Font.MONOSPACED, Font.PLAIN, WorkbenchStyles.font(13f).size)
            border = JBUI.Borders.empty()
            foreground = WorkbenchStyles.muted; toolTipText = tip; getAccessibleContext().accessibleName = tip
            putClientProperty("quallens.ghost", true); putClientProperty("quallens.compact", Dimension(28, 28))
        }
    fun designMode(): Boolean = draft.command == "/design"
    /** UI 设计需求卡页面显示时，输入区上方仍保留 UI 设计上下文标签。 */
    fun setDesignBriefVisible(value: Boolean) {
        if (designBriefVisible == value) return
        designBriefVisible = value
        applyContext()
    }
    private fun applyContext() {
        val visible = lastActive || designBriefVisible
        context.isVisible = visible; contextGroup?.isVisible = visible
        if (designBriefVisible && !lastActive) {
            context.text = WorkbenchText.text("UI 设计", "UI design")
            context.toolTipText = WorkbenchText.text("UI 设计需求卡", "UI design brief")
        } else {
            context.text = lastContextText.take(24)
            context.toolTipText = lastContextText
        }
    }
    fun designOptions(): DesignComposerOptions = draft.designOptions.copy(
        devices = draft.designOptions.devices.toMutableList())
    /** UI 设计需求卡与输入区共享同一份设计参数；卡片修改后立即同步，自由输入也沿用。 */
    fun updateDesignOptions(block: (DesignComposerOptions) -> Unit) {
        draft.updateDesignOptions(block)
        updateTags()
    }
    fun clearDraftText() {
        completing = true
        try { command.text = "" } finally { completing = false }
        updatePlaceholder(); updateSend(); resizeInput()
    }
    private fun insertSymbol(symbol: String) {
        val position = command.caretPosition.coerceIn(0, command.document.length)
        completing = true
        try { command.insert(symbol, position) } finally { completing = false }
        command.requestFocusInWindow()
        SwingUtilities.invokeLater { complete() }
    }
    fun setDraft(value: String) {
        completing = true
        try {
            draft.removeCommand(); draft.removeFile(); task.selectedIndex = -1
            command.text = value; command.caretPosition = command.document.length
        } finally { completing = false }
        updateTags(); command.requestFocusInWindow()
    }
    private fun bind(id: String, action: () -> Unit) {
        command.actionMap.put(id, object : AbstractAction() { override fun actionPerformed(e: ActionEvent) = action() })
    }
    private fun canSend() = !sending && (!active || activeAgent) && submissionText().isNotBlank() &&
        !composingText && (committedAt == 0L || System.nanoTime() - committedAt > 100_000_000)
    private fun resizeInput() {
        val metrics = command.getFontMetrics(command.font)
        val available = (card.width - card.insets.left - card.insets.right - JBUI.scale(5))
            .takeIf { it > 0 } ?: (width - JBUI.scale(29)).coerceAtLeast(JBUI.scale(60))
        val fullHint = if (designMode()) WorkbenchText.text(
            "也可以直接描述应用，我会自行规划页面…", "Or describe the app directly and I will plan the pages…")
        else WorkbenchText.text("直接与当前模型对话，/ 选择任务，@ 引用工程文件…",
            "Chat with this model, / for tasks, @ for files…")
        placeholderText = if (metrics.stringWidth(fullHint) <= available) fullHint
            else if (designMode()) WorkbenchText.text("补充页面需求…", "Describe the page…")
            else WorkbenchText.text("输入问题，/ 选任务…", "Ask, or / for tasks…")
        command.accessibleContext.accessibleDescription = placeholderText
        updatePlaceholder()
        val lines = command.text.lines().sumOf { (metrics.stringWidth(it) / available + 1).coerceAtLeast(1) }.coerceIn(2, 8)
        inputScroll.preferredSize = Dimension(0, metrics.height * lines + command.insets.top + command.insets.bottom)
        revalidate()
    }
    override fun getPreferredSize(): Dimension {
        val natural = super.getPreferredSize()
        val workbench = SwingUtilities.getAncestorOfClass(WorkbenchPanel::class.java, this)
        val available = workbench?.height ?: SwingUtilities.getWindowAncestor(this)?.height ?: 0
        if (available <= 0) return natural
        return Dimension(natural.width, minOf(natural.height, (available / 2 - JBUI.scale(18)).coerceAtLeast(1)))
    }
    private fun updatePlaceholder() {
        placeholder.text = placeholderText
        val insets = command.insets
        placeholder.bounds = Rectangle(insets.left, insets.top,
            (command.width - insets.left - insets.right).coerceAtLeast(0),
            command.getFontMetrics(command.font).height)
        placeholder.isVisible = command.text.isEmpty() && !composingText
    }
    private fun complete() {
        if (!command.isFocusOwner || composingText) { popup.isVisible = false; token = null; return }
        val next = TaskCommand.completion(command.text, command.caretPosition)
        if (next == token) return
        token = next; val generation = ++completionGeneration
        if (next == null) { popup.isVisible = false; return }
        if (next.symbol == '/') {
            if ("/${next.query.trim()}" in choices.values) { popup.isVisible = false; return }
            val query = next.query.trim()
            val commands = choices.entries.filter { it.value.contains(query, true) || it.key.contains(query, true) ||
                WorkbenchText.localize(it.key).contains(query, true) }
                .map { Suggestion("${WorkbenchText.localize(it.key)}   ${it.value}", it.value) }
            showSuggestions(commands)
        } else {
            popup.isVisible = false
            files(next.query.trimStart('"')) { paths ->
                if (generation == completionGeneration && command.isFocusOwner) showSuggestions(paths.map { Suggestion(it, it, true) })
            }
        }
    }
    private fun showSuggestions(items: List<Suggestion>) {
        val list = suggestions.model as DefaultListModel<Suggestion>
        list.clear(); list.addAll(items.take(60))
        if (list.isEmpty || !isShowing || composingText) { popup.isVisible = false; return }
        suggestions.selectedIndex = 0
        val screen = graphicsConfiguration ?: return
        val safe = toolkit.getScreenInsets(screen)
        val origin = locationOnScreen
        val left = screen.bounds.x + safe.left
        val right = screen.bounds.x + screen.bounds.width - safe.right
        val row = suggestions.getCellBounds(0, 0)?.height?.coerceAtLeast(1) ?: JBUI.scale(24)
        val availableAbove = origin.y - (screen.bounds.y + safe.top) - JBUI.scale(6)
        val availableBelow = screen.bounds.y + screen.bounds.height - safe.bottom - origin.y - height - JBUI.scale(6)
        val above = availableAbove >= minOf(3, list.size) * row || availableAbove >= availableBelow
        val available = if (above) availableAbove else availableBelow
        if (available < row + JBUI.scale(12)) { popup.isVisible = false; return }
        val popupWidth = minOf(width.coerceAtLeast(JBUI.scale(120)), right - left)
        val popupHeight = minOf(available, list.size.coerceAtMost(7) * row + JBUI.scale(12))
        popup.preferredSize = Dimension(popupWidth, popupHeight)
        popup.show(this, origin.x.coerceIn(left, right - popupWidth) - origin.x, if (above) -popupHeight else height)
    }
    private fun updateCompletionDescription() {
        val selected = suggestions.selectedValue ?: return
        val index = suggestions.selectedIndex + 1
        val size = suggestions.model.size
        val detail = WorkbenchText.text("建议 $index/$size：", "Suggestion $index/$size: ")
        command.accessibleContext.accessibleDescription = detail + selected.label
    }
    fun acceptCompletion() {
        val selected = suggestions.selectedValue ?: return
        val range = token ?: return
        completing = true; popup.isVisible = false
        try {
            command.replaceRange("", range.start, range.end)
            token = null; completionGeneration++
            if (selected.file) {
                val typed = command.text.trim()
                if (typed in choices.values) { draft.selectCommand(typed); command.text = "" }
                draft.selectFile(selected.value)
                showReference(selected.value, WorkbenchText.text("正在加载文件…", "Loading file…"))
                referenceFile(selected.value)
            } else {
                draft.selectCommand(selected.value)
                task.selectedItem = choices.entries.firstOrNull { it.value == selected.value }?.key
            }
            command.caretPosition = command.document.length; updateTags()
        } finally { completing = false }
    }
    fun choose(action: String) {
        val entry = choices.entries.firstOrNull { it.value == action } ?: return
        completing = true; popup.isVisible = false; token = null; completionGeneration++
        draft.selectCommand(action); task.selectedItem = entry.key
        updateTags()
        completing = false; command.requestFocusInWindow()
    }
    private fun chip(label: JLabel, id: String, remove: () -> Unit): JComponent = object : WorkbenchSurface(6) {
        override fun paintComponent(g: Graphics) { background = WorkbenchStyles.tint(WorkbenchStyles.accent); super.paintComponent(g) }
        override fun getPreferredSize(): Dimension {
            val size = super.getPreferredSize()
            val available = ((this@ComposerPanel.width - this@ComposerPanel.insets.left - this@ComposerPanel.insets.right) * 0.60).toInt() - JBUI.scale(12)
            return Dimension(minOf(size.width, available.coerceAtLeast(JBUI.scale(60))), size.height)
        }
    }.apply {
        layout = BorderLayout(JBUI.scale(3), 0); border = JBUI.Borders.empty(2, 7, 2, 2)
        background = WorkbenchStyles.tint(WorkbenchStyles.accent)
        add(label, BorderLayout.CENTER)
        val actionName = when (id) {
            "quallens.remove-command" -> WorkbenchText.text("移除任务", "Remove task")
            "quallens.remove-reference" -> WorkbenchText.text("移除引用", "Remove reference")
            "quallens.remove-image" -> WorkbenchText.text("移除图片", "Remove image")
            else -> WorkbenchText.text("移除附件", "Remove attachment")
        }
        add(WorkbenchStyles.icon(WorkbenchIcons.get("close", 11), actionName, id, remove)
            .apply { putClientProperty("quallens.compact", Dimension(22, 22)) }, BorderLayout.EAST)
    }
    private fun updateTags() {
        draftRevision++
        val command = draft.command
        val label = command?.let { value -> choices.entries.firstOrNull { it.value == value }?.key?.let(WorkbenchText::localize) ?: value }
        commandTag.text = label.orEmpty()
        commandTag.toolTipText = if (command != null) WorkbenchText.text("任务：", "Task: ") + command else null
        commandTag.accessibleContext.accessibleName = commandTag.toolTipText
        commandChip.isVisible = command != null
        fileChip.isVisible = reference.text.isNotEmpty()
        attachmentChip.isVisible = attachment != null
        imageChip.isVisible = imageAttachment != null
        tags.isVisible = fileChip.isVisible || attachmentChip.isVisible || imageChip.isVisible
        resizeInput(); updateSend(); revalidate(); repaint()
    }
    val selectedFile: String? get() = draft.file
    fun attach(value: io.quallens.service.TextAttachment?) {
        attachment = value; attachmentLabel.text = value?.name.orEmpty()
        attachmentLabel.toolTipText = value?.let { "${it.bytes} bytes · ${it.hash} · 已导入文本副本" }; updateTags()
    }
    fun attachImage(value: io.quallens.service.ImageAttachment?) {
        imageAttachment = value; imageLabel.text = value?.name.orEmpty()
        imageLabel.toolTipText = value?.let { "${it.bytes} bytes · ${it.hash} · ${it.mediaType}" }; updateTags()
    }
    fun submissionText(): String = draft.submission(command.text)
    /** 让范围 chip 能确认当前工程与产品，多工程窗口下不靠标题栏猜测。 */
    fun setProjectIdentity(value: String) {
        val label = WorkbenchText.text("分析范围：当前工程", "Scope: this project")
        scope.toolTipText = if (value.isBlank()) label else "$label · $value"
        scope.accessibleContext.accessibleName = scope.toolTipText
    }
    fun showReference(relative: String?, label: String, detail: String? = relative) {
        if (relative != null) draft.selectFile(relative) else draft.removeFile()
        reference.text = if (relative != null) "@ ${relative.substringAfterLast('/')}" else label
        reference.toolTipText = detail ?: label; reference.accessibleContext.accessibleName = detail ?: label
        updateTags()
    }
    fun clearReference() {
        draft.removeFile(); reference.text = ""; reference.toolTipText = null
        removeReference(); updateTags()
    }
    fun clearDraft() {
        completing = true
        try {
            completionGeneration++; token = null; popup.isVisible = false
            draft.clear(); command.text = ""; reference.text = ""; task.selectedIndex = -1
            attachment = null; imageAttachment = null; showError(null); updateTags()
        }
        finally { completing = false }
    }
    /** UI 设计连续迭代时保留命令和参数，只清空本次输入。 */
    fun clearTextKeepDesign() {
        completing = true
        try {
            completionGeneration++; token = null; popup.isVisible = false
            draft.removeFile(); command.text = ""; reference.text = ""; attachment = null; imageAttachment = null; showError(null); updateTags()
        } finally { completing = false }
        command.requestFocusInWindow()
    }
    @JvmOverloads
    fun showError(message: String?, actionLabel: String? = null, action: (() -> Unit)? = null) {
        error.text = message ?: ""
        error.isVisible = !message.isNullOrEmpty()
        errorAction = action
        errorActionButton.text = actionLabel.orEmpty()
        errorActionButton.isVisible = !message.isNullOrEmpty() && !actionLabel.isNullOrEmpty() && action != null
        errorActionButton.toolTipText = actionLabel
        errorActionButton.accessibleContext.accessibleName = actionLabel
        errorRow.isVisible = error.isVisible || errorActionButton.isVisible
        revalidate()
    }
    private fun updateSend() {
        val stopping = active
        send.isEnabled = if (stopping) true else !sending && submissionText().isNotBlank()
        send.name = if (stopping) "quallens.stop" else "quallens.execute"
        val tone = if (stopping || send.isEnabled) WorkbenchStyles.onAccent else WorkbenchStyles.tertiary
        send.foreground = tone
        send.icon = when {
            stopping -> stopIcon
            send.isEnabled -> sendIcon
            else -> disabledSendIcon
        }
        send.toolTipText = if (stopping) WorkbenchText.text("停止当前任务", "Stop current task")
            else WorkbenchText.text("Enter 发送；Shift+Enter 换行", "Enter sends; Shift+Enter for a new line")
        send.accessibleContext.accessibleName = if (stopping) WorkbenchText.text("停止当前任务", "Stop current task") else WorkbenchText.text("发送", "Send")
    }
    @JvmOverloads fun update(active: Boolean, contextText: String, options: QualLensPreferences.Options, agent: Boolean = false,
                             pending: Boolean = false, usage: com.google.gson.JsonObject? = null) {
        this.active = active; activeAgent = agent; sending = pending
        lastActive = active; lastContextText = contextText
        applyContext()
        refreshing = true
        configuredModels = options.models
        modelDuplicates = ModelDisplay.duplicateNames(options.models)
        val models = listOf(QualLensPreferences.ModelOptions("", WorkbenchText.text("不使用模型", "No model"))) + options.models
        if ((0 until model.itemCount).map { model.getItemAt(it) } != models) {
            model.removeAllItems(); models.forEach(model::addItem)
        }
        model.selectedItem = models.firstOrNull { it.id == options.activeModelId }
        contextModel = options.activeModel()
        contextUsage = usage
        if (reasoningModelId != options.activeModelId) {
            reasoningModelId = options.activeModelId; reasoningOverride = null
        }
        updateModelOptions()
        model.toolTipText = options.activeModel()?.let { ModelDisplay.full(it) + " · " + WorkbenchText.text("当前仅支持文本输入", "Text input only") }
            ?: WorkbenchText.text("本地规则；在设置中添加模型", "Local rules; add models in Settings")
        model.isEnabled = !sending && !active
        modelOptions.isEnabled = !sending && !active
        scope.toolTipText = WorkbenchText.text("分析范围：当前工程", "Scope: this project") +
            (options.product.takeIf { it.isNotBlank() }?.let { " · $it" } ?: WorkbenchText.text(" · 产品未选择", " · No product"))
        scope.accessibleContext.accessibleName = scope.toolTipText
        refreshing = false; updateSend(); revalidate()
    }
    fun dispose() { completionGeneration++; popup.isVisible = false }
}
