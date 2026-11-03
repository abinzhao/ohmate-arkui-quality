package io.ohmate.ui

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.GsonBuilder
import com.intellij.ui.DocumentAdapter
import com.intellij.ui.components.JBList
import com.intellij.ui.components.JBScrollPane
import com.intellij.util.ui.JBUI
import java.awt.BorderLayout
import java.awt.Dimension
import java.awt.Toolkit
import java.awt.datatransfer.StringSelection
import javax.swing.*
import javax.swing.event.DocumentEvent

/** 工作流目录只展示已启用来源；选中工作流不会授予工具权限。 */
class CapabilityPanel(private val request: (JsonObject) -> Unit, private val choose: (String, String) -> Unit,
                      manage: () -> Unit, projectRoot: String) : JPanel(BorderLayout(0, 8)) {
    private fun t(zh: String, en: String) = WorkbenchText.text(zh, en)
    val entries = JBList(DefaultListModel<JsonObject>()).apply {
        name = "ohmate.skill-entries"; selectionMode = ListSelectionModel.SINGLE_SELECTION
        accessibleContext.accessibleName = t("可用工作流及来源", "Available workflows and sources")
    }
    val body = WorkbenchStyles.note("").apply { name = "ohmate.skill-body"; accessibleContext.accessibleName = t("工作流正文", "Workflow content") }
    private val query = JTextField().apply { name = "ohmate.skill-search"; accessibleContext.accessibleName = t("搜索工作流", "Search workflows") }
    private val description = WorkbenchStyles.note("")
    private val message = WorkbenchStyles.note("").apply { name = "ohmate.capabilities-message" }
    private val mcp = WorkbenchStyles.note(t("尚未检查外部工具连接。", "External connections have not been checked."))
    private var catalog = emptyList<JsonObject>()
    private var busy = false
    private val read = WorkbenchStyles.button(t("阅读工作流", "Read workflow"), "ohmate.skill-read") {
        entries.selectedValue?.let { request(JsonObject().apply {
            addProperty("operation", "skills.read"); addProperty("key", it.get("key").asString)
        }) }
    }
    private val use = WorkbenchStyles.primary(WorkbenchStyles.button(t("用于当前任务", "Use in current task"), "ohmate.skill-use") {
        entries.selectedValue?.let { choose(it.get("key").asString, displayName(it)) }
    })
    init {
        name = "ohmate.capabilities"; isOpaque = false; border = JBUI.Borders.empty(16, 20, 12, 20)
        add(WorkbenchStyles.pageIntro(t("能力中心", "Capabilities"),
            t("选择工作流协助分析，或把 OHMate 接入外部 Agent。", "Choose a workflow or connect OHMate to an external Agent.")), BorderLayout.NORTH)
        val label = WorkbenchStyles.note("")
        entries.cellRenderer = ListCellRenderer { list, value, _, selected, _ -> label.apply {
            text = "${displayName(value)} · ${scope(value)}\n${value.get("description").asString}"
            foreground = if (selected) WorkbenchStyles.accent else WorkbenchStyles.text
            background = if (selected) WorkbenchStyles.selection else WorkbenchStyles.canvas; isOpaque = true
            border = JBUI.Borders.empty(10, 8); setSize(list.width.coerceAtLeast(1), 1)
        } }
        entries.addListSelectionListener {
            body.text = ""
            description.text = entries.selectedValue?.let { "${scope(it)} · ${it.get("source")?.asString.orEmpty()}\n${it.get("description").asString}" }.orEmpty()
            updateButtons()
        }
        query.document.addDocumentListener(object : DocumentAdapter() { override fun textChanged(event: DocumentEvent) { filter() } })
        val skills = JPanel(BorderLayout(0, 8)).apply {
            isOpaque = false
            add(WorkbenchStyles.searchField(query), BorderLayout.NORTH)
            add(JSplitPane(JSplitPane.VERTICAL_SPLIT,
                JBScrollPane(entries).apply { minimumSize = Dimension(0, 120); viewport.background = WorkbenchStyles.canvas
                    horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER },
                JBScrollPane(WorkbenchScrollPanel().apply {
                    isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
                    add(description); add(body)
                }).apply { viewport.background = WorkbenchStyles.canvas
                    horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER }).apply {
                    resizeWeight = .45; border = JBUI.Borders.empty(); isOpaque = false }, BorderLayout.CENTER)
            add(actions().apply {
                isOpaque = false; add(read); add(use)
                add(WorkbenchStyles.button(t("刷新目录", "Refresh"), "ohmate.skill-refresh") {
                    request(JsonObject().apply { addProperty("operation", "skills.list") })
                })
            }, BorderLayout.SOUTH)
        }
        val configuration = GsonBuilder().setPrettyPrinting().create().toJson(JsonObject().apply {
            add("mcpServers", JsonObject().apply { add("ohmate", JsonObject().apply {
                addProperty("command", "ohmate"); add("args", JsonArray().apply {
                    add("serve"); add("mcp"); add("--project"); add(projectRoot)
                })
            }) })
        })
        val connections = WorkbenchScrollPanel().apply {
            isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
            add(QualityText(t("让外部 Agent 使用 OHMate", "Connect an external Agent"), 13f, true))
            add(WorkbenchStyles.note(t("先安装配套 CLI，再把以下配置加入支持 stdio MCP 的宿主。可调用扫描、故障与深度分析、治理和资料检索。\n连接状态由外部宿主确认；此处不代表已经连接。",
                "Install the companion CLI, then add this configuration to a stdio MCP host. It exposes scans, fault and deep analysis, governance and knowledge retrieval.\nThe external host confirms its connection.")))
            val configurationText = WorkbenchStyles.note(configuration).apply { isVisible = false }
            add(configurationText)
            add(actions().apply {
                add(WorkbenchStyles.button(t("复制接入配置", "Copy configuration"), "ohmate.mcp-copy") {
                    runCatching { Toolkit.getDefaultToolkit().systemClipboard.setContents(StringSelection(configuration), null) }
                        .onSuccess { message.text = t("已复制接入配置。", "Configuration copied.") }
                        .onFailure { message.text = t("复制失败，可选中文本手动复制。", "Could not copy. Select the text and copy manually.") }
                })
                add(WorkbenchStyles.button(t("查看配置", "View configuration"), "ohmate.mcp-view-config") {
                    configurationText.isVisible = !configurationText.isVisible
                    this@CapabilityPanel.revalidate()
                })
            })
            add(Box.createVerticalStrut(JBUI.scale(20)))
            add(QualityText(t("连接外部工具", "Connect external tools"), 13f, true))
            add(mcp)
            add(actions().apply {
                add(WorkbenchStyles.button(t("检查连接状态", "Check connections"), "ohmate.mcp-status") {
                    request(JsonObject().apply { addProperty("operation", "mcp.status") })
                })
                add(WorkbenchStyles.button(t("管理扩展", "Manage extensions"), "ohmate.capabilities-manage", manage))
            })
            components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
        }
        add(JTabbedPane().apply {
            name = "ohmate.capabilities-tabs"
            addTab(t("Skill 工作流", "Skill workflows"), skills)
            addTab(t("MCP 接入", "MCP connections"), JBScrollPane(connections).apply { border = JBUI.Borders.empty(); viewport.background = WorkbenchStyles.canvas
                horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER })
        }, BorderLayout.CENTER)
        add(message, BorderLayout.SOUTH); updateButtons()
    }
    private fun actions() = object : JPanel(WrapLayout()) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    }.apply { isOpaque = false }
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
    private fun filter() {
        val selected = entries.selectedValue?.get("key")?.asString
        val model = entries.model as DefaultListModel<JsonObject>; model.clear()
        catalog.filter { "${it.get("name")} ${it.get("description")} ${it.get("source")}".contains(query.text.trim(), true) }.forEach(model::addElement)
        entries.selectedIndex = (0 until model.size()).firstOrNull { model[it].get("key").asString == selected } ?: -1
        message.text = t("${model.size()} 个可用工作流", "${model.size()} available workflows"); updateButtons()
    }
    fun loading(value: Boolean, text: String) { busy = value; message.text = text; updateButtons() }
    private fun updateButtons() { read.isEnabled = !busy && entries.selectedValue != null; use.isEnabled = read.isEnabled }
    fun showCatalog(result: JsonObject) {
        catalog = result.getAsJsonArray("skills").map { it.asJsonObject.deepCopy() }
        busy = false; filter()
    }
    fun showBody(result: JsonObject) {
        val selected = entries.selectedValue ?: return
        if (result.get("key") != selected.get("key") || result.get("contentHash") != selected.get("contentHash")) return
        body.text = result.get("text").asString.replaceFirst(Regex("\\A---\\r?\\n[\\s\\S]*?\\r?\\n---\\r?\\n"), "")
        body.caretPosition = 0
        loading(false, t("正文已核对来源。", "Content source verified."))
    }
    fun showMcp(result: JsonObject) {
        val states = result.getAsJsonArray("servers")?.map { it.asJsonObject }?.map {
            val state = when (it.get("state")?.asString) {
                "ready" -> t("已连接", "Connected"); "initializing" -> t("连接中", "Connecting")
                "failed" -> t("连接失败", "Failed"); else -> t("未连接", "Disconnected")
            }
            "${it.get("id").asString} · $state"
        }.orEmpty()
        val errors = result.getAsJsonArray("failures")?.map { it.asJsonObject }?.map { "${it.get("id").asString}：${it.get("error").asString}" }.orEmpty()
        mcp.text = (states + errors).joinToString("\n").ifBlank { t("当前无连接。启用服务后，仍需单独连接。", "No current connections. Enabled services must be connected separately.") }
        loading(false, "")
    }
}
