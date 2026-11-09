package io.quallens.inspection

import com.intellij.codeInspection.LocalInspectionTool
import com.intellij.codeInspection.ProblemsHolder
import com.intellij.codeInspection.ProblemHighlightType
import com.intellij.openapi.util.TextRange
import com.intellij.psi.PsiElementVisitor
import com.intellij.psi.PsiFile
import io.quallens.quickfix.QualLensQuickFixLocalFix
import io.quallens.service.QualLensProjectService
import io.quallens.service.QuickFixService

/** 只消费有效缓存；Inspection 回调从不请求或等待 Core。 */
class QualLensInspection : LocalInspectionTool() {
    override fun buildVisitor(holder: ProblemsHolder, isOnTheFly: Boolean): PsiElementVisitor = object : PsiElementVisitor() {
        override fun visitFile(file: PsiFile) {
            val virtualFile = file.virtualFile ?: return
            val cached = QualLensProjectService.get(holder.project).current(virtualFile) ?: return
            cached.run.getAsJsonArray("findings").forEach { item ->
                val f = item.asJsonObject
                if (f.get("file").asString != cached.snapshot.relative) return@forEach
                val range = f.getAsJsonObject("range")
                val start = range.get("start").asInt
                val end = range.get("end").asInt
                if (start < 0 || end <= start || end > file.textLength) return@forEach
                val fix = QuickFixService.get(holder.project).candidate(virtualFile, f, cached)
                if (fix != null) {
                    holder.registerProblem(file, f.get("message").asString, ProblemHighlightType.GENERIC_ERROR_OR_WARNING,
                        TextRange(start, end), QualLensQuickFixLocalFix(fix))
                } else {
                    holder.registerProblem(file, f.get("message").asString, ProblemHighlightType.GENERIC_ERROR_OR_WARNING,
                        TextRange(start, end))
                }
            }
        }
    }
}
