package io.ohmate.bridge

import com.google.gson.JsonObject
import java.nio.file.Files
import java.nio.file.Path
import java.util.UUID
import java.util.concurrent.*

data class BridgeRequest(val id: String, val result: CompletableFuture<JsonObject>)

/** 进程与协议均由项目服务拥有；所有等待只发生在后台工作线程。 */
class CoreBridgeClient(
    private val root: String,
    private val nodeProvider: (() -> String)? = null,
    private val entryProvider: (() -> Path)? = null
) : AutoCloseable {
    @Volatile var state = "stopped"; private set
    @Volatile var pid: Long? = null; private set
    private data class Session(val process: Process, val hello: CompletableFuture<JsonObject> = CompletableFuture())
    @Volatile private var session: Session? = null
    @Volatile private var closed = false
    private val lock = Any()
    @Volatile private var generation = 0L
    private val pending = ConcurrentHashMap<String, BridgeRequest>()
    private val progress = ConcurrentHashMap<String, (Double) -> Unit>()
    private val events = ConcurrentHashMap<String, (JsonObject) -> Unit>()
    private val cancelled = ConcurrentHashMap.newKeySet<String>()
    private val readers = Executors.newFixedThreadPool(4) { r -> Thread(r, "OHMate-stdio").apply { isDaemon = true } }
    private val writer = ThreadPoolExecutor(1, 1, 0, TimeUnit.MILLISECONDS, ArrayBlockingQueue(32),
        ThreadFactory { r -> Thread(r, "OHMate-bridge-writer").apply { isDaemon = true } }, ThreadPoolExecutor.AbortPolicy())
    @Volatile var configuredNode: String = ""

    fun connect(): CompletableFuture<Unit> {
        val result = CompletableFuture<Unit>()
        val expected = synchronized(lock) { check(!closed) { "Bridge 已关闭" }; generation }
        try {
            writer.execute {
                try { start(expected); result.complete(Unit) }
                catch (failure: Exception) {
                    synchronized(lock) { if (!closed && generation == expected) state = "failed" }
                    result.completeExceptionally(failure)
                }
            }
        } catch (failure: RejectedExecutionException) { result.completeExceptionally(failure) }
        return result
    }
    private fun start(expectedGeneration: Long): Session {
        synchronized(lock) {
            check(!closed) { "Bridge 已关闭" }
            check(generation == expectedGeneration) { "Bridge 请求世代已变化" }
            check(state != "failed") { "Core 已失败，请显式重试" }
        }
        val existing = session
        val owned = existing ?: run {
            state = "starting"
            val node = nodeProvider?.invoke() ?: io.ohmate.service.ToolDiscovery.node(configuredNode).path
            val entry = entryProvider?.invoke() ?: io.ohmate.service.BundledCore.directory().resolve("bridge.mjs")
            check(Files.isRegularFile(entry)) { "随附 Core 缺失" }
            val created = Session(ProcessBuilder(node, entry.toString()).directory(java.io.File(root)).start())
            synchronized(lock) {
                if (closed || state != "starting" || generation != expectedGeneration) {
                    terminate(created); throw CancellationException("Bridge 启动已取消")
                }
                session = created; pid = created.process.pid()
            }
            readers.submit {
                try {
                    // 按字节限制 UTF-8 管道；不会因多字节文本越过消息上限。
                    created.process.inputStream.use { stream ->
                        val buffer = java.io.ByteArrayOutputStream()
                        while (true) {
                            val c = stream.read()
                            if (c == -1) break
                            if (c == 10) {
                                if (buffer.size() > 0) receive(created, Protocol.parse(buffer.toString(Charsets.UTF_8)))
                                buffer.reset()
                            } else { check(buffer.size() < Protocol.MAX_BYTES) { "消息超限" }; buffer.write(c) }
                        }
                    }
                    fail(created, "Bridge 已退出")
                } catch (e: Exception) { fail(created, "Bridge 协议异常：${e.javaClass.simpleName}") }
            }
            readers.submit { runCatching { created.process.errorStream.use { stream ->
                val bytes = ByteArray(4096); while (stream.read(bytes) >= 0) Unit
            } } }
            created
        }
        try {
            owned.hello.get(10, TimeUnit.SECONDS)
            synchronized(lock) {
                check(session === owned && !closed && state != "failed" && generation == expectedGeneration) { "Bridge 会话已失效" }
                state = "ready"
            }
            return owned
        } catch (e: Exception) { fail(owned, "Core 握手失败"); throw e }
    }
    fun request(task: String, payload: JsonObject, onEvent: (JsonObject) -> Unit = {}, onProgress: (Double) -> Unit = {}): BridgeRequest {
        val request = BridgeRequest(UUID.randomUUID().toString(), CompletableFuture())
        val message = JsonObject().apply {
            addProperty("schemaVersion", "1.0"); addProperty("requestId", request.id)
            addProperty("messageType", "request"); addProperty("taskType", task); add("payload", payload)
        }
        require(message.toString().toByteArray(Charsets.UTF_8).size + 1 <= Protocol.MAX_BYTES) { "输入超过协议上限" }
        val expectedGeneration = synchronized(lock) {
            check(!closed) { "Bridge 已关闭" }
            require(pending.size < 16) { "请求队列已满" }
            pending[request.id] = request; progress[request.id] = onProgress
            events[request.id] = onEvent
            generation
        }
        try {
            writer.execute {
                if (!pending.containsKey(request.id) || closed || generation != expectedGeneration) return@execute
                try {
                    val owned = start(expectedGeneration)
                    if (pending.containsKey(request.id) && !closed && session === owned && generation == expectedGeneration) send(owned, message)
                } catch (e: Exception) {
                    if (!closed && generation == expectedGeneration) {
                        session?.let { fail(it, "Core 连接失败：${e.javaClass.simpleName}") }
                        synchronized(lock) {
                            if (closed || generation != expectedGeneration) return@synchronized
                            state = "failed"
                            pending.values.forEach { it.result.completeExceptionally(e) }
                            pending.clear(); progress.clear(); events.clear()
                        }
                    }
                }
            }
        } catch (e: RejectedExecutionException) {
            pending.remove(request.id); progress.remove(request.id); events.remove(request.id); request.result.completeExceptionally(e)
        }
        return request
    }
    private fun send(owned: Session, message: JsonObject) {
        val bytes = (message.toString() + "\n").toByteArray(Charsets.UTF_8)
        require(bytes.size <= Protocol.MAX_BYTES) { "输入超过协议上限" }
        owned.process.outputStream.apply { write(bytes); flush() }
    }
    private fun receive(owned: Session, message: JsonObject) = synchronized(lock) {
        if (session !== owned || closed) return@synchronized
        val id = message.get("requestId").asString
        when (message.get("messageType").asString) {
            "hello" -> { check(!owned.hello.isDone) { "重复握手" }; owned.hello.complete(message) }
            else -> {
                check(owned.hello.isDone) { "握手前收到结果" }
                if (id in cancelled) return@synchronized
                if (id == "protocol") { fail(owned, "Core 协议错误"); return@synchronized }
                check(pending.containsKey(id)) { "未知请求身份" }
                when (message.get("messageType").asString) {
                    "progress" -> {
                        progress[id]?.invoke(message.get("progress").asDouble)
                        message.getAsJsonObject("payload")?.getAsJsonObject("agentEvent")?.let { events[id]?.invoke(it) }
                    }
                    "result" -> { progress.remove(id); events.remove(id); pending.remove(id)?.result?.complete(message.getAsJsonObject("result")) }
                    "error" -> {
                        progress.remove(id)
                        events.remove(id)
                        pending.remove(id)?.result?.completeExceptionally(IllegalStateException(message.getAsJsonObject("error").get("message").asString))
                    }
                    "cancelled" -> { progress.remove(id); events.remove(id); pending.remove(id)?.result?.cancel(false) }
                    else -> error("非法响应类型")
                }
            }
        }
    }
    fun cancel(id: String) = synchronized(lock) {
        if (!pending.containsKey(id)) return@synchronized
        if (cancelled.size >= 10000) { session?.let { fail(it, "取消记录已满，请重试") }; return@synchronized }
        cancelled.add(id)
        pending.remove(id)?.result?.cancel(false); progress.remove(id); events.remove(id)
        session?.takeIf { state == "ready" }?.let { owned ->
            runCatching { writer.execute {
                if (session === owned && !closed) runCatching { send(owned, JsonObject().apply {
                    addProperty("schemaVersion", "1.0"); addProperty("requestId", id); addProperty("messageType", "cancel")
                }) }.onFailure { fail(owned, "取消请求发送失败") }
            } }.onFailure { fail(owned, "取消队列已满") }
        }
    }
    private fun terminate(owned: Session) {
        owned.process.destroy()
        CompletableFuture.delayedExecutor(1, TimeUnit.SECONDS).execute {
            if (owned.process.isAlive) owned.process.destroyForcibly()
        }
    }
    private fun fail(owned: Session, message: String) = synchronized(lock) {
        if (session !== owned || closed) return@synchronized
        state = "failed"; owned.hello.completeExceptionally(IllegalStateException(message))
        pending.values.forEach { it.result.completeExceptionally(IllegalStateException(message)) }
        pending.clear(); progress.clear(); events.clear(); session = null; pid = null; terminate(owned)
    }
    fun retry() = synchronized(lock) {
        check(!closed) { "Bridge 已关闭" }
        generation++
        pending.values.forEach { it.result.cancel(false) }; pending.clear(); progress.clear(); events.clear(); cancelled.clear()
        val old = session; session = null; pid = null; state = "stopped"
        old?.let { it.hello.completeExceptionally(CancellationException()); terminate(it) }
    }
    override fun close() = synchronized(lock) {
        if (closed) return@synchronized
        closed = true; generation++; state = "stopping"
        pending.values.forEach { it.result.cancel(false) }; pending.clear(); progress.clear(); events.clear(); cancelled.clear()
        val old = session; session = null; pid = null
        old?.let { it.hello.completeExceptionally(CancellationException()); terminate(it) }
        writer.shutdownNow(); readers.shutdown(); state = "stopped"
    }
}
