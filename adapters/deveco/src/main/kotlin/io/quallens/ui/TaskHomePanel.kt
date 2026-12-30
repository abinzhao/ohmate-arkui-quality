package io.quallens.ui

import com.google.gson.JsonObject
import com.intellij.ui.components.JBScrollPane
import io.quallens.service.QualityTask
import java.awt.*
import javax.swing.*

private class HomeProjectLabel : JLabel() {
    init {
        name = "quallens.home-project"
        putClientProperty("html.disable", true)
    }

    fun showName(value: String) {
        toolTipText = value
        getAccessibleContext().accessibleName = value
        fitName()
    }

    override fun updateUI() {
        super.updateUI()
        font = WorkbenchStyles.font(11f, true)
        foreground = WorkbenchStyles.text
        fitName()
    }

    override fun setBounds(x: Int, y: Int, width: Int, height: Int) {
        super.setBounds(x, y, width, height)
        fitName()
    }

    private fun fitName() {
        val full = toolTipText ?: return
        val metrics = getFontMetrics(font)
        val span = width - insets.left - insets.right
        val shown = if (width <= 0 || metrics.stringWidth(full) <= span) full else {
            val stem = full.substringBeforeLast('.', full).ifEmpty { full }
            val suffix = ("…" + full.removePrefix(stem)).takeIf { metrics.stringWidth(it) <= span } ?: "…"
            var fit = 0
            while (fit < stem.length) {
                val next = stem.offsetByCodePoints(fit, 1)
                if (metrics.stringWidth(stem.take(next) + suffix) > span) break
                fit = next
            }
            val boundary = (1..minOf(fit, stem.lastIndex)).lastOrNull { i ->
                stem[i] in "-_ /" || stem[i].isUpperCase() && stem[i - 1].isLowerCase()
            }
            stem.take(boundary ?: fit) + suffix
        }
        if (text != shown) text = shown
    }
}

/**
 * 首页：工程上下文、七个主任务、最近报告与宿主提示。
 * 页面不预先要求模型或 Kit，也不重复绘制宿主工具窗标题栏。
 */
