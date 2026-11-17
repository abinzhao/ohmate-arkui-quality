package io.quallens

import io.quallens.ui.TaskCommand
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class TaskCommandTest {
    @Test
    fun `parses scan variants`() {
        assertEquals("scan-project", TaskCommand.parse("/scan project").action)
        assertEquals("scan-project", TaskCommand.parse("/scan").action)
        assertEquals("scan-current", TaskCommand.parse("  /scan   current ").action)
    }

    @Test
    fun `parses free text as an agent prompt`() {
        val command = TaskCommand.parse("为什么首屏卡顿")
        assertEquals("agent", command.action)
        assertEquals("为什么首屏卡顿", command.prompt)
    }

    @Test
    fun `binds a project relative file`() {
        val command = TaskCommand.parse("/scan current @\"entry/src/main/ets/pages/Index.ets\"")
        assertEquals("scan-current", command.action)
        assertEquals("entry/src/main/ets/pages/Index.ets", command.file)
    }

    @Test
    fun `rejects references that escape the project`() {
        listOf("../secret.ets", "/abs/Index.ets", "C:/x.ets", "a\\\\b.ets", "a/./b.ets", "a//b.ets").forEach {
            assertFalse(TaskCommand.validReference(it), "should reject $it")
        }
        assertTrue(TaskCommand.validReference("entry/src/main/ets/pages/Index.ets"))
    }

    @Test
    fun `rejects empty prompts`() {
        assertThrows(IllegalArgumentException::class.java) { TaskCommand.parse("   ") }
    }

    @Test
    fun `draft requires the bound file suffix`() {
        val bound = "entry/src/main/ets/pages/Index.ets"
        assertEquals("scan-current", TaskCommand.parseDraft("/scan current @\"$bound\"", bound).action)
        assertThrows(IllegalArgumentException::class.java) { TaskCommand.parseDraft("/scan current", bound) }
    }

    @Test
    fun `draft rejects stray mentions instead of guessing`() {
        assertThrows(IllegalArgumentException::class.java) { TaskCommand.parseDraft("/scan current @mail", null) }
        assertNull(TaskCommand.parse("帮我看看").file)
    }

    @Test
    fun `escapes html control characters`() {
        assertEquals("&lt;a&gt;&amp;&quot;&#39;", TaskCommand.escape("<a>&\"'"))
    }
}
