package io.quallens.ui

import com.intellij.ui.JBColor
import com.intellij.util.ui.JBUI
import java.awt.*
import javax.swing.*

/** 组件级颜色随宿主主题变化，不写全局 UIManager。 */
object WorkbenchStyles {
    val canvas = WorkbenchTokens.canvas
    val surface = WorkbenchTokens.surface
    val input = WorkbenchTokens.input
    val field = WorkbenchTokens.field
    val pane = WorkbenchTokens.pane
    val card = WorkbenchTokens.card
    val history = WorkbenchTokens.history
    val elevated = WorkbenchTokens.elevated
    val hover = WorkbenchTokens.hover
    val line = WorkbenchTokens.line
    val strongLine = WorkbenchTokens.strongLine
    val text = WorkbenchTokens.text
    val muted = WorkbenchTokens.muted
    val tertiary = WorkbenchTokens.tertiary
    val accent = WorkbenchTokens.accent
    val onAccent = WorkbenchTokens.onAccent
    val primaryFill = WorkbenchTokens.primaryFill
    val primaryHover = WorkbenchTokens.primaryHover
    val selection = WorkbenchTokens.selection
    val danger = WorkbenchTokens.danger
    val warning = WorkbenchTokens.warning
    val success = WorkbenchTokens.success
    val info = WorkbenchTokens.info
    fun font(size: Float = WorkbenchTypography.body, bold: Boolean = false): Font = WorkbenchTypography.font(size, bold)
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
    fun primary(button: JButton) = button.apply { putClientProperty("quallens.primary", true); foreground = onAccent }
    fun icon(icon: Icon, title: String, id: String, action: () -> Unit) =
        button("", id, action).apply {
            this.icon = icon; toolTipText = title; accessibleContext.accessibleName = title
            putClientProperty("quallens.compact", Dimension(26, 26))
            putClientProperty("quallens.ghost", true)
        }
    fun centered(component: JComponent) = JPanel(GridBagLayout()).apply { isOpaque = false; add(component) }
    /** 二级页正文标题；页面名称与返回入口由原生工具窗标题栏承载，这里只给出用途说明。 */
    fun pageIntro(title: String, intro: String) = object : JPanel(BorderLayout(0, JBUI.scale(6))) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply {
        isOpaque = false; alignmentX = 0f; border = JBUI.Borders.empty(4, 0, 14, 0)
        add(QualityText(title, WorkbenchTypography.display, true).apply { foreground = WorkbenchStyles.text; name = "quallens.page-title" }, BorderLayout.NORTH)
        add(QualityText(intro, 12f), BorderLayout.CENTER)
    }
    /** 低强调文字按钮，对应低强调文字按钮。 */
    fun quiet(button: JButton) = button.apply { putClientProperty("quallens.ghost", true); foreground = accent }
    /** 现场状态提示：左侧强调线 + 浅底，状态色区分信息、警告与通过。 */
    fun notice(title: String, text: String = "", color: Color = accent) = WorkbenchNotice(title, text, color)
    /** 搜索输入：深底圆角 + 前置图标；输入框本身保持宿主文本组件以支持 IME 与读屏。 */
    fun searchField(field: JTextField) = object : WorkbenchSurface(10) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply {
        background = WorkbenchTokens.field; layout = BorderLayout(JBUI.scale(8), 0); border = JBUI.Borders.empty(7, 10)
        add(JLabel(WorkbenchIcons.get("search", 14, tertiary)), BorderLayout.WEST)
        field.isOpaque = false; field.border = JBUI.Borders.empty(1, 0); field.background = WorkbenchTokens.field
        add(field, BorderLayout.CENTER)
    }
    /** 来源链接样式：浅蓝底等宽文字，点击定位到源码。 */
    fun sourceLink(text: String, id: String, action: () -> Unit): JButton = button(text, id, action).apply {
        icon = WorkbenchIcons.get("file-code", 12, accent); iconTextGap = JBUI.scale(6)
        putClientProperty("quallens.link", true); foreground = accent
        font = Font(Font.MONOSPACED, Font.PLAIN, WorkbenchStyles.font().size); border = JBUI.Borders.empty(4, 8)
    }
    /** 空状态：居中图标、标题、说明与可选主操作。 */
    fun emptyState(icon: String, title: String, body: String, action: JButton? = null) = JPanel().apply {
        isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS); border = JBUI.Borders.empty(32, 12)
        add(JLabel(WorkbenchIcons.get(icon, 28, accent)).apply { alignmentX = .5f })
        add(Box.createVerticalStrut(JBUI.scale(14)))
        add(centeredText(title, 13.5f, true).apply { alignmentX = .5f })
        add(Box.createVerticalStrut(JBUI.scale(6)))
        add(centeredText(body).apply { alignmentX = .5f })
        action?.let { add(Box.createVerticalStrut(JBUI.scale(16))); add(it.apply { alignmentX = .5f }) }
    }
    /** 一组操作按钮，窄宽度时换行。 */
    fun actions(vararg buttons: JComponent) = object : JPanel(WrapLayout().apply { hgap = JBUI.scale(8); vgap = JBUI.scale(8) }) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply { isOpaque = false; alignmentX = 0f; buttons.forEach(::add) }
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
            val available = (viewportSpan(parent) ?: parent?.width?.takeIf { it > 0 } ?: JBUI.scale(240)).coerceAtLeast(1)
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
            val radius = WorkbenchMetrics.radiusSmall
            copy.fillRoundRect(0, 0, width, height, radius, radius)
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
    /**
     * 所在视口的当前宽度扣除 [from] 及各级容器留白，居中内容列按其上限收窄；不在视口中时返回 null。
     * 换行文字在布局前测量高度，父级宽度此时仍是旧值，所以统一以视口为准。
     */
    fun viewportSpan(from: Container?): Int? {
        var ancestor = from; var padding = 0; var cap = Int.MAX_VALUE
        while (ancestor != null && ancestor !is JViewport) {
            if (ancestor is WorkbenchColumn) cap = minOf(cap, JBUI.scale(ancestor.limit) - padding)
            val insets = if (ancestor is WorkbenchScrollPanel) ancestor.measurementInsets() else ancestor.insets
            padding += insets.left + insets.right
            ancestor = ancestor.parent
        }
        val extent = (ancestor as? JViewport)?.extentSize?.width?.takeIf { it > 0 } ?: return null
        return minOf(extent - padding, cap)
    }
    fun html(body: String, extraCss: String = ""): String {
        val font = font()
        val soft = rgb(card)
        val rule = rgb(line)
        return "<html><head><style>body { font-family: '${TaskCommand.escape(font.family)}'; " +
            "font-size: ${font.size}px; color: ${rgb(text)}; margin: 8px; } " +
            "h1 { font-size: ${font(19f).size}px; margin: 8px 0 12px; } " +
            "h2 { font-size: ${font(16f).size}px; margin: 16px 0 8px; } " +
            "h3, h4, h5, h6 { font-size: ${font(14f).size}px; margin: 12px 0 6px; } " +
            "ul, ol { margin: 4px 0 12px 20px; } li { margin-bottom: 4px; } " +
            "blockquote { margin: 8px 0 12px; padding: 8px 10px; color: ${rgb(text)}; background: $soft; } " +
            "p { margin: 0 0 10px; } pre { font-family: monospace; font-size: ${font(12f).size}px; " +
            "background: $soft; border: 1px solid $rule; margin: 6px 0 12px; padding: 9px; } " +
            "code { font-family: monospace; color: ${rgb(text)}; background: $soft; } " +
            ".code-label { color: ${rgb(muted)}; font-size: ${font(10.5f).size}px; margin: 8px 0 0; } " +
            listOf("keyword", "decorator", "comment", "string", "number").joinToString(" ") { token ->
                ".tok-$token { color: ${readingTokenColor(token)}; }"
            } + " " +
            ".diff-add { color: ${rgb(success)}; } .diff-remove { color: ${rgb(danger)}; } .diff-hunk { color: ${rgb(accent)}; } " +
            "table { border-spacing: 0; margin: 6px 0 12px; } th { background: $soft; text-align: left; } " +
            "td, th { padding: 5px 7px; border-bottom: 1px solid $rule; vertical-align: top; } $extraCss</style></head>" +
            body.substringAfter("<html>").substringBeforeLast("</html>") + "</html>"
    }
    fun readingTokenColor(token: String) = rgb(when (token) {
        "comment" -> muted
        "string" -> success
        "number" -> warning
        else -> accent
    })
}

