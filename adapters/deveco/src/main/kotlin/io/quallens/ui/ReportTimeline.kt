package io.quallens.ui

import com.google.gson.JsonObject
import com.intellij.util.ui.JBUI
import java.awt.BorderLayout
import javax.swing.Box
import javax.swing.BoxLayout
import javax.swing.JComponent
import javax.swing.JLabel
import javax.swing.JPanel

/** One evidence badge a timeline step points at. */
data class TimelineRefView(val id: String, val source: String, val kind: String)

/** One step of the report's reading path. Titles are localized by `kind`. */
data class TimelineStepView(
    val id: String,
    val kind: String,
    val status: String,
    val count: Int,
    val total: Int?,
    val refs: List<TimelineRefView>,
)

/**
 * Reads `report.timeline` defensively. The payload comes from the CLI, so an
 * unknown step kind, status or reference is dropped instead of being shown as a
 * fact; the panel never invents a step the report did not record.
 */
object ReportTimelineIndex {
    private val kinds = setOf("scope", "dimensions", "findings", "evidence", "gaps", "verification")
    private val statuses = setOf("done", "warn", "missing")

    fun steps(report: JsonObject?): List<TimelineStepView> {
        val timeline = report?.get("timeline")?.takeIf { it.isJsonObject }?.asJsonObject ?: return emptyList()
        val array = timeline.get("steps")?.takeIf { it.isJsonArray }?.asJsonArray ?: return emptyList()
        return array.mapNotNull { element ->
            val step = element.takeIf { it.isJsonObject }?.asJsonObject ?: return@mapNotNull null
            val kind = step.get("kind")?.takeIf { it.isJsonPrimitive }?.asString ?: return@mapNotNull null
            if (kind !in kinds) return@mapNotNull null
            val status = step.get("status")?.takeIf { it.isJsonPrimitive }?.asString ?: return@mapNotNull null
            if (status !in statuses) return@mapNotNull null
            val count = step.get("count")?.takeIf { it.isJsonPrimitive }?.asInt ?: return@mapNotNull null
            val total = step.get("total")?.takeIf { it.isJsonPrimitive }?.asInt
            val refs = step.get("refs")?.takeIf { it.isJsonArray }?.asJsonArray?.mapNotNull { item ->
                val ref = item.takeIf { it.isJsonObject }?.asJsonObject ?: return@mapNotNull null
                val id = ref.get("id")?.takeIf { it.isJsonPrimitive }?.asString ?: return@mapNotNull null
                val source = ref.get("source")?.takeIf { it.isJsonPrimitive }?.asString ?: return@mapNotNull null
                TimelineRefView(id, source, ref.get("kind")?.takeIf { it.isJsonPrimitive }?.asString ?: "other")
            }?.take(6).orEmpty()
            TimelineStepView(step.get("id")?.takeIf { it.isJsonPrimitive }?.asString ?: kind, kind, status, count, total, refs)
        }.take(8)
    }

    fun label(kind: String): String = when (kind) {
        "scope" -> WorkbenchText.text("扫描范围", "Scope")
        "dimensions" -> WorkbenchText.text("规则检查", "Rules")
        "findings" -> WorkbenchText.text("发现", "Findings")
        "evidence" -> WorkbenchText.text("证据", "Evidence")
        "gaps" -> WorkbenchText.text("缺口", "Gaps")
        "verification" -> WorkbenchText.text("整改验证", "Verification")
        else -> kind
    }
}

/**
 * The reading path above the result: scope → rules → findings → evidence → gaps,
 * with the evidence badges the report recorded. A badge selects that entry in
 * the Evidence tab; the strip itself makes no claim the report did not make.
 */
class ReportTimelinePanel(private val openEvidence: (String) -> Unit) : JPanel(BorderLayout(0, 4)) {
    private val heading = WorkbenchStyles.label(WorkbenchText.text("阅读路径", "Reading path"), 10, true).apply {
        name = "quallens.timeline-title"
        foreground = WorkbenchStyles.muted
    }
    private val body = JPanel().apply {
        name = "quallens.timeline"
        isOpaque = false
        layout = BoxLayout(this, BoxLayout.Y_AXIS)
    }

    init {
        isOpaque = false
        name = "quallens.timeline-panel"
        border = JBUI.Borders.empty(2, 0, 6, 0)
        add(heading, BorderLayout.NORTH)
        add(body, BorderLayout.CENTER)
        isVisible = false
    }

    fun update(report: JsonObject?) {
        val steps = ReportTimelineIndex.steps(report)
        body.removeAll()
        isVisible = steps.isNotEmpty()
        steps.forEach { step ->
            body.add(row(step))
            body.add(Box.createVerticalStrut(JBUI.scale(3)))
        }
        revalidate()
        repaint()
    }

    private fun tone(status: String): java.awt.Color = when (status) {
        "done" -> WorkbenchStyles.success
        "warn" -> WorkbenchStyles.warning
        else -> WorkbenchStyles.danger
    }

    private fun row(step: TimelineStepView): JComponent {
        val count = if (step.total != null) "${step.count}/${step.total}" else step.count.toString()
        val text = "${ReportTimelineIndex.label(step.kind)} · $count"
        val dot = JLabel("●").apply {
            foreground = tone(step.status)
            font = WorkbenchStyles.font(9f)
        }
        val row = JPanel(WrapLayout()).apply {
            isOpaque = false
            name = "quallens.timeline-step-${step.id}"
            accessibleContext.accessibleName = "$text ${step.status}"
            add(dot)
            add(WorkbenchStyles.label(text, 10).apply { foreground = WorkbenchStyles.text })
            step.refs.take(3).forEach { ref ->
                val label = ref.source.substringAfterLast('/').take(24)
                add(WorkbenchStyles.tag(label, WorkbenchStyles.accent).apply {
                    toolTipText = "${ref.kind} · ${ref.source}"
                    accessibleContext.accessibleName = WorkbenchText.text("证据", "Evidence") + " " + ref.source
                    cursor = java.awt.Cursor.getPredefinedCursor(java.awt.Cursor.HAND_CURSOR)
                    addMouseListener(object : java.awt.event.MouseAdapter() {
                        override fun mouseClicked(event: java.awt.event.MouseEvent) { openEvidence(ref.id) }
                    })
                })
            }
            if (step.refs.size > 3) add(WorkbenchStyles.label("+${step.refs.size - 3}", 9).apply {
                foreground = WorkbenchStyles.tertiary
            })
        }
        row.toolTipText = step.refs.joinToString("\n") { "${it.kind} · ${it.source}" }.ifBlank { text }
        return row
    }
}
