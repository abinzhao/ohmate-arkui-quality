package io.quallens.ui

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.OpenFileDescriptor
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.LocalFileSystem
import io.quallens.bridge.Protocol
import io.quallens.service.QualLensProjectService
import io.quallens.service.QualityTask
import java.nio.file.Files
import java.nio.file.Path
import javax.swing.JComponent
import javax.swing.JOptionPane

/** 日志帧导航和显式源码配对；重试保留日志原件身份，不推测 SourceMap。 */
class CrashSourceController(private val project: Project, private val service: QualLensProjectService,
                            private val parent: JComponent, private val current: (QualityTask, JsonObject) -> Boolean,
                            private val failure: (String) -> Unit, private val retry: (JsonObject) -> Unit) {
    private fun select(run: JsonObject, sourceOnly: Boolean): Pair<Int, JsonObject>? {
        val frames = run.getAsJsonObject("data").getAsJsonObject("facts").getAsJsonArray("frames")
            .mapIndexed { index, value -> index to value.asJsonObject }
            .filter { !sourceOnly || it.second.has("file") && it.second.has("line") }
        require(frames.isNotEmpty()) { "缺少源码帧或 SourceMap，无法定位" }
        val labels = frames.map { "#${it.first} ${it.second.get("raw").asString.take(180)}" }
        val selected = JOptionPane.showInputDialog(parent, WorkbenchText.text("选择日志帧", "Select a log frame"),
            WorkbenchText.text("Crash 源码", "Crash source"), JOptionPane.PLAIN_MESSAGE, null,
            labels.toTypedArray(), labels.first()) as? String ?: return null
        return frames[labels.indexOf(selected)]
    }
    private fun verify(task: QualityTask, run: JsonObject, requireCurrentInputs: Boolean = true) {
        require(!task.archived && task.status !in setOf("queued", "running") && current(task, run) &&
            (!requireCurrentInputs || service.findingEligible(run))) { "归档或过期报告不能定位当前源码，请重新分析" }
    }
    fun open(task: QualityTask, run: JsonObject) {
        verify(task, run)
        val frame = select(run, true)?.second ?: return
        navigate(task, run, frame.get("file").asString, frame.get("line").asInt, frame.get("column")?.asInt ?: 1)
    }
    /** 报告已给出应用帧时直接跳转；仍走同一套身份与路径校验。 */
    fun openAt(task: QualityTask, run: JsonObject, index: Int) {
        verify(task, run)
        val frames = run.getAsJsonObject("data").getAsJsonObject("facts").getAsJsonArray("frames")
        require(index in 0 until frames.size()) { "帧序号超出范围" }
        val frame = frames[index].asJsonObject
        require(frame.has("file") && frame.has("line")) { "该帧没有源码位置；请先关联源码或还原 SourceMap" }
        navigate(task, run, frame.get("file").asString, frame.get("line").asInt, frame.get("column")?.asInt ?: 1)
    }
    /** 符号还原给出源码位置后直接跳转；路径与符号链接校验与日志帧一致。 */
    fun openPosition(task: QualityTask, run: JsonObject, file: String, line: Int, column: Int) {
        verify(task, run)
        navigate(task, run, file, line, column)
    }
    private fun navigate(task: QualityTask, run: JsonObject, path: String, sourceLine: Int, column: Int) {
        ApplicationManager.getApplication().executeOnPooledThread {
            val target = runCatching {
                val root = Path.of(project.basePath!!).toRealPath(); val input = Path.of(path)
                val actual = (if (input.isAbsolute) input else root.resolve(input)).normalize()
                require(actual.startsWith(root) && actual.fileName.toString().substringAfterLast('.') in setOf("ets", "ts")) {
                    "帧路径不在当前工程或不是 ArkTS / TypeScript 源码"
                }
                var cursor = root
                root.relativize(actual).forEach { cursor = cursor.resolve(it); require(!Files.isSymbolicLink(cursor)) { "源码路径不可为符号链接" } }
                require(actual.toRealPath().startsWith(root)) { "源码路径已变化" }; actual
            }
            ApplicationManager.getApplication().invokeLater {
                if (current(task, run)) runCatching {
                    verify(task, run)
                    val file = LocalFileSystem.getInstance().findFileByNioFile(target.getOrThrow()) ?: error("源文件不可用")
                    val document = FileDocumentManager.getInstance().getDocument(file) ?: error("文件文档不可用")
                    val line = sourceLine - 1
                    require(line in 0 until document.lineCount) { "日志行号不在当前源码中，请显式关联当前源码" }
                    OpenFileDescriptor(project, file, line, (column - 1).coerceAtLeast(0)).navigate(true)
                }.onFailure { failure(it.message ?: "源码定位失败") }
            }
        }
    }
    fun associate(task: QualityTask, run: JsonObject) {
        // 新关联会重新捕获源码，允许用户修正源码后重试；日志原件仍由expectedImportHash核验。
        verify(task, run, false)
        val input = task.crashInput?.deepCopy() ?: error("历史任务缺少导入原件，请重新导入")
        val identity = run.getAsJsonObject("data").getAsJsonObject("importIdentity") ?: error("请重新分析以取得日志身份")
        val (frameIndex, _) = select(run, false) ?: return
        val editor = FileEditorManager.getInstance(project).selectedTextEditor ?: error("请先在编辑器打开要关联的源码并将光标放在目标行")
        val document = editor.document
        val file = FileDocumentManager.getInstance().getFile(document) ?: error("文件文档不可用")
        val root = Path.of(project.basePath!!).normalize(); val target = Path.of(file.path).normalize()
        require(target.startsWith(root)) { "请选择工程内源码" }
        val relative = root.relativize(target).toString().replace('\\', '/')
        require(TaskCommand.validReference(relative) && file.extension in setOf("ets", "ts")) { "请选择工程内非敏感 ArkTS / TypeScript 源码" }
        val text = document.immutableCharSequence.toString()
        require(text.toByteArray(Charsets.UTF_8).size <= 512 * 1024) { "源码超过 512 KiB 上限" }
        val line = editor.caretModel.logicalPosition.line + 1
        if (JOptionPane.showConfirmDialog(parent, WorkbenchText.text(
                "帧 #$frameIndex → $relative:$line\n本次使用所选帧与当前编辑器文本（含未保存修改）重新分析，替换此前源码关联。故障构建对应关系尚待确认；模型使用当前设置。",
                "Frame #$frameIndex → $relative:$line\nReanalyze this frame with the current editor text, including unsaved edits, replacing earlier source associations. Fault-build correspondence is pending confirmation; current model settings apply."),
                WorkbenchText.text("关联当前源码并重试", "Associate current source and retry"), JOptionPane.OK_CANCEL_OPTION) != JOptionPane.OK_OPTION) return
        verify(task, run, false)
        require(document.immutableCharSequence.toString() == text && file.isValid) { "源码已变化，请重新关联" }
        val contexts = JsonArray()
        contexts.add(JsonObject().apply {
            addProperty("frameIndex", frameIndex); addProperty("line", line)
            add("snapshot", JsonObject().apply {
                addProperty("file", relative); addProperty("text", text)
                addProperty("revision", document.modificationStamp.toString()); addProperty("contentHash", Protocol.hash(text))
            })
        })
        input.addProperty("expectedImportHash", identity.get("contentHash").asString)
        input.add("sourceContext", contexts); retry(input)
    }
}
