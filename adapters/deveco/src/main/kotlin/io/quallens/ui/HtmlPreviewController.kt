package io.quallens.ui

import com.google.gson.JsonObject
import com.intellij.ide.BrowserUtil
import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.ui.jcef.JBCefApp
import com.intellij.ui.jcef.JBCefBrowser
import java.nio.file.Files
import java.nio.file.Path
import java.security.MessageDigest
import java.util.Comparator
import javax.swing.JComponent

/** 通用离线 HTML 预览：文档站点与 UI 设计共用同一 JCEF 生命周期。 */
class HtmlPreviewController(private val project: Project, private val onError: (String) -> Unit = {}) : Disposable {
    private var previewWindow: DialogWrapper? = null
    private var previewDirectory: Path? = null
    private var disposed = false

    fun open(title: String, entries: List<Pair<String, String>>, devicePreview: Boolean = false) {
        ApplicationManager.getApplication().executeOnPooledThread {
            cleanStale()
            val prepared = runCatching {
                require(entries.isNotEmpty()) { "没有可预览的 HTML" }
                require(entries.size <= 600) { "预览文件数量超过上限" }
                var bytes = 0L
                val directory = Files.createTempDirectory("quallens-html-preview-")
                for ((relative, text) in entries) {
                    require(!relative.startsWith("/") && relative.split('/').none { it == ".." }) { "预览路径越界" }
                    val content = text.toByteArray(Charsets.UTF_8)
                    bytes += content.size
                    require(bytes <= 24L * 1024 * 1024) { "预览内容超过上限" }
                    val target = directory.resolve(relative)
                    target.parent?.let { Files.createDirectories(it) }
                    Files.write(target, content)
                }
                if (devicePreview) Files.write(directory.resolve("preview.html"), previewShell(title).toByteArray(Charsets.UTF_8))
                directory
            }
            ApplicationManager.getApplication().invokeLater {
                if (disposed) {
                    prepared.onSuccess { directory -> ApplicationManager.getApplication().executeOnPooledThread { delete(directory) } }
                    return@invokeLater
                }
                prepared.onSuccess { directory ->
                    previewDirectory?.let { previous -> ApplicationManager.getApplication().executeOnPooledThread { delete(previous) } }
                    previewDirectory = directory
                    showWindow(title, directory.resolve(if (devicePreview) "preview.html" else "index.html"))
                }.onFailure { onError(it.message ?: "HTML 预览失败") }
            }
        }
    }

    /** 只读取产品受管目录中的 HTML，并核对大小与 SHA-256。 */
    fun openArtifact(title: String, artifact: JsonObject) {
        val relative = artifact.get("path")?.takeIf { it.isJsonPrimitive }?.asString ?: return onError("预览产物路径缺失")
        val expected = artifact.get("contentHash")?.takeIf { it.isJsonPrimitive }?.asString ?: return onError("预览产物哈希缺失")
        val size = artifact.get("bytes")?.takeIf { it.isJsonPrimitive }?.asLong ?: return onError("预览产物大小缺失")
        ApplicationManager.getApplication().executeOnPooledThread {
            val result = runCatching {
                val root = Path.of(project.basePath ?: error("工程路径不可用")).toRealPath()
                require(!Path.of(relative).isAbsolute && relative.split('/').none { it == ".." }) { "预览路径越界" }
                require(relative.startsWith(".quallens/artifacts/")) { "只能预览 QualLens 受管产物" }
                val target = root.resolve(relative).normalize()
                require(target.startsWith(root.resolve(".quallens").resolve("artifacts"))) { "预览路径越界" }
                require(!Files.isSymbolicLink(target) && Files.isRegularFile(target) && target.toRealPath() == target) { "预览产物不存在" }
                require(Files.size(target) == size && size in 1..(8L * 1024 * 1024)) { "预览产物大小不匹配" }
                val bytes = Files.readAllBytes(target)
                val hash = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
                require(hash == expected) { "预览产物哈希不匹配" }
                String(bytes, Charsets.UTF_8)
            }
            ApplicationManager.getApplication().invokeLater {
                result.onSuccess { open(title, listOf("index.html" to it)) }
                    .onFailure { onError(it.message ?: "预览产物读取失败") }
            }
        }
    }

