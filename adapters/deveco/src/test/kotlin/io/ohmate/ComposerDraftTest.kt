package io.ohmate

import io.ohmate.ui.ComposerDraft
import io.ohmate.ui.TaskCommand
import org.junit.Test
import kotlin.test.*

class ComposerDraftTest {
    @Test fun `移除文件标签同时移除提交引用而保留命令`() {
        val draft = ComposerDraft()
        draft.selectCommand("/scan current")
        draft.selectFile("entry/My Card.ets")
        assertEquals("entry/My Card.ets", TaskCommand.parse(draft.submission("")).file)
        draft.removeFile()
        assertNull(TaskCommand.parse(draft.submission("")).file)
        assertEquals("scan-current", TaskCommand.parse(draft.submission("")).action)
    }

    @Test fun `清空和重新选择命令不带入旧文件`() {
        val draft = ComposerDraft()
        draft.selectCommand("/scan current")
        draft.selectFile("entry/Old.ets")
        draft.clear()
        assertNull(draft.file)
        assertNull(draft.command)
        assertFails { TaskCommand.parse(draft.submission("")) }
        draft.selectCommand("/docs")
        assertEquals("docs", TaskCommand.parse(draft.submission("")).action)
    }

    @Test fun `手写命令优先且自由文本不会变成shell命令`() {
        val draft = ComposerDraft()
        draft.selectCommand("/scan current")
        assertEquals("docs", TaskCommand.parse(draft.submission("/docs")).action)
        assertFails { TaskCommand.parse(draft.submission("rm -rf /")) }
        assertFails { draft.selectFile("../outside.ets") }
        assertFails { draft.selectCommand("/shell") }
    }
    @Test fun `移除手写文件引用也清除原始输入且普通文字不被删除`() {
        assertEquals("/scan current", TaskCommand.withoutReference("/scan current @\"entry/My Card.ets\""))
        assertEquals("/docs", TaskCommand.withoutReference("/docs @entry/math.ets"))
        assertEquals("普通 @ 提示", TaskCommand.withoutReference("普通 @ 提示"))
        assertNull(TaskCommand.referencePath("/scan @../outside.ets"))
    }
}
