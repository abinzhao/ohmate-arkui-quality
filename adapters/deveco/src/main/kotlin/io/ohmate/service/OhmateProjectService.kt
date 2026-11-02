package io.ohmate.service

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.components.Service
import com.intellij.openapi.editor.EditorFactory
import com.intellij.openapi.editor.event.DocumentEvent
import com.intellij.openapi.editor.event.DocumentListener
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.FileEditorManagerListener
import com.intellij.openapi.project.Project
import com.intellij.openapi.startup.ProjectActivity
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.openapi.vfs.VFileProperty
import com.intellij.openapi.vfs.VirtualFileManager
import com.intellij.openapi.vfs.newvfs.BulkFileListener
import com.intellij.openapi.vfs.newvfs.events.VFileEvent
import com.intellij.psi.PsiManager
import com.intellij.psi.ExternalChangeActionUtil
import com.intellij.codeInsight.daemon.DaemonCodeAnalyzer
import io.ohmate.bridge.CoreBridgeClient
import io.ohmate.bridge.Protocol
import java.nio.file.Path
import java.nio.file.Files
import java.util.concurrent.*
import java.util.concurrent.atomic.AtomicLong

data class Snapshot(val file: VirtualFile, val relative: String, val revision: Long, val text: String, val hash: String,
                    val identity: InputIdentity)
data class CachedResult(val snapshot: Snapshot, val run: JsonObject, val projectSources: Long? = null)
class QualityTask(val label: String, val automatic: Boolean, val type: String = "scan", val archived: Boolean = false) {
    @Volatile var status = "queued"
    @Volatile var message = ""
    @Volatile var requestId: String? = null
    @Volatile var result: JsonObject? = null
    @Volatile var job: Future<*>? = null
    @Volatile var progress = 0.0
    @Volatile var stop: (() -> Unit)? = null
    @Volatile var uiMutationMs: Double? = null
    @Volatile var childPid: Long? = null
    @Volatile var inputEpoch = -1L
    @Volatile var inputSources = -1L
    @Volatile var refreshingInputs = false
    @Volatile var conversation: JsonObject? = null
    val agentEvents = CopyOnWriteArrayList<JsonObject>()
    @Synchronized fun transition(next: String): Boolean {
        if (!Protocol.canTransition(status, next)) return false
        status = next; return true
    }
    override fun toString() = "$label · $status${if (message.isEmpty()) "" else " · $message"}"
}

