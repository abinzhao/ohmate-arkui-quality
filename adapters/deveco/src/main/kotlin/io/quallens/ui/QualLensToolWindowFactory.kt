package io.quallens.ui

import com.intellij.ide.ActivityTracker
import com.intellij.openapi.project.Project
import com.intellij.openapi.wm.ToolWindow
import com.intellij.openapi.wm.ToolWindowFactory
import com.intellij.ui.content.Content
import com.intellij.ui.content.ContentFactory
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.Toggleable
import com.intellij.openapi.project.DumbAwareAction

class WorkbenchTitleAction(val actionId: String, zh: String, en: String, icon: String,
                           private val visible: () -> Boolean = { true }, private val selected: () -> Boolean = { false },
                           private val run: (AnActionEvent) -> Unit) :
    DumbAwareAction(WorkbenchText.text(zh, en), WorkbenchText.text(zh, en), WorkbenchIcons.get(icon, 16, WorkbenchTokens.headerIcon)) {
    override fun actionPerformed(e: AnActionEvent) = run(e)
    override fun update(e: AnActionEvent) {
        e.presentation.isEnabledAndVisible = visible()
        Toggleable.setSelected(e.presentation, selected())
    }
    override fun getActionUpdateThread() = ActionUpdateThread.EDT
}

/** 页面名称与唯一返回入口放在宿主工具窗标题栏；内容区不再绘制第二套头部。 */
class QualLensToolWindowFactory : ToolWindowFactory {
    override fun createToolWindowContent(project: Project, toolWindow: ToolWindow) {
        val controller = WorkbenchController(project)
        val content = ContentFactory.getInstance().createContent(controller.panel, "", false).apply {
            isCloseable = false
            // A single content with a title is drawn as plain header text instead of a tab.
            putUserData(Content.SIMPLIFIED_TAB_RENDERING_KEY, true)
        }
        content.setDisposer(controller)
        toolWindow.contentManager.addContent(content)
        // DevEco's new UI hides title actions when inactive; keep this workbench's entry points discoverable.
        toolWindow.component.putClientProperty(
            com.intellij.openapi.wm.impl.content.ToolWindowContentUi.DONT_HIDE_TOOLBAR_IN_HEADER, true)
        controller.panel.navigationListener = { title ->
            // 首页标题与工具窗名称相同；重复展示会被宿主渲染成两次“QualLens”。
            val display = if (title == "QualLens") "" else title
            if (content.displayName != display) { content.displayName = display; content.description = display.ifEmpty { null } }
            // Title actions read the navigation state in update(); refresh them with the page.
            ActivityTracker.getInstance().inc()
        }
        val panel = controller.panel
        fun action(id: String, zh: String, en: String, icon: String, selected: () -> Boolean = { false }, run: () -> Unit) =
            WorkbenchTitleAction(id, zh, en, icon, selected = selected) { run() }
        toolWindow.setTitleActions(listOf(
            WorkbenchTitleAction("quallens.back", "返回 · Esc", "Back · Esc", "arrow-left", panel::canGoBack) { panel.back() },
            action("quallens.open-history", "历史报告", "History", "panel", panel::historyVisible, controller::showHistory),
            action("quallens.new-task", "新任务", "New task", "pen", run = controller::newTask),
            action("quallens.open-documents", "组件用法", "Component usage", "book",
                { panel.page in setOf("docs", "docs-detail", "documents") }, controller::showDocuments),
            action("quallens.open-knowledge", "知识库", "Knowledge", "layers",
                { panel.page == "knowledge" }, { controller.settingsTool("knowledge") }),
            action("quallens.open-settings", "设置", "Settings", "settings",
                { panel.page == "settings" }, controller::showSettings),
            action("quallens.more", "更多", "More", "more", run = { controller.moreMenu(toolWindow.component) })
        ))
        controller.initialize()
    }
}
