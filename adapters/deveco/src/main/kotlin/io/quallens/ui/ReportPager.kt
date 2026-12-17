package io.quallens.ui

import javax.swing.JPanel

/** 分页只约束 Swing 投影；原始报告与导出仍使用完整数据。 */
internal class ReportPager(id: String, private val pageSize: Int = 25, private val changed: () -> Unit) :
    JPanel(WrapLayout()) {
    private var page = 0
    private var total = 0
    private val previous = WorkbenchStyles.button(WorkbenchText.text("上一页", "Previous"), "$id-previous") {
        jump(page - 1)
    }
    private val next = WorkbenchStyles.button(WorkbenchText.text("下一页", "Next"), "$id-next") {
        jump(page + 1)
    }
    private val label = WorkbenchStyles.label("", -2).apply { name = "$id-count" }
    private val last get() = ((total - 1) / pageSize).coerceAtLeast(0)
    private val start get() = page * pageSize

    init {
        isOpaque = false; name = id
        add(previous); add(label); add(next)
        update(0)
    }

    fun update(size: Int, reset: Boolean = false, anchor: Int = -1) {
        total = size
        page = (if (anchor >= 0) anchor / pageSize else if (reset) 0 else page).coerceIn(0, last)
        isVisible = last > 0
        previous.isEnabled = page > 0; next.isEnabled = page < last
        label.text = WorkbenchText.text("第 ${page + 1} / ${last + 1} 页 · 共 $total 项", "Page ${page + 1} / ${last + 1} · $total items")
        label.accessibleContext.accessibleName = label.text
    }

    private fun jump(target: Int) {
        if (target !in 0..last) return
        page = target
        update(total)
        changed()
    }

    fun <T> visible(items: List<T>): List<T> = items.subList(start, minOf(items.size, start + pageSize))
    fun localIndex(index: Int): Int = index - start
}
