package io.quallens.ui

import com.google.gson.JsonObject
import com.intellij.openapi.project.Project
import com.intellij.openapi.wm.StatusBar
import com.intellij.openapi.wm.StatusBarWidget
import com.intellij.openapi.wm.StatusBarWidgetFactory
import com.intellij.openapi.wm.ToolWindowManager
import com.intellij.ide.projectView.ProjectViewNode
import com.intellij.ide.projectView.ProjectViewNodeDecorator
import com.intellij.ide.projectView.PresentationData
import com.intellij.util.Consumer
import io.quallens.service.QualLensProjectService
import io.quallens.service.QualityTask
import com.intellij.util.ui.JBUI
import java.awt.*
import java.awt.event.MouseEvent
import javax.swing.*

/** Measure wrapping against the current viewport, including at host font zoom. */
internal open class QualityText(text: String = "", private val textSize: Float = 11.5f,
                           private val bold: Boolean = false, private val preferredWidth: Int? = null) : JTextArea(text) {
    private var laidOutWidth = -1
    init {
        isEditable = false; isFocusable = false; isOpaque = false
        lineWrap = true; wrapStyleWord = true; foreground = WorkbenchStyles.muted
        font = WorkbenchStyles.font(textSize, bold)
        // 首次布局按估算宽度得到的高度可能少算行数；实际宽度确定后再布局一轮，
        // 260px/150% 下标题与说明才不会保留旧行高而裁掉末行。
        addComponentListener(object : java.awt.event.ComponentAdapter() {
            override fun componentResized(event: java.awt.event.ComponentEvent) {
                if (width == laidOutWidth) return
                laidOutWidth = width
                SwingUtilities.invokeLater { parent?.revalidate() }
            }
        })
    }
    override fun updateUI() { super.updateUI(); font = WorkbenchStyles.font(textSize, bold) }
    /**
     * 标题与说明按真实可用宽度测量换行高度。BorderLayout 的 CENTER 组件在布局前拿不到
     * 同级 EAST/WEST 的实际占位，260px + 150% 时按整行测量会少算行数并裁掉末行，
     * 所以这里沿祖先链扣掉可见的侧边组件与间隔。
     */
    private fun siblingSpan(): Int {
        var span = 0
        var child: Component = this
        var container: Container? = child.parent
        while (container != null) {
            val layout = container.layout
            if (layout is BorderLayout && layout.getLayoutComponent(BorderLayout.CENTER) === child) {
                for (constraint in arrayOf(BorderLayout.EAST, BorderLayout.WEST)) {
                    val sibling = layout.getLayoutComponent(constraint)
                    if (sibling != null && sibling.isVisible) span += sibling.preferredSize.width + layout.hgap
                }
            }
            child = container
            container = container.parent
        }
        return span
    }
    override fun getPreferredSize(): Dimension {
        // 实际布局宽度优先于视口宽度：卡片/滚动区的内边距会让文本真实可用宽度更窄，
        // 只用 viewportSpan 会在 260px/150% 下少算行数，导致末行被裁切。
        val base = width.takeIf { it > 0 }
            ?: parent?.width?.takeIf { it > 0 }?.let { it - parent.insets.left - parent.insets.right }
            ?: WorkbenchStyles.viewportSpan(parent)
            ?: JBUI.scale(240)
        val available = (base - insets.left - insets.right - siblingSpan()).coerceAtLeast(JBUI.scale(32))
        val measured = preferredWidth?.let { available.coerceAtMost(JBUI.scale(it)) } ?: available
        return Dimension(measured, preferredHeightAt(measured + insets.left + insets.right))
    }
    /** Measure once the parent has reserved space for adjacent controls. */
    fun preferredHeightAt(span: Int): Int {
        val root = (ui as? javax.swing.plaf.TextUI)?.getRootView(this) ?: return super.getPreferredSize().height
        root.setSize((span - insets.left - insets.right).coerceAtLeast(1).toFloat(), Float.MAX_VALUE)
        return kotlin.math.ceil(root.getPreferredSpan(javax.swing.text.View.Y_AXIS).toDouble()).toInt() + insets.top + insets.bottom
    }
    override fun getMinimumSize() = Dimension(0, preferredSize.height)
    override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    override fun contains(x: Int, y: Int) = getClientProperty("quallens.button-label") != true && super.contains(x, y)
}

