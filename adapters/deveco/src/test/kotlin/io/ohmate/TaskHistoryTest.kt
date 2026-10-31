package io.ohmate

import io.ohmate.service.QualityTask
import io.ohmate.service.TaskHistory
import org.junit.Test
import kotlin.test.*

class TaskHistoryTest {
    @Test fun `所有类型的终态历史有界且运行中任务不会丢失`() {
        val history = TaskHistory()
        val active = QualityTask("active", false, "build").apply { transition("running") }
        history.add(active)
        repeat(150) { n ->
            history.add(QualityTask("context-$n", false, "context").apply { transition("running"); transition("completed") })
        }
        assertEquals(100, history.size)
        assertTrue(history.contains(active))
        assertFalse(history.any { it.label == "context-0" })
        assertEquals("context-149", history.last().label)
        active.transition("cancelled")
        repeat(100) { history.add(QualityTask("export", false, "export").apply { transition("failed") }) }
        assertEquals(100, history.size)
        assertFalse(history.contains(active))
    }
}
