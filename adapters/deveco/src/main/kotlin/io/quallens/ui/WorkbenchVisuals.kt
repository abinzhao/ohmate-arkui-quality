package io.quallens.ui

import com.intellij.util.ui.JBUI
import java.awt.*
import java.awt.geom.RoundRectangle2D
import javax.swing.Icon
import javax.swing.JComponent
import javax.swing.JLabel
import javax.swing.JToggleButton
import javax.swing.Timer

/** 小号圆角徽标：状态片、步数、行号范围与规则标签共用。 */
internal class WorkbenchBadge(text: String = "", fill: Color = WorkbenchStyles.selection,
                              borderTone: Color? = WorkbenchStyles.line, foreground: Color = WorkbenchStyles.accent,
                              radius: Int = WorkbenchMetrics.radiusSmall, horizontal: Int = 7, vertical: Int = 2,
                              bold: Boolean = false) : JLabel(text) {
    private var fillColor = fill
    private var borderColor = borderTone
    private var textColor = foreground
    private var corner = radius
    private var boldText = bold

    init {
        isOpaque = false
        this.border = WorkbenchMetrics.inset(vertical, horizontal)
        font = WorkbenchStyles.font(10.5f, bold)
    }

    fun update(value: String, fill: Color? = null, borderTone: Color? = null, foreground: Color? = null) {
        text = value
        if (fill != null) fillColor = fill
        if (borderTone != null) borderColor = borderTone
        if (foreground != null) textColor = foreground
        revalidate(); repaint()
    }

    override fun updateUI() {
        super.updateUI(); font = WorkbenchStyles.font(10.5f, boldText)
        foreground = textColor; revalidate()
    }

    override fun paintComponent(g: Graphics) {
        foreground = textColor
        val copy = g.create() as Graphics2D
        copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
        val arc = WorkbenchMetrics.px(corner)
        copy.color = fillColor
        copy.fillRoundRect(0, 0, width, height, arc, arc)
        borderColor?.let {
            copy.color = it
            copy.drawRoundRect(0, 0, width - 1, height - 1, arc, arc)
        }
        copy.dispose()
        super.paintComponent(g)
    }
}

/** 2px 行内进度线：analysis card 的轻量活动指示。 */
internal class WorkbenchProgressLine : JComponent() {
    private var active = false
    private var phase = 0f
    private val timer = Timer(33) {
        phase = (phase + 0.035f) % 1f
        repaint()
    }

    init {
        isOpaque = false
        name = "quallens.progress-line"
    }

    fun setActive(value: Boolean) {
        if (active == value) return
        active = value
        if (value) {
            if (isShowing) timer.start()
        } else timer.stop()
        repaint()
    }

    override fun addNotify() { super.addNotify(); if (active) timer.start() }
    override fun removeNotify() { timer.stop(); super.removeNotify() }
    override fun getPreferredSize() = Dimension(0, WorkbenchMetrics.px(2) + insets.top + insets.bottom)
    override fun getMinimumSize() = Dimension(0, preferredSize.height)
    override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)

    override fun paintComponent(g: Graphics) {
        val copy = g.create() as Graphics2D
        copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
        val height = WorkbenchMetrics.px(2)
        val y = insets.top + ((this.height - insets.top - insets.bottom - height) / 2)
        copy.color = WorkbenchStyles.line
        copy.fillRoundRect(0, y, width, height, height, height)
        if (active && width > 0) {
            val segment = (width * 0.38f).toInt().coerceAtLeast(WorkbenchMetrics.px(18))
            val x = ((width + segment) * phase - segment).toInt()
            val paint = LinearGradientPaint(x.toFloat(), 0f, (x + segment).toFloat(), 0f,
                floatArrayOf(0f, .45f, .55f, 1f),
                arrayOf(Color(WorkbenchStyles.accent.red, WorkbenchStyles.accent.green, WorkbenchStyles.accent.blue, 0),
                    WorkbenchStyles.accent, WorkbenchStyles.accent, Color(WorkbenchStyles.accent.red, WorkbenchStyles.accent.green, WorkbenchStyles.accent.blue, 0)))
            copy.paint = paint
            copy.fill(RoundRectangle2D.Float(x.toFloat(), y.toFloat(), segment.toFloat(), height.toFloat(), height.toFloat(), height.toFloat()))
        }
        copy.dispose()
    }
}

/** 三颗延迟点的轻量输入指示。 */
internal class WorkbenchTypingDots : JComponent() {
    private var active = false
    private var tick = 0
    private val timer = Timer(160) { tick = (tick + 1) % 3; repaint() }

