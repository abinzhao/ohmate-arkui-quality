package io.quallens.ui

import com.google.gson.JsonObject
import com.intellij.openapi.Disposable
import com.intellij.util.ui.JBUI
import io.quallens.service.QualityTask
import java.awt.*
import java.awt.event.ActionEvent
import java.awt.event.ComponentAdapter
import java.awt.event.ComponentEvent
import java.awt.event.KeyEvent
import javax.swing.*

/**
 * 原生工作台：宿主标题栏承载页面名称与返回；内容区只保留一个页面栈和固定输入区。
 * 主任务结果进入各自页面，历史与设置作为只读/配置页；高级能力仍从更多菜单进入。
 */
class WorkbenchPanel(private val controller: WorkbenchController) : JPanel(BorderLayout()) {
    private val deferredPages = LinkedHashMap<String, Lazy<JComponent>>()
    val composer: ComposerPanel = ComposerPanel(controller::submit, controller::findFiles, controller::referenceFile,
        controller::clearReference, controller::selectModel, controller::cancelTask,
        controller::projectMenu, controller::moreMenu, controller::importAttachment, controller::compactComposerContext)
    val home = TaskHomePanel(controller::homeTask, controller::selectTask, controller::reconnectCore, controller::showHistory,
        controller::openDiagnostics, controller::installCliLatest, controller::dismissCliNotice, controller::switchToManagedCli,
        controller::recheckCli)
    val checkForm by deferredPage("check-form") { CheckFormPanel(controller::startCheck, ::back) }
    val appGalleryForm by deferredPage("appgallery-form") {
        AppGalleryFormPanel(controller::startAppGallery, ::back, controller.projectPath, controller::captureScreenshots)
    }
    val appGalleryRunning by deferredPage("appgallery-running") { RunProgressPanel("appgallery", controller::stopCurrent, ::back) }
    val appGalleryResult by deferredPage("appgallery-result") {
        AppGalleryResultPanel(controller::openFinding, controller::exportReport, controller::openAppGalleryForm,
            controller::showFullReport, ::back, controller::openAssetsFormFromAppGallery)
    }
    val designReviewRunning by deferredPage("design-review-running") { RunProgressPanel("design-review", controller::stopCurrent, ::back) }
    val designReviewResult by deferredPage("design-review-result") {
        DesignReviewPanel(controller::exportDesignReview, controller::previewDesignReview, ::back,
            controller::navigateFinding, controller::repeatDesignPreview)
    }
    val assetsForm: AssetsFormPanel by deferredPage("assets-form") {
        AssetsFormPanel(controller::startAssets, controller::captureAssets, ::back)
    }
    val assetsRunning by deferredPage("assets-running") { RunProgressPanel("assets", controller::stopCurrent, ::back) }
    val assetsResult by deferredPage("assets-result") { AssetsResultPanel(controller::exportAssets, ::back, controller.projectPath) }
    val checkRunning by deferredPage("check-running") { RunProgressPanel("check", controller::stopCurrent, ::back) }
    val checkResult: CheckResultPanel by deferredPage("check-result") {
        CheckResultPanel(controller::openFinding, controller::exportReport, controller::recheck, ::back,
            controller::showFullReport, controller::openImpact, controller::compareScan)
    }
    val checkDetail by deferredPage("check-detail") {
        FindingDetailPanel(::back, controller::navigateFinding, controller::copyFinding,
            controller::addFindingContext, controller::explainFinding, controller::openFindingSource,
            controller::applyFindingFix, controller::symbolLocate)
    }
    val faultForm by deferredPage("fault-form") {
        FaultFormPanel(controller::chooseFaultFile, controller::startFault, ::back, controller::faultSelected)
    }
    val faultRunning by deferredPage("fault-running") { RunProgressPanel("fault", controller::stopCurrent, ::back) }
    val faultResult by deferredPage("fault-result") {
        FaultResultPanel(controller::openHarHint, controller::crashSource, controller::exportReport,
            controller::supplementFault, ::back, controller::showFullReport, controller::retryFault, controller::associateCrashSource,
            controller::crashOpenPosition, controller::crashSymbols, controller::showModelSettings, controller::deviceLogs,
            controller::openTool, controller::supplementFreezeProof,
            { controller.openFaultForm(); controller.chooseFaultFile() },
            controller::startFaultComparison, controller::cancelFaultComparison, controller::exportFaultComparison,
            controller::decideFaultComparison)
    }
    val docs: DocsPanel by deferredPage("docs") {
        DocsPanel(controller::startDocs, controller::exportDocuments, controller::previewComponentFromReport,
            controller::previewDocument, controller::copyText, controller::verifyDocumentExample) { updateTitle(controller.state.selectedTask) }
    }
    val docsRunning by deferredPage("docs-running") { RunProgressPanel("docs", controller::stopCurrent, ::back) }
    val runtime: RuntimePanel by deferredPage("runtime") {
        RuntimePanel(controller::openHarHint, controller::buildProjectAction, controller::deviceLogs,
            controller::refreshRuntimeDevices, controller::updateBuildMode, controller::updateDebugKitRequest)
    }
    val history by deferredPage("history") { HistoryPanel(controller::selectTask, controller::refreshHistory) }
    val designBrief by deferredPage("design-brief") {
        DesignBriefPanel(controller::submitDesignBrief, controller::designBriefOptionsChanged, controller::cancelDesignBrief)
    }
    /** 高级结果页：对话、工程配置、接入、构建与工具任务继续复用完整报告与审批能力。 */
    val result: TaskResultPanel by deferredPage("result") {
        TaskResultPanel(controller::navigateFinding, controller::retryTask, controller::exportReport,
            controller::applyPlan, controller::crashSource, controller::decide, controller::referenceEvidence,
            controller::associateCrashSource, controller::reportEligible, controller::showModelSettings,
            controller::previewDesignArtifact, controller::continueDesign, controller::exportDesignArtifact,
            controller::openNativeComponent, controller::reviewDesignContract, controller::symbolLocate)
    }
    val preferences: PreferencesPanel by deferredPage("settings") {
        PreferencesPanel(controller::saveSettings, controller::settingsTool, controller::probeModel,
            controller::updateSetting, controller::setDefaultScope, controller::setReportRetention, controller::clearLocalRecords,
            controller::resetUiSettings, controller::skills, controller::applySkills, controller::undoMemory, controller::modelSettings).apply {
            onViewDefaultRules = controller::viewDefaultRules
        }
    }
    val runtimeTools: RuntimeToolsPanel by deferredPage("runtime-tools") { RuntimeToolsPanel(controller::runtimeQuery, controller.projectPath) }
    val evolution: EvolutionPanel by deferredPage("evolution") { EvolutionPanel(controller::runtimeQuery) }
    val bridge = WorkbenchStyles.label(WorkbenchText.localize("Core 未启动"), -4).apply {
        name = "quallens.bridge"; foreground = WorkbenchStyles.tertiary
    }
    private val backgroundText = WorkbenchStyles.label("", -2)
    private val backgroundTask = WorkbenchStyles.quiet(WorkbenchStyles.button(
        WorkbenchText.text("返回当前任务", "Return to task"), "quallens.background-task", controller::showCurrentTask))
    private val backgroundBanner = object : JPanel(BorderLayout(JBUI.scale(8), 0)) {
        override fun paintComponent(g: Graphics) { g.color = WorkbenchStyles.selection; g.fillRect(0, 0, width, height) }
    }.apply {
        isOpaque = false; isVisible = false; border = JBUI.Borders.empty(4, 12, 4, 8)
        add(backgroundText, BorderLayout.CENTER); add(backgroundTask, BorderLayout.EAST)
    }
    private val pages = object : VisibleCardPanel() {
        override fun getPreferredSize(): Dimension = super.getPreferredSize()
    }.apply { isOpaque = false; background = WorkbenchStyles.canvas }
    private val composerHost = JPanel(BorderLayout()).apply {
        name = "quallens.composer-host"; isOpaque = false
        border = JBUI.Borders.empty(4, 12, 12, 12)
        add(composer, BorderLayout.CENTER)
    }
    private data class BackEntry(val page: String, val task: QualityTask?)
    private val stack = ArrayList<BackEntry>()
    private var published: List<Any?>? = null
    var navigationListener: ((String) -> Unit)? = null
        set(value) { field = value; published = null; publish() }
    var title = "QualLens"
        private set
    var page = "home"
        private set

