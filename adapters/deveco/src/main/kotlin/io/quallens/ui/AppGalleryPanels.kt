package io.quallens.ui

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.intellij.ui.components.JBList
import com.intellij.ui.components.JBTextField
import com.intellij.util.ui.JBUI
import io.quallens.service.QualityTask
import java.awt.BorderLayout
import java.awt.event.MouseAdapter
import java.awt.event.MouseEvent
import java.nio.file.Path
import java.nio.file.Files
import javax.swing.*
import javax.swing.text.DefaultCaret
import javax.swing.event.DocumentEvent
import javax.swing.event.DocumentListener

/** 材料路径只是本轮输入，不修改 AGC 或工程配置；空值使用工程审核配置。 */
class AppGalleryFormPanel @JvmOverloads constructor(private val start: (JsonObject) -> Unit, back: () -> Unit,
                                                   rules: () -> Unit, private val projectRoot: String = "") :
    WorkbenchPage("appgallery-form", "quallens.appgallery-form-scroll") {
    val metadata = JBTextField().apply { name = "quallens.appgallery-metadata" }
    val policy = JBTextField().apply { name = "quallens.appgallery-policy" }
    val portfolio = JBTextField().apply { name = "quallens.appgallery-portfolio" }
    val screenshots: JTextArea = QualityText("", 11f).apply { isEditable = true; rows = 3; name = "quallens.appgallery-screenshots" }
    val aiReview = JCheckBox(WorkbenchKit.text("本轮增加 AI 语义复核", "Add AI semantic review")).apply {
        isOpaque = false; name = "quallens.appgallery-ai"; isSelected = false; font = WorkbenchStyles.font(11f)
    }
    private var aiUsable = false
    private val message = WorkbenchKit.description("")
    private val startButton = WorkbenchStyles.primary(WorkbenchStyles.button(
        WorkbenchKit.text("开始本地预检", "Start local precheck"), "quallens.appgallery-start") {
        runCatching { start(input()) }.onFailure {
            message.text = it.message ?: WorkbenchKit.text("输入无效，材料路径已保留", "Invalid input; paths preserved")
        }
    })
    init {
        column.add(WorkbenchKit.title(WorkbenchKit.text("上架审核", "AppGallery review")))
        column.add(WorkbenchKit.description(WorkbenchKit.text(
            "依据项目实际代码与配置进行定向分析，区分符合、不符合与缺失的校验点。",
            "Review actual project code and configuration, with matched checks, mismatches and missing validations.")))
        column.add(WorkbenchKit.description(WorkbenchKit.text(
            "检查范围：整个工程。材料选填，仅在对应能力或配置已存在时提示必要核验。",
            "Scope: whole project. Materials are optional; validations follow the capabilities and configuration found.")))
        val materials = WorkbenchKit.vertical().apply { border = JBUI.Borders.empty(10, 12) }
        fun field(label: String, hint: String, input: JComponent, directory: Boolean = false) {
            materials.add(WorkbenchKit.label(label, 10.5f, true, WorkbenchStyles.text))
            materials.add(WorkbenchKit.gap(4))
            input.accessibleContext.accessibleName = label; input.toolTipText = hint
            if (input is JBTextField) input.emptyText.text = hint
            materials.add(object : JPanel(BorderLayout(JBUI.scale(6), 0)) {
                override fun getMaximumSize() = java.awt.Dimension(Int.MAX_VALUE, preferredSize.height)
                override fun getMinimumSize() = java.awt.Dimension(0, preferredSize.height)
            }.apply {
                isOpaque = false
                val field = WorkbenchSurface(10).apply {
                    layout = BorderLayout(); background = WorkbenchStyles.card; border = JBUI.Borders.empty(6, 8)
                    input.isOpaque = false; input.border = JBUI.Borders.empty(2)
                    add(if (input is JTextArea) com.intellij.ui.components.JBScrollPane(input).apply {
                        border = JBUI.Borders.empty(); viewport.isOpaque = false; isOpaque = false
                        preferredSize = JBUI.size(100, 72)
                    } else input, BorderLayout.CENTER)
                }
                add(field, BorderLayout.CENTER)
                add(WorkbenchStyles.button(WorkbenchKit.text("选择", "Browse"), "${input.name}-choose") {
                    runCatching {
                        require(projectRoot.isNotBlank()) { "工程路径不可用" }
                        val root = Path.of(projectRoot).toRealPath()
                        val picker = JFileChooser(root.toFile()).apply {
                            fileSelectionMode = if (directory) JFileChooser.FILES_AND_DIRECTORIES else JFileChooser.FILES_ONLY
                        }
                        if (picker.showOpenDialog(this@AppGalleryFormPanel) == JFileChooser.APPROVE_OPTION) {
                            val path = picker.selectedFile.toPath().toAbsolutePath().normalize()
                            require(path.startsWith(root) && path.toRealPath().startsWith(root) && !Files.isSymbolicLink(path)) { "请选择工程内普通文件或目录" }
                            val relative = root.relativize(path).toString().replace('\\', '/')
                            if (input is JTextField) input.text = relative
                            else if (input is JTextArea) input.text = (input.text.lines() + relative).filter { it.isNotBlank() }.distinct().joinToString("\n")
                        }
                    }.onFailure { message.text = it.message ?: "文件选择失败，输入已保留" }
                }, BorderLayout.EAST)
            })
            materials.add(WorkbenchKit.gap(4)); materials.add(WorkbenchKit.description(hint)); materials.add(WorkbenchKit.gap(12))
        }
        column.add(WorkbenchKit.gap(12)); column.add(WorkbenchKit.section(WorkbenchKit.text("审核材料 · 选填", "Review materials · optional")))
        field(WorkbenchKit.text("AGC 元数据", "AGC metadata"), "JSON / JSON5 · review/metadata.json", metadata)
        field(WorkbenchKit.text("隐私政策", "Privacy policy"), "MD / HTML / TXT · review/privacy.md", policy)
        field(WorkbenchKit.text("同开发者应用清单", "Developer app portfolio"), "JSON / JSON5 · review/portfolio.json", portfolio)
        field(WorkbenchKit.text("截图文件或目录", "Screenshot files or folders"),
            WorkbenchKit.text("每行一个工程内相对路径，最多 20 项", "One project-relative path per line, up to 20"), screenshots, true)
        column.add(WorkbenchKit.card(materials))
        column.add(WorkbenchKit.gap(12)); column.add(WorkbenchKit.section(WorkbenchKit.text("检查方式", "Review mode")))
        column.add(WorkbenchKit.card(WorkbenchKit.vertical(
            WorkbenchKit.label(WorkbenchKit.text("本地规则 · 默认开启", "Local rules · always enabled"), 11f, true, WorkbenchStyles.text),
            WorkbenchKit.description(WorkbenchKit.text("检查配置、权限、文本和素材线索，断网可用。", "Check configuration, permissions, text and asset clues offline.")),
            WorkbenchKit.gap(8), aiReview, message,
            WorkbenchKit.description(WorkbenchKit.text(
                "启用后，向当前模型发送候选摘要和限长脱敏文本线索；AI 结论单独展示，不替代本地事实。",
                "When enabled, send candidate summaries and bounded redacted text clues to the active model. AI conclusions are shown separately."))).apply {
            border = JBUI.Borders.empty(10, 12)
        }))
        column.add(WorkbenchKit.gap(8))
        column.add(WorkbenchKit.description(WorkbenchKit.text(
            "材料路径留空时沿用工程审核配置。源码按已保存内容检查，配置采用当前编辑器快照。",
            "Empty paths use project review configuration. Source is read from saved files; configuration uses current editor snapshots.")))
        column.add(WorkbenchKit.gap(12)); column.add(startButton)
        column.add(WorkbenchKit.link(WorkbenchKit.text("查看审核规则与来源", "Review rules and sources"), "quallens.appgallery-rules", rules))
        column.add(WorkbenchKit.link(WorkbenchKit.text("返回", "Back"), "quallens.appgallery-back", back))
        aiReview.addActionListener { updateStart() }
    }
    fun input(): JsonObject = JsonObject().apply {
        listOf("metadata" to metadata.text, "privacyPolicy" to policy.text, "portfolio" to portfolio.text).forEach { (key, value) ->
            if (value.isNotBlank()) addProperty(key, value.trim())
        }
        val paths = screenshots.text.lines().map { it.trim() }.filter { it.isNotEmpty() }
        require(paths.size <= 20) { "截图路径最多20项" }
        val all = listOf(metadata.text, policy.text, portfolio.text).map { it.trim() }.filter { it.isNotEmpty() } + paths
        require(all.all(TaskCommand::validReference)) { "材料必须为工程内相对路径，不接受上级路径或绝对路径" }
        if (paths.isNotEmpty()) add("screenshots", JsonArray().apply { paths.forEach { add(it) } })
        addProperty("aiReview", aiReview.isSelected && aiUsable)
    }
    fun update(aiConfigured: Boolean, aiEnabled: Boolean) {
        message.text = if (aiConfigured && aiEnabled) WorkbenchKit.text("AI 可选；由本轮开关控制。", "AI is optional for this run.")
            else WorkbenchKit.text("AI 不可用：请在设置中选择模型，并开启任务 AI 辅助。", "Select a model and enable task AI assistance in Settings.")
        aiUsable = aiConfigured && aiEnabled
        aiReview.isEnabled = aiUsable
        // 保留用户勾选；不可用时本轮不发送 AI 请求，避免刷新时静默丢失选择。
        updateStart()
    }
    private fun updateStart() {
        startButton.text = if (aiReview.isSelected && aiUsable) WorkbenchKit.text("本地预检 + AI 复核", "Local precheck + AI review")
            else WorkbenchKit.text("开始本地预检", "Start local precheck")
        startButton.accessibleContext.accessibleName = startButton.text
    }
}