/** 胶囊页签：未选中透明，选中浅蓝底与强调色文字。 */
private class WorkbenchToggle(text: String, selected: Boolean) : JToggleButton(text, selected) {
    init {
        font = WorkbenchStyles.font(12f); isOpaque = false; isContentAreaFilled = false
        isFocusPainted = false; isBorderPainted = false; isRolloverEnabled = true
        border = JBUI.Borders.empty(5, 12)
    }
    override fun updateUI() { super.updateUI(); font = WorkbenchStyles.font(12f) }
    override fun getPreferredSize() = buttonContentSize(this)
    override fun paintComponent(g: Graphics) {
        val copy = g.create() as Graphics2D
        copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
        if (isSelected || model.isRollover) {
            copy.color = if (isSelected) WorkbenchStyles.selection else WorkbenchStyles.hover
            copy.fillRoundRect(0, 0, width, height, height, height)
        }
        if (isFocusOwner) {
            copy.color = WorkbenchStyles.accent; copy.stroke = BasicStroke(JBUI.scale(1.5f))
            copy.drawRoundRect(1, 1, width - 3, height - 3, height - 2, height - 2)
        }
        foreground = if (isSelected) WorkbenchStyles.accent else WorkbenchStyles.muted
        super.paintComponent(copy); copy.dispose()
    }
}

