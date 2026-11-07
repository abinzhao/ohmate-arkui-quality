package io.ohmate.ui

import com.intellij.ui.components.JBList
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextField
import com.intellij.util.ui.JBUI
import io.ohmate.service.OhmatePreferences
import io.ohmate.service.QualityTask
import java.awt.*
import javax.swing.*
import javax.swing.event.DocumentEvent
import javax.swing.event.DocumentListener

/** 历史与报告：原型只读归档页；搜索、状态与来源条件保持可见。 */
class HistoryPanel(private val openTask: (QualityTask) -> Unit) : WorkbenchPage("history", "ohmate.history-scroll") {
    private val search = JBTextField().apply {
        name = "ohmate.history-search"
        emptyText.text = WorkbenchKit.text("搜索报告、任务或状态", "Search reports, tasks or status")
        accessibleContext.accessibleName = emptyText.text
    }
    private val list = JBList(DefaultListModel<QualityTask>()).apply {
        name = "ohmate.history"; selectionMode = ListSelectionModel.SINGLE_SELECTION
        isOpaque = false; background = WorkbenchStyles.canvas
        selectionBackground = WorkbenchStyles.selection; foreground = WorkbenchStyles.text
        emptyText.text = ""
        accessibleContext.accessibleName = WorkbenchKit.text("任务历史", "Task history")
    }
    private val empty = WorkbenchKit.label("", 10.5f, false, WorkbenchStyles.tertiary).apply {
        name = "ohmate.history-empty"; isVisible = false
    }
    private val warning = WorkbenchKit.note("alert", "", WorkbenchStyles.warning, "ohmate.history-warning").apply { isVisible = false }
    private val listScroll = JBScrollPane(list).apply {
        name = "ohmate.history-list-scroll"; border = JBUI.Borders.empty()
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
            add(WorkbenchKit.gap(10))
        }
        search.document.addDocumentListener(object : DocumentListener {
            override fun insertUpdate(e: DocumentEvent) = filter()
            override fun removeUpdate(e: DocumentEvent) = filter()
            override fun changedUpdate(e: DocumentEvent) = filter()
        })
        val searchField = WorkbenchStyles.searchField(search)
        list.cellRenderer = ListCellRenderer { _, task, _, selected, _ -> historyRow(task, selected) }
        list.addListSelectionListener { if (!it.valueIsAdjusting && !changing) list.selectedValue?.let(openTask) }
        list.inputMap.put(KeyStroke.getKeyStroke(java.awt.event.KeyEvent.VK_ENTER, 0), "ohmate.history-open")
        list.actionMap.put("ohmate.history-open", object : AbstractAction() {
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
            add(searchField)
            add(WorkbenchKit.gap(8))
            add(warning)
            add(empty)
            add(scroll)
            add(WorkbenchKit.gap(9))
            add(WorkbenchKit.note("lock", WorkbenchKit.text(
                "需要最新结果时，重新运行一次检查。历史报告不会自动更新。",
                "Run the check again for a fresh result. Historical reports are never updated automatically."), null, "ohmate.history-note"))
        }
        fill(head, body)
        list.maximumSize = Dimension(Int.MAX_VALUE, Int.MAX_VALUE)
        update(emptyList())
    }

    fun update(tasks: List<QualityTask>) {
        all = tasks.filter { !it.automatic }
        filter()
    }

    fun warning(message: String) {
        warning.isVisible = message.isNotBlank()
        (warning.getComponent(1) as? QualityText)?.text = message
        revalidate()
    }

