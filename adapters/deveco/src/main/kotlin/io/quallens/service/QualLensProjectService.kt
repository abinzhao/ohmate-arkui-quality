package io.quallens.service

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ModalityState
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.components.Service
import com.intellij.notification.NotificationAction
import com.intellij.notification.NotificationGroupManager
import com.intellij.notification.NotificationType
import com.intellij.openapi.wm.ToolWindowManager
import com.intellij.openapi.editor.EditorFactory
import com.intellij.openapi.editor.event.DocumentEvent
import com.intellij.openapi.editor.event.DocumentListener
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.FileEditorManagerListener
import com.intellij.openapi.project.Project
import com.intellij.openapi.startup.ProjectActivity
import com.intellij.openapi.vfs.AsyncFileListener
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.openapi.vfs.VFileProperty
import com.intellij.openapi.vfs.VirtualFileManager
import com.intellij.openapi.vfs.newvfs.BulkFileListener
import com.intellij.openapi.vfs.newvfs.events.VFileContentChangeEvent
import com.intellij.openapi.vfs.newvfs.events.VFileEvent
import com.intellij.openapi.vfs.newvfs.events.VFileMoveEvent
import com.intellij.openapi.vfs.newvfs.events.VFilePropertyChangeEvent
import com.intellij.psi.PsiManager
import com.intellij.psi.ExternalChangeActionUtil
import com.intellij.codeInsight.daemon.DaemonCodeAnalyzer
import io.quallens.bridge.CoreBridgeClient
import io.quallens.bridge.BridgeRequest
import io.quallens.bridge.Protocol
import io.quallens.actions.QualLensWorkbenchService
import io.quallens.ui.WorkbenchText
import java.io.IOException
import java.nio.file.FileVisitResult
import java.nio.file.Path
import java.nio.file.Files
import java.nio.file.SimpleFileVisitor
import java.nio.file.attribute.BasicFileAttributes
import java.util.concurrent.*
import java.util.concurrent.atomic.AtomicLong

private val MANAGED_EXAMPLE = Regex("^QualLens_.*\\.ets$")

internal class SettingsSaveFailure(val receipt: JsonObject, val confirmed: QualLensPreferences.Options?, detail: String) :
    IllegalStateException(run {
        fun label(key: String) = when (receipt.get(key)?.asString) {
            "saved" -> WorkbenchText.text("已保存", "saved")
            "unchanged" -> WorkbenchText.text("未改动", "unchanged")
            "notAttempted" -> WorkbenchText.text("未提交", "not attempted")
            "conflict" -> WorkbenchText.text("冲突，未保存", "conflict, not saved")
            else -> WorkbenchText.text("未确认", "unconfirmed")
        }
        WorkbenchText.text("工程：${label("project")}；全局：${label("global")}。请重新载入并比较。",
            "Project: ${label("project")}; global: ${label("global")}. Reload and compare.") + " " + detail
    })

data class Snapshot(val file: VirtualFile, val relative: String, val revision: Long, val text: String, val hash: String,
                    val identity: InputIdentity)
data class CachedResult(val snapshot: Snapshot, val run: JsonObject, val projectSources: Long? = null,
                        val projectDependencies: Long? = null)

/** 构造不扫描；初始化监听后，只在文档变化或明确用户任务时请求分析。 */
@Service(Service.Level.PROJECT)
class QualLensProjectService(private val project: Project) : Disposable {
    val projectRoot: Path get() = Path.of(project.basePath ?: ".")
    val bridge = CoreBridgeClient(project.basePath ?: ".")
    val cache = ConcurrentHashMap<String, CachedResult>()
    val tasks = TaskHistory()
    private val listeners = CopyOnWriteArrayList<() -> Unit>()
    private val scheduler = ScheduledThreadPoolExecutor(1) { r -> Thread(r, "QualLens-debounce").apply { isDaemon = true } }
        .apply { removeOnCancelPolicy = true }
    private val workers = ThreadPoolExecutor(2, 2, 0, TimeUnit.MILLISECONDS, ArrayBlockingQueue(16),
        ThreadFactory { r -> Thread(r, "QualLens-background").apply { isDaemon = true } }, ThreadPoolExecutor.AbortPolicy())
    private val epoch = AtomicLong()
    private val sourceEpoch = AtomicLong()
    private val dependencyEpoch = AtomicLong()
    private val dependencyLocks = ConcurrentHashMap<String, String>()
    private val docsEpoch = AtomicLong()
    private val waiting = ConcurrentHashMap<String, ScheduledFuture<*>>()
    private val running = ConcurrentHashMap<String, QualityTask>()
    @Volatile private var initialized = false
    @Volatile private var disposed = false
    @Volatile private var modelSelection: CompletableFuture<QualLensPreferences.Options>? = null
    fun modelSelectionPending(): Boolean = modelSelection?.isDone == false
    private var applyingIntegration: QualityTask? = null
    @Volatile var lastResult: JsonObject? = null
    @Volatile var automatic = false
    @Volatile var configurationError = ""; private set
    private val archive = ReportArchive(Path.of(project.basePath ?: "."))
    private val uiPreferences = UiPreferences(Path.of(project.basePath ?: "."))
    @Volatile var archiveWarning = ""
    @Volatile var archiveReady = false
        private set
    fun uiState(): UiPreferences.Options = uiPreferences.state
    fun uiWarning(): String = uiPreferences.warning
    fun updateUi(options: UiPreferences.Options): UiPreferences.Options {
        val next = uiPreferences.update(options)
        runCatching {
            archive.pruneOlderThan(next.reportRetentionDays)
            val kept = archive.loadTasks().mapNotNull { it.reportId }.toSet()
            tasks.removeAll { task -> task.archived && task.reportId !in kept }
        }.onFailure { archiveWarning = "报告清理失败：${it.message ?: it.javaClass.simpleName}" }
        noteRejectedArchive()
        notifyUi()
        return next
    }
    /** 旧版本/损坏归档被跳过时在历史页给出提示，不静默丢历史。 */
    private fun noteRejectedArchive() {
        val notice = archive.rejectedNotice()
        if (notice.isNotBlank() && !archiveWarning.contains(notice))
            archiveWarning = listOf(archiveWarning, notice).filter { it.isNotBlank() }.joinToString("；")
    }
    fun resetUi(): UiPreferences.Options = updateUi(UiPreferences.Options())
    fun clearLocalReports(): Int {
        var removed = archive.clear()
        removed += clearAnalysisCache()
        tasks.removeAll { it.archived }
        notifyUi()
        return removed
    }
    /** 只清理受管分析缓存；不删除源码、配置、记忆、规则、线程日志或用户文件。 */
    private fun clearAnalysisCache(): Int {
        val directory = Path.of(project.basePath ?: ".").resolve(".quallens/analysis")
        if (!java.nio.file.Files.isDirectory(directory, java.nio.file.LinkOption.NOFOLLOW_LINKS)) return 0
        var removed = 0
        runCatching {
            java.nio.file.Files.list(directory).use { files ->
                files.filter { java.nio.file.Files.isRegularFile(it, java.nio.file.LinkOption.NOFOLLOW_LINKS) }
                    .forEach { if (java.nio.file.Files.deleteIfExists(it)) removed += 1 }
            }
        }
        return removed
    }
    @Volatile var projectContext: JsonObject? = null
        private set
    @Volatile var moduleScope: JsonObject? = null
        private set
    @Volatile var tools = "正在自动识别本机工具…"
        private set
    @Volatile var environmentStatus: JsonObject? = null
        private set
    private var discovery: Future<*>? = null
    private var environmentJob: Future<*>? = null
    private var environmentResult: CompletableFuture<Boolean>? = null
    private var environmentGeneration = 0L
    private var toolGeneration = 0L
    /** This host action remains usable while Bridge cannot start because Node is absent. */
    fun prepareEnvironment(offline: Path?): CompletableFuture<Boolean> {
        check(environmentJob?.isDone != false) { "诊断环境正在配置" }
        val result = CompletableFuture<Boolean>()
        environmentResult = result
        val current = ++environmentGeneration
        toolGeneration++
        discovery?.cancel(true)
        tools = "正在检测诊断依赖；必要时准备受管Node…"; notifyUi()
        environmentJob = workers.submit {
            try {
                val node = AgentConfigCodec.bootstrapNode(Path.of(project.basePath ?: "."))
                bridge.configuredNode = node
                try { ToolDiscovery.node(node) }
                catch (failure: IllegalStateException) {
                    // An explicit broken choice is actionable configuration, not permission to replace it.
                    if (node.isNotEmpty() || System.getProperty("quallens.node") != null || System.getenv("QUALLENS_NODE") != null ||
                        !failure.message.orEmpty().startsWith("找不到 Node")) throw failure
                    NodeBootstrap.install(offline = offline, progress = { message ->
                        if (!disposed && current == environmentGeneration) { tools = message; notifyUi() }
                    })
                }
                check(!Thread.currentThread().isInterrupted && !disposed && current == environmentGeneration) { "配置已取消" }
                if (bridge.state == "failed") bridge.retry()
                refreshPreferences().get(30, TimeUnit.SECONDS)
                val request = bridge.request("runtime", JsonObject().apply {
                    addProperty("operation", "toolchain.execute"); addProperty("toolId", "toolchain.environment")
                })
                val ready = try {
                    val tool = request.result.get(60, TimeUnit.SECONDS).getAsJsonObject("toolResult")
                    check(tool.get("status").asString == "completed") { tool.getAsJsonObject("error")?.get("message")?.asString ?: "环境检测未完成" }
                    val data = tool.getAsJsonObject("data")
                    environmentStatus = data
                    data.get("ready").asBoolean
                } finally { if (!request.result.isDone) bridge.cancel(request.id) }
                check(!Thread.currentThread().isInterrupted && !disposed && current == environmentGeneration) { "配置已取消" }
                tools = if (ready) "兼容的Node、DevEco CLI和文档包已就绪，已复用现有依赖。" else "依赖待补齐；请审阅安装授权。"
                result.complete(ready)
            } catch (failure: Exception) {
                if (!disposed && current == environmentGeneration) tools = failure.cause?.message ?: failure.message ?: "环境准备失败"
                result.completeExceptionally(failure)
            } finally { notifyUi() }
        }
        return result
    }
    fun cancelEnvironment() {
        toolGeneration++; environmentGeneration++; environmentJob?.cancel(true)
        environmentResult?.completeExceptionally(CancellationException("诊断环境配置已取消"))
        tools = "环境引导已取消；已激活版本保留。"; notifyUi()
    }
    fun discoverTools(nodePath: String = QualLensPreferences.get(project).state.nodePath) {
        val current = ++toolGeneration
        discovery?.cancel(true); tools = "正在识别本机工具链…"; notifyUi()
        bridge.configuredNode = nodePath
        discovery = workers.submit {
            val result = runCatching {
                val request = bridge.request("runtime", JsonObject().apply {
                    addProperty("operation", "toolchain.execute"); addProperty("toolId", "toolchain.doctor")
                })
                try {
                    val result = request.result.get(45, TimeUnit.SECONDS).getAsJsonObject("toolResult")
                    check(result.get("status").asString == "completed") {
                        result.getAsJsonObject("error")?.get("message")?.asString ?: "工具发现未完成"
                    }
                    val data = result.getAsJsonObject("data")
                    data.getAsJsonObject("tools").entrySet().joinToString("\n") { (name, entry) ->
                        val tool = entry.asJsonObject
                        "$name ${tool.get("version").asString} · ${tool.get("realPath").asString}"
                    } + "\n" + data.getAsJsonArray("missing").joinToString("；") { it.asString }
                } finally { if (!request.result.isDone) bridge.cancel(request.id) }
            }.getOrElse { it.message ?: "工具识别失败" }
            ApplicationManager.getApplication().invokeLater {
                if (!disposed && current == toolGeneration) { tools = result; notifyUi() }
            }
        }
    }
    /** Fast environment status: installed version, latest version and whether an update is available. */
    fun refreshEnvironmentStatus() {
        runCatching {
            workers.submit {
                val status = runCatching {
                    val request = bridge.request("runtime", JsonObject().apply {
                        addProperty("operation", "toolchain.execute"); addProperty("toolId", "toolchain.environment")
                    })
                    try {
                        val tool = request.result.get(30, TimeUnit.SECONDS).getAsJsonObject("toolResult")
                        check(tool.get("status").asString == "completed") {
                            tool.getAsJsonObject("error")?.get("message")?.asString ?: "环境检测未完成"
                        }
                        tool.getAsJsonObject("data")
                    } finally { if (!request.result.isDone) bridge.cancel(request.id) }
                }
                ApplicationManager.getApplication().invokeLater {
                    if (!disposed) { environmentStatus = status.getOrNull(); notifyUi() }
                }
            }
        }
    }
    fun connectCore(retry: Boolean = true) {
        if (retry) bridge.retry()
        bridge.connect().whenComplete { _, failure ->
            if (!disposed) {
                if (failure != null) tools = failure.cause?.message ?: failure.message ?: "Core 连接失败"
                notifyUi()
            }
        }
        notifyUi()
    }

