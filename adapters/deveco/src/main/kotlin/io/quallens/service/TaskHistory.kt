package io.quallens.service

import java.util.concurrent.CopyOnWriteArrayList

/** 保留当前任务，淘汰最旧终态；扫描、构建、配置和导出共享同一容量。 */
class TaskHistory : CopyOnWriteArrayList<QualityTask>() {
    @Synchronized override fun add(element: QualityTask): Boolean {
        val added = super.add(element)
        trim()
        return added
    }
    @Synchronized fun trim() {
        while (size > 100) {
            val old = firstOrNull { it.status !in setOf("queued", "running") } ?: break
            remove(old)
        }
    }
}