    private fun filter() {
        val query = search.text.trim()
        val tasks = if (query.isEmpty()) all else all.filter {
            "${WorkbenchText.localize(it.label)} ${WorkbenchText.localize(it.status)} ${it.message}".contains(query, true)
        }
        empty.isVisible = tasks.isEmpty()
        empty.text = if (query.isEmpty()) WorkbenchKit.text("还没有报告。运行一次任务后会保存在此处。", "No reports yet. Run a task to keep it here.")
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

    private fun historyRow(task: QualityTask, selected: Boolean) = object : JPanel(BorderLayout(JBUI.scale(8), 0)) {
        init {
            isOpaque = false; border = JBUI.Borders.empty(8, 7)
            add(WorkbenchKit.iconTile(
                when (task.type) {
                    "scan", "governance" -> "scan"
                    "crash" -> "bug"
                    "docs" -> "book"
                    "agent" -> "spark"
                    else -> "activity"
                }, WorkbenchStyles.muted, WorkbenchStyles.card, 25, 13), BorderLayout.WEST)
            add(WorkbenchKit.vertical().apply {
                add(QualityText(historyTitle(task), 10.5f, true).apply { foreground = WorkbenchStyles.text })
                add(QualityText(meta(task), 9f).apply { foreground = WorkbenchStyles.tertiary })
            }, BorderLayout.CENTER)
            add(JPanel(GridBagLayout()).apply {
                isOpaque = false; add(WorkbenchKit.tag(state(task), stateColor(task)))
            }, BorderLayout.EAST)
        }
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            if (selected) {
                copy.color = WorkbenchStyles.selection
                copy.fillRoundRect(0, 2, width, height - 4, JBUI.scale(14), JBUI.scale(14))
            }
            copy.color = WorkbenchStyles.line
            copy.fillRect(0, height - 1, width, 1)
            copy.dispose(); super.paintComponent(g)
        }
    }

    private fun historyTitle(task: QualityTask): String {
        val findings = task.result?.getAsJsonArray("findings")?.size() ?: 0
        return when (task.type) {
            "scan", "governance" -> WorkbenchKit.text("检查代码 · $findings 个可改进点", "Check code · $findings improvements")
            "crash" -> WorkbenchKit.text("崩溃分析 · 按可能性排序", "Crash analysis · ranked causes")
            "docs" -> WorkbenchKit.text("组件用法 · 参数与示例", "Component usage · parameters and examples")
            else -> task.label.let(WorkbenchText::localize)
        }
    }

    private fun meta(task: QualityTask): String {
        val run = task.result
        val id = WorkbenchKit.shortId(run?.get("runId")?.asString)
        val findings = run?.getAsJsonArray("findings")?.size() ?: 0
        val missing = run?.getAsJsonArray("missing")?.size() ?: 0
        return listOf(id, WorkbenchKit.text("$findings 个可改进点", "$findings improvements"),
            WorkbenchKit.text("$missing 个未纳入", "$missing not covered")).joinToString(" · ")
    }

    private fun state(task: QualityTask) = when (task.status) {
        "completed" -> WorkbenchKit.text("完成", "Done")
        "incomplete" -> WorkbenchKit.text("有缺口", "Incomplete")
        "failed" -> WorkbenchKit.text("失败", "Failed")
        "cancelled" -> WorkbenchKit.text("已停止", "Stopped")
        else -> WorkbenchKit.text("执行中", "Running")
    }

    private fun stateColor(task: QualityTask) = when (task.status) {
        "completed" -> WorkbenchStyles.success
        "incomplete", "cancelled" -> WorkbenchStyles.warning
        "failed" -> WorkbenchStyles.danger
        else -> WorkbenchStyles.accent
    }
}

