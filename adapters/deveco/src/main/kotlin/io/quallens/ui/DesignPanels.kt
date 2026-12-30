package io.quallens.ui

import com.google.gson.JsonObject
import com.intellij.util.ui.JBUI
import io.quallens.service.QualityTask
import java.awt.Color
import java.awt.Dimension
import java.awt.Graphics
import java.awt.Graphics2D
import java.awt.RenderingHints
import java.awt.event.ComponentAdapter
import java.awt.event.ComponentEvent
import javax.swing.JComponent
import javax.swing.JComboBox
import javax.swing.JScrollPane
import javax.swing.SwingUtilities

/** 设计审阅结果：报告优先，Token、页面与发现都在同一滚动页。 */
class DesignReviewPanel(private val export: () -> Unit, private val preview: (JsonObject) -> Unit,
                        private val back: () -> Unit, private val navigate: (FindingRow) -> Unit,
                        private val repeat: (JsonObject) -> Unit) :
    WorkbenchPage("design-review-result", "quallens.design-review-scroll") {
    private val summary = QualityText("", 13f, true).apply { name = "quallens.design-review-summary"; foreground = WorkbenchStyles.text }
    private val meta = QualityText("", 10.5f).apply { name = "quallens.design-review-meta"; foreground = WorkbenchStyles.tertiary }
    private val palette = DesignPaletteView().apply { name = "quallens.design-review-palette" }
    private val content = WorkbenchKit.vertical()
    private val empty = WorkbenchStyles.emptyState("spark", WorkbenchKit.text("等待设计审阅", "Waiting for design review"),
        WorkbenchKit.text("运行 /design-preview 后，这里会显示配色、主题、页面与设计发现。",
            "Run /design-preview to see palette, theme, pages and findings."))
    private val previewButton = WorkbenchKit.ghost(WorkbenchKit.text("打开完整报告", "Open full report"), "eye",
        "quallens.design-review-preview") { currentRun?.let(preview) }
    private val repeatButton = WorkbenchKit.ghost(WorkbenchKit.text("复检并对照", "Review again and compare"), "refresh",
        "quallens.design-review-repeat") { currentRun?.let(repeat) }
    private var currentRun: JsonObject? = null
    private data class ReadingState(var page: String? = null, var rule: String? = null, var severity: String? = null,
                                    var scroll: Int = 0, val expanded: MutableSet<String> = mutableSetOf())
    private val readingStates = linkedMapOf<String, ReadingState>()
    private var reading = ReadingState()

    init {
        column.add(WorkbenchKit.breadcrumb(WorkbenchKit.text("设计", "Design"), WorkbenchKit.text("审阅", "Review")))
        column.add(WorkbenchKit.gap(6))
        column.add(summary)
        column.add(WorkbenchKit.gap(3))
        column.add(meta)
        column.add(WorkbenchKit.gap(8))
        column.add(WorkbenchKit.horizontal(
            WorkbenchKit.primary(WorkbenchKit.text("导出审阅报告", "Export review"), "download", "quallens.design-review-export", export),
            previewButton, repeatButton
        ))
        column.add(WorkbenchKit.gap(12))
        column.add(content)
        content.add(empty)
        column.add(WorkbenchKit.gap(4))
        column.add(WorkbenchKit.link(WorkbenchKit.text("返回", "Back"), "quallens.design-review-back", back))
    }

    fun setReport(task: QualityTask?, report: ReportView?) {
        val live = task?.archived != true
        val scrollbar = (getComponent(0) as? JScrollPane)?.verticalScrollBar
        scrollbar?.let { reading.scroll = it.value }
        currentRun = report?.report
        val reportId = currentRun?.get("runId")?.asString
        reading = if (reportId == null) ReadingState() else readingStates.getOrPut(reportId) { ReadingState() }
        if (readingStates.size > 12) readingStates.remove(readingStates.keys.first())
        val shownReading = reading
        val data = currentRun?.get("data")?.takeIf { it.isJsonObject }?.asJsonObject
        val profile = data?.getAsJsonObject("profile")
        val audit = data?.getAsJsonObject("audit")
        val theme = data?.getAsJsonObject("theme")
        summary.text = data?.get("summary")?.asString ?: WorkbenchKit.text("尚未生成设计审阅", "No design review yet")
        val breakpoints = audit?.getAsJsonArray("breakpointCoverage")
        val breakpointCovered = breakpoints?.count { it.asJsonObject.get("status")?.asString == "covered" } ?: 0
        meta.text = listOfNotNull(
            profile?.get("product")?.asString,
            profile?.getAsJsonArray("devices")?.joinToString(" · ") { it.asString },
            WorkbenchKit.text("${profile?.getAsJsonArray("pages")?.size() ?: 0} 个页面", "${profile?.getAsJsonArray("pages")?.size() ?: 0} pages"),
            if (breakpoints != null) WorkbenchKit.text("断点覆盖 $breakpointCovered/8", "breakpoints $breakpointCovered/8") else null,
            WorkbenchKit.text("${audit?.getAsJsonArray("groups")?.size() ?: audit?.getAsJsonArray("findings")?.size() ?: 0} 问题组", "${audit?.getAsJsonArray("groups")?.size() ?: audit?.getAsJsonArray("findings")?.size() ?: 0} issue groups")
        ).joinToString(" · ")
        previewButton.isEnabled = currentRun != null
        repeatButton.isEnabled = currentRun?.get("runId")?.isJsonPrimitive == true &&
            data?.get("comparisonEligible")?.asBoolean == true && data.get("reviewOptions")?.isJsonObject == true
        repeatButton.toolTipText = if (repeatButton.isEnabled) null else WorkbenchKit.text(
            "需先运行一次完整审阅，且不使用抑制基线。", "Run a complete review without a suppression baseline first.")
        content.removeAll()
        if (data == null) {
            content.add(empty)
        } else {
            val colors = profile?.getAsJsonObject("visualSystem")?.getAsJsonArray("colors")
            val pages = profile?.getAsJsonArray("pages")
            val findings = audit?.getAsJsonArray("findings")
            val dimensions = audit?.getAsJsonArray("dimensions")
            val groups = audit?.getAsJsonArray("groups")
            val recommendations = audit?.getAsJsonArray("recommendations")
            val coverage = audit?.getAsJsonArray("coverage")
            val verification = audit?.getAsJsonArray("verification")
            val auditSummary = audit?.getAsJsonObject("summary")
            val metrics = WorkbenchKit.card(WorkbenchKit.vertical(
                WorkbenchKit.label(WorkbenchKit.text("审阅概览", "Review overview"), 11f, true, WorkbenchStyles.text),
                WorkbenchKit.gap(6),
                WorkbenchKit.horizontal(
                    metric("${profile?.getAsJsonArray("pages")?.size() ?: 0}", WorkbenchKit.text("页面", "Pages")),
                    metric("${colors?.size() ?: 0}", WorkbenchKit.text("颜色 Token", "Color tokens")),
                    metric("${theme?.get("darkColors")?.asInt ?: 0}", WorkbenchKit.text("深色覆盖", "Dark overrides")),
                    metric("${groups?.size() ?: findings?.size() ?: 0}", WorkbenchKit.text("问题组", "Issue groups"))
                ),
                WorkbenchKit.gap(6),
                WorkbenchKit.description(WorkbenchKit.text(
                    "高危 ${auditSummary?.get("high")?.asInt ?: 0} · 中危 ${auditSummary?.get("medium")?.asInt ?: 0} · 低危 ${auditSummary?.get("low")?.asInt ?: 0}。报告只描述当前工程源码、资源与声明中可复核的事实和候选；真机、读屏、对比度与 ATS 仍需独立验收。",
                    "High ${auditSummary?.get("high")?.asInt ?: 0} · medium ${auditSummary?.get("medium")?.asInt ?: 0} · low ${auditSummary?.get("low")?.asInt ?: 0}. The report only covers verifiable project facts and candidates. Device, screen-reader, contrast and ATS checks remain separate."))
            )).apply { border = WorkbenchMetrics.inset(12) }
            content.add(metrics)
            audit?.getAsJsonObject("comparison")?.let { comparison ->
                val fresh = comparison.get("fresh")?.asInt
                val open = comparison.get("open")?.asInt
                val absent = comparison.get("absent")?.asInt
                val message = if (comparison.get("available")?.asBoolean == true) WorkbenchKit.text(
                    "新增 $fresh · 仍存在 $open · 本次未检出 $absent。未检出不表示已复验修复。",
                    "New $fresh · Still present $open · Not detected $absent. Not detected does not mean verified fixed.")
                else WorkbenchKit.text("无法对照：", "Comparison unavailable: ") + comparison.get("reason")?.asString.orEmpty()
                content.add(WorkbenchKit.gap(10))
                content.add(WorkbenchKit.description(message).apply { name = "quallens.design-review-comparison" })
            }
            if (recommendations != null && recommendations.size() > 0) {
                content.add(WorkbenchKit.gap(10))
                content.add(WorkbenchKit.card(WorkbenchKit.vertical(
                    WorkbenchKit.label(WorkbenchKit.text("优先整改", "Priority actions"), 11f, true, WorkbenchStyles.text),
                    WorkbenchKit.gap(6),
                    WorkbenchKit.description(recommendationsText(recommendations))
                )).apply { border = WorkbenchMetrics.inset(12) })
            }
            content.add(WorkbenchKit.gap(10))
            palette.setData(colors)
            val roles = WorkbenchKit.vertical()
            theme?.getAsJsonArray("semanticRoles")?.take(8)?.forEachIndexed { index, element ->
                val role = element.asJsonObject
                val status = role.get("status")?.asString
                roles.add(WorkbenchKit.vertical(
                    WorkbenchKit.gap(6),
                    WorkbenchKit.label(role.get("role")?.asString.orEmpty(), 10.5f, true, WorkbenchStyles.text),
                    WorkbenchKit.description(role.get("token")?.asString ?: "—").apply {
                        name = "quallens.design-review-role-token-$index"
                        accessibleContext.accessibleName = WorkbenchKit.text("语义颜色 Token", "Semantic color token")
                        isFocusable = true
                    },
                    WorkbenchKit.label(when (status) {
                        "checked" -> WorkbenchKit.text("已覆盖", "Covered")
                        "partial" -> WorkbenchKit.text("深色待确认", "Dark pending")
                        else -> WorkbenchKit.text("未找到", "Missing")
                    }, color = when (status) {
                        "checked" -> WorkbenchStyles.success
                        "partial" -> WorkbenchStyles.warning
                        else -> WorkbenchStyles.muted
                    }).apply { name = "quallens.design-review-role-status-$index" }
                ))
            }
            content.add(WorkbenchKit.card(WorkbenchKit.vertical(
                WorkbenchKit.label(WorkbenchKit.text("配色与主题", "Palette and theme"), 11f, true, WorkbenchStyles.text),
                WorkbenchKit.gap(6), palette, roles
            )).apply { border = WorkbenchMetrics.inset(12) })
            if (pages != null && pages.size() > 0) {
                content.add(WorkbenchKit.gap(10))
                content.add(WorkbenchKit.card(WorkbenchKit.vertical(
                    WorkbenchKit.label(WorkbenchKit.text("页面与组件", "Pages and components"), 11f, true, WorkbenchStyles.text),
                    WorkbenchKit.gap(6),
                    WorkbenchKit.description(pages.joinToString("\n") { page ->
                        val item = page.asJsonObject
                        val components = item.getAsJsonArray("components")?.joinToString(" · ") { it.asString }.orEmpty()
                        "${item.get("title")?.asString.orEmpty()}  ${item.get("route")?.asString.orEmpty()}" +
                            if (components.isBlank()) "" else "  ·  $components"
                    })
                )).apply { border = WorkbenchMetrics.inset(12) })
            }
            val missing = audit?.getAsJsonArray("missing")?.joinToString("\n") { "• ${it.asString}" }.orEmpty()
            if (missing.isNotBlank()) {
                content.add(WorkbenchKit.gap(10))
                content.add(WorkbenchKit.note("alert", missing, WorkbenchStyles.warning))
            }
            if (verification != null && verification.size() > 0) {
                content.add(WorkbenchKit.gap(10))
                content.add(WorkbenchKit.card(WorkbenchKit.vertical(
                    WorkbenchKit.label(WorkbenchKit.text("运行验证", "Runtime verification"), 11f, true, WorkbenchStyles.text),
                    WorkbenchKit.description(verificationText(verification))
                )).apply { border = WorkbenchMetrics.inset(12) })
            }
            content.add(WorkbenchKit.gap(10))
            content.add(findingSection(pages, groups, coverage, findings, dimensions,
                report?.rows.orEmpty(), live, shownReading))
        }
        content.revalidate(); content.repaint(); revalidate(); repaint()
        val position = shownReading.scroll
        SwingUtilities.invokeLater { if (reading === shownReading) scrollbar?.value = position }
    }

    fun themeChanged() { palette.repaint(); repaint() }

    private data class Choice(val id: String?, val label: String) {
        override fun toString() = label
    }

    private fun findingSection(pages: com.google.gson.JsonArray?, groups: com.google.gson.JsonArray?,
                               coverage: com.google.gson.JsonArray?,
                               findings: com.google.gson.JsonArray?, dimensions: com.google.gson.JsonArray?,
                               rows: List<FindingRow>, live: Boolean, reading: ReadingState): JComponent {
        fun picker(name: String, all: String, values: List<Choice>) =
            JComboBox((listOf(Choice(null, all)) + values).toTypedArray()).apply {
                this.name = "quallens.design-review-$name"
                accessibleContext.accessibleName = all
            }
        fun array(values: List<JsonObject>) = com.google.gson.JsonArray().apply { values.forEach(::add) }
        val all = findings?.map { it.asJsonObject }.orEmpty()
        val page = picker("page", WorkbenchKit.text("所有页面", "All pages"), pages?.mapNotNull {
            val item = it.asJsonObject
            item.get("file")?.asString?.let { file -> Choice(file, item.get("route")?.asString ?: file) }
        }?.distinctBy { it.id }.orEmpty())
        val rule = picker("rule", WorkbenchKit.text("所有规则", "All rules"),
            all.mapNotNull { it.get("ruleId")?.asString }.distinct().sorted().map { Choice(it, it) })
        val severity = picker("severity", WorkbenchKit.text("所有级别", "All severities"),
            listOf(Choice("high", WorkbenchKit.text("高", "High")), Choice("medium", WorkbenchKit.text("中", "Medium")),
                Choice("low", WorkbenchKit.text("低", "Low"))))
        listOf(page to reading.page, rule to reading.rule, severity to reading.severity).forEach { (picker, id) ->
            (0 until picker.itemCount).firstOrNull { picker.getItemAt(it).id == id }?.let { picker.selectedIndex = it }
        }
        val text = WorkbenchKit.description("").apply { name = "quallens.design-review-groups" }
        val groupDetails = WorkbenchKit.vertical()
        val locations = WorkbenchKit.vertical().apply { name = "quallens.design-review-locations" }
        val byId = rows.associateBy { it.id }
        fun refresh() {
            val selectedPage = (page.selectedItem as Choice).id
            val selectedRule = (rule.selectedItem as Choice).id
            val selectedSeverity = (severity.selectedItem as Choice).id
            reading.page = selectedPage; reading.rule = selectedRule; reading.severity = selectedSeverity
            val filtered = all.filter { item ->
                (selectedPage == null || item.get("file")?.asString == selectedPage) &&
                    (selectedRule == null || item.get("ruleId")?.asString == selectedRule) &&
                    (selectedSeverity == null || item.get("severity")?.asString == selectedSeverity)
            }
            val selected = selectedPage != null || selectedRule != null || selectedSeverity != null
            val grouped = if (!selected) groups else {
                val byRule = filtered.groupBy { it.get("ruleId")?.asString }
                array(groups?.mapNotNull { item ->
                    val group = item.asJsonObject
                    val hits = byRule[group.get("ruleId")?.asString] ?: return@mapNotNull null
                    group.deepCopy().apply {
                        addProperty("count", hits.size)
                        val ids = hits.mapNotNull { it.get("id")?.asString }.toSet()
                        group.getAsJsonArray("actions")?.let { actions ->
                            addProperty("actionCount", actions.count { action ->
                                action.asJsonObject.getAsJsonArray("findingIds")?.any { it.asString in ids } == true
                            })
                        }
                        if (selectedSeverity != null) addProperty("severity", selectedSeverity)
                        add("files", com.google.gson.JsonArray().apply {
                            hits.mapNotNull { it.get("file")?.asString }.distinct().forEach(::add)
                        })
                    }
                }.orEmpty())
            }
            groupDetails.removeAll()
            val visible = grouped?.map { it.asJsonObject }.orEmpty()
            text.text = when {
                selected && filtered.isEmpty() -> WorkbenchKit.text("没有符合筛选条件的问题。", "No findings match these filters.")
                visible.isEmpty() -> findingsText(grouped, coverage, array(filtered), dimensions)
                else -> WorkbenchKit.text("${visible.size} 组 · ${filtered.size} 处 · 展开查看建议与验证",
                    "${visible.size} groups · ${filtered.size} findings · Expand for fixes and verification")
            }
            visible.forEachIndexed { index, group ->
                val level = when (group.get("severity")?.asString) {
                    "high" -> WorkbenchKit.text("高", "High")
                    "medium" -> WorkbenchKit.text("中", "Medium")
                    else -> WorkbenchKit.text("低", "Low")
                }
                val actionCount = group.get("actionCount")?.asInt
                val label = "$level · ${group.get("title")?.asString.orEmpty()} · ${group.get("count")?.asInt ?: 0}" +
                    (actionCount?.let { WorkbenchKit.text(" 处 · $it 项整改行动", " findings · $it actions") } ?: "")
                val details = WorkbenchKit.description(findingsText(array(listOf(group)), null, null, null)).apply {
                    name = "quallens.design-review-group-detail-$index"
                }
                val groupId = group.get("ruleId")?.asString ?: label
                groupDetails.add(WorkbenchKit.collapsible("quallens.design-review-group-$index", label, details,
                    groupId in reading.expanded) { expanded ->
                    if (expanded) reading.expanded.add(groupId) else reading.expanded.remove(groupId)
                })
            }
            groupDetails.revalidate(); groupDetails.repaint()
            locations.removeAll()
            val matches = filtered.mapNotNull { finding -> finding.get("id")?.asString?.let(byId::get) }
            if (live) matches.forEach { row ->
                locations.add(WorkbenchKit.link("${row.finding.get("ruleId").asString} · ${row.location}",
                    "quallens.design-review-source-${row.ordinal}") { navigate(row) })
            }
            if (!live && matches.isNotEmpty()) locations.add(WorkbenchKit.description(matches.joinToString("\n") {
                "${it.finding.get("ruleId").asString} · ${it.location}"
            }))
            locations.revalidate(); locations.repaint()
        }
        listOf(page, rule, severity).forEach { it.addActionListener { refresh() } }
        refresh()
        return WorkbenchKit.card(WorkbenchKit.vertical(
            WorkbenchKit.label(WorkbenchKit.text("问题分组", "Issue groups"), 11f, true, WorkbenchStyles.text),
            WorkbenchKit.horizontal(page, rule, severity), WorkbenchKit.gap(6), text, groupDetails, locations
        )).apply { border = WorkbenchMetrics.inset(12) }
    }

    private fun metric(value: String, label: String): JComponent = WorkbenchKit.vertical(
        QualityText(value, 18f, true).apply { foreground = WorkbenchStyles.text },
        WorkbenchKit.description(label)
    )

    private fun recommendationsText(recommendations: com.google.gson.JsonArray): String =
        recommendations.take(8).joinToString("\n\n") { element ->
            val item = element.asJsonObject
            "[${item.get("priority")?.asString.orEmpty()}] ${item.get("title")?.asString.orEmpty()}\n" +
                item.get("detail")?.asString.orEmpty() + "\n" +
                WorkbenchText.text("复检：", "Verify: ") + item.get("verification")?.asString.orEmpty()
        }

    private fun findingsText(groups: com.google.gson.JsonArray?, coverage: com.google.gson.JsonArray?,
                             findings: com.google.gson.JsonArray?, dimensions: com.google.gson.JsonArray?): String {
        val checked = coverage?.count { it.asJsonObject.get("status")?.asString == "checked" } ?: 0
        val partial = coverage?.count { it.asJsonObject.get("status")?.asString == "partial" } ?: 0
        val unverified = coverage?.count { it.asJsonObject.get("status")?.asString == "unverified" } ?: 0
        val notApplicable = coverage?.count { it.asJsonObject.get("status")?.asString == "not-applicable" } ?: 0
        val coverageText = if (coverage == null) "" else WorkbenchText.text(
            "覆盖：已静态检查 $checked · 启发式 $partial · 待运行 $unverified · 不适用 $notApplicable",
            "Coverage: static $checked · heuristic $partial · runtime pending $unverified · not applicable $notApplicable")
        if (groups == null || groups.size() == 0)
            return listOf(coverageText, legacyFindingsText(findings, dimensions)).filter { it.isNotBlank() }.joinToString("\n\n")
        val details = groups.joinToString("\n\n") { element ->
            val group = element.asJsonObject
            val severity = when (group.get("severity")?.asString) {
                "high" -> WorkbenchText.text("高", "HIGH")
                "medium" -> WorkbenchText.text("中", "MEDIUM")
                else -> WorkbenchText.text("低", "LOW")
            }
            val h7 = group.getAsJsonArray("h7Rules")?.joinToString(" · ") { it.asString }.orEmpty()
            val files = group.getAsJsonArray("files")?.take(3)?.joinToString(" · ") { it.asString }.orEmpty()
            listOfNotNull(
                "[$severity] ${group.get("title")?.asString.orEmpty()} · ${group.get("count")?.asInt ?: 0} 处",
                h7.takeIf { it.isNotBlank() },
                group.get("basisText")?.asString,
                WorkbenchText.text("影响：", "Impact: ") + group.get("impact")?.asString.orEmpty(),
                WorkbenchText.text("建议：", "Fix: ") + group.get("suggestion")?.asString.orEmpty(),
                WorkbenchText.text("复检：", "Verify: ") + group.get("verification")?.asString.orEmpty(),
                files.takeIf { it.isNotBlank() }
            ).joinToString("\n")
        }
        return listOf(coverageText, details).filter { it.isNotBlank() }.joinToString("\n\n")
    }

    private fun verificationText(verification: com.google.gson.JsonArray): String =
        verification.joinToString("\n") {
            val item = it.asJsonObject
            val status = when (item.get("status")?.asString) {
                "passed" -> WorkbenchKit.text("已验证", "Verified")
                "failed" -> WorkbenchKit.text("未通过", "Failed")
                else -> WorkbenchKit.text("待运行", "Runtime pending")
            }
            "- [$status] ${item.get("title")?.asString.orEmpty()}" +
                (item.get("evidenceGap")?.asString?.let { gap -> " · $gap" } ?: "")
        }.orEmpty()

    private fun legacyFindingsText(findings: com.google.gson.JsonArray?, dimensions: com.google.gson.JsonArray?): String {
        if (findings == null || findings.size() == 0) return WorkbenchKit.text(
            "当前规则集未发现可确定的设计问题；这不代表真机体验已通过。",
            "No deterministic findings. This does not mean device experience passed.")
        val grouped = dimensions?.joinToString("\n") { dimension ->
            val item = dimension.asJsonObject
            val count = item.getAsJsonArray("findingIds")?.size() ?: 0
            if (count == 0) "" else "${item.get("title")?.asString.orEmpty()} · $count"
        }?.lineSequence()?.filter { it.isNotBlank() }?.joinToString("\n").orEmpty()
        val details = findings.take(20).joinToString("\n\n") { element ->
            val finding = element.asJsonObject
            val severity = when (finding.get("severity")?.asString) {
                "high" -> WorkbenchText.text("高", "HIGH")
                "medium" -> WorkbenchText.text("中", "MEDIUM")
                else -> WorkbenchText.text("低", "LOW")
            }
            "[$severity] ${finding.get("ruleId")?.asString.orEmpty()}  ${finding.get("message")?.asString.orEmpty()}\n" +
                "${finding.get("file")?.asString.orEmpty()}\n${finding.get("suggestion")?.asString.orEmpty()}"
        }
        return listOf(grouped, details).filter { it.isNotBlank() }.joinToString("\n\n")
    }
}

