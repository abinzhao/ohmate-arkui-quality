package io.ohmate.ui

import com.intellij.ui.JBColor
import com.intellij.util.ui.JBUI
import com.intellij.util.ui.UIUtil
import java.awt.*
import javax.swing.*

/** 组件级颜色随宿主主题变化，不写全局 UIManager。 */
object WorkbenchStyles {
    val canvas = JBColor(Color(0xF5F6F8), Color(0x1E1F22))
    val surface = JBColor(Color.WHITE, Color(0x2B2D30))
    val input = JBColor(Color.WHITE, Color(0x27292D))
    val card = JBColor(Color(0xFAFAFC), Color(0x252629))
    val history = JBColor(Color(0xEDEEF1), Color(0x1A1B1E))
    val elevated = JBColor(Color(0xE6E8ED), Color(0x35373B))
    val hover = JBColor(Color(0xE0E4EC), Color(0x3A3C40))
    val line = JBColor(Color(0xDADDE3), Color(0x3E4044))
    val strongLine = JBColor(Color(0xC4C8D0), Color(0x4A4C50))
    val text = JBColor(Color(0x252830), Color(0xDFE1E5))
    val muted = JBColor(Color(0x656D7B), Color(0x9DA0A8))
    val tertiary = JBColor(Color(0x626B78), Color(0xA4A8B2))
    val accent = JBColor(Color(0x2869D8), Color(0x4C8DFF))
    val primaryFill = JBColor(Color(0x2461CE), Color(0x315FC6))
    val primaryHover = JBColor(Color(0x1E56B8), Color(0x3C70D8))
    val selection = JBColor(Color(0xE7EFFF), Color(0x293D5D))
    val danger = JBColor(Color(0xB93838), Color(0xF07878))
    val warning = JBColor(Color(0x906A13), Color(0xD9A742))
    val success = JBColor(Color(0x257C4F), Color(0x4CAF7A))
    fun font(size: Float = 13f, bold: Boolean = false): Font {
        val base = UIUtil.getLabelFont()
        return base.deriveFont(if (bold) Font.BOLD else Font.PLAIN, maxOf(JBUI.scale(11f), base.size2D + JBUI.scale(size - 13f)))
    }
    fun label(text: String, size: Int = 0, bold: Boolean = false) = object : JLabel(text) {
        override fun updateUI() {
            super.updateUI()
            font = WorkbenchStyles.font(13f + size, bold)
        }
    }.apply { foreground = WorkbenchStyles.text; updateUI() }
    fun note(text: String): JTextArea = QualityText(text)
    fun button(text: String, id: String, action: () -> Unit): JButton = WorkbenchButton(text).apply {
        name = id; toolTipText = text; accessibleContext.accessibleName = text
        addActionListener { action() }
    }
    fun primary(button: JButton) = button.apply { putClientProperty("ohmate.primary", true); foreground = Color.WHITE }
    fun icon(icon: Icon, title: String, id: String, action: () -> Unit) =
        button("", id, action).apply {
            this.icon = icon; toolTipText = title; accessibleContext.accessibleName = title
            putClientProperty("ohmate.compact", Dimension(26, 26))
            putClientProperty("ohmate.ghost", true)
        }
    fun centered(component: JComponent) = JPanel(GridBagLayout()).apply { isOpaque = false; add(component) }
    fun back(id: String, action: () -> Unit, title: String = WorkbenchText.text("返回", "Back")) =
        icon(WorkbenchIcons.get("back", 15), title, id, action)
    fun pageHeader(title: String, id: String, back: () -> Unit) = JPanel(BorderLayout(JBUI.scale(8), 0)).apply {
        isOpaque = false; border = JBUI.Borders.empty(12)
        add(centered(WorkbenchStyles.back(id, back)), BorderLayout.WEST)
        add(label(title, 1, true).apply { minimumSize = Dimension(0, preferredSize.height) }, BorderLayout.CENTER)
    }
    fun centeredText(text: String, size: Float = 11.5f, bold: Boolean = false) = object : JTextPane() {
        init {
            isEditable = false; isFocusable = false; isOpaque = false; border = JBUI.Borders.empty()
            this.text = text; foreground = if (bold) WorkbenchStyles.text else WorkbenchStyles.muted
            styledDocument.setParagraphAttributes(0, document.length, javax.swing.text.SimpleAttributeSet().apply {
                javax.swing.text.StyleConstants.setAlignment(this, javax.swing.text.StyleConstants.ALIGN_CENTER)
            }, false)
            font = WorkbenchStyles.font(size, bold)
        }
        override fun updateUI() { super.updateUI(); font = WorkbenchStyles.font(size, bold) }
        override fun getPreferredSize(): Dimension {
            val available = (parent?.width?.takeIf { it > 0 } ?: JBUI.scale(240)).coerceAtLeast(1)
            val root = (ui as? javax.swing.plaf.TextUI)?.getRootView(this) ?: return super.getPreferredSize()
            root.setSize(available.toFloat(), Float.MAX_VALUE)
            return Dimension(available, kotlin.math.ceil(root.getPreferredSpan(javax.swing.text.View.Y_AXIS).toDouble()).toInt())
        }
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    }
    fun toggle(text: String, selected: Boolean = false): JToggleButton = WorkbenchToggle(text, selected)
    fun tag(text: String, color: Color = accent): JLabel = object : JLabel(text) {
        override fun updateUI() { super.updateUI(); font = WorkbenchStyles.font(10.5f) }
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            copy.color = tint(color)
            copy.fillRoundRect(0, 0, width, height, JBUI.scale(10), JBUI.scale(10))
            foreground = color
            super.paintComponent(copy); copy.dispose()
        }
    }.apply {
        isOpaque = false; foreground = color; border = JBUI.Borders.empty(3, 7)
        font = WorkbenchStyles.font(10.5f); accessibleContext.accessibleName = text
    }
    fun tint(color: Color): Color {
        val base = surface
        val ratio = if (JBColor.isBright()) .09 else .16
        return Color((base.red * (1 - ratio) + color.red * ratio).toInt(),
            (base.green * (1 - ratio) + color.green * ratio).toInt(),
            (base.blue * (1 - ratio) + color.blue * ratio).toInt())
    }
    fun rgb(c: Color) = "#%02x%02x%02x".format(c.red, c.green, c.blue)
    fun html(body: String, extraCss: String = ""): String {
        val font = font()
        return "<html><head><style>body { font-family: '${TaskCommand.escape(font.family)}'; " +
            "font-size: ${font.size}px; color: ${rgb(text)}; margin: 8px; } " +
            "h1 { font-size: ${font.size + 2}px; margin-top: 8px; margin-bottom: 8px; } " +
            "h2 { font-size: ${font.size + 1}px; margin-top: 14px; margin-bottom: 7px; } " +
            "p { margin-top: 0; margin-bottom: 8px; } pre { font-family: monospace; " +
            "font-size: ${font.size - 1}px; background: ${rgb(elevated)}; padding: 8px; } " +
            "code { color: ${rgb(accent)}; } table { border-spacing: 0; } " +
            "td, th { padding: 5px; border-bottom: 1px solid ${rgb(line)}; } $extraCss</style></head>" +
            body.substringAfter("<html>").substringBeforeLast("</html>") + "</html>"
    }
}

