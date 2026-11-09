package io.quallens.service

import com.google.gson.JsonObject
import io.quallens.bridge.Protocol
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption

/** 原生接入与无 IDE 恢复共用同一日志；写入前落盘，异常时保留。 */
object IntegrationJournal {
    const val MAX_BYTES = 6 * 1024 * 1024
    private fun file(root: Path): Path {
        val directory = root.resolve(".quallens")
        require(!Files.isSymbolicLink(directory)) { "PATH: 事务目录不能是符号链接" }
        val target = directory.resolve("recovery.json")
        require(!Files.isSymbolicLink(target)) { "PATH: 事务日志不能是符号链接" }
        return target
    }
    fun begin(root: Path, plan: JsonObject): String {
        val text = plan.toString()
        val bytes = text.toByteArray(Charsets.UTF_8)
        require(bytes.size <= MAX_BYTES) { "SIZE: 事务日志超过 6 MiB" }
        val target = file(root)
        require(!Files.exists(target)) { "RECOVERY: 请先恢复未完成事务" }
        Files.createDirectories(target.parent)
        val temporary = Files.createTempFile(target.parent, "journal-", ".pending")
        try {
            FileChannel.open(temporary, StandardOpenOption.WRITE).use { channel ->
                val buffer = ByteBuffer.wrap(bytes)
                while (buffer.hasRemaining()) channel.write(buffer)
                channel.force(true)
            }
            Files.move(temporary, target, StandardCopyOption.ATOMIC_MOVE)
        } finally { Files.deleteIfExists(temporary) }
        return Protocol.hash(text)
    }
    fun complete(root: Path, identity: String) {
        val target = file(root)
        require(Files.isRegularFile(target) && Files.size(target) <= MAX_BYTES &&
            Protocol.hash(Files.readString(target)) == identity) { "CONFLICT: 事务日志已变化，请保留并人工复核" }
        Files.delete(target)
    }
}
