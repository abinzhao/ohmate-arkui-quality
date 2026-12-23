package io.quallens.service

import com.google.gson.JsonObject
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.editor.Document
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VFileProperty
import com.intellij.openapi.vfs.VirtualFile
import io.quallens.bridge.Protocol
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.util.Optional
import javax.swing.SwingUtilities

private val MANAGED_EXAMPLE = Regex("^QualLens_.*\\.ets$")

data class ComponentPreviewPlan(val relative: String, val text: String, val source: String) {
    companion object {
        fun from(report: JsonObject, id: String): ComponentPreviewPlan {
            require(report.get("taskType")?.asString == "docs" && id.matches(Regex("[a-f0-9]{24}"))) { "PREVIEW_CONTRACT" }
            val data = report.getAsJsonObject("data")
            val symbol = data.getAsJsonArray("symbols").map { it.asJsonObject }.firstOrNull { it.get("id").asString == id }
            val kind = symbol?.get("kind")?.asString
            require(symbol != null && kind in setOf("component", "function", "method")) { "PREVIEW_CONTRACT_KIND" }
            val sample = data.getAsJsonArray("examples").map { it.asJsonObject }.firstOrNull { it.get("symbolId").asString == id }
            require(sample != null && sample.get("status").asString in setOf("unverified", "passed")) { "PREVIEW_UNSUPPORTED" }
            require(sample.get("inputHash") == report.get("inputHash")) { "STALE: 示例来源已变化" }
            val source = symbol.get("file").asString
            val marker = "/src/main/ets/"
            require(source.contains(marker) && !source.contains('\\') && source.split('/').none { it in setOf("", ".", "..") }) { "PREVIEW_MODULE" }
            val relative = source.substringBefore(marker) + marker + "quallens_examples/QualLens_${id.take(12)}.ets"
            require(sample.get("file").asString == relative) { "PREVIEW_PATH" }
            val text = sample.get("text").asString
            // Core emits a standalone page: @Entry enables interactive page preview, @Preview the static component preview.
            val header = Regex("\n\n@Entry\n@Preview\\([^\n]*\\)\n@ComponentV2\nstruct QualLens_${id.take(12)} \\{\n")
            require(text.toByteArray().size in 1..65536 && header.findAll(text).count() == 1 &&
                text.split("\n@Entry\n").size == 2) { "PREVIEW_SOURCE" }
            // Methods run only from an explicit click in the page preview.
            require(kind == "component" || text.contains(".onClick(")) { "PREVIEW_METHOD_INTERACTION_REQUIRED" }
            return ComponentPreviewPlan(relative, text, source)
        }
    }
}

data class PreviewSource(val file: VirtualFile, val document: Document, val stamp: Long, val text: String)
data class PreparedPreview(val plan: ComponentPreviewPlan, val root: VirtualFile, val sources: List<PreviewSource>,
                           val existing: VirtualFile?, val existingStamp: Long?, val existingMatches: Boolean)

