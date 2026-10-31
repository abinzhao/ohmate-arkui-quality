package io.ohmate

import com.google.gson.JsonParser
import io.ohmate.bridge.Protocol
import io.ohmate.fix.SafeLocalQuickFix
import io.ohmate.service.InputIdentity
import org.junit.Test
import kotlin.test.*

class SafetyTest {
    @Test fun `文件重命名配置变化及同revision内容冲突都使输入失效`() {
        val identity = InputIdentity("file:///a.ets", "a.ets", 1, Protocol.hash("中文😀\r\n"), 0)
        assertTrue(identity.matches("file:///a.ets", "a.ets", 1, "中文😀\r\n", 0))
        assertFalse(identity.matches("file:///b.ets", "b.ets", 1, "中文😀\r\n", 0))
        assertFalse(identity.matches("file:///a.ets", "a.ets", 1, "中文😀\r\n", 1))
        assertFalse(identity.matches("file:///a.ets", "a.ets", 1, "其他", 0))
    }
    @Test fun `安全编辑保留UTF16换行并在任何冲突时整体拒绝`() {
        val text = "中文😀\r\n.width(80).width(80)"
        val start = text.lastIndexOf(".width")
        fun plan(hash: String = Protocol.hash(text), expected: String = ".width(80)", end: Int = text.length) =
            JsonParser.parseString("""{"contentHash":"$hash","edits":[{"start":$start,"end":$end,"expectedText":"$expected","newText":""}]}""").asJsonObject
        assertEquals("中文😀\r\n.width(80)", SafeLocalQuickFix.transform(text, plan()))
        assertFails { SafeLocalQuickFix.transform(text, plan(hash = "old")) }
        assertFails { SafeLocalQuickFix.transform(text, plan(expected = "changed")) }
        assertFails { SafeLocalQuickFix.transform(text, plan(end = text.length + 1)) }
        val overlap = plan().apply { getAsJsonArray("edits").add(getAsJsonArray("edits")[0].deepCopy()) }
        assertFails { SafeLocalQuickFix.transform(text, overlap) }
    }
}
