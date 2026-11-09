package io.quallens.quickfix

/** 预览、执行、撤销和回归共用同一组纯文本编辑规则。 */
data class QuickFixEdit(val start: Int, val end: Int, val expectedText: String, val newText: String)

object QuickFixEdits {
    /** 先完整校验，再从后向前写入；任一处过期或重叠都不产生部分修改。 */
    fun apply(text: String, edits: List<QuickFixEdit>): String {
        validate(text, edits)
        var result = text
        for (edit in edits.sortedByDescending { it.start }) {
            result = result.substring(0, edit.start) + edit.newText + result.substring(edit.end)
        }
        return result
    }

    fun validate(text: String, edits: List<QuickFixEdit>) {
        require(edits.isNotEmpty()) { "修复计划为空" }
        var previousEnd = -1
        for (edit in edits.sortedBy { it.start }) {
            require(edit.start >= 0 && edit.end >= edit.start && edit.end <= text.length) { "修复范围无效" }
            require(edit.start >= previousEnd) { "修复范围重叠" }
            require(text.substring(edit.start, edit.end) == edit.expectedText) { "源码已变化，请重新检查" }
            previousEnd = edit.end
        }
    }
}