/** All source/disk reads happen in the worker; the write command creates only a dedicated example. */
object ComponentPreviewFiles {
    fun prepare(project: Project, report: JsonObject, id: String): PreparedPreview {
        check(!SwingUtilities.isEventDispatchThread())
        val plan = ComponentPreviewPlan.from(report, id)
        val root = Path.of(project.basePath!!).toRealPath()
        val vfs = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(root) ?: error("PREVIEW_PROJECT")
        val manager = FileDocumentManager.getInstance()
        val evidence = report.getAsJsonArray("evidence")
        require(evidence != null && evidence.size() in 1..5000) { "PREVIEW_EVIDENCE" }
        // 示例身份包含目录外源码；提取方式只说明契约如何产生，不改变磁盘核对范围。
        val extracted = setOf("extracted", "reused-cache")
        val inputs = evidence.map { it.asJsonObject }
        require(inputs.any { it.get("source")?.asString == plan.source && it.get("result")?.asString in extracted }) {
            "PREVIEW_EVIDENCE"
        }
        val paths = HashSet<String>()
        var bytes = 0L
        val sources = inputs.map { item ->
            check(!Thread.currentThread().isInterrupted) { "CANCELLED" }
            val relative = item.get("source").asString
            require(item.get("inputHash") == report.get("inputHash") && paths.add(relative)) { "PREVIEW_EVIDENCE" }
            val source = QualityInputFiles.guarded(root, relative)
            val size = Files.size(source)
            bytes += size
            require(bytes <= 4 * 1024 * 1024) { "PREVIEW_SIZE" }
            val (raw, _) = QualityInputFiles.text(root, relative, size)
            val file = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(source) ?: error("PREVIEW_SOURCE")
            ReadAction.compute<PreviewSource, RuntimeException> {
                val document = manager.getDocument(file) ?: error("PREVIEW_DOCUMENT")
                val text = document.immutableCharSequence.toString()
                require(raw != null && Protocol.hash(raw) == item.get("contentHash").asString) { "STALE: 源码已变化，请重新生成文档" }
                // Native Preview uses on-disk dependencies; never silently save a user's edits.
                require(!manager.isDocumentUnsaved(document) && QualityInputFiles.savedDocumentMatches(raw, text)) {
                    "请保存来源源码后重新生成文档，再打开原生预览"
                }
                PreviewSource(file, document, document.modificationStamp, text)
            }
        }
        var target = root
        plan.relative.split('/').forEach {
            target = target.resolve(it)
            require(!Files.isSymbolicLink(target)) { "PREVIEW_SYMLINK" }
        }
        var existingMatches = false
        if (Files.exists(target, LinkOption.NOFOLLOW_LINKS)) {
            require(Files.isRegularFile(target, LinkOption.NOFOLLOW_LINKS)) { "PREVIEW_PATH" }
            val (raw, _) = QualityInputFiles.text(root, plan.relative, Files.size(target))
            existingMatches = raw == plan.text
        }
        val existing = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(target)
        ReadAction.run<RuntimeException> {
            existing?.let { file ->
                manager.getDocument(file)?.let {
                    require(!manager.isDocumentUnsaved(it) || it.text == plan.text) {
                        "示例文件有未保存修改，请先保存或关闭：${plan.relative}"
                    }
                }
            }
        }
        return PreparedPreview(plan, vfs, sources, existing, existing?.modificationStamp, existingMatches)
    }
    fun apply(project: Project, prepared: PreparedPreview, eligible: () -> Boolean): VirtualFile {
        check(SwingUtilities.isEventDispatchThread())
        var result: VirtualFile? = null
        WriteCommandAction.writeCommandAction(project).withName("QualLens 原生预览示例").withGlobalUndo().run<RuntimeException> {
            require(eligible() && prepared.root.isValid) { "STALE: 文档已失效，请重新生成" }
            prepared.sources.forEach {
                require(it.file.isValid && it.document.modificationStamp == it.stamp && it.document.text == it.text) { "STALE: 源码已变化" }
            }
            var parent = prepared.root
            val parts = prepared.plan.relative.split('/')
            // Validate the entire existing chain before creating any directories.
            var candidate: VirtualFile? = parent
            parts.forEach {
                candidate = candidate?.findChild(it)
                require(candidate?.`is`(VFileProperty.SYMLINK) != true) { "PREVIEW_SYMLINK" }
            }
            require(candidate == prepared.existing && candidate?.modificationStamp == prepared.existingStamp) { "CONFLICT: 示例路径已变化" }
            candidate?.let { file ->
                val manager = FileDocumentManager.getInstance()
                manager.getCachedDocument(file)?.let {
                    require(!manager.isDocumentUnsaved(it) || it.text == prepared.plan.text) {
                        "示例文件有未保存修改，请先保存或关闭：${prepared.plan.relative}"
                    }
                }
                if (!prepared.existingMatches) {
                    require(MANAGED_EXAMPLE.matches(prepared.plan.relative.substringAfterLast('/'))) {
                        "示例路径已有不同内容，已保留原文件：${prepared.plan.relative}。请移开该文件后重试，或复制当前示例。"
                    }
                    file.setBinaryContent(prepared.plan.text.toByteArray())
                }
                result = file
                return@run
            }
            parts.dropLast(1).forEach { parent = parent.findChild(it) ?: parent.createChildDirectory(this, it) }
            result = parent.createChildData(this, parts.last()).also { it.setBinaryContent(prepared.plan.text.toByteArray()) }
        }
        return result ?: error("PREVIEW_FILE")
    }

}

/** Optional, public host API. No private fields or host JARs are shipped with QualLens. */
class NativePreview private constructor(private val manager: Any) {
    fun render(file: VirtualFile, hostStarts: Boolean): String {
        check(!SwingUtilities.isEventDispatchThread())
        // A restored visible Previewer does not always dispatch its editor listener.
        // Give the host the first chance, then start only if no matching task appeared.
        fun current() = manager.javaClass.getMethod("getCurrentFile").invoke(manager)
        fun state() = manager.javaClass.getMethod("getPreviewStateEnum").invoke(manager).toString()
        // The editor may select the same file before its new compilation replaces a prior failure.
        fun needsStart() = current() != file || state() in setOf("INITIAL", "COMPILE_FAILED", "PRECHECK_FAILED")
        if (hostStarts) {
            val startupDeadline = System.nanoTime() + java.util.concurrent.TimeUnit.SECONDS.toNanos(1)
            while (System.nanoTime() < startupDeadline && needsStart()) {
                check(!Thread.currentThread().isInterrupted) { "CANCELLED" }
                Thread.sleep(50)
            }
        }
        check(!Thread.currentThread().isInterrupted) { "CANCELLED" }
        if (!hostStarts || needsStart())
            manager.javaClass.getMethod("performPreview", VirtualFile::class.java).invoke(manager, file)
        val deadline = System.nanoTime() + java.util.concurrent.TimeUnit.SECONDS.toNanos(120)
        while (System.nanoTime() < deadline) {
            check(!Thread.currentThread().isInterrupted) { "CANCELLED" }
            val value = state()
            if (current() == file && value !in setOf("INITIAL", "STARTING", "COMPILING", "COMPILE_START", "COMPILE_SKIPPED", "COMPILE_SUCCEED", "LOADING_FRONTEND"))
                return value
            Thread.sleep(200)
        }
        error("PREVIEW_TIMEOUT")
    }
    fun stop() { manager.javaClass.getMethod("stopPagePreview").invoke(manager) }
    companion object {
        fun connect(project: Project): NativePreview {
            val name = "com.huawei.deveco.previewer.ohos.core.preview.PreviewManager"
            // The optional com.huawei.ohos dependency supplies the Previewer in DevEco.
            val type = try {
                Class.forName(name, false, NativePreview::class.java.classLoader)
            } catch (e: ClassNotFoundException) {
                throw IllegalStateException("当前宿主没有兼容的 DevEco Previewer；可打开示例源码手动预览", e)
            }
            type.getMethod("performPreview", VirtualFile::class.java)
            type.getMethod("stopPagePreview")
            type.getMethod("getPreviewStateEnum")
            type.getMethod("getCurrentFile")
            val instance = type.getMethod("getInstance", Project::class.java).invoke(null, project) as? Optional<*>
            return NativePreview(instance?.orElse(null) ?: error("DevEco Previewer 尚未初始化，请完成工程同步"))
        }
    }
}
