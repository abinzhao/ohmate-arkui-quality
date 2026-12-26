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
import com.intellij.openapi.project.DumbAware
import com.intellij.util.ui.JBUI

class WorkbenchTitleAction(val actionId: String, zh: String, en: String, icon: String,
                           private val visible: () -> Boolean = { true }, private val selected: () -> Boolean = { false },
                           private val run: (AnActionEvent) -> Unit) :
    DumbAwareAction(WorkbenchText.text(zh, en), WorkbenchText.text(zh, en), WorkbenchIcons.get(icon, 16, WorkbenchTokens.headerIcon)) {
    override fun actionPerformed(e: AnActionEvent) = run(e)
    internal fun presentationState() = visible() to selected()

    override fun update(e: AnActionEvent) {
        val (shown, checked) = presentationState()
        e.presentation.isEnabledAndVisible = shown
        Toggleable.setSelected(e.presentation, checked)
    }
    override fun getActionUpdateThread() = ActionUpdateThread.EDT
}

/** 页面名称与唯一返回入口放在宿主工具窗标题栏；内容区不再绘制第二套头部。 */
// 工作台使用本地报告和独立 Core；展示无需等待宿主索引。
class QualLensToolWindowFactory : ToolWindowFactory, DumbAware {
    override fun createToolWindowContent(project: Project, toolWindow: ToolWindow) {
        val controller = WorkbenchController(project)
        io.quallens.actions.QualLensWorkbenchService.getInstance(project).controller = controller
        val content = ContentFactory.getInstance().createContent(controller.panel, "", false).apply {
            isCloseable = false
            // A single content with a title is drawn as plain header text instead of a tab.
            putUserData(Content.SIMPLIFIED_TAB_RENDERING_KEY, true)
        }
        content.setDisposer(controller)
        toolWindow.contentManager.addContent(content)
        // 宿主分隔条默认可把内容压到只够显示滚动条；至少保留可读列宽，避免逐字符换行。
        toolWindow.component.minimumSize = JBUI.size(WorkbenchTokens.minimumWidth, 0)
        // DevEco's new UI hides title actions when inactive; keep this workbench's entry points discoverable.
        toolWindow.component.putClientProperty(
            com.intellij.openapi.wm.impl.content.ToolWindowContentUi.DONT_HIDE_TOOLBAR_IN_HEADER, true)
        val panel = controller.panel
        fun action(id: String, zh: String, en: String, icon: String, visible: () -> Boolean = { true },
                   selected: () -> Boolean = { false }, run: () -> Unit) =
            WorkbenchTitleAction(id, zh, en, icon, visible = visible, selected = selected) { run() }
        // 窄窗把低频入口收进宿主选项菜单，避免标题栏动作撑大工具窗最小宽度。
        val narrow = { panel.width > 0 && panel.width < JBUI.scale(420) }
        val titleActions = listOf(
            WorkbenchTitleAction("quallens.back", "返回 · Esc", "Back · Esc", "arrow-left", panel::canGoBack) { panel.back() },
            action("quallens.open-history", "历史报告", "History", "panel",
                { !narrow() || panel.historyVisible() }, panel::historyVisible, controller::showHistory),
            action("quallens.new-task", "新任务", "New task", "pen", run = controller::newTask),
            action("quallens.open-documents", "组件/方法文档", "Component/method docs", "book",
                { !narrow() || panel.page == "docs" }, { panel.page == "docs" }, controller::showDocuments),
            action("quallens.open-knowledge", "知识库", "Knowledge", "layers",
                { !narrow() }, run = { controller.settingsTool("knowledge") }),
            action("quallens.open-settings", "设置", "Settings", "settings",
                { true }, { panel.page == "settings" }, controller::showSettings)
        )
        toolWindow.setTitleActions(titleActions)
        var publishedActions = titleActions.map(WorkbenchTitleAction::presentationState)
        panel.navigationListener = { title ->
            // 首页标题与工具窗名称相同；重复展示会被宿主渲染成两次“QualLens”。
            val display = if (title == "QualLens") "" else title
            if (content.displayName != display) { content.displayName = display; content.description = display.ifEmpty { null } }
            val state = titleActions.map(WorkbenchTitleAction::presentationState)
            if (state != publishedActions) {
                // 非活动宿主仍需显式刷新；仅改标题文字时，保留已注册的动作组。
                toolWindow.setTitleActions(titleActions)
                publishedActions = state
                ActivityTracker.getInstance().inc()
            }
        }
        toolWindow.setAdditionalGearActions(controller.supportActions())
        controller.initialize()
    }
}
