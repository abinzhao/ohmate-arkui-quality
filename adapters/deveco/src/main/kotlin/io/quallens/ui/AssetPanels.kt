package io.quallens.ui

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.intellij.ui.components.JBTextField
import com.intellij.util.ui.JBUI
import io.quallens.service.QualityTask
import java.awt.BorderLayout
import java.awt.Dimension
import java.awt.Color
import java.awt.Graphics
import java.awt.Graphics2D
import java.awt.GradientPaint
import java.awt.RenderingHints
import java.awt.event.ComponentAdapter
import java.awt.event.ComponentEvent
import javax.swing.JComponent
import javax.swing.JCheckBox
import javax.swing.JPanel
import javax.swing.JTextArea
import javax.imageio.ImageIO

/** 发布素材：从上架审核结果进入，生成商店或宣传海报。 */
class AssetsFormPanel(private val start: (JsonObject) -> Unit, back: () -> Unit) :
    WorkbenchPage("assets-form", "quallens.assets-form-scroll") {
    private var preset = "appgallery"
    private var theme = "both"
    private val shots: JTextArea = QualityText("", 11f).apply {
        isEditable = true; rows = 4; lineWrap = false; background = WorkbenchStyles.card
        border = JBUI.Borders.empty(8, 9); name = "quallens.assets-shots"
    }
    private val title = JBTextField().apply { name = "quallens.assets-title"; emptyText.text = WorkbenchKit.text("主标题", "Headline") }
    private val subtitle = JBTextField().apply { name = "quallens.assets-subtitle"; emptyText.text = WorkbenchKit.text("一句价值点", "One-line value proposition") }
    private val accent = JBTextField().apply { name = "quallens.assets-accent"; emptyText.text = "#4F7CFF" }
    private val logo = JBTextField().apply {
        name = "quallens.assets-logo"; emptyText.text = WorkbenchKit.text("工程内 Logo 路径（可选）", "Project-relative logo path (optional)")
    }
    private val deviceBoxes = linkedMapOf(
        "phone" to JCheckBox(WorkbenchKit.text("手机", "Phone"), true),
        "tablet" to JCheckBox(WorkbenchKit.text("平板", "Tablet"), true),
        "pc" to JCheckBox(WorkbenchKit.text("电脑", "PC"), true)
    ).onEach { (_, box) -> box.isOpaque = false; box.font = WorkbenchStyles.font(10.5f) }
    private val message = WorkbenchKit.description("")
    private val startButton = WorkbenchKit.primary(WorkbenchKit.text("生成发布素材", "Generate release assets"),
        "download", "quallens.assets-start") {
        runCatching { start(input()) }.onFailure { message.text = it.message ?: WorkbenchKit.text("输入无效，已保留当前内容", "Invalid input; your content is preserved") }
    }

    init {
        column.add(WorkbenchKit.breadcrumb(WorkbenchKit.text("上架审核", "AppGallery review"), WorkbenchKit.text("发布素材", "Release assets")))
        column.add(WorkbenchKit.gap(6))
        column.add(WorkbenchKit.title(WorkbenchKit.text("生成发布素材", "Generate release assets")))
        column.add(WorkbenchKit.gap(3))
        column.add(WorkbenchKit.description(WorkbenchKit.text(
            "使用真机截图、品牌色和文案生成 AppGallery 或宣传海报；预览不等于商店审核通过。",
            "Create AppGallery or promotional posters from device screenshots, brand colors and copy. Preview is not store approval.")))
        column.add(WorkbenchKit.gap(10))
        column.add(WorkbenchKit.segment(listOf("appgallery" to "AppGallery", "promo" to WorkbenchKit.text("宣传海报", "Promo")), preset,
            "quallens.assets-preset") { preset = it })
        column.add(WorkbenchKit.gap(10))
        val form = WorkbenchKit.vertical().apply { border = JBUI.Borders.empty(10, 12) }
        form.add(WorkbenchKit.label(WorkbenchKit.text("截图", "Screenshots"), 10.5f, true, WorkbenchStyles.text))
        form.add(WorkbenchKit.gap(3))
        form.add(WorkbenchKit.description(WorkbenchKit.text(
            "每行一个工程内相对路径；AppGallery 至少 3 张不同内容截图。",
            "One project-relative path per line. AppGallery requires at least three distinct screenshots.")))
        form.add(WorkbenchKit.gap(4))
        form.add(WorkbenchSurface(10).apply {
            background = WorkbenchStyles.card; border = JBUI.Borders.empty(2)
            add(com.intellij.ui.components.JBScrollPane(shots).apply {
                border = JBUI.Borders.empty(); isOpaque = false; viewport.isOpaque = false
                horizontalScrollBarPolicy = javax.swing.ScrollPaneConstants.HORIZONTAL_SCROLLBAR_AS_NEEDED
            }, BorderLayout.CENTER)
        })
        form.add(WorkbenchKit.gap(10))
        form.add(WorkbenchKit.label(WorkbenchKit.text("文案与品牌", "Copy and brand"), 10.5f, true, WorkbenchStyles.text))
        form.add(WorkbenchKit.gap(4))
        form.add(WorkbenchKit.vertical(WorkbenchKit.description(WorkbenchKit.text("主标题", "Headline")), title,
            WorkbenchKit.gap(6), WorkbenchKit.description(WorkbenchKit.text("副标题", "Subtitle")), subtitle,
            WorkbenchKit.gap(6), WorkbenchKit.description(WorkbenchKit.text("强调色", "Accent")), accent,
            WorkbenchKit.gap(6), WorkbenchKit.description(WorkbenchKit.text("品牌 Logo（PNG/JPEG）", "Brand logo (PNG/JPEG)")), logo))
        form.add(WorkbenchKit.gap(10))
        form.add(WorkbenchKit.label(WorkbenchKit.text("输出设备", "Output devices"), 10.5f, true, WorkbenchStyles.text))
        form.add(WorkbenchKit.gap(3))
        form.add(WorkbenchKit.horizontal(*deviceBoxes.values.toTypedArray()))
        form.add(WorkbenchKit.gap(8))
        form.add(WorkbenchKit.segment(listOf("light" to WorkbenchKit.text("浅色", "Light"), "dark" to WorkbenchKit.text("深色", "Dark"),
            "both" to WorkbenchKit.text("双版", "Both")), theme, "quallens.assets-theme") { theme = it })
        form.add(WorkbenchKit.gap(8))
        form.add(WorkbenchKit.note("info", WorkbenchKit.text(
            "海报会导出 SVG、HTML、PNG（当前平台支持时）和 manifest；不会自动上传或发布。",
            "Posters export SVG, HTML, PNG when supported and a manifest. Nothing is uploaded or published automatically."), WorkbenchStyles.accent))
        column.add(WorkbenchKit.card(form))
        column.add(WorkbenchKit.gap(10))
        column.add(startButton)
        column.add(WorkbenchKit.gap(4))
        column.add(message)
        column.add(WorkbenchKit.gap(8))
        column.add(WorkbenchKit.link(WorkbenchKit.text("返回", "Back"), "quallens.assets-back", back))
    }

    fun prefill(paths: List<String>) {
        if (paths.isNotEmpty()) shots.text = paths.joinToString("\n")
    }

    fun input(): JsonObject = JsonObject().apply {
        addProperty("preset", preset); addProperty("theme", theme)
        val values = shots.text.lines().map { it.trim() }.filter { it.isNotEmpty() }
        require(values.size <= 20) { "截图路径最多 20 项" }
        require(values.all(TaskCommand::validReference)) { "截图必须是工程内相对路径" }
        add("shots", JsonArray().apply { values.forEach { add(it) } })
        if (title.text.isNotBlank()) addProperty("title", title.text.trim())
        if (subtitle.text.isNotBlank()) addProperty("subtitle", subtitle.text.trim())
        if (accent.text.isNotBlank() || logo.text.isNotBlank()) add("brand", JsonObject().apply {
            if (accent.text.isNotBlank()) addProperty("accent", accent.text.trim())
            if (logo.text.isNotBlank()) {
                require(TaskCommand.validReference(logo.text.trim())) { "Logo 必须是工程内相对路径" }
                addProperty("logo", logo.text.trim())
            }
        })
        val selectedDevices = deviceBoxes.filterValues { it.isSelected }.keys
        require(selectedDevices.isNotEmpty()) { "请至少选择一个输出设备" }
        add("devices", JsonArray().apply { selectedDevices.forEach { add(it) } })
    }
}