private class WorkbenchToggle(text: String, selected: Boolean) : JToggleButton(text, selected) {
    init {
        font = WorkbenchStyles.font(12f); isOpaque = false; isContentAreaFilled = false
        isFocusPainted = false; isBorderPainted = false; isRolloverEnabled = true
        border = JBUI.Borders.empty(4, 9)
    }
    override fun updateUI() { super.updateUI(); font = WorkbenchStyles.font(12f) }
    override fun getPreferredSize() = buttonContentSize(this)
    override fun paintComponent(g: Graphics) {
        val copy = g.create() as Graphics2D
        copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
        copy.color = if (isSelected) WorkbenchStyles.selection else if (model.isRollover) WorkbenchStyles.hover else WorkbenchStyles.surface
        copy.fillRoundRect(0, 0, width, height, JBUI.scale(10), JBUI.scale(10))
        copy.color = if (isFocusOwner) WorkbenchStyles.accent else WorkbenchStyles.line
        copy.drawRoundRect(0, 0, width - 1, height - 1, JBUI.scale(10), JBUI.scale(10))
        foreground = if (isSelected) WorkbenchStyles.accent else WorkbenchStyles.muted
        super.paintComponent(copy); copy.dispose()
    }
}

/** 本地绘制按钮，避免宿主默认控件边框盖住参考稿的轻量样式。 */
private class WorkbenchButton(text: String) : JButton(text) {
    init {
        isOpaque = false; isContentAreaFilled = false; isBorderPainted = false
        isFocusPainted = false; isRolloverEnabled = true; foreground = WorkbenchStyles.muted
        border = JBUI.Borders.empty(6, 10); font = WorkbenchStyles.font(12f)
    }
    override fun updateUI() {
        super.updateUI(); font = WorkbenchStyles.font(12f)
    }
    override fun getPreferredSize(): Dimension {
        val compact = getClientProperty("ohmate.compact") as? Dimension
        return compact?.let { JBUI.size(it.width, it.height) } ?: buttonContentSize(this)
    }
    override fun paintComponent(g: Graphics) {
        val copy = g.create() as Graphics2D
        copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
        if (!isEnabled) copy.composite = AlphaComposite.getInstance(AlphaComposite.SRC_OVER, .45f)
        val primary = getClientProperty("ohmate.primary") == true
        val ghost = getClientProperty("ohmate.ghost") == true
        val radius = JBUI.scale(if (getClientProperty("ohmate.round") == true) 26 else 12)
        if (primary || model.isRollover || model.isPressed || isFocusOwner) {
            copy.color = if (primary) {
                if (model.isRollover || model.isPressed) WorkbenchStyles.primaryHover else WorkbenchStyles.primaryFill
            } else WorkbenchStyles.hover
            copy.fillRoundRect(0, 0, width, height, radius, radius)
        }
        if (!ghost && !primary || isFocusOwner) {
            copy.color = if (isFocusOwner) WorkbenchStyles.accent else WorkbenchStyles.strongLine
            if (isFocusOwner) copy.stroke = BasicStroke(JBUI.scale(2f))
            copy.drawRoundRect(1, 1, width - 3, height - 3, radius, radius)
        }
        super.paintComponent(copy); copy.dispose()
    }
}

