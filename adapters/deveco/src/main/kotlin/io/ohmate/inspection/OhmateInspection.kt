package io.ohmate.inspection

import com.intellij.codeInspection.LocalInspectionTool
import com.intellij.codeInspection.LocalQuickFix
import com.intellij.codeInspection.ProblemsHolder
import com.intellij.codeInspection.ProblemHighlightType
import com.intellij.openapi.util.TextRange
import com.intellij.psi.PsiElementVisitor
import com.intellij.psi.PsiFile
import io.ohmate.fix.SafeLocalQuickFix
import io.ohmate.service.OhmateProjectService

/** 只消费有效缓存；Inspection 回调从不请求或等待 Core。 */
class OhmateInspection : LocalInspectionTool() {
    override fun buildVisitor(holder: ProblemsHolder, isOnTheFly: Boolean): PsiElementVisitor = object : PsiElementVisitor() {
        override fun visitFile(file: PsiFile) {
            val cached = OhmateProjectService.get(holder.project).current(file.virtualFile ?: return) ?: return
            cached.run.getAsJsonArray("findings").forEach { item ->
                val f = item.asJsonObject
                if (f.get("file").asString != cached.snapshot.relative) return@forEach
                val range = f.getAsJsonObject("range")
                val start = range.get("start").asInt
                val end = range.get("end").asInt
                if (start < 0 || end <= start || end > file.textLength) return@forEach
                val fixes: Array<LocalQuickFix> = if (f.get("fixCapability").asString == "safe-local" && f.has("fixPlan"))
                    arrayOf(SafeLocalQuickFix(f.getAsJsonObject("fixPlan"))) else emptyArray()
                holder.registerProblem(file, f.get("message").asString, ProblemHighlightType.GENERIC_ERROR_OR_WARNING,
                    TextRange(start, end), *fixes)
            }
        }
    }
}
