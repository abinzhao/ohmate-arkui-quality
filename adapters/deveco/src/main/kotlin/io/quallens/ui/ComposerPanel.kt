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

private data class DesignChoice(val label: String, val value: String) {
    override fun toString() = label
}

class ComposerPanel(private val submit: () -> Unit, private val files: (String, (List<String>) -> Unit) -> Unit,
                    private val referenceFile: (String) -> Unit, private val removeReference: () -> Unit,
                    selectModel: (String) -> Unit,
                    private val cancel: () -> Unit = {},
                    projectMenu: (JComponent) -> Unit = {},
                    moreMenu: (JComponent) -> Unit = {},
                    importAttachment: () -> Unit = {}) : WorkbenchSurface(12) {
    private val draft = ComposerDraft()
    private var modelDuplicates: Set<String> = emptySet()
    private var designTemplate: String? = null
    private var focusWithin = false
    var draftRevision = 0L; private set
    private var active = false
    private var activeAgent = false
    private var sending = false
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
    val send = WorkbenchStyles.primary(WorkbenchStyles.icon(WorkbenchIcons.get("arrow-up", 16, WorkbenchStyles.onAccent),
        WorkbenchText.text("发送 · Enter", "Send · Enter"), "quallens.execute") { primaryAction() }).apply {
        putClientProperty("quallens.round", true); putClientProperty("quallens.compact", Dimension(32, 32))
    }
    /** 发送与停止共用一个主操作按钮；运行中只切换图标、名称和动作。 */
    val stop: JButton get() = send
    private fun primaryAction() { if (active) cancel() else submit() }
    /** 输入区工具条：附件、/ 任务、@ 文件在左侧；模型下拉与发送在右侧。 */
    private val attach = WorkbenchStyles.icon(WorkbenchIcons.get("attachment", 14, WorkbenchStyles.muted),
        WorkbenchText.text("导入文本/Markdown/日志或图片（文本≤16 KiB，图片≤3 MiB）",
            "Import text/Markdown/log or an image (text ≤16 KiB, image ≤3 MiB)"), "quallens.attach") {}
    private val slash = glyphButton("/", WorkbenchText.text("任务命令", "Task commands"), "quallens.slash")
    private val mention = glyphButton("@", WorkbenchText.text("引用工程文件", "Reference a project file"), "quallens.mention")
    /** 范围 chip：显示分析范围（当前工程 / 所选产品），点击打开范围菜单。 */
    val scope = WorkbenchStyles.button(WorkbenchText.text("当前工程", "This project"), "quallens.project-scope") { projectMenu(scopeAnchor()) }.apply {
        icon = WorkbenchIcons.get("folder", 13, WorkbenchStyles.accent); iconTextGap = JBUI.scale(5)
        putClientProperty("quallens.link", true); putClientProperty("quallens.round", true)
        foreground = WorkbenchStyles.accent; font = WorkbenchStyles.font(11f); border = JBUI.Borders.empty(5, 9)
        toolTipText = WorkbenchText.text("分析范围：当前工程与产品", "Scope: this project and product")
    }
    private fun scopeAnchor(): JComponent = scope
    val context = WorkbenchStyles.label("", -3).apply { isVisible = false; foreground = WorkbenchStyles.muted }
    val reference = WorkbenchStyles.label("", -3).apply { name = "quallens.reference"; foreground = WorkbenchStyles.accent }
    private val commandTag = WorkbenchStyles.label("", -2, true).apply { foreground = WorkbenchStyles.accent }
    private val tags = JPanel(WrapLayout().apply { hgap = JBUI.scale(4); vgap = JBUI.scale(3) }).apply {
        name = "quallens.selected-tags"; isOpaque = false; isVisible = false
    }
    private val designPalette = designChoice("quallens.design-palette", listOf(
        WorkbenchKit.text("鸿蒙蓝", "Harmony blue") to "harmony",
        WorkbenchKit.text("海盐蓝", "Sea blue") to "sea-blue", WorkbenchKit.text("青黛", "Teal") to "teal",
        WorkbenchKit.text("琥珀", "Amber") to "amber", WorkbenchKit.text("珊瑚", "Coral") to "coral",
        WorkbenchKit.text("翡翠", "Jade") to "jade"))
    private val designTheme = designChoice("quallens.design-theme", listOf(
        WorkbenchKit.text("跟随系统", "System") to "system", WorkbenchKit.text("浅色", "Light") to "light",
        WorkbenchKit.text("深色", "Dark") to "dark"))
    private val designStyle = designChoice("quallens.design-style", listOf(
        WorkbenchKit.text("原生简洁", "Native") to "native", WorkbenchKit.text("空间层次", "Spatial") to "spatial",
        WorkbenchKit.text("专业工具", "Professional") to "professional", WorkbenchKit.text("沉浸深色", "Immersive") to "immersive"))
    private val designDeviceToggles = linkedMapOf<String, JToggleButton>()
    private val designDevices = JPanel(WrapLayout().apply { hgap = JBUI.scale(4); vgap = JBUI.scale(3) }).apply {
        name = "quallens.design-devices"; isOpaque = false
        listOf("phone" to WorkbenchKit.text("手机", "Phone"), "foldable" to WorkbenchKit.text("折叠", "Fold"),
            "tablet" to WorkbenchKit.text("平板", "Tablet"), "pc" to WorkbenchKit.text("电脑", "PC")).forEach { (id, label) ->
            val toggle = WorkbenchStyles.toggle(label, id == "phone").apply {
                name = "quallens.design-device-$id"
                toolTipText = WorkbenchText.text("可同时选择多个设备", "Select one or more devices")
                addActionListener {
                    if (!refreshing) {
                        if (designDeviceToggles.values.none { it.isSelected }) isSelected = true
                        applyDesignOptions()
                    }
                }
            }
            designDeviceToggles[id] = toggle; add(toggle)
        }
    }
    private val designScope = designChoice("quallens.design-scope", listOf(
        WorkbenchKit.text("自动识别", "Auto") to "auto", WorkbenchKit.text("单页", "Single") to "single",
        WorkbenchKit.text("整套", "Suite") to "suite"))
    private val designTemplateButton = WorkbenchStyles.quiet(WorkbenchStyles.button(
        WorkbenchKit.text("填入模板", "Use template"), "quallens.design-template") { insertDesignTemplate() }).apply {
        putClientProperty("quallens.compact", Dimension(96, 30))
        toolTipText = WorkbenchText.text("按当前选择填入设计需求模板", "Fill the design brief template for the current selection")
        alignmentX = 0f
    }
    private val designPageType = designChoice("quallens.design-page-type", listOf(
        WorkbenchKit.text("自动识别", "Auto") to "auto", WorkbenchKit.text("首页", "Home") to "home",
        WorkbenchKit.text("列表", "List") to "list", WorkbenchKit.text("详情", "Detail") to "detail",
        WorkbenchKit.text("表单", "Form") to "form", WorkbenchKit.text("仪表盘", "Dashboard") to "dashboard",
        WorkbenchKit.text("设置", "Settings") to "settings", WorkbenchKit.text("引导", "Onboarding") to "onboarding"))
    private var designOptionsOpen = false
    private val designSummary = WorkbenchStyles.label("", -3).apply {
        name = "quallens.design-summary"; foreground = WorkbenchStyles.muted
    }
    private val designAdjust = WorkbenchStyles.quiet(WorkbenchStyles.button(
        WorkbenchKit.text("调整", "Adjust"), "quallens.design-options-toggle") {
        designOptionsOpen = !designOptionsOpen
        designOptions.isVisible = designOptionsOpen
        revalidate()
    }).apply {
        font = WorkbenchStyles.font(10.5f)
        accessibleContext.accessibleName = WorkbenchText.text("调整设计参数", "Adjust design options")
    }
    private val designClearTarget = WorkbenchStyles.quiet(WorkbenchStyles.button(
        WorkbenchKit.text("取消修订", "Clear revision"), "quallens.design-clear-target") {
        setDesignParent(null, null, null)
    }).apply { isVisible = false }
    private val designBar = object : JPanel(BorderLayout(JBUI.scale(8), 0)) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    }.apply {
        name = "quallens.design-options"; isOpaque = false; isVisible = false
        border = JBUI.Borders.empty(4, 0, 2, 0)
        add(designSummary, BorderLayout.CENTER)
        add(WorkbenchKit.horizontal(designAdjust, designClearTarget), BorderLayout.EAST)
    }
    private val designOptions = JPanel().apply {
        name = "quallens.design-options-panel"; isOpaque = false
        layout = BoxLayout(this, BoxLayout.Y_AXIS); isVisible = false; alignmentX = 0f
        add(designRow(WorkbenchKit.text("视觉", "Visual"), designPalette, designTheme, designStyle))
        add(designRow(WorkbenchKit.text("设备", "Devices"), designDevices))
        add(designRow(WorkbenchKit.text("页面", "Page"), designScope, designPageType))
        add(designTemplateButton)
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
        val details = listOfNotNull(id, item?.takeUnless { noModel }?.let(ModelDisplay::provider)).joinToString(" · ")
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
                override fun createArrowButton() = WorkbenchStyles.icon(WorkbenchIcons.get("chevron", 10, WorkbenchStyles.accent), "", "", {}).apply {
                    isFocusable = false; putClientProperty("quallens.ghost", true)
                }
                override fun createPopup(): ComboPopup = ModelPopup(comboBox).also { choicesPopup = it }
                override fun paintCurrentValueBackground(g: Graphics, bounds: Rectangle, hasFocus: Boolean) {}
                override fun paintCurrentValue(g: Graphics, bounds: Rectangle, hasFocus: Boolean) {
                    // 使用与宽度测量相同的字体，避免宿主 renderer 再应用内边距而提前省略。
                    g.font = comboBox.font
                    g.color = if ((comboBox.selectedItem as? QualLensPreferences.ModelOptions)?.id.isNullOrEmpty())
                        WorkbenchStyles.tertiary else WorkbenchStyles.accent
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
            font = WorkbenchStyles.font(10.5f)
        }
        override fun paintComponent(g: Graphics) {
            // 模型触发器是唯一的模型选择入口：浅蓝底、蓝色文字与下拉箭头。
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            copy.color = if (isPopupVisible) WorkbenchStyles.tint(WorkbenchStyles.accent) else WorkbenchStyles.selection
            copy.fillRoundRect(0, 0, width, height, JBUI.scale(12), JBUI.scale(12))
            copy.color = if (isFocusOwner) WorkbenchStyles.accent else WorkbenchStyles.tint(WorkbenchStyles.accent)
            copy.stroke = BasicStroke(JBUI.scale(if (isFocusOwner) 1.5f else 1f))
            copy.drawRoundRect(1, 1, width - 3, height - 3, JBUI.scale(12), JBUI.scale(12))
            super.paintComponent(copy); copy.dispose()
        }
        override fun getPreferredSize(): Dimension {
            val height = JBUI.scale(32)
            val natural = maxOf(JBUI.scale(72), getFontMetrics(font).stringWidth(modelLabel(selectedItem)) + height + JBUI.scale(24))
            return Dimension(minOf(JBUI.scale(180), natural), height)
        }
        override fun getMinimumSize() = JBUI.size(60, 26)
    }.apply {
        name = "quallens.model-choice"; accessibleContext.accessibleName = WorkbenchText.text("选择对话模型", "Choose conversation model")
        maximumRowCount = 7
        font = WorkbenchStyles.font(10.5f); isOpaque = false; border = JBUI.Borders.empty(0, 7, 0, 2)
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
    init {
        name = "quallens.composer"; layout = BorderLayout(0, JBUI.scale(6))
        border = JBUI.Borders.empty(14, 12, 10, 12); background = WorkbenchStyles.input
        add(JPanel(BorderLayout(0, JBUI.scale(3))).apply {
            isOpaque = false
            add(object : JPanel(WrapLayout().apply { hgap = JBUI.scale(4); vgap = 0 }) {
                override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            }.apply {
                isOpaque = false; add(context); add(scope)
            }, BorderLayout.NORTH)
            add(errorRow, BorderLayout.SOUTH)
        }, BorderLayout.NORTH)
        val tagAndDesign = JPanel(BorderLayout()).apply {
            isOpaque = false
            add(tags, BorderLayout.NORTH)
            add(JPanel(BorderLayout()).apply {
                isOpaque = false
                add(designBar, BorderLayout.NORTH); add(designOptions, BorderLayout.CENTER)
            }, BorderLayout.SOUTH)
        }
        inputRow.add(tagAndDesign, BorderLayout.NORTH); inputRow.add(commandHost, BorderLayout.WEST)
        inputRow.add(inputScroll, BorderLayout.CENTER); add(inputRow, BorderLayout.CENTER)
        // 输入区工具条：左侧附件 / 命令 / 文件，右侧模型下拉与发送；窄宽度时模型单独占一行。
        val leading = listOf<JComponent>(attach, slash, mention)
        val gap = { JBUI.scale(4) }
        val bottom = object : JPanel(null) {
            private fun trailingWidth() = send.preferredSize.width + gap()
            private fun visibleLeading(): List<JComponent> = leading.filter { it.isVisible }
            private fun separateModelRow(available: Int): Boolean {
                val readable = minOf(model.preferredSize.width,
                    model.getFontMetrics(model.font).stringWidth(modelLabel(model.selectedItem)) + model.preferredSize.height + JBUI.scale(20))
                val visible = visibleLeading()
                val controls = visible.sumOf { it.preferredSize.width } + gap() * visible.size + trailingWidth() + JBUI.scale(12)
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
                visible.forEach { component -> place(component, x); x += component.preferredSize.width + gap() }
                val modelRight = if (separate) right else trailing - gap()
                val available = if (separate) right - padding.left else modelRight - (x - gap()) - JBUI.scale(8)
                val modelWidth = minOf(model.preferredSize.width, available.coerceAtLeast(0))
                model.setBounds(modelRight - modelWidth, if (separate) padding.top else rowTop + (rowHeight - model.preferredSize.height) / 2,
                    modelWidth, model.preferredSize.height)
            }
        }.apply {
            isOpaque = false
            border = JBUI.Borders.emptyTop(6)
        }
        model.background = WorkbenchStyles.input
        model.foreground = WorkbenchStyles.muted
        model.toolTipText = WorkbenchText.text("本地规则 · 扫描与文档无需模型", "Local rules · scans and docs need no model")
        leading.forEach(bottom::add); bottom.add(model)
        bottom.add(send); add(bottom, BorderLayout.SOUTH)
        attach.addActionListener { importAttachment() }
        attach.accessibleContext.accessibleName = WorkbenchText.text("导入日志或文本副本", "Import a log or text copy")
        tags.add(fileChip); tags.add(attachmentChip); updateDesignSummary(); updateTags()
        model.addActionListener { if (!refreshing) selectModel((model.selectedItem as? QualLensPreferences.ModelOptions)?.id ?: "") }
        listOf(designPalette, designTheme, designStyle, designScope, designPageType).forEach { combo ->
            combo.addActionListener { if (!refreshing) applyDesignOptions() }
        }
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
                resizeInput(); updatePlaceholder(); updateSend()
                SwingUtilities.invokeLater { if (!completing) complete() }
            }
        })
        command.addCaretListener { if (!completing) SwingUtilities.invokeLater { complete() } }
        command.addFocusListener(object : FocusAdapter() {
            override fun focusLost(e: FocusEvent) { popup.isVisible = false }
            override fun focusGained(e: FocusEvent) { token = null; complete() }
        })
        val focus = object : FocusAdapter() {
            override fun focusGained(e: FocusEvent) { focusWithin = true; repaint() }
            override fun focusLost(e: FocusEvent) {
                focusWithin = e.oppositeComponent?.let { SwingUtilities.isDescendingFrom(it, this@ComposerPanel) } == true
                repaint()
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
    override fun paintComponent(g: Graphics) {
        val copy = g.create() as Graphics2D
        copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
        val arc = JBUI.scale(16)
        // 输入卡片投影：输入卡片下方一层柔和投影，深色主题下更淡。
        copy.color = WorkbenchTokens.shadow
        copy.fillRoundRect(1, JBUI.scale(3), width - 2, height - JBUI.scale(3), arc, arc)
        copy.color = WorkbenchStyles.input
        copy.fillRoundRect(1, 1, width - 2, height - JBUI.scale(3), arc, arc)
        copy.color = if (focusWithin) WorkbenchStyles.accent else WorkbenchStyles.line
        copy.stroke = BasicStroke(com.intellij.ui.scale.JBUIScale.scale(if (focusWithin) 1.5f else 1f))
        copy.drawRoundRect(1, 1, width - 3, height - JBUI.scale(3) - 1, arc, arc)
        copy.dispose()
    }
    private fun glyphButton(glyph: String, tip: String, id: String) =
        WorkbenchStyles.button(glyph, id) { insertSymbol(glyph) }.apply {
            font = Font(Font.MONOSPACED, Font.PLAIN, WorkbenchStyles.font(13f).size)
            border = JBUI.Borders.empty()
            foreground = WorkbenchStyles.muted; toolTipText = tip; getAccessibleContext().accessibleName = tip
            putClientProperty("quallens.ghost", true); putClientProperty("quallens.compact", Dimension(24, 24))
        }
    private fun designLabel(text: String) = JLabel(text).apply {
        font = WorkbenchStyles.font(10.5f); foreground = WorkbenchStyles.tertiary
        border = JBUI.Borders.empty(0, 1, 0, 0)
    }

    private fun designRow(label: String, vararg controls: JComponent): JComponent =
        JPanel(WrapLayout().apply { hgap = JBUI.scale(6); vgap = JBUI.scale(4) }).apply {
            isOpaque = false; border = JBUI.Borders.empty(2, 0); alignmentX = 0f
            add(designLabel(label)); controls.forEach(::add)
        }

    private fun updateDesignSummary() {
        val revision = draft.designOptions.targetPageTitle
        designAdjust.isVisible = revision == null
        designClearTarget.isVisible = revision != null
        if (revision != null) {
            val parent = draft.designOptions.parentDesignId.orEmpty().take(8)
            designSummary.text = WorkbenchText.text("仅修改：$revision · $parent", "Editing only: $revision · $parent")
            designSummary.toolTipText = designSummary.text
            designSummary.accessibleContext.accessibleName = designSummary.text
            return
        }
        designSummary.toolTipText = null
        val devices = designDeviceToggles.filterValues { it.isSelected }.keys.map {
            when (it) {
                "phone" -> WorkbenchKit.text("手机", "Phone")
                "foldable" -> WorkbenchKit.text("折叠屏", "Foldable")
                "tablet" -> WorkbenchKit.text("平板", "Tablet")
                else -> WorkbenchKit.text("电脑", "PC")
            }
        }.ifEmpty { listOf(WorkbenchKit.text("手机", "Phone")) }
        val labels = listOf(
            selectedDesignLabel(designPalette, "鸿蒙蓝"),
            selectedDesignLabel(designTheme, "跟随系统"),
            selectedDesignLabel(designStyle, "原生简洁"),
            devices.joinToString(" + "),
            selectedDesignLabel(designScope, "自动识别")
        )
        designSummary.text = labels.joinToString(" · ")
        designSummary.accessibleContext.accessibleName = WorkbenchText.text("设计参数：", "Design options: ") + designSummary.text
    }

    private fun selectedDesignLabel(combo: JComboBox<DesignChoice>, fallback: String): String =
        (combo.selectedItem as? DesignChoice)?.label ?: fallback
    private fun designChoice(name: String, values: List<Pair<String, String>>): JComboBox<DesignChoice> =
        JComboBox(values.map { DesignChoice(it.first, it.second) }.toTypedArray()).apply {
            this.name = name; font = WorkbenchStyles.font(10.5f); background = WorkbenchStyles.input
            foreground = WorkbenchStyles.text; border = JBUI.Borders.empty(2, 6)
            accessibleContext.accessibleName = values.first().first
            putClientProperty("quallens.compact", Dimension(116, 30))
        }
    private fun selectedDesign(combo: JComboBox<DesignChoice>, fallback: String): String =
        (combo.selectedItem as? DesignChoice)?.value ?: fallback
    private fun applyDesignOptions() {
        if (!designMode()) return
        draft.updateDesignOptions {
            it.palette = selectedDesign(designPalette, it.palette)
            it.theme = selectedDesign(designTheme, it.theme)
            it.style = selectedDesign(designStyle, it.style)
            it.devices = designDeviceToggles.filterValues { toggle -> toggle.isSelected }.keys.toMutableList()
                .ifEmpty { mutableListOf("phone") }
            it.scope = selectedDesign(designScope, it.scope)
            it.pageType = if (it.scope == "suite") "auto" else selectedDesign(designPageType, it.pageType)
        }
        designPageType.isEnabled = draft.designOptions.scope != "suite"
        designPageType.toolTipText = if (designPageType.isEnabled) null
            else WorkbenchText.text("整套页面由模板逐页描述", "Describe page types per page in the brief")
        val next = DesignBriefGuide.template(draft.designOptions)
        if (designTemplate != null && command.text == designTemplate) setTemplateText(next)
        updateDesignSummary()
        resizeInput()
    }
    fun designMode(): Boolean = draft.command == "/design"
    fun designOptions(): DesignComposerOptions = draft.designOptions.copy(
        devices = draft.designOptions.devices.toMutableList())
    private fun insertDesignTemplate() {
        val next = DesignBriefGuide.template(draft.designOptions)
        if (command.text.isNotBlank() && command.text != designTemplate) {
            val choice = JOptionPane.showConfirmDialog(this,
                WorkbenchText.text("替换当前输入为设计模板？", "Replace current input with the design template?"),
                WorkbenchText.text("填入模板", "Use template"), JOptionPane.OK_CANCEL_OPTION, JOptionPane.QUESTION_MESSAGE)
            if (choice != JOptionPane.OK_OPTION) return
        }
        setTemplateText(next)
    }
    private fun setTemplateText(value: String) {
        completing = true
        try {
            command.text = value; command.caretPosition = command.document.length
        } finally { completing = false }
        designTemplate = value
        updatePlaceholder(); updateSend(); resizeInput()
    }
    fun clearDraftText() {
        completing = true
        try { command.text = ""; designTemplate = null } finally { completing = false }
        updatePlaceholder(); updateSend(); resizeInput()
    }
    fun setDesignParent(designId: String?, pageId: String?, pageTitle: String?) {
        draft.updateDesignOptions {
            it.parentDesignId = designId
            it.targetPageId = pageId
            it.targetPageTitle = pageTitle
        }
        designOptionsOpen = false
        updateDesignSummary()
        updateTags()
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
        val available = (width - insets.left - insets.right - JBUI.scale(5)).coerceAtLeast(JBUI.scale(60))
        val fullHint = if (designMode()) WorkbenchText.text(
            "描述页面目标、目标用户、核心内容与关键操作…", "Describe the page goal, users, content and key actions…")
        else WorkbenchText.text("与当前模型对话，/ 选择任务，@ 引用文件…", "Chat with this model, / for tasks, @ for files…")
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
    private fun selectDesign(combo: JComboBox<DesignChoice>, value: String) {
        (0 until combo.itemCount).firstOrNull { (combo.getItemAt(it) as? DesignChoice)?.value == value }
            ?.let { combo.selectedIndex = it }
    }
    private fun syncDesignControls() {
        refreshing = true
        try {
            val options = draft.designOptions
            selectDesign(designPalette, options.palette)
            selectDesign(designTheme, options.theme)
            selectDesign(designStyle, options.style)
            selectDesign(designScope, options.scope)
            selectDesign(designPageType, options.pageType)
            designDeviceToggles.forEach { (id, toggle) -> toggle.isSelected = id in options.devices }
            if (designDeviceToggles.values.none { it.isSelected }) designDeviceToggles["phone"]?.isSelected = true
            designPageType.isEnabled = options.scope != "suite"
            updateDesignSummary()
        } finally { refreshing = false }
    }
    fun choose(action: String) {
        val entry = choices.entries.firstOrNull { it.value == action } ?: return
        completing = true; popup.isVisible = false; token = null; completionGeneration++
        draft.selectCommand(action); task.selectedItem = entry.key
        if (action == "/design") {
            syncDesignControls()
            designTemplate = null
            designOptionsOpen = false
            designOptions.isVisible = false
        }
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
        designBar.isVisible = designMode()
        designOptions.isVisible = designMode() && designOptionsOpen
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
            designTemplate = null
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
            designTemplate = null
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
        send.icon = WorkbenchIcons.get(if (stopping) "stop" else "arrow-up", if (stopping) 15 else 16,
            if (stopping) WorkbenchStyles.text else WorkbenchStyles.onAccent)
        send.toolTipText = if (stopping) WorkbenchText.text("停止当前任务", "Stop current task")
            else WorkbenchText.text("Enter 发送；Shift+Enter 换行", "Enter sends; Shift+Enter for a new line")
        send.accessibleContext.accessibleName = if (stopping) WorkbenchText.text("停止当前任务", "Stop current task") else WorkbenchText.text("发送", "Send")
    }
    fun update(active: Boolean, contextText: String, options: QualLensPreferences.Options, agent: Boolean = false, pending: Boolean = false) {
        this.active = active; activeAgent = agent; sending = pending
        context.isVisible = active; context.text = contextText.take(32); context.toolTipText = contextText
        refreshing = true
        modelDuplicates = ModelDisplay.duplicateNames(options.models)
        val models = listOf(QualLensPreferences.ModelOptions("", WorkbenchText.text("不使用模型", "No model"))) + options.models
        if ((0 until model.itemCount).map { model.getItemAt(it) } != models) {
            model.removeAllItems(); models.forEach(model::addItem)
        }
        model.selectedItem = models.firstOrNull { it.id == options.activeModelId }
        model.toolTipText = options.activeModel()?.let { ModelDisplay.full(it) + " · " + WorkbenchText.text("当前仅支持文本输入", "Text input only") }
            ?: WorkbenchText.text("本地规则；在设置中添加模型", "Local rules; add models in Settings")
        model.isEnabled = !sending
        scope.toolTipText = WorkbenchText.text("分析范围：当前工程", "Scope: this project") +
            (options.product.takeIf { it.isNotBlank() }?.let { " · $it" } ?: WorkbenchText.text(" · 产品未选择", " · No product"))
        scope.accessibleContext.accessibleName = scope.toolTipText
        refreshing = false; updateSend(); revalidate()
    }
    fun dispose() { completionGeneration++; popup.isVisible = false }
}