/** Display labels only; identifiers, source text and Evidence stay unchanged. */
internal object QualityPresentation {
    fun status(value: String?) = when (value) {
        "queued" -> WorkbenchText.text("已排队", "Queued")
        "running" -> WorkbenchText.text("执行中", "Running")
        "completed", "passed", "ready" -> WorkbenchText.text("已完成", "Completed")
        "incomplete" -> WorkbenchText.text("不完整", "Incomplete")
        "failed" -> WorkbenchText.text("失败", "Failed")
        "cancelled" -> WorkbenchText.text("已取消", "Cancelled")
        "unverified" -> WorkbenchText.text("待确认", "Pending confirmation")
        "unsupported" -> WorkbenchText.text("不支持", "Unsupported")
        null, "" -> WorkbenchText.text("尚未检查", "Not checked")
        else -> WorkbenchText.localize(value)
    }
    fun type(value: String?, label: String? = null) = when (value) {
        "scan" -> WorkbenchText.text("质量扫描", "Quality scan")
        "docs" -> WorkbenchText.text("文档", "Docs")
        "crash" -> WorkbenchText.text("故障分析", "Fault analysis")
        "context" -> WorkbenchText.text("工程配置", "Project context")
        "integration" -> WorkbenchText.text("质量接入", "Integration")
        "build" -> WorkbenchText.text("构建", "Build")
        "agent" -> if (label?.contains("UI 设计") == true || label?.contains("UI design") == true)
            WorkbenchText.text("UI 设计", "UI design") else WorkbenchText.text("对话分析", "Conversation")
        "runtime" -> WorkbenchText.text("分析任务", "Analysis")
        "mcp" -> WorkbenchText.text("历史外部工具", "Legacy external tool")
        "deep" -> WorkbenchText.text("深度诊断", "Deep diagnostics")
        "governance" -> WorkbenchText.text("质量治理", "Governance")
        "appgallery" -> WorkbenchText.text("上架审核", "AppGallery review")
        "design-review" -> WorkbenchText.text("设计审阅", "Design review")
        "assets" -> WorkbenchText.text("发布素材", "Release assets")
        "structure" -> WorkbenchText.text("结构", "Structure")
        "state" -> WorkbenchText.text("状态", "State")
        "attribute" -> WorkbenchText.text("属性", "Attribute")
        "compliance" -> WorkbenchText.text("上架合规", "AppGallery compliance")
        "component" -> WorkbenchText.text("组件", "Component")
        "function" -> WorkbenchText.text("方法", "Function")
        "method" -> WorkbenchText.text("方法", "Method")
        null, "" -> ""
        else -> WorkbenchText.localize(value)
    }
    fun isUiDesign(task: QualityTask): Boolean = task.type == "agent" && task.conversation?.get("design")?.isJsonObject == true
    fun severity(value: String?) = when (value) {
        "high" -> WorkbenchText.text("高风险", "High risk")
        "medium" -> WorkbenchText.text("需复核", "Review")
        "low" -> WorkbenchText.text("低风险", "Low risk")
        else -> WorkbenchText.text("未分类", "Unclassified")
    }
    fun color(value: String?) = when (value) {
        "high", "failed" -> WorkbenchStyles.danger
        "medium", "incomplete", "cancelled", "unsupported", "unverified" -> WorkbenchStyles.warning
        "low", "completed", "passed", "ready" -> WorkbenchStyles.success
        else -> WorkbenchStyles.accent
    }
    /**
     * 首页、历史与结果页共用的任务标题；术语固定为“检查代码 / 故障分析 / 组件/方法文档”，
     * 不再分别使用“崩溃分析”“检查结果”等第二套叫法。
     */
    fun taskTitle(task: QualityTask): String {
        val findings = task.result?.getAsJsonArray("findings")?.size() ?: 0
        if (isUiDesign(task)) return WorkbenchText.text("UI 设计 · 对话生成页面", "UI design · generated in conversation")
        return when (task.type) {
            "scan", "governance" -> WorkbenchText.text("检查代码 · $findings 个可改进点", "Check code · $findings improvements")
            "crash" -> WorkbenchText.text("故障分析 · 按可能性排序", "Fault analysis · ranked causes")
            "docs" -> WorkbenchText.text("组件/方法文档 · 参数与示例", "Component/method docs · parameters and examples")
            "appgallery" -> WorkbenchText.text("上架审核 · $findings 个审核风险", "AppGallery · $findings review risks")
            "design-review" -> WorkbenchText.text("设计审阅 · $findings 项发现", "Design review · $findings findings")
            "assets" -> WorkbenchText.text("发布素材 · 海报与 manifest", "Release assets · posters and manifest")
            else -> WorkbenchText.localize(task.label)
        }
    }
    /** 任务摘要；状态仅在需要时拼入，避免历史列表重复展示同一状态两次。 */
    fun taskMeta(task: QualityTask, includeState: Boolean = true): String {
        val run = task.result
        val id = WorkbenchKit.shortId(run?.get("runId")?.asString)
        val findings = run?.getAsJsonArray("findings")?.size() ?: 0
        val missing = run?.getAsJsonArray("missing")?.size() ?: 0
        return listOfNotNull(
            id,
            if (task.archived) WorkbenchText.text("归档 · 只读", "Archive · read-only") else null,
            if (includeState) status(task.status) else null,
            if (isUiDesign(task)) WorkbenchText.text("可预览 HTML 设计稿", "Previewable HTML design")
                else if (task.type == "appgallery") WorkbenchText.text("$findings 个审核风险", "$findings review risks")
                else if (task.type == "design-review") WorkbenchText.text("$findings 项设计发现", "$findings design findings")
                else if (task.type == "assets") WorkbenchText.text("海报与 manifest", "Posters and manifest")
                else WorkbenchText.text("$findings 个可改进点", "$findings improvements"),
            WorkbenchText.text("$missing 个未纳入", "$missing not covered")).joinToString(" · ")
    }
    /** 首页最近报告使用短标题；结果页标题仍保留数量与排序说明。 */
    fun reportTitle(task: QualityTask): String = when (task.type) {
        "scan", "governance" -> WorkbenchText.text("检查代码", "Check code")
        "crash" -> WorkbenchText.text("故障分析", "Fault analysis")
        "docs" -> WorkbenchText.text("组件/方法文档", "Component/method docs")
        "agent" -> if (isUiDesign(task)) WorkbenchText.text("UI 设计", "UI design") else WorkbenchText.text("对话分析", "Conversation")
        "runtime" -> WorkbenchText.text("分析任务", "Analysis")
        "appgallery" -> WorkbenchText.text("上架审核", "AppGallery review")
        "design-review" -> WorkbenchText.text("设计审阅", "Design review")
        "assets" -> WorkbenchText.text("发布素材", "Release assets")
        else -> WorkbenchText.localize(task.label)
    }

