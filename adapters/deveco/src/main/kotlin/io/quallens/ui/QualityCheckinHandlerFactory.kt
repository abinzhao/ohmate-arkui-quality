package io.quallens.ui

import com.intellij.notification.NotificationGroupManager
import com.intellij.notification.NotificationType
import com.intellij.openapi.vcs.CheckinProjectPanel
import com.intellij.openapi.vcs.changes.CommitContext
import com.intellij.openapi.vcs.checkin.CheckinHandler
import com.intellij.openapi.vcs.checkin.CheckinHandlerFactory
import com.intellij.openapi.vcs.checkin.CommitCheck
import com.intellij.openapi.vcs.checkin.CommitInfo
import com.intellij.openapi.vcs.checkin.CommitProblem
import io.quallens.service.QualLensProjectService
import io.quallens.service.QualityPolicy
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.withContext

/** 非模态提交使用原生异步 CommitCheck；旧提交模式只消费当前缓存。 */
class QualityCheckinHandlerFactory : CheckinHandlerFactory() {
    override fun createHandler(panel: CheckinProjectPanel, commitContext: CommitContext): CheckinHandler =
        object : CheckinHandler(), CommitCheck {
            override fun getExecutionOrder() = CommitCheck.ExecutionOrder.LATE
            override fun isEnabled() = true
            override suspend fun runCheck(commitInfo: CommitInfo): CommitProblem? = withContext(Dispatchers.IO) {
                val service = QualLensProjectService.get(panel.project)
                val policy = try { runInterruptible { service.resolveCommitPolicy() } } catch (e: Exception) {
                    if (e is kotlinx.coroutines.CancellationException) throw e
                    return@withContext object : CommitProblem {
                        override val text = "QualLens 无法确定提交策略：${e.message ?: "配置检查失败"}"
                    }
                }
                val blocked = com.intellij.openapi.application.ReadAction.compute<Boolean, RuntimeException> { check(policy) }
                if (!blocked) null else object : CommitProblem {
                    override val text = "QualLens：存在高风险或文件尚未完成当前检查，请在工作台复核后重新提交"
                }
            }
            override fun beforeCheckin(): ReturnResult {
                val service = QualLensProjectService.get(panel.project)
                val policy = service.projectContext?.getAsJsonObject("configuration")?.get("commitPolicy")?.asString
                if (policy == null && panel.virtualFiles.any { it.extension in setOf("ets", "ts") }) {
                    service.inspectContext()
                    NotificationGroupManager.getInstance().getNotificationGroup("QualLens")
                        .createNotification("QualLens 提交策略检查中", "本次旧版提交先暂停；配置检查完成后可重新提交。",
                            NotificationType.WARNING).notify(panel.project)
                    return ReturnResult.CANCEL
                }
                return if (check(policy ?: "advisory")) ReturnResult.CANCEL else ReturnResult.COMMIT
            }
            private fun check(policy: String): Boolean {
                val service = QualLensProjectService.get(panel.project)
                val files = panel.virtualFiles.filter { it.extension in setOf("ets", "ts") && it.isValid }
                if (files.isEmpty()) return false
                val cached = files.map { service.current(it) }
                val complete = cached.all { it != null && it.run.get("status").asString == "completed" }
                val high = cached.filterNotNull().sumOf { result ->
                    result.run.getAsJsonArray("findings").count {
                        val finding = it.asJsonObject
                        finding.get("file").asString == result.snapshot.relative && finding.get("severity").asString == "high"
                    }
                }
                if (!complete) service.scanFiles(files, false)
                if (!complete || high > 0) NotificationGroupManager.getInstance().getNotificationGroup("QualLens")
                    .createNotification(if (policy == "block") "QualLens 已阻断本次提交" else "QualLens 提交质量提示",
                        "$high 条高风险；${if (complete) "当前范围已检查" else "部分文件尚未获得当前结果，请在工作台复核"}",
                        NotificationType.WARNING).notify(panel.project)
                return QualityPolicy.blocks(policy, complete, high)
            }
        }
}
