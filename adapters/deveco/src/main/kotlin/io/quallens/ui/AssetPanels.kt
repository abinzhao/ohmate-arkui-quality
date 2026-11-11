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
    private var locale = "zh-CN"
    private val shots: JTextArea = QualityText("", 11f).apply {
        isEditable = true; rows = 4; lineWrap = false; background = WorkbenchStyles.card
        border = JBUI.Borders.empty(8, 9); name = "quallens.assets-shots"
    }
    private val title = JBTextField().apply { name = "quallens.assets-title"; emptyText.text = WorkbenchKit.text("主标题", "Headline") }
    private val subtitle = JBTextField().apply { name = "quallens.assets-subtitle"; emptyText.text = WorkbenchKit.text("一句价值点", "One-line value proposition") }
    private val annotations = JBTextField().apply {
        name = "quallens.assets-annotations"; emptyText.text = WorkbenchKit.text("截图标注，逗号分隔，最多 3 项", "Shot annotations, comma-separated, up to 3")
    }
    private val fontScale = JBTextField().apply {
        name = "quallens.assets-font-scale"; emptyText.text = WorkbenchKit.text("字体缩放，默认 1.0（0.8–2.0）", "Text scale, default 1.0 (0.8–2.0)")
    }
    private val accent = JBTextField().apply { name = "quallens.assets-accent"; emptyText.text = "#4F7CFF" }
    private val logo = JBTextField().apply {
        name = "quallens.assets-logo"; emptyText.text = WorkbenchKit.text("通用 Logo 路径（可选）", "Shared logo path (optional)")
    }
    private val logoLight = JBTextField().apply {
        name = "quallens.assets-logo-light"; emptyText.text = WorkbenchKit.text("浅色主题 Logo（可选）", "Light-theme logo (optional)")
    }
    private val logoDark = JBTextField().apply {
        name = "quallens.assets-logo-dark"; emptyText.text = WorkbenchKit.text("深色主题 Logo（可选）", "Dark-theme logo (optional)")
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
        column.add(WorkbenchKit.segment(listOf("appgallery" to "AppGallery", "promo" to WorkbenchKit.text("宣传海报", "Promo"),
            "brand" to WorkbenchKit.text("品牌素材", "Brand kit")), preset,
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
            WorkbenchKit.gap(6), WorkbenchKit.description(WorkbenchKit.text("截图叙事标注", "Shot annotations")), annotations,
            WorkbenchKit.gap(6), WorkbenchKit.description(WorkbenchKit.text("字体缩放", "Text scale")), fontScale,
            WorkbenchKit.gap(6), WorkbenchKit.description(WorkbenchKit.text("强调色", "Accent")), accent,
            WorkbenchKit.gap(6), WorkbenchKit.description(WorkbenchKit.text("品牌 Logo（PNG/JPEG）", "Brand logo (PNG/JPEG)")), logo,
            WorkbenchKit.gap(6), WorkbenchKit.description(WorkbenchKit.text("浅色主题 Logo", "Light-theme logo")), logoLight,
            WorkbenchKit.gap(6), WorkbenchKit.description(WorkbenchKit.text("深色主题 Logo", "Dark-theme logo")), logoDark))
        form.add(WorkbenchKit.gap(10))
        form.add(WorkbenchKit.label(WorkbenchKit.text("输出设备", "Output devices"), 10.5f, true, WorkbenchStyles.text))
        form.add(WorkbenchKit.gap(3))
        form.add(WorkbenchKit.horizontal(*deviceBoxes.values.toTypedArray()))
        form.add(WorkbenchKit.gap(8))
        form.add(WorkbenchKit.segment(listOf("light" to WorkbenchKit.text("浅色", "Light"), "dark" to WorkbenchKit.text("深色", "Dark"),
            "both" to WorkbenchKit.text("双版", "Both")), theme, "quallens.assets-theme") { theme = it })
        form.add(WorkbenchKit.gap(8))
        form.add(WorkbenchKit.segment(listOf("zh-CN" to WorkbenchKit.text("中文文案", "Chinese copy"), "en" to "English copy"),
            locale, "quallens.assets-locale") { locale = it })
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
        addProperty("preset", preset); addProperty("theme", theme); addProperty("locale", locale)
        val values = shots.text.lines().map { it.trim() }.filter { it.isNotEmpty() }
        require(values.size <= 20) { "截图路径最多 20 项" }
        require(values.all(TaskCommand::validReference)) { "截图必须是工程内相对路径" }
        add("shots", JsonArray().apply { values.forEach { add(it) } })
        if (title.text.isNotBlank()) addProperty("title", title.text.trim())
        if (subtitle.text.isNotBlank()) addProperty("subtitle", subtitle.text.trim())
        val notes = annotations.text.split(',', '，').map { it.trim() }.filter { it.isNotEmpty() }
        require(notes.size <= 3) { "截图标注最多 3 项" }
        require(notes.all { it.toByteArray(Charsets.UTF_8).size <= 160 }) { "单条截图标注不能超过 160 字节" }
        if (notes.isNotEmpty()) add("annotations", JsonArray().apply { notes.forEach { add(it) } })
        if (fontScale.text.isNotBlank()) {
            val scale = fontScale.text.trim().toDoubleOrNull()
            require(scale != null && scale in 0.8..2.0) { "字体缩放必须在 0.8–2.0 之间" }
            addProperty("fontScale", scale)
        }
        if (accent.text.isNotBlank() || logo.text.isNotBlank() || logoLight.text.isNotBlank() || logoDark.text.isNotBlank()) add("brand", JsonObject().apply {
            if (accent.text.isNotBlank()) addProperty("accent", accent.text.trim())
            for ((key, field) in listOf("logo" to logo, "logoLight" to logoLight, "logoDark" to logoDark)) {
                if (field.text.isBlank()) continue
                require(TaskCommand.validReference(field.text.trim())) { "Logo 必须是工程内相对路径" }
                addProperty(key, field.text.trim())
            }
        })
        val selectedDevices = deviceBoxes.filterValues { it.isSelected }.keys
        require(selectedDevices.isNotEmpty()) { "请至少选择一个输出设备" }
        add("devices", JsonArray().apply { selectedDevices.forEach { add(it) } })
    }
}

