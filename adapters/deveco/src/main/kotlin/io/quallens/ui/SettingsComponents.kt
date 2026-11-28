package io.quallens.ui

import com.intellij.util.ui.JBUI
import java.awt.*
import javax.swing.*

/**
 * 设置页通用控件：分组标题、卡片、行、开关、单选、分段控件、空态与路径行。
 * 仅使用 WorkbenchTokens 语义色，随宿主主题与字号缩放。
 */
internal class SettingsSection(title: String, caption: String = "", trailing: JComponent? = null) :
    JPanel(BorderLayout(0, JBUI.scale(8))) {
    init {
        isOpaque = false
        border = JBUI.Borders.empty(0, 0, 12, 0)
        val heading = if (trailing == null) QualityText(title, 14f, true).apply {
            foreground = WorkbenchStyles.text; name = "quallens.settings-heading"; alignmentX = 0f
        } else SettingsHeader(title, WorkbenchStyles.centered(trailing), 14f)
        add(heading, BorderLayout.NORTH)
        if (caption.isNotEmpty()) add(QualityText(caption, 11.5f).apply {
            foreground = WorkbenchStyles.tertiary; alignmentX = 0f
        }, BorderLayout.CENTER)
    }
    override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    override fun getMinimumSize() = Dimension(0, preferredSize.height)
}

/** 深色/浅色描边卡片，内部按行排列；行间以 1px 分隔线区分。 */
internal class SettingsCard(radius: Int = 12) : WorkbenchSurface(radius) {
    init {
        layout = BoxLayout(this, BoxLayout.Y_AXIS)
        border = JBUI.Borders.empty(2, 0)
        background = WorkbenchStyles.card
        isOpaque = false
    }
    fun addRow(row: JComponent) {
        if (componentCount > 0) add(object : JComponent() {
            override fun getPreferredSize() = JBUI.size(0, 1)
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, JBUI.scale(1))
            override fun paintComponent(g: Graphics) {
                g.color = WorkbenchStyles.line; g.fillRect(insets.left + JBUI.scale(12), 0,
                    (width - insets.left - insets.right - JBUI.scale(24)).coerceAtLeast(0), 1)
            }
        }.apply { isOpaque = false })
        add(row)
    }
    override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    override fun getMinimumSize() = Dimension(0, preferredSize.height)
}

