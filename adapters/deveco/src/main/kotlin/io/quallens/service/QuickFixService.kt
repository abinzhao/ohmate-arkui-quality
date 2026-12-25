package io.quallens.service

import com.google.gson.JsonObject
import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.psi.PsiDocumentManager
import io.quallens.bridge.Protocol
import io.quallens.quickfix.QuickFixEdit
import io.quallens.quickfix.QuickFixEdits
import java.util.ArrayDeque
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

data class QuickFixCandidate(
    val file: VirtualFile,
    val relative: String,
    val findingId: String,
    val ruleId: String,
    val message: String,
    val rangeStart: Int,
    val rangeEnd: Int,
    val edits: List<QuickFixEdit>,
    val revision: String,
    val contentHash: String
)

data class QuickFixPreview(val candidate: QuickFixCandidate, val before: String, val after: String, val fileUrl: String)

data class QuickFixRecord(
    val token: String,
    val file: VirtualFile,
    val relative: String,
    val findingId: String,
    val ruleId: String,
    val originalText: String,
    val appliedText: String,
    val fileUrl: String,
    val appliedStamp: Long,
    val beforeCount: Int,
    val restoredStamp: Long? = null
)

data class QuickFixOutcome(val record: QuickFixRecord?, val task: QualityTask?, val message: String)

data class QuickFixVerification(val passed: Boolean, val remaining: Int, val message: String)

internal fun quickFixRescanCount(task: QualityTask, input: InputIdentity, ruleId: String): Int {
    // 自动扫描可覆盖缓存；复验只用对应任务实际解析过的同版文档。
    if (task.type != "scan" || !task.quickFixRecheck || task.automatic || task.archived ||
        task.status != "completed" || task.inputEpoch != input.epoch) return -1
    val run = task.result ?: return -1
    val scope = run.getAsJsonArray("scope") ?: return -1
    if (scope.size() != 1 || scope[0].asString != input.relative ||
        run.getAsJsonObject("data")?.get("scanScope")?.asString != "current-file") return -1
    val parsed = run.getAsJsonArray("evidence")?.any { item ->
        val evidence = item.asJsonObject
        evidence.get("source")?.asString == input.relative &&
            evidence.get("sourceVersion")?.asString == input.revision.toString() &&
            evidence.get("contentHash")?.asString == input.hash && evidence.get("result")?.asString == "parsed"
    } == true
    if (!parsed) return -1
    val relative = input.relative
    return countQuickFixFindings(run, relative, ruleId)
}

internal fun awaitQuickFixRescan(task: QualityTask, timeoutSeconds: Long = 60): Boolean {
    if (!task.quickFixRecheck || task.automatic || task.archived) return false
    val job = task.job ?: return false
    try {
        job.get(timeoutSeconds, TimeUnit.SECONDS)
    } catch (_: InterruptedException) {
        Thread.currentThread().interrupt()
        return false
    } catch (_: java.util.concurrent.TimeoutException) {
        return false
    } catch (_: java.util.concurrent.CancellationException) {
        return false
    } catch (_: java.util.concurrent.ExecutionException) {
        return false
    }
    return task.status == "completed"
}

private fun countQuickFixFindings(run: JsonObject, relative: String, ruleId: String): Int {
    if (run.get("status")?.asString != "completed") return -1
    return run.getAsJsonArray("findings")?.count { item ->
        val finding = item.asJsonObject
        finding.get("file")?.asString == relative && finding.get("ruleId")?.asString == ruleId
    } ?: -1
}

/** IDE 内的受控安全修复：预览、执行、撤销和重新检查均核对文档身份。 */
@Service(Service.Level.PROJECT)
class QuickFixService(private val project: Project) {
    companion object {
        private const val MAX_RECORDS = 16
        fun get(project: Project): QuickFixService = project.service()
    }

    private val records = ConcurrentHashMap<String, QuickFixRecord>()
    private val order = ArrayDeque<String>()

