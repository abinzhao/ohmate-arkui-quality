package io.ohmate

import io.ohmate.ui.TaskCommand
import io.ohmate.service.OhmatePreferences
import org.junit.Test
import kotlin.test.*

class CommandTest {
    @Test fun `文件引用随命令保留且子页面命令可导航`() {
        assertEquals("scan-current", TaskCommand.parse("/scan current @\"entry/src/main/ets/components/My Card.ets\"").action)
        assertEquals("docs", TaskCommand.parse("/docs @entry/src/main/ets/utils/math.ets").action)
        assertEquals("settings", TaskCommand.parse("/settings").action)
        assertEquals("memory", TaskCommand.parse("/memory").action)
        assertEquals("rules", TaskCommand.parse("/rules").action)
        assertFails { TaskCommand.parse("/scan current @../outside.ets") }
        assertFails { TaskCommand.parse("/docs @/etc/passwd") }
        assertFails { TaskCommand.parse("/docs @file.ets unexpected") }
    }
    @Test fun `多模型及记忆规则完整保存且无效活动模型被拒绝`() {
        val gson = com.google.gson.Gson()
        val state = gson.fromJson("""{"nodePath":"","endpoint":"","model":"","automatic":true,"product":"",
            "models":[{"id":"one","name":"快速分析","endpoint":"http://127.0.0.1:8080/v1","model":"qwen"},
                      {"id":"two","name":"深入分析","endpoint":"http://127.0.0.1:8081/v1","model":"local"}],
            "activeModelId":"two","memory":"使用V2","rules":"建议附验证步骤","memoryEnabled":true,"rulesEnabled":true}""",
            OhmatePreferences.Options::class.java)
        val preferences = OhmatePreferences()
        preferences.loadState(state)
        val stored = gson.toJsonTree(preferences.state).asJsonObject
        assertEquals(2, stored.getAsJsonArray("models")?.size(), "多个模型不能丢失")
        assertEquals("使用V2", stored.get("memory")?.asString)
        assertEquals("建议附验证步骤", stored.get("rules")?.asString)
        stored.addProperty("activeModelId", "missing")
        assertFails { preferences.loadState(gson.fromJson(stored, OhmatePreferences.Options::class.java)) }
    }
    @Test fun `旧模型迁移不丢配置且可停用模型和隔离草稿`() {
        val preferences = OhmatePreferences()
        preferences.loadState(OhmatePreferences.Options(endpoint = "http://127.0.0.1:8080/v1", model = "legacy-local"))
        val state = preferences.state
        assertEquals("legacy", state.activeModelId)
        assertEquals("legacy-local", state.activeModel()?.model)
        val draft = state.detached()
        draft.models[0].name = "changed"
        assertEquals("legacy-local", state.models[0].name)
        preferences.loadState(state.copy(activeModelId = ""))
        assertNull(preferences.state.activeModel())
        assertEquals("", preferences.state.endpoint)
        assertFails { preferences.loadState(preferences.state.copy(memory = "a".repeat(16385))) }
        assertFails { preferences.loadState(preferences.state.copy(rules = "\u0000")) }
    }
    @Test fun `符号补全跟随光标且不会把路径和普通文字当命令`() {
        assertEquals("/", TaskCommand.completion("/", 1)?.symbol.toString())
        assertEquals("scan ", TaskCommand.completion("/scan ", 6)?.query)
        assertEquals("entry/components/", TaskCommand.completion("/docs @entry/components/", 24)?.query)
        assertNull(TaskCommand.completion("src/main/ets", 12))
        assertNull(TaskCommand.completion("普通文字", 4))
        assertEquals("file.ets", TaskCommand.parse("/docs @file.ets").file)
    }
    @Test fun `声明命令和普通问答路由分开且不执行未知命令`() {
        assertEquals("scan-current", TaskCommand.parse("/scan current").action)
        assertEquals("docs", TaskCommand.parse("/docs").action)
        assertEquals("context", TaskCommand.parse("/context").action)
        assertEquals("integration", TaskCommand.parse("/integration").action)
        assertEquals("build", TaskCommand.parse("/build").action)
        assertEquals("crash", TaskCommand.parse("/crash").action)
        assertFails { TaskCommand.parse("/shell rm") }
        assertFails { TaskCommand.parse("/scan current unexpected") }
        assertEquals("agent", TaskCommand.parse("帮助我修改所有文件").action)
        assertEquals("分析报错", TaskCommand.parse("/ask 分析报错").prompt)
        assertFails { TaskCommand.parse(" ") }
    }
    @Test fun `TRAE实验通道默认关闭且只能显式选择启用的通道`() {
        val defaults = OhmatePreferences.Options()
        assertFalse(defaults.traeEnabled)
        assertFails { OhmatePreferences.validate(defaults.copy(activeModelId = "trae-cli")) }
        OhmatePreferences.validate(defaults.copy(activeModelId = "trae-cli", traeEnabled = true))
        assertFails { OhmatePreferences.validate(defaults.copy(traePath = "trae-cli")) }
        assertFails { OhmatePreferences.validate(defaults.copy(traeModel = "bad\nmodel")) }
    }
    @Test fun `结构化阅读对脚本链接和源文本完整转义`() {
        val html = TaskCommand.markdown("# 标题\n\n- <script>alert(1)</script>\n\n[link](file:///secret)")
        assertTrue(html.contains("<h2>标题</h2>"))
        assertTrue(html.contains("&lt;script&gt;"))
        assertFalse(html.contains("<script>"))
        assertFalse(html.contains("href"))
    }
    @Test fun `模型配置只接受明确数字回环并拒绝认证和URL查询`() {
        OhmatePreferences.validate("", "http://127.0.0.1:11434/v1", "local")
        OhmatePreferences.validate("/opt/tools/node", "http://[::1]:8080/v1", "local")
        assertFails { OhmatePreferences.validate("node", "", "") }
        assertFails { OhmatePreferences.validate("", "https://example.org/v1", "local") }
        assertFails { OhmatePreferences.validate("", "http://127.0.0.1.example.org/v1", "local") }
        assertFails { OhmatePreferences.validate("", "http://user:pass@127.0.0.1/v1", "local") }
        assertFails { OhmatePreferences.validate("", "http://127.0.0.1/v1?secret=value", "local") }
    }
    @Test fun `阅读空行只分段且未闭合代码仍安全显示`() {
        val html = TaskCommand.markdown("第一段\n连续行\n\n\n第二段\n```ets\n<script>\n")
        assertFalse(html.contains("&nbsp;"), "空行不能生成额外空白段落")
        assertTrue(html.contains("第一段<br>连续行"))
        assertTrue(html.contains("&lt;script&gt;"))
        assertTrue(html.contains("</pre>"))
    }
}
