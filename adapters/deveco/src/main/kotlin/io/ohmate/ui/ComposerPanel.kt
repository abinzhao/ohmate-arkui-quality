package io.ohmate.ui

import com.intellij.ui.components.JBList
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextArea
import com.intellij.util.ui.JBUI
import io.ohmate.service.OhmatePreferences
import java.awt.*
import java.awt.event.*
import javax.swing.*
import javax.swing.event.DocumentEvent
import javax.swing.event.DocumentListener
import javax.swing.plaf.basic.BasicComboBoxUI
import javax.swing.plaf.basic.BasicComboPopup
import javax.swing.plaf.basic.ComboPopup

private data class Suggestion(val label: String, val value: String, val file: Boolean = false, val skill: SkillChoice? = null) {
    override fun toString() = label
}

/** `/` 完成项：任务命令与已启用来源的 Skill 同列展示。 */
data class SkillChoice(val key: String, val name: String, val description: String, val scope: String)

class ComposerPanel(private val submit: () -> Unit, private val files: (String, (List<String>) -> Unit) -> Unit,
                    private val referenceFile: (String) -> Unit, private val removeReference: () -> Unit,
                    selectModel: (String) -> Unit, private val loadSkills: (() -> Unit) -> List<SkillChoice>,
                    cancel: () -> Unit = {},
                    projectMenu: (JComponent) -> Unit = {},
                    moreMenu: (JComponent) -> Unit = {}) : WorkbenchSurface(24) {
    private val draft = ComposerDraft()
    private var focusWithin = false
    var draftRevision = 0L; private set
    private var active = false
    private var activeAgent = false
    private var sending = false
    val command = object : JBTextArea(2, 0) {
        override fun updateUI() {
            super.updateUI(); font = WorkbenchStyles.font(13f)
            // macOS Darcula installs caret-up/down in the local map on every UI update.
            // The composer actions exist only after construction has installed its bindings.
            if (actionMap.get("ohmate.previous") != null)
                inputMap.put(KeyStroke.getKeyStroke(KeyEvent.VK_UP, 0), "ohmate.previous")
            if (actionMap.get("ohmate.next") != null)
                inputMap.put(KeyStroke.getKeyStroke(KeyEvent.VK_DOWN, 0), "ohmate.next")
        }
    }.apply {
        name = "ohmate.command"; lineWrap = true; wrapStyleWord = true
        accessibleContext.accessibleName = WorkbenchText.text("质量任务命令", "Quality task command")
        toolTipText = WorkbenchText.text("/ 选择命令 · @ 选择文件 · Enter 发送 · Shift+Enter 换行", "/ commands · @ files · Enter sends · Shift+Enter new line")
        emptyText.text = WorkbenchText.text("描述问题，/ 选择任务，@ 引用文件…", "Describe the issue, / for tasks, @ for files…")
        isOpaque = false; foreground = WorkbenchStyles.text; caretColor = WorkbenchStyles.accent
        font = WorkbenchStyles.font(13f); border = JBUI.Borders.empty(2, 4)
    }
    val choices = TaskCommand.choices
    val task = JComboBox(choices.keys.toTypedArray()).apply { name = "ohmate.task-choice" }
    val send = WorkbenchStyles.primary(WorkbenchStyles.icon(WorkbenchIcons.get("arrow-up", 16, java.awt.Color.WHITE),
        WorkbenchText.text("发送 · Enter", "Send · Enter"), "ohmate.execute", submit)).apply {
        putClientProperty("ohmate.round", true); putClientProperty("ohmate.compact", Dimension(32, 32))
    }
    val stop = WorkbenchStyles.icon(WorkbenchIcons.get("stop", 15, WorkbenchStyles.text), WorkbenchText.text("停止当前任务", "Stop current task"),
        "ohmate.stop", cancel).apply {
        isVisible = false; putClientProperty("ohmate.ghost", false); putClientProperty("ohmate.round", true)
        putClientProperty("ohmate.compact", Dimension(30, 30))
    }
    /** 原型 composer-toolbar：附件、/ 任务、@ 文件在左侧；模型、AI 与发送在右侧。 */
    private val attach = WorkbenchStyles.icon(WorkbenchIcons.get("attachment", 14, WorkbenchStyles.muted),
        WorkbenchText.text("导入日志或文本副本", "Import a log or text copy"), "ohmate.attach") {}
    private val slash = glyphButton("/", WorkbenchText.text("任务命令", "Task commands"), "ohmate.slash")
    private val mention = glyphButton("@", WorkbenchText.text("引用工程文件", "Reference a project file"), "ohmate.mention")
    private val ai = WorkbenchStyles.tag(WorkbenchText.text("AI 关闭", "AI off"), WorkbenchStyles.tertiary).apply {
        name = "ohmate.ai"; font = WorkbenchStyles.font(9.5f)
        toolTipText = WorkbenchText.text("AI 复核由模型配置决定；未配置时保持本地规则",
            "AI review follows the model configuration; local rules stay in effect when none is configured")
    }
    /** 原型 scope-chip：显示分析范围（当前工程 / 所选产品），点击打开范围菜单。 */
    val scope = WorkbenchStyles.button(WorkbenchText.text("当前工程", "This project"), "ohmate.project-scope") { projectMenu(scopeAnchor()) }.apply {
        icon = WorkbenchIcons.get("folder", 13, WorkbenchStyles.accent); iconTextGap = JBUI.scale(5)
        putClientProperty("ohmate.link", true); putClientProperty("ohmate.round", true)
        foreground = WorkbenchStyles.accent; font = WorkbenchStyles.font(11f); border = JBUI.Borders.empty(5, 9)
        toolTipText = WorkbenchText.text("分析范围：当前工程与产品", "Scope: this project and product")
    }
    private fun scopeAnchor(): JComponent = scope
    val context = WorkbenchStyles.label("", -3).apply { isVisible = false; foreground = WorkbenchStyles.muted }
    val reference = WorkbenchStyles.label("", -3).apply { name = "ohmate.reference"; foreground = WorkbenchStyles.accent }
    private val commandTag = WorkbenchStyles.label("", -2, true).apply { foreground = WorkbenchStyles.accent }
    private val tags = JPanel(WrapLayout().apply { hgap = JBUI.scale(4); vgap = JBUI.scale(3) }).apply {
        name = "ohmate.selected-tags"; isOpaque = false; isVisible = false
    }
    // 图三/需求：命令与正文同一行展示；命令只显示中文描述，原始标识保留在提示中。
    private val commandChip = chip(commandTag, "ohmate.remove-command") {
        draft.removeCommand(); task.selectedIndex = -1; updateTags()
    }
    private val commandHost = JPanel(BorderLayout()).apply {
        isOpaque = false; add(commandChip, BorderLayout.NORTH)
    }
    private val fileChip = chip(reference, "ohmate.remove-reference") { clearReference() }
    var skillKey: String? = null; private set
    private val skillLabel = WorkbenchStyles.label("", -2)
    private val skillChip = chip(skillLabel, "ohmate.remove-skill") { chooseSkill(null, "") }
    var attachment: io.ohmate.service.TextAttachment? = null; private set
    private val attachmentLabel = WorkbenchStyles.label("", -2)
    private val attachmentChip = chip(attachmentLabel, "ohmate.remove-attachment") { attach(null) }
    private fun skillTitle(skill: SkillChoice): String {
        val scope = when (skill.scope) {
            "project" -> WorkbenchText.text(" · 工程", " · Project")
            "user" -> WorkbenchText.text(" · 用户", " · User")
            else -> WorkbenchText.text(" · 内置", " · Built-in")
        }
        return "Skill · ${skill.name}$scope"
    }
    private fun modelName(item: Any?): String {
        val value = item as? OhmatePreferences.ModelOptions ?: return WorkbenchText.text("本地规则", "Local rules")
        if (value.id.isEmpty()) return WorkbenchText.text("本地规则", "Local rules")
        return value.name.ifBlank { value.model }
    }
    /** 触发器和弹层都展示完整模型：显示名称 + 真实模型 ID，避免同名条目无法区分。 */
    private fun modelLabel(item: Any?): String {
        val value = item as? OhmatePreferences.ModelOptions ?: return modelName(item)
        if (value.id.isEmpty()) return modelName(item)
        val name = value.name.ifBlank { value.model }
        return if (value.model.isNotBlank() && value.model != name) "$name · ${value.model}" else name
    }
    private fun modelRow(value: Any?, selected: Boolean): JComponent {
        val item = value as? OhmatePreferences.ModelOptions
        val noModel = item == null || item.id.isEmpty()
        val name = if (noModel) WorkbenchText.text("本地规则", "Local rules") else item?.name?.ifBlank { item.model }.orEmpty()
        val id = item?.model.orEmpty().takeIf { !noModel && it.isNotBlank() && it != item?.name }
        val line = JPanel(FlowLayout(FlowLayout.LEFT, JBUI.scale(6), 0)).apply {
            isOpaque = false
            add(JLabel(WorkbenchIcons.get(if (noModel) "close" else "brand", 14,
                if (noModel) WorkbenchStyles.tertiary else if (selected) WorkbenchStyles.accent else WorkbenchStyles.muted)))
            add(JLabel(name).apply {
                font = WorkbenchStyles.font(11.5f)
                foreground = if (noModel) WorkbenchStyles.muted else WorkbenchStyles.text
            })
            if (id != null) add(JLabel("· $id").apply {
                font = WorkbenchStyles.font(10.5f); foreground = WorkbenchStyles.tertiary
            })
        }
        return object : JPanel(BorderLayout()) {
            override fun getPreferredSize(): Dimension {
                val size = super.getPreferredSize()
                return Dimension(size.width + JBUI.scale(4), size.height)
            }
        }.apply {
            isOpaque = false; border = JBUI.Borders.empty(4, 6); add(line, BorderLayout.CENTER)
        }
    }
    /** 弹层宽度按最长模型名展开；宿主默认会把弹层压到触发器宽度并提前省略。 */
    private inner class ModelPopup(owner: JComboBox<*>) : BasicComboPopup(owner as JComboBox<Any>) {
        override fun show() {
            if (!comboBox.isEnabled || comboBox.itemCount == 0) return
            var width = comboBox.width
            val renderer = comboBox.renderer
            for (index in 0 until comboBox.itemCount) {
                val cell = renderer.getListCellRendererComponent(list, comboBox.getItemAt(index), index, false, false)
                if (cell is JComponent) width = maxOf(width, cell.preferredSize.width)
            }
            val screen = comboBox.graphicsConfiguration?.bounds
            val target = minOf(width + JBUI.scale(8), (screen?.width ?: width) - JBUI.scale(24)).coerceAtLeast(comboBox.width)
            super.show()
            val height = minOf(preferredSize.height, (screen?.height ?: preferredSize.height) - JBUI.scale(24))
            setPopupSize(target, height)
            val location = locationOnScreen
            val right = (screen?.x ?: 0) + (screen?.width ?: target) - target - JBUI.scale(8)
            setLocation(minOf(location.x, right), location.y)
            validate()
        }
    }
    val model = object : JComboBox<OhmatePreferences.ModelOptions>() {
        override fun updateUI() {
            setUI(object : BasicComboBoxUI() {
                override fun createArrowButton() = WorkbenchStyles.icon(WorkbenchIcons.get("chevron", 10), "", "", {}).apply {
                    isFocusable = false; putClientProperty("ohmate.ghost", true)
                }
                override fun createPopup(): ComboPopup = ModelPopup(comboBox as JComboBox<OhmatePreferences.ModelOptions>)
                override fun paintCurrentValueBackground(g: Graphics, bounds: Rectangle, hasFocus: Boolean) {}
                override fun paintCurrentValue(g: Graphics, bounds: Rectangle, hasFocus: Boolean) {
                    // 使用与宽度测量相同的字体，避免宿主 renderer 再应用内边距而提前省略。
                    g.font = comboBox.font; g.color = WorkbenchStyles.muted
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
            font = WorkbenchStyles.font(10.5f)
        }
        override fun paintComponent(g: Graphics) {
            // 原型 model-trigger：平时为文字样式，展开时浅蓝底；键盘焦点保留可见描边。
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            if (isPopupVisible) {
                copy.color = WorkbenchStyles.selection
                copy.fillRoundRect(0, 0, width, height, JBUI.scale(12), JBUI.scale(12))
            }
            if (isFocusOwner) {
                copy.color = WorkbenchStyles.accent; copy.stroke = BasicStroke(JBUI.scale(1.5f))
                copy.drawRoundRect(1, 1, width - 3, height - 3, JBUI.scale(12), JBUI.scale(12))
            }
            super.paintComponent(copy); copy.dispose()
        }
        override fun getPreferredSize(): Dimension {
            val height = JBUI.scale(30)
            return Dimension(maxOf(JBUI.scale(72), getFontMetrics(font).stringWidth(modelLabel(selectedItem)) + height + JBUI.scale(24)), height)
        }
        override fun getMinimumSize() = JBUI.size(60, 26)
    }.apply {
        name = "ohmate.model-choice"; accessibleContext.accessibleName = WorkbenchText.text("选择本地模型", "Select local model")
        font = WorkbenchStyles.font(10.5f); isOpaque = false; border = JBUI.Borders.empty(0, 7, 0, 2)
    }
    val error = WorkbenchStyles.note("").apply { name = "ohmate.command-error"; isVisible = false; foreground = WorkbenchStyles.danger }
    private val inputScroll = JBScrollPane(command).apply {
        border = JBUI.Borders.empty(); isOpaque = false; viewport.isOpaque = false
        horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
    }
    private val inputRow = JPanel(BorderLayout(0, JBUI.scale(6))).apply { isOpaque = false; name = "ohmate.inline-input" }
    private val suggestions = JBList(DefaultListModel<Suggestion>()).apply {
        name = "ohmate.completions"; isFocusable = false
        selectionMode = ListSelectionModel.SINGLE_SELECTION; font = WorkbenchStyles.font(11.5f)
        background = WorkbenchStyles.surface; selectionBackground = WorkbenchStyles.selection
        visibleRowCount = 7; border = JBUI.Borders.empty(4)
    }
    private val popup = JPopupMenu().apply { isFocusable = false; name = "ohmate.completion-popup" }
    private var token: CompletionToken? = null
    private var completing = false
    private var refreshing = false
    private var completionGeneration = 0L
    private var inlineFile: String? = null
    private var composingText = false
    private var committedAt = 0L
    init {
        name = "ohmate.composer"; layout = BorderLayout(0, JBUI.scale(6))
        border = JBUI.Borders.empty(14, 12, 10, 12); background = WorkbenchStyles.input
        add(JPanel(BorderLayout(0, JBUI.scale(3))).apply {
            isOpaque = false
            add(object : JPanel(WrapLayout().apply { hgap = JBUI.scale(4); vgap = 0 }) {
                override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            }.apply {
                isOpaque = false; add(context); add(scope)
            }, BorderLayout.NORTH)
            add(error, BorderLayout.SOUTH)
        }, BorderLayout.NORTH)
        inputRow.add(tags, BorderLayout.NORTH); inputRow.add(commandHost, BorderLayout.WEST)
        inputRow.add(inputScroll, BorderLayout.CENTER); add(inputRow, BorderLayout.CENTER)
        // 原型 composer-toolbar：左侧附件 / 命令 / 文件，右侧模型、AI 与发送；窄宽度时模型单独占一行。
        val leading = listOf<JComponent>(attach, slash, mention)
        val gap = { JBUI.scale(4) }
        val bottom = object : JPanel(null) {
            private fun trailingWidth() = send.preferredSize.width + ai.preferredSize.width + gap() +
                if (stop.isVisible) stop.preferredSize.width + gap() else 0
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
                val actionsHeight = (leading + send + stop + ai).filter { it.isVisible }.maxOfOrNull { it.preferredSize.height } ?: 0
                val height = if (separateModelRow(available)) actionsHeight + model.preferredSize.height + JBUI.scale(6)
                    else maxOf(model.preferredSize.height, actionsHeight)
                return Dimension(0, height + insets.top + insets.bottom)
            }
            override fun doLayout() {
                val padding = insets
                val right = width - padding.right
                val separate = separateModelRow(right - padding.left)
                val visible = visibleLeading()
                val rowTop = padding.top + if (separate) model.preferredSize.height + JBUI.scale(6) else 0
                val rowHeight = height - rowTop - padding.bottom
                fun place(component: JComponent, x: Int, width: Int = component.preferredSize.width) = component.setBounds(
                    x, rowTop + (rowHeight - component.preferredSize.height) / 2, width.coerceAtLeast(0), component.preferredSize.height)
                var trailing = right - send.preferredSize.width
                place(send, trailing)
                if (stop.isVisible) { trailing -= gap() + stop.preferredSize.width; place(stop, trailing) }
                trailing -= gap() + ai.preferredSize.width
                place(ai, trailing)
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
        leading.forEach(bottom::add); bottom.add(stop); bottom.add(model); bottom.add(ai)
        bottom.add(send); add(bottom, BorderLayout.SOUTH)
        attach.addActionListener { moreMenu(attach) }
        tags.add(fileChip); tags.add(skillChip); tags.add(attachmentChip); updateTags()
        model.addActionListener { if (!refreshing) selectModel((model.selectedItem as? OhmatePreferences.ModelOptions)?.id ?: "") }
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
        command.document.addDocumentListener(object : DocumentListener {
            override fun insertUpdate(e: DocumentEvent) = changed()
            override fun removeUpdate(e: DocumentEvent) = changed()
            override fun changedUpdate(e: DocumentEvent) = changed()
            private fun changed() {
                draftRevision++
                if (!completing) {
                    val nextFile = TaskCommand.referencePath(command.text)
                    if (inlineFile != null && inlineFile != nextFile) clearReference(false)
                    inlineFile = nextFile
                }
                resizeInput(); updateSend(); SwingUtilities.invokeLater { if (!completing) complete() }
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
                // Some IMEs commit before Swing dispatches the Enter that selected a candidate.
                if (event.committedCharacterCount > 0) committedAt = System.nanoTime()
            }
            override fun caretPositionChanged(event: InputMethodEvent) {}
        })
        listOf(InputEvent.META_DOWN_MASK, InputEvent.CTRL_DOWN_MASK).forEach {
            command.inputMap.put(KeyStroke.getKeyStroke(KeyEvent.VK_ENTER, it), "ohmate.execute")
        }
        bind("ohmate.execute") { if (canSend()) { popup.isVisible = false; submit() } }
        for ((key, id, delta) in listOf(Triple(KeyEvent.VK_UP, "ohmate.previous", -1), Triple(KeyEvent.VK_DOWN, "ohmate.next", 1))) {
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
        command.inputMap.put(KeyStroke.getKeyStroke(KeyEvent.VK_ENTER, 0), "ohmate.accept")
        bind("ohmate.accept") {
            if (canSend()) { if (popup.isVisible) acceptCompletion() else submit() }
        }
        command.inputMap.put(KeyStroke.getKeyStroke(KeyEvent.VK_ESCAPE, 0), "ohmate.dismiss")
        bind("ohmate.dismiss") { completionGeneration++; token = null; popup.isVisible = false }
        addComponentListener(object : ComponentAdapter() { override fun componentResized(e: ComponentEvent) { resizeInput() } })
        resizeInput()
    }
    override fun paintComponent(g: Graphics) {
        val copy = g.create() as Graphics2D
        copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
        val arc = JBUI.scale(48)
        // 原型 input-shadow：输入卡片下方一层柔和投影，深色主题下更淡。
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
            putClientProperty("ohmate.ghost", true); putClientProperty("ohmate.compact", Dimension(24, 24))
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
    private fun canSend() = send.isEnabled && !composingText && (committedAt == 0L || System.nanoTime() - committedAt > 100_000_000)
    private fun resizeInput() {
        val metrics = command.getFontMetrics(command.font)
        val available = (width - insets.left - insets.right - JBUI.scale(5)).coerceAtLeast(JBUI.scale(60))
        val fullHint = WorkbenchText.text("描述问题，/ 选择任务，@ 引用文件…", "Describe the issue, / for tasks, @ for files…")
        command.emptyText.text = if (metrics.stringWidth(fullHint) <= available) fullHint
            else WorkbenchText.text("输入 / 或 @", "Type / or @")
        val lines = command.text.lines().sumOf { (metrics.stringWidth(it) / available + 1).coerceAtLeast(1) }.coerceIn(2, 6)
        inputScroll.preferredSize = Dimension(0, metrics.height * lines + command.insets.top + command.insets.bottom); revalidate()
    }
    private fun complete() {
        if (!command.isFocusOwner) { popup.isVisible = false; token = null; return }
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
            // `/` 同时检索已启用来源的 Skill；只列元数据，正文仍由 Runtime 在校验 hash 后读取。
            val skills = loadSkills {
                if (token == next && command.isFocusOwner && !completing) { token = null; complete() }
            }.filter { query.isEmpty() || it.name.contains(query, true) || it.key.contains(query, true) ||
                it.description.contains(query, true) }
                .map { Suggestion(skillTitle(it), "", skill = it) }
            showSuggestions(commands + skills)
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
        if (list.isEmpty || !isShowing) { popup.isVisible = false; return }
        suggestions.selectedIndex = 0
        popup.preferredSize = Dimension(width.coerceAtLeast(120), JBUI.scale((list.size.coerceAtMost(7) * 25) + 12))
        popup.show(this, 0, -popup.preferredSize.height)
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
                draft.selectFile(selected.value); inlineFile = null
                showReference(selected.value, WorkbenchText.text("正在加载文件…", "Loading file…"))
                referenceFile(selected.value)
            } else if (selected.skill != null) {
                draft.removeCommand(); task.selectedIndex = -1
                chooseSkill(selected.skill.key, selected.skill.name)
            } else {
                if (skillKey != null) chooseSkill(null, "")
                draft.selectCommand(selected.value)
                task.selectedItem = choices.entries.firstOrNull { it.value == selected.value }?.key
            }
            command.caretPosition = command.document.length; updateTags()
        } finally { completing = false }
    }
    fun choose(action: String) {
        val entry = choices.entries.firstOrNull { it.value == action } ?: return
        completing = true; popup.isVisible = false; token = null; completionGeneration++
        if (skillKey != null) chooseSkill(null, "")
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
        add(WorkbenchStyles.icon(WorkbenchIcons.get("close", 11), WorkbenchText.text("移除标签", "Remove tag"), id, remove)
            .apply { putClientProperty("ohmate.compact", Dimension(22, 22)) }, BorderLayout.EAST)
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
        skillChip.isVisible = skillKey != null; attachmentChip.isVisible = attachment != null
        tags.isVisible = fileChip.isVisible || skillChip.isVisible || attachmentChip.isVisible
        resizeInput(); updateSend(); revalidate(); repaint()
    }
    val selectedFile: String? get() = draft.file
    fun chooseSkill(key: String?, label: String) {
        skillKey = key; skillLabel.text = label; skillLabel.toolTipText = key; updateTags()
    }
    fun attach(value: io.ohmate.service.TextAttachment?) {
        attachment = value; attachmentLabel.text = value?.name.orEmpty()
        attachmentLabel.toolTipText = value?.let { "${it.bytes} bytes · ${it.hash} · 已导入文本副本" }; updateTags()
    }
    fun submissionText(): String = draft.submission(command.text)
    fun showReference(relative: String?, label: String, detail: String? = relative) {
        if (relative != null) draft.selectFile(relative) else draft.removeFile()
        reference.text = if (relative != null) "@ ${relative.substringAfterLast('/')}" else label
        reference.toolTipText = detail ?: label; reference.accessibleContext.accessibleName = detail ?: label
        updateTags()
    }
    fun clearReference(stripInline: Boolean = true) {
        if (stripInline) {
            val stripped = TaskCommand.withoutReference(command.text)
            if (stripped != command.text) {
                completing = true
                try { command.text = stripped }
                finally { completing = false }
            }
            inlineFile = null
        }
        draft.removeFile(); reference.text = ""; reference.toolTipText = null
        removeReference(); updateTags()
    }
    fun clearDraft() {
        completing = true
        try {
            completionGeneration++; token = null; popup.isVisible = false
            draft.clear(); command.text = ""; reference.text = ""; inlineFile = null; task.selectedIndex = -1
            skillKey = null; attachment = null; updateTags()
        }
        finally { completing = false }
    }
    fun showError(message: String?) { error.text = message ?: ""; error.isVisible = !message.isNullOrEmpty(); revalidate() }
    private fun updateSend() {
        send.isEnabled = !sending && (!active || activeAgent) && submissionText().isNotBlank()
        send.accessibleContext.accessibleName = if (activeAgent && active) WorkbenchText.text("补充当前任务", "Supplement current task") else WorkbenchText.text("发送", "Send")
    }
    fun update(active: Boolean, contextText: String, options: OhmatePreferences.Options, agent: Boolean = false, pending: Boolean = false) {
        this.active = active; activeAgent = agent; sending = pending
        stop.isVisible = active
        send.toolTipText = if (active && agent) WorkbenchText.text("在工具边界处理补充；停止按钮可取消任务", "Supplement at the next tool boundary; Stop cancels the task") else
            WorkbenchText.text("Enter 发送；Shift+Enter 换行", "Enter sends; Shift+Enter for a new line")
        context.isVisible = active; context.text = contextText.take(32); context.toolTipText = contextText
        refreshing = true
        val models = listOf(OhmatePreferences.ModelOptions("", WorkbenchText.text("本地规则", "Local rules"))) + options.models
        if ((0 until model.itemCount).map { model.getItemAt(it) } != models) {
            model.removeAllItems(); models.forEach(model::addItem)
        }
        model.selectedItem = models.firstOrNull { it.id == options.activeModelId }
        val configured = options.activeModel() != null
        ai.text = if (configured) WorkbenchText.text("AI 自动", "AI auto") else WorkbenchText.text("AI 关闭", "AI off")
        model.toolTipText = options.activeModel()?.let { "${it.name} · ${it.model} · " + WorkbenchText.text("仅文本；思考强度和多模态尚未验证", "Text only; reasoning levels and multimodal input are not verified") }
            ?: WorkbenchText.text("本地规则；在设置中添加模型", "Local rules; add models in Settings")
        model.isEnabled = !active
        scope.toolTipText = WorkbenchText.text("分析范围：当前工程", "Scope: this project") +
            (options.product.takeIf { it.isNotBlank() }?.let { " · $it" } ?: WorkbenchText.text(" · 产品未选择", " · No product"))
        scope.accessibleContext.accessibleName = scope.toolTipText
        refreshing = false; updateSend(); revalidate()
    }
    fun dispose() { completionGeneration++; popup.isVisible = false }
}