/** 本地绘制按钮，避免宿主默认控件边框盖住参考稿的轻量样式。 */
internal class WorkbenchButton(text: String) : JButton(text) {
    init {
        isOpaque = false; isContentAreaFilled = false; isBorderPainted = false
        isFocusPainted = false; isRolloverEnabled = true; foreground = WorkbenchStyles.muted
        border = JBUI.Borders.empty(6, 10); font = WorkbenchStyles.font(12f)
    }
    override fun updateUI() {
        super.updateUI(); font = WorkbenchStyles.font(12f)
    }
    override fun getPreferredSize(): Dimension {
        val compact = getClientProperty("quallens.compact") as? Dimension
        return compact?.let { JBUI.size(it.width, it.height) } ?: buttonContentSize(this)
    }
    override fun getMaximumSize() = preferredSize
    override fun getMinimumSize() = Dimension(0, preferredSize.height)
    override fun paintComponent(g: Graphics) {
        val copy = g.create() as Graphics2D
        copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
        val primary = getClientProperty("quallens.primary") == true
        val idlePrimary = primary && !isEnabled && getClientProperty("quallens.idle-primary") == true
        if (!isEnabled && !idlePrimary) copy.composite = AlphaComposite.getInstance(AlphaComposite.SRC_OVER, .45f)
        val ghost = getClientProperty("quallens.ghost") == true
        val link = getClientProperty("quallens.link") == true
        val outline = getClientProperty("quallens.outline") == true
        val radius = if (getClientProperty("quallens.round") == true) WorkbenchMetrics.radiusPill
            else WorkbenchMetrics.radiusControl
        // 按钮：默认浅底无描边；primary 蓝底；ghost 仅悬停时出现底色；空闲主操作保持暗底描边可辨。
        val fill = when {
            idlePrimary -> WorkbenchStyles.card
            primary -> if (model.isRollover || model.isPressed) WorkbenchStyles.primaryHover else WorkbenchStyles.primaryFill
            link -> if (model.isRollover || model.isPressed) WorkbenchStyles.tint(WorkbenchStyles.accent) else WorkbenchStyles.selection
            ghost -> if (model.isRollover || model.isPressed) WorkbenchStyles.hover else null
            outline -> if (model.isRollover || model.isPressed) WorkbenchStyles.hover else WorkbenchStyles.surface
            else -> if (model.isRollover || model.isPressed) WorkbenchStyles.hover else WorkbenchStyles.card
        }
        if (fill != null) { copy.color = fill; copy.fillRoundRect(0, 0, width, height, radius, radius) }
        if (idlePrimary && !isFocusOwner) {
            copy.color = WorkbenchStyles.line
            copy.drawRoundRect(0, 0, width - 1, height - 1, radius, radius)
        }
        if (outline && !isFocusOwner) { copy.color = WorkbenchStyles.line; copy.drawRoundRect(0, 0, width - 1, height - 1, radius, radius) }
        if (isFocusOwner) {
            copy.color = WorkbenchStyles.accent; copy.stroke = BasicStroke(JBUI.scale(2f))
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

open class WorkbenchSurface(radius: Int = 12, private val outlined: Boolean = true) : JPanel() {    private val arc = radius
    init { isOpaque = false; border = JBUI.Borders.empty(12); background = WorkbenchStyles.surface }
    override fun paintComponent(g: Graphics) {
        val graphics = g.create() as Graphics2D
        graphics.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
        graphics.color = background
        graphics.fillRoundRect(0, 0, width, height, JBUI.scale(arc * 2), JBUI.scale(arc * 2))
        if (outlined) {
            graphics.color = WorkbenchStyles.line
            graphics.drawRoundRect(0, 0, width - 1, height - 1, JBUI.scale(arc * 2), JBUI.scale(arc * 2))
        }
        graphics.dispose(); super.paintComponent(g)
    }
}

/** 状态条：左侧强调线 + 浅底；标题、正文与色调可随任务状态更新，空内容时隐藏。 */
class WorkbenchNotice(title: String = "", text: String = "", tone: Color = WorkbenchStyles.accent) : JPanel(BorderLayout(0, JBUI.scale(3))) {
    private val heading = QualityText("", 12f, true).apply { foreground = WorkbenchStyles.text }
    private val body = QualityText("", 11.5f)
    private var tone = tone
    val message: String get() = listOf(heading.text, body.text).filter { it.isNotBlank() }.joinToString("\n")
    init {
        isOpaque = false; alignmentX = 0f; border = JBUI.Borders.empty(10, 14)
        add(heading, BorderLayout.NORTH); add(body, BorderLayout.CENTER); update(title, text, tone)
    }
    fun update(title: String, text: String = "", tone: Color = WorkbenchStyles.accent) {
        heading.text = title; heading.isVisible = title.isNotBlank()
        body.text = text; body.isVisible = text.isNotBlank(); this.tone = tone
        isVisible = title.isNotBlank() || text.isNotBlank()
        // 子类内的 accessibleContext 会解析为尚未创建的受保护字段；读屏名称必须经 getter 设置。
        getAccessibleContext().accessibleName = message; revalidate(); repaint()
    }
    override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    override fun getMinimumSize() = Dimension(0, preferredSize.height)
    override fun paintComponent(g: Graphics) {
        val copy = g.create() as Graphics2D
        copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
        copy.color = if (tone == WorkbenchStyles.accent) WorkbenchStyles.selection else WorkbenchStyles.card
        copy.fillRoundRect(0, 0, width, height, JBUI.scale(10), JBUI.scale(10))
        copy.fillRect(0, 0, JBUI.scale(8), height)
        copy.color = tone; copy.fillRect(0, 0, JBUI.scale(2), height); copy.dispose()
    }
}

/** 统一行内加载态：不定进度条 + 文案；由 EDT 启停，隐藏时不占布局高度。 */
class WorkbenchLoading : JPanel(BorderLayout(JBUI.scale(8), 0)) {
    private val bar = JProgressBar().apply {
        isIndeterminate = false; isBorderPainted = false; isStringPainted = false
        foreground = WorkbenchStyles.accent; background = WorkbenchStyles.line
        preferredSize = Dimension(JBUI.scale(64), JBUI.scale(4))
        minimumSize = preferredSize
    }
    private val label = QualityText("", 11.5f).apply { foreground = WorkbenchStyles.muted; isVisible = false }
    init {
        isOpaque = false; alignmentX = 0f; border = JBUI.Borders.empty(2, 0)
        add(bar, BorderLayout.WEST); add(label, BorderLayout.CENTER)
        isVisible = false
    }
    fun start(message: String = "") {
        label.text = message; label.isVisible = message.isNotBlank()
        getAccessibleContext().accessibleName = message
        bar.isIndeterminate = true; isVisible = true
        revalidate(); repaint()
    }
    fun stop() {
        bar.isIndeterminate = false; isVisible = false
        getAccessibleContext().accessibleName = ""
        revalidate(); repaint()
    }
    override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    override fun getMinimumSize() = Dimension(0, preferredSize.height)
}

/** 二级页/首页：内容列限制最大宽度并水平居中，窄工具窗口时铺满。 */
class WorkbenchColumn(content: JComponent, val limit: Int = WorkbenchTokens.contentWidth) : JPanel(BorderLayout()) {
    init { isOpaque = false; add(content) }
    override fun doLayout() {
        val child = components.firstOrNull() ?: return
        val available = width - insets.left - insets.right
        val columnWidth = minOf(available, JBUI.scale(limit)).coerceAtLeast(0)
        child.setBounds(insets.left + (available - columnWidth) / 2, insets.top, columnWidth, height - insets.top - insets.bottom)
    }
    override fun getMinimumSize() = Dimension(0, super.getMinimumSize().height)
}

/** 单列内容跟随视口宽度，较长指南与表单独立纵向滚动。 */
open class WorkbenchScrollPanel : JPanel(), Scrollable {
    private var contentBorder: javax.swing.border.EmptyBorder? = null
    private var measuredWidth = -1
    override fun setBorder(border: javax.swing.border.Border?) {
        if (border == null || border is javax.swing.border.EmptyBorder)
            contentBorder = border as? javax.swing.border.EmptyBorder
        super.setBorder(border)
    }
    /**
     * 换行文字的高度取决于宽度，而 BoxLayout 会缓存按旧宽度算出的子项高度；父级在子级被重新布局前就读取这些缓存。
     * 视口宽度变化时先作废整棵子树，避免缩放后行高残留旧值（过高留白或截断文字）。
     */
    private fun refreshForWidth() {
        val current = (parent as? JViewport)?.extentSize?.width ?: width
        if (current == measuredWidth) return
        measuredWidth = current
        fun clear(container: Container) { container.components.forEach { child -> (child as? Container)?.let(::clear); child.invalidate() } }
        clear(this)
        // 视口宽度在滚动面板布局末尾才更新；本次 BoxLayout 仍可能按旧宽度读取子项高度，
        // 长说明会保留旧行数并被纵向裁切。下一轮 EDT 再布局一次，按新宽度重新测量。
        SwingUtilities.invokeLater { revalidate(); repaint() }
    }
    override fun getPreferredSize(): Dimension { refreshForWidth(); return super.getPreferredSize() }
    override fun doLayout() { refreshForWidth(); super.doLayout() }
    /** JBViewport 会包装 border，读取包装后的 Insets 会同步 revalidate；测量只读取声明的内容留白。 */
    fun measurementInsets(): Insets = contentBorder?.getBorderInsets(this) ?: Insets(0, 0, 0, 0)
    override fun getPreferredScrollableViewportSize(): Dimension = preferredSize
    override fun getScrollableUnitIncrement(rect: Rectangle, orientation: Int, direction: Int) = JBUI.scale(16)
    override fun getScrollableBlockIncrement(rect: Rectangle, orientation: Int, direction: Int) = maxOf(JBUI.scale(16), rect.height - JBUI.scale(24))
    override fun getScrollableTracksViewportWidth() = true
    override fun getScrollableTracksViewportHeight() = preferredSize.height < (parent?.height ?: 0)
}

/** 富文本按当前容器宽度计算自然高度，使结果卡片与主滚动区共享滚动。 */
open class WorkbenchHtmlPane : JEditorPane("text/html", "") {
    private data class MeasureKey(val width: Int, val font: java.awt.Font?, val insets: Insets)
    private var measuredKey: MeasureKey? = null
    private var measuredSize: Dimension? = null
    private var measuring = false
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
        addPropertyChangeListener("document") { measuredKey = null }
        addPropertyChangeListener("UI") { measuredKey = null }
    }
    override fun setText(value: String?) {
        measuredKey = null
        super.setText(value)
        measuredKey = null
    }
    override fun getMinimumSize() = Dimension(0, 0)
    override fun getScrollableTracksViewportWidth() = true
    override fun getPreferredSize(): Dimension {
        // 列表渲染器由调用方 setSize 指定宽度；其余按视口当前宽度测量。
        val available = (if (parent is CellRendererPane) null else WorkbenchStyles.viewportSpan(parent))
            ?: parent?.width?.takeIf { it > 0 } ?: width.takeIf { it > 0 } ?: JBUI.scale(300)
        val padding = insets
        val key = MeasureKey(available, font, padding)
        if (key == measuredKey || measuring) return measuredSize?.let(::Dimension) ?: Dimension(available, JBUI.scale(24))
        val root = (ui as? javax.swing.plaf.TextUI)?.getRootView(this) ?: return super.getPreferredSize()
        measuring = true
        try {
            root.setSize((available - padding.left - padding.right).coerceAtLeast(40).toFloat(), Float.MAX_VALUE)
            val result = Dimension(available, kotlin.math.ceil(root.getPreferredSpan(javax.swing.text.View.Y_AXIS).toDouble()).toInt() +
                padding.top + padding.bottom)
            measuredSize = result
            measuredKey = key
            return Dimension(result)
        } finally { measuring = false }
    }
}
