package io.ohmate.ui

import com.intellij.ui.components.JBList
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextField
import com.intellij.ui.DocumentAdapter
import com.intellij.util.ui.JBUI
import io.ohmate.service.QualityTask
import java.awt.*
import java.awt.event.*
import javax.swing.*
import javax.swing.event.DocumentEvent

/**
 * 页面名称与返回入口由宿主工具窗标题栏承载；这里只维护一条导航栈，
 * 二级页和页内详情共用同一个返回动作（标题栏返回与 Esc）。
 */
class WorkbenchPanel(private val controller: WorkbenchController) : JPanel(BorderLayout()) {
    companion object {
        val SUB_PAGES = setOf("settings", "documents", "knowledge", "extensions", "runtime-tools", "evolution")
    }
    private val backgroundText = WorkbenchStyles.label("", -2)
    private val backgroundTask = WorkbenchStyles.quiet(WorkbenchStyles.button(WorkbenchText.text("返回当前任务", "Return to task"),
        "ohmate.background-task", controller::showCurrentTask))
    private val backgroundBanner = object : JPanel(BorderLayout(JBUI.scale(8), 0)) {
        override fun paintComponent(g: Graphics) { g.color = WorkbenchStyles.selection; g.fillRect(0, 0, width, height) }
    }.apply {
        isOpaque = false; isVisible = false; border = JBUI.Borders.empty(4, 16, 4, 8)
        add(backgroundText, BorderLayout.CENTER); add(backgroundTask, BorderLayout.EAST)
    }
    private val historyEmpty = WorkbenchStyles.note(WorkbenchText.text("还没有任务。选择任务后发送，结果将保存在此处。", "No tasks yet. Run a task to keep its results here."))
    private var allTasks = emptyList<QualityTask>()
    private val historyQuery = JBTextField().apply {
        name = "ohmate.history-search"
        emptyText.text = WorkbenchText.text("搜索任务", "Search tasks")
        accessibleContext.accessibleName = emptyText.text
    }
    private val archiveWarning = WorkbenchStyles.note("").apply { isVisible = false; foreground = WorkbenchStyles.warning }
    val composer: ComposerPanel = ComposerPanel(controller::submit, controller::findFiles, controller::referenceFile,
        controller::clearReference, controller::selectModel, controller::skills, controller::cancelTask,
        controller::projectMenu, controller::supportMenu)
    val result = TaskResultPanel(controller::navigateFinding, controller::retryTask, controller::exportReport,
        controller::applyPlan, controller::crashSource, controller::decide, controller::referenceEvidence,
        controller::associateCrashSource, controller::reportEligible)
    val preferences = PreferencesPanel(controller::saveSettings, controller::discoverTools, controller::settingsTool,
        controller::runtimeQuery, controller::chooseSkill, controller::importExtension, controller.projectPath, controller::probeModel)
    val documents = DocumentPanel(controller::generateDocuments, controller::previewDocument, controller::previewComponent,
        { updateTitle(controller.state.selectedTask) }, controller::exportDocuments)
    val knowledge = KnowledgePanel(controller::runtimeQuery)
    val extensions = ExtensionsPanel(controller::runtimeQuery, controller::importExtension)
    val runtimeTools = RuntimeToolsPanel(controller::runtimeQuery, controller.projectPath)
    val evolution = EvolutionPanel(controller::runtimeQuery)
    val history = JBList(DefaultListModel<QualityTask>()).apply {
        name = "ohmate.history"; selectionMode = ListSelectionModel.SINGLE_SELECTION
        accessibleContext.accessibleName = WorkbenchText.text("任务历史", "Task history"); background = WorkbenchStyles.history
        selectionBackground = WorkbenchStyles.canvas; foreground = WorkbenchStyles.muted
    }
    val bridge = WorkbenchStyles.label(WorkbenchText.localize("Core 未启动"), -4).apply { name = "ohmate.bridge"; foreground = WorkbenchStyles.tertiary }
    private val projectName = WorkbenchStyles.label("", -3).apply { foreground = WorkbenchStyles.muted }
    private val projectProduct = WorkbenchStyles.label("", -4).apply { foreground = WorkbenchStyles.tertiary }
    private val cards = VisibleCardPanel().apply { isOpaque = false }
    private val pages = VisibleCardPanel().apply { isOpaque = false }
    private val chat = JPanel(BorderLayout()).apply { background = WorkbenchStyles.canvas }
    private val main = JPanel(BorderLayout()).apply { background = WorkbenchStyles.canvas }
    private val historyPanel = JPanel(BorderLayout()).apply { name = "ohmate.history-panel"; background = WorkbenchStyles.history }
    private var historyOpen = true
    private var narrowHistory = false
    private var drawerFocus: Component? = null
    private val stack = ArrayList<String>()
    private var published: List<Any?>? = null
    /** 由工具窗工厂接入：标题写入宿主内容标题，并刷新标题栏动作可见性。 */
    var navigationListener: ((String) -> Unit)? = null
        set(value) { field = value; published = null; publish() }
    var title = "OHMate"
        private set
    private val mask = object : JPanel() {
        init { isOpaque = false }
        override fun paintComponent(g: Graphics) { g.color = Color(0, 0, 0, 75); g.fillRect(0, 0, width, height) }
    }
    private val wide: Boolean get() = layers.width > JBUI.scale(WorkbenchTokens.historyBreakpoint) && page in setOf("home", "result")
    private val layers: JLayeredPane = object : JLayeredPane() {
        override fun doLayout() {
            val historyWidth = if (wide && historyOpen) JBUI.scale(WorkbenchTokens.historyWidth) else 0
            main.setBounds(historyWidth, 0, (width - historyWidth).coerceAtLeast(0), height)
            historyPanel.isVisible = wide && historyOpen || narrowHistory
            historyPanel.setBounds(0, 0, if (wide) historyWidth else minOf(JBUI.scale(260), (width * .88).toInt()), height)
            mask.setBounds(0, 0, width, height); mask.isVisible = !wide && narrowHistory
            setLayer(historyPanel, if (wide) DEFAULT_LAYER else PALETTE_LAYER)
        }
    }
    var page = "home"
        private set
    init {
        name = "ohmate.workbench"; background = WorkbenchStyles.canvas; minimumSize = JBUI.size(WorkbenchTokens.minimumWidth, 360)
        cards.add(TaskHomePanel(controller::homeTask), "home"); cards.add(result, "result")
        chat.add(cards, BorderLayout.CENTER)
        // 图三标注：深度诊断/质量治理固定到输入区上方，跨任务与结果页始终可见。
        val quickBar = object : JPanel(WrapLayout().apply { hgap = JBUI.scale(8); vgap = 0 }) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        }.apply {
            isOpaque = false; name = "ohmate.quick-bar"
            listOf(
                Triple("deep", WorkbenchText.text("深度诊断", "Deep diagnostics"), "ohmate.quick-deep"),
                Triple("governance", WorkbenchText.text("质量治理", "Quality governance"), "ohmate.quick-governance")
            ).forEach { (command, label, id) ->
                add(WorkbenchStyles.button(label, id) { controller.homeTask(command) }.apply {
                    icon = WorkbenchIcons.get(if (command == "deep") "bug" else "scan", 13, WorkbenchStyles.accent)
                    iconTextGap = JBUI.scale(5)
                    putClientProperty("ohmate.ghost", true)
                    foreground = WorkbenchStyles.muted
                    font = WorkbenchStyles.font(11f)
                    border = JBUI.Borders.empty(4, 8)
                    toolTipText = label
                })
            }
        }
        chat.add(JPanel(BorderLayout(0, JBUI.scale(6))).apply {
            isOpaque = false; border = JBUI.Borders.empty(6, 16, 10, 16)
            add(quickBar, BorderLayout.NORTH)
            add(composer, BorderLayout.CENTER)
        }, BorderLayout.SOUTH)
        pages.add(chat, "chat"); pages.add(preferences, "settings"); pages.add(documents, "documents")
        pages.add(knowledge, "knowledge"); pages.add(extensions, "extensions")
        pages.add(runtimeTools, "runtime-tools")
        pages.add(evolution, "evolution")
        main.add(backgroundBanner, BorderLayout.NORTH)
        main.add(pages, BorderLayout.CENTER)
        historyPanel.border = JBUI.Borders.compound(JBUI.Borders.customLine(WorkbenchStyles.line, 0, 0, 0, 1), JBUI.Borders.empty(14, 10, 10, 10))
        historyPanel.add(JPanel().apply {
            isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
            add(object : JPanel(BorderLayout()) {
                override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            }.apply {
                isOpaque = false; alignmentX = 0f
                add(WorkbenchStyles.label(WorkbenchText.text("最近的会话", "Recent sessions"), -1, true), BorderLayout.CENTER)
                add(WorkbenchStyles.icon(WorkbenchIcons.get("panel", 15, WorkbenchStyles.muted), WorkbenchText.text("收起历史", "Hide history"),
                    "ohmate.history-close") { hideHistory() }, BorderLayout.EAST)
            })
            add(Box.createVerticalStrut(JBUI.scale(14)))
            add(object : JPanel(BorderLayout()) {
                override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            }.apply {
                isOpaque = false; alignmentX = 0f
                add(WorkbenchStyles.button(WorkbenchText.text("新会话", "New session"), "ohmate.history-new", controller::newTask).apply {
                    icon = WorkbenchIcons.get("add", 14, WorkbenchStyles.accent); iconTextGap = JBUI.scale(8)
                    horizontalAlignment = SwingConstants.LEFT; foreground = WorkbenchStyles.accent
                    putClientProperty("ohmate.outline", true); border = JBUI.Borders.empty(7, 8)
                }, BorderLayout.CENTER)
            })
            add(Box.createVerticalStrut(JBUI.scale(18)))
            add(WorkbenchStyles.searchField(historyQuery).apply { alignmentX = 0f })
            add(Box.createVerticalStrut(JBUI.scale(8)))
            add(archiveWarning.apply { alignmentX = 0f })
            add(WorkbenchStyles.label(WorkbenchText.text("当前工程", "This project"), -3).apply { foreground = WorkbenchStyles.tertiary; alignmentX = 0f })
            add(Box.createVerticalStrut(JBUI.scale(6)))
            add(historyEmpty.apply { alignmentX = 0f })
        }, BorderLayout.NORTH)
        historyQuery.document.addDocumentListener(object : DocumentAdapter() {
            override fun textChanged(event: DocumentEvent) { filterHistory() }
        })
        historyPanel.add(JBScrollPane(history).apply {
            border = JBUI.Borders.empty(); viewport.background = WorkbenchStyles.history
            horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
        }, BorderLayout.CENTER)
        historyPanel.add(JPanel(BorderLayout(JBUI.scale(8), 0)).apply {
            isOpaque = false
            border = JBUI.Borders.compound(JBUI.Borders.customLine(WorkbenchStyles.line, 1, 0, 0, 0), JBUI.Borders.empty(12, 2, 0, 2))
            add(JLabel(WorkbenchIcons.get("folder", 14, WorkbenchStyles.muted)), BorderLayout.WEST)
            add(JPanel(BorderLayout()).apply {
                isOpaque = false; add(projectName, BorderLayout.NORTH); add(projectProduct, BorderLayout.SOUTH)
            }, BorderLayout.CENTER)
        }, BorderLayout.SOUTH)
        val historyTitle = WorkbenchStyles.label("", -1)
        val historyStatus = WorkbenchStyles.label("", -3)
        val row = object : JPanel(BorderLayout(0, 3)) {
            var selected = false
            override fun paintComponent(g: Graphics) {
                if (!selected) return
                val copy = g.create() as Graphics2D
                copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                copy.color = WorkbenchStyles.canvas; copy.fillRoundRect(0, 2, width, height - 4, JBUI.scale(8), JBUI.scale(8)); copy.dispose()
            }
        }.apply { isOpaque = false; border = JBUI.Borders.empty(9, 8); add(historyTitle, BorderLayout.NORTH); add(historyStatus, BorderLayout.CENTER) }
        history.cellRenderer = ListCellRenderer { _, task, _, selected, _ ->
            row.selected = selected
            historyTitle.text = WorkbenchText.localize(task.label); historyTitle.foreground = WorkbenchStyles.text
            historyStatus.text = WorkbenchText.localize(WorkbenchUiState().apply { select(task) }.statusText); historyStatus.foreground = WorkbenchStyles.tertiary
            row
        }
        history.addMouseListener(object : MouseAdapter() {
            override fun mouseClicked(e: MouseEvent) {
                val i = history.locationToIndex(e.point)
                if (i >= 0 && history.getCellBounds(i, i).contains(e.point)) controller.selectTask(history.model.getElementAt(i))
            }
        })
        history.inputMap.put(KeyStroke.getKeyStroke(KeyEvent.VK_ENTER, 0), "ohmate.history-open")
        history.actionMap.put("ohmate.history-open", object : AbstractAction() {
            override fun actionPerformed(e: ActionEvent) { history.selectedValue?.let(controller::selectTask) }
        })
        mask.addMouseListener(object : MouseAdapter() { override fun mouseClicked(e: MouseEvent) { closeHistory() } })
        layers.add(main); layers.setLayer(main, JLayeredPane.DEFAULT_LAYER)
        layers.add(mask); layers.setLayer(mask, 50)
        layers.add(historyPanel); layers.setLayer(historyPanel, JLayeredPane.PALETTE_LAYER)
        add(layers, BorderLayout.CENTER)
        layers.addComponentListener(object : ComponentAdapter() { override fun componentResized(e: ComponentEvent) { publish() } })
        getInputMap(WHEN_ANCESTOR_OF_FOCUSED_COMPONENT).put(KeyStroke.getKeyStroke(KeyEvent.VK_ESCAPE, 0), "ohmate.back")
        actionMap.put("ohmate.back", object : AbstractAction() {
            override fun actionPerformed(e: ActionEvent) { back() }
        })
    }
    private fun refreshLayout() { layers.revalidate(); revalidate(); repaint(); publish() }
    fun historyVisible() = narrowHistory || wide && historyOpen
    private fun hideHistory() {
        if (narrowHistory) closeHistory() else { historyOpen = false; refreshLayout() }
    }
    fun toggleHistory() {
        if (wide) historyOpen = !historyOpen
        else if (narrowHistory) { closeHistory(); return }
        else {
            drawerFocus = KeyboardFocusManager.getCurrentKeyboardFocusManager().focusOwner
            narrowHistory = true; SwingUtilities.invokeLater { history.requestFocusInWindow() }
        }
        refreshLayout()
    }
    fun closeHistory(): Boolean {
        if (!narrowHistory) return false
        narrowHistory = false; refreshLayout()
        (drawerFocus?.takeIf { it.isShowing } ?: composer.command).requestFocusInWindow()
        drawerFocus = null; return true
    }
    fun showPage(next: String) {
        if (next == "history") { toggleHistory(); return }
        if (next in SUB_PAGES) {
            // Reopening a page already on the stack returns to it instead of growing a loop.
            val index = stack.indexOf(next)
            if (index >= 0) while (stack.size > index) stack.removeAt(stack.size - 1)
            else if (page != next) stack.add(page)
        } else stack.clear()
        navigate(next)
    }
    private fun navigate(next: String) {
        if (page != next) controller.pageChanging(page)
        composer.dispose()
        closeHistory(); page = next
        (pages.layout as CardLayout).show(pages, if (next in SUB_PAGES) next else "chat")
        if (next in setOf("home", "result")) (cards.layout as CardLayout).show(cards, next)
        updateTitle(controller.state.selectedTask)
        refreshLayout()
    }
    /** 唯一返回动作：先关闭抽屉，再退出页内详情，最后按导航栈回到来源页。 */
    fun canGoBack() = narrowHistory || page == "documents" && documents.detailOpen || page in SUB_PAGES && stack.isNotEmpty()
    fun back(): Boolean {
        if (closeHistory()) return true
        if (page == "documents" && documents.closeDetail()) { publish(); return true }
        val previous = stack.lastOrNull()?.takeIf { page in SUB_PAGES } ?: return false
        if (!controller.leavePage(page)) return true
        stack.removeAt(stack.size - 1)
        navigate(previous)
        return true
    }
    fun updateTitle(task: QualityTask?) {
        title = when (page) {
            "settings" -> WorkbenchText.text("设置", "Settings")
            "documents" -> documents.detailName ?: WorkbenchText.text("组件文档", "Component docs")
            "knowledge" -> WorkbenchText.text("本地知识", "Local knowledge")
            "extensions" -> WorkbenchText.text("扩展与 MCP", "Extensions & MCP")
            "runtime-tools" -> WorkbenchText.text("分析与工具", "Analysis & tools")
            "evolution" -> WorkbenchText.text("改进候选", "Improvement candidates")
            "result" -> task?.label?.let(WorkbenchText::localize) ?: "OHMate"
            else -> "OHMate"
        }
        if (history.selectedValue !== task) history.setSelectedValue(task, false)
        publish()
    }
    /** 标题与标题栏动作状态变化时才通知宿主，避免进度刷新反复触发全局动作更新。 */
    private fun publish() {
        val state = listOf(title, page, canGoBack(), historyVisible(), documents.detailName)
        if (state == published) return
        published = state; navigationListener?.invoke(title)
    }
    fun projectInfo(name: String, product: String) {
        projectName.text = name; projectProduct.text = product.ifBlank { WorkbenchText.text("产品未选择", "No product") }
    }
    fun historyTasks(tasks: List<QualityTask>) {
        allTasks = tasks.toList()
        val active = tasks.firstOrNull { !it.automatic && it.status in setOf("queued", "running") }
        backgroundBanner.isVisible = active != null && active !== controller.state.selectedTask
        backgroundText.text = WorkbenchText.text("后台任务正在执行", "A task is running in the background")
        backgroundTask.toolTipText = active?.label
        filterHistory()
    }
    fun historyWarning(message: String) { archiveWarning.text = message; archiveWarning.isVisible = message.isNotEmpty() }
    private fun filterHistory() {
        val query = historyQuery.text.trim()
        val tasks = if (query.isEmpty()) allTasks else allTasks.filter {
            "${WorkbenchText.localize(it.label)} ${WorkbenchText.localize(it.status)} ${it.message}".contains(query, true)
        }
        historyEmpty.isVisible = tasks.isEmpty()
        historyEmpty.text = if (query.isEmpty()) WorkbenchText.text("还没有任务。选择任务后发送，结果将保存在此处。", "No tasks yet. Run a task to keep its results here.")
            else WorkbenchText.text("未找到相关任务。", "No matching tasks.")
        val model = history.model as DefaultListModel<QualityTask>
        if ((0 until model.size).map { model[it] } == tasks) { history.repaint(); return }
        val selected = history.selectedValue
        model.clear(); model.addAll(tasks); history.setSelectedValue(selected, false)
    }
}
