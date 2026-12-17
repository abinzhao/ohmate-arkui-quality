package io.quallens.bridge

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.io.ByteArrayInputStream
import java.io.InputStreamReader
import java.security.MessageDigest
import java.util.Base64
import java.util.HexFormat

/** 只由管道读线程访问；取消移除请求即可丢弃其缓冲，不持有接收锁做解码或解析。 */
internal class ScanResultParts(bytes: Int) {
    private val data = ByteArray(bytes.also { require(it in 1..Protocol.MAX_SCAN_RESULT_BYTES) })
    private val digest = MessageDigest.getInstance("SHA-256")
    private var offset = 0
    private var index = 0

    fun append(part: JsonObject) {
        check(part.get("index").asInt == index && part.get("bytes").asInt == data.size && offset < data.size) { "报告分段顺序或长度不匹配" }
        val expected = minOf(Protocol.SCAN_PART_BYTES, data.size - offset)
        val encoded = part.get("data").asString
        check(encoded.length == (expected + 2) / 3 * 4) { "报告分段编码长度不匹配" }
        val block = Base64.getDecoder().decode(encoded)
        check(block.size == expected) { "报告分段字节数不匹配" }
        block.copyInto(data, offset)
        digest.update(block)
        offset += expected
        index++
    }

    fun finish(manifest: JsonObject, status: String): JsonObject {
        check(offset == data.size && manifest.get("bytes").asInt == data.size &&
            manifest.get("sha256").asString == HexFormat.of().formatHex(digest.digest())) { "报告未收齐或摘要不匹配" }
        // 以整份 UTF-8 字节做流式解码，字符允许跨段；不创建等大的中间字符串。
        val result = InputStreamReader(ByteArrayInputStream(data), Charsets.UTF_8.newDecoder()).use { JsonParser.parseReader(it).asJsonObject }
        Protocol.validateResult(result)
        check(result.get("taskType").asString == "scan" && result.get("status").asString == status) { "报告类型或终态不匹配" }
        return result
    }
}