    private fun showWindow(title: String, index: Path) {
        if (!index.toFile().isFile) { onError("预览缺少入口 HTML"); return }
        if (!JBCefApp.isSupported()) { BrowserUtil.browse(index.toUri()); return }
        previewWindow?.takeIf { it.isShowing }?.close(DialogWrapper.CANCEL_EXIT_CODE)
        previewWindow = null
        val browser = JBCefBrowser()
        val window = object : DialogWrapper(project, false) {
            init {
                this.title = title
                isModal = false; setSize(1280, 900); setResizable(true); init()
            }
            override fun createCenterPanel(): JComponent = browser.component
            override fun getPreferredFocusedComponent(): JComponent = browser.component
            override fun dispose() { runCatching { browser.dispose() }; super.dispose() }
        }
        previewWindow = window
        browser.loadURL(index.toUri().toString())
        window.show()
    }

    private fun previewShell(title: String): String = """<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${TaskCommand.escape(title)}</title><style>
*{box-sizing:border-box}body{margin:0;background:#111722;color:#eef3fb;font-family:"HarmonyOS Sans","HarmonyOS Sans SC",system-ui,sans-serif;height:100vh;display:flex;flex-direction:column}header{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.5rem;padding:.5rem 1rem;border-bottom:1px solid #2a3444;background:#171f2b}header strong{font-size:.875rem;overflow-wrap:anywhere}.controls{display:flex;flex-wrap:wrap;align-items:center;gap:.375rem}button{min-height:2.75rem;padding:.25rem .7rem;border:1px solid #52617b;border-radius:8px;background:#202a39;color:#e0e8f3;font:inherit;cursor:pointer}button[aria-pressed=true]{background:#255aca;border-color:#8caeff;color:#fff}button:focus-visible,.stage:focus-visible{outline:2px solid #9abaff;outline-offset:-2px}.stage{flex:1;overflow:auto;padding:.5rem;min-height:0}iframe{display:block;width:390px;height:100%;margin-inline:auto;border:0;background:#fff;border-radius:12px}
</style></head><body><header><strong>${TaskCommand.escape(title)}</strong><div class="controls" role="group" aria-label="预览设备"><button type="button" data-w="390" aria-pressed="true">手机</button><button type="button" data-w="768" aria-pressed="false">平板</button><button type="button" data-w="1180" aria-pressed="false">桌面</button></div></header><div class="stage" role="region" aria-label="预览画布，可横向滚动" tabindex="0"><iframe id="preview" src="index.html" title="${TaskCommand.escape(title)}"></iframe></div><script>(()=>{const frame=document.getElementById('preview');const buttons=document.querySelectorAll('[data-w]');buttons.forEach(button=>button.addEventListener('click',()=>{buttons.forEach(value=>value.setAttribute('aria-pressed',String(value===button)));frame.style.width=button.dataset.w+'px'}))})();</script></body></html>"""

    private fun delete(path: Path?) {
        if (path == null) return
        runCatching { Files.walk(path).use { stream -> stream.sorted(Comparator.reverseOrder()).forEach { Files.deleteIfExists(it) } } }
    }

    private fun cleanStale() {
        val base = Path.of(System.getProperty("java.io.tmpdir"))
        val cutoff = System.currentTimeMillis() - 24L * 60 * 60 * 1000
        runCatching {
            Files.list(base).use { stream ->
                stream.filter { it.fileName.toString().startsWith("quallens-html-preview-") }.forEach { path ->
                    runCatching { if (Files.getLastModifiedTime(path).toMillis() < cutoff) delete(path) }
                }
            }
        }
    }

    override fun dispose() {
        disposed = true
        previewWindow?.takeIf { it.isShowing }?.close(DialogWrapper.CANCEL_EXIT_CODE); previewWindow = null
        val directory = previewDirectory; previewDirectory = null
        if (directory != null) ApplicationManager.getApplication().executeOnPooledThread { delete(directory) }
    }
}
