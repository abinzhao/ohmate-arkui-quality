package io.quallens

import com.google.gson.JsonIOException
import io.quallens.bridge.Protocol
import io.quallens.bridge.ScanResultParts
import io.quallens.bridge.readBridgeFrames
import com.google.gson.JsonObject
import java.io.ByteArrayInputStream
import java.io.InputStream
import java.lang.management.ManagementFactory
import java.util.Base64
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Assumptions.assumeTrue
import org.junit.jupiter.api.Test

class BridgeFramesTest {
    @Test fun `扫描报告分段帧保留请求身份并拒绝超出报告上限的声明`() {
        val header = "\"schemaVersion\":\"2.1\",\"requestId\":\"r\",\"taskType\":\"scan\",\"identity\":{\"threadId\":\"t\",\"turnId\":\"r\",\"generation\":0,\"inputHash\":\"${"0".repeat(64)}\"}"
        val part = "{$header,\"messageType\":\"result-part\",\"payload\":{\"index\":0,\"bytes\":17,\"data\":\"YQ==\"}}"
        assertEquals(17, Protocol.parse(part).getAsJsonObject("payload").get("bytes").asInt)
        assertThrows(IllegalArgumentException::class.java) { Protocol.parse(part.replace(":17,", ":33554433,")) }
    }

    @Test fun `报告分段拒绝乱序和篡改并保留跨段 UTF8 字符`() {
        val prefix = """{"schemaVersion":"1.0","runId":"r","taskType":"scan","producer":"core","projectId":"p","scope":[],"inputHash":"h","environment":{},"status":"incomplete","startedAt":"0","finishedAt":"0","findings":[],"evidence":[],"missing":[],"errors":[],"data":{"text":"""" // JSON 字符串开头
        val value = "a".repeat(Protocol.SCAN_PART_BYTES - prefix.length - 1) + "界🚀"
        val bytes = (prefix + value + "\"}}").toByteArray(Charsets.UTF_8)
        val first = Protocol.SCAN_PART_BYTES
        fun part(index: Int, chunk: ByteArray) = JsonObject().apply {
            addProperty("index", index); addProperty("bytes", bytes.size)
            addProperty("data", Base64.getEncoder().encodeToString(chunk))
        }
        fun manifest(hash: String) = JsonObject().apply { addProperty("bytes", bytes.size); addProperty("sha256", hash) }
        fun all() = ScanResultParts(bytes.size).apply {
            append(part(0, bytes.copyOfRange(0, first))); append(part(1, bytes.copyOfRange(first, bytes.size)))
        }
        assertThrows(IllegalStateException::class.java) { ScanResultParts(bytes.size).append(part(1, bytes.copyOfRange(first, bytes.size))) }
        assertThrows(IllegalStateException::class.java) { all().finish(manifest("0".repeat(64)), "incomplete") }
        assertEquals(value, all().finish(manifest(Protocol.hash(bytes)), "incomplete").getAsJsonObject("data").get("text").asString)
    }

    @Test fun `按块读取并在完整帧中解码跨块多字节字符`() {
        val input = object : InputStream() {
            private val source = ByteArrayInputStream("\n界🚀\n第二帧\n未提交".toByteArray())
            override fun read(): Int = error("管道不应逐字节读取")
            override fun read(bytes: ByteArray, offset: Int, length: Int): Int = source.read(bytes, offset, minOf(length, 2))
        }
        val frames = mutableListOf<String>()
        readBridgeFrames(input) { frames += it.readText() }
        assertEquals(listOf("界🚀", "第二帧"), frames)
    }

    @Test fun `帧上限按 UTF8 字节计，两侧边界行为确定`() {
        val exact = "界".repeat((Protocol.MAX_BYTES - 2) / 3) + "ab"
        assertEquals(Protocol.MAX_BYTES, exact.toByteArray().size)
        val lengths = mutableListOf<Int>()
        readBridgeFrames(ByteArrayInputStream("$exact\n尾帧\n".toByteArray())) { lengths += it.readText().length }
        assertEquals(listOf(exact.length, 2), lengths)
        assertEquals("消息超限", assertThrows(IllegalStateException::class.java) {
            readBridgeFrames(ByteArrayInputStream("${exact}x".toByteArray())) { error("超限帧不应交付") }
        }.message)
    }

    @Test fun `大帧保留非 ASCII 内容且不为解码和校验生成完整帧副本`() {
        val allocations = ManagementFactory.getThreadMXBean() as? com.sun.management.ThreadMXBean
        assumeTrue(allocations?.isThreadAllocatedMemorySupported == true && allocations.isThreadAllocatedMemoryEnabled)
        val thread = Thread.currentThread().threadId()
        val prefix = """{"schemaVersion":"2.1","requestId":"large","taskType":"runtime","messageType":"result","identity":{"threadId":"t","turnId":"large","generation":0,"inputHash":"${"0".repeat(64)}"},"payload":{"text":""""
        val suffix = "🚀\"}}"
        val padBytes = 5 * 1024 * 1024 - prefix.toByteArray().size - suffix.toByteArray().size
        val text = "界".repeat(padBytes / 3) + "a".repeat(padBytes % 3) + "🚀"
        val bytes = (prefix + text + "\"}}\n").toByteArray()
        assertEquals(5 * 1024 * 1024 + 1, bytes.size)
        var result: JsonObject? = null
        val start = allocations!!.getThreadAllocatedBytes(thread)
        readBridgeFrames(ByteArrayInputStream(bytes)) { result = Protocol.parseFrame(it) }
        val allocated = allocations.getThreadAllocatedBytes(thread) - start
        assertEquals("large", result?.get("requestId")?.asString)
        assertEquals(text, result?.getAsJsonObject("payload")?.get("text")?.asString)
        assertTrue(allocated < 40L * 1024 * 1024, "读取 5 MiB 帧在当前线程分配了 $allocated 字节")
    }

    @Test fun `拒绝帧中的无效 UTF8 而不发布替换字符`() {
        val frame = """{"schemaVersion":"2.1","requestId":"r","messageType":"cancelled","payload":{"text":"""".toByteArray() +
            byteArrayOf(0xc3.toByte()) + "\"}}\n".toByteArray()
        var received = 0
        assertThrows(JsonIOException::class.java) {
            readBridgeFrames(ByteArrayInputStream(frame)) { Protocol.parseFrame(it); received++ }
        }
        assertEquals(0, received)
    }
}