/** 标题 + 说明 + 右侧控件的一行；窄宽度下右侧控件换到下一行并按可用宽度换行。 */
internal class SettingsRow(title: String, description: String = "", trailing: JComponent? = null,
                           leading: JComponent? = null) :
    JPanel(BorderLayout(JBUI.scale(12), JBUI.scale(6))) {
    private val descriptionText = description.takeIf(String::isNotEmpty)?.let {
        QualityText(it, 11.5f).apply { foreground = WorkbenchStyles.tertiary; alignmentX = 0f }
    }
    private val titleText = QualityText(title, 12.5f, true).apply { foreground = WorkbenchStyles.text }
    private fun copyHeight(span: Int) = titleText.preferredHeightAt(span) +
        (descriptionText?.let { JBUI.scale(3) + it.preferredHeightAt(span) } ?: 0)
    private val copy = object : JPanel(null) {
        override fun doLayout() {
            val titleHeight = titleText.preferredHeightAt(width)
            val top = ((height - copyHeight(width)) / 2).coerceAtLeast(0)
            titleText.setBounds(0, top, width, titleHeight)
            descriptionText?.let {
                it.setBounds(0, top + titleHeight + JBUI.scale(3), width, it.preferredHeightAt(width))
            }
        }
    }.apply {
        isOpaque = false
        add(titleText)
        descriptionText?.let(::add)
    }
    private val trailingPanel = trailing?.let { control ->
        object : JPanel(null) {
            private fun controlHeight(span: Int) =
                (control as? WorkbenchSegment)?.heightForWidth(span) ?: control.preferredSize.height
            override fun getPreferredSize(): Dimension {
                val natural = control.preferredSize.width
                val available = innerWidth(availableWidth())
                return Dimension(natural, controlHeight(if (stackForWidth(available)) available else natural))
            }
            override fun doLayout() {
                val natural = controlHeight(width).coerceAtMost(height)
                val controlWidth = if (control is WorkbenchButton) minOf(width, control.preferredSize.width) else width
                control.setBounds(0, (height - natural) / 2, controlWidth, natural)
            }
        }.apply { isOpaque = false; add(control) }
    }
    private var stacked: Boolean? = null
    private val leading = leading
    private val trailingControl = trailing
    fun updateDescription(value: String) { descriptionText?.text = value; revalidate() }
    init {
        isOpaque = false
        border = JBUI.Borders.empty(8, 12)
        this.leading?.let { add(it, BorderLayout.WEST) }
        add(copy, BorderLayout.CENTER)
        trailingPanel?.let { add(it, BorderLayout.EAST) }
    }
    /** 窄行或右侧控件超过行宽一半时改为上下排列；避免 260px/150% 下控件被压成负尺寸。 */
    private fun stackForWidth(width: Int): Boolean =
        trailingControl != null && (width < JBUI.scale(320) || trailingControl.preferredSize.width > (width * 55) / 100)
    private fun availableWidth(): Int =
        WorkbenchStyles.viewportSpan(parent) ?: parent?.width?.takeIf { it > 0 } ?: width.takeIf { it > 0 } ?: JBUI.scale(720)
    private fun innerWidth(span: Int) = (span - insets.left - insets.right).coerceAtLeast(1)
    override fun getPreferredSize(): Dimension {
        val available = availableWidth()
        val span = innerWidth(available)
        val stack = stackForWidth(span)
        val trailingSize = trailingPanel?.preferredSize
        val leadingSize = leading?.takeIf { it.isVisible }?.preferredSize
        val leadingSpan = leadingSize?.let { it.width + layoutGap() } ?: 0
        val trailingSpan = if (!stack && trailingSize != null) trailingSize.width + layoutGap() else 0
        val copyHeight = maxOf(copyHeight((span - leadingSpan - trailingSpan).coerceAtLeast(1)), leadingSize?.height ?: 0)
        val trailingHeight = trailingSize?.height ?: 0
        return Dimension(available, (if (stack) copyHeight + JBUI.scale(6) + trailingHeight
            else maxOf(copyHeight, trailingHeight)) + insets.top + insets.bottom)
    }
    private fun layoutGap() = (layout as BorderLayout).hgap
    override fun doLayout() {
        val available = innerWidth(width)
        val stack = stackForWidth(available)
        if (stack != stacked) {
            stacked = stack
            removeAll()
            leading?.let { add(it, BorderLayout.WEST) }
            add(copy, BorderLayout.CENTER)
            trailingPanel?.let { add(it, if (stack) BorderLayout.SOUTH else BorderLayout.EAST) }
            revalidate()
        }
        super.doLayout()
    }
    override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    override fun getMinimumSize() = Dimension(0, preferredSize.height)
}

/** 卡片标题 + 右侧控件；260px/150% 下控件换到标题下方，标题不再被压成窄条。 */
internal class SettingsHeader(title: String, private val trailing: JComponent, titleSize: Float = 13f) :
    JPanel(BorderLayout(JBUI.scale(8), JBUI.scale(4))) {
    private val copy = QualityText(title, titleSize, true).apply {
        foreground = WorkbenchStyles.text; name = "quallens.settings-heading"; alignmentX = 0f
    }
    private var stacked: Boolean? = null
    init {
        isOpaque = false
        add(copy, BorderLayout.CENTER)
        add(trailing, BorderLayout.EAST)
    }
    private fun stackForWidth(width: Int): Boolean =
        width < JBUI.scale(320) || trailing.preferredSize.width > (width * 55) / 100
    private fun availableWidth(): Int =
        WorkbenchStyles.viewportSpan(this) ?: parent?.width?.takeIf { it > 0 } ?: width.takeIf { it > 0 } ?: JBUI.scale(720)
    override fun getPreferredSize(): Dimension {
        val available = availableWidth()
        val stack = stackForWidth((available - insets.left - insets.right).coerceAtLeast(JBUI.scale(80)))
        val copyHeight = copy.preferredSize.height
        val trailingHeight = trailing.preferredSize.height
        return Dimension(available, (if (stack) copyHeight + JBUI.scale(4) + trailingHeight
            else maxOf(copyHeight, trailingHeight)) + insets.top + insets.bottom)
    }
    override fun doLayout() {
        val available = (width - insets.left - insets.right).coerceAtLeast(JBUI.scale(80))
        val stack = stackForWidth(available)
        if (stack != stacked) {
            stacked = stack
            removeAll()
            add(copy, BorderLayout.CENTER)
            add(trailing, if (stack) BorderLayout.SOUTH else BorderLayout.EAST)
            revalidate()
        }
        super.doLayout()
    }
    override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    override fun getMinimumSize() = Dimension(0, preferredSize.height)
}