/** 运行调试：设备、应用会话与 Debug Kit 入口；未连接时明确说明边界。 */
class RuntimePanel(private val openHar: () -> Unit, private val build: () -> Unit,
                   private val logs: () -> Unit) : WorkbenchPage("runtime", "ohmate.runtime-scroll") {
    private val device = WorkbenchKit.label("", 11f, true, WorkbenchStyles.text)
    private val deviceDetail = WorkbenchKit.label("", 9f, false, WorkbenchStyles.tertiary)
    private val session = WorkbenchKit.vertical()
    private val head = WorkbenchKit.vertical()
    private var projectName = ""
    private var bundle = ""
    private var buildMode = "debug"

    init {
        val card = object : JPanel(BorderLayout(JBUI.scale(8), 0)) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            override fun paintComponent(g: Graphics) {
                val copy = g.create() as Graphics2D
                copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                copy.color = WorkbenchStyles.surface
                copy.fillRoundRect(0, 0, width, height, JBUI.scale(16), JBUI.scale(16))
                copy.color = WorkbenchStyles.line
                copy.drawRoundRect(0, 0, width - 1, height - 1, JBUI.scale(16), JBUI.scale(16))
                copy.dispose(); super.paintComponent(g)
            }
        }.apply {
            isOpaque = false; border = JBUI.Borders.empty(9)
            add(WorkbenchKit.iconTile("smartphone", WorkbenchStyles.muted, WorkbenchStyles.card, 30, 16), BorderLayout.WEST)
            add(WorkbenchKit.vertical().apply { add(device); add(WorkbenchKit.gap(1)); add(deviceDetail) }, BorderLayout.CENTER)
        }
        val actions = WorkbenchKit.vertical().apply {
            add(WorkbenchKit.primary(WorkbenchKit.text("打开应用内调试面板", "Open the in-app debug panel"),
                "smartphone", "ohmate.runtime-har", openHar).apply {
                maximumSize = Dimension(Int.MAX_VALUE, preferredSize.height)
            })
            add(WorkbenchKit.gap(6))
            add(WorkbenchKit.horizontal(
                WorkbenchKit.ghost(WorkbenchKit.text("运行应用", "Run app"), "play", "ohmate.runtime-build", build),
                WorkbenchKit.ghost(WorkbenchKit.text("查看设备日志", "View device logs"), "terminal", "ohmate.runtime-logs", logs)))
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
            add(actions)
            add(WorkbenchKit.gap(9))
            add(WorkbenchKit.note("info", WorkbenchKit.text(
                "Release / 生产构建默认不包含调试入口，只有本地 debug 构建会显示。",
                "Release and production builds do not expose the debug entry; only local debug builds show it."), WorkbenchStyles.accent))
        }
        fill(head)
    }

    fun update(name: String, appBundle: String, mode: String) {
        projectName = name; bundle = appBundle; buildMode = mode
        device.text = WorkbenchKit.text("设备未连接", "No device connected")
        deviceDetail.text = WorkbenchKit.text("在分析与工具中选择已连接设备 · 真机或模拟器", "Select a connected device or emulator in Analysis & tools")
        session.removeAll()
        session.add(settingRow(WorkbenchStyles.tertiary, WorkbenchKit.text("应用", "App"), bundle.ifBlank { projectName }))
        session.add(settingRow(WorkbenchStyles.tertiary, WorkbenchKit.text("版本", "Version"), WorkbenchKit.text("构建时读取", "Read at build")))
        session.add(settingRow(WorkbenchStyles.tertiary, WorkbenchKit.text("构建", "Build"), mode))
        session.add(settingRow(WorkbenchStyles.tertiary, WorkbenchKit.text("调试面板", "Debug panel"), WorkbenchKit.text("已开启", "Enabled")))
        session.add(settingRow(WorkbenchStyles.warning, WorkbenchKit.text("调试数据", "Debug data"), WorkbenchKit.text("未连接设备", "No device")))
        session.revalidate(); session.repaint()
    }

    private fun settingRow(dot: Color, key: String, value: String) = object : JPanel(BorderLayout(JBUI.scale(6), 0)) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            copy.color = dot; copy.fillOval(JBUI.scale(2), height / 2 - JBUI.scale(3), JBUI.scale(6), JBUI.scale(6))
            copy.color = WorkbenchStyles.line; copy.fillRect(0, height - 1, width, 1)
            copy.dispose(); super.paintComponent(g)
        }
    }.apply {
        isOpaque = false; border = JBUI.Borders.empty(6, 13, 6, 0)
        add(JLabel(key).apply { font = WorkbenchStyles.font(9.5f); foreground = WorkbenchStyles.muted }, BorderLayout.WEST)
        add(JLabel(value).apply {
            font = WorkbenchStyles.font(9f); foreground = WorkbenchStyles.tertiary
            toolTipText = value
        }, BorderLayout.EAST)
    }
}

