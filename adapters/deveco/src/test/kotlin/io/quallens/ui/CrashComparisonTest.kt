package io.quallens.ui

import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class CrashComparisonTest {
    @Test fun `late result cannot replace a different report or source generation`() {
        val original = CrashComparisonIdentity("fault-1", 1, 3, 5)
        assertTrue(original.accepts("fault-1", 1, 3, 5))
        assertFalse(original.accepts("fault-2", 1, 3, 5))
        assertFalse(original.accepts("fault-1", 2, 3, 5))
        assertFalse(original.accepts("fault-1", 1, 4, 5))
        assertFalse(original.accepts("fault-1", 1, 3, 6))
    }
}