    init {
        name = "quallens.workbench"; background = WorkbenchStyles.canvas
        minimumSize = JBUI.size(WorkbenchTokens.minimumWidth, 360)
        pages.add(home, "home")
        add(backgroundBanner, BorderLayout.NORTH)
        add(pages, BorderLayout.CENTER)
        add(composerHost, BorderLayout.SOUTH)
        pages.addComponentListener(object : ComponentAdapter() {
            override fun componentResized(e: ComponentEvent) { publish() }
        })
        getInputMap(WHEN_ANCESTOR_OF_FOCUSED_COMPONENT).put(KeyStroke.getKeyStroke(KeyEvent.VK_ESCAPE, 0), "quallens.back")
        actionMap.put("quallens.back", object : AbstractAction() {
            override fun actionPerformed(e: ActionEvent) { back() }
        })
        navigate("home", false)
    }

    // 首次进入或收到该页的显式输入时才创建；留在卡片容器中保留表单与页面状态。
    private fun <T : JComponent> deferredPage(route: String, create: () -> T): Lazy<T> {
        val component = lazy { create().also { pages.add(it, route) } }
        check(deferredPages.put(route, component) == null) { "重复工作台页面：$route" }
        return component
    }
    internal fun hasPage(route: String): Boolean = route == "home" || deferredPages[route]?.isInitialized() == true

