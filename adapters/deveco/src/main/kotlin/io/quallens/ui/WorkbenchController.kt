package io.quallens.ui

import com.google.gson.JsonObject
import com.google.gson.JsonArray
import com.intellij.ide.ui.LafManagerListener
import com.intellij.ide.ui.UISettingsListener
import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ModalityState
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.OpenFileDescriptor
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.ProgressManager
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.openapi.util.text.StringUtil
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.openapi.vcs.changes.ChangeListManager
import com.intellij.openapi.ide.CopyPasteManager
import io.quallens.bridge.Protocol
import io.quallens.quickfix.QuickFixUi
import io.quallens.service.*
import java.awt.datatransfer.StringSelection
import java.nio.file.Path
import java.nio.file.Files
import java.security.MessageDigest
import java.util.IdentityHashMap
import java.util.LinkedHashMap
import java.util.concurrent.Future
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import javax.swing.*

private data class FileReference(val file: VirtualFile, val identity: InputIdentity)
private data class FaultImport(val copy: Path, val copyHash: String, val origin: Path, val originHash: String)

/** 编排现有服务动作；所有写入与导航资格仍由当前输入/报告守卫决定。 */
class WorkbenchController(private val project: Project) : Disposable {
    /** 宿主动作与工具窗生命周期不同步；动作侧据此判断是否需要重新创建内容。 */
    val isDisposed: Boolean get() = disposed
    val projectPath: String get() = project.basePath.orEmpty()
    private val service = QualLensProjectService.get(project)
    val state = WorkbenchUiState()
    val panel: WorkbenchPanel = WorkbenchPanel(this)
    private val exporter = ReportExportController(panel, service)
    private var reference: FileReference? = null
    private var evidenceReference: Pair<String, String>? = null
    private val retries = IdentityHashMap<QualityTask, () -> QualityTask?>()
    private var subscription: AutoCloseable? = null
    private var fileSearch: Future<*>? = null
    private var fileSearchGeneration = 0L
    private var fileLoad: Future<*>? = null
    private var fileLoadGeneration = 0L
    private var projected: JsonObject? = null
    private var preparedReport: ReportView? = null
    private var pendingEvidenceFor: JsonObject? = null
    private var projection: Future<*>? = null
    private var generation = 0L
    private var disposed = false
    private val previews: DocumentPreviewController = DocumentPreviewController(project, service) { panel.docs }
    private val designHtmlPreview = HtmlPreviewController(project) { panel.showError(it) }
    private val runtimePages: RuntimePagesController = RuntimePagesController(service, panel,
        { label, payload -> launch { service.runRuntime(label, payload) } }, ::runRuntimeInline)
    private val crashSources = CrashSourceController(project, service, panel,
        { task, run -> !disposed && state.selectedTask === task && state.report === run }, ::showError) { input ->
        launch { service.runTask("Crash 源码关联", "crash", input) }
    }
    private val ruleSources = RuleSourceController(service, panel, ::showError)
    private var kitContextTask: QualityTask? = null
    private var diagnosticsDialog: DiagnosticsDialog? = null
    private var cliNoticeDismissed = false
    private var returnToDesignBrief = false
    private var checkScope = "project"
    /** 会话内保留用户上次选择的范围；仅首次进入或修改默认值时回到偏好。 */
    private var checkScopeExplicit = false
    private var faultPath: String? = null
    private var faultKind = ""
    private var faultSize = 0L
    /** 长会话中按任务保留的导入事实必须有界；32 份足以覆盖最近复核范围。 */
    private fun <V> taskCache(): MutableMap<QualityTask, V> = object : LinkedHashMap<QualityTask, V>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<QualityTask, V>): Boolean = size > 32
    }
    private val faultImports: MutableMap<QualityTask, FaultImport> = taskCache()
    private val faultWarnings: MutableMap<QualityTask, String> = taskCache()
    private val checkedFaults: MutableSet<QualityTask> = java.util.Collections.newSetFromMap(taskCache())
    private var faultGeneration = 0L
    private data class FaultComparison(val identity: CrashComparisonIdentity, val task: QualityTask)
    private val faultComparisons: MutableMap<QualityTask, FaultComparison> = taskCache()
    private var bundleNameCache: String? = null
    private var bundleNameLoading = false
    private var changedAt = 0L
    private var changedCache: List<String> = emptyList()
    fun initialize() {
        subscription = service.subscribe(::refresh)
        project.messageBus.connect(this).subscribe(LafManagerListener.TOPIC, LafManagerListener {
            if (!disposed) { panel.themeChanged(); runtimePages.themeChanged() }
        })
        project.messageBus.connect(this).subscribe(UISettingsListener.TOPIC, UISettingsListener {
            ApplicationManager.getApplication().invokeLater {
                if (!disposed) {
                    panel.themeChanged(); runtimePages.themeChanged()
                    panel.revalidate(); panel.repaint()
                }
            }
        })
        // 保留续聊上下文；报告仍由首页或历史入口显式打开。
        if (state.conversationTask == null) service.latestConversation()?.let(state::selectConversation)
        refresh()
    }
    private fun showError(message: String) {
        if (panel.page == "docs") panel.docs.showMessage(message)
        else if (panel.page == "settings") panel.preferences.status(message)
        else panel.showError(message)
    }
    private fun safe(action: () -> Unit) {
        runCatching(action).onFailure {
            // 用户主动取消不是失败；避免把取消显示成“操作失败”。
            if (it is java.util.concurrent.CancellationException || it is InterruptedException) return@onFailure
            showError(WorkbenchText.localize(it.message ?: "操作失败"))
        }
    }
    fun newTask() {
        if (!leaveSettings()) return
        state.select(null); state.selectConversation(null); reference = null; evidenceReference = null
        inlineFeedback = false
        panel.composer.resetReasoning()
        fileLoadGeneration++; fileLoad?.cancel(true)
        panel.composer.clearDraft()
        panel.showError("")
        panel.showPage("home"); refresh()
    }
    fun homeTask(command: String) {
        when (command) {
            "check" -> openCheckForm()
            "check-current" -> safe {
                val file = FileEditorManager.getInstance(project).selectedFiles.firstOrNull()
                    ?: error(WorkbenchText.text("请先在编辑器打开要检查的 .ets 或 .ts 文件。",
                        "Open the .ets or .ts file you want to check in the editor first."))
                startCheck("file", file)
            }
            "preflight" -> runPreflight()
            "fault" -> openFaultForm()
            "import-issue" -> safe { chooseFaultFile(showForm = true) }
            "appgallery" -> openAppGalleryForm()
            "design-preview" -> runDesignPreview()
            "design" -> activateDesignConversation()
            "docs" -> showDocuments()
            "runtime" -> { panel.showPage("runtime"); refresh(); refreshRuntimeDevices() }
            "deep", "governance" -> {
                settingsTool("runtime-tools")
                panel.runtimeTools.category(if (command == "deep") 0 else 1)
            }
            else -> panel.composer.choose(command)
        }
    }
    fun openCheckForm() {
        if (!leaveSettings()) return
        if (!checkScopeExplicit) checkScope = service.uiState().defaultScope
        panel.showPage("check-form")
        refresh()
    }
    /** 发布前体检：单入口由 Core 顺序执行代码、设计、上架与故障证据汇总。 */
    fun runPreflight() = safe {
        if (!leaveSettings()) return@safe
        launch(null) { service.runTask(WorkbenchText.text("发布前体检", "Release preflight"), "preflight", JsonObject()) }
    }
    fun openFaultForm() {
        if (!leaveSettings()) return
        panel.showPage("fault-form")
        refresh()
    }
    fun openAppGalleryForm() {
        if (!leaveSettings()) return
        panel.showPage("appgallery-form"); refresh()
    }
    fun startAppGallery(input: JsonObject) = safe {
        launch("appgallery", appGalleryReviewAction(input) { request ->
            service.runTask(WorkbenchText.text("上架审核", "AppGallery review"), "appgallery", request)
        })
    }
    fun runDesignPreview() = startDesignPreview(JsonObject())

    fun reviewDesignContract(artifact: JsonObject) =
        startDesignPreview(JsonObject().apply { add("contractArtifact", artifact.deepCopy()) })

    fun repeatDesignPreview(run: JsonObject) = safe {
        val data = run.getAsJsonObject("data")
        require(data?.get("comparisonEligible")?.asBoolean == true) { "请选择可用于对照的完整设计审阅" }
        val options = data.getAsJsonObject("reviewOptions") ?: error("旧报告未保存审阅范围，请先运行一次设计审阅")
        val input = JsonObject().apply {
            for (key in listOf("product", "devices", "pages", "evidence", "contract", "contractArtifact", "includeTests")) {
                options.get(key)?.let { add(key, it.deepCopy()) }
            }
            addProperty("previous", run.get("runId").asString)
        }
        startDesignPreview(input)
    }

    private fun startDesignPreview(input: JsonObject) = safe {
        if (!leaveSettings()) return@safe
        input.get("pages")?.let { pages ->
            require(pages.isJsonArray && pages.asJsonArray.all { it.isJsonPrimitive && it.asJsonPrimitive.isString }) {
                "设计审阅的 pages 必须是字符串数组"
            }
            val selected = TaskCommand.designReviewPages(pages.asJsonArray.map { it.asString })
            input.add("pages", JsonArray().apply { selected.forEach(::add) })
        }
        launch("design-review") { service.runTask(WorkbenchText.text("设计审阅", "Design review"), "design-review", input) }
    }
    fun activateDesignConversation() {
        if (!leaveSettings()) return
        panel.composer.choose("/design")
        panel.composer.clearDraftText()
        panel.designBrief.startNew(panel.composer.designOptions())
        panel.showPage("design-brief")
        panel.composer.setDesignBriefVisible(true)
        refresh()
        panel.designBrief.focusFirst()
    }
    fun openAssetsFormFromAppGallery() = safe {
        val task = state.selectedTask ?: error("请选择当前上架审核结果")
        require(task.type == "appgallery") { "发布素材需要从上架审核结果进入" }
        val root = Path.of(project.basePath ?: error("工程路径不可用"))
        val screenshots = task.appGalleryInput?.getAsJsonArray("screenshots")?.flatMap { element ->
            val relative = element.asString
            val target = root.resolve(relative).normalize()
            if (!target.startsWith(root) || Files.isSymbolicLink(target)) emptyList()
            else if (Files.isDirectory(target)) Files.list(target).use { entries ->
                entries.filter { file -> !Files.isSymbolicLink(file) && file.fileName.toString().lowercase().matches(Regex(".+\\.(png|jpe?g)")) }
                    .limit(20).map { root.relativize(it).toString().replace('\\', '/') }.toList()
            } else listOf(relative)
        }.orEmpty().distinct().take(20)
        panel.assetsForm.prefill(screenshots)
        panel.showPage("assets-form"); refresh()
    }
    /** 一键抓图走固定 device.capture 工具；完成后把工程内相对路径回填到素材表单。 */
    fun captureAssets(device: String?, done: (Result<List<String>>) -> Unit): Unit =
        captureScreenshots(device, panel.assetsForm.annotationLabels(), done)

    /** 素材与上架审核共用同一抓图路径，labels 只来自各自表单。 */
    fun captureScreenshots(device: String?, labels: List<String>, done: (Result<List<String>>) -> Unit): Unit = safe {
        val request = service.bridge.request("runtime", JsonObject().apply {
            addProperty("operation", "toolchain.execute"); addProperty("toolId", "device.capture")
            add("arguments", JsonObject().apply {
                if (!device.isNullOrBlank()) addProperty("device", device)
                if (labels.isNotEmpty()) add("labels", JsonArray().apply { labels.forEach { add(it) } })
            })
        })
        request.result.orTimeout(300, TimeUnit.SECONDS).whenComplete { result, failure ->
            ApplicationManager.getApplication().invokeLater {
                if (disposed) return@invokeLater
                val tool = result?.getAsJsonObject("toolResult")
                if (failure != null || tool == null) {
                    done(Result.failure(IllegalStateException(failure?.cause?.message ?: failure?.message ?: "设备抓图失败"))); return@invokeLater
                }
                if (tool.get("status")?.asString == "requiresApproval") {
                    done(Result.failure(IllegalStateException(
                        WorkbenchText.text("设备抓图需要批准；请在 QualLens 审批提示中确认后重试。",
                            "Screenshot capture needs approval; confirm the QualLens prompt and retry."))))
                    return@invokeLater
                }
                if (tool.get("status")?.asString == "failed") {
                    val message = tool.getAsJsonObject("data")?.get("missing")?.asJsonArray?.firstOrNull()?.asString
                        ?: tool.getAsJsonObject("error")?.get("message")?.asString ?: "设备抓图失败"
                    done(Result.failure(IllegalStateException(message))); return@invokeLater
                }
                val missing = tool.getAsJsonArray("missing")?.mapNotNull { it.asString }.orEmpty()
                if (missing.any { it.contains("应用启动后崩溃") || it.contains("应用启动未完成") || it.contains("空白屏") }) {
                    done(Result.failure(IllegalStateException(
                        WorkbenchText.text("抓图未通过启动检查：请先在设备上处理隐私/权限弹窗，或修复启动问题后重试。",
                            "Capture failed the launch check: handle the privacy/permission dialog or fix startup, then retry."))))
                    return@invokeLater
                }
                val files = tool.getAsJsonObject("data")?.getAsJsonArray("files")?.mapNotNull { item ->
                    item.asJsonObject.get("file")?.asString
                }.orEmpty()
                done(Result.success(files))
            }
        }
    }
    fun startAssets(input: JsonObject) = safe {
        val existing = input.getAsJsonArray("shots")?.size() ?: 0
        if (existing > 0) {
            launch("assets") { service.runTask(WorkbenchText.text("发布素材", "Release assets"), "assets", input) }
            return@safe
        }
        val device = input.get("captureDevice")?.asString
        panel.assetsForm.status(WorkbenchText.text("正在启动应用并抓取截图…", "Launching the app and capturing screenshots…"))
        captureAssets(device) { result ->
            result.onSuccess { files ->
                if (files.isEmpty()) {
                    panel.assetsForm.status(WorkbenchText.text(
                        "没有抓到截图：请确认模拟器已启动或真机已连接，并在“每页标注”填写页面入口。",
                        "No screenshots: start an emulator or connect a device, and fill page entry labels."))
                    return@onSuccess
                }
                val dark = input.getAsJsonArray("darkShots")?.size() ?: 0
                if (dark > 0 && dark != files.size) {
                    panel.assetsForm.status(WorkbenchText.text(
                        "深色截图 $dark 张与本次抓取的 ${files.size} 张不一致；请调整深色截图或标注后重试。",
                        "Dark screenshots ($dark) do not match the ${files.size} captured pages; adjust them and retry."))
                    return@onSuccess
                }
                val next = input.deepCopy()
                next.add("shots", JsonArray().apply { files.forEach { add(it) } })
                panel.assetsForm.status(if (files.size < 3) WorkbenchText.text(
                    "只抓到 ${files.size} 张；每设备需要 3–10 页，可在“每页标注”补充页面入口。正在生成并报告缺口…",
                    "Only ${files.size} screenshots; 3–10 pages are needed. Add page labels and retry. Generating with the gap reported…")
                else WorkbenchText.text(
                    "已抓取 ${files.size} 张，正在生成海报…",
                    "Captured ${files.size} screenshots; generating posters…"))
                launch("assets") { service.runTask(WorkbenchText.text("发布素材", "Release assets"), "assets", next) }
            }.onFailure {
                panel.assetsForm.status((it.message ?: WorkbenchText.text("设备抓图失败", "Capture failed")).take(200))
            }
        }
    }
    fun selectTask(task: QualityTask) {
        if (!leaveSettings()) return
        runtimePages.cancelRead()
        state.select(task); panel.showPage(destination(task)); refresh()
    }
    /** 页面、重试与终态处理共用同一类型映射，避免三处漂移。 */
    private fun taskKind(task: QualityTask?): String? = when (task?.type) {
        "scan" -> "check"
        "crash" -> "fault"
        "appgallery" -> "appgallery"
        "design-review" -> "design-review"
        "assets" -> "assets"
        "docs" -> "docs"
        else -> null
    }
    private fun destination(task: QualityTask): String {
        val running = task.status in setOf("queued", "running")
        return when (taskKind(task)) {
            "check" -> if (running) "check-running" else "check-result"
            "fault" -> if (running) "fault-running" else "fault-result"
            "appgallery" -> if (running) "appgallery-running" else "appgallery-result"
            "design-review" -> if (running) "design-review-running" else "design-review-result"
            "assets" -> if (running) "assets-running" else "assets-result"
            "docs" -> if (running) "docs-running" else "docs"
            else -> "result"
        }
    }
    fun showCurrentTask() { service.tasks.lastOrNull { !it.automatic && !it.archived && it.status in setOf("queued", "running") }?.let(::selectTask) }
    /** 证据引用、源码定位与预览共用同一资格判定，避免按钮状态与实际校验不一致。 */
    fun reportEligible(run: JsonObject): Boolean = !disposed && service.findingEligible(run)
    fun showHistory() {
        if (!leaveSettings()) return
        panel.showPage("history")
        panel.historyTasks(service.tasks.asReversed())
        panel.historyWarning(service.archiveWarning)
        refreshHistory()
    }
    fun refreshHistory() {
        service.refreshArchives()
        refreshTrend()
    }
    private var scanComparisonGeneration = 0L
    fun compareScan(mode: String) {
        val marker = ++scanComparisonGeneration
        val run = state.report ?: return
        if (mode == "all") return
        val selected = state.selectedTask
        val unavailable = WorkbenchText.text("无法读取对比结果；请确认 Core 已连接并检查本机归档或基线。",
            "Could not load comparison. Check the Core connection and local archive or baseline.")
        runCatching {
            service.bridge.request("runtime", JsonObject().apply {
                addProperty("operation", "quality.compare")
                addProperty("mode", mode)
                add("run", run)
            })
        }.onFailure {
            panel.checkResult.comparison(mode, null, unavailable)
        }.onSuccess { request ->
            request.result.orTimeout(30, TimeUnit.SECONDS).whenComplete { response, failure ->
                ApplicationManager.getApplication().invokeLater {
                    if (!disposed && scanComparisonGeneration == marker && state.selectedTask === selected && state.report === run)
                        panel.checkResult.comparison(mode, response, if (failure == null) "" else unavailable)
                }
            }
        }
    }
    private var trendRequest: io.quallens.bridge.BridgeRequest? = null
    private var trendLoading = false
    /** 历史页只读聚合已归档报告；不复用任务队列，也不写入新报告。 */
    private fun refreshTrend() {
        if (trendLoading) return
        trendLoading = true
        panel.historyTrend(null, true)
        // Core 未启动时只更新卡片文案，不打断历史浏览，也不弹出全局错误。
        runCatching {
            trendRequest?.let { service.bridge.cancel(it.id) }
            service.bridge.request("runtime", JsonObject().apply {
                addProperty("operation", "quality.trend")
                addProperty("limit", 20)
            })
        }.onFailure {
            trendLoading = false
            panel.historyTrendUnavailable(it.message ?: WorkbenchText.localize("Bridge 未连接"))
        }.onSuccess { request ->
            trendRequest = request
            request.result.orTimeout(30, TimeUnit.SECONDS).whenComplete { response, failure ->
                ApplicationManager.getApplication().invokeLater {
                    if (disposed) return@invokeLater
                    trendLoading = false
                    val data = if (failure == null) response.getAsJsonObject("toolResult")?.getAsJsonObject("data") else null
                    if (data == null) panel.historyTrendUnavailable(failure?.message ?: "Bridge 未返回趋势数据")
                    else panel.historyTrend(data)
                }
            }
        }
    }
    /** 唯一设置页：常规、模型、记忆与规则在同一个页签容器内展示。 */
    fun showSettings() {
        if (panel.page == "settings") {
            return
        }
        if (!leaveSettings()) return
        panel.preferences.load(QualLensPreferences.get(project).state)
        panel.showPage("settings")
        panel.preferences.scrollToTop()
        panel.preferences.busy(WorkbenchText.text("正在读取设置…", "Loading settings…"))
        val request = runCatching { service.refreshPreferences() }.getOrElse { failure ->
            panel.preferences.idle()
            panel.preferences.status(WorkbenchText.localize(failure.message ?: "读取设置失败"))
            return
        }
        request.whenComplete { options, failure ->
            ApplicationManager.getApplication().invokeLater {
                if (disposed) return@invokeLater
                panel.preferences.idle()
                if (failure == null && panel.page == "settings" && !panel.preferences.dirty()) {
                    panel.preferences.load(options)
                    panel.preferences.updateGeneral(options, sdkLabel(), service.projectContext != null,
                        service.uiState(), project.name)
                }
            }
        }
    }
    /** 对话前置校验失败时就近打开模型页；草稿由输入区持有，不创建失败任务。 */
    fun showModelSettings() = safe {
        val fromDesignBrief = panel.page == "design-brief"
        showSettings()
        if (panel.page == "settings") {
            if (fromDesignBrief) returnToDesignBrief = true
            panel.preferences.showSection("models")
        }
    }
    /** 仅从设计草稿进入模型设置时恢复原卡片；仍遵守设置页的未保存确认。 */
    internal fun resumeDesignBriefFromSettings(): Boolean {
        if (panel.page != "settings" || !returnToDesignBrief) return false
        if (leaveSettings()) {
            if (QualLensPreferences.get(project).state.activeModel() != null) panel.composer.showError(null)
            panel.showPage("design-brief")
            refresh()
            panel.designBrief.focusFirst()
        }
        return true
    }
    /** 兼容旧入口：不再存在独立的“完整设置”页面。 */
    fun openFullSettings() = showSettings()
    /** 首页恢复入口：打开运行环境诊断，不再进入设置页签。 */
    fun openDiagnostics() = safe {
        if (diagnosticsDialog != null) return@safe
        val dialog = DiagnosticsDialog(
            panel,
            QualLensPreferences.get(project).state,
            WorkbenchText.localize(service.tools),
            ::saveSettings,
            { path -> discoverTools(path) },
            ::settingsTool)
        diagnosticsDialog = dialog
        try {
            dialog.show()
        } finally {
            diagnosticsDialog = null
        }
    }
    /** One click from the home notice; installation still requires the normal approval dialog. */
    fun installCliLatest() = safe { settingsTool("environment-install") }
    fun dismissCliNotice() {
        cliNoticeDismissed = true
        refresh()
    }
    /** Re-run the environment probe without changing the configured CLI path. */
    fun recheckCli() = safe {
        cliNoticeDismissed = false
        service.refreshEnvironmentStatus()
        refresh()
    }
    /** Clear the manual CLI path only after explicit confirmation, then install/activate the managed stable build. */
    fun switchToManagedCli() = safe {
        val choice = JOptionPane.showConfirmDialog(panel,
            WorkbenchText.text("将清除手动指定的 DevEco CLI 路径，并改用受管稳定版。继续？",
                "Clear the manual DevEco CLI path and switch to the managed stable version?"),
            WorkbenchText.text("改用受管稳定版", "Use managed stable version"),
            JOptionPane.OK_CANCEL_OPTION, JOptionPane.WARNING_MESSAGE)
        if (choice != JOptionPane.OK_OPTION) return@safe
        val options = QualLensPreferences.get(project).state
        options.cliPath = ""
        saveSettings(options).whenComplete { _, failure ->
            ApplicationManager.getApplication().invokeLater {
                if (disposed) return@invokeLater
                if (failure != null) showError(WorkbenchText.text("CLI 路径保存失败：", "Failed to save CLI path: ") +
                    (failure.message ?: failure.javaClass.simpleName))
                else { cliNoticeDismissed = false; settingsTool("environment-install") }
            }
        }
    }
    /** 设置页中的即时开关：自动检查写回共享配置，其它 UI 偏好写回工程 ui.json。 */
    fun updateSetting(key: String, value: Boolean) = safe {
        when (key) {
            "automatic" -> {
                val options = QualLensPreferences.get(project).state
                options.automatic = value
                service.updatePreferences(options).whenComplete { _, failure ->
                    if (failure != null) panel.showError("自动检查设置保存失败：${failure.message ?: failure.javaClass.simpleName}")
                    else refresh()
                }
            }
            "notifyOnDone", "aiAssist" -> {
                val ui = service.uiState()
                if (key == "notifyOnDone") ui.notifyOnDone = value else ui.aiAssist = value
                service.updateUi(ui)
                refresh()
            }
        }
    }
    fun setDefaultScope(scope: String) = safe {
        val ui = service.uiState()
        ui.defaultScope = scope
        service.updateUi(ui)
        checkScope = scope
        checkScopeExplicit = false
        refresh()
    }
    fun setReportRetention(days: Int) = safe {
        val ui = service.uiState()
        ui.reportRetentionDays = days
        service.updateUi(ui)
        refresh()
    }
    fun clearLocalRecords() = safe {
        val removed = service.clearLocalReports()
        if (state.selectedTask?.archived == true) state.select(null)
        notifyInfo(WorkbenchText.text("已清理 $removed 份本机报告", "Removed $removed local reports"))
        refresh()
    }
    fun resetUiSettings() = safe {
        service.resetUi()
        val options = QualLensPreferences.get(project).state
        options.automatic = true
        service.updatePreferences(options)
        notifyInfo(WorkbenchText.text("已恢复默认设置", "Default settings restored"))
        refresh()
    }
    fun updateBuildMode(value: String) = updateBuildSetting { buildMode = value }
    fun updateDebugKitRequest(value: String) = updateBuildSetting { debugKitRequest = value }
    private fun updateBuildSetting(update: QualLensPreferences.Options.() -> Unit) = safe {
        val options = QualLensPreferences.get(project).state
        options.update()
        service.updatePreferences(options).whenComplete { _, failure ->
            ApplicationManager.getApplication().invokeLater {
                if (disposed) return@invokeLater
                if (failure != null) showError(WorkbenchText.text("构建设置保存失败：", "Failed to save build setting: ") +
                    (failure.message ?: failure.javaClass.simpleName))
                refresh()
            }
        }
    }
    private fun notifyInfo(message: String) {
        com.intellij.notification.NotificationGroupManager.getInstance().getNotificationGroup("QualLens")
            .createNotification("QualLens", message, com.intellij.notification.NotificationType.INFORMATION).notify(project)
    }
    fun saveSettings(options: QualLensPreferences.Options): CompletableFuture<QualLensPreferences.Options> = service.updatePreferences(options)
    fun probeModel(provider: com.google.gson.JsonObject): CompletableFuture<com.google.gson.JsonObject> = service.probeModel(provider)
    fun modelSettings(payload: JsonObject, secret: CharArray?): CompletableFuture<JsonObject> = service.modelSettings(payload, secret)
    fun skills(): CompletableFuture<com.google.gson.JsonObject> = service.skills()
    fun applySkills(payload: com.google.gson.JsonObject): CompletableFuture<com.google.gson.JsonObject> = service.applySkills(payload)
    fun undoMemory(): CompletableFuture<com.google.gson.JsonObject> = service.undoLastAutoMemory()
    internal fun viewDefaultRules() = runtimePages.loadRulesDefault()
    private fun leaveSettings(): Boolean {
        if (panel.page != "settings" || !panel.preferences.dirty()) return true
        val choice = JOptionPane.showOptionDialog(panel, WorkbenchText.text("当前工程设置尚未保存", "Project settings have unsaved changes"),
            WorkbenchText.text("QualLens 设置", "QualLens Settings"), JOptionPane.DEFAULT_OPTION, JOptionPane.PLAIN_MESSAGE, null,
            arrayOf(WorkbenchText.text("保存", "Save"), WorkbenchText.text("放弃", "Discard"), WorkbenchText.text("继续编辑", "Keep editing")),
            WorkbenchText.text("继续编辑", "Keep editing"))
        return when (choice) {
            0 -> { panel.preferences.saveDraft(); false }
            1 -> { panel.preferences.load(QualLensPreferences.get(project).state); true }
            else -> false
        }
    }
    /** 所有导航（含标题栏捷径）统一取消页面读取，工程任务仍由服务持有。 */
    fun pageChanging(page: String) {
        runtimePages.cancelRead()
        if (page == "docs") previews.cancel()
        if (page == "settings") returnToDesignBrief = false
    }
    fun showDocuments() {
        if (!leaveSettings()) return
        val locale = WorkbenchText.contentLocale
        fun taskLocale(task: QualityTask): String? = task.result?.getAsJsonObject("data")?.get("locale")?.asString
        val docsTasks = service.tasks.filter { it.type == "docs" && it.result != null }
        val latest = docsTasks.lastOrNull()
        val matching = docsTasks.lastOrNull { taskLocale(it) == locale }
        val selectedMatches = state.selectedTask?.type == "docs" && taskLocale(state.selectedTask!!) == locale
        if (matching != null && !selectedMatches) {
            state.select(matching); projected = null
        }
        panel.showPage("docs")
        refresh()
        // 静态文档语言必须跟随 IDE；仅存在旧语言归档时按当前语言重建，避免中文 IDE 展示英文文档。
        if (latest != null && matching == null) safe { launch("docs") { service.generateDocs() } }
    }
    fun startDocs() = safe { launch("docs") { service.generateDocs() } }
    fun previewComponentFromReport(run: JsonObject, id: String) = previews.component(run, id)
    fun verifyDocumentExample(run: JsonObject, id: String) = safe { previews.compile(run, id) }

    fun navigateDocSource(run: JsonObject, symbol: JsonObject) = safe {
        require(reportEligible(run)) { WorkbenchText.text("文档已过期，请重新生成。", "This document is stale. Generate it again.") }
        val source = QualityInputFiles.guarded(Path.of(projectPath), symbol.get("file").asString)
        val file = LocalFileSystem.getInstance().findFileByNioFile(source) ?: error("源文件不可用")
        OpenFileDescriptor(project, file, symbol.get("start").asInt).navigate(true)
    }

    fun selectBuildArtifact(task: QualityTask) = safe {
        if (task !== state.selectedTask || task.status in setOf("queued", "running", "cancelled")) return@safe
        val receipt = task.runtimeResult?.getAsJsonObject("data")?.getAsJsonObject("artifactReceipt") ?: return@safe
        val items = receipt.getAsJsonArray("artifacts")?.mapNotNull { it as? JsonObject }.orEmpty()
        if (items.isEmpty()) return@safe
        data class Choice(val file: JsonObject, val label: String) { override fun toString(): String = label }
        val options = items.map { row ->
            val current = QualityPresentation.value(row, "state") == "current"
            val stateLabel = if (current) WorkbenchText.text("本次构建", "Current build") else WorkbenchText.text("历史或未绑定", "Historical or unbound")
            Choice(row, "$stateLabel · ${QualityPresentation.value(row, "module")} / ${QualityPresentation.value(row, "target")} · ${QualityPresentation.value(row, "path")}")
        }.toTypedArray()
        val choice = javax.swing.JOptionPane.showInputDialog(panel,
            WorkbenchText.text("按模块、目标和归档路径选择。分析时将重新核对哈希。", "Choose a module, target and archive. The hash will be checked again."),
            WorkbenchText.text("选择工件分析", "Choose an artifact"), javax.swing.JOptionPane.PLAIN_MESSAGE, null, options, null)
            as? Choice ?: return@safe
        launch {
            service.runTask(WorkbenchText.text("构建工件分析", "Build artifact analysis"), "governance", JsonObject().apply {
                addProperty("operation", "size")
                addProperty("product", receipt.get("product").asString)
                addProperty("archive", choice.file.get("path").asString)
                addProperty("archiveHash", choice.file.get("hash").asString)
                add("artifactReceipt", receipt.deepCopy())
            })
        }
    }
    fun copyText(text: String) {
        if (text.isNotBlank()) CopyPasteManager.getInstance().setContents(StringSelection(text))
    }
    fun discoverTools(path: String = QualLensPreferences.get(project).state.nodePath) {
        service.discoverTools(path)
        service.refreshEnvironmentStatus()
    }
    fun settingsTool(action: String) = safe {
        when (action) {
            "environment-check" -> runRuntimeInline("诊断依赖详情", JsonObject().apply {
                addProperty("operation", "toolchain.execute"); addProperty("toolId", "toolchain.environment")
            })
            "environment-install", "environment-offline" -> configureEnvironment(action == "environment-offline")
            "environment-cancel" -> service.cancelEnvironment()
            "knowledge" -> runtimePages.openKnowledge()
            "runtime-tools" -> if (leaveSettings()) runtimePages.open(action)
            "evolution" -> if (leaveSettings()) {
                panel.evolution.sources(service.tasks.filter { it.type == "agent" && it.status == "completed" }.mapNotNull { it.result }.asReversed())
                runtimePages.open(action)
            }
            "memory-review", "rules-review" -> if (leaveSettings()) runtimePages.query(JsonObject().apply {
                addProperty("operation", "memory.preview"); addProperty("kind", action.substringBefore("-"))
                addProperty("revision", QualLensPreferences.get(project).state.revision)
            })
            "context", "integration", "build" -> dispatch(action)
            "appgallery-config" -> {
                val file = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(Path.of(projectPath, "quallens.config.json5"))
                    ?: error("请在工程根创建 quallens.config.json5 的 appgallery 配置；本轮材料也可直接在上架审核表单选择")
                FileEditorManager.getInstance(project).openFile(file, true)
            }
            "product" -> chooseProduct()
            "sync" -> launch { service.syncProject() }
            "recover", "remove" -> launch { service.previewIntegration(action) }
            "kit" -> {
                if (service.projectContext == null) {
                    kitContextTask = service.inspectContext()
                    kitContextTask?.let(::selectTask)
                } else chooseKitModules()
            }
            "kit-remove" -> launch { service.previewIntegration(kitModules = emptyList()) }
            "bundle" -> exportBundle()
            "reconnect" -> { service.connectCore(); refresh() }
        }
    }
    private fun configureEnvironment(offline: Boolean) {
        val folder = if (offline) com.intellij.openapi.fileChooser.FileChooser.chooseFile(
            com.intellij.openapi.fileChooser.FileChooserDescriptor(false, true, false, false, false, false)
                .withTitle("选择完整离线依赖目录（原始tgz及Node归档）"), project, null)?.toNioPath() ?: return else null
        service.prepareEnvironment(folder).whenComplete { ready, failure ->
            ApplicationManager.getApplication().invokeLater {
                if (disposed) return@invokeLater
                if (failure != null) showError(failure.cause?.message ?: failure.message ?: "环境准备失败")
                else if (ready != true) launch { service.runRuntime("安装诊断环境", JsonObject().apply {
                    addProperty("operation", "toolchain.execute"); addProperty("toolId", "toolchain.install")
                    add("arguments", JsonObject().apply { folder?.let { addProperty("offlineDirectory", it.toString()) } })
                }) }
                else service.discoverTools()
                refresh()
            }
        }
    }
    /** 诊断弹窗发起的工具动作留在当前对话框：不切换页面，审批以当前对话框确认。 */
    private var inlineTask: QualityTask? = null
    private var inlineApproval: String? = null
    private var inlineShowResult = false
    private var inlineFeedback = false
    fun runRuntimeInline(label: String, payload: JsonObject): Boolean = try {
        inlineFeedback = true
        inlineShowResult = payload.get("operation")?.asString == "toolchain.execute"
        inlineTask = service.runRuntime(label, payload, ::showInlineApproval)
        true
    } catch (failure: Exception) {
        inlineShowResult = false
        showInlineError(failure.message ?: "操作失败")
        false
    }
    private fun showInlineError(message: String) {
        if (diagnosticsDialog != null) diagnosticsDialog?.showStatus(message)
        else if (panel.page == "settings") panel.preferences.status(message)
        else panel.composer.showError(message)
    }
    private fun showInlineApproval(task: QualityTask, approval: JsonObject) {
        ApplicationManager.getApplication().invokeLater {
            if (disposed || task.status != "running" || inlineTask != null && inlineTask !== task) return@invokeLater
            inlineTask = task
            val id = approval.get("id")?.asString ?: return@invokeLater
            val key = "${task.requestId ?: ""}:$id"
            if (inlineApproval == key) return@invokeLater
            inlineApproval = key
            val content = com.intellij.ui.components.JBTextArea(approvalText(approval), 16, 64).apply {
                isEditable = false; lineWrap = true; wrapStyleWord = true
                getAccessibleContext().setAccessibleName(WorkbenchText.text("操作确认", "Action approval"))
            }
            val choice = JOptionPane.showConfirmDialog(panel, com.intellij.ui.components.JBScrollPane(content),
                WorkbenchText.text("确认操作 · 仅本次有效", "Confirm action · this time only"),
                JOptionPane.OK_CANCEL_OPTION, JOptionPane.WARNING_MESSAGE)
            inlineApproval = null
            if (task.status == "running") runCatching { service.decide(task, id, choice == JOptionPane.OK_OPTION) }
                .onFailure { showInlineError(it.message ?: "审批未确认") }
        }
    }
    private fun approvalText(ticket: JsonObject): String {
        val action = ticket.getAsJsonObject("action")
        val presentation = ticket.getAsJsonObject("presentation")
        val parameters = presentation?.get("parameters")?.let {
            com.google.gson.GsonBuilder().setPrettyPrinting().create().toJson(it)
        }.orEmpty()
        return buildString {
            append(action?.get("toolId")?.asString.orEmpty())
            append("\n").append(presentation?.get("description")?.asString
                ?: WorkbenchText.text("执行已登记工具。", "Run a registered tool."))
            if (ticket.get("tier")?.asString == "elevated" || presentation?.get("tier")?.asString == "elevated")
                append("\n").append(presentation?.get("warning")?.asString
                    ?: WorkbenchText.text("高风险操作：请核对目标与范围后再批准", "Elevated action: verify targets and scope before approving"))
            append("\n\n").append(parameters.take(64000))
            if (parameters.length > 64000) append("\n").append(WorkbenchText.text(
                "参数超过可审阅范围，请取消并缩小范围。", "Parameters exceed the reviewable range; cancel and narrow the scope."))
            append("\n\n").append(action?.get("projectRoot")?.asString.orEmpty())
            action?.getAsJsonArray("targets")?.forEach { append("\n").append(it.asString) }
            append("\n").append(WorkbenchText.text("权限：", "Capabilities: ")).append(action?.get("capabilities")?.toString() ?: "[]")
            append("\n").append(WorkbenchText.text("动作身份：", "Action identity: ")).append(ticket.get("actionHash")?.asString.orEmpty())
            append("\n").append(WorkbenchText.text("批准仅适用于本次范围；输入或工具变化会再次核验。",
                "Approval is bound to this scope; inputs and tools are rechecked."))
        }
    }
    /** 依赖与工具结果以对话框查看，不进入对话结果页。 */
    private fun showInlineResult(task: QualityTask) {
        val tool = task.runtimeResult?.getAsJsonObject("toolResult")
        val receipt = tool?.getAsJsonObject("data")?.getAsJsonObject("capture")?.getAsJsonObject("receipt")
        if (receipt != null) {
            showCaptureReceipt(receipt, tool?.getAsJsonArray("missing"))
            return
        }
        val text = task.runtimeReport?.markdown?.takeIf { it.isNotBlank() }
            ?: runCatching { task.runtimeResult?.getAsJsonObject("toolResult")?.toString() }.getOrNull()?.takeIf { it.isNotBlank() }
            ?: task.message.takeIf { it.isNotBlank() } ?: return
        val content = com.intellij.ui.components.JBTextArea(text.take(64000), 18, 72).apply {
            isEditable = false; lineWrap = true; wrapStyleWord = true
            getAccessibleContext().setAccessibleName(WorkbenchText.text("工具结果", "Tool result"))
        }
        JOptionPane.showMessageDialog(panel, com.intellij.ui.components.JBScrollPane(content),
            WorkbenchText.text("工具结果", "Tool result"), JOptionPane.INFORMATION_MESSAGE)
    }
    private fun showCaptureReceipt(receipt: JsonObject, missing: com.google.gson.JsonArray?) {
        fun field(item: JsonObject?, key: String) = item?.get(key)?.takeIf { it.isJsonPrimitive }?.asString
        fun t(zh: String, en: String) = WorkbenchText.text(zh, en)
        val state = when (field(receipt, "status")) {
            "window-match" -> t("观察窗内有匹配日志；仍需核对构建和触发身份。", "Matching logs in this window. Verify the build and trigger identity.")
            "historical" -> t("仅发现观察窗外的历史日志。", "Only historical logs outside the window were found.")
            "unverified" -> t("有日志；无法核对时间或进程。", "Logs found; time or process is unverified.")
            "no-match" -> t("未找到匹配日志。空结果不能证明修复。", "No matching log. Empty results do not verify a fix.")
            "permission-denied" -> t("设备未授权读取日志。请核对设备及系统访问权限。", "The device denied access. Check the device and system permissions.")
            "device-unavailable" -> t("目标不可用。请从「已连接设备」核对设备 ID。", "Target unavailable. Verify the ID in Connected devices.")
            else -> t("设备未返回完整证据。", "The device did not return complete evidence.")
        }
        val window = receipt.getAsJsonObject("window")
        val content = buildString {
            appendLine(state)
            appendLine(t("采集编号", "Capture ID") + " · " + field(receipt, "runId").orEmpty())
            appendLine(t("设备与应用", "Device and app") + " · " + field(receipt, "device").orEmpty() + " / " + field(receipt, "bundleName").orEmpty())
            appendLine(t("观察窗（向前秒数）", "Window (seconds ago)") + " · " + field(window, "fromSeconds") + " → " + field(window, "toSeconds"))
            val from = field(window, "fromEpochMs")?.toLongOrNull()
            val to = field(window, "toEpochMs")?.toLongOrNull()
            if (from != null && to != null) appendLine("${java.time.Instant.ofEpochMilli(from)} → ${java.time.Instant.ofEpochMilli(to)}")
            receipt.getAsJsonArray("records")?.mapNotNull { it as? JsonObject }?.take(8)?.forEach { record ->
                val scope = when (field(record, "timing")) {
                    "in-window" -> t("窗内", "In window")
                    "outside-window" -> t("历史", "Historical")
                    else -> t("时间或进程待核实", "Time or process unverified")
                }
                appendLine()
                appendLine("$scope · " + field(record, "name").orEmpty())
                appendLine(t("进程", "Process") + ": " + (field(record, "process") ?: t("未知", "Unknown")) +
                    " · Build ID: " + (field(record, "buildId") ?: t("未取得", "Unavailable")))
                appendLine("SHA-256: " + field(record, "sha256").orEmpty())
            }
            missing?.filter { it.isJsonPrimitive }?.take(12)?.forEach { appendLine(WorkbenchText.localize(it.asString)) }
        }
        val area = com.intellij.ui.components.JBTextArea(content, 14, 64).apply {
            name = "quallens.fault-capture-receipt"
            isEditable = false; lineWrap = true; wrapStyleWord = true
        }
        val options = arrayOf(t("关闭", "Close"), t("返回采集条件", "Back to capture"), t("查看已连接设备", "Connected devices"))
        when (JOptionPane.showOptionDialog(panel, com.intellij.ui.components.JBScrollPane(area),
            t("故障证据采集回执", "Fault capture receipt"), JOptionPane.DEFAULT_OPTION, JOptionPane.INFORMATION_MESSAGE,
            null, options, options[0])) {
            1 -> openTool("crash.collect")
            2 -> openTool("device.list")
        }
    }
    fun runtimeQuery(payload: JsonObject): Unit = safe { runtimePages.query(payload) }
    fun inspectProject() = safe { dispatch("context") }
    fun selectModel(id: String): Unit = safe { service.selectModel(id).whenComplete { _, failure ->
        ApplicationManager.getApplication().invokeLater {
            if (!disposed) {
                panel.composer.showError(if (failure != null) WorkbenchText.text("模型选择未保存，请检查配置后重试。", "Model selection was not saved. Check settings and retry.") else null)
                refresh()
            }
        }
    } }
    fun selectProduct(name: String) = safe {
        when (name) {
            "工程配置…" -> dispatch("context")
            "质量接入…" -> dispatch("integration")
            "依赖同步…" -> launch { service.syncProject() }
            "构建检查…" -> dispatch("build")
            else -> if (QualLensPreferences.get(project).state.product != name) launch { service.selectProduct(name) }
        }
    }
    private fun chooseProduct() {
        val products = service.projectContext?.getAsJsonArray("products")
            ?.map { it.asJsonObject.get("name").asString } ?: emptyList()
        if (products.isEmpty()) { dispatch("context"); return }
        val current = QualLensPreferences.get(project).state.product.takeIf { it in products } ?: products.first()
        val chosen = JOptionPane.showInputDialog(panel, WorkbenchText.text("选择质量检查产品", "Select a product to check"),
            WorkbenchText.text("QualLens 产品", "QualLens Product"), JOptionPane.PLAIN_MESSAGE,
            null, products.toTypedArray(), current) as? String ?: return
        launch { service.selectProduct(chosen) }
    }
    fun previewDocument(run: JsonObject) = previews.html(run)
    fun previewComponent(run: JsonObject, id: String) = previews.component(run, id)
    fun moreMenu(anchor: JComponent) = supportMenu(anchor)

    /** 未提交的 ArkTS / TS 变更；VCS 不可用或没有变更时返回空。 */
    fun changedFiles(): List<String> {
        val now = System.currentTimeMillis()
        if (now - changedAt < 2_000) return changedCache
        changedAt = now
        val root = project.basePath ?: return emptyList()
        changedCache = runCatching {
            val base = Path.of(root).toAbsolutePath().normalize()
            ChangeListManager.getInstance(project).allChanges.mapNotNull { change ->
                val filePath = change.afterRevision?.file?.path ?: change.beforeRevision?.file?.path
                    ?: return@mapNotNull null
                val path = Path.of(filePath).toAbsolutePath().normalize()
                if (!path.startsWith(base)) return@mapNotNull null
                val relative = base.relativize(path).toString().replace('\\', '/')
                relative.takeIf { (it.endsWith(".ets") || it.endsWith(".ts")) &&
                    !QualityInputFiles.generatedExample(it) && service.inModuleScope(it) }
            }.distinct().sorted()
        }.getOrDefault(emptyList())
        return changedCache
    }
    fun unsavedCount(): Int = runCatching {
        val root = project.basePath ?: return 0
        FileDocumentManager.getInstance().unsavedDocuments.count { document ->
            val file = FileDocumentManager.getInstance().getFile(document) ?: return@count false
            file.isValid && Path.of(file.path).startsWith(Path.of(root))
        }
    }.getOrDefault(0)

    fun moduleLabel(): String {
        val modules = service.projectContext?.getAsJsonArray("modules") ?: return project.name
        return if (modules.size() == 1) modules[0].asJsonObject.get("name")?.asString ?: project.name
        else WorkbenchText.text("${modules.size()} 个模块", "${modules.size()} modules")
    }
    fun sdkLabel(): String {
        val products = service.projectContext?.getAsJsonArray("products") ?: return ""
        val selected = QualLensPreferences.get(project).state.product
        val product = products.map { it.asJsonObject }
            .firstOrNull { it.get("name")?.asString == selected } ?: products.firstOrNull()?.asJsonObject ?: return ""
        val target = product.get("targetApi")?.takeUnless { it.isJsonNull }?.asString.orEmpty()
        val compatible = product.get("compatibleApi")?.takeUnless { it.isJsonNull }?.asString.orEmpty()
        return when {
            target.isNotBlank() && compatible.isNotBlank() -> "API $target · 兼容 $compatible"
            target.isNotBlank() -> "API $target"
            compatible.isNotBlank() -> "兼容 API $compatible"
            else -> ""
        }
    }
    /** bundleName 只读一次；首次在后台读取，避免 refresh 在 EDT 读文件。 */
    private fun bundleName(): String {
        bundleNameCache?.let { return it }
        if (!bundleNameLoading) {
            bundleNameLoading = true
            ApplicationManager.getApplication().executeOnPooledThread {
                val name = runCatching {
                    val file = Path.of(project.basePath ?: ".", "AppScope/app.json5").toFile()
                    if (!file.isFile || file.length() > 262144) "" else
                        Regex("\"bundleName\"\\s*:\\s*\"([^\"]+)\"").find(file.readText())?.groupValues?.get(1).orEmpty()
                }.getOrDefault("")
                ApplicationManager.getApplication().invokeLater {
                    bundleNameLoading = false
                    if (disposed) return@invokeLater
                    bundleNameCache = name
                    if (panel.page == "runtime") refresh()
                }
            }
        }
        return bundleNameCache ?: ""
    }

    fun findFiles(query: String, completed: (List<String>) -> Unit) {
        val current = ++fileSearchGeneration; fileSearch?.cancel(true)
        fileSearch = ApplicationManager.getApplication().executeOnPooledThread {
            val paths = runCatching {
                val root = Path.of(project.basePath!!).toRealPath()
                val results = ArrayList<String>(); var visited = 0
                val deadline = System.nanoTime() + java.util.concurrent.TimeUnit.SECONDS.toNanos(3)
                java.nio.file.Files.walkFileTree(root, object : java.nio.file.SimpleFileVisitor<Path>() {
                    override fun preVisitDirectory(dir: Path, attrs: java.nio.file.attribute.BasicFileAttributes): java.nio.file.FileVisitResult {
                        visited++
                        return if (Thread.currentThread().isInterrupted || visited > 10000 || results.size >= 5000 || System.nanoTime() > deadline) java.nio.file.FileVisitResult.TERMINATE
                        else if (dir != root && dir.fileName.toString() in setOf("build", "oh_modules", "node_modules", ".git", ".idea", ".quallens", ".hvigor", ".preview"))
                            java.nio.file.FileVisitResult.SKIP_SUBTREE else java.nio.file.FileVisitResult.CONTINUE
                    }
                    override fun visitFile(file: Path, attrs: java.nio.file.attribute.BasicFileAttributes): java.nio.file.FileVisitResult {
                        visited++
                        if (Thread.currentThread().isInterrupted || visited > 10000 || results.size >= 5000 || System.nanoTime() > deadline) return java.nio.file.FileVisitResult.TERMINATE
                        val path = root.relativize(file).toString().replace('\\', '/')
                        if (attrs.isRegularFile && file.fileName.toString().substringAfterLast('.') in setOf("ets", "ts", "json5", "md") &&
                            TaskCommand.validReference(path) && path.contains(query, true)) results.add(path)
                        return java.nio.file.FileVisitResult.CONTINUE
                    }
                    override fun visitFileFailed(file: Path, exc: java.io.IOException) = java.nio.file.FileVisitResult.CONTINUE
                })
                results.sorted().take(60)
            }.getOrDefault(emptyList())
            ApplicationManager.getApplication().invokeLater { if (!disposed && current == fileSearchGeneration) completed(paths) }
        }
    }
    fun referenceFile(relative: String) {
        clearReference()
        panel.composer.showReference(relative, WorkbenchText.text("正在加载文件…", "Loading file…"))
        val current = ++fileLoadGeneration; fileLoad?.cancel(true)
        fileLoad = ApplicationManager.getApplication().executeOnPooledThread {
            val prepared = runCatching {
                require(TaskCommand.validReference(relative)) { "请选择工程内的文件" }
                val root = Path.of(project.basePath!!).toRealPath(); val actual = root.resolve(relative).toRealPath()
                require(actual.startsWith(root) && java.nio.file.Files.size(actual) <= 1024 * 1024) { "文件不在工程内或超过引用上限" }
                val file = LocalFileSystem.getInstance().findFileByNioFile(actual) ?: error("文件不可用")
                ReadAction.run<RuntimeException> { FileDocumentManager.getInstance().getDocument(file) ?: error("文件不可引用") }
                file
            }
            ApplicationManager.getApplication().invokeLater {
                if (!disposed && current == fileLoadGeneration && panel.composer.selectedFile == relative) safe {
                    reference = captureFile(prepared.getOrThrow()); evidenceReference = null
                    panel.composer.showReference(relative, reference!!.file.name)
                }
            }
        }
    }
    fun clearReference() {
        reference = null; evidenceReference = null
        fileLoadGeneration++; fileLoad?.cancel(true)
    }
    private fun captureFile(file: VirtualFile? = FileEditorManager.getInstance(project).selectedFiles.firstOrNull()): FileReference {
        require(file != null && file.isValid && Path.of(file.path).normalize().startsWith(Path.of(project.basePath ?: ".").normalize())) {
            "请先在编辑器选择工程内 ArkTS 文件"
        }
        val document = FileDocumentManager.getInstance().getCachedDocument(file) ?: error("文件文档不可用")
        require(document.textLength <= 1024 * 1024) { "文件超过引用大小限制" }
        val relative = Path.of(project.basePath!!).relativize(Path.of(file.path)).toString().replace('\\', '/')
        return FileReference(file, InputIdentity(file.url, relative, document.modificationStamp,
            Protocol.hash(document.immutableCharSequence.toString()), 0))
    }
    private fun validateFile(ref: FileReference) {
        val document = FileDocumentManager.getInstance().getCachedDocument(ref.file)
        val relative = Path.of(project.basePath!!).relativize(Path.of(ref.file.path)).toString().replace('\\', '/')
        require(ref.file.isValid && document != null && ref.identity.matches(ref.file.url, relative,
            document.modificationStamp, document.immutableCharSequence.toString(), ref.identity.epoch)) {
            "引用文件已变化，请重新选择 @ 文件或开始新任务"
        }
    }
    fun submit() = safe {
        require(!service.modelSelectionPending()) { "模型选择正在保存，请稍后发送；草稿已保留" }
        val backgroundAgent = service.tasks.firstOrNull { !it.archived && it.type == "agent" && it.status in setOf("queued", "running") }
        if (backgroundAgent != null && backgroundAgent !== state.selectedTask) {
            error(WorkbenchText.text("已有对话在后台运行。可等待完成，或打开当前任务查看；草稿已保留。",
                "A conversation is running in the background. Wait for it to finish or open the current task. Your draft is retained."))
        }
        if (state.active) {
            val task = state.selectedTask!!
            require(task.type == "agent") { "当前任务仍在执行，可停止后重新发送" }
            require(task.acceptedInput.isDone && !task.acceptedInput.isCompletedExceptionally) { "正在准备输入，请等待接收确认；草稿已保留" }
            require(panel.composer.selectedFile == null && evidenceReference == null &&
                panel.composer.attachment == null && panel.composer.imageAttachment == null &&
                (!panel.composer.submissionText().startsWith('/') || panel.composer.submissionText() == "/compact")) {
                "运行中支持文字补充；文件、命令与证据请在下一轮发送"
            }
            val revision = panel.composer.draftRevision
            service.supplement(task, panel.composer.command.text.trim()).whenComplete { _, failure ->
                ApplicationManager.getApplication().invokeLater {
                    if (!disposed && panel.composer.draftRevision == revision) {
                        if (failure == null) panel.composer.clearDraft()
                        else panel.composer.showError(failure.message ?: "补充未入队，草稿已保留")
                    }
                }
            }
            return@safe
        }
        evidenceReference?.let { ref ->
            require(state.selectedTask?.archived != true && state.report?.get("runId")?.asString == ref.first &&
                service.lastResult?.get("runId")?.asString == ref.first) { "Evidence 引用已失效，请重新选择或移除引用" }
        }
        val command = panel.composer.submissionText()
        val parsed = TaskCommand.parseDraft(command, panel.composer.selectedFile)
        if (parsed.file != null) {
            require(reference?.identity?.relative == parsed.file) { "请用 @ 候选选择文件，等待引用加载完成" }
            validateFile(reference!!)
        }
        when (val action = if (parsed.file != null && parsed.action == "scan-project") "scan-current" else parsed.action) {
            "cancel" -> state.selectedTask?.let(service::cancel) ?: error("请选择需要取消的任务")
            "retry" -> retryTask()
            "compact" -> compactConversation()
            "agent" -> {
                sendConversation(parsed.prompt)
            }
            "design-preview" -> startDesignPreview(JsonObject().apply {
                if (parsed.prompt.isNotEmpty()) add("pages", JsonArray().apply { add(parsed.prompt) })
                if (parsed.includeTests) addProperty("includeTests", true)
            })
            "design" -> sendDesignConversation(parsed.prompt)
            else -> dispatch(action)
        }
    }
    fun compactComposerContext() = safe { compactConversation() }
    private fun compactConversation() {
        val id = state.conversationId()
        val draft = panel.composer.draftRevision
        service.modelSettings(JsonObject().apply {
            addProperty("operation", "conversation.compact"); addProperty("conversationId", id)
            QualLensPreferences.get(project).state.activeModel()?.let { add("provider", AgentConfigCodec.provider(it)) }
        }, null).whenComplete { result, failure -> ApplicationManager.getApplication().invokeLater({
            if (disposed || state.conversationId() != id) return@invokeLater
            if (failure != null) panel.composer.showError(WorkbenchText.text("压缩失败，原对话已保留。", "Compaction failed. The conversation was preserved."))
            else {
                val usage = result.getAsJsonObject("context")
                state.compactUsage = usage
                if (panel.composer.draftRevision == draft && panel.composer.submissionText() == "/compact") panel.composer.clearDraftText()
                val count = usage.get("compacted").asInt
                panel.composer.showError(if (count > 0) WorkbenchText.text(
                    "已压缩 $count 轮，原始记录仍保留。", "Compacted $count turn(s). Original records are preserved.")
                    else WorkbenchText.text("暂无可压缩的对话。", "No conversation turns to compact."))
                refresh()
            }
        }, ModalityState.any()) }
    }
    fun cancelTask() = safe { state.selectedTask?.let(service::cancel) }
    fun showsTaskCompletion(task: QualityTask): Boolean =
        !disposed && panel.isShowing && state.selectedTask === task && panel.showsTaskPage()
    fun stopCurrent() = safe { state.selectedTask?.let(service::cancel) }

    /** 检查范围：当前文件 / 全工程 / 未提交变更；三者进入同一结果合同。 */
    /** 编辑器动作可直接传入文件，避免工具窗激活后焦点变化导致取不到当前文件。 */
    fun startCheck(scope: String, file: VirtualFile? = null) = safe {
        checkScope = scope
        checkScopeExplicit = true
        when (scope) {
            "file" -> {
                val ref = file?.let { captureFile(it) } ?: reference ?: captureFile()
                require(ref.file.extension in setOf("ets", "ts")) { "当前文件扫描支持 .ets / .ts；请重新选择文件" }
                launch("check") { validateFile(ref); service.scanFiles(listOf(ref.file), false) }
            }
            "changed" -> {
                val files = changedFiles()
                require(files.isNotEmpty()) { "没有检测到未提交的 ArkTS / TS 变更" }
                val root = Path.of(project.basePath ?: error("工程路径不可用"))
                val targets = files.filter { it.endsWith(".ets") || it.endsWith(".ts") }.mapNotNull { relative ->
                    runCatching {
                        LocalFileSystem.getInstance().findFileByNioFile(QualityInputFiles.guarded(root, relative))
                    }.getOrNull()
                }.distinctBy { it.path }
                require(targets.isNotEmpty()) { "变更文件中没有可检查的 ArkTS / TS 文件" }
                launch("check") { service.scanFiles(targets, false) }
            }
            else -> launch("check") { service.scanProject() }
        }
    }
    fun recheck() = safe {
        if (!state.active && retries.containsKey(state.selectedTask)) retryTask()
        else openCheckForm()
    }
    fun openFinding(row: FindingRow) {
        panel.showFinding(row, state.selectedTask)
        panel.showPage("check-detail")
    }
    /** 打开已有工具页并选中目标操作；不新增采集通道。 */
    fun openTool(toolId: String) = safe {
        panel.showPage("runtime-tools")
        panel.runtimeTools.select(toolId)
        refresh()
    }
    /** 读取规则依据原文；只读内置知识快照，不联网、不执行脚本。 */
    fun openFindingSource(row: FindingRow) = safe { ruleSources.open(row.finding) }
    /** 结果页直接走同一套安全修复：预览、写入、撤销与重跑验证。 */
    fun applyFindingFix(row: FindingRow) = safe {
        val run = state.report ?: error("请选择当前检查报告")
        require(state.selectedTask?.archived != true) { "归档结果不能应用修复，请重新检查" }
        require(reportEligible(run)) { "报告已过期，请重新检查后再修复" }
        ApplicationManager.getApplication().executeOnPooledThread {
            val candidate = runCatching {
                val root = Path.of(project.basePath ?: error("工程路径不可用"))
                val relative = row.finding.get("file").asString
                val target = QualityInputFiles.guarded(root, relative)
                val file = LocalFileSystem.getInstance().findFileByNioFile(target) ?: error("源文件不可用")
                ReadAction.compute<QuickFixCandidate?, RuntimeException> {
                    val current = service.currentForQuickFix(file) ?: return@compute null
                    QuickFixService.get(project).candidate(file, row.finding, current)
                } ?: error("源码已变化或该问题不支持安全修复，请重新检查")
            }
            ApplicationManager.getApplication().invokeLater {
                if (disposed) return@invokeLater
                candidate.onSuccess { QuickFixUi.previewAndApply(project, it) }
                    .onFailure { showError(it.message ?: "无法应用修复") }
            }
        }
    }
    /** 变更影响面独立执行；不把影响图混进发现列表。 */
    fun openImpact() = safe {
        val files = changedFiles()
        require(files.isNotEmpty()) { "没有检测到未提交的 ArkTS / TS 变更" }
        launch {
            service.runTask(WorkbenchText.text("变更影响", "Change impact"), "governance", JsonObject().apply {
                addProperty("operation", "impact")
                add("changedFiles", JsonArray().apply { files.forEach { add(it) } })
            })
        }
    }
    /** 完整报告保留 Evidence、审批、阅读版与技术详情，供高级核对。 */
    fun showFullReport() {
        val alreadyOpen = panel.page == "result"
        panel.showPage("result")
        // 页面切换会回填当前报告；只有报告刚变化或全文已打开时才再刷新。
        if (alreadyOpen || projected !== state.report) refresh()
    }
    fun copyFinding(row: FindingRow) {
        val finding = row.finding
        copyText(buildString {
            append("【${row.id}】").append(WorkbenchText.finding(finding, "message")).append("\n")
            append(WorkbenchText.text("位置：", "Location: ")).append(row.location).append("\n")
            append(WorkbenchText.text("建议：", "Suggestion: ")).append(WorkbenchText.finding(finding, "suggestion")).append("\n")
            finding.getAsJsonObject("compliance")?.let { append("来源：${it.get("sourceUrl").asString}\n证据边界：${it.get("evidenceBoundary").asString}\n") }
            append(WorkbenchText.text("复验：修改后重扫当前文件，确认规则不再命中。", "Verify: rescan the current file and confirm the rule no longer matches."))
        })
    }
    fun addFindingContext(row: FindingRow) = safe {
        runCatching { referenceFile(row.finding.get("file").asString) }
        panel.composer.setDraft(WorkbenchText.text("查看 ${row.id} 的建议与复验", "Review ${row.id} suggestions and verification"))
        panel.showPage(if (row.category == "compliance") "appgallery-result" else "check-result")
        panel.composer.command.requestFocusInWindow()
    }
    /** 用已配置模型解释单个问题；明确区分本地规则结论与模型解释，不把模型输出写成新证据。 */
    fun explainFinding(row: FindingRow) = safe {
        require(service.uiState().aiAssist) { "请先在设置中开启 AI 辅助" }
        val options = QualLensPreferences.get(project).state
        require(options.activeModel() != null) { "请先在完整设置中配置模型" }
        val finding = row.finding
        val prompt = buildString {
            append(WorkbenchText.text("请用普通开发者能理解的话解释这个问题，并给出修改和验证建议。只使用下面提供的信息，不要补造事实。\n\n",
                "Explain this finding for an everyday developer and suggest how to fix and verify it. Use only the information below; do not invent facts.\n\n"))
            append(WorkbenchText.text("问题：", "Finding: ")).append(WorkbenchText.finding(finding, "message")).append("\n")
            append(WorkbenchText.text("位置：", "Location: ")).append(row.location).append("\n")
            append(WorkbenchText.text("建议：", "Suggestion: ")).append(WorkbenchText.finding(finding, "suggestion")).append("\n")
            val evidence = finding.getAsJsonArray("evidence")?.map { it.asString }.orEmpty()
            if (evidence.isNotEmpty()) append(WorkbenchText.text("依据：", "Evidence: ")).append(evidence.joinToString("；")).append("\n")
        }
        val input = JsonObject().apply {
            addProperty("prompt", prompt)
            add("history", JsonArray())
            add("snapshots", JsonArray())
        }
        launch { service.runTask(WorkbenchText.text("AI 解释问题", "Explain with AI"), "agent", input) }
    }

    fun chooseFaultFile() = chooseFaultFile(showForm = false)

    private fun chooseFaultFile(showForm: Boolean) {
        val chooser = JFileChooser().apply {
            dialogTitle = WorkbenchText.text("导入本地 faultlog / Crash Case / ZIP", "Import a local faultlog / Crash Case / ZIP")
        }
        if (chooser.showOpenDialog(panel) != JFileChooser.APPROVE_OPTION) return
        val file = chooser.selectedFile
        if (showForm) openFaultForm()
        faultPath = file.absolutePath; faultSize = file.length()
        panel.faultForm.choosePath(faultPath!!, faultSize)
        refresh()
    }
    fun startFault(path: String) = safe {
        val file = java.io.File(path)
        require(file.isFile && file.canRead()) { "故障文件不可读" }
        val generation = ++faultGeneration
        faultComparisons.values.forEach { service.cancel(it.task) }
        faultPath = file.absolutePath
        // 复制与哈希可能读取大文件，放在后台；EDT 只接收结果并核对本次导入世代。
        ApplicationManager.getApplication().executeOnPooledThread {
            val imported = runCatching {
                // 任务只读取工程内受控副本；原件绝对路径仅用于本次会话的变化核对。
                CrashImportStore.import(Path.of(projectPath), file.toPath())
            }
            ApplicationManager.getApplication().invokeLater {
                if (disposed || generation != faultGeneration) return@invokeLater
                val result = imported.getOrNull()
                if (result == null) {
                    panel.showError(WorkbenchText.localize(imported.exceptionOrNull()?.message ?: "故障文件导入失败"))
                    return@invokeLater
                }
                faultSize = result.size
                val input = JsonObject().apply {
                    addProperty("importPath", result.copy.toString())
                    addProperty("modelPolicy", "none")
                }
                val origin = FaultImport(result.copy, result.contentHash, file.toPath(), result.contentHash)
                launch("fault") {
                    service.runTask("Crash 分析", "crash", input)?.also { faultImports[it] = origin }
                }
            }
        }
    }
    private fun currentFaultComparison(owner: QualityTask): FaultComparison? {
        val comparison = faultComparisons[owner] ?: return null
        val (config, sources) = service.crashComparisonEpochs()
        return comparison.takeIf { it.identity.accepts(owner.reportId, faultGeneration, config, sources) }
    }

    fun startFaultComparison() = safe {
        val owner = state.selectedTask ?: return@safe
        val imported = faultImports[owner] ?: return@safe
        val runId = owner.reportId ?: return@safe
        if (currentFaultComparison(owner)?.task?.status in setOf("queued", "running")) return@safe
        val options = QualLensPreferences.get(project).state
        val models = options.models.toTypedArray()
        if (models.isEmpty()) {
            showError(WorkbenchText.text("规则结果已保留。需要复核时，请先在设置 → 模型配置服务。",
                "The rule result is available. Add a service in Settings → Models to request a review."))
            return@safe
        }
        val (config, sources) = service.crashComparisonEpochs()
        val identity = CrashComparisonIdentity(runId, faultGeneration, config, sources)
        val selected = JOptionPane.showInputDialog(panel,
            WorkbenchText.text("选择本次复核的模型。确认发送范围前不会调用模型。",
                "Choose a model for this review. It will not be called until you approve the data scope."),
            WorkbenchText.text("选择复核模型", "Choose a review model"),
            JOptionPane.PLAIN_MESSAGE, null, models, models.first()) as? QualLensPreferences.ModelOptions ?: return@safe
        val (liveConfig, liveSources) = service.crashComparisonEpochs()
        require(identity.accepts(state.selectedTask?.reportId, faultGeneration, liveConfig, liveSources)) {
            "故障报告、配置或源码已变化，请重新开始"
        }
        val task = service.runCrashComparison(imported.copy, imported.copyHash, selected.id, options.modelRevision) ?: return@safe
        faultComparisons[owner] = FaultComparison(identity, task)
        refresh()
    }

    fun decideFaultComparison(task: QualityTask, approvalId: String, allow: Boolean) = safe {
        val owner = state.selectedTask ?: return@safe
        if (currentFaultComparison(owner)?.task === task) decide(task, approvalId, allow)
    }

    fun cancelFaultComparison() {
        state.selectedTask?.let(::currentFaultComparison)?.task?.let(service::cancel)
    }

    fun exportFaultComparison() = safe {
        val owner = state.selectedTask ?: return@safe
        val compared = currentFaultComparison(owner)?.task ?: return@safe
        val result = compared.runtimeResult ?: return@safe
        val imported = faultImports[owner] ?: return@safe
        val run = JsonObject().apply {
            addProperty("taskType", "crash-compare")
            add("data", result)
        }
        exporter.exportRun(run, arrayOf("json", "md")) { target ->
            val (config, sources) = service.crashComparisonEpochs()
            require(compared.inputEpoch == config && compared.inputSources == sources &&
                CrashImportStore.verify(imported.copy, imported.copyHash)) { "故障对照输入已变化，请重新运行" }
            val root = service.projectRoot.toRealPath()
            val output = target.toAbsolutePath().parent.toRealPath().resolve(target.fileName)
            require(output != imported.origin.toAbsolutePath().normalize() &&
                !java.nio.file.Files.isSymbolicLink(output) &&
                !(java.nio.file.Files.exists(output) && java.nio.file.Files.exists(imported.origin) &&
                    java.nio.file.Files.isSameFile(output, imported.origin)) &&
                !output.startsWith(root.resolve(".quallens")) && !output.startsWith(root.resolve(".git"))) {
                "导出目标不能覆盖故障原件或工程内部状态"
            }
        }
    }
    /** 分析后核对副本与原件：副本变化使结果不可复核，原件变化只标注并保留副本事实。 */
    private fun verifyFaultImport(task: QualityTask) {
        val imported = faultImports[task] ?: return
        if (!checkedFaults.add(task)) return
        ApplicationManager.getApplication().executeOnPooledThread {
            val copyIntact = CrashImportStore.verify(imported.copy, imported.copyHash)
            val originChanged = runCatching {
                !java.nio.file.Files.isRegularFile(imported.origin) ||
                    CrashImportStore.hash(imported.origin) != imported.originHash
            }.getOrDefault(true)
            ApplicationManager.getApplication().invokeLater {
                if (disposed) return@invokeLater
                if (!copyIntact) faultWarnings[task] = WorkbenchText.text(
                    "导入副本在分析后发生变化；本次结果不可复核，请重新导入。",
                    "The imported copy changed after analysis; re-import to verify again.")
                else if (originChanged) faultWarnings[task] = WorkbenchText.text(
                    "原件已变化；本次分析使用导入副本，报告保留副本事实。",
                    "The original changed; this analysis used the imported copy and keeps its facts.")
                if (!copyIntact) panel.showError(faultWarnings[task].orEmpty())
                // 报告对象未变时也需重绘，以便显示导入核对提示。
                projected = null
                refresh()
            }
        }
    }
    fun openHarHint() {
        JOptionPane.showMessageDialog(panel, WorkbenchText.text(
            "应用内调试面板需在已连接的设备上通过 Debug Kit 入口打开。\n请先接入 Debug Kit 并运行 debug 构建，或从分析与工具导出日志。",
            "The in-app debug panel opens from Debug Kit on a connected device.\nIntegrate Debug Kit and run a debug build first, or export logs from Analysis & tools."),
            "QualLens Debug Kit", JOptionPane.INFORMATION_MESSAGE)
    }
    fun supplementFault() = supplementFault(false)
    fun supplementFreezeProof() = supplementFault(true)

    private fun supplementFault(proofOnly: Boolean) = safe {
        val run = state.report
        val data = run?.getAsJsonObject("data")
        if (data?.getAsJsonObject("evidenceSupplement")?.get("kind")?.asString == "native-fault-thread") {
            val task = state.selectedTask ?: error("请选择当前 Native 故障报告")
            val input = task.crashInput?.deepCopy()
            if (task.archived || input == null) {
                panel.showPage("fault-form")
                panel.showError(WorkbenchText.text("请重新导入归档报告的原日志，再补充故障线程。",
                    "Re-import the archived report's original log before adding the fault thread."))
                return@safe
            }
            val root = Path.of(projectPath).toAbsolutePath().normalize()
            val chooser = JFileChooser(root.toFile()).apply {
                dialogTitle = WorkbenchText.text("选择工程内同事故的完整系统日志", "Choose the full log for this incident from the project")
            }
            if (chooser.showOpenDialog(panel) != JFileChooser.APPROVE_OPTION) return@safe
            val file = chooser.selectedFile.toPath().toAbsolutePath().normalize()
            require(file.startsWith(root) && file != root) { WorkbenchText.text(
                "请先将完整系统日志放到当前工程目录。", "Place the full system log inside the project first.") }
            val hash = data.getAsJsonObject("importIdentity")?.get("contentHash")?.asString ?: error("请重新导入以核对原日志")
            input.addProperty("expectedImportHash", hash)
            input.addProperty("nativeLog", root.relativize(file).joinToString("/") { it.toString() })
            launch("fault") { service.runTask(WorkbenchText.text("Native 故障线程补证", "Native fault thread evidence"), "crash", input) }
            return@safe
        }
        if (data?.getAsJsonObject("facts")?.get("family")?.asString == "freeze") {
            val task = state.selectedTask ?: error("请选择当前卡死报告")
            val input = task.crashInput?.deepCopy()
            if (task.archived || input == null) {
                panel.showPage("fault-form")
                panel.showError(WorkbenchText.text("请重新导入归档报告的原始故障日志，再补充同期采样。",
                    "Re-import the archived report's original fault log before adding samples."))
                return@safe
            }
            val hash = data.getAsJsonObject("importIdentity")?.get("contentHash")?.asString ?: error("请重新导入以核对原日志")
            val root = Path.of(projectPath).toAbsolutePath().normalize()
            val addProof = javax.swing.JCheckBox(WorkbenchText.text("同时选择构建凭据", "Also select build proof"))
            input.remove("freezeSample")
            input.remove("freezeProof")
            if (!proofOnly) {
                val chooser = JFileChooser(root.toFile()).apply {
                    dialogTitle = WorkbenchText.text("选择工程内同期采样日志", "Choose a same-incident sample log in the project")
                    fileFilter = javax.swing.filechooser.FileNameExtensionFilter("TXT / LOG", "txt", "log")
                    isAcceptAllFileFilterUsed = false
                    accessory = addProof
                }
                if (chooser.showOpenDialog(panel) != JFileChooser.APPROVE_OPTION) return@safe
                val file = chooser.selectedFile.toPath().toAbsolutePath().normalize()
                require(file.startsWith(root) && file != root) { WorkbenchText.text(
                    "请将同期采样原件放到当前工程目录，再选择该文件。",
                    "Place the original sample log in this project and select it again.") }
                input.addProperty("freezeSample", root.relativize(file).joinToString("/") { it.toString() })
            }
            if (proofOnly || addProof.isSelected) {
                val proofChooser = JFileChooser(root.toFile()).apply {
                    dialogTitle = WorkbenchText.text("选择工程内构建凭据", "Choose build proof in the project")
                    fileFilter = javax.swing.filechooser.FileNameExtensionFilter("JSON", "json")
                    isAcceptAllFileFilterUsed = false
                }
                if (proofChooser.showOpenDialog(panel) != JFileChooser.APPROVE_OPTION) return@safe
                val proof = proofChooser.selectedFile.toPath().toAbsolutePath().normalize()
                require(proof.startsWith(root) && proof != root) { WorkbenchText.text(
                    "请选择工程内的构建凭据。", "Choose a build proof file inside the project.") }
                input.addProperty("freezeProof", root.relativize(proof).joinToString("/") { it.toString() })
            }
            input.addProperty("expectedImportHash", hash)
            input.addProperty("modelPolicy", "none")
            val title = if (proofOnly) WorkbenchText.text("卡死构建凭据", "Freeze build proof")
                else WorkbenchText.text("卡死采样补证", "Freeze sample review")
            launch("fault") { service.runTask(title, "crash", input) }
            return@safe
        }
        panel.showPage("fault-form")
        panel.showError(WorkbenchText.text(
            "补证将作为新任务，来源报告保留。请选择补充的日志、Heap 或 Trace 原件。",
            "Supplementary evidence becomes a new task and keeps the source report. Choose a log, heap or trace."))
    }
    /** 失败后重跑同一份已导入日志；没有可用路径时回到表单重新选择。 */
    fun retryFault() {
        val path = faultPath
        if (path.isNullOrBlank() || !java.io.File(path).isFile) { panel.showPage("fault-form"); return }
        startFault(path)
    }
    /** 首页与更多菜单共用同一 Core 重连入口。 */
    fun reconnectCore() = safe { service.connectCore(); refresh() }
    fun faultSelected(path: String, kind: String, size: Long) {
        faultPath = path; faultKind = kind; faultSize = size
    }
    fun buildProjectAction() = safe { launch { service.buildProject() } }
    fun deviceLogs() = safe {
        panel.showPage("runtime-tools")
        panel.runtimeTools.select("device.logs")
        refresh()
    }
    private var deviceRequest: io.quallens.bridge.BridgeRequest? = null
    private var deviceLoading = false
    /** 运行页按需查询真实设备；不创建任务历史，也不伪造连接状态。 */
    fun refreshRuntimeDevices() = safe {
        if (deviceLoading) return@safe
        deviceLoading = true
        panel.runtime.setDevices(emptyList(), loading = true)
        deviceRequest?.let { service.bridge.cancel(it.id) }
        val request = service.bridge.request("runtime", JsonObject().apply {
            addProperty("operation", "toolchain.execute"); addProperty("toolId", "device.list")
        })
        deviceRequest = request
        request.result.orTimeout(45, TimeUnit.SECONDS).whenComplete { result, failure ->
            ApplicationManager.getApplication().invokeLater {
                if (disposed) return@invokeLater
                deviceLoading = false; deviceRequest = null
                val tool = result?.getAsJsonObject("toolResult")
                val devices = tool?.getAsJsonObject("data")?.getAsJsonArray("devices")
                if (failure != null || tool == null || tool.get("status")?.asString == "failed") {
                    val message = tool?.getAsJsonObject("error")?.get("message")?.asString
                        ?: failure?.cause?.message ?: failure?.message ?: WorkbenchText.text("设备查询失败", "Device query failed")
                    panel.runtime.setDevices(emptyList(), message.take(200))
                } else {
                    panel.runtime.setDevices(devices?.mapNotNull { item ->
                        val device = item.asJsonObject
                        val name = device.get("name")?.asString ?: return@mapNotNull null
                        val kind = if (device.get("kind")?.asString == "emulator")
                            WorkbenchText.text("模拟器", "Emulator") else WorkbenchText.text("真机", "Phone")
                        "$name · $kind"
                    }.orEmpty())
                }
                refresh()
            }
        }
    }
    fun decide(task: QualityTask, approvalId: String, allow: Boolean) = safe {
        service.decide(task, approvalId, allow).whenComplete { _, failure ->
            ApplicationManager.getApplication().invokeLater {
                if (!disposed && state.selectedTask === task && failure != null) showError(failure.message ?: "审批未确认")
            }
        }
    }
    private fun sendDesignConversation(prompt: String) {
        val text = prompt.trim()
        if (text.isEmpty()) {
            panel.composer.showError(WorkbenchText.text(
                "请输入 UI 设计需求，例如页面目标、目标用户、核心内容与关键操作。",
                "Describe the page goal, target users, key content and actions."))
            return
        }
        val options = panel.composer.designOptions()
        val missing = if (options.targetPageId == null) DesignBriefGuide.missing(text, options) else emptyList()
        if (missing.isNotEmpty()) {
            panel.composer.showError(DesignBriefGuide.guidance(missing))
            return
        }
        sendConversation(text, options)
    }
    private fun showModelSelectionRequired() = panel.composer.showError(
        WorkbenchText.text("请先选择模型；草稿已保留", "Select a model first; your draft is retained"),
        WorkbenchText.text("选择模型", "Select model")) { showModelSettings() }

    private fun sendConversation(prompt: String, design: DesignComposerOptions? = null) {
        // 已知未选模型时留在当前草稿页；后台仍重核最新设置，防止发送期间配置变化。
        if (service.modelSelectionPending()) {
            panel.composer.showError(WorkbenchText.text("模型选择正在保存，请稍后发送；草稿已保留",
                "Model selection is being saved. Try again shortly; your draft is retained."))
            return
        }
        val preferences = QualLensPreferences.get(project).state
        if (preferences.modelSettingsError.isEmpty() && preferences.activeModel() == null) {
            showModelSelectionRequired()
            return
        }
        val referencedEvidence = evidenceReference?.let { (runId, id) ->
            val run = state.report ?: error("证据报告已关闭")
            require(state.selectedTask?.archived == false && run.get("runId").asString == runId && reportEligible(run)) {
                "证据已过期，请重新检查当前输入"
            }
            val evidence = run.getAsJsonArray("evidence").firstOrNull { it.asJsonObject.get("id").asString == id }
                ?: error("证据不存在")
            "\n\n用户显式引用的当前报告（不是新的现场事实）：$runId / $id\n输入SHA-256: ${run.get("inputHash").asString}\n$evidence"
        }.orEmpty()
        val completePrompt = prompt + referencedEvidence + panel.composer.attachment?.prompt().orEmpty()
        require(completePrompt.length <= 16000) { "问题和所选上下文合计超过16000字符，请缩小范围；草稿已保留" }
        val history = state.conversationHistory()
        val input = JsonObject().apply {
            addProperty("prompt", completePrompt); add("history", history)
            addProperty("conversationId", state.conversationId())
            panel.composer.reasoningOverride?.let { addProperty("reasoningOverride", it) }
            design?.let {
                add("design", JsonObject().apply {
                    add("options", it.json())
                    addProperty("pageType", it.pageType)
                    it.parentDesignId?.let { id -> addProperty("parentDesignId", id) }
                    it.targetPageId?.let { id -> addProperty("targetPageId", id) }
                })
            }
            add("snapshots", JsonArray().apply {
                reference?.takeIf { panel.composer.selectedFile == it.identity.relative }?.let { ref ->
                    validateFile(ref)
                    val document = FileDocumentManager.getInstance().getCachedDocument(ref.file) ?: error("引用文档已关闭")
                    add(JsonObject().apply {
                        addProperty("file", ref.identity.relative); addProperty("text", document.immutableCharSequence.toString())
                        addProperty("revision", document.modificationStamp.toString()); addProperty("contentHash", ref.identity.hash)
                    })
                }
            })
            panel.composer.imageAttachment?.let { image -> add("images", JsonArray().apply { add(image.json()) }) }
        }
        val revision = panel.composer.draftRevision
        val label = if (design != null) WorkbenchText.text("UI 设计", "UI design") else WorkbenchText.text("对话分析", "Conversation")
        val task = service.runTask(label, "agent", input) ?: return
        retries[task] = { service.runTask(label, "agent", input) }
        selectTask(task)
        task.acceptedInput.whenComplete { _, failure ->
            ApplicationManager.getApplication().invokeLater({
                if (disposed) return@invokeLater
                if (failure == null && state.conversationTask === task && panel.composer.draftRevision == revision) {
                    reference = null; evidenceReference = null; fileLoadGeneration++; fileLoad?.cancel(true)
                    if (design != null) panel.composer.clearTextKeepDesign() else panel.composer.clearDraft()
                } else if (failure != null && state.conversationTask === task && panel.composer.draftRevision == revision) {
                    val message = failure.message.orEmpty()
                    when {
                        "MODEL_CREDENTIAL" in message -> panel.composer.showError(
                            WorkbenchText.text("当前模型缺少 API Key；草稿已保留", "The current model needs an API key; your draft is retained"),
                            WorkbenchText.text("配置 API Key", "Configure API key")) { showModelSettings() }
                        "MODEL_REQUIRED" in message -> showModelSelectionRequired()
                        else -> panel.composer.showError(message.ifBlank { "输入未接收，草稿已保留" })
                    }
                }
                refresh()
            }, ModalityState.any())
        }
    }
    private fun launch(kind: String? = null, action: () -> QualityTask?) {
        val task = action() ?: return
        if (kind != null) panel.beginRun(kind)
        retries[task] = action; retries.keys.removeIf { it !in service.tasks }
        selectTask(task)
    }
    private fun dispatch(action: String) {
        when (action) {
            "appgallery" -> openAppGalleryForm()
            "design-preview" -> runDesignPreview()
            "design" -> activateDesignConversation()
            "scan-current" -> {
                val ref = reference ?: captureFile()
                require(ref.file.extension in setOf("ets", "ts")) { "当前文件扫描支持 .ets / .ts；请重新选择文件" }
                launch("check") { validateFile(ref); service.scanFiles(listOf(ref.file), false) }
            }
            "scan-project" -> launch("check") { service.scanProject() }
            "docs" -> launch("docs") { service.generateDocs() }
            "context" -> launch { service.inspectContext() }
            "integration" -> launch { service.previewIntegration() }
            "build" -> launch { service.buildProject() }
            "crash" -> chooseFaultFile()
            "preflight" -> runPreflight()
        }
    }
    fun retryTask() = safe {
        require(!state.active) { "请先等待或取消当前任务" }
        val retry = retries[state.selectedTask] ?: error("该历史任务不含可重试上下文，请重新选择任务与输入")
        launch(taskKind(state.selectedTask), retry)
    }
    fun referenceMenu(anchor: JComponent) {
        val menu = JPopupMenu()
        fun item(label: String, action: () -> Unit) { menu.add(JMenuItem(label).apply { addActionListener { safe(action) } }) }
        item(WorkbenchText.text("@ 文件", "@ File")) {
            clearReference()
            reference = captureFile(); evidenceReference = null
            panel.composer.choose("/scan current")
            panel.composer.showReference(reference!!.identity.relative, reference!!.file.name)
        }
        item("@ Evidence") {
            fileLoadGeneration++; fileLoad?.cancel(true)
            val run = state.report ?: error("请先选择当前报告")
            require(state.selectedTask?.archived == false && reportEligible(run)) { "归档或过期报告不能引用，请重新检查" }
            val ids = run.getAsJsonArray("evidence").map { it.asJsonObject.get("id").asString }
            require(ids.isNotEmpty()) { "当前报告没有 Evidence" }
            val id = JOptionPane.showInputDialog(panel, WorkbenchText.text("选择当前报告证据", "Select Evidence from this report"), "Evidence", JOptionPane.PLAIN_MESSAGE,
                null, ids.toTypedArray(), ids.first()) as? String ?: return@item
            evidenceReference = run.get("runId").asString to id; reference = null
            panel.composer.showReference(null, "@ $id")
            if (panel.page == "result" && preparedReport?.report === run) panel.result.showEvidence() else pendingEvidenceFor = run
        }
        item(WorkbenchText.text("导入文本/图片附件…", "Import text or image…")) { importAttachment() }
        menu.add(JMenuItem(WorkbenchText.text("图片支持 PNG/JPEG/WebP，单张≤3 MiB", "Images: PNG/JPEG/WebP, up to 3 MiB")).apply { isEnabled = false })
        item(WorkbenchText.text("移除引用", "Remove reference")) { panel.composer.clearReference() }
        menu.show(anchor, 0, anchor.height)
    }
    /** 附件按钮与 @ 菜单共用同一导入路径：只接受项目内受控文本副本，读盘与哈希在后台执行。 */
    fun importAttachment() {
        val chooser = JFileChooser().apply {
            dialogTitle = WorkbenchText.text("导入文本 / Markdown / 日志 / 图片", "Import text / Markdown / log / image")
        }
        if (chooser.showOpenDialog(panel) != JFileChooser.APPROVE_OPTION) return
        val revision = panel.composer.draftRevision
        val image = chooser.selectedFile.name.substringAfterLast('.').lowercase() in setOf("png", "jpg", "jpeg", "webp")
        ApplicationManager.getApplication().executeOnPooledThread {
            val imported = runCatching {
                if (image) ImageAttachment.read(chooser.selectedFile.toPath()) else TextAttachment.read(chooser.selectedFile.toPath())
            }
            ApplicationManager.getApplication().invokeLater {
                if (!disposed && revision == panel.composer.draftRevision) safe {
                    if (image) panel.composer.attachImage(imported.getOrThrow() as ImageAttachment)
                    else panel.composer.attach(imported.getOrThrow() as TextAttachment)
                }
            }
        }
    }
    fun referenceEvidence(id: String) = safe {
        fileLoadGeneration++; fileLoad?.cancel(true)
        val run = state.report ?: error("请先选择当前报告")
        require(state.selectedTask?.archived == false && reportEligible(run)) { "归档或过期报告不能引用，请重新检查" }
        require(run.getAsJsonArray("evidence").any { it.asJsonObject.get("id").asString == id }) { "证据不存在" }
        evidenceReference = run.get("runId").asString to id; reference = null
        panel.composer.showReference(null, "@ $id"); panel.composer.command.requestFocusInWindow()
    }
    fun supportMenu(anchor: JComponent) {
        val menu = JPopupMenu()
        supportItems({ label, id, action ->
            menu.add(JMenuItem(WorkbenchText.localize(label)).apply { name = id; addActionListener { safe(action) } })
        }, { label ->
            if (menu.componentCount > 0) menu.addSeparator()
            menu.add(JMenuItem(WorkbenchText.localize(label)).apply { isEnabled = false })
        })
        menu.show(anchor, 0, -menu.preferredSize.height)
    }
    /** 更多能力并入宿主唯一选项菜单，保留宿主停靠、移动与显示选项。 */
    fun supportActions() = com.intellij.openapi.actionSystem.DefaultActionGroup().apply {
        supportItems({ label, _, action ->
            add(object : com.intellij.openapi.project.DumbAwareAction(WorkbenchText.localize(label)) {
                override fun actionPerformed(e: com.intellij.openapi.actionSystem.AnActionEvent) = safe(action)
            }.apply {
                // 英文连接词 & 是正文，不能被宿主解释为菜单助记键。
                templatePresentation.setText(WorkbenchText.localize(label), false)
            })
        }, { label -> addSeparator(WorkbenchText.localize(label)) })
    }
    private fun supportItems(item: (String, String, () -> Unit) -> Unit, group: (String) -> Unit) {
        group("查看")
        item("分析与工具", "quallens.more-tools") { settingsTool("runtime-tools") }
        item("改进候选", "quallens.more-evolution") { settingsTool("evolution") }
        item("历史报告", "quallens.more-history") { showHistory() }
        item("组件/方法文档", "quallens.more-documents") { showDocuments() }
        item("设计审阅", "quallens.more-design-review") { runDesignPreview() }
        item("UI 设计", "quallens.more-ui-design") { activateDesignConversation() }
        item(WorkbenchText.text("生成原生组件", "Generate native component"), "quallens.more-native-component") { openNativeComponent() }
        item("知识库", "quallens.more-knowledge") { settingsTool("knowledge") }
        item("设置", "quallens.more-settings") { showSettings() }
        group("工程接入")
        item("工程配置", "quallens.context") { dispatch("context") }
        item(WorkbenchText.text("质量与 Kit 接入", "Quality & Kit integration"), "quallens.integration") { dispatch("integration") }
        item("构建检查", "quallens.build") { dispatch("build") }
        item("撤销接入", "quallens.integration-remove") { launch { service.previewIntegration("remove") } }
        item("恢复接入", "quallens.integration-recover") { launch { service.previewIntegration("recover") } }
        item("依赖同步", "quallens.sync") { launch { service.syncProject() } }
        item("导出接入包", "quallens.bundle") { exportBundle() }
        group("会话")
        item("当前结果", "quallens.current-result") {
            service.tasks.lastOrNull { !it.automatic && !it.archived }?.let(::selectTask) ?: newTask()
        }
        item("重连 Core", "quallens.reconnect") { service.bridge.retry(); refresh() }
    }
    fun openNativeComponent(contract: JsonObject? = null, page: String? = null, components: List<String> = emptyList()) {
        if (disposed || !leaveSettings()) return
        val products = service.projectContext?.getAsJsonArray("products")
            ?.mapNotNull { it.asJsonObject.get("name")?.asString }.orEmpty()
        val current = QualLensPreferences.get(project).state.product
        NativeComponentDialog(panel, products, current, contract, page, components, service::nativeComponent).show()
    }
    /** 分析范围菜单：当前工程与产品，检查工程配置后才能切换产品。 */
    fun projectMenu(anchor: JComponent) {
        val menu = JPopupMenu()
        val selected = QualLensPreferences.get(project).state.product
        val products = service.projectContext?.getAsJsonArray("products")?.map { it.asJsonObject.get("name").asString }.orEmpty()
        menu.add(JMenuItem(project.name + if (selected.isBlank()) "" else " · $selected").apply { isEnabled = false })
        products.forEach { name ->
            menu.add(JCheckBoxMenuItem(name, name == selected).apply {
                this.name = "quallens.product-$name"
                addActionListener { safe { if (name != selected) launch { service.selectProduct(name) } } }
            })
        }
        if (products.isNotEmpty()) menu.addSeparator()
        menu.add(JMenuItem(WorkbenchText.text("检查工程配置", "Inspect project configuration")).apply {
            name = "quallens.project-context"; addActionListener { panel.composer.choose("/context") }
        })
        menu.show(anchor, 0, -menu.preferredSize.height)
    }
    fun applyPlan() = safe {
        require(state.canApply(service.lastResult)) { "请先生成当前工程的质量接入预览" }
        val plan = state.report!!.getAsJsonObject("data")
        val text = startupText(plan) + "\n\n" + plan.getAsJsonArray("files").joinToString("\n\n") { item ->
            val file = item.asJsonObject; val path = file.get("path").asString
            "$path\n${integrationText(file, "newText")}"
        }
        val preview = com.intellij.ui.components.JBTextArea(text).apply { isEditable = false; rows = 18; columns = 70 }
        if (JOptionPane.showConfirmDialog(panel, com.intellij.ui.components.JBScrollPane(preview),
                WorkbenchText.text("应用工程接入计划", "Apply project integration plan"),
                JOptionPane.OK_CANCEL_OPTION) == JOptionPane.OK_OPTION) {
            require(state.canApply(service.lastResult)) { "接入预览已失效，请重新生成" }
            selectTask(service.applyIntegration(plan))
        }
    }
    private fun startupText(plan: JsonObject): String {
        val startup = plan.getAsJsonObject("kit")?.getAsJsonObject("startup") ?: return ""
        val status = if (startup.get("status")?.asString == "planned")
            WorkbenchText.text("Debug Kit 自动启动已规划", "Debug Kit startup is planned")
        else WorkbenchText.text("Debug Kit 需要手动接入启动点", "Debug Kit requires manual startup integration")
        return "$status\n${startup.get("reason")?.asString.orEmpty()}\n${startup.get("page")?.asString.orEmpty()}"
    }
    private fun integrationText(file: JsonObject, key: String): String {
        val value = file.get(key)
        if (value == null || value.isJsonNull) return WorkbenchText.text(
            if (key == "newText") "[删除受管理文件]" else "[文件不存在]",
            if (key == "newText") "[Delete managed file]" else "[File does not exist]")
        val text = value.asString
        val binary = file.get("encoding")?.asString == "base64"
        val bytes = if (binary) java.util.Base64.getDecoder().decode(text) else text.toByteArray(Charsets.UTF_8)
        val hash = java.security.MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
        val identity = "${bytes.size} bytes\nSHA-256 $hash"
        val path = file.get("path").asString
        if (binary || path.startsWith(".quallens/") || path.endsWith(".cjs"))
            return "$identity\n" + WorkbenchText.text("受管理文件；完整原文见 JSON 导出报告。", "Managed file; full content is available in the JSON report.")
        // JSON stringification escapes newlines and turns large recovery data into
        // a single pathological Swing text run. Bound the readable preview only.
        val preview = text.take(8192).lineSequence().take(80).joinToString("\n") { line ->
            if (line.length > 300) line.take(300) + " …" else line
        }
        return "$identity\n$preview" + if (preview != text) "\n" + WorkbenchText.text(
            "[预览已截断；完整原文见 JSON 导出报告]", "[Preview truncated; full content is available in the JSON report]") else ""
    }
    private fun chooseKitModules() {
        val modules = service.projectContext?.getAsJsonArray("modules")?.map { it.asJsonObject } ?: return
        val choices = modules.map { module ->
            JCheckBox("${module.get("name").asString} · ${module.get("path").asString}",
                module.get("type").asString == "entry").apply {
                name = "quallens.kit-module-${module.get("name").asString}"
            } to module.get("name").asString
        }
        val content = JPanel().apply {
            layout = BoxLayout(this, BoxLayout.Y_AXIS)
            add(JLabel(WorkbenchText.text("将 Debug Kit 接入所选业务模块（最低兼容 API20）",
                "Integrate Debug Kit in selected modules (minimum API20)")))
            choices.forEach { add(it.first) }
        }
        if (JOptionPane.showConfirmDialog(panel, content, "QualLens Debug Kit", JOptionPane.OK_CANCEL_OPTION) != JOptionPane.OK_OPTION) return
        val selected = choices.filter { it.first.isSelected }.map { it.second }
        require(selected.isNotEmpty()) { "请至少选择一个模块；移除 Kit 请使用专用入口" }
        launch { service.previewIntegration(kitModules = selected) }
    }
    fun navigateBuildDiagnostic(task: QualityTask) = safe {
        val stale = WorkbenchText.text("构建输入已变化，请重新构建后定位", "Build input changed; rebuild before navigating")
        require(state.selectedTask === task && service.buildDiagnosticCurrent(task)) { stale }
        val diagnostic = task.runtimeResult?.getAsJsonObject("data")?.getAsJsonObject("firstDiagnostic") ?: return@safe
        val location = diagnostic.getAsJsonObject("location") ?: return@safe
        val hash = diagnostic.get("sourceHash")?.asString ?: return@safe
        ApplicationManager.getApplication().executeOnPooledThread {
            val prepared = runCatching {
                val root = Path.of(project.basePath ?: error("CONTEXT"))
                val relative = location.get("file").asString
                val target = QualityInputFiles.guarded(root, relative)
                val (disk, actual) = QualityInputFiles.text(root, relative, Files.size(target))
                require(actual == hash && disk != null) { stale }
                val file = LocalFileSystem.getInstance().findFileByNioFile(target) ?: error(stale)
                val document = ReadAction.compute<com.intellij.openapi.editor.Document, RuntimeException> {
                    FileDocumentManager.getInstance().getDocument(file) ?: error(stale)
                }
                Triple(file, document, disk)
            }
            ApplicationManager.getApplication().invokeLater {
                if (!disposed && state.selectedTask === task) safe {
                    val (file, document, disk) = prepared.getOrThrow()
                    require(service.buildDiagnosticCurrent(task) && file.isValid && !FileDocumentManager.getInstance().isDocumentUnsaved(document) &&
                        QualityInputFiles.savedDocumentMatches(disk, document.immutableCharSequence.toString())) { stale }
                    val line = location.get("line").asInt - 1
                    val column = location.get("column").asInt - 1
                    require(line in 0 until document.lineCount && column >= 0 &&
                        column <= document.getLineEndOffset(line) - document.getLineStartOffset(line)) { stale }
                    OpenFileDescriptor(project, file, line, column).navigate(true)
                }
            }
        }
    }
    fun navigateFinding(row: FindingRow) = safe {
        val run = state.report ?: return@safe
        require(state.selectedTask?.archived != true) { "归档结果不能定位当前文件，请重新扫描" }
        val task = state.selectedTask
        ApplicationManager.getApplication().executeOnPooledThread {
            val prepared = runCatching {
                val relative = row.finding.get("file").asString
                val target = QualityInputFiles.guarded(Path.of(project.basePath!!), relative)
                val file = LocalFileSystem.getInstance().findFileByNioFile(target) ?: error("源文件不可用")
                val document = ReadAction.compute<com.intellij.openapi.editor.Document, RuntimeException> {
                    FileDocumentManager.getInstance().getDocument(file) ?: error("文件文档不可用")
                }
                val text = service.findingText(run, relative) ?: error("该结果不再对应当前文件，请重新扫描后定位")
                // 未打开文档仅由 IDE 弱缓存持有；准备结果保持其可达，直到 EDT 导航完成。
                Triple(file, document, text)
            }
            ApplicationManager.getApplication().invokeLater {
                if (!disposed && state.selectedTask === task && state.report === run) safe {
                    val (file, retainedDocument, text) = prepared.getOrThrow()
                    val document = FileDocumentManager.getInstance().getCachedDocument(file)
                    require(reportEligible(run) && file.isValid && document != null && document === retainedDocument &&
                        document.immutableCharSequence.toString() == text) { "输入已变化，请重新扫描后定位" }
                    OpenFileDescriptor(project, file, row.finding.getAsJsonObject("range").get("start").asInt).navigate(true)
                }
            }
        }
    }
    /** 用 DevEco MCP 查询定义/引用/调用方；结果位置只在工程内且可复验时跳转。 */
    fun symbolLocate(row: FindingRow, kind: String) = safe {
        require(kind in setOf("definition", "references", "callHierarchy")) { "未知符号查询" }
        val run = state.report ?: error("请选择当前报告")
        require(state.selectedTask?.archived != true) { "归档结果不能查询当前源码符号" }
        require(reportEligible(run)) { "输入已变化，请重新扫描后查询" }
        val file = row.finding.get("file")?.asString?.takeIf { it.isNotBlank() } ?: error("该发现没有可定位文件")
        val line = (row.finding.get("line")?.asInt ?: 1).coerceAtLeast(1) - 1
        val column = (row.finding.get("column")?.asInt ?: 1).coerceAtLeast(1) - 1
        val arguments = JsonObject().apply {
            addProperty("file", file); addProperty("line", line); addProperty("character", column)
            if (kind == "callHierarchy") { addProperty("direction", "incoming"); addProperty("depth", 1) }
        }
        val request = service.bridge.request("runtime", JsonObject().apply {
            addProperty("operation", "toolchain.execute"); addProperty("toolId", "symbol.$kind"); add("arguments", arguments)
        })
        request.result.orTimeout(90, TimeUnit.SECONDS).whenComplete { result, failure ->
            ApplicationManager.getApplication().invokeLater {
                if (disposed) return@invokeLater
                val tool = result?.getAsJsonObject("toolResult")
                val message = tool?.getAsJsonObject("error")?.get("message")?.asString
                    ?: failure?.cause?.message ?: failure?.message
                if (failure != null || tool == null) {
                    showError(message ?: WorkbenchText.text("符号查询失败", "Symbol lookup failed")); return@invokeLater
                }
                val status = tool.get("status")?.asString
                val data = tool.getAsJsonObject("data")
                val missing = data?.getAsJsonArray("missing")?.map { it.asString }.orEmpty().filter { it.isNotBlank() }
                if (status == "failed" || status == "cancelled") {
                    showError(WorkbenchText.text("符号查询不可用：", "Symbol lookup unavailable: ") +
                        (message ?: missing.firstOrNull()).orEmpty().take(200)); return@invokeLater
                }
                val locations = if (kind == "callHierarchy")
                    data?.getAsJsonArray("calls")?.mapNotNull { item ->
                        val call = item.asJsonObject
                        val target = call.get("from")?.takeIf { !it.isJsonNull }?.asJsonObject
                            ?: call.get("to")?.takeIf { !it.isJsonNull }?.asJsonObject ?: return@mapNotNull null
                        val start = target.getAsJsonObject("range")?.getAsJsonObject("start") ?: return@mapNotNull null
                        Triple(target.get("file").asString, start.get("line").asInt, start.get("character").asInt)
                    }.orEmpty()
                else data?.getAsJsonArray("locations")?.mapNotNull { item ->
                    val location = item.asJsonObject
                    val start = location.getAsJsonObject("range")?.getAsJsonObject("start") ?: return@mapNotNull null
                    Triple(location.get("file").asString, start.get("line").asInt, start.get("character").asInt)
                }.orEmpty()
                if (status != "completed" && missing.isNotEmpty()) showError(missing.first().take(300))
                // MCP may return absolute or SDK paths; only project-internal symbols are navigable.
                val distinct = locations.mapNotNull { (file, line, character) ->
                    projectRelative(file)?.let { Triple(it, line, character) }
                }.distinct()
                if (distinct.isEmpty()) {
                    if (status == "completed") showError(WorkbenchText.text(
                        "没有找到工程内可跳转的符号位置", "No project symbol location was returned"))
                    return@invokeLater
                }
                if (distinct.size == 1) { openSymbolLocation(distinct.first()); return@invokeLater }
                val labels = distinct.map { (file, line, character) -> "$file:${line + 1}:${character + 1}" }
                val choice = JOptionPane.showInputDialog(panel, WorkbenchText.text("选择要跳转的位置", "Choose a location"),
                    WorkbenchText.text(if (kind == "callHierarchy") "调用方" else "符号位置",
                        if (kind == "callHierarchy") "Callers" else "Symbol locations"),
                    JOptionPane.PLAIN_MESSAGE, null, labels.toTypedArray(), labels.first()) as? String
                distinct.getOrNull(labels.indexOf(choice))?.let(::openSymbolLocation)
            }
        }
    }
    private fun projectRelative(file: String): String? {
        val root = project.basePath ?: return null
        val candidate = runCatching { Path.of(file) }.getOrNull() ?: return null
        val relative = if (candidate.isAbsolute) runCatching { Path.of(root).relativize(candidate).toString() }.getOrNull()
            else file
        if (relative.isNullOrBlank() || Path.of(relative).isAbsolute) return null
        val normalized = relative.replace('\\', '/')
        return normalized.takeUnless { it == ".." || it.startsWith("../") }
    }
    private fun openSymbolLocation(location: Triple<String, Int, Int>) {
        val (file, line, character) = location
        val prepared = runCatching {
            val target = QualityInputFiles.guarded(Path.of(project.basePath!!), file)
            LocalFileSystem.getInstance().findFileByNioFile(target) ?: error("源文件不可用")
        }
        ApplicationManager.getApplication().invokeLater {
            val target = prepared.getOrNull()
            if (target == null) { showError(prepared.exceptionOrNull()?.message ?: "源文件不可用"); return@invokeLater }
            val document = FileDocumentManager.getInstance().getDocument(target)
            if (document == null) { showError("文件文档不可用"); return@invokeLater }
            val offset = StringUtil.lineColToOffset(document.text, line, character).let { if (it < 0) 0 else it }
            OpenFileDescriptor(project, target, offset).navigate(true)
        }
    }
    fun crashSource() = safe {
        val task = state.selectedTask ?: error("请选择当前 Crash 报告")
        val run = state.report ?: error("请选择当前 Crash 报告")
        crashSources.open(task, run)
    }
    fun associateCrashSource() = safe {
        crashSources.associate(state.selectedTask ?: error("请选择当前 Crash 报告"), state.report ?: error("请选择当前 Crash 报告"))
    }
    fun crashOpenPosition(file: String, line: Int, column: Int) = safe {
        val task = state.selectedTask ?: error("请选择当前 Crash 报告")
        val run = state.report ?: error("请选择当前 Crash 报告")
        crashSources.openPosition(task, run, file, line, column)
    }
    /** 选择工程内映射后重跑同一份日志；构建身份由 Core 重新核对。 */
    fun crashSymbols() = safe {
        val task = state.selectedTask ?: error("请选择当前 Crash 报告")
        val run = state.report ?: error("请选择当前 Crash 报告")
        require(!task.archived) { "归档报告不能重新分析" }
        val input = task.crashInput?.deepCopy() ?: error("历史任务缺少导入原件，请重新导入")
        val identity = run.getAsJsonObject("data")?.getAsJsonObject("importIdentity") ?: error("请重新分析以取得日志身份")
        val selection = SymbolPicker.choose(panel, project.basePath ?: error("工程路径不可用")) ?: return@safe
        input.addProperty("expectedImportHash", identity.get("contentHash").asString)
        input.add("symbols", JsonObject().apply {
            addProperty("map", selection.map)
            selection.identity?.let { addProperty("identity", it) }
            selection.nameCache?.let { addProperty("nameCache", it) }
        })
        launch { service.runTask(WorkbenchText.text("Crash 符号还原", "Symbolize crash"), "crash", input) }
    }
    fun exportReport() = safe {
        val run = state.report ?: state.selectedTask?.let { task ->
            task.runtimeResult?.let { response ->
                response.getAsJsonObject("toolResult")?.get("data")?.takeIf { it.isJsonObject && it.asJsonObject.has("taskType") }?.asJsonObject
                    ?: JsonObject().apply {
                        addProperty("taskType", "runtime"); addProperty("status", task.status)
                        add("response", response.deepCopy()); add("data", JsonObject().apply {
                            addProperty("markdown", task.runtimeReport?.markdown.orEmpty())
                        })
                    }
            }
        } ?: error("没有可导出的报告")
        val data = run.getAsJsonObject("data")
        exporter.exportRun(run, when {
            run.get("taskType")?.asString == "appgallery" -> arrayOf("json", "md", "sarif", "checklist")
            data?.has("html") == true -> arrayOf("json", "md", "html")
            else -> arrayOf("json", "md")
        })
    }
    fun exportDesignReview() = safe {
        val run = state.report ?: error("没有可导出的设计结果")
        require(run.get("taskType")?.asString == "design-review") { "当前结果不是设计审阅任务" }
        exporter.exportDesignReview(run)
    }
    fun previewDesignReview(run: JsonObject) {
        val html = run.getAsJsonObject("data")?.get("html")?.takeIf { it.isJsonPrimitive }?.asString ?: return showError("审阅报告不含 HTML")
        designHtmlPreview.open(WorkbenchText.text("QualLens · 设计审阅报告", "QualLens · Design review report"),
            listOf("index.html" to html))
    }
    fun previewDesignArtifact(artifact: JsonObject) {
        designHtmlPreview.openArtifact(WorkbenchText.text("QualLens · UI 设计预览", "QualLens · UI design preview"), artifact)
    }
    fun exportDesignArtifact(artifact: JsonObject) = safe {
        val relative = artifact.get("path")?.takeIf { it.isJsonPrimitive }?.asString ?: error("设计产物路径缺失")
        val hash = artifact.get("contentHash")?.takeIf { it.isJsonPrimitive }?.asString ?: error("设计产物哈希缺失")
        val bytes = artifact.get("bytes")?.takeIf { it.isJsonPrimitive }?.asLong ?: error("设计产物大小缺失")
        val root = Path.of(project.basePath ?: error("工程路径不可用")).toRealPath()
        require(relative.startsWith(".quallens/artifacts/") && !Path.of(relative).isAbsolute && relative.split('/').none { it == ".." }) {
            "只能导出 QualLens 受管设计产物"
        }
        val source = root.resolve(relative).normalize()
        require(bytes in 1..4 * 1024 * 1024 && source.startsWith(root.resolve(".quallens").resolve("artifacts")) && Files.isRegularFile(source) &&
            source.toRealPath() == source &&
            !Files.isSymbolicLink(source) && Files.size(source) == bytes) { "设计产物已失效，请重新生成" }
        val content = Files.readAllBytes(source)
        require(MessageDigest.getInstance("SHA-256").digest(content).joinToString("") { "%02x".format(it) } == hash) {
            "设计产物哈希不匹配，请重新生成"
        }
        val version = artifact.get("designVersion")?.takeIf { it.isJsonPrimitive }?.asInt?.takeIf { it > 0 }
        val name = source.fileName.toString()
        val suggested = version?.let { "${name.substringBeforeLast('.')}-v$it.${name.substringAfterLast('.')}" } ?: name
        val chooser = JFileChooser().apply { selectedFile = java.io.File(suggested) }
        if (chooser.showSaveDialog(panel) != JFileChooser.APPROVE_OPTION) return@safe
        val target = chooser.selectedFile.toPath().toAbsolutePath().normalize()
        require(target != source) { "请选择其他路径；受管设计产物不能覆盖" }
        if (Files.exists(target)) {
            require(Files.isRegularFile(target) && !Files.isSymbolicLink(target) && target.toRealPath() != source) {
                "所选路径不能用于覆盖导出"
            }
            if (JOptionPane.showConfirmDialog(panel, WorkbenchText.text(
                    "文件已存在，是否覆盖？", "This file exists. Replace it?"),
                    WorkbenchText.text("导出设计", "Export design"), JOptionPane.YES_NO_OPTION) != JOptionPane.YES_OPTION) return@safe
            Files.write(target, content, java.nio.file.StandardOpenOption.WRITE, java.nio.file.StandardOpenOption.TRUNCATE_EXISTING,
                java.nio.file.LinkOption.NOFOLLOW_LINKS)
        } else Files.write(target, content, java.nio.file.StandardOpenOption.CREATE_NEW, java.nio.file.StandardOpenOption.WRITE)
        JOptionPane.showMessageDialog(panel, WorkbenchText.text("已导出到：$target", "Exported to: $target"))
    }
    fun continueDesign(designId: String, pageId: String, pageTitle: String) {
        val designs = state.selectedTask?.result?.getAsJsonObject("data")?.getAsJsonArray("designs")
        val design = designs?.lastOrNull { it.isJsonObject && it.asJsonObject.get("designId")?.asString == designId }?.asJsonObject
        val title = design?.get("title")?.asString ?: WorkbenchText.text("UI 设计", "UI design")
        val version = design?.get("version")?.asInt ?: 1
        val draftText = panel.composer.command.text.trim()
        panel.composer.choose("/design")
        panel.composer.clearDraftText()
        val inherited = panel.composer.designOptions().apply {
            parentDesignId = designId; targetPageId = pageId; targetPageTitle = pageTitle
        }
        panel.composer.updateDesignOptions {
            it.parentDesignId = designId; it.targetPageId = pageId; it.targetPageTitle = pageTitle
        }
        panel.designBrief.startRevision(designId, pageId, pageTitle, title, version, inherited, draftText)
        panel.showPage("design-brief")
        panel.composer.setDesignBriefVisible(true)
        refresh()
        panel.designBrief.focusFirst()
    }
    /** 需求卡提交：复用既有模板文本与设计参数走 UI 设计会话，不新增后端字段。 */
    fun submitDesignBrief(draft: DesignBriefGuide.BriefDraft) {
        val options = draft.options.copy(devices = draft.options.devices.ifEmpty { mutableListOf("phone") }.toMutableList())
        if (options.targetPageId != null) {
            val prompt = draft.revisionText.trim()
            if (prompt.isEmpty()) {
                panel.designBrief.showValidation(listOf(WorkbenchText.text("修改要求", "what to change")))
                return
            }
            sendConversation(prompt, options)
            return
        }
        val missing = DesignBriefGuide.missing(draft.copy(options = options))
        if (missing.isNotEmpty()) {
            panel.designBrief.showValidation(missing)
            return
        }
        sendConversation(DesignBriefGuide.prompt(draft.copy(options = options)), options)
    }
    fun designBriefOptionsChanged(options: DesignComposerOptions) {
        panel.composer.updateDesignOptions {
            it.palette = options.palette; it.theme = options.theme; it.style = options.style
            it.devices = options.devices.toMutableList()
            it.scope = options.scope; it.pageType = options.pageType
        }
    }
    fun cancelDesignBrief() {
        newTask()
    }
    fun exportAssets() = safe {
        val run = state.report ?: error("没有可导出的发布素材")
        require(run.get("taskType")?.asString == "assets") { "当前结果不是发布素材任务" }
        exporter.exportAssets(run)
    }
    /** 文档页导出静态站点、机器清单与 Markdown，三者来自同一份文档报告。 */
    fun exportDocuments(run: JsonObject) = safe { exporter.exportDocuments(run) }
    private fun exportBundle() {
        val chooser = JFileChooser().apply { selectedFile = java.io.File("quallens-quality-0.3.0.zip") }
        if (chooser.showSaveDialog(panel) != JFileChooser.APPROVE_OPTION) return
        val target = chooser.selectedFile.toPath()
        ProgressManager.getInstance().run(object : Task.Backgroundable(project,
            WorkbenchText.text("正在导出接入包…", "Exporting integration bundle…"), false) {
            override fun run(indicator: ProgressIndicator) {
                indicator.isIndeterminate = true
                indicator.text = WorkbenchText.text("正在写入压缩包…", "Writing the archive…")
                val result = runCatching { BundleExporter.export(target) }
                ApplicationManager.getApplication().invokeLater {
                    if (!disposed) JOptionPane.showMessageDialog(panel, result.exceptionOrNull()?.message
                        ?: WorkbenchText.text("已导出质量接入包；解包运行 node restore.mjs 预览接入", "Integration bundle exported. Extract and run node restore.mjs to preview"))
                }
            }
        })
    }
    internal fun pageShown(route: String, firstEntry: Boolean) {
        when (route) {
            "result" -> updateFullResult()
            "docs" -> if (firstEntry) refreshDocsCard()
            "runtime-tools" -> if (firstEntry) refreshRuntimeToolsCard()
        }
        if (!firstEntry && route != "result" && route != "check-result") return
        // 检查摘要和全文只在可见时接收投影；切回时按报告身份回填，保留当前筛选和阅读位置。
        val prepared = preparedReport?.takeIf { it.report === state.report }
        if (prepared == null) renderTaskReport(state.selectedTask, null, route)
        else renderProjectedReport(state.selectedTask, prepared, route)
    }

    private fun updateFullResult() = panel.result.update(state, retries.containsKey(state.selectedTask), service.lastResult)
    private fun refreshDocsCard() {
        panel.docs.updateTask(service.tasks.lastOrNull { it.type == "docs" })
        panel.docs.refreshCompilationValidity(::reportEligible)
    }
    private fun refreshRuntimeToolsCard() = panel.runtimeTools.loading(
        service.tasks.any { it.type == "runtime" && it.status in setOf("queued", "running") })

    private fun renderProjectedReport(task: QualityTask?, view: ReportView, receivingPage: String? = null) {
        if (panel.page == "result" && (receivingPage == null || receivingPage == "result")) {
            panel.result.setReport(view)
            if (pendingEvidenceFor === view.report) {
                pendingEvidenceFor = null
                panel.result.showEvidence()
            }
        }
        renderTaskReport(task, view, receivingPage)
    }

    private fun renderTaskReport(task: QualityTask?, view: ReportView?, receivingPage: String? = null) {
        // 终态可以先于后台投影；首次进入先初始化占位和按钮状态，避免把待载入视作可操作。
        fun mounted(route: String) = (receivingPage == null || receivingPage == route) && panel.hasPage(route)
        when (view?.report?.get("taskType")?.asString ?: task?.type) {
            "scan" -> if (panel.page == "check-result" && mounted("check-result")) panel.updateCheckReport(task, view)
            "crash" -> if (mounted("fault-result")) panel.updateFaultReport(task, view, faultWarnings[task].orEmpty())
            "docs" -> if (mounted("docs")) panel.updateDocsReport(task, view)
            "appgallery" -> if (mounted("appgallery-result")) panel.appGalleryResult.setReport(task, view)
            "design-review" -> if (mounted("design-review-result")) panel.updateDesignReviewReport(task, view)
            "assets" -> if (mounted("assets-result")) panel.updateAssetsReport(task, view)
        }
    }

    private fun refresh() {
        if (!ApplicationManager.getApplication().isDispatchThread) {
            ApplicationManager.getApplication().invokeLater({ refresh() }, ModalityState.any())
            return
        }
        kitContextTask?.let { task ->
            if (task.status !in setOf("queued", "running")) {
                kitContextTask = null
                if (task.status == "completed" && state.selectedTask === task) ApplicationManager.getApplication().invokeLater {
                    if (!disposed && state.selectedTask === task && service.projectContext != null) safe { chooseKitModules() }
                }
            }
        }
        if (disposed) return
        inlineTask?.let { task ->
            if (task.status !in setOf("queued", "running")) {
                val message = if (task.status == "failed" || task.status == "incomplete") task.message else ""
                val show = inlineShowResult
                val feedback = inlineFeedback
                inlineTask = null; inlineApproval = null; inlineShowResult = false
                runtimePages.reloadIfPending()
                if (feedback) {
                    if (message.isNotBlank() && panel.page == "settings") panel.preferences.status(message)
                    else if (message.isNotBlank()) showError(message)
                    if (show) showInlineResult(task)
                }
            }
        }
        panel.bridge.text = when (service.bridge.state) {
            "stopped" -> "Core 未启动"
            "ready" -> "Core 就绪"
            "starting" -> "Core 连接中"
            "unavailable", "failed" -> "Core 不可用"
            else -> "Core ${service.bridge.state}"
        }
        val options = QualLensPreferences.get(project).state
        panel.bridge.text = WorkbenchText.localize(panel.bridge.text)
        panel.projectInfo(project.name, options.product)
        val file = state.selectedTask?.label?.takeIf { state.active } ?: reference?.file?.name ?: project.name
        panel.composer.update(state.active, WorkbenchText.localize(file), options,
            state.selectedTask?.type == "agent", service.modelSelectionPending() || state.selectedTask?.interaction?.sending == true ||
                state.active && state.selectedTask?.type == "agent" && state.selectedTask?.acceptedInput?.isDone == false,
            state.conversationUsage())
        if (panel.hasPage("runtime-tools")) refreshRuntimeToolsCard()
        diagnosticsDialog?.updateTools(WorkbenchText.localize(service.tools))
        runtimePages.reloadIfPending()
        if (service.configurationError.isNotEmpty()) {
            val message = WorkbenchText.text("共享配置未就绪：", "Shared settings unavailable: ") + service.configurationError
            if (panel.page == "settings") panel.preferences.status(message)
            diagnosticsDialog?.showStatus(message)
        }
        if (panel.hasPage("docs")) refreshDocsCard()
        evidenceReference?.let { if (state.report?.get("runId")?.asString != it.first || service.lastResult?.get("runId")?.asString != it.first)
            panel.composer.showReference(null, WorkbenchText.text("Evidence 已失效 · 请重选", "Stale Evidence · select again")) }
        val visibleTasks = service.tasks.asReversed().filter { it.type != "crash-compare" }
        panel.historyTasks(visibleTasks)
        panel.historyWarning(service.archiveWarning)
        // 返回首页会立即 refresh，不在报告渲染时重建不可见的最近任务列表。
        if (panel.page == "home") panel.updateHome(project.name, moduleLabel(), sdkLabel(), service.bridge.state, visibleTasks,
            if (service.bridge.state in setOf("failed", "unavailable")) service.tools else "",
            if (cliNoticeDismissed) null else service.environmentStatus, service.archiveReady)
        if (panel.page == "check-form") panel.updateCheckForm(checkScope, unsavedCount(), changedFiles().size)
        if (panel.page == "fault-form") panel.updateFaultForm(faultPath, faultKind, faultSize)
        if (panel.page == "appgallery-form") panel.appGalleryForm.update(options.activeModel() != null, service.uiState().aiAssist)
        if (panel.page == "settings") panel.updateSettingsGeneral(options, sdkLabel(), service.projectContext != null,
            service.uiState(), project.name)
        if (panel.page == "runtime") panel.updateRuntime(project.name, bundleName(), options.buildMode, options.debugKitRequest)
        panel.updateTitle(state.selectedTask)
        state.selectedTask?.let { task ->
            val runningKind = taskKind(task)
            if (runningKind != null && task.status !in setOf("queued", "running")) {
                panel.finishRun(runningKind)
                // 终态后复核导入副本与原件；只在后台核对一次。
                if (task.type == "crash") verifyFaultImport(task)
            }
            if (runningKind != null && panel.page == "$runningKind-running") {
                when (runningKind) {
                    "check" -> panel.checkRunning.update(task)
                    "fault" -> panel.faultRunning.update(task)
                    "docs" -> panel.docsRunning.update(task)
                    "appgallery" -> panel.appGalleryRunning.update(task)
                    "design-review" -> panel.designReviewRunning.update(task)
                    "assets" -> panel.assetsRunning.update(task)
                }
            }
        }
        if (panel.page == "result") updateFullResult()
        if (panel.hasPage("fault-result")) {
            val owner = state.selectedTask?.takeIf { it.type == "crash" }
            val comparison = owner?.let(::currentFaultComparison)
            panel.faultResult.updateComparison(owner?.reportId != null && faultImports[owner] != null,
                comparison?.task, owner != null && comparison == null && faultComparisons[owner] != null)
        }
        val report = state.report
        if (pendingEvidenceFor !== report) pendingEvidenceFor = null
        if (report == null) renderTaskReport(state.selectedTask, null)
        if (projected === report) return
        projected = report; projection?.cancel(true); val currentGeneration = ++generation
        if (report == null) return
        val task = state.selectedTask
        // 回首页只解除选择；再打开同一份报告时可同步恢复列表和筛选状态。
        preparedReport?.takeIf { it.report === report && task?.type == "scan" }?.let {
            renderProjectedReport(task, it)
            return
        }
        preparedReport = null
        projection = ApplicationManager.getApplication().executeOnPooledThread {
            val view = projectReport(report, task?.label ?: "QualLens")
            ApplicationManager.getApplication().invokeLater {
                if (!disposed && generation == currentGeneration && state.selectedTask === task && state.report === report) {
                    preparedReport = view
                    renderProjectedReport(task, view)
                    panel.updateTitle(task)
                }
            }
        }
    }
    private fun projectReport(report: JsonObject, title: String): ReportView {
        val sourceTexts = HashMap<String, String?>()
        val rows = report.getAsJsonArray("findings").mapIndexed { index, item ->
            val finding = item.asJsonObject; val path = finding.get("file").asString
            val text = if (sourceTexts.containsKey(path)) sourceTexts[path] else
                service.findingText(report, path).also { sourceTexts[path] = it }
            val location = if (text != null) {
                val offset = finding.getAsJsonObject("range").get("start").asInt.coerceIn(0, text.length)
                val line = text.substring(0, offset).count { it == '\n' } + 1
                val column = offset - text.lastIndexOf('\n', maxOf(0, offset - 1))
                "$path:$line:$column"
            } else "$path · ${WorkbenchText.text("位置需重新检查", "Rescan to locate")}"
            FindingRow(finding, index + 1, location)
        }
        val data = report.getAsJsonObject("data")
        // 检查正文已经按发现分页渲染；导出使用原报告，不需要在首屏之前拼接全文。
        if (report.get("taskType").asString == "scan") return ReportView(report, rows, "", EvidenceIndex.entries(report))
        val markdown = data?.get("markdown")?.asString?.let { text ->
            if (report.get("taskType").asString == "docs") text.replace("示例：unverified", "示例：尚未编译")
                .replace("示例：passed", "示例：编译通过").replace("示例：failed", "示例：编译失败")
                .replace("示例：unsupported", "示例：暂不支持编译")
            else text
        } ?: buildString {
            append("# $title\n\n状态：${report.get("status").asString}\n\n")
            if (report.get("taskType").asString == "integration") {
                append(startupText(data) + "\n\n")
                data.getAsJsonArray("files").forEach { item ->
                    val file = item.asJsonObject; val path = file.get("path").asString
                    append("## $path\n\n")
                    append("```\n${integrationText(file, "expectedText")}\n→\n${integrationText(file, "newText")}\n```\n\n")
                }
                append("冲突：${data.get("conflicts")}\n\n")
            }
            if (report.get("taskType").asString == "context" && data != null) {
                append("## 产品\n\n")
                data.getAsJsonArray("products")?.forEach { item ->
                    val product = item.asJsonObject
                    append("- ${product.get("name").asString} · 目标 API ${product.get("targetApi") ?: "未知"} · 兼容 API ${product.get("compatibleApi") ?: "未知"}\n")
                }
                append("\n## 模块\n\n")
                data.getAsJsonArray("modules")?.forEach { item ->
                    val module = item.asJsonObject
                    append("- ${module.get("name").asString} · ${module.get("type").asString} · ${module.get("path").asString}\n")
                }
                append("\n## 检查配置\n\n")
                data.getAsJsonObject("configuration")?.let {
                    append("最大嵌套：${it.get("maxDepth")}\n最大组件：${it.get("maxBuildComponents")}\n文档范围：${it.get("docsRoots")}\n提交策略：${it.get("commitPolicy")}\n\n")
                }
            }
            rows.forEach { append("## ${it.ordinal}. ${it.finding.get("message").asString}\n\n${it.location}\n\n${it.finding.get("suggestion").asString}\n\n") }
            append("# 完整性\n\n缺失：${report.getAsJsonArray("missing")}\n错误：${report.getAsJsonArray("errors")}")
        }
        return ReportView(report, rows, markdown, EvidenceIndex.entries(report))
    }
    override fun dispose() {
        // 动作通过工程服务定位工作台；释放后清空引用，避免动作继续拿到已销毁的实例。
        val registered = io.quallens.actions.QualLensWorkbenchService.getInstance(project)
        if (registered.controller === this) registered.controller = null
        diagnosticsDialog?.close(DialogWrapper.CANCEL_EXIT_CODE)
        diagnosticsDialog = null
        runtimePages.dispose()
        previews.dispose()
        designHtmlPreview.dispose()
        deviceRequest?.let { service.bridge.cancel(it.id) }
        deviceRequest = null; deviceLoading = false
        disposed = true; generation++; subscription?.close(); projection?.cancel(true); retries.clear()
        fileSearchGeneration++; fileLoadGeneration++
        fileSearch?.cancel(true); fileLoad?.cancel(true); panel.composer.dispose()
    }
}