/** 参考图一/图二的拨动开关；选中为绿色轨道与白色滑块。 */
class WorkbenchSwitch(private val label: String, id: String) : JToggleButton() {
    init {
        name = id
        getAccessibleContext().setAccessibleName(label)
        toolTipText = label
        isOpaque = false; isContentAreaFilled = false; isBorderPainted = false; isFocusPainted = true
        isRolloverEnabled = true
        border = JBUI.Borders.empty(6)
    }
    override fun getPreferredSize() = JBUI.size(44, 30)
    override fun getMaximumSize() = preferredSize
    override fun getMinimumSize() = preferredSize
    override fun paintComponent(g: Graphics) {
        val copy = g.create() as Graphics2D
        copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
        if (!isEnabled) copy.composite = AlphaComposite.getInstance(AlphaComposite.SRC_OVER, .45f)
        val width = JBUI.scale(34); val height = JBUI.scale(18)
        val x = (getWidth() - width) / 2; val y = (getHeight() - height) / 2
        copy.color = if (isSelected) WorkbenchStyles.success else WorkbenchStyles.strongLine
        copy.fillRoundRect(x, y, width, height, height, height)
        val knob = height - JBUI.scale(4)
        copy.color = Color.WHITE
        copy.fillOval(if (isSelected) x + width - knob - JBUI.scale(2) else x + JBUI.scale(2), y + JBUI.scale(2), knob, knob)
        if (isFocusOwner) {
            copy.color = WorkbenchStyles.accent; copy.stroke = BasicStroke(JBUI.scale(1.5f))
            copy.drawRoundRect(x - JBUI.scale(2), y - JBUI.scale(2), width + JBUI.scale(4), height + JBUI.scale(4),
                height + JBUI.scale(4), height + JBUI.scale(4))
        }
        copy.dispose()
    }
}

/** 参考图四的蓝色单选点。 */
internal class SettingsRadio(text: String, id: String) : JRadioButton(text) {
    init {
        name = id
        isOpaque = false; font = WorkbenchStyles.font(12f)
        foreground = WorkbenchStyles.text
        border = JBUI.Borders.empty(8, 10)
        icon = DotIcon(false); selectedIcon = DotIcon(true)
        isFocusPainted = true
        getAccessibleContext().setAccessibleName(text)
        addItemListener { repaint() }
    }
    override fun updateUI() { super.updateUI(); font = WorkbenchStyles.font(12f) }
    private class DotIcon(private val selected: Boolean) : Icon {
        override fun getIconWidth() = JBUI.scale(16)
        override fun getIconHeight() = JBUI.scale(16)
        override fun paintIcon(c: Component?, g: Graphics, x: Int, y: Int) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            val size = iconWidth
            copy.color = if (selected) WorkbenchStyles.accent else WorkbenchStyles.strongLine
            copy.stroke = BasicStroke(JBUI.scale(1.4f))
            copy.drawOval(x + 1, y + 1, size - 3, size - 3)
            if (selected) {
                copy.color = WorkbenchStyles.accent
                val dot = size / 2 - JBUI.scale(2)
                copy.fillOval(x + (size - dot) / 2, y + (size - dot) / 2, dot, dot)
            }
            copy.dispose()
        }
    }
}

