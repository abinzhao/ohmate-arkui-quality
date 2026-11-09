package io.quallens.ui

import java.awt.Container
import java.awt.Dimension
import java.awt.FlowLayout
import javax.swing.JViewport

/** 工具窗口变窄时按实际宽度计算行高，避免 FlowLayout 换行后被首行高度裁切。 */
class WrapLayout(private val widthLimit: Int? = null) : FlowLayout(LEFT, 4, 4) {
    override fun preferredLayoutSize(target: Container): Dimension = synchronized(target.treeLock) {
        val insets = target.insets
        // BoxLayout 在子组件尺寸更新前查询首选高度；使用视口当前宽度，避免读取旧行宽。
        val viewportWidth = WorkbenchStyles.viewportSpan(target)?.minus(hgap * 2)
            ?: ((target.width.takeIf { it > 0 } ?: target.parent?.width?.takeIf { it > 0 } ?: 420) -
                insets.left - insets.right - hgap * 2)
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
    override fun layoutContainer(target: Container) {
        super.layoutContainer(target)
        synchronized(target.treeLock) {
            // 窄窗口或字号放大时单项可能宽于整行；收窄到行宽，按钮文字以省略号截断，完整文字保留在提示中。
            val limit = target.width - target.insets.right - hgap
            target.components.filter { it.isVisible && it.x + it.width > limit }
                .forEach { it.setSize((limit - it.x).coerceAtLeast(0), it.height) }
        }
    }
}