    fun candidate(file: VirtualFile, offset: Int): QuickFixCandidate? {
        val cached = QualLensProjectService.get(project).current(file) ?: return null
        val findings = cached.run.getAsJsonArray("findings") ?: return null
        for (item in findings) {
            val finding = item.asJsonObject
            if (finding.get("file")?.asString != cached.snapshot.relative) continue
            val range = finding.getAsJsonObject("range") ?: continue
            val start = range.get("start")?.asInt ?: continue
            val end = range.get("end")?.asInt ?: continue
            if (offset < start || offset > end) continue
            candidate(file, finding, cached)?.let { return it }
        }
        return null
    }

    fun candidate(file: VirtualFile, finding: JsonObject, cached: CachedResult? = null): QuickFixCandidate? {
        val current = cached ?: QualLensProjectService.get(project).current(file) ?: return null
        if (finding.get("file")?.asString != current.snapshot.relative) return null
        if (finding.get("fixCapability")?.asString != "safe-local") return null
        val plan = finding.getAsJsonObject("fixPlan") ?: return null
        if (plan.get("file")?.asString != current.snapshot.relative) return null
        if (plan.get("revision")?.asString != current.snapshot.revision.toString()) return null
        if (plan.get("contentHash")?.asString != current.snapshot.hash) return null
        val edits = plan.getAsJsonArray("edits")?.mapNotNull { item ->
            val edit = item.asJsonObject
            val start = edit.get("start")?.asInt ?: return@mapNotNull null
            val end = edit.get("end")?.asInt ?: return@mapNotNull null
            val expected = edit.get("expectedText")?.asString ?: return@mapNotNull null
            val replacement = edit.get("newText")?.asString ?: return@mapNotNull null
            if (start < 0 || end < start) return@mapNotNull null
            QuickFixEdit(start, end, expected, replacement)
        }.orEmpty()
        if (edits.isEmpty()) return null
        val range = finding.getAsJsonObject("range")
        return QuickFixCandidate(
            file = file,
            relative = current.snapshot.relative,
            findingId = finding.get("id")?.asString.orEmpty(),
            ruleId = finding.get("ruleId")?.asString.orEmpty(),
            message = finding.get("message")?.asString.orEmpty(),
            rangeStart = range?.get("start")?.asInt ?: edits.first().start,
            rangeEnd = range?.get("end")?.asInt ?: edits.last().end,
            edits = edits,
            revision = current.snapshot.revision.toString(),
            contentHash = current.snapshot.hash
        )
    }

    fun preview(candidate: QuickFixCandidate): QuickFixPreview? {
        val document = FileDocumentManager.getInstance().getDocument(candidate.file) ?: return null
        val before = document.immutableCharSequence.toString()
        if (!candidate.file.isValid || !candidate.file.isWritable || !document.isWritable ||
            document.modificationStamp.toString() != candidate.revision || Protocol.hash(before) != candidate.contentHash) return null
        val after = runCatching { QuickFixEdits.apply(before, candidate.edits) }.getOrNull() ?: return null
        if (after == before) return null
        return QuickFixPreview(candidate, before, after, candidate.file.url)
    }

    fun applyPreview(preview: QuickFixPreview): QuickFixOutcome {
        val candidate = preview.candidate
        val document = FileDocumentManager.getInstance().getDocument(candidate.file)
            ?: return QuickFixOutcome(null, null, "无法读取当前文档")
        val beforeCount = ReadAction.compute<Int, RuntimeException> {
            val current = QualLensProjectService.get(project).currentForQuickFix(candidate.file)
            if (current == null || current.snapshot.hash != candidate.contentHash ||
                current.snapshot.revision.toString() != candidate.revision) -1
            else countQuickFixFindings(current.run, candidate.relative, candidate.ruleId)
        }
        var applied: QuickFixRecord? = null
        WriteCommandAction.writeCommandAction(project)
            .withName("QualLens 安全修复：${candidate.ruleId}")
            .withGlobalUndo()
            .run<RuntimeException> {
                if (!candidate.file.isValid || !candidate.file.isWritable || !document.isWritable ||
                    candidate.file.url != preview.fileUrl || document.modificationStamp.toString() != candidate.revision ||
                    document.immutableCharSequence.toString() != preview.before ||
                    runCatching { QuickFixEdits.apply(preview.before, candidate.edits) }.getOrNull() != preview.after ||
                    preview.before == preview.after) return@run
                candidate.edits.sortedByDescending { it.start }.forEach { edit ->
                    document.replaceString(edit.start, edit.end, edit.newText)
                }
                val record = QuickFixRecord(UUID.randomUUID().toString(), candidate.file, candidate.relative,
                    candidate.findingId, candidate.ruleId, preview.before, preview.after, preview.fileUrl,
                    document.modificationStamp, beforeCount)
                remember(record)
                applied = record
                PsiDocumentManager.getInstance(project).commitDocument(document)
            }
        val record = applied ?: return QuickFixOutcome(null, null, "修复预览已过期或文件不可写，请重新检查")
        return recheck(record, "修复已应用")
    }

