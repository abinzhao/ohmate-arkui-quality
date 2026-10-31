package io.ohmate.ui

import java.awt.Container
import java.awt.Dimension
import java.awt.FlowLayout
import javax.swing.JViewport

/** 工具窗口变窄时按实际宽度计算行高，避免 FlowLayout 换行后被首行高度裁切。 */
class WrapLayout(private val widthLimit: Int? = null) : FlowLayout(LEFT, 4, 4) {
    override fun preferredLayoutSize(target: Container): Dimension = synchronized(target.treeLock) {
        val insets = target.insets
        // BoxLayout 在子组件尺寸更新前查询首选高度；使用视口当前宽度，避免读取旧行宽。
        var ancestor: Container? = target
        var padding = 0
        while (ancestor != null && ancestor !is JViewport) {
            val paddingInsets = if (ancestor is WorkbenchScrollPanel) ancestor.measurementInsets() else ancestor.insets
            padding += paddingInsets.left + paddingInsets.right
            ancestor = ancestor.parent
        }
        val viewportWidth = if (ancestor is JViewport && ancestor.extentSize.width > 0)
            ancestor.extentSize.width - padding - hgap * 2
        else (target.width.takeIf { it > 0 } ?: target.parent?.width?.takeIf { it > 0 } ?: 420) -
            insets.left - insets.right - hgap * 2
        // A centered group may be narrower than its viewport; measure the same width used for layout.
        val width = widthLimit?.let {
            minOf(viewportWidth, com.intellij.util.ui.JBUI.scale(it) - insets.left - insets.right - hgap * 2)
        } ?: viewportWidth
        var rowWidth = 0
        var rowHeight = 0
        var height = vgap
        var maxWidth = 0
        target.components.filter { it.isVisible }.forEach { component ->
            val size = component.preferredSize
            if (rowWidth > 0 && rowWidth + hgap + size.width > width) {
                maxWidth = maxOf(maxWidth, rowWidth); height += rowHeight + vgap; rowWidth = 0; rowHeight = 0
            }
            if (rowWidth > 0) rowWidth += hgap
            rowWidth += size.width; rowHeight = maxOf(rowHeight, size.height)
        }
        Dimension(maxOf(maxWidth, rowWidth) + insets.left + insets.right + hgap * 2,
            height + rowHeight + vgap + insets.top + insets.bottom)
    }
}