/** 宿主按钮UI会额外加入最小尺寸；参考稿的轻量按钮只使用内容与显式内边距。 */
private fun buttonContentSize(button: AbstractButton): Dimension {
    if (button.componentCount > 0) return button.layout.preferredLayoutSize(button)
    val metrics = button.getFontMetrics(button.font)
    val html = button.getClientProperty(javax.swing.plaf.basic.BasicHTML.propertyKey) as? javax.swing.text.View
    val textWidth = html?.getPreferredSpan(javax.swing.text.View.X_AXIS)?.let { kotlin.math.ceil(it.toDouble()).toInt() }
        ?: metrics.stringWidth(button.text ?: "")
    val icon = button.icon
    val padding = button.insets
    return Dimension(textWidth + (icon?.iconWidth ?: 0) + (if (textWidth > 0 && icon != null) button.iconTextGap else 0) +
        padding.left + padding.right, maxOf(metrics.height, icon?.iconHeight ?: 0) + padding.top + padding.bottom)
}

open class WorkbenchSurface(radius: Int = 12) : JPanel() {
    private val arc = radius
    init { isOpaque = false; border = JBUI.Borders.empty(12); background = WorkbenchStyles.surface }
    override fun paintComponent(g: Graphics) {
        val graphics = g.create() as Graphics2D
        graphics.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
        graphics.color = background
        graphics.fillRoundRect(0, 0, width, height, JBUI.scale(arc * 2), JBUI.scale(arc * 2))
        graphics.color = WorkbenchStyles.line
        graphics.drawRoundRect(0, 0, width - 1, height - 1, JBUI.scale(arc * 2), JBUI.scale(arc * 2))
        graphics.dispose(); super.paintComponent(g)
    }
}

