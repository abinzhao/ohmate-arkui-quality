package io.quallens.ui

import com.intellij.ui.components.JBScrollPane
import com.intellij.util.ui.JBUI
import java.awt.*
import java.awt.event.KeyEvent
import java.awt.event.MouseAdapter
import java.awt.event.MouseEvent
import java.time.OffsetDateTime
import java.time.format.DateTimeFormatter
import javax.swing.*
import kotlin.math.roundToInt

/**
 * 工作台页面的共享控件：标题、说明、分区、提示、选项行、按钮、结果条与滚动页。
 * 页面只组合这些控件，不各自复制颜色、间距与状态文案。
 */
internal object WorkbenchKit {
    fun text(zh: String, en: String) = WorkbenchText.text(zh, en)

    fun title(value: String) = QualityText(value, 15f, true).apply {
        foreground = WorkbenchStyles.text
        name = "quallens.page-heading"
    }

    fun lead(value: String) = QualityText(value, 17f, true).apply {
        foreground = WorkbenchStyles.text
        name = "quallens.page-lead"
    }

    fun description(value: String) = QualityText(value, 10.5f).apply {
        foreground = WorkbenchStyles.tertiary
        name = "quallens.page-description"
    }

    fun label(value: String, size: Float = 10.5f, bold: Boolean = false,
              color: Color = WorkbenchStyles.muted) = QualityText(value, size, bold).apply { foreground = color }

    fun section(left: String, right: String = "") = object : JPanel(BorderLayout(JBUI.scale(8), 0)) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply {
        isOpaque = false; name = "quallens.section"
        add(JLabel(left).apply { font = WorkbenchStyles.font(9.5f, true); foreground = WorkbenchStyles.tertiary },
            BorderLayout.WEST)
        if (right.isNotBlank()) add(JLabel(right).apply {
            font = WorkbenchStyles.font(9.5f); foreground = WorkbenchStyles.tertiary
        }, BorderLayout.EAST)
    }

    fun backRow(value: String, action: () -> Unit) = object : JPanel(BorderLayout(JBUI.scale(6), 0)) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply {
        isOpaque = false; name = "quallens.back-row"
        add(link(value, "quallens.back-link", action).apply {
            icon = WorkbenchIcons.get("arrow-left", 13, WorkbenchStyles.tertiary)
            iconTextGap = JBUI.scale(3)
            foreground = WorkbenchStyles.tertiary
            font = WorkbenchStyles.font(10f)
            border = JBUI.Borders.empty(2, 0)
        }, BorderLayout.WEST)
    }

    /** 截图文案：二级页只显示当前位置，返回由宿主工具窗标题栏承载。 */
    fun breadcrumb(vararg parts: String): JPanel = object : JPanel(BorderLayout()) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply {
        isOpaque = false; name = "quallens.breadcrumb"
        val trail = (listOf("QualLens") + parts.filter { it.isNotBlank() }).joinToString(" / ")
        add(JLabel(trail).apply {
            font = WorkbenchStyles.font(9.5f)
            foreground = WorkbenchStyles.tertiary
            toolTipText = trail
            border = JBUI.Borders.empty(1, 0)
        }, BorderLayout.CENTER)
    }

