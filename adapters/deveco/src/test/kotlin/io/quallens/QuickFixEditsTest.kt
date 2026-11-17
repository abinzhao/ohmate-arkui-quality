package io.quallens

import io.quallens.quickfix.QuickFixEdit
import io.quallens.quickfix.QuickFixEdits
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Test

class QuickFixEditsTest {
    @Test
    fun `applies a single edit`() {
        val text = "let width = 10;"
        assertEquals("let width = 20;", QuickFixEdits.apply(text, listOf(QuickFixEdit(12, 14, "10", "20"))))
    }

    @Test
    fun `applies multiple edits without shifting earlier offsets`() {
        val text = "a.b.c"
        val edits = listOf(QuickFixEdit(0, 1, "a", "x"), QuickFixEdit(4, 5, "c", "z"))
        assertEquals("x.b.z", QuickFixEdits.apply(text, edits))
    }

    @Test
    fun `rejects overlapping ranges`() {
        val text = "abcdef"
        val edits = listOf(QuickFixEdit(0, 3, "abc", "x"), QuickFixEdit(2, 4, "cd", "y"))
        assertThrows(IllegalArgumentException::class.java) { QuickFixEdits.validate(text, edits) }
    }

    @Test
    fun `rejects stale expected text`() {
        assertThrows(IllegalArgumentException::class.java) {
            QuickFixEdits.apply("let width = 11;", listOf(QuickFixEdit(12, 14, "10", "20")))
        }
    }

    @Test
    fun `rejects out of range and empty plans`() {
        assertThrows(IllegalArgumentException::class.java) {
            QuickFixEdits.validate("abc", listOf(QuickFixEdit(2, 9, "c", "x")))
        }
        assertThrows(IllegalArgumentException::class.java) { QuickFixEdits.validate("abc", emptyList()) }
    }
}
