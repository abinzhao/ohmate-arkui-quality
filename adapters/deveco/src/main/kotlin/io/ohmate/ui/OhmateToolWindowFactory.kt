package io.ohmate.ui

import com.intellij.openapi.project.Project
import com.intellij.openapi.wm.ToolWindow
import com.intellij.openapi.wm.ToolWindowFactory
import com.intellij.ui.content.ContentFactory
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.project.DumbAwareAction

class WorkbenchTitleAction(val actionId: String, zh: String, en: String, icon: String,
                           private val run: (AnActionEvent) -> Unit) :
    DumbAwareAction(WorkbenchText.text(zh, en), WorkbenchText.text(zh, en), WorkbenchIcons.get(icon)) {
    override fun actionPerformed(e: AnActionEvent) = run(e)
    override fun getActionUpdateThread() = ActionUpdateThread.EDT
}

class OhmateToolWindowFactory : ToolWindowFactory {
    override fun createToolWindowContent(project: Project, toolWindow: ToolWindow) {
        val controller = WorkbenchController(project)
        val content = ContentFactory.getInstance().createContent(controller.panel, "", false)
        content.setDisposer(controller)
        toolWindow.contentManager.addContent(content)
        // DevEco's new UI hides title actions when inactive; keep this workbench's entry points discoverable.
        toolWindow.component.putClientProperty(
            com.intellij.openapi.wm.impl.content.ToolWindowContentUi.DONT_HIDE_TOOLBAR_IN_HEADER, true)
        fun action(id: String, zh: String, en: String, icon: String, run: () -> Unit) =
            WorkbenchTitleAction(id, zh, en, icon) { run() }
        toolWindow.setTitleActions(listOf(
            action("ohmate.open-history", "任务历史", "Task history", "menu", controller::showHistory),
            action("ohmate.new-task", "新会话", "New session", "add", controller::newTask),
            action("ohmate.open-documents", "组件文档", "Component docs", "document", controller::showDocuments),
            action("ohmate.open-settings", "设置", "Settings", "settings", controller::showSettings)
        ))
        controller.initialize()
    }
}