    /** 设置页卡片：浅色底、圆角描边；行之间由 SettingRow 自己画分隔线。 */
    fun card(vararg rows: JComponent): JPanel = object : JPanel(BorderLayout()) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            copy.color = WorkbenchStyles.surface
            copy.fillRoundRect(0, 0, width, height, JBUI.scale(18), JBUI.scale(18))
            copy.color = WorkbenchStyles.line
            copy.drawRoundRect(0, 0, width - 1, height - 1, JBUI.scale(18), JBUI.scale(18))
            copy.dispose(); super.paintComponent(g)
        }
    }.apply {
        isOpaque = false; border = JBUI.Borders.empty(2, 0)
        add(VerticalPanel().apply { rows.forEach { add(it) } }, BorderLayout.CENTER)
    }

    fun settingRow(title: String, subtitle: String = "", control: JComponent? = null): JPanel =
        object : JPanel(BorderLayout(JBUI.scale(8), 0)) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            override fun getMinimumSize() = Dimension(0, preferredSize.height)
            override fun paintComponent(g: Graphics) {
                g.color = WorkbenchStyles.line
                g.fillRect(0, height - 1, width, 1)
                super.paintComponent(g)
            }
        }.apply {
            isOpaque = false; border = JBUI.Borders.empty(8, 9)
            add(VerticalPanel().apply {
                add(QualityText(title, 10.5f, true).apply { foreground = WorkbenchStyles.text })
                if (subtitle.isNotBlank()) add(QualityText(subtitle, 9f).apply { foreground = WorkbenchStyles.tertiary })
            }, BorderLayout.CENTER)
            control?.let { add(it, BorderLayout.EAST) }
        }

    /** 设置页开关行：整行可点击，右侧为轨道开关。 */
    fun switchRow(title: String, subtitle: String, checked: Boolean, id: String, action: (Boolean) -> Unit): JPanel =
        SwitchSettingRow(title, subtitle, checked, id, action)

    /** 设置页分段控件：跟随系统 / 浅色 / 深色等单选。 */
    fun segment(options: List<Pair<String, String>>, selected: String, idPrefix: String,
                action: (String) -> Unit): JPanel = object : JPanel(GridLayout(1, options.size, JBUI.scale(2), 0)) {
        private var stacked = false
        private fun naturalWidth(): Int {
            val gap = JBUI.scale(2) * (componentCount - 1).coerceAtLeast(0)
            return (0 until componentCount).sumOf { getComponent(it).preferredSize.width } + gap +
                insets.left + insets.right
        }
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
        override fun getPreferredSize(): Dimension {
            // GridLayout 在部分宿主/缩放组合下会返回 0 宽，导致子按钮被压成负尺寸。
            // 显式按子项首选宽度求和；真正放不下时由 doLayout 改为单列，避免文字被省略成“Curre…”。
            val width = naturalWidth()
            val gap = JBUI.scale(2) * (componentCount - 1).coerceAtLeast(0)
            val height = ((0 until componentCount).maxOfOrNull { getComponent(it).preferredSize.height } ?: 0) +
                insets.top + insets.bottom
            return Dimension(width.coerceAtLeast(JBUI.scale(1)), height.coerceAtLeast(JBUI.scale(1)))
        }
        override fun doLayout() {
            val width = if (this.width > 0) this.width else parent?.width ?: 0
            val next = width > 0 && width < naturalWidth()
            if (next != stacked) {
                stacked = next
                val gap = JBUI.scale(2)
                layout = if (stacked) GridLayout(componentCount, 1, 0, gap) else GridLayout(1, componentCount, gap, 0)
            }
            super.doLayout()
        }
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            copy.color = WorkbenchStyles.card
            copy.fillRoundRect(0, 0, width, height, JBUI.scale(14), JBUI.scale(14))
            copy.color = WorkbenchStyles.line
            copy.drawRoundRect(0, 0, width - 1, height - 1, JBUI.scale(14), JBUI.scale(14))
            copy.dispose(); super.paintComponent(g)
        }
    }.apply {
        isOpaque = false; name = idPrefix; border = JBUI.Borders.empty(2)
        val group = ButtonGroup()
        options.forEach { (key, label) ->
            val button = SegmentChoice(label, key == selected).apply {
                name = "$idPrefix-$key"
                addActionListener { action(key) }
            }
            group.add(button); add(button)
        }
    }

    /** 折叠技术详情；默认收起，保持主文案简洁。 */
    fun collapsible(id: String, title: String, content: JComponent): JPanel =
        disclosure(title, "", id, content)

    fun gap(size: Int): JComponent = Box.createVerticalStrut(JBUI.scale(size)) as JComponent

    fun vertical(vararg content: JComponent) = VerticalPanel().apply {
        name = "quallens.vertical"
        content.forEach { add(it) }
    }

    fun horizontal(vararg content: JComponent) = object : JPanel(WrapLayout().apply {
        hgap = JBUI.scale(6); vgap = JBUI.scale(4)
    }) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply {
        isOpaque = false
        content.forEach { add(it) }
    }

    /** 操作按钮等宽排列；窄宽度自动改为纵向堆叠，避免按钮被压成不可读的窄条。 */
    fun actionGrid(vararg buttons: JButton) = ActionGrid(buttons.toList())

    /** 只读信息行：静态对勾 + 主副文案 + 右侧状态，不使用会让人误以为可切换的复选框。 */
    fun infoRow(title: String, subtitle: String = "", meta: String = ""): JPanel {
        val copyPanel = object : JPanel() {
            init {
                isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS); alignmentX = 0f
                add(JLabel(title).apply {
                    font = WorkbenchStyles.font(10.5f, true); foreground = WorkbenchStyles.text; alignmentX = 0f
                })
                if (subtitle.isNotBlank()) add(JLabel(subtitle).apply {
                    font = WorkbenchStyles.font(9f); foreground = WorkbenchStyles.tertiary; alignmentX = 0f
                })
            }
        }
        val metaLabel = if (meta.isBlank()) null else JLabel(meta).apply {
            font = WorkbenchStyles.font(9f); foreground = WorkbenchStyles.tertiary
        }
        return object : JPanel(BorderLayout(JBUI.scale(9), 0)) {
            override fun getPreferredSize(): Dimension {
                val copyHeight = copyPanel.preferredSize.height
                val metaHeight = metaLabel?.preferredSize?.height ?: 0
                return Dimension(JBUI.scale(200), maxOf(copyHeight, metaHeight) + insets.top + insets.bottom)
            }
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            override fun getMinimumSize() = Dimension(0, preferredSize.height)
            override fun paintComponent(g: Graphics) {
                g.color = WorkbenchStyles.line
                g.fillRect(0, height - 1, width, 1)
                super.paintComponent(g)
            }
        }.apply {
            isOpaque = false; border = JBUI.Borders.empty(9, 9)
            add(JLabel(WorkbenchIcons.get("check-circle", 14, WorkbenchStyles.success)).apply {
                verticalAlignment = SwingConstants.CENTER
            }, BorderLayout.WEST)
            add(copyPanel, BorderLayout.CENTER)
            metaLabel?.let { add(it, BorderLayout.EAST) }
            getAccessibleContext().accessibleName = listOf(title, subtitle, meta).filter { it.isNotBlank() }.joinToString(" ")
        }
    }

    /** 折叠区头：轻量行，不使用会被拉伸成整条分段控件的文字按钮。 */
    fun disclosure(title: String, meta: String = "", id: String, content: JComponent) = VerticalPanel().apply {
        name = "quallens.disclosure"
        val body = VerticalPanel().apply { isVisible = false; add(gap(4)); add(content) }
        val chevron = JLabel(WorkbenchIcons.get("chevron-right", 11, WorkbenchStyles.tertiary))
        val header = object : JPanel(BorderLayout(JBUI.scale(7), 0)) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            override fun getMinimumSize() = Dimension(0, preferredSize.height)
            override fun paintComponent(g: Graphics) {
                val copy = g.create() as Graphics2D
                copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                if (modelRollover) {
                    copy.color = WorkbenchStyles.hover
                    copy.fillRoundRect(0, 0, width, height, JBUI.scale(9), JBUI.scale(9))
                }
                copy.dispose(); super.paintComponent(g)
            }
            var modelRollover = false
        }.apply {
            isOpaque = false; name = id; border = JBUI.Borders.empty(6, 4)
            cursor = Cursor.getPredefinedCursor(Cursor.HAND_CURSOR); isFocusable = true
            add(chevron, BorderLayout.WEST)
            add(QualityText(title, 10f).apply { foreground = WorkbenchStyles.tertiary }, BorderLayout.CENTER)
            if (meta.isNotBlank()) add(JLabel(meta).apply {
                font = WorkbenchStyles.font(9f); foreground = WorkbenchStyles.tertiary
            }, BorderLayout.EAST)
            fun toggle() {
                body.isVisible = !body.isVisible
                chevron.icon = WorkbenchIcons.get(if (body.isVisible) "chevron" else "chevron-right", 11, WorkbenchStyles.tertiary)
                revalidate(); repaint()
            }
            addMouseListener(object : MouseAdapter() {
                override fun mouseEntered(e: MouseEvent) { modelRollover = true; repaint() }
                override fun mouseExited(e: MouseEvent) { modelRollover = false; repaint() }
                override fun mouseClicked(e: MouseEvent) { toggle() }
            })
            inputMap.put(KeyStroke.getKeyStroke(KeyEvent.VK_SPACE, 0), "quallens.disclosure")
            actionMap.put("quallens.disclosure", object : AbstractAction() {
                override fun actionPerformed(e: java.awt.event.ActionEvent) = toggle()
            })
            getAccessibleContext().accessibleName = title
        }
        add(header); add(body)
    }

    /**
     * 子控件不拦截父按钮的点击：标题、说明和图标区域都应触发整行动作。
     * Swing 默认把这些事件交给文本组件处理，导致只有行内空白处可点。
     */
    fun clickThrough(button: JButton) {
        fun attach(component: Component) {
            if (component === button) return
            (component as? JComponent)?.apply { isFocusable = false; isRequestFocusEnabled = false }
            component.cursor = Cursor.getPredefinedCursor(Cursor.HAND_CURSOR)
            component.addMouseListener(object : MouseAdapter() {
                override fun mouseEntered(e: MouseEvent) { button.model.isRollover = true }
                override fun mouseExited(e: MouseEvent) {
                    if (!button.contains(SwingUtilities.convertPoint(component, e.point, button)))
                        button.model.isRollover = false
                }
                override fun mousePressed(e: MouseEvent) {
                    if (SwingUtilities.isLeftMouseButton(e)) { button.model.isArmed = true; button.model.isPressed = true }
                }
                override fun mouseReleased(e: MouseEvent) {
                    if (!SwingUtilities.isLeftMouseButton(e)) return
                    val inside = button.contains(SwingUtilities.convertPoint(component, e.point, button))
                    // 先解除 armed，再清除 pressed，避免按钮模型自己触发一次动作。
                    button.model.isArmed = false
                    button.model.isPressed = false
                    if (inside) {
                        // 直接触发已注册动作，避免子控件点击后还要等待按钮默认的按压定时器。
                        val action = java.awt.event.ActionEvent(button, java.awt.event.ActionEvent.ACTION_PERFORMED, button.actionCommand)
                        button.actionListeners.toList().forEach { it.actionPerformed(action) }
                    }
                }
            })
            if (component is Container) component.components.forEach(::attach)
        }
        button.components.forEach(::attach)
    }

    fun formatRecentTime(value: String?): String {
        val time = parseTime(value) ?: return ""
        return if (time.toLocalDate().isEqual(java.time.LocalDate.now())) time.format(DateTimeFormatter.ofPattern("HH:mm"))
        else time.format(DateTimeFormatter.ofPattern("MM-dd"))
    }

    fun divider() = object : JPanel() {
        override fun getPreferredSize() = Dimension(0, JBUI.scale(1))
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, JBUI.scale(1))
        override fun paintComponent(g: Graphics) {
            g.color = WorkbenchStyles.line
            g.fillRect(0, 0, width, height)
        }
    }.apply { isOpaque = false; name = "quallens.divider" }

    fun note(icon: String, value: String, tone: Color? = null, id: String? = null) =
        noteView(icon, QualityText(value, 9.5f).apply {
            foreground = when (tone) {
                WorkbenchStyles.danger -> WorkbenchStyles.danger
                WorkbenchStyles.warning -> WorkbenchStyles.warning
                WorkbenchStyles.success -> WorkbenchStyles.success
                WorkbenchStyles.accent -> WorkbenchStyles.accent
                else -> WorkbenchStyles.muted
            }
        }, tone, id)

    fun noteView(icon: String, body: JComponent, tone: Color? = null, id: String? = null) =
        object : JPanel(BorderLayout(JBUI.scale(7), 0)) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            override fun getMinimumSize() = Dimension(0, preferredSize.height)
            override fun paintComponent(g: Graphics) {
                val copy = g.create() as Graphics2D
                copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                copy.color = when (tone) {
                    WorkbenchStyles.danger -> WorkbenchStyles.tint(WorkbenchStyles.danger)
                    WorkbenchStyles.warning -> WorkbenchStyles.tint(WorkbenchStyles.warning)
                    WorkbenchStyles.success -> WorkbenchStyles.tint(WorkbenchStyles.success)
                    WorkbenchStyles.accent -> WorkbenchStyles.selection
                    else -> WorkbenchStyles.card
                }
                copy.fillRoundRect(0, 0, width, height, JBUI.scale(14), JBUI.scale(14))
                copy.dispose(); super.paintComponent(g)
            }
        }.apply {
            isOpaque = false; name = id ?: "quallens.note"; border = JBUI.Borders.empty(8, 9)
            add(JLabel(WorkbenchIcons.get(icon, 12, tone ?: WorkbenchStyles.tertiary)).apply {
                verticalAlignment = SwingConstants.TOP
            }, BorderLayout.WEST)
            add(body, BorderLayout.CENTER)
        }

    fun primary(value: String, icon: String? = null, id: String, action: () -> Unit) =
        WorkbenchStyles.primary(WorkbenchStyles.button(value, id, action)).apply {
            if (icon != null) this.icon = WorkbenchIcons.get(icon, 14, Color.WHITE)
            iconTextGap = JBUI.scale(6)
            font = WorkbenchStyles.font(11f)
            border = JBUI.Borders.empty(7, 11)
            putClientProperty("quallens.primary", true)
        }

    fun ghost(value: String, icon: String? = null, id: String, action: () -> Unit) =
        WorkbenchStyles.button(value, id, action).apply {
            if (icon != null) this.icon = WorkbenchIcons.get(icon, 13, WorkbenchStyles.muted)
            iconTextGap = JBUI.scale(5)
            putClientProperty("quallens.ghost", true)
            foreground = WorkbenchStyles.muted
            font = WorkbenchStyles.font(11f)
            border = JBUI.Borders.empty(6, 9)
        }

    fun soft(value: String, icon: String? = null, id: String, action: () -> Unit) =
        WorkbenchStyles.button(value, id, action).apply {
            if (icon != null) this.icon = WorkbenchIcons.get(icon, 13, WorkbenchStyles.accent)
            iconTextGap = JBUI.scale(5)
            putClientProperty("quallens.link", true)
            foreground = WorkbenchStyles.accent
            font = WorkbenchStyles.font(11f)
            border = JBUI.Borders.empty(6, 9)
        }

    fun smallGhost(value: String, icon: String? = null, id: String, action: () -> Unit) =
        ghost(value, icon, id, action).apply {
            putClientProperty("quallens.compact", null)
            font = WorkbenchStyles.font(10f)
            border = JBUI.Borders.empty(4, 7)
        }

    fun link(value: String, id: String, action: () -> Unit) =
        WorkbenchStyles.button(value, id, action).apply {
            putClientProperty("quallens.ghost", true)
            foreground = WorkbenchStyles.accent
            font = WorkbenchStyles.font(10.5f)
            border = JBUI.Borders.empty(3, 4)
        }

    fun iconButton(icon: String, tip: String, id: String, action: () -> Unit, size: Int = 24) =
        WorkbenchStyles.icon(WorkbenchIcons.get(icon, size, WorkbenchStyles.muted), tip, id, action)

    fun tag(value: String, tone: Color = WorkbenchStyles.accent) = WorkbenchStyles.tag(value, tone)

    data class RunCell(val label: String, val icon: String?, val value: String, val detail: String,
                       val tone: Color? = null)

    fun runStrip(cells: List<RunCell>) = object : JPanel() {
        init {
            isOpaque = false; name = "quallens.run-strip"
            cells.forEach { add(cell(it)) }
        }
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
        override fun doLayout() {
            val gap = JBUI.scale(5)
            val columns = if (width < JBUI.scale(WorkbenchTokens.narrowWidth)) 1 else 2
            val rows = (components.size + columns - 1) / columns
            val cellWidth = ((width - gap * (columns - 1)) / columns).coerceAtLeast(0)
            val cellHeight = ((height - gap * (rows - 1)) / rows).coerceAtLeast(0)
            components.forEachIndexed { index, component ->
                val row = index / columns; val column = index % columns
                component.setBounds(column * (cellWidth + gap), row * (cellHeight + gap), cellWidth, cellHeight)
            }
        }
        override fun getPreferredSize(): Dimension {
            val columns = if (width > 0 && width < JBUI.scale(WorkbenchTokens.narrowWidth)) 1 else 2
            val rows = (components.size + columns - 1) / columns
            val cellHeight = JBUI.scale(58)
            return Dimension(JBUI.scale(280), cellHeight * rows + JBUI.scale(5) * (rows - 1))
        }
    }

    private fun cell(data: RunCell) = object : JPanel(BorderLayout(0, JBUI.scale(2))) {
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            val tone = data.tone
            copy.color = if (tone == null) WorkbenchStyles.surface else WorkbenchStyles.tint(tone)
            copy.fillRoundRect(0, 0, width, height, JBUI.scale(14), JBUI.scale(14))
            if (tone != null) {
                copy.color = Color(tone.red, tone.green, tone.blue, 70)
                copy.drawRoundRect(0, 0, width - 1, height - 1, JBUI.scale(14), JBUI.scale(14))
            } else {
                copy.color = WorkbenchStyles.line
                copy.drawRoundRect(0, 0, width - 1, height - 1, JBUI.scale(14), JBUI.scale(14))
            }
            copy.dispose(); super.paintComponent(g)
        }
    }.apply {
        isOpaque = false; border = JBUI.Borders.empty(8, 9)
        val top = JPanel(BorderLayout(JBUI.scale(4), 0)).apply {
            isOpaque = false
            if (data.icon != null) add(JLabel(WorkbenchIcons.get(data.icon, 10, WorkbenchStyles.tertiary)), BorderLayout.WEST)
            add(JLabel(data.label).apply {
                font = WorkbenchStyles.font(9f); foreground = WorkbenchStyles.tertiary
            }, BorderLayout.CENTER)
        }
        add(top, BorderLayout.NORTH)
        add(JLabel(data.value).apply {
            font = WorkbenchStyles.font(11.5f, true); foreground = WorkbenchStyles.text
            toolTipText = data.value
        }, BorderLayout.CENTER)
        add(JLabel(data.detail).apply {
            font = WorkbenchStyles.font(9f); foreground = WorkbenchStyles.tertiary
            toolTipText = data.detail
        }, BorderLayout.SOUTH)
    }

    fun iconTile(icon: String, color: Color, background: Color, size: Int = 31, iconSize: Int = 16,
                 tinted: Boolean = false) =
        object : JPanel(GridBagLayout()) {
            override fun getPreferredSize() = Dimension(JBUI.scale(size), JBUI.scale(size))
            override fun getMaximumSize() = preferredSize
            override fun getMinimumSize() = preferredSize
            override fun paintComponent(g: Graphics) {
                val copy = g.create() as Graphics2D
                copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                val side = minOf(width, height, preferredSize.width)
                val x = (width - side) / 2; val y = (height - side) / 2
                copy.color = if (tinted) WorkbenchStyles.tint(background) else background
                copy.fillRoundRect(x, y, side, side, JBUI.scale(8), JBUI.scale(8))
                copy.color = WorkbenchStyles.line
                copy.drawRoundRect(x, y, side - 1, side - 1, JBUI.scale(8), JBUI.scale(8))
                copy.dispose(); super.paintComponent(g)
            }
        }.apply {
            isOpaque = false
            add(JLabel(WorkbenchIcons.get(icon, iconSize, color)))
        }

    fun formatDuration(start: String?, finish: String?): String {
        val from = parseTime(start) ?: return ""
        val to = parseTime(finish) ?: return ""
        val seconds = java.time.Duration.between(from, to).seconds.coerceAtLeast(0)
        return if (seconds >= 60) text("${seconds / 60} 分 ${seconds % 60} 秒", "${seconds / 60}m ${seconds % 60}s")
        else text("${seconds} 秒", "${seconds}s")
    }

    fun formatClock(value: String?): String =
        parseTime(value)?.format(DateTimeFormatter.ofPattern("HH:mm")) ?: ""

    private fun parseTime(value: String?): OffsetDateTime? =
        value?.takeIf { it.isNotBlank() }?.let { runCatching { OffsetDateTime.parse(it) }.getOrNull() }

    fun shortId(runId: String?): String = runId?.take(8)?.trimEnd('-', '_')?.uppercase() ?: "—"

    fun percent(value: Double): Int = if (value <= 1.0) (value * 100).roundToInt().coerceIn(0, 100) else value.roundToInt().coerceIn(0, 100)

    fun severity(value: String?): String = when (value) {
        "high" -> text("严重", "High")
        "medium" -> text("警告", "Warning")
        "low" -> text("提示", "Notice")
        else -> text("信息", "Info")
    }

    fun severityColor(value: String?): Color = when (value) {
        "high" -> WorkbenchStyles.danger
        "medium" -> WorkbenchStyles.warning
        "low" -> WorkbenchStyles.success
        else -> WorkbenchStyles.info
    }

    fun category(value: String?): String = when (value) {
        "structure" -> text("结构", "Structure")
        "state" -> text("状态", "State")
        "attribute" -> text("属性", "Attribute")
        "compliance" -> text("合规", "Compliance")
        "component" -> text("组件", "Component")
        "function", "method" -> text("方法", "Method")
        "page" -> text("页面", "Page")
        "card" -> text("卡片", "Card")
        "performance" -> text("性能", "Performance")
        "dependency" -> text("依赖", "Dependency")
        "permission" -> text("权限", "Permission")
        "i18n" -> text("国际化", "Localization")
        "test" -> text("测试", "Tests")
        "build" -> text("构建", "Build")
        else -> WorkbenchText.localize(value.orEmpty())
    }

    fun clipped(value: String, limit: Int = 160): String =
        if (value.length <= limit) value else value.take(limit) + "…"
}

