package io.ohmate.ui

import com.google.gson.GsonBuilder
import com.google.gson.JsonObject
import com.intellij.ui.components.JBList
import com.intellij.util.ui.JBUI
import java.awt.*
import java.awt.datatransfer.StringSelection
import javax.swing.*

/**
 * 设置-MCP：已添加的工具列表与市场入口。
 * 开关只启用来源，启动/连接仍需独立审批；状态点来自当前 McpManager。
 */
class SettingsMcpPanel(private val request: (JsonObject) -> Unit,
                       private val importExtension: () -> Unit,
                       private val manageExtensions: () -> Unit,
                       private val projectRoot: String,
                       private val editNode: () -> Unit,
                       private val editCli: () -> Unit,
                       private val clearNode: () -> Unit,
                       private val clearCli: () -> Unit) : JPanel(BorderLayout(0, JBUI.scale(6))) {
    private fun t(zh: String, en: String) = WorkbenchText.text(zh, en)
    private val addedPage = JPanel(BorderLayout(0, JBUI.scale(8)))
    private val marketPage = JPanel(BorderLayout(0, JBUI.scale(8)))
    private val marketHost = JPanel(BorderLayout())
    private val marketMessage = WorkbenchStyles.note("").apply { name = "ohmate.mcp-market-message" }
    private val marketQuery = JTextField().apply {
        name = "ohmate.mcp-market-search"; getAccessibleContext().setAccessibleName(t("搜索 MCP 市场", "Search the MCP market"))
    }
    val marketEntries = JBList(DefaultListModel<JsonObject>()).apply {
        name = "ohmate.mcp-market-entries"
        selectionMode = ListSelectionModel.SINGLE_SELECTION
        getAccessibleContext().setAccessibleName(t("MCP 市场", "MCP market"))
        background = WorkbenchStyles.card; isOpaque = false
        cellRenderer = marketRenderer()
    }
    private var marketBusy = false
    private val cards = VisibleCardPanel().apply { isOpaque = false }
    private val serverHost = JPanel().apply { isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS) }
    private val message = WorkbenchStyles.note("").apply { name = "ohmate.mcp-message" }
    private val count = WorkbenchStyles.note("").apply { name = "ohmate.mcp-count" }
    private val segmented = SettingsSegmented(
        listOf(t("已添加的工具", "Added tools"), t("MCP 市场", "MCP market")),
        listOf("ohmate.mcp-segment-added", "ohmate.mcp-segment-market")) { index ->
        (cards.layout as CardLayout).show(cards, if (index == 0) "added" else "market")
        message.text = ""
    }
    private val refresh = settingsIconButton("refresh", t("刷新 MCP 状态", "Refresh MCP"), "ohmate.mcp-refresh") {
        request(JsonObject().apply { addProperty("operation", "extensions.list") })
    }
    private val add = settingsIconButton("add", t("导入声明式扩展", "Import declarative extension"), "ohmate.mcp-add") {
        importExtension()
    }
    private val marketSearch = WorkbenchStyles.button(t("搜索市场", "Search market"), "ohmate.mcp-market-search-button") { searchMarket() }
    // 市场条目按 registry id 预解析启动方式，审批后仍可精确绑定同一包版本。
    private val marketInstall = WorkbenchStyles.primary(WorkbenchStyles.button(t("预览并安装", "Preview and install"), "ohmate.mcp-market-install") {
        marketEntries.selectedValue?.let { item ->
            request(JsonObject().apply {
                addProperty("operation", "market.preview"); addProperty("kind", "mcp")
                addProperty("key", item.get("id").asString)
            })
        }
    })
    private val openMarket = settingsLink(t("打开市场", "Open market"), "ohmate.mcp-market-open") {
        com.intellij.ide.BrowserUtil.browse("https://matrix.openharmony.cn/#/mcpSquare")
    }
    private val nodePath = SettingsPathRow(t("Node 运行路径", "Node runtime path"), "", "ohmate.mcp-node-path-clear",
        "ohmate.mcp-node-path-folder", clearNode, editNode)
    private val cliPath = SettingsPathRow(t("DevEco CLI 路径", "DevEco CLI path"), "", "ohmate.mcp-cli-path-clear",
        "ohmate.mcp-cli-path-folder", clearCli, editCli)
    private var catalog: JsonObject? = null
    private var status: JsonObject? = null
    private var busy = false
    private val configuration = GsonBuilder().setPrettyPrinting().create().toJson(JsonObject().apply {
        add("mcpServers", JsonObject().apply { add("ohmate", JsonObject().apply {
            addProperty("type", "stdio"); addProperty("command", "ohmate")
            add("args", com.google.gson.JsonArray().apply {
                add("serve"); add("mcp"); add("--project"); add(projectRoot)
            })
            addProperty("cwd", projectRoot)
            addProperty("startup_timeout_sec", 30); addProperty("tool_timeout_sec", 180)
        }) })
    })
    init {
        name = "ohmate.settings-mcp"; isOpaque = false
        val toolbar = object : JPanel(BorderLayout(JBUI.scale(8), JBUI.scale(6))) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        }.apply {
            isOpaque = false; border = JBUI.Borders.empty(0, 0, 10, 0)
            add(object : JPanel(BorderLayout()) {
                override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            }.apply {
                isOpaque = false
                add(segmented, BorderLayout.WEST)
                add(JPanel().apply {
                    isOpaque = false; layout = BoxLayout(this, BoxLayout.X_AXIS)
                    add(settingsIconButton("package", t("扩展管理", "Manage extensions"), "ohmate.mcp-manage", manageExtensions))
                    add(refresh); add(add)
                }, BorderLayout.EAST)
            }, BorderLayout.NORTH)
            add(message, BorderLayout.CENTER)
        }
        addedPage.isOpaque = false
        addedPage.add(object : JPanel(BorderLayout()) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        }.apply { isOpaque = false; add(count, BorderLayout.CENTER) }, BorderLayout.NORTH)
        addedPage.add(WorkbenchScrollPanel().apply {
            isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
            add(settingsFullWidth(SettingsCard().apply {
                add(serverHost.apply { border = JBUI.Borders.empty(2, 0) })
            }))
            components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
        }, BorderLayout.CENTER)
        marketPage.isOpaque = false
        marketHost.isOpaque = false
        marketPage.add(object : JPanel(BorderLayout(JBUI.scale(8), 0)) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        }.apply {
            isOpaque = false
            add(WorkbenchStyles.searchField(marketQuery), BorderLayout.CENTER)
            add(JPanel(WrapLayout().apply { hgap = JBUI.scale(8) }).apply {
                isOpaque = false; add(marketSearch); add(marketInstall)
            }, BorderLayout.EAST)
        }, BorderLayout.NORTH)
        marketPage.add(SettingsCard().apply { add(marketHost.apply { border = JBUI.Borders.empty(2, 0) }) }, BorderLayout.CENTER)
        marketPage.add(object : JPanel(BorderLayout(JBUI.scale(8), JBUI.scale(4))) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        }.apply {
            isOpaque = false; add(marketMessage, BorderLayout.CENTER); add(openMarket, BorderLayout.EAST)
        }, BorderLayout.SOUTH)
        cards.add(addedPage, "added"); cards.add(marketPage, "market")
        val environment = SettingsSection(t("运行环境", "Runtime"),
            t("工具启动使用本机 Node 与 DevEco CLI；留空时自动发现。", "Tools use the local Node and DevEco CLI; leave empty to auto-detect."))
        val pathCard = SettingsCard().apply { addRow(nodePath); addRow(cliPath) }
        val links = object : JPanel(WrapLayout().apply { hgap = JBUI.scale(8) }) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        }.apply {
            isOpaque = false; alignmentX = 0f
            add(settingsLink(t("复制 MCP 接入配置", "Copy MCP configuration"), "ohmate.mcp-copy") {
                runCatching { Toolkit.getDefaultToolkit().systemClipboard.setContents(StringSelection(configuration), null) }
                    .onSuccess { message.text = t("已复制外部 Agent 接入配置。", "External Agent configuration copied.") }
                    .onFailure { message.text = t("复制失败，可在接入说明中查看配置。", "Copy failed. See the connection guide.") }
            })
            add(settingsLink(t("查看接入配置", "View configuration"), "ohmate.mcp-view-config") {
                JOptionPane.showMessageDialog(this@SettingsMcpPanel,
                    JScrollPane(JTextArea(configuration, 12, 56).apply {
                        isEditable = false; lineWrap = true; wrapStyleWord = true
                        getAccessibleContext().setAccessibleName(t("MCP 接入配置", "MCP configuration"))
                    }), t("外部 Agent 接入配置", "External Agent configuration"), JOptionPane.PLAIN_MESSAGE)
            })
        }
        val page = WorkbenchScrollPanel().apply {
            isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
            add(settingsFullWidth(cards)); components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
            add(Box.createVerticalStrut(JBUI.scale(18)))
            add(environment); add(settingsFullWidth(pathCard))
            add(Box.createVerticalStrut(JBUI.scale(10))); add(links)
            add(Box.createVerticalGlue())
        }
        add(toolbar, BorderLayout.NORTH)
        add(page, BorderLayout.CENTER)
        marketEntries.addListSelectionListener { updateMarketButtons() }
        marketEntries.addMouseListener(object : java.awt.event.MouseAdapter() {
            override fun mouseClicked(event: java.awt.event.MouseEvent) {
                if (event.clickCount == 2) marketInstall.doClick(0)
            }
        })
        marketQuery.addActionListener { searchMarket() }
        renderMarket(); updateMarketButtons()
    }
    private fun marketRenderer(): ListCellRenderer<JsonObject> {
        val title = JLabel().apply { font = WorkbenchStyles.font(12.5f, true); foreground = WorkbenchStyles.text }
        val detail = JLabel().apply { font = WorkbenchStyles.font(11f); foreground = WorkbenchStyles.muted }
        val kind = JLabel().apply { font = WorkbenchStyles.font(10.5f); foreground = WorkbenchStyles.tertiary }
        val row = object : JPanel(BorderLayout(JBUI.scale(8), JBUI.scale(2))) {
            var selectedRow = false
            override fun getPreferredSize(): Dimension {
                val list = parent as? JList<*> ?: return super.getPreferredSize()
                return Dimension((list.width.takeIf { it > 0 } ?: JBUI.scale(320)) - JBUI.scale(20), JBUI.scale(52))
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
                add(title, BorderLayout.CENTER); add(kind, BorderLayout.EAST)
            }, BorderLayout.NORTH)
            add(detail, BorderLayout.CENTER)
        }
        return ListCellRenderer { list, value, _, selected, _ ->
            title.text = value.get("name")?.asString ?: value.get("enName")?.asString.orEmpty()
            detail.text = value.get("description")?.asString.orEmpty()
            kind.text = value.get("deployType")?.asString.orEmpty()
            row.selectedRow = selected
            row.setSize(list.width.coerceAtLeast(1), JBUI.scale(52))
            row
        }
    }
    private fun renderMarket() {
        marketHost.removeAll()
        val empty = (marketEntries.model as DefaultListModel<JsonObject>).size() == 0
        val content: JComponent = if (empty) SettingsEmptyState(
            t("搜索并安装市场 MCP", "Search and install market MCP"),
            settingsLink(t("搜索市场", "Search market"), "ohmate.mcp-market-search-empty") { searchMarket() })
        else marketEntries
        marketHost.add(content, BorderLayout.CENTER)
        marketHost.revalidate(); marketHost.repaint()
    }
    private fun searchMarket() {
        request(JsonObject().apply {
            addProperty("operation", "market.mcps"); addProperty("keyword", marketQuery.text.trim())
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
        marketMessage.text = t("${page.get("total")?.asLong ?: items.size.toLong()} 个市场 MCP",
            "${page.get("total")?.asLong ?: items.size.toLong()} market MCP servers")
        renderMarket(); updateMarketButtons()
    }
    private fun updateMarketButtons() {
        marketSearch.isEnabled = !marketBusy
        marketInstall.isEnabled = !marketBusy && marketEntries.selectedValue != null
    }
    fun updatePaths(node: String, cli: String) { nodePath.update(node); cliPath.update(cli) }
    fun showCatalog(result: JsonObject) {
        if (result.has("plan")) return
        catalog = result.deepCopy(); busy = false
        renderServers()
        message.text = ""
    }
    fun showMcp(result: JsonObject) {
        status = result.deepCopy(); busy = false
        renderServers()
    }
    fun loading(value: Boolean, text: String) { busy = value; message.text = text }
    private data class Server(val id: String, val name: String, val source: String, val enabled: Boolean,
                             val command: String, val args: String, val hash: String, val permissions: String)
    private fun servers(): List<Server> {
        val catalog = catalog ?: return emptyList()
        val enabled = catalog.getAsJsonArray("enabledMcpServers")?.map { it.asString }.orEmpty().toSet()
        val list = LinkedHashMap<String, Server>()
        catalog.getAsJsonObject("builtinMcp")?.let { builtin ->
            val id = builtin.get("id").asString
            list[id] = Server(id, id, t("内置", "Built-in"), enabled.contains(id), "", "", "", "")
        }
        val enabledExtensions = catalog.getAsJsonArray("extensions")?.map { it.asJsonObject }
            ?.filter { it.get("enabled").asBoolean }.orEmpty()
        enabledExtensions.forEach { extension ->
            extension.getAsJsonArray("mcpServers")?.forEach { element ->
                val server = element.asJsonObject
                val id = server.get("id").asString
                list.putIfAbsent(id, Server(id, id, extension.get("name").asString, enabled.contains(id),
                    server.get("command")?.asString.orEmpty(),
                    server.getAsJsonArray("args")?.joinToString(" ") { it.asString }.orEmpty(),
                    server.get("executableHash")?.asString.orEmpty(),
                    server.getAsJsonObject("toolPermissions")?.entrySet()?.joinToString(" · ") { "${it.key}:${it.value.asString}" }.orEmpty()))
            }
        }
        return list.values.toList()
    }
    private fun state(id: String): Pair<String, Color> {
        val status = status ?: return t("未连接", "Disconnected") to WorkbenchStyles.tertiary
        status.getAsJsonArray("failures")?.firstOrNull { it.asJsonObject.get("id").asString == id }?.let {
            return t("连接失败", "Failed") to WorkbenchStyles.danger
        }
        val server = status.getAsJsonArray("servers")?.map { it.asJsonObject }
            ?.firstOrNull { it.get("id").asString == id }
        return when (server?.get("state")?.asString) {
            "ready" -> t("已连接", "Connected") to WorkbenchStyles.success
            "initializing" -> t("连接中", "Connecting") to WorkbenchStyles.accent
            "closed" -> t("已关闭", "Closed") to WorkbenchStyles.tertiary
            null -> t("未连接", "Disconnected") to WorkbenchStyles.tertiary
            else -> server.get("state").asString to WorkbenchStyles.accent
        }
    }
    /** Runtime 返回的错误码保留原样，同时给出可执行的下一步。 */
    private fun failureText(code: String): String = when (code) {
        "MCP_ENVIRONMENT" -> t("运行环境变量未通过校验", "Runtime environment check failed")
        "MCP_DEVECO_VERSION_UNVERIFIED" -> t("未识别到已核对的 DevEco CLI 1.3.5", "Verified DevEco CLI 1.3.5 was not found")
        "MCP_IDENTITY" -> t("工具文件身份已变化，请重新识别路径", "Tool file identity changed; re-detect its path")
        "MCP_EXTENSION_CHANGED", "MCP_EXTENSION_ENABLE_REQUIRED" -> t("扩展或配置已变化，请重新启用来源", "Extension or configuration changed; re-enable the source")
        "MCP_INITIALIZATION_TIMEOUT" -> t("ArkTS 语言服务初始化超时", "The ArkTS language service timed out while initializing")
        "MCP_INITIALIZATION_FAILED" -> t("ArkTS 语言服务初始化失败", "The ArkTS language service failed to initialize")
        "MCP_SCRIPT_UNVERIFIED", "MCP_EXECUTABLE_UNVERIFIED" -> t("启动脚本或可执行文件未通过核验", "The launch script or executable could not be verified")
        else -> code
    }
    private fun failure(id: String): String? = status?.getAsJsonArray("failures")?.map { it.asJsonObject }
        ?.firstOrNull { it.get("id").asString == id }?.get("error")?.asString
    private fun toolNames(id: String): List<String> = status?.getAsJsonArray("servers")?.map { it.asJsonObject }
        ?.firstOrNull { it.get("id").asString == id }?.getAsJsonObject("catalog")?.getAsJsonArray("tools")
        ?.mapNotNull { it.asJsonObject.get("name")?.asString }.orEmpty()
    private fun renderServers() {
        serverHost.removeAll()
        val servers = servers()
        count.text = if (servers.size == 1) t("已添加 1 个工具", "1 tool added")
            else t("已添加 ${servers.size} 个工具", "${servers.size} tools added")
        if (servers.isEmpty()) {
            serverHost.add(SettingsEmptyState(t("尚未添加外部工具", "No external tools yet"),
                settingsLink(t("导入声明式扩展", "Import declarative extension"), "ohmate.mcp-empty-import", importExtension)))
        } else servers.forEach { server -> serverHost.add(serverRow(server)) }
        serverHost.revalidate(); serverHost.repaint()
    }
    private fun serverRow(server: Server): JComponent {
        val (label, color) = state(server.id)
        val chevron = JLabel(WorkbenchIcons.get("chevron-right", 13, WorkbenchStyles.muted))
        val name = QualityText(server.name, 12.5f, true).apply { foreground = WorkbenchStyles.text }
        val source = QualityText(server.source, 10.5f).apply { foreground = WorkbenchStyles.tertiary }
        val dot = object : JComponent() {
            override fun getPreferredSize() = JBUI.size(10, 10)
            override fun paintComponent(g: Graphics) {
                val copy = g.create() as Graphics2D
                copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                copy.color = color; copy.fillOval(0, 0, JBUI.scale(8), JBUI.scale(8)); copy.dispose()
            }
        }
        val switch = WorkbenchSwitch(t("启用 ${server.name}", "Enable ${server.name}"), "ohmate.mcp-toggle-${server.id}").apply {
            isSelected = server.enabled
            addActionListener {
                request(JsonObject().apply {
                    addProperty("operation", "extensions.preview")
                    addProperty("action", if (server.enabled) "disable" else "enable")
                    addProperty("kind", "mcp"); addProperty("id", server.id)
                })
            }
        }
        val detail = JPanel(BorderLayout(0, JBUI.scale(6))).apply {
            isOpaque = false; isVisible = false; border = JBUI.Borders.empty(2, 10, 10, 10)
            val connected = label == t("已连接", "Connected")
            val tools = toolNames(server.id)
            val info = QualityText(buildString {
                append(t("状态：", "State: ")).append(label).append('\n')
                failure(server.id)?.let { append(t("失败原因：", "Failure: ")).append(failureText(it)).append(" (").append(it).append(")\n") }
                if (tools.isNotEmpty()) append(t("可用工具：", "Tools: "))
                    .append(tools.take(16).joinToString(if (WorkbenchText.isChinese) "、" else ", "))
                    .append(if (tools.size > 16) t(" 等 ${tools.size} 项", " and ${tools.size - 16} more") else "").append('\n')
                if (server.command.isNotEmpty()) append(t("启动：", "Command: ")).append(server.command).append('\n')
                if (server.args.isNotEmpty()) append(t("参数：", "Args: ")).append(server.args).append('\n')
                if (server.hash.isNotEmpty()) append("SHA-256 ").append(server.hash).append('\n')
                append(if (server.permissions.isEmpty()) t("权限：按扩展声明", "Permissions: declared by extension")
                    else t("权限：", "Permissions: ") + server.permissions)
                append("\n").append(t("启用不代表已启动；连接需要单独审批。", "Enabled does not mean started; connecting requires separate approval."))
            }, 11f)
            add(info, BorderLayout.CENTER)
            val actions = object : JPanel(WrapLayout().apply { hgap = JBUI.scale(8) }) {
                override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            }.apply {
                isOpaque = false
                add(WorkbenchStyles.button(if (connected) t("重新连接", "Reconnect") else t("连接检查", "Connect"),
                    "ohmate.mcp-connect-${server.id}") {
                    request(JsonObject().apply {
                        addProperty("operation", "mcp.execute"); addProperty("toolId", "mcp.${server.id}.connect")
                    })
                }.apply { isEnabled = server.enabled })
                add(WorkbenchStyles.button(t("断开连接", "Disconnect"), "ohmate.mcp-stop-${server.id}") {
                    request(JsonObject().apply { addProperty("operation", "mcp.stop"); addProperty("serverId", server.id) })
                }.apply { isEnabled = connected || label == t("连接中", "Connecting") })
            }
            add(actions, BorderLayout.SOUTH)
        }
        val header = object : JPanel(BorderLayout(JBUI.scale(8), 0)) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        }.apply {
            isOpaque = false; border = JBUI.Borders.empty(8, 10)
            add(chevron, BorderLayout.WEST)
            add(JPanel(BorderLayout(JBUI.scale(8), 0)).apply {
                isOpaque = false
                add(JLabel(WorkbenchIcons.get("package", 15, WorkbenchStyles.muted)), BorderLayout.WEST)
                add(JPanel(BorderLayout(JBUI.scale(6), 0)).apply {
                    isOpaque = false
                    add(JPanel().apply {
                        isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
                        add(name); add(source)
                    }, BorderLayout.CENTER)
                    add(dot, BorderLayout.EAST)
                }, BorderLayout.CENTER)
            }, BorderLayout.CENTER)
            add(switch, BorderLayout.EAST)
            cursor = Cursor.getPredefinedCursor(Cursor.HAND_CURSOR)
            addMouseListener(object : java.awt.event.MouseAdapter() {
                override fun mouseClicked(event: java.awt.event.MouseEvent) {
                    detail.isVisible = !detail.isVisible
                    chevron.icon = WorkbenchIcons.get(if (detail.isVisible) "chevron" else "chevron-right", 13, WorkbenchStyles.muted)
                    revalidate(); repaint()
                }
            })
        }
        return object : JPanel(BorderLayout()) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        }.apply {
            isOpaque = false; add(header, BorderLayout.NORTH); add(detail, BorderLayout.CENTER)
        }
    }
}
