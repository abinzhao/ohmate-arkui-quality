package io.quallens.service

import com.google.gson.JsonObject
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.command.undo.GlobalUndoableAction
import com.intellij.openapi.command.undo.UndoManager
import com.intellij.openapi.command.undo.UndoUtil
import com.intellij.openapi.command.undo.UnexpectedUndoException
import com.intellij.openapi.editor.Document
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.fileTypes.FileTypeRegistry
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.testFramework.LightVirtualFile
import java.nio.file.Files
import java.nio.file.Path

data class IntegrationFileState(val file: VirtualFile?, val stamp: Long?, val length: Long?)
data class PreparedIntegration(val root: Path, val plan: JsonObject, val journal: String?,
                               val files: List<IntegrationFileState> = emptyList(), val source: Document? = null,
                               val documents: Map<String, Document> = emptyMap(),
                               val inputs: List<IntegrationFileState> = emptyList(),
                               val inputDocuments: Map<String, Document> = emptyMap())

/** 原生 VFS/Document 写命令使一次接入及删除均进入平台 Undo，不静默保存源码。 */
object ProjectIntegrationService {
    private const val har = ".quallens/quallens-debug-kit.har"
    private val managed = setOf("hvigorfile.ts", ".quallens/hvigor-plugin.cjs", ".quallens/integration.json", har, "quallens.config.json5")
    private fun limit(relative: String) = if (relative == ".quallens/recovery.json") IntegrationJournal.MAX_BYTES else 1024 * 1024
    private fun documentFile(relative: String) = relative == "hvigorfile.ts" || relative.endsWith(".json5") || relative.endsWith(".ets")
    private fun guarded(root: Path, relative: String, readOnly: Boolean = false): Path {
        val safe = relative.split('/').all { it.isNotEmpty() && !it.startsWith(".") &&
            !it.contains('\\') && it.none { c -> c.code < 32 } && it !in setOf("node_modules", "oh_modules", "build") }
        val module = if (!safe) null else Regex(
            if (readOnly) "^(.*)/src/main/(?:module\\.json5|ets/.+\\.ets|resources/base/profile/[^/]+\\.json)$"
            else "^(.*)/(?:oh-package\\.json5|src/main/ets/(?:pages/.+\\.ets|quallens/DebugKitStartup\\.ets))$"
        ).matchEntire(relative)?.groupValues?.get(1)
        require(relative in managed || relative == ".quallens/recovery.json" || module != null) { "PATH" }
        var candidate = root
        relative.split('/').forEach { part -> candidate = candidate.resolve(part); require(!Files.isSymbolicLink(candidate)) { "PATH" } }
        if (module != null) require(Files.isRegularFile(root.resolve(module).resolve("src/main/module.json5"))) { "PATH: 非工程模块" }
        return candidate
    }
    private fun bytes(entry: JsonObject, key: String): ByteArray? {
        val relative = entry.get("path").asString
        val encoding = entry.get("encoding")?.asString
        require(if (relative == har) encoding == "base64" else encoding == null) { "ENCODING" }
        val text = entry.get(key).takeUnless { it.isJsonNull }?.asString ?: return null
        val value = if (encoding == "base64") java.util.Base64.getDecoder().decode(text).also {
            require(java.util.Base64.getEncoder().encodeToString(it) == text) { "ENCODING" }
        } else text.toByteArray(Charsets.UTF_8)
        require(value.size <= limit(relative)) { "SIZE" }
        return value
    }
    fun prepare(root: Path, plan: JsonObject): PreparedIntegration {
        check(!javax.swing.SwingUtilities.isEventDispatchThread()) { "THREAD: 接入磁盘准备必须在后台" }
        val copy = plan.deepCopy()
        validateDisk(root, copy)
        val journal = if (copy.getAsJsonArray("files").isEmpty || copy.get("action")?.asString == "recover") null
            else IntegrationJournal.begin(root, copy)
        return PreparedIntegration(root, copy, journal)
    }
    fun prepareVfs(prepared: PreparedIntegration): PreparedIntegration {
        check(!javax.swing.SwingUtilities.isEventDispatchThread()) { "THREAD: VFS原文读取必须在后台" }
        val root = prepared.root
        val documents = LinkedHashMap<String, Document>()
        val inputDocuments = LinkedHashMap<String, Document>()
        val inputs = ArrayList<IntegrationFileState>()
        val vfs = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(root) ?: error("CONTEXT")
        vfs.refresh(false, true)
        val state = ReadAction.compute<Pair<Document, List<IntegrationFileState>>, RuntimeException> {
            val source = FileDocumentManager.getInstance().getDocument(vfs.findChild("hvigorfile.ts") ?: error("SOURCE")) ?: error("DOCUMENT")
            prepared.plan.getAsJsonArray("inputs")?.forEach { value ->
                val entry = value.asJsonObject
                val relative = entry.get("path").asString
                val file = vfs.findFileByRelativePath(relative)
                require(file == null || file.length <= limit(relative)) { "SIZE" }
                require(file?.contentsToByteArray().contentEquals(bytes(entry, "expectedText"))) { "STALE: $relative" }
                file?.let { FileDocumentManager.getInstance().getDocument(it) }?.let { inputDocuments[relative] = it }
                inputs.add(IntegrationFileState(file, file?.modificationStamp, file?.length))
            }
            val files = prepared.plan.getAsJsonArray("files").map { value ->
                val entry = value.asJsonObject
                val file = vfs.findFileByRelativePath(entry.get("path").asString)
                val relative = entry.get("path").asString
                if (file == null && !entry.get("newText").isJsonNull) {
                    // VFS creation asks language plugins to classify new files synchronously.
                    // Resolve the planned names here so cold grammar loading stays off the EDT.
                    FileTypeRegistry.getInstance().getFileTypeByFile(LightVirtualFile(relative.substringAfterLast('/')))
                }
                require(file == null || file.length <= limit(relative)) { "SIZE" }
                val expected = bytes(entry, "expectedText")
                require(file?.contentsToByteArray().contentEquals(expected)) { "STALE: VFS原文与计划不一致" }
                if (file != null && documentFile(relative))
                    FileDocumentManager.getInstance().getDocument(file)?.let { documents[relative] = it }
                IntegrationFileState(file, file?.modificationStamp, file?.length)
            }
            source to files
        }
        return prepared.copy(files = state.second, source = state.first, documents = documents, inputs = inputs, inputDocuments = inputDocuments)
    }
    fun validateDisk(root: Path, plan: JsonObject) {
        // 计划版本来自 Core 的 CORE_VERSION，不能写死成某个历史版本；
        // 只校验语义化格式，避免插件与 CLI 同批升级后被误拒。
        require(plan.get("schemaVersion").asString == "1.0" &&
            Regex("""^\d+\.\d+\.\d+$""").matches(plan.get("version").asString.orEmpty())) { "PLAN_VERSION" }
        require(plan.toString().toByteArray().size <= IntegrationJournal.MAX_BYTES) { "SIZE" }
        val entries = plan.getAsJsonArray("files").map { it.asJsonObject }
        require(entries.map { it.get("path").asString }.distinct().size == entries.size) { "PLAN_DUPLICATE" }
        entries.forEach { entry ->
            val relative = entry.get("path").asString
            require(relative != ".quallens/recovery.json" || plan.get("action")?.asString == "recover") { "PATH" }
            val candidate = guarded(root, relative)
            val current = if (Files.exists(candidate)) {
                require(Files.isRegularFile(candidate) && Files.size(candidate) <= limit(relative)) { "SIZE" }; Files.readAllBytes(candidate)
            } else null
            val expected = bytes(entry, "expectedText")
            require(current.contentEquals(expected)) { "STALE: $relative" }
            bytes(entry, "newText")
        }
        plan.getAsJsonArray("inputs")?.forEach { value ->
            val entry = value.asJsonObject
            val relative = entry.get("path").asString
            val candidate = guarded(root, relative, true)
            val current = if (Files.exists(candidate)) {
                require(Files.isRegularFile(candidate) && Files.size(candidate) <= limit(relative)) { "SIZE" }; Files.readAllBytes(candidate)
            } else null
            require(current.contentEquals(bytes(entry, "expectedText"))) { "STALE: $relative" }
        }
    }
    fun apply(project: Project, prepared: PreparedIntegration) {
        check(javax.swing.SwingUtilities.isEventDispatchThread()) { "THREAD: VFS 事务必须在EDT" }
        val plan = prepared.plan
        val root = Path.of(project.basePath ?: error("CONTEXT"))
        require(root == prepared.root) { "CONTEXT" }
        val run = QualLensProjectService.get(project).lastResult
        require(run?.get("taskType")?.asString == "integration" && run.get("status").asString == "completed" &&
            run.getAsJsonObject("data") == plan) { "STALE: 需要当前工程的有效接入预览" }
        val vfs = LocalFileSystem.getInstance().findFileByNioFile(root) ?: error("CONTEXT")
        val entries = plan.getAsJsonArray("files").map { it.asJsonObject }
        if (entries.isEmpty()) return
        val manager = FileDocumentManager.getInstance()
        val source = prepared.source ?: error("DOCUMENT")
        var currentFiles = prepared.files
        require(currentFiles.size == entries.size) { "PLAN_STATE" }
        fun text(entry: JsonObject, key: String) = entry.get(key).takeUnless { it.isJsonNull }?.asString
        fun documentText(entry: JsonObject, after: Boolean) = (if (after) text(entry, "newText")
            else entry.get("expectedDocumentText")?.asString ?: text(entry, "expectedText"))?.replace("\r\n", "\n")?.replace('\r', '\n')
        fun validateState(after: Boolean, initial: Boolean = false) {
            if (initial) plan.getAsJsonArray("inputs")?.forEachIndexed { index, value ->
                val entry = value.asJsonObject
                val relative = entry.get("path").asString
                var file: VirtualFile? = vfs
                relative.split('/').forEach { part ->
                    file = file?.findChild(part)
                    require(file?.`is`(com.intellij.openapi.vfs.VFileProperty.SYMLINK) != true) { "PATH" }
                }
                val expected = prepared.inputs[index]
                require(file == expected.file && file?.modificationStamp == expected.stamp && file?.length == expected.length) { "STALE: $relative" }
                file?.let { manager.getCachedDocument(it) }?.let {
                    require(it.text == documentText(entry, false)) { "STALE: 未保存启动输入已变化" }
                }
            }
            entries.forEachIndexed { index, entry ->
                val relative = entry.get("path").asString
                var candidate: com.intellij.openapi.vfs.VirtualFile? = vfs
                relative.split('/').forEach { part ->
                    candidate = candidate?.findChild(part)
                    require(candidate?.`is`(com.intellij.openapi.vfs.VFileProperty.SYMLINK) != true) { "PATH" }
                }
                val expected = currentFiles[index]
                require(candidate == expected.file && candidate?.isValid != false) { "CONFLICT: $relative" }
                if (initial || !prepared.documents.containsKey(relative)) {
                    // 后台已核对完整原文；最终锁内比较文件身份和版本，避免冷VFS读取阻塞EDT。
                    // hvigorfile的Undo允许用户保存，仍以当前Document原文核验。
                    require(candidate?.modificationStamp == expected.stamp && candidate?.length == expected.length) { "CONFLICT: $relative" }
                }
                if (relative != har) vfs.findFileByRelativePath(relative)?.let { file ->
                    manager.getCachedDocument(file)?.let { document ->
                        require(document.text == documentText(entry, after)) { "STALE: 未保存文本与计划原文不一致" }
                    }
                }
            }
        }
        fun write(entry: JsonObject, after: Boolean) {
                val relative = entry.get("path").asString
                var file = vfs.findFileByRelativePath(relative)
                val value = bytes(entry, if (after) "newText" else "expectedText")
                val document = prepared.documents[relative]
                if (document != null && file != null && manager.getCachedDocument(file) === document && value != null) {
                    UndoUtil.disableUndoIn(document) { document.setText(documentText(entry, after) ?: error("SOURCE_DELETE")) }
                    return
                }
                if (value == null) { file?.delete(this); return }
                if (file == null) {
                    var parent = vfs
                    relative.split('/').dropLast(1).forEach { part ->
                        parent = parent.findChild(part) ?: parent.createChildDirectory(this, part)
                    }
                    file = parent.createChildData(this, relative.substringAfterLast('/'))
                }
                file.setBinaryContent(value)
        }
        fun change(after: Boolean, initial: Boolean = false) {
            validateState(!after, initial)
            val changed = ArrayList<JsonObject>()
            try {
                entries.forEach { entry ->
                    changed.add(entry); write(entry, after)
                }
                currentFiles = entries.map { entry ->
                    val file = vfs.findFileByRelativePath(entry.get("path").asString)
                    IntegrationFileState(file, file?.modificationStamp, file?.length)
                }
            } catch (error: Exception) {
                changed.asReversed().forEach { entry ->
                    try { write(entry, !after) } catch (rollback: Exception) { error.addSuppressed(rollback) }
                }
                throw error
            }
        }
        val undo = UndoManager.getInstance(project)
        validateState(false, true)
        ApplicationManager.getApplication().runWriteAction {
            // 一次全局动作负责整个事务。初次 VFS 写入处于文件命令之外，避免平台
            // LocalHistory 文件动作与本事务的恢复重复；全程保持同一写锁。
            change(true, true)
            WriteCommandAction.writeCommandAction(project).withName("QualLens 工程质量接入")
                .withGlobalUndo().run<RuntimeException> {
                    undo.undoableActionPerformed(object : GlobalUndoableAction(*(prepared.documents.values + source).distinct().toTypedArray()) {
                        override fun undo() = restore(false)
                        override fun redo() = restore(true)
                        private fun restore(after: Boolean) {
                            try { change(after); QualLensProjectService.get(project).configurationChanged() }
                            catch (error: Exception) { throw UnexpectedUndoException(error.message ?: "接入恢复失败") }
                        }
                    })
                }
        }
        QualLensProjectService.get(project).configurationChanged()
    }
}