/** 设置页开关行：标题/说明在左，轨道开关在右；整行可点击、键盘空格可切换。 */
internal class SwitchSettingRow(title: String, subtitle: String, checked: Boolean,
                                private val id: String, private val action: (Boolean) -> Unit) :
    JPanel(BorderLayout(JBUI.scale(8), 0)) {
    private var active = checked
    private var hovered = false
    private val toggle = ToggleTrack(checked)
    private val subtitleText = QualityText(subtitle, 9f).apply { foreground = WorkbenchStyles.tertiary }
    override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    override fun getMinimumSize() = Dimension(0, preferredSize.height)
    init {
        name = id; isOpaque = false; border = JBUI.Borders.empty(8, 9)
        cursor = Cursor.getPredefinedCursor(Cursor.HAND_CURSOR); isFocusable = true
        add(VerticalPanel().apply {
            add(QualityText(title, 10.5f, true).apply { foreground = WorkbenchStyles.text })
            add(subtitleText)
        }, BorderLayout.CENTER)
        add(toggle, BorderLayout.EAST)
        addMouseListener(object : MouseAdapter() {
            override fun mouseEntered(e: MouseEvent) { hovered = true; repaint() }
            override fun mouseExited(e: MouseEvent) { hovered = false; repaint() }
            override fun mouseClicked(e: MouseEvent) { if (SwingUtilities.isLeftMouseButton(e)) flip() }
        })
        inputMap.put(KeyStroke.getKeyStroke(KeyEvent.VK_SPACE, 0), "quallens.switch")
        actionMap.put("quallens.switch", object : AbstractAction() {
            override fun actionPerformed(e: java.awt.event.ActionEvent) = flip()
        })
        getAccessibleContext().accessibleName = "$title ${if (checked) "已开启" else "已关闭"}"
    }
    fun setActive(value: Boolean) { active = value; toggle.active = value; repaint() }
    fun setSubtitle(value: String) { subtitleText.text = value; revalidate(); repaint() }
    private fun flip() { active = !active; toggle.active = active; repaint(); action(active) }
    override fun paintComponent(g: Graphics) {
        if (hovered) { g.color = WorkbenchStyles.hover; g.fillRect(0, 0, width, height) }
        g.color = WorkbenchStyles.line; g.fillRect(0, height - 1, width, 1)
        super.paintComponent(g)
    }
    private class ToggleTrack(var active: Boolean) : JComponent() {
        override fun getPreferredSize() = JBUI.size(30, 18)
        override fun getMinimumSize() = preferredSize
        override fun getMaximumSize() = preferredSize
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            val h = JBUI.scale(18); val w = JBUI.scale(30); val knob = JBUI.scale(14)
            copy.color = if (active) WorkbenchStyles.accent else WorkbenchStyles.strongLine
            copy.fillRoundRect((width - w) / 2, (height - h) / 2, w, h, h, h)
            copy.color = Color.WHITE
            copy.fillOval((width - w) / 2 + if (active) w - knob - JBUI.scale(2) else JBUI.scale(2),
                (height - knob) / 2, knob, knob)
            copy.dispose()
        }
    }
}

