package io.quallens.service

import java.util.concurrent.CompletableFuture
import java.util.concurrent.Executor
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.TimeUnit

/** 等待期间不占工作线程；结果解析和归档回到有界队列，避免阻塞 Bridge 读帧。 */
internal fun <T> CompletableFuture<T>.deliverTaskResult(
    workers: Executor,
    timeout: Long,
    unit: TimeUnit,
    active: () -> Boolean,
    failed: (Throwable) -> Unit,
    complete: (T) -> Unit
) {
    orTimeout(timeout, unit).whenComplete { result, error ->
        if (active()) {
            try {
                workers.execute {
                    if (active()) {
                        if (error != null) failed(error)
                        else try { complete(result) } catch (e: Exception) { failed(e) }
                    }
                }
            } catch (e: RejectedExecutionException) {
                if (active()) failed(error ?: IllegalStateException("后台队列已满，无法处理任务结果", e))
            }
        }
    }
}