class AssetsResultPanel(private val export: () -> Unit, private val back: () -> Unit) :
    WorkbenchPage("assets-result", "quallens.assets-result-scroll") {
    private val summary = QualityText("", 13f, true).apply { name = "quallens.assets-summary"; foreground = WorkbenchStyles.text }
    private val meta = QualityText("", 10.5f).apply { name = "quallens.assets-meta"; foreground = WorkbenchStyles.tertiary }
    private val preview = PosterBoardView().apply { name = "quallens.assets-preview" }
    private val empty = WorkbenchStyles.emptyState("image", WorkbenchKit.text("等待发布素材", "Waiting for release assets"),
        WorkbenchKit.text("生成后会在这里显示海报预览与校验结果。", "Generated poster previews and validation results will appear here."))
    private val content = WorkbenchKit.vertical()

    init {
        column.add(WorkbenchKit.breadcrumb(WorkbenchKit.text("上架审核", "AppGallery review"), WorkbenchKit.text("发布素材", "Release assets")))
        column.add(WorkbenchKit.gap(6)); column.add(summary); column.add(WorkbenchKit.gap(3)); column.add(meta)
        column.add(WorkbenchKit.gap(10)); column.add(content); content.add(empty)
        column.add(WorkbenchKit.gap(10)); column.add(WorkbenchKit.actionGrid(
            WorkbenchKit.primary(WorkbenchKit.text("导出素材包", "Export asset bundle"), "download", "quallens.assets-export", export),
            WorkbenchKit.ghost(WorkbenchKit.text("返回", "Back"), "arrow-left", "quallens.assets-result-back", back)
        ))
    }

    fun setReport(task: QualityTask?, report: ReportView?) {
        val run = report?.report
        val data = run?.get("data")?.takeIf { it.isJsonObject }?.asJsonObject
        val validation = data?.getAsJsonObject("validation")
        val variants = data?.getAsJsonArray("variants")
        summary.text = data?.get("summary")?.asString ?: WorkbenchKit.text("尚未生成发布素材", "No release assets yet")
        meta.text = listOfNotNull(
            validation?.get("dimensions")?.asString?.let { WorkbenchKit.text("尺寸 $it", "Dimensions $it") },
            validation?.get("shotFormat")?.asString?.let { WorkbenchKit.text("截图 $it", "Shots $it") },
            variants?.size()?.let { WorkbenchKit.text("$it 个版本", "$it variants") }
        ).joinToString(" · ")
        val html = data?.get("html")?.asString.orEmpty()
        content.removeAll()
        if (html.isBlank()) content.add(empty) else {
            preview.setData(data)
            content.add(WorkbenchKit.card(preview).apply { border = JBUI.Borders.empty(10) })
        }
        content.revalidate(); content.repaint(); revalidate(); repaint()
    }

    fun themeChanged() { preview.repaint(); repaint() }
}