/** 设置页分段按钮；选中项白底描边，与分段控件一致。 */
internal class SegmentChoice(text: String, selected: Boolean) : JToggleButton(text, selected) {
    init {
        isOpaque = false; isContentAreaFilled = false; isBorderPainted = false; isFocusPainted = false
        font = WorkbenchStyles.font(9.5f, selected); border = JBUI.Borders.empty(5, 6)
        cursor = Cursor.getPredefinedCursor(Cursor.HAND_CURSOR)
    }
    override fun updateUI() { super.updateUI(); font = WorkbenchStyles.font(9.5f, isSelected) }
    override fun paintComponent(g: Graphics) {
        val copy = g.create() as Graphics2D
        copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
        if (isSelected) {
            copy.color = WorkbenchStyles.surface
            copy.fillRoundRect(0, 0, width, height, JBUI.scale(11), JBUI.scale(11))
            copy.color = WorkbenchStyles.line
            copy.drawRoundRect(0, 0, width - 1, height - 1, JBUI.scale(11), JBUI.scale(11))
        }
        foreground = if (isSelected) WorkbenchStyles.text else WorkbenchStyles.muted
        copy.dispose(); super.paintComponent(g)
    }
}

/** 等宽操作行；宽度不足时自动改为纵向堆叠。 */
internal class ActionGrid(private val buttons: List<JButton>) : JPanel() {
    private val gap = JBUI.scale(6)
    init {
        isOpaque = false; alignmentX = 0f
        buttons.forEach {
            it.maximumSize = Dimension(Int.MAX_VALUE, it.preferredSize.height)
            it.minimumSize = Dimension(0, it.preferredSize.height)
            add(it)
        }
    }
    private fun columns() = if (width > 0 && width < JBUI.scale(340)) 1 else buttons.size.coerceAtLeast(1)
    override fun doLayout() {
        val columns = columns()
        val rows = (buttons.size + columns - 1) / columns
        val cellWidth = ((width - gap * (columns - 1)) / columns).coerceAtLeast(0)
        val cellHeight = ((height - gap * (rows - 1)) / rows).coerceAtLeast(0)
        buttons.forEachIndexed { index, button ->
            val row = index / columns; val column = index % columns
            button.setBounds(column * (cellWidth + gap), row * (cellHeight + gap), cellWidth, cellHeight)
        }
    }
    override fun getPreferredSize(): Dimension {
        val columns = columns()
        val rows = (buttons.size + columns - 1) / columns
        val buttonHeight = buttons.maxOfOrNull { it.preferredSize.height } ?: 0
        return Dimension(JBUI.scale(240), buttonHeight * rows + gap * (rows - 1))
    }
    override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    override fun getMinimumSize() = Dimension(0, preferredSize.height)
}

