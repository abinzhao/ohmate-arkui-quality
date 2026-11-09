package io.quallens.ui

import io.quallens.service.QualityTask
import com.intellij.util.ui.JBUI
import java.awt.BorderLayout
import javax.swing.JPanel

/** 每张卡绑定其所属任务和审批ID，切换历史不能把批准应用到另一个任务。 */
class ApprovalPanel(private val decide: (QualityTask, String, Boolean) -> Unit) : WorkbenchSurface(12) {
    private val description = WorkbenchStyles.note("")
    private val approve = WorkbenchStyles.primary(WorkbenchStyles.button(
        WorkbenchText.text("允许本次操作", "Allow this action"), "quallens.approval-allow") { respond(true) })
    private val reject = WorkbenchStyles.button(WorkbenchText.text("拒绝", "Deny"), "quallens.approval-deny") { respond(false) }
    private var owner: QualityTask? = null
    private var approvalId: String? = null
    init {
        name = "quallens.approval"; layout = BorderLayout(0, JBUI.scale(8)); isVisible = false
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
        val expiresAt = ticket.get("expiresAt")?.asLong
        val notExpired = expiresAt?.let { it > System.currentTimeMillis() } == true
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
            // 过期或缺少有效期时说明为什么不能点击，并指向重新发起，而不是只把按钮置灰。
            if (!notExpired) append("\n").append(if (expiresAt == null)
                WorkbenchText.text("这次请求缺少有效期，不能批准；请重新发起该操作。",
                    "This request has no expiry and cannot be approved; start the action again.")
            else WorkbenchText.text("这次操作请求已过期，不会被执行；请重新发起该操作。",
                "This approval request has expired and will not run; start the action again."))
            else if (task.interaction.deciding) append("\n").append(WorkbenchText.text("已提交决定，正在等待宿主确认。",
                "Decision submitted; waiting for the host to confirm."))
        }
        val available = notExpired && !task.interaction.deciding
        approve.isEnabled = available && parameters.length <= 64000; reject.isEnabled = available
        approve.text = if (task.interaction.deciding) WorkbenchText.text("等待确认…", "Awaiting receipt…") else WorkbenchText.text("允许本次操作", "Allow this action")
        getAccessibleContext().accessibleName = description.text
        revalidate()
    }
}