    /** 一行说明结果，不重复标题、不展示 runId 等技术字段。 */
    fun reportSummary(task: QualityTask): String {
        val run = task.result
        val findings = run?.getAsJsonArray("findings")?.size() ?: 0
        val missing = run?.getAsJsonArray("missing")?.size() ?: 0
        val data = run?.get("data")?.takeIf { it.isJsonObject }?.asJsonObject
        val hasTop1 = data?.get("top1")?.takeIf { it.isJsonObject } != null
        val base = when (task.type) {
            "scan", "governance" -> if (findings > 0) WorkbenchText.text("$findings 个可改进点", "$findings improvements")
                else WorkbenchText.text("未发现问题", "No findings")
            "crash" -> if (hasTop1) WorkbenchText.text("按可能性排序", "Ranked by likelihood")
                else WorkbenchText.text("未形成明确原因", "No ranked cause")
            "docs" -> WorkbenchText.text("参数、事件与示例", "Parameters, events and examples")
            "appgallery" -> data?.getAsJsonObject("summary")?.let { s ->
                WorkbenchText.text("阻断 ${s.get("blockers")} · 高风险 ${s.get("high")} · 待人工 ${s.get("manual")} · 缺口 ${s.get("gaps")}",
                    "Blockers ${s.get("blockers")} · High ${s.get("high")} · Manual ${s.get("manual")} · Gaps ${s.get("gaps")}")
            } ?: WorkbenchText.text("审核结果待生成", "Review pending")
            "design-review" -> data?.get("summary")?.asString ?: WorkbenchText.text("设计审阅待生成", "Design review pending")
            "assets" -> data?.get("summary")?.asString ?: WorkbenchText.text("发布素材待生成", "Release assets pending")
            "agent" -> if (isUiDesign(task)) data?.get("designs")?.takeIf { it.isJsonArray }?.asJsonArray?.lastOrNull()?.asJsonObject
                ?.get("summary")?.asString ?: WorkbenchText.text("UI 设计待生成", "UI design pending")
                else WorkbenchText.text("对话与工具结论", "Conversation and tool results")
            "runtime" -> if (data?.get("markdown") != null) WorkbenchText.text("工具分析结论", "Tool result")
                else WorkbenchText.localize(task.label)
            else -> WorkbenchText.localize(task.label)
        }
        val state = when (task.status) {
            "queued", "running" -> if (task.progress > 0)
                WorkbenchText.text("执行中 ${(task.progress.coerceIn(0.0, 1.0) * 100).toInt()}%",
                    "Running ${(task.progress.coerceIn(0.0, 1.0) * 100).toInt()}%")
                else WorkbenchText.text("执行中", "Running")
            "incomplete" -> if (missing > 0) WorkbenchText.text("$missing 项未纳入", "$missing not covered")
                else WorkbenchText.text("结果不完整", "Incomplete")
            "failed" -> WorkbenchText.text("任务失败", "Failed")
            "cancelled" -> WorkbenchText.text("已停止", "Stopped")
            else -> status(task.status)
        }
        return "$base · $state"
    }

