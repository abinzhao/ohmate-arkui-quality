package io.quallens

import io.quallens.service.deliverTaskResult
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertInstanceOf
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Test
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.CompletableFuture
import java.util.concurrent.Executor
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicBoolean

class BridgeTaskCompletionTest {
    @Test
    fun `short work completes while two bridge requests are still pending`() {
        val workers = ThreadPoolExecutor(2, 2, 0, TimeUnit.MILLISECONDS, ArrayBlockingQueue(4))
        val replies = List(2) { CompletableFuture<String>() }
        val outputs = List(2) { CompletableFuture<Pair<String, String>>() }
        try {
            val started = replies.mapIndexed { index, reply ->
                workers.submit {
                    val output = outputs[index]
                    reply.deliverTaskResult(workers, 10, TimeUnit.SECONDS, { true },
                        { output.completeExceptionally(it) },
                        { output.complete(it to Thread.currentThread().name) })
                }
            }
            started.forEach { it.get(2, TimeUnit.SECONDS) }
            assertEquals("short", workers.submit<String> { "short" }.get(2, TimeUnit.SECONDS))
            outputs.forEach { assertFalse(it.isDone) }
            replies.forEachIndexed { index, reply -> reply.complete("reply$index") }
            outputs.forEachIndexed { index, output ->
                val (result, thread) = output.get(2, TimeUnit.SECONDS)
                assertEquals("reply$index", result)
                assertFalse(thread == Thread.currentThread().name)
            }
        } finally { workers.shutdownNow() }
    }

    @Test
    fun `completed response queued before cancellation cannot publish a result`() {
        val queue = ArrayBlockingQueue<Runnable>(1)
        val active = AtomicBoolean(true)
        val output = CompletableFuture<String>()
        val reply = CompletableFuture<String>()
        reply.deliverTaskResult({ queue.add(it) }, 10, TimeUnit.SECONDS, active::get,
            { output.completeExceptionally(it) }, { output.complete(it) })
        reply.complete("stale")
        val pending = queue.poll(2, TimeUnit.SECONDS)
        active.set(false)
        pending.run()
        assertNull(output.getNow(null))
    }

    @Test
    fun `timeout and saturated executor report failure instead of leaving a running task`() {
        val timeout = CompletableFuture<Throwable>()
        CompletableFuture<String>().deliverTaskResult(Runnable::run, 15, TimeUnit.MILLISECONDS, { true },
            { timeout.complete(it) }, { error("timed out result committed") })
        assertInstanceOf(TimeoutException::class.java, timeout.get(2, TimeUnit.SECONDS))
        val rejection = CompletableFuture<Throwable>()
        CompletableFuture.completedFuture("ready").deliverTaskResult(
            Executor { throw RejectedExecutionException() }, 1, TimeUnit.SECONDS,
            { true }, { rejection.complete(it) }, { error("result committed off worker") })
        assertInstanceOf(RejectedExecutionException::class.java, rejection.get(2, TimeUnit.SECONDS).cause)
    }
}
