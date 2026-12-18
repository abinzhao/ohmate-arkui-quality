package io.quallens.ui

import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextArea
import com.intellij.ui.components.JBTextField
import com.intellij.util.ui.JBUI
import java.awt.*
import java.awt.event.FocusAdapter
import java.awt.event.FocusEvent
import javax.swing.*
import javax.swing.event.DocumentEvent
import javax.swing.event.DocumentListener

/** UI 设计需求卡：在对话页收集结构化需求，提交时仍复用既有模板、校验与设计参数。 */
class DesignBriefPanel(
    private val onSubmit: (DesignBriefGuide.BriefDraft) -> Unit,
    private val onOptionsChanged: (DesignComposerOptions) -> Unit = {},
    private val onCancel: () -> Unit = {}
) : JPanel(BorderLayout()) {
    private var draft = DesignBriefGuide.BriefDraft()
    private var errorVisible = false
    private var lastMissing: List<String> = emptyList()
    private var reviseAdjust = false
    private var parentTitle = ""
    private var parentVersion = 1
    private var firstFocusable: JComponent? = null
    private var errorNotice: WorkbenchNotice? = null
    private val contentHost = VerticalPanel().apply {
        name = "quallens.design-brief-content"
        border = WorkbenchMetrics.inset(0, 0, 12, 0)
    }

    init {
        name = "quallens.design-brief"; isOpaque = true; background = WorkbenchStyles.canvas
        border = WorkbenchMetrics.inset(12, 14, 0, 14)
        val body = object : WorkbenchScrollPanel() {
            override fun getScrollableTracksViewportHeight() = preferredSize.height < (parent?.height ?: 0)
        }.apply {
            isOpaque = false; layout = BorderLayout(); add(WorkbenchColumn(contentHost, 760), BorderLayout.CENTER)
        }
        add(JBScrollPane(body).apply {
            name = "quallens.design-brief-scroll"; border = WorkbenchMetrics.inset(); isOpaque = false
            viewport.background = WorkbenchStyles.canvas
            horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
        }, BorderLayout.CENTER)
        render()
    }

    fun startNew(options: DesignComposerOptions = DesignComposerOptions()) {
        val fresh = options.copy(devices = options.devices.ifEmpty { mutableListOf("phone") }.toMutableList())
        fresh.parentDesignId = null; fresh.targetPageId = null; fresh.targetPageTitle = null
        draft = DesignBriefGuide.BriefDraft(options = fresh)
        errorVisible = false; lastMissing = emptyList(); reviseAdjust = false; parentTitle = ""; parentVersion = 1
        render()
    }

    fun startRevision(designId: String, pageId: String, pageTitle: String, designTitle: String,
                      version: Int, options: DesignComposerOptions, initialRequirement: String = "") {
        val inherited = options.copy(devices = options.devices.ifEmpty { mutableListOf("phone") }.toMutableList())
        inherited.parentDesignId = designId; inherited.targetPageId = pageId; inherited.targetPageTitle = pageTitle
        draft = DesignBriefGuide.BriefDraft(revisionText = initialRequirement, options = inherited)
        parentTitle = designTitle; parentVersion = version
        errorVisible = false; lastMissing = emptyList(); reviseAdjust = false
        render()
    }

    fun showValidation(missing: List<String>) {
        errorVisible = true; lastMissing = missing
        render()
    }

    fun currentDraft(): DesignBriefGuide.BriefDraft = draft.copyDeep()

    fun focusFirst() {
        SwingUtilities.invokeLater { firstFocusable?.requestFocusInWindow() }
    }

    private fun syncOptions() {
        onOptionsChanged(draft.options.copy(devices = draft.options.devices.toMutableList()))
    }

    private fun clearError() {
        if (!errorVisible) return
        val remaining = missingFields()
        lastMissing = remaining
        if (remaining.isEmpty()) {
            errorVisible = false
            errorNotice?.isVisible = false
        } else {
            errorNotice?.update("", errorText(remaining), WorkbenchStyles.danger)
        }
    }
    private fun errorText(missing: List<String>): String =
        if (draft.revising) WorkbenchText.text("请填写修改要求；只描述要改的内容即可。", "Describe what to change; only the requested edits are applied.")
        else DesignBriefGuide.guidance(missing)

    private fun missingFields(): List<String> = DesignBriefGuide.missing(draft)

    private fun submit() {
        val missing = missingFields()
        if (missing.isNotEmpty()) {
            errorVisible = true; lastMissing = missing; render(); return
        }
        errorVisible = false; lastMissing = emptyList()
        onSubmit(draft.copyDeep())
    }

    private fun resetValues() {
        if (draft.revising) draft.revisionText = "" else {
            draft.product = ""; draft.users = ""; draft.description = ""; draft.constraints = ""
        }
        errorVisible = false; lastMissing = emptyList(); render()
    }

    private fun render() {
        contentHost.removeAll()
        firstFocusable = null
        if (draft.revising) {
            val target = draft.options.targetPageTitle.orEmpty()
            val parent = parentTitle.ifBlank { WorkbenchText.text("设计", "Design") } + " · " +
                WorkbenchText.text("第 $parentVersion 版", "Version $parentVersion")
            contentHost.add(WorkbenchKit.breadcrumb(parent, target))
            contentHost.add(WorkbenchKit.gap(8))
        }
        contentHost.add(buildCard())
        contentHost.revalidate(); contentHost.repaint()
    }

    private fun full(component: JComponent): JComponent = object : JPanel(BorderLayout()) {
        init { isOpaque = false; add(component, BorderLayout.CENTER) }
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }

    private fun labelRow(text: String, required: Boolean = false, hint: String? = null): JComponent =
        object : JPanel(BorderLayout(JBUI.scale(8), 0)) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            override fun getMinimumSize() = Dimension(0, preferredSize.height)
        }.apply {
            isOpaque = false
            add(JPanel(FlowLayout(FlowLayout.LEFT, JBUI.scale(3), 0)).apply {
                isOpaque = false
                add(JLabel(text).apply { font = WorkbenchStyles.font(11.5f); foreground = WorkbenchStyles.tertiary })
                if (required) add(JLabel("*").apply { font = WorkbenchStyles.font(11.5f, true); foreground = WorkbenchStyles.danger })
            }, BorderLayout.WEST)
            if (!hint.isNullOrBlank()) add(JLabel(hint).apply {
                font = WorkbenchStyles.font(10f); foreground = WorkbenchStyles.tertiary
            }, BorderLayout.EAST)
        }

    private fun fieldBlock(label: JComponent, control: JComponent, gap: Int = 4): JComponent =
        object : JPanel(BorderLayout(0, WorkbenchMetrics.px(gap))) {
            init { isOpaque = false; add(label, BorderLayout.NORTH); add(control, BorderLayout.CENTER) }
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            override fun getMinimumSize() = Dimension(0, preferredSize.height)
        }

    private inner class InputCard(private val child: JComponent, var invalid: Boolean = false) :
        JPanel(BorderLayout(JBUI.scale(6), 0)) {
        init {
            isOpaque = false; border = WorkbenchMetrics.inset(7, 9, 7, 9)
            add(child, BorderLayout.CENTER)
            child.addFocusListener(object : FocusAdapter() {
                override fun focusGained(e: FocusEvent) { repaint() }
                override fun focusLost(e: FocusEvent) { repaint() }
            })
        }
        fun markInvalid(value: Boolean) { if (invalid != value) { invalid = value; repaint() } }
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            val arc = WorkbenchMetrics.radiusControl
            copy.color = WorkbenchStyles.field
            copy.fillRoundRect(0, 0, width, height, arc, arc)
            val focused = child.isFocusOwner
            copy.color = when {
                invalid -> WorkbenchStyles.danger
                focused -> WorkbenchStyles.accent
                else -> WorkbenchStyles.line
            }
            copy.stroke = BasicStroke(JBUI.scale(if (focused || invalid) 1.5f else 1f))
            copy.drawRoundRect(0, 0, width - 1, height - 1, arc, arc)
            copy.dispose(); super.paintComponent(g)
        }
    }

    private class PlaceholderArea(private val placeholder: String) : JBTextArea() {
        init {
            lineWrap = true; wrapStyleWord = true; rows = 3
            border = WorkbenchMetrics.inset(); isOpaque = false
            font = WorkbenchStyles.font(12.5f); foreground = WorkbenchStyles.text; caretColor = WorkbenchStyles.accent
            document.addDocumentListener(object : DocumentListener {
                override fun insertUpdate(e: DocumentEvent) = repaint()
                override fun removeUpdate(e: DocumentEvent) = repaint()
                override fun changedUpdate(e: DocumentEvent) = repaint()
            })
        }
        override fun paintComponent(g: Graphics) {
            super.paintComponent(g)
            if (text.isEmpty()) {
                val copy = g.create() as Graphics2D
                copy.color = WorkbenchStyles.tertiary; copy.font = font
                val metrics = copy.fontMetrics
                val area = contentWidth()
                copy.drawString(placeholder, insets.left + 1, insets.top + metrics.ascent + 1)
                copy.dispose()
            }
        }
        private fun contentWidth() = width - insets.left - insets.right
    }

    private fun textField(name: String, value: String, placeholder: String, invalid: Boolean,
                          onValue: (String) -> Unit): JComponent {
        val field = JBTextField(value).apply {
            this.name = name; font = WorkbenchStyles.font(12.5f); foreground = WorkbenchStyles.text
            background = WorkbenchStyles.field; isOpaque = false; border = WorkbenchMetrics.inset(1, 0, 1, 0)
            toolTipText = placeholder
            accessibleContext.accessibleName = placeholder
        }
        val shell = InputCard(field, invalid)
        field.document.addDocumentListener(object : DocumentListener {
            override fun insertUpdate(e: DocumentEvent) = changed()
            override fun removeUpdate(e: DocumentEvent) = changed()
            override fun changedUpdate(e: DocumentEvent) = changed()
            private fun changed() {
                onValue(field.text)
                if (field.text.isNotBlank() && shell.invalid) shell.markInvalid(false)
            }
        })
        shell.maximumSize = Dimension(Int.MAX_VALUE, shell.preferredSize.height)
        shell.minimumSize = Dimension(0, shell.preferredSize.height)
        return shell
    }

    private fun textAreaField(name: String, value: String, placeholder: String, invalid: Boolean,
                              onValue: (String) -> Unit): JComponent {
        val area = PlaceholderArea(placeholder).apply {
            this.name = name; text = value; accessibleContext.accessibleName = placeholder
        }
        val scroll = JBScrollPane(area).apply {
            border = WorkbenchMetrics.inset(); isOpaque = false; viewport.isOpaque = false
            horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
            verticalScrollBarPolicy = ScrollPaneConstants.VERTICAL_SCROLLBAR_AS_NEEDED
            preferredSize = Dimension(0, JBUI.scale(72))
            minimumSize = Dimension(0, JBUI.scale(72))
        }
        val shell = InputCard(scroll, invalid)
        area.document.addDocumentListener(object : DocumentListener {
            override fun insertUpdate(e: DocumentEvent) = changed()
            override fun removeUpdate(e: DocumentEvent) = changed()
            override fun changedUpdate(e: DocumentEvent) = changed()
            private fun changed() {
                onValue(area.text)
                if (area.text.isNotBlank() && shell.invalid) shell.markInvalid(false)
            }
        })
        return shell
    }

    private fun labelWithCount(label: JComponent, count: JLabel, top: JComponent): JComponent =
        object : JPanel(BorderLayout(0, WorkbenchMetrics.px(4))) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            override fun getMinimumSize() = Dimension(0, preferredSize.height)
        }.apply {
            isOpaque = false
            add(top, BorderLayout.NORTH)
            add(object : JPanel(BorderLayout()) {
                init { isOpaque = false; add(label, BorderLayout.CENTER); add(count, BorderLayout.SOUTH) }
            }, BorderLayout.CENTER)
        }

    private fun choiceChip(text: String, icon: Icon? = null, selected: Boolean, name: String? = null): WorkbenchChoiceChip =
        WorkbenchChoiceChip(text, selected, icon).apply {
            if (name != null) this.name = name
            accessibleContext.accessibleName = text
        }

    private fun styleRows(): List<JComponent> {
        val paletteKeys = listOf(
            Triple("harmony", WorkbenchText.text("鸿蒙蓝", "Harmony blue"), Color(0x5c8df6)),
            Triple("sea-blue", WorkbenchText.text("海盐蓝", "Sea blue"), Color(0x4aa3c7)),
            Triple("teal", WorkbenchText.text("青黛", "Teal"), Color(0x2a9d8f)),
            Triple("amber", WorkbenchText.text("琥珀", "Amber"), Color(0xd9a441)),
            Triple("coral", WorkbenchText.text("珊瑚", "Coral"), Color(0xe07a6b)),
            Triple("jade", WorkbenchText.text("翡翠", "Jade"), Color(0x4fb783))
        )
        val rows = mutableListOf<JComponent>()
        val paletteGroup = ButtonGroup()
        val paletteRow = FlowLayout(FlowLayout.LEFT, JBUI.scale(4), 0).let { JPanel(it).apply { isOpaque = false } }
        paletteKeys.forEach { (value, label, color) ->
            val chip = choiceChip(label, WorkbenchChoiceChip.swatch(color), draft.options.palette == value, "quallens.design-brief-palette-$value")
            paletteGroup.add(chip)
            chip.addActionListener {
                if (!chip.isSelected) chip.isSelected = true
                else { draft.options.palette = value; syncOptions() }
            }
            paletteRow.add(chip)
        }
        rows += styleRow(WorkbenchText.text("配色", "Palette"), paletteRow)

        val themeGroup = ButtonGroup()
        val themeRow = JPanel(FlowLayout(FlowLayout.LEFT, JBUI.scale(4), 0)).apply { isOpaque = false }
        listOf("system" to WorkbenchText.text("跟随系统", "System"), "light" to WorkbenchText.text("浅色", "Light"),
            "dark" to WorkbenchText.text("深色", "Dark")).forEach { (value, label) ->
            val chip = choiceChip(label, null, draft.options.theme == value, "quallens.design-brief-theme-$value")
            themeGroup.add(chip)
            chip.addActionListener {
                if (!chip.isSelected) chip.isSelected = true
                else { draft.options.theme = value; syncOptions() }
            }
            themeRow.add(chip)
        }
        rows += styleRow(WorkbenchText.text("主题", "Theme"), themeRow)

        val styleGroup = ButtonGroup()
        val styleRowPanel = JPanel(FlowLayout(FlowLayout.LEFT, JBUI.scale(4), 0)).apply { isOpaque = false }
        listOf("native" to WorkbenchText.text("原生简洁", "Native"), "spatial" to WorkbenchText.text("空间层次", "Spatial"),
            "professional" to WorkbenchText.text("专业工具", "Professional"),
            "immersive" to WorkbenchText.text("沉浸深色", "Immersive")).forEach { (value, label) ->
            val chip = choiceChip(label, null, draft.options.style == value, "quallens.design-brief-style-$value")
            styleGroup.add(chip)
            chip.addActionListener {
                if (!chip.isSelected) chip.isSelected = true
                else { draft.options.style = value; syncOptions() }
            }
            styleRowPanel.add(chip)
        }
        rows += styleRow(WorkbenchText.text("风格", "Style"), styleRowPanel)
        return rows
    }

    private fun styleRow(label: String, controls: JComponent): JComponent =
        object : JPanel(BorderLayout(JBUI.scale(8), 0)) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            override fun getMinimumSize() = Dimension(0, preferredSize.height)
        }.apply {
            isOpaque = false
            add(JLabel(label).apply { font = WorkbenchStyles.font(11f); foreground = WorkbenchStyles.tertiary }, BorderLayout.WEST)
            add(controls, BorderLayout.CENTER)
        }

    private fun devicesRow(): JComponent {
        val chips = linkedMapOf<String, WorkbenchChoiceChip>()
        val row = JPanel(FlowLayout(FlowLayout.LEFT, JBUI.scale(5), 0)).apply { isOpaque = false }
        listOf("phone" to WorkbenchText.text("手机", "Phone"), "foldable" to WorkbenchText.text("折叠屏", "Foldable"),
            "tablet" to WorkbenchText.text("平板", "Tablet"), "pc" to WorkbenchText.text("电脑", "PC")).forEach { (id, label) ->
            val chip = choiceChip(label, null, id in draft.options.devices, "quallens.design-brief-device-$id")
            chips[id] = chip
            chip.addActionListener {
                val selected = chips.filterValues { it.isSelected }.keys.toList()
                if (selected.isEmpty()) chip.isSelected = true
                draft.options.devices = chips.filterValues { it.isSelected }.keys.toMutableList().ifEmpty { mutableListOf("phone") }
                syncOptions()
            }
            row.add(chip)
        }
        return fieldBlock(labelRow(WorkbenchText.text("支持设备", "Supported devices"), required = true,
            hint = WorkbenchText.text("可多选，至少 1 项", "Multi-select, at least one")), row)
    }

    private fun scopeControl(errorField: Boolean = false): JComponent {
        class SegButton(text: String, selected: Boolean) : JToggleButton(text, selected) {
            init {
                isOpaque = false; isContentAreaFilled = false; isBorderPainted = false; isFocusPainted = false
                font = WorkbenchStyles.font(11f, selected); foreground = if (selected) WorkbenchStyles.accent else WorkbenchStyles.muted
                border = WorkbenchMetrics.inset(4, 6, 4, 6); cursor = Cursor.getPredefinedCursor(Cursor.HAND_CURSOR)
            }
            override fun updateUI() { super.updateUI(); font = WorkbenchStyles.font(11f, isSelected) }
            override fun getPreferredSize(): Dimension {
                val metrics = getFontMetrics(font)
                return Dimension(maxOf(JBUI.scale(44), metrics.stringWidth(text) + JBUI.scale(12)), metrics.height + JBUI.scale(8))
            }
            override fun paintComponent(g: Graphics) {
                val copy = g.create() as Graphics2D
                copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                val arc = WorkbenchMetrics.px(7)
                if (isSelected) {
                    copy.color = WorkbenchStyles.selection
                    copy.fillRoundRect(0, 0, width, height, arc, arc)
                    copy.color = WorkbenchStyles.tint(WorkbenchStyles.accent)
                    copy.drawRoundRect(0, 0, width - 1, height - 1, arc, arc)
                }
                if (isFocusOwner) {
                    copy.color = WorkbenchStyles.accent; copy.stroke = BasicStroke(JBUI.scale(1.5f))
                    copy.drawRoundRect(0, 0, width - 1, height - 1, arc, arc)
                }
                foreground = if (isSelected) WorkbenchStyles.accent else WorkbenchStyles.muted
                copy.dispose(); super.paintComponent(g)
            }
        }
        val box = object : JPanel(BorderLayout()) {
            override fun paintComponent(g: Graphics) {
                val copy = g.create() as Graphics2D
                copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                val arc = WorkbenchMetrics.px(10)
                copy.color = WorkbenchStyles.pane
                copy.fillRoundRect(0, 0, width, height, arc, arc)
                copy.color = WorkbenchStyles.line
                copy.drawRoundRect(0, 0, width - 1, height - 1, arc, arc)
                copy.dispose(); super.paintComponent(g)
            }
        }.apply { isOpaque = false; border = WorkbenchMetrics.inset(3, 3, 3, 3) }
        val group = ButtonGroup()
        val row = JPanel(GridLayout(1, 3, JBUI.scale(2), 0)).apply { isOpaque = false }
        listOf("auto" to WorkbenchText.text("自动识别", "Auto"), "single" to WorkbenchText.text("单页", "Single"),
            "suite" to WorkbenchText.text("整套", "Suite")).forEach { (value, label) ->
            val button = SegButton(label, draft.options.scope == value).apply { name = "quallens.design-brief-scope-$value" }
            group.add(button)
            button.addActionListener {
                if (!button.isSelected) button.isSelected = true
                else {
                    draft.options.scope = value
                    if (value == "suite") draft.options.pageType = "auto"
                    syncOptions()
                    render()
                }
            }
            row.add(button)
        }
        box.add(row, BorderLayout.CENTER)
        return box
    }

    private data class PageChoice(val label: String, val value: String) {
        override fun toString() = label
    }

    private fun pageChoices(): List<PageChoice> = listOf(
        PageChoice(WorkbenchText.text("自动识别", "Auto"), "auto"),
        PageChoice(WorkbenchText.text("首页", "Home"), "home"),
        PageChoice(WorkbenchText.text("列表", "List"), "list"),
        PageChoice(WorkbenchText.text("详情", "Detail"), "detail"),
        PageChoice(WorkbenchText.text("表单", "Form"), "form"),
        PageChoice(WorkbenchText.text("仪表盘", "Dashboard"), "dashboard"),
        PageChoice(WorkbenchText.text("设置", "Settings"), "settings"),
        PageChoice(WorkbenchText.text("引导", "Onboarding"), "onboarding")
    )

    private inner class PageChoiceBox(choices: List<PageChoice>, selectedValue: String) : JComboBox<PageChoice>(choices.toTypedArray()) {
        init {
            name = "quallens.design-brief-page-type"
            isOpaque = false; border = WorkbenchMetrics.inset(0, 8, 0, 3)
            font = WorkbenchStyles.font(12f)
            selectedItem = choices.firstOrNull { it.value == selectedValue } ?: choices.first()
            isEnabled = draft.options.scope != "suite"
            toolTipText = if (isEnabled) WorkbenchText.text("选择页面类型", "Choose page type")
                else WorkbenchText.text("整套页面由需求描述逐页说明", "Describe page types per page in the brief")
            getAccessibleContext().accessibleName = toolTipText
            renderer = ListCellRenderer { _, value, _, isSelected, _ ->
                JLabel((value as? PageChoice)?.label.orEmpty()).apply {
                    font = WorkbenchStyles.font(12f); foreground = WorkbenchStyles.text
                    background = if (isSelected) WorkbenchStyles.selection else WorkbenchStyles.card
                    isOpaque = true; border = WorkbenchMetrics.inset(6, 8, 6, 8)
                }
            }
            addActionListener {
                (selectedItem as? PageChoice)?.let { draft.options.pageType = it.value; syncOptions() }
            }
        }
        override fun updateUI() {
            setUI(object : javax.swing.plaf.basic.BasicComboBoxUI() {
                override fun createArrowButton() = WorkbenchStyles.icon(WorkbenchIcons.get("chevron", 10, WorkbenchStyles.tertiary), "", "", {}).apply {
                    isFocusable = false; putClientProperty("quallens.ghost", true)
                }
                override fun createPopup(): javax.swing.plaf.basic.ComboPopup =
                    object : javax.swing.plaf.basic.BasicComboPopup(comboBox as JComboBox<Any>) {
                        init { setBorderPainted(false); background = WorkbenchStyles.card }
                    }
                override fun paintCurrentValueBackground(g: Graphics, bounds: Rectangle, hasFocus: Boolean) {}
                override fun paintCurrentValue(g: Graphics, bounds: Rectangle, hasFocus: Boolean) {
                    g.font = comboBox.font
                    g.color = if (isEnabled) WorkbenchStyles.text else WorkbenchStyles.tertiary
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
            font = WorkbenchStyles.font(12f)
        }
        private fun modelLabel(item: Any?): String = (item as? PageChoice)?.label.orEmpty()
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            copy.color = if (isEnabled) WorkbenchStyles.field else WorkbenchStyles.card
            copy.fillRoundRect(0, 0, width, height, WorkbenchMetrics.radiusControl, WorkbenchMetrics.radiusControl)
            if (!isEnabled) copy.composite = java.awt.AlphaComposite.getInstance(java.awt.AlphaComposite.SRC_OVER, .55f)
            super.paintComponent(copy); copy.dispose()
        }
        override fun getPreferredSize(): Dimension {
            val height = JBUI.scale(30)
            return Dimension(minOf(JBUI.scale(220), maxOf(JBUI.scale(96), getFontMetrics(font).stringWidth(modelLabel(selectedItem)) + height + JBUI.scale(28))), height)
        }
    }

    private fun pageTypeControl(): JComponent {
        val choices = pageChoices()
        val combo = PageChoiceBox(choices, draft.options.pageType)
        val shell = InputCard(combo)
        shell.maximumSize = Dimension(Int.MAX_VALUE, shell.preferredSize.height)
        shell.minimumSize = Dimension(0, shell.preferredSize.height)
        return shell
    }

    private fun buildCard(): JComponent {
        val revising = draft.revising
        val missing = if (errorVisible) lastMissing else emptyList()
        val invalid = { field: String -> errorVisible && DesignBriefGuide.missingField(missing, field) }

        val body = VerticalPanel().apply { alignmentX = 0f }
        val header = JPanel(BorderLayout(JBUI.scale(9), 0)).apply {
            isOpaque = false
            add(object : WorkbenchSurface(8, true) {
                init {
                    background = WorkbenchStyles.selection; border = WorkbenchMetrics.inset(7)
                    add(JLabel(WorkbenchIcons.get(if (revising) "pen" else "panel", 14, WorkbenchStyles.accent)))
                }
            }, BorderLayout.WEST)
            val titles = JPanel().apply {
                isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
                val titleRow = JPanel(FlowLayout(FlowLayout.LEFT, JBUI.scale(7), 0)).apply {
                    isOpaque = false
                    add(JLabel(if (revising) WorkbenchText.text("修订所选页", "Revise selected page")
                        else WorkbenchText.text("UI 设计需求", "UI design brief")).apply {
                        name = "quallens.design-brief-title"; font = WorkbenchStyles.font(14f, true); foreground = WorkbenchStyles.text
                    })
                    val tag = if (revising) WorkbenchText.text("设计 ${draft.options.parentDesignId.orEmpty().take(8)} · 第 $parentVersion 版",
                        "Design ${draft.options.parentDesignId.orEmpty().take(8)} · v$parentVersion")
                        else WorkbenchText.text("新建设计", "New design")
                    add(WorkbenchBadge(tag, WorkbenchStyles.card, WorkbenchStyles.line, WorkbenchStyles.tertiary, 5, 6, 2, false))
                }
                add(titleRow)
                add(JLabel(if (revising) WorkbenchText.text("仅修改所选页面，其余页面与参数保持不变", "Only the selected page changes; other options stay")
                    else WorkbenchText.text("填写关键信息，生成高保真界面与规范说明", "Describe the essentials for a previewable UI and spec")).apply {
                    font = WorkbenchStyles.font(11.5f); foreground = WorkbenchStyles.tertiary
                    alignmentX = 0f
                })
                components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
            }
            add(titles, BorderLayout.CENTER)
            add(WorkbenchStyles.icon(WorkbenchIcons.get("close", 12, WorkbenchStyles.tertiary),
                WorkbenchText.text("退出 UI 设计", "Exit UI design"), "quallens.design-brief-close") { onCancel() }.apply {
                putClientProperty("quallens.compact", Dimension(26, 26)); putClientProperty("quallens.ghost", true)
                border = WorkbenchMetrics.inset()
            }, BorderLayout.EAST)
        }
        body.add(full(header)); body.add(WorkbenchKit.gap(11))

        if (!revising) {
            val product = textField("quallens.design-brief-product", draft.product,
                WorkbenchText.text("例如：门店设备管理", "e.g. Store device management"), invalid("product")) {
                draft.product = it; clearError()
            }
            val users = textField("quallens.design-brief-users", draft.users,
                WorkbenchText.text("例如：门店店长与巡店员", "e.g. Store managers and field staff"), invalid("users")) {
                draft.users = it; clearError()
            }
            firstFocusable = product
            body.add(full(fieldBlock(labelRow(WorkbenchText.text("产品 / 场景", "Product / scenario"), required = true), product)))
            body.add(WorkbenchKit.gap(9))
            body.add(full(fieldBlock(labelRow(WorkbenchText.text("目标用户", "Target users"), required = true), users)))
            body.add(WorkbenchKit.gap(9))
            body.add(full(devicesRow()))
            body.add(WorkbenchKit.gap(9))

            val scopeField = fieldBlock(labelRow(WorkbenchText.text("页面范围", "Page scope"), required = true), scopeControl())
            val pageField = fieldBlock(labelRow(WorkbenchText.text("页面类型", "Page type")), pageTypeControl())
            body.add(full(object : JPanel(GridLayout(1, 2, JBUI.scale(10), 0)) {
                init { isOpaque = false; add(scopeField); add(pageField) }
            }))
            body.add(WorkbenchKit.gap(10))

            val styleTitle = JLabel(WorkbenchText.text("视觉风格", "Visual style")).apply {
                font = WorkbenchStyles.font(11.5f); foreground = WorkbenchStyles.tertiary
            }
            body.add(full(styleTitle)); body.add(WorkbenchKit.gap(4))
            styleRows().forEach { row -> body.add(full(row)); body.add(WorkbenchKit.gap(4)) }
            body.add(WorkbenchKit.gap(6))

            val descCount = JLabel("${draft.description.length} / 16000").apply {
                font = WorkbenchStyles.font(10f); foreground = WorkbenchStyles.tertiary
                horizontalAlignment = SwingConstants.RIGHT
            }
            val descTop = labelRow(WorkbenchText.text("页面描述", "Page description"), required = true,
                hint = WorkbenchText.text("说明页面名称、目标、核心内容与关键操作", "Page name, goal, key content and key actions"))
            val descArea = textAreaField("quallens.design-brief-desc", draft.description,
                WorkbenchText.text("例如：首页展示设备总览与告警，点击设备进入详情…", "e.g. Home shows device overview and alerts; tap a device to open details…"),
                invalid("description")) { draft.description = it; descCount.text = "${it.length} / 16000"; clearError() }
            body.add(full(labelWithCount(descArea, descCount, descTop)))
            body.add(WorkbenchKit.gap(9))

            val constraints = textField("quallens.design-brief-constraints", draft.constraints,
                WorkbenchText.text("例如：保留品牌元素、不要出现的页面、仅示例数据等", "e.g. Brand elements to keep, pages to avoid, sample data only"), false) {
                draft.constraints = it
            }
            body.add(full(fieldBlock(labelRow(WorkbenchText.text("约束", "Constraints"), hint = WorkbenchText.text("可选", "Optional")), constraints)))
        } else {
            val inheritBox = object : JPanel(BorderLayout()) {
                override fun paintComponent(g: Graphics) {
                    val copy = g.create() as Graphics2D
                    copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                    val arc = WorkbenchMetrics.radiusControl
                    copy.color = WorkbenchStyles.pane; copy.fillRoundRect(0, 0, width, height, arc, arc)
                    copy.color = WorkbenchStyles.line; copy.drawRoundRect(0, 0, width - 1, height - 1, arc, arc)
                    copy.dispose(); super.paintComponent(g)
                }
            }.apply {
                isOpaque = false; border = WorkbenchMetrics.inset(8, 9, 8, 9)
                val content = JPanel().apply {
                    isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
                    val row = JPanel(BorderLayout(JBUI.scale(8), 0)).apply {
                        isOpaque = false
                        val left = JPanel(FlowLayout(FlowLayout.LEFT, JBUI.scale(5), 0)).apply {
                            isOpaque = false
                            add(JLabel(WorkbenchText.text("继承参数", "Inherited")).apply {
                                font = WorkbenchStyles.font(11f); foreground = WorkbenchStyles.tertiary
                            })
                            add(WorkbenchBadge(DesignBriefGuide.styleLabelText(draft.options.style), WorkbenchStyles.card, WorkbenchStyles.line, WorkbenchStyles.muted, 5, 6, 2, false))
                            add(WorkbenchBadge(DesignBriefGuide.themeLabelText(draft.options.theme), WorkbenchStyles.card, WorkbenchStyles.line, WorkbenchStyles.muted, 5, 6, 2, false))
                            add(WorkbenchBadge(DesignBriefGuide.deviceLabelText(draft.options.devices.firstOrNull() ?: "phone"),
                                WorkbenchStyles.card, WorkbenchStyles.line, WorkbenchStyles.muted, 5, 6, 2, false))
                        }
                        add(left, BorderLayout.CENTER)
                        add(WorkbenchStyles.quiet(WorkbenchStyles.button(
                            if (reviseAdjust) WorkbenchText.text("收起", "Hide") else WorkbenchText.text("调整", "Adjust"),
                            "quallens.design-brief-adjust") { reviseAdjust = !reviseAdjust; render() }).apply {
                            font = WorkbenchStyles.font(11f); border = WorkbenchMetrics.inset(3, 7, 3, 7)
                        }, BorderLayout.EAST)
                    }
                    add(row)
                    if (reviseAdjust) {
                        add(WorkbenchKit.gap(6))
                        add(object : JPanel(BorderLayout()) {
                            override fun paintComponent(g: Graphics) {
                                g.color = WorkbenchStyles.line; g.fillRect(0, 0, width, 1); super.paintComponent(g)
                            }
                        }.apply { isOpaque = false; border = WorkbenchMetrics.inset(1, 0, 5, 0) })
                        styleRows().forEach { style ->
                            add(style); add(WorkbenchKit.gap(4))
                        }
                    }
                    components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
                }
                add(content, BorderLayout.CENTER)
            }
            body.add(full(inheritBox)); body.add(WorkbenchKit.gap(10))

            val revCount = JLabel("${draft.revisionText.length} / 16000").apply {
                font = WorkbenchStyles.font(10f); foreground = WorkbenchStyles.tertiary
                horizontalAlignment = SwingConstants.RIGHT
            }
            val revTop = labelRow(WorkbenchText.text("修改要求", "What to change"), required = true)
            val revArea = textAreaField("quallens.design-brief-revision", draft.revisionText,
                WorkbenchText.text("例如：顶部增加设备状态筛选，并压缩概览卡片间距…", "e.g. Add status filters at top and tighten overview card spacing…"),
                invalid("revision")) { draft.revisionText = it; revCount.text = "${it.length} / 16000"; clearError() }
            val revInner = revArea.getComponent(0) as? JBScrollPane
            firstFocusable = revInner?.viewport?.view as? JComponent
            body.add(full(labelWithCount(revArea, revCount, revTop)))
        }

        errorNotice = null
        if (errorVisible && missing.isNotEmpty()) {
            val notice = WorkbenchStyles.notice("", errorText(missing), WorkbenchStyles.danger).apply {
                name = "quallens.design-brief-error"
            }
            errorNotice = notice
            body.add(WorkbenchKit.gap(9)); body.add(full(notice))
        }

        val footer = JPanel(BorderLayout(JBUI.scale(10), 0)).apply {
            isOpaque = false; border = WorkbenchMetrics.inset(10, 0, 0, 0)
            add(JLabel(if (revising) WorkbenchText.text("描述要修改的内容即可；未提及部分保持不变", "Describe the changes; anything unmentioned stays the same")
                else WorkbenchText.text("带 * 为必填 · 也可以直接在下方描述应用", "* Required · You can also describe the app below")).apply {
                font = WorkbenchStyles.font(10.5f); foreground = WorkbenchStyles.tertiary
            }, BorderLayout.CENTER)
            add(JPanel(FlowLayout(FlowLayout.RIGHT, JBUI.scale(5), 0)).apply {
                isOpaque = false
                if (!revising) add(WorkbenchStyles.quiet(WorkbenchStyles.button(
                    WorkbenchText.text("重置", "Reset"), "quallens.design-brief-reset") { resetValues() }).apply {
                    font = WorkbenchStyles.font(12f); border = WorkbenchMetrics.inset(7, 8, 7, 8)
                })
                add(WorkbenchStyles.primary(WorkbenchStyles.button(
                    if (revising) WorkbenchText.text("生成修订", "Generate revision") else WorkbenchText.text("生成 UI 设计", "Generate UI design"),
                    "quallens.design-brief-submit") { submit() }).apply {
                    icon = WorkbenchIcons.get("spark", 12, WorkbenchStyles.onAccent); iconTextGap = JBUI.scale(5)
                    font = WorkbenchStyles.font(12f, true); border = WorkbenchMetrics.inset(7, 11, 7, 11)
                })
            }, BorderLayout.EAST)
        }
        body.add(WorkbenchKit.gap(2)); body.add(full(footer))

        val card = object : JPanel(BorderLayout()) {
            override fun paintComponent(g: Graphics) {
                val copy = g.create() as Graphics2D
                copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                val arc = WorkbenchMetrics.radiusCard
                copy.color = WorkbenchStyles.card
                copy.fillRoundRect(0, 0, width, height, arc, arc)
                copy.color = WorkbenchStyles.line
                copy.drawRoundRect(0, 0, width - 1, height - 1, arc, arc)
                copy.dispose(); super.paintComponent(g)
            }
        }.apply {
            name = "quallens.design-brief-card"; isOpaque = false
            border = WorkbenchMetrics.inset(14, 14, 12, 14)
            add(body, BorderLayout.CENTER)
        }
        return card
    }
}
