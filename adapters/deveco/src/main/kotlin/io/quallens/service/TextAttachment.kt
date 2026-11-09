package io.quallens.service

import io.quallens.bridge.Protocol
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path

/** 显式选择的文本副本，不保留绝对路径，不把附件当作设备采集证据。 */
data class TextAttachment(val name: String, val text: String, val hash: String, val bytes: Int) {
    fun prompt() = "\n\n用户导入文本副本（未核验现场来源）：$name\nSHA-256: $hash\n$text"
    companion object {
        fun read(path: Path): TextAttachment {
            require(!Regex("(?i)(?:^|[/_.-])(?:credentials?|secrets?|tokens?|passwords?|signing|keystore|auth|\\.env)(?:[/_.-]|$)")
                .containsMatchIn(path.toString())) { "敏感配置不能作为附件读取" }
            require(path.fileName.toString().substringAfterLast('.').lowercase() in setOf("txt", "md", "log")) {
                "当前支持 UTF-8 文本、Markdown 和日志；图片、PDF、音视频尚未验证"
            }
            require(Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS) && !Files.isSymbolicLink(path)) { "请选择普通文本文件" }
            require(Files.size(path) <= 16384) { "文本附件最多16 KiB，请缩小内容范围" }
            val bytes = Files.newInputStream(path, LinkOption.NOFOLLOW_LINKS).use { it.readNBytes(16385) }
            require(bytes.size <= 16384) { "文本附件最多16 KiB" }
            val text = Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes)).toString()
            require('\u0000' !in text) { "附件包含二进制内容" }
            return TextAttachment(path.fileName.toString(), text, Protocol.hash(text), bytes.size)
        }
    }
}