    fun initialize() {
        if (initialized || disposed) return
        initialized = true
        workers.submit {
            rememberDependencyLock("oh-package-lock.json5")
            runCatching { bridge.configuredNode = AgentConfigCodec.bootstrapNode(Path.of(project.basePath ?: ".")) }
                .onSuccess { refreshPreferences().whenComplete { _, _ -> discoverTools(); refreshEnvironmentStatus() } }
                .onFailure { configurationError = it.message ?: "配置加载失败"; notifyUi() }
        }
        EditorFactory.getInstance().eventMulticaster.addDocumentListener(object : DocumentListener {
            override fun documentChanged(event: DocumentEvent) {
                val file = FileDocumentManager.getInstance().getFile(event.document) ?: return
                // The editor multicaster is application-wide, including other open projects.
                if (!projectInput(file.path)) return
                when {
                    QualityInputFiles.docsProfile(file.path) -> docsInputsChanged()
                    configurationFile(file) -> configurationChanged(ExternalChangeActionUtil.isExternalDocumentChangeInProgress())
                    QualityInputFiles.dependencies(file.path) -> {
                        // 外部重载由 VFS 统一核对；用户在编辑器中实际修改仍立即失效。
                        if (!ExternalChangeActionUtil.isExternalDocumentChangeInProgress()) dependencyInputsChanged()
                    }
                    QualityInputFiles.source(file.path) -> invalidate(file)
                }
            }
        }, this)
        project.messageBus.connect(this).subscribe(FileEditorManagerListener.FILE_EDITOR_MANAGER, object : FileEditorManagerListener {
            override fun fileOpened(source: FileEditorManager, file: VirtualFile) { schedule(file) }
        })
        VirtualFileManager.getInstance().addAsyncFileListener(::prepareDependencyRefresh, this)
        project.messageBus.connect(this).subscribe(VirtualFileManager.VFS_CHANGES, object : BulkFileListener {
            override fun before(events: List<VFileEvent>) {
                val relevant = events.filter { projectInput(it.path) }
                if (relevant.any { QualityInputFiles.docsProfile(it.path) }) docsInputsChanged()
                if (relevant.any { QualityInputFiles.relevant(it.path) || it.file?.isDirectory == true })
                    configurationChanged(relevant.all { it.isFromRefresh })
                // 只让源码或无法定位文件的变化失效；导出报告等产物写入工程时不应使当前报告失效。
                else relevant.filter { !QualityInputFiles.dependencies(it.path) && (it.file == null || QualityInputFiles.source(it.path)) }
                    .forEach { event -> event.file?.let(::invalidate) ?: sourceEpoch.incrementAndGet() }
            }
        })
        FileEditorManager.getInstance(project).openFiles.forEach(::schedule)
        refreshArchives(prune = true)
    }
    private val archiveLoading = java.util.concurrent.atomic.AtomicBoolean(false)
    fun refreshArchives(prune: Boolean = false) {
        if (disposed || !archiveLoading.compareAndSet(false, true)) return
        try {
            workers.submit {
                try {
                    if (prune) runCatching { archive.pruneOlderThan(uiPreferences.state.reportRetentionDays) }
                        .onFailure { archiveWarning = "报告清理失败：${it.message ?: it.javaClass.simpleName}" }
                    tasks.replaceArchives(archive.loadTasks().asReversed())
                    noteRejectedArchive()
                } finally { archiveReady = true; archiveLoading.set(false); notifyUi() }
            }
        } catch (_: RejectedExecutionException) {
            archiveLoading.set(false)
            archiveReady = true
            archiveWarning = WorkbenchText.text("暂时无法读取归档，请重试。", "Could not load reports. Retry.")
            notifyUi()
        }
    }
    fun subscribe(listener: () -> Unit): AutoCloseable {
        listeners.add(listener)
        return AutoCloseable { listeners.remove(listener) }
    }
    private val notifyPending = java.util.concurrent.atomic.AtomicBoolean(false)
    private val projectRefreshPending = java.util.concurrent.atomic.AtomicBoolean(false)
    private fun notifyUi() {
        tasks.trim()
        if (disposed || project.isDisposed) return
        // 流式增量可能每秒数十次；合并为至多一个待处理的 EDT 投影，避免事件队列堆积。
        if (!notifyPending.compareAndSet(false, true)) return
        ApplicationManager.getApplication().invokeLater {
            notifyPending.set(false)
            if (!disposed && !project.isDisposed) {
                tasks.forEach { task ->
                    if (task.takeCompletionNotice() && uiState().notifyOnDone) notifyTaskFinished(task)
                }
                listeners.forEach { it() }
            }
        }
    }
    private fun notifyTaskFinished(task: QualityTask) {
        val window = ToolWindowManager.getInstance(project).getToolWindow("QualLens")
        if (window?.isVisible == true &&
            QualLensWorkbenchService.getInstance(project).controller?.showsTaskCompletion(task) == true) return
        val title = when (task.status) {
            "failed" -> WorkbenchText.text("QualLens 任务失败", "QualLens task failed")
            "incomplete" -> WorkbenchText.text("QualLens 任务结果不完整", "QualLens task incomplete")
            else -> WorkbenchText.text("QualLens 任务完成", "QualLens task complete")
        }
        val group = NotificationGroupManager.getInstance().getNotificationGroup("QualLens")
        group.createNotification(title, WorkbenchText.text("打开工作台查看结果。", "Open the workbench to view the result."),
            if (task.status == "completed") NotificationType.INFORMATION else NotificationType.WARNING)
            .addAction(NotificationAction.createSimple(WorkbenchText.text("打开结果", "Open result")) {
                if (!project.isDisposed) ToolWindowManager.getInstance(project).getToolWindow("QualLens")?.show {
                    if (!project.isDisposed) {
                        val controller = QualLensWorkbenchService.getInstance(project).controller
                        if (task in tasks && controller?.isDisposed == false) controller.selectTask(task)
                        else group.createNotification(title,
                            WorkbenchText.text("任务结果已不可用。", "The task result is no longer available."),
                            NotificationType.INFORMATION).notify(project)
                    }
                }
            }).notify(project)
    }
    /** 项目树只在结果落盘后延迟刷新；逐事件刷新会长时间占用 EDT。 */
    fun refreshProjectView() {
        if (disposed || project.isDisposed) return
        if (!projectRefreshPending.compareAndSet(false, true)) return
        scheduler.schedule({
            ApplicationManager.getApplication().invokeLater {
                projectRefreshPending.set(false)
                if (!disposed && !project.isDisposed)
                    com.intellij.ide.projectView.ProjectView.getInstance(project).refresh()
            }
        }, 800, TimeUnit.MILLISECONDS)
    }
    private fun projectInput(path: String): Boolean {
        val root = project.basePath ?: return false
        val base = Path.of(root).normalize()
        val target = Path.of(path).normalize()
        return target.startsWith(base) && !QualityInputFiles.generatedExample(path) && base.relativize(target).none {
            it.toString() in setOf("build", "oh_modules", "node_modules", ".git", ".idea", ".quallens", ".preview", ".hvigor", ".cxx")
        }
    }
    private fun belongs(file: VirtualFile): Boolean =
        file.isValid && file.extension in setOf("ets", "ts") && projectInput(file.path)
    fun invalidate(file: VirtualFile) {
        sourceEpoch.incrementAndGet()
        tasks.filter { it.type in setOf("build", "sync") && it.status in setOf("queued", "running") }.forEach(::cancel)
        tasks.filter { it.type == "runtime" && it.approvalGuard != null && it.status in setOf("queued", "running") }.forEach(::cancel)
        tasks.filter { it.type == "crash" && it.crashInput?.has("sourceContext") == true &&
            it.status in setOf("queued", "running") }.forEach(::cancel)
        tasks.filter { it.type == "crash-compare" && it.status in setOf("queued", "running") }.forEach(::cancel)
        // 删除/重命名后不再属于扫描范围，也必须淘汰此前缓存和请求。
        cache.remove(file.url)
        // safe-local 的文档写入会再次触发本方法；复检任务由同一次写入启动，不能被自身取消。
        running.remove(file.url)?.let { task -> if (!task.quickFixRecheck) cancel(task) }
        waiting.remove(file.url)?.cancel(false)
        notifyUi(); schedule(file)
    }
    fun configurationChanged() = configurationChanged(false)
    private fun docsInputsChanged() {
        docsEpoch.incrementAndGet()
        tasks.filter { it.type == "docs" && it.status in setOf("queued", "running") }.forEach(::cancel)
        notifyUi()
    }
    private fun rememberDependencyLock(relative: String) {
        if (relative in dependencyLocks.keys || dependencyLocks.size >= 128) return
        val path = projectRoot.resolve(relative).normalize()
        if (!projectInput(path.toString())) return
        val file = LocalFileSystem.getInstance().findFileByNioFile(path) ?: return
        val stamp = file.modificationStamp
        val hash = QualityInputFiles.dependencyHash(projectRoot, relative, file.length, file.timeStamp) ?: return
        ReadAction.run<RuntimeException> {
            if (file.isValid && file.modificationStamp == stamp) dependencyLocks.putIfAbsent(relative, hash)
        }
    }

    private fun prepareDependencyRefresh(events: List<VFileEvent>): AsyncFileListener.ChangeApplier? {
        val root = project.basePath?.let { Path.of(it).normalize() } ?: return null
        val app = ApplicationManager.getApplication()
        val changes = events.flatMap { event ->
            val paths = when {
                event is VFileMoveEvent -> listOf(event.oldPath, event.newPath)
                event is VFilePropertyChangeEvent && event.isRename -> listOf(event.oldPath, event.newPath)
                else -> listOf(event.path)
            }
            paths.filter { QualityInputFiles.dependencies(it) && projectInput(it) }.map { path ->
                val relative = root.relativize(Path.of(path).normalize()).toString().replace('\\', '/')
                // 同步写入与未知内容继续失效；后台刷新只读取已有基线的锁文件。
                val hash = if (relative in dependencyLocks.keys && event is VFileContentChangeEvent && event.isFromRefresh &&
                    event.isLengthAndTimestampDiffProvided &&
                    !app.isDispatchThread && !app.isWriteAccessAllowed)
                    QualityInputFiles.dependencyHash(root, relative, event.newLength, event.newTimestamp)
                else null
                relative to hash
            }
        }
        if (changes.isEmpty()) return null
        return object : AsyncFileListener.ChangeApplier {
            override fun beforeVfsChange() {
                if (disposed) return
                var changed = false
                changes.forEach { (relative, hash) ->
                    // 多批刷新可能从同一旧 VFS 版本准备；版本戳推进不能推翻已核对的字节身份。
                    val previous = if (hash != null) dependencyLocks.replace(relative, hash) else dependencyLocks.remove(relative)
                    if (hash == null || previous != hash) changed = true
                }
                if (changed) dependencyInputsChanged()
            }
        }
    }

