package io.ohmate.ui

import com.intellij.ui.components.JBScrollPane
import com.intellij.util.ui.JBUI
import io.ohmate.service.QualityTask
import java.awt.*
import javax.swing.*

/**
 * 原型首页：工程上下文、四个主任务、最近报告与宿主提示。
 * 页面不预先要求模型或 Kit，也不重复绘制宿主工具窗标题栏。
 */
class TaskHomePanel @JvmOverloads constructor(private val choose: (String) -> Unit,
                    private val openTask: (QualityTask) -> Unit = {}) : JPanel(BorderLayout()) {
    private val project = WorkbenchKit.label("", 9.5f, false, WorkbenchStyles.tertiary).apply { name = "ohmate.home-project" }
    private val readiness = WorkbenchKit.label("", 9.5f, false, WorkbenchStyles.success).apply { name = "ohmate.home-ready" }
    private val recent = WorkbenchKit.vertical().apply { name = "ohmate.home-recent" }
    private val recentSection = WorkbenchKit.section(
        WorkbenchKit.text("最近报告", "Recent reports"), WorkbenchKit.text("自动保存在本机", "Stored locally"))
    private val column = WorkbenchKit.vertical()

    init {
        name = "ohmate.home"; isOpaque = false; background = WorkbenchStyles.canvas
        val tasks = WorkbenchKit.vertical().apply {
            add(TaskEntryRow("scan", WorkbenchTokens.blue,
                WorkbenchKit.text("检查代码", "Check code"),
                WorkbenchKit.text("找出可能出问题的地方，并给出修改建议", "Find likely problems and suggest fixes"),
                "ohmate.home-check") { choose("check") })
            add(TaskEntryRow("bug", WorkbenchTokens.red,
                WorkbenchKit.text("分析故障", "Analyze a fault"),
                WorkbenchKit.text("导入崩溃日志或问题包，定位可能原因", "Import a crash log or issue archive to find likely causes"),
                "ohmate.home-fault") { choose("fault") })
            add(TaskEntryRow("book", WorkbenchTokens.violet,
                WorkbenchKit.text("组件用法", "Component usage"),
                WorkbenchKit.text("查组件参数、事件和可运行示例", "Look up parameters, events and runnable examples"),
                "ohmate.home-docs") { choose("docs") })
            add(TaskEntryRow("play", WorkbenchTokens.teal,
                WorkbenchKit.text("运行与调试", "Run and debug"),
                WorkbenchKit.text("连接设备，查看应用当前状态", "Connect a device and inspect the running app"),
                "ohmate.home-runtime") { choose("runtime") })
        }
        val context = object : JPanel(BorderLayout(JBUI.scale(6), 0)) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        }.apply {
            isOpaque = false; name = "ohmate.home-context-row"
            add(object : JPanel(WrapLayout().apply { hgap = JBUI.scale(6); vgap = 0 }) {
                override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            }.apply {
                isOpaque = false
                add(project); add(WorkbenchKit.label("·", 9.5f, false, WorkbenchStyles.tertiary))
                add(WorkbenchKit.label(WorkbenchKit.text("本地可用", "Local"), 9.5f, false, WorkbenchStyles.tertiary))
            }, BorderLayout.WEST)
            add(readiness, BorderLayout.EAST)
        }
        val hosting = WorkbenchKit.note("info",
            WorkbenchKit.text("关闭面板不会中断正在进行的检查，回来后可以继续看结果。",
                "Closing the panel does not cancel a running check; come back to see the result."),
            null, "ohmate.home-host-hint")
        column.apply {
            add(context)
            add(WorkbenchKit.gap(10))
            add(WorkbenchKit.lead(WorkbenchKit.text("从哪里开始？", "Where do you want to start?")))
            add(WorkbenchKit.gap(3))
            add(WorkbenchKit.description(WorkbenchKit.text(
                "选一个任务开始。检查结果可以直接定位到代码行，不需要先配置模型。",
                "Pick a task. Results jump back to the source line without configuring a model first.")))
            add(WorkbenchKit.gap(13))
            add(tasks)
            add(WorkbenchKit.gap(14))
            add(recentSection)
            add(WorkbenchKit.gap(6))
            add(recent)
            add(WorkbenchKit.gap(12))
            add(hosting)
        }
        val body = object : WorkbenchScrollPanel() {
            override fun getScrollableTracksViewportHeight() = preferredSize.height < (parent?.height ?: 0)
        }.apply {
            isOpaque = false; layout = BorderLayout(); border = JBUI.Borders.empty(12, 12, 16, 12)
            add(column, BorderLayout.NORTH)
        }
        add(JBScrollPane(body).apply {
            name = "ohmate.home-scroll"; border = JBUI.Borders.empty(); isOpaque = false
            viewport.background = WorkbenchStyles.canvas
            horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
        }, BorderLayout.CENTER)
        updateRecent(emptyList())
    }

    fun update(projectName: String, module: String, sdk: String, ready: Boolean, tasks: List<QualityTask>) {
        project.text = listOf(projectName, module, sdk).filter { it.isNotBlank() }.joinToString(" · ")
        project.toolTipText = project.text
        readiness.text = if (ready) WorkbenchKit.text("本地检查就绪", "Local checks ready")
            else WorkbenchKit.text("Core 未启动", "Core stopped")
        readiness.foreground = if (ready) WorkbenchStyles.success else WorkbenchStyles.warning
        updateRecent(tasks)
    }

    fun updateRecent(tasks: List<QualityTask>) {
        recent.removeAll()
        val reports = tasks.filter { !it.automatic }.take(2)
        recentSection.isVisible = reports.isNotEmpty()
        if (reports.isEmpty()) {
            recent.add(WorkbenchKit.note("info", WorkbenchKit.text(
                "还没有报告。运行一次检查或分析后，这里会保存结果。",
                "No reports yet. A check or analysis will be kept here."), null, "ohmate.home-recent-empty"))
        } else {
            reports.forEach { recent.add(reportRow(it)) }
        }
        recent.revalidate(); recent.repaint(); revalidate(); repaint()
    }

    private fun reportRow(task: QualityTask) = object : JButton() {
        init {
            name = "ohmate.home-report-${task.result?.get("runId")?.asString ?: task.hashCode()}"
            layout = BorderLayout(JBUI.scale(8), 0)
            isContentAreaFilled = false; isBorderPainted = false; isFocusPainted = false
            isOpaque = false; isRolloverEnabled = true
            border = JBUI.Borders.empty(8)
            add(WorkbenchKit.iconTile(
                when (task.type) {
                    "scan", "governance" -> "scan"
                    "crash" -> "bug"
                    "docs" -> "book"
                    "agent" -> "spark"
                    else -> "activity"
                }, WorkbenchStyles.muted, WorkbenchStyles.card, 25, 13), BorderLayout.WEST)
            add(WorkbenchKit.vertical().apply {
                add(QualityText(reportTitle(task), 11f, true).apply { foreground = WorkbenchStyles.text })
                add(QualityText(reportMeta(task), 9.5f).apply { foreground = WorkbenchStyles.tertiary })
            }, BorderLayout.CENTER)
            add(WorkbenchKit.label(WorkbenchKit.formatClock(task.result?.get("finishedAt")?.asString), 9f, false,
                WorkbenchStyles.tertiary), BorderLayout.EAST)
            addActionListener { openTask(task) }
            getAccessibleContext().accessibleName = "${task.label} ${reportMeta(task)}"
            toolTipText = reportMeta(task)
            addMouseListener(object : java.awt.event.MouseAdapter() {
                override fun mouseEntered(e: java.awt.event.MouseEvent) = repaint()
                override fun mouseExited(e: java.awt.event.MouseEvent) = repaint()
            })
        }
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            if (model.isRollover) {
                copy.color = WorkbenchStyles.surface
                copy.fillRoundRect(0, 0, width, height, JBUI.scale(16), JBUI.scale(16))
            }
            copy.dispose(); super.paintComponent(g)
        }
    }

    private fun reportTitle(task: QualityTask): String {
        val findings = task.result?.getAsJsonArray("findings")?.size() ?: 0
        return when (task.type) {
            "scan", "governance" -> WorkbenchKit.text("检查代码 · $findings 个可改进点", "Check code · $findings improvements")
            "crash" -> WorkbenchKit.text("崩溃分析 · 按可能性排序", "Crash analysis · ranked causes")
            "docs" -> WorkbenchKit.text("组件用法 · 参数与示例", "Component usage · parameters and examples")
            else -> task.label.let(WorkbenchText::localize)
        }
    }

    private fun reportMeta(task: QualityTask): String {
        val run = task.result
        val id = WorkbenchKit.shortId(run?.get("runId")?.asString)
        val findings = run?.getAsJsonArray("findings")?.size() ?: 0
        val missing = run?.getAsJsonArray("missing")?.size() ?: 0
        val state = when (task.status) {
            "completed" -> WorkbenchKit.text("完成", "Completed")
            "incomplete" -> WorkbenchKit.text("有缺口", "Incomplete")
            "failed" -> WorkbenchKit.text("失败", "Failed")
            "cancelled" -> WorkbenchKit.text("已停止", "Stopped")
            else -> WorkbenchKit.text("执行中", "Running")
        }
        return listOf(id, state, WorkbenchKit.text("$findings 个可改进点", "$findings improvements"),
            WorkbenchKit.text("$missing 个未纳入", "$missing not covered")).joinToString(" · ")
    }
}
