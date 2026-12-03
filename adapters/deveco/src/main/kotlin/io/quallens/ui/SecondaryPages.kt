package io.quallens.ui

import com.intellij.ui.components.JBList
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextField
import com.intellij.util.ui.JBUI
import io.quallens.service.QualLensPreferences
import io.quallens.service.QualityTask
import java.awt.*
import javax.swing.*
import javax.swing.event.DocumentEvent
import javax.swing.event.DocumentListener

/** 历史与报告：只读归档页；搜索、状态与来源条件保持可见。 */
class HistoryPanel(private val openTask: (QualityTask) -> Unit, refresh: () -> Unit = {}) : WorkbenchPage("history", "quallens.history-scroll") {
    private val search = JBTextField().apply {
        name = "quallens.history-search"
        emptyText.text = WorkbenchKit.text("搜索报告、任务或状态", "Search reports, tasks or status")
        accessibleContext.accessibleName = emptyText.text
    }
    private val typeValues = listOf("", "scan", "design-review", "appgallery", "preflight", "crash", "governance", "runtime")
    private val typeChoice = JComboBox(arrayOf(
        WorkbenchKit.text("全部类型", "All types"), WorkbenchKit.text("检查", "Check"),
        WorkbenchKit.text("设计审阅", "Design review"), WorkbenchKit.text("上架审核", "AppGallery"),
        WorkbenchKit.text("发布前体检", "Preflight"), WorkbenchKit.text("故障分析", "Crash"),
        WorkbenchKit.text("质量治理", "Governance"), WorkbenchKit.text("工具结果", "Tool result"))).apply {
        name = "quallens.history-type"
        font = WorkbenchStyles.font(12f)
        accessibleContext.accessibleName = WorkbenchKit.text("按任务类型筛选", "Filter by task type")
    }
    private val list = JBList(DefaultListModel<QualityTask>()).apply {
        name = "quallens.history"; selectionMode = ListSelectionModel.SINGLE_SELECTION
        isOpaque = false; background = WorkbenchStyles.canvas
        selectionBackground = WorkbenchStyles.selection; foreground = WorkbenchStyles.text
        emptyText.text = ""
        accessibleContext.accessibleName = WorkbenchKit.text("任务历史", "Task history")
    }
    private val empty = WorkbenchKit.label("", 10.5f, false, WorkbenchStyles.tertiary).apply {
        name = "quallens.history-empty"; isVisible = false
    }
    private val warning = WorkbenchKit.note("alert", "", WorkbenchStyles.warning, "quallens.history-warning").apply { isVisible = false }
    private val trendText = WorkbenchKit.label("", 10f).apply { name = "quallens.trend-body" }
    private val trendCard = WorkbenchKit.vertical().apply {
        name = "quallens.trend-card"
        add(WorkbenchKit.label(WorkbenchKit.text("跨次趋势", "Trend across runs"), 10.5f, true, WorkbenchStyles.text).apply {
            name = "quallens.trend-title"
        })
        add(WorkbenchKit.gap(4))
        add(trendText)
    }
    private val listScroll = JBScrollPane(list).apply {
        name = "quallens.history-list-scroll"; border = WorkbenchMetrics.inset()
        viewport.background = WorkbenchStyles.canvas
        horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
    }
    private var all = emptyList<QualityTask>()
    private var changing = false

