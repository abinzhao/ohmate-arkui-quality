package io.quallens.ui

import com.google.gson.JsonObject
import com.intellij.util.ui.JBUI
import io.quallens.service.QualityTask
import java.awt.BasicStroke
import java.awt.Color
import java.awt.Dimension
import java.awt.Graphics
import java.awt.Graphics2D
import java.awt.RenderingHints
import java.awt.event.ComponentAdapter
import java.awt.event.ComponentEvent
import javax.swing.JComponent

/** 设计审阅结果：报告优先，Token、页面与发现都在同一滚动页。 */
class DesignReviewPanel(private val export: () -> Unit, private val preview: (JsonObject) -> Unit, private val back: () -> Unit) :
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
    private var currentRun: JsonObject? = null

    init {
        column.add(WorkbenchKit.breadcrumb(WorkbenchKit.text("设计", "Design"), WorkbenchKit.text("审阅", "Review")))
        column.add(WorkbenchKit.gap(6))
        column.add(summary)
        column.add(WorkbenchKit.gap(3))
        column.add(meta)
        column.add(WorkbenchKit.gap(10))
        column.add(content)
        content.add(empty)
        column.add(WorkbenchKit.gap(10))
        column.add(WorkbenchKit.actionGrid(
            WorkbenchKit.primary(WorkbenchKit.text("导出审阅报告", "Export review"), "download", "quallens.design-review-export", export),
            previewButton
        ))
        column.add(WorkbenchKit.gap(4))
        column.add(WorkbenchKit.link(WorkbenchKit.text("返回", "Back"), "quallens.design-review-back", back))
    }

    fun setReport(task: QualityTask?, report: ReportView?) {
        currentRun = report?.report
        val data = currentRun?.get("data")?.takeIf { it.isJsonObject }?.asJsonObject
        val profile = data?.getAsJsonObject("profile")
        val audit = data?.getAsJsonObject("audit")
        val theme = data?.getAsJsonObject("theme")
        summary.text = data?.get("summary")?.asString ?: WorkbenchKit.text("尚未生成设计审阅", "No design review yet")
        meta.text = listOfNotNull(
            profile?.get("product")?.asString,
            profile?.getAsJsonArray("devices")?.joinToString(" · ") { it.asString },
            WorkbenchKit.text("${profile?.getAsJsonArray("pages")?.size() ?: 0} 个页面", "${profile?.getAsJsonArray("pages")?.size() ?: 0} pages"),
            WorkbenchKit.text("${audit?.getAsJsonArray("groups")?.size() ?: audit?.getAsJsonArray("findings")?.size() ?: 0} 问题组", "${audit?.getAsJsonArray("groups")?.size() ?: audit?.getAsJsonArray("findings")?.size() ?: 0} issue groups")
        ).joinToString(" · ")
        previewButton.isEnabled = currentRun != null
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
            )).apply { border = JBUI.Borders.empty(12) }
            content.add(metrics)
            if (recommendations != null && recommendations.size() > 0) {
                content.add(WorkbenchKit.gap(10))
                content.add(WorkbenchKit.card(WorkbenchKit.vertical(
                    WorkbenchKit.label(WorkbenchKit.text("优先整改", "Priority actions"), 11f, true, WorkbenchStyles.text),
                    WorkbenchKit.gap(6),
                    WorkbenchKit.description(recommendationsText(recommendations))
                )).apply { border = JBUI.Borders.empty(12) })
            }
            content.add(WorkbenchKit.gap(10))
            palette.setData(colors, theme)
            palette.alignmentX = 0f
            palette.maximumSize = Dimension(Int.MAX_VALUE, palette.preferredSize.height)
            palette.minimumSize = Dimension(0, palette.preferredSize.height)
            content.add(WorkbenchKit.card(WorkbenchKit.vertical(
                WorkbenchKit.label(WorkbenchKit.text("配色与主题", "Palette and theme"), 11f, true, WorkbenchStyles.text),
                WorkbenchKit.gap(6), palette
            )).apply { border = JBUI.Borders.empty(12) })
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
                )).apply { border = JBUI.Borders.empty(12) })
            }
            val missing = audit?.getAsJsonArray("missing")?.joinToString("\n") { "• ${it.asString}" }.orEmpty()
            if (missing.isNotBlank()) {
                content.add(WorkbenchKit.gap(10))
                content.add(WorkbenchKit.note("alert", missing, WorkbenchStyles.warning))
            }
            content.add(WorkbenchKit.gap(10))
            content.add(WorkbenchKit.card(WorkbenchKit.vertical(
                WorkbenchKit.label(WorkbenchKit.text("问题分组", "Issue groups"), 11f, true, WorkbenchStyles.text),
                WorkbenchKit.gap(6),
                WorkbenchKit.description(findingsText(groups, coverage, verification, findings, dimensions)).apply {
                    name = "quallens.design-review-groups"
                }
            )).apply { border = JBUI.Borders.empty(12) })
        }
        content.revalidate(); content.repaint(); revalidate(); repaint()
    }

    fun themeChanged() { palette.repaint(); repaint() }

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
                             verification: com.google.gson.JsonArray?,
                             findings: com.google.gson.JsonArray?, dimensions: com.google.gson.JsonArray?): String {
        if (groups == null || groups.size() == 0) return legacyFindingsText(findings, dimensions)
        val checked = coverage?.count { it.asJsonObject.get("status")?.asString == "checked" } ?: 0
        val partial = coverage?.count { it.asJsonObject.get("status")?.asString == "partial" } ?: 0
        val unverified = coverage?.count { it.asJsonObject.get("status")?.asString == "unverified" } ?: 0
        val details = groups.take(12).joinToString("\n\n") { element ->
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
                WorkbenchText.text("影响：", "Impact: ") + group.get("impact")?.asString.orEmpty(),
                WorkbenchText.text("建议：", "Fix: ") + group.get("suggestion")?.asString.orEmpty(),
                WorkbenchText.text("复检：", "Verify: ") + group.get("verification")?.asString.orEmpty(),
                files.takeIf { it.isNotBlank() }
            ).joinToString("\n")
        }
        val coverageText = WorkbenchText.text(
            "覆盖：已检查 $checked · 启发式 $partial · 待运行验证 $unverified",
            "Coverage: checked $checked · heuristic $partial · runtime pending $unverified")
        val verificationText = verification?.take(5)?.joinToString("\n") { "- ${it.asJsonObject.get("title")?.asString.orEmpty()}" }.orEmpty()
        return listOf(coverageText, details,
            if (verificationText.isBlank()) "" else WorkbenchText.text("运行验证清单", "Runtime verification") + "\n" + verificationText
        ).filter { it.isNotBlank() }.joinToString("\n\n")
    }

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
    private var colors: com.google.gson.JsonArray? = null
    private var theme: JsonObject? = null
    init {
        isOpaque = false; name = "quallens.design-review-palette-view"
        addComponentListener(object : ComponentAdapter() { override fun componentResized(e: ComponentEvent) { revalidate(); repaint() } })
    }
    fun setData(value: com.google.gson.JsonArray?, themeValue: JsonObject? = null) {
        colors = value?.deepCopy(); theme = themeValue?.deepCopy(); revalidate(); repaint()
    }
    override fun getPreferredSize(): Dimension {
        val width = (this.width.takeIf { it > 0 } ?: JBUI.scale(520)).coerceAtLeast(JBUI.scale(260))
        val count = colors?.size() ?: 0
        val cols = if (width < JBUI.scale(440)) 2 else 4
        val colorRows = ((count + cols - 1) / cols).coerceAtLeast(1)
        val roleRows = theme?.getAsJsonArray("semanticRoles")?.size()?.coerceAtMost(8) ?: 0
        return Dimension(width, colorRows * JBUI.scale(54) + if (roleRows > 0) JBUI.scale(8 + roleRows * 27) else 0)
    }
    override fun paintComponent(g: Graphics) {
        val copy = g.create() as Graphics2D
        copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
        val values = colors ?: return copy.dispose()
        val cols = if (width < JBUI.scale(440)) 2 else 4
        val gap = JBUI.scale(6)
        val cell = (width - gap * (cols - 1)) / cols
        values.take(16).forEachIndexed { index, element ->
            val item = element.asJsonObject
            val col = index % cols; val row = index / cols
            val x = col * (cell + gap); val y = row * JBUI.scale(54)
            copy.color = parseColor(item.get("value")?.asString)
            copy.fillRoundRect(x, y, cell, JBUI.scale(28), JBUI.scale(8), JBUI.scale(8))
            copy.color = WorkbenchStyles.line; copy.stroke = BasicStroke(1f)
            copy.drawRoundRect(x, y, cell - 1, JBUI.scale(28) - 1, JBUI.scale(8), JBUI.scale(8))
            copy.color = WorkbenchStyles.text; copy.font = WorkbenchStyles.font(9.5f, true)
            copy.drawString(clip(item.get("name")?.asString.orEmpty(), copy, cell), x, y + JBUI.scale(40))
            copy.color = WorkbenchStyles.tertiary; copy.font = WorkbenchStyles.font(8.5f)
            copy.drawString(clip(item.get("value")?.asString.orEmpty(), copy, cell), x, y + JBUI.scale(51))
        }
        val colorRows = ((values.size() + cols - 1) / cols).coerceAtLeast(1)
        val roles = theme?.getAsJsonArray("semanticRoles")
        if (roles != null && roles.size() > 0) {
            var y = colorRows * JBUI.scale(54) + JBUI.scale(6)
            roles.take(8).forEachIndexed { index, element ->
                val role = element.asJsonObject
                copy.color = WorkbenchStyles.text; copy.font = WorkbenchStyles.font(9.8f, true)
                copy.drawString(role.get("role")?.asString.orEmpty(), 0, y + JBUI.scale(14))
                copy.color = WorkbenchStyles.tertiary; copy.font = WorkbenchStyles.font(9.3f)
                val token = role.get("token")?.asString ?: "—"
                copy.drawString(clip(token, copy, (width * 0.55).toInt()), JBUI.scale(112), y + JBUI.scale(14))
                val status = when (role.get("status")?.asString) {
                    "checked" -> WorkbenchText.text("已覆盖", "Covered")
                    "partial" -> WorkbenchText.text("深色待确认", "Dark pending")
                    else -> WorkbenchText.text("未找到", "Missing")
                }
                copy.color = when (role.get("status")?.asString) {
                    "checked" -> WorkbenchStyles.success
                    "partial" -> WorkbenchStyles.warning
                    else -> WorkbenchStyles.tertiary
                }
                copy.drawString(status, width - JBUI.scale(74), y + JBUI.scale(14))
                if (index < roles.size() - 1) {
                    copy.color = WorkbenchStyles.line; copy.fillRect(0, y + JBUI.scale(21), width, 1)
                }
                y += JBUI.scale(27)
            }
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