/** 构造不扫描；初始化监听后，只在文档变化或明确用户任务时请求分析。 */
@Service(Service.Level.PROJECT)
class OhmateProjectService(private val project: Project) : Disposable {
    val bridge = CoreBridgeClient(project.basePath ?: ".")
    val cache = ConcurrentHashMap<String, CachedResult>()
    val tasks = TaskHistory()
    private val listeners = CopyOnWriteArrayList<() -> Unit>()
    private val scheduler = ScheduledThreadPoolExecutor(1) { r -> Thread(r, "OHMate-debounce").apply { isDaemon = true } }
        .apply { removeOnCancelPolicy = true }
    private val workers = ThreadPoolExecutor(2, 2, 0, TimeUnit.MILLISECONDS, ArrayBlockingQueue(16),
        ThreadFactory { r -> Thread(r, "OHMate-background").apply { isDaemon = true } }, ThreadPoolExecutor.AbortPolicy())
    private val epoch = AtomicLong()
    private val sourceEpoch = AtomicLong()
    private val waiting = ConcurrentHashMap<String, ScheduledFuture<*>>()
    private val running = ConcurrentHashMap<String, QualityTask>()
    @Volatile private var initialized = false
    @Volatile private var disposed = false
    private var applyingIntegration: QualityTask? = null
    @Volatile var lastResult: JsonObject? = null
    @Volatile var automatic = true
    private val archive = ReportArchive(Path.of(project.basePath ?: "."))
    @Volatile var archiveWarning = ""
    @Volatile var projectContext: JsonObject? = null
        private set
    @Volatile var tools = "正在自动识别本机工具…"
        private set
    private var discovery: Future<*>? = null
    private var toolGeneration = 0L
    fun discoverTools(nodePath: String = OhmatePreferences.get(project).state.nodePath) {
        val current = ++toolGeneration
        discovery?.cancel(true); tools = "正在识别 Node 与解析器…"; notifyUi()
        discovery = workers.submit {
            val result = runCatching {
                val node = ToolDiscovery.node(nodePath)
                "Node ${node.version}\n${node.path}\nArkTS 解析器：${ToolDiscovery.parser()}"
            }.getOrElse { it.message ?: "工具识别失败" }
            ApplicationManager.getApplication().invokeLater {
                if (!disposed && current == toolGeneration) { tools = result; notifyUi() }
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
        OhmatePreferences.get(project).state.let { automatic = it.automatic; bridge.configuredNode = it.nodePath }
        discoverTools()
        connectCore(false)
        EditorFactory.getInstance().eventMulticaster.addDocumentListener(object : DocumentListener {
            override fun documentChanged(event: DocumentEvent) {
                val file = FileDocumentManager.getInstance().getFile(event.document) ?: return
                // The editor multicaster is application-wide, including other open projects.
                if (!projectInput(file.path)) return
                if (configurationFile(file))
                    configurationChanged(ExternalChangeActionUtil.isExternalDocumentChangeInProgress())
                else invalidate(file)
            }
        }, this)
        project.messageBus.connect(this).subscribe(FileEditorManagerListener.FILE_EDITOR_MANAGER, object : FileEditorManagerListener {
            override fun fileOpened(source: FileEditorManager, file: VirtualFile) { schedule(file) }
        })
        project.messageBus.connect(this).subscribe(VirtualFileManager.VFS_CHANGES, object : BulkFileListener {
            override fun before(events: List<VFileEvent>) {
                val relevant = events.filter { projectInput(it.path) }
                if (relevant.any { QualityInputFiles.relevant(it.path) || it.file?.isDirectory == true })
                    configurationChanged(relevant.all { it.isFromRefresh })
                else relevant.forEach { event -> event.file?.let(::invalidate) ?: sourceEpoch.incrementAndGet() }
            }
        })
        FileEditorManager.getInstance(project).openFiles.forEach(::schedule)
        workers.submit {
            archive.load().asReversed().forEach { report ->
                val task = QualityTask("历史 ${report.get("taskType").asString}", false, report.get("taskType").asString, true)
                task.status = report.get("status").asString; task.result = report
                task.message = "归档，仅供阅读，不能满足当前检查"; tasks.add(task)
            }
            notifyUi()
        }
    }
    fun subscribe(listener: () -> Unit): AutoCloseable {
        listeners.add(listener)
        return AutoCloseable { listeners.remove(listener) }
    }
    private fun notifyUi() {
        tasks.trim()
        if (disposed || project.isDisposed) return
        ApplicationManager.getApplication().invokeLater {
            if (!disposed && !project.isDisposed) {
                listeners.forEach { it() }
                com.intellij.ide.projectView.ProjectView.getInstance(project).refresh()
            }
        }
    }
    private fun projectInput(path: String): Boolean {
        val root = project.basePath ?: return false
        val base = Path.of(root).normalize()
        val target = Path.of(path).normalize()
        return target.startsWith(base) && base.relativize(target).none {
            it.toString() in setOf("build", "oh_modules", "node_modules", ".git", ".idea", ".ohmate", ".preview", ".hvigor")
        }
    }
    private fun belongs(file: VirtualFile): Boolean =
        file.isValid && file.extension in setOf("ets", "ts") && projectInput(file.path)
    fun invalidate(file: VirtualFile) {
        sourceEpoch.incrementAndGet()
        // 删除/重命名后不再属于扫描范围，也必须淘汰此前缓存和请求。
        cache.remove(file.url)
        running.remove(file.url)?.let(::cancel)
        waiting.remove(file.url)?.cancel(false)
        notifyUi(); schedule(file)
    }
    fun configurationChanged() = configurationChanged(false)
    private fun configurationChanged(fromRefresh: Boolean) {
        epoch.incrementAndGet()
        cache.clear(); projectContext = null; lastResult = null
        tasks.filter { it !== applyingIntegration && !(fromRefresh && it.refreshingInputs) &&
            it.status in setOf("queued", "running") }.forEach(::cancel)
        waiting.values.forEach { it.cancel(false) }; waiting.clear()
        notifyUi()
        FileEditorManager.getInstance(project).openFiles.forEach(::schedule)
    }
    private fun configurationFile(file: VirtualFile): Boolean = QualityInputFiles.relevant(file.path)
    private fun configurationSnapshots(sourceFiles: Boolean = false): JsonObject = ReadAction.compute<JsonObject, RuntimeException> {
        val root = Path.of(project.basePath ?: ".").normalize()
        JsonObject().apply {
            FileDocumentManager.getInstance().unsavedDocuments.forEach { document ->
                val file = FileDocumentManager.getInstance().getFile(document)
                if (file != null && (if (sourceFiles) file.path.endsWith(".ets") ||
                    Regex("/src/main/resources/base/profile/[^/]+\\.json$").containsMatchIn(file.path)
                    else QualityInputFiles.configuration(file.path)) && projectInput(file.path)) {
                    val text = document.immutableCharSequence.toString()
                    require(text.toByteArray(Charsets.UTF_8).size <= 1024 * 1024) { "配置快照超过 1 MiB" }
                    addProperty(root.relativize(Path.of(file.path)).toString().replace('\\', '/'), text)
                }
            }
        }
    }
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
                val files = ArrayList<VirtualFile>()
                var truncated = false
                fun walk(file: VirtualFile) {
                    if (disposed || task.status == "cancelled" || Thread.currentThread().isInterrupted ||
                        file.`is`(VFileProperty.SYMLINK)) return
                    if (file.name in setOf("build", "oh_modules", "node_modules", ".git", ".idea", ".preview")) return
                    if (files.size >= 5000) { truncated = true; return }
                    if (file.isDirectory) file.children.forEach(::walk) else if (belongs(file)) files.add(file)
                }
                com.intellij.openapi.vfs.LocalFileSystem.getInstance().findFileByPath(root)?.let(::walk)
                if (disposed || task.status == "cancelled" || Thread.currentThread().isInterrupted) return@submit
                check(files.isNotEmpty()) { "没有可扫描的 ArkTS 文件" }
                files.forEach { running[it.url] = task }
                analyzeFiles(task, files, if (truncated) listOf("文件范围达到 5000 上限，工程未全量检查") else emptyList(), type,
                    "project", inputEpoch, inputSources)
            } catch (e: Exception) {
                task.message = e.message ?: "工程扫描失败"
                task.transition(if (e is InterruptedException || disposed) "cancelled" else "failed")
            } finally { notifyUi() }
        } } catch (_: RejectedExecutionException) {
            task.message = "后台任务队列已满，请稍后重试"; task.transition("failed"); notifyUi()
        }
        return task
    }
    fun generateDocs() = scanProject("docs")
    fun updatePreferences(node: String, endpoint: String, model: String, auto: Boolean) {
        OhmatePreferences.validate(node, endpoint, model)
        updatePreferences(OhmatePreferences.Options(node, endpoint, model, auto,
            OhmatePreferences.get(project).state.product))
    }
    fun updatePreferences(options: OhmatePreferences.Options) {
        val previousNode = bridge.configuredNode
        OhmatePreferences.get(project).loadState(options)
        automatic = options.automatic; bridge.configuredNode = options.nodePath
        if (previousNode != options.nodePath) { discoverTools(options.nodePath); connectCore() }
        configurationChanged()
    }
    fun selectModel(id: String) {
        val options = OhmatePreferences.get(project).state.detached()
        require(id.isEmpty() || options.models.any { it.id == id } || id == "trae-cli" && options.traeEnabled) { "模型不存在" }
        updatePreferences(options.copy(activeModelId = id))
    }
    fun inspectContext() = runTask("工程配置", "context", JsonObject())
    fun selectProduct(name: String): QualityTask? {
        require(projectContext?.getAsJsonArray("products")?.any { it.asJsonObject.get("name").asString == name } == true) { "PRODUCT" }
        val preferences = OhmatePreferences.get(project)
        preferences.loadState(preferences.state.copy(product = name)); configurationChanged(); return inspectContext()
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
    private fun runToolchain(sync: Boolean): QualityTask {
        val buildOptions = OhmatePreferences.get(project).state.detached()
        val task = QualityTask(if (sync) "工程依赖与配置同步" else "Hvigor 构建与质量检查 · ${buildOptions.buildMode}", false, if (sync) "sync" else "build")
        tasks.add(task); notifyUi()
        val inputEpoch = epoch.get()
        val inputSources = sourceEpoch.get()
        try { task.job = workers.submit {
            var child: Process? = null
            var timer: ScheduledFuture<*>? = null
            try {
                if (!task.transition("running")) return@submit
                OhmatePreferences.validate(buildOptions)
                val root = Path.of(project.basePath ?: error("CONTEXT"))
                check(ReadAction.compute<Boolean, RuntimeException> {
                    FileDocumentManager.getInstance().unsavedDocuments.none { doc ->
                        FileDocumentManager.getInstance().getFile(doc)?.path?.let { Path.of(it).startsWith(root) } == true
                    }
                }) { "存在未保存的工程文件；请自行保存后构建，OHMate 不静默保存" }
                val context = projectContext ?: error("请先执行工程配置检查并选择产品")
                check(context.get("status").asString == "ready") { "工程配置不完整" }
                val products = context.getAsJsonArray("products").map { it.asJsonObject.get("name").asString }
                val product = OhmatePreferences.get(project).state.product.takeIf { it in products }
                    ?: products.singleOrNull() ?: error("请选择构建产品")
                check(Files.exists(root.resolve(".ohmate/integration.json")) &&
                    !Files.isSymbolicLink(root.resolve(".ohmate"))) { "请先应用质量接入计划" }
                val home = Path.of(com.intellij.openapi.application.PathManager.getHomePath())
                val node = home.resolve("tools/node/bin/node").toString()
                val hvigor = home.resolve("tools/hvigor/bin/hvigorw.js").toString()
                val steps = if (sync) listOf(
                    "安装依赖" to listOf(node, home.resolve("tools/ohpm/bin/pm-cli.js").toString(), "install", "--all"),
                    "同步配置" to listOf(node, hvigor, "--sync", "--mode", "project", "-p", "product=$product",
                        "-p", "buildMode=${buildOptions.buildMode}", "--no-daemon"))
                    else listOf("构建" to listOf(node, hvigor, "assembleApp", "--mode", "project",
                        "-p", "product=$product", "-p", "buildMode=${buildOptions.buildMode}", "--no-daemon"))
                for ((phase, command) in steps) {
                if (disposed || task.status == "cancelled" || Thread.currentThread().isInterrupted) return@submit
                if (epoch.get() != inputEpoch || sourceEpoch.get() != inputSources) {
                    task.message = "$phase 前输入已变化，请重试"; task.transition("incomplete"); return@submit
                }
                task.message = "$phase · 后台运行"; notifyUi()
                val builder = ProcessBuilder(command)
                    .directory(root.toFile()).redirectErrorStream(true)
                builder.environment()["JAVA_HOME"] = home.resolve("jbr/Contents/Home").toString()
                builder.environment()["DEVECO_SDK_HOME"] = home.resolve("sdk").toString()
                builder.environment()["DEVECO_HOME"] = home.toString()
                builder.environment()["OHMATE_DEBUG_KIT"] = buildOptions.debugKitRequest
                val process = builder.start(); child = process
                task.childPid = process.pid()
                val stop = {
                    val descendants = process.descendants().use { it.toList() }
                    descendants.forEach { it.destroy() }; process.destroy()
                    scheduler.schedule({ descendants.forEach { it.destroyForcibly() }; process.destroyForcibly() }, 1, TimeUnit.SECONDS)
                    Unit
                }
                task.stop = stop
                if (task.status == "cancelled") { stop(); return@submit }
                val timedOut = java.util.concurrent.atomic.AtomicBoolean()
                timer = scheduler.schedule({ timedOut.set(true); stop() }, 180, TimeUnit.SECONDS)
                val log = StringBuilder()
                process.inputStream.reader(Charsets.UTF_8).use { reader ->
                    val buffer = CharArray(4096)
                    while (true) {
                        val count = reader.read(buffer); if (count < 0) break
                        if (log.length < 1024 * 1024) log.append(buffer, 0, minOf(count, 1024 * 1024 - log.length))
                    }
                }
                val code = process.waitFor()
                if (task.status != "cancelled") {
                    task.message = if (timedOut.get()) "$phase 超时" else "$phase exit $code\n${log.takeLast(12000)}"
                    if (timedOut.get() || code != 0) {
                        task.transition(if (!timedOut.get() && log.contains("RELEASE_GUARD: incomplete")) "incomplete" else "failed")
                        return@submit
                    }
                    if (epoch.get() != inputEpoch || sourceEpoch.get() != inputSources) {
                        task.transition("incomplete"); return@submit
                    }
                }
                timer.cancel(false); timer = null; task.stop = null
                }
                task.transition("completed")
            } catch (e: Exception) {
                task.message = e.message ?: "工具链失败"; task.transition(if (e is InterruptedException) "cancelled" else "failed")
            } finally {
                timer?.cancel(false); child?.let { if (it.isAlive) { it.descendants().forEach { p -> p.destroy() }; it.destroy() } }
                task.stop = null; task.childPid = null; notifyUi()
            }
        } } catch (_: RejectedExecutionException) { task.message = "后台队列已满"; task.transition("failed"); notifyUi() }
        return task
    }
    fun runTask(label: String, type: String, input: JsonObject): QualityTask? {
        if (disposed) return null
        val task = QualityTask(label, false, type)
        if (type == "agent") task.conversation = JsonObject().apply {
            addProperty("prompt", input.get("prompt")?.asString ?: "")
            add("history", input.getAsJsonArray("history")?.deepCopy() ?: JsonArray())
        }
        tasks.add(task); notifyUi()
        var inputEpoch = epoch.get()
        var inputSources = sourceEpoch.get()
        try { task.job = workers.submit {
            try {
                if (!task.transition("running")) return@submit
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
                    inputEpoch = epoch.get(); inputSources = sourceEpoch.get()
                }
                val payload = input.deepCopy().apply {
                    addProperty("projectRoot", project.basePath)
                    if (type == "integration") add("sourceFiles", configurationSnapshots(true))
                    if (type != "agent") add("configurationFiles", configurationSnapshots())
                    else add("snapshots", ReadAction.compute<JsonArray, RuntimeException> {
                        val snapshots = (input.getAsJsonArray("snapshots") ?: JsonArray()).deepCopy()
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
                        FileDocumentManager.getInstance().unsavedDocuments.forEach { document ->
                            val file = FileDocumentManager.getInstance().getFile(document)
                            if (file != null && belongs(file)) {
                                val relative = root.relativize(Path.of(file.path)).toString().replace('\\', '/')
                                if (snapshots.none { it.asJsonObject.get("file")?.asString == relative }) {
                                    val text = document.immutableCharSequence.toString()
                                    require(text.toByteArray(Charsets.UTF_8).size <= 512 * 1024) { "未保存源码超过单文件快照上限" }
                                    snapshots.add(JsonObject().apply {
                                        addProperty("file", relative); addProperty("text", text)
                                        addProperty("revision", document.modificationStamp.toString()); addProperty("contentHash", Protocol.hash(text))
                                    })
                                }
                            }
                        }
                        require(snapshots.size() <= 64 && snapshots.toString().toByteArray(Charsets.UTF_8).size <= 4 * 1024 * 1024) { "未保存源码超过会话快照上限" }
                        snapshots
                    })
                    OhmatePreferences.get(project).state.product.takeIf { it.isNotEmpty() }?.let { addProperty("product", it) }
                    if (type in setOf("crash", "agent")) OhmatePreferences.get(project).state.let { options ->
                        if (type == "crash") {
                            // Retries use the current selected transport, never a stale provider or credential.
                            remove("model"); remove("provider")
                            if (options.activeModelId == "trae-cli") {
                                require(options.traeEnabled) { "TRAE_DISABLED: 实验通道已关闭，请重新启用后再试" }
                                add("provider", JsonObject().apply {
                                    addProperty("type", "trae-cli"); addProperty("enabled", true)
                                    addProperty("path", options.traePath); addProperty("model", options.traeModel)
                                })
                            } else if (OhmatePreferences.isDeepSeek(options.endpoint)) add("provider", JsonObject().apply {
                                addProperty("type", "deepseek"); addProperty("endpoint", options.endpoint); addProperty("model", options.model)
                            }) else if (options.endpoint.isNotEmpty()) add("model", JsonObject().apply {
                                addProperty("endpoint", options.endpoint); addProperty("model", options.model)
                            })
                        }
                        // A retry retains its input, but transport permission and settings are current.
                        if (type == "agent") {
                            val useTrae = getAsJsonObject("provider")?.get("type")?.asString == "trae-cli" ||
                                options.activeModelId == "trae-cli"
                            if (useTrae) require(options.traeEnabled) { "TRAE_DISABLED: 实验通道已关闭，请重新启用后再试" }
                            add("provider", JsonObject().apply {
                                if (useTrae) {
                                    addProperty("type", "trae-cli"); addProperty("enabled", true)
                                    addProperty("path", options.traePath); addProperty("model", options.traeModel)
                                } else {
                                    require(options.endpoint.isNotEmpty()) { "请在设置中配置模型或启用 TRAE CLI 测试通道" }
                                    addProperty("type", if (OhmatePreferences.isDeepSeek(options.endpoint)) "deepseek" else "local")
                                    addProperty("endpoint", options.endpoint); addProperty("model", options.model)
                                }
                            })
                        }
                        if (options.memoryEnabled || options.rulesEnabled) add("userContext", JsonObject().apply {
                            addProperty("memory", if (options.memoryEnabled) options.memory else "")
                            addProperty("rules", if (options.rulesEnabled) options.rules else "")
                        })
                    }
                }
                if (task.status == "cancelled" || disposed || Thread.currentThread().isInterrupted) return@submit
                val request = bridge.request(type, payload, onEvent = { event ->
                    if (task.status == "running" && task.agentEvents.size < 40) {
                        task.agentEvents.add(event.deepCopy()); task.message = event.get("text")?.asString?.take(200) ?: ""
                        notifyUi()
                    }
                }) { task.progress = it; notifyUi() }
                task.requestId = request.id
                if (task.status == "cancelled") { bridge.cancel(request.id); return@submit }
                val result = request.result.get(if (type == "agent") 200 else 120, TimeUnit.SECONDS)
                synchronized(task) {
                    if (disposed || task.status == "cancelled") return@submit
                    if (epoch.get() != inputEpoch || type == "agent" && sourceEpoch.get() != inputSources) {
                        result.addProperty("status", "incomplete"); result.getAsJsonArray("missing").add("工程配置已变化，结果失效")
                    }
                    task.result = result; task.transition(result.get("status").asString); lastResult = result
                    if (type == "context" && epoch.get() == inputEpoch) projectContext = result.getAsJsonObject("data")
                }
                archiveResult(result)
            } catch (e: Exception) {
                task.requestId?.let(bridge::cancel)
                task.message = e.cause?.message ?: e.message ?: e.javaClass.simpleName
                task.transition(if (e is InterruptedException || e is CancellationException) "cancelled" else "failed")
            } finally { notifyUi() }
        } } catch (_: RejectedExecutionException) {
            task.message = "后台任务队列已满"; task.transition("failed"); notifyUi()
        }
        return task
    }
    private fun archiveResult(result: JsonObject) {
        runCatching { archive.save(result) }.onFailure { archiveWarning = "归档失败：${it.javaClass.simpleName}" }
    }
    fun exportResult(result: JsonObject, target: Path, format: String) {
        try { workers.submit {
            try {
                val content = when (format) {
                    "html" -> result.getAsJsonObject("data")?.get("html")?.asString ?: error("当前结果不含 HTML")
                    "md" -> result.getAsJsonObject("data")?.get("markdown")?.asString ?: buildString {
                        append("# OHMate ${result.get("taskType").asString}\n\n状态：${result.get("status").asString}\n\n")
                        append("输入：${result.get("inputHash").asString}\n\n")
                        result.getAsJsonArray("findings").forEach { f -> append("- ${f.asJsonObject.get("message").asString}\n") }
                        append("\n缺失：${result.getAsJsonArray("missing")}\n错误：${result.getAsJsonArray("errors")}\n")
                    }
                    else -> result.toString()
                }
                java.nio.file.Files.writeString(target, content)
                failedOrMessage("报告导出", "已导出 ${target.fileName}", false)
            } catch (e: Exception) { failedTask("报告导出", e.message ?: "导出失败") }
        } } catch (_: RejectedExecutionException) { failedTask("报告导出", "后台队列已满") }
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
    fun current(file: VirtualFile): CachedResult? {
        val result = cache[file.url] ?: return null
        val document = FileDocumentManager.getInstance().getCachedDocument(file) ?: return null
        val relative = project.basePath?.let { Path.of(it).relativize(Path.of(file.path)).toString().replace('\\', '/') } ?: return null
        return result.takeIf { file.isValid && it.snapshot.identity.matches(file.url, relative, document.modificationStamp,
            document.immutableCharSequence.toString(), epoch.get()) &&
            (it.projectSources == null || it.projectSources == sourceEpoch.get()) }
    }
    fun scanFiles(files: List<VirtualFile>, auto: Boolean, missing: List<String> = emptyList(), type: String = "scan"): QualityTask? {
        if (disposed || files.isEmpty()) return null
        val task = QualityTask(if (type == "docs") "组件与工具文档" else if (auto) "自动检查 ${files.first().name}" else if (files.size == 1) "扫描 ${files.first().name}" else "工程扫描", auto, type)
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
                             scope: String = "current-file", inputEpoch: Long = epoch.get(), inputSources: Long = sourceEpoch.get()) {
            val retainedDocuments = ArrayList<com.intellij.openapi.editor.Document>()
            try {
                if (disposed || task.status == "cancelled") return
                if (task.status == "queued" && !task.transition("running")) return
                task.inputEpoch = inputEpoch; task.inputSources = inputSources
                var bytes = 0
                val snapshots = files.mapNotNull { file ->
                    if (disposed || task.status == "cancelled" || Thread.currentThread().isInterrupted) return
                    val s = snapshot(file, retainedDocuments) ?: return@mapNotNull null
                    val size = s.text.toByteArray(Charsets.UTF_8).size
                    if (size > 1024 * 1024 || bytes + size > 4 * 1024 * 1024) null else { bytes += size; s }
                }
                if (disposed || task.status == "cancelled") return
                check(snapshots.isNotEmpty()) { "范围内没有有效文件" }
                val qualitySnapshots = if (type == "scan" && scope == "project") ReadAction.compute<List<Snapshot>, RuntimeException> {
                    var qualityBytes = 0
                    FileDocumentManager.getInstance().unsavedDocuments.mapNotNull { document ->
                        val file = FileDocumentManager.getInstance().getFile(document) ?: return@mapNotNull null
                        if (!configurationFile(file) || file.extension in setOf("har", "hsp") ||
                            !Path.of(file.path).normalize().startsWith(Path.of(project.basePath!!).normalize()) ||
                            file.path.split('/').any { it in setOf("build", "oh_modules", "node_modules", ".git", ".idea", ".ohmate", ".preview") })
                            return@mapNotNull null
                        val text = document.immutableCharSequence.toString()
                        qualityBytes += text.toByteArray(Charsets.UTF_8).size
                        require(qualityBytes <= 1024 * 1024) { "未保存质量输入超过 1 MiB" }
                        retainedDocuments.add(document)
                        val relative = Path.of(project.basePath!!).relativize(Path.of(file.path)).toString().replace('\\', '/')
                        Snapshot(file, relative, document.modificationStamp, text, Protocol.hash(text),
                            InputIdentity(file.url, relative, document.modificationStamp, Protocol.hash(text), inputEpoch))
                    }
                } else emptyList()
                task.message = "分析 ${snapshots.size} 个文件"; notifyUi()
                val payload = JsonObject().apply {
                    addProperty("projectRoot", project.basePath)
                    addProperty("configurationHash", epoch.get().toString())
                    add("configurationFiles", configurationSnapshots())
                    if (type == "docs") addProperty("locale", io.ohmate.ui.WorkbenchText.contentLocale)
                    if (type == "scan") {
                        addProperty("scanScope", scope)
                        if (scope == "project") add("qualityFiles", JsonArray().apply { qualitySnapshots.forEach { s ->
                            add(JsonObject().apply {
                                addProperty("file", s.relative); addProperty("text", s.text)
                                addProperty("revision", s.revision.toString()); addProperty("contentHash", s.hash)
                            })
                        } })
                    }
                    OhmatePreferences.get(project).state.product.takeIf { it.isNotEmpty() }?.let { addProperty("product", it) }
                    add("files", JsonArray().apply { snapshots.forEach { s -> add(JsonObject().apply {
                        addProperty("file", s.relative); addProperty("text", s.text); addProperty("revision", s.revision.toString()); addProperty("contentHash", s.hash)
                    }) } })
                }
                val request = bridge.request(type, payload) { task.progress = it; notifyUi() }
                task.requestId = request.id
                if (task.status == "cancelled" || disposed) { bridge.cancel(request.id); return }
                val result = request.result.get(60, TimeUnit.SECONDS)
                if (task.status == "cancelled" || disposed || project.isDisposed) return
                val skipped = files.size - snapshots.size
                if (skipped > 0 || missing.isNotEmpty()) {
                    result.addProperty("status", "incomplete")
                    missing.forEach { result.getAsJsonArray("missing").add(it) }
                    if (skipped > 0) result.getAsJsonArray("missing").add("$skipped 个文件无法获取有效快照")
                }
                var stale = epoch.get() != inputEpoch || (scope == "project" && sourceEpoch.get() != inputSources)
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
                        stale = stale || epoch.get() != inputEpoch || scope == "project" && sourceEpoch.get() != inputSources
                        if (!stale && type == "scan") snapshots.forEach { s ->
                            cache[s.file.url] = CachedResult(s, result, if (scope == "project") inputSources else null)
                        }
                        if (stale) {
                            result.addProperty("status", "incomplete")
                            result.getAsJsonArray("missing").add("输入已变化，旧结果失效，请重新扫描")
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
                notifyUi()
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
        if (task.inputEpoch != epoch.get() || task.inputSources != sourceEpoch.get()) return null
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
        it.inputEpoch == epoch.get() && it.inputSources == sourceEpoch.get() }
    fun cancel(task: QualityTask) {
        if (!task.transition("cancelled")) return
        task.stop?.invoke()
        task.job?.cancel(true); workers.purge()
        task.requestId?.let(bridge::cancel); notifyUi()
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
        toolGeneration++; discovery?.cancel(true)
        waiting.values.forEach { it.cancel(false) }; waiting.clear()
        tasks.forEach { it.stop?.invoke(); it.transition("cancelled") }
        bridge.close(); scheduler.shutdownNow(); workers.shutdownNow(); cache.clear(); listeners.clear(); running.clear()
    }
    companion object { fun get(project: Project) = project.getService(OhmateProjectService::class.java) }
}

class OhmateStartupActivity : ProjectActivity {
    override suspend fun execute(project: Project) { OhmateProjectService.get(project).initialize() }
}
