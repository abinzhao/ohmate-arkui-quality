package io.quallens.bridge

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.io.InputStreamReader
import java.io.Reader

private class FrameBuffer : ByteArrayOutputStream() {
    fun input(): InputStream = ByteArrayInputStream(buf, 0, count)
}

/** 以字节计限，换行后同步消费整帧；跨块 UTF-8 不必拼成完整字符串。 */
internal fun readBridgeFrames(input: InputStream, consume: (Reader) -> Unit) {
    val block = ByteArray(32 * 1024)
    var partial = FrameBuffer()
    fun decoded(bytes: InputStream) = InputStreamReader(bytes, Charsets.UTF_8.newDecoder())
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
                if (count > 0) decoded(ByteArrayInputStream(block, start, count)).use(consume)
            } else {
                append(start, count)
                decoded(partial.input()).use(consume)
                // 一个大报告不能让其峰值缓冲常驻到连接结束。
                if (partial.size() > block.size) partial = FrameBuffer() else partial.reset()
            }
            start = end + 1
        }
        append(start, length - start)
    }
}
