package io.quallens.ui

import com.google.gson.JsonObject
import com.intellij.util.ui.JBUI
import io.quallens.service.QualityTask
import java.awt.*
import java.awt.datatransfer.DataFlavor
import java.awt.event.MouseAdapter
import java.awt.event.MouseEvent
import java.io.File
import javax.swing.*
import javax.swing.border.Border

/** 分析故障：从日志、问题包或采样原件开始；无模型也能得到机制候选与证据缺口。 */
class FaultFormPanel @JvmOverloads constructor(private val chooseFile: () -> Unit, private val start: (String) -> Unit,
                     private val back: () -> Unit,
                     private val onSelected: (String, String, Long) -> Unit = { _, _, _ -> },
                     private val aiToggle: (Boolean) -> Unit = {}) :
    WorkbenchPage("fault-form", "quallens.fault-form-scroll") {
    private var path: String? = null
    private var kind = ""
    private var size = 0L
    private var aiConfigured = false
    private val recognized = WorkbenchKit.note("check-circle", "", WorkbenchStyles.accent, "quallens.fault-recognized")
    private val sample = WorkbenchKit.vertical().apply { name = "quallens.fault-sample" }
    private val ai = WorkbenchKit.switchRow(
        WorkbenchKit.text("让 AI 参与分析", "Let AI help analyze"),
        WorkbenchKit.text("默认关闭，本地规则也能给出可能原因", "Off by default; local rules still suggest causes"),
        false, "quallens.fault-ai") { aiToggle(it) }
    private val startButton = WorkbenchKit.primary(WorkbenchKit.text("开始分析", "Start analysis"), "bug",
        "quallens.fault-start") { path?.let(start) }.apply { isEnabled = false }

    init {
        val drop = object : JPanel() {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            override fun paintComponent(g: Graphics) {
                val copy = g.create() as Graphics2D
                copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                copy.color = WorkbenchStyles.card
                copy.fillRoundRect(0, 0, width, height, JBUI.scale(18), JBUI.scale(18))
                copy.color = WorkbenchStyles.strongLine
                copy.stroke = BasicStroke(JBUI.scale(1f), BasicStroke.CAP_BUTT, BasicStroke.JOIN_MITER,
                    10f, floatArrayOf(JBUI.scale(4f), JBUI.scale(4f)), 0f)
                copy.drawRoundRect(0, 0, width - 1, height - 1, JBUI.scale(18), JBUI.scale(18))
                copy.dispose(); super.paintComponent(g)
            }
        }.apply {
            isOpaque = false; name = "quallens.fault-dropzone"; layout = BoxLayout(this, BoxLayout.Y_AXIS)
            border = JBUI.Borders.empty(14, 10); cursor = Cursor.getPredefinedCursor(Cursor.HAND_CURSOR)
            add(JLabel(WorkbenchIcons.get("arrow-up", 20, WorkbenchStyles.tertiary)).apply { alignmentX = .5f })
            add(WorkbenchKit.gap(5))
            add(JLabel(WorkbenchKit.text("拖入日志或问题包", "Drop a log or issue archive")).apply {
                font = WorkbenchStyles.font(10.5f, true); foreground = WorkbenchStyles.text
                alignmentX = .5f; horizontalAlignment = SwingConstants.CENTER
            })
            add(WorkbenchKit.gap(2))
            add(JLabel(WorkbenchKit.text("文件只在本机读取，不会改写原件", "Files are read locally; originals are not modified")).apply {
                font = WorkbenchStyles.font(9f); foreground = WorkbenchStyles.tertiary
                alignmentX = .5f; horizontalAlignment = SwingConstants.CENTER
            })
            add(WorkbenchKit.gap(8))
            add(WorkbenchKit.ghost(WorkbenchKit.text("选择文件…", "Choose a file…"), "arrow-up", "quallens.fault-import", chooseFile).apply { alignmentX = .5f })
            addMouseListener(object : MouseAdapter() { override fun mouseClicked(e: MouseEvent) { chooseFile() } })
            transferHandler = object : TransferHandler() {
                override fun canImport(support: TransferSupport): Boolean =
                    support.isDataFlavorSupported(DataFlavor.javaFileListFlavor)
                override fun importData(support: TransferSupport): Boolean {
                    val files = support.transferable.getTransferData(DataFlavor.javaFileListFlavor) as? List<*>
                    val file = files?.firstOrNull() as? File ?: return false
                    choosePath(file.absolutePath, file.length())
                    return true
                }
            }
        }
        val content = WorkbenchKit.vertical().apply {
            add(WorkbenchKit.breadcrumb(WorkbenchKit.text("分析故障", "Analyze a fault")))
            add(WorkbenchKit.gap(6))
            add(WorkbenchKit.title(WorkbenchKit.text("分析故障", "Analyze a fault")))
            add(WorkbenchKit.gap(3))
            add(WorkbenchKit.description(WorkbenchKit.text(
                "拖入崩溃日志、问题包或采样文件，先给出可能原因，再告诉你怎么确认。",
                "Drop a crash log, issue archive or sample; get likely causes and how to confirm them.")))
            add(WorkbenchKit.gap(10))
            add(drop)
            add(WorkbenchKit.gap(9))
            add(WorkbenchKit.section(WorkbenchKit.text("选择示例现场", "Selected scene"), WorkbenchKit.text("自动识别", "Auto-detect")))
            add(WorkbenchKit.gap(4))
            add(sample)
            add(WorkbenchKit.gap(7))
            add(recognized.apply { isVisible = false })
            add(WorkbenchKit.gap(6))
            add(WorkbenchKit.card(ai))
            add(WorkbenchKit.gap(8))
            add(startButton.apply { maximumSize = Dimension(Int.MAX_VALUE, preferredSize.height) })
            add(WorkbenchKit.gap(9))
            add(WorkbenchKit.note("lock", WorkbenchKit.text(
                "日志和设备信息默认不外发；开启 AI 后也只发送你确认的片段。",
                "Logs and device details stay local by default; AI only receives the fragments you confirm.")))
        }
        fill(content)
    }

    fun update(path: String?, kind: String, size: Long, aiConfigured: Boolean = false) {
        this.path = path; this.kind = kind; this.size = size; this.aiConfigured = aiConfigured
        (ai as? SwitchSettingRow)?.let {
            it.setActive(aiConfigured)
            it.setSubtitle(if (aiConfigured) WorkbenchKit.text("已启用；使用已配置模型复核可能原因",
                "Enabled; the configured model reviews likely causes")
            else WorkbenchKit.text("默认关闭；开启后使用已配置模型", "Off by default; uses the configured model when enabled"))
        }
        sample.removeAll()
        if (path.isNullOrBlank()) {
            sample.add(WorkbenchKit.note("info", WorkbenchKit.text(
                "尚未选择现场文件；支持 faultlog、问题包 ZIP 与采样文本。",
                "No scene file selected; faultlogs, issue ZIPs and sample text are supported."), null, "quallens.fault-empty"))
        } else {
            sample.add(sampleRow(path, kind, size))
        }
        recognized.isVisible = path != null && kind.isNotBlank()
        (recognized.getComponent(1) as? QualityText)?.text = if (kind.isBlank()) ""
        else if (kind == WorkbenchKit.text("未知类型", "Unknown") || kind == WorkbenchKit.text("不可读", "Unreadable"))
            WorkbenchKit.text("未能识别文件类型；仍可尝试分析，结果可能不完整。",
                "File type not recognized; analysis may be incomplete.")
        else WorkbenchKit.text("已识别为 $kind，把握较大。缺少 SourceMap 时源码行号可能不完整。",
            "Detected $kind with high confidence. Source lines may be incomplete without a SourceMap.")
        startButton.isEnabled = !path.isNullOrBlank() && kind != "不支持"
        sample.revalidate(); sample.repaint(); revalidate(); repaint()
    }

    /** 拖入文件时只登记路径与大小；控制器会在创建受控副本前再次核验。 */
    fun choosePath(value: String, length: Long) {
        path = value
        size = length
        kind = ""
        onSelected(value, "", length)
        update(value, "", length, aiConfigured)
        // 文件头探测可能遇到大文件或网络盘，不能在 EDT 读取。
        com.intellij.openapi.application.ApplicationManager.getApplication().executeOnPooledThread {
            val detected = detect(File(value))
            com.intellij.openapi.application.ApplicationManager.getApplication().invokeLater {
                if (path != value) return@invokeLater
                kind = detected
                onSelected(value, detected, length)
                update(value, detected, length, aiConfigured)
            }
        }
    }

    private fun sampleRow(value: String, kind: String, size: Long) = object : JPanel(BorderLayout(JBUI.scale(7), 0)) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.color = WorkbenchStyles.line; copy.fillRect(0, height - 1, width, 1); copy.dispose()
            super.paintComponent(g)
        }
    }.apply {
        isOpaque = false; border = JBUI.Borders.empty(7)
        add(JLabel(WorkbenchIcons.get("file-code", 13, WorkbenchStyles.tertiary)), BorderLayout.WEST)
        add(WorkbenchKit.label(File(value).name, 10.5f, false, WorkbenchStyles.text), BorderLayout.CENTER)
        add(JLabel("${formatSize(size)} · ${kind.ifBlank { WorkbenchKit.text("待识别", "Detecting") }}").apply {
            font = WorkbenchStyles.font(9f); foreground = WorkbenchStyles.tertiary
        }, BorderLayout.EAST)
    }

    private fun detect(file: File): String {
        if (!file.isFile || !file.canRead()) return WorkbenchKit.text("不可读", "Unreadable")
        val name = file.name.lowercase()
        if (name.endsWith(".zip")) return WorkbenchKit.text("问题包", "Issue archive")
        if (name.endsWith(".heapsnapshot") || name.contains("rawheap")) return WorkbenchKit.text("Heap 采样", "Heap sample")
        if (name.contains("trace")) return WorkbenchKit.text("Trace 采样", "Trace sample")
        val header = runCatching {
            file.inputStream().use { input -> val buffer = ByteArray(64 * 1024); input.read(buffer).coerceAtLeast(0).let { String(buffer, 0, it) } }
        }.getOrDefault("")
        return when {
            header.contains("JS Crash", true) || (header.contains("Reason:", true) && header.contains("Stacktrace", true)) ->
                "JS Crash"
            header.contains("Cpp Crash", true) || header.contains("SIGSEGV", true) || header.contains("SIGABRT", true) ->
                "Native Crash"
            header.contains("APP_FREEZE", true) || header.contains("freeze", true) -> "Freeze"
            else -> WorkbenchKit.text("未知类型", "Unknown")
        }
    }

    private fun formatSize(bytes: Long): String = when {
        bytes >= 1024 * 1024 -> "%.1f MB".format(bytes / 1024.0 / 1024.0)
        bytes >= 1024 -> "%.0f KB".format(bytes / 1024.0)
        else -> "$bytes B"
    }
}