class AssetsResultPanel(private val export: () -> Unit, private val back: () -> Unit, private val projectPath: String) :
    WorkbenchPage("assets-result", "quallens.assets-result-scroll") {
    private val summary = QualityText("", 13f, true).apply { name = "quallens.assets-summary"; foreground = WorkbenchStyles.text }
    private val meta = QualityText("", 10.5f).apply { name = "quallens.assets-meta"; foreground = WorkbenchStyles.tertiary }
    private val preview = PosterBoardView(projectPath).apply { name = "quallens.assets-preview" }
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
private class PosterBoardView(private val projectPath: String) : JComponent() {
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
        val artifact = data?.getAsJsonArray("artifacts")?.map { it.asJsonObject }
            ?.firstOrNull { it.get("role")?.asString == "logo" } ?: return null
        val relative = artifact.get("path")?.asString ?: return null
        if (relative == logoSource) return logoImage
        logoSource = relative
        logoImage = runCatching {
            val root = java.nio.file.Path.of(projectPath).toRealPath()
            val source = root.resolve(relative).normalize()
            if (!source.startsWith(root) || java.nio.file.Files.isSymbolicLink(source) ||
                !java.nio.file.Files.isRegularFile(source)) return null
            val bytes = java.nio.file.Files.readAllBytes(source)
            val expected = artifact.get("bytes")?.asLong ?: -1L
            val hash = artifact.get("contentHash")?.asString.orEmpty()
            if (bytes.size.toLong() != expected || hash.isBlank() ||
                java.security.MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) } != hash)
                return null
            ImageIO.read(java.io.ByteArrayInputStream(bytes))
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