/** 单列内容跟随视口宽度，较长指南与表单独立纵向滚动。 */
open class WorkbenchScrollPanel : JPanel(), Scrollable {
    private var contentBorder: javax.swing.border.EmptyBorder? = null
    override fun setBorder(border: javax.swing.border.Border?) {
        if (border == null || border is javax.swing.border.EmptyBorder)
            contentBorder = border as? javax.swing.border.EmptyBorder
        super.setBorder(border)
    }
    /** JBViewport 会包装 border，读取包装后的 Insets 会同步 revalidate；测量只读取声明的内容留白。 */
    fun measurementInsets(): Insets = contentBorder?.getBorderInsets(this) ?: Insets(0, 0, 0, 0)
    override fun getPreferredScrollableViewportSize(): Dimension = preferredSize
    override fun getScrollableUnitIncrement(rect: Rectangle, orientation: Int, direction: Int) = JBUI.scale(16)
    override fun getScrollableBlockIncrement(rect: Rectangle, orientation: Int, direction: Int) = maxOf(JBUI.scale(16), rect.height - JBUI.scale(24))
    override fun getScrollableTracksViewportWidth() = true
    override fun getScrollableTracksViewportHeight() = preferredSize.height < (parent?.height ?: 0)
}

/** 富文本按当前容器宽度计算自然高度，使结果卡片与主滚动区共享滚动。 */
class WorkbenchHtmlPane : JEditorPane("text/html", "") {
    init {
        // Swing不支持pre-wrap；允许文本视图按实际视口断行，长签名仍完整可读。
        editorKit = object : javax.swing.text.html.HTMLEditorKit() {
            private val wrapping = javax.swing.text.ViewFactory { element ->
                val tag = element.attributes.getAttribute(javax.swing.text.StyleConstants.NameAttribute)
                if (tag == javax.swing.text.html.HTML.Tag.IMPLIED)
                    javax.swing.text.html.ParagraphView(element)
                else if (tag == javax.swing.text.html.HTML.Tag.CONTENT)
                    object : javax.swing.text.html.InlineView(element) {
                        override fun getMinimumSpan(axis: Int) = if (axis == X_AXIS) 0f else super.getMinimumSpan(axis)
                        override fun getBreakWeight(axis: Int, pos: Float, len: Float) =
                            if (axis == X_AXIS && len > 0 && getPreferredSpan(axis) > len) GoodBreakWeight else super.getBreakWeight(axis, pos, len)
                    }
                else super.getViewFactory().create(element)
            }
            override fun getViewFactory() = wrapping
        }
        isEditable = false; background = WorkbenchStyles.card
        putClientProperty(HONOR_DISPLAY_PROPERTIES, true); putClientProperty(W3C_LENGTH_UNITS, true)
    }
    override fun getScrollableTracksViewportWidth() = true
    override fun getPreferredSize(): Dimension {
        val available = (parent?.width?.takeIf { it > 0 } ?: width.takeIf { it > 0 } ?: JBUI.scale(300))
        val root = (ui as? javax.swing.plaf.TextUI)?.getRootView(this) ?: return super.getPreferredSize()
        root.setSize((available - insets.left - insets.right).coerceAtLeast(40).toFloat(), Float.MAX_VALUE)
        return Dimension(available, kotlin.math.ceil(root.getPreferredSpan(javax.swing.text.View.Y_AXIS).toDouble()).toInt() +
            insets.top + insets.bottom)
    }
}
