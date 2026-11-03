package io.ohmate.ui

import com.google.gson.JsonObject
import com.intellij.ui.components.JBList
import com.intellij.ui.components.JBScrollPane
import com.intellij.util.ui.JBUI
import java.awt.BorderLayout
import java.awt.Dimension
import javax.swing.*

/** 目录和版本是本地状态；启用来源和启动进程由独立动作表达。 */
class ExtensionsPanel(private val request: (JsonObject) -> Unit, install: () -> Unit) : JPanel(BorderLayout(0, 8)) {
    val entries = JBList(DefaultListModel<JsonObject>()).apply {
        name = "ohmate.extension-entries"; selectionMode = ListSelectionModel.SINGLE_SELECTION
        accessibleContext.accessibleName = WorkbenchText.text("已安装扩展", "Installed extensions")
    }
    private val message = WorkbenchStyles.note("")
    private val detail = WorkbenchStyles.note("")
    private val mcpStatus = WorkbenchStyles.note("")
    private val servers = JComboBox<String>().apply {
        name = "ohmate.mcp-choice"; minimumSize = Dimension(0, 28)
        accessibleContext.accessibleName = WorkbenchText.text("本地 MCP 服务", "Local MCP server")
    }
    private val versions = JComboBox<String>().apply {
        name = "ohmate.extension-version"; minimumSize = Dimension(0, 28)
        accessibleContext.accessibleName = WorkbenchText.text("扩展历史版本", "Extension version history")
    }
    private var versionHashes = emptyList<String>()
    private var enabledServers = emptySet<String>()
    private var busy = false
    private val toggle = WorkbenchStyles.button(WorkbenchText.text("启用 / 停用", "Enable / Disable"), "ohmate.extension-toggle") {
        entries.selectedValue?.let { preview(if (it.get("enabled").asBoolean) "disable" else "enable", it.get("id").asString, "extension") }
    }
    private val remove = WorkbenchStyles.button(WorkbenchText.text("卸载", "Uninstall"), "ohmate.extension-remove") {
        entries.selectedValue?.let { preview("uninstall", it.get("id").asString) }
    }
    private val restore = WorkbenchStyles.button(WorkbenchText.text("恢复此版本", "Restore version"), "ohmate.extension-restore") {
        entries.selectedValue?.let { entry -> versionHashes.getOrNull(versions.selectedIndex)?.let { hash ->
            request(JsonObject().apply { addProperty("operation", "extensions.preview"); addProperty("action", "restore")
                addProperty("id", entry.get("id").asString); addProperty("hash", hash) })
        } }
    }
    private val mcpToggle = WorkbenchStyles.button(WorkbenchText.text("启用 / 停用 MCP", "Enable / Disable MCP"), "ohmate.mcp-toggle") {
        (servers.selectedItem as? String)?.let { preview(if (it in enabledServers) "disable" else "enable", it, "mcp") }
    }
    private val connect = WorkbenchStyles.button(WorkbenchText.text("连接检查", "Connect"), "ohmate.mcp-connect") {
        (servers.selectedItem as? String)?.let { id -> request(JsonObject().apply {
            addProperty("operation", "mcp.execute"); addProperty("toolId", "mcp.$id.connect")
        }) }
    }
    private val stop = WorkbenchStyles.button(WorkbenchText.text("停止服务", "Stop server"), "ohmate.mcp-stop") {
        (servers.selectedItem as? String)?.let { id -> request(JsonObject().apply {
            addProperty("operation", "mcp.stop"); addProperty("serverId", id)
        }) }
    }
    private val installButton = WorkbenchStyles.primary(WorkbenchStyles.button(WorkbenchText.text("导入扩展 JSON", "Import extension JSON"), "ohmate.extension-install", install))
    private val refresh = WorkbenchStyles.button(WorkbenchText.text("刷新", "Refresh"), "ohmate.extension-refresh") {
        request(JsonObject().apply { addProperty("operation", "extensions.list") })
    }
    private val recover = WorkbenchStyles.button(WorkbenchText.text("恢复中断事务", "Recover transaction"), "ohmate.extension-recover") {
        request(JsonObject().apply { addProperty("operation", "extensions.preview"); addProperty("action", "recover") })
    }
    init {
        name = "ohmate.extensions"; isOpaque = false; border = JBUI.Borders.empty(16, 20, 12, 20)
        add(JPanel(BorderLayout()).apply {
            isOpaque = false; add(WorkbenchStyles.pageIntro(WorkbenchText.text("扩展与 MCP", "Extensions & MCP"),
                WorkbenchText.text("工程扩展与本地 MCP 服务；安装、启用与启动分别确认。", "Project extensions and local MCP servers. Install, enable and start are confirmed separately.")), BorderLayout.NORTH)
            add(actions(installButton, refresh, recover), BorderLayout.CENTER)
        }, BorderLayout.NORTH)
        val label = WorkbenchStyles.note("")
        entries.cellRenderer = ListCellRenderer { list, value, _, selected, _ -> label.apply {
            text = "${value.get("name").asString} · ${value.get("version").asString}\n${value.get("id").asString} · " +
                if (value.get("enabled").asBoolean) WorkbenchText.text("已启用来源", "Source enabled") else WorkbenchText.text("已安装，未启用", "Installed, disabled")
            foreground = if (selected) WorkbenchStyles.accent else WorkbenchStyles.text
            background = if (selected) WorkbenchStyles.selection else WorkbenchStyles.canvas; isOpaque = true
            border = JBUI.Borders.compound(JBUI.Borders.customLine(WorkbenchStyles.line, 0, 0, 1, 0), JBUI.Borders.empty(10, 8))
            setSize(list.width.coerceAtLeast(1), 1)
        } }
        entries.addListSelectionListener {
            val entry = entries.selectedValue
            detail.text = entry?.let { "${it.get("source")?.asString.orEmpty()}\n${it.get("license")?.asString.orEmpty()}\nSHA-256 ${it.get("hash").asString}" }.orEmpty()
            versions.removeAllItems()
            val history = entry?.getAsJsonArray("versions")?.map { it.asJsonObject }.orEmpty()
            versionHashes = history.map { it.get("hash").asString }
            history.forEach { versions.addItem("${it.get("version").asString} · ${it.get("hash").asString.take(12)}") }
            updateButtons()
        }
        servers.addActionListener { updateButtons() }
        val content = WorkbenchScrollPanel().apply {
            isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
            add(JBScrollPane(entries).apply { preferredSize = Dimension(0, 170); minimumSize = Dimension(0, 80)
                border = JBUI.Borders.customLine(WorkbenchStyles.line, 1, 0, 0, 0); viewport.background = WorkbenchStyles.canvas
                horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER })
            add(detail); add(actions(toggle, remove)); add(versions); add(actions(restore))
            add(Box.createVerticalStrut(JBUI.scale(12)))
            add(WorkbenchStyles.label(WorkbenchText.text("本地 MCP", "Local MCP"), 0, true).apply { alignmentX = 0f })
            add(WorkbenchStyles.note(WorkbenchText.text("启用后仍需单独批准启动", "Startup requires separate approval")))
            add(servers); add(actions(mcpToggle, connect, stop)); add(mcpStatus)
            add(Box.createVerticalStrut(JBUI.scale(8)))
            add(WorkbenchStyles.notice(WorkbenchText.text("安装不等于启用", "Installing does not enable"), WorkbenchText.text(
                "不执行安装脚本。恢复或卸载保留非自有文件；修改过的文件会阻断。Codex / Qoder 接入使用随包 CLI init。",
                "No hooks run. Recovery and removal preserve unowned files; modified files block changes. Use bundled CLI init for Codex / Qoder.")))
            components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
        }
        add(JBScrollPane(content).apply { border = JBUI.Borders.empty(); horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER }, BorderLayout.CENTER)
        add(message, BorderLayout.SOUTH); updateButtons()
    }
    private fun actions(vararg buttons: JButton) = object : JPanel(WrapLayout()) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    }.apply {
        isOpaque = false; buttons.forEach(::add)
    }
    private fun preview(action: String, id: String, kind: String? = null) = request(JsonObject().apply {
        addProperty("operation", "extensions.preview"); addProperty("action", action); addProperty("id", id)
        kind?.let { addProperty("kind", it) }
    })
    fun loading(value: Boolean, text: String) { busy = value; message.text = text; updateButtons() }
    fun showCatalog(value: JsonObject) {
        val selected = entries.selectedValue?.get("id")?.asString
        val model = entries.model as DefaultListModel<JsonObject>; model.clear()
        value.getAsJsonArray("extensions").forEach { model.addElement(it.asJsonObject) }
        entries.selectedIndex = (0 until model.size()).firstOrNull { model[it].get("id").asString == selected } ?: -1
        enabledServers = value.getAsJsonArray("enabledMcpServers").map { it.asString }.toSet()
        val previous = servers.selectedItem
        servers.removeAllItems(); servers.addItem("deveco")
        (0 until model.size()).flatMap { model[it].getAsJsonArray("mcpServers").map { it.asJsonObject.get("id").asString } }
            .distinct().forEach(servers::addItem)
        if (previous != null && (0 until servers.itemCount).any { servers.getItemAt(it) == previous }) servers.selectedItem = previous
        loading(false, WorkbenchText.text("${model.size()} 个工程扩展；内置 Skill 独立提供", "${model.size()} project extensions; built-in Skills are separate"))
    }
    fun showMcp(value: JsonObject) {
        val states = value.getAsJsonArray("servers")?.map { it.asJsonObject }?.map { "${it.get("id").asString} · ${it.get("state").asString}" }.orEmpty()
        val failures = value.getAsJsonArray("failures")?.map { it.asJsonObject }?.map { "${it.get("id").asString} · ${it.get("error").asString}" }.orEmpty()
        mcpStatus.text = (states + failures).joinToString("\n").ifBlank { WorkbenchText.text("当前无连接；启用状态不代表服务已启动。", "No connection. Enabled does not mean started.") }
    }
    private fun updateButtons() {
        val entry = entries.selectedValue
        toggle.isEnabled = !busy && entry != null
        remove.isEnabled = !busy && entry?.get("enabled")?.asBoolean == false
        restore.isEnabled = remove.isEnabled && versions.itemCount > 0
        mcpToggle.isEnabled = !busy && servers.selectedItem != null
        connect.isEnabled = !busy && servers.selectedItem in enabledServers; stop.isEnabled = !busy && servers.selectedItem != null
        installButton.isEnabled = !busy; refresh.isEnabled = !busy; recover.isEnabled = !busy
    }
}
