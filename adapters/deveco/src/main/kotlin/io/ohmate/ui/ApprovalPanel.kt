package io.ohmate.ui

import io.ohmate.service.QualityTask
import com.intellij.util.ui.JBUI
import java.awt.BorderLayout
import javax.swing.JPanel

/** 每张卡绑定其所属任务和审批ID，切换历史不能把批准应用到另一个任务。 */
class ApprovalPanel(private val decide: (QualityTask, String, Boolean) -> Unit) : WorkbenchSurface(12) {
    private val description = WorkbenchStyles.note("")
    private val approve = WorkbenchStyles.primary(WorkbenchStyles.button(
        WorkbenchText.text("允许本次操作", "Allow this action"), "ohmate.approval-allow") { respond(true) })
    private val reject = WorkbenchStyles.button(WorkbenchText.text("拒绝", "Deny"), "ohmate.approval-deny") { respond(false) }
    private var owner: QualityTask? = null
    private var approvalId: String? = null
    init {
        name = "ohmate.approval"; layout = BorderLayout(0, JBUI.scale(8)); isVisible = false
        add(WorkbenchStyles.label(WorkbenchText.text("操作需要确认", "Approval required"), 0, true), BorderLayout.NORTH)
        add(description, BorderLayout.CENTER)
        add(JPanel(WrapLayout()).apply { isOpaque = false; add(approve); add(reject) }, BorderLayout.SOUTH)
    }
    private fun respond(allow: Boolean) {
        val task = owner ?: return
        val id = approvalId ?: return
        if (task.status == "running" && !task.archived) decide(task, id, allow)
    }
    fun update(task: QualityTask?) {
        owner = task
        val ticket = task?.interaction?.approval
        approvalId = ticket?.get("id")?.asString
        isVisible = ticket != null && !task.archived && task.status == "running"
        if (!isVisible || ticket == null) return
        val action = ticket.getAsJsonObject("action")
        val presentation = ticket.getAsJsonObject("presentation")
        val parameters = presentation?.get("parameters")?.let { com.google.gson.GsonBuilder().setPrettyPrinting().create().toJson(it) }.orEmpty()
        description.text = buildString {
            append(action.get("toolId")?.asString ?: "")
            append("\n"); append(presentation?.get("description")?.asString ?: WorkbenchText.text("执行已登记工具。", "Run a registered tool."))
            append("\n"); append(parameters.take(64000))
            if (parameters.length > 64000) append("\n操作参数超过可审阅范围，请拒绝并缩小范围。")
            append("\n"); append(action.get("projectRoot")?.asString ?: "")
            action.getAsJsonArray("targets")?.forEach { append("\n"); append(it.asString) }
            append("\n"); append(WorkbenchText.text("权限：", "Capabilities: "))
            append(action.get("capabilities")?.toString() ?: "[]")
            append("\n"); append(WorkbenchText.text("动作身份：", "Action identity: "))
            append(ticket.get("actionHash")?.asString ?: "")
            append("\n"); append(WorkbenchText.text("批准仅适用于本次范围；输入或工具变化会再次核验。", "Approval is bound to this scope; inputs and tools are rechecked."))
        }
        val available = ticket.get("expiresAt")?.asLong?.let { it > System.currentTimeMillis() } == true && !task.interaction.deciding
        approve.isEnabled = available && parameters.length <= 64000; reject.isEnabled = available
        approve.text = if (task.interaction.deciding) WorkbenchText.text("等待确认…", "Awaiting receipt…") else WorkbenchText.text("允许本次操作", "Allow this action")
        getAccessibleContext().accessibleName = description.text
        revalidate()
    }
}
