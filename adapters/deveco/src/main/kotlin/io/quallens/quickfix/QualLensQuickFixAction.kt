package io.quallens.quickfix

import com.intellij.codeInsight.intention.IntentionAction
import com.intellij.codeInspection.LocalQuickFix
import com.intellij.codeInspection.ProblemDescriptor
import com.intellij.diff.DiffContentFactory
import com.intellij.diff.DiffManager
import com.intellij.diff.requests.SimpleDiffRequest
import com.intellij.notification.Notification
import com.intellij.notification.NotificationAction
import com.intellij.notification.NotificationGroupManager
import com.intellij.notification.NotificationType
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ModalityState
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.editor.Editor
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.psi.PsiFile
import com.intellij.util.ui.JBUI
import io.quallens.service.QualLensProjectService
import io.quallens.service.QuickFixCandidate
import io.quallens.service.QuickFixPreview
import io.quallens.service.QuickFixRecord
import io.quallens.service.QuickFixService
import io.quallens.service.QuickFixVerification
import io.quallens.ui.WorkbenchText
import java.awt.BorderLayout
import java.awt.Dimension
import java.util.concurrent.CompletableFuture
import javax.swing.Action
import javax.swing.JComponent
import javax.swing.JLabel
import javax.swing.JPanel

/** 官方 MVP 要求的最小闭环：预览 -> 执行 -> 撤销 -> 重跑验证。 */
class QualLensQuickFixAction : IntentionAction {
    override fun getText(): String = "QualLens：预览并应用安全修复"
    override fun getFamilyName(): String = "QualLens"
    override fun startInWriteAction(): Boolean = false

    override fun isAvailable(project: Project, editor: Editor?, file: PsiFile?): Boolean {
        val virtualFile = file?.virtualFile ?: return false
        if (virtualFile.extension !in setOf("ets", "ts")) return false
        val offset = editor?.caretModel?.offset ?: return false
        return ReadAction.compute<Boolean, RuntimeException> {
            QuickFixService.get(project).candidate(virtualFile, offset) != null
        }
    }

    override fun invoke(project: Project, editor: Editor?, file: PsiFile?) {
        val virtualFile = file?.virtualFile ?: return
        val offset = editor?.caretModel?.offset ?: return
        val candidate = ReadAction.compute<QuickFixCandidate?, RuntimeException> {
            QuickFixService.get(project).candidate(virtualFile, offset)
        } ?: return QuickFixUi.notify(project, "当前光标没有可用的安全修复，请先扫描当前文件", NotificationType.WARNING)
        QuickFixUi.previewAndApply(project, candidate)
    }
}

class QualLensQuickFixLocalFix(private val candidate: QuickFixCandidate) : LocalQuickFix {
    override fun getName(): String = "QualLens：预览并应用安全修复"
    override fun getFamilyName(): String = "QualLens"

    override fun applyFix(project: Project, descriptor: ProblemDescriptor) {
        QuickFixUi.previewAndApply(project, candidate)
    }
}

internal object QuickFixUi {
    fun previewAndApply(project: Project, candidate: QuickFixCandidate) {
        val preview = QuickFixService.get(project).preview(candidate)
            ?: return notify(project, "源码已变化，请重新扫描后再修复", NotificationType.WARNING)
        val dialog = runCatching { ReviewDialog(project, preview) }.getOrElse {
            return notify(project, WorkbenchText.text("无法打开完整差异，未修改源码。请在编辑器中人工核对。",
                "Could not open the full diff. No source was changed. Review it in the editor."), NotificationType.WARNING)
        }
        if (dialog.showAndGet()) {
            // A dialog caller can be on the EDT without a write-safe transaction.
            ApplicationManager.getApplication().invokeLater({
                if (!project.isDisposed) apply(project, preview)
            }, ModalityState.nonModal())
        }
    }

    private class ReviewDialog(project: Project, private val preview: QuickFixPreview) : DialogWrapper(project) {
        private val diff = DiffManager.getInstance().createRequestPanel(project, disposable, null)

        init {
            title = WorkbenchText.text("QualLens 安全修复预览", "QualLens Safe Fix Preview")
            setOKButtonText(WorkbenchText.text("应用修复", "Apply Fix"))
            setCancelButtonText(WorkbenchText.text("取消", "Cancel"))
            val fileType = preview.candidate.file.fileType
            val factory = DiffContentFactory.getInstance()
            val before = factory.create(project, preview.before, fileType).also { it.document.setReadOnly(true) }
            val after = factory.create(project, preview.after, fileType).also { it.document.setReadOnly(true) }
            diff.setRequest(SimpleDiffRequest(title, before, after,
                WorkbenchText.text("修复前", "Before"), WorkbenchText.text("修复后", "After")))
            init()
        }

