package io.quallens.ui

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextField
import com.intellij.util.ui.JBUI
import java.awt.*
import java.awt.event.MouseAdapter
import java.awt.event.MouseEvent
import javax.swing.*
import javax.swing.event.DocumentEvent
import javax.swing.event.DocumentListener

/** 发布前体检结果：概览、四项检查状态、三段式结论与可筛选、按规则聚合的问题列表。 */
class PreflightPanel : JPanel(BorderLayout()) {
    private data class SeverityCounts(val high: Int, val medium: Int, val low: Int)
    private data class CheckGroup(val key: String, val ruleId: String, val severity: String, val source: String,
                                  val findings: List<JsonObject>)
    private var run: JsonObject? = null
    private var renderedLocale = ""
    private var allFindings: List<JsonObject> = emptyList()
    private var allGroups: List<CheckGroup> = emptyList()
    private var filteredGroups: List<CheckGroup> = emptyList()
    private var severity = "all"
    private var source = "all"
    private var query = ""
    private var localeState = ""
    private val expanded = mutableSetOf<String>()
    private val showAll = mutableSetOf<String>()
    private var pendingExpanded = false

    private val vertical = JPanel().apply {
        isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
    }
    private val overviewHost = JPanel(BorderLayout()).apply { isOpaque = false }
    private val sectionsHost = JPanel(BorderLayout()).apply { isOpaque = false }
    private val reportHost = JPanel(BorderLayout()).apply { isOpaque = false }
    private val findingsList = JPanel().apply {
        name = "quallens.preflight-list"; isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
    }
    private val pager = ReportPager("quallens.preflight-pages", 10) { renderFindingsPage() }
    private val countLabel = WorkbenchStyles.label("", -2).apply { name = "quallens.preflight-count"; foreground = WorkbenchStyles.tertiary }
    private val noGroup = QualityText(WorkbenchText.text("当前筛选没有匹配的问题；可切换筛选或清空搜索。",
        "No matching findings for the current filters; switch filters or clear the search."), 11.5f).apply {
        name = "quallens.preflight-no-match"; isVisible = false; border = WorkbenchMetrics.inset(8, 2)
    }
    private val severityChips = linkedMapOf<String, WorkbenchChoiceChip>()
    private val sourceChips = linkedMapOf<String, WorkbenchChoiceChip>()
    private val search = object : JBTextField() {
        init {
            name = "quallens.preflight-search"; isOpaque = false; border = WorkbenchMetrics.inset(1, 0)
            font = WorkbenchStyles.font(12.5f); foreground = WorkbenchStyles.text; caretColor = WorkbenchStyles.accent
            getAccessibleContext().accessibleName = WorkbenchText.text("搜索预检问题、规则或文件", "Search preflight findings, rules or files")
            toolTipText = getAccessibleContext().accessibleName
        }
        override fun paintComponent(g: Graphics) {
            super.paintComponent(g)
            if (text.isEmpty()) {
                val copy = g.create() as Graphics2D
                copy.color = WorkbenchStyles.tertiary; copy.font = font
                val metrics = copy.fontMetrics
                val baseline = insets.top + (height - insets.top - insets.bottom - metrics.height) / 2 + metrics.ascent
                copy.drawString(WorkbenchText.text("搜索问题、规则或文件", "Search findings, rules or files"),
                    insets.left + 1, baseline)
                copy.dispose()
            }
        }
    }
    private val clearButton = WorkbenchStyles.quiet(WorkbenchStyles.button(
        WorkbenchText.text("重置筛选", "Reset filters"), "quallens.preflight-clear") { clearFilters() }).apply {
        font = WorkbenchStyles.font(11.5f); border = WorkbenchMetrics.inset(5, 8, 5, 8); iconTextGap = JBUI.scale(4)
        icon = WorkbenchIcons.get("close", 11, WorkbenchStyles.tertiary)
    }

