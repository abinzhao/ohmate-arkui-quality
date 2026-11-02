package io.ohmate.ui

import com.google.gson.JsonObject
import com.google.gson.JsonArray
import com.intellij.ide.ui.LafManagerListener
import com.intellij.ide.ui.UISettingsListener
import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.OpenFileDescriptor
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VirtualFile
import io.ohmate.bridge.Protocol
import io.ohmate.service.*
import java.nio.file.Path
import java.util.IdentityHashMap
import java.util.concurrent.Future
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import com.intellij.util.concurrency.AppExecutorUtil
import com.intellij.openapi.wm.ToolWindowManager
import javax.swing.*

private data class FileReference(val file: VirtualFile, val identity: InputIdentity)

/** 编排现有服务动作；所有写入与导航资格仍由当前输入/报告守卫决定。 */
class WorkbenchController(private val project: Project) : Disposable {
    private val service = OhmateProjectService.get(project)
    val state = WorkbenchUiState()
    val panel = WorkbenchPanel(this)
    private var reference: FileReference? = null
    private var evidenceReference: Pair<String, String>? = null
    private val retries = IdentityHashMap<QualityTask, () -> QualityTask?>()
    private var subscription: AutoCloseable? = null
    private var returnPage = "home"
    private var documentReturnPage = "home"
    private var fileSearch: Future<*>? = null
    private var fileSearchGeneration = 0L
    private var fileLoad: Future<*>? = null
    private var fileLoadGeneration = 0L
    private var projected: JsonObject? = null
    private var projection: Future<*>? = null
    private var generation = 0L
    private var disposed = false
    private var previewJob: Future<*>? = null
    private var previewTimeout: Future<*>? = null
    private var previewGeneration = 0L
    private var kitContextTask: QualityTask? = null
    @Volatile private var nativePreview: NativePreview? = null
    fun initialize() {
        subscription = service.subscribe(::refresh)
        project.messageBus.connect(this).subscribe(LafManagerListener.TOPIC, LafManagerListener {
            if (!disposed) { panel.result.themeChanged(); panel.documents.themeChanged(); panel.repaint() }
        })
        project.messageBus.connect(this).subscribe(UISettingsListener.TOPIC, UISettingsListener {
            ApplicationManager.getApplication().invokeLater {
                if (!disposed) { panel.result.themeChanged(); panel.documents.themeChanged(); panel.revalidate(); panel.repaint() }
            }
        })
        refresh()
    }
    private fun showError(message: String) {
        if (panel.page == "documents") panel.documents.showMessage(message) else panel.composer.showError(message)
    }
    private fun safe(action: () -> Unit) {
        panel.composer.showError(null)
        runCatching(action).onFailure { showError(WorkbenchText.localize(it.message ?: "操作失败")) }
    }
    fun newTask() {
        if (!leaveSettings()) return
        state.select(null); reference = null; evidenceReference = null
        fileLoadGeneration++; fileLoad?.cancel(true)
        panel.composer.clearDraft()
        panel.composer.showError(null); panel.showPage("home"); refresh()
    }
    fun selectTask(task: QualityTask) {
        if (!leaveSettings()) return
        state.select(task); panel.showPage("result"); refresh()
    }
    fun back() { panel.showPage(if (state.selectedTask == null) "home" else "result") }
    fun showHistory() {
        if (!leaveSettings()) return
        panel.historyTasks(service.tasks.asReversed())
        if (panel.page == "history") back() else panel.showPage("history")
    }
    fun showSettings() {
        if (panel.page == "settings") return
        returnPage = panel.page; panel.preferences.load(OhmatePreferences.get(project).state); panel.showPage("settings")
    }
    fun saveSettings() {
        val options = panel.preferences.draft()
        service.updatePreferences(options)
        refresh()
    }
    private fun leaveSettings(): Boolean {
        if (panel.page != "settings" || !panel.preferences.dirty()) return true
        val choice = JOptionPane.showOptionDialog(panel, WorkbenchText.text("当前工程设置尚未保存", "Project settings have unsaved changes"),
            WorkbenchText.text("OHMate 设置", "OHMate Settings"), JOptionPane.DEFAULT_OPTION, JOptionPane.PLAIN_MESSAGE, null,
            arrayOf(WorkbenchText.text("保存", "Save"), WorkbenchText.text("放弃", "Discard"), WorkbenchText.text("继续编辑", "Keep editing")),
            WorkbenchText.text("继续编辑", "Keep editing"))
        return when (choice) {
            0 -> { saveSettings(); !panel.preferences.dirty() }
            1 -> { panel.preferences.load(OhmatePreferences.get(project).state); true }
            else -> false
        }
    }
    fun backFromSettings() { if (leaveSettings()) panel.showPage(returnPage) }
    fun showDocuments() {
        if (panel.page == "documents" || !leaveSettings()) return
        documentReturnPage = if (panel.page == "settings") returnPage else panel.page
        panel.showPage("documents")
    }
    fun backFromDocuments() { panel.showPage(documentReturnPage.takeIf { it != "documents" } ?: "home") }
    fun generateDocuments() {
        safe { launch { service.generateDocs() } }; panel.showPage("documents")
    }
    fun discoverTools() { service.discoverTools(panel.preferences.node.text.trim()) }
    fun settingsTool(action: String) = safe {
        when (action) {
            "context", "integration", "build" -> dispatch(action)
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
            "trae-test" -> {
                val options = OhmatePreferences.get(project).state
                require(options.traeEnabled) { "请先启用 TRAE CLI 测试通道" }
                val input = JsonObject().apply {
                    addProperty("prompt", "请回复 OHMate connection OK，确认模型连接正常。无需调用分析工具。")
                    add("provider", JsonObject().apply {
                        addProperty("type", "trae-cli"); addProperty("enabled", true)
                        addProperty("path", options.traePath); addProperty("model", options.traeModel)
                    })
                }
                launch { service.runTask("TRAE CLI 连接测试", "agent", input) }
            }
        }
    }
    fun inspectProject() = safe { dispatch("context") }
    fun selectModel(id: String) = safe { service.selectModel(id) }
    fun selectProduct(name: String) = safe {
        when (name) {
            "工程配置…" -> dispatch("context")
            "质量接入…" -> dispatch("integration")
            "依赖同步…" -> launch { service.syncProject() }
            "构建检查…" -> dispatch("build")
            else -> if (OhmatePreferences.get(project).state.product != name) launch { service.selectProduct(name) }
        }
    }
    private fun chooseProduct() {
        val products = service.projectContext?.getAsJsonArray("products")
            ?.map { it.asJsonObject.get("name").asString } ?: emptyList()
        if (products.isEmpty()) { dispatch("context"); return }
        val current = OhmatePreferences.get(project).state.product.takeIf { it in products } ?: products.first()
        val chosen = JOptionPane.showInputDialog(panel, WorkbenchText.text("选择质量检查产品", "Select a product to check"),
            WorkbenchText.text("OHMate 产品", "OHMate Product"), JOptionPane.PLAIN_MESSAGE,
            null, products.toTypedArray(), current) as? String ?: return
        launch { service.selectProduct(chosen) }
    }
    fun previewDocument(run: JsonObject) {
        val html = run.getAsJsonObject("data")?.get("html")?.asString ?: return
        ApplicationManager.getApplication().executeOnPooledThread {
            val file = runCatching {
                require(html.toByteArray(Charsets.UTF_8).size <= 8 * 1024 * 1024) { "文档超过预览上限" }
                java.nio.file.Files.createTempFile("ohmate-components-", ".html").also {
                    java.nio.file.Files.writeString(it, html); it.toFile().deleteOnExit()
                }
            }
            ApplicationManager.getApplication().invokeLater {
                if (!disposed) file.onSuccess { com.intellij.ide.BrowserUtil.browse(it.toUri()) }
                    .onFailure { showError(it.message ?: "HTML 预览失败") }
            }
        }
    }
    fun previewComponent(run: JsonObject, id: String) {
        if (previewJob?.isDone == false) {
            stopPreview()
            panel.documents.previewState(false, WorkbenchText.text("原生预览已取消", "Native preview cancelled"))
            return
        }
        val current = ++previewGeneration
        panel.documents.previewState(true, WorkbenchText.text("正在核对源码并准备原生预览…", "Checking source and preparing native preview…"))
        previewJob = ApplicationManager.getApplication().executeOnPooledThread {
            val result = runCatching {
                require(service.findingEligible(run)) { "STALE: 文档已失效，请重新生成" }
                val native = NativePreview.connect(project)
                if (Thread.currentThread().isInterrupted) error("CANCELLED")
                nativePreview = native
                val prepared = ComponentPreviewFiles.prepare(project, run, id)
                val opened = CompletableFuture<Pair<VirtualFile, Boolean>>()
                ApplicationManager.getApplication().invokeLater {
                    if (disposed || current != previewGeneration) { opened.cancel(false); return@invokeLater }
                    runCatching {
                        val window = ToolWindowManager.getInstance(project).getToolWindow("Previewer")
                            ?: error("DevEco Previewer 不可用，请检查工程同步")
                        require(FileDocumentManager.getInstance().unsavedDocuments.isEmpty()) {
                            "请先保存或放弃所有编辑器中的未保存修改；DevEco 原生预览会保存打开的文档"
                        }
                        val file = ComponentPreviewFiles.apply(project, prepared) { service.findingEligible(run) }
                        val hostStarts = !window.isVisible || file !in FileEditorManager.getInstance(project).selectedFiles
                        FileEditorManager.getInstance(project).openFile(file, true)
                        window.show()
                        file to hostStarts
                    }.onSuccess(opened::complete).onFailure(opened::completeExceptionally)
                }
                val (file, hostStarts) = opened.get(15, TimeUnit.SECONDS)
                if (Thread.currentThread().isInterrupted) error("CANCELLED")
                native.render(file, hostStarts)
            }
            ApplicationManager.getApplication().invokeLater {
                if (!disposed && current == previewGeneration) {
                    previewTimeout?.cancel(false)
                    val message = result.fold({ status ->
                        if (status == "FINISHED") WorkbenchText.text("原生预览已加载。请在 Previewer 中查看组件；设备效果仍需单独验证。",
                            "Native preview loaded. View the component in Previewer; device behavior needs separate verification.")
                        else WorkbenchText.text("DevEco 预览状态：$status。请查看 Previewer 与预览日志。",
                            "DevEco preview state: $status. See Previewer and its logs.")
                    }, { error -> error.cause?.message ?: error.message ?: "原生预览失败" })
                    panel.documents.previewState(false, message)
                }
            }
        }
        previewTimeout = AppExecutorUtil.getAppScheduledExecutorService().schedule({
            ApplicationManager.getApplication().invokeLater {
                if (!disposed && current == previewGeneration && previewJob?.isDone == false) {
                    stopPreview()
                    panel.documents.previewState(false, WorkbenchText.text("原生预览超过 120 秒，已取消。请查看 Previewer 日志。",
                        "Native preview exceeded 120 seconds and was cancelled. See Previewer logs."))
                }
            }
        }, 120, TimeUnit.SECONDS)
    }
    private fun stopPreview() {
        previewGeneration++; previewTimeout?.cancel(false); previewJob?.cancel(true)
        val native = nativePreview; nativePreview = null
        if (native != null) ApplicationManager.getApplication().executeOnPooledThread {
            runCatching { native.stop() }
        }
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
                        else if (dir != root && dir.fileName.toString() in setOf("build", "oh_modules", "node_modules", ".git", ".idea", ".ohmate", ".hvigor", ".preview"))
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
        if (state.active) { state.selectedTask?.let(service::cancel); return@safe }
        evidenceReference?.let { ref ->
            require(state.selectedTask?.archived != true && state.report?.get("runId")?.asString == ref.first &&
                service.lastResult?.get("runId")?.asString == ref.first) { "Evidence 引用已失效，请重新选择或移除引用" }
        }
        val command = panel.composer.submissionText()
        val parsed = TaskCommand.parse(command)
        if (parsed.file != null) {
            require(reference?.identity?.relative == parsed.file) { "请用 @ 候选选择文件，等待引用加载完成" }
            validateFile(reference!!)
        }
        when (val action = if (parsed.file != null && parsed.action == "scan-project") "scan-current" else parsed.action) {
            "cancel" -> state.selectedTask?.let(service::cancel) ?: error("请选择需要取消的任务")
            "retry" -> retryTask()
            "agent" -> sendConversation(parsed.prompt)
            else -> dispatch(action)
        }
    }
    private fun sendConversation(prompt: String) {
        val previous = state.report?.takeIf { it.get("taskType")?.asString == "agent" }?.getAsJsonObject("data")
        val history = JsonArray()
        previous?.getAsJsonArray("history")?.forEach { history.add(it.deepCopy()) }
        if (previous != null) {
            listOf("user" to "prompt", "assistant" to "answer").forEach { (role, key) ->
                previous.get(key)?.asString?.takeIf { it.isNotBlank() }?.let { text ->
                    history.add(JsonObject().apply { addProperty("role", role); addProperty("content", text.take(8000)) })
                }
            }
        }
        while (history.size() > 10 || history.toString().length > 24000) history.remove(0)
        val input = JsonObject().apply {
            addProperty("prompt", prompt); add("history", history)
            add("snapshots", JsonArray().apply {
                reference?.let { ref ->
                    validateFile(ref)
                    val document = FileDocumentManager.getInstance().getCachedDocument(ref.file) ?: error("引用文档已关闭")
                    add(JsonObject().apply {
                        addProperty("file", ref.identity.relative); addProperty("text", document.immutableCharSequence.toString())
                        addProperty("revision", document.modificationStamp.toString()); addProperty("contentHash", ref.identity.hash)
                    })
                }
            })
        }
        launch { service.runTask(WorkbenchText.text("对话分析", "Conversation"), "agent", input) }
        reference = null; evidenceReference = null; fileLoadGeneration++; fileLoad?.cancel(true)
        panel.composer.clearDraft()
    }
    private fun launch(action: () -> QualityTask?) {
        val task = action() ?: return
        retries[task] = action; retries.keys.removeIf { it !in service.tasks }
        selectTask(task)
    }
    private fun dispatch(action: String) {
        when (action) {
            "scan-current" -> {
                val ref = reference ?: captureFile()
                require(ref.file.extension in setOf("ets", "ts")) { "当前文件扫描支持 .ets / .ts；请重新选择文件" }
                launch { validateFile(ref); service.scanFiles(listOf(ref.file), false) }
            }
            "scan-project" -> launch { service.scanProject() }
            "docs" -> launch { service.generateDocs() }
            "context" -> launch { service.inspectContext() }
            "integration" -> launch { service.previewIntegration() }
            "build" -> launch { service.buildProject() }
            "settings", "memory", "rules" -> {
                showSettings()
                if (action != "settings") panel.preferences.focusSection(action)
            }
            "crash" -> {
                val chooser = JFileChooser().apply { dialogTitle = WorkbenchText.text("导入本地 faultlog / Crash Case / ZIP", "Import local faultlog / Crash Case / ZIP") }
                if (chooser.showOpenDialog(panel) != JFileChooser.APPROVE_OPTION) return
                val input = JsonObject().apply { addProperty("importPath", chooser.selectedFile.absolutePath) }
                launch { service.runTask("Crash 分析", "crash", input) }
            }
        }
    }
    fun retryTask() = safe {
        require(!state.active) { "请先等待或取消当前任务" }
        val retry = retries[state.selectedTask] ?: error("该历史任务不含可重试上下文，请重新选择任务与输入")
        launch(retry)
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
            val ids = run.getAsJsonArray("evidence").map { it.asJsonObject.get("id").asString }
            require(ids.isNotEmpty()) { "当前报告没有 Evidence" }
            val id = JOptionPane.showInputDialog(panel, WorkbenchText.text("选择当前报告证据", "Select Evidence from this report"), "Evidence", JOptionPane.PLAIN_MESSAGE,
                null, ids.toTypedArray(), ids.first()) as? String ?: return@item
            evidenceReference = run.get("runId").asString to id; reference = null
            panel.composer.showReference(null, "@ $id"); panel.result.showEvidence()
        }
        item(WorkbenchText.text("移除引用", "Remove reference")) { panel.composer.clearReference() }
        menu.show(anchor, 0, anchor.height)
    }
    fun supportMenu(anchor: JComponent) {
        val menu = JPopupMenu()
        fun item(label: String, id: String, action: () -> Unit) {
            menu.add(JMenuItem(WorkbenchText.localize(label)).apply { name = id; addActionListener { safe(action) } })
        }
        item("当前文件", "ohmate.scan-current") { dispatch("scan-current") }
        item("工程扫描", "ohmate.scan-project") { dispatch("scan-project") }
        item("组件文档", "ohmate.docs") { dispatch("docs") }
        item("工程配置", "ohmate.context") { dispatch("context") }
        item("产品", "ohmate.product") { chooseProduct() }
        menu.addSeparator()
        item(WorkbenchText.text("质量接入预览", "Integration preview"), "ohmate.integration") { dispatch("integration") }
        item("撤销接入", "ohmate.integration-remove") { launch { service.previewIntegration("remove") } }
        item("恢复接入", "ohmate.integration-recover") { launch { service.previewIntegration("recover") } }
        item("依赖同步", "ohmate.sync") { launch { service.syncProject() } }
        item("构建检查", "ohmate.build") { dispatch("build") }
        item("导出接入包", "ohmate.bundle") { exportBundle() }
        menu.addSeparator()
        item("当前结果", "ohmate.current-result") {
            service.tasks.lastOrNull { !it.automatic && !it.archived }?.let(::selectTask) ?: newTask()
        }
        item("重连 Core", "ohmate.reconnect") { service.bridge.retry(); refresh() }
        menu.show(anchor, 0, anchor.height)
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
        if (binary || path.startsWith(".ohmate/") || path.endsWith(".cjs"))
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
                name = "ohmate.kit-module-${module.get("name").asString}"
            } to module.get("name").asString
        }
        val content = JPanel().apply {
            layout = BoxLayout(this, BoxLayout.Y_AXIS)
            add(JLabel(WorkbenchText.text("将 Debug Kit 接入所选业务模块（最低兼容 API20）",
                "Integrate Debug Kit in selected modules (minimum API20)")))
            choices.forEach { add(it.first) }
        }
        if (JOptionPane.showConfirmDialog(panel, content, "OHMate Debug Kit", JOptionPane.OK_CANCEL_OPTION) != JOptionPane.OK_OPTION) return
        val selected = choices.filter { it.first.isSelected }.map { it.second }
        require(selected.isNotEmpty()) { "请至少选择一个模块；移除 Kit 请使用专用入口" }
        launch { service.previewIntegration(kitModules = selected) }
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
                    require(service.findingEligible(run) && file.isValid && document != null && document === retainedDocument &&
                        document.immutableCharSequence.toString() == text) { "输入已变化，请重新扫描后定位" }
                    OpenFileDescriptor(project, file, row.finding.getAsJsonObject("range").get("start").asInt).navigate(true)
                }
            }
        }
    }
    fun crashSource() = safe {
        val frames = state.report?.getAsJsonObject("data")?.getAsJsonObject("facts")?.getAsJsonArray("frames")
            ?.map { it.asJsonObject }?.filter { it.has("file") && it.has("line") } ?: emptyList()
        require(frames.isNotEmpty()) { "缺少源码帧或 SourceMap，无法定位" }
        val labels = frames.map { "${it.get("file").asString}:${it.get("line").asInt}" }
        val selected = JOptionPane.showInputDialog(panel, WorkbenchText.text("选择已有源码帧，缺少源码或 SourceMap 时无法定位", "Select a source frame; matching sources or SourceMap are required"),
            WorkbenchText.text("Crash 源码", "Crash source"),
            JOptionPane.PLAIN_MESSAGE, null, labels.toTypedArray(), labels.first()) as? String ?: return@safe
        val frame = frames[labels.indexOf(selected)]
        ApplicationManager.getApplication().executeOnPooledThread {
            val target = runCatching {
                val root = Path.of(project.basePath!!).toRealPath(); val path = Path.of(frame.get("file").asString)
                val actual = (if (path.isAbsolute) path else root.resolve(path)).toRealPath()
                require(actual.startsWith(root)) { "帧路径不在当前工程，需要匹配源码或 SourceMap" }
                actual
            }
            ApplicationManager.getApplication().invokeLater {
                if (!disposed) safe {
                    val file = LocalFileSystem.getInstance().findFileByNioFile(target.getOrThrow()) ?: error("源文件不可用")
                    OpenFileDescriptor(project, file, frame.get("line").asInt - 1, frame.get("column")?.asInt?.minus(1) ?: 0).navigate(true)
                }
            }
        }
    }
    fun exportReport() = safe {
        val run = state.report ?: error("没有可导出的报告")
        val formats = if (run.getAsJsonObject("data")?.has("html") == true) arrayOf("json", "md", "html") else arrayOf("json", "md")
        val format = JOptionPane.showInputDialog(panel, WorkbenchText.text("选择报告格式", "Select report format"),
            WorkbenchText.text("导出", "Export"), JOptionPane.PLAIN_MESSAGE,
            null, formats, formats.first()) as? String ?: return@safe
        val chooser = JFileChooser().apply { selectedFile = java.io.File("ohmate-${run.get("taskType").asString}.$format") }
        if (chooser.showSaveDialog(panel) == JFileChooser.APPROVE_OPTION) {
            val target = chooser.selectedFile.toPath()
            if (!java.nio.file.Files.exists(target) || JOptionPane.showConfirmDialog(panel,
                    WorkbenchText.text("覆盖 ${target.fileName}？", "Overwrite ${target.fileName}?"),
                    WorkbenchText.text("报告导出", "Export report"), JOptionPane.YES_NO_OPTION) == JOptionPane.YES_OPTION)
                service.exportResult(run.deepCopy(), target, format)
        }
    }
    private fun exportBundle() {
        val chooser = JFileChooser().apply { selectedFile = java.io.File("ohmate-quality-0.1.0.zip") }
        if (chooser.showSaveDialog(panel) != JFileChooser.APPROVE_OPTION) return
        ApplicationManager.getApplication().executeOnPooledThread {
            val result = runCatching { BundleExporter.export(chooser.selectedFile.toPath()) }
            ApplicationManager.getApplication().invokeLater {
                if (!disposed) JOptionPane.showMessageDialog(panel, result.exceptionOrNull()?.message
                    ?: WorkbenchText.text("已导出质量接入包；解包运行 node restore.mjs 预览接入", "Integration bundle exported. Extract and run node restore.mjs to preview"))
            }
        }
    }
    private fun refresh() {
        kitContextTask?.let { task ->
            if (task.status !in setOf("queued", "running")) {
                kitContextTask = null
                if (task.status == "completed") ApplicationManager.getApplication().invokeLater {
                    if (!disposed && service.projectContext != null) safe { chooseKitModules() }
                }
            }
        }
        if (disposed) return
        panel.bridge.text = when (service.bridge.state) {
            "stopped" -> "Core 未启动"
            "ready" -> "Core 就绪"
            "starting" -> "Core 连接中"
            "unavailable", "failed" -> "Core 不可用"
            else -> "Core ${service.bridge.state}"
        }
        val options = OhmatePreferences.get(project).state
        panel.bridge.text = WorkbenchText.localize(panel.bridge.text)
        val file = state.selectedTask?.label?.takeIf { state.active } ?: reference?.file?.name ?: project.name
        panel.composer.update(state.active, WorkbenchText.localize(file), options)
        panel.preferences.tools.text = WorkbenchText.localize(service.tools)
        panel.preferences.runtimeStatus(panel.bridge.text)
        panel.documents.updateTask(service.tasks.lastOrNull { it.type == "docs" })
        evidenceReference?.let { if (state.report?.get("runId")?.asString != it.first || service.lastResult?.get("runId")?.asString != it.first)
            panel.composer.showReference(null, WorkbenchText.text("Evidence 已失效 · 请重选", "Stale Evidence · select again")) }
        panel.historyTasks(service.tasks.asReversed())
        panel.updateTitle(state.selectedTask)
        panel.result.update(state, retries.containsKey(state.selectedTask), service.lastResult)
        val report = state.report
        if (projected === report) return
        projected = report; projection?.cancel(true); val currentGeneration = ++generation
        if (report == null) return
        val task = state.selectedTask
        projection = ApplicationManager.getApplication().executeOnPooledThread {
            val view = projectReport(report, task?.label ?: "OHMate")
            ApplicationManager.getApplication().invokeLater {
                if (!disposed && generation == currentGeneration && state.selectedTask === task && state.report === report) {
                    panel.result.setReport(view)
                    panel.documents.setReport(view)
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
        val evidence = "# 输入与环境\n\n${report.get("inputHash").asString}\n\n${report.get("environment")}\n\n# Evidence\n\n" +
            report.getAsJsonArray("evidence").joinToString("\n\n") { "```\n$it\n```" }
        return ReportView(report, rows, markdown, evidence)
    }
    override fun dispose() {
        if (previewJob?.isDone == false) stopPreview()
        previewTimeout?.cancel(false)
        disposed = true; generation++; subscription?.close(); projection?.cancel(true); retries.clear()
        fileSearchGeneration++; fileLoadGeneration++; fileSearch?.cancel(true); fileLoad?.cancel(true); panel.composer.dispose()
    }
}