    /** 依赖锁刷新只淘汰依赖图结果；文档、工程配置、Crash 报告与只读引用保持有效。 */
    fun dependencyInputsChanged() {
        dependencyEpoch.incrementAndGet()
        cache.entries.removeIf { it.value.projectDependencies != null }
        tasks.filter { it.usesDependencyInputs && it.status in setOf("queued", "running") }.forEach(::cancel)
        notifyUi()
    }
    private fun configurationChanged(fromRefresh: Boolean, preserveAgent: Boolean = false) {
        epoch.incrementAndGet()
        cache.clear(); projectContext = null; moduleScope = null; lastResult = null
        tasks.filter { it.usesProjectInputs && it !== applyingIntegration && !(fromRefresh && it.refreshingInputs) && !(preserveAgent && it.type == "agent") &&
            it.status in setOf("queued", "running") }.forEach(::cancel)
        waiting.values.forEach { it.cancel(false) }; waiting.clear()
        notifyUi()
        FileEditorManager.getInstance(project).openFiles.forEach(::schedule)
    }
    private fun configurationFile(file: VirtualFile): Boolean = QualityInputFiles.relevant(file.path)
    private fun configurationSnapshots(sourceFiles: Boolean = false, moduleScope: JsonObject? = null): JsonObject = ReadAction.compute<JsonObject, RuntimeException> {
        val root = Path.of(project.basePath ?: ".").normalize()
        JsonObject().apply {
            FileDocumentManager.getInstance().unsavedDocuments.forEach { document ->
                val file = FileDocumentManager.getInstance().getFile(document)
                if (file != null && (if (sourceFiles) file.path.endsWith(".ets") ||
                    Regex("/src/main/resources/base/profile/[^/]+\\.json$").containsMatchIn(file.path)
                    else QualityInputFiles.configuration(file.path)) && projectInput(file.path)) {
                    val relative = root.relativize(Path.of(file.path)).toString().replace('\\', '/')
                    if (!inScope(relative, moduleScope)) return@forEach
                    val text = document.immutableCharSequence.toString()
                    require(text.toByteArray(Charsets.UTF_8).size <= 1024 * 1024) { "配置快照超过 1 MiB" }
                    addProperty(relative, text)
                }
            }
        }
    }
    /** Root configuration is always part of the scope; module configuration follows selected modules. */
    private fun inScope(relative: String, moduleScope: JsonObject?): Boolean {
        if (moduleScope == null) return true
        if (relative in setOf("build-profile.json5", "oh-package.json5", "hvigorfile.ts", "quallens.config.json5") ||
            relative.startsWith("AppScope/") || !relative.contains('/')) return true
        val selected = moduleScope.getAsJsonArray("selectedModules") ?: return true
        return selected.any { item ->
            val path = item.asJsonObject.get("path")?.asString ?: return@any false
            relative == path || relative.startsWith("$path/")
        }
    }
    fun inModuleScope(relative: String): Boolean = inScope(relative, moduleScope)
    private fun schedule(file: VirtualFile) {
        if (!automatic || disposed || !belongs(file)) return
        waiting.remove(file.url)?.cancel(false)
        if (waiting.size >= 128) return
        waiting[file.url] = scheduler.schedule({
            waiting.remove(file.url)
            if (!disposed) scanFiles(listOf(file), true)
        }, 400, TimeUnit.MILLISECONDS)
    }
    fun scanCurrent(): QualityTask? {
        val file = FileEditorManager.getInstance(project).selectedFiles.firstOrNull()
        if (file == null) return failedTask("当前文件", "请先打开 ArkTS 文件")
        return scanFiles(listOf(file), false)
    }
    fun scanProject(type: String = "scan"): QualityTask? {
        if (disposed) return null
        val task = QualityTask(if (type == "docs") "组件与工具文档" else "工程扫描", false, type)
        val inputEpoch = epoch.get()
        val inputSources = sourceEpoch.get()
        tasks.add(task); notifyUi()
        try { task.job = workers.submit {
            try {
                if (!task.transition("running")) return@submit
                task.message = "发现工程文件"; notifyUi()
                val root = project.basePath ?: error("工程路径不可用")
                if (type == "scan") rememberDependencyLock("oh-package-lock.json5")
                val scope = if (type == "scan") resolveModuleScope() else null
                moduleScope = scope
                scope?.getAsJsonArray("selectedModules")?.forEach { item ->
                    item.asJsonObject.get("path")?.asString?.let { rememberDependencyLock("$it/oh-package-lock.json5") }
                }
                val files = ArrayList<VirtualFile>()
                val missing = ArrayList<String>()
                if (type == "docs") cleanManagedExamples(root, missing)
                var truncated = false
                fun walk(file: VirtualFile) {
                    if (disposed || task.status == "cancelled" || Thread.currentThread().isInterrupted ||
                        file.`is`(VFileProperty.SYMLINK)) return
                    if (file.name in setOf("build", "oh_modules", "node_modules", ".git", ".idea", ".quallens", ".hvigor", ".preview")) return
                    if (files.size >= 5000) { truncated = true; return }
                    if (file.isDirectory) file.children.forEach(::walk) else if (belongs(file)) files.add(file)
                }
                if (scope != null) {
                    scope.getAsJsonArray("sourceRoots")?.forEach { item ->
                        val relative = item.asString
                        val target = Path.of(root).resolve(relative).normalize().toString()
                        val file = com.intellij.openapi.vfs.LocalFileSystem.getInstance().findFileByPath(target)
                        if (file == null) missing.add("$relative: 无法定位")
                        else walk(file)
                    }
                    scope.getAsJsonArray("unresolvedDependencies")?.forEach { item ->
                        val dependency = item.asJsonObject
                        missing.add("${dependency.get("from")?.asString ?: "?"} 的 ${dependency.get("name")?.asString ?: "?"}" +
                            "=${dependency.get("spec")?.asString ?: "?"} 无法解析（${dependency.get("reason")?.asString ?: "?"}）")
                    }
                    if (scope.get("productRequired")?.asBoolean == true)
                        missing.add("多产品工程未选择 product，未证明当前产品范围")
                } else {
                    com.intellij.openapi.vfs.LocalFileSystem.getInstance().findFileByPath(root)?.let(::walk)
                }
                if (disposed || task.status == "cancelled" || Thread.currentThread().isInterrupted) return@submit
                check(files.isNotEmpty()) { "没有可扫描的 ArkTS 文件" }
                files.forEach { running[it.url] = task }
                if (truncated) missing.add("文件范围达到 5000 上限，工程未全量检查")
                analyzeFiles(task, files, missing, type, "project", scope, inputEpoch, inputSources)
            } catch (e: Exception) {
                task.message = e.message ?: "工程扫描失败"
                task.transition(if (e is InterruptedException || disposed) "cancelled" else "failed")
            } finally { notifyUi() }
        } } catch (_: RejectedExecutionException) {
            task.message = "后台任务队列已满，请稍后重试"; task.transition("failed"); notifyUi()
        }
        return task
    }

    private fun resolveModuleScope(): JsonObject {
        val root = project.basePath ?: error("工程路径不可用")
        val product = QualLensPreferences.get(project).state.product
        val request = bridge.request("runtime", JsonObject().apply {
            addProperty("operation", "quality.scope")
            addProperty("projectRoot", root)
            addProperty("mode", "product")
            add("configurationFiles", configurationSnapshots())
            product.takeIf { it.isNotEmpty() }?.let { addProperty("product", it) }
        })
        try {
            return request.result.get(30, TimeUnit.SECONDS).getAsJsonObject("scope")
        } finally {
            if (!request.result.isDone) bridge.cancel(request.id)
        }
    }
    fun generateDocs() = scanProject("docs")

    fun compileDocumentExample(run: JsonObject, id: String): BridgeRequest {
        require(findingEligible(run) && FileDocumentManager.getInstance().unsavedDocuments.isEmpty()) {
            "请保存工程并重新生成组件文档后重试"
        }
        return bridge.request("runtime", DocsCompilation.request(project.basePath ?: error("工程路径不可用"), run, id))
    }

    /** 重新生成文档前只清理受管示例，保留同目录用户文件；失败作为缺证而不是静默通过。 */
    private fun cleanManagedExamples(root: String, missing: MutableList<String>) {
        val rootPath = Path.of(root)
        val skipped = setOf("build", "oh_modules", "node_modules", ".git", ".idea", ".quallens", ".hvigor", ".preview")
        try {
            Files.walkFileTree(rootPath, object : SimpleFileVisitor<Path>() {
                override fun preVisitDirectory(dir: Path, attrs: BasicFileAttributes): FileVisitResult =
                    if (dir != rootPath && dir.fileName?.toString() in skipped) FileVisitResult.SKIP_SUBTREE
                    else FileVisitResult.CONTINUE

                override fun visitFile(file: Path, attrs: BasicFileAttributes): FileVisitResult {
                    val name = file.fileName?.toString()
                    if (name != null && !attrs.isSymbolicLink && attrs.isRegularFile &&
                        file.parent?.fileName?.toString() == "quallens_examples" && MANAGED_EXAMPLE.matches(name))
                        Files.deleteIfExists(file)
                    return FileVisitResult.CONTINUE
                }

                override fun visitFileFailed(file: Path, exc: IOException): FileVisitResult = FileVisitResult.CONTINUE
            })
        } catch (error: IOException) {
            missing.add("清理旧文档示例失败：${error.message ?: "unknown"}")
        }
    }
    fun nativeComponent(input: JsonObject, previewHash: String?): CompletableFuture<JsonObject> =
        bridge.request("runtime", input.deepCopy().apply {
            addProperty("operation", if (previewHash == null) "native-component.preview" else "native-component.stage")
            addProperty("projectRoot", project.basePath ?: error("工程路径不可用"))
            previewHash?.let { addProperty("previewHash", it) }
        }).result