/** 参考图一的分段控件：用于模型预设等互斥选项。 */
internal class SettingsSegmented(labels: List<String>, ids: List<String>, private val change: (Int) -> Unit) : JPanel() {
    private val buttons = labels.mapIndexed { index, label ->
        object : JToggleButton(label) {
            init {
                name = ids.getOrNull(index); font = WorkbenchStyles.font(12f)
                isOpaque = false; isContentAreaFilled = false; isBorderPainted = false; isFocusPainted = true
                border = JBUI.Borders.empty(6, 14)
                getAccessibleContext().setAccessibleName(label)
                addActionListener { if (isSelected) select(index) }
            }
            override fun updateUI() { super.updateUI(); font = WorkbenchStyles.font(12f) }
            override fun paintComponent(g: Graphics) {
                val copy = g.create() as Graphics2D
                copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                if (isSelected) {
                    copy.color = WorkbenchStyles.card
                    copy.fillRoundRect(0, 0, width, height, JBUI.scale(7), JBUI.scale(7))
                    copy.color = WorkbenchStyles.strongLine
                    copy.drawRoundRect(0, 0, width - 1, height - 1, JBUI.scale(7), JBUI.scale(7))
                }
                foreground = if (isSelected) WorkbenchStyles.text else WorkbenchStyles.muted
                super.paintComponent(copy); copy.dispose()
            }
        }
    }
    init {
        isOpaque = false
        layout = GridLayout(1, labels.size.coerceAtLeast(1), JBUI.scale(4), 0)
        border = JBUI.Borders.empty(1)
        buttons.forEach(::add)
        buttons.firstOrNull()?.isSelected = true
    }
    private var selected = 0
    fun select(index: Int) {
        selected = index.coerceIn(0, buttons.lastIndex.coerceAtLeast(0))
        buttons.forEachIndexed { i, button -> button.isSelected = i == selected }
        repaint(); change(selected)
    }
    fun selectedIndex() = selected
    fun button(index: Int) = buttons.getOrNull(index)
    override fun paintComponent(g: Graphics) {
        val copy = g.create() as Graphics2D
        copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
        copy.color = WorkbenchStyles.card
        copy.fillRoundRect(0, 0, width - 1, height - 1, JBUI.scale(8), JBUI.scale(8))
        copy.color = WorkbenchStyles.line
        copy.drawRoundRect(0, 0, width - 1, height - 1, JBUI.scale(8), JBUI.scale(8))
        copy.dispose(); super.paintComponent(g)
    }
    override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    override fun getMinimumSize() = Dimension(0, preferredSize.height)
}

/** 参考图二/图四的居中空态：灰字说明 + 蓝色文字入口。 */
internal class SettingsEmptyState(text: String, vararg links: JComponent) : JPanel() {
    init {
        isOpaque = false
        layout = BoxLayout(this, BoxLayout.Y_AXIS)
        border = JBUI.Borders.empty(28, 12)
        add(WorkbenchStyles.centeredText(text, 12f).apply { alignmentX = .5f })
        if (links.isNotEmpty()) {
            add(Box.createVerticalStrut(JBUI.scale(10)))
            val row = JPanel().apply {
                isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS); alignmentX = .5f
                links.forEach { link -> link.alignmentX = .5f; add(link) }
            }
            add(row)
        }
        components.filterIsInstance<JComponent>().forEach { it.alignmentX = .5f }
    }
    override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    override fun getMinimumSize() = Dimension(0, preferredSize.height)
}

