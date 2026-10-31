package io.ohmate.bridge

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.security.MessageDigest

object Protocol {
    const val MAX_BYTES = 8 * 1024 * 1024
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
        require(obj.get("schemaVersion")?.asString?.matches(Regex("1\\.\\d+")) == true) { "VERSION" }
        require(obj.get("requestId")?.asString?.length in 1..128) { "SCHEMA requestId" }
        when (obj.get("messageType")?.asString) {
            "hello" -> require(obj.getAsJsonObject("payload")?.get("coreVersion")?.asString == "0.1.0") { "CORE_VERSION" }
            "request" -> { require(obj.has("taskType")); require(obj.get("payload").isJsonObject) }
            "progress" -> require(obj.get("progress")?.asDouble?.let { it in 0.0..1.0 } == true)
            "result" -> {
                val result = obj.getAsJsonObject("result")
                listOf("schemaVersion", "runId", "taskType", "producer", "projectId", "scope", "inputHash", "environment",
                    "status", "startedAt", "finishedAt", "findings", "evidence", "missing", "errors").forEach { require(result.has(it)) { "SCHEMA $it" } }
                require(result.get("schemaVersion").asString.matches(Regex("1\\.\\d+")))
                require(result.get("status").asString in setOf("completed", "incomplete", "failed", "cancelled"))
            }
            "error" -> { require(obj.getAsJsonObject("error").has("code")); require(obj.getAsJsonObject("error").has("message")) }
            "cancel", "cancelled" -> Unit
            else -> error("SCHEMA messageType")
        }
        return obj
    }
}
