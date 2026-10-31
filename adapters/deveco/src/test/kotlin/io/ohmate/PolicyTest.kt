package io.ohmate

import io.ohmate.service.QualityPolicy
import org.junit.Test
import kotlin.test.*

class PolicyTest {
    @Test fun `提交默认提示显式阻断覆盖不完整失败和未检查`() {
        assertFalse(QualityPolicy.blocks("advisory", false, 1))
        assertTrue(QualityPolicy.blocks("block", false, 0))
        assertTrue(QualityPolicy.blocks("block", true, 1))
        assertFalse(QualityPolicy.blocks("block", true, 0))
    }
}
