package io.quallens.service

import com.google.gson.JsonObject
import java.util.concurrent.CompletableFuture

/** 宿主侧动作确认。只消费 Bridge 已核对身份和序号的事件，不签发授权票据。 */
class SessionInteraction {
    private val history = ArrayDeque<JsonObject>()
    private val streamText = StringBuilder()
    private var terminal = false
    private var pendingInput: CompletableFuture<Unit>? = null
    private var pendingDecision: CompletableFuture<Unit>? = null
    private var ticket: JsonObject? = null
    val events: List<JsonObject> @Synchronized get() = history.map { it.deepCopy() }
    val approval: JsonObject? @Synchronized get() = ticket?.deepCopy()
    val sending: Boolean @Synchronized get() = pendingInput != null
    val deciding: Boolean @Synchronized get() = pendingDecision != null
    @Volatile var revision = 0L; private set
    /** 流式增量单独计数，避免每个分片都触发完整重绘。 */
    @Volatile var streamRevision = 0L; private set
    @Volatile var reasoningChars = 0; private set
    @Volatile var phase = ""; private set
    @Synchronized fun streamSnapshot(): String = streamText.toString()

    fun supplement(text: String, send: (String) -> CompletableFuture<Unit>): CompletableFuture<Unit> {
        require(text.isNotBlank() && text.length <= 16000 && '\u0000' !in text) { "补充需为1–16000字符" }
        val result = CompletableFuture<Unit>()
        synchronized(this) {
            check(!terminal) { "TURN_TERMINAL: 当前任务已结束" }
            check(pendingInput == null) { "INPUT_PENDING: 正在等待补充入队" }
            pendingInput = result; revision++
        }
        // Bridge receive持有其自身锁，不能在本状态锁内反向调用传输。
        runCatching { send(text) }.fold({ transport ->
            transport.whenComplete { _, failure -> if (failure != null) synchronized(this) {
                if (pendingInput === result) { pendingInput = null; revision++; result.completeExceptionally(failure) }
            } }
        }, { failure -> synchronized(this) {
            if (pendingInput === result) { pendingInput = null; revision++; result.completeExceptionally(failure) }
        } })
        return result
    }

    fun decide(id: String, allow: Boolean, send: (String, Boolean) -> CompletableFuture<Unit>): CompletableFuture<Unit> {
        val result = CompletableFuture<Unit>()
        synchronized(this) {
            check(!terminal && pendingDecision == null && ticket?.get("id")?.asString == id) { "APPROVAL_STALE: 审批已变化" }
            check((ticket?.get("expiresAt")?.asLong ?: 0) > System.currentTimeMillis()) { "APPROVAL_EXPIRED: 请重新发起操作" }
            pendingDecision = result; revision++
        }
        runCatching { send(id, allow) }.fold({ transport ->
            transport.whenComplete { _, failure -> if (failure != null) synchronized(this) {
                if (pendingDecision === result) { pendingDecision = null; revision++; result.completeExceptionally(failure) }
            } }
        }, { failure -> synchronized(this) {
            if (pendingDecision === result) { pendingDecision = null; revision++; result.completeExceptionally(failure) }
        } })
        return result
    }

    @Synchronized fun accept(event: JsonObject) {
        if (terminal) return
        event.getAsJsonObject("stream")?.let { stream ->
            val kind = stream.get("kind")?.asString
            val text = stream.get("text")?.asString ?: ""
            when (kind) {
                "text" -> if (streamText.length < MAX_STREAM_CHARS)
                    streamText.append(text.take(MAX_STREAM_CHARS - streamText.length))
                "reasoning" -> reasoningChars += text.length
            }
            streamRevision++
            return
        }
        history.addLast(event.deepCopy())
        while (history.size > 160) history.removeFirst()
        phase = event.get("runtimePhase")?.asString ?: event.get("phase")?.asString.orEmpty()
        revision++
        when (event.get("phase")?.asString) {
            "input-queued" -> { val result = pendingInput; pendingInput = null; result?.complete(Unit) }
            "input-rejected" -> {
                val result = pendingInput; pendingInput = null
                result?.completeExceptionally(IllegalStateException(event.get("text")?.asString ?: "补充被拒绝"))
            }
            "approval-request" -> ticket = event.getAsJsonObject("approval")?.deepCopy()
            "approval-received", "approval-rejected" -> {
                val result = pendingDecision; pendingDecision = null
                if (event.get("phase").asString == "approval-received") { ticket = null; result?.complete(Unit) }
                else result?.completeExceptionally(IllegalStateException(event.get("text")?.asString ?: "审批被拒绝"))
            }
        }
    }

    @Synchronized fun finish() {
        terminal = true; ticket = null; revision++
        val input = pendingInput; val decision = pendingDecision
        pendingInput = null; pendingDecision = null
        val failure = IllegalStateException("TURN_TERMINAL: 任务已结束，未确认的输入仍保留在草稿中")
        input?.completeExceptionally(failure); decision?.completeExceptionally(failure)
    }
    private companion object { const val MAX_STREAM_CHARS = 65536 }
}
