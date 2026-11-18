package io.quallens.quickfix

import com.intellij.codeInsight.intention.IntentionAction
import com.intellij.codeInspection.LocalQuickFix
import com.intellij.codeInspection.ProblemDescriptor
import com.intellij.notification.Notification
import com.intellij.notification.NotificationAction
import com.intellij.notification.NotificationGroupManager
import com.intellij.notification.NotificationType
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.editor.Editor
import com.intellij.openapi.project.Project
import com.intellij.psi.PsiFile
import com.intellij.util.ui.JBUI
import io.quallens.service.QualLensProjectService
import io.quallens.service.QuickFixCandidate
import io.quallens.service.QuickFixPreview
import io.quallens.service.QuickFixRecord
import io.quallens.service.QuickFixService
import io.quallens.service.QuickFixVerification
import java.awt.BorderLayout
import java.awt.Dimension
import java.awt.Font
import java.util.concurrent.CompletableFuture
import javax.swing.JLabel
import javax.swing.JOptionPane
import javax.swing.JPanel
import javax.swing.JScrollPane
import javax.swing.JTextArea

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
        val options = arrayOf("应用修复", "取消")
        val choice = JOptionPane.showOptionDialog(null, previewPanel(preview), "QualLens Quick Fix 预览",
            JOptionPane.DEFAULT_OPTION, JOptionPane.PLAIN_MESSAGE, null, options, options[0])
        if (choice == 0) apply(project, candidate)
    }

    private fun previewPanel(preview: QuickFixPreview): JPanel {
        val panel = JPanel(BorderLayout(0, JBUI.scale(8)))
        panel.border = JBUI.Borders.empty(10)
        panel.add(JLabel("<html><b>${escape(preview.candidate.relative)}</b> · ${escape(preview.candidate.ruleId)}<br/>" +
            "${escape(preview.candidate.message)}</html>"), BorderLayout.NORTH)
        val area = JTextArea(previewText(preview)).apply {
            isEditable = false
            lineWrap = true
            wrapStyleWord = true
            font = Font(Font.MONOSPACED, Font.PLAIN, JBUI.scale(12))
            border = JBUI.Borders.empty(6)
        }
        panel.add(JScrollPane(area).apply { preferredSize = Dimension(JBUI.scale(640), JBUI.scale(420)) }, BorderLayout.CENTER)
        panel.add(JLabel("修复只在当前文件写入；执行后自动重跑检查，失败可撤销。"), BorderLayout.SOUTH)
        return panel
    }

    private fun previewText(preview: QuickFixPreview): String {
        val candidate = preview.candidate
        return buildString {
            appendLine("修复前：")
            appendLine(snippet(preview.before, candidate.rangeStart, candidate.rangeEnd))
            appendLine()
            appendLine("修复后：")
            appendLine(snippet(preview.after, candidate.rangeStart, candidate.rangeEnd))
        }
    }

    private fun snippet(text: String, start: Int, end: Int): String {
        val lines = text.lines()
        val line = text.substring(0, start.coerceIn(0, text.length)).count { it == '\n' }
        val from = (line - 3).coerceAtLeast(0)
        val to = (line + 4).coerceAtMost(lines.size)
        return lines.subList(from, to).joinToString("\n")
    }

    private fun apply(project: Project, candidate: QuickFixCandidate) {
        val outcome = QuickFixService.get(project).apply(candidate)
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
                        val next = QualLensProjectService.get(project).scanFiles(listOf(record.file), false)
                        verifyLater(project, record, next, false)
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
                    if (outcome.record == null) {
                        notify(project, outcome.message, NotificationType.WARNING)
                    } else {
                        notification("QualLens 修复已撤销", "${record.ruleId} · ${outcome.message}",
                            NotificationType.INFORMATION).notify(project)
                        verifyLater(project, record, outcome.task, true)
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
