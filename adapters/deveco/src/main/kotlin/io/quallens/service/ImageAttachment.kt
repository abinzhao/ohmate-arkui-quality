package io.quallens.service

import com.google.gson.JsonObject
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.security.MessageDigest
import java.util.Base64

/** 图片只作为本轮模型输入；报告与历史只保留名称、类型、大小和哈希。 */
data class ImageAttachment(val name: String, val mediaType: String, val base64: String, val hash: String, val bytes: Long) {
    fun json(): JsonObject = JsonObject().apply {
        addProperty("name", name); addProperty("mediaType", mediaType); addProperty("base64", base64)
    }
    companion object {
        fun read(path: Path): ImageAttachment {
            require(Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS) && !Files.isSymbolicLink(path)) { "请选择普通图片文件" }
            val media = when (path.fileName.toString().substringAfterLast('.').lowercase()) {
                "png" -> "image/png"; "jpg", "jpeg" -> "image/jpeg"; "webp" -> "image/webp"
                else -> throw IllegalArgumentException("图片仅支持 PNG、JPEG、WebP")
            }
            require(Files.size(path) <= 3L * 1024 * 1024) { "单张图片最多 3 MiB" }
            val bytes = Files.readAllBytes(path)
            val hash = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it.toInt() and 0xff) }
            return ImageAttachment(path.fileName.toString(), media, Base64.getEncoder().encodeToString(bytes), hash, bytes.size.toLong())
        }
    }
}
