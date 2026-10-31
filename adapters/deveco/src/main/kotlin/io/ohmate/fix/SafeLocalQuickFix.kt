package io.ohmate.fix

import com.google.gson.JsonObject
import com.intellij.codeInspection.LocalQuickFix
import com.intellij.codeInspection.ProblemDescriptor
import com.intellij.codeInsight.intention.preview.IntentionPreviewInfo
import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.project.Project
import io.ohmate.bridge.Protocol
import io.ohmate.service.OhmateProjectService

/** 快照检查与纯文本预览共用，不让非物理预览文件进入真实写入路径。 */
class SafeLocalQuickFix(private val plan: JsonObject) : LocalQuickFix {
    override fun getFamilyName() = "OHMate 安全局部修复"
    override fun getName() = "移除重复属性（OHMate）"
    override fun startInWriteAction() = false
    override fun generatePreview(project: Project, descriptor: ProblemDescriptor): IntentionPreviewInfo {
        val file = descriptor.psiElement.containingFile ?: return IntentionPreviewInfo.EMPTY
        val original = file.text
        return runCatching {
            IntentionPreviewInfo.CustomDiff(file.fileType, file.name, original, transform(original, plan))
        }.getOrDefault(IntentionPreviewInfo.EMPTY)
    }
    override fun applyFix(project: Project, descriptor: ProblemDescriptor) {
        val file = descriptor.psiElement.containingFile ?: return
        if (!file.isPhysical) return
        val virtualFile = file.virtualFile ?: return
        val document = FileDocumentManager.getInstance().getDocument(virtualFile) ?: return
        if (document.modificationStamp.toString() != plan.get("revision").asString) {
            OhmateProjectService.get(project).invalidate(virtualFile); return
        }
        WriteCommandAction.runWriteCommandAction(project, "OHMate 安全局部修复", null, Runnable {
            if (document.modificationStamp.toString() != plan.get("revision").asString) return@Runnable
            val next = runCatching { transform(document.text, plan) }.getOrNull() ?: return@Runnable
            document.setText(next)
        }, file)
        OhmateProjectService.get(project).invalidate(virtualFile)
    }
    companion object {
        fun transform(text: String, plan: JsonObject): String {
            require(Protocol.hash(text) == plan.get("contentHash").asString) { "STALE" }
            val edits = plan.getAsJsonArray("edits").map { it.asJsonObject }.sortedBy { it.get("start").asInt }
            var previousEnd = -1
            for (edit in edits) {
                val start = edit.get("start").asInt; val end = edit.get("end").asInt
                require(start >= 0 && end in start..text.length) { "RANGE" }
                require(start >= previousEnd) { "OVERLAP" }
                require(text.substring(start, end) == edit.get("expectedText").asString) { "STALE" }
                previousEnd = end
            }
            var result = text
            for (edit in edits.asReversed()) result = result.substring(0, edit.get("start").asInt) +
                edit.get("newText").asString + result.substring(edit.get("end").asInt)
            return result
        }
    }
}