/** 故障报告：事实、机制与业务假设分层；完成不表示根因已证明。 */
class FaultResultPanel(private val openHar: () -> Unit, private val source: () -> Unit,
                       private val export: () -> Unit, private val supplement: () -> Unit,
                       private val back: () -> Unit, private val fullReport: () -> Unit = {},
                       private val retry: () -> Unit = {}) :
    WorkbenchPage("fault-result", "quallens.fault-result-scroll") {
    private var task: QualityTask? = null

    fun setReport(task: QualityTask?, report: ReportView?, warning: String = "") {
        this.task = task
        val run = report?.report
        if (run == null) {
            val status = task?.status
            val heading = when (status) {
                "queued", "running" -> WorkbenchKit.text("正在准备故障报告", "Preparing the fault report")
                "failed" -> WorkbenchKit.text("故障分析失败", "Fault analysis failed")
                "cancelled" -> WorkbenchKit.text("故障分析已取消", "Fault analysis cancelled")
                else -> WorkbenchKit.text("等待故障报告", "Waiting for the fault report")
            }
            fill(WorkbenchKit.vertical().apply {
                add(WorkbenchKit.breadcrumb(WorkbenchKit.text("分析故障", "Analyze a fault")))
                add(WorkbenchKit.gap(6))
                add(WorkbenchKit.title(heading))
                add(WorkbenchKit.gap(3))
                add(WorkbenchKit.description(task?.message?.let(WorkbenchText::localize).orEmpty()))
                // 失败/取消不是终局：保留重新分析与补充证据两个恢复入口，避免只能关闭面板重开。
                if (status == "failed" || status == "cancelled") {
                    add(WorkbenchKit.gap(10))
                    add(WorkbenchKit.horizontal(
                        WorkbenchKit.primary(WorkbenchKit.text("重新分析", "Analyze again"), "refresh",
                            "quallens.fault-retry", retry),
                        WorkbenchKit.ghost(WorkbenchKit.text("补充证据", "Add evidence"), "git-branch",
                            "quallens.fault-supplement-empty", supplement)))
                }
            })
            return
        }
        val data = run.getAsJsonObject("data")
        val facts = data?.getAsJsonObject("facts")
        val candidates = data?.getAsJsonArray("candidates")?.mapNotNull { it as? JsonObject }.orEmpty()
        val ai = data?.getAsJsonObject("ai")
        val top = data?.getAsJsonObject("top1")?.getAsJsonObject("pattern")
            ?: candidates.firstOrNull()?.getAsJsonObject("pattern")
        val reproduction = data?.getAsJsonObject("reproduction")
        val association = data?.getAsJsonObject("association")
        val title = WorkbenchKit.text("最可能的原因", "Most likely causes")
        val errorName = facts?.get("errorName")?.asString.orEmpty()
        val message = facts?.get("message")?.asString.orEmpty()
        val signal = facts?.get("signal")?.asString.orEmpty()
        val confidence = top?.let { candidateConfidence(candidates, it) } ?: 0
        val fields = eightFields(reproduction)
        val complete = fields.count { it.second.isNotBlank() && it.second !in setOf("缺失", "未提供构建标识", "日志未提供设备/系统信息") }
        val missing = (run.getAsJsonArray("missing")?.map { it.asString }.orEmpty() +
            association?.getAsJsonArray("missing")?.map { it.asString }.orEmpty()).distinct()
        val head = WorkbenchKit.vertical().apply {
            add(WorkbenchKit.breadcrumb(WorkbenchKit.text("分析故障", "Analyze a fault"),
                WorkbenchKit.shortId(run.get("runId")?.asString)))
            add(WorkbenchKit.gap(6))
            add(WorkbenchKit.title(title))
            add(WorkbenchKit.gap(3))
            add(WorkbenchKit.description(WorkbenchKit.text(
                "按可能性排序。确认原因还需要在设备上复现。",
                "Ranked by likelihood. Confirming the cause still requires reproducing it on a device.")))
            add(WorkbenchKit.gap(10))
            add(WorkbenchKit.runStrip(listOf(
                WorkbenchKit.RunCell(WorkbenchKit.text("分析状态", "Status"), "check-circle",
                    QualityPresentation.status(run.get("status")?.asString),
                    listOf(WorkbenchKit.formatDuration(run.get("startedAt")?.asString, run.get("finishedAt")?.asString),
                        aiMode(ai)).filter { it.isNotBlank() }.joinToString(" · "),
                    if (run.get("status")?.asString == "completed") WorkbenchStyles.success else WorkbenchStyles.warning),
                WorkbenchKit.RunCell(WorkbenchKit.text("报告完整度", "Report completeness"), "layers",
                    if (complete == 8) WorkbenchKit.text("信息完整", "Complete") else WorkbenchKit.text("仍有缺口", "Gaps remain"),
                    if (complete == 8) WorkbenchKit.text("环境、构建、时间齐全", "Environment, build and time available")
                    else WorkbenchKit.text("$complete / 8 项可用", "$complete / 8 available"),
                    if (complete == 8) null else WorkbenchStyles.warning),
                WorkbenchKit.RunCell(WorkbenchKit.text("最可能原因", "Top cause"), "target",
                    if (confidence > 0) "$confidence%" else WorkbenchKit.text("无", "None"),
                    top?.get("name")?.asString?.let(WorkbenchText::localize).orEmpty(),
                    if (confidence > 0) WorkbenchStyles.warning else null),
                WorkbenchKit.RunCell(WorkbenchKit.text("复现验证", "Reproduction"), "refresh",
                    WorkbenchKit.text("尚未完成", "Not completed"), WorkbenchKit.text("需要目标设备", "Needs target device")))))
            add(WorkbenchKit.gap(9))
        }
        val errorText = listOf(errorName, message.ifBlank { signal }).filter { it.isNotBlank() }.joinToString(" · ")
        val errorFile = task?.crashInput?.get("importPath")?.asString?.let { java.io.File(it) }
        val errorBody = WorkbenchKit.vertical().apply {
            add(JLabel(errorText.ifBlank { WorkbenchKit.text("日志事实受限；请查看证据缺口。", "Log facts are limited; review the evidence gaps.") }).apply {
                font = WorkbenchStyles.font(9.5f, true); foreground = WorkbenchStyles.warning
                toolTipText = errorText
            })
            if (errorFile != null) add(JLabel("${errorFile.name} · ${formatSize(errorFile.length())}").apply {
                font = WorkbenchStyles.font(9f); foreground = WorkbenchStyles.tertiary
                toolTipText = errorFile.absolutePath
            })
        }
        val error = WorkbenchKit.noteView("alert", errorBody, WorkbenchStyles.warning, "quallens.fault-error")
        val mechanisms = WorkbenchKit.vertical().apply {
            if (candidates.isEmpty()) {
                add(WorkbenchKit.note("info", WorkbenchKit.text("没有匹配的可能机制；请补充完整堆栈、会话与构建标识。",
                    "No matching mechanism; add a complete stack, session and build identity.")))
            } else {
                candidates.forEachIndexed { index, item ->
                    val pattern = item.getAsJsonObject("pattern")
                    val dialogConfidence = WorkbenchKit.percent(item.get("confidence")?.asDouble ?: 0.0)
                    add(object : JPanel(BorderLayout(JBUI.scale(7), 0)) {
                        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
                        override fun paintComponent(g: Graphics) {
                            val copy = g.create() as Graphics2D
                            copy.color = WorkbenchStyles.line; copy.fillRect(0, height - 1, width, 1); copy.dispose()
                            super.paintComponent(g)
                        }
                    }.apply {
                        isOpaque = false; border = JBUI.Borders.empty(7, 0)
                        add(JPanel(FlowLayout(FlowLayout.LEFT, 0, 0)).apply {
                            isOpaque = false
                            add(object : JComponent() {
                                override fun getPreferredSize() = JBUI.size(18, 18)
                                override fun getMinimumSize() = preferredSize
                                override fun getMaximumSize() = preferredSize
                                override fun paintComponent(g: Graphics) {
                                    val copy = g.create() as Graphics2D
                                    copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                                    copy.color = if (index == 0) WorkbenchStyles.accent else WorkbenchStyles.card
                                    copy.fillOval(0, 0, width, height)
                                    copy.color = if (index == 0) Color.WHITE else WorkbenchStyles.tertiary
                                    copy.font = WorkbenchStyles.font(8.5f, true)
                                    val text = "${index + 1}"; val metrics = copy.fontMetrics
                                    copy.drawString(text, (width - metrics.stringWidth(text)) / 2, (height - metrics.height) / 2 + metrics.ascent)
                                    copy.dispose()
                                }
                            })
                        }, BorderLayout.WEST)
                        val name = pattern?.get("name")?.asString?.let(WorkbenchText::localize)
                            ?: WorkbenchKit.text("未命名项", "Unnamed item")
                        val cause = pattern?.get("cause")?.asString?.let(WorkbenchText::localize).orEmpty()
                        add(JLabel("<html><b>${TaskCommand.escape(name)}</b>" +
                            (if (cause.isBlank()) "" else "<br><span style='color:#8C95A3'>${TaskCommand.escape(cause)}</span>") +
                            "</html>").apply {
                            font = WorkbenchStyles.font(10.5f)
                            foreground = WorkbenchStyles.text
                            toolTipText = listOf(name, cause).filter { it.isNotBlank() }.joinToString(" · ")
                        }, BorderLayout.CENTER)
                        add(JLabel("$dialogConfidence%").apply {
                            font = WorkbenchStyles.font(9f); foreground = WorkbenchStyles.tertiary
                        }, BorderLayout.EAST)
                        toolTipText = WorkbenchKit.text("规则匹配度，不是校准概率", "Rule match, not a calibrated probability")
                    })
                }
            }
        }
        val business = ai?.getAsJsonObject("output")?.get("explanation")?.asString?.takeIf { it.isNotBlank() }
            ?: top?.get("cause")?.asString?.let(WorkbenchText::localize)
            ?: WorkbenchKit.text("未配置模型；当前仅有规则建议，业务根因待确认。", "No model configured; only rule suggestions are available, so the business root cause is pending confirmation.")
        val body = WorkbenchKit.vertical().apply {
            add(head)
            if (warning.isNotBlank()) add(WorkbenchKit.note("alert", warning, WorkbenchStyles.warning, "quallens.fault-import"))
            add(error)
            add(WorkbenchKit.gap(10))
            add(WorkbenchKit.section(WorkbenchKit.text("可能原因", "Likely causes"), WorkbenchKit.text("按把握排序", "Ranked by confidence")))
            add(WorkbenchKit.gap(3))
            add(object : JPanel(BorderLayout()) {
                override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
                override fun paintComponent(g: Graphics) {
                    val copy = g.create() as Graphics2D
                    copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                    copy.color = WorkbenchStyles.surface
                    copy.fillRoundRect(0, 0, width, height, JBUI.scale(16), JBUI.scale(16))
                    copy.color = WorkbenchStyles.line
                    copy.drawRoundRect(0, 0, width - 1, height - 1, JBUI.scale(16), JBUI.scale(16))
                    copy.dispose(); super.paintComponent(g)
                }
            }.apply { isOpaque = false; border = JBUI.Borders.empty(4, 8); add(mechanisms, BorderLayout.CENTER) })
            add(WorkbenchKit.gap(10))
            add(section(WorkbenchKit.text("业务判断", "Business assessment"), business))
            add(WorkbenchKit.gap(10))
            add(section(WorkbenchKit.text("排查摘要", "Investigation summary"), code(fields.joinToString("\n") {
                "${it.first.padEnd(6)}  ${it.second.ifBlank { WorkbenchKit.text("待补", "Missing") }}"
            })))
            if (missing.isNotEmpty()) {
                add(WorkbenchKit.gap(10))
                add(section(WorkbenchKit.text("还缺什么", "What is missing"),
                    WorkbenchKit.vertical().apply {
                        missing.forEach { gap ->
                            add(object : JPanel(BorderLayout(JBUI.scale(6), 0)) {
                                override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
                            }.apply {
                                isOpaque = false; border = JBUI.Borders.empty(2, 0)
                                add(JLabel(WorkbenchIcons.get("alert", 11, WorkbenchStyles.warning)), BorderLayout.WEST)
                                add(QualityText(WorkbenchText.localize(gap), 9.5f).apply { foreground = WorkbenchStyles.muted }, BorderLayout.CENTER)
                            })
                        }
                    }))
            }
            add(WorkbenchKit.gap(8))
            add(WorkbenchKit.collapsible("quallens.fault-technical", WorkbenchKit.text("技术详情", "Technical details"),
                WorkbenchKit.vertical(
                    WorkbenchKit.label(WorkbenchKit.text("分析方式", "Analysis") + " · " + aiMode(ai), 9f, false, WorkbenchStyles.tertiary),
                    WorkbenchKit.label(WorkbenchKit.text("原始日志", "Source log") + " · " + (errorFile?.name ?: WorkbenchKit.text("未提供", "Not provided")),
                        9f, false, WorkbenchStyles.tertiary),
                    WorkbenchKit.label(WorkbenchKit.text("报告编号", "Run ID") + " · " + WorkbenchKit.shortId(run.get("runId")?.asString),
                        9f, false, WorkbenchStyles.tertiary))))
            add(WorkbenchKit.gap(10))
            add(WorkbenchKit.horizontal(
                WorkbenchKit.primary(WorkbenchKit.text("在应用内查看现场", "View in the app"), "smartphone", "quallens.fault-har", openHar),
                WorkbenchKit.ghost(WorkbenchKit.text("打开相关代码", "Open related code"), "file-code", "quallens.fault-source", source)))
            add(WorkbenchKit.gap(6))
            add(WorkbenchKit.horizontal(
                WorkbenchKit.smallGhost(WorkbenchKit.text("导出报告", "Export report"), "download", "quallens.fault-export", export),
                WorkbenchKit.smallGhost(WorkbenchKit.text("补充证据", "Add evidence"), "git-branch", "quallens.fault-supplement", supplement),
                WorkbenchKit.smallGhost(WorkbenchKit.text("完整报告与证据", "Full report and evidence"), "file-code",
                    "quallens.fault-full-report", fullReport)))
        }
        fill(body)
    }

    private fun aiMode(ai: JsonObject?): String = when (ai?.get("status")?.asString) {
        "completed" -> WorkbenchKit.text("模型复核完成", "Model review completed")
        "not-configured" -> WorkbenchKit.text("规则模式", "Rule mode")
        "failed", "invalid", "refused" -> WorkbenchKit.text("模型未完成", "Model incomplete")
        "cancelled" -> WorkbenchKit.text("模型已取消", "Model cancelled")
        else -> WorkbenchKit.text("规则模式", "Rule mode")
    }

    private fun candidateConfidence(candidates: List<JsonObject>, pattern: JsonObject): Int =
        WorkbenchKit.percent(candidates.firstOrNull {
            it.getAsJsonObject("pattern")?.get("id")?.asString == pattern.get("id")?.asString
        }?.get("confidence")?.asDouble ?: 0.0)

    private fun eightFields(reproduction: JsonObject?): List<Pair<String, String>> = listOf(
        WorkbenchKit.text("环境", "Env") to reproduction?.get("environment")?.asString.orEmpty(),
        WorkbenchKit.text("构建", "Build") to reproduction?.get("build")?.asString.orEmpty(),
        WorkbenchKit.text("会话", "Session") to reproduction?.get("session")?.asString.orEmpty(),
        WorkbenchKit.text("触发", "Trigger") to reproduction?.get("triggerPath")?.asString.orEmpty(),
        WorkbenchKit.text("预期", "Expected") to reproduction?.get("expected")?.asString.orEmpty(),
        WorkbenchKit.text("实际", "Actual") to reproduction?.get("actual")?.asString.orEmpty(),
        WorkbenchKit.text("证据", "Evidence") to reproduction?.get("evidence")?.asString.orEmpty(),
        WorkbenchKit.text("下一步", "Next") to reproduction?.get("next")?.asString.orEmpty())

    private fun section(title: String, value: String) = section(title, QualityText(value, 10.5f).apply {
        foreground = WorkbenchStyles.muted
    } as JComponent)

    private fun section(title: String, body: JComponent) = WorkbenchKit.vertical().apply {
        add(WorkbenchKit.label(title, 9f, true, WorkbenchStyles.tertiary))
        add(WorkbenchKit.gap(4))
        add(body)
    }

    private fun code(value: String) = object : JPanel(BorderLayout()) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            copy.color = WorkbenchStyles.card
            copy.fillRoundRect(0, 0, width, height, JBUI.scale(12), JBUI.scale(12))
            copy.dispose(); super.paintComponent(g)
        }
    }.apply {
        isOpaque = false; border = JBUI.Borders.empty(8, 9)
        add(QualityText(value, 9.5f).apply {
            font = Font(Font.MONOSPACED, Font.PLAIN, WorkbenchStyles.font(9.5f).size)
            foreground = WorkbenchStyles.muted
        }, BorderLayout.CENTER)
    }

    private fun formatSize(bytes: Long): String = when {
        bytes >= 1024 * 1024 -> "%.1f MB".format(bytes / 1024.0 / 1024.0)
        bytes >= 1024 -> "%.0f KB".format(bytes / 1024.0)
        else -> "$bytes B"
    }
}
