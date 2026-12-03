package io.quallens.bridge

import com.google.gson.JsonObject
import java.nio.file.Files
import java.nio.file.Path
import java.util.UUID
import java.util.concurrent.*

data class BridgeRequest(val id: String, val result: CompletableFuture<JsonObject>, val cursor: Protocol.EventCursor)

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
    private val finished = ConcurrentHashMap.newKeySet<String>()
    private val readers = Executors.newFixedThreadPool(4) { r -> Thread(r, "QualLens-stdio").apply { isDaemon = true } }
    private val writer = ThreadPoolExecutor(1, 1, 0, TimeUnit.MILLISECONDS, ArrayBlockingQueue(32),
        ThreadFactory { r -> Thread(r, "QualLens-bridge-writer").apply { isDaemon = true } }, ThreadPoolExecutor.AbortPolicy())
    private val killer = Executors.newSingleThreadScheduledExecutor { r ->
        Thread(r, "QualLens-bridge-kill").apply { isDaemon = true }
    }
    private val pendingKills = ConcurrentHashMap<Process, ScheduledFuture<*>>()
    @Volatile var configuredNode: String = ""
    /** 失败时附带有限 stderr，避免“Bridge 已退出”这类无信息错误。 */
    @Volatile var stderrTail: String = ""; private set

    fun connect(): CompletableFuture<Unit> {
        val result = CompletableFuture<Unit>()
        val expected = synchronized(lock) { check(!closed) { "Bridge 已关闭" }; generation }
        try {
            writer.execute {
                try { start(expected); result.complete(Unit) }
                catch (failure: Exception) {
                    com.intellij.openapi.diagnostic.Logger.getInstance("io.quallens.bridge")
                        .warn("Core 连接失败：${failure.message ?: failure.javaClass.simpleName}", failure)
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
            val node = nodeProvider?.invoke() ?: io.quallens.service.ToolDiscovery.node(configuredNode).path
            val entry = entryProvider?.invoke() ?: io.quallens.service.BundledCore.directory().resolve("bridge.mjs")
            check(Files.isRegularFile(entry)) { "随附 Core 缺失" }
            stderrTail = ""
            val builder = ProcessBuilder(node, entry.toString()).directory(java.io.File(root))
            if (nodeProvider == null) builder.environment()["DEVECO_HOME"] = com.intellij.openapi.application.PathManager.getHomePath()
            builder.environment()["DEVECO_CLI_DISABLE_TELEMETRY"] = "1"
            builder.environment()["DEVECO_CLI_DISABLE_UPDATE"] = "all"
            val created = Session(builder.start())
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
                } catch (e: Exception) { fail(created, "Bridge 协议异常：${e.message ?: e.javaClass.simpleName}") }
            }
            readers.submit { runCatching { created.process.errorStream.use { stream ->
                val bytes = ByteArray(4096)
                val tail = StringBuilder()
                while (true) {
                    val read = stream.read(bytes)
                    if (read < 0) break
                    if (read > 0) {
                        tail.append(String(bytes, 0, read, Charsets.UTF_8))
                        if (tail.length > 8192) tail.delete(0, tail.length - 8192)
                    }
                }
                if (tail.isNotBlank()) stderrTail = tail.toString()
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
        val id = UUID.randomUUID().toString()
        val identity = JsonObject().apply {
            // Discovery and standalone tools can overlap a conversation or another pending approval.
            // 每次 IDE 请求使用独立临时线程；会话历史由请求 payload 显式携带，
            // 避免所有对话和 Crash/审核共享一个无限增长的 artifacts 目录。
            addProperty("threadId", if (task == "runtime") "ide-tool-$id" else "ide-turn-$id")
            addProperty("turnId", id); addProperty("generation", generation)
            addProperty("inputHash", Protocol.hash(payload.toString()))
        }
        val request = BridgeRequest(id, CompletableFuture(), Protocol.EventCursor(id, identity))
        val message = JsonObject().apply {
            addProperty("schemaVersion", Protocol.VERSION); addProperty("requestId", request.id); add("identity", identity)
            addProperty("messageType", "request"); addProperty("taskType", task); add("payload", payload)
        }
        require(message.toString().toByteArray(Charsets.UTF_8).size + 1 <= Protocol.MAX_BYTES) { "输入超过协议上限" }
        val expectedGeneration = synchronized(lock) {
            check(!closed) { "Bridge 已关闭" }
            require(pending.size < 16) { "请求队列已满" }
            require(finished.size + cancelled.size + pending.size < 10000) { "会话请求记录已满，请重启连接" }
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
    /** 返回值表示写入管道；是否已入队由同一任务的 input-queued/input-rejected 事件反馈。 */
    fun steer(id: String, text: String): CompletableFuture<Unit> {
        val request = pending[id] ?: return CompletableFuture<Unit>().apply { completeExceptionally(IllegalStateException("TURN_TERMINAL")) }
        return control(request, request.cursor.steer(text))
    }
    /** Approval is an explicit host interaction, never a model-supplied tool argument. */
    fun approve(id: String, ticketId: String, approved: Boolean): CompletableFuture<Unit> {
        val request = pending[id] ?: return CompletableFuture<Unit>().apply { completeExceptionally(IllegalStateException("TURN_TERMINAL")) }
        return control(request, request.cursor.approve(ticketId, approved))
    }
    private fun control(request: BridgeRequest, message: JsonObject): CompletableFuture<Unit> {
        val result = CompletableFuture<Unit>()
        val id = request.id
        try {
            writer.execute {
                try {
                    val owned = synchronized(lock) {
                        check(!closed && pending[id] === request && request.cursor.status == "running") { "TURN_TERMINAL" }
                        session ?: error("Bridge 已关闭")
                    }
                    send(owned, message)
                    result.complete(Unit)
                } catch (failure: Exception) { result.completeExceptionally(failure) }
            }
        } catch (failure: RejectedExecutionException) { result.completeExceptionally(failure) }
        return result
    }
    private fun receive(owned: Session, message: JsonObject) = synchronized(lock) {
        if (session !== owned || closed) return@synchronized
        val id = message.get("requestId").asString
        when (message.get("messageType").asString) {
            "hello" -> { check(!owned.hello.isDone) { "重复握手" }; owned.hello.complete(message) }
            else -> {
                check(owned.hello.isDone) { "握手前收到结果" }
                if (id in cancelled) return@synchronized
                // 发送补充和最终结果可能交错；过晚的控制拒绝不能使其它请求失效。
                if (id in finished && message.get("messageType")?.asString == "error" &&
                    message.getAsJsonObject("error")?.get("code")?.asString == "TURN_TERMINAL") return@synchronized
                if (id == "protocol") { fail(owned, "Core 协议错误"); return@synchronized }
                check(pending.containsKey(id)) { "未知请求身份" }
                when (message.get("messageType").asString) {
                    "event" -> {
                        check(pending[id]!!.cursor.accept(message)) { "事件顺序或身份不匹配" }
                        message.getAsJsonObject("payload")?.let { payload ->
                            payload.get("progress")?.asDouble?.let { progress[id]?.invoke(it) }
                            payload.getAsJsonObject("agentEvent")?.let { events[id]?.invoke(it) }
                            // 流式增量与结构化事件分开：只累积文本，不占用160条事件历史。
                            payload.getAsJsonObject("stream")?.let { stream ->
                                events[id]?.invoke(JsonObject().apply {
                                    addProperty("phase", "stream")
                                    add("stream", stream.deepCopy())
                                })
                            }
                        }
                    }
                    "result" -> {
                        val request = pending[id]!!
                        check(request.cursor.matches(message) && request.cursor.status in setOf("completed", "incomplete", "failed", "cancelled"))
                        finished.add(id)
                        progress.remove(id); events.remove(id); pending.remove(id)?.result?.complete(
                            message.getAsJsonObject("result") ?: message.getAsJsonObject("payload"))
                    }
                    "error" -> {
                        if (message.has("identity")) check(pending[id]!!.cursor.matches(message)) { "错误结果身份不匹配" }
                        finished.add(id); progress.remove(id)
                        events.remove(id)
                        val error = message.getAsJsonObject("error")
                        pending.remove(id)?.result?.completeExceptionally(IllegalStateException(
                            error.get("code").asString + ": " + error.get("message").asString))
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
                    addProperty("schemaVersion", Protocol.VERSION); addProperty("requestId", id); addProperty("messageType", "cancel")
                }) }.onFailure { fail(owned, "取消请求发送失败") }
            } }.onFailure { fail(owned, "取消队列已满") }
        }
    }
    private fun terminate(owned: Session) {
        val process = owned.process
        pendingKills.remove(process)?.cancel(false)
        process.destroy()
        if (!process.isAlive) return
        pendingKills[process] = killer.schedule({
            pendingKills.remove(process)
            if (process.isAlive) process.destroyForcibly()
        }, 5, TimeUnit.SECONDS)
    }
    private fun fail(owned: Session, message: String) = synchronized(lock) {
        if (session !== owned || closed) return@synchronized
        val tail = stderrTail.takeLast(1200).trim()
        val detail = if (tail.isEmpty()) message else "$message：$tail"
        com.intellij.openapi.diagnostic.Logger.getInstance("io.quallens.bridge").warn(detail)
        state = "failed"; owned.hello.completeExceptionally(IllegalStateException(detail))
        pending.values.forEach { it.result.completeExceptionally(IllegalStateException(detail)) }
        pending.clear(); progress.clear(); events.clear(); session = null; pid = null; terminate(owned)
    }
    fun retry() = synchronized(lock) {
        check(!closed) { "Bridge 已关闭" }
        generation++
        pending.values.forEach { it.result.cancel(false) }; pending.clear(); progress.clear(); events.clear(); cancelled.clear(); finished.clear()
        val old = session; session = null; pid = null; state = "stopped"
        old?.let { it.hello.completeExceptionally(CancellationException()); terminate(it) }
    }
    override fun close() = synchronized(lock) {
        if (closed) return@synchronized
        closed = true; generation++; state = "stopping"
        pending.values.forEach { it.result.cancel(false) }; pending.clear(); progress.clear(); events.clear(); cancelled.clear(); finished.clear()
        val old = session; session = null; pid = null
        old?.let { it.hello.completeExceptionally(CancellationException()); terminate(it) }
        // 保留已排期的强杀任务，确保关闭后仍能回收不响应 destroy 的子进程。
        killer.shutdown(); writer.shutdownNow(); readers.shutdown(); state = "stopped"
    }
}