    fun refreshPreferences(): CompletableFuture<QualLensPreferences.Options> = configuration(JsonObject().apply {
        addProperty("operation", "config.read")
    })
    fun updatePreferences(options: QualLensPreferences.Options): CompletableFuture<QualLensPreferences.Options> =
        configuration(AgentConfigCodec.settingsSave(options))
    fun modelSettings(payload: JsonObject, secret: CharArray?): CompletableFuture<JsonObject> {
        return try {
            val request = payload.deepCopy()
            if (secret != null) when (request.get("operation").asString) {
                "model.settings.save" -> request.getAsJsonObject("keyChange").addProperty("apiKey", String(secret))
                "model.probe", "model.list" -> request.addProperty("apiKey", String(secret))
                else -> error("MODEL_SETTINGS_SCOPE")
            }
            val result = bridge.request("runtime", request).result
            if (request.get("operation").asString != "model.settings.save") result
            else {
                val modality = ModalityState.defaultModalityState()
                val saved = CompletableFuture<JsonObject>()
                result.whenComplete { receipt, failure -> ApplicationManager.getApplication().invokeLater({
                    if (disposed) saved.cancel(false)
                    else if (failure != null) saved.completeExceptionally(failure)
                    else runCatching {
                        val preferences = QualLensPreferences.get(project)
                        val previous = preferences.state
                        val snapshot = receipt.getAsJsonObject("modelSettings")
                        if (snapshot.get("revision").asLong >= previous.modelRevision)
                            preferences.loadState(AgentConfigCodec.withModelSettings(previous, snapshot))
                    }.onSuccess { saved.complete(receipt); notifyUi() }.onFailure { saved.completeExceptionally(it) }
                }, modality) }
                saved
            }
        } catch (failure: Exception) {
            CompletableFuture.failedFuture(failure)
        } finally { secret?.fill('\u0000') }
    }
    /** 连接测试只发一次最小请求；结果不进入报告、历史或日志。 */
    fun probeModel(provider: JsonObject): CompletableFuture<JsonObject> {
        val future = CompletableFuture<JsonObject>()
        val modality = ModalityState.defaultModalityState()
        bridge.request("runtime", JsonObject().apply {
            addProperty("operation", "model.probe"); add("provider", provider)
        }).result.whenComplete { result, failure ->
            ApplicationManager.getApplication().invokeLater({
                if (disposed) { future.cancel(false); return@invokeLater }
                if (failure != null) future.completeExceptionally(failure)
                else future.complete(result.getAsJsonObject("probe"))
            }, modality)
        }
        return future
    }
    /** 运行时技能目录与启用状态；只读，不读取技能正文。 */
    fun skills(): CompletableFuture<JsonObject> {
        val future = CompletableFuture<JsonObject>()
        bridge.request("runtime", JsonObject().apply { addProperty("operation", "skills.list") })
            .result.whenComplete { result, failure ->
                ApplicationManager.getApplication().invokeLater {
                    if (disposed) { future.cancel(false); return@invokeLater }
                    if (failure != null) future.completeExceptionally(failure) else future.complete(result)
                }
            }
        return future
    }
    /** 按技能ID和相对路径读取内置技能正文；只读本地知识快照，不执行脚本。 */
    fun skillSource(skillId: String, path: String, startLine: Int, endLine: Int): CompletableFuture<JsonObject> {
        val future = CompletableFuture<JsonObject>()
        bridge.request("runtime", JsonObject().apply {
            addProperty("operation", "skill.read")
            addProperty("skillId", skillId)
            addProperty("path", path)
            addProperty("startLine", startLine)
            addProperty("endLine", endLine)
        }).result.whenComplete { result, failure ->
            ApplicationManager.getApplication().invokeLater {
                if (disposed) { future.cancel(false); return@invokeLater }
                if (failure != null) future.completeExceptionally(failure) else future.complete(result)
            }
        }
        return future
    }
    /** 保存技能路由模式与启用/停用；只改本机 skills.json。 */
    fun applySkills(payload: JsonObject): CompletableFuture<JsonObject> {
        val future = CompletableFuture<JsonObject>()
        bridge.request("runtime", JsonObject().apply {
            addProperty("operation", "skills.apply")
            addProperty("revision", payload.get("revision")?.asLong ?: 0L)
            addProperty("mode", payload.get("mode")?.asString ?: "auto")
            add("enabled", payload.getAsJsonArray("enabled") ?: com.google.gson.JsonArray())
            add("disabled", payload.getAsJsonArray("disabled") ?: com.google.gson.JsonArray())
        }).result.whenComplete { result, failure ->
            ApplicationManager.getApplication().invokeLater {
                if (disposed) { future.cancel(false); return@invokeLater }
                if (failure != null) future.completeExceptionally(failure) else future.complete(result)
            }
        }
        return future
    }
    /** 撤销最近一条自动提取记忆；只删除 auto 条目，手写记忆保持不变。 */
    fun undoLastAutoMemory(): CompletableFuture<JsonObject> {
        val future = CompletableFuture<JsonObject>()
        bridge.request("runtime", JsonObject().apply { addProperty("operation", "memory.audit") })
            .result.whenComplete { result, failure ->
                if (failure != null) {
                    ApplicationManager.getApplication().invokeLater { future.completeExceptionally(failure) }
                    return@whenComplete
                }
                val events = result.getAsJsonArray("events") ?: com.google.gson.JsonArray()
                val last = events.mapNotNull { it.takeIf { item -> item.isJsonObject }?.asJsonObject }
                    .lastOrNull { it.get("event")?.asString == "extract-entry" }
                if (last == null) {
                    ApplicationManager.getApplication().invokeLater {
                        future.complete(JsonObject().apply { addProperty("undone", false) })
                    }
                    return@whenComplete
                }
                bridge.request("runtime", JsonObject().apply {
                    addProperty("operation", "memory.undo")
                    addProperty("id", last.get("entryId")?.asString ?: "")
                    addProperty("scope", last.get("scope")?.asString ?: "project")
                }).result.whenComplete { undone, undoFailure ->
                    ApplicationManager.getApplication().invokeLater {
                        if (disposed) future.cancel(false)
                        else if (undoFailure != null) future.completeExceptionally(undoFailure)
                        else future.complete(JsonObject().apply { addProperty("undone", undone.get("removed")?.asBoolean == true) })
                    }
                }
            }
        return future
    }

