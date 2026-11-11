package io.quallens.ui

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextField
import com.intellij.util.ui.JBUI
import io.quallens.service.QualityTask
import java.awt.BorderLayout
import java.awt.Dimension
import java.awt.Color
import java.awt.Graphics
import java.awt.Graphics2D
import java.awt.RenderingHints
import java.awt.event.ComponentAdapter
import java.awt.event.ComponentEvent
import javax.swing.JComponent
import javax.swing.JCheckBox
import javax.swing.JPanel
import javax.swing.JTextArea

/** 设计任务：审阅已有工程，或从产品简报生成可审阅的设计合同与页面蓝图。 */
class DesignFormPanel(private val start: (JsonObject) -> Unit, back: () -> Unit) :
    WorkbenchPage("design-form", "quallens.design-form-scroll") {
    private var mode = "audit"
    private val brief: JTextArea = QualityText("", 11f).apply {
        isEditable = true; rows = 5; lineWrap = true; wrapStyleWord = true
        background = WorkbenchStyles.card; border = JBUI.Borders.empty(8, 9); name = "quallens.design-brief"
    }
    private val product = JBTextField().apply { name = "quallens.design-product"; emptyText.text = WorkbenchKit.text("自动使用当前产品", "Use the current product") }
    private val accent = JBTextField().apply { name = "quallens.design-accent"; emptyText.text = "#4F7CFF" }
    private val deviceBoxes = linkedMapOf(
        "phone" to JCheckBox(WorkbenchKit.text("手机", "Phone"), true),
        "foldable" to JCheckBox(WorkbenchKit.text("折叠屏", "Foldable"), true),
        "tablet" to JCheckBox(WorkbenchKit.text("平板", "Tablet"), true),
        "pc" to JCheckBox(WorkbenchKit.text("电脑", "PC"), true)
    ).onEach { (_, box) -> box.isOpaque = false; box.font = WorkbenchStyles.font(10.5f) }
    private val message = WorkbenchKit.description("")
    private val startButton = WorkbenchKit.primary(WorkbenchKit.text("生成设计审阅", "Generate design review"),
        "spark", "quallens.design-start") {
        runCatching { start(input()) }.onFailure { message.text = it.message ?: WorkbenchKit.text("输入无效，已保留当前内容", "Invalid input; your content is preserved") }
    }

    init {
        column.add(WorkbenchKit.breadcrumb(WorkbenchKit.text("设计", "Design")))
        column.add(WorkbenchKit.gap(6))
        column.add(WorkbenchKit.title(WorkbenchKit.text("设计审阅与蓝图", "Design review and blueprint")))
        column.add(WorkbenchKit.gap(3))
        column.add(WorkbenchKit.description(WorkbenchKit.text(
            "从真实工程读取页面、组件、主题资源与设备声明；没有设计稿也能形成可审阅的 HarmonyOS 设计合同。",
            "Read pages, components, theme resources and device declarations from the project. Build a reviewable HarmonyOS design contract even without a design file.")))
        column.add(WorkbenchKit.gap(11))
        val modePanel = WorkbenchKit.segment(listOf("audit" to WorkbenchKit.text("审阅工程", "Audit project"),
            "generate" to WorkbenchKit.text("生成蓝图", "Generate blueprint")), mode, "quallens.design-mode") { selected ->
            mode = selected
            startButton.text = if (mode == "generate") WorkbenchKit.text("生成设计方案", "Generate design proposal")
            else WorkbenchKit.text("生成设计审阅", "Generate design review")
            startButton.accessibleContext.accessibleName = startButton.text
        }
        column.add(modePanel)
        column.add(WorkbenchKit.gap(10))
        val form = WorkbenchKit.vertical().apply { border = JBUI.Borders.empty(10, 12) }
        form.add(WorkbenchKit.label(WorkbenchKit.text("产品简报（可选）", "Product brief (optional)"), 10.5f, true, WorkbenchStyles.text))
        form.add(WorkbenchKit.gap(4))
        form.add(object : JPanel(BorderLayout()) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        }.apply {
            isOpaque = false
            add(WorkbenchSurface(10).apply {
                background = WorkbenchStyles.card; border = JBUI.Borders.empty(2)
                add(JBScrollPane(brief).apply {
                    border = JBUI.Borders.empty(); isOpaque = false; viewport.isOpaque = false
                    horizontalScrollBarPolicy = javax.swing.ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
                }, BorderLayout.CENTER)
            }, BorderLayout.CENTER)
        })
        form.add(WorkbenchKit.gap(10))
        form.add(WorkbenchKit.label(WorkbenchKit.text("产品与品牌", "Product and brand"), 10.5f, true, WorkbenchStyles.text))
        form.add(WorkbenchKit.gap(4))
        form.add(WorkbenchKit.horizontal(
            WorkbenchKit.vertical(WorkbenchKit.description(WorkbenchKit.text("产品", "Product")), product),
            WorkbenchKit.vertical(WorkbenchKit.description(WorkbenchKit.text("强调色", "Accent")), accent)
        ))
        form.add(WorkbenchKit.gap(10))
        form.add(WorkbenchKit.label(WorkbenchKit.text("目标设备", "Target devices"), 10.5f, true, WorkbenchStyles.text))
        form.add(WorkbenchKit.gap(3))
        form.add(WorkbenchKit.horizontal(*deviceBoxes.values.toTypedArray()))
        form.add(WorkbenchKit.gap(8))
        form.add(WorkbenchKit.note("info", WorkbenchKit.text(
            "设计板是可审阅提案；静态规则不会替代真机、读屏、对比度和 ATS 验收。",
            "The board is a reviewable proposal. Static rules do not replace device, screen-reader, contrast or ATS verification."), WorkbenchStyles.accent))
        column.add(WorkbenchKit.card(form))
        column.add(WorkbenchKit.gap(10))
        column.add(startButton)
        column.add(WorkbenchKit.gap(4))
        column.add(message)
        column.add(WorkbenchKit.gap(8))
        column.add(WorkbenchKit.link(WorkbenchKit.text("返回", "Back"), "quallens.design-back", back))
    }

    fun update(productName: String) {
        if (product.text.isBlank() && productName.isNotBlank()) product.text = productName
    }

    fun input(): JsonObject = JsonObject().apply {
        addProperty("mode", mode)
        if (brief.text.isNotBlank()) addProperty("brief", brief.text.trim())
        if (product.text.isNotBlank()) addProperty("product", product.text.trim())
        if (accent.text.isNotBlank()) add("brand", JsonObject().apply { addProperty("accent", accent.text.trim()) })
        val selectedDevices = deviceBoxes.filterValues { it.isSelected }.keys
        require(selectedDevices.isNotEmpty()) { "请至少选择一个目标设备" }
        add("devices", JsonArray().apply { selectedDevices.forEach { add(it) } })
    }
}

