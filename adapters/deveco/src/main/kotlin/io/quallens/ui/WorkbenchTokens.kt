package io.quallens.ui

import com.intellij.ui.JBColor
import java.awt.Color
import javax.swing.UIManager

/**
 * 主题判定：跟随宿主深浅色，并在高对比 LAF（或测试属性）下切换到高对比语义色。
 * 宿主主题切换由 ThemeColor 动态解析，避免页面持有旧色值。
 */
object WorkbenchTheme {
    fun isHighContrast(): Boolean = runCatching {
        UIManager.getBoolean("quallens.highContrast") ||
            System.getProperty("quallens.highContrast") == "true" ||
            UIManager.getLookAndFeel()?.name?.contains("High Contrast", ignoreCase = true) == true ||
            UIManager.getLookAndFeel()?.javaClass?.name?.contains("HighContrast", ignoreCase = true) == true
    }.getOrDefault(false)
}

/** 语义色：同一对象在浅色、深色与高对比之间动态解析，页面不需要重建。 */
internal class ThemeColor(private val light: Int, private val dark: Int, private val contrast: Int) :
    Color((0xFF000000.toInt()) or (light and 0xFFFFFF), true) {
    private fun opaque(value: Int): Int = if (value ushr 24 == 0) value or 0xFF000000.toInt() else value
    private fun active(): Int = opaque(when {
        WorkbenchTheme.isHighContrast() -> contrast
        JBColor.isBright() -> light
        else -> dark
    })
    override fun getRGB(): Int = active()
    override fun getRed(): Int = (active() shr 16) and 0xFF
    override fun getGreen(): Int = (active() shr 8) and 0xFF
    override fun getBlue(): Int = active() and 0xFF
    override fun getAlpha(): Int = (active() ushr 24) and 0xFF
}

/**
 * 冷白/蓝灰语义色（对应 M3 高保真令牌）；JBColor 跟随宿主深浅色，高对比由 [WorkbenchTheme] 切换。
 * 颜色只在 WorkbenchTokens 维护，页面不得散落硬编码色值。
 */
object WorkbenchTokens {
    private fun token(light: Int, dark: Int, contrast: Int): Color = ThemeColor(light, dark, contrast)

    val canvas = token(0xEDF1F7, 0x0C121A, 0x03060A)
    val surface = token(0xFFFFFF, 0x151E2C, 0x0A1017)
    val input = token(0xFFFFFF, 0x151E2C, 0x0A1017)
    /** 输入控件与阅读区的深底表面，比卡片更深一阶。 */
    val field = token(0xFFFFFF, 0x121B28, 0x0A1017)
    /** 侧栏与目录区域的浅一阶表面。 */
    val pane = token(0xF8FAFD, 0x0E1622, 0x050B12)
    val card = token(0xF6F8FC, 0x1A2535, 0x111A25)
    val history = token(0xEDF1F7, 0x0C121A, 0x03060A)
    val elevated = token(0xF6F8FC, 0x1A2535, 0x111A25)
    val hover = token(0xE7EEF9, 0x223148, 0x0D2B4B)
    val line = token(0xD7E0EB, 0x2B3A50, 0x9FB8D6)
    val strongLine = token(0xC1CEDD, 0x3D4F6A, 0xC7D9EF)
    val text = token(0x172033, 0xEEF4FC, 0xFFFFFF)
    val muted = token(0x4D5C70, 0xA8B8CC, 0xE6EEF9)
    val tertiary = token(0x5A6980, 0x93A7C0, 0xD0DCEC)
    val accent = token(0x2559C9, 0x8DBBFF, 0xB9DCFF)
    /** 强调色上的前景：深色主题的浅蓝强调色必须配深色文字，避免白字低对比度。 */
    val onAccent = token(0xFFFFFF, 0x06111F, 0x000000)
    val primaryFill = token(0x245CC5, 0xA9CCFF, 0xFFFFFF)
    val primaryHover = token(0x1C49AE, 0xAFD2FF, 0xDCF0FF)
    val selection = token(0xEBF2FF, 0x1A3150, 0x0D2B4B)
    val danger = token(0xA81F30, 0xFFB0BC, 0xFFC0C7)
    val warning = token(0x7A4800, 0xF4CF8A, 0xFFE09A)
    val success = token(0x0E6540, 0x8FE3B8, 0xB4FFD8)
    val diffRemoved = token(0xFDECEF, 0x3B1C23, 0x2B0A11)
    val diffAdded = token(0xE8F7EF, 0x123428, 0x062016)
    val info = token(0x4D5C70, 0xA8B8CC, 0xE6EEF9)
    /** 首页任务图标底色。 */
    val blue = token(0x2F6DF6, 0x8AB2FF, 0xB9DCFF)
    val red = token(0xD95F5F, 0xF08B8B, 0xFFC0C7)
    val violet = token(0x7757E8, 0xB3A1FF, 0xD5C8FF)
    val teal = token(0x1A8F7D, 0x71C9B0, 0xB4FFD8)
    val amber = token(0xB7791F, 0xE0B56D, 0xFFE09A)
    /** 原生工具窗标题栏图标色，与宿主新 UI 图标保持同一明度。 */
    val headerIcon = token(0x6C707E, 0xCED0D6, 0xFFFFFF)
    val shadow = token(0x0C192C4C, 0x22000000, 0x00000000)
    /** 窄宽度断点：低于此值时卡片网格改为单列，避免内容被挤压。 */
    const val narrowWidth = 320
    const val minimumWidth = 260
    const val contentWidth = 1200
    const val settingsWidth = 1240
    const val homeTaskMinWidth = 310
    const val reportStatMinWidth = 170
    const val reportStatFourColumnsWidth = 760
    const val settingsNavWidth = 136
    const val settingsNavGutter = 16
    const val settingsSideNavEnter = 860
    const val settingsSideNavExit = 780
}