/** Swing 原生海报板：展示真实规格、主题与品牌色，不依赖 HTML 渲染能力。 */
private class PosterBoardView : JComponent() {
    private var data: JsonObject? = null
    private var measuredWidth = 0
    private var logoSource: String? = null
    private var logoImage: java.awt.Image? = null
    init {
        isOpaque = false; name = "quallens.assets-poster-board"
        addComponentListener(object : ComponentAdapter() {
            override fun componentResized(e: ComponentEvent) {
                if (width != measuredWidth) { measuredWidth = width; revalidate(); repaint() }
            }
        })
    }
    fun setData(value: JsonObject?) {
        data = value?.deepCopy(); logoSource = null; logoImage = null; revalidate(); repaint()
    }
    private fun spec() = data?.getAsJsonObject("spec")
    private fun variants() = data?.getAsJsonArray("variants")
    private fun validation() = data?.getAsJsonObject("validation")
    private fun accent(): Color = parseColor(spec()?.getAsJsonObject("brand")?.get("accent")?.asString, WorkbenchStyles.accent)
    private fun logo(): java.awt.Image? {
        val source = spec()?.getAsJsonObject("logo")?.get("dataUri")?.asString ?: return null
        if (source == logoSource) return logoImage
        logoSource = source
        logoImage = runCatching {
            val payload = source.substringAfter(',', "")
            if (!source.startsWith("data:image/") || payload.isBlank()) return null
            ImageIO.read(java.io.ByteArrayInputStream(java.util.Base64.getDecoder().decode(payload)))
        }.getOrNull()
        return logoImage
    }
    override fun getPreferredSize(): Dimension {
        val width = (this.width.takeIf { it > 0 } ?: JBUI.scale(620)).coerceAtLeast(JBUI.scale(320))
        val count = variants()?.size() ?: 0
        val cols = if (width < JBUI.scale(520)) 1 else 2
        return Dimension(width, JBUI.scale(150 + ((count + cols - 1) / cols) * 228))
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
        copy.color = accent(); copy.font = WorkbenchStyles.font(9f, true)
        copy.drawString("QUALENS · RELEASE ASSETS", left, top + JBUI.scale(11))
        val brandLogo = logo()
        if (brandLogo != null) {
            val maxWidth = JBUI.scale(112); val maxHeight = JBUI.scale(30)
            val scale = minOf(maxWidth.toDouble() / brandLogo.getWidth(null), maxHeight.toDouble() / brandLogo.getHeight(null))
            val logoWidth = (brandLogo.getWidth(null) * scale).toInt().coerceAtLeast(1)
            val logoHeight = (brandLogo.getHeight(null) * scale).toInt().coerceAtLeast(1)
            copy.drawImage(brandLogo, right - logoWidth, top, logoWidth, logoHeight, null)
        }
        copy.color = WorkbenchStyles.text; copy.font = WorkbenchStyles.font(17f, true)
        val titleWidth = right - left - if (brandLogo != null) JBUI.scale(126) else 0
        copy.drawString(clip(spec()?.get("title")?.asString.orEmpty(), copy.fontMetrics, titleWidth), left, top + JBUI.scale(36))
        copy.color = WorkbenchStyles.tertiary; copy.font = WorkbenchStyles.font(9.5f)
        copy.drawString(clip(spec()?.get("subtitle")?.asString.orEmpty(), copy.fontMetrics, right - left), left, top + JBUI.scale(53))
        val valid = validation()
        val chips = listOfNotNull(
            valid?.get("dimensions")?.asString?.let { WorkbenchKit.text("尺寸 $it", "Dimensions $it") },
            valid?.get("shotFormat")?.asString?.let { WorkbenchKit.text("截图 $it", "Shots $it") },
            variants()?.size()?.let { WorkbenchKit.text("$it 个版本", "$it variants") }
        )
        var chipX = left
        chips.forEach { label ->
            copy.font = WorkbenchStyles.font(8.5f, true)
            val w = copy.fontMetrics.stringWidth(label) + JBUI.scale(18)
            copy.color = WorkbenchStyles.tint(accent())
            copy.fillRoundRect(chipX, top + JBUI.scale(68), w, JBUI.scale(24), JBUI.scale(12), JBUI.scale(12))
            copy.color = accent(); copy.drawString(label, chipX + JBUI.scale(9), top + JBUI.scale(84))
            chipX += w + JBUI.scale(6)
        }
        val gap = JBUI.scale(10)
        val cols = if (width < JBUI.scale(520)) 1 else 2
        val cardWidth = (right - left - gap * (cols - 1)) / cols
        val cardHeight = JBUI.scale(210)
        variants()?.take(8)?.forEachIndexed { index, raw ->
            val item = raw.asJsonObject
            val col = index % cols; val row = index / cols
            val x = left + col * (cardWidth + gap); val y = top + JBUI.scale(108) + row * (cardHeight + gap)
            drawVariant(copy, item, x, y, cardWidth, cardHeight)
        }
        copy.dispose()
    }
    private fun drawVariant(g: Graphics2D, item: JsonObject, x: Int, y: Int, width: Int, height: Int) {
        g.color = WorkbenchStyles.card
        g.fillRoundRect(x, y, width, height, JBUI.scale(14), JBUI.scale(14))
        g.color = WorkbenchStyles.line; g.drawRoundRect(x, y, width, height, JBUI.scale(14), JBUI.scale(14))
        val dark = item.get("theme")?.asString == "dark"
        val canvas = if (dark) Color(27, 31, 44) else Color(246, 248, 255)
        g.paint = GradientPaint((x + JBUI.scale(8)).toFloat(), (y + JBUI.scale(8)).toFloat(), canvas,
            (x + width - JBUI.scale(8)).toFloat(), (y + height - JBUI.scale(8)).toFloat(), if (dark) Color(45, 51, 70) else Color(232, 239, 255))
        g.fillRoundRect(x + JBUI.scale(8), y + JBUI.scale(8), width - JBUI.scale(16), height - JBUI.scale(16), JBUI.scale(10), JBUI.scale(10))
        val ink = if (dark) Color.WHITE else WorkbenchStyles.text
        g.color = accent(); g.font = WorkbenchStyles.font(8f, true)
        g.drawString(item.get("fileName")?.asString.orEmpty(), x + JBUI.scale(16), y + JBUI.scale(24))
        g.color = ink; g.font = WorkbenchStyles.font(13f, true)
        g.drawString(clip(spec()?.get("title")?.asString.orEmpty(), g.fontMetrics, width - JBUI.scale(32)), x + JBUI.scale(16), y + JBUI.scale(52))
        g.color = if (dark) Color(190, 198, 216) else WorkbenchStyles.tertiary; g.font = WorkbenchStyles.font(8.5f)
        g.drawString("${item.get("width")?.asInt} × ${item.get("height")?.asInt} · ${item.get("theme")?.asString}",
            x + JBUI.scale(16), y + height - JBUI.scale(16))
        val phoneWidth = (width * 0.38).toInt().coerceAtLeast(JBUI.scale(70))
        val phoneHeight = (height * 0.62).toInt().coerceAtLeast(JBUI.scale(110))
        val px = x + width - phoneWidth - JBUI.scale(22); val py = y + JBUI.scale(42)
        g.color = if (dark) Color(10, 12, 18) else Color(255, 255, 255)
        g.fillRoundRect(px, py, phoneWidth, phoneHeight, JBUI.scale(18), JBUI.scale(18))
        g.color = accent(); g.stroke = java.awt.BasicStroke(JBUI.scale(1.2f))
        g.drawRoundRect(px, py, phoneWidth, phoneHeight, JBUI.scale(18), JBUI.scale(18))
        g.color = WorkbenchStyles.tint(accent())
        g.fillRoundRect(px + JBUI.scale(8), py + JBUI.scale(22), phoneWidth - JBUI.scale(16), JBUI.scale(8), JBUI.scale(4), JBUI.scale(4))
        g.fillRoundRect(px + JBUI.scale(8), py + JBUI.scale(40), phoneWidth - JBUI.scale(28), JBUI.scale(7), JBUI.scale(4), JBUI.scale(4))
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