    fun toggleHistory() {
        if (page == "history") back() else showPage("history")
    }
    fun historyVisible() = page == "history"
    fun closeHistory(): Boolean = false

    fun showPage(next: String, previousTask: QualityTask? = controller.state.selectedTask) {
        if (next == page) return
        if (next == "home") stack.clear()
        else stack.add(BackEntry(page, previousTask))
        navigate(next, false)
    }

    /** 任务开始时清空栈，并让返回回到输入表单，而不是运行页。 */
    fun beginRun(kind: String) {
        stack.clear()
        stack.add(BackEntry(if (kind == "docs") "docs" else if (kind == "design-review") "home" else "$kind-form",
            controller.state.selectedTask))
        navigate("$kind-running", false)
    }

    /** 终态自动切换只替换当前运行页；用户离开后不强制跳转。 */
    fun finishRun(kind: String) {
        if (page != "$kind-running") return
        navigate(if (kind == "docs") "docs" else "$kind-result", false)
    }

    fun canGoBack() = page != "home"
    fun showsTaskPage() = page.endsWith("-running") || page.endsWith("-result") || page == "result" || page == "conversation"
    fun back(): Boolean {
        if (page == "docs" && docs.closeDetail()) { publish(); return true }
        if (page == "home") return false
        if (!controller.leavePage(page)) return true
        var previous = stack.removeLastOrNull() ?: BackEntry("home", null)
        var task = controller.resolveNavigationTask(previous.task)
        while (previous.task?.archived == true && task == null &&
            (previous.page.endsWith("-result") || previous.page == "result" || previous.page == "check-detail" ||
                previous.page == "docs" && previous.task?.type == "docs")) {
            previous = stack.removeLastOrNull() ?: BackEntry("home", null)
            task = controller.resolveNavigationTask(previous.task)
        }
        controller.restoreNavigationTask(task)
        navigate(previous.page, false)
        controller.refreshAfterBack()
        if (composerHost.isVisible) composer.command.requestFocusInWindow()
        return true
    }

    private fun navigate(next: String, clearStack: Boolean) {
        if (clearStack) stack.clear()
        if (page != next) controller.pageChanging(page)
        composer.dispose()
        val firstEntry = !hasPage(next)
        deferredPages[next]?.value
        page = next
        (pages.layout as CardLayout).show(pages, next)
        composerHost.isVisible = next in setOf("home", "check-result", "fault-result", "appgallery-result", "design-review-result", "assets-result", "history", "result", "design-brief")
        composer.setDesignBriefVisible(next == "design-brief")
        if (firstEntry) controller.pageCreated(next)
        updateTitle(controller.state.selectedTask)
        refreshLayout()
    }

    fun updateHome(projectName: String, module: String, sdk: String, bridgeState: String, tasks: List<QualityTask>,
                   detail: String = "", cliStatus: JsonObject? = null, archiveReady: Boolean = true) {
        home.update(projectName, module, sdk, bridgeState, tasks, detail, cliStatus, archiveReady)
    }

    fun updateCheckForm(scope: String, unsaved: Int, changed: Int) {
        checkForm.update(scope, unsaved, changed)
    }

    fun updateSettingsGeneral(options: io.quallens.service.QualLensPreferences.Options, sdk: String, configured: Boolean,
                              ui: io.quallens.service.UiPreferences.Options, projectName: String) {
        preferences.updateGeneral(options, sdk, configured, ui, projectName)
    }

    fun updateRuntime(projectName: String, bundle: String, buildMode: String, debugKitRequest: String) {
        runtime.update(projectName, bundle, buildMode, debugKitRequest)
    }

    fun updateFaultForm(path: String?, kind: String, size: Long) {
        faultForm.update(path, kind, size)
    }