/** 设计结果：设计板优先，发现与证据边界放在同一滚动页。 */
class DesignResultPanel(private val export: () -> Unit, private val back: () -> Unit) :
    WorkbenchPage("design-result", "quallens.design-result-scroll") {
    private val summary = QualityText("", 13f, true).apply { name = "quallens.design-summary"; foreground = WorkbenchStyles.text }
    private val meta = QualityText("", 10.5f).apply { name = "quallens.design-meta"; foreground = WorkbenchStyles.tertiary }
    private val board = DesignBoardView().apply { name = "quallens.design-board" }
    private val findings = QualityText("", 10.5f).apply { name = "quallens.design-findings" }
    private val empty = WorkbenchStyles.emptyState("spark", WorkbenchKit.text("等待设计任务", "Waiting for a design task"),
        WorkbenchKit.text("运行设计审阅后，这里会显示 Token、页面蓝图与发现。", "Run a design review to see tokens, page blueprints and findings."))
    private val content = WorkbenchKit.vertical()

    init {
        column.add(WorkbenchKit.breadcrumb(WorkbenchKit.text("设计", "Design"), WorkbenchKit.text("结果", "Results")))
        column.add(WorkbenchKit.gap(6))
        column.add(summary)
        column.add(WorkbenchKit.gap(3))
        column.add(meta)
        column.add(WorkbenchKit.gap(10))
        column.add(content)
        content.add(empty)
        column.add(WorkbenchKit.gap(10))
        column.add(WorkbenchKit.actionGrid(
            WorkbenchKit.primary(WorkbenchKit.text("导出设计包", "Export design bundle"), "download", "quallens.design-export", export),
            WorkbenchKit.ghost(WorkbenchKit.text("返回", "Back"), "arrow-left", "quallens.design-result-back", back)
        ))
    }

    fun setReport(task: QualityTask?, report: ReportView?) {
        val run = report?.report
        val data = run?.get("data")?.takeIf { it.isJsonObject }?.asJsonObject
        val html = data?.get("html")?.asString.orEmpty()
        val profile = data?.getAsJsonObject("profile")
        val audit = data?.getAsJsonObject("audit")
        summary.text = data?.get("summary")?.asString ?: WorkbenchKit.text("尚未生成设计结果", "No design result yet")
        meta.text = listOfNotNull(
            profile?.get("product")?.asString,
            profile?.getAsJsonArray("devices")?.joinToString(" · ") { it.asString },
            WorkbenchKit.text("${profile?.getAsJsonArray("pages")?.size() ?: 0} 个页面", "${profile?.getAsJsonArray("pages")?.size() ?: 0} pages"),
            WorkbenchKit.text("${audit?.getAsJsonArray("findings")?.size() ?: 0} 项发现", "${audit?.getAsJsonArray("findings")?.size() ?: 0} findings"),
            data?.getAsJsonArray("codeFiles")?.size()?.takeIf { it > 0 }?.let {
                WorkbenchKit.text("$it 个 ArkTS 提案", "$it ArkTS proposals")
            }
        ).joinToString(" · ")
        content.removeAll()
        if (html.isBlank()) content.add(empty) else {
            board.setData(data)
            content.add(WorkbenchKit.card(board).apply { border = JBUI.Borders.empty(10) })
            val missing = audit?.getAsJsonArray("missing")?.joinToString("\n") { "• ${it.asString}" }.orEmpty()
            if (missing.isNotBlank()) {
                content.add(WorkbenchKit.gap(10))
                content.add(WorkbenchKit.note("alert", missing, WorkbenchStyles.warning))
            }
        }
        content.revalidate(); content.repaint(); revalidate(); repaint()
    }

    fun themeChanged() { board.repaint(); repaint() }
}

