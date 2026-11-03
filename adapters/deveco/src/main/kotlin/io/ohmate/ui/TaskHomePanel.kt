package io.ohmate.ui

import com.intellij.ui.components.JBScrollPane
import com.intellij.util.ui.JBUI
import java.awt.*
import javax.swing.*

/** 原型 D03 首页：品牌与问候、质量任务 / 使用指引胶囊切换、任务行及工程准备入口。 */
class TaskHomePanel(choose: (String) -> Unit) : JPanel(BorderLayout()) {
    private fun text(zh: String, en: String) = WorkbenchText.text(zh, en)
    private val rows = VisibleCardPanel().apply { isOpaque = false; alignmentX = 0f }
    private val caption = WorkbenchStyles.label("", -2).apply { foreground = WorkbenchStyles.tertiary; alignmentX = 0f }
    private val tasksTab = WorkbenchStyles.toggle(text("任务", "Tasks"), true).apply { name = "ohmate.home-tasks" }
    private val guideTab = WorkbenchStyles.toggle(text("指引", "Guide")).apply { name = "ohmate.home-guide-tab" }
    init {
        name = "ohmate.home"; isOpaque = false
        data class Entry(val icon: String, val title: String, val detail: String, val command: String, val id: String)
        val tasks = listOf(
            Entry("scan", text("检查工程的 ArkUI 质量风险", "Check ArkUI quality risks in the project"),
                text("结构、状态、通用属性与长列表", "Structure, state, common attributes and long lists"), "/scan project", "ohmate.home-task-0"),
            Entry("file-code", text("检查当前 ArkTS 文件", "Check the current ArkTS file"),
                text("聚焦当前文件与未保存修改", "Focus on the current file, including unsaved edits"), "/scan current", "ohmate.home-current"),
            Entry("book", text("生成组件与方法文档", "Generate component and method docs"),
                text("公开契约、调用示例与 Previewer 渲染", "Public contracts, usage examples and Previewer rendering"), "/docs", "ohmate.home-task-1"),
            Entry("bug", text("根据崩溃现场分析可能的根因", "Analyze likely root causes from a crash"),
                text("现场事实、候选原因与验证建议", "Facts, candidate causes and verification steps"), "/crash", "ohmate.home-task-2"),
            Entry("bug", text("深度诊断", "Deep diagnostics"), text("卡死、内存、句柄、符号与帧耗时", "Freeze, heap, descriptors, symbols and frame timing"), "deep", "ohmate.home-deep"),
            Entry("scan", text("质量治理", "Quality governance"), text("变更、测试、权限、包体与运行健康", "Changes, tests, permissions, size and runtime health"), "governance", "ohmate.home-governance"),
            Entry("package", text("能力中心", "Capabilities"), text("Skill 工作流与 MCP 接入", "Skill workflows and MCP connections"), "capabilities", "ohmate.home-capabilities"))
        val guide = listOf(
            Entry("folder", text("确认分析范围", "Confirm the scope"),
                text("检查工程、产品与当前文件；分析前不会修改源码。", "Check the project, product and current file. Nothing is modified before analysis."),
                "/context", "ohmate.home-guide-0"),
            Entry("scan", text("先运行一次本地检查", "Run a local check first"),
                text("扫描与组件文档不需要模型，结果可回到对应文件。", "Scans and component docs need no model. Results link back to source."),
                "/scan project", "ohmate.home-guide-1"),
            Entry("bug", text("补齐现场，再分析", "Collect evidence, then analyze"),
                text("导入故障日志，区分事实、候选与模型判断。", "Import a fault log; facts, candidates and model judgments stay separate."),
                "/crash", "ohmate.home-guide-2"),
            Entry("package", text("按需接入 Debug Kit", "Integrate Debug Kit when needed"),
                text("选择消费模块，审阅变更后再同步依赖。", "Choose consumer modules and review changes before syncing."),
                "/integration", "ohmate.home-guide-3"))
        fun list(entries: List<Entry>, numbered: Boolean) = JPanel().apply {
            isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
            entries.forEachIndexed { index, entry ->
                add(TaskRow(if (numbered) null else entry.icon, if (numbered) index + 1 else null, entry.title, entry.detail,
                    last = index == entries.lastIndex).apply {
                    name = entry.id
                    accessibleContext.accessibleName = entry.title
                    toolTipText = entry.detail
                    addActionListener { choose(entry.command) }
                })
            }
        }
        rows.add(list(tasks, false), "tasks"); rows.add(list(guide, true), "guide")
        // 两个简短标签均保留完整文字，适配窄窗与大字号。
        val tabs = object : JPanel(GridLayout(1, 2, JBUI.scale(4), 0)) {
            override fun paintComponent(g: Graphics) {
                val copy = g.create() as Graphics2D
                copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                copy.color = WorkbenchStyles.card; copy.fillRoundRect(0, 0, width - 1, height - 1, height, height)
                copy.color = WorkbenchStyles.line; copy.drawRoundRect(0, 0, width - 1, height - 1, height, height); copy.dispose()
            }
        }.apply {
            isOpaque = false; border = JBUI.Borders.empty(4)
            val group = ButtonGroup()
            listOf(tasksTab to "tasks", guideTab to "guide").forEach { (tab, card) ->
                group.add(tab); add(tab)
                tab.border = JBUI.Borders.empty(6, 10)
                tab.accessibleContext.accessibleName = tab.text; tab.toolTipText = tab.text
                tab.addActionListener { showRows(card) }
            }
        }
        val tabsRow = object : JPanel(null) {
            override fun getPreferredSize(): Dimension = tabs.preferredSize
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            override fun doLayout() {
                val size = tabs.preferredSize; val columnWidth = minOf(size.width, width)
                tabs.setBounds((width - columnWidth) / 2, 0, columnWidth, size.height)
            }
        }.apply { isOpaque = false; add(tabs) }
        val welcome = JPanel().apply {
            name = "ohmate.welcome"; isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
            add(WorkbenchStyles.centered(JLabel(WorkbenchIcons.get("brand", 64))).apply { alignmentX = .5f })
            add(Box.createVerticalStrut(JBUI.scale(20)))
            add(object : JPanel(WrapLayout(WorkbenchTokens.contentWidth).apply { alignment = FlowLayout.CENTER; hgap = JBUI.scale(6); vgap = 0 }) {
                private fun titleFont() {
                    val available = WorkbenchStyles.viewportSpan(this) ?: width
                    val size = if (available > 0 && available < JBUI.scale(240)) 19f else 24f
                    val font = WorkbenchStyles.font(size, true)
                    components.filterIsInstance<JLabel>().forEach { if (it.font != font) it.font = font }
                }
                override fun getPreferredSize(): Dimension { titleFont(); return super.getPreferredSize() }
                override fun doLayout() { titleFont(); super.doLayout() }
                override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            }.apply {
                isOpaque = false; name = "ohmate.welcome-title"; alignmentX = .5f
                if (WorkbenchText.isChinese) {
                    add(WorkbenchStyles.label("与", 11, true))
                    add(WorkbenchStyles.label("OHMate", 11, true).apply { foreground = WorkbenchStyles.accent })
                    add(WorkbenchStyles.label("结伴", 11, true))
                } else {
                    add(WorkbenchStyles.label("Build", 11, true))
                    add(WorkbenchStyles.label("with", 11, true))
                    add(WorkbenchStyles.label("OHMate", 11, true).apply { foreground = WorkbenchStyles.accent })
                }
            })
            add(Box.createVerticalStrut(JBUI.scale(10)))
            add(WorkbenchStyles.centeredText(text("看清代码风险，让故障有据可查。", "See code risks clearly. Trace every fault to evidence.")).apply { alignmentX = .5f })
            add(Box.createVerticalStrut(JBUI.scale(22)))
            add(tabsRow.apply { alignmentX = .5f })
            add(Box.createVerticalStrut(JBUI.scale(26)))
        }
        val projectActions = JPanel(WrapLayout(WorkbenchTokens.contentWidth).apply { alignment = FlowLayout.CENTER; hgap = JBUI.scale(8) }).apply {
            isOpaque = false; alignmentX = 0f
            listOf(Triple(text("工程配置", "Project context"), "/context", "ohmate.home-context"),
                Triple(text("质量接入", "Quality integration"), "/integration", "ohmate.home-integration"),
                Triple(text("构建检查", "Build checks"), "/build", "ohmate.home-build")).forEach { (label, command, id) ->
                add(WorkbenchStyles.button(label, id) { choose(command) }.apply {
                    putClientProperty("ohmate.ghost", true); foreground = WorkbenchStyles.muted
                    font = WorkbenchStyles.font(11f); border = JBUI.Borders.empty(4, 8)
                    toolTipText = text("填入命令：$command", "Insert command: $command")
                })
            }
        }
        val content = JPanel().apply {
            isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
            add(welcome.apply { alignmentX = 0f })
            add(caption); add(Box.createVerticalStrut(JBUI.scale(8)))
            add(rows)
            add(Box.createVerticalStrut(JBUI.scale(14)))
            add(projectActions)
        }
        val scrollContent = object : WorkbenchScrollPanel() {
            override fun getScrollableTracksViewportHeight() = preferredSize.height < (parent?.height ?: 0)
        }.apply {
            isOpaque = false; layout = BorderLayout(); border = JBUI.Borders.empty(36, 24, 20, 24)
            add(WorkbenchColumn(content), BorderLayout.NORTH)
        }
        add(JBScrollPane(scrollContent).apply {
            name = "ohmate.home-scroll"; border = JBUI.Borders.empty(); isOpaque = false; viewport.isOpaque = false
            horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
        }, BorderLayout.CENTER)
        showRows("tasks")
    }
    private fun showRows(card: String) {
        (rows.layout as CardLayout).show(rows, card)
        caption.text = if (card == "tasks") text("你可以从这里开始", "Start here") else text("从检查到解决，一步一步来", "From check to fix, step by step")
        tasksTab.isSelected = card == "tasks"; guideTab.isSelected = card == "guide"
        revalidate(); repaint()
    }
}