    /** 只读工程经验摘要；学习文件由后台分析任务维护，不参与任务状态或报告归档。 */
    fun learnings(): CompletableFuture<JsonObject> {
        val future = CompletableFuture<JsonObject>()
        bridge.request("runtime", JsonObject().apply { addProperty("operation", "memory.learnings") })
            .result.whenComplete { result, failure ->
                ApplicationManager.getApplication().invokeLater {
                    if (disposed) { future.cancel(false); return@invokeLater }
                    if (failure != null) future.completeExceptionally(failure)
                    else future.complete(result.getAsJsonObject("learnings"))
                }
            }
        return future
    }
    private fun configuration(payload: JsonObject): CompletableFuture<QualLensPreferences.Options> {
        val future = CompletableFuture<QualLensPreferences.Options>()
        // 模态表单等待这个结果关闭；不能把完成回调排到该表单关闭之后。
        val modality = ModalityState.defaultModalityState()
        bridge.request("runtime", payload).result.whenComplete { result, failure ->
            val saving = payload.get("operation").asString == "settings.save"
            val replyReceipt = result?.getAsJsonObject("receipt")
            val receipt = replyReceipt ?: if (saving) JsonObject().apply {
                for (scope in listOf("project", "global")) addProperty(scope, if (payload.has(scope)) "unconfirmed" else "unchanged")
            } else null
            val saveError = result?.getAsJsonObject("saveError")?.get("message")?.asString
                ?: if (saving && replyReceipt == null) failure?.message ?: "CONFIG_RECEIPT_MISSING" else null
            val decoded = if (failure == null) runCatching { AgentConfigCodec.decodeSettings(result) } else Result.failure(failure)
            ApplicationManager.getApplication().invokeLater({
                if (disposed) { future.cancel(false); return@invokeLater }
                decoded.mapCatching { options ->
                    val previous = QualLensPreferences.get(project).state
                    val installed = if (options.modelRevision in 0 until previous.modelRevision)
                        options.copy(models = previous.models, activeModelId = previous.activeModelId,
                            modelRevision = previous.modelRevision, modelSettingsError = previous.modelSettingsError)
                    else options
                    QualLensPreferences.get(project).loadState(installed.copy(endpoint = "", model = ""))
                    automatic = options.automatic; configurationError = ""
                    bridge.configuredNode = options.nodePath
                    // 模型/记忆保存只影响下一次输入，不能取消进行中的 Turn。
                    if (previous.nodePath != options.nodePath) discoverTools(options.nodePath)
                    if (previous.product != options.product) configurationChanged(true, preserveAgent = true)
                    QualLensPreferences.get(project).state
                }.onSuccess { confirmed ->
                    if (receipt != null && saveError != null) {
                        val partial = SettingsSaveFailure(receipt, confirmed, saveError)
                        configurationError = partial.message.orEmpty(); future.completeExceptionally(partial)
                    } else future.complete(confirmed)
                }.onFailure {
                    val problem = if (receipt != null) SettingsSaveFailure(receipt, null, saveError ?: "CONFIG_READBACK") else it
                    configurationError = problem.cause?.message ?: problem.message ?: "配置保存失败"
                    future.completeExceptionally(problem)
                }
                notifyUi()
            }, modality)
        }
        return future
    }
    @Synchronized fun selectModel(id: String): CompletableFuture<QualLensPreferences.Options> {
        val previous = modelSelection ?: CompletableFuture.completedFuture(QualLensPreferences.get(project).state)
        val request = previous.handle { _, _ -> Unit }.thenCompose { refreshPreferences() }.thenCompose { options ->
            require(options.modelSettingsError.isEmpty()) { options.modelSettingsError }
            require(id.isEmpty() || options.models.any { it.id == id }) { "模型不存在" }
            if (options.activeModelId == id) CompletableFuture.completedFuture(options)
            else modelSettings(AgentConfigCodec.modelSettingsSave(options.copy(activeModelId = id)), null)
                .thenApply { QualLensPreferences.get(project).state }
        }
        modelSelection = request
        request.whenComplete { _, _ -> notifyUi() }
        notifyUi()
        return request
    }
    fun inspectContext() = runTask("工程配置", "context", JsonObject())
    fun selectProduct(name: String): QualityTask? {
        require(projectContext?.getAsJsonArray("products")?.any { it.asJsonObject.get("name").asString == name } == true) { "PRODUCT" }
        val preferences = QualLensPreferences.get(project)
        updatePreferences(preferences.state.copy(product = name)).whenComplete { _, failure -> if (failure == null) inspectContext() }
        return null
    }
    fun previewIntegration(action: String = "apply", kitModules: List<String>? = null) =
        runTask("工程接入预览", "integration", JsonObject().apply {
            addProperty("action", action)
            kitModules?.let { modules -> add("kitModules", JsonArray().apply { modules.forEach { add(it) } }) }
        })
    fun applyIntegration(plan: JsonObject): QualityTask {
        val current = lastResult
        require(current?.get("taskType")?.asString == "integration" && current.get("status").asString == "completed" &&
            current.getAsJsonObject("data") == plan) { "STALE: 需要当前工程的有效接入预览" }
        val copy = plan.deepCopy()
        val task = QualityTask("应用质量接入", false, "integration-apply")
        tasks.add(task); notifyUi()
        try { task.job = workers.submit {
            var prepared: PreparedIntegration? = null
            var applied = false
            try {
                if (!task.transition("running")) return@submit
                task.message = "后台核对原文并持久化恢复日志"; notifyUi()
                val root = Path.of(project.basePath ?: error("CONTEXT"))
                prepared = ProjectIntegrationService.prepare(root, copy)
                prepared = ProjectIntegrationService.prepareVfs(prepared)
                if (disposed || task.status == "cancelled") return@submit
                task.message = "应用可撤销修改"; notifyUi()
                ApplicationManager.getApplication().invokeAndWait {
                    if (!disposed && !project.isDisposed && task.status != "cancelled") {
                        applyingIntegration = task
                        try {
                            val started = System.nanoTime()
                            ProjectIntegrationService.apply(project, prepared!!); applied = true
                            task.uiMutationMs = (System.nanoTime() - started) / 1_000_000.0
                        }
                        finally { applyingIntegration = null }
                    }
                }
                if (applied) {
                    prepared.journal?.let { IntegrationJournal.complete(root, it) }
                    task.message = "文件已接入；请自行保存后执行依赖同步，当前尚未验证可用"
                    task.transition("completed")
                }
            } catch (e: Exception) {
                task.message = e.cause?.message ?: e.message ?: "接入失败；保留恢复日志"
                task.transition(if (e is InterruptedException) "cancelled" else "failed")
            } finally {
                // 取消发生在源码写入前，仅移除本次未应用日志；异常保留现场供恢复。
                if (!applied && task.status == "cancelled") prepared?.journal?.let {
                    runCatching { IntegrationJournal.complete(prepared.root, it) }
                        .onFailure { task.message = "取消；恢复日志发生冲突，请先恢复接入" }
                }
                notifyUi()
            }
        } } catch (_: RejectedExecutionException) {
            task.message = "后台队列已满"; task.transition("failed"); notifyUi()
        }
        return task
    }
    fun buildProject() = runToolchain(false)
    fun syncProject() = runToolchain(true)
    fun runRuntime(label: String, payload: JsonObject, onApproval: ((QualityTask, JsonObject) -> Unit)? = null): QualityTask {
        val toolId = payload.get("toolId")?.asString.orEmpty()
        val usesSource = toolId.startsWith("govern.") || toolId.startsWith("deep.")
        val requiresSaved = usesSource
        val task = QualityTask(label, false, "runtime")
        task.usesProjectInputs = toolId !in setOf("toolchain.environment", "toolchain.doctor", "heavy.status", "device.list", "emulator.list",
            "localDocs.catalog", "localDocs.search", "localDocs.read")
        task.usesDependencyInputs = toolId.startsWith("govern.")
        val inputEpoch = epoch.get(); val inputSources = sourceEpoch.get(); val inputDependencies = dependencyEpoch.get()
        task.inputDependencies = inputDependencies
        if (requiresSaved) {
            val root = Path.of(project.basePath ?: error("CONTEXT")).normalize()
            task.approvalGuard = {
                epoch.get() == inputEpoch && sourceEpoch.get() == inputSources &&
                    (!task.usesDependencyInputs || dependencyEpoch.get() == inputDependencies) &&
                    ReadAction.compute<Boolean, RuntimeException> {
                        FileDocumentManager.getInstance().unsavedDocuments.none { document ->
                            FileDocumentManager.getInstance().getFile(document)?.path?.let { Path.of(it).normalize().startsWith(root) } == true
                        }
                    }
            }
            check(task.approvalGuard?.invoke() == true) { "存在未保存的工程文档，请保存或放弃后再执行此任务" }
        }
        tasks.add(task)
        RuntimeTaskRunner(bridge, ::notifyUi, onApproval) {
            archiveRuntime(task)
            if (payload.get("toolId")?.asString == "toolchain.install") ApplicationManager.getApplication().invokeLater {
                if (!disposed) { discoverTools(); refreshEnvironmentStatus() }
            }
        }.start(task, payload)
        return task
    }
    private fun runToolchain(sync: Boolean): QualityTask {
        val task = QualityTask(if (sync) "工程依赖与配置同步" else "Hvigor 构建与质量检查", false, if (sync) "sync" else "build")
        tasks.add(task); notifyUi()
        try { task.job = workers.submit {
            try {
                if (!task.transition("running")) return@submit
                val buildOptions = refreshPreferences().get(15, TimeUnit.SECONDS)
                QualLensPreferences.validate(buildOptions)
                val logicalRoot = Path.of(project.basePath ?: error("CONTEXT")).normalize()
                val root = logicalRoot.toRealPath()
                val inputEpoch = epoch.get()
                val inputSources = sourceEpoch.get()
                task.inputEpoch = inputEpoch
                task.inputSources = inputSources
                val saved = {
                    ReadAction.compute<Boolean, RuntimeException> {
                        FileDocumentManager.getInstance().unsavedDocuments.none { doc ->
                            FileDocumentManager.getInstance().getFile(doc)?.path?.let {
                                Path.of(it).normalize().let { file -> file.startsWith(root) || file.startsWith(logicalRoot) }
                            } == true
                        }
                    }
                }
                check(saved()) { "存在未保存的工程文件；请自行保存后构建，QualLens 不静默保存" }
                val toolId = if (sync) "toolchain.sync" else "toolchain.build"
                val readyId = CompletableFuture<String>()
                val request = bridge.request("runtime", JsonObject().apply {
                    addProperty("operation", "toolchain.execute"); addProperty("toolId", toolId)
                }, onEvent = { event ->
                    task.interaction.accept(event)
                    if (event.get("phase")?.asString == "approval-request") {
                        val approval = event.getAsJsonObject("approval")
                        readyId.thenAccept { id ->
                            val action = approval.getAsJsonObject("action")
                            // This button is the explicit build/sync action. Recheck its exact scope immediately before approval.
                            val approved = !disposed && task.status == "running" && epoch.get() == inputEpoch &&
                                sourceEpoch.get() == inputSources && saved() &&
                                action.get("toolId")?.asString == toolId &&
                                action.get("projectRoot")?.asString == root.toString() &&
                                action.get("argumentsHash")?.asString == Protocol.hash("{}") &&
                                action.get("configRevision")?.asLong == buildOptions.revision
                            bridge.approve(id, approval.get("id").asString, approved)
                        }
                    }
                    task.message = event.get("text")?.asString ?: ""; notifyUi()
                })
                task.requestId = request.id; readyId.complete(request.id)
                if (disposed || task.status == "cancelled") { bridge.cancel(request.id); return@submit }
                completeBridgeTask(task, request, 480, "工具链失败") { response ->
                    synchronized(task) {
                        if (disposed || task.status != "running") return@completeBridgeTask
                        val result = response.getAsJsonObject("toolResult")
                        val status = result.get("status").asString
                        task.runtimeResult = result
                        task.message = result.getAsJsonObject("error")?.get("message")?.asString
                            ?: result.get("data")?.toString()?.takeLast(12000) ?: status
                        task.transition(if (epoch.get() != inputEpoch || sourceEpoch.get() != inputSources ||
                            status == "requiresApproval") "incomplete" else status)
                    }
                }
            } catch (e: Exception) {
                failBridgeTask(task, e, "工具链失败")
            } finally { notifyUi() }
        } } catch (_: RejectedExecutionException) { task.message = "后台队列已满"; task.transition("failed"); notifyUi() }
        return task
    }
    internal fun buildDiagnosticCurrent(task: QualityTask): Boolean = !disposed && !task.archived &&
        task.type in setOf("build", "sync") && task.status != "cancelled" && task.inputEpoch == epoch.get() &&
        task.inputSources == sourceEpoch.get()
    private fun failBridgeTask(task: QualityTask, error: Throwable, fallback: String?) {
        synchronized(task) {
            if (disposed || task.status != "running") return
            task.message = if (error is TimeoutException) "等待后台任务结果超时" else
                error.message ?: error.cause?.message ?: fallback ?: error.javaClass.simpleName
            task.transition(if (error is InterruptedException || error is CancellationException) "cancelled" else "failed")
        }
        task.requestId?.let(bridge::cancel)
    }
    private fun completeBridgeTask(task: QualityTask, request: BridgeRequest, seconds: Long, fallback: String? = null,
                                   complete: (JsonObject) -> Unit) {
        request.result.deliverTaskResult(workers, seconds, TimeUnit.SECONDS,
            active = { !disposed && task.status == "running" },
            failed = { failBridgeTask(task, it, fallback); notifyUi() },
            complete = { response ->
                complete(response)
                notifyUi()
            })
    }
    /** 最近一次已归档的 Agent 对话；用于重启后恢复上下文。 */
    fun latestConversation(): QualityTask? = tasks.lastOrNull { it.type == "agent" && it.archived && it.result != null }
    fun crashComparisonEpochs(): Pair<Long, Long> = epoch.get() to sourceEpoch.get()

    fun runCrashComparison(copy: Path, sourceHash: String, modelId: String, configRevision: Long): QualityTask? {
        if (disposed) return null
        val task = QualityTask("规则与大模型复核", false, "crash-compare")
        task.inputEpoch = epoch.get()
        task.inputSources = sourceEpoch.get()
        task.approvalGuard = { !disposed && task.inputEpoch == epoch.get() && task.inputSources == sourceEpoch.get() }
        tasks.add(task)
        try { task.job = workers.submit {
            try {
                if (!task.transition("running")) return@submit
                notifyUi()
                val root = projectRoot.toAbsolutePath().normalize()
                val input = root.relativize(copy.toAbsolutePath().normalize()).joinToString("/")
                val request = bridge.request("runtime", JsonObject().apply {
                    addProperty("operation", "crash.review")
                    addProperty("projectRoot", root.toString())
                    addProperty("input", input)
                    addProperty("sourceHash", sourceHash)
                    addProperty("modelId", modelId)
                    addProperty("configRevision", configRevision)
                }, onEvent = { event ->
                    synchronized(task) { if (task.status == "running") task.interaction.accept(event) }
                    notifyUi()
                }) { progress -> if (task.status == "running") { task.progress = progress; notifyUi() } }
                task.requestId = request.id
                if (disposed || task.status != "running") { bridge.cancel(request.id); return@submit }
                completeBridgeTask(task, request, 120) { response ->
                    synchronized(task) {
                        if (disposed || task.status != "running") return@completeBridgeTask
                        val report = response.getAsJsonObject("report")
                        val row = report.getAsJsonArray("cases").single().asJsonObject
                        val selected = report.get("model")?.takeIf { it.isJsonObject }?.asJsonObject
                        val reviewStatus = report.getAsJsonObject("review")?.get("status")?.asString
                        check(task.inputEpoch == epoch.get() && task.inputSources == sourceEpoch.get() &&
                            report.get("schemaVersion")?.asString == "quallens.crash-comparison/2" &&
                            row.get("sourceHash")?.asString == sourceHash &&
                            (selected?.get("configId")?.asString == modelId || selected == null &&
                                reviewStatus in setOf("not-configured", "config-unavailable", "no-eligible-input", "stale", "budget-exhausted"))) {
                            "CRASH_COMPARE_STALE: 故障样本、配置或源码已变化"
                        }
                        task.runtimeResult = response
                        task.transition(report.get("status").asString)
                    }
                }
            } catch (e: Exception) { failBridgeTask(task, e, "故障复核失败") }
            finally { notifyUi() }
        } } catch (_: RejectedExecutionException) {
            task.message = "后台队列已满"; task.transition("failed"); notifyUi()
        }
        return task
    }

