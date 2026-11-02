package io.ohmate.ui

import com.intellij.ui.components.JBScrollPane
import com.intellij.util.ui.JBUI
import java.awt.*
import javax.swing.*

class TaskHomePanel(choose: (String) -> Unit) : JPanel(BorderLayout()) {
    private val cards = JPanel(CardLayout()).apply { isOpaque = false }
    init {
        name = "ohmate.home"; isOpaque = false; border = JBUI.Borders.empty(10, 10, 6, 10)
        fun scroll(panel: JPanel) = JBScrollPane(panel).apply {
            name = "ohmate.home-scroll"; border = JBUI.Borders.empty(); isOpaque = false; viewport.isOpaque = false
            horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
        }
        val tasks = object : WorkbenchScrollPanel() {
            override fun getPreferredSize() = super.getPreferredSize().apply { height += JBUI.scale(24) }
            override fun getScrollableTracksViewportHeight() = preferredSize.height < (parent?.height ?: 0)
            override fun doLayout() {
                super.doLayout()
                val group = components.firstOrNull() ?: return
                group.invalidate()
                val groupWidth = minOf(width, JBUI.scale(480))
                group.setBounds((width - groupWidth) / 2, 0, groupWidth, group.preferredSize.height)
                group.doLayout()
                group.setLocation((width - groupWidth) / 2, JBUI.scale(12))
            }
        }.apply { isOpaque = false; layout = BorderLayout() }
        val welcome = JPanel().apply {
            name = "ohmate.welcome"; isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
            add(QualityText(WorkbenchText.text("检查工程，定位问题", "Inspect your project"), 18f, true))
            add(Box.createVerticalStrut(JBUI.scale(8)))
            add(QualityText(WorkbenchText.text("选择任务填入命令，在下方确认范围后执行。", "Choose a task to insert its command, then confirm the scope below.")))
            add(Box.createVerticalStrut(JBUI.scale(18)))
                data class Entry(val key: String, val label: String, val command: String, val id: String)
                listOf(
                    Entry("/scan", WorkbenchText.text("ArkUI 质量扫描", "ArkUI quality scan"), "/scan project", "ohmate.home-task-0"),
                    Entry("/crash", WorkbenchText.text("Crash 候选分析", "Crash candidates"), "/crash", "ohmate.home-task-2"),
                    Entry("/docs", WorkbenchText.text("组件文档生成", "Component docs"), "/docs", "ohmate.home-task-1"),
                    Entry("/context", WorkbenchText.text("工程配置", "Project context"), "/context", "ohmate.home-context"),
                    Entry("/integration", WorkbenchText.text("质量接入", "Quality integration"), "/integration", "ohmate.home-integration"),
                    Entry("/build", WorkbenchText.text("构建检查", "Build checks"), "/build", "ohmate.home-build")
                ).forEachIndexed { index, entry ->
                    if (index == 0 || index == 3) {
                        if (index == 3) add(Box.createVerticalStrut(JBUI.scale(14)))
                        add(QualityText(if (index == 0) WorkbenchText.text("发现与分析", "Find and analyze")
                            else WorkbenchText.text("工程准备", "Project setup"), 12f, true))
                        add(Box.createVerticalStrut(JBUI.scale(8)))
                    }
                    add(WorkbenchStyles.button("", entry.id) { choose(entry.command) }.apply {
                        layout = BorderLayout(0, JBUI.scale(3))
                        if (index == 0) WorkbenchStyles.primary(this)
                        add(WorkbenchStyles.label(entry.key, -1).apply {
                            foreground = if (index == 0) Color.WHITE else WorkbenchStyles.muted; isFocusable = false
                        }, BorderLayout.SOUTH)
                        add(QualityText(entry.label, 13f, index == 0, preferredWidth = 260).apply {
                            foreground = if (index == 0) Color.WHITE else WorkbenchStyles.text
                            putClientProperty("ohmate.button-label", true)
                        }, BorderLayout.CENTER)
                        alignmentX = 0f
                        maximumSize = Dimension(Int.MAX_VALUE, Int.MAX_VALUE)
                        border = JBUI.Borders.empty(12, 14); accessibleContext.accessibleName = "${entry.label}，${entry.key}"
                        toolTipText = WorkbenchText.text("填入命令：${entry.command}", "Insert command: ${entry.command}")
                    })
                    add(Box.createVerticalStrut(JBUI.scale(6)))
                }
            add(Box.createVerticalStrut(JBUI.scale(10)))
            add(QualityText(WorkbenchText.text("输入 / 可查看全部命令。结果与证据保存在当前工程。", "Type / for all commands. Results and evidence stay in this project.")))
            add(object : JPanel(WrapLayout().apply { alignment = FlowLayout.LEFT; hgap = 0; vgap = 8 }) {
                override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            }.apply {
                isOpaque = false; alignmentX = 0f
                add(WorkbenchStyles.button(WorkbenchText.text("使用指引", "Guide"), "ohmate.home-guide") { (cards.layout as CardLayout).show(cards, "guide") }
                    .apply { putClientProperty("ohmate.ghost", true) })
            })
            components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
        }
        tasks.add(welcome); cards.add(scroll(tasks), "tasks")
        val guide = WorkbenchScrollPanel().apply {
            isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
            add(WorkbenchStyles.pageHeader(WorkbenchText.text("使用指引", "Guide"), "ohmate.home-tasks") { (cards.layout as CardLayout).show(cards, "tasks") })
            add(Box.createVerticalStrut(JBUI.scale(12)))
            listOf(
                WorkbenchText.text("01  扫描页面", "01  Scan a page") to WorkbenchText.text(
                    "打开工程内 .ets 文件，选择当前文件或工程扫描。未保存文本参与检查；定位与修复前会再次核对输入。",
                    "Open a project .ets file and scan the current file or project. Unsaved text is included; inputs are checked again before navigation or fixes."),
                WorkbenchText.text("02  生成文档", "02  Generate docs") to WorkbenchText.text(
                    "提取 components / utils 契约。进入组件文档可搜索目录、阅读详情和预览 HTML 站点。示例编译状态单独展示。",
                    "Extract components / utils contracts. Search the catalog, read details and preview the HTML site. Example compilation is reported separately."),
                WorkbenchText.text("03  分析 Crash", "03  Analyze a crash") to WorkbenchText.text(
                    "选择本地 faultlog、JSON 或 ZIP。事实、缺失线索与本地模型建议分别展示。",
                    "Select a local faultlog, JSON or ZIP. Facts, missing evidence and local model suggestions are displayed separately."),
                WorkbenchText.text("04  接入工程", "04  Integrate a project") to WorkbenchText.text(
                    "使用 /integration 预览质量接入，保存后同步依赖。工具页提供恢复、撤销接入和导出接入包。",
                    "Use /integration to preview integration, then save and sync. The Tools tab provides recovery, removal and package export.")
            ).forEach { (title, text) ->
                add(QualityText(title, 12f, true)); add(Box.createVerticalStrut(JBUI.scale(4)))
                add(QualityText(text)); add(Box.createVerticalStrut(JBUI.scale(12)))
            }
            components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
        }
        cards.add(scroll(guide), "guide")
        add(cards, BorderLayout.CENTER)
    }
}