/**
 * 原型 task-row：图标或序号、标题与说明、悬停/聚焦时出现的箭头；整行可聚焦并用 Enter/Space 激活。
 * 图标与箭头绘制在左右留白内，使文字换行测量只需扣除边距。
 */
private class TaskRow(icon: String?, private val ordinal: Int?, title: String, detail: String, private val last: Boolean) : JButton() {
    private val mark = icon?.let { WorkbenchIcons.get(it, 17, WorkbenchStyles.accent) }
    private val arrow = WorkbenchIcons.get("chevron-right", 14, WorkbenchStyles.tertiary)
    init {
        layout = BorderLayout(); isContentAreaFilled = false; isBorderPainted = false
        isFocusPainted = false; isRolloverEnabled = true; isOpaque = false
        border = JBUI.Borders.empty(14, 8 + 24 + 12, 14, 8 + 14 + 10); alignmentX = 0f
        add(JPanel().apply {
            isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
            add(QualityText(title, 13f, false).apply {
                foreground = WorkbenchStyles.text; putClientProperty("ohmate.button-label", true); alignmentX = 0f
            })
            add(Box.createVerticalStrut(JBUI.scale(3)))
            add(QualityText(detail, 11f).apply { putClientProperty("ohmate.button-label", true); alignmentX = 0f })
        }, BorderLayout.CENTER)
        model.addChangeListener { repaint() }
        addFocusListener(object : java.awt.event.FocusAdapter() {
            override fun focusGained(e: java.awt.event.FocusEvent) = repaint()
            override fun focusLost(e: java.awt.event.FocusEvent) = repaint()
        })
    }
    override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    override fun getMinimumSize() = Dimension(0, preferredSize.height)
    override fun getPreferredSize(): Dimension = layout.preferredLayoutSize(this)
    override fun paintComponent(g: Graphics) {
        val copy = g.create() as Graphics2D
        copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
        com.intellij.util.ui.UIUtil.applyRenderingHints(copy)
        val active = model.isRollover || model.isPressed
        if (active) { copy.color = WorkbenchStyles.card; copy.fillRoundRect(0, 0, width, height, JBUI.scale(8), JBUI.scale(8)) }
        val left = JBUI.scale(8); val top = JBUI.scale(15)
        if (mark != null) mark.paintIcon(this, copy, left + JBUI.scale(3), top)
        else {
            val size = JBUI.scale(24)
            copy.color = WorkbenchStyles.selection; copy.fillOval(left, top - JBUI.scale(2), size, size)
            copy.color = WorkbenchStyles.accent; copy.font = Font(Font.MONOSPACED, Font.PLAIN, JBUI.scale(11))
            val text = (ordinal ?: 1).toString(); val metrics = copy.fontMetrics
            copy.drawString(text, left + (size - metrics.stringWidth(text)) / 2, top - JBUI.scale(2) + (size - metrics.height) / 2 + metrics.ascent)
        }
        if (active || isFocusOwner) arrow.paintIcon(this, copy, width - JBUI.scale(8) - arrow.iconWidth, top + JBUI.scale(2))
        if (isFocusOwner) {
            copy.color = WorkbenchStyles.accent; copy.stroke = BasicStroke(JBUI.scale(1.5f))
            copy.drawRoundRect(1, 1, width - 3, height - 3, JBUI.scale(8), JBUI.scale(8))
        } else if (!last) { copy.color = WorkbenchStyles.line; copy.fillRect(0, height - 1, width, 1) }
        copy.dispose()
    }
}
