package io.quallens.bridge

import java.io.ByteArrayOutputStream
import java.io.InputStream

/** 以字节计限，收到整帧后再解码；UTF-8 字符可以跨任意两次管道读取。 */
internal fun readBridgeFrames(input: InputStream, consume: (String) -> Unit) {
    val block = ByteArray(32 * 1024)
    var partial = ByteArrayOutputStream()
    fun append(start: Int, size: Int) {
        check(size <= Protocol.MAX_BYTES - partial.size()) { "消息超限" }
        if (size > 0) partial.write(block, start, size)
    }
    while (true) {
        val length = input.read(block)
        if (length < 0) return // 只有换行提交一帧；EOF 后连接失败，不发布未完成字节。
        var start = 0
        for (end in 0 until length) {
            if (block[end] != 10.toByte()) continue
            val count = end - start
            if (partial.size() == 0) {
                if (count > 0) consume(String(block, start, count, Charsets.UTF_8))
            } else {
                append(start, count)
                val line = partial.toString(Charsets.UTF_8)
                // 一个大报告不能让其峰值缓冲常驻到连接结束。
                if (partial.size() > block.size) partial = ByteArrayOutputStream() else partial.reset()
                consume(line)
            }
            start = end + 1
        }
        append(start, length - start)
    }
}