class VerticalPanel : JPanel() {
    init { isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS); alignmentX = 0f }
    override fun doLayout() {
        components.forEach { child ->
            if (child is JComponent) {
                child.alignmentX = 0f
                child.maximumSize = Dimension(Int.MAX_VALUE, child.preferredSize.height)
            }
        }
        super.doLayout()
    }
}

/** 工作台内容区：单一纵向滚动，内容列跟随工具窗宽度。 */
open class WorkbenchPage(name: String, scrollName: String = "$name-scroll") : JPanel(BorderLayout()) {
    protected val column = VerticalPanel().apply { border = JBUI.Borders.empty(12, 12, 16, 12) }
    private val body = object : WorkbenchScrollPanel() {
        override fun getScrollableTracksViewportHeight() = preferredSize.height < (parent?.height ?: 0)
    }.apply {
        isOpaque = false; layout = BorderLayout(); add(column, BorderLayout.NORTH)
    }
    init {
        this.name = name; isOpaque = false; background = WorkbenchStyles.canvas
        add(JBScrollPane(body).apply {
            this.name = scrollName; border = JBUI.Borders.empty(); isOpaque = false
            viewport.background = WorkbenchStyles.canvas
            horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
        }, BorderLayout.CENTER)
    }
    protected fun fill(vararg components: JComponent) {
        column.removeAll()
        components.forEach { it.alignmentX = 0f; column.add(it) }
        column.revalidate(); column.repaint()
    }
    protected fun append(component: JComponent) {
        component.alignmentX = 0f; column.add(component); column.revalidate(); column.repaint()
    }
    protected fun clear() { column.removeAll(); column.revalidate(); column.repaint() }
}

