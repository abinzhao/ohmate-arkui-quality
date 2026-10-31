package io.ohmate

import com.google.gson.JsonParser
import io.ohmate.service.ProjectIntegrationService
import io.ohmate.service.IntegrationJournal
import org.junit.Test
import java.nio.file.Files
import kotlin.test.*

class IntegrationTest {
    @Test fun `启动页和入口依赖校验原文且限制受管理路径`() {
        val root = Files.createTempDirectory("ohmate-startup-plan")
        try {
            Files.createDirectories(root.resolve("entry/src/main/ets/pages"))
            Files.writeString(root.resolve("entry/src/main/module.json5"), "{}")
            Files.writeString(root.resolve("entry/src/main/ets/pages/Index.ets"), "page")
            val plan = JsonParser.parseString("""{"schemaVersion":"1.0","version":"0.1.0","action":"apply",
              "inputs":[{"path":"entry/src/main/module.json5","expectedText":"{}"}],
              "files":[{"path":"entry/src/main/ets/pages/Index.ets","expectedText":"page","newText":"startup"}]}""").asJsonObject
            ProjectIntegrationService.validateDisk(root, plan)
            Files.writeString(root.resolve("entry/src/main/module.json5"), "changed")
            assertFails { ProjectIntegrationService.validateDisk(root, plan) }
            Files.writeString(root.resolve("entry/src/main/module.json5"), "{}")
            for (file in listOf("entry/src/main/ets/Secret.ets", "entry/../other.ets", "missing/src/main/ets/pages/Index.ets")) {
                plan.getAsJsonArray("files")[0].asJsonObject.addProperty("path", file)
                assertFails { ProjectIntegrationService.validateDisk(root, plan) }
            }
        } finally { Files.walk(root).use { it.sorted(Comparator.reverseOrder()).forEach(Files::deleteIfExists) } }
    }
    @Test fun `二进制HAR按原始字节验证且拒绝编码篡改`() {
        val root = Files.createTempDirectory("ohmate-har-plan")
        try {
            Files.createDirectories(root.resolve(".ohmate"))
            val bytes = byteArrayOf(0, 1, -1, -128, 10, 13)
            Files.write(root.resolve(".ohmate/ohmate-debug-kit.har"), bytes)
            val encoded = java.util.Base64.getEncoder().encodeToString(bytes)
            val plan = JsonParser.parseString("""{"schemaVersion":"1.0","version":"0.1.0","action":"apply","files":[{"path":".ohmate/ohmate-debug-kit.har","encoding":"base64","expectedText":"$encoded","newText":null}]}""").asJsonObject
            ProjectIntegrationService.validateDisk(root, plan)
            plan.getAsJsonArray("files")[0].asJsonObject.addProperty("expectedText", "not base64!")
            assertFails { ProjectIntegrationService.validateDisk(root, plan) }
            plan.getAsJsonArray("files")[0].asJsonObject.addProperty("expectedText", encoded)
            Files.write(root.resolve(".ohmate/ohmate-debug-kit.har"), byteArrayOf(5))
            assertFails { ProjectIntegrationService.validateDisk(root, plan) }
        } finally { Files.walk(root).use { it.sorted(Comparator.reverseOrder()).forEach(Files::deleteIfExists) } }
    }
    @Test fun `接入准备拒绝在EDT读磁盘或写日志且后台准备先持久化`() {
        val root = Files.createTempDirectory("ohmate-prepare-test")
        try {
            Files.writeString(root.resolve("hvigorfile.ts"), "original")
            val plan = JsonParser.parseString("""{"schemaVersion":"1.0","version":"0.1.0","action":"apply","files":[{"path":"hvigorfile.ts","expectedText":"original","newText":"changed"}]}""").asJsonObject
            javax.swing.SwingUtilities.invokeAndWait {
                assertFailsWith<IllegalStateException> { ProjectIntegrationService.prepare(root, plan) }
            }
            assertFalse(Files.exists(root.resolve(".ohmate/recovery.json")))
            val prepared = ProjectIntegrationService.prepare(root, plan)
            assertEquals("original", Files.readString(root.resolve("hvigorfile.ts")))
            assertEquals(plan, prepared.plan)
            assertNotNull(prepared.journal)
            assertEquals(plan.toString(), Files.readString(root.resolve(".ohmate/recovery.json")))
        } finally { Files.walk(root).use { it.sorted(Comparator.reverseOrder()).forEach(Files::deleteIfExists) } }
    }
    @Test fun `事务在写入前持久化且完成仅移除本次日志`() {
        val root = Files.createTempDirectory("ohmate-journal-test")
        try {
            val plan = JsonParser.parseString("""{"action":"apply","files":[],"planHash":"identity"}""").asJsonObject
            val identity = IntegrationJournal.begin(root, plan)
            val file = root.resolve(".ohmate/recovery.json")
            assertEquals(plan.toString(), Files.readString(file))
            assertFails { IntegrationJournal.begin(root, plan) }
            Files.writeString(file, """{"changed":true}""")
            assertFails { IntegrationJournal.complete(root, identity) }
            assertTrue(Files.exists(file), "冲突日志必须保留")
            Files.writeString(file, plan.toString())
            IntegrationJournal.complete(root, identity)
            assertFalse(Files.exists(file))
        } finally { Files.walk(root).use { it.sorted(Comparator.reverseOrder()).forEach(Files::deleteIfExists) } }
    }
    @Test fun `事务日志拒绝符号链接与过大计划`() {
        val root = Files.createTempDirectory("ohmate-journal-test")
        val outside = Files.createTempDirectory("ohmate-journal-outside")
        try {
            val plan = JsonParser.parseString("""{"action":"apply","files":[]}""").asJsonObject
            Files.createSymbolicLink(root.resolve(".ohmate"), outside)
            assertFails { IntegrationJournal.begin(root, plan) }
            assertTrue(Files.list(outside).use { it.findAny().isEmpty })
            Files.delete(root.resolve(".ohmate"))
            plan.addProperty("large", "x".repeat(6 * 1024 * 1024))
            assertFails { IntegrationJournal.begin(root, plan) }
        } finally { Files.walk(root).use { it.sorted(Comparator.reverseOrder()).forEach(Files::deleteIfExists) }; Files.delete(outside) }
    }
    @Test fun `计划限制路径且保存前复核全文不允许覆盖用户修改`() {
        val root = Files.createTempDirectory("ohmate-plan-test")
        try {
            Files.writeString(root.resolve("hvigorfile.ts"), "original")
            fun plan(file: String = "hvigorfile.ts", old: String = "original") = JsonParser.parseString(
                """{"schemaVersion":"1.0","version":"0.1.0","files":[{"path":"$file","expectedText":"$old","newText":"changed"}]}""").asJsonObject
            ProjectIntegrationService.validateDisk(root, plan())
            assertFails { ProjectIntegrationService.validateDisk(root, plan("../other")) }
            assertFails { ProjectIntegrationService.validateDisk(root, plan(old = "stale")) }
            Files.createSymbolicLink(root.resolve(".ohmate"), root)
            assertFails { ProjectIntegrationService.validateDisk(root, plan(".ohmate/hvigor-plugin.cjs")) }
        } finally {
            Files.deleteIfExists(root.resolve(".ohmate")); Files.deleteIfExists(root.resolve("hvigorfile.ts")); Files.delete(root)
        }
    }
}
