package io.quallens.ui

import com.intellij.util.ui.JBUI
import com.intellij.util.ui.UIUtil
import java.awt.Font

/**
 * 五级排版：display / title / body / meta / caption。
 * 字号随宿主字体缩放，不写死像素；页面只按角色取字。
 */
object WorkbenchTypography {
    const val display = 19f
    const val title = 15f
    const val body = 13f
    const val meta = 11.5f
    const val caption = 10.5f

    fun font(size: Float = body, bold: Boolean = false): Font {
        val base = UIUtil.getLabelFont()
        return base.deriveFont(if (bold) Font.BOLD else Font.PLAIN,
            maxOf(JBUI.scale(10f), base.size2D + JBUI.scale(size - body)))
    }

    fun display(bold: Boolean = true): Font = font(display, bold)
    fun title(bold: Boolean = true): Font = font(title, bold)
    fun meta(bold: Boolean = false): Font = font(meta, bold)
    fun caption(bold: Boolean = false): Font = font(caption, bold)
}