    init {
        val head = WorkbenchKit.vertical().apply {
            add(WorkbenchKit.breadcrumb(WorkbenchKit.text("历史报告", "History")))
            add(WorkbenchKit.gap(4))
            add(WorkbenchKit.title(WorkbenchKit.text("历史报告", "History")))
            add(WorkbenchKit.gap(3))
            add(WorkbenchKit.description(WorkbenchKit.text(
                "报告自动保存在本机，可随时回看。旧报告不会自动重新检查。",
                "Reports are stored locally and can be reopened. Old reports are never rechecked automatically.")))
            add(WorkbenchKit.smallGhost(WorkbenchKit.text("刷新本机报告", "Refresh local reports"),
                "refresh", "quallens.history-refresh", refresh))
            add(WorkbenchKit.gap(8))
            add(trendCard)
            add(WorkbenchKit.gap(10))
        }
        search.document.addDocumentListener(object : DocumentListener {
            override fun insertUpdate(e: DocumentEvent) = filter()
            override fun removeUpdate(e: DocumentEvent) = filter()
            override fun changedUpdate(e: DocumentEvent) = filter()
        })
        val searchField = WorkbenchStyles.searchField(search)
        typeChoice.addActionListener { if (!changing) filter() }
        list.cellRenderer = ListCellRenderer { _, task, _, selected, _ -> historyRow(task, selected) }
        list.addListSelectionListener { if (!it.valueIsAdjusting && !changing) list.selectedValue?.let(openTask) }
        list.inputMap.put(KeyStroke.getKeyStroke(java.awt.event.KeyEvent.VK_ENTER, 0), "quallens.history-open")
        list.actionMap.put("quallens.history-open", object : AbstractAction() {
            override fun actionPerformed(e: java.awt.event.ActionEvent) { list.selectedValue?.let(openTask) }
        })
        list.addMouseListener(object : java.awt.event.MouseAdapter() {
            override fun mouseClicked(e: java.awt.event.MouseEvent) {
                val index = list.locationToIndex(e.point)
                if (index >= 0 && list.getCellBounds(index, index).contains(e.point)) openTask(list.model.getElementAt(index))
            }
        })
        val scroll = listScroll
        val body = WorkbenchKit.vertical().apply {
            add(JPanel(BorderLayout(WorkbenchMetrics.px(8), 0)).apply {
                isOpaque = false
                add(searchField, BorderLayout.CENTER)
                add(typeChoice, BorderLayout.EAST)
            })
            add(WorkbenchKit.gap(8))
            add(warning)
            add(empty)
            add(scroll)
            add(WorkbenchKit.gap(9))
            add(WorkbenchKit.note("lock", WorkbenchKit.text(
                "需要最新结果时，重新运行一次检查。历史报告不会自动更新。",
                "Run the check again for a fresh result. Historical reports are never updated automatically."), null, "quallens.history-note"))
        }
        fill(head, body)
        list.maximumSize = Dimension(Int.MAX_VALUE, Int.MAX_VALUE)
        update(emptyList())
    }

    fun update(tasks: List<QualityTask>) {
        all = tasks.filter { !it.automatic }
        filter()
    }

    /** 跨次趋势只读取已归档终态报告；没有可比数据时明确说明，不补造结论。 */
    fun updateTrend(report: com.google.gson.JsonObject?, loading: Boolean = false) {
        trendText.text = when {
            loading -> WorkbenchKit.text("正在读取趋势…", "Loading trend…")
            report == null -> WorkbenchKit.text(
                "还没有可比较的报告。完成两次检查后，这里会显示规则趋势与新增/消失数量。",
                "No comparable reports yet. Run two checks to see rule trends and new or cleared counts.")
            (report.get("runs")?.asInt ?: 0) == 0 -> WorkbenchKit.text(
                "本机还没有归档报告；完成的检查会自动保存到历史。",
                "No archived reports yet; completed checks are saved to history automatically.")
            else -> trendSummary(report)
        }
        revalidate(); repaint()
    }

    fun trendUnavailable(message: String) {
        trendText.text = WorkbenchKit.text("趋势读取失败", "Trend unavailable") + " · " + message
        revalidate(); repaint()
    }

    private fun trendSummary(report: com.google.gson.JsonObject): String {
        val runs = report.get("runs")?.asInt ?: 0
        val latest = report.getAsJsonObject("latest")?.get("status")?.asString ?: "—"
        val fixes = report.getAsJsonObject("fixes")
        val disappeared = fixes?.get("fixed")?.asInt ?: 0
        val open = fixes?.get("open")?.asInt ?: 0
        val recurred = fixes?.get("recurred")?.asInt ?: 0
        val rate = fixes?.get("fixRate")
        val percent = if (rate == null || rate.isJsonNull) "—" else "${Math.round(rate.asDouble * 100)}%"
        val top = report.getAsJsonArray("rules")?.take(3)?.mapNotNull { item ->
            item.takeIf { it.isJsonObject }?.asJsonObject?.let {
                "${it.get("ruleId")?.asString ?: ""}×${it.get("hits")?.asInt ?: 0}"
            }
        }?.joinToString(" · ").orEmpty()
        return WorkbenchKit.text(
            "已归档 $runs 次 · 最近 $latest · 消失 $disappeared · 仍在 $open · 复发 $recurred · 修复率 $percent",
            "Archived $runs · latest $latest · cleared $disappeared · open $open · recurred $recurred · fix rate $percent") +
            (if (top.isNotEmpty()) "\n" + WorkbenchKit.text("高频规则：", "Top rules: ") + top else "")
    }