class TaskHomePanel @JvmOverloads constructor(private val choose: (String) -> Unit,
                    private val openTask: (QualityTask) -> Unit = {},
                    private val reconnect: () -> Unit = {},
                    private val openHistory: () -> Unit = {},
                    private val diagnostics: () -> Unit = {},
                    private val installCli: () -> Unit = {},
                    private val dismissCli: () -> Unit = {},
                    private val switchManagedCli: () -> Unit = {},
                    private val recheckCli: () -> Unit = {}) : JPanel(BorderLayout()) {
    private val project = HomeProjectLabel()
    private val projectMeta = WorkbenchKit.label("", 9.5f, false, WorkbenchStyles.tertiary)
    private val readiness = JLabel("").apply {
        font = WorkbenchStyles.font(9.5f); foreground = WorkbenchStyles.success; name = "quallens.home-ready"
    }
    /** Core 未启动时就近提供恢复入口，不再要求先进“更多”菜单。 */
    private val reconnectButton = WorkbenchKit.smallGhost(WorkbenchKit.text("重新连接", "Reconnect"),
        "refresh", "quallens.home-reconnect", reconnect).apply { isVisible = false }
    /** 缺少 Node/CLI 时重连无法自愈，直接提供诊断入口。 */
    private val diagnosticsButton = WorkbenchKit.smallGhost(WorkbenchKit.text("配置诊断环境", "Set up environment"),
        "settings", "quallens.home-diagnostics", diagnostics).apply { isVisible = false }
    private val recent = WorkbenchKit.vertical().apply { name = "quallens.home-recent" }
    private val connectionLoading = WorkbenchLoading().apply { name = "quallens.home-loading" }
    private val firstRun = WorkbenchKit.note("info", WorkbenchKit.text(
        "首次使用：先确认 Core 就绪；缺少 Node 时点“配置诊断环境”。本地检查与知识无需模型，对话需先选择模型。",
        "First run: confirm Core is ready; use Set up environment when Node is missing. Local checks and knowledge need no model; chat needs one."),
        null, "quallens.home-first-run").apply { isVisible = false }
    private val cliNoticeTitle = QualityText("", 11f, true).apply { foreground = WorkbenchStyles.text }
    private val cliNoticeText = QualityText("", 9.5f).apply { foreground = WorkbenchStyles.tertiary }
    private val cliInstall = WorkbenchKit.primary(WorkbenchKit.text("安装稳定版", "Install stable version"),
        "download", "quallens.home-cli-install", installCli)
    private val cliRecheck = WorkbenchKit.primary(WorkbenchKit.text("重新检测", "Check again"),
        "refresh", "quallens.home-cli-recheck", recheckCli)
    private val cliDiagnostics = WorkbenchKit.smallGhost(WorkbenchKit.text("手动指定路径", "Specify path"),
        "settings", "quallens.home-cli-diagnostics", diagnostics)
    private val cliSwitch = WorkbenchKit.smallGhost(WorkbenchKit.text("改用受管稳定版", "Use managed stable version"),
        "download", "quallens.home-cli-managed", switchManagedCli).apply { isVisible = false }
    private val cliDismiss = WorkbenchKit.smallGhost(WorkbenchKit.text("稍后", "Later"),
        null, "quallens.home-cli-dismiss", dismissCli)
    /** Compact two-row notice: text never competes with the action row for width. */
    private val cliNotice = object : JPanel(BorderLayout(0, WorkbenchMetrics.px(6))) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, WorkbenchMetrics.px(112))
        override fun getMinimumSize() = Dimension(0, WorkbenchMetrics.px(72))
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            copy.color = WorkbenchStyles.tint(WorkbenchStyles.warning)
            copy.fillRoundRect(0, 0, width, height, WorkbenchMetrics.px(12), WorkbenchMetrics.px(12))
            copy.dispose()
            super.paintComponent(g)
        }
    }.apply {
        name = "quallens.home-cli-notice"; isOpaque = false
        border = WorkbenchMetrics.inset(8, 10)
        add(WorkbenchKit.vertical(cliNoticeTitle, cliNoticeText), BorderLayout.CENTER)
        add(WorkbenchStyles.actions(cliRecheck, cliInstall, cliSwitch, cliDiagnostics, cliDismiss), BorderLayout.SOUTH)
        isVisible = false
    }
    /** 与 plugin.xml 注册的 control alt shift E 保持一致，避免 macOS 提示一个不存在的组合键。 */
    private val checkShortcut = "Ctrl+Alt+Shift+E"
    /** 首次使用引导：三步清单；产生第一份报告后自动隐藏，不长期占据首页。 */
    private fun stepRow(index: Int, zh: String, en: String) = object : JPanel(BorderLayout(WorkbenchMetrics.px(6), 0)) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply {
        isOpaque = false
        add(JLabel(index.toString()).apply {
            font = WorkbenchStyles.font(9.5f, true); foreground = WorkbenchStyles.accent
        }, BorderLayout.WEST)
        add(QualityText(WorkbenchKit.text(zh, en), 9.5f).apply { foreground = WorkbenchStyles.muted },
            BorderLayout.CENTER)
    }
    private val onboarding = object : JPanel(BorderLayout(0, WorkbenchMetrics.px(5))) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply {
        isOpaque = false; name = "quallens.home-onboarding"
        add(WorkbenchKit.section(WorkbenchKit.text("入门三步", "First three steps")), BorderLayout.NORTH)
        add(WorkbenchKit.vertical(
            stepRow(1, "确认环境：Node 22+、DevEco CLI 与 SDK", "Check the environment: Node 22+, DevEco CLI and SDK"),
            stepRow(2, "检查当前工程，或在编辑器按 $checkShortcut 检查当前文件",
                "Check the project, or press $checkShortcut in the editor to check the current file"),
            stepRow(3, "打开结果，按建议逐条处理并复跑", "Open the result, fix findings one by one and re-run")
        ), BorderLayout.CENTER)
        add(object : JPanel(WrapLayout().apply { hgap = WorkbenchMetrics.px(6); vgap = WorkbenchMetrics.px(4) }) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        }.apply {
            isOpaque = false; name = "quallens.home-onboarding-actions"
            add(WorkbenchKit.smallGhost(WorkbenchKit.text("配置诊断环境", "Set up environment"), "settings",
                "quallens.home-onboarding-setup", diagnostics))
            add(WorkbenchKit.smallGhost(WorkbenchKit.text("开始检查", "Start a check"), "target",
                "quallens.home-onboarding-check") { choose("check") })
        }, BorderLayout.SOUTH)
    }
    private val recentAll = WorkbenchKit.link(WorkbenchKit.text("查看全部", "View all"), "quallens.home-recent-all", openHistory)
    private val recentTitle = JLabel(WorkbenchKit.text("最近报告", "Recent reports")).apply {
        name = "quallens.home-recent-title"
        font = WorkbenchStyles.font(9.5f, true); foreground = WorkbenchStyles.tertiary
    }
    private val recentSection = object : JPanel(BorderLayout(WorkbenchMetrics.px(8), 0)) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply {
        isOpaque = false; name = "quallens.home-recent-header"
        add(recentTitle, BorderLayout.WEST)
        add(recentAll, BorderLayout.EAST)
    }
    private val column = WorkbenchKit.vertical()

    init {
        name = "quallens.home"; isOpaque = false; background = WorkbenchStyles.canvas
        val tasks = WorkbenchContentGrid(WorkbenchTokens.homeTaskMinWidth, { 4 }).apply {
            name = "quallens.home-tasks"
            add(TaskEntryRow("scan", WorkbenchTokens.blue,
                WorkbenchKit.text("检查代码", "Check code"),
                WorkbenchKit.text("找出可能出问题的地方，并给出修改建议", "Find likely problems and suggest fixes"),
                "quallens.home-check") { choose("check") })
            add(TaskEntryRow("bug", WorkbenchTokens.red,
                WorkbenchKit.text("分析故障", "Analyze a fault"),
                WorkbenchKit.text("导入崩溃日志或问题包，定位可能原因", "Import a crash log or issue archive to find likely causes"),
                "quallens.home-fault") { choose("fault") })
            add(TaskEntryRow("book", WorkbenchTokens.violet,
                WorkbenchKit.text("组件/方法文档", "Component/method docs"),
                WorkbenchKit.text("查组件和方法的参数、事件、示例与完整站点", "Look up component and method contracts, examples and the full site"),
                "quallens.home-docs") { choose("docs") })
            add(TaskEntryRow("search", WorkbenchTokens.violet,
                WorkbenchKit.text("设计审阅", "Design review"),
                WorkbenchKit.text("分析当前工程的 UI、主题、配色与无障碍问题", "Analyze UI, theme, palette and accessibility issues in this project"),
                "quallens.home-design-review") { choose("design-preview") })
            add(TaskEntryRow("spark", WorkbenchTokens.teal,
                WorkbenchKit.text("UI 设计", "UI design"),
                WorkbenchKit.text("在对话中描述需求，生成可预览的鸿蒙风格页面", "Describe a page in chat and generate a previewable HarmonyOS-style UI"),
                "quallens.home-ui-design") { choose("design") })
            add(TaskEntryRow("play", WorkbenchTokens.teal,
                WorkbenchKit.text("运行与调试", "Run and debug"),
                WorkbenchKit.text("连接设备，查看应用当前状态", "Connect a device and inspect the running app"),
                "quallens.home-runtime") { choose("runtime") })
            add(TaskEntryRow("target", WorkbenchTokens.amber,
                WorkbenchKit.text("上架审核", "AppGallery review"),
                WorkbenchKit.text("预检高频驳回风险，整理材料与人工复核清单", "Precheck rejection risks and prepare review evidence"),
                "quallens.home-appgallery") { choose("appgallery") })
            add(TaskEntryRow("target", WorkbenchTokens.amber,
                WorkbenchKit.text("发布前体检", "Release preflight"),
                WorkbenchKit.text("代码、设计、上架与故障证据一页汇总", "Summarize code, design, store review and fault evidence"),
                "quallens.home-preflight") { choose("preflight") })
        }
        val status = JPanel(WrapLayout().apply { hgap = WorkbenchMetrics.px(6); vgap = 0 }).apply {
            isOpaque = false
            add(readiness); add(reconnectButton); add(diagnosticsButton)
        }
        val context = object : JPanel(BorderLayout(WorkbenchMetrics.px(8), 0)) {
            private fun placeStatus(span: Int) {
                val slot = layout as BorderLayout
                val inline = span - status.preferredSize.width - slot.hgap >= WorkbenchMetrics.px(96)
                val position = if (inline) BorderLayout.EAST else BorderLayout.SOUTH
                if (slot.getConstraints(status) != position) {
                    slot.removeLayoutComponent(status)
                    slot.addLayoutComponent(status, position)
                }
            }
            override fun getPreferredSize(): Dimension {
                placeStatus(WorkbenchStyles.viewportSpan(this) ?: width)
                return super.getPreferredSize()
            }
            override fun doLayout() {
                placeStatus(width)
                super.doLayout()
            }
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        }.apply {
            isOpaque = false; name = "quallens.home-context-row"
            add(WorkbenchKit.vertical(project, projectMeta), BorderLayout.CENTER)
            add(status, BorderLayout.EAST)
        }
        val hosting = WorkbenchKit.note("info",
            WorkbenchKit.text("关闭面板不会中断正在进行的检查，回来后可以继续看结果。",
                "Closing the panel does not cancel a running check; come back to see the result."),
            null, "quallens.home-host-hint")
        column.apply {
            add(context)
            add(WorkbenchKit.gap(8))
            add(WorkbenchStyles.actions(
                WorkbenchKit.primary(WorkbenchKit.text("检查当前文件", "Check current file"), "scan",
                    "quallens.home-check-current") { choose("check-current") },
                WorkbenchKit.smallGhost(WorkbenchKit.text("导入问题包", "Import issue archive"), "bug",
                    "quallens.home-import-issue") { choose("import-issue") }
            ))
            add(connectionLoading)
            add(WorkbenchKit.gap(12))
            add(recentSection)
            add(WorkbenchKit.gap(5))
            add(recent)
            add(WorkbenchKit.gap(12))
            add(WorkbenchKit.lead(WorkbenchKit.text("从哪里开始？", "Where do you want to start?")))
            add(WorkbenchKit.gap(3))
            add(WorkbenchKit.description(WorkbenchKit.text(
                "本地任务无需模型；直接输入问题需先选择模型。",
                "Local tasks need no model; select a model to chat directly.")))
            add(WorkbenchKit.gap(13))
            add(tasks)
            add(WorkbenchKit.gap(16))
            add(firstRun)
            add(cliNotice)
            add(onboarding)
            add(hosting)
        }
        val body = object : WorkbenchScrollPanel() {
            override fun getScrollableTracksViewportHeight() = preferredSize.height < (parent?.height ?: 0)
        }.apply {
            isOpaque = false; layout = BorderLayout(); border = WorkbenchMetrics.inset(12, 12, 16, 12)
            add(column, BorderLayout.NORTH)
        }
        add(JBScrollPane(body).apply {
            name = "quallens.home-scroll"; border = WorkbenchMetrics.inset(); isOpaque = false
            viewport.background = WorkbenchStyles.canvas
            horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
        }, BorderLayout.CENTER)
        updateRecent(emptyList(), false)
    }

    fun update(projectName: String, module: String, sdk: String, bridgeState: String, tasks: List<QualityTask>) =
        update(projectName, module, sdk, bridgeState, tasks, "")
    fun update(projectName: String, module: String, sdk: String, bridgeState: String, tasks: List<QualityTask>,
               detail: String, cliStatus: JsonObject? = null, archiveReady: Boolean = true) {
        val fullName = projectName.trim().ifBlank { WorkbenchKit.text("当前工程", "Current project") }
        project.showName(fullName)
        val modulePath = module.trim().replace('\\', '/')
        val detailPath = if (modulePath.substringAfterLast('/') == fullName)
            modulePath.substringBeforeLast('/', "") else modulePath
        projectMeta.text = listOf(detailPath, sdk).filter { it.isNotBlank() }.joinToString(" · ")
        projectMeta.isVisible = projectMeta.text.isNotBlank()
        val ready = bridgeState == "ready"
        val connecting = bridgeState == "starting"
        val reason = detail.trim()
        readiness.text = when {
            ready -> WorkbenchKit.text("本地检查就绪", "Local checks ready")
            connecting -> WorkbenchKit.text("Core 连接中…", "Connecting to Core…")
            bridgeState in setOf("unavailable", "failed") ->
                if (reason.contains("Node", true) || reason.contains("node", false))
                    WorkbenchKit.text("Core 不可用：需要 Node 22+", "Core unavailable: Node 22+ required")
                else WorkbenchKit.text("Core 不可用", "Core unavailable")
            else -> WorkbenchKit.text("Core 未启动", "Core stopped")
        }
        readiness.toolTipText = if (!ready && reason.isNotBlank()) reason else null
        readiness.foreground = when {
            ready -> WorkbenchStyles.success
            connecting -> WorkbenchStyles.accent
            else -> WorkbenchStyles.warning
        }
        if (connecting) connectionLoading.start() else connectionLoading.stop()
        firstRun.isVisible = !ready
        reconnectButton.isVisible = !ready && !connecting
        diagnosticsButton.isVisible = !ready && !connecting
        updateCli(cliStatus)
        updateRecent(tasks, archiveReady)
    }

    private fun updateCli(status: JsonObject?) {
        val cliReady = status?.get("cliReady")?.takeIf { it.isJsonPrimitive }?.asBoolean ?: false
        val updateAvailable = status?.get("updateAvailable")?.takeIf { it.isJsonPrimitive }?.asBoolean ?: false
        val cli = status?.get("cli")?.takeIf { it.isJsonObject }?.asJsonObject
        val latest = status?.get("latest")?.takeIf { it.isJsonObject }?.asJsonObject
        val reason = status?.get("reason")?.takeIf { it.isJsonPrimitive }?.asString
            ?: status?.get("latestError")?.takeIf { it.isJsonPrimitive }?.asString
        when {
            status == null -> cliNotice.isVisible = false
            cliReady && !updateAvailable -> cliNotice.isVisible = false
            !cliReady && status.get("cliDetectionFailed")?.asBoolean == true -> {
                cliNoticeTitle.text = WorkbenchKit.text("DevEco CLI 检测未完成", "DevEco CLI check was inconclusive")
                cliNoticeText.text = WorkbenchKit.text(
                    "未能确认现有 CLI 是否可用。请重新检测，或手动指定已安装的路径。",
                    "The existing CLI could not be verified. Check again or choose its installed path.")
                cliRecheck.isVisible = true; cliInstall.isVisible = false; cliSwitch.isVisible = false
                cliNotice.isVisible = true
            }
            !cliReady -> {
                cliNoticeTitle.text = WorkbenchKit.text("未检测到 DevEco CLI", "DevEco CLI not found")
                cliNoticeText.text = WorkbenchKit.text(
                    "已安装但未发现？先重新检测或选择路径；未安装可安装推荐稳定版。",
                    "Already installed? Check again or choose its path; otherwise install the recommended stable version.")
                cliInstall.text = WorkbenchKit.text("安装稳定版", "Install stable version")
                cliRecheck.isVisible = true; cliInstall.isVisible = true; cliSwitch.isVisible = false
                cliNotice.isVisible = true
            }
            updateAvailable -> {
                val explicit = cli?.get("source")?.asString == "explicit"
                cliNoticeTitle.text = WorkbenchKit.text("DevEco CLI 有推荐更新", "Recommended DevEco CLI update")
                cliNoticeText.text = WorkbenchKit.text(
                    "当前 ${cli?.get("version")?.asString ?: "未知"}，推荐 ${latest?.get("version")?.asString ?: "未知"}。" +
                        if (explicit) "受管稳定版安装后需切换才会生效。" else "",
                    "Current ${cli?.get("version")?.asString ?: "unknown"}, recommended ${latest?.get("version")?.asString ?: "unknown"}." +
                        if (explicit) " The managed version takes effect only after switching." else "")
                cliInstall.text = WorkbenchKit.text("升级到推荐版", "Update to recommended version")
                cliRecheck.isVisible = false
                cliInstall.isVisible = !explicit; cliSwitch.isVisible = explicit
                cliNotice.isVisible = true
            }
            else -> cliNotice.isVisible = false
        }
        if (cliNotice.isVisible && !reason.isNullOrBlank()) cliNoticeText.text += "\n$reason"
        cliNotice.revalidate(); cliNotice.repaint()
    }

    fun updateRecent(tasks: List<QualityTask>, archiveReady: Boolean = true) {
        recent.removeAll()
        val reports = io.quallens.service.TaskHistory.recentReports(tasks)
        recentAll.isVisible = reports.isNotEmpty()
        onboarding.isVisible = archiveReady && reports.isEmpty()
        if (reports.isEmpty()) {
            recent.add(WorkbenchKit.note("info", if (archiveReady) WorkbenchKit.text(
                "运行一次检查或分析后，报告会自动保存在这里。",
                "Run a check or analysis; the report is kept here automatically.")
            else WorkbenchKit.text("正在载入本机报告…", "Loading local reports…"), null, "quallens.home-recent-empty"))
        } else {
            reports.forEach { recent.add(reportRow(it)) }
        }
        recent.revalidate(); recent.repaint(); revalidate(); repaint()
    }

    private fun reportRow(task: QualityTask) = object : JButton() {
        private val title = QualityText(QualityPresentation.reportTitle(task) + if (task.archived)
            WorkbenchKit.text(" · 历史 · 只读", " · History · Read-only") else "", 11f, true).apply {
            foreground = WorkbenchStyles.text
            // 卡片文字不可聚焦；去掉绘制时的光标留宽，使实际换行与测高使用同一宽度。
            putClientProperty("caretWidth", 0)
        }
        private val summary = QualityText(QualityPresentation.reportSummary(task), 9.5f).apply {
            foreground = WorkbenchStyles.tertiary
            putClientProperty("caretWidth", 0)
        }
        private val tile = WorkbenchKit.iconTile(
            when (task.type) {
                "scan", "governance" -> "scan"
                "crash" -> "bug"
                "docs" -> "book"
                "design-review" -> "search"
                "assets" -> "preview"
                "agent" -> "spark"
                else -> "activity"
            }, QualityPresentation.color(task.status), WorkbenchStyles.card, 28, 14)
        private val trailing = JPanel(BorderLayout(WorkbenchMetrics.px(5), 0)).apply {
            isOpaque = false
            add(JLabel(WorkbenchKit.formatRecentTime(task.result?.get("finishedAt")?.asString)).apply {
                font = WorkbenchStyles.font(9f); foreground = WorkbenchStyles.tertiary
            }, BorderLayout.CENTER)
            add(JLabel(WorkbenchIcons.get("chevron-right", 12, WorkbenchStyles.tertiary)), BorderLayout.EAST)
        }
        private fun textGap() = WorkbenchMetrics.px(2)
        private fun textHeight(span: Int) = title.preferredHeightAt(span) + textGap() + summary.preferredHeightAt(span)
        private val copy = object : JPanel(null) {
            override fun doLayout() {
                val titleHeight = title.preferredHeightAt(width)
                val summaryHeight = summary.preferredHeightAt(width)
                val top = ((height - titleHeight - textGap() - summaryHeight) / 2).coerceAtLeast(0)
                title.setBounds(0, top, width, titleHeight)
                summary.setBounds(0, top + titleHeight + textGap(), width, summaryHeight)
            }
        }.apply { isOpaque = false; add(title); add(summary) }
        init {
            name = "quallens.home-report-${task.result?.get("runId")?.asString ?: task.hashCode()}"
            layout = BorderLayout(WorkbenchMetrics.px(10), 0)
            isContentAreaFilled = false; isBorderPainted = false; isFocusPainted = false
            isOpaque = false; isRolloverEnabled = true
            border = WorkbenchMetrics.inset(9, 9)
            cursor = Cursor.getPredefinedCursor(Cursor.HAND_CURSOR)
            add(tile, BorderLayout.WEST)
            add(copy, BorderLayout.CENTER)
            add(trailing, BorderLayout.EAST)
            addActionListener { openTask(task) }
            getAccessibleContext().accessibleName = "${QualityPresentation.reportTitle(task)} ${QualityPresentation.reportSummary(task)}" +
                if (task.archived) WorkbenchKit.text(" · 历史 · 只读", " · History · Read-only") else ""
            toolTipText = QualityPresentation.reportSummary(task)
            WorkbenchKit.clickThrough(this)
        }
        override fun getPreferredSize(): Dimension {
            // 按内容给两段文字留高；按钮的默认高度不包含子组件。
            val span = WorkbenchStyles.viewportSpan(parent) ?: parent?.width?.takeIf { it > 0 }
                ?: width.takeIf { it > 0 } ?: WorkbenchMetrics.px(320)
            val iconSize = tile.preferredSize
            val dateSize = trailing.preferredSize
            val gap = (layout as BorderLayout).hgap
            val textSpan = (span - insets.left - insets.right - iconSize.width - dateSize.width - 2 * gap).coerceAtLeast(1)
            return Dimension(span, maxOf(textHeight(textSpan), iconSize.height, dateSize.height) + insets.top + insets.bottom)
        }
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            if (model.isRollover) {
                copy.color = WorkbenchStyles.surface
                copy.fillRoundRect(0, 0, width, height, WorkbenchMetrics.px(14), WorkbenchMetrics.px(14))
                copy.color = WorkbenchStyles.line
                copy.drawRoundRect(0, 0, width - 1, height - 1, WorkbenchMetrics.px(14), WorkbenchMetrics.px(14))
            }
            copy.dispose(); super.paintComponent(g)
        }
    }
}