    init { isOpaque = false; name = "quallens.typing-dots" }
    fun setActive(value: Boolean) {
        if (active == value) return
        active = value
        if (value) { if (isShowing) timer.start() } else timer.stop()
        repaint()
    }
    override fun addNotify() { super.addNotify(); if (active) timer.start() }
    override fun removeNotify() { timer.stop(); super.removeNotify() }
    override fun getPreferredSize() = JBUI.size(18, 12)
    override fun getMinimumSize() = preferredSize
    override fun getMaximumSize() = preferredSize
    override fun paintComponent(g: Graphics) {
        val copy = g.create() as Graphics2D
        copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
        val size = JBUI.scale(4); val gap = JBUI.scale(3)
        val total = size * 3 + gap * 2
        val startX = (width - total) / 2; val y = (height - size) / 2
        for (index in 0 until 3) {
            val alpha = if (!active) .35f else if (index == tick) 1f else if ((tick + 1) % 3 == index) .55f else .28f
            copy.color = Color(WorkbenchStyles.accent.red, WorkbenchStyles.accent.green, WorkbenchStyles.accent.blue, (alpha * 255).toInt())
            copy.fillOval(startX + index * (size + gap), y, size, size)
        }
        copy.dispose()
    }
}

/** 统一 8px 圆角选项片：设备、配色、主题、风格与范围选择共用。 */
internal class WorkbenchChoiceChip(text: String, selected: Boolean = false, icon: Icon? = null,
                                   private val iconName: String? = null, private val iconSize: Int = 13) : JToggleButton(text, selected) {
    init {
        isOpaque = false; isContentAreaFilled = false; isBorderPainted = false; isFocusPainted = false
        isRolloverEnabled = true; font = WorkbenchStyles.font(11f, selected)
        border = WorkbenchMetrics.inset()
        cursor = Cursor.getPredefinedCursor(Cursor.HAND_CURSOR)
        if (icon != null) { this.icon = icon; iconTextGap = JBUI.scale(5) }
        this.iconName?.let { this.icon = WorkbenchIcons.get(it, iconSize, WorkbenchStyles.muted); iconTextGap = JBUI.scale(5) }
    }

    override fun updateUI() { super.updateUI(); font = WorkbenchStyles.font(11f, isSelected) }

    override fun getPreferredSize(): Dimension {
        val metrics = getFontMetrics(font)
        val textWidth = if (text.isNullOrEmpty()) 0 else metrics.stringWidth(text)
        val iconWidth = icon?.iconWidth ?: 0
        val gap = if (textWidth > 0 && iconWidth > 0) iconTextGap else 0
        val padding = JBUI.scale(18) + insets.left + insets.right
        return Dimension(textWidth + iconWidth + gap + padding, maxOf(metrics.height, iconWidth) + JBUI.scale(10) + insets.top + insets.bottom)
    }

    override fun paintComponent(g: Graphics) {
        val copy = g.create() as Graphics2D
        copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
        if (!isEnabled) copy.composite = AlphaComposite.getInstance(AlphaComposite.SRC_OVER, .45f)
        val arc = WorkbenchMetrics.radiusControl
        copy.color = when {
            isSelected -> WorkbenchStyles.selection
            model.isRollover || model.isPressed -> WorkbenchStyles.hover
            else -> WorkbenchStyles.field
        }
        copy.fillRoundRect(0, 0, width, height, arc, arc)
        copy.color = when {
            isSelected -> WorkbenchStyles.tint(WorkbenchStyles.accent).let { Color(it.red, it.green, it.blue, 210) }
            else -> WorkbenchStyles.line
        }
        copy.drawRoundRect(0, 0, width - 1, height - 1, arc, arc)
        if (isFocusOwner) {
            copy.color = WorkbenchStyles.accent
            copy.stroke = BasicStroke(JBUI.scale(1.5f))
            copy.drawRoundRect(1, 1, width - 3, height - 3, arc, arc)
        }
        foreground = if (isSelected) WorkbenchStyles.accent else WorkbenchStyles.muted
        iconName?.let { name ->
            val desired = WorkbenchIcons.get(name, iconSize, if (isSelected) WorkbenchStyles.accent else WorkbenchStyles.muted)
            if (icon !== desired) icon = desired
        }
        copy.dispose()
        super.paintComponent(g)
    }

    companion object {
        fun swatch(color: Color, size: Int = 10): Icon = object : Icon {
            override fun getIconWidth() = JBUI.scale(size)
            override fun getIconHeight() = JBUI.scale(size)
            override fun paintIcon(c: Component?, g: Graphics, x: Int, y: Int) {
                val copy = g.create() as Graphics2D
                copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                val diameter = JBUI.scale(size)
                copy.color = color; copy.fillOval(x, y, diameter, diameter)
                copy.color = Color(255, 255, 255, 40)
                copy.drawOval(x, y, diameter - 1, diameter - 1)
                copy.dispose()
            }
        }
    }
}