    fun warning(message: String) {
        warning.isVisible = message.isNotBlank()
        (warning.getComponent(1) as? QualityText)?.text = message
        revalidate()
    }

    private fun filter() {
        val query = search.text.trim()
        val type = typeValues.getOrNull(typeChoice.selectedIndex)?.takeIf { it.isNotEmpty() }
        val tasks = all.filter { task ->
            (type == null || task.type == type) &&
                (query.isEmpty() || "${WorkbenchText.localize(task.label)} ${WorkbenchText.localize(task.status)} ${task.message}".contains(query, true))
        }
        empty.isVisible = tasks.isEmpty()
        empty.text = if (query.isEmpty() && type == null) WorkbenchKit.text("还没有报告。运行一次任务后会保存在此处。", "No reports yet. Run a task to keep it here.")
            else WorkbenchKit.text("没有匹配的报告。", "No matching reports.")
        list.isVisible = tasks.isNotEmpty()
        listScroll.isVisible = tasks.isNotEmpty()
        val model = list.model as DefaultListModel<QualityTask>
        if ((0 until model.size).map { model[it] } == tasks) { list.repaint(); revalidate(); return }
        changing = true
        model.clear(); model.addAll(tasks); list.clearSelection()
        changing = false
        revalidate(); repaint()
    }

    private fun historyRow(task: QualityTask, selected: Boolean) = object : JPanel(BorderLayout(WorkbenchMetrics.px(8), 0)) {
        init {
            isOpaque = false; border = WorkbenchMetrics.inset(8, 7)
            add(WorkbenchKit.iconTile(
                when (task.type) {
                    "scan", "governance" -> "scan"
                    "crash" -> "bug"
                    "docs" -> "book"
                    "agent" -> "spark"
                    else -> "activity"
                }, WorkbenchStyles.muted, WorkbenchStyles.card, 25, 13), BorderLayout.WEST)
            add(WorkbenchKit.vertical().apply {
                add(QualityText(QualityPresentation.taskTitle(task), 10.5f, true).apply { foreground = WorkbenchStyles.text })
                add(QualityText(QualityPresentation.taskMeta(task, includeState = false), 9f).apply { foreground = WorkbenchStyles.tertiary })
            }, BorderLayout.CENTER)
            add(JPanel(GridBagLayout()).apply {
                isOpaque = false; add(WorkbenchKit.tag(QualityPresentation.status(task.status), QualityPresentation.color(task.status)))
            }, BorderLayout.EAST)
        }
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            if (selected) {
                copy.color = WorkbenchStyles.selection
                copy.fillRoundRect(0, 2, width, height - 4, WorkbenchMetrics.px(14), WorkbenchMetrics.px(14))
            }
            copy.color = WorkbenchStyles.line
            copy.fillRect(0, height - 1, width, 1)
            copy.dispose(); super.paintComponent(g)
        }
    }
}

