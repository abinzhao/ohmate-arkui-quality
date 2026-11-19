package io.quallens.service

import com.google.gson.JsonObject
import com.intellij.openapi.command.WriteCommandAction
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

data class QuickFixPreview(val candidate: QuickFixCandidate, val before: String, val after: String)

data class QuickFixRecord(
    val token: String,
    val file: VirtualFile,
    val relative: String,
    val findingId: String,
    val ruleId: String,
    val originalText: String,
    val appliedText: String,
    val beforeCount: Int
)

data class QuickFixOutcome(val record: QuickFixRecord?, val task: QualityTask?, val message: String)

data class QuickFixVerification(val passed: Boolean, val remaining: Int, val message: String)

/** IDE 内的受控安全修复：预览、执行、撤销和重新检查共享同一份缓存与输入身份。 */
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
        if (Protocol.hash(before) != candidate.contentHash) return null
        val after = runCatching { QuickFixEdits.apply(before, candidate.edits) }.getOrNull() ?: return null
        return QuickFixPreview(candidate, before, after)
    }

    fun apply(candidate: QuickFixCandidate): QuickFixOutcome {
        val document = FileDocumentManager.getInstance().getDocument(candidate.file)
            ?: return QuickFixOutcome(null, null, "无法读取当前文档")
        val before = document.immutableCharSequence.toString()
        if (Protocol.hash(before) != candidate.contentHash)
            return QuickFixOutcome(null, null, "源码已变化，请重新检查")
        val after = runCatching { QuickFixEdits.apply(before, candidate.edits) }.getOrElse {
            return QuickFixOutcome(null, null, it.message ?: "修复预览已过期")
        }
        if (after == before) return QuickFixOutcome(null, null, "修复没有产生实际变化")
        val beforeCount = countRule(candidate.file, candidate.ruleId)
        WriteCommandAction.writeCommandAction(project)
            .withName("QualLens 安全修复：${candidate.ruleId}")
            .withGlobalUndo()
            .run<RuntimeException> {
                candidate.edits.sortedByDescending { it.start }.forEach { edit ->
                    document.replaceString(edit.start, edit.end, edit.newText)
                }
                PsiDocumentManager.getInstance(project).commitDocument(document)
            }
        val record = QuickFixRecord(UUID.randomUUID().toString(), candidate.file, candidate.relative,
            candidate.findingId, candidate.ruleId, before, after, beforeCount)
        remember(record)
        val task = QualLensProjectService.get(project).scanFiles(listOf(candidate.file), false, quickFixRecheck = true)
        return QuickFixOutcome(record, task, "修复已应用，正在重新检查")
    }

    fun undo(record: QuickFixRecord): QuickFixOutcome {
        val document = FileDocumentManager.getInstance().getDocument(record.file)
            ?: return QuickFixOutcome(null, null, "无法读取当前文档")
        if (document.immutableCharSequence.toString() != record.appliedText)
            return QuickFixOutcome(null, null, "源码已变化，不能自动撤销")
        WriteCommandAction.writeCommandAction(project)
            .withName("QualLens 撤销安全修复：${record.ruleId}")
            .withGlobalUndo()
            .run<RuntimeException> {
                document.setText(record.originalText)
                PsiDocumentManager.getInstance(project).commitDocument(document)
            }
        records.remove(record.token)
        val task = QualLensProjectService.get(project).scanFiles(listOf(record.file), false, quickFixRecheck = true)
        return QuickFixOutcome(record, task, "修复已撤销，正在重新检查")
    }

    fun verify(record: QuickFixRecord, task: QualityTask?): QuickFixVerification {
        if (task == null) return QuickFixVerification(false, -1, "缺少重新检查任务，请重新检查后再验证")
        val waited = runCatching { task.job?.get(60, TimeUnit.SECONDS) }.isSuccess
        val remaining = countRule(record.file, record.ruleId)
        if (!waited) return QuickFixVerification(false, remaining, "重新检查未完成，请稍后重试")
        if (remaining < 0) return QuickFixVerification(false, remaining, "重新检查结果不可用，请稍后重新检查")
        val passed = remaining < record.beforeCount
        return QuickFixVerification(passed, remaining,
            if (passed) "修复已验证：该问题已消失" else "修复未通过验证：仍检测到该问题")
    }

    fun verifyUndo(record: QuickFixRecord, task: QualityTask?): QuickFixVerification {
        if (task == null) return QuickFixVerification(false, -1, "缺少重新检查任务，请重新检查后再验证")
        val waited = runCatching { task.job?.get(60, TimeUnit.SECONDS) }.isSuccess
        val remaining = countRule(record.file, record.ruleId)
        if (!waited) return QuickFixVerification(false, remaining, "重新检查未完成，请稍后重试")
        if (remaining < 0) return QuickFixVerification(false, remaining, "重新检查结果不可用，请稍后重新检查")
        val passed = remaining >= record.beforeCount
        return QuickFixVerification(passed, remaining,
            if (passed) "撤销已验证：问题重新出现" else "撤销后未恢复原问题，请人工复核")
    }

    private fun countRule(file: VirtualFile, ruleId: String): Int {
        val cached = QualLensProjectService.get(project).current(file) ?: return -1
        return cached.run.getAsJsonArray("findings").count { item ->
            val finding = item.asJsonObject
            finding.get("file")?.asString == cached.snapshot.relative && finding.get("ruleId")?.asString == ruleId
        }
    }

    private fun remember(record: QuickFixRecord) {
        records[record.token] = record
        order.addLast(record.token)
        while (order.size > MAX_RECORDS) records.remove(order.removeFirst())
    }
}