    fun value(objectValue: JsonObject?, key: String): String {
        val value = objectValue?.get(key)?.takeUnless { it.isJsonNull } ?: return ""
        return if (value.isJsonPrimitive) value.asString else value.toString()
    }
    fun escape(value: String) = TaskCommand.escape(value)
    fun tag(text: String, color: Color = WorkbenchStyles.accent) =
        "<span style='background-color:${WorkbenchStyles.rgb(WorkbenchStyles.tint(color))};color:${WorkbenchStyles.rgb(color)}'><b>${escape(text)}</b></span>"
    fun paragraph(text: String) = "<p>${escape(text).replace("\n", "<br>")}</p>"
    fun code(text: String) = "<pre>${escape(text)}</pre>"
    fun section(title: String, body: String) = "<h2>${escape(title)}</h2>$body"
    fun html(body: String) = WorkbenchStyles.html("<html><body>$body</body></html>",
        "p { margin-bottom: ${JBUI.scale(4)}px; } h2 { margin-top: ${JBUI.scale(10)}px; margin-bottom: ${JBUI.scale(5)}px; }")
}

/** Scope is an input list, not a project-wide or runtime performance percentage. */
internal class QualityCoveragePanel : JPanel(BorderLayout(0, JBUI.scale(5))) {
    // 覆盖摘要只含纯文本，首开检查报告不必为这三段话初始化 Swing HTML。
    private val reading = QualityText("", 12f).apply { name = "quallens.quality-coverage-text" }
    private val distribution = object : JPanel() {
        override fun getPreferredSize() = Dimension(0, JBUI.scale(5))
        override fun paintComponent(g: Graphics) {
            val total = counts.sum()
            if (total <= 0) return
            val copy = g.create() as Graphics2D
            var start = 0
            counts.forEachIndexed { index, count ->
                val end = (counts.take(index + 1).sum().toDouble() / total * width).toInt()
                copy.color = QualityPresentation.color(listOf("high", "medium", "low")[index])
                copy.fillRect(start, 0, end - start, height); start = end
            }
            copy.dispose()
        }
    }.apply { isOpaque = false; name = "quallens.severity-distribution" }
    private val dimensions = JPanel().apply { isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS) }
    private var counts = listOf(0, 0, 0)
    private var report: JsonObject? = null
    private var reportLocale: String? = null
    init {
        isOpaque = false; name = "quallens.quality-coverage"
        add(reading, BorderLayout.NORTH); add(distribution, BorderLayout.CENTER); add(dimensions, BorderLayout.SOUTH)
    }
    fun update(run: JsonObject?, force: Boolean = false) {
        val locale = WorkbenchText.contentLocale
        // 进度与页面导航会反复刷新同一份报告；只在输入、语言或主题变化时更新覆盖摘要。
        if (!force && report === run && reportLocale == locale) return
        report = run
        reportLocale = locale
        isVisible = run?.get("taskType")?.asString == "scan"
        if (!isVisible || run == null) { dimensions.removeAll(); return }
        val findings = run.getAsJsonArray("findings")
        counts = listOf("high", "medium", "low").map { severity ->
            findings?.count { QualityPresentation.value(it.asJsonObject, "severity") == severity } ?: 0
        }
        val scope = run.getAsJsonArray("scope")
        val missing = run.getAsJsonArray("missing")
        val facts = ReportReading.read(run)
        fun label(key: String): String = when (key) {
            "current-file" -> WorkbenchText.text("当前文件", "Current file")
            "project" -> WorkbenchText.text("工程", "Project")
            "changed" -> WorkbenchText.text("变更文件", "Changed files")
            "completed" -> WorkbenchText.text("已完成", "Completed")
            "cancelled" -> WorkbenchText.text("已取消", "Cancelled")
            "failed" -> WorkbenchText.text("失败", "Failed")
            "running" -> WorkbenchText.text("运行中", "Running")
            "queued" -> WorkbenchText.text("排队中", "Queued")
            "incomplete", "partial" -> WorkbenchText.text("部分", "Partial")
            "complete" -> WorkbenchText.text("完整", "Complete")
            "not-run" -> WorkbenchText.text("未执行", "Not run")
            "verified" -> WorkbenchText.text("已验证", "Verified")
            "stale" -> WorkbenchText.text("已过期", "Stale")
            else -> WorkbenchText.text("未知", "Unknown")
        }
        reading.foreground = WorkbenchStyles.text
        reading.text = listOf(
            WorkbenchText.text("范围：", "Scope: ") + label(facts.scope) +
                WorkbenchText.text(" · 执行：", " · Execution: ") + label(facts.execution) +
                WorkbenchText.text(" · 覆盖：", " · Coverage: ") + label(facts.coverage) +
                WorkbenchText.text(" · 复验：", " · Verification: ") + label(facts.verification),
            WorkbenchText.text(
                "范围 ${scope?.size() ?: 0} 项 · 缺失 ${missing?.size() ?: 0} 项",
                "Scope ${scope?.size() ?: 0} items · Missing ${missing?.size() ?: 0} items"),
            listOf("high", "medium", "low").mapIndexed { index, key ->
                "${QualityPresentation.severity(key)} ${counts[index]}"
            }.joinToString(" · "),
            WorkbenchText.text(
                "仅对应本次输入；不是全工程覆盖率、运行时性能或帧率。无风险线索不等于检查通过。",
                "This input only, not whole-project coverage, runtime performance or FPS. No findings does not mean a pass.")
        ).joinToString("\n\n")
        distribution.isVisible = counts.sum() > 0
        distribution.toolTipText = WorkbenchText.text("当前风险线索的严重程度分布", "Severity distribution of current findings")
        distribution.accessibleContext?.accessibleName = listOf("high", "medium", "low").mapIndexed { i, key ->
            "${QualityPresentation.severity(key)} ${counts[i]}"
        }.joinToString(", ")
        dimensions.removeAll()
        // Dimension coverage describes performed static checks; it never invents a runtime score.
        val data = run.getAsJsonObject("data")
        val payload = data?.get("qualityDimensions")?.takeIf { it.isJsonArray }?.asJsonArray
        payload?.forEach { element ->
            if (!element.isJsonObject) return@forEach
            val dimension = element.asJsonObject
            val label = QualityPresentation.value(dimension, if (WorkbenchText.isChinese) "title" else "titleEn")
            val status = QualityPresentation.value(dimension, "status")
            val statusLabel = when (status) {
                "checked" -> WorkbenchText.text("已检查", "Checked")
                "risk" -> WorkbenchText.text("需复核", "Review")
                "partial" -> WorkbenchText.text("部分检查", "Partial")
                else -> WorkbenchText.text("未检查", "Not checked")
            }
            val color = when (status) { "checked" -> WorkbenchStyles.success; "risk", "partial" -> WorkbenchStyles.warning; else -> WorkbenchStyles.muted }
            fun array(key: String) = dimension.get(key)?.takeIf { it.isJsonArray }?.asJsonArray
            val checked = array("checkedFiles")?.size() ?: 0
            val findingCount = array("findingIds")?.size() ?: 0
            val gaps = array(if (WorkbenchText.isChinese) "missing" else "missingEn")
                ?.mapNotNull { it.takeIf { value -> value.isJsonPrimitive && value.asJsonPrimitive.isString }?.asString }.orEmpty()
            val metrics = dimension.get("metrics")?.takeIf { it.isJsonObject }?.asJsonObject
            val archiveBytes = metrics?.get("localArchiveBytes")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }
                ?.let { runCatching { it.asLong }.getOrNull() }?.takeIf { it >= 0 }
            val meta = WorkbenchText.text("$checked 项输入 · $findingCount 条线索", "$checked inputs · $findingCount findings") +
                (archiveBytes?.let { WorkbenchText.text(" · 本地 HAR %.1f KiB".format(it / 1024.0),
                    " · Local HAR %.1f KiB".format(it / 1024.0)) } ?: "")
            dimensions.add(WorkbenchHtmlPane().apply {
                name = "quallens.dimension-${QualityPresentation.value(dimension, "id")}"
                isOpaque = false; alignmentX = 0f
                text = QualityPresentation.html("<p>${QualityPresentation.tag(statusLabel, color)} " +
                    "<b>${QualityPresentation.escape(label)}</b></p>" + QualityPresentation.paragraph(meta) +
                    if (gaps.isEmpty()) "" else QualityPresentation.paragraph(gaps.joinToString("\n")))
                toolTipText = gaps.joinToString(" · ").takeIf { it.isNotEmpty() }
                accessibleContext.accessibleName = "$label $statusLabel $meta ${gaps.joinToString(" ")}"
            })
        }
        revalidate(); repaint()
    }
    fun themeChanged() = update(report, force = true)
}

