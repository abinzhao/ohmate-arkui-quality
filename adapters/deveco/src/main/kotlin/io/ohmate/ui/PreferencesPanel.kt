package io.ohmate.ui

import com.intellij.openapi.ui.DialogWrapper
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextArea
import com.intellij.util.ui.JBUI
import io.ohmate.service.OhmatePreferences
import java.awt.*
import javax.swing.*

class PreferencesPanel(private val save: (OhmatePreferences.Options) -> java.util.concurrent.CompletableFuture<OhmatePreferences.Options>,
                       discover: () -> Unit,
                       private val toolAction: (String) -> Unit = {}) : JPanel(BorderLayout()) {
    private fun text(zh: String, en: String) = WorkbenchText.text(zh, en)
    private fun input(id: String) = object : JTextField() {
        override fun updateUI() { super.updateUI(); font = WorkbenchStyles.font(12f) }
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply {
        name = id; font = WorkbenchStyles.font(12f); background = WorkbenchStyles.canvas; foreground = WorkbenchStyles.text
        border = JBUI.Borders.compound(JBUI.Borders.customLine(WorkbenchStyles.line), JBUI.Borders.empty(6, 8))
    }
    // Stable editor handles for the host harness. Only a validated dialog confirmation commits them.
    val node = input("ohmate.settings-node")
    val endpoint = input("ohmate.settings-endpoint")
    val model = input("ohmate.settings-model")
    val modelName = input("ohmate.settings-model-name")
    val modelChoice = object : JComboBox<OhmatePreferences.ModelOptions>() {
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply {
        name = "ohmate.settings-model-choice"; font = WorkbenchStyles.font(12f)
        accessibleContext.accessibleName = text("所选模型", "Selected model")
        renderer = object : DefaultListCellRenderer() {
            init { putClientProperty("html.disable", true) }
            override fun getListCellRendererComponent(list: JList<*>?, value: Any?, index: Int, selected: Boolean, focus: Boolean): Component {
                val label = super.getListCellRendererComponent(list, value, index, selected, focus) as JLabel
                label.text = (value as? OhmatePreferences.ModelOptions)?.name ?: text("暂无模型", "No models")
                return label
            }
        }
    }
    val activeModel = check(text("设为当前模型", "Use as active model"), "ohmate.settings-active-model")
    val auto = check(text("自动检查编辑文件", "Auto-check files"), "ohmate.settings-auto")
    val memoryEnabled = check(text("在模型建议中使用记忆", "Use memory"), "ohmate.settings-memory-enabled")
    val rulesEnabled = check(text("在模型建议中使用规则", "Use rules"), "ohmate.settings-rules-enabled")
    val buildMode = JComboBox(arrayOf("debug", "release")).apply {
        name = "ohmate.settings-build-mode"; font = WorkbenchStyles.font(12f)
        accessibleContext.accessibleName = text("构建模式", "Build mode")
    }
    val debugKitRequest = JComboBox(arrayOf("auto", "on", "off")).apply {
        name = "ohmate.settings-kit-request"; font = WorkbenchStyles.font(12f)
        accessibleContext.accessibleName = text("Debug Kit 构建请求", "Debug Kit build request")
    }
    val memory = editor("ohmate.settings-memory", text("工程背景、约定或长期偏好", "Project background, conventions or preferences"))
    val rules = editor("ohmate.settings-rules", text("模型应遵循的工程规则", "Project rules for model suggestions"))
    val tools = WorkbenchStyles.note("").apply { name = "ohmate.settings-tools" }
    val error = WorkbenchStyles.note("").apply { name = "ohmate.settings-error" }
    val summary = WorkbenchStyles.note("").apply { name = "ohmate.settings-summary" }
    private val state = SettingsDraft()
    private val modelCards = JPanel().apply {
        name = "ohmate.settings-model-cards"; isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
    }
    private val nodeSummary = WorkbenchStyles.note("").apply { name = "ohmate.settings-node-summary" }
    private val memorySummary = WorkbenchStyles.note("").apply { name = "ohmate.settings-memory-summary" }
    private val bundleVersion = WorkbenchStyles.tag(text("资源待核验", "Resources not checked"))
    private val bundleIdentity = WorkbenchStyles.note("").apply { name = "ohmate.settings-bundle-identity" }
    private val rulesSummary = WorkbenchStyles.note("").apply { name = "ohmate.settings-rules-summary" }
    private val sections = linkedMapOf<String, Int>()
    // DS-261's scrolling wrapper re-enters validation for hidden tab panes.
    // Wrapping keeps every section reachable at narrow widths without that wrapper.
    // 原型 subtabs：标签行无边框，选中项浅底加粗，底部一条分隔线。
    private val tabs = object : JTabbedPane(TOP, WRAP_TAB_LAYOUT) {
        override fun getMinimumSize() = Dimension(0, 0)
        override fun updateUI() {
            setUI(object : javax.swing.plaf.basic.BasicTabbedPaneUI() {
                override fun installDefaults() {
                    super.installDefaults()
                    tabInsets = JBUI.insets(6, 10); selectedTabPadInsets = JBUI.emptyInsets()
                    tabAreaInsets = JBUI.insets(0, 0, 10, 0); contentBorderInsets = JBUI.insetsTop(1)
                }
                override fun paintTabBackground(g: Graphics, placement: Int, index: Int, x: Int, y: Int, w: Int, h: Int, selected: Boolean) {
                    if (!selected && index != getRolloverTab()) return
                    val copy = g.create() as Graphics2D
                    copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                    copy.color = if (selected) WorkbenchStyles.card else WorkbenchStyles.hover
                    copy.fillRoundRect(x, y + JBUI.scale(2), w - JBUI.scale(4), h - JBUI.scale(4), JBUI.scale(8), JBUI.scale(8)); copy.dispose()
                }
                override fun paintTabBorder(g: Graphics, placement: Int, index: Int, x: Int, y: Int, w: Int, h: Int, selected: Boolean) {}
                override fun paintFocusIndicator(g: Graphics, placement: Int, rects: Array<Rectangle>, index: Int,
                                                 iconRect: Rectangle, textRect: Rectangle, selected: Boolean) {
                    if (!tabPane.isFocusOwner || !selected) return
                    g.color = WorkbenchStyles.accent
                    rects[index].let { g.drawRoundRect(it.x, it.y + JBUI.scale(2), it.width - JBUI.scale(5), it.height - JBUI.scale(5), JBUI.scale(8), JBUI.scale(8)) }
                }
                override fun paintText(g: Graphics, placement: Int, font: Font, metrics: FontMetrics, index: Int, title: String,
                                       textRect: Rectangle, selected: Boolean) {
                    val copy = g.create() as Graphics2D
                    com.intellij.util.ui.UIUtil.applyRenderingHints(copy)
                    copy.font = WorkbenchStyles.font(12f, selected)
                    copy.color = if (selected) WorkbenchStyles.text else WorkbenchStyles.muted
                    val fm = copy.fontMetrics
                    copy.drawString(title, textRect.x + (textRect.width - fm.stringWidth(title)) / 2,
                        textRect.y + (textRect.height - fm.height) / 2 + fm.ascent)
                    copy.dispose()
                }
                // 选中项加粗；按加粗字宽计算标签宽度，切换时不挤压相邻标签。
                override fun calculateTabWidth(placement: Int, index: Int, metrics: FontMetrics) =
                    super.calculateTabWidth(placement, index, tabPane.getFontMetrics(WorkbenchStyles.font(12f, true)))
                override fun paintContentBorder(g: Graphics, placement: Int, selectedIndex: Int) {
                    g.color = WorkbenchStyles.line
                    g.fillRect(0, calculateTabAreaHeight(placement, runCount, maxTabHeight) - JBUI.scale(1), tabPane.width, JBUI.scale(1))
                }
                override fun getTabRunOverlay(placement: Int) = 0
                override fun shouldRotateTabRuns(placement: Int) = false
            })
            font = WorkbenchStyles.font(12f); foreground = WorkbenchStyles.muted
        }
    }.apply { name = "ohmate.settings-tabs"; isOpaque = false }
    private var loading = false
    private var dialogOpen = false
    private lateinit var addModelButton: JButton
    private lateinit var disableModelButton: JButton
    private val coreSummary = WorkbenchStyles.note("").apply { name = "ohmate.settings-core-summary" }

    init {
        name = "ohmate.preferences"; background = WorkbenchStyles.canvas
        val body = JPanel(BorderLayout()).apply { isOpaque = false; border = JBUI.Borders.empty(16, 20, 0, 20) }
        body.add(WorkbenchStyles.pageIntro(text("设置", "Settings"),
            text("让 OHMate 适合你的工程与工作方式。", "Make OHMate fit your project and way of working.")), BorderLayout.NORTH)
        add(WorkbenchColumn(body, WorkbenchTokens.contentWidth + 40), BorderLayout.CENTER)
        addModelButton = WorkbenchStyles.primary(WorkbenchStyles.button(text("新增模型", "Add model"), "ohmate.settings-model-add") { editModel(null) })
        disableModelButton = WorkbenchStyles.button(text("不使用模型", "No model"), "ohmate.settings-model-disable") { change { activeModelId = "" } }
        section("models", text("模型", "Models"), text("模型服务", "Model services"), addModelButton) { page ->
            page.add(summary); gap(page)
            page.add(fullWidth(modelCards)); gap(page)
            page.add(actions(disableModelButton,
                WorkbenchStyles.button(text("添加 DeepSeek", "Add DeepSeek"), "ohmate.settings-deepseek-add") { editModel(null, true) })); gap(page)
            page.add(WorkbenchStyles.note(text("最多 16 个模型 · 确认后自动保存\n支持本地接口与 DeepSeek；扫描与文档无需模型。选用 DeepSeek 后，脱敏日志、问题、引用及启用的记忆/规则会发送至其官方服务。",
                "Up to 16 models · Saved on confirmation\nLocal endpoints and DeepSeek. Scans and docs need no model. Selecting DeepSeek sends redacted logs, questions, references and enabled context to its official service.")))
        }
        section("tools", text("工具", "Tools"), text("工具与检查", "Tools & checks")) { page ->
            page.add(WorkbenchStyles.note(text("自动识别 DevEco 自带工具，也可指定本机 Node。",
                "Detect DevEco tools automatically, or choose a local Node executable."))); gap(page)
            page.add(fullWidth(WorkbenchSurface(8).apply {
                layout = BoxLayout(this, BoxLayout.Y_AXIS)
                add(tools); gap(this); add(nodeSummary)
                components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
            })); gap(page)
            page.add(actions(
                WorkbenchStyles.button(text("编辑 Node 路径", "Edit Node path"), "ohmate.settings-node-edit") { editNode() },
                WorkbenchStyles.button(text("重新识别", "Detect again"), "ohmate.settings-discover") {
                    node.text = state.snapshot().nodePath
                    discover()
                }
            ))
            gap(page)
            page.add(WorkbenchStyles.note(text("配置诊断环境：缺少Node时先准备22.22.0，再审阅安装DevEco CLI与文档1.3.5（191项依赖）。来自官方固定来源，写入~/.ohmate/toolchains；至少2GiB空间。",
                "Set up diagnostics: bootstrap Node 22.22.0 if missing, then review CLI and docs 1.3.5 (191 dependencies). Fixed official sources, ~/.ohmate/toolchains, at least 2 GiB free.")))
            gap(page)
            page.add(actions(
                WorkbenchStyles.button(text("配置诊断环境", "Set up environment"), "ohmate.settings-environment-install") { toolAction("environment-install") },
                WorkbenchStyles.button(text("导入离线依赖", "Use offline dependencies"), "ohmate.settings-environment-offline") { toolAction("environment-offline") }
            ))
            gap(page)
            page.add(actions(
                WorkbenchStyles.button(text("依赖详情", "Dependency details"), "ohmate.settings-environment-check") { toolAction("environment-check") },
                WorkbenchStyles.button(text("取消环境引导", "Cancel bootstrap"), "ohmate.settings-environment-cancel") { toolAction("environment-cancel") }
            ))
            gap(page); page.add(auto)
            gap(page); page.add(WorkbenchStyles.note(text("编辑文件时自动检查；本机 Node 需要 22 或以上版本。",
                "Check edited files automatically. Node 22 or later is required.")))
            gap(page); gap(page)
            page.add(actions(
                WorkbenchStyles.button(text("本地知识", "Local knowledge"), "ohmate.settings-knowledge") { toolAction("knowledge") },
                WorkbenchStyles.button(text("分析与工具操作", "Analysis & tools"), "ohmate.settings-runtime-tools") { toolAction("runtime-tools") },
                WorkbenchStyles.button(text("能力中心 · Skill / MCP", "Capabilities · Skill / MCP"), "ohmate.settings-capabilities") { toolAction("capabilities") },
                WorkbenchStyles.button(text("扩展与 MCP", "Extensions & MCP"), "ohmate.settings-extensions") { toolAction("extensions") }
            )); gap(page)
            page.add(WorkbenchStyles.note(text("内置 Skill 与资料随插件提供。扩展安装、启用、MCP 启动独立确认。",
                "Built-in Skills and references are bundled. Extension installation, enabling and MCP startup are separate actions."))); gap(page)
            page.add(WorkbenchStyles.label(text("工程操作", "Project actions"), 0, true)); gap(page)
            page.add(WorkbenchStyles.label(text("构建模式", "Build mode"), -1)); gap(page)
            page.add(fullWidth(buildMode)); gap(page)
            page.add(WorkbenchStyles.label(text("Debug Kit · auto 跟随工程", "Debug Kit · auto follows project"), -1)); gap(page)
            page.add(fullWidth(debugKitRequest)); gap(page)
            page.add(WorkbenchStyles.note(text("Release 独立执行生产排除；on 无法覆盖生产策略。缺少行为或体积证据时显示未完成。",
                "Release enforces Kit exclusion independently. on cannot override production policy. Missing runtime or size evidence stays incomplete."))); gap(page)
            page.add(WorkbenchStyles.note(text("对当前工程执行检查与接入；文件变更先提供预览。",
                "Inspect and integrate this project. File changes are previewed first."))); gap(page)
            listOf(
                Triple("context", text("工程配置", "Project context"), text("核对 SDK、模块与产品", "Inspect SDK, modules and products")),
                Triple("product", text("选择产品", "Select product"), text("检查工程配置后，选择质量检查与构建使用的产品", "After checking project context, choose a product for quality and build checks")),
                Triple("integration", text("质量接入", "Quality integration"), text("预览质量检查接入计划", "Preview quality check integration")),
                Triple("kit", text("接入 Debug Kit", "Integrate Debug Kit"), text("选择业务模块，预览 HAR 与配置变更 · API20+", "Select modules and preview HAR and configuration changes · API20+")),
                Triple("sync", text("依赖同步", "Sync dependencies"), text("同步已保存的工程依赖", "Sync saved project dependencies")),
                Triple("build", text("构建检查", "Build checks"), text("执行当前产品的构建检查", "Run checks for the current product"))
            ).forEach { (id, title, description) ->
                page.add(fullWidth(JPanel(BorderLayout(0, JBUI.scale(4))).apply {
                    isOpaque = false; border = JBUI.Borders.empty(8, 0)
                    add(actions(WorkbenchStyles.button(title, "ohmate.settings-tool-$id") { toolAction(id) }), BorderLayout.NORTH)
                    add(WorkbenchStyles.note(description), BorderLayout.CENTER)
                }))
            }
            page.add(actions(
                WorkbenchStyles.button(text("恢复接入", "Recover integration"), "ohmate.settings-tool-recover") { toolAction("recover") },
                WorkbenchStyles.button(text("撤销接入", "Remove integration"), "ohmate.settings-tool-remove") { toolAction("remove") },
                WorkbenchStyles.button(text("仅移除 Kit", "Remove Kit only"), "ohmate.settings-tool-kit-remove") { toolAction("kit-remove") },
                WorkbenchStyles.button(text("导出接入包", "Export bundle"), "ohmate.settings-tool-bundle") { toolAction("bundle") }
            ))
        }
        contextSection("memory", text("记忆", "Memory"), text("工程记忆", "Project memory"), memoryEnabled, memorySummary, memory)
        contextSection("rules", text("规则", "Rules"), text("工程规则", "Project rules"), rulesEnabled, rulesSummary, rules)
        section("about", text("关于", "About"), text("关于 OHMate", "About OHMate")) { page ->
            page.add(bundleVersion); gap(page)
            page.add(WorkbenchStyles.note(text("面向 HarmonyOS 工程的本地质量工作台。",
                "A local quality workbench for HarmonyOS projects."))); gap(page); gap(page)
            page.add(WorkbenchStyles.label(text("运行状态", "Runtime"), 0, true)); gap(page)
            page.add(coreSummary); gap(page)
            page.add(bundleIdentity); gap(page)
            page.add(actions(WorkbenchStyles.button(text("重新连接", "Reconnect"), "ohmate.settings-tool-reconnect") { toolAction("reconnect") }))
            gap(page); gap(page)
            page.add(WorkbenchStyles.label(text("随插件提供", "Included with the plugin"), 0, true)); gap(page)
            page.add(WorkbenchStyles.note(text("质量扫描 · 组件文档 · Crash 事实分析\n工程配置 · 质量接入 · 构建检查\nCore 已内置，无需单独安装。",
                "Quality scans · Component docs · Crash fact analysis\nProject context · Quality integration · Build checks\nCore is embedded; no separate installation."))); gap(page); gap(page)
            page.add(WorkbenchStyles.label(text("数据与配置", "Data & configuration"), 0, true)); gap(page)
            page.add(WorkbenchStyles.note(text("报告、规则和记忆保存在本机。支持数字回环模型或显式选择 DeepSeek 官方服务。\n工程策略：ohmate.config.json5\n模型/记忆/规则：.ohmate/agent/config.json\n任务记录：.ohmate/agent/threads\n报告：.ohmate/runs\nSDK 和模型由宿主与本机工具提供。",
                "Reports and context are saved locally. Choose a loopback model or the official DeepSeek service explicitly.\nProject policy: ohmate.config.json5\nModels/context: .ohmate/agent/config.json\nTask journal: .ohmate/agent/threads\nReports: .ohmate/runs\nSDK and models are supplied by the host and local tools.")))
        }
        body.add(tabs, BorderLayout.CENTER)
        body.add(JPanel(BorderLayout()).apply {
            isOpaque = false; border = JBUI.Borders.empty(8, 0)
            add(error)
        }, BorderLayout.SOUTH)
        modelChoice.addActionListener {
            if (!loading) { restoreEditors(); refreshSummary() }
        }
        auto.addItemListener { if (!loading) change { automatic = auto.isSelected } }
        buildMode.addActionListener { if (!loading) change { buildMode = this@PreferencesPanel.buildMode.selectedItem.toString() } }
        debugKitRequest.addActionListener { if (!loading) change { debugKitRequest = this@PreferencesPanel.debugKitRequest.selectedItem.toString() } }
        memoryEnabled.addItemListener { if (!loading) change { memoryEnabled = this@PreferencesPanel.memoryEnabled.isSelected } }
        rulesEnabled.addItemListener { if (!loading) change { rulesEnabled = this@PreferencesPanel.rulesEnabled.isSelected } }
        load(OhmatePreferences.Options())
    }

    private fun check(label: String, id: String) = object : JCheckBox(label) {
        override fun updateUI() { super.updateUI(); font = WorkbenchStyles.font(11.5f) }
    }.apply {
        name = id; isOpaque = false; font = WorkbenchStyles.font(11.5f)
    }
    private fun editor(id: String, hint: String) = object : JBTextArea(8, 0) {
        override fun updateUI() { super.updateUI(); font = WorkbenchStyles.font(12f) }
    }.apply {
        name = id; lineWrap = true; wrapStyleWord = true; font = WorkbenchStyles.font(12f)
        emptyText.text = hint; background = WorkbenchStyles.canvas; foreground = WorkbenchStyles.text
        border = JBUI.Borders.empty(6, 8)
    }
    private fun fullWidth(component: JComponent) = object : JPanel(BorderLayout()) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply {
        isOpaque = false; alignmentX = 0f; add(component)
    }
    private fun actions(vararg buttons: JButton) = object : JPanel(WrapLayout()) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    }.apply { isOpaque = false; alignmentX = 0f; buttons.forEach(::add) }
    private fun gap(panel: JPanel) { panel.add(Box.createVerticalStrut(JBUI.scale(8))) }
    private fun section(id: String, tab: String, heading: String, action: JButton? = null, configure: (JPanel) -> Unit) {
        val page = WorkbenchScrollPanel().apply {
            name = "ohmate.settings-section-$id"; isOpaque = false
            layout = BoxLayout(this, BoxLayout.Y_AXIS); border = JBUI.Borders.empty(14, 0, 12, 4)
            add(fullWidth(JPanel(BorderLayout(JBUI.scale(8), 0)).apply {
                isOpaque = false
                add(WorkbenchStyles.label(heading, 0, true), BorderLayout.CENTER)
                action?.let { add(WorkbenchStyles.centered(it), BorderLayout.EAST) }
            })); gap(this)
            configure(this); add(Box.createVerticalGlue())
            components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
        }
        sections[id] = tabs.tabCount
        tabs.addTab(tab, JBScrollPane(page).apply {
            name = "ohmate.settings-scroll-$id"; border = JBUI.Borders.empty()
            viewport.isOpaque = false; isOpaque = false
            horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
        })
    }
    private fun contextSection(id: String, tab: String, title: String, enabled: JCheckBox, preview: JTextArea, editor: JBTextArea) {
        section(id, tab, title) { page ->
            page.add(WorkbenchStyles.note(if (id == "memory")
                text("记录工程背景、约定与长期偏好，供所选模型参考。",
                    "Project background, conventions and preferences for the selected model.")
                else text("为模型建议补充工程约束，不改变确定性质量检查。",
                    "Project constraints for local suggestions. Deterministic quality checks are unchanged."))); gap(page)
            page.add(enabled); gap(page)
            page.add(fullWidth(WorkbenchSurface(8).apply {
                layout = BoxLayout(this, BoxLayout.Y_AXIS)
                add(preview); gap(this)
                add(actions(WorkbenchStyles.button(text("编辑内容", "Edit content"), "ohmate.settings-$id-edit") {
                    editContext(id, title, editor)
                }, WorkbenchStyles.button(text("复核版本", "Review version"), "ohmate.settings-$id-review") {
                    toolAction("$id-review")
                }))
                components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
            }))
            gap(page); page.add(WorkbenchStyles.note(text(
                "仅保存在当前工程 · 最多 16 KiB · 确认后自动保存",
                "This project only · Up to 16 KiB · Saved on confirmation")))
            if (id == "memory") page.add(actions(WorkbenchStyles.button(text("改进候选", "Candidates"), "ohmate.settings-evolution") {
                toolAction("evolution")
            }))
        }
    }
    fun focusSection(id: String) {
        val select = { sections[id]?.let { tabs.selectedIndex = it }; Unit }
        if (SwingUtilities.isEventDispatchThread()) select() else SwingUtilities.invokeLater(select)
    }
    private fun selectedModel() = modelChoice.selectedItem as? OhmatePreferences.ModelOptions

    private fun change(update: OhmatePreferences.Options.() -> Unit) {
        runCatching { persist(state.snapshot().apply(update)) }.onFailure { showFailure(it) }
    }
    private var saving = false
    private fun showFailure(failure: Throwable) {
        error.text = validationMessage(failure); error.isVisible = true; revalidate()
    }
    private fun persist(candidate: OhmatePreferences.Options): java.util.concurrent.CompletableFuture<OhmatePreferences.Options> {
        check(!saving) { "CONFIG_BUSY" }
        state.commit(candidate)
        saving = true
        val completion = java.util.concurrent.CompletableFuture<OhmatePreferences.Options>()
        try {
            save(state.snapshot()).whenComplete { saved, failure ->
                SwingUtilities.invokeLater {
                    saving = false
                    if (failure == null) { state.load(saved); error.text = ""; completion.complete(saved) }
                    else { showFailure(failure); completion.completeExceptionally(failure) }
                    refresh()
                }
            }
        } catch (failure: Throwable) {
            saving = false; showFailure(failure); completion.completeExceptionally(failure)
        }
        return completion
    }
    fun saveDraft() { runCatching { persist(state.snapshot()) }.onFailure { showFailure(it) } }
    private fun restoreEditors() {
        val options = state.snapshot()
        val selected = options.models.firstOrNull { it.id == selectedModel()?.id }
        node.text = options.nodePath; modelName.text = selected?.name ?: ""
        endpoint.text = selected?.endpoint ?: ""; model.text = selected?.model ?: ""
        activeModel.isSelected = selected != null && selected.id == options.activeModelId
        memory.text = options.memory; rules.text = options.rules
    }
    private fun refresh() {
        val selectedId = selectedModel()?.id
        val options = state.snapshot()
        loading = true
        try {
            modelChoice.removeAllItems(); options.models.forEach(modelChoice::addItem)
            modelChoice.selectedItem = options.models.firstOrNull { it.id == selectedId }
                ?: options.activeModel() ?: options.models.firstOrNull()
            auto.isSelected = options.automatic; memoryEnabled.isSelected = options.memoryEnabled; rulesEnabled.isSelected = options.rulesEnabled
            buildMode.selectedItem = options.buildMode; debugKitRequest.selectedItem = options.debugKitRequest
            restoreEditors()
        } finally { loading = false }
        refreshSummary()
    }
    fun resources(identity: com.google.gson.JsonObject?, failure: String?) {
        bundleVersion.text = identity?.get("version")?.asString ?: text("资源不可用", "Resources unavailable")
        bundleIdentity.text = if (identity == null) failure ?: text("资源未核验", "Resources not checked")
        else text("内嵌资源校验通过", "Embedded resources verified") + "\nManifest SHA256: ${identity.get("manifestHash").asString}\n" +
            identity.getAsJsonObject("resources").entrySet().joinToString("\n") { "${it.key}\n${it.value.asString}" }
        revalidate(); repaint()
    }
    private fun refreshSummary() {
        val options = state.snapshot()
        val active = options.activeModel()?.name ?: text("不使用模型", "Disabled")
        summary.text = if (options.models.isEmpty()) text("暂无模型。扫描和组件文档仍可使用。",
            "No models. Scans and component docs remain available.")
        else text("${options.models.size}/16 个模型 · 当前：$active", "${options.models.size}/16 models · Active: $active")
        renderModels(options)
        nodeSummary.text = if (options.nodePath.isEmpty()) text("Node 路径：自动发现", "Node path: Auto-detect")
            else text("Node 路径：${options.nodePath}", "Node path: ${options.nodePath}")
        fun contextSummary(value: String) = if (value.isEmpty()) text("尚未填写内容", "No content yet")
            else value.take(600) + (if (value.length > 600) "…" else "") + "\n\n" +
                text("${value.toByteArray(Charsets.UTF_8).size} / 16384 字节", "${value.toByteArray(Charsets.UTF_8).size} / 16384 bytes")
        memorySummary.text = contextSummary(options.memory) + contextStatus(options, "memory")
        rulesSummary.text = contextSummary(options.rules) + contextStatus(options, "rules")
        addModelButton.isEnabled = options.models.size < 16
        disableModelButton.isVisible = options.activeModelId.isNotEmpty()
        error.isVisible = error.text.isNotEmpty()
        revalidate(); repaint()
    }
    private fun contextStatus(options: OhmatePreferences.Options, kind: String): String {
        val view = options.contextStatus?.getAsJsonObject("contexts")?.getAsJsonObject(kind) ?: return ""
        val label = when (view.get("status")?.asString) {
            "active" -> text("有效 · 下一次请求使用", "Valid · Used on next request")
            "disabled" -> text("已关闭 · 保留原文", "Disabled · Text retained")
            "needs-review" -> text("需要复核 · 暂不注入", "Needs review · Not injected")
            else -> text("未填写", "Empty")
        }
        val metadata = view.get("metadata")?.takeUnless { it.isJsonNull }?.asJsonObject
        val details = metadata?.let { m ->
            "\n" + text("版本：", "Version: ") + m.get("version").asInt +
                "\n" + text("来源：", "Origin: ") + m.get("origin").asString +
                "\n" + text("工程身份：", "Project identity: ") + m.get("scope").asString +
                "\n" + text("更新：", "Updated: ") + m.get("updatedAt").asString +
                "\n" + text("来源任务：", "Source runs: ") + m.get("sourceRunIds").toString() +
                "\n" + text("适用版本：", "Applicability: ") + m.get("validFor").toString() +
                "\n" + text("来源文件：", "Source files: ") + m.get("sourceHashes").toString()
        } ?: ""
        val reasons = view.getAsJsonArray("reasons")?.joinToString(" / ") { it.asString } ?: ""
        return "\n\n$label" + (if (reasons.isNotEmpty()) "\n$reasons" else "") + details
    }
    private fun renderModels(options: OhmatePreferences.Options) {
        modelCards.removeAll()
        if (options.models.isEmpty()) {
            modelCards.add(WorkbenchStyles.note(text("还没有模型\n可新增本地模型或 DeepSeek，之后在输入区切换。",
                "No models yet\nAdd a local model or DeepSeek, then switch in the composer.")))
        }
        options.models.forEach { item ->
            val active = item.id == options.activeModelId
            modelCards.add(fullWidth(WorkbenchSurface(8).apply {
                name = "ohmate.settings-model-card-${item.id}"
                layout = BoxLayout(this, BoxLayout.Y_AXIS)
                add(QualityText(item.name, 12.5f, true).apply { foreground = WorkbenchStyles.text })
                gap(this)
                if (active) { add(WorkbenchStyles.tag(text("当前模型", "Active"))); gap(this) }
                val address = runCatching { OhmatePreferences.validate("", item.endpoint, item.model); item.endpoint }
                    .getOrElse { text("地址无效，请编辑", "Invalid endpoint. Please edit.") }
                add(WorkbenchStyles.note("${item.model}\n$address"))
                gap(this)
                add(actions(
                    WorkbenchStyles.button(if (active) text("使用中", "In use") else text("使用模型", "Use model"),
                        "ohmate.settings-model-use-${item.id}") { change { activeModelId = item.id } }.apply { isEnabled = !active },
                    WorkbenchStyles.button(text("编辑", "Edit"), "ohmate.settings-model-edit-${item.id}") { editModel(item.id) },
                    WorkbenchStyles.button(text("删除", "Delete"), "ohmate.settings-model-remove-${item.id}") {
                        change { models.removeIf { it.id == item.id }; if (activeModelId == item.id) activeModelId = "" }
                    }.apply { foreground = WorkbenchStyles.danger }
                ))
                components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
            }))
            modelCards.add(Box.createVerticalStrut(JBUI.scale(10)))
        }
    }
    fun runtimeStatus(value: String) {
        coreSummary.text = "$value\n" + text("Core 随 JAR 分发，首次使用会校验本地资源。",
            "Core ships in the JAR. Local resources are validated before use.")
    }

    private fun field(form: JPanel, label: String, editor: JTextField) {
        form.add(WorkbenchStyles.label(label, -1).apply { foreground = WorkbenchStyles.muted })
        form.add(Box.createVerticalStrut(JBUI.scale(4)))
        form.add(fullWidth(JPanel(BorderLayout()).apply { isOpaque = false; add(editor) }))
        editor.accessibleContext.accessibleName = label
        gap(form)
    }
    private fun dialogForm() = JPanel().apply {
        isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS); border = JBUI.Borders.empty(4)
    }
    private fun editModel(id: String?, deepSeek: Boolean = false) {
        if (dialogOpen) return
        if (id == null && state.snapshot().models.size >= 16) {
            error.text = text("最多配置 16 个模型", "Up to 16 models"); return
        }
        val options = state.snapshot()
        val item = options.models.firstOrNull { it.id == id }
        modelName.text = item?.name ?: if (deepSeek) "DeepSeek" else text("模型 ${options.models.size + 1}", "Model ${options.models.size + 1}")
        endpoint.text = item?.endpoint ?: if (deepSeek) "https://api.deepseek.com" else ""
        model.text = item?.model ?: if (deepSeek) "deepseek-flash" else ""
        activeModel.isSelected = item?.id == options.activeModelId || options.models.isEmpty()
        val form = dialogForm()
        field(form, text("显示名称", "Display name"), modelName)
        field(form, text("模型地址 · 本地 / DeepSeek", "Endpoint · Local / DeepSeek"), endpoint)
        field(form, text("模型 ID", "Model ID"), model)
        form.add(activeModel); gap(form)
        form.add(WorkbenchStyles.note(text("本地地址使用 127.0.0.1 / ::1。DeepSeek 仅允许 https://api.deepseek.com（可带 /v1）。\n凭据读取 DEEPSEEK_API_KEY，或 macOS 钥匙串 io.ohmate.deepseek / default；不要把 API key 填入此表单。选用后会发送脱敏上下文至 DeepSeek。",
            "Use 127.0.0.1 / ::1 locally, or https://api.deepseek.com (optional /v1).\nCredentials come from DEEPSEEK_API_KEY or macOS Keychain io.ohmate.deepseek / default. Do not enter an API key here. Selecting DeepSeek sends redacted context to its service.")))
        showEditor("model", if (id == null) text("添加模型", "Add model") else text("编辑模型", "Edit model"),
            form, modelName) {
            state.proposeModel(id, modelName.text, endpoint.text, model.text, activeModel.isSelected)
        }
        val edited = state.snapshot().models.firstOrNull { next ->
            if (id == null) options.models.none { it.id == next.id } else next.id == id
        }
        edited?.let { modelChoice.selectedItem = it }
    }
    private fun editNode() {
        if (dialogOpen) return
        node.text = state.snapshot().nodePath
        val form = dialogForm()
        field(form, text("Node 绝对路径", "Absolute Node path"), node)
        form.add(WorkbenchStyles.note(text("留空自动发现 Node 22+。",
            "Leave empty to discover Node 22+.")))
        showEditor("node", text("Node 路径", "Node path"), form, node) {
            state.snapshot().copy(nodePath = node.text)
        }
    }
    private fun editContext(id: String, title: String, editor: JBTextArea) {
        if (dialogOpen) return
        val options = state.snapshot()
        editor.text = if (id == "memory") options.memory else options.rules
        editor.accessibleContext.accessibleName = title
        val form = dialogForm()
        form.add(JBScrollPane(editor).apply {
            preferredSize = JBUI.size(420, 220)
            horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
        })
        gap(form); form.add(WorkbenchStyles.note(text("最多 16 KiB（UTF-8），取消不会修改内容。",
            "Up to 16 KiB (UTF-8). Cancel leaves the content unchanged.")))
        showEditor(id, title, form, editor) {
            state.snapshot().let { if (id == "memory") it.copy(memory = editor.text) else it.copy(rules = editor.text) }
        }
    }
    private fun showEditor(id: String, title: String, form: JPanel, focus: JComponent, candidate: () -> OhmatePreferences.Options) {
        if (dialogOpen) return
        dialogOpen = true
        try {
            val dialog = object : DialogWrapper(this@PreferencesPanel, true) {
                init {
                    this.title = title
                    setOKButtonText(text("保存", "Save")); setCancelButtonText(text("取消", "Cancel"))
                    form.name = "ohmate.settings-$id-dialog"; init()
                    rootPane.name = "ohmate.settings-dialog"
                    getButton(okAction)?.name = "ohmate.settings-dialog-confirm"
                    getButton(cancelAction)?.name = "ohmate.settings-dialog-cancel"
                }
                override fun createCenterPanel(): JComponent = form.apply {
                    components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
                    if (id != "memory" && id != "rules") preferredSize = Dimension(JBUI.scale(420), preferredSize.height)
                }
                override fun getPreferredFocusedComponent(): JComponent = focus
                override fun doOKAction() {
                    if (saving) return
                    val request = runCatching { persist(candidate()) }
                    if (request.isFailure) { setErrorText(validationMessage(request.exceptionOrNull()!!)); return }
                    isOKActionEnabled = false; cancelAction.isEnabled = false
                    request.getOrThrow().whenComplete { _, failure ->
                        if (failure == null) close(OK_EXIT_CODE)
                        else {
                            isOKActionEnabled = true; cancelAction.isEnabled = true
                            setErrorText(validationMessage(failure))
                        }
                    }
                }
                override fun doCancelAction() { if (!saving) super.doCancelAction() }
            }
            if (dialog.showAndGet()) error.text = ""
        } finally {
            dialogOpen = false; refresh()
        }
    }
    private fun validationMessage(failure: Throwable): String {
        val message = failure.cause?.message ?: failure.message ?: ""
        if ("CONFIG_CONFLICT" in message) return text("配置已被另一窗口更新；草稿已保留，请重新载入并比较。",
            "Settings changed in another window. Your draft is retained; reload and compare.")
        if ("CONFIG_BUSY" in message) return text("配置正在保存，请稍后重试。", "Settings are being saved. Try again shortly.")
        if ("CONFIG_NOT_READY" in message) return text("共享配置尚未加载，请检查 Core 连接。", "Shared settings are not loaded. Check Core.")
        if ("CONFIG_" in message) return text("配置未保存，草稿已保留。请检查配置文件或 Core 连接。",
            "Settings were not saved. Your draft is retained. Check the config file or Core connection.")
        return when (message) {
        "Node 请填写绝对路径或留空自动发现" -> text("Node 请填写绝对路径或留空自动发现", "Enter an absolute Node path or leave it empty.")
        "最多配置 16 个模型" -> text("最多配置 16 个模型", "Up to 16 models.")
        "模型标识不能重复" -> text("模型标识不能重复", "Model identifiers must be unique.")
        "请填写模型名称、地址与 ID" -> text("请填写模型名称、地址与 ID", "Enter a model name, endpoint and ID.")
        "模型地址只允许 127.0.0.1 或 ::1，无认证、查询或片段" ->
            text("模型地址只允许 127.0.0.1 或 ::1，无认证、查询或片段", "Use 127.0.0.1 or ::1, without credentials, query or fragment.")
        "请填写有效模型 ID" -> text("请填写有效模型 ID", "Enter a valid model ID.")
        "模型地址仅允许数字回环或 DeepSeek 官方 HTTPS，无认证、查询或片段" ->
            text("模型地址仅允许数字回环或 DeepSeek 官方 HTTPS，无认证、查询或片段",
                "Use a numeric loopback address or official DeepSeek HTTPS without credentials, query or fragment.")
        "活动模型不存在，请重新选择" -> text("活动模型不存在，请重新选择", "Select an existing active model.")
        "记忆和规则每项最多 16 KiB" -> text("记忆和规则每项最多 16 KiB", "Memory and rules are limited to 16 KiB each.")
        "记忆和规则含无效字符" -> text("记忆和规则含无效字符", "Memory or rules contain an invalid character.")
        "模型名称、地址与 ID 不能含控制字符" ->
            text("模型名称、地址与 ID 不能含控制字符", "Model fields must not contain control characters.")
        "模型不存在，请重新选择" -> text("模型不存在，请重新选择", "Select an existing model.")
        else -> WorkbenchText.localize(text("配置无效或保存失败，草稿已保留", "Invalid settings or save failed. Your draft is retained."))
        }
    }

    fun load(options: OhmatePreferences.Options) {
        if (saving) return
        state.load(options); error.text = ""; refresh()
    }
    fun draft(): OhmatePreferences.Options = state.snapshot()
    fun dirty(): Boolean = state.dirty()
}