/** Swing 原生设计板：不依赖宿主对现代 CSS/SVG 的支持，保持真实缩放和可读性。 */
private class DesignBoardView : JComponent() {
    private var data: JsonObject? = null
    private var measuredWidth = 0
    init {
        isOpaque = false; name = "quallens.design-board-view"
        addComponentListener(object : ComponentAdapter() {
            override fun componentResized(e: ComponentEvent) {
                if (width != measuredWidth) { measuredWidth = width; revalidate(); repaint() }
            }
        })
    }
    fun setData(value: JsonObject?) { data = value?.deepCopy(); revalidate(); repaint() }
    private fun profile() = data?.getAsJsonObject("profile")
    private fun audit() = data?.getAsJsonObject("audit")
    private fun tokenSet() = profile()?.getAsJsonObject("visualSystem")
    private fun pages() = profile()?.getAsJsonArray("pages")
    private fun colors() = tokenSet()?.getAsJsonArray("colors")
    private fun findings() = audit()?.getAsJsonArray("findings")
    private fun accent(): Color = parseColor(tokenSet()?.get("accent")?.asString, WorkbenchStyles.accent)
    override fun getPreferredSize(): Dimension {
        val width = (this.width.takeIf { it > 0 } ?: JBUI.scale(620)).coerceAtLeast(JBUI.scale(320))
        val pageCount = pages()?.size() ?: 0
        val cols = if (width < JBUI.scale(520)) 2 else 3
        val pageRows = (pageCount + cols - 1) / cols
        val colorRows = ((colors()?.size() ?: 0) + 5) / 6
        return Dimension(width, JBUI.scale(250 + pageRows * 142 + colorRows * 52 + 150))
    }
    override fun paintComponent(g: Graphics) {
        val copy = g.create() as Graphics2D
        copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
        copy.color = WorkbenchStyles.surface
        copy.fillRoundRect(0, 0, width, height, JBUI.scale(18), JBUI.scale(18))
        copy.color = WorkbenchStyles.line
        copy.drawRoundRect(0, 0, width - 1, height - 1, JBUI.scale(18), JBUI.scale(18))
        val left = JBUI.scale(18)
        val right = width - JBUI.scale(18)
        val top = JBUI.scale(18)
        val product = profile()?.get("product")?.asString ?: WorkbenchKit.text("当前工程", "Current project")
        val devices = profile()?.getAsJsonArray("devices")?.joinToString(" · ") { it.asString }.orEmpty()
        copy.color = accent(); copy.font = WorkbenchStyles.font(9f, true)
        copy.drawString("QUALENS · HARMONYOS DESIGN BOARD", left, top + JBUI.scale(11))
        copy.color = WorkbenchStyles.text; copy.font = WorkbenchStyles.font(18f, true)
        copy.drawString(clip(product, copy.fontMetrics, right - left), left, top + JBUI.scale(38))
        copy.color = WorkbenchStyles.tertiary; copy.font = WorkbenchStyles.font(9.5f)
        copy.drawString(clip(devices, copy.fontMetrics, right - left), left, top + JBUI.scale(55))
        val metrics = listOf("${pages()?.size() ?: 0} 页面" to "Pages", "${colors()?.size() ?: 0} Token" to "Tokens",
            "${findings()?.size() ?: 0} 发现" to "Findings")
        var x = left
        metrics.forEach { (label, _) ->
            copy.color = WorkbenchStyles.tint(accent())
            copy.fillRoundRect(x, top + JBUI.scale(70), JBUI.scale(112), JBUI.scale(38), JBUI.scale(12), JBUI.scale(12))
            copy.color = WorkbenchStyles.text; copy.font = WorkbenchStyles.font(12f, true)
            copy.drawString(label, x + JBUI.scale(12), top + JBUI.scale(94))
            x += JBUI.scale(120)
        }
        var y = top + JBUI.scale(126)
        copy.color = WorkbenchStyles.tertiary; copy.font = WorkbenchStyles.font(9f, true)
        copy.drawString(WorkbenchKit.text("设计 TOKEN", "DESIGN TOKENS"), left, y)
        y += JBUI.scale(10)
        val swatchWidth = (right - left - JBUI.scale(5) * 5) / 6
        colors()?.take(18)?.forEachIndexed { index, raw ->
            val item = raw.asJsonObject
            val col = index % 6; val row = index / 6
            val sx = left + col * (swatchWidth + JBUI.scale(5)); val sy = y + row * JBUI.scale(48)
            copy.color = parseColor(item.get("value")?.asString, WorkbenchStyles.accent)
            copy.fillRoundRect(sx, sy, swatchWidth, JBUI.scale(28), JBUI.scale(8), JBUI.scale(8))
            copy.color = WorkbenchStyles.tertiary; copy.font = WorkbenchStyles.font(8f)
            copy.drawString(clip(item.get("name")?.asString.orEmpty(), copy.fontMetrics, swatchWidth), sx, sy + JBUI.scale(41))
        }
        y += (((colors()?.size() ?: 0) + 5) / 6) * JBUI.scale(48) + JBUI.scale(14)
        copy.color = WorkbenchStyles.tertiary; copy.font = WorkbenchStyles.font(9f, true)
        copy.drawString(WorkbenchKit.text("页面蓝图", "PAGE BLUEPRINTS"), left, y)
        y += JBUI.scale(10)
        val gap = JBUI.scale(8)
        val cols = if (width < JBUI.scale(520)) 2 else 3
        val cardWidth = (right - left - gap * (cols - 1)) / cols
        pages()?.take(9)?.forEachIndexed { index, raw ->
            val item = raw.asJsonObject
            val col = index % cols; val row = index / cols
            val cx = left + col * (cardWidth + gap); val cy = y + row * JBUI.scale(134)
            copy.color = WorkbenchStyles.card
            copy.fillRoundRect(cx, cy, cardWidth, JBUI.scale(124), JBUI.scale(14), JBUI.scale(14))
            copy.color = WorkbenchStyles.line; copy.drawRoundRect(cx, cy, cardWidth, JBUI.scale(124), JBUI.scale(14), JBUI.scale(14))
            copy.color = WorkbenchStyles.tint(accent())
            copy.fillRoundRect(cx + JBUI.scale(12), cy + JBUI.scale(12), cardWidth - JBUI.scale(24), JBUI.scale(40), JBUI.scale(10), JBUI.scale(10))
            copy.color = WorkbenchStyles.text; copy.font = WorkbenchStyles.font(11f, true)
            copy.drawString(clip(item.get("title")?.asString.orEmpty(), copy.fontMetrics, cardWidth - JBUI.scale(24)), cx + JBUI.scale(12), cy + JBUI.scale(72))
            copy.color = WorkbenchStyles.tertiary; copy.font = WorkbenchStyles.font(8.5f)
            copy.drawString(clip(item.get("route")?.asString.orEmpty(), copy.fontMetrics, cardWidth - JBUI.scale(24)), cx + JBUI.scale(12), cy + JBUI.scale(88))
            val components = item.getAsJsonArray("components")?.joinToString(" · ") { it.asString }.orEmpty()
            copy.drawString(clip(components.ifBlank { WorkbenchKit.text("组件待确认", "Components pending") },
                copy.fontMetrics, cardWidth - JBUI.scale(24)), cx + JBUI.scale(12), cy + JBUI.scale(108))
        }
        copy.dispose()
    }
    private fun clip(value: String, metrics: java.awt.FontMetrics, max: Int): String {
        if (metrics.stringWidth(value) <= max) return value
        var end = value.length
        while (end > 0 && metrics.stringWidth(value.substring(0, end) + "…") > max) end--
        return value.substring(0, end) + "…"
    }
    private fun parseColor(value: String?, fallback: Color): Color = runCatching {
        val hex = value?.removePrefix("#") ?: return fallback
        when (hex.length) { 6 -> Color(Integer.parseInt(hex, 16)); 8 -> Color(Integer.parseUnsignedInt(hex, 16), true); else -> fallback }
    }.getOrDefault(fallback)
}