/** 参考图一的路径行：宽宽度标签在左、值在右；窄宽度自动上下排列，避免值被挤成 0。 */
internal class SettingsPathRow(label: String, value: String, clearId: String, folderId: String,
                               private val onClear: () -> Unit, private val onPick: () -> Unit) : JPanel(null) {
    private val labelComponent = JLabel(label).apply {
        font = WorkbenchStyles.font(12f); foreground = WorkbenchStyles.text
    }
    private val valueLabel = object : JLabel() {
        override fun updateUI() { super.updateUI(); font = WorkbenchStyles.font(11.5f) }
        override fun getPreferredSize(): Dimension {
            val natural = getFontMetrics(font).stringWidth(text ?: "")
            return Dimension(natural.coerceAtMost(JBUI.scale(420)), super.getPreferredSize().height)
        }
    }.apply {
        font = WorkbenchStyles.font(11.5f); foreground = WorkbenchStyles.muted
        horizontalAlignment = SwingConstants.LEFT
    }
    private val valuePanel = object : WorkbenchSurface(8) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply {
        background = WorkbenchStyles.input
        layout = BorderLayout(JBUI.scale(4), 0); border = JBUI.Borders.empty(4, 8)
        add(valueLabel, BorderLayout.CENTER)
        val clear = WorkbenchStyles.icon(WorkbenchIcons.get("close", 11, WorkbenchStyles.muted),
            WorkbenchText.text("清除路径", "Clear path"), clearId, onClear).apply {
            putClientProperty("quallens.compact", Dimension(26, 26))
        }
        val folder = WorkbenchStyles.icon(WorkbenchIcons.get("folder", 14, WorkbenchStyles.muted),
            WorkbenchText.text("选择安装路径", "Choose installation path"), folderId, onPick).apply {
            putClientProperty("quallens.compact", Dimension(26, 26))
        }
        add(JPanel().apply { isOpaque = false; layout = BoxLayout(this, BoxLayout.X_AXIS); add(clear); add(folder) }, BorderLayout.EAST)
    }
    init {
        isOpaque = false; border = JBUI.Borders.empty(8, 12)
        add(labelComponent); add(valuePanel)
        update(value)
    }
    fun update(value: String) {
        valueLabel.text = value.ifEmpty { WorkbenchText.text("自动发现", "Auto") }
        valueLabel.toolTipText = value.ifEmpty { WorkbenchText.text("自动发现", "Auto-detect") }
        valueLabel.getAccessibleContext().setAccessibleName(valueLabel.text)
        revalidate(); repaint()
    }
    private fun compact() = (width.takeIf { it > 0 } ?: parent?.width ?: 0) in 1 until JBUI.scale(340)
    override fun getPreferredSize(): Dimension {
        val labelSize = labelComponent.preferredSize
        val valueHeight = valuePanel.preferredSize.height
        val height = if (compact()) insets.top + labelSize.height + JBUI.scale(4) + valueHeight + insets.bottom
            else maxOf(labelSize.height, valueHeight) + insets.top + insets.bottom
        return Dimension(0, height)
    }
    override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    override fun getMinimumSize() = Dimension(0, preferredSize.height)
    override fun doLayout() {
        val available = width - insets.left - insets.right
        val labelSize = labelComponent.preferredSize
        if (compact()) {
            labelComponent.setBounds(insets.left, insets.top, available, labelSize.height)
            val top = insets.top + labelSize.height + JBUI.scale(4)
            valuePanel.setBounds(insets.left, top, available, (height - top - insets.bottom).coerceAtLeast(0))
        } else {
            labelComponent.setBounds(insets.left, insets.top + (height - insets.top - insets.bottom - labelSize.height) / 2,
                labelSize.width, labelSize.height)
            val x = insets.left + labelSize.width + JBUI.scale(12)
            valuePanel.setBounds(x, insets.top, (width - x - insets.right).coerceAtLeast(0), height - insets.top - insets.bottom)
        }
    }
}

/** 文字链接：蓝色、无边框、悬停浅底。 */
internal fun settingsLink(text: String, id: String, action: () -> Unit): JButton =
    WorkbenchStyles.button(text, id, action).apply {
        putClientProperty("quallens.ghost", true)
        foreground = WorkbenchStyles.accent
        font = WorkbenchStyles.font(12f)
        border = JBUI.Borders.empty(5, 8)
    }

/** 图标按钮（刷新/新增/更多），用于参考图一的工具栏。 */
internal fun settingsIconButton(icon: String, label: String, id: String, action: () -> Unit): JButton =
    WorkbenchStyles.icon(WorkbenchIcons.get(icon, 16, WorkbenchStyles.muted), label, id, action).apply {
        putClientProperty("quallens.compact", Dimension(30, 30))
    }

/** 让子组件占用整行宽度，避免 BoxLayout 依据内容宽度收缩。 */
internal fun settingsFullWidth(component: JComponent): JComponent = object : JPanel(BorderLayout()) {
    override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    override fun getMinimumSize() = Dimension(0, preferredSize.height)
}.apply {
    isOpaque = false; alignmentX = 0f; add(component)
}
