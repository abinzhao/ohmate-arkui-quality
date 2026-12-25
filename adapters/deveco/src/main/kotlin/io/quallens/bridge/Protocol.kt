package io.quallens.bridge

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.io.Reader
import java.security.MessageDigest

object Protocol {
    const val MAX_BYTES = 8 * 1024 * 1024
    internal const val MAX_SCAN_RESULT_BYTES = 32 * 1024 * 1024
    internal const val SCAN_PART_BYTES = 256 * 1024
    private val taskTypes = setOf("scan", "context", "docs", "crash", "integration", "build", "agent", "runtime", "deep",
        "governance", "appgallery", "design-review", "assets", "preflight")
    const val VERSION = "2.1"
    fun hash(text: String): String = hash(text.toByteArray(Charsets.UTF_8))
    fun hash(bytes: ByteArray): String = MessageDigest.getInstance("SHA-256")
        .digest(bytes).joinToString("") { "%02x".format(it) }
    fun canTransition(from: String, to: String): Boolean = when (from) {
        "queued" -> to in setOf("running", "failed", "cancelled")
        "running" -> to in setOf("completed", "incomplete", "failed", "cancelled")
        else -> false
    }
    fun parse(line: String): JsonObject {
        require(line.toByteArray(Charsets.UTF_8).size <= MAX_BYTES) { "SIZE" }
        return validateMessage(JsonParser.parseString(line).asJsonObject)
    }
    /** 只接收已由管道按原始字节限长的整帧，无需再编码一次。 */
    internal fun parseFrame(frame: Reader): JsonObject =
        validateMessage(JsonParser.parseReader(frame).asJsonObject)

