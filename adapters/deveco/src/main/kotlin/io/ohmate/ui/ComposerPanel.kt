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

private data class Suggestion(val label: String, val value: String, val file: Boolean = false) {
    override fun toString() = label
}

class ComposerPanel(private val submit: () -> Unit, private val files: (String, (List<String>) -> Unit) -> Unit,
                    private val referenceFile: (String) -> Unit, private val removeReference: () -> Unit,
                    selectModel: (String) -> Unit) : WorkbenchSurface(14) {
    private val draft = ComposerDraft()
    private var focusWithin = false
    val command = object : JBTextArea(3, 0) {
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
        emptyText.text = WorkbenchText.text("输入 / 选择命令，@ 引用工程文件", "Type / for commands, @ for project files")
        isOpaque = false; foreground = WorkbenchStyles.text; caretColor = WorkbenchStyles.accent
        font = WorkbenchStyles.font(13f); border = JBUI.Borders.empty(6, 1)
    }
    val choices = TaskCommand.choices
    val task = JComboBox(choices.keys.toTypedArray()).apply { name = "ohmate.task-choice" }
    val send = WorkbenchStyles.primary(WorkbenchStyles.icon(WorkbenchIcons.get("send", 16), WorkbenchText.text("执行", "Run"),
        "ohmate.execute", submit)).apply { putClientProperty("ohmate.round", true); putClientProperty("ohmate.compact", Dimension(32, 32)) }
    val context = WorkbenchStyles.label("", -3).apply { isVisible = false; foreground = WorkbenchStyles.muted }
    val reference = WorkbenchStyles.label("", -3).apply { name = "ohmate.reference"; foreground = WorkbenchStyles.accent }
    private val commandTag = WorkbenchStyles.label("", -2, true).apply { foreground = WorkbenchStyles.accent }
    private val tags = JPanel(WrapLayout().apply { hgap = JBUI.scale(4); vgap = JBUI.scale(3) }).apply {
        name = "ohmate.selected-tags"; isOpaque = false; isVisible = false
    }
    private val commandChip = chip(commandTag, "ohmate.remove-command") {
        draft.removeCommand(); task.selectedIndex = -1; updateTags()
    }
    private val fileChip = chip(reference, "ohmate.remove-reference") { clearReference() }
    val model = object : JComboBox<OhmatePreferences.ModelOptions>() {
        override fun updateUI() {
            setUI(object : javax.swing.plaf.basic.BasicComboBoxUI() {
                override fun createArrowButton() = WorkbenchStyles.icon(WorkbenchIcons.get("chevron", 10), "", "", {}).apply {
                    isFocusable = false; putClientProperty("ohmate.ghost", true)
                }
                override fun paintCurrentValueBackground(g: Graphics, bounds: Rectangle, hasFocus: Boolean) {}
            })
            font = WorkbenchStyles.font(10.5f)
        }
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            copy.color = if (isPopupVisible) WorkbenchStyles.selection else WorkbenchStyles.card
            copy.fillRoundRect(0, 0, width, height, JBUI.scale(12), JBUI.scale(12))
            super.paintComponent(copy); copy.dispose()
        }
        override fun getPreferredSize() = JBUI.size(160, 30)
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
    private val inputRow = object : JPanel(null) {
        override fun getPreferredSize(): Dimension {
            // Preferred-size queries must not resize children: that invalidates ancestor
            // layouts while Darcula is validating its tabbed panes.
            val gap = JBUI.scale(4)
            var rowWidth = 0
            var rowHeight = 0
            var tagHeight = JBUI.scale(6)
            tags.components.filter { tags.isVisible && it.isVisible }.forEach {
                val size = it.preferredSize
                if (rowWidth > 0 && rowWidth + gap + size.width > tagWidth() - gap * 2) {
                    tagHeight += rowHeight + JBUI.scale(3); rowWidth = 0; rowHeight = 0
                }
                rowWidth += size.width + if (rowWidth > 0) gap else 0
                rowHeight = maxOf(rowHeight, size.height)
            }
            return Dimension(0, maxOf(inputScroll.preferredSize.height, tagHeight + rowHeight))
        }
        override fun doLayout() {
            val tagWidth = tagWidth()
            tags.setBounds(0, 0, tagWidth, height)
            val start = tagWidth + if (tagWidth > 0) JBUI.scale(5) else 0
            inputScroll.setBounds(start, 0, (width - start).coerceAtLeast(0), height)
            tags.doLayout()
        }
    }.apply { isOpaque = false; name = "ohmate.inline-input" }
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
        border = JBUI.Borders.empty(12, 14); background = WorkbenchStyles.input
        add(JPanel(BorderLayout(0, 3)).apply {
            isOpaque = false; add(context, BorderLayout.NORTH); add(error, BorderLayout.SOUTH)
        }, BorderLayout.NORTH)
        inputRow.add(tags); inputRow.add(inputScroll); add(inputRow, BorderLayout.CENTER)
        val bottom = object : JPanel(null) {
            override fun getPreferredSize() = Dimension(0, maxOf(model.preferredSize.height, send.preferredSize.height) + insets.top + insets.bottom)
            override fun doLayout() {
                val padding = insets
                val height = height - padding.top - padding.bottom
                val right = width - padding.right
                val sendSize = send.preferredSize
                send.setBounds(right - sendSize.width, padding.top + (height - sendSize.height) / 2, sendSize.width, sendSize.height)
                val modelWidth = minOf(model.preferredSize.width, (right - sendSize.width - JBUI.scale(8) - padding.left).coerceAtLeast(0))
                model.setBounds(right - sendSize.width - JBUI.scale(8) - modelWidth,
                    padding.top + (height - model.preferredSize.height) / 2, modelWidth, model.preferredSize.height)
            }
        }.apply {
            isOpaque = false
            border = JBUI.Borders.emptyTop(4)
        }
        model.background = WorkbenchStyles.input
        model.foreground = WorkbenchStyles.muted
        model.toolTipText = WorkbenchText.text("本地模型 · 扫描与文档无需模型", "Local model · scans and docs need no model")
        bottom.add(model)
        bottom.add(send); add(bottom, BorderLayout.SOUTH)
        tags.add(commandChip); tags.add(fileChip); updateTags()
        model.addActionListener { if (!refreshing) selectModel((model.selectedItem as? OhmatePreferences.ModelOptions)?.id ?: "") }
        val cell = DefaultListCellRenderer().apply { putClientProperty("html.disable", true) }
        model.renderer = ListCellRenderer { list, value, index, selected, focus ->
            cell.getListCellRendererComponent(list, value?.toString() ?: WorkbenchText.text("不使用模型", "No model"), index, selected, focus).apply {
                font = WorkbenchStyles.font(10.5f); foreground = if (selected) WorkbenchStyles.text else WorkbenchStyles.muted
                background = if (selected) WorkbenchStyles.selection else WorkbenchStyles.surface
                if (this is JComponent) { isOpaque = index >= 0; border = JBUI.Borders.empty(3, 3) }
            }
        }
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
                if (!completing) {
                    val nextFile = TaskCommand.referencePath(command.text)
                    if (inlineFile != null && inlineFile != nextFile) clearReference(false)
                    inlineFile = nextFile
                }
                resizeInput(); SwingUtilities.invokeLater { if (!completing) complete() }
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
        listOf(command, model, send).forEach { it.addFocusListener(focus) }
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
        val arc = JBUI.scale(28)
        copy.color = WorkbenchStyles.input
        copy.fillRoundRect(1, 1, width - 2, height - 2, arc, arc)
        copy.color = if (focusWithin) WorkbenchStyles.accent else WorkbenchStyles.strongLine
        copy.stroke = BasicStroke(com.intellij.ui.scale.JBUIScale.scale(if (focusWithin) 1.5f else 1f))
        copy.drawRoundRect(1, 1, width - 3, height - 3, arc, arc)
        copy.dispose()
    }
    private fun bind(id: String, action: () -> Unit) {
        command.actionMap.put(id, object : AbstractAction() { override fun actionPerformed(e: ActionEvent) = action() })
    }
    private fun canSend() = !composingText && (committedAt == 0L || System.nanoTime() - committedAt > 100_000_000)
    private fun tagWidth(): Int {
        if (!tags.isVisible) return 0
        val available = (width - insets.left - insets.right).coerceAtLeast(0)
        return minOf(tags.components.filter { it.isVisible }.sumOf { it.preferredSize.width + JBUI.scale(4) } + JBUI.scale(4),
            available / 2)
    }
    private fun resizeInput() {
        val metrics = command.getFontMetrics(command.font)
        val available = (width - insets.left - insets.right - tagWidth() - JBUI.scale(5)).coerceAtLeast(JBUI.scale(60))
        val lines = command.text.lines().sumOf { (metrics.stringWidth(it) / available + 1).coerceAtLeast(1) }.coerceIn(3, 6)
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
            showSuggestions(choices.entries.filter { it.value.contains(next.query, true) || it.key.contains(next.query, true) ||
                WorkbenchText.localize(it.key).contains(next.query, true) }
                .map { Suggestion("${it.value}   ${WorkbenchText.localize(it.key)}", it.value) })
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
        draft.selectCommand(action); task.selectedItem = entry.key; command.text = ""; inlineFile = null
        updateTags()
        completing = false; command.requestFocusInWindow()
    }
    private fun chip(label: JLabel, id: String, remove: () -> Unit): JComponent = object : WorkbenchSurface(6) {
        override fun paintComponent(g: Graphics) { background = WorkbenchStyles.tint(WorkbenchStyles.accent); super.paintComponent(g) }
        override fun getPreferredSize(): Dimension {
            val size = super.getPreferredSize()
            val available = (this@ComposerPanel.width - this@ComposerPanel.insets.left - this@ComposerPanel.insets.right) / 2 - JBUI.scale(8)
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
        commandTag.text = draft.command.orEmpty()
        commandTag.toolTipText = choices.entries.firstOrNull { it.value == draft.command }?.key?.let(WorkbenchText::localize)
        commandChip.isVisible = draft.command != null
        fileChip.isVisible = reference.text.isNotEmpty()
        tags.isVisible = commandChip.isVisible || fileChip.isVisible
        resizeInput(); revalidate(); repaint()
    }
    val selectedFile: String? get() = draft.file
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
            draft.clear(); command.text = ""; reference.text = ""; inlineFile = null; task.selectedIndex = -1; updateTags()
        }
        finally { completing = false }
    }
    fun showError(message: String?) { error.text = message ?: ""; error.isVisible = !message.isNullOrEmpty(); revalidate() }
    fun update(active: Boolean, contextText: String, options: OhmatePreferences.Options) {
        send.icon = WorkbenchIcons.get(if (active) "stop" else "send", 16)
        send.accessibleContext.accessibleName = if (active) WorkbenchText.text("取消", "Cancel") else WorkbenchText.text("执行", "Run")
        send.toolTipText = if (active) WorkbenchText.text("取消当前显示的任务", "Cancel the displayed task") else
            WorkbenchText.text("Enter 发送；Shift+Enter 换行", "Enter sends; Shift+Enter for a new line")
        context.isVisible = active; context.text = contextText.take(32); context.toolTipText = contextText
        refreshing = true
        val models = listOf(OhmatePreferences.ModelOptions("", WorkbenchText.text("不使用模型", "No model"))) + options.models +
            if (options.traeEnabled) listOf(OhmatePreferences.ModelOptions("trae-cli", "TRAE CLI", model = options.traeModel)) else emptyList()
        if ((0 until model.itemCount).map { model.getItemAt(it) } != models) {
            model.removeAllItems(); models.forEach(model::addItem)
        }
        model.selectedItem = models.firstOrNull { it.id == options.activeModelId }
        model.toolTipText = if (options.activeModelId == "trae-cli") WorkbenchText.text("TRAE CLI 实验通道 · 使用 CLI 登录的模型", "TRAE CLI experimental provider · Uses CLI authentication")
            else options.activeModel()?.let { "${it.name} · ${it.model} · " + WorkbenchText.text("已配置，连接尚未测试", "Configured, connection not tested") }
            ?: WorkbenchText.text("不使用模型；在设置中添加本地模型", "No model; add local models in Settings")
        model.isEnabled = !active
        refreshing = false; revalidate()
    }
    fun dispose() { completionGeneration++; popup.isVisible = false }
}