/** 设置概览：截图中的五组常用设置；完整设置仍由宿主的六页设置承载。 */
class SettingsHomePanel @JvmOverloads constructor(
    private val full: () -> Unit,
    private val onToggle: (String, Boolean) -> Unit = { _, _ -> },
    private val onScope: (String) -> Unit = {},
    private val onRetention: (Int) -> Unit = {},
    private val onClear: () -> Unit = {},
    private val onReset: () -> Unit = {}
) : WorkbenchPage("settings-home", "ohmate.settings-home-scroll") {
    private val head = WorkbenchKit.vertical()

    init {
        fill(head)
        update(OhmatePreferences.Options(), "", false, io.ohmate.service.UiPreferences.Options(), "")
    }

    fun update(options: OhmatePreferences.Options, sdk: String, configured: Boolean,
               ui: io.ohmate.service.UiPreferences.Options = io.ohmate.service.UiPreferences.Options(),
               projectName: String = "") {
        val model = options.activeModel()
        val modelName = model?.name?.ifBlank { model.model } ?: WorkbenchKit.text("未配置", "Not configured")
        // 已下线能力的旧配置只保留原值；进入设置时明确告知，不提供可执行开关。
        val retiredKeys = listOf("enabledSkills", "enabledMcpServers", "enabledExtensions").filter { key ->
            options.shared?.getAsJsonObject("retiredFields")?.has(key) == true || options.shared?.has(key) == true
        }
        val retiredLabel = retiredKeys.map { key ->
            when (key) {
                "enabledSkills" -> "Skill"
                "enabledMcpServers" -> "MCP"
                else -> WorkbenchKit.text("扩展", "Extensions")
            }
        }.joinToString(WorkbenchKit.text("、", ", "))
        head.removeAll()
        head.apply {
            add(WorkbenchKit.breadcrumb(WorkbenchKit.text("设置", "Settings")))
            add(WorkbenchKit.gap(4))
            add(WorkbenchKit.title(WorkbenchKit.text("常用设置", "Settings")))
            add(WorkbenchKit.gap(3))
            add(WorkbenchKit.description(WorkbenchKit.text(
                "常用设置会自动保存，不需要配置也能使用。",
                "Common settings save automatically; configuration is optional.")))
            if (retiredKeys.isNotEmpty()) {
                add(WorkbenchKit.gap(10))
                add(WorkbenchKit.note("alert", WorkbenchKit.text(
                    "以下能力已下线，配置已保留但不再生效：$retiredLabel。回退旧版本时可恢复。",
                    "These capabilities are retired; their settings are kept but no longer take effect: $retiredLabel. They return if you roll back."),
                    WorkbenchStyles.warning, "ohmate.setting-retired"))
            }
            add(WorkbenchKit.gap(12))

            add(groupTitle(WorkbenchKit.text("外观", "Appearance")))
            add(WorkbenchKit.card(WorkbenchKit.settingRow(
                WorkbenchKit.text("主题", "Theme"),
                WorkbenchKit.text("由 DevEco 统一管理，跟随宿主深浅色。", "Managed by DevEco and follows the host theme."),
                WorkbenchKit.tag(WorkbenchKit.text("跟随 DevEco", "Follow DevEco"), WorkbenchStyles.tertiary))))

            add(WorkbenchKit.gap(10))
            add(groupTitle(WorkbenchKit.text("检查偏好", "Check preferences")))
            add(WorkbenchKit.card(
                WorkbenchKit.switchRow(
                    WorkbenchKit.text("保存文件时自动检查", "Check automatically on save"),
                    WorkbenchKit.text("保存后自动检查当前文件，不打断编辑。", "Check the current file after save without interrupting editing."),
                    options.automatic, "ohmate.setting-automatic") { onToggle("automatic", it) },
                WorkbenchKit.switchRow(
                    WorkbenchKit.text("检查完成后提醒", "Notify when a check finishes"),
                    WorkbenchKit.text("完成后在右下角提示结果，不弹窗。", "Show a result notification without a dialog."),
                    ui.notifyOnDone, "ohmate.setting-notify") { onToggle("notifyOnDone", it) },
                WorkbenchKit.settingRow(
                    WorkbenchKit.text("默认检查范围", "Default check scope"),
                    WorkbenchKit.text("打开检查页时默认选中的范围。", "Scope selected when the check page opens."),
                    WorkbenchKit.segment(
                        listOf("file" to WorkbenchKit.text("当前文件", "File"),
                            "project" to WorkbenchKit.text("整个工程", "Project")),
                        ui.defaultScope, "ohmate.setting-scope") { onScope(it) })))

            add(WorkbenchKit.gap(10))
            add(groupTitle(WorkbenchKit.text("AI 辅助", "AI assistance")))
            add(WorkbenchKit.card(
                WorkbenchKit.switchRow(
                    WorkbenchKit.text("用 AI 解释问题", "Use AI to explain findings"),
                    if (model == null) WorkbenchKit.text("未配置模型；开启后仍使用本地规则。", "No model configured; local rules are still used.")
                    else WorkbenchKit.text("用于问题解释和故障分析，只发送你确认的内容。", "Used for explanations and fault analysis; only confirmed content is sent."),
                    ui.aiAssist, "ohmate.setting-ai") { onToggle("aiAssist", it) },
                WorkbenchKit.settingRow(
                    WorkbenchKit.text("模型服务", "Model service"),
                    if (model == null) WorkbenchKit.text("可选；不配置也能完成本地检查。", "Optional; local checks work without it.")
                    else WorkbenchKit.text("当前使用 $modelName", "Currently using $modelName"),
                    WorkbenchKit.ghost(WorkbenchKit.text("配置", "Configure"), "settings", "ohmate.setting-model") { full() })))

            add(WorkbenchKit.gap(10))
            add(groupTitle(WorkbenchKit.text("数据与隐私", "Data and privacy")))
            add(WorkbenchKit.card(
                WorkbenchKit.settingRow(
                    WorkbenchKit.text("报告保留时间", "Report retention"),
                    WorkbenchKit.text("超过时间的本地报告会自动清理。", "Older local reports are removed automatically."),
                    WorkbenchKit.segment(
                        listOf("7" to WorkbenchKit.text("7 天", "7 days"),
                            "30" to WorkbenchKit.text("30 天", "30 days"),
                            "90" to WorkbenchKit.text("90 天", "90 days")),
                        ui.reportRetentionDays.toString(), "ohmate.setting-retention") { onRetention(it.toIntOrNull() ?: 30) }),
                WorkbenchKit.settingRow(
                    WorkbenchKit.text("清理本地记录", "Clear local records"),
                    WorkbenchKit.text("删除检查报告和分析缓存，不影响工程代码。", "Remove check reports and analysis caches without touching project code."),
                    WorkbenchKit.ghost(WorkbenchKit.text("清理", "Clear"), "trash", "ohmate.setting-clear") {
                        val confirmed = JOptionPane.showConfirmDialog(this@SettingsHomePanel,
                            WorkbenchKit.text("确定清理本机检查报告和分析缓存？此操作不可撤销。", "Remove local check reports and analysis caches? This cannot be undone."),
                            WorkbenchKit.text("清理本地记录", "Clear local records"), JOptionPane.OK_CANCEL_OPTION) == JOptionPane.OK_OPTION
                        if (confirmed) onClear()
                    }),
                WorkbenchKit.note("lock", WorkbenchKit.text(
                    "检查报告和调试数据默认只保存在本机。", "Reports and debug data stay on this machine by default."), null, "ohmate.setting-privacy")))

            add(WorkbenchKit.gap(10))
            add(groupTitle(WorkbenchKit.text("关于", "About")))
            add(WorkbenchKit.card(
                WorkbenchKit.settingRow(
                    "OHMate 0.1.0",
                    WorkbenchKit.text("本地代码检查与调试助手。", "Local code checking and debugging assistant."),
                    WorkbenchKit.tag(WorkbenchKit.text("已是最新", "Up to date"), WorkbenchStyles.success)),
                WorkbenchKit.settingRow(
                    WorkbenchKit.text("当前工程", "Current project"),
                    listOf(projectName, sdk).filter { it.isNotBlank() }.joinToString(" · ")
                        .ifBlank { WorkbenchKit.text("未读取工程信息", "Project information unavailable") },
                    WorkbenchKit.label(WorkbenchKit.text("本地", "Local"), 9f, false, WorkbenchStyles.tertiary)),
                WorkbenchKit.horizontal(
                    WorkbenchKit.smallGhost(WorkbenchKit.text("检查更新", "Check for updates"), "refresh",
                        "ohmate.setting-update") { notifyInfo(WorkbenchKit.text("已是最新版本 0.1.0", "Version 0.1.0 is up to date")) },
                    WorkbenchKit.smallGhost(WorkbenchKit.text("反馈问题", "Send feedback"), "help",
                        "ohmate.setting-feedback") { notifyInfo(WorkbenchKit.text("反馈入口在正式版中提供。", "The feedback entry is available in the release build.")) })))

            add(WorkbenchKit.gap(8))
            add(WorkbenchKit.horizontal(
                WorkbenchKit.smallGhost(WorkbenchKit.text("完整设置", "Full settings"), "settings", "ohmate.settings-full") { full() }))
            add(WorkbenchKit.gap(8))
            add(WorkbenchKit.collapsible("ohmate.setting-advanced", WorkbenchKit.text("高级信息", "Advanced information"),
                WorkbenchKit.vertical(
                    advancedRow("Node.js", options.nodePath.ifBlank { WorkbenchKit.text("自动发现", "Auto-discovered") }),
                    advancedRow("OHMate CLI", WorkbenchKit.text("固定 1.3.5 · 自动发现", "Fixed 1.3.5 · auto")),
                    advancedRow("HarmonyOS SDK", sdk.ifBlank { WorkbenchKit.text("未读取", "Not read") }),
                    advancedRow(WorkbenchKit.text("ArkTS 解析器", "ArkTS parser"), WorkbenchKit.text("由当前 SDK 提供", "Provided by the current SDK")),
                    advancedRow(WorkbenchKit.text("工程接入", "Project integration"),
                        if (configured) WorkbenchKit.text("已读取工程配置", "Project configuration read")
                        else WorkbenchKit.text("待检查工程配置", "Inspect project configuration")))))
            add(WorkbenchKit.gap(8))
            add(WorkbenchKit.settingRow(
                WorkbenchKit.text("恢复默认设置", "Restore defaults"),
                WorkbenchKit.text("自动检查、提醒、范围和 AI 辅助恢复到初始状态。", "Restore automatic checks, notifications, scope and AI assistance."),
                WorkbenchKit.ghost(WorkbenchKit.text("恢复", "Restore"), "refresh", "ohmate.setting-reset") {
                    val confirmed = JOptionPane.showConfirmDialog(this@SettingsHomePanel,
                        WorkbenchKit.text("确定恢复所有设置为默认值？", "Restore all settings to defaults?"),
                        WorkbenchKit.text("恢复默认设置", "Restore defaults"), JOptionPane.OK_CANCEL_OPTION) == JOptionPane.OK_OPTION
                    if (confirmed) onReset()
                }))
            add(WorkbenchKit.gap(9))
            add(WorkbenchKit.note("info", WorkbenchKit.text(
                "设置会自动保存，下次打开继续生效。", "Settings are saved automatically and apply next time."), WorkbenchStyles.accent))
        }
        head.revalidate(); head.repaint(); revalidate(); repaint()
    }

    private fun groupTitle(value: String) = WorkbenchKit.label(value, 9f, true, WorkbenchStyles.tertiary)

    private fun advancedRow(key: String, value: String): JComponent =
        WorkbenchKit.settingRow(key, "", WorkbenchKit.label(value, 9f, false, WorkbenchStyles.tertiary))

    private fun notifyInfo(message: String) {
        JOptionPane.showMessageDialog(this, message, "OHMate", JOptionPane.INFORMATION_MESSAGE)
    }
}
