package io.quallens.service

import java.util.concurrent.CopyOnWriteArrayList
import java.time.Instant

/** 保留当前任务，淘汰最旧终态；扫描、构建、配置和导出共享同一容量。 */
class TaskHistory : CopyOnWriteArrayList<QualityTask>() {
    companion object {
        fun recentReports(newestFirst: List<QualityTask>): List<QualityTask> = newestFirst.asSequence()
            .filter { !it.automatic && it.status !in setOf("queued", "running") && (it.result != null || it.runtimeResult != null) }
            .sortedBy { it.archived }
            .distinctBy { it.result?.get("runId")?.asString ?: it.requestId ?: it }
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
        val liveIds = filter { !it.archived }.mapNotNull { it.result?.get("runId")?.asString }.toSet()
        removeIf { it.archived }
        super.addAll(0, archives.filter { it.result?.get("runId")?.asString !in liveIds })
        trim()
    }
    @Synchronized fun trim() {
        while (size > 100) {
            val old = firstOrNull { it.status !in setOf("queued", "running") } ?: break
            remove(old)
        }
    }
}
