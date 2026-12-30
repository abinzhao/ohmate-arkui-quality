package io.quallens.ui

import com.google.gson.JsonObject
import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.OpenFileDescriptor
import com.intellij.openapi.fileTypes.FileTypeManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.openapi.wm.ToolWindowManager
import com.intellij.testFramework.LightVirtualFile
import com.intellij.util.concurrency.AppExecutorUtil
import io.quallens.service.ComponentPreviewFiles
import io.quallens.service.NativePreview
import io.quallens.service.QualLensProjectService
import io.quallens.bridge.BridgeRequest
import io.quallens.service.DocsCompilation
import java.util.concurrent.CompletableFuture
import java.util.concurrent.Future
import java.util.concurrent.TimeUnit

/** 文档预览独立管理120秒截止、原生进程与迟到结果；工作台只负责路由。 */
class DocumentPreviewController(private val project: Project, private val service: QualLensProjectService,
                                private val docsPanel: () -> DocsPanel) : Disposable {
    private val panel: DocsPanel get() = docsPanel()
    private var job: Future<*>? = null
    private var timeout: Future<*>? = null
    private var generation = 0L
    private var disposed = false
    @Volatile private var nativePreview: NativePreview? = null
    private var compilation: BridgeRequest? = null
    private val htmlPreview = HtmlPreviewController(project) { panel.showMessage(it) }
    /**
     * 静态站点写入临时目录后以独立 JCEF 悬浮窗打开；保留相对链接与多页导航。
     * JCEF 不可用时回退到系统浏览器，报告本身仍是离线可读文件。
     */
    fun html(run: JsonObject) {
        val data = run.getAsJsonObject("data") ?: return
        val site = data.getAsJsonObject("site")?.takeIf { it.size() > 0 }
        val entries = site?.entrySet()?.map { entry -> entry.key to entry.value.asString }
            ?: data.get("html")?.takeIf { it.isJsonPrimitive }?.let { listOf("index.html" to it.asString) }
            ?: return
        htmlPreview.open(WorkbenchText.text("QualLens · 组件/方法文档站点预览", "QualLens · Component/method docs preview"), entries)
    }
    fun component(run: JsonObject, id: String) {
        if (job?.isDone == false) {
            stop(); previewState(false, WorkbenchText.text("原生预览已取消", "Native preview cancelled")); return
        }
        val current = ++generation
        previewState(true, WorkbenchText.text("正在核对源码并准备原生预览…", "Checking source and preparing native preview…"))
        job = ApplicationManager.getApplication().executeOnPooledThread {
            val result = runCatching {
                val currentRun = refreshStaleDocs(run)
                val prepared = ComponentPreviewFiles.prepare(project, currentRun, id)
                val native = runCatching { NativePreview.connect(project) }.getOrNull()
                if (Thread.currentThread().isInterrupted) error("CANCELLED")
                nativePreview = native
                val opened = CompletableFuture<Pair<VirtualFile, Boolean>>()
                ApplicationManager.getApplication().invokeLater {
                    if (disposed || current != generation) { opened.cancel(false); return@invokeLater }
                    runCatching {
                        val window = ToolWindowManager.getInstance(project).getToolWindow("Previewer")
                        if (native == null || window == null) {
                            require(service.findingEligible(currentRun)) { "STALE: 文档已失效，请重新生成" }
                            val name = prepared.plan.relative.substringAfterLast('/')
                            val source = LightVirtualFile(name, FileTypeManager.getInstance().getFileTypeByFileName(name), prepared.plan.text)
                            source.isWritable = false
                            FileEditorManager.getInstance(project).openFile(source, true)
                            opened.complete(source to false)
                            return@invokeLater
                        }
                        require(FileDocumentManager.getInstance().unsavedDocuments.isEmpty()) {
                            "请先保存或放弃所有编辑器中的未保存修改；DevEco 原生预览会保存打开的文档"
                        }
                        val file = ComponentPreviewFiles.apply(project, prepared) { service.findingEligible(currentRun) }
                        val hostStarts = !window.isVisible || file !in FileEditorManager.getInstance(project).selectedFiles
                        FileEditorManager.getInstance(project).openFile(file, true)
                        // DevEco resets availability asynchronously on editor selection.
                        // Activating an unavailable window silently does nothing, leaving JCEF without a peer.
                        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(14)
                        fun activateWhenReady() {
                            if (disposed || current != generation) { opened.cancel(false); return }
                            if (window.isDisposed || System.nanoTime() >= deadline) {
                                opened.completeExceptionally(IllegalStateException("PREVIEW_WINDOW_NOT_READY")); return
                            }
                            if (!window.isAvailable) {
                                AppExecutorUtil.getAppScheduledExecutorService().schedule({
                                    ApplicationManager.getApplication().invokeLater { activateWhenReady() }
                                }, 50, TimeUnit.MILLISECONDS)
                                return
                            }
                            window.activate({
                                if (window.isVisible) opened.complete(file to hostStarts)
                                else opened.completeExceptionally(IllegalStateException("PREVIEW_WINDOW_NOT_VISIBLE"))
                            }, true)
                        }
                        activateWhenReady()
                        file to hostStarts
                    }.onFailure(opened::completeExceptionally)
                }
                val (file, hostStarts) = opened.get(15, TimeUnit.SECONDS)
                if (Thread.currentThread().isInterrupted) error("CANCELLED")
                if (file is LightVirtualFile || native == null) "SOURCE_ONLY" else native.render(file, hostStarts)
            }
            ApplicationManager.getApplication().invokeLater {
                if (!disposed && current == generation) {
                    timeout?.cancel(false)
                    val message = result.fold({ status ->
                        if (status == "FINISHED") WorkbenchText.text("原生预览已加载。请在 Previewer 中查看组件；设备效果仍需单独验证。",
                            "Native preview loaded. View the component in Previewer; device behavior needs separate verification.")
                        else if (status == "SOURCE_ONLY") WorkbenchText.text("Previewer 不可用，已打开当前示例的只读源码。",
                            "Previewer unavailable. Opened the current example source in a read-only editor.")
                        else WorkbenchText.text("DevEco 预览状态：$status。请查看 Previewer 与预览日志。",
                            "DevEco preview state: $status. See Previewer and its logs.")
                    }, { error -> error.cause?.message ?: error.message ?: "原生预览失败" })
                    previewState(false, message)
                }
            }
        }
        timeout = AppExecutorUtil.getAppScheduledExecutorService().schedule({
            ApplicationManager.getApplication().invokeLater {
                if (!disposed && current == generation && job?.isDone == false) {
                    stop(); previewState(false, WorkbenchText.text("原生预览超过 120 秒，已取消。请查看 Previewer 日志。",
                        "Native preview exceeded 120 seconds and was cancelled. See Previewer logs."))
                }
            }
        }, 120, TimeUnit.SECONDS)
    }

    fun compile(run: JsonObject, id: String) {
        if (compilation != null) {
            panel.compilationState(run, id, WorkbenchText.text("正在编译示例", "Compiling an example"), "", WorkbenchStyles.accent)
            return
        }
        val sample = run.getAsJsonObject("data").getAsJsonArray("examples").firstOrNull {
            it.asJsonObject.get("symbolId")?.asString == id
        }?.asJsonObject ?: error("示例不可用")
        val text = sample.get("text")?.asString?.takeIf(String::isNotBlank) ?: error("示例不可用")
        val request = service.compileDocumentExample(run, id)
        val inputHash = run.get("inputHash").asString
        compilation = request
        panel.compilationState(run, id, WorkbenchText.text("正在编译示例", "Compiling example"), "", WorkbenchStyles.accent)
        request.result.whenComplete { response, error ->
            ApplicationManager.getApplication().invokeLater {
                if (disposed || compilation !== request) return@invokeLater
                compilation = null
                val receipt = response?.getAsJsonObject("compilation")
                if (error?.message?.startsWith("STALE:") == true || error?.cause?.message?.startsWith("STALE:") == true ||
                    (error == null && !DocsCompilation.matches(receipt, inputHash, id))) {
                    panel.refreshCompilationValidity { it !== run }
                    return@invokeLater
                }
                if (!service.findingEligible(run) || FileDocumentManager.getInstance().unsavedDocuments.isNotEmpty()) {
                    panel.compilationState(run, id, WorkbenchText.text("编译回执已过期", "Compilation result is stale"),
                        WorkbenchText.text("请保存源码并重新生成文档。", "Save the source and generate the docs again."), WorkbenchStyles.warning)
                    return@invokeLater
                }
                val passed = receipt?.get("exitCode")?.asInt == 0
                val targets = receipt?.getAsJsonArray("targets")?.joinToString("、") { it.asString }.orEmpty()
                val api = receipt?.get("targetApi")?.asInt
                val sdk = receipt?.getAsJsonObject("sdk")
                val sdkText = if (sdk?.get("status")?.asString == "observed") listOfNotNull(
                    sdk.get("version")?.asString?.let { "SDK $it" },
                    sdk.get("compileApi")?.asInt?.let { WorkbenchText.text("编译 API $it", "Compile API $it") }
                ).joinToString(" · ") else WorkbenchText.text("实际 SDK 未核验", "Actual SDK not verified")
                val first = receipt?.getAsJsonArray("firstErrors")?.firstOrNull()?.asJsonObject
                val location = first?.let { "${it.get("file").asString}:${it.get("line").asInt}:${it.get("column").asInt}" }
                val openError: (() -> Unit)? = first?.takeIf { it.get("file") == sample.get("file") }?.let {
                    val name = it.get("file").asString.substringAfterLast('/')
                    val line = it.get("line").asInt; val column = it.get("column").asInt
                    val jump: () -> Unit = {
                        if (service.findingEligible(run)) {
                            val source = LightVirtualFile(name, FileTypeManager.getInstance().getFileTypeByFileName(name), text)
                            source.isWritable = false
                            OpenFileDescriptor(project, source, line - 1, column - 1).navigate(true)
                        } else panel.compilationState(run, id, WorkbenchText.text("编译回执已过期", "Compilation result is stale"),
                            WorkbenchText.text("请重新生成文档。", "Generate the docs again."), WorkbenchStyles.warning)
                    }
                    jump
                }
                val message = error?.message ?: listOfNotNull(targets.takeIf(String::isNotBlank),
                    api?.let { WorkbenchText.text("目标 API $it", "Target API $it") }, sdkText, location)
                    .joinToString(" · ")
                panel.compilationState(run, id, if (passed) WorkbenchText.text("示例编译通过", "Example compiled")
                    else WorkbenchText.text("示例未通过编译", "Example compilation did not pass"), message,
                    if (passed) WorkbenchStyles.success else WorkbenchStyles.warning, openError)
            }
        }
    }

    /** 文档源码变化后先重建当前报告，再使用新报告预览，避免把过期快照交给 Previewer。 */
    private fun refreshStaleDocs(run: JsonObject): JsonObject {
        if (service.findingEligible(run)) return run
        ApplicationManager.getApplication().invokeLater {
            if (!disposed) previewState(true, WorkbenchText.text("文档已失效，正在重新生成后预览…",
                "Docs are stale; regenerating before preview…"))
        }
        val task = service.generateDocs() ?: error("无法重新生成组件/方法文档")
        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(180)
        while (task.status in setOf("queued", "running")) {
            if (disposed || Thread.currentThread().isInterrupted) error("CANCELLED")
            check(System.nanoTime() < deadline) { "文档重新生成超时，请稍后重试" }
            Thread.sleep(150)
        }
        val refreshed = task.result ?: error(task.message.ifBlank { "文档重新生成失败" })
        require(service.findingEligible(refreshed)) { "STALE: 文档重新生成后仍失效，请检查工程变化" }
        return refreshed
    }
    private fun previewState(busy: Boolean, message: String) {
        panel.previewState(busy, message)
    }
    private fun stop() {
        generation++; timeout?.cancel(false); job?.cancel(true)
        val native = nativePreview; nativePreview = null
        if (native != null) ApplicationManager.getApplication().executeOnPooledThread { runCatching { native.stop() } }
    }
    fun cancel() {
        if (job?.isDone == false) {
            stop()
            previewState(false, WorkbenchText.text("原生预览已取消", "Native preview cancelled"))
        }
    }
    override fun dispose() {
        if (job?.isDone == false) stop()
        compilation?.let { service.bridge.cancel(it.id) }; compilation = null
        htmlPreview.dispose()
        timeout?.cancel(false); disposed = true; generation++
    }
}
