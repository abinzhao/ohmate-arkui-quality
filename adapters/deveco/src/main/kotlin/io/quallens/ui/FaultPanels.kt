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
                     private val collect: () -> Unit = {}) :
    WorkbenchPage("fault-form", "quallens.fault-form-scroll") {
    private var path: String? = null
    private var kind = ""
    private var size = 0L
    private val recognized = WorkbenchKit.note("check-circle", "", WorkbenchStyles.accent, "quallens.fault-recognized")
    private val sample = WorkbenchKit.vertical().apply { name = "quallens.fault-sample" }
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
            add(startButton)
            add(WorkbenchKit.gap(9))
            add(WorkbenchKit.note("lock", WorkbenchKit.text(
                "先在本机分析。需要大模型复核时，请在结果页选择服务并确认发送范围。",
                "Analysis starts locally. To request model review, choose a service and approve the data scope on the results page."),
                null, "quallens.fault-review-boundary"))
        }
        fill(content)
    }

    fun update(path: String?, kind: String, size: Long) {
        this.path = path; this.kind = kind; this.size = size
        sample.removeAll()
        if (path.isNullOrBlank()) {
            sample.add(WorkbenchKit.note("info", WorkbenchKit.text(
                "尚未选择现场文件；支持 faultlog、问题包 ZIP 与采样文本。",
                "No scene file selected; faultlogs, issue ZIPs and sample text are supported."), null, "quallens.fault-empty"))
            sample.add(WorkbenchKit.horizontal(WorkbenchKit.smallGhost(
                WorkbenchKit.text("从设备采集", "Capture from device"), "download", "quallens.fault-empty-collect", collect)))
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
        update(value, "", length)
        // 文件头探测可能遇到大文件或网络盘，不能在 EDT 读取。
        com.intellij.openapi.application.ApplicationManager.getApplication().executeOnPooledThread {
            val detected = detect(File(value))
            com.intellij.openapi.application.ApplicationManager.getApplication().invokeLater {
                if (path != value) return@invokeLater
                kind = detected
                onSelected(value, detected, length)
                update(value, detected, length)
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
internal object DetectorEvidencePresentation {
    fun headline(value: JsonObject) =
        "${QualityPresentation.value(value, "detector")} · ${QualityPresentation.value(value, "kind")} · L${QualityPresentation.value(value, "headerLine")} / L${QualityPresentation.value(value, "summaryLine")}"

    fun termination(value: JsonObject) = when (QualityPresentation.value(value, "termination")) {
        "faultlog-signal" -> WorkbenchText.text("已关联同一报告的系统信号和故障线程。", "The system signal and fault thread in the same report are associated.")
        "reported-abort" -> WorkbenchText.text("检测器报告 ABORTING；未关联同一事故的系统记录。", "The detector reported ABORTING; no matching system incident is established.")
        else -> WorkbenchText.text("未证实进程因本报告终止。", "Process termination from this report is unverified.")
    }

    fun stacks(value: JsonObject): List<Pair<String, String>> {
        val frames = value.get("frames") as? JsonObject ?: return emptyList()
        return listOf("access" to WorkbenchText.text("违规操作栈", "Operation stack"),
            "allocation" to WorkbenchText.text("分配栈", "Allocation stack"),
            "release" to WorkbenchText.text("释放栈", "Release stack"),
            "previousRelease" to WorkbenchText.text("先前释放栈", "Previous release stack")).mapNotNull { (role, label) ->
            val stack = (frames.get(role) as? com.google.gson.JsonArray)?.mapNotNull { frame ->
                (frame as? JsonObject)?.let { QualityPresentation.value(it, "raw") }
            }?.joinToString("\n").orEmpty()
            if (stack.isBlank()) null else label to stack
        }
    }
}

class FaultResultPanel @JvmOverloads constructor(private val openHar: () -> Unit, private val source: () -> Unit,
                       private val export: () -> Unit, private val supplement: () -> Unit,
                       private val back: () -> Unit, private val fullReport: () -> Unit = {},
                       private val retry: () -> Unit = {}, private val associate: () -> Unit = {},
                       private val openPosition: (String, Int, Int) -> Unit = { _, _, _ -> },
                       private val symbolize: () -> Unit = {}, private val modelSettings: () -> Unit = {},
                       private val deviceLogs: () -> Unit = {}, private val openTool: (String) -> Unit = {},
                       private val freezeProof: () -> Unit = {},
                       private val replaceOriginal: () -> Unit = {}, private val startComparison: () -> Unit = {},
                       private val cancelComparison: () -> Unit = {}, private val exportComparison: () -> Unit = {},
                       decideComparison: (QualityTask, String, Boolean) -> Unit = { _, _, _ -> }) :
    WorkbenchPage("fault-result", "quallens.fault-result-scroll") {
    private var task: QualityTask? = null
    private val comparison = WorkbenchKit.vertical().apply { name = "quallens.fault-comparison"; isVisible = false }
    private val comparisonApproval = ApprovalPanel(decideComparison)
    private var comparisonState: Triple<Boolean, QualityTask?, String>? = null

    fun updateComparison(available: Boolean, run: QualityTask?, stale: Boolean) {
        val phase = if (stale) "stale" else run?.status.orEmpty()
        val next = Triple(available, run, phase)
        comparisonApproval.update(run.takeIf { available && !stale })
        if (comparisonState == next) return
        comparisonState = next
        comparison.isVisible = available
        comparison.removeAll()
        if (available) comparison.apply {
            add(WorkbenchKit.section(WorkbenchKit.text("规则与大模型复核", "Rules and model review")))
            val report = run?.runtimeResult?.getAsJsonObject("report")
            val row = report?.getAsJsonArray("cases")?.firstOrNull()?.asJsonObject
            val active = phase == "queued" || phase == "running"
            val hint = when (phase) {
                "queued", "running" -> WorkbenchKit.text("正在准备或复核同一份样本。批准发送前，模型不会收到数据。",
                    "Preparing or reviewing the same sample. The model receives no data before approval.")
                "stale" -> WorkbenchKit.text("输入已变化，请重新运行对照。", "Inputs changed. Run the comparison again.")
                "failed" -> WorkbenchText.localize(run?.message.orEmpty())
                "cancelled" -> WorkbenchKit.text("对照已取消。", "Comparison cancelled.")
                else -> WorkbenchKit.text("观察模型是否在现有证据下改判。业务根因仍需复现。",
                    "See whether the model changes the finding with the same evidence. Reproduce to confirm the root cause.")
            }
            add(WorkbenchKit.description(hint))
            if (active) add(comparisonApproval)
            if (row != null) {
                val rule = row.get("rule")?.takeIf { it.isJsonObject }?.asJsonObject
                val model = row.get("model")?.takeIf { it.isJsonObject }?.asJsonObject
                val evidence = row.getAsJsonArray("evidence")?.mapNotNull { it as? JsonObject }.orEmpty()
                val review = report?.getAsJsonObject("review")
                val plan = review?.get("plan")?.takeIf { it.isJsonObject }?.asJsonObject
                val selection = report?.get("model")?.takeIf { it.isJsonObject }?.asJsonObject?.get("modelId")?.asString
                val payload = plan?.getAsJsonArray("payloads")?.firstOrNull()?.asJsonObject
                val sentIds = payload?.getAsJsonArray("evidenceIds")?.map { it.asString }.orEmpty()
                if (selection != null && review != null) {
                    val permission = when (review.get("status")?.asString) {
                        "approved" -> WorkbenchKit.text("已批准", "Approved")
                        "rejected" -> WorkbenchKit.text("未批准", "Not approved")
                        "stale" -> WorkbenchKit.text("授权已失效", "Approval became stale")
                        else -> WorkbenchKit.text("尚未获准", "No approval")
                    }
                    add(WorkbenchKit.description("$selection · $permission").apply { name = "quallens.fault-review-selection" })
                }
                if (sentIds.isNotEmpty()) {
                    val attempted = (model?.get("attempts")?.asInt ?: 0) > 0
                    val scope = if (attempted) WorkbenchKit.text("请求证据", "Request evidence") else
                        WorkbenchKit.text("计划证据（未请求）", "Planned evidence (not requested)")
                    add(WorkbenchKit.description("$scope：${sentIds.take(8).joinToString(", ")}" +
                        if (sentIds.size > 8) " (+${sentIds.size - 8})" else "").apply { name = "quallens.fault-review-scope" })
                }
                add(WorkbenchContentGrid(230, { 2 }).apply {
                    name = "quallens.fault-comparison-grid"
                    add(comparisonColumn(WorkbenchKit.text("纯规则", "Rules only"), rule, evidence))
                    add(comparisonColumn(WorkbenchKit.text("大模型复核", "Model review"), model, evidence))
                })
                val ruleId = rule?.get("answer")?.takeIf { it.isJsonObject }?.asJsonObject?.get("patternId")?.asString
                val modelId = model?.get("answer")?.takeIf { it.isJsonObject }?.asJsonObject?.get("patternId")?.asString
                if (ruleId != null && modelId != null) add(WorkbenchKit.description(
                    if (ruleId == modelId) WorkbenchKit.text("结论一致", "Same conclusion")
                    else WorkbenchKit.text("模型改判；调用位置保持规则证据", "Model changed the finding; rule evidence still determines location")))
                row.getAsJsonObject("evidenceDelta")?.let { delta ->
                    fun ids(key: String) = delta.getAsJsonArray(key)?.map { it.asString }.orEmpty()
                    if (delta.get("status")?.asString in setOf("same", "added", "changed")) {
                        add(WorkbenchKit.description(WorkbenchKit.text(
                            "沿用证据 ${ids("retained").size} · 新增引用 ${ids("added").size} · 仅离线 ${ids("ruleOnly").size}",
                            "Retained ${ids("retained").size} · Added references ${ids("added").size} · Rules only ${ids("ruleOnly").size}"
                        )).apply { name = "quallens.fault-review-delta" })
                    }
                }
            }
            add(WorkbenchKit.horizontal(
                if (active) WorkbenchKit.ghost(WorkbenchKit.text("取消对照", "Cancel comparison"), "close",
                    "quallens.fault-comparison-cancel", cancelComparison)
                else WorkbenchKit.ghost(
                    if (run != null || stale) WorkbenchKit.text("重新对照", "Compare again")
                    else WorkbenchKit.text("选择模型并复核", "Choose model and review"),
                    "play", "quallens.fault-comparison-start", startComparison),
                WorkbenchKit.ghost(WorkbenchKit.text("导出对照", "Export comparison"), "download",
                    "quallens.fault-comparison-export", exportComparison).apply { isVisible = row != null },
            ))
            add(WorkbenchKit.gap(9))
        }
        comparison.revalidate()
        comparison.repaint()
    }

    private fun comparisonColumn(title: String, branch: JsonObject?, evidence: List<JsonObject>): JComponent =
        WorkbenchKit.noteView("target", WorkbenchKit.vertical().apply {
            fun value(key: String) = branch?.get(key)?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
            val answer = branch?.get("answer")?.takeIf { it.isJsonObject }?.asJsonObject
            val state = when (value("reason")) {
                "abstained" -> WorkbenchKit.text("模型未作判断", "Model abstained")
                "approval-denied" -> WorkbenchKit.text("未批准发送", "Sending was not approved")
                "approval-stale" -> WorkbenchKit.text("输入或配置已变化", "Inputs or configuration changed")
                "not-configured" -> WorkbenchKit.text("模型未配置", "Model is not configured")
                "config-unavailable" -> WorkbenchKit.text("模型配置不可读", "Model configuration is unavailable")
                "not-requested" -> WorkbenchKit.text("未请求复核", "Review was not requested")
                else -> null
            }
            val status = state ?: when (value("status")) {
                "completed" -> WorkbenchKit.text("已完成", "Completed")
                "timeout" -> WorkbenchKit.text("模型超时", "Model timed out")
                "unavailable" -> WorkbenchKit.text("模型服务不可用", "Model service unavailable")
                "invalid" -> WorkbenchKit.text("模型回复未通过证据校验", "Model response did not pass evidence validation")
                "skipped" -> WorkbenchKit.text("当前证据不足或规则要求仅本地确定性分析",
                    "Insufficient evidence or rules require deterministic analysis")
                else -> WorkbenchKit.text("结论未完成", "Conclusion pending")
            }
            val ms = branch?.get("elapsedMs")?.takeIf { it.isJsonPrimitive }?.asDouble
            add(WorkbenchKit.label(title, 11f, true))
            add(WorkbenchKit.description(listOfNotNull(status, ms?.let { "${it.toLong()} ms" }).joinToString(" · ")))
            answer?.get("name")?.asString?.let { add(WorkbenchKit.description(it)) }
            val ids = answer?.getAsJsonArray("evidenceIds")?.map { it.asString }.orEmpty()
            evidence.filter { it.get("id")?.asString in ids }.forEach { item ->
                item.get("text")?.asString?.let { add(WorkbenchKit.description(it)) }
            }
            branch?.getAsJsonObject("verification")?.let { verification ->
                verification.get("mechanismExplanation")?.asString?.let { add(WorkbenchKit.description(it)) }
                verification.getAsJsonArray("missingEvidence")?.forEach { add(WorkbenchKit.description(it.asString)) }
                verification.getAsJsonArray("steps")?.forEach { add(WorkbenchKit.description(it.asString)) }
            }
            val site = branch?.get("location")?.takeIf { it.isJsonObject }?.asJsonObject
            val file = site?.get("file")?.takeIf { it.isJsonPrimitive }?.asString
            val line = site?.get("line")?.takeIf { it.isJsonPrimitive }?.asInt
            if (file != null && line != null) {
                add(WorkbenchKit.description("$file:$line"))
                if (site.get("basis")?.asString in setOf("matched-map", "project-path"))
                    add(WorkbenchKit.smallGhost(WorkbenchKit.text("查看源码", "View source"), "target",
                        "quallens.fault-comparison-source") { openPosition(file, line, site.get("column")?.asInt ?: 1) })
            }
        })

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
        val sanitizer = facts?.get("sanitizer") as? JsonObject
        val candidates = data?.getAsJsonArray("candidates")?.mapNotNull { it as? JsonObject }.orEmpty()
        val ai = data?.getAsJsonObject("ai")
        val top = data?.getAsJsonObject("top1")?.getAsJsonObject("pattern")
            ?: candidates.firstOrNull()?.getAsJsonObject("pattern")
        val reproduction = data?.getAsJsonObject("reproduction")
        val association = data?.getAsJsonObject("association")
        val title = WorkbenchKit.text("故障分析结果", "Fault analysis results")
        val errorName = facts?.get("errorName")?.asString.orEmpty()
        val message = facts?.get("message")?.asString.orEmpty()
        val signal = facts?.get("signal")?.asString.orEmpty()
        val confidence = top?.let { candidateConfidence(candidates, it) } ?: 0
        val frames = facts?.getAsJsonArray("frames")?.mapNotNull { it as? JsonObject }.orEmpty()
        val location = data?.getAsJsonObject("location")
        val repair = data?.getAsJsonObject("repairPlan")
        val sourceContext = data?.getAsJsonArray("sourceContext")?.mapNotNull { it as? JsonObject }.orEmpty()
        val symbols = data?.getAsJsonObject("symbols")
        val chains = data?.getAsJsonArray("errorCodeChains")?.mapNotNull { it as? JsonObject }.orEmpty()
        val freezeLink = data?.getAsJsonObject("freezeLink")
        val freezeSupplement = data?.getAsJsonObject("freezeSupplement")
        val fields = eightFields(reproduction)
        val complete = fields.count { it.second.isNotBlank() && it.second !in setOf("缺失", "未提供构建标识", "日志未提供设备/系统信息") }
        val missing = (run.getAsJsonArray("missing")?.map { it.asString }.orEmpty() +
            association?.getAsJsonArray("missing")?.map { it.asString }.orEmpty() +
            repair?.getAsJsonArray("missing")?.map { it.asString }.orEmpty()).distinct()
        val head = WorkbenchKit.vertical().apply {
            add(WorkbenchKit.breadcrumb(WorkbenchKit.text("分析故障", "Analyze a fault"),
                WorkbenchKit.shortId(run.get("runId")?.asString)))
            add(WorkbenchKit.gap(6))
            add(WorkbenchKit.title(title))
            add(WorkbenchKit.gap(3))
            add(WorkbenchKit.description(WorkbenchKit.text(
                "故障模式、业务调用位置和已复现根因分别判断。",
                "Fault patterns, business call sites and reproduced root causes are assessed separately.")))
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
                WorkbenchKit.RunCell(WorkbenchKit.text("结论等级", "Diagnosis level"), "target",
                    when (data?.get("assurance")?.asString) {
                        "trigger-located" -> WorkbenchKit.text("调用位置有符号证据", "Call site has symbol evidence")
                        "classified" -> WorkbenchKit.text("已识别故障模式", "Fault pattern identified")
                        "unclassified" -> WorkbenchKit.text("故障模式待确认", "Fault pattern unconfirmed")
                        else -> topEvidenceLabel(data, confidence)
                    },
                    top?.get("name")?.asString?.let(WorkbenchText::localize).orEmpty(),
                    if (confidence > 0) WorkbenchStyles.warning else null),
                WorkbenchKit.RunCell(WorkbenchKit.text("复现验证", "Reproduction"), "refresh",
                    WorkbenchKit.text("尚未完成", "Not completed"), WorkbenchKit.text("需要目标设备", "Needs target device")))))
            add(WorkbenchKit.gap(9))
        }
        val errorText = listOf(errorName, message.ifBlank { signal },
            facts?.get("code")?.asString?.takeIf { it.isNotBlank() }?.let { "code $it" }.orEmpty())
            .filter { it.isNotBlank() }.joinToString(" · ")
        val errorFile = task?.crashInput?.get("importPath")?.asString?.let { java.io.File(it) }
        val errorBody = WorkbenchKit.vertical().apply {
            add(QualityText(errorText.ifBlank { WorkbenchKit.text("日志事实受限；请查看证据缺口。", "Log facts are limited; review the evidence gaps.") }, 11f, true).apply {
                foreground = WorkbenchStyles.warning
                toolTipText = errorText
            })
            if (errorFile != null) add(QualityText("${errorFile.name} · ${formatSize(errorFile.length())}", 10f).apply {
                foreground = WorkbenchStyles.tertiary
                toolTipText = errorFile.absolutePath
            })
        }
        val error = WorkbenchKit.noteView("alert", errorBody, WorkbenchStyles.warning, "quallens.fault-error")
        val mechanisms = WorkbenchKit.vertical().apply {
            if (candidates.isEmpty()) {
                add(WorkbenchKit.note("info", WorkbenchKit.text("没有匹配的可能机制；请补充完整堆栈、会话与构建标识。",
                    "No matching mechanism; add a complete stack, session and build identity.")))
            } else {
                candidates.forEachIndexed { index, item -> add(candidateCard(index, item)) }
            }
        }
        val business = WorkbenchKit.text("业务根因待复现确认；本地规则结论只说明直接故障机制。",
            "Reproduce to confirm the business root cause; local rules identify the direct failure mechanism.")
        val body = WorkbenchKit.vertical().apply {
            add(head)
            add(comparison)
            if (QualityPresentation.value(sanitizer, "association") != "standalone")
                add(locationCard(frames, location, sourceContext, symbols))
            sanitizer?.let { add(detectorCard(it)) }
            restorationCard(data)?.let { add(WorkbenchKit.gap(8)); add(it) }
            data?.getAsJsonObject("evidenceSupplement")?.let { receipt ->
                val native = receipt.get("kind")?.asString == "native-fault-thread"
                val status = receipt.get("status")?.asString
                val (heading, message) = when {
                    native -> WorkbenchKit.text("Native 故障线程补证", "Native fault thread evidence") to when {
                        status == "accepted" -> WorkbenchKit.text("已采用同一事故的故障线程；业务根因仍需复现确认。",
                            "The fault thread matches this incident. Reproduce to confirm the root cause.")
                        status == "rejected" -> WorkbenchKit.text("未采用附件，请核对日志可读性、应用构建、进程、时间及线程标识。",
                            "Attachment rejected. Check readability, app build, process, time and thread identity.")
                        else -> WorkbenchKit.text("请选择同一事故的完整系统日志；其他线程不能补位。",
                            "Choose the full system log for this incident. Other threads cannot substitute.")
                    }
                    status == "accepted" -> WorkbenchKit.text("源码映射补证", "Source map evidence") to WorkbenchKit.text(
                        "映射提供了业务调用线索，业务根因仍需复现确认。",
                        "The map supplies a call-site lead. Reproduce to confirm the root cause.")
                    status == "missing" -> WorkbenchKit.text("源码映射补证", "Source map evidence") to WorkbenchKit.text(
                        "请选择同一故障构建的 SourceMap 与身份清单。",
                        "Choose the source map and identity manifest for the fault build.")
                    else -> WorkbenchKit.text("源码映射补证", "Source map evidence") to WorkbenchKit.text(
                        "映射未提供可核对的业务调用位置，请检查构建身份和附件。",
                        "No verified call site from the map. Check build identity and attachments.")
                }
                add(WorkbenchKit.gap(6))
                add(WorkbenchKit.label(heading, 10f, true, WorkbenchStyles.tertiary))
                add(WorkbenchKit.description(message))
                receipt.getAsJsonArray("inputs")?.mapNotNull { (it as? JsonObject)?.get("path")?.asString }
                    ?.takeIf { it.isNotEmpty() }?.let { add(WorkbenchKit.description(it.joinToString(" · "))) }
                if (status != "accepted") add(WorkbenchKit.smallGhost(
                    if (native) WorkbenchKit.text("选择完整日志", "Choose full log")
                    else WorkbenchKit.text("选择映射和构建清单", "Choose map and build manifest"),
                    "git-branch", "quallens.fault-evidence-supplement", if (native) supplement else symbolize))
            }
            if (repair != null) {
                add(WorkbenchKit.gap(9))
                add(repairCard(repair, data?.getAsJsonObject("staticRescan")))
            }
            add(WorkbenchKit.gap(9))
            if (warning.isNotBlank()) add(WorkbenchKit.note("alert", warning, WorkbenchStyles.warning, "quallens.fault-import"))
            add(error)
            if (missing.isNotEmpty()) add(WorkbenchKit.description(WorkbenchKit.text(
                "${missing.size} 项证据待补充 · ${WorkbenchText.localize(missing.first())}",
                "${missing.size} evidence gaps · ${WorkbenchText.localize(missing.first())}")))
            if (freezeSupplement != null) {
                add(WorkbenchKit.gap(10))
                add(freezeSupplementSection(freezeSupplement))
            }
            if (freezeLink != null) {
                add(WorkbenchKit.gap(10))
                add(freezeSection(freezeLink))
            }
            add(WorkbenchKit.gap(10))
            add(WorkbenchKit.section(WorkbenchKit.text("可能原因", "Likely causes"),
                WorkbenchKit.text("按规则匹配；结合证据核对", "Rule matches; check the evidence")))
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
            if (chains.isNotEmpty()) {
                add(errorCodeSection(chains))
                add(WorkbenchKit.gap(10))
            }
            add(section(WorkbenchKit.text("业务判断", "Business assessment"), business))
            add(WorkbenchKit.gap(10))
            add(WorkbenchKit.collapsible("quallens.fault-investigation", WorkbenchKit.text("排查摘要", "Investigation summary"),
                WorkbenchKit.vertical(*fields.map { (label, value) ->
                    WorkbenchKit.description("$label · ${value.ifBlank { WorkbenchKit.text("待补", "Missing") }}")
                }.toTypedArray())))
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
                        val actions = gapActions(missing)
                        if (actions.isNotEmpty()) {
                            add(WorkbenchKit.gap(8))
                            add(WorkbenchKit.horizontal(*actions.toTypedArray()))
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
            add(WorkbenchKit.horizontal(*listOfNotNull(
                WorkbenchKit.smallGhost(WorkbenchKit.text("导出报告", "Export report"), "download", "quallens.fault-export", export),
                if (freezeSupplement == null) WorkbenchKit.smallGhost(WorkbenchKit.text("补充证据", "Add evidence"),
                    "git-branch", "quallens.fault-supplement", supplement) else null,
                WorkbenchKit.smallGhost(WorkbenchKit.text("完整报告与证据", "Full report and evidence"), "file-code",
                    "quallens.fault-full-report", fullReport)).toTypedArray()))
        }
        fill(body)
    }

    private fun repairCard(repair: JsonObject, staticRescan: JsonObject?): JComponent {
        val options = repair.getAsJsonArray("options")?.mapNotNull { it as? JsonObject }.orEmpty()
        val title = if (options.isEmpty()) WorkbenchKit.text("暂不能给出修复方案", "Repair requires evidence")
            else WorkbenchKit.text("修复方案（需核对条件）", "Repair options (check conditions)")
        return WorkbenchKit.noteView("target", WorkbenchKit.vertical().apply {
            add(WorkbenchKit.label(title, 11f, true))
            val stages = repair.getAsJsonObject("verificationStages")
            if (stages == null) {
                add(WorkbenchKit.description(WorkbenchKit.text("旧报告未分别记录复验状态", "This older report does not track verification stages separately")))
            } else {
                val rescan = stages.get("staticRescan")?.asString
                add(WorkbenchKit.description(when (rescan) {
                    "attached" -> {
                        val rule = staticRescan?.get("ruleId")?.asString.orEmpty()
                        val before = staticRescan?.get("beforeRuleCount")?.asInt ?: 0
                        val after = staticRescan?.get("afterRuleCount")?.asInt ?: 0
                        WorkbenchKit.text(
                            "静态规则复扫：已关联回执（规则 $rule；修复前 $before → 修复后 $after，未独立验证）。",
                            "Static rule rescan: receipt attached (rule $rule; $before → $after; not independently verified).")
                    }
                    "rejected" -> WorkbenchKit.text("静态规则复扫：回执未采用。", "Static rule rescan: receipt rejected.")
                    else -> WorkbenchKit.text("静态规则复扫：未执行。记录目标文件、规则、修复前后发现数和当前源码哈希。",
                        "Static rule rescan: not run. Record the target file, rule, before/after findings and current source hash.")
                }))
                add(WorkbenchKit.description(when (stages.get("deviceRetest")?.asString) {
                    "attached" -> WorkbenchKit.text("设备复测：已关联回执，未独立验证。", "Device retest: receipt attached, not independently verified.")
                    "rejected" -> WorkbenchKit.text("设备复测：回执未采用。", "Device retest: receipt rejected.")
                    else -> WorkbenchKit.text("设备复测：未执行。记录原触发输入、正常与错误边界、观察窗口及新增故障日志。",
                        "Device retest: not run. Record the original trigger, normal and error cases, observation window and new fault logs.")
                }))
            }
            options.forEach { option ->
                add(WorkbenchKit.gap(6))
                for ((key, label) in listOf("when" to WorkbenchKit.text("条件", "Condition"),
                    "action" to WorkbenchKit.text("改法", "Change"), "verify" to WorkbenchKit.text("复验", "Verify"))) {
                    option.get(key)?.asString?.let { add(WorkbenchKit.description("$label · $it")) }
                }
            }
            if (options.isEmpty()) repair.getAsJsonArray("missing")?.lastOrNull()?.asString?.let {
                add(WorkbenchKit.description(it))
            }
        }, WorkbenchStyles.accent, "quallens.fault-repair")
    }

    private fun restorationCard(data: JsonObject?): JComponent? {
        val restoration = data?.getAsJsonObject("restoration") ?: return null
        val status = restoration.get("status")?.asString ?: return null
        if (status == "not-requested") return null
        val body = WorkbenchKit.vertical()
        val label = when (status) {
            "restored" -> WorkbenchKit.text("已还原", "Restored")
            "partial" -> WorkbenchKit.text("部分还原", "Partially restored")
            else -> WorkbenchKit.text("无法还原", "Not restored")
        }
        body.add(WorkbenchKit.label(WorkbenchKit.text("发布态还原", "Release restoration") + " · " + label,
            9f, true, if (status == "restored") WorkbenchStyles.success else WorkbenchStyles.warning))
        body.add(WorkbenchKit.gap(4))
        body.add(WorkbenchKit.label(
            WorkbenchKit.text("还原位置 ${restoration.get("restoredFrames")?.asInt ?: 0} 帧 · " +
                "原始栈 ${restoration.get("rawFrames")?.asInt ?: 0} 帧 · " +
                "无法还原 ${restoration.get("unavailableFrames")?.asInt ?: 0} 帧",
                "Restored ${restoration.get("restoredFrames")?.asInt ?: 0} · " +
                    "raw ${restoration.get("rawFrames")?.asInt ?: 0} · unresolved ${restoration.get("unavailableFrames")?.asInt ?: 0}"),
            9f, false, WorkbenchStyles.text))
        restoration.get("summary")?.asString?.takeIf { it.isNotBlank() }?.let {
            body.add(WorkbenchKit.gap(3))
            body.add(WorkbenchKit.label(it, 9f, false, WorkbenchStyles.muted))
        }
        restoration.getAsJsonArray("missing")?.takeIf { it.size() > 0 }?.let { missing ->
            body.add(WorkbenchKit.gap(3))
            body.add(WorkbenchKit.label(missing.map { it.asString }.joinToString("；"), 9f, false, WorkbenchStyles.warning))
        }
        return WorkbenchKit.noteView("target", body, WorkbenchStyles.accent, "quallens.fault-restoration")
    }

    private fun detectorCard(value: JsonObject): JComponent {
        val body = WorkbenchKit.vertical().apply {
            add(WorkbenchKit.label(WorkbenchKit.text("检测器证据", "Detector evidence"), 11f, true))
            add(WorkbenchKit.description(DetectorEvidencePresentation.headline(value)))
            add(WorkbenchKit.description(DetectorEvidencePresentation.termination(value)).apply { name = "quallens.fault-detector-termination" })
            DetectorEvidencePresentation.stacks(value).forEach { (label, stack) ->
                add(WorkbenchKit.gap(6))
                add(WorkbenchKit.label(label, 10f, true))
                add(code(stack))
            }
        }
        return WorkbenchKit.noteView("target", body, WorkbenchStyles.accent, "quallens.fault-detector")
    }

    private fun locationCard(frames: List<JsonObject>, location: JsonObject?, contexts: List<JsonObject>, symbols: JsonObject?): JComponent {
        val original = location?.getAsJsonObject("triggerSite")
        val index = original?.get("frameIndex")?.asInt ?: 0
        val body = WorkbenchKit.vertical().apply {
            add(WorkbenchKit.label(WorkbenchKit.text("报错帧", "Observed frame"), 9f, true, WorkbenchStyles.tertiary))
            add(WorkbenchKit.gap(4))
            if (original != null) {
                frames.firstOrNull()?.get("raw")?.asString?.let { add(code(it.take(400))) }
                add(WorkbenchKit.gap(6))
                add(WorkbenchKit.label(WorkbenchKit.text("业务调用线索", "Business call site"), 9f, true, WorkbenchStyles.tertiary))
                val file = original.get("file")?.asString
                val line = original.get("line")?.asInt
                val column = original.get("column")?.asInt
                val verified = original.get("basis")?.asString == "matched-map"
                if (file != null && line != null) add(code("$file:$line" + (column?.let { ":$it" } ?: "")))
                else add(WorkbenchKit.label(WorkbenchKit.text("还原结果缺少文件或行号", "Symbolized result lacks file or line"),
                    9f, false, WorkbenchStyles.warning))
                add(WorkbenchKit.gap(4))
                add(WorkbenchKit.label(if (verified) WorkbenchKit.text(
                    "已按构建清单核对；源码位置不等于业务根因", "Verified against the build manifest; the position is not the root cause")
                else WorkbenchKit.text("当前工程中存在该路径；故障构建待核对",
                    "Path exists in this project; fault build is unverified"),
                    9f, false, if (verified) WorkbenchStyles.success else WorkbenchStyles.warning))
                add(WorkbenchKit.gap(6))
                if (file != null && line != null) add(WorkbenchKit.smallGhost(WorkbenchKit.text("打开代码", "Open code"),
                    "file-code", "quallens.fault-open-symbol") { openPosition(file, line, column ?: 1) })
                add(WorkbenchKit.gap(4))
                add(WorkbenchKit.smallGhost(WorkbenchKit.text("更换映射", "Change mapping"), "refresh",
                    "quallens.fault-symbolize", symbolize))
            } else if (frames.isEmpty()) {
                add(WorkbenchKit.label(WorkbenchKit.text("日志没有可用堆栈；补充完整 faultlog 后重新分析。",
                    "No usable stack in the log; add a complete faultlog and analyze again."), 9f, false, WorkbenchStyles.warning))
                add(WorkbenchKit.gap(6))
                add(WorkbenchKit.smallGhost(WorkbenchKit.text("还原崩溃位置", "Symbolize crash location"), "target",
                    "quallens.fault-symbolize", symbolize))
            } else {
                val frame = frames[index.coerceIn(0, frames.lastIndex)]
                val file = frame.get("file")?.asString
                val line = frame.get("line")?.asInt
                val column = frame.get("column")?.asInt
                val raw = frame.get("raw")?.asString.orEmpty()
                add(WorkbenchKit.label(WorkbenchKit.text("第 ${index + 1}/${frames.size} 帧", "frame ${index + 1}/${frames.size}"),
                    9f, false, WorkbenchStyles.tertiary))
                if (file != null && line != null) {
                    add(code("$file:$line" + (column?.let { ":$it" } ?: "")))
                    add(WorkbenchKit.gap(4))
                    add(WorkbenchKit.label(raw.take(220), 9f, false, WorkbenchStyles.muted))
                    add(WorkbenchKit.gap(6))
                    add(WorkbenchKit.description(WorkbenchKit.text(
                        "未确认业务调用位置；此处仅记录原始日志帧。", "No business call site confirmed; this is the raw log frame.")))
                    add(WorkbenchKit.smallGhost(WorkbenchKit.text("关联源码", "Link source"), "git-branch",
                        "quallens.fault-associate-frame", associate))
                    add(WorkbenchKit.smallGhost(WorkbenchKit.text("还原崩溃位置", "Symbolize crash location"), "target",
                        "quallens.fault-symbolize", symbolize))
                } else {
                    add(WorkbenchKit.label(raw.take(220).ifBlank { WorkbenchKit.text("栈行缺失", "Frame missing") },
                        9f, false, WorkbenchStyles.muted))
                    add(WorkbenchKit.gap(4))
                    add(WorkbenchKit.label(WorkbenchKit.text(
                        "未提供源码位置。release 构建需要匹配的 SourceMap；可选择映射还原，或把日志帧关联到当前源码。",
                        "No source position. Release builds need a matching SourceMap; symbolize with a mapping, or link the frame to current source."),
                        9f, false, WorkbenchStyles.tertiary))
                    add(WorkbenchKit.gap(6))
                    add(WorkbenchKit.horizontal(
                        WorkbenchKit.smallGhost(WorkbenchKit.text("还原崩溃位置", "Symbolize crash location"), "target",
                            "quallens.fault-symbolize", symbolize),
                        WorkbenchKit.smallGhost(WorkbenchKit.text("关联源码", "Link source"), "git-branch",
                            "quallens.fault-associate-frame", associate)))
                }
            }
        }
        for ((key, label) in listOf(
            "sourceReference" to WorkbenchKit.text("故障线程源码参考（仅来自日志）", "Fault-thread source reference (from log only)"),
            "callerContext" to WorkbenchKit.text("调用上下文（更早应用帧待还原）", "Caller context (earlier app frame unresolved)")
        )) {
            val site = location?.getAsJsonObject(key) ?: continue
            val file = site.get("file")?.asString ?: continue
            val line = site.get("line")?.asInt ?: continue
            val column = site.get("column")?.asInt
            body.add(WorkbenchKit.gap(6))
            body.add(WorkbenchKit.label(label, 9f, true, WorkbenchStyles.tertiary))
            body.add(code("$file:$line" + (column?.let { ":$it" } ?: "")))
        }
        contexts.firstOrNull { it.get("frameIndex")?.asInt == index }?.let { context ->
            val excerpt = context.get("excerpt")?.asString.orEmpty()
            if (excerpt.isNotBlank()) {
                body.add(WorkbenchKit.gap(6))
                body.add(WorkbenchKit.collapsible("quallens.fault-location-source",
                    WorkbenchKit.text("已关联源码（故障构建对应关系待确认）", "Linked source (build correspondence unverified)"),
                    code(excerpt)))
            }
        }
        symbols?.getAsJsonArray("missing")?.takeIf { it.size() > 0 }?.let { missing ->
            body.add(WorkbenchKit.gap(4))
            body.add(WorkbenchKit.label(WorkbenchKit.text("符号还原缺口", "Symbolication gaps") + " · " +
                missing.map { it.asString }.joinToString("；"), 9f, false, WorkbenchStyles.warning))
        }
        return WorkbenchKit.noteView("target", body, WorkbenchStyles.accent, "quallens.fault-location")
    }

    /** 候选卡：证据完整度替代伪概率，判断条件与证据默认收起。 */
    private fun candidateCard(index: Int, item: JsonObject): JComponent {
        val pattern = item.getAsJsonObject("pattern")
        val completeness = item.getAsJsonObject("evidenceCompleteness")
        val required = completeness?.get("required")?.asInt ?: 0
        val matched = completeness?.get("matched")?.asInt ?: 0
        val percent = WorkbenchKit.percent(item.get("confidence")?.asDouble ?: 0.0)
        val chip = if (required > 0) WorkbenchKit.text("证据 $matched/$required", "Evidence $matched/$required") else "$percent%"
        val name = pattern?.get("name")?.asString?.let(WorkbenchText::localize)
            ?: WorkbenchKit.text("未命名项", "Unnamed item")
        val cause = pattern?.get("cause")?.asString?.let(WorkbenchText::localize).orEmpty()
        val row = object : JPanel(BorderLayout(JBUI.scale(7), 0)) {
            override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            override fun paintComponent(g: Graphics) {
                val copy = g.create() as Graphics2D
                copy.color = WorkbenchStyles.line; copy.fillRect(0, height - 1, width, 1); copy.dispose()
                super.paintComponent(g)
            }
        }.apply {
            isOpaque = false; border = JBUI.Borders.empty(7, 0)
            add(numberBadge(index), BorderLayout.WEST)
            add(JLabel("<html><b>${TaskCommand.escape(name)}</b>" +
                (if (cause.isBlank()) "" else "<br><span style='color:#8C95A3'>${TaskCommand.escape(cause)}</span>") +
                "</html>").apply {
                font = WorkbenchStyles.font(10.5f); foreground = WorkbenchStyles.text
                toolTipText = listOf(name, cause).filter { it.isNotBlank() }.joinToString(" · ")
            }, BorderLayout.CENTER)
            add(JLabel(chip).apply {
                font = WorkbenchStyles.font(9f); foreground = WorkbenchStyles.tertiary
                toolTipText = WorkbenchKit.text("证据完整度来自必要字段命中；百分比是规则匹配度，不是校准概率",
                    "Completeness counts required fields; the percentage is rule match, not a calibrated probability")
            }, BorderLayout.EAST)
        }
        val detail = WorkbenchKit.vertical().apply {
            val evidence = item.getAsJsonArray("evidenceIds")?.map { it.asString }.orEmpty()
            val requiredFields = pattern?.getAsJsonArray("required")?.map { it.asString }.orEmpty()
            val exclusions = pattern?.getAsJsonArray("exclusions")?.map { it.asString }.orEmpty()
            val verify = pattern?.get("verify")?.asString.orEmpty()
            add(WorkbenchKit.label(WorkbenchKit.text("证据", "Evidence") + " · " +
                evidence.joinToString("、").ifBlank { WorkbenchKit.text("缺失", "Missing") }, 9f, false, WorkbenchStyles.tertiary))
            add(WorkbenchKit.label(WorkbenchKit.text("必要条件", "Required") + " · " +
                requiredFields.joinToString("、").ifBlank { "—" }, 9f, false, WorkbenchStyles.tertiary))
            add(WorkbenchKit.label(WorkbenchKit.text("排除条件", "Exclusions") + " · " +
                exclusions.joinToString("；").ifBlank { "—" }, 9f, false, WorkbenchStyles.tertiary))
            add(WorkbenchKit.label(WorkbenchKit.text("验证", "Verify") + " · " + verify.ifBlank { "—" },
                9f, false, WorkbenchStyles.tertiary))
        }
        return WorkbenchKit.vertical(row, WorkbenchKit.collapsible("quallens.fault-candidate-$index",
            WorkbenchKit.text("判断条件与证据", "Conditions and evidence"), detail))
    }

    private fun numberBadge(index: Int) = JPanel(FlowLayout(FlowLayout.LEFT, 0, 0)).apply {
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
                copy.color = if (index == 0) WorkbenchStyles.onAccent else WorkbenchStyles.tertiary
                copy.font = WorkbenchStyles.font(8.5f, true)
                val text = "${index + 1}"; val metrics = copy.fontMetrics
                copy.drawString(text, (width - metrics.stringWidth(text)) / 2, (height - metrics.height) / 2 + metrics.ascent)
                copy.dispose()
            }
        })
    }

    private fun freezeSupplementSection(result: JsonObject): JComponent {
        val status = result.get("status")?.asString
        val reason = result.get("reason")?.asString
        val needsOriginal = status == "rejected" &&
            reason in setOf("original-identity-conflict", "original-sample-limit", "original-sample-conflict")
        fun describe(key: String): String {
            val sample = result.getAsJsonObject(key)
            val comparison = when (sample?.get("comparison")?.asString) {
                "stable" -> WorkbenchKit.text("栈一致", "Stacks match")
                "changed" -> WorkbenchKit.text("栈有变化", "Stacks changed")
                else -> WorkbenchKit.text("无法比较", "Not comparable")
            }
            return "${sample?.get("sampleCount")?.asInt ?: 0} · $comparison"
        }
        val description = when (status) {
            "accepted" -> if (result.getAsJsonObject("after")?.get("comparison")?.asString == "unavailable")
                WorkbenchKit.text("已采用同期采样。请换用含至少两个不同采样时刻的原件，才能比较目标线程栈。",
                    "Sample accepted. Choose a log with at least two distinct sample times to compare the target thread.")
            else WorkbenchKit.text("采样通过归属和时间核对；业务根因仍需验证。",
                "The samples match the incident and time window. The root cause still needs verification.")
            "already-available" -> WorkbenchKit.text("原日志已有可比较的同期采样。", "The original log already has comparable samples.")
            "rejected" -> when (reason) {
                "original-identity-conflict" -> WorkbenchKit.text("原日志包含冲突的事故身份。请重新导入单次事故的原始日志。",
                    "The original log mixes incident identities. Import the original log for one incident.")
                "original-sample-limit" -> WorkbenchKit.text("原日志采样解析达到上限。请重新导入含完整目标线程栈且未超限的单次事故日志。",
                    "The original exceeded the parsing limit. Import a log for one incident with complete target-thread snapshots within the limit.")
                "original-sample-conflict" -> WorkbenchKit.text("原日志在相同采样时刻记录了不同的目标线程栈。请重新导入没有采样冲突的原始日志。",
                    "The original records different target-thread stacks at the same time. Import an original log without conflicting samples.")
                "identity-missing", "identity-mismatch" -> WorkbenchKit.text("未采用附件：进程、构建、故障时间或线程身份缺失或不匹配。",
                    "Attachment not used: process, build, incident time or thread identity is missing or differs.")
                "out-of-window" -> WorkbenchKit.text("未采用附件：缺少故障前后 30 秒内的采样时间。",
                    "Attachment not used: no sample is timed within 30 seconds of the incident.")
                "proof-mismatch" -> WorkbenchKit.text("未采用构建凭据：凭据格式有误，或原件哈希、构建及事故身份无法核对。",
                    "Build proof not used: invalid format or the original hash, build or incident could not be verified.")
                "sample-limit" -> WorkbenchKit.text("附件采样解析达到上限。请另选同次事故内可完整读取的采样附件。",
                    "The attachment exceeded the parsing limit. Choose another readable sample from the same incident.")
                "sample-conflict" -> WorkbenchKit.text("附件中或附件与原日志之间的同期栈冲突。请另选同次事故的采样附件。",
                    "Stacks at the same time disagree within the attachment or with the original. Choose another attachment from the same incident.")
                else -> WorkbenchKit.text("未采用附件：没有可信的新增目标线程采样。请在完整报告查看原因。",
                    "Attachment not used: no new verified target-thread samples. See the full report for details.")
            }
            else -> WorkbenchKit.text("请选择同一进程、构建和故障时间的工程内采样日志（TXT 或 LOG）。",
                "Choose a TXT or LOG sample in this project from the same process, build and incident.")
        }
        return WorkbenchKit.vertical().apply {
            add(WorkbenchKit.section(WorkbenchKit.text("同期采样补证", "Same-incident samples")))
            add(WorkbenchKit.description(description))
            add(WorkbenchKit.description(WorkbenchKit.text("补证前：${describe("before")}　→　补证后：${describe("after")}",
                "Before: ${describe("before")} → After: ${describe("after")}")))
            if (status == "accepted") {
                result.getAsJsonObject("input")?.get("path")?.asString?.let { path ->
                    add(WorkbenchKit.description(WorkbenchKit.text("采用的采样附件：$path", "Sample used: $path")))
                    add(WorkbenchKit.description(WorkbenchKit.text("仅更新采样对比；未改变故障模式或根因结论。",
                        "Only the sample comparison changed. The fault pattern and root cause conclusion did not change.")))
                }
            }
            result.get("buildId")?.asString?.let { build ->
                val origin = result.get("buildOrigin")?.asString
                val label = when (origin) {
                    "original-log" -> WorkbenchKit.text("原日志记录的构建标识", "Build ID recorded in log")
                    "issue-package" -> WorkbenchKit.text("问题包记录的构建标识", "Build ID recorded in issue package")
                    else -> WorkbenchKit.text("采集方构建标识", "Collector build ID")
                }
                add(WorkbenchKit.description("$label: $build"))
                if (origin == null || origin == "capture-proof") result.getAsJsonObject("buildProof")?.get("path")?.asString?.let { path ->
                    add(WorkbenchKit.description(WorkbenchKit.text("采集方构建凭据：$path", "Collector build proof: $path")))
                }
            }
            fun addSampleReferences(key: String, label: String) {
                val samples = result.getAsJsonArray(key) ?: return
                val refs = samples.take(2).mapNotNull { item ->
                    val sample = item as? JsonObject ?: return@mapNotNull null
                    val at = sample.get("sourceAt")?.asString ?: sample.get("at")?.asString ?: return@mapNotNull null
                    val line = sample.get("line")?.asInt ?: return@mapNotNull null
                    "$at · L$line"
                }
                if (refs.isNotEmpty()) {
                    add(WorkbenchKit.label(label, bold = true))
                    refs.forEach { add(WorkbenchKit.description(it)) }
                    if (samples.size() > refs.size) add(WorkbenchKit.description(
                        WorkbenchKit.text("其余采样见完整报告。", "See the full report for more samples.")))
                }
            }
            addSampleReferences("originalSamples", WorkbenchKit.text("原件采样", "Original log samples"))
            if (status == "accepted") addSampleReferences("samples", WorkbenchKit.text("附件采样", "Attachment samples"))
            val actions = buildList {
                if (needsOriginal) add(WorkbenchKit.smallGhost(WorkbenchKit.text("重新导入原日志", "Import original log again"),
                    "arrow-up", "quallens.fault-freeze-replace-original", replaceOriginal))
                if (!needsOriginal && status != "already-available") add(WorkbenchKit.smallGhost(WorkbenchKit.text("选择采样日志", "Choose sample log"),
                    "git-branch", "quallens.fault-freeze-sample", supplement))
                if (!needsOriginal && !result.has("buildId") && result.getAsJsonObject("before")?.get("comparison")?.asString in setOf("stable", "changed"))
                    add(WorkbenchKit.smallGhost(
                    WorkbenchKit.text("选择构建凭据", "Choose build proof"), "git-branch",
                    "quallens.fault-freeze-proof", freezeProof))
            }
            if (actions.isNotEmpty()) add(WorkbenchKit.horizontal(*actions.toTypedArray()))
        }
    }

    /** Freeze 自动附原日志等待链与整机资源；完整采样仍由深度分析页查看。 */
    private fun freezeSection(link: JsonObject): JComponent {
        val status = link.get("status")?.asString.orEmpty()
        val summary = link.get("summary")?.asString.orEmpty()
        val waitChain = link.getAsJsonArray("waitChain")?.mapNotNull { it as? JsonObject }.orEmpty()
        val cycles = link.getAsJsonArray("cycles")?.map { it.asJsonArray.map { item -> item.asString } }.orEmpty()
        val resources = link.getAsJsonArray("resources")?.mapNotNull { it as? JsonObject }.orEmpty()
        val missing = link.getAsJsonArray("missing")?.map { it.asString }.orEmpty()
        return WorkbenchKit.vertical().apply {
            add(WorkbenchKit.section(WorkbenchKit.text("原日志等待链", "Original wait chain"),
                if (status == "completed") WorkbenchKit.text("已完成", "Completed") else WorkbenchKit.text("不完整", "Incomplete")))
            add(WorkbenchKit.gap(4))
            add(WorkbenchKit.label(summary, 9.5f, false, WorkbenchStyles.muted))
            if (waitChain.isNotEmpty()) {
                add(WorkbenchKit.gap(4))
                add(WorkbenchKit.label(WorkbenchKit.text("等待依赖", "Wait chain"), 9f, true, WorkbenchStyles.tertiary))
                waitChain.take(6).forEach { edge ->
                    add(WorkbenchKit.label("${edge.get("from")?.asString} → ${edge.get("to")?.asString}" +
                        (edge.get("waitSeconds")?.asLong?.let { " · ${it}s" } ?: "") + " · L${edge.get("line")?.asInt}",
                        9f, false, WorkbenchStyles.muted))
                }
            }
            if (cycles.isNotEmpty()) {
                add(WorkbenchKit.gap(4))
                add(WorkbenchKit.label(WorkbenchKit.text("等待环", "Wait cycles") + " · " +
                    cycles.joinToString("；") { it.joinToString(" → ") }, 9f, false, WorkbenchStyles.warning))
            }
            if (resources.isNotEmpty()) {
                add(WorkbenchKit.gap(4))
                add(WorkbenchKit.label(WorkbenchKit.text("整机资源", "System resources") + " · " +
                    resources.take(4).joinToString("；") { "${it.get("kind")?.asString} ${it.get("value")?.asDouble}" +
                        "${it.get("unit")?.asString} ${it.get("state")?.asString}" }, 9f, false, WorkbenchStyles.tertiary))
            }
            add(WorkbenchKit.gap(4))
            add(WorkbenchKit.label(WorkbenchKit.text("采样", "Samples") + " · ${link.get("sampleCount")?.asInt ?: 0}" +
                " · " + WorkbenchKit.text("热点", "hotspots") + " ${link.get("hotspotCount")?.asInt ?: 0}", 9f, false, WorkbenchStyles.tertiary))
            if (missing.isNotEmpty()) {
                add(WorkbenchKit.gap(4))
                add(WorkbenchKit.label(WorkbenchKit.text("缺口", "Gaps") + " · " + missing.joinToString("；"), 9f, false, WorkbenchStyles.warning))
            }
            add(WorkbenchKit.gap(6))
            add(WorkbenchKit.smallGhost(WorkbenchKit.text("打开完整等待链", "Open full wait chain"), "layers",
                "quallens.fault-open-freeze") { openTool("deep.freeze") })
        }
    }

    /** 错误码只作资料定位：按错误码聚合模块与条目，并保留必须核对的证据。 */
    private fun errorCodeSection(chains: List<JsonObject>): JComponent {
        val container = WorkbenchKit.vertical().apply {
            add(WorkbenchKit.section(WorkbenchKit.text("错误码定位", "Error-code localization"),
                WorkbenchKit.text("资料匹配，不证明根因", "Reference match only")))
            add(WorkbenchKit.gap(3))
        }
        chains.forEachIndexed { index, chain ->
            val code = chain.get("code")?.asString.orEmpty()
            val modules = chain.getAsJsonArray("modules")?.mapNotNull { it as? JsonObject }.orEmpty()
            container.add(WorkbenchKit.collapsible("quallens.fault-code-$index",
                "$code · " + WorkbenchKit.text("${modules.size} 条资料", "${modules.size} references"),
                WorkbenchKit.vertical().apply {
                    modules.forEach { module ->
                        add(WorkbenchKit.label("${module.get("module")?.asString} · ${module.get("heading")?.asString}",
                            9.5f, true, WorkbenchStyles.text))
                        module.get("cause")?.asString?.takeIf { it.isNotBlank() }?.let {
                            add(WorkbenchKit.label(it, 9f, false, WorkbenchStyles.muted))
                        }
                        add(WorkbenchKit.label(WorkbenchKit.text("需核对", "Check") + " · " +
                            module.getAsJsonArray("requiredEvidence")?.map { it.asString }.orEmpty().joinToString("；"),
                            9f, false, WorkbenchStyles.tertiary))
                        add(WorkbenchKit.label(WorkbenchKit.text("排除", "Exclude") + " · " +
                            module.getAsJsonArray("exclusions")?.map { it.asString }.orEmpty().joinToString("；"),
                            9f, false, WorkbenchStyles.tertiary))
                        add(WorkbenchKit.label("${module.get("source")?.asString}:L${module.get("startLine")?.asInt}-L${module.get("endLine")?.asInt}",
                            8.5f, false, WorkbenchStyles.tertiary))
                        add(WorkbenchKit.gap(6))
                    }
                }))
        }
        return container
    }

    /** 缺口直接映射到已有入口；不新增采集通道，也不把资料引用当成现场证据。 */
    private fun gapActions(missing: List<String>): List<JButton> {
        val text = missing.joinToString(" ")
        val actions = mutableListOf<JButton>()
        if (Regex("SourceMap|源码位置|崩溃帧|符号", RegexOption.IGNORE_CASE).containsMatchIn(text))
            actions += WorkbenchKit.smallGhost(WorkbenchKit.text("还原崩溃位置", "Symbolize crash location"), "target",
                "quallens.fault-gap-symbolize", symbolize)
        if (Regex("faultlog|崩溃帧|日志", RegexOption.IGNORE_CASE).containsMatchIn(text))
            actions += WorkbenchKit.smallGhost(WorkbenchKit.text("采集设备日志", "Capture device logs"), "download",
                "quallens.fault-gap-logs", deviceLogs)
        if (Regex("faultlog|复测|故障日志", RegexOption.IGNORE_CASE).containsMatchIn(text))
            actions += WorkbenchKit.smallGhost(WorkbenchKit.text("采集故障证据", "Capture fault evidence"), "download",
                "quallens.fault-gap-collect") { openTool("crash.collect") }
        if (Regex("sessionId|时间线|应用内", RegexOption.IGNORE_CASE).containsMatchIn(text))
            actions += WorkbenchKit.smallGhost(WorkbenchKit.text("查看应用内现场", "Open in-app session"), "smartphone",
                "quallens.fault-gap-har", openHar)
        if (Regex("OutOfMemory|内存|rawheap|heapsnapshot", RegexOption.IGNORE_CASE).containsMatchIn(text))
            actions += WorkbenchKit.smallGhost(WorkbenchKit.text("分析内存持有链", "Inspect heap retaining paths"), "layers",
                "quallens.fault-gap-heap") { openTool("deep.heap") }
        if (Regex("FD|句柄|文件描述符", RegexOption.IGNORE_CASE).containsMatchIn(text))
            actions += WorkbenchKit.smallGhost(WorkbenchKit.text("分析句柄增长", "Analyze file descriptors"), "layers",
                "quallens.fault-gap-fd") { openTool("deep.fd") }
        if (Regex("SIGSEGV|SIGABRT|NativeCrash|cppcrash|符号", RegexOption.IGNORE_CASE).containsMatchIn(text))
            actions += WorkbenchKit.smallGhost(WorkbenchKit.text("Native 地址符号化", "Symbolize native address"), "target",
                "quallens.fault-gap-symbolize-native") { openTool("heavy.symbolize") }
        if (Regex("模型", RegexOption.IGNORE_CASE).containsMatchIn(text))
            actions += WorkbenchKit.smallGhost(WorkbenchKit.text("配置模型", "Configure model"), "spark",
                "quallens.fault-gap-model", modelSettings)
        return actions.take(4)
    }

    private fun topEvidenceLabel(data: JsonObject?, confidence: Int): String {
        val completeness = data?.getAsJsonObject("top1")?.getAsJsonObject("evidenceCompleteness")
        val required = completeness?.get("required")?.asInt ?: 0
        val matched = completeness?.get("matched")?.asInt ?: 0
        return if (required > 0) WorkbenchKit.text("证据 $matched/$required", "Evidence $matched/$required")
        else if (confidence > 0) "$confidence%" else WorkbenchKit.text("无", "None")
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
