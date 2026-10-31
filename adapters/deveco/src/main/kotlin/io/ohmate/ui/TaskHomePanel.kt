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
            override fun getScrollableTracksViewportHeight() = preferredSize.height < (parent?.height ?: 0)
            override fun doLayout() {
                super.doLayout()
                val group = components.firstOrNull() ?: return
                group.invalidate()
                val groupWidth = minOf(width, JBUI.scale(480))
                group.setBounds((width - groupWidth) / 2, 0, groupWidth, group.preferredSize.height)
                group.doLayout()
                group.setLocation((width - groupWidth) / 2, maxOf(0, (height - group.preferredSize.height) / 2))
            }
        }.apply { isOpaque = false; layout = BorderLayout() }
        val welcome = JPanel().apply {
            name = "ohmate.welcome"; isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
            add(JLabel(WorkbenchIcons.get("spark", 30)).apply {
                alignmentX = .5f
                accessibleContext.accessibleName = WorkbenchText.text("OHMate 本地工作台", "OHMate local workbench")
            })
            add(Box.createVerticalStrut(JBUI.scale(10)))
            add(WorkbenchStyles.centeredText(WorkbenchText.text("用命令调用能力", "Run a task with a command"), 15f, true).apply {
                alignmentX = .5f
            })
            add(Box.createVerticalStrut(JBUI.scale(4)))
            add(WorkbenchStyles.centeredText(WorkbenchText.text("输入 / 选择命令，或点击下方任务", "Type / to choose a command, or select a task below")).apply {
                alignmentX = .5f
            })
            add(WorkbenchStyles.centeredText(WorkbenchText.text("分析结果与 Evidence 保存在当前工程", "Results and Evidence stay in the current project")).apply {
                alignmentX = .5f
            })
            add(Box.createVerticalStrut(JBUI.scale(12)))
            add(object : JPanel(WrapLayout(480).apply { alignment = FlowLayout.CENTER; hgap = 6; vgap = 6 }) {
                override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            }.apply {
                isOpaque = false; alignmentX = .5f
                data class Entry(val key: String, val label: String, val command: String, val id: String)
                listOf(
                    Entry("/scan", WorkbenchText.text("ArkUI 质量扫描", "ArkUI quality scan"), "/scan project", "ohmate.home-task-0"),
                    Entry("/docs", WorkbenchText.text("组件文档生成", "Component docs"), "/docs", "ohmate.home-task-1"),
                    Entry("/crash", WorkbenchText.text("Crash 候选分析", "Crash candidates"), "/crash", "ohmate.home-task-2"),
                    Entry("/context", WorkbenchText.text("工程配置", "Project context"), "/context", "ohmate.home-context"),
                    Entry("/integration", WorkbenchText.text("质量接入", "Quality integration"), "/integration", "ohmate.home-integration"),
                    Entry("/build", WorkbenchText.text("构建检查", "Build checks"), "/build", "ohmate.home-build")
                ).forEach { entry ->
                    add(WorkbenchStyles.button("", entry.id) { choose(entry.command) }.apply {
                        layout = BorderLayout(0, JBUI.scale(3))
                        add(WorkbenchStyles.label(entry.key, -2, true).apply {
                            foreground = WorkbenchStyles.accent; isFocusable = false
                        }, BorderLayout.NORTH)
                        add(QualityText(entry.label, preferredWidth = 156).apply {
                            foreground = WorkbenchStyles.text
                            putClientProperty("ohmate.button-label", true)
                        }, BorderLayout.CENTER)
                        border = JBUI.Borders.empty(7, 10); accessibleContext.accessibleName = "${entry.key} ${entry.label}"
                        toolTipText = WorkbenchText.text("填入命令：${entry.command}", "Insert command: ${entry.command}")
                    })
                }
            })
            add(Box.createVerticalStrut(JBUI.scale(12)))
            add(object : JPanel(WrapLayout().apply { alignment = FlowLayout.CENTER; hgap = 6; vgap = 4 }) {
                override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            }.apply {
                isOpaque = false; alignmentX = .5f
                add(WorkbenchStyles.button(WorkbenchText.text("使用指引", "Guide"), "ohmate.home-guide") { (cards.layout as CardLayout).show(cards, "guide") }
                    .apply { putClientProperty("ohmate.ghost", true) })
            })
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
