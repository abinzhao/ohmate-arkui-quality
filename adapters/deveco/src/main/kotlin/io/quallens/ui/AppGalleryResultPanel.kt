package io.quallens.ui

import com.google.gson.JsonObject
import com.intellij.ui.components.JBList
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextField
import com.intellij.util.ui.JBUI
import io.quallens.service.QualityTask
import java.awt.BorderLayout
import java.awt.CardLayout
import java.awt.Dimension
import java.awt.FlowLayout
import javax.swing.*
import javax.swing.event.DocumentEvent
import javax.swing.event.DocumentListener
import javax.swing.text.DefaultCaret

/** 审核结果按用户行动分组，候选、材料缺口和确定性不符合不再混在同一列表。 */
class AppGalleryResultPanel(private val open: (FindingRow) -> Unit, export: () -> Unit, retry: () -> Unit,
                            full: () -> Unit, back: () -> Unit, assets: () -> Unit = {}) :
    WorkbenchPage("appgallery-result", "quallens.appgallery-result-scroll") {
    val summary: JTextArea = WorkbenchKit.label("", 11f, false, WorkbenchStyles.text).apply { name = "quallens.appgallery-summary" }
    private val coverage = QualityText("", 10.5f).apply { name = "quallens.appgallery-coverage" }
    private val details = QualityText("", 10.5f).apply { name = "quallens.appgallery-gaps" }
    private val overview = QualityText("", 10.5f).apply { name = "quallens.appgallery-overview" }
    private val rulesText = QualityText("", 10.5f).apply { name = "quallens.appgallery-rules-view" }
    private val itemDetail = QualityText("", 10.5f).apply { name = "quallens.appgallery-item-detail"; foreground = WorkbenchStyles.text }
    private val itemTitle = WorkbenchKit.label("", 12f, true, WorkbenchStyles.text).apply { name = "quallens.appgallery-item-title" }
    private val empty = WorkbenchKit.label("", 10.5f).apply { name = "quallens.appgallery-empty" }
    private val count = WorkbenchKit.label("", 9.5f).apply { name = "quallens.appgallery-count" }
    private val aiDetails = WorkbenchHtmlPane().apply { name = "quallens.appgallery-ai-details"; isOpaque = false }
    val category = JComboBox(arrayOf("all", "nonCompliant", "missing", "compliant")).apply { name = "quallens.appgallery-category" }
    val search = JBTextField().apply {
        name = "quallens.appgallery-search"; emptyText.text = WorkbenchKit.text("搜索规则、问题或文件", "Search rules, issues or files")
    }
    val dimension = JComboBox(arrayOf("全部维度", "value", "homogeneity", "user-rights", "app-info", "privacy", "release", "assets"))
        .apply { name = "quallens.appgallery-dimension" }
    val detector = JComboBox(arrayOf("全部方法", "static", "heuristic", "metadata", "manual", "ai"))
        .apply { name = "quallens.appgallery-detector" }
    val findings = JBList(DefaultListModel<JsonObject>()).apply {
        name = "quallens.appgallery-findings"; selectionMode = ListSelectionModel.SINGLE_SELECTION
        fixedCellHeight = -1
    }
    private val findingsScroll = JBScrollPane(findings).apply {
        name = "quallens.appgallery-findings-scroll"; isOpaque = false
        border = WorkbenchMetrics.inset(); viewport.background = WorkbenchStyles.surface
        horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
    }
    private val overviewTab = tab("概览", "quallens.appgallery-tab-overview") { setMode("overview") }
    private val fixTab = tab("需整改", "quallens.appgallery-tab-fix") { setMode("fix") }
    private val candidateTab = tab("待确认", "quallens.appgallery-tab-candidate") { setMode("candidate") }
    private val manualTab = tab("待人工", "quallens.appgallery-tab-manual") { setMode("manual") }
    private val gapTab = tab("材料缺口", "quallens.appgallery-tab-gap") { setMode("materialGap") }
    private val passTab = tab("已通过", "quallens.appgallery-tab-pass") { setMode("pass") }
    private val rulesTab = tab("规则与能力", "quallens.appgallery-tab-rules") { setMode("rules") }
    private val tabBar = WorkbenchSurface(10).apply {
        name = "quallens.appgallery-tabs"; layout = WrapLayout().apply { hgap = WorkbenchMetrics.px(2); vgap = 0 }
        background = WorkbenchStyles.card; border = WorkbenchMetrics.inset(2)
        listOf(overviewTab, fixTab, candidateTab, manualTab, gapTab, passTab, rulesTab).forEach(::add)
    }
    private val card = object : JPanel(CardLayout()) {
        override fun getPreferredSize(): Dimension {
            val visible = components.firstOrNull { it.isVisible } ?: return super.getPreferredSize()
            return Dimension(super.getPreferredSize().width, visible.preferredSize.height)
        }
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply { isOpaque = false }
    private val tabs = mutableMapOf("overview" to overviewTab, "fix" to fixTab, "candidate" to candidateTab,
        "manual" to manualTab, "materialGap" to gapTab, "pass" to passTab, "rules" to rulesTab)
    private var rows: List<FindingRow> = emptyList()
    private var items: List<JsonObject> = emptyList()
    private var reportIdentity: String? = null
    private var resetScrollPending = false
    private fun resetReportScroll() {
        if (!resetScrollPending || !isShowing) return
        SwingUtilities.invokeLater {
            if (resetScrollPending && isShowing) {
                validate()
                components.filterIsInstance<JScrollPane>().firstOrNull()?.let {
                    it.verticalScrollBar.value = 0
                    it.viewport.viewPosition = java.awt.Point(0, 0)
                }
                summary.caretPosition = 0
                resetScrollPending = false
            }
        }
    }
    private var shown = 12
    private var filteredCount = 0
    private var updatingList = false
    private var mode = "overview"
    private val jump = WorkbenchStyles.button(WorkbenchKit.text("查看代码与完整证据", "Open code and evidence"), "quallens.appgallery-detail") {
        selectedFinding()?.let(open)
    }
    private fun string(item: JsonObject?, key: String) = item?.get(key)?.takeUnless { it.isJsonNull }?.asString.orEmpty()
    private fun selectedFinding(): FindingRow? {
        val ids = findings.selectedValue?.getAsJsonArray("findingIds")?.map { it.asString }.orEmpty()
        return rows.firstOrNull { string(it.finding, "id") in ids }
    }
    private fun verdict(item: JsonObject?): String = string(item, "verdict").ifBlank {
        when (string(item, "category")) {
            "compliant" -> "pass"
            "missing" -> if (string(item, "detector") == "manual") "manual" else "material-gap"
            else -> if (string(item, "certainty") == "candidate") "candidate" else "fail"
        }
    }
    private fun categoryMatches(item: JsonObject): Boolean = when (category.selectedItem?.toString()) {
        "nonCompliant" -> verdict(item) in setOf("fail", "candidate")
        "missing" -> verdict(item) in setOf("manual", "material-gap")
        "compliant" -> verdict(item) == "pass"
        else -> true
    }
    private fun verdictLabel(value: String) = when (value) {
        "fail" -> WorkbenchKit.text("确定不符合", "Confirmed mismatch")
        "candidate" -> WorkbenchKit.text("候选，需人工确认", "Candidate, needs review")
        "manual" -> WorkbenchKit.text("待人工/设备核验", "Needs manual/device review")
        "material-gap" -> WorkbenchKit.text("材料或证据缺口", "Material or evidence gap")
        "pass" -> WorkbenchKit.text("所列校验点通过", "Scoped check passed")
        "not-applicable" -> WorkbenchKit.text("不适用", "Not applicable")
        else -> WorkbenchKit.text("当前无法检测", "Not supported")
    }
    private fun label(value: String?) = when (value) {
        "全部维度" -> WorkbenchKit.text("全部维度", "All dimensions"); "全部方法" -> WorkbenchKit.text("全部方法", "All methods")
        "value" -> WorkbenchKit.text("应用价值", "App value"); "homogeneity" -> WorkbenchKit.text("同质化", "Similarity")
        "user-rights" -> WorkbenchKit.text("用户权益", "User rights"); "app-info" -> WorkbenchKit.text("应用信息", "App info")
        "privacy" -> WorkbenchKit.text("隐私合规", "Privacy"); "release" -> WorkbenchKit.text("发布流程", "Release")
        "assets" -> WorkbenchKit.text("素材", "Assets"); "static" -> WorkbenchKit.text("静态", "Static")
        "heuristic" -> WorkbenchKit.text("候选线索", "Candidate"); "metadata" -> WorkbenchKit.text("元数据", "Metadata")
        "manual" -> WorkbenchKit.text("人工", "Manual"); "ai" -> WorkbenchKit.text("AI 复核", "AI review")
        "checked" -> WorkbenchKit.text("已检查", "Checked"); "partial" -> WorkbenchKit.text("部分检查", "Partial")
        "missing" -> WorkbenchKit.text("缺失", "Missing"); "skipped" -> WorkbenchKit.text("未触发", "Not triggered")
        "disabled" -> WorkbenchKit.text("复核未启用", "review disabled")
        "all" -> WorkbenchKit.text("全部结果", "All results"); "nonCompliant" -> WorkbenchKit.text("不符合项", "Mismatches")
        "compliant" -> WorkbenchKit.text("符合项", "Matched"); else -> value.orEmpty()
    }
    private fun tab(text: String, id: String, action: () -> Unit) = SegmentChoice(text, false).apply {
        name = id; addActionListener { action() }
    }
    private val listPanel = WorkbenchKit.vertical(
        WorkbenchStyles.searchField(search), WorkbenchKit.gap(5),
        WorkbenchKit.disclosure(WorkbenchKit.text("筛选与证据范围", "Filters and evidence scope"), "",
            "quallens.appgallery-filters", WorkbenchStyles.actions(category, dimension, detector)),
        WorkbenchKit.gap(5), count, findingsScroll, empty, WorkbenchKit.gap(8),
        WorkbenchKit.card(WorkbenchKit.vertical(itemTitle, WorkbenchKit.gap(5), itemDetail, jump).apply { border = WorkbenchMetrics.inset(10, 12) })
    ).apply { name = "quallens.appgallery-list-panel" }
    private val overviewPanel = WorkbenchKit.card(WorkbenchKit.vertical(overview, WorkbenchKit.gap(8), coverage, details).apply {
        border = WorkbenchMetrics.inset(10, 12)
    })
    private val rulesPanel = WorkbenchKit.card(WorkbenchKit.vertical(rulesText).apply { border = WorkbenchMetrics.inset(10, 12) })
    init {
        listOf(summary, coverage, details, overview, rulesText, itemDetail, itemTitle, empty, count).forEach {
            (it.caret as? DefaultCaret)?.updatePolicy = DefaultCaret.NEVER_UPDATE
        }
        card.add(overviewPanel, "overview"); card.add(listPanel, "list"); card.add(rulesPanel, "rules")
        fill(WorkbenchKit.title(WorkbenchKit.text("当前工程审核结果", "Project review results")),
            WorkbenchKit.gap(4), summary, WorkbenchKit.gap(8), tabBar, WorkbenchKit.gap(8), card,
            WorkbenchKit.gap(10), WorkbenchKit.horizontal(
                WorkbenchStyles.primary(WorkbenchStyles.button(WorkbenchKit.text("导出报告", "Export report"), "quallens.appgallery-export", export)),
                WorkbenchStyles.button(WorkbenchKit.text("生成发布素材", "Generate release assets"), "quallens.appgallery-assets", assets),
                WorkbenchStyles.button(WorkbenchKit.text("补充材料", "Add materials"), "quallens.appgallery-add-materials", retry),
                WorkbenchStyles.button(WorkbenchKit.text("重新审核", "Review again"), "quallens.appgallery-retry", retry)),
            WorkbenchKit.link(WorkbenchKit.text("完整报告与证据", "Full report and evidence"), "quallens.appgallery-full", full),
            WorkbenchKit.disclosure(WorkbenchKit.text("AI 复核范围与结论", "AI review scope and conclusions"), "", "quallens.appgallery-ai-disclosure", aiDetails),
            WorkbenchKit.disclosure(WorkbenchKit.text("覆盖与输入限制", "Coverage and input limits"), "", "quallens.appgallery-technical", WorkbenchKit.vertical(coverage, details)),
            WorkbenchKit.link(WorkbenchKit.text("返回", "Back"), "quallens.appgallery-result-back", back))
        category.addActionListener { filter() }; dimension.addActionListener { filter() }; detector.addActionListener { filter() }
        search.document.addDocumentListener(object : DocumentListener {
            override fun insertUpdate(e: DocumentEvent) = filter()
            override fun removeUpdate(e: DocumentEvent) = filter()
            override fun changedUpdate(e: DocumentEvent) = filter()
        })
        listOf(category, dimension, detector).forEach { combo ->
            combo.renderer = ListCellRenderer { _, value, _, selected, _ -> JLabel(label(value)).apply {
                isOpaque = true; background = if (selected) WorkbenchStyles.selection else WorkbenchStyles.surface
                foreground = WorkbenchStyles.text; font = WorkbenchStyles.font(10f); border = WorkbenchMetrics.inset(4, 6)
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
                foreground = WorkbenchStyles.text; font = WorkbenchStyles.font(12f, selected)
                icon = WorkbenchIcons.get(if (verdict(item) == "pass") "check" else "alert", 13,
                    when (verdict(item)) { "pass" -> WorkbenchStyles.success; "fail" -> WorkbenchStyles.danger
                        "candidate" -> WorkbenchStyles.warning; else -> WorkbenchStyles.tertiary })
                border = if (focused) BorderFactory.createCompoundBorder(BorderFactory.createLineBorder(WorkbenchStyles.accent), WorkbenchMetrics.inset(7, 8))
                else WorkbenchMetrics.inset(8, 9)
                val full = "${verdictLabel(verdict(item))} · ${string(item, "ruleId")} · ${string(item, "title")}"
                toolTipText = full
                accessibleContext.accessibleName = full
            }
        }
        findings.addListSelectionListener { if (!it.valueIsAdjusting) selection() }
        findings.addMouseListener(object : java.awt.event.MouseAdapter() {
            override fun mouseClicked(e: java.awt.event.MouseEvent) { if (e.clickCount == 2) selectedFinding()?.let(open) }
        })
        findings.inputMap.put(KeyStroke.getKeyStroke("ENTER"), "open-evidence")
        findings.actionMap.put("open-evidence", object : AbstractAction() {
            override fun actionPerformed(e: java.awt.event.ActionEvent) { selectedFinding()?.let(open) }
        })
        findingsScroll.verticalScrollBar.addAdjustmentListener { maybeLoadMore() }
        // LAF 切换时字体在 ListUI 安装过程中更新，此时查询 cellBounds 会触发平台提前布局；延后到安装完成后重算高度。
        findings.addPropertyChangeListener("font") { SwingUtilities.invokeLater { resizeFindings() } }
        addHierarchyListener { event ->
            if (event.changeFlags and java.awt.event.HierarchyEvent.SHOWING_CHANGED.toLong() != 0L) resetReportScroll()
        }
        updateTabLabels()
        setMode("overview")
        selection()
    }
    private fun selection() {
        val item = findings.selectedValue
        itemTitle.text = item?.let { "${verdictLabel(verdict(it))} · ${string(it, "title")}" }.orEmpty()
        itemDetail.text = if (item == null) "" else buildString {
            append(WorkbenchKit.text("为什么需要处理", "Why it matters")).append("\n").append(string(item, "reason")).append("\n\n")
            append(WorkbenchKit.text("影响范围", "Impact")).append("\n").append(string(item, "impact").ifBlank { string(item, "evidenceBoundary") }).append("\n\n")
            append(WorkbenchKit.text("整改建议", "Suggested action")).append("\n").append(string(item, "suggestion")).append("\n\n")
            append(WorkbenchKit.text("验证方式", "Verification")).append("\n").append(string(item, "verification").ifBlank { WorkbenchKit.text("重新审核并核对证据", "Review again and verify evidence") }).append("\n\n")
            append(WorkbenchKit.text("工程证据", "Project evidence")).append("\n").append(item.getAsJsonArray("evidenceRefs")?.joinToString("\n") { it.asString }.orEmpty()).append("\n\n")
            append(WorkbenchKit.text("规则来源与核验状态", "Source and verification status")).append("\n").append(string(item, "sourceClause")).append(" ").append(string(item, "sourceUrl"))
        }
        jump.isEnabled = selectedFinding() != null
        itemTitle.isVisible = item != null; itemDetail.isVisible = item != null; jump.isVisible = selectedFinding() != null
        revalidate(); repaint()
    }
    private fun filter(reset: Boolean = true) {
        val previous = findings.selectedValue
        if (reset) shown = 12
        val list = findings.model as DefaultListModel<JsonObject>
        val query = search.text.trim()
        val filtered = items.filter { item ->
            (category.selectedIndex != 0 || mode == "overview" || mode == "rules" ||
                mode == "fix" && verdict(item) == "fail" || mode == "candidate" && verdict(item) == "candidate" ||
                mode == "manual" && verdict(item) == "manual" || mode == "materialGap" && verdict(item) == "material-gap" ||
                mode == "pass" && verdict(item) == "pass") &&
                categoryMatches(item) &&
                (dimension.selectedIndex == 0 || string(item, "dimension") == dimension.selectedItem) &&
                (detector.selectedIndex == 0 || string(item, "detector") == detector.selectedItem) &&
                (query.isEmpty() || item.toString().contains(query, ignoreCase = true))
        }
        filteredCount = filtered.size
        updatingList = true
        try {
            list.clear(); filtered.take(shown).forEach(list::addElement)
        } finally { updatingList = false }
        if (!list.isEmpty) findings.selectedIndex = previous?.let(list::indexOf)?.takeIf { it >= 0 } ?: 0
        empty.text = WorkbenchKit.text("当前分类没有结果。", "No results in this category.")
        empty.isVisible = filtered.isEmpty()
        count.text = WorkbenchKit.text("显示 ${list.size()} / ${filtered.size} 项", "Showing ${list.size()} / ${filtered.size} items")
        findings.isVisible = !list.isEmpty; findingsScroll.isVisible = !list.isEmpty
        resizeFindings()
        selection()
    }
    private fun resizeFindings() {
        val rows = findings.model.size
        val row = findings.getCellBounds(0, 0)?.height ?: WorkbenchMetrics.px(34)
        val height = if (rows == 0) 0 else minOf(WorkbenchMetrics.px(292), rows * row)
        findingsScroll.preferredSize = Dimension(0, height)
        findingsScroll.minimumSize = Dimension(0, height)
        findingsScroll.revalidate(); findingsScroll.parent?.revalidate()
    }
    private fun maybeLoadMore() {
        if (updatingList || shown >= filteredCount) return
        val range = findingsScroll.verticalScrollBar.model
        if (range.value + range.extent < range.maximum - WorkbenchMetrics.px(16)) return
        shown += 20
        filter(false)
    }
    private fun setMode(value: String) {
        mode = value; shown = 12
        tabs.forEach { (key, button) ->
            button.isSelected = key == value
            button.font = WorkbenchStyles.font(9.5f, key == value)
        }
        (card.layout as CardLayout).show(card, when (value) { "overview" -> "overview"; "rules" -> "rules"; else -> "list" })
        card.revalidate(); card.parent?.revalidate()
        filter()
    }
    private fun updateTabLabels() {
        fun count(target: String) = items.count { verdict(it) == target }
        overviewTab.text = WorkbenchKit.text("概览", "Overview")
        fixTab.text = WorkbenchKit.text("需整改 ${count("fail")}", "Fix ${count("fail")}")
        candidateTab.text = WorkbenchKit.text("待确认 ${count("candidate")}", "Review ${count("candidate")}")
        manualTab.text = WorkbenchKit.text("待人工 ${count("manual")}", "Manual ${count("manual")}")
        gapTab.text = WorkbenchKit.text("材料缺口 ${count("material-gap")}", "Evidence ${count("material-gap")}")
        passTab.text = WorkbenchKit.text("已通过 ${count("pass")}", "Passed ${count("pass")}")
        rulesTab.text = WorkbenchKit.text("规则与能力", "Rules")
    }
    private fun capabilityStatus(value: String?) = when (value) {
        "detected" -> WorkbenchKit.text("发现确定问题", "Confirmed issue")
        "candidate" -> WorkbenchKit.text("发现候选", "Candidate")
        "partial" -> WorkbenchKit.text("部分通过", "Partially passed")
        "manual-or-gap" -> WorkbenchKit.text("待人工或补材料", "Manual review or evidence needed")
        else -> WorkbenchKit.text("未触发", "Not triggered")
    }
    private fun overviewText(data: JsonObject?, run: JsonObject?): String {
        if (data == null) return run?.get("message")?.asString ?: WorkbenchKit.text("尚无审核结果", "No review result yet")
        val summary = data.getAsJsonObject("summary")
        val review = data.getAsJsonObject("review")
        val scope = data.getAsJsonObject("scanScope")
        val state = review?.get("state")?.asString?.let { when (it) {
            "clear" -> WorkbenchKit.text("未发现需要立即处理的项目", "No immediate action found")
            "needs-fix" -> WorkbenchKit.text("存在需要先修改的确定问题", "Confirmed issues need fixing first")
            "needs-review" -> WorkbenchKit.text("存在需要人工确认的问题", "Some items need manual confirmation")
            else -> WorkbenchKit.text("还需要补充材料或证据", "More material or evidence is needed")
        } } ?: WorkbenchKit.text("审核已完成", "Review completed")
        return buildString {
            append(WorkbenchKit.text("结论", "Conclusion")).append("\n").append(state).append("\n\n")
            append(WorkbenchKit.text("结果", "Results")).append("\n")
            append("${WorkbenchKit.text("确定不符合", "Confirmed")} ${summary?.get("confirmed")?.asInt ?: 0} · ")
            append("${WorkbenchKit.text("待确认", "Candidates")} ${summary?.get("candidates")?.asInt ?: 0} · ")
            append("${WorkbenchKit.text("材料缺口", "Material gaps")} ${summary?.get("materialGaps")?.asInt ?: 0} · ")
            append("${WorkbenchKit.text("待人工", "Manual")} ${summary?.get("manual")?.asInt ?: 0} · ")
            append("${WorkbenchKit.text("已通过", "Passed")} ${summary?.get("passed")?.asInt ?: summary?.get("compliant")?.asInt ?: 0}\n\n")
            append(WorkbenchKit.text("扫描范围", "Scan scope")).append("\n")
            append(scope?.get("product")?.asString ?: WorkbenchKit.text("产品未确定", "Product unresolved")).append(" · ")
            append(scope?.getAsJsonArray("modules")?.joinToString("、") { it.asString } ?: WorkbenchKit.text("模块未记录", "Modules not recorded")).append("\n")
            append(scope?.get("artifact")?.asString?.let { "${WorkbenchKit.text("构建产物", "Artifact")} $it" }
                ?: scope?.get("artifactIssue")?.asString ?: WorkbenchKit.text("未确定构建产物", "Build artifact unresolved"))
            scope?.get("artifactHash")?.asString?.let { append("\nSHA-256: ").append(it) }
            append("\n\n")
            data.getAsJsonObject("officialAnalyzer")?.let { official ->
                val imported = official.getAsJsonObject("summary")
                append(WorkbenchKit.text("官方体检", "Official AppAnalyzer")).append("\n")
                append(WorkbenchKit.text("导入报告", "Imported report")).append(": ")
                append(official.getAsJsonObject("report")?.get("path")?.asString ?: WorkbenchKit.text("未记录", "not recorded")).append("\n")
                append("${WorkbenchKit.text("检查项", "Checks")} ${imported?.get("total")?.asInt ?: 0} · ")
                append("${WorkbenchKit.text("通过", "Pass")} ${imported?.get("pass")?.asInt ?: 0} · ")
                append("${WorkbenchKit.text("未通过", "Fail")} ${imported?.get("fail")?.asInt ?: 0} · ")
                append("${WorkbenchKit.text("警告", "Warn")} ${imported?.get("warn")?.asInt ?: 0} · ")
                append("${WorkbenchKit.text("与本地去重", "Deduplicated")} ${imported?.get("deduped")?.asInt ?: 0}\n")
                append(official.get("evidenceBoundary")?.asString ?: "").append("\n\n")
            }
            append(WorkbenchKit.text("自动检查完成不代表可以直接提审；人工、设备和商店材料仍需分别确认。", "A completed scan does not mean store approval; manual, device and store evidence remain separate."))
        }
    }
    private fun rulesView(data: JsonObject?): String {
        val capabilities = data?.getAsJsonArray("capabilities") ?: return WorkbenchKit.text("当前报告没有规则能力记录。", "No rule capability record in this report.")
        val policy = data.getAsJsonObject("policyCoverage")
        val boundary = policy?.getAsJsonArray("outsideCoverage")?.joinToString("、") { it.asString }.orEmpty()
        val guideDate = string(policy, "guideUpdatedAt")
        val coverage = if (guideDate.isBlank()) WorkbenchKit.text("主政策版本未核验", "Primary policy version unverified")
            else "${WorkbenchKit.text("已对照主政策条款", "Rules mapped to primary policy")} ${string(policy, "verifiedRuleCount")}/${string(policy, "totalRules")} · $guideDate"
        val intro = if (boundary.isBlank()) "" else coverage + WorkbenchKit.text("；未全章覆盖：", "; incomplete coverage: ") +
            boundary + "\n" + string(policy, "beforeSubmission") + "\n\n"
        return intro + capabilities.joinToString("\n\n") { element ->
            val item = element.asJsonObject
            val itemPolicy = item.getAsJsonObject("policy")
            val scope = string(itemPolicy, "scope")
            val reference = if (scope.isBlank()) "" else "\n§${string(itemPolicy, "clause")} · $scope"
            "${item.get("ruleId")?.asString} · ${item.get("title")?.asString}\n${WorkbenchKit.text("状态", "Status")}: ${capabilityStatus(item.get("status")?.asString)}\n" +
                "${WorkbenchKit.text("子检查", "Checks")}: ${item.getAsJsonArray("checks")?.joinToString("、") { it.asString }.orEmpty()}" + reference
        }
    }
    private fun buildItems(data: JsonObject?, reportRows: List<FindingRow>): List<JsonObject> {
        val groups = data?.getAsJsonObject("review")?.getAsJsonObject("groups")
        if (groups != null) return listOf("fix", "candidate", "manual", "materialGap", "pass", "notApplicable", "unsupported").flatMap { key ->
            groups.getAsJsonArray(key)?.map { it.asJsonObject.deepCopy().apply { addProperty("category", key) } }.orEmpty()
        }
        val results = data?.getAsJsonObject("results")
        if (results != null) return listOf("nonCompliant", "missing", "compliant").flatMap { key ->
            results.getAsJsonArray(key)?.map { it.asJsonObject.deepCopy().apply {
                addProperty("category", key)
                if (!has("verdict")) addProperty("verdict", when (key) { "compliant" -> "pass"; "missing" -> "material-gap"
                    else -> if (get("certainty")?.asString == "candidate") "candidate" else "fail" })
            } }.orEmpty()
        }
        return reportRows.map { row ->
            val c = row.finding.getAsJsonObject("compliance")
            JsonObject().apply {
                addProperty("category", "nonCompliant"); addProperty("verdict", if (string(c, "detector") in listOf("heuristic", "ai")) "candidate" else "fail")
                addProperty("ruleId", string(row.finding, "ruleId")); addProperty("title", WorkbenchText.finding(row.finding, "message"))
                addProperty("reason", WorkbenchText.finding(row.finding, "message")); addProperty("suggestion", WorkbenchText.finding(row.finding, "suggestion"))
                addProperty("dimension", string(c, "dimension")); addProperty("detector", string(c, "detector"))
                addProperty("certainty", if (string(c, "detector") in listOf("heuristic", "ai")) "candidate" else "confirmed")
                add("findingIds", com.google.gson.JsonArray().apply { add(string(row.finding, "id")) })
                add("evidenceRefs", row.finding.getAsJsonArray("evidence")?.deepCopy() ?: com.google.gson.JsonArray())
            }
        }
    }
    private fun officialImportHint(data: JsonObject): String {
        val error = string(data, "officialImportError")
        val reason = when (error) {
            "not-found" -> WorkbenchKit.text("报告不存在，请核对文件路径。", "Report not found. Check the file path.")
            "invalid-path" -> WorkbenchKit.text("请选择工程内的普通文件。", "Select a regular file inside the project.")
            "invalid-format" -> WorkbenchKit.text("报告格式无法识别，请选择有效的 JSON 报告。", "Choose a valid JSON report.")
            "size-limit" -> WorkbenchKit.text("报告超过大小上限，请选择较小文件。", "The report exceeds the size limit. Choose a smaller file.")
            "unreadable" -> WorkbenchKit.text("无法读取报告，请检查文件是否可读。", "Check that the report can be read.")
            else -> return ""
        }
        return WorkbenchKit.text("AppAnalyzer 导入失败，已保留本地结果。", "AppAnalyzer import failed; local results were kept.") + " " + reason
    }
    fun setReport(task: QualityTask?, view: ReportView?) {
        val run = view?.report ?: task?.result
        val identity = string(run, "runId")
        val newReport = identity.isNotEmpty() && identity != reportIdentity
        reportIdentity = identity
        val data = run?.getAsJsonObject("data")
        rows = view?.rows.orEmpty(); items = buildItems(data, rows)
        if (newReport) {
            search.text = ""
            category.selectedIndex = 0
            dimension.selectedIndex = 0
            detector.selectedIndex = 0
        }
        updateTabLabels()
        overview.text = overviewText(data, run); rulesText.text = rulesView(data)
        summary.text = if (data == null) task?.message?.ifBlank { WorkbenchKit.text("尚无审核结果", "No review result yet") }
            ?: WorkbenchKit.text("尚无审核结果", "No review result yet") else {
            val s = data.getAsJsonObject("summary")
            val ai = label(data.getAsJsonObject("ai")?.get("status")?.asString)
            val confirmed = s?.get("confirmed")?.asInt ?: s?.get("nonCompliant")?.asInt ?: 0
            val materialGaps = s?.get("materialGaps")?.asInt ?: s?.get("missing")?.asInt ?: 0
            val counts = WorkbenchKit.text("确定不符合 $confirmed · 待确认 ${s?.get("candidates")?.asInt ?: 0} · 材料缺口 $materialGaps · 待人工 ${s?.get("manual")?.asInt ?: 0} · 已通过 ${s?.get("passed")?.asInt ?: s?.get("compliant")?.asInt ?: 0} · AI $ai",
                "Confirmed $confirmed · Candidates ${s?.get("candidates")?.asInt ?: 0} · Material gaps $materialGaps · Manual ${s?.get("manual")?.asInt ?: 0} · Passed ${s?.get("passed")?.asInt ?: s?.get("compliant")?.asInt ?: 0} · AI $ai")
            listOf(officialImportHint(data), counts).filter(String::isNotBlank).joinToString("\n")
        }
        coverage.text = data?.getAsJsonArray("dimensions")?.joinToString("\n") { element ->
            val d = element.asJsonObject; val m = d.getAsJsonObject("metrics")
            "${d.get("title")?.asString} · ${label(d.get("status")?.asString)} · ${WorkbenchKit.text("已检查", "Checked")} ${m?.get("checked") ?: "—"}/${m?.get("total") ?: "—"} · ${WorkbenchKit.text("风险", "Risks")} ${m?.get("risks") ?: "—"}"
        }.orEmpty()
        details.text = "${string(data, "disclaimer")}\n\n" + (run?.getAsJsonArray("missing")?.take(20)?.joinToString("\n") { "• ${it.asString}" }.orEmpty()) +
            "\n${WorkbenchKit.text("完整输入限制与来源见导出报告。", "Full input limits and sources are in the exported report.")}"
        val ai = data?.getAsJsonObject("ai")
        aiDetails.text = WorkbenchStyles.html(TaskCommand.markdown(buildString {
            append(WorkbenchKit.text("AI 状态", "AI status")).append(": ").append(label(ai?.get("status")?.asString)).append("\n\n")
            append(WorkbenchKit.text("AI 仅复核候选证据，不替代本地事实或市场审核。", "AI reviews candidate evidence only; it does not replace local facts or store review."))
        }))
        if (newReport) resetScrollPending = true
        val firstGroup = if (items.any { verdict(it) == "fail" }) "fix" else if (items.any { verdict(it) == "candidate" }) "candidate" else
            if (items.any { verdict(it) == "manual" }) "manual" else if (items.any { verdict(it) == "material-gap" }) "materialGap" else "overview"
        setMode(if (newReport) firstGroup else mode)
        resetReportScroll()
    }
}
