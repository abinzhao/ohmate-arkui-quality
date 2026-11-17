package io.quallens.actions

import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.notification.NotificationGroupManager
import com.intellij.notification.NotificationType
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ModalityState
import com.intellij.openapi.project.DumbAwareAction
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.openapi.wm.ToolWindowManager
import io.quallens.ui.WorkbenchText

/**
 * 编辑器与项目视图入口：不要求用户先打开工具窗再点“检查代码”。
 * 快捷键只绑定检查当前文件；工程扫描与打开工作台留在菜单里，避免占用宿主键位。
 */
abstract class QualLensWorkbenchAction(zh: String, en: String) :
    DumbAwareAction(WorkbenchText.text(zh, en), WorkbenchText.text(zh, en), null) {
    override fun getActionUpdateThread() = ActionUpdateThread.EDT

    protected fun activate(project: Project, then: (QualLensWorkbenchService) -> Unit) {
        val toolWindow = ToolWindowManager.getInstance(project).getToolWindow(QUAL_LENS_TOOL_WINDOW)
        if (toolWindow == null) {
            notify(project, WorkbenchText.text("未找到 QualLens 工具窗，请确认插件已启用",
                "QualLens tool window not found. Check that the plugin is enabled"))
            return
        }
        val afterShow = Runnable { then(QualLensWorkbenchService.getInstance(project)) }
        if (toolWindow.isVisible && toolWindow.isActive) afterShow.run()
        else {
            // show() 是宿主公开入口；内容创建完成后在下一轮 EDT 执行动作。
            toolWindow.show()
            ApplicationManager.getApplication().invokeLater(afterShow, ModalityState.any())
        }
    }

    protected fun notify(project: Project, message: String) {
        NotificationGroupManager.getInstance().getNotificationGroup("QualLens")
            .createNotification(WorkbenchText.text("QualLens", "QualLens"), message, NotificationType.WARNING)
            .notify(project)
    }

    /** 内容创建是异步的：先等几轮 EDT 事件，仍取不到才提示，不静默失败。 */
    protected fun whenReady(project: Project, attempts: Int = 20,
                            action: (io.quallens.ui.WorkbenchController) -> Unit) {
        val service = QualLensWorkbenchService.getInstance(project)
        val current = service.controller
        if (current != null && !current.isDisposed) { action(current); return }
        if (attempts <= 0) {
            notify(project, WorkbenchText.text("工作台尚未就绪，请重新执行或手动打开 QualLens 工具窗",
                "The workbench is not ready yet. Retry or open the QualLens tool window manually"))
            return
        }
        ApplicationManager.getApplication().invokeLater(
            Runnable { whenReady(project, attempts - 1, action) }, ModalityState.any())
    }

    companion object { const val QUAL_LENS_TOOL_WINDOW = "QualLens" }
}

/** 检查当前编辑器文件（.ets/.ts）。 */
class QualLensCheckFileAction : QualLensWorkbenchAction("QualLens: 检查当前文件", "QualLens: Check current file") {
    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val file = e.getData(CommonDataKeys.VIRTUAL_FILE)
            ?: FileEditorManager.getInstance(project).selectedFiles.firstOrNull()
        if (file == null || !supports(file)) {
            notify(project, WorkbenchText.text("请先在编辑器打开工程内 .ets / .ts 文件",
                "Open an .ets or .ts file from this project first"))
            return
        }
        activate(project) {
            whenReady(project) { it.startCheck("file", file) }
        }
    }

    override fun update(e: AnActionEvent) {
        val project = e.project
        val file = e.getData(CommonDataKeys.VIRTUAL_FILE)
        e.presentation.isEnabledAndVisible = project != null && file != null &&
            supports(file) && project.basePath != null
    }

    private companion object {
        val SUPPORTED_EXTENSIONS = setOf("ets", "ts")
        fun supports(file: VirtualFile): Boolean =
            file.extension?.lowercase()?.let { it in SUPPORTED_EXTENSIONS } == true
    }
}

/** 扫描当前产品（工程）源码。 */
class QualLensCheckProjectAction : QualLensWorkbenchAction("QualLens: 检查当前工程", "QualLens: Check project") {
    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        activate(project) { whenReady(project) { it.startCheck("project") } }
    }

    override fun update(e: AnActionEvent) {
        e.presentation.isEnabledAndVisible = e.project?.basePath != null
    }
}

/** 打开工作台首页，不触发任务。 */
class QualLensOpenAction : QualLensWorkbenchAction("QualLens: 打开工作台", "QualLens: Open workbench") {
    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        activate(project) { }
    }

    override fun update(e: AnActionEvent) {
        e.presentation.isEnabledAndVisible = e.project != null
    }
}
