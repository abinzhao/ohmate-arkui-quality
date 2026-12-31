package io.quallens.bridge

import com.google.gson.JsonObject
import com.google.gson.JsonPrimitive
import java.nio.file.Files
import java.nio.file.Path
import java.util.UUID
import java.util.concurrent.*

data class BridgeRequest(val id: String, val result: CompletableFuture<JsonObject>, val cursor: Protocol.EventCursor) {
    @Volatile internal var scanParts: ScanResultParts? = null
    @Volatile internal var acceptsScanParts = false
}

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
    private val readers = ThreadPoolExecutor(4, 4, 30, TimeUnit.SECONDS, LinkedBlockingQueue(),
        ThreadFactory { r -> Thread(r, "QualLens-stdio").apply { isDaemon = true } }).apply { allowCoreThreadTimeOut(true) }
    private val writer = ThreadPoolExecutor(1, 1, 30, TimeUnit.SECONDS, ArrayBlockingQueue(32),
        ThreadFactory { r -> Thread(r, "QualLens-bridge-writer").apply { isDaemon = true } }, ThreadPoolExecutor.AbortPolicy())
        .apply { allowCoreThreadTimeOut(true) }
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
                    created.process.inputStream.use { stream ->
                        readBridgeFrames(stream) { receive(created, Protocol.parseFrame(it)) }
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
        val modelSettings = task == "runtime" &&
            payload.get("operation")?.takeIf { it.isJsonPrimitive }?.asString?.startsWith("model.") == true
        val identity = JsonObject().apply {
            // Discovery and standalone tools can overlap a conversation or another pending approval.
            // 每次 IDE 请求使用独立临时线程；会话历史由请求 payload 显式携带，
            // 避免所有对话和 Crash/审核共享一个无限增长的 artifacts 目录。
            addProperty("threadId", if (task == "runtime") "ide-tool-$id" else "ide-turn-$id")
            addProperty("turnId", id); addProperty("generation", generation)
            // 模型设置的请求身份只关联这次 IPC，不能从包含密钥的表单计算摘要。
            addProperty("inputHash", Protocol.hash(if (modelSettings) id else payload.toString()))
        }
        val request = BridgeRequest(id, CompletableFuture(), Protocol.EventCursor(id, identity))
        val message = JsonObject().apply {
            addProperty("schemaVersion", Protocol.VERSION); addProperty("requestId", request.id); add("identity", identity)
            addProperty("messageType", "request"); addProperty("taskType", task); add("payload", payload)
        }
        val bytes = encode(message)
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
                try {
                    if (!pending.containsKey(request.id) || closed || generation != expectedGeneration) return@execute
                    val owned = start(expectedGeneration)
                    if (pending.containsKey(request.id) && !closed && session === owned && generation == expectedGeneration) {
                        val wire = if (task == "scan" && scanPartsSupported(owned) && bytes.size - 2 + SCAN_PARTS_SUFFIX.size <= Protocol.MAX_BYTES) {
                            request.acceptsScanParts = true
                            bytes.copyOf(bytes.size - 2 + SCAN_PARTS_SUFFIX.size).also { SCAN_PARTS_SUFFIX.copyInto(it, bytes.size - 2) }
                        } else bytes
                        send(owned, wire)
                    }
                } catch (e: Exception) {
                    if (!closed && generation == expectedGeneration) {
                        session?.let { fail(it, "Core 连接失败：${e.javaClass.simpleName}") }
                        synchronized(lock) {
                            if (closed || generation != expectedGeneration) return@synchronized
                            state = "failed"
                            pending.values.forEach { it.scanParts = null; it.result.completeExceptionally(e) }
                            pending.clear(); progress.clear(); events.clear()
                        }
                    }
                } finally { if (modelSettings) bytes.fill(0) }
            }
        } catch (e: RejectedExecutionException) {
            if (modelSettings) bytes.fill(0)
            pending.remove(request.id); progress.remove(request.id); events.remove(request.id); request.result.completeExceptionally(e)
        }
        return request
    }
    private fun encode(message: JsonObject): ByteArray {
        val bytes = (message.toString() + "\n").toByteArray(Charsets.UTF_8)
        require(bytes.size <= Protocol.MAX_BYTES) { "输入超过协议上限" }
        return bytes
    }
    private fun send(owned: Session, bytes: ByteArray) {
        owned.process.outputStream.apply { write(bytes); flush() }
    }
    private fun scanPartsSupported(owned: Session) = owned.hello.getNow(null)?.getAsJsonObject("payload")?.get("scanResultParts") == JsonPrimitive(true)
    private companion object {
        val SCAN_PARTS_SUFFIX = ",\"resultParts\":true}\n".toByteArray(Charsets.UTF_8)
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
                    send(owned, encode(message))
                    result.complete(Unit)
                } catch (failure: Exception) { result.completeExceptionally(failure) }
            }
        } catch (failure: RejectedExecutionException) { result.completeExceptionally(failure) }
        return result
    }
    private fun receive(owned: Session, message: JsonObject) {
        val kind = message.get("messageType").asString
        if (kind == "result-part" || kind == "result" && message.get("taskType")?.asString == "scan" && message.has("payload")) {
            val request: BridgeRequest
            val currentParts = synchronized(lock) {
                if (session !== owned || closed) return
                val id = message.get("requestId").asString
                if (id in cancelled) return
                request = checkNotNull(pending[id])
                check(request.acceptsScanParts && request.cursor.matches(message)) { "分段请求身份不匹配" }
                request.scanParts
            }
            val payload = message.getAsJsonObject("payload")
            if (kind == "result-part") {
                check(request.cursor.status == "running") { "扫描结束后收到报告分段" }
                val parts = currentParts ?: run {
                    check(payload.get("index").asInt == 0) { "报告分段必须从首段开始" }
                    val incoming = ScanResultParts(payload.get("bytes").asInt)
                    synchronized(lock) {
                        if (pending[request.id] !== request) return
                        check(pending.values.count { it.scanParts != null } < 4) { "扫描报告接收数超过上限" }
                        request.scanParts = incoming
                    }
                    incoming
                }
                parts.append(payload)
                return
            }
            check(request.cursor.status in setOf("completed", "incomplete", "failed")) { "扫描报告缺少终态" }
            val parts = currentParts ?: error("缺少扫描报告分段")
            val result = parts.finish(payload, request.cursor.status)
            request.scanParts = null
            message.remove("payload"); message.add("result", result)
        }
        // 只在锁内确认归属和接收终态；后台读线程仍按原顺序交付，不能让订阅者阻塞取消。
        val deliver: () -> Unit = synchronized(lock) {
            if (session !== owned || closed) return
            val id = message.get("requestId").asString
            if (kind == "hello") {
                check(!owned.hello.isDone) { "重复握手" }
                return@synchronized { owned.hello.complete(message); Unit }
            }
            check(owned.hello.isDone) { "握手前收到结果" }
            if (id in cancelled) return
            // 发送补充和最终结果可能交错；过晚的控制拒绝不能使其它请求失效。
            if (id in finished && kind == "error" &&
                message.getAsJsonObject("error")?.get("code")?.asString == "TURN_TERMINAL") return
            if (id == "protocol") return@synchronized { fail(owned, "Core 协议错误") }
            val request = checkNotNull(pending[id]) { "未知请求身份" }
            if (kind == "event") {
                check(request.cursor.acceptParsedEvent(message)) { "事件顺序或身份不匹配" }
                val progressListener = progress[id]
                val eventListener = events[id]
                return@synchronized event@{
                    val payload = message.getAsJsonObject("payload") ?: return@event
                    if (!request.result.isDone) payload.get("progress")?.asDouble?.let { progressListener?.invoke(it) }
                    if (!request.result.isDone) payload.getAsJsonObject("agentEvent")?.let { eventListener?.invoke(it) }
                    // 增量仍逐条保序；只有会话使用方合并显示更新。
                    if (!request.result.isDone) payload.getAsJsonObject("stream")?.let { stream ->
                        eventListener?.invoke(JsonObject().apply { addProperty("phase", "stream"); add("stream", stream.deepCopy()) })
                    }
                }
            }
            val terminal: () -> Unit = when (kind) {
                "result" -> {
                    check(request.cursor.matches(message) && request.cursor.status in setOf("completed", "incomplete", "failed", "cancelled"))
                    check(request.scanParts == null) { "扫描报告分段未收齐" }
                    val body = message.getAsJsonObject("result") ?: message.getAsJsonObject("payload")
                    ({ request.result.complete(body); Unit })
                }
                "error" -> {
                    if (message.has("identity")) check(request.cursor.matches(message)) { "错误结果身份不匹配" }
                    val body = message.getAsJsonObject("error")
                    val error = IllegalStateException(body.get("code").asString + ": " + body.get("message").asString)
                    ({ request.result.completeExceptionally(error); Unit })
                }
                "cancelled" -> ({ request.result.cancel(false); Unit })
                else -> error("非法响应类型")
            }
            if (kind == "cancelled") cancelled.add(id) else finished.add(id)
            request.scanParts = null
            progress.remove(id); events.remove(id); pending.remove(id)
            terminal
        }
        deliver()
    }
    fun cancel(id: String) {
        val request = synchronized(lock) {
            val active = pending[id] ?: return
            if (cancelled.size >= 10000) { session?.let { fail(it, "取消记录已满，请重试") }; return }
            cancelled.add(id)
            pending.remove(id); progress.remove(id); events.remove(id)
            active.scanParts = null
            session?.takeIf { state == "ready" }?.let { owned ->
                runCatching { writer.execute {
                    if (session === owned && !closed) runCatching { send(owned, encode(JsonObject().apply {
                        addProperty("schemaVersion", Protocol.VERSION); addProperty("requestId", id); addProperty("messageType", "cancel")
                    })) }.onFailure { fail(owned, "取消请求发送失败") }
                } }.onFailure { fail(owned, "取消队列已满") }
            }
            active
        }
        // cancel 会同步运行完成监听器；先隔离迟到帧并派发控制消息，再在锁外通知。
        request.result.cancel(false)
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
        pending.values.forEach { it.scanParts = null; it.result.completeExceptionally(IllegalStateException(detail)) }
        pending.clear(); progress.clear(); events.clear(); session = null; pid = null; terminate(owned)
    }
    fun retry() = synchronized(lock) {
        check(!closed) { "Bridge 已关闭" }
        generation++
        pending.values.forEach { it.scanParts = null; it.result.cancel(false) }; pending.clear(); progress.clear(); events.clear(); cancelled.clear(); finished.clear()
        val old = session; session = null; pid = null; state = "stopped"
        old?.let { it.hello.completeExceptionally(CancellationException()); terminate(it) }
    }
    override fun close() = synchronized(lock) {
        if (closed) return@synchronized
        closed = true; generation++; state = "stopping"
        pending.values.forEach { it.scanParts = null; it.result.cancel(false) }; pending.clear(); progress.clear(); events.clear(); cancelled.clear(); finished.clear()
        val old = session; session = null; pid = null
        old?.let { it.hello.completeExceptionally(CancellationException()); terminate(it) }
        // 保留已排期的强杀任务，确保关闭后仍能回收不响应 destroy 的子进程。
        killer.shutdown(); writer.shutdownNow(); readers.shutdown(); state = "stopped"
    }
}
