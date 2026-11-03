package io.ohmate.ui

import com.google.gson.JsonObject
import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.openapi.wm.ToolWindowManager
import com.intellij.util.concurrency.AppExecutorUtil
import io.ohmate.service.ComponentPreviewFiles
import io.ohmate.service.NativePreview
import io.ohmate.service.OhmateProjectService
import java.util.concurrent.CompletableFuture
import java.util.concurrent.Future
import java.util.concurrent.TimeUnit

/** 文档预览独立管理120秒截止、原生进程与迟到结果；工作台只负责路由。 */
class DocumentPreviewController(private val project: Project, private val service: OhmateProjectService,
                                private val panel: DocumentPanel) : Disposable {
    private var job: Future<*>? = null
    private var timeout: Future<*>? = null
    private var generation = 0L
    private var disposed = false
    @Volatile private var nativePreview: NativePreview? = null
    fun html(run: JsonObject) {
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
                    .onFailure { panel.showMessage(it.message ?: "HTML 预览失败") }
            }
        }
    }
    fun component(run: JsonObject, id: String) {
        if (job?.isDone == false) {
            stop(); panel.previewState(false, WorkbenchText.text("原生预览已取消", "Native preview cancelled")); return
        }
        val current = ++generation
        panel.previewState(true, WorkbenchText.text("正在核对源码并准备原生预览…", "Checking source and preparing native preview…"))
        job = ApplicationManager.getApplication().executeOnPooledThread {
            val result = runCatching {
                require(service.findingEligible(run)) { "STALE: 文档已失效，请重新生成" }
                val native = NativePreview.connect(project)
                if (Thread.currentThread().isInterrupted) error("CANCELLED")
                nativePreview = native
                val prepared = ComponentPreviewFiles.prepare(project, run, id)
                val opened = CompletableFuture<Pair<VirtualFile, Boolean>>()
                ApplicationManager.getApplication().invokeLater {
                    if (disposed || current != generation) { opened.cancel(false); return@invokeLater }
                    runCatching {
                        val window = ToolWindowManager.getInstance(project).getToolWindow("Previewer")
                            ?: error("DevEco Previewer 不可用，请检查工程同步")
                        require(FileDocumentManager.getInstance().unsavedDocuments.isEmpty()) {
                            "请先保存或放弃所有编辑器中的未保存修改；DevEco 原生预览会保存打开的文档"
                        }
                        val file = ComponentPreviewFiles.apply(project, prepared) { service.findingEligible(run) }
                        val hostStarts = !window.isVisible || file !in FileEditorManager.getInstance(project).selectedFiles
                        FileEditorManager.getInstance(project).openFile(file, true); window.show()
                        file to hostStarts
                    }.onSuccess(opened::complete).onFailure(opened::completeExceptionally)
                }
                val (file, hostStarts) = opened.get(15, TimeUnit.SECONDS)
                if (Thread.currentThread().isInterrupted) error("CANCELLED")
                native.render(file, hostStarts)
            }
            ApplicationManager.getApplication().invokeLater {
                if (!disposed && current == generation) {
                    timeout?.cancel(false)
                    val message = result.fold({ status ->
                        if (status == "FINISHED") WorkbenchText.text("原生预览已加载。请在 Previewer 中查看组件；设备效果仍需单独验证。",
                            "Native preview loaded. View the component in Previewer; device behavior needs separate verification.")
                        else WorkbenchText.text("DevEco 预览状态：$status。请查看 Previewer 与预览日志。",
                            "DevEco preview state: $status. See Previewer and its logs.")
                    }, { error -> error.cause?.message ?: error.message ?: "原生预览失败" })
                    panel.previewState(false, message)
                }
            }
        }
        timeout = AppExecutorUtil.getAppScheduledExecutorService().schedule({
            ApplicationManager.getApplication().invokeLater {
                if (!disposed && current == generation && job?.isDone == false) {
                    stop(); panel.previewState(false, WorkbenchText.text("原生预览超过 120 秒，已取消。请查看 Previewer 日志。",
                        "Native preview exceeded 120 seconds and was cancelled. See Previewer logs."))
                }
            }
        }, 120, TimeUnit.SECONDS)
    }
    private fun stop() {
        generation++; timeout?.cancel(false); job?.cancel(true)
        val native = nativePreview; nativePreview = null
        if (native != null) ApplicationManager.getApplication().executeOnPooledThread { runCatching { native.stop() } }
    }
    fun cancel() {
        if (job?.isDone == false) {
            stop()
            panel.previewState(false, WorkbenchText.text("原生预览已取消", "Native preview cancelled"))
        }
    }
    override fun dispose() {
        if (job?.isDone == false) stop()
        timeout?.cancel(false); disposed = true; generation++
    }
}