    fun runTask(label: String, type: String, input: JsonObject): QualityTask? {
        if (disposed) return null
        val frozenInput = input.deepCopy()
        val selectedModel = modelSelection?.takeIf { !it.isDone }
        val taskAi = uiPreferences.state.aiAssist
        val task = QualityTask(label, false, type)
        if (type == "crash") task.crashInput = input.deepCopy()
        if (type == "agent") task.conversation = JsonObject().apply {
            addProperty("prompt", input.get("prompt")?.asString ?: "")
            input.get("conversationId")?.let { add("conversationId", it.deepCopy()) }
            add("history", input.getAsJsonArray("history")?.deepCopy() ?: JsonArray())
            input.get("design")?.takeIf { it.isJsonObject }?.let { add("design", it.deepCopy()) }
        }
        tasks.add(task); notifyUi()
        try { task.job = workers.submit {
            try {
                if (!task.transition("running")) return@submit
                task.refreshingInputs = true
                val requestOptions = try {
                    if (type == "agent") selectedModel?.get(15, TimeUnit.SECONDS)
                    refreshPreferences().get(15, TimeUnit.SECONDS)
                } finally { task.refreshingInputs = false }
                if (disposed || task.status == "cancelled") return@submit
                if (type in setOf("context", "integration")) {
                    // Consume delayed external toolchain writes before defining this request's inputs.
                    // Only refresh events during this preparation are exempt; editor changes still cancel.
                    task.refreshingInputs = true
                    try {
                        com.intellij.openapi.vfs.LocalFileSystem.getInstance()
                            .refreshAndFindFileByNioFile(Path.of(project.basePath ?: error("CONTEXT")))
                            ?.refresh(false, true)
                    } finally { task.refreshingInputs = false }
                    if (disposed || task.status == "cancelled" || Thread.currentThread().isInterrupted) return@submit
                }
                val inputEpoch = epoch.get()
                val inputSources = sourceEpoch.get()
                val payload = frozenInput.deepCopy().apply {
                    addProperty("projectRoot", project.basePath)
                    if (type == "crash") ReadAction.run<RuntimeException> {
                        input.getAsJsonArray("sourceContext")?.forEach { item ->
                            val snapshot = item.asJsonObject.getAsJsonObject("snapshot")
                            val root = Path.of(project.basePath!!).normalize()
                            val target = root.resolve(snapshot.get("file").asString).normalize()
                            require(target.startsWith(root)) { "源码关联路径已失效" }
                            val file = com.intellij.openapi.vfs.LocalFileSystem.getInstance().findFileByNioFile(target)
                            val document = file?.let { FileDocumentManager.getInstance().getCachedDocument(it) }
                            require(document != null && document.modificationStamp.toString() == snapshot.get("revision").asString &&
                                Protocol.hash(document.immutableCharSequence.toString()) == snapshot.get("contentHash").asString) {
                                "关联源码已变化；请重新关联当前源码，不能重试旧快照"
                            }
                        }
                    }
                    if (type == "integration") add("sourceFiles", configurationSnapshots(true))
                    if (type != "agent") add("configurationFiles", configurationSnapshots())
                    else add("snapshots", ReadAction.compute<JsonArray, RuntimeException> {
                        val snapshots = (frozenInput.getAsJsonArray("snapshots") ?: JsonArray()).deepCopy()
                        val root = Path.of(project.basePath ?: ".").normalize()
                        snapshots.forEach { entry ->
                            val snapshot = entry.asJsonObject
                            val target = root.resolve(snapshot.get("file").asString).normalize()
                            require(target.startsWith(root)) { "引用文件路径已失效" }
                            val file = com.intellij.openapi.vfs.LocalFileSystem.getInstance().findFileByNioFile(target)
                            val document = file?.let { FileDocumentManager.getInstance().getCachedDocument(it) }
                            require(document != null && document.modificationStamp.toString() == snapshot.get("revision").asString &&
                                Protocol.hash(document.immutableCharSequence.toString()) == snapshot.get("contentHash").asString) {
                                "引用文件已变化；请重新选择文件后发送，不能重试旧快照"
                            }
                        }
                        require(snapshots.size() <= 64 && snapshots.toString().toByteArray(Charsets.UTF_8).size <= 4 * 1024 * 1024) { "未保存源码超过会话快照上限" }
                        snapshots
                    })
                    requestOptions.product.takeIf { it.isNotEmpty() }?.let { addProperty("product", it) }
                    if (type in setOf("crash", "agent", "appgallery")) requestOptions.let { options ->
                        // 重试保留业务输入，模型与上下文一律使用当前设置快照。
                        remove("model"); remove("provider"); remove("userContext")
                        val model = options.activeModel()
                        if (type == "agent") {
                            require(options.modelSettingsError.isEmpty()) { options.modelSettingsError }
                            require(model != null) { "MODEL_REQUIRED: 请选择已配置的模型；草稿已保留" }
                            require(model.type == "local" || model.hasKey) { "MODEL_CREDENTIAL: 请在模型设置配置 API Key；草稿已保留" }
                        }
                        val rulesOnly = type == "crash" && frozenInput.get("modelPolicy")?.asString == "none"
                        val aiAllowed = type == "agent" || taskAi && !rulesOnly && !frozenInput.has("freezeSample") && !frozenInput.has("freezeProof") && !frozenInput.has("nativeLog") &&
                            (type != "appgallery" || frozenInput.get("aiReview")?.asBoolean == true)
                        remove("aiReview")
                        if (aiAllowed && model != null) {
                            val provider = AgentConfigCodec.provider(model)
                            val reasoningOverride = frozenInput.get("reasoningOverride")?.asString
                            if (type == "agent") remove("reasoningOverride")
                            // UI 设计只需要结构化规格；关闭长推理并按单页/整套分配输出预算，
                            // 避免模型把 HTML 正文塞进回复或产生超大工具参数。
                            // 用户显式配置更大值时保留用户值，不反向压低。
                            val design = frozenInput.get("design")?.takeIf { it.isJsonObject }?.asJsonObject
                            if (type == "agent" && design != null) {
                                if (reasoningOverride == null) provider.addProperty("reasoning", "off")
                                val scope = design.getAsJsonObject("options")?.get("scope")
                                    ?.takeIf { it.isJsonPrimitive }?.asString
                                val floor = if (scope == "suite") 12288 else 8192
                                provider.addProperty("maxOutputTokens", maxOf(model.maxOutputTokens ?: 0, floor))
                            }
                            if (type == "agent" && reasoningOverride != null) provider.addProperty("reasoning", reasoningOverride)
                            add("provider", provider)
                        }
                        // 关闭 AI 辅助时必须显式声明 none，Runtime 不得回退到环境变量或钥匙串默认模型。
                        if (type != "agent") addProperty("modelPolicy", if (aiAllowed && model != null) "required" else "none")
                        addProperty("activeModelId", options.activeModelId)
                        addProperty("configRevision", options.modelRevision)
                        // Runtime reads current enabled context and verifies provenance for Agent and Crash.
                    }
                }
                if (task.status == "cancelled" || disposed || Thread.currentThread().isInterrupted) return@submit
                task.inputEpoch = inputEpoch; task.inputSources = inputSources
                if (type == "appgallery") task.appGalleryInput = payload.deepCopy().apply {
                    remove("provider"); remove("configRevision"); remove("activeModelId"); addProperty("modelPolicy", "none")
                }
                if (type == "agent") task.conversation = task.conversation?.deepCopy()?.apply {
                    // 完整 Provider 冻结在本轮；展示名只写入面板快照。
                    val provider = payload.get("provider")
                    if (provider != null && provider.isJsonObject) add("provider", provider.asJsonObject.deepCopy().apply {
                        requestOptions.activeModel()?.name?.takeIf { it.isNotBlank() }?.let { addProperty("name", it) }
                    })
                    add("references", JsonArray().apply {
                        payload.getAsJsonArray("snapshots")?.forEach { item ->
                            add(item.asJsonObject.deepCopy().apply { remove("text") })
                        }
                    })
                    addProperty("configRevision", requestOptions.revision)
                }
                val request = bridge.request(type, payload, onEvent = { event ->
                    if (task.status == "running") {
                        if (type == "agent" && event.get("phase")?.asString == "turn-accepted") task.acceptedInput.complete(Unit)
                        task.interaction.accept(event); task.message = event.get("text")?.asString?.take(200) ?: ""
                        notifyUi()
                    }
                }) { task.progress = it; notifyUi() }
                task.requestId = request.id
                if (disposed || task.status == "cancelled") { bridge.cancel(request.id); return@submit }
                // Runtime separately bounds automatic work and approval waits. The host must not
                // consume that automatic budget while the user reviews an approval.
                completeBridgeTask(task, request, if (type == "agent") 3600 else 120) { result ->
                    synchronized(task) {
                        if (disposed || task.status != "running") return@completeBridgeTask
                        if (type == "crash" && sourceEpoch.get() != inputSources)
                            error("CRASH_SOURCE_CHANGED: 分析期间源码发生变化，请重新关联")
                        if (epoch.get() != inputEpoch || type in setOf("agent", "crash", "appgallery") && sourceEpoch.get() != inputSources) {
                            result.addProperty("status", "incomplete")
                            result.getAsJsonArray("missing").add("工程配置已变化，结果失效")
                        }
                        task.result = result; task.transition(result.get("status").asString); lastResult = result
                        if (type == "context" && epoch.get() == inputEpoch) projectContext = result.getAsJsonObject("data")
                    }
                    archiveResult(result)
                }
            } catch (e: Exception) {
                failBridgeTask(task, e, null)
            } finally { notifyUi() }
        } } catch (_: RejectedExecutionException) {
            task.message = "后台任务队列已满"; task.transition("failed"); notifyUi()
        }
        return task
    }
    private fun archiveResult(result: JsonObject) {
        runCatching { archive.save(result) }.onFailure { archiveWarning = "归档失败：${it.javaClass.simpleName}" }
    }
    private fun archiveRuntime(task: QualityTask) {
        try { workers.submit {
            runCatching { archive.save(task) }.onFailure { archiveWarning = "工具归档失败：${it.javaClass.simpleName}" }
            notifyUi()
        } } catch (_: RejectedExecutionException) { archiveWarning = "工具归档失败：后台队列不可用" }
    }
    fun exportResult(result: JsonObject, target: Path, format: String, validate: (Path) -> Unit = {}) {
        try { workers.submit {
            try {
                validate(target)
                if (format == "site") {
                    require(result.get("taskType")?.asString == "docs") { "EXPORT_TASK_TYPE" }
                    val site = result.getAsJsonObject("data")?.getAsJsonObject("site") ?: error("DOCS_SITE_CONTENT")
                    ReportOutput.writeSite(target, site)
                    failedOrMessage("报告导出", "已导出 ${target.fileName}", false)
                    return@submit
                }
                val content = if (result.get("taskType")?.asString == "appgallery") {
                    val owner = tasks.firstOrNull { !it.archived && it.result?.get("runId") == result.get("runId") }
                        ?: error("归档审核结果不能重新核验当前输入，请重新检查")
                    require(owner.inputEpoch == epoch.get() && owner.inputSources == sourceEpoch.get()) { "审核输入已变化，请重新检查" }
                    val reviewInput = owner.appGalleryInput?.deepCopy() ?: error("审核输入不可用")
                    val root = Path.of(project.basePath!!).toRealPath()
                    val output = target.toAbsolutePath().normalize()
                    require(result.getAsJsonObject("data").getAsJsonArray("inputs").none { item ->
                        root.resolve(item.asJsonObject.get("path").asString).normalize() == output
                    } && !output.startsWith(root.resolve(".quallens")) && !output.startsWith(root.resolve(".git"))) {
                        "导出目标不能覆盖审核输入或工程内部状态"
                    }
                    val rendered = bridge.request("runtime", JsonObject().apply {
                        addProperty("operation", "appgallery.render"); addProperty("projectRoot", project.basePath)
                        add("run", result); add("input", reviewInput); addProperty("format", format)
                    }).result.get(120, TimeUnit.SECONDS).get("text").asString
                    require(owner.inputEpoch == epoch.get() && owner.inputSources == sourceEpoch.get()) { "导出前审核输入已变化，请重新检查" }
                    rendered
                } else if (result.get("taskType")?.asString == "crash-compare") {
                    val data = result.getAsJsonObject("data")
                    require(format == "json" || format == "md") { "EXPORT_FORMAT" }
                    if (format == "json") data.getAsJsonObject("report").toString() else data.get("markdown").asString
                } else when (format) {
                    "html" -> result.getAsJsonObject("data")?.get("html")?.asString ?: error("当前结果不含 HTML")
                    "manifest" -> result.getAsJsonObject("data")?.get("json")?.asString ?: error("当前结果不含机器清单")
                    "md" -> result.getAsJsonObject("data")?.get("markdown")?.asString ?: buildString {
                        append("# QualLens ${result.get("taskType").asString}\n\n状态：${result.get("status").asString}\n\n")
                        append("输入：${result.get("inputHash").asString}\n\n")
                        result.getAsJsonArray("findings").forEach { f -> append("- ${f.asJsonObject.get("message").asString}\n") }
                        append("\n缺失：${result.getAsJsonArray("missing")}\n错误：${result.getAsJsonArray("errors")}\n")
                    }
                    else -> result.toString()
                }
                ReportOutput.write(target, content)
                failedOrMessage("报告导出", "已导出 ${target.fileName}", false)
            } catch (e: Exception) { failedTask("报告导出", e.message ?: "导出失败") }
        } } catch (_: RejectedExecutionException) { failedTask("报告导出", "后台队列已满") }
    }
    fun exportBundle(result: JsonObject, parent: Path, kind: ResultBundleKind, zip: Boolean = false, openAfter: Boolean = false,
        selection: Set<String>? = null, cancelled: () -> Boolean = { false },
        progress: ((Int, Int, String) -> Unit)? = null): CompletableFuture<ResultBundleExport> {
        val outcome = CompletableFuture<ResultBundleExport>()
        try { workers.submit {
            try {
                val root = Path.of(project.basePath ?: error("工程路径不可用"))
                val exported = ResultBundleExporter.export(result, parent, kind, root, selection, cancelled, progress)
                val archive = if (zip) ResultBundleExporter.zip(exported.directory,
                    parent.resolve("${exported.directory.fileName}.zip")) else null
                if (openAfter && java.awt.Desktop.isDesktopSupported() &&
                    java.awt.Desktop.getDesktop().isSupported(java.awt.Desktop.Action.OPEN))
                    java.awt.Desktop.getDesktop().open(exported.directory.toFile())
                val completed = exported.copy(archive = archive)
                val message = if (exported.missing.isEmpty())
                    "已导出 ${exported.files.size} 个文件到 ${exported.directory}${archive?.let { "；ZIP：${it.fileName}" } ?: ""}"
                else "已导出 ${exported.files.size} 个文件到 ${exported.directory}；${exported.missing.size} 个 PNG 未生成"
                exportNotice(if (kind == ResultBundleKind.DESIGN_REVIEW) "设计审阅导出" else "素材包导出", message,
                    exported.missing.isNotEmpty())
                outcome.complete(completed)
            } catch (e: InterruptedException) {
                val message = "已取消导出；已写入的部分文件保留在目标目录"
                exportNotice(if (kind == ResultBundleKind.DESIGN_REVIEW) "设计审阅导出" else "素材包导出", message, true)
                outcome.completeExceptionally(e)
            } catch (e: Exception) {
                failedTask("文件包导出", e.message ?: "导出失败")
                outcome.completeExceptionally(e)
            }
        } } catch (_: RejectedExecutionException) {
            failedTask("文件包导出", "后台队列已满")
            outcome.completeExceptionally(RejectedExecutionException("后台队列已满"))
        }
        return outcome
    }
    private fun exportNotice(label: String, message: String, incomplete: Boolean) {
        val task = QualityTask(label, false, "export"); task.transition("running")
        task.transition(if (incomplete) "incomplete" else "completed"); task.message = message; tasks.add(task); notifyUi()
    }
    private fun failedOrMessage(label: String, message: String, failed: Boolean) {
        val task = QualityTask(label, false, "export"); task.transition("running")
        task.transition(if (failed) "failed" else "completed"); task.message = message; tasks.add(task); notifyUi()
    }
    private fun failedTask(label: String, message: String): QualityTask {
        val task = QualityTask(label, false); task.transition("failed"); task.message = message; tasks.add(task); notifyUi()
        return task
    }
    private fun snapshot(file: VirtualFile, retained: MutableList<com.intellij.openapi.editor.Document>): Snapshot? = ReadAction.compute<Snapshot?, RuntimeException> {
        if (!belongs(file)) return@compute null
        val document = FileDocumentManager.getInstance().getDocument(file) ?: return@compute null
        retained.add(document)
        val text = document.immutableCharSequence.toString()
        Snapshot(file, Path.of(project.basePath!!).relativize(Path.of(file.path)).toString().replace('\\', '/'),
            document.modificationStamp, text, Protocol.hash(text),
            InputIdentity(file.url, Path.of(project.basePath!!).relativize(Path.of(file.path)).toString().replace('\\', '/'),
                document.modificationStamp, Protocol.hash(text), epoch.get()))
    }
    fun current(file: VirtualFile): CachedResult? = currentResult(file, loadUnopened = false)