/** 三类结果按实际触发项展示；候选与本地事实明确区分，旧归档仍可读。 */
class AppGalleryResultPanel(private val open: (FindingRow) -> Unit, export: () -> Unit, retry: () -> Unit,
                          full: () -> Unit, back: () -> Unit) :
    WorkbenchPage("appgallery-result", "quallens.appgallery-result-scroll") {
    val summary: JTextArea = WorkbenchKit.label("", 11f, false, WorkbenchStyles.text).apply { name = "quallens.appgallery-summary" }
    private val coverage = QualityText("", 10.5f).apply { name = "quallens.appgallery-coverage" }
    private val details = QualityText("", 10.5f).apply { name = "quallens.appgallery-gaps" }
    private val itemDetail = QualityText("", 10.5f).apply {
        name = "quallens.appgallery-item-detail"; foreground = WorkbenchStyles.text
        isFocusable = true
    }
    private val itemTitle = WorkbenchKit.label("", 12f, true, WorkbenchStyles.text).apply { name = "quallens.appgallery-item-title" }
    private val empty = WorkbenchKit.label("", 10.5f)
    private val count = WorkbenchKit.label("", 9.5f)
    private val aiDetails = WorkbenchHtmlPane().apply { name = "quallens.appgallery-ai-details"; isOpaque = false }
    val category = JComboBox(arrayOf("all", "nonCompliant", "missing", "compliant"))
        .apply { name = "quallens.appgallery-category" }
    val search = JBTextField().apply {
        name = "quallens.appgallery-search"; emptyText.text = WorkbenchKit.text("搜索规则、问题或文件", "Search rules, issues or files")
    }
    val dimension = JComboBox(arrayOf("全部维度", "value", "homogeneity", "user-rights", "app-info", "privacy", "release", "assets"))
        .apply { name = "quallens.appgallery-dimension" }
    val detector = JComboBox(arrayOf("全部方法", "static", "heuristic", "metadata", "manual", "ai"))
        .apply { name = "quallens.appgallery-detector" }
    val findings = JBList(DefaultListModel<JsonObject>()).apply {
        name = "quallens.appgallery-findings"; selectionMode = ListSelectionModel.SINGLE_SELECTION
    }
    private var rows: List<FindingRow> = emptyList()
    private var items: List<JsonObject> = emptyList()
    private var reportIdentity: String? = null
    private var shown = 5
    private val more = WorkbenchKit.link(WorkbenchKit.text("显示更多", "Show more"), "quallens.appgallery-more") { shown += 20; filter(false) }
    private val jump = WorkbenchStyles.button(WorkbenchKit.text("查看代码与完整证据", "Open code and evidence"), "quallens.appgallery-detail") {
        selectedFinding()?.let(open)
    }
    private fun string(item: JsonObject?, key: String) = item?.get(key)?.takeUnless { it.isJsonNull }?.asString.orEmpty()
    private fun selectedFinding(): FindingRow? {
        val ids = findings.selectedValue?.getAsJsonArray("findingIds")?.map { it.asString }.orEmpty()
        return rows.firstOrNull { string(it.finding, "id") in ids }
    }
    private fun label(value: String?) = when (value) {
        "全部维度" -> WorkbenchKit.text("全部维度", "All dimensions")
        "全部方法" -> WorkbenchKit.text("全部方法", "All methods")
        "value" -> WorkbenchKit.text("应用价值", "App value"); "homogeneity" -> WorkbenchKit.text("同质化", "Similarity")
        "user-rights" -> WorkbenchKit.text("用户权益", "User rights"); "app-info" -> WorkbenchKit.text("应用信息", "App info")
        "privacy" -> WorkbenchKit.text("隐私合规", "Privacy"); "release" -> WorkbenchKit.text("发布流程", "Release")
        "assets" -> WorkbenchKit.text("素材", "Assets"); "static" -> WorkbenchKit.text("静态", "Static")
        "heuristic" -> WorkbenchKit.text("候选线索", "Candidate"); "metadata" -> WorkbenchKit.text("元数据", "Metadata")
        "manual" -> WorkbenchKit.text("人工", "Manual"); "ai" -> WorkbenchKit.text("AI 复核", "AI review")
        "checked" -> "已检查"; "partial" -> "部分检查"; "disabled" -> "关闭"
        "completed" -> "已执行"; "unavailable" -> "不可用"; "failed" -> "失败"; "invalid" -> "响应无效"
        "timeout" -> "超时"; "cancelled" -> "已取消"
        "skipped" -> WorkbenchKit.text("未触发", "Not triggered"); "all" -> WorkbenchKit.text("全部结果", "All results")
        "nonCompliant" -> WorkbenchKit.text("不符合项（含候选）", "Mismatches / candidates")
        "missing" -> WorkbenchKit.text("缺失项", "Missing"); "compliant" -> WorkbenchKit.text("符合项", "Matched")
        else -> value.orEmpty()
    }
    init {
        // 动态标题同样是 JTextArea；默认光标策略会把长报告自动滚到选中项说明。
        listOf(summary, coverage, details, itemDetail, itemTitle, empty, count).forEach {
            (it.caret as? DefaultCaret)?.updatePolicy = DefaultCaret.NEVER_UPDATE
        }
        fill(WorkbenchKit.breadcrumb(WorkbenchKit.text("上架预检", "AppGallery precheck")),
            WorkbenchKit.title(WorkbenchKit.text("项目上架预检", "Project precheck")),
            WorkbenchKit.gap(4), summary,
            WorkbenchKit.gap(8), WorkbenchKit.label(WorkbenchKit.text(
                "符合项仅代表所列本地校验点匹配。候选、人工核验和实际提审分别确认。",
                "Matched checks cover only the listed local facts. Candidates, runtime behavior and store review need separate verification."), 9.5f),
            WorkbenchKit.gap(12), WorkbenchStyles.searchField(search),
            WorkbenchKit.gap(4), WorkbenchStyles.actions(category, dimension, detector),
            WorkbenchKit.gap(8), count, findings, empty, more,
            WorkbenchKit.gap(10), WorkbenchKit.card(WorkbenchKit.vertical(itemTitle, WorkbenchKit.gap(6), itemDetail, jump).apply {
                border = JBUI.Borders.empty(10, 12)
            }),
            WorkbenchKit.disclosure(WorkbenchKit.text("AI 复核范围与结论", "AI review scope and conclusions"), "",
                "quallens.appgallery-ai-disclosure", aiDetails),
            WorkbenchKit.gap(12), WorkbenchKit.actionGrid(
                WorkbenchStyles.primary(WorkbenchStyles.button(WorkbenchKit.text("导出报告", "Export report"), "quallens.appgallery-export", export)),
                WorkbenchStyles.button(WorkbenchKit.text("重新检查", "Run again"), "quallens.appgallery-retry", retry)),
            WorkbenchKit.link(WorkbenchKit.text("完整报告与证据", "Full report and evidence"), "quallens.appgallery-full", full),
            WorkbenchKit.disclosure(WorkbenchKit.text("覆盖与输入限制", "Coverage and input limits"), "", "quallens.appgallery-technical",
                WorkbenchKit.vertical(coverage, details)),
            WorkbenchKit.link(WorkbenchKit.text("返回", "Back"), "quallens.appgallery-result-back", back))
        category.addActionListener { filter() }
        dimension.addActionListener { filter() }; detector.addActionListener { filter() }
        search.document.addDocumentListener(object : DocumentListener {
            override fun insertUpdate(e: DocumentEvent) = filter()
            override fun removeUpdate(e: DocumentEvent) = filter()
            override fun changedUpdate(e: DocumentEvent) = filter()
        })
        listOf(category, dimension, detector).forEach { combo ->
            combo.renderer = ListCellRenderer { _, value, _, selected, _ -> JLabel(label(value)).apply {
                isOpaque = true; background = if (selected) WorkbenchStyles.selection else WorkbenchStyles.surface
                foreground = WorkbenchStyles.text; font = WorkbenchStyles.font(10f); border = JBUI.Borders.empty(4, 6)
            } }
            combo.font = WorkbenchStyles.font(10f)
            combo.accessibleContext.accessibleName = when (combo) {
                category -> WorkbenchKit.text("结果分类", "Result category")
                dimension -> WorkbenchKit.text("审核维度", "Review dimension")
                else -> WorkbenchKit.text("检测方法", "Detection method")
            }
        }
        findings.cellRenderer = ListCellRenderer { _, item, _, selected, focused ->
            JLabel("${string(item, "ruleId")} · ${string(item, "title")}").apply {
                isOpaque = true; background = if (selected) WorkbenchStyles.selection else WorkbenchStyles.surface
                foreground = WorkbenchStyles.text; font = WorkbenchStyles.font(10.5f, selected)
                icon = WorkbenchIcons.get(when (string(item, "category")) {
                    "compliant" -> "check"; "nonCompliant" -> "alert"; else -> "info"
                }, 13, when (string(item, "category")) {
                    "compliant" -> WorkbenchStyles.success; "nonCompliant" -> WorkbenchStyles.danger; else -> WorkbenchStyles.warning
                })
                border = if (focused) BorderFactory.createCompoundBorder(BorderFactory.createLineBorder(WorkbenchStyles.accent),
                    JBUI.Borders.empty(7, 8)) else JBUI.Borders.empty(8, 9)
                toolTipText = string(item, "reason")
            }
        }
        findings.addListSelectionListener { if (!it.valueIsAdjusting) selection() }
        findings.addMouseListener(object : MouseAdapter() {
            override fun mouseClicked(e: MouseEvent) { if (e.clickCount == 2) selectedFinding()?.let(open) }
        })
        findings.inputMap.put(KeyStroke.getKeyStroke("ENTER"), "open-evidence")
        findings.actionMap.put("open-evidence", object : AbstractAction() {
            override fun actionPerformed(e: java.awt.event.ActionEvent) { selectedFinding()?.let(open) }
        })
        selection()
    }
    private fun selection() {
        val item = findings.selectedValue
        itemTitle.text = item?.let { "${label(string(it, "category"))} · ${string(it, "title")}" }.orEmpty()
        val certainty = when (string(item, "certainty")) {
            "candidate" -> WorkbenchKit.text("候选，需人工确认", "Candidate, needs review")
            "confirmed" -> WorkbenchKit.text("本地事实已确认", "Local fact checked")
            else -> WorkbenchKit.text("待核验，不表示功能不存在", "Unverified, not proof of absent functionality")
        }
        itemDetail.text = if (item == null) "" else
            "$certainty\n\n${WorkbenchKit.text("问题 / 匹配说明", "Issue / match")}\n${string(item, "reason")}\n\n" +
            "${WorkbenchKit.text("整改建议", "Suggested action")}\n${string(item, "suggestion")}\n\n" +
            "${WorkbenchKit.text("证据", "Evidence")}\n${item.getAsJsonArray("evidenceRefs")?.joinToString("\n") { it.asString }.orEmpty()}"
        jump.isEnabled = selectedFinding() != null
        itemTitle.isVisible = item != null; itemDetail.isVisible = item != null; jump.isVisible = selectedFinding() != null
        revalidate(); repaint()
    }
    private fun filter(reset: Boolean = true) {
        if (reset) shown = 5
        val list = findings.model as DefaultListModel<JsonObject>
        list.clear()
        val query = search.text.trim()
        val filtered = items.filter { item ->
            (category.selectedIndex == 0 || string(item, "category") == category.selectedItem) &&
            (dimension.selectedIndex == 0 || string(item, "dimension") == dimension.selectedItem) &&
            (detector.selectedIndex == 0 || string(item, "detector") == detector.selectedItem) &&
            (query.isEmpty() || item.toString().contains(query, ignoreCase = true))
        }
        filtered.take(shown).forEach(list::addElement)
        if (!list.isEmpty) findings.selectedIndex = 0
        empty.text = WorkbenchKit.text("当前筛选下没有结果。可切换分类或清除搜索。", "No matches. Change the category or clear the search.")
        empty.isVisible = filtered.isEmpty(); more.isVisible = filtered.size > shown
        count.text = WorkbenchKit.text("显示 ${list.size()} / ${filtered.size} 项", "Showing ${list.size()} / ${filtered.size} items")
        findings.isVisible = !list.isEmpty
        selection()
    }
    fun setReport(task: QualityTask?, view: ReportView?) {
        val run = view?.report ?: task?.result
        val identity = string(run, "runId")
        val newReport = identity.isNotEmpty() && identity != reportIdentity
        reportIdentity = identity
        val data = run?.getAsJsonObject("data")
        rows = view?.rows.orEmpty()
        val results = data?.getAsJsonObject("results")
        items = if (results != null) listOf("nonCompliant", "missing", "compliant").flatMap { key ->
            results.getAsJsonArray(key)?.map { it.asJsonObject.deepCopy().apply { addProperty("category", key) } }.orEmpty()
        } else rows.map { row ->
            // 历史报告没有三类投影，保留风险阅读，不能补造历史符合项。
            val c = row.finding.getAsJsonObject("compliance")
            JsonObject().apply {
                addProperty("category", "nonCompliant"); addProperty("ruleId", string(row.finding, "ruleId"))
                addProperty("title", WorkbenchText.finding(row.finding, "message"))
                addProperty("reason", WorkbenchText.finding(row.finding, "message"))
                addProperty("suggestion", WorkbenchText.finding(row.finding, "suggestion"))
                addProperty("dimension", string(c, "dimension")); addProperty("detector", string(c, "detector"))
                addProperty("certainty", if (string(c, "detector") in listOf("heuristic", "ai")) "candidate" else "confirmed")
                add("findingIds", JsonArray().apply { add(string(row.finding, "id")) })
                add("evidenceRefs", row.finding.getAsJsonArray("evidence")?.deepCopy() ?: JsonArray())
            }
        }
        filter()
        if (data == null) {
            summary.text = task?.message?.ifBlank { "尚无审核结果" } ?: "尚无审核结果"
            coverage.text = ""; details.text = ""; return
        }
        val counts = data.getAsJsonObject("summary")
        val ai = data.getAsJsonObject("ai")
        val assessments = ai?.getAsJsonArray("assessments")
        aiDetails.text = WorkbenchStyles.html(TaskCommand.markdown(buildString {
            append(WorkbenchKit.text("AI 状态", "AI status")).append("：").append(label(string(ai, "status"))).append("\n\n")
            append(WorkbenchKit.text("请求复核", "Requested")).append(" ${ai?.getAsJsonArray("requested")?.size() ?: 0} · ")
            append(WorkbenchKit.text("已返回", "Returned")).append(" ${assessments?.size() ?: 0}\n\n")
            assessments?.forEach { element ->
                val item = element.asJsonObject
                append("### ${string(item, "checkId")} · ${when (string(item, "verdict")) {
                    "pass" -> WorkbenchKit.text("未发现候选风险", "No candidate risk found")
                    "risk" -> WorkbenchKit.text("风险候选", "Risk candidate")
                    else -> WorkbenchKit.text("证据不足", "Insufficient evidence")
                }}\n\n${string(item, "reason")}\n\n${string(item, "suggestion")}\n\n")
                append(item.getAsJsonArray("evidenceRefs")?.joinToString("\n") { "- ${it.asString}" }.orEmpty()).append("\n\n")
            }
            append(WorkbenchKit.text("AI 仅复核已提供的候选证据，不证明运行行为或提审通过。",
                "AI reviews only supplied candidate evidence; runtime behavior and store acceptance remain unverified."))
        }))
        summary.text = if (results != null) WorkbenchKit.text(
            "符合 ${results.getAsJsonArray("compliant")?.size() ?: 0} · 不符合及候选 ${results.getAsJsonArray("nonCompliant")?.size() ?: 0} · 缺失 ${results.getAsJsonArray("missing")?.size() ?: 0}\n" +
                "已触发 ${counts?.get("triggeredRules")?.asInt ?: 0} 条规则 · AI ${label(data.getAsJsonObject("ai")?.get("status")?.asString)}",
            "Matched ${results.getAsJsonArray("compliant")?.size() ?: 0} · Mismatches / candidates ${results.getAsJsonArray("nonCompliant")?.size() ?: 0} · Missing ${results.getAsJsonArray("missing")?.size() ?: 0}\n" +
                "Triggered rules ${counts?.get("triggeredRules")?.asInt ?: 0} · AI ${data.getAsJsonObject("ai")?.get("status")?.asString.orEmpty()}"
        ) else "历史报告 · 阻断 ${counts?.get("blockers")?.asInt ?: 0} · 缺口 ${counts?.get("gaps")?.asInt ?: 0} · AI ${label(data.getAsJsonObject("ai")?.get("status")?.asString)}"
        coverage.text = data.getAsJsonArray("dimensions")?.joinToString("\n") { item ->
            val d = item.asJsonObject; val m = d.getAsJsonObject("metrics")
            "${d.get("title").asString} · ${label(d.get("status").asString)} · 已检查 ${m?.get("checked") ?: "—"}/${m?.get("total") ?: "—"} · 风险 ${m?.get("risks") ?: "—"}"
        }.orEmpty()
        details.text = "${string(data, "disclaimer")}\n\n" +
            run?.getAsJsonArray("missing")?.take(20)?.joinToString("\n") { "• ${it.asString}" }.orEmpty() +
            "\n完整输入限制与来源见导出报告。"
        if (newReport) SwingUtilities.invokeLater {
            if (reportIdentity == identity)
                components.filterIsInstance<JScrollPane>().firstOrNull()?.viewport?.viewPosition = java.awt.Point(0, 0)
        }
    }
}