    init {
        name = "quallens.preflight"; isOpaque = false
        vertical.border = WorkbenchMetrics.inset(0, 0, 8, 0)
        buildFilterControls()
        val toolbar = buildToolbar()
        vertical.add(full(overviewHost)); vertical.add(WorkbenchKit.gap(9))
        vertical.add(full(sectionsHost)); vertical.add(WorkbenchKit.gap(9))
        vertical.add(full(reportHost)); vertical.add(WorkbenchKit.gap(12))
        vertical.add(full(toolbar)); vertical.add(WorkbenchKit.gap(7))
        vertical.add(full(findingsList)); vertical.add(noGroup); vertical.add(pager)
        vertical.components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
        add(vertical, BorderLayout.CENTER)
    }

    private fun full(component: JComponent): JComponent = object : JPanel(BorderLayout()) {
        init { isOpaque = false; add(component, BorderLayout.CENTER) }
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }

    private fun wrapText(text: String, size: Float = 11.5f, bold: Boolean = false, color: Color = WorkbenchStyles.muted) =
        QualityText(text, size, bold).apply { foreground = color; border = WorkbenchMetrics.inset() }

    private fun buildFilterControls() {
        val severityGroup = ButtonGroup()
        listOf(
            "all" to WorkbenchText.text("全部", "All"),
            "high" to WorkbenchText.text("高风险", "High risk"),
            "medium" to WorkbenchText.text("需复核", "Review"),
            "low" to WorkbenchText.text("低风险", "Low risk")
        ).forEach { (key, label) ->
            val chip = WorkbenchChoiceChip(label, key == "all").apply {
                name = "quallens.preflight-filter-$key"
                getAccessibleContext().accessibleName = label
            }
            severityGroup.add(chip)
            chip.addActionListener {
                if (!chip.isSelected) chip.isSelected = true
                else { severity = key; applyFilters() }
            }
            severityChips[key] = chip
        }
        val sourceGroup = ButtonGroup()
        listOf(
            "all" to WorkbenchText.text("全部来源", "All sources"),
            "code" to WorkbenchText.text("代码", "Code"),
            "design" to WorkbenchText.text("设计", "Design"),
            "appgallery" to WorkbenchText.text("上架", "Release")
        ).forEach { (key, label) ->
            val chip = WorkbenchChoiceChip(label, key == "all").apply {
                name = "quallens.preflight-source-$key"
                getAccessibleContext().accessibleName = label
            }
            sourceGroup.add(chip)
            chip.addActionListener {
                if (!chip.isSelected) chip.isSelected = true
                else { source = key; applyFilters() }
            }
            sourceChips[key] = chip
        }
        search.document.addDocumentListener(object : DocumentListener {
            override fun insertUpdate(e: DocumentEvent) = changed()
            override fun removeUpdate(e: DocumentEvent) = changed()
            override fun changedUpdate(e: DocumentEvent) = changed()
            private fun changed() { query = search.text.trim(); search.repaint(); applyFilters() }
        })
    }