class QualityStatusFactory : StatusBarWidgetFactory {
    override fun getId() = "QualLensQuality"
    override fun getDisplayName() = WorkbenchText.text("QualLens 质量状态", "QualLens quality status")
    override fun createWidget(project: Project): StatusBarWidget = QualityStatus(project)
}
private class QualityStatus(private val project: Project) : StatusBarWidget, StatusBarWidget.TextPresentation {
    private var subscription: AutoCloseable? = null
    override fun ID() = "QualLensQuality"
    override fun getPresentation(): StatusBarWidget.WidgetPresentation = this
    override fun getText(): String {
        val service = QualLensProjectService.get(project)
        val core = when (service.bridge.state) {
            "ready" -> WorkbenchText.text("Core 就绪", "Core ready")
            "starting", "connecting" -> WorkbenchText.text("Core 连接中", "Core connecting")
            "failed", "unavailable" -> WorkbenchText.text("Core 不可用", "Core unavailable")
            "stopped" -> WorkbenchText.text("Core 未启动", "Core stopped")
            else -> WorkbenchText.localize(service.bridge.state)
        }
        // 状态栏只表达 Core 健康度；任务状态在工作台内显示，避免出现“Core 就绪 · 失败”的歧义。
        return "QualLens $core"
    }
    override fun getTooltipText() = WorkbenchText.text("打开本地质量工作台 · Debug Kit 可从工程接入中启用",
        "Open the local quality workbench · Enable Debug Kit through project integration")
    override fun getAlignment() = 0.0f
    override fun getClickConsumer(): Consumer<MouseEvent> = Consumer { ToolWindowManager.getInstance(project).getToolWindow("QualLens")?.show() }
    override fun install(statusBar: StatusBar) { subscription = QualLensProjectService.get(project).subscribe { statusBar.updateWidget(ID()) } }
    override fun dispose() { subscription?.close(); subscription = null }
}
class QualityProjectDecorator : ProjectViewNodeDecorator {
    override fun decorate(node: ProjectViewNode<*>, data: PresentationData) {
        val project = node.project ?: return
        val file = node.virtualFile ?: return
        val service = QualLensProjectService.get(project)
        val results = if (file.isDirectory) service.cache.values.filter {
            it.snapshot.file.path.startsWith(file.path + "/") && service.current(it.snapshot.file) != null
        } else listOfNotNull(service.current(file))
        val count = results.sumOf { result -> result.run.getAsJsonArray("findings").count {
            it.asJsonObject.get("file").asString == result.snapshot.relative
        } }
        if (count > 0) {
            data.locationString = "${data.locationString.orEmpty()} ${WorkbenchText.text("QualLens: $count 条风险", "QualLens: $count findings")}".trim()
            data.tooltip = WorkbenchText.text("仅显示当前有效输入的风险；未检查文件不表示通过",
                "Findings for valid current inputs only; unchecked files are not a pass")
        }
    }
}
