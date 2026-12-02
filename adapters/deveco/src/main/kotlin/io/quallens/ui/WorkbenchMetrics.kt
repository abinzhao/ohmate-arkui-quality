package io.quallens.ui

import com.intellij.util.ui.JBUI
import java.awt.Color

/**
 * 工作台几何口径：圆角、间距、控件高度、发丝线与层级。
 * 页面只引用这里的 token，不再散落 `JBUI.scale(13f)` 之类的魔法数。
 */
object WorkbenchMetrics {
    val radiusSmall = JBUI.scale(4)
    val radiusControl = JBUI.scale(8)
    val radiusCard = JBUI.scale(12)
    val radiusPanel = JBUI.scale(16)
    val radiusSheet = JBUI.scale(20)
    val radiusPill = JBUI.scale(32)

    val spacing1 = JBUI.scale(4)
    val spacing2 = JBUI.scale(8)
    val spacing3 = JBUI.scale(12)
    val spacing4 = JBUI.scale(16)
    val spacing5 = JBUI.scale(24)

    val controlHeightCompact = JBUI.scale(24)
    val controlHeightSmall = JBUI.scale(28)
    val controlHeight = JBUI.scale(32)
    val controlHeightLarge = JBUI.scale(36)

    /** Swing 最小可绘制单位为 1px；中性分隔线不得用 2px 表达层级。 */
    const val hairline = 1

    /** 两级柔和阴影；同一表面不同时使用边框与阴影表达同一层级。 */
    val elevationLow: Color get() = WorkbenchTokens.shadow
    val elevationHigh: Color get() = WorkbenchTokens.shadow

    fun radius(value: Int): Int = JBUI.scale(value)
    fun space(value: Int): Int = JBUI.scale(value)
    /** 页面统一经由这里缩放；页面不再直接调用 JBUI.scale。 */
    fun px(value: Int): Int = JBUI.scale(value)
    fun px(value: Float): Float = JBUI.scale(value)

    fun inset() = JBUI.Borders.empty()
    fun inset(all: Int) = JBUI.Borders.empty(all)
    fun inset(vertical: Int, horizontal: Int) = JBUI.Borders.empty(vertical, horizontal)
    fun inset(top: Int, left: Int, bottom: Int, right: Int) = JBUI.Borders.empty(top, left, bottom, right)
}