    private fun validateMessage(obj: JsonObject): JsonObject {
        require(obj.keySet().all { it in setOf("schemaVersion", "requestId", "messageType", "taskType", "identity", "sequence",
            "status", "phase", "payload", "result", "error", "resultParts") }) { "SCHEMA field" }
        require(string(obj, "schemaVersion") == VERSION) { "VERSION" }
        require(string(obj, "requestId").matches(Regex("[A-Za-z0-9_.:-]{1,128}"))) { "SCHEMA requestId" }
        obj.getAsJsonObject("identity")?.let(::validateIdentity)
        if (obj.has("taskType")) require(string(obj, "taskType") in taskTypes) { "SCHEMA taskType" }
        if (obj.has("resultParts")) require(obj.get("resultParts") == com.google.gson.JsonPrimitive(true) &&
            string(obj, "messageType") == "request" && string(obj, "taskType") == "scan")
        when (obj.get("messageType")?.asString) {
            "hello" -> require(obj.getAsJsonObject("payload")?.get("coreVersion")?.asString
                ?.matches(Regex("^\\d+\\.\\d+\\.\\d+(?:[-+][0-9A-Za-z.-]+)?$")) == true) { "CORE_VERSION" }
            "request" -> {
                require(obj.has("taskType"))
                require(obj.get("payload")?.isJsonObject == true); require(obj.has("identity"))
            }
            "steer" -> {
                require(obj.has("identity"))
                val payload = obj.getAsJsonObject("payload")
                require(payload.keySet() == setOf("text"))
                val text = string(payload, "text")
                require(text.isNotBlank() && text.length <= 16000 && !text.contains('\u0000'))
            }
            "approve" -> {
                require(obj.has("identity"))
                val payload = obj.getAsJsonObject("payload")
                require(payload.keySet() == setOf("ticketId", "decision"))
                require(string(payload, "ticketId").matches(Regex("[A-Za-z0-9_.:-]{1,128}")))
                require(string(payload, "decision") in setOf("approve", "reject"))
            }
            "event" -> {
                require(obj.has("identity") && obj.get("payload")?.isJsonObject == true)
                require(integer(obj, "sequence") in 1..9007199254740991L)
                require(string(obj, "status") in setOf("queued", "running", "completed", "incomplete", "failed", "cancelled"))
                require(string(obj, "phase") in setOf("context", "planning", "model", "reasoning", "tool", "approval", "compacting", "verifying", "idle"))
            }
            "result-part" -> {
                require(obj.has("identity") && string(obj, "taskType") == "scan" && !obj.has("result") && !obj.has("error"))
                val payload = obj.getAsJsonObject("payload")
                require(payload.keySet() == setOf("index", "bytes", "data"))
                require(integer(payload, "index") in 0L until (MAX_SCAN_RESULT_BYTES / SCAN_PART_BYTES).toLong())
                require(integer(payload, "bytes") in 1L..MAX_SCAN_RESULT_BYTES.toLong())
                require(string(payload, "data").length in 4..((SCAN_PART_BYTES + 2) / 3 * 4))
            }
            "result" -> {
                require(obj.has("identity"))
                if (obj.get("taskType")?.asString == "runtime") {
                    require(!obj.has("result") && obj.get("payload")?.isJsonObject == true)
                } else if (obj.get("taskType")?.asString == "scan" && obj.has("payload")) {
                    val payload = obj.getAsJsonObject("payload")
                    require(!obj.has("result") && payload.keySet() == setOf("bytes", "sha256"))
                    require(integer(payload, "bytes") in 1L..MAX_SCAN_RESULT_BYTES.toLong())
                    require(string(payload, "sha256").matches(Regex("[a-f0-9]{64}")))
                } else {
                    require(!obj.has("payload"))
                    validateResult(obj.getAsJsonObject("result"))
                }
            }
            "error" -> {
                val error = obj.getAsJsonObject("error")
                require(error.keySet() == setOf("code", "message"))
                require(string(error, "code").length <= 100 && string(error, "message").length <= 2000)
            }
            "cancel", "cancelled" -> Unit
            else -> error("SCHEMA messageType")
        }
        return obj
    }
    internal fun validateResult(result: JsonObject) {
        listOf("schemaVersion", "runId", "taskType", "producer", "projectId", "scope", "inputHash", "environment",
            "status", "startedAt", "finishedAt", "findings", "evidence", "missing", "errors").forEach { require(result.has(it)) { "SCHEMA $it" } }
        require(string(result, "schemaVersion").matches(Regex("1\\.\\d+")))
        require(string(result, "status") in setOf("completed", "incomplete", "failed", "cancelled"))
    }
    private fun string(obj: JsonObject, key: String): String {
        require(obj.get(key)?.isJsonPrimitive == true && obj.getAsJsonPrimitive(key).isString) { "SCHEMA $key" }
        return obj.get(key).asString
    }
    private fun integer(obj: JsonObject, key: String): Long {
        require(obj.get(key)?.isJsonPrimitive == true && obj.getAsJsonPrimitive(key).isNumber) { "SCHEMA $key" }
        return obj.get(key).asBigDecimal.longValueExact()
    }
    private fun validateIdentity(identity: JsonObject) {
        require(identity.keySet() == setOf("threadId", "turnId", "generation", "inputHash"))
        for (key in listOf("threadId", "turnId")) require(string(identity, key).matches(Regex("[A-Za-z0-9_.:-]{1,128}")))
        require(integer(identity, "generation") in 0..9007199254740991L)
        require(string(identity, "inputHash").matches(Regex("[a-f0-9]{64}")))
    }
    class EventCursor(private val requestId: String, identity: JsonObject) {
        private val identity = identity.deepCopy()
        private var sequence = 0L
        var status = "queued"; private set
        fun matches(message: JsonObject) = message.get("requestId")?.asString == requestId && message.get("identity") == identity
        fun steer(text: String): JsonObject = JsonObject().apply {
            addProperty("schemaVersion", VERSION); addProperty("requestId", requestId); addProperty("messageType", "steer")
            add("identity", identity.deepCopy()); add("payload", JsonObject().apply { addProperty("text", text) })
        }.also { parse(it.toString()) }
        fun approve(ticketId: String, approved: Boolean): JsonObject = JsonObject().apply {
            addProperty("schemaVersion", VERSION); addProperty("requestId", requestId); addProperty("messageType", "approve")
            add("identity", identity.deepCopy()); add("payload", JsonObject().apply {
                addProperty("ticketId", ticketId); addProperty("decision", if (approved) "approve" else "reject")
            })
        }.also { parse(it.toString()) }
        fun accept(message: JsonObject): Boolean {
            if (runCatching { parse(message.toString()) }.isFailure) return false
            return acceptParsedEvent(message)
        }
        /** 仅供已通过 parse 的管道消息，避免每条增量再序列化和解析一遍。 */
        internal fun acceptParsedEvent(message: JsonObject): Boolean {
            if (!matches(message) ||
                message.get("messageType")?.asString != "event" || message.get("sequence")?.asLong != sequence + 1) return false
            val next = message.get("status").asString
            if (!(status == "running" && next == "running" || canTransition(status, next))) return false
            status = next; sequence++; return true
        }
    }
}
