package io.quallens.ui

import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test

class CrashComparisonTest {
    @Test fun `planned evidence distinguishes unknown zero and confirmed requests`() {
        assertEquals("计划证据（请求次数未知）", comparisonEvidenceLabel(null, true))
        assertEquals("计划证据（未请求）", comparisonEvidenceLabel(0, true))
        assertEquals("Request evidence", comparisonEvidenceLabel(1, false))
    }
    @Test fun `late result cannot replace a different report or source generation`() {
        val original = CrashComparisonIdentity("fault-1", 1, 3, 5)
        assertTrue(original.accepts("fault-1", 1, 3, 5))
        assertFalse(original.accepts("fault-2", 1, 3, 5))
        assertFalse(original.accepts("fault-1", 2, 3, 5))
        assertFalse(original.accepts("fault-1", 1, 4, 5))
        assertFalse(original.accepts("fault-1", 1, 3, 6))
    }
}