    fun undo(record: QuickFixRecord): QuickFixOutcome {
        val document = FileDocumentManager.getInstance().getDocument(record.file)
            ?: return QuickFixOutcome(null, null, "无法读取当前文档")
        var restored: QuickFixRecord? = null
        WriteCommandAction.writeCommandAction(project)
            .withName("QualLens 撤销安全修复：${record.ruleId}")
            .withGlobalUndo()
            .run<RuntimeException> {
                if (records[record.token] !== record || !record.file.isValid || !record.file.isWritable ||
                    !document.isWritable || record.file.url != record.fileUrl || document.modificationStamp != record.appliedStamp ||
                    document.immutableCharSequence.toString() != record.appliedText) return@run
                document.setText(record.originalText)
                records.remove(record.token)
                order.remove(record.token)
                PsiDocumentManager.getInstance(project).commitDocument(document)
                restored = record.copy(restoredStamp = document.modificationStamp)
            }
        val restoredRecord = restored
            ?: return QuickFixOutcome(null, null, "源码已变化、文件不可写或撤销记录不可用，未自动撤销")
        return recheck(restoredRecord, "修复已撤销")
    }

    private fun recheck(record: QuickFixRecord, message: String): QuickFixOutcome {
        val task = runCatching {
            QualLensProjectService.get(project).scanFiles(listOf(record.file), false, quickFixRecheck = true)
        }.getOrNull()
        return QuickFixOutcome(record, task, "$message，${if (task == null) "未能启动重新检查" else "正在重新检查"}")
    }

    fun verify(record: QuickFixRecord, task: QualityTask?): QuickFixVerification {
        if (task == null) return QuickFixVerification(false, -1, "缺少重新检查任务，请重新检查后再验证")
        if (!awaitQuickFixRescan(task))
            return QuickFixVerification(false, -1, "重新检查未完成，请稍后重试")
        val remaining = countRescan(record, record.appliedText, record.appliedStamp, task)
        if (remaining < 0 || record.beforeCount < 1)
            return QuickFixVerification(false, remaining, "缺少可对照的完整扫描结果，请重新检查")
        val passed = remaining < record.beforeCount
        return QuickFixVerification(passed, remaining,
            if (passed) "单文件复验通过：该规则的发现数减少" else "修复未通过验证：该规则的发现数未减少")
    }

    fun verifyUndo(record: QuickFixRecord, task: QualityTask?): QuickFixVerification {
        if (task == null) return QuickFixVerification(false, -1, "缺少重新检查任务，请重新检查后再验证")
        if (!awaitQuickFixRescan(task))
            return QuickFixVerification(false, -1, "重新检查未完成，请稍后重试")
        val remaining = record.restoredStamp?.let { countRescan(record, record.originalText, it, task) } ?: -1
        if (remaining < 0 || record.beforeCount < 1)
            return QuickFixVerification(false, remaining, "缺少可对照的完整扫描结果，请重新检查")
        val passed = remaining >= record.beforeCount
        return QuickFixVerification(passed, remaining,
            if (passed) "撤销已验证：问题重新出现" else "撤销后未恢复原问题，请人工复核")
    }

    private fun countRescan(record: QuickFixRecord, expected: String, revision: Long, task: QualityTask): Int {
        val input = InputIdentity(record.fileUrl, record.relative, revision, Protocol.hash(expected), task.inputEpoch)
        return QualLensProjectService.get(project).quickFixResultCount(task, record.file, input, record.ruleId)
    }

    private fun remember(record: QuickFixRecord) {
        records[record.token] = record
        order.addLast(record.token)
        while (order.size > MAX_RECORDS) records.remove(order.removeFirst())
    }
}