    fun updateCheckReport(task: QualityTask?, report: ReportView?) = checkResult.setReport(task, report)
    fun updateFaultReport(task: QualityTask?, report: ReportView?, warning: String = "") =
        faultResult.setReport(task, report, warning)
    fun updateDocsReport(task: QualityTask?, report: ReportView?) = docs.setReport(task, report)
    fun updateDesignReviewReport(task: QualityTask?, report: ReportView?) = designReviewResult.setReport(task, report)
    fun updateAssetsReport(task: QualityTask?, report: ReportView?) = assetsResult.setReport(task, report)
    fun showFinding(row: FindingRow, task: QualityTask?) = checkDetail.show(row, task)

    fun historyTasks(tasks: List<QualityTask>) {
        if (hasPage("history")) history.update(tasks)
        val active = tasks.firstOrNull { !it.automatic && it.status in setOf("queued", "running") }
        backgroundBanner.isVisible = active != null && active !== controller.state.selectedTask
        backgroundText.text = WorkbenchText.text("后台任务正在执行", "A task is running in the background")
        backgroundTask.toolTipText = active?.label
    }
    fun historyWarning(message: String) { if (hasPage("history")) history.warning(message) }
    fun historyTrend(report: JsonObject?, loading: Boolean = false) = history.updateTrend(report, loading)
    fun historyTrendUnavailable(message: String) = history.trendUnavailable(message)
    fun themeChanged() {
        if (hasPage("result")) result.themeChanged()
        if (hasPage("docs")) docs.themeChanged()
        if (hasPage("design-review-result")) designReviewResult.themeChanged()
        if (hasPage("assets-result")) assetsResult.themeChanged()
        pages.components.forEach { it.repaint() }
        pages.revalidate(); pages.repaint(); repaint()
    }
    private var projectIdentity = ""
    /** 输入区范围 chip 展示当前工程与产品，避免多工程窗口无法确认归属。 */
    fun projectInfo(name: String, product: String) {
        val next = listOf(name, product).filter { it.isNotBlank() }.joinToString(" · ")
        if (next == projectIdentity) return
        projectIdentity = next
        composer.setProjectIdentity(next)
    }
    fun showError(message: String) {
        if (message.isBlank()) { composer.showError(null); return }
        if (composerHost.isVisible) composer.showError(message)
        else JOptionPane.showMessageDialog(this, message, "QualLens", JOptionPane.WARNING_MESSAGE)
    }

    fun updateTitle(task: QualityTask?) {
        title = when (page) {
            "check-form", "check-running" -> WorkbenchText.text("检查代码", "Check code")
            "appgallery-form", "appgallery-running" -> WorkbenchText.text("上架审核", "AppGallery review")
            "appgallery-result" -> WorkbenchText.text("审核预检结果", "Review results")
            "design-review-running" -> WorkbenchText.text("设计审阅", "Design review")
            "design-review-result" -> WorkbenchText.text("设计审阅报告", "Design review report")
            "assets-form", "assets-running" -> WorkbenchText.text("发布素材", "Release assets")
            "assets-result" -> WorkbenchText.text("发布素材", "Release assets")
            "check-result" -> WorkbenchText.text("检查结果", "Check results")
            "check-detail" -> WorkbenchText.text("问题详情", "Finding details")
            "fault-form", "fault-running" -> WorkbenchText.text("分析故障", "Analyze a fault")
            "fault-result" -> WorkbenchText.text("故障分析结果", "Fault analysis results")
            "docs" -> docs.detailName ?: WorkbenchText.text("组件/方法文档", "Component/method docs")
            "docs-running" -> WorkbenchText.text("组件/方法文档", "Component/method docs")
            "runtime" -> WorkbenchText.text("运行与调试", "Run and debug")
            "history" -> WorkbenchText.text("历史报告", "History")
            "design-brief" -> WorkbenchText.text("UI 设计", "UI design")
            "settings" -> WorkbenchText.text("设置", "Settings")
            "runtime-tools" -> WorkbenchText.text("分析与工具", "Analysis & tools")
            "evolution" -> WorkbenchText.text("改进候选", "Improvement candidates")
            "result" -> task?.label?.let(WorkbenchText::localize) ?: "QualLens"
            else -> "QualLens"
        }
        publish()
    }

    private fun publish() {
        val state = listOf(title, page, canGoBack(), historyVisible(), if (page == "docs") docs.detailName else null)
        if (state == published) return
        published = state; navigationListener?.invoke(title)
    }

    private fun refreshLayout() { pages.revalidate(); revalidate(); repaint(); publish() }
}