/** 轻量色板：只读取报告中的颜色 Token，不伪造页面截图。 */
private class DesignPaletteView : JComponent() {
    private var colors = emptyList<com.google.gson.JsonElement>()
    private var layoutWidth = -1
    init {
        isOpaque = false; name = "quallens.design-review-palette-view"
        addComponentListener(object : ComponentAdapter() {
            override fun componentResized(e: ComponentEvent) {
                if (layoutWidth == width) return
                layoutWidth = width
                parent?.revalidate()
                repaint()
            }
        })
    }
    fun setData(value: com.google.gson.JsonArray?) {
        colors = value?.deepCopy()?.take(16).orEmpty()
        revalidate(); repaint()
    }
    private fun columns(span: Int) = if (span < WorkbenchMetrics.px(440)) 2 else 4
    private fun nameFont() = WorkbenchStyles.font(9.5f, true)
    private fun valueFont() = WorkbenchStyles.font(8.5f)
    private fun rowHeight() = WorkbenchMetrics.px(35) + getFontMetrics(nameFont()).height + getFontMetrics(valueFont()).height

    override fun getPreferredSize(): Dimension {
        val span = width.takeIf { it > 0 } ?: WorkbenchStyles.viewportSpan(this) ?: WorkbenchMetrics.px(260)
        val cols = columns(span)
        return Dimension(span, ((colors.size + cols - 1) / cols) * rowHeight())
    }
    override fun getMinimumSize() = Dimension(0, preferredSize.height)
    override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)

    override fun paintComponent(g: Graphics) {
        val copy = g.create() as Graphics2D
        copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
        val cols = columns(width)
        val gap = WorkbenchMetrics.px(6)
        val cell = (width - gap * (cols - 1)) / cols
        if (cell <= 0) return copy.dispose()
        val rowHeight = rowHeight()
        colors.forEachIndexed { index, element ->
            val item = element.asJsonObject
            val col = index % cols; val row = index / cols
            val x = col * (cell + gap); val y = row * rowHeight
            copy.color = parseColor(item.get("value")?.asString)
            copy.fillRoundRect(x, y, cell, WorkbenchMetrics.px(28), WorkbenchMetrics.px(8), WorkbenchMetrics.px(8))
            copy.color = WorkbenchStyles.line
            copy.drawRoundRect(x, y, cell - 1, WorkbenchMetrics.px(28) - 1, WorkbenchMetrics.px(8), WorkbenchMetrics.px(8))
            val nameTop = y + WorkbenchMetrics.px(31)
            copy.color = WorkbenchStyles.text; copy.font = nameFont()
            copy.drawString(clip(item.get("name")?.asString.orEmpty(), copy, cell), x, nameTop + copy.fontMetrics.ascent)
            val valueTop = nameTop + copy.fontMetrics.height
            copy.color = WorkbenchStyles.tertiary; copy.font = valueFont()
            copy.drawString(clip(item.get("value")?.asString.orEmpty(), copy, cell), x, valueTop + copy.fontMetrics.ascent)
        }
        copy.dispose()
    }
    private fun clip(value: String, g: Graphics2D, max: Int): String {
        if (g.fontMetrics.stringWidth(value) <= max) return value
        var end = value.length
        while (end > 0 && g.fontMetrics.stringWidth(value.substring(0, end) + "…") > max) end--
        return value.substring(0, end) + "…"
    }
    private fun parseColor(value: String?): Color = runCatching {
        val hex = value?.removePrefix("#") ?: return WorkbenchStyles.surface
        when (hex.length) { 6 -> Color(Integer.parseInt(hex, 16)); 8 -> Color(Integer.parseUnsignedInt(hex, 16), true); else -> WorkbenchStyles.surface }
    }.getOrDefault(WorkbenchStyles.surface)
}
