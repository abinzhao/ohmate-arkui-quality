package io.quallens.bridge

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.security.MessageDigest

object Protocol {
    const val MAX_BYTES = 8 * 1024 * 1024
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
        val obj = JsonParser.parseString(line).asJsonObject
        require(obj.keySet().all { it in setOf("schemaVersion", "requestId", "messageType", "taskType", "identity", "sequence",
            "status", "phase", "payload", "result", "error") }) { "SCHEMA field" }
        require(string(obj, "schemaVersion") == VERSION) { "VERSION" }
        require(string(obj, "requestId").matches(Regex("[A-Za-z0-9_.:-]{1,128}"))) { "SCHEMA requestId" }
        obj.getAsJsonObject("identity")?.let(::validateIdentity)
        when (obj.get("messageType")?.asString) {
            "hello" -> require(obj.getAsJsonObject("payload")?.get("coreVersion")?.asString
                ?.matches(Regex("^\\d+\\.\\d+\\.\\d+(?:[-+][0-9A-Za-z.-]+)?$")) == true) { "CORE_VERSION" }
            "request" -> {
                require(obj.get("taskType")?.asString in setOf("scan", "context", "docs", "crash", "integration", "build", "agent", "runtime", "deep", "governance", "appgallery", "design-review", "assets"))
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
                require(string(obj, "phase") in setOf("context", "model", "reasoning", "tool", "approval", "compacting", "verifying", "idle"))
            }
            "result" -> {
                require(obj.has("identity"))
                if (obj.get("taskType")?.asString == "runtime") {
                    require(!obj.has("result") && obj.get("payload")?.isJsonObject == true)
                } else {
                    require(!obj.has("payload"))
                    val result = obj.getAsJsonObject("result")
                    listOf("schemaVersion", "runId", "taskType", "producer", "projectId", "scope", "inputHash", "environment",
                        "status", "startedAt", "finishedAt", "findings", "evidence", "missing", "errors").forEach { require(result.has(it)) { "SCHEMA $it" } }
                    require(result.get("schemaVersion").asString.matches(Regex("1\\.\\d+")))
                    require(result.get("status").asString in setOf("completed", "incomplete", "failed", "cancelled"))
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
            if (runCatching { parse(message.toString()) }.isFailure || !matches(message) ||
                message.get("messageType")?.asString != "event" || message.get("sequence")?.asLong != sequence + 1) return false
            val next = message.get("status").asString
            if (!(status == "running" && next == "running" || canTransition(status, next))) return false
            status = next; sequence++; return true
        }
    }
}