    /** 用户主动预览时可在后台短读锁内重新读取未打开文件的文档；装饰和 Inspection 仍只读缓存。 */
    fun currentForQuickFix(file: VirtualFile): CachedResult? = currentResult(file, loadUnopened = true)

    internal fun quickFixResultCount(task: QualityTask, file: VirtualFile, input: InputIdentity, ruleId: String): Int =
        ReadAction.compute<Int, RuntimeException> {
            if (disposed || project.isDisposed || !file.isValid || file.url != input.url ||
                input.epoch != epoch.get()) return@compute -1
            val relative = project.basePath?.let { Path.of(it).relativize(Path.of(file.path)).toString().replace('\\', '/') }
                ?: return@compute -1
            val document = FileDocumentManager.getInstance().getDocument(file) ?: return@compute -1
            if (!input.matches(file.url, relative, document.modificationStamp, document.immutableCharSequence.toString(), epoch.get()))
                return@compute -1
            quickFixRescanCount(task, input, ruleId)
        }

    private fun currentResult(file: VirtualFile, loadUnopened: Boolean): CachedResult? {
        val result = cache[file.url] ?: return null
        val relative = project.basePath?.let { Path.of(it).relativize(Path.of(file.path)).toString().replace('\\', '/') } ?: return null
        if (!file.isValid) return null
        val identity = result.snapshot.identity
        // 项目树装饰按节点调用本方法；先比较文档版本与世代，只有可能有效时才计算正文哈希。
        if (identity.url != file.url || identity.relative != relative || identity.epoch != epoch.get()) return null
        if (result.projectSources != null && result.projectSources != sourceEpoch.get()) return null
        if (result.projectDependencies != null && result.projectDependencies != dependencyEpoch.get()) return null
        val documents = FileDocumentManager.getInstance()
        val document = documents.getCachedDocument(file) ?: (if (loadUnopened) documents.getDocument(file) else null) ?: return null
        return result.takeIf { identity.revision == document.modificationStamp &&
            identity.hash == Protocol.hash(document.immutableCharSequence.toString()) }
    }
    fun scanFiles(files: List<VirtualFile>, auto: Boolean, missing: List<String> = emptyList(), type: String = "scan",
                  quickFixRecheck: Boolean = false): QualityTask? {
        if (disposed || files.isEmpty()) return null
        val task = QualityTask(if (type == "docs") "组件与工具文档" else if (auto) "自动检查 ${files.first().name}" else if (files.size == 1) "扫描 ${files.first().name}" else "工程扫描", auto, type)
        task.quickFixRecheck = quickFixRecheck
        tasks.add(task)
        files.forEach { running[it.url] = task }; notifyUi()
        try { task.job = workers.submit { analyzeFiles(task, files, missing, type) } }
        catch (_: RejectedExecutionException) {
            files.forEach { running.remove(it.url, task) }
            task.message = "后台任务队列已满，请稍后重试"; task.transition("failed"); notifyUi()
        }
        return task
    }
    private fun analyzeFiles(task: QualityTask, files: List<VirtualFile>, missing: List<String>, type: String,
                             scope: String = "current-file", moduleScope: JsonObject? = null,
                             inputEpoch: Long = epoch.get(), inputSources: Long = sourceEpoch.get()) {
            val retainedDocuments = ArrayList<com.intellij.openapi.editor.Document>()
            try {
                if (disposed || task.status == "cancelled") return
                if (task.status == "queued" && !task.transition("running")) return
                task.inputEpoch = inputEpoch; task.inputSources = inputSources
                if (type == "docs") task.docsEpoch = docsEpoch.get()
                var bytes = 0
                val snapshots = files.mapNotNull { file ->
                    if (disposed || task.status == "cancelled" || Thread.currentThread().isInterrupted) return
                    val s = snapshot(file, retainedDocuments) ?: return@mapNotNull null
                    val size = s.text.toByteArray(Charsets.UTF_8).size
                    val limit = minOf(1024 * 1024, 4 * 1024 * 1024 - bytes)
                    if (size > limit) return@mapNotNull null
                    val savedDocs = type == "docs" && !ReadAction.compute<Boolean, RuntimeException> {
                        FileDocumentManager.getInstance().isFileModified(file)
                    }
                    if (savedDocs) {
                        // 编辑器把已保存的换行归一为 LF；Core 和编译器需要使用同一份磁盘字节。
                        val diskBytes = file.length
                        if (diskBytes !in 0..limit.toLong()) return@mapNotNull null
                        val (raw, hash) = QualityInputFiles.savedDocsSnapshot(Path.of(project.basePath!!), s.relative, diskBytes, s.text)
                        bytes += diskBytes.toInt()
                        s.copy(text = raw, hash = hash)
                    } else { bytes += size; s }
                }
                if (disposed || task.status == "cancelled") return
                check(snapshots.isNotEmpty()) { "范围内没有有效文件" }
                val qualitySnapshots = if (type == "scan" && scope == "project") ReadAction.compute<List<Snapshot>, RuntimeException> {
                    var qualityBytes = 0
                    FileDocumentManager.getInstance().unsavedDocuments.mapNotNull { document ->
                        val file = FileDocumentManager.getInstance().getFile(document) ?: return@mapNotNull null
                        if (!configurationFile(file) || file.extension in setOf("har", "hsp") ||
                            !Path.of(file.path).normalize().startsWith(Path.of(project.basePath!!).normalize()) ||
                            file.path.split('/').any { it in setOf("build", "oh_modules", "node_modules", ".git", ".idea", ".quallens", ".preview") })
                            return@mapNotNull null
                        val relative = Path.of(project.basePath!!).relativize(Path.of(file.path)).toString().replace('\\', '/')
                        if (!inScope(relative, moduleScope)) return@mapNotNull null
                        val text = document.immutableCharSequence.toString()
                        qualityBytes += text.toByteArray(Charsets.UTF_8).size
                        require(qualityBytes <= 1024 * 1024) { "未保存质量输入超过 1 MiB" }
                        retainedDocuments.add(document)
                        Snapshot(file, relative, document.modificationStamp, text, Protocol.hash(text),
                            InputIdentity(file.url, relative, document.modificationStamp, Protocol.hash(text), inputEpoch))
                    }
                } else emptyList()
                task.message = "分析 ${snapshots.size} 个文件"; notifyUi()
                val payload = JsonObject().apply {
                    addProperty("projectRoot", project.basePath)
                    addProperty("configurationHash", epoch.get().toString())
                    add("configurationFiles", configurationSnapshots(moduleScope = moduleScope))
                    if (type == "docs") addProperty("locale", io.quallens.ui.WorkbenchText.contentLocale)
                    if (type == "scan") {
                        addProperty("scanScope", scope)
                        if (scope == "project") {
                            addProperty("scopeMode", "product")
                            moduleScope?.let { add("moduleScope", it) }
                        }
                        if (scope == "project") add("qualityFiles", JsonArray().apply { qualitySnapshots.forEach { s ->
                            add(JsonObject().apply {
                                addProperty("file", s.relative); addProperty("text", s.text)
                                addProperty("revision", s.revision.toString()); addProperty("contentHash", s.hash)
                            })
                        } })
                    }
                    QualLensPreferences.get(project).state.product.takeIf { it.isNotEmpty() }?.let { addProperty("product", it) }
                    add("files", JsonArray().apply { snapshots.forEach { s -> add(JsonObject().apply {
                        addProperty("file", s.relative); addProperty("text", s.text); addProperty("revision", s.revision.toString()); addProperty("contentHash", s.hash)
                    }) } })
                }
                // 模块发现和源码取样不读锁文件，从 Core 即将消费锁内容时起才绑定依赖世代。
                val inputDependencies = ReadAction.compute<Long, RuntimeException> {
                    dependencyEpoch.get().also {
                        task.inputDependencies = it
                        task.usesDependencyInputs = type == "scan" && scope == "project"
                    }
                }
                if (task.status == "cancelled" || disposed) return
                val request = bridge.request(type, payload) { task.progress = it; notifyUi() }
                task.requestId = request.id
                if (task.status == "cancelled" || disposed) { bridge.cancel(request.id); return }
                // 文档生成会真实编译示例，耗时远高于静态扫描，不能共用 60 秒预算。
                val result = request.result.get(if (type == "docs") 600 else 60, TimeUnit.SECONDS)
                if (task.status == "cancelled" || disposed || project.isDisposed) return
                val skipped = files.size - snapshots.size
                if (skipped > 0 || missing.isNotEmpty()) {
                    result.addProperty("status", "incomplete")
                    missing.forEach { result.getAsJsonArray("missing").add(it) }
                    if (skipped > 0) result.getAsJsonArray("missing").add("$skipped 个文件无法获取有效快照")
                }
                var stale = epoch.get() != inputEpoch || (scope == "project" && sourceEpoch.get() != inputSources) ||
                    (task.usesDependencyInputs && dependencyEpoch.get() != inputDependencies) || (type == "docs" && task.docsEpoch != docsEpoch.get())
                val qualityInputs = result.getAsJsonObject("data")?.getAsJsonObject("qualityInputs")?.getAsJsonArray("files")
                qualityInputs?.forEach { item ->
                    val identity = item.asJsonObject
                    if (qualitySnapshots.none { it.relative == identity.get("file").asString } &&
                        !qualityInputMatches(identity)) stale = true
                }
                // 文档与质量输入在同一个短读锁内校验并发布，避免部分缓存先行发布。
                ReadAction.run<RuntimeException> {
                    (snapshots + qualitySnapshots).forEach { s ->
                        val document = FileDocumentManager.getInstance().getCachedDocument(s.file)
                        val relative = Path.of(project.basePath!!).relativize(Path.of(s.file.path)).toString().replace('\\', '/')
                        if (disposed || task.status == "cancelled" || !s.file.isValid || document == null ||
                            !s.identity.matches(s.file.url, relative, document.modificationStamp,
                                document.immutableCharSequence.toString(), epoch.get())) stale = true
                    }
                    synchronized(task) {
                        if (disposed || task.status == "cancelled" || project.isDisposed) return@run
                        stale = stale || epoch.get() != inputEpoch || scope == "project" && sourceEpoch.get() != inputSources ||
                            task.usesDependencyInputs && dependencyEpoch.get() != inputDependencies || type == "docs" && task.docsEpoch != docsEpoch.get()
                        if (!stale && type == "scan") snapshots.forEach { s ->
                            cache[s.file.url] = CachedResult(s, result, if (scope == "project") inputSources else null,
                                if (task.usesDependencyInputs) inputDependencies else null)
                        }
                        if (stale) {
                            val reasons = buildList {
                                if (epoch.get() != inputEpoch) add("工程配置已变化")
                                if (scope == "project" && sourceEpoch.get() != inputSources) add("工程源码已变化")
                                if (task.usesDependencyInputs && dependencyEpoch.get() != inputDependencies) add("依赖锁已变化")
                                if (type == "docs" && task.docsEpoch != docsEpoch.get()) add("文档页面表已变化")
                                if (isEmpty()) add("扫描期间文件被修改")
                            }
                            result.addProperty("status", "incomplete")
                            result.getAsJsonArray("missing").add("输入已变化（${reasons.joinToString("、")}），旧结果失效，请重新扫描")
                        }
                        task.result = result
                        task.message = if (stale) "部分输入已变化，旧结果失效" else "${result.getAsJsonArray("findings").size()} 条风险"
                        task.transition(if (stale) "incomplete" else result.get("status").asString)
                        if (!task.automatic && task.status != "cancelled") lastResult = result
                    }
                }
                if (!task.automatic && task.status != "cancelled") archiveResult(result)
                ApplicationManager.getApplication().invokeLater {
                    if (!disposed && !project.isDisposed) snapshots.forEach { s ->
                        PsiManager.getInstance(project).findFile(s.file)?.let { DaemonCodeAnalyzer.getInstance(project).restart(it) }
                    }
                }
            } catch (e: Exception) {
                task.requestId?.let(bridge::cancel)
                task.message = e.cause?.message ?: e.message ?: e.javaClass.simpleName
                task.transition(if (e is CancellationException || e is InterruptedException || disposed) "cancelled" else "failed")
            } finally {
                // FileDocumentManager 对未打开文档使用弱缓存，发布前必须保持快照文档可达。
                // 缓存结果只保存文本身份，不永久占用全部工程 Document。
                java.lang.ref.Reference.reachabilityFence(retainedDocuments)
                files.forEach { running.remove(it.url, task) }
                notifyUi(); refreshProjectView()
            }
    }
    /** Core 工程资源身份由后台读取重核；未保存文档优先原文，不用磁盘覆盖编辑器内容。 */
    private fun qualityInputMatches(identity: JsonObject): Boolean = runCatching {
        val relative = identity.get("file").asString
        val target = QualityInputFiles.guarded(Path.of(project.basePath!!), relative)
        val file = com.intellij.openapi.vfs.LocalFileSystem.getInstance().findFileByNioFile(target)
        val current = if (identity.get("kind").asString == "text" && file != null)
            ReadAction.compute<Pair<String, Boolean>?, RuntimeException> {
                val manager = FileDocumentManager.getInstance()
                manager.getCachedDocument(file)?.let { it.immutableCharSequence.toString() to manager.isDocumentUnsaved(it) }
            } else null
        val expected = identity.get("contentHash").asString
        val diskInput = identity.get("origin").asString == "disk" || identity.get("revision").asString == "configuration"
        if (diskInput) {
            val (raw, hash) = QualityInputFiles.text(Path.of(project.basePath!!), relative,
                identity.get("bytes").asLong, identity.get("kind").asString == "archive")
            hash == expected && (current == null || !current.second && raw != null &&
                QualityInputFiles.savedDocumentMatches(raw, current.first))
        } else current?.let { Protocol.hash(it.first) == expected } == true
    }.getOrDefault(false)
    /** 后台定位返回当前原文；EDT 导航前仍需重核任务世代与 Document 身份。 */
    fun findingText(run: JsonObject, relative: String): String? {
        val task = tasks.firstOrNull { !it.archived && it.result === run } ?: return null
        if (task.inputEpoch != epoch.get() || task.inputSources != sourceEpoch.get() ||
            (task.usesDependencyInputs && task.inputDependencies != dependencyEpoch.get())) return null
        cache.values.firstOrNull { it.snapshot.relative == relative && it.run === run }?.let {
            return ReadAction.compute<String?, RuntimeException> { current(it.snapshot.file)?.snapshot?.text }
        }
        val identity = run.getAsJsonObject("data")?.getAsJsonObject("qualityInputs")?.getAsJsonArray("files")
            ?.map { it.asJsonObject }?.firstOrNull { it.get("file").asString == relative && it.get("kind").asString == "text" } ?: return null
        if (!qualityInputMatches(identity)) return null
        val target = QualityInputFiles.guarded(Path.of(project.basePath!!), relative)
        val file = com.intellij.openapi.vfs.LocalFileSystem.getInstance().findFileByNioFile(target) ?: return null
        val text = ReadAction.compute<String?, RuntimeException> {
            FileDocumentManager.getInstance().getDocument(file)?.immutableCharSequence?.toString()
        } ?: return null
        return text.takeIf { qualityInputMatches(identity) }
    }
    fun findingEligible(run: JsonObject): Boolean = tasks.any { !it.archived && it.result === run &&
        (it.type != "docs" || it.docsEpoch == docsEpoch.get()) &&
        it.inputEpoch == epoch.get() && it.inputSources == sourceEpoch.get() &&
        (!it.usesDependencyInputs || it.inputDependencies == dependencyEpoch.get()) }
    fun cancel(task: QualityTask) {
        if (!task.transition("cancelled")) return
        task.stop?.invoke()
        task.job?.cancel(true); workers.purge()
        task.requestId?.let(bridge::cancel); notifyUi()
        if (task.type == "runtime" && task.requestId != null) archiveRuntime(task)
    }
    fun supplement(task: QualityTask, text: String): CompletableFuture<Unit> {
        check(!disposed && !task.archived && task.type == "agent" && task.status == "running") { "请选择正在运行的会话" }
        val id = task.requestId ?: error("请求尚未就绪，请稍后发送")
        return task.interaction.supplement(text) { bridge.steer(id, it) }.also { future ->
            future.whenComplete { _, _ -> notifyUi() }; notifyUi()
        }
    }
    fun decide(task: QualityTask, approvalId: String, allow: Boolean): CompletableFuture<Unit> {
        check(!disposed && !task.archived && task.status == "running") { "审批所属任务已结束" }
        check(!allow || task.approvalGuard?.invoke() != false) { "输入已变化或存在未保存文档；请重新执行" }
        val id = task.requestId ?: error("请求尚未就绪")
        return task.interaction.decide(approvalId, allow) { ticket, approved -> bridge.approve(id, ticket, approved) }.also { future ->
            future.whenComplete { _, _ -> notifyUi() }; notifyUi()
        }
    }
    fun retryCurrent() { bridge.retry(); scanCurrent() }
    /** CommitCheck 的 IO 调度线程调用；配置读取不依赖曾经打开工作台。 */
    fun resolveCommitPolicy(): String {
        val inputEpoch = epoch.get()
        val request = bridge.request("context", JsonObject().apply {
            addProperty("projectRoot", project.basePath)
            add("configurationFiles", configurationSnapshots())
        })
        try {
            val result = request.result.get(30, TimeUnit.SECONDS)
            check(!disposed && epoch.get() == inputEpoch) { "提交检查期间配置已变化，请重新检查" }
            val context = result.getAsJsonObject("data")
            check(context.get("status").asString == "ready") { "工程配置不完整，无法确定提交策略" }
            projectContext = context
            return context.getAsJsonObject("configuration").get("commitPolicy").asString
        } finally { if (!request.result.isDone) bridge.cancel(request.id) }
    }
    override fun dispose() {
        disposed = true
        toolGeneration++; environmentGeneration++; discovery?.cancel(true); environmentJob?.cancel(true)
        environmentResult?.completeExceptionally(CancellationException("工程已关闭"))
        waiting.values.forEach { it.cancel(false) }; waiting.clear()
        tasks.forEach { it.stop?.invoke(); it.transition("cancelled") }
        bridge.close(); scheduler.shutdownNow(); workers.shutdownNow(); cache.clear(); listeners.clear(); running.clear()
    }
    companion object { fun get(project: Project) = project.getService(QualLensProjectService::class.java) }
}

class QualLensStartupActivity : ProjectActivity {
    override suspend fun execute(project: Project) { QualLensProjectService.get(project).initialize() }
}