    private fun buildToolbar(): JComponent {
        val header = object : JPanel(BorderLayout(JBUI.scale(8), 0)) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            override fun getMinimumSize() = Dimension(0, preferredSize.height)
        }.apply {
            isOpaque = false
            add(QualityText(WorkbenchText.text("问题明细", "Findings"), 13f, true).apply {
                foreground = WorkbenchStyles.text; border = WorkbenchMetrics.inset()
            }, BorderLayout.WEST)
            add(countLabel, BorderLayout.CENTER)
            clearButton.addActionListener { clearFilters() }
            add(clearButton, BorderLayout.EAST)
        }
        val severityRow = JPanel(WrapLayout().apply { hgap = JBUI.scale(5); vgap = JBUI.scale(4) }).apply {
            isOpaque = false; severityChips.values.forEach { add(it) }
        }
        val sourceRow = JPanel(WrapLayout().apply { hgap = JBUI.scale(5); vgap = JBUI.scale(4) }).apply {
            isOpaque = false
            add(JLabel(WorkbenchText.text("来源", "Source")).apply {
                font = WorkbenchStyles.font(11f); foreground = WorkbenchStyles.tertiary; border = WorkbenchMetrics.inset(4, 2, 0, 2)
            })
            sourceChips.values.forEach { add(it) }
        }
        val searchBox = WorkbenchStyles.searchField(search).apply {
            maximumSize = Dimension(Int.MAX_VALUE, preferredSize.height)
            minimumSize = Dimension(0, preferredSize.height)
        }
        return object : JPanel(BorderLayout(0, JBUI.scale(6))) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            override fun getMinimumSize() = Dimension(0, preferredSize.height)
        }.apply {
            name = "quallens.preflight-toolbar"; isOpaque = false
            add(header, BorderLayout.NORTH)
            add(searchBox, BorderLayout.CENTER)
            add(object : JPanel(BorderLayout(0, JBUI.scale(4))) {
                init { isOpaque = false; add(severityRow, BorderLayout.NORTH); add(sourceRow, BorderLayout.SOUTH) }
            }, BorderLayout.SOUTH)
        }
    }

    fun update(next: JsonObject?) {
        val locale = WorkbenchText.contentLocale
        if (next === run && renderedLocale == locale) return
        run = next; renderedLocale = locale
        val data = next?.getAsJsonObject("data")
        val findings = next?.getAsJsonArray("findings")
        allFindings = findings?.mapNotNull { it.takeIf { e -> e.isJsonObject }?.asJsonObject }.orEmpty()
        allGroups = groupFindings(allFindings)
        updateOverview(next)
        updateSections(data)
        updateReport(data)
        refreshChipCounts()
        expanded.clear(); showAll.clear(); pendingExpanded = false
        applyFilters()
        revalidate(); repaint()
    }

    private fun groupFindings(findings: List<JsonObject>): List<CheckGroup> {
        val rank = mapOf("high" to 0, "medium" to 1, "low" to 2)
        return findings.groupBy { finding ->
            val sev = finding.get("severity")?.takeIf { it.isJsonPrimitive }?.asString ?: "low"
            "$sev|${finding.get("ruleId")?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()}"
        }.map { (key, values) ->
            val first = values.first()
            val ruleId = first.get("ruleId")?.asString.orEmpty()
            val severity = first.get("severity")?.asString ?: "low"
            CheckGroup(key, ruleId, severity, sourceOf(first), values)
        }.sortedWith(compareBy<CheckGroup> { rank[it.severity] ?: 3 }
            .thenByDescending { it.findings.size }.thenBy { it.ruleId })
    }

    private fun sourceOf(finding: JsonObject): String {
        val rule = finding.get("ruleId")?.asString.orEmpty()
        return when {
            rule.startsWith("DESIGN-") -> "design"
            rule.startsWith("AG-") || rule.startsWith("APPANALYZER-") -> "appgallery"
            else -> "code"
        }
    }

    private fun updateOverview(next: JsonObject?) {
        overviewHost.removeAll()
        if (next == null) { revalidate(); return }
        val counts = SeverityCounts(
            allFindings.count { it.get("severity")?.asString == "high" },
            allFindings.count { it.get("severity")?.asString == "medium" },
            allFindings.count { it.get("severity")?.asString == "low" })
        val content = JPanel().apply {
            isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
        }
        val top = JPanel(BorderLayout(JBUI.scale(8), 0)).apply {
            isOpaque = false; alignmentX = 0f
            add(QualityText(WorkbenchText.text("预检概览", "Preflight overview"), 13f, true).apply {
                foreground = WorkbenchStyles.text; border = WorkbenchMetrics.inset()
            }, BorderLayout.WEST)
            add(WorkbenchBadge(WorkbenchText.text("${allGroups.size} 类问题 · ${allFindings.size} 项发现",
                "${allGroups.size} rule groups · ${allFindings.size} findings"),
                WorkbenchStyles.selection, WorkbenchStyles.line, WorkbenchStyles.accent, 6, 7, 2, false), BorderLayout.EAST)
        }
        content.add(top); content.add(WorkbenchKit.gap(7))
        val badges = JPanel(WrapLayout().apply { hgap = JBUI.scale(6); vgap = JBUI.scale(4) }).apply {
            isOpaque = false; alignmentX = 0f
            add(severityBadge("high", counts.high))
            add(severityBadge("medium", counts.medium))
            add(severityBadge("low", counts.low))
        }
        content.add(badges)
        content.components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
        val card = cardSurface().apply { add(content, BorderLayout.CENTER) }
        overviewHost.add(card, BorderLayout.CENTER)
        overviewHost.revalidate(); overviewHost.repaint()
    }

    private fun severityBadge(severity: String, count: Int): WorkbenchBadge {
        val color = QualityPresentation.color(severity)
        val label = when (severity) {
            "high" -> WorkbenchText.text("高风险 $count", "High risk $count")
            "medium" -> WorkbenchText.text("需复核 $count", "Review $count")
            else -> WorkbenchText.text("低风险 $count", "Low risk $count")
        }
        return WorkbenchBadge(label, WorkbenchStyles.tint(color), WorkbenchStyles.line, color, 6, 8, 2, true)
    }

    private fun cardSurface() = object : WorkbenchSurface(12, true) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply {
        background = WorkbenchStyles.card; border = WorkbenchMetrics.inset(12, 13, 12, 13); layout = BorderLayout()
    }

    private fun sectionStatus(status: String): Pair<String, Color> = when (status) {
        "completed" -> WorkbenchText.text("已完成", "Completed") to WorkbenchStyles.success
        "incomplete" -> WorkbenchText.text("结果不完整", "Incomplete") to WorkbenchStyles.warning
        "failed" -> WorkbenchText.text("失败", "Failed") to WorkbenchStyles.danger
        "cancelled" -> WorkbenchText.text("已取消", "Cancelled") to WorkbenchStyles.tertiary
        "no-evidence" -> WorkbenchText.text("待补证据", "Evidence needed") to WorkbenchStyles.warning
        "available" -> WorkbenchText.text("已有证据", "Evidence available") to WorkbenchStyles.success
        else -> QualityPresentation.status(status) to QualityPresentation.color(status)
    }

    private fun updateSections(data: JsonObject?) {
        sectionsHost.removeAll()
        val sections = data?.getAsJsonObject("sections") ?: JsonObject()
        val grid = JPanel(GridLayout(2, 2, JBUI.scale(8), JBUI.scale(8))).apply { isOpaque = false }
        val labels = mapOf(
            "code" to WorkbenchText.text("代码检查", "Code"),
            "design" to WorkbenchText.text("设计审阅", "Design review"),
            "appgallery" to WorkbenchText.text("上架审核", "Release review"),
            "crash" to WorkbenchText.text("故障证据", "Crash evidence"))
        listOf("code", "design", "appgallery", "crash").forEach { key ->
            val section = sections.getAsJsonObject(key) ?: JsonObject()
            val status = section.get("status")?.asString ?: "incomplete"
            val (statusText, tone) = sectionStatus(status)
            val detail = section.get("detail")?.asString.orEmpty()
            val findingsCount = section.get("findings")?.takeIf { it.isJsonPrimitive }?.asInt ?: 0
            val gaps = section.getAsJsonArray("gaps")?.size() ?: 0
            val body = JPanel().apply {
                isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
            }
            val top = JPanel(BorderLayout(JBUI.scale(6), 0)).apply {
                isOpaque = false; alignmentX = 0f
                add(QualityText(labels[key].orEmpty(), 12f, true).apply {
                    foreground = WorkbenchStyles.text; border = WorkbenchMetrics.inset()
                }, BorderLayout.WEST)
                add(WorkbenchBadge(statusText, WorkbenchStyles.tint(tone), WorkbenchStyles.line, tone, 5, 6, 2, false), BorderLayout.EAST)
            }
            body.add(top); body.add(WorkbenchKit.gap(4))
            val detailText = when (key) {
                "appgallery" -> {
                    val official = section.get("officialImported")?.takeIf { it.isJsonPrimitive }?.asInt
                    val deduped = section.get("officialDeduped")?.takeIf { it.isJsonPrimitive }?.asInt
                    if (official != null) {
                        detail + WorkbenchText.text(" · 官方导入 $official / 去重 ${deduped ?: 0}",
                            " · Official $official / deduped ${deduped ?: 0}")
                    } else detail
                }
                else -> detail
            }
            body.add(wrapText(detailText, 10.5f).apply { alignmentX = 0f })
            body.add(WorkbenchKit.gap(5))
            val foot = JPanel(WrapLayout().apply { hgap = JBUI.scale(6); vgap = JBUI.scale(2) }).apply {
                isOpaque = false; alignmentX = 0f
                if (key != "crash") add(WorkbenchBadge(WorkbenchText.text("$findingsCount 项发现", "$findingsCount findings"),
                    WorkbenchStyles.field, WorkbenchStyles.line, WorkbenchStyles.muted, 5, 6, 1, false))
                if (gaps > 0) add(WorkbenchBadge(WorkbenchText.text("$gaps 项待补", "$gaps gaps"),
                    WorkbenchStyles.tint(WorkbenchStyles.warning), WorkbenchStyles.line, WorkbenchStyles.warning, 5, 6, 1, false))
                if (key == "crash" && findingsCount == 0 && gaps == 0)
                    add(WorkbenchBadge(WorkbenchText.text("无故障证据", "No crash evidence"),
                        WorkbenchStyles.field, WorkbenchStyles.line, WorkbenchStyles.tertiary, 5, 6, 1, false))
            }
            body.add(foot)
            body.components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
            val card = object : WorkbenchSurface(12, true) {
                override fun paintComponent(g: Graphics) {
                    val copy = g.create() as Graphics2D
                    copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                    val arc = WorkbenchMetrics.radiusCard
                    copy.color = WorkbenchStyles.card
                    copy.fillRoundRect(0, 0, width, height, arc, arc)
                    copy.color = WorkbenchStyles.line
                    copy.drawRoundRect(0, 0, width - 1, height - 1, arc, arc)
                    copy.dispose()
                }
            }.apply {
                isOpaque = false; border = WorkbenchMetrics.inset(10, 11, 10, 11); layout = BorderLayout()
                add(body, BorderLayout.CENTER)
            }
            grid.add(card)
        }
        sectionsHost.add(grid, BorderLayout.CENTER)
        sectionsHost.revalidate(); sectionsHost.repaint()
    }

    private fun updateReport(data: JsonObject?) {
        reportHost.removeAll()
        val report = data?.getAsJsonObject("report") ?: return
        val official = report.getAsJsonArray("official")?.map { it.asString }.orEmpty()
        val local = report.getAsJsonArray("local")?.map { it.asString }.orEmpty()
        val pending = report.getAsJsonArray("pending")?.map { it.asString }.orEmpty()
        val content = JPanel().apply {
            isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
        }
        content.add(QualityText(WorkbenchText.text("体检汇总", "Preflight summary"), 12.5f, true).apply {
            foreground = WorkbenchStyles.text; border = WorkbenchMetrics.inset(); alignmentX = 0f
        })
        content.add(WorkbenchKit.gap(7))
        interactionRow(WorkbenchText.text("官方体检", "Official"), official, WorkbenchStyles.muted)?.let {
            content.add(it); content.add(WorkbenchKit.gap(7))
        }
        interactionRow(WorkbenchText.text("本地结论", "QualLens"), local, WorkbenchStyles.muted)?.let {
            content.add(it); content.add(WorkbenchKit.gap(7))
        }
        if (pending.isNotEmpty()) {
            val toggle = WorkbenchStyles.quiet(WorkbenchStyles.button(
                pendingLabel(pending.size), "quallens.preflight-pending-toggle") {}).apply {
                font = WorkbenchStyles.font(11f); border = WorkbenchMetrics.inset(3, 6, 3, 6)
            }
            val pendingRow = JPanel(BorderLayout(JBUI.scale(8), 0)).apply {
                isOpaque = false; name = "quallens.preflight-pending"
                add(JLabel(WorkbenchText.text("待补证据", "Pending evidence")).apply {
                    font = WorkbenchStyles.font(11f); foreground = WorkbenchStyles.tertiary
                }, BorderLayout.WEST)
                add(toggle, BorderLayout.EAST)
            }
            content.add(pendingRow)
            val preview = wrapText(pending.take(2).joinToString("\n") { "· $it" } +
                if (pending.size > 2) "\n" + WorkbenchText.text("… 共 ${pending.size} 项", "… ${pending.size} items in total") else "",
                11f, false, WorkbenchStyles.tertiary).apply { alignmentX = 0f }
            content.add(WorkbenchKit.gap(3)); content.add(preview)
            val listBox = JPanel().apply { isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS) }
            pending.forEach { line ->
                listBox.add(wrapText("· $line", 11f, false, WorkbenchStyles.muted).apply {
                    alignmentX = 0f; border = WorkbenchMetrics.inset(2, 0, 2, 0)
                })
            }
            listBox.components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
            val scroll = JBScrollPane(listBox).apply {
                border = WorkbenchMetrics.inset(); isOpaque = false; viewport.isOpaque = false
                horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
                preferredSize = Dimension(0, JBUI.scale(146)); minimumSize = Dimension(0, JBUI.scale(146))
                isVisible = pendingExpanded; name = "quallens.preflight-pending-list"
            }
            content.add(WorkbenchKit.gap(4)); content.add(scroll)
            preview.isVisible = !pendingExpanded
            toggle.addActionListener {
                pendingExpanded = !pendingExpanded
                preview.isVisible = !pendingExpanded
                scroll.isVisible = pendingExpanded
                toggle.text = pendingLabel(pending.size)
                content.revalidate(); content.repaint()
            }
        }
        content.components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
        val card = cardSurface().apply { add(content, BorderLayout.CENTER) }
        reportHost.add(card, BorderLayout.CENTER)
        reportHost.revalidate(); reportHost.repaint()
    }

    private fun pendingLabel(size: Int) = if (pendingExpanded)
        WorkbenchText.text("收起待补证据", "Hide pending") else WorkbenchText.text("展开全部 $size 项", "Show all $size items")

    private fun interactionRow(labelText: String, lines: List<String>, color: Color): JComponent? {
        if (lines.isEmpty()) return null
        val row = object : JPanel(BorderLayout(JBUI.scale(9), 0)) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            override fun getMinimumSize() = Dimension(0, preferredSize.height)
        }.apply {
            isOpaque = false
            add(JLabel(labelText).apply {
                font = WorkbenchStyles.font(11f); foreground = WorkbenchStyles.tertiary
                preferredSize = Dimension(JBUI.scale(64), preferredSize.height)
            }, BorderLayout.WEST)
            val text = wrapText(lines.joinToString("\n") { "· $it" }, 11.5f, false, color)
            add(text, BorderLayout.CENTER)
        }
        return full(row)
    }

    private fun refreshChipCounts() {
        val counts = SeverityCounts(
            allFindings.count { it.get("severity")?.asString == "high" },
            allFindings.count { it.get("severity")?.asString == "medium" },
            allFindings.count { it.get("severity")?.asString == "low" })
        severityChips["all"]?.text = WorkbenchText.text("全部 ${allFindings.size}", "All ${allFindings.size}")
        severityChips["high"]?.text = WorkbenchText.text("高风险 ${counts.high}", "High risk ${counts.high}")
        severityChips["medium"]?.text = WorkbenchText.text("需复核 ${counts.medium}", "Review ${counts.medium}")
        severityChips["low"]?.text = WorkbenchText.text("低风险 ${counts.low}", "Low risk ${counts.low}")
        val sourceCounts = allFindings.groupingBy(::sourceOf).eachCount()
        sourceChips["all"]?.text = WorkbenchText.text("全部来源", "All sources")
        sourceChips["code"]?.text = WorkbenchText.text("代码 ${sourceCounts["code"] ?: 0}", "Code ${sourceCounts["code"] ?: 0}")
        sourceChips["design"]?.text = WorkbenchText.text("设计 ${sourceCounts["design"] ?: 0}", "Design ${sourceCounts["design"] ?: 0}")
        sourceChips["appgallery"]?.text = WorkbenchText.text("上架 ${sourceCounts["appgallery"] ?: 0}", "Release ${sourceCounts["appgallery"] ?: 0}")
        listOf(severityChips.values, sourceChips.values).forEach { chips ->
            chips.forEach { it.revalidate(); it.parent?.revalidate() }
        }
    }

    private fun clearFilters() {
        severity = "all"; source = "all"; query = ""
        if (search.text.isNotEmpty()) run { search.text = "" }
        severityChips["all"]?.isSelected = true; sourceChips["all"]?.isSelected = true
        applyFilters()
    }

    private fun applyFilters() {
        val needle = query.lowercase()
        filteredGroups = allGroups.mapNotNull { group ->
            if (severity != "all" && group.severity != severity) return@mapNotNull null
            if (source != "all" && group.source != source) return@mapNotNull null
            if (needle.isNotEmpty() && group.findings.none { matchesQuery(it, needle) }) return@mapNotNull null
            group
        }
        pager.update(filteredGroups.size, reset = true)
        val shownFindings = filteredGroups.sumOf { group ->
            if (needle.isBlank()) group.findings.size else group.findings.count { matchesQuery(it, needle) }
        }
        countLabel.text = WorkbenchText.text("显示 ${filteredGroups.size} 类 / $shownFindings 项 · 共 ${allFindings.size} 项",
            "${filteredGroups.size} groups / $shownFindings findings · ${allFindings.size} total")
        countLabel.toolTipText = countLabel.text
        clearButton.isVisible = severity != "all" || source != "all" || query.isNotEmpty()
        renderFindingsPage()
    }

    private fun matchesQuery(finding: JsonObject, needle: String): Boolean {
        val fields = listOf("message", "messageEn", "suggestion", "suggestionEn", "ruleId", "file", "category")
        return fields.any { finding.get(it)?.takeIf { value -> value.isJsonPrimitive }?.asString?.lowercase()?.contains(needle) == true }
    }

    private fun renderFindingsPage() {
        findingsList.removeAll()
        val visibleGroups = filteredGroups.let { if (it.isEmpty()) emptyList() else pager.visible(it) }
        noGroup.isVisible = filteredGroups.isEmpty()
        pager.isVisible = filteredGroups.size > 10
        visibleGroups.forEach { group ->
            findingsList.add(groupCard(group))
            findingsList.add(WorkbenchKit.gap(6))
        }
        findingsList.revalidate(); findingsList.repaint()
    }

    private fun wireClicks(component: Component, action: () -> Unit) {
        component.addMouseListener(object : MouseAdapter() {
            override fun mouseClicked(e: MouseEvent) {
                if (SwingUtilities.isLeftMouseButton(e)) action()
            }
        })
        if (component is Container) component.components.forEach { wireClicks(it, action) }
    }

    private fun severityLabel(severity: String) = when (severity) {
        "high" -> WorkbenchText.text("高风险", "High")
        "medium" -> WorkbenchText.text("需复核", "Review")
        else -> WorkbenchText.text("低风险", "Low")
    }

    private fun sourceLabel(source: String) = when (source) {
        "design" -> WorkbenchText.text("设计", "Design")
        "appgallery" -> WorkbenchText.text("上架", "Release")
        else -> WorkbenchText.text("代码", "Code")
    }

    private fun groupCard(group: CheckGroup): JComponent {
        val expandedGroup = group.key in expanded
        val needle = query.lowercase()
        val occurrences = if (needle.isBlank()) group.findings else group.findings.filter { matchesQuery(it, needle) }
        val first = occurrences.firstOrNull() ?: group.findings.first()
        val firstMessage = WorkbenchText.finding(first, "message")
        val variants = occurrences.map { WorkbenchText.finding(it, "message") }.distinct()
        val summary = if (variants.size <= 1) firstMessage else firstMessage +
            WorkbenchText.text("（共 ${variants.size} 种）", " (${variants.size} variants)")
        val tone = QualityPresentation.color(group.severity)
        val header = object : JPanel(BorderLayout()) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            override fun getMinimumSize() = Dimension(0, preferredSize.height)
        }.apply {
            isOpaque = false; cursor = Cursor.getPredefinedCursor(Cursor.HAND_CURSOR)
            getAccessibleContext().accessibleName = "${severityLabel(group.severity)} ${group.ruleId} ${occurrences.size} $summary"
            toolTipText = WorkbenchText.text("点击展开或收起 ${group.ruleId}", "Click to expand or collapse ${group.ruleId}")
            val meta = JPanel(WrapLayout().apply { hgap = JBUI.scale(5); vgap = JBUI.scale(3) }).apply {
                isOpaque = false
                add(JLabel(WorkbenchIcons.get(if (expandedGroup) "chevron" else "chevron-right", 10, WorkbenchStyles.tertiary)))
                add(WorkbenchBadge(severityLabel(group.severity), WorkbenchStyles.tint(tone), WorkbenchStyles.line, tone, 5, 6, 1, true))
                add(JLabel(group.ruleId).apply {
                    font = java.awt.Font(java.awt.Font.MONOSPACED, java.awt.Font.PLAIN, WorkbenchStyles.font(10.5f).size)
                    foreground = WorkbenchStyles.tertiary
                })
                add(WorkbenchBadge(WorkbenchText.text("×${occurrences.size}", "×${occurrences.size}"),
                    WorkbenchStyles.field, WorkbenchStyles.line, WorkbenchStyles.muted, 5, 5, 1, false))
                add(WorkbenchBadge(sourceLabel(group.source), WorkbenchStyles.field, WorkbenchStyles.line, WorkbenchStyles.muted, 5, 6, 1, false))
            }
            add(meta, BorderLayout.NORTH)
            val message = wrapText(summary, 12.5f, true, WorkbenchStyles.text).apply {
                border = WorkbenchMetrics.inset(4, 0, 0, 0)
            }
            add(message, BorderLayout.CENTER)
            wireClicks(this) {
                if (expandedGroup) expanded.remove(group.key) else expanded.add(group.key)
                renderFindingsPage()
            }
        }
        val body = JPanel().apply { isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS) }
        if (expandedGroup) {
            val suggestion = WorkbenchText.finding(first, "suggestion")
            if (suggestion.isNotBlank()) {
                body.add(WorkbenchKit.gap(7))
                body.add(full(wrapText(WorkbenchText.text("建议：", "Suggestion: ") + suggestion, 11.5f, false, WorkbenchStyles.muted)))
            }
            val showEverything = group.key in showAll
            val visibleOccurrences = if (showEverything) occurrences else occurrences.take(6)
            body.add(WorkbenchKit.gap(6))
            visibleOccurrences.forEach { finding ->
                val line = finding.get("line")?.takeIf { it.isJsonPrimitive }?.asInt
                val column = finding.get("column")?.takeIf { it.isJsonPrimitive }?.asInt
                val file = finding.get("file")?.asString.orEmpty()
                val message = WorkbenchText.finding(finding, "message")
                val variant = message.takeIf { it != firstMessage }
                val location = listOfNotNull(file.takeIf { it.isNotBlank() },
                    line?.let { "L$it${column?.let { c -> ":$c" }.orEmpty()}" }).joinToString(":")
                val row = JPanel().apply {
                    isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
                    border = WorkbenchMetrics.inset(4, 0, 2, 2)
                }
                if (variant != null) row.add(wrapText("· $variant", 11f, false, WorkbenchStyles.text).apply { alignmentX = 0f })
                row.add(wrapText((if (variant == null) "•  " else "   ") + location, 10f, false, WorkbenchStyles.tertiary).apply {
                    alignmentX = 0f; toolTipText = "$message · $location"
                })
                row.components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
                body.add(full(row))
            }
            if (occurrences.size > 6) {
                val more = WorkbenchStyles.quiet(WorkbenchStyles.button(
                    if (showEverything) WorkbenchText.text("收起，仅看前 6 处", "Collapse to first 6")
                    else WorkbenchText.text("显示全部 ${occurrences.size} 处", "Show all ${occurrences.size}"), "quallens.preflight-group-more") {
                    if (showEverything) showAll.remove(group.key) else showAll.add(group.key)
                    renderFindingsPage()
                }).apply { font = WorkbenchStyles.font(11f); border = WorkbenchMetrics.inset(4, 6, 4, 6) }
                body.add(WorkbenchKit.gap(3)); body.add(full(more))
            }
            body.components.filterIsInstance<JComponent>().forEach { it.alignmentX = 0f }
        }
        return object : WorkbenchSurface(10, true) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            override fun getMinimumSize() = Dimension(0, preferredSize.height)
        }.apply {
            name = "quallens.preflight-group-${group.ruleId}"; background = WorkbenchStyles.card
            border = WorkbenchMetrics.inset(9, 11, 9, 11); layout = BorderLayout()
            add(header, BorderLayout.CENTER)
            if (expandedGroup) add(body, BorderLayout.SOUTH)
        }
    }
}
