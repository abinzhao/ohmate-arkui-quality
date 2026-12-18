package io.quallens.ui

import com.intellij.util.ui.JBUI
import java.awt.Color

/**
 * 工作台几何口径：圆角、间距、控件高度、发丝线与层级（与 M3 高保真令牌一致）。
 * 全部动态读取宿主缩放；页面只引用这里的 token，不再散落魔法数。
 */
object WorkbenchMetrics {
    const val radiusSmallValue = 6
    const val radiusControlValue = 8
    const val radiusCardValue = 12
    const val radiusBubbleValue = 14
    const val radiusPanelValue = 16
    const val radiusSheetValue = 20

    val radiusSmall: Int get() = JBUI.scale(radiusSmallValue)
    val radiusControl: Int get() = JBUI.scale(radiusControlValue)
    val radiusCard: Int get() = JBUI.scale(radiusCardValue)
    val radiusBubble: Int get() = JBUI.scale(radiusBubbleValue)
    val radiusPanel: Int get() = JBUI.scale(radiusPanelValue)
    val radiusSheet: Int get() = JBUI.scale(radiusSheetValue)
    val radiusPill: Int get() = JBUI.scale(999)

    val spacing1: Int get() = JBUI.scale(4)
    val spacing2: Int get() = JBUI.scale(8)
    val spacing3: Int get() = JBUI.scale(12)
    val spacing4: Int get() = JBUI.scale(16)
    val spacing5: Int get() = JBUI.scale(24)

    val controlHeightCompact: Int get() = JBUI.scale(26)
    val controlHeightSmall: Int get() = JBUI.scale(30)
    val controlHeight: Int get() = JBUI.scale(34)
    val controlHeightLarge: Int get() = JBUI.scale(38)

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
