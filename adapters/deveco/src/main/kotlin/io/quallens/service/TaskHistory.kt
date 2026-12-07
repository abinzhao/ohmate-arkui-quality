package io.quallens.service

import java.util.concurrent.CopyOnWriteArrayList
import java.time.Instant

/** 保留当前任务，淘汰最旧终态；扫描、构建、配置和导出共享同一容量。 */
class TaskHistory : CopyOnWriteArrayList<QualityTask>() {
    companion object {
        fun recentReports(newestFirst: List<QualityTask>): List<QualityTask> = newestFirst.asSequence()
            // 失败与取消也是用户需要回到的结果；隐藏它们会让首页只看见“成功”，
            // 结果页本身已提供重新执行与补证入口。
            .filter { !it.automatic && it.status !in setOf("queued", "running") &&
                (it.result != null || it.runtimeResult != null || it.status in setOf("failed", "cancelled")) }
            .sortedBy { it.archived }
            .distinctBy { it.reportId ?: it }
            .sortedWith(compareByDescending<QualityTask> {
                runCatching { Instant.parse(it.result?.get("finishedAt")?.asString.orEmpty()) }.getOrNull() ?: it.finishedAt
            })
            .take(3).toList()
    }
    @Synchronized override fun add(element: QualityTask): Boolean {
        val added = super.add(element)
        trim()
        return added
    }
    @Synchronized fun replaceArchives(archives: List<QualityTask>) {
        val liveIds = filter { !it.archived }.mapNotNull { it.reportId }.toSet()
        removeIf { it.archived }
        super.addAll(0, archives.filter { it.reportId !in liveIds })
        trim()
    }
    @Synchronized fun trim() {
        while (size > 100) {
            val old = firstOrNull { it.status !in setOf("queued", "running") } ?: break
            remove(old)
        }
    }
}