        override fun createActions(): Array<Action> {
            // DevEco's DialogWrapper uses the presence of this marker, not its Boolean value.
            okAction.putValue(DEFAULT_ACTION, null)
            cancelAction.putValue(DEFAULT_ACTION, true)
            return arrayOf(cancelAction, okAction)
        }

        override fun getPreferredFocusedComponent(): JComponent = getButton(cancelAction) ?: diff.component

        override fun createCenterPanel(): JComponent = JPanel(BorderLayout(0, JBUI.scale(8))).apply {
            val candidate = preview.candidate
            name = "quallens.quickfix-review"
            add(JLabel("<html><b>${escape(candidate.relative)}</b> · ${escape(candidate.ruleId)}<br/>" +
                "${escape(candidate.message)}</html>"), BorderLayout.NORTH)
            add(diff.component.apply { preferredSize = Dimension(JBUI.scale(760), JBUI.scale(460)) }, BorderLayout.CENTER)
            add(JLabel(WorkbenchText.text("仅修改当前文件。应用后重新检查，可从通知撤销或使用 IDE 撤销。",
                "Changes only this file. A check follows. Undo from the notification or the IDE.")), BorderLayout.SOUTH)
        }
    }

    private fun apply(project: Project, preview: QuickFixPreview) {
        val candidate = preview.candidate
        val outcome = QuickFixService.get(project).applyPreview(preview)
        val record = outcome.record ?: return notify(project, outcome.message, NotificationType.WARNING)
        val applied = notification("QualLens 修复已应用", "${candidate.ruleId} · ${outcome.message}", NotificationType.INFORMATION)
        applied.addAction(undoAction(project, record))
        applied.notify(project)
        verifyLater(project, record, outcome.task, false)
    }

    private fun verifyLater(project: Project, record: QuickFixRecord, task: io.quallens.service.QualityTask?, undo: Boolean) {
        CompletableFuture.supplyAsync {
            runCatching {
                if (undo) QuickFixService.get(project).verifyUndo(record, task)
                else QuickFixService.get(project).verify(record, task)
            }.getOrElse { QuickFixVerification(false, -1, "重新检查失败：${it.message ?: it.javaClass.simpleName}") }
        }.thenAccept { result ->
            ApplicationManager.getApplication().invokeLater {
                val type = if (result.passed) NotificationType.INFORMATION else NotificationType.WARNING
                val verification = notification(if (undo) "QualLens 撤销验证" else "QualLens 修复验证",
                    "${record.ruleId} · ${result.message}", type)
                if (!undo) verification.addAction(undoAction(project, record))
                verification.addAction(object : NotificationAction("重新检查") {
                    override fun actionPerformed(event: AnActionEvent, source: Notification) {
                        val next = QualLensProjectService.get(project).scanFiles(listOf(record.file), false, quickFixRecheck = true)
                        verifyLater(project, record, next, undo)
                    }
                })
                verification.notify(project)
            }
        }
    }

    private fun undoAction(project: Project, record: QuickFixRecord): NotificationAction =
        object : NotificationAction("撤销本次修复") {
            override fun actionPerformed(event: AnActionEvent, source: Notification) {
                ApplicationManager.getApplication().invokeLater {
                    val outcome = QuickFixService.get(project).undo(record)
                    val restored = outcome.record
                    if (restored == null) {
                        notify(project, outcome.message, NotificationType.WARNING)
                    } else {
                        notification("QualLens 修复已撤销", "${record.ruleId} · ${outcome.message}",
                            NotificationType.INFORMATION).notify(project)
                        verifyLater(project, restored, outcome.task, true)
                    }
                }
            }
        }

    private fun notification(title: String, content: String, type: NotificationType): Notification =
        NotificationGroupManager.getInstance().getNotificationGroup("QualLens")
            .createNotification(title, content, type)

    fun notify(project: Project, content: String, type: NotificationType) {
        notification("QualLens Quick Fix", content, type).notify(project)
    }

    private fun escape(value: String): String = value
        .replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
        .replace("\"", "&quot;")
}
