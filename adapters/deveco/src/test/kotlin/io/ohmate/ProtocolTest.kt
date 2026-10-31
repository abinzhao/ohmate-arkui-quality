package io.ohmate

import io.ohmate.bridge.Protocol
import org.junit.Test
import kotlin.test.*

class ProtocolTest {
    @Test fun `原始文本哈希与TypeScript fixture一致`() {
        assertEquals("aaa697b842c3524351ee913227e6ffe0911a5648b10e41070cd672243bf7b19d", Protocol.hash("中文😀\r\n"))
    }
    @Test fun `取消终态不接受完成`() {
        assertFalse(Protocol.canTransition("cancelled", "completed"))
        assertTrue(Protocol.canTransition("queued", "running"))
    }
    @Test fun `协议未知主版本被拒绝`() {
        assertFails { Protocol.parse("""{"schemaVersion":"2.0","requestId":"x","messageType":"cancel"}""") }
        assertEquals("x", Protocol.parse("""{"schemaVersion":"1.0","requestId":"x","messageType":"cancel"}""").get("requestId").asString)
    }
}
