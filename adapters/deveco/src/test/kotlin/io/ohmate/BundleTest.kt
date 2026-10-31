package io.ohmate

import io.ohmate.service.BundleExporter
import io.ohmate.service.BundledCore
import io.ohmate.bridge.CoreBridgeClient
import org.junit.Test
import java.nio.file.Files
import java.nio.file.Path
import kotlin.test.*

class BundleTest {
    @Test fun `JAR内置Core可冷启动并修复缺失或损坏缓存`() {
        val cache = Files.createTempDirectory("ohmate-core-cache")
        try {
            val root = BundledCore.directory(cache)
            Files.delete(root.resolve("bridge.mjs"))
            Files.writeString(root.resolve("hvigor-plugin.cjs"), "damaged")
            assertEquals(root, BundledCore.directory(cache))
            assertEquals(BundledCore.files().keys, BundleExporter.validate(root).keys)
            val client = CoreBridgeClient(cache.toString(),
                { "/Applications/DevEco-Studio.app/Contents/tools/node/bin/node" }, { root.resolve("bridge.mjs") })
            try {
                client.connect().get(5, java.util.concurrent.TimeUnit.SECONDS)
                assertEquals("ready", client.state)
                assertNotNull(client.pid)
            } finally { client.close() }
        } finally {
            Files.walk(cache).use { it.sorted(Comparator.reverseOrder()).forEach(Files::delete) }
        }
    }
    @Test fun `Core缓存拒绝符号链接且不写入外部目录`() {
        val parent = Files.createTempDirectory("ohmate-core-link")
        val outside = Files.createTempDirectory("ohmate-core-outside")
        try {
            val link = Files.createSymbolicLink(parent.resolve("cache"), outside)
            assertFails { BundledCore.directory(link) }
            Files.list(outside).use { assertEquals(0, it.count()) }
        } finally {
            Files.deleteIfExists(parent.resolve("cache")); Files.delete(parent); Files.delete(outside)
        }
    }
    @Test fun `仅安装JAR也必须携带完整Core资源`() {
        listOf("manifest.json", "bridge.mjs", "hvigor-plugin.cjs", "restore.mjs", "LICENSE", "ohmate-debug-kit.har").forEach { file ->
            val resource = BundleExporter::class.java.getResourceAsStream("/core/$file")
            assertNotNull(resource, "JAR 缺少 Core 资源：$file")
            resource.use { assertTrue(it.read() >= 0, "Core 资源为空：$file") }
        }
    }
    @Test fun `导出随附真实包并核对清单和哈希拒绝损坏`() {
        val source = Path.of("../../build/node").toAbsolutePath().normalize()
        val temp = Files.createTempDirectory("ohmate-bundle-test")
        try {
            Files.list(source).use { files -> files.forEach { Files.copy(it, temp.resolve(it.fileName)) } }
            val entries = BundleExporter.validate(temp)
            assertTrue(entries.containsKey("hvigor-plugin.cjs"))
            assertTrue(entries.containsKey("restore.mjs"))
            Files.writeString(temp.resolve("hvigor-plugin.cjs"), "changed")
            assertFails { BundleExporter.validate(temp) }
        } finally { Files.list(temp).use { it.forEach(Files::delete) }; Files.delete(temp) }
    }
}