/** 运行调试：设备、应用会话与 Debug Kit 入口；未连接时明确说明边界。 */
class RuntimePanel @JvmOverloads constructor(private val openHar: () -> Unit, private val build: () -> Unit,
                   private val logs: () -> Unit, private val refreshDevices: () -> Unit = {},
                   private val onBuildMode: (String) -> Unit = {},
                   private val onDebugKitRequest: (String) -> Unit = {}) : WorkbenchPage("runtime", "quallens.runtime-scroll") {
    private val device = WorkbenchKit.label("", 11f, true, WorkbenchStyles.text)
    private val deviceDetail = WorkbenchKit.label("", 9f, false, WorkbenchStyles.tertiary)
    private val session = WorkbenchKit.vertical()
    private val head = WorkbenchKit.vertical()
    private var projectName = ""
    private var bundle = ""
    private var buildMode = "debug"
    private val buildModeChoice = JComboBox(arrayOf("debug", "release")).apply {
        name = "quallens.runtime-build-mode"; font = WorkbenchStyles.font(12f)
        accessibleContext.accessibleName = WorkbenchKit.text("构建模式", "Build mode")
    }
    private val debugKitChoice = JComboBox(arrayOf("auto", "on", "off")).apply {
        name = "quallens.runtime-kit-request"; font = WorkbenchStyles.font(12f)
        accessibleContext.accessibleName = WorkbenchKit.text("Debug Kit 构建请求", "Debug Kit build request")
    }
    private var loading = false
    private var devices: List<String> = emptyList()
    private var deviceError = ""
    private var deviceLoading = false

    init {
        val card = object : JPanel(BorderLayout(WorkbenchMetrics.px(8), 0)) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            override fun paintComponent(g: Graphics) {
                val copy = g.create() as Graphics2D
                copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                copy.color = WorkbenchStyles.surface
                copy.fillRoundRect(0, 0, width, height, WorkbenchMetrics.px(16), WorkbenchMetrics.px(16))
                copy.color = WorkbenchStyles.line
                copy.drawRoundRect(0, 0, width - 1, height - 1, WorkbenchMetrics.px(16), WorkbenchMetrics.px(16))
                copy.dispose(); super.paintComponent(g)
            }
        }.apply {
            isOpaque = false; border = WorkbenchMetrics.inset(9)
            add(WorkbenchKit.iconTile("smartphone", WorkbenchStyles.muted, WorkbenchStyles.card, 30, 16), BorderLayout.WEST)
            add(WorkbenchKit.vertical().apply { add(device); add(WorkbenchKit.gap(1)); add(deviceDetail) }, BorderLayout.CENTER)
            add(WorkbenchKit.smallGhost(WorkbenchKit.text("刷新设备", "Refresh"), "refresh",
                "quallens.runtime-refresh", refreshDevices), BorderLayout.EAST)
        }
        val actions = WorkbenchKit.vertical().apply {
            add(WorkbenchKit.primary(WorkbenchKit.text("打开应用内调试面板", "Open the in-app debug panel"),
                "smartphone", "quallens.runtime-har", openHar).apply {
                maximumSize = Dimension(Int.MAX_VALUE, preferredSize.height)
            })
            add(WorkbenchKit.gap(6))
            add(WorkbenchKit.horizontal(
                WorkbenchKit.ghost(WorkbenchKit.text("运行应用", "Run app"), "play", "quallens.runtime-build", build),
                WorkbenchKit.ghost(WorkbenchKit.text("查看设备日志", "View device logs"), "terminal", "quallens.runtime-logs", logs)))
        }
        head.apply {
            add(WorkbenchKit.breadcrumb(WorkbenchKit.text("运行与调试", "Run and debug")))
            add(WorkbenchKit.gap(4))
            add(WorkbenchKit.title(WorkbenchKit.text("设备与应用", "Device and app")))
            add(WorkbenchKit.gap(3))
            add(WorkbenchKit.description(WorkbenchKit.text(
                "选择设备后运行应用，或打开应用内调试面板。",
                "Pick a device to run the app, or open the in-app debug panel.")))
            add(WorkbenchKit.gap(10))
            add(card)
            add(WorkbenchKit.gap(10))
            add(WorkbenchKit.section(WorkbenchKit.text("当前会话", "Current session"), buildMode))
            add(WorkbenchKit.gap(3))
            add(session)
            add(WorkbenchKit.gap(10))
            add(WorkbenchKit.section(WorkbenchKit.text("构建", "Build")))
            add(SettingsCard().apply {
                addRow(SettingsRow(WorkbenchKit.text("构建模式", "Build mode"),
                    WorkbenchKit.text("debug 显示调试入口；release 不显示。", "Debug exposes the debug entry; release does not."),
                    buildModeChoice))
                addRow(SettingsRow(WorkbenchKit.text("Debug Kit 构建请求", "Debug Kit request"),
                    WorkbenchKit.text("auto 跟随工程；release 强制生产排除。", "auto follows the project; release enforces production exclusion."),
                    debugKitChoice))
            })
            add(WorkbenchKit.gap(10))
            add(actions)
            add(WorkbenchKit.gap(9))
            add(WorkbenchKit.note("info", WorkbenchKit.text(
                "Release / 生产构建默认不包含调试入口，只有本地 debug 构建会显示。",
                "Release and production builds do not expose the debug entry; only local debug builds show it."), WorkbenchStyles.accent))
        }
        buildModeChoice.addActionListener { if (!loading) onBuildMode(buildModeChoice.selectedItem.toString()) }
        debugKitChoice.addActionListener { if (!loading) onDebugKitRequest(debugKitChoice.selectedItem.toString()) }
        fill(head)
    }

    fun update(name: String, appBundle: String, mode: String, kitRequest: String = "auto") {
        projectName = name; bundle = appBundle; buildMode = mode
        loading = true
        buildModeChoice.selectedItem = mode
        debugKitChoice.selectedItem = kitRequest
        loading = false
        renderDevice()
        renderSession()
    }
    fun setDevices(list: List<String>, error: String = "", loading: Boolean = false) {
        devices = list; deviceError = error; deviceLoading = loading
        renderDevice(); renderSession(); head.revalidate(); head.repaint()
    }
    private fun renderDevice() {
        device.text = when {
            deviceLoading -> WorkbenchKit.text("正在查询设备…", "Checking devices…")
            devices.isNotEmpty() -> WorkbenchKit.text("${devices.size} 台设备已连接", "${devices.size} device(s) connected")
            deviceError.isNotBlank() -> WorkbenchKit.text("设备查询不可用", "Devices unavailable")
            else -> WorkbenchKit.text("尚未查询设备", "Devices not checked")
        }
        deviceDetail.text = when {
            deviceLoading -> WorkbenchKit.text("读取本机已连接设备与模拟器", "Reading connected devices and emulators")
            deviceError.isNotBlank() -> deviceError
            devices.isNotEmpty() -> devices.take(3).joinToString(" · ") + if (devices.size > 3) " …" else ""
            else -> WorkbenchKit.text("点击刷新设备；支持真机与模拟器", "Refresh to list devices; phones and emulators supported")
        }
        deviceDetail.toolTipText = deviceDetail.text
    }
    private fun renderSession() {
        session.removeAll()
        session.add(settingRow(WorkbenchStyles.tertiary, WorkbenchKit.text("应用", "App"), bundle.ifBlank { projectName }))
        session.add(settingRow(WorkbenchStyles.tertiary, WorkbenchKit.text("设备", "Device"),
            devices.firstOrNull() ?: WorkbenchKit.text("未连接", "Not connected")))
        session.add(settingRow(WorkbenchStyles.tertiary, WorkbenchKit.text("构建", "Build"),
            buildModeChoice.selectedItem?.toString() ?: buildMode))
        session.add(settingRow(WorkbenchStyles.tertiary, WorkbenchKit.text("调试面板", "Debug panel"),
            WorkbenchKit.text("仅在 debug 构建中显示", "Shown in debug builds only")))
        session.add(settingRow(WorkbenchStyles.tertiary, WorkbenchKit.text("调试数据", "Debug data"),
            WorkbenchKit.text("仅保存在设备", "Kept on the device")))
        session.revalidate(); session.repaint()
    }

    private fun settingRow(dot: Color, key: String, value: String) = object : JPanel(BorderLayout(WorkbenchMetrics.px(6), 0)) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            copy.color = dot; copy.fillOval(WorkbenchMetrics.px(2), height / 2 - WorkbenchMetrics.px(3), WorkbenchMetrics.px(6), WorkbenchMetrics.px(6))
            copy.color = WorkbenchStyles.line; copy.fillRect(0, height - 1, width, 1)
            copy.dispose(); super.paintComponent(g)
        }
    }.apply {
        isOpaque = false; border = WorkbenchMetrics.inset(6, 13, 6, 0)
        add(JLabel(key).apply { font = WorkbenchStyles.font(9.5f); foreground = WorkbenchStyles.muted }, BorderLayout.WEST)
        add(JLabel(value).apply {
            font = WorkbenchStyles.font(9f); foreground = WorkbenchStyles.tertiary
            toolTipText = value
        }, BorderLayout.EAST)
    }
}
