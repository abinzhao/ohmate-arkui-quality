package io.ohmate.ui

import com.google.gson.JsonObject
import com.intellij.ui.DocumentAdapter
import com.intellij.ui.components.JBList
import com.intellij.util.ui.JBUI
import java.awt.*
import java.awt.event.MouseAdapter
import java.awt.event.MouseEvent
import javax.swing.*
import javax.swing.event.DocumentEvent

/**
 * 设置-技能：按“全局技能 / 工程技能”分组展示真实 Skill 目录。
 * 选中技能只读取正文并加入当前任务，不改变工具权限。
 */
class SettingsSkillsPanel(private val request: (JsonObject) -> Unit,
                          private val choose: (String, String) -> Unit,
                          private val importSkills: () -> Unit) : JPanel(BorderLayout(0, JBUI.scale(6))) {
    private fun t(zh: String, en: String) = WorkbenchText.text(zh, en)
    val globalEntries = JBList(DefaultListModel<JsonObject>()).apply {
        name = "ohmate.skill-global-entries"
        selectionMode = ListSelectionModel.SINGLE_SELECTION
        getAccessibleContext().setAccessibleName(t("全局技能", "Global skills"))
        background = WorkbenchStyles.card; isOpaque = false
        cellRenderer = skillRenderer()
    }
    val projectEntries = JBList(DefaultListModel<JsonObject>()).apply {
        name = "ohmate.skill-entries"
        selectionMode = ListSelectionModel.SINGLE_SELECTION
        getAccessibleContext().setAccessibleName(t("工程技能", "Project skills"))
        background = WorkbenchStyles.card; isOpaque = false
        cellRenderer = skillRenderer()
    }
    val body = WorkbenchStyles.note("").apply {
        name = "ohmate.skill-body"
        getAccessibleContext().setAccessibleName(t("工作流正文", "Workflow content"))
    }
    private val query = JTextField().apply {
        name = "ohmate.skill-search"; getAccessibleContext().setAccessibleName(t("搜索技能", "Search skills"))
    }
    private val globalHost = JPanel(BorderLayout())
    private val projectHost = JPanel(BorderLayout())
    private val marketHost = JPanel(BorderLayout())
    private val detailCard = SettingsCard().apply { isVisible = false }
    private val message = WorkbenchStyles.note("").apply { name = "ohmate.skills-message" }
    private val marketMessage = WorkbenchStyles.note("").apply { name = "ohmate.skill-market-message" }
    private val marketQuery = JTextField().apply {
        name = "ohmate.skill-market-search"; getAccessibleContext().setAccessibleName(t("搜索技能市场", "Search the skill market"))
    }
    val marketEntries = JBList(DefaultListModel<JsonObject>()).apply {
        name = "ohmate.skill-market-entries"
        selectionMode = ListSelectionModel.SINGLE_SELECTION
        getAccessibleContext().setAccessibleName(t("技能市场", "Skill market"))
        background = WorkbenchStyles.card; isOpaque = false
        cellRenderer = marketRenderer()
    }
    private var marketBusy = false
    private var catalog = emptyList<JsonObject>()
    private var busy = false
    private val read = WorkbenchStyles.button(t("读取正文", "Read content"), "ohmate.skill-read") {
        selection()?.let { request(JsonObject().apply {
            addProperty("operation", "skills.read"); addProperty("key", it.get("key").asString)
        }) }
    }
    private val use = WorkbenchStyles.primary(WorkbenchStyles.button(t("用于当前任务", "Use in current task"), "ohmate.skill-use") {
        selection()?.let { choose(it.get("key").asString, displayName(it)) }
    })
    private val refresh = settingsIconButton("refresh", t("刷新技能目录", "Refresh skills"), "ohmate.skill-refresh") {
        request(JsonObject().apply { addProperty("operation", "skills.list") })
    }
    private val marketSearch = WorkbenchStyles.button(t("搜索市场", "Search market"), "ohmate.skill-market-search-button") { searchMarket() }
    private val marketInstall = WorkbenchStyles.primary(WorkbenchStyles.button(t("预览并安装", "Preview and install"), "ohmate.skill-market-install") {
        marketEntries.selectedValue?.let { item ->
            request(JsonObject().apply {
                addProperty("operation", "market.preview"); addProperty("kind", "skill")
                addProperty("key", item.get("enName").asString)
            })
        }
    })
    private val openMarket = settingsLink(t("在浏览器打开市场", "Open market in browser"), "ohmate.skill-market-open") {
        com.intellij.ide.BrowserUtil.browse("https://matrix.openharmony.cn/#/skillSquare?tag=HMOS")
    }
    init {
        name = "ohmate.settings-skills"; isOpaque = false
        globalHost.isOpaque = false; projectHost.isOpaque = false; marketHost.isOpaque = false
        val top = object : JPanel(BorderLayout(0, JBUI.scale(8))) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        }.apply {
            isOpaque = false; border = JBUI.Borders.empty(2, 0, 12, 0)
            add(WorkbenchStyles.searchField(query), BorderLayout.NORTH)
            add(object : JPanel(WrapLayout().apply { hgap = JBUI.scale(8) }) {
                override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            }.apply { isOpaque = false; add(refresh); add(read); add(use) }, BorderLayout.CENTER)
        }
        val page = JPanel().apply {
            isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
            add(top)
            add(SettingsSection(t("全局技能", "Global skills"),
                t("随插件提供，所有工程可用；用户来源仅在已启用时显示。", "Bundled with the plugin and available to every project; user sources appear only when enabled.")))
            add(settingsFullWidth(SettingsCard().apply { add(globalHost.apply { border = JBUI.Borders.empty(2, 0) }) }))
            add(Box.createVerticalStrut(JBUI.scale(18)))
            add(SettingsSection(t("工程技能", "Project skills"),
                t("请配置工程技能，该技能仅对本工程生效。导入的扩展需在 MCP → 扩展管理中启用。",
                    "Configure project skills; they apply to this project only. Imported extensions must be enabled in MCP → Manage extensions."),
                settingsLink(t("导入技能", "Import skill"), "ohmate.skill-import", importSkills)))
            add(settingsFullWidth(SettingsCard().apply { add(projectHost.apply { border = JBUI.Borders.empty(2, 0) }) }))
            add(Box.createVerticalStrut(JBUI.scale(18)))
            // 市场条目在安装预览与宿主审批后才写入工程扩展库。
            add(SettingsSection(t("技能市场", "Skill market"),
                t("从 HarmonyOS 官方技能市场检索，安装前先预览来源与文件计划。",
                    "Search the official HarmonyOS skill market; review the source and file plan before installing."),
                openMarket))
            add(settingsFullWidth(JPanel(BorderLayout(0, JBUI.scale(8))).apply {
                isOpaque = false
                add(JPanel(BorderLayout(JBUI.scale(8), 0)).apply {
                    isOpaque = false
                    add(WorkbenchStyles.searchField(marketQuery), BorderLayout.CENTER)
                    add(JPanel(WrapLayout().apply { hgap = JBUI.scale(8) }).apply {
                        isOpaque = false; add(marketSearch); add(marketInstall)
                    }, BorderLayout.EAST)
                }, BorderLayout.NORTH)
                add(settingsFullWidth(SettingsCard().apply { add(marketHost.apply { border = JBUI.Borders.empty(2, 0) }) }), BorderLayout.CENTER)
                add(settingsFullWidth(marketMessage), BorderLayout.SOUTH)
            }))
            add(Box.createVerticalStrut(JBUI.scale(18)))
            add(settingsFullWidth(SettingsSection(t("工作流正文", "Workflow content"),
                t("正文仅作为工作流指导，不增加工具权限。", "Content guides the workflow and never grants tool permissions."))))
            add(settingsFullWidth(detailCard))
            add(Box.createVerticalStrut(JBUI.scale(10)))
            add(settingsFullWidth(message))
            components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
        }
        add(page, BorderLayout.CENTER)
        query.document.addDocumentListener(object : DocumentAdapter() {
            override fun textChanged(event: DocumentEvent) { filter() }
        })
        listOf(globalEntries, projectEntries).forEach { list ->
            list.addListSelectionListener {
                if (!it.valueIsAdjusting && list.selectedValue != null) {
                    (if (list === globalEntries) projectEntries else globalEntries).clearSelection()
                    showDetail(list.selectedValue)
                }
                updateButtons()
            }
            list.addMouseListener(object : MouseAdapter() {
                override fun mouseClicked(event: MouseEvent) {
                    if (event.clickCount == 2) use.doClick(0)
                }
            })
        }
        marketEntries.addListSelectionListener { updateMarketButtons() }
        marketEntries.addMouseListener(object : MouseAdapter() {
            override fun mouseClicked(event: MouseEvent) { if (event.clickCount == 2) marketInstall.doClick(0) }
        })
        marketQuery.addActionListener { searchMarket() }
        renderScopes(); updateButtons(); updateMarketButtons()
    }
    private fun skillRenderer(): ListCellRenderer<JsonObject> {
        val title = JLabel().apply { font = WorkbenchStyles.font(12.5f, true); foreground = WorkbenchStyles.text }
        val detail = JLabel().apply { font = WorkbenchStyles.font(11f); foreground = WorkbenchStyles.muted }
        val source = JLabel().apply { font = WorkbenchStyles.font(10.5f); foreground = WorkbenchStyles.tertiary }
        val row = object : JPanel(BorderLayout(JBUI.scale(8), JBUI.scale(2))) {
            var selectedRow = false
            override fun getPreferredSize(): Dimension {
                val list = parent as? JList<*> ?: return super.getPreferredSize()
                val width = (list.width.takeIf { it > 0 } ?: JBUI.scale(320)) - JBUI.scale(20)
                title.text = ellipsize(title.text, title.getFontMetrics(title.font),
                    width - source.preferredSize.width - JBUI.scale(8))
                detail.text = ellipsize(detail.text, detail.getFontMetrics(detail.font), width)
                return Dimension(width, JBUI.scale(52))
            }
            override fun paintComponent(g: Graphics) {
                val copy = g.create() as Graphics2D
                copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                if (selectedRow) {
                    copy.color = WorkbenchStyles.selection
                    copy.fillRoundRect(0, 0, width, height, JBUI.scale(8), JBUI.scale(8))
                }
                copy.dispose(); super.paintComponent(g)
            }
        }.apply {
            isOpaque = false; background = WorkbenchStyles.card
            border = JBUI.Borders.empty(7, 10)
            add(JPanel(BorderLayout(JBUI.scale(8), 0)).apply {
                isOpaque = false
                add(title, BorderLayout.CENTER); add(source, BorderLayout.EAST)
            }, BorderLayout.NORTH)
            add(detail, BorderLayout.CENTER)
        }
        return ListCellRenderer { list, value, _, selected, _ ->
            title.text = displayName(value)
            detail.text = value.get("description")?.asString.orEmpty()
            source.text = scope(value)
            row.selectedRow = selected
            row.setSize(list.width.coerceAtLeast(1), JBUI.scale(52))
            row
        }
    }
    private fun marketRenderer(): ListCellRenderer<JsonObject> {
        val title = JLabel().apply { font = WorkbenchStyles.font(12.5f, true); foreground = WorkbenchStyles.text }
        val detail = JLabel().apply { font = WorkbenchStyles.font(11f); foreground = WorkbenchStyles.muted }
        val version = JLabel().apply { font = WorkbenchStyles.font(10.5f); foreground = WorkbenchStyles.tertiary }
        val row = object : JPanel(BorderLayout(JBUI.scale(8), JBUI.scale(2))) {
            var selectedRow = false
            override fun getPreferredSize(): Dimension {
                val list = parent as? JList<*> ?: return super.getPreferredSize()
                val width = (list.width.takeIf { it > 0 } ?: JBUI.scale(320)) - JBUI.scale(20)
                title.text = ellipsize(title.text, title.getFontMetrics(title.font), width - version.preferredSize.width - JBUI.scale(8))
                detail.text = ellipsize(detail.text, detail.getFontMetrics(detail.font), width)
                return Dimension(width, JBUI.scale(52))
            }
            override fun paintComponent(g: Graphics) {
                val copy = g.create() as Graphics2D
                copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                if (selectedRow) {
                    copy.color = WorkbenchStyles.selection
                    copy.fillRoundRect(0, 0, width, height, JBUI.scale(8), JBUI.scale(8))
                }
                copy.dispose(); super.paintComponent(g)
            }
        }.apply {
            isOpaque = false; background = WorkbenchStyles.card
            border = JBUI.Borders.empty(7, 10)
            add(JPanel(BorderLayout(JBUI.scale(8), 0)).apply {
                isOpaque = false
                add(title, BorderLayout.CENTER); add(version, BorderLayout.EAST)
            }, BorderLayout.NORTH)
            add(detail, BorderLayout.CENTER)
        }
        return ListCellRenderer { list, value, _, selected, _ ->
            title.text = value.get("name")?.asString ?: value.get("enName")?.asString.orEmpty()
            detail.text = value.get("description")?.asString.orEmpty()
            version.text = value.get("version")?.asString.orEmpty()
            row.selectedRow = selected
            row.setSize(list.width.coerceAtLeast(1), JBUI.scale(52))
            row
        }
    }
    private fun ellipsize(value: String, metrics: FontMetrics, width: Int): String {
        if (value.isEmpty() || metrics.stringWidth(value) <= width) return value
        var text = value
        while (text.isNotEmpty() && metrics.stringWidth("$text…") > width) text = text.dropLast(1)
        return "$text…"
    }
    private fun scope(entry: JsonObject) = when (entry.get("scope")?.asString) {
        "builtin" -> t("内置", "Built-in"); "project" -> t("工程", "Project"); else -> t("用户", "User")
    }
    private fun displayName(entry: JsonObject): String = if (entry.get("scope")?.asString != "builtin") entry.get("name").asString
        else when (entry.get("id")?.asString ?: entry.get("name").asString) {
            "build-verification" -> t("构建验证", "Build verification")
            "component-docs" -> t("组件文档", "Component documentation")
            "debug-kit-integration" -> t("接入 Debug Kit", "Debug Kit integration")
            "fault-diagnosis" -> t("故障诊断", "Fault diagnosis")
            "harmony-docs" -> t("查阅鸿蒙文档", "HarmonyOS documentation")
            "quality-scan" -> t("质量检查", "Quality scan")
            "release-check" -> t("发布检查", "Release checks")
            else -> entry.get("name").asString
        }
    private fun selection(): JsonObject? = globalEntries.selectedValue ?: projectEntries.selectedValue
    private fun filter() {
        val selected = selection()?.get("key")?.asString
        val text = query.text.trim()
        val filtered = catalog.filter { entry ->
            text.isEmpty() || "${entry.get("name")} ${entry.get("description")} ${entry.get("source")}".contains(text, true)
        }
        fill(globalEntries, filtered.filter { it.get("scope")?.asString in setOf("builtin", "user") })
        fill(projectEntries, filtered.filter { it.get("scope")?.asString == "project" })
        listOf(globalEntries, projectEntries).forEach { list ->
            val model = list.model as DefaultListModel<JsonObject>
            list.selectedIndex = (0 until model.size()).firstOrNull { model[it].get("key").asString == selected } ?: -1
        }
        renderScopes()
        message.text = t("${filtered.size} 个可用技能", "${filtered.size} available skills")
        updateButtons()
    }
    private fun fill(list: JBList<JsonObject>, entries: List<JsonObject>) {
        val model = list.model as DefaultListModel<JsonObject>
        model.clear(); entries.forEach(model::addElement)
        list.preferredSize = Dimension(0, (entries.size.coerceAtLeast(1) * JBUI.scale(52)) + JBUI.scale(8))
        list.isVisible = entries.isNotEmpty()
    }
    private fun renderScopes() {
        render(globalHost, globalEntries, "ohmate.skill-global-import")
        render(projectHost, projectEntries, "ohmate.skill-project-import")
        renderMarket()
    }
    private fun renderMarket() {
        marketHost.removeAll()
        val empty = (marketEntries.model as DefaultListModel<JsonObject>).size() == 0
        val content: JComponent = if (empty) SettingsEmptyState(
            t("搜索并安装市场技能", "Search and install market skills"),
            settingsLink(t("搜索市场", "Search market"), "ohmate.skill-market-search-empty") { searchMarket() })
        else marketEntries
        marketHost.add(content, BorderLayout.CENTER)
        marketHost.revalidate(); marketHost.repaint()
    }
    private fun searchMarket() {
        request(JsonObject().apply {
            addProperty("operation", "market.skills"); addProperty("keyword", marketQuery.text.trim())
            addProperty("pageNum", 1); addProperty("pageSize", 12)
        })
    }
    fun marketLoading(value: Boolean, text: String) {
        marketBusy = value; marketMessage.text = text; updateMarketButtons()
    }
    fun showMarket(page: JsonObject) {
        val items = page.getAsJsonArray("items")?.map { it.asJsonObject.deepCopy() }.orEmpty()
        val model = marketEntries.model as DefaultListModel<JsonObject>
        model.clear(); items.forEach(model::addElement)
        marketEntries.preferredSize = Dimension(0, (items.size.coerceAtLeast(1) * JBUI.scale(52)) + JBUI.scale(8))
        marketEntries.selectedIndex = -1
        marketBusy = false
        marketMessage.text = t("${page.get("total")?.asLong ?: items.size.toLong()} 个市场技能",
            "${page.get("total")?.asLong ?: items.size.toLong()} market skills")
        renderMarket(); updateMarketButtons()
    }
    private fun updateMarketButtons() {
        marketSearch.isEnabled = !marketBusy
        marketInstall.isEnabled = !marketBusy && marketEntries.selectedValue != null
    }
    private fun render(host: JPanel, list: JBList<JsonObject>, id: String) {
        host.removeAll()
        if (list.model.size == 0) {
            host.add(SettingsEmptyState(t("当前暂无技能", "No skills yet"),
                settingsLink(t("导入技能", "Import skill"), id, importSkills)), BorderLayout.CENTER)
        } else host.add(list, BorderLayout.CENTER)
        host.revalidate(); host.repaint()
    }
    fun loading(value: Boolean, text: String) { busy = value; message.text = text; updateButtons() }
    fun showCatalog(result: JsonObject) {
        catalog = result.getAsJsonArray("skills")?.map { it.asJsonObject.deepCopy() }.orEmpty()
        busy = false; filter(); showDetail(selection())
    }
    fun showBody(result: JsonObject) {
        val selected = selection() ?: return
        if (result.get("key") != selected.get("key") || result.get("contentHash") != selected.get("contentHash")) return
        val text = result.get("text").asString.replaceFirst(Regex("\\A---\\r?\\n[\\s\\S]*?\\r?\\n---\\r?\\n"), "")
        body.text = text; body.caretPosition = 0
        detailCard.isVisible = true
        detailCard.removeAll()
        detailCard.add(settingsFullWidth(JPanel(BorderLayout()).apply {
            isOpaque = false; border = JBUI.Borders.empty(10, 12)
            add(body, BorderLayout.CENTER)
        }))
        detailCard.revalidate(); detailCard.repaint()
        loading(false, t("正文已核对来源。", "Content source verified."))
    }
    private fun showDetail(entry: JsonObject?) {
        if (entry == null) { detailCard.isVisible = false; body.text = ""; return }
        body.text = t("选择“读取正文”核对技能内容与来源 hash。", "Select “Read content” to verify the skill text and source hash.")
        detailCard.isVisible = true
        detailCard.removeAll()
        detailCard.add(settingsFullWidth(JPanel(BorderLayout()).apply {
            isOpaque = false; border = JBUI.Borders.empty(10, 12)
            add(body, BorderLayout.CENTER)
        }))
        detailCard.revalidate(); detailCard.repaint()
        updateButtons()
    }
    private fun updateButtons() {
        val selected = selection()
        read.isEnabled = !busy && selected != null
        use.isEnabled = !busy && selected != null
    }
}
