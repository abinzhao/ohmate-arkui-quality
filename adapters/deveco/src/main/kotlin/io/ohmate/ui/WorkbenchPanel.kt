package io.ohmate.ui

import com.intellij.ui.components.JBList
import com.intellij.ui.components.JBScrollPane
import com.intellij.util.ui.JBUI
import io.ohmate.service.QualityTask
import java.awt.*
import java.awt.event.*
import javax.swing.*

class WorkbenchPanel(private val controller: WorkbenchController) : JPanel(BorderLayout()) {
    val composer = ComposerPanel(controller::submit, controller::findFiles, controller::referenceFile,
        controller::clearReference, controller::selectModel)
    val result = TaskResultPanel(controller::navigateFinding, controller::retryTask, controller::exportReport,
        controller::applyPlan, controller::crashSource)
    val preferences = PreferencesPanel(controller::saveSettings, controller::backFromSettings, controller::discoverTools, controller::settingsTool)
    val documents = DocumentPanel(controller::backFromDocuments, controller::generateDocuments, controller::previewDocument, controller::previewComponent)
    val history = JBList(DefaultListModel<QualityTask>()).apply {
        name = "ohmate.history"; selectionMode = ListSelectionModel.SINGLE_SELECTION
        accessibleContext.accessibleName = WorkbenchText.text("任务历史", "Task history"); background = WorkbenchStyles.history
        selectionBackground = WorkbenchStyles.selection; foreground = WorkbenchStyles.muted
    }
    val bridge = WorkbenchStyles.label(WorkbenchText.localize("Core 未启动"), -3).apply { name = "ohmate.bridge"; foreground = WorkbenchStyles.tertiary }
    private val cards = JPanel(CardLayout()).apply { isOpaque = false }
    private val pages = JPanel(CardLayout()).apply { isOpaque = false }
    private val chat = JPanel(BorderLayout()).apply { background = WorkbenchStyles.canvas }
    private val main = JPanel(BorderLayout()).apply { background = WorkbenchStyles.canvas }
    private val historyPanel = JPanel(BorderLayout()).apply { name = "ohmate.history-panel"; background = WorkbenchStyles.history }
    private var historyOpen = true
    private var narrowHistory = false
    private val mask = object : JPanel() {
        init { isOpaque = false }
        override fun paintComponent(g: Graphics) { g.color = Color(0, 0, 0, 75); g.fillRect(0, 0, width, height) }
    }
    private val layers = object : JLayeredPane() {
        override fun doLayout() {
            val wide = width > JBUI.scale(800) && page in setOf("home", "result", "history")
            val historyWidth = if (wide && historyOpen) JBUI.scale(180) else 0
            main.setBounds(historyWidth, 0, (width - historyWidth).coerceAtLeast(0), height)
            historyPanel.isVisible = wide && historyOpen || narrowHistory
            historyPanel.setBounds(0, 0, if (wide) historyWidth else minOf(JBUI.scale(260), width), height)
            mask.setBounds(0, 0, width, height); mask.isVisible = !wide && narrowHistory
            setLayer(historyPanel, if (wide) DEFAULT_LAYER else PALETTE_LAYER)
        }
    }
    var page = "home"
        private set
    init {
        name = "ohmate.workbench"; background = WorkbenchStyles.canvas; minimumSize = JBUI.size(260, 360)
        cards.add(TaskHomePanel(composer::choose), "home"); cards.add(result, "result")
        chat.add(cards, BorderLayout.CENTER)
        chat.add(JPanel(BorderLayout(0, 5)).apply {
            isOpaque = false; border = JBUI.Borders.empty(8, 12, 10, 12)
            add(composer, BorderLayout.CENTER); add(bridge, BorderLayout.SOUTH)
        }, BorderLayout.SOUTH)
        pages.add(chat, "chat"); pages.add(preferences, "settings"); pages.add(documents, "documents")
        main.add(pages, BorderLayout.CENTER)
        historyPanel.border = JBUI.Borders.customLine(WorkbenchStyles.line, 0, 0, 0, 1)
        historyPanel.add(object : JPanel(BorderLayout()) {
            override fun getPreferredSize() = JBUI.size(0, 44)
        }.apply {
            isOpaque = false; border = JBUI.Borders.empty(0, 12)
            add(WorkbenchStyles.label(WorkbenchText.text("会话", "Sessions"), -2, true), BorderLayout.CENTER)
            add(WorkbenchStyles.centered(WorkbenchStyles.icon(WorkbenchIcons.get("add", 14), WorkbenchText.text("新会话", "New session"), "ohmate.history-new", controller::newTask)), BorderLayout.EAST)
        }, BorderLayout.NORTH)
        historyPanel.add(JBScrollPane(history).apply {
            border = JBUI.Borders.empty(6); viewport.background = WorkbenchStyles.history
            horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
        }, BorderLayout.CENTER)
        historyPanel.add(WorkbenchStyles.centered(WorkbenchStyles.back("ohmate.history-back", {
            historyOpen = false; narrowHistory = false; controller.back(); refreshLayout()
        })), BorderLayout.SOUTH)
        val historyTitle = WorkbenchStyles.label("", -2)
        val historyStatus = WorkbenchStyles.label("", -3)
        val row = JPanel(BorderLayout(0, 3)).apply { border = JBUI.Borders.empty(10, 8); add(historyTitle, BorderLayout.NORTH); add(historyStatus, BorderLayout.CENTER) }
        history.cellRenderer = ListCellRenderer { _, task, _, selected, _ ->
            row.background = if (selected) WorkbenchStyles.selection else WorkbenchStyles.history
            historyTitle.text = WorkbenchText.localize(task.label); historyTitle.foreground = WorkbenchStyles.text
            historyStatus.text = WorkbenchText.localize(WorkbenchUiState().apply { select(task) }.statusText); historyStatus.foreground = WorkbenchStyles.muted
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
        mask.addMouseListener(object : MouseAdapter() { override fun mouseClicked(e: MouseEvent) { controller.back() } })
        layers.add(main); layers.setLayer(main, JLayeredPane.DEFAULT_LAYER)
        layers.add(mask); layers.setLayer(mask, 50)
        layers.add(historyPanel); layers.setLayer(historyPanel, JLayeredPane.PALETTE_LAYER)
        add(layers, BorderLayout.CENTER)
    }
    private fun refreshLayout() { layers.revalidate(); revalidate(); repaint() }
    fun toggleHistory() {
        if (layers.width > JBUI.scale(800)) historyOpen = !historyOpen else narrowHistory = !narrowHistory
        refreshLayout()
    }
    fun toggleDocuments() = controller.showDocuments()
    fun showPage(next: String) {
        composer.dispose()
        page = next; narrowHistory = next == "history" && layers.width <= JBUI.scale(800)
        if (next == "history") historyOpen = true
        else {
            (pages.layout as CardLayout).show(pages, if (next in setOf("settings", "documents")) next else "chat")
            if (next in setOf("home", "result")) (cards.layout as CardLayout).show(cards, next)
        }
        refreshLayout()
    }
    fun updateTitle(task: QualityTask?) {
        if (history.selectedValue !== task) history.setSelectedValue(task, false)
    }
    fun historyTasks(tasks: List<QualityTask>) {
        val model = history.model as DefaultListModel<QualityTask>
        if ((0 until model.size).map { model[it] } == tasks) { history.repaint(); return }
        val selected = history.selectedValue
        model.clear(); model.addAll(tasks); history.setSelectedValue(selected, false)
    }
}