/** 首页任务行：整行可聚焦，悬停出现浅底、描边与右侧箭头。 */
internal class TaskEntryRow(icon: String, iconColor: Color,
                            private val title: String, private val detail: String,
                            name: String, action: () -> Unit) : JButton() {
    private val arrow = WorkbenchIcons.get("chevron-right", 13, WorkbenchStyles.tertiary)
    private val tile = WorkbenchKit.iconTile(icon, iconColor, iconColor, tinted = true)
    init {
        this.name = name
        alignmentX = 0f
        layout = BorderLayout(JBUI.scale(10), 0)
        isContentAreaFilled = false; isBorderPainted = false; isFocusPainted = false
        isRolloverEnabled = true; isOpaque = false
        border = JBUI.Borders.empty(9, 9, 9, 9)
        add(tile, BorderLayout.WEST)
        add(VerticalPanel().apply {
            add(QualityText(title, 12f, true).apply { foreground = WorkbenchStyles.text })
            add(Box.createVerticalStrut(JBUI.scale(2)))
            add(QualityText(detail, 10f).apply { foreground = WorkbenchStyles.tertiary })
        }, BorderLayout.CENTER)
        add(JLabel(arrow).apply { isVisible = false; this.name = "quallens.task-chevron" }, BorderLayout.EAST)
        model.addChangeListener {
            findArrow()?.let { it.isVisible = model.isRollover }
            repaint()
        }
        addFocusListener(object : java.awt.event.FocusAdapter() {
            override fun focusGained(e: java.awt.event.FocusEvent) = repaint()
            override fun focusLost(e: java.awt.event.FocusEvent) = repaint()
        })
        addActionListener { action() }
        getAccessibleContext().accessibleName = "$title $detail"
        toolTipText = detail
        WorkbenchKit.clickThrough(this)
    }
    private fun findArrow(): JLabel? = (getComponent(getComponentCount() - 1) as? JLabel)
    override fun getPreferredSize(): Dimension {
        val size = layout.preferredLayoutSize(this)
        return Dimension(size.width, size.height)
    }
    override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    override fun getMinimumSize() = Dimension(0, preferredSize.height)
    override fun paintComponent(g: Graphics) {
        val copy = g.create() as Graphics2D
        copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
        com.intellij.util.ui.UIUtil.applyRenderingHints(copy)
        if (model.isRollover || model.isPressed) {
            copy.color = WorkbenchStyles.surface
            copy.fillRoundRect(0, 0, width, height, JBUI.scale(9), JBUI.scale(9))
            copy.color = WorkbenchStyles.line
            copy.drawRoundRect(0, 0, width - 1, height - 1, JBUI.scale(9), JBUI.scale(9))
        }
        if (isFocusOwner) {
            copy.color = WorkbenchStyles.accent; copy.stroke = BasicStroke(JBUI.scale(1.5f))
            copy.drawRoundRect(1, 1, width - 3, height - 3, JBUI.scale(9), JBUI.scale(9))
        }
        copy.dispose()
        super.paintComponent(g)
    }
}
