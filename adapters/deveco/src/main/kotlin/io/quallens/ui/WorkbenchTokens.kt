package io.quallens.ui

import com.intellij.ui.JBColor
import java.awt.Color

/**
 * 冷白/石墨语义色；JBColor 跟随宿主深浅色，尺寸由 JBUI 随宿主缩放。
 * 颜色只在 WorkbenchTokens 维护，页面不得散落硬编码色值。
 */
object WorkbenchTokens {
    val canvas = JBColor(Color(0xF7F8FA), Color(0x222428))
    val surface = JBColor(Color(0xFFFFFF), Color(0x1E2024))
    val input = surface
    val card = JBColor(Color(0xF1F3F6), Color(0x292C31))
    val history = canvas
    val elevated = card
    val hover = JBColor(Color(0xEDF1F7), Color(0x30343C))
    val line = JBColor(Color(0xE3E6EC), Color(0x31353C))
    val strongLine = JBColor(Color(0xD4D9E2), Color(0x3C414A))
    val text = JBColor(Color(0x24272E), Color(0xDFE2E8))
    val muted = JBColor(Color(0x5F6877), Color(0xA8B0BC))
    val tertiary = JBColor(Color(0x687181), Color(0x8F99A8))
    val accent = JBColor(Color(0x205BCC), Color(0x82AAFF))
    /** 强调色上的前景：深色主题的浅蓝强调色必须配深色文字，避免白字低对比度。 */
    val onAccent = JBColor(Color(0xFFFFFF), Color(0x11151C))
    val primaryFill = JBColor(Color(0x205BCC), Color(0x255ACA))
    val primaryHover = JBColor(Color(0x194AAE), Color(0x2864D8))
    val selection = JBColor(Color(0xE8F0FF), Color(0x26334A))
    val danger = JBColor(Color(0xC73535), Color(0xF08B8B))
    val warning = JBColor(Color(0x80520E), Color(0xE0B56D))
    val success = JBColor(Color(0x167365), Color(0x6FC9A1))
    val diffRemoved = JBColor(Color(0xFCEBEB), Color(0x3B282D))
    val diffAdded = JBColor(Color(0xE7F5EE), Color(0x213730))
    val info = JBColor(Color(0x536277), Color(0x9AA4B5))
    /** 首页五个任务图标底色，深色主题保持同色相。 */
    val blue = JBColor(Color(0x2F6DF6), Color(0x8AB2FF))
    val red = JBColor(Color(0xD95F5F), Color(0xF08B8B))
    val violet = JBColor(Color(0x7757E8), Color(0xB3A1FF))
    val teal = JBColor(Color(0x1A8F7D), Color(0x71C9B0))
    val amber = JBColor(Color(0xB7791F), Color(0xE0B56D))
    /** 原生工具窗标题栏图标色，与宿主新 UI 图标保持同一明度。 */
    val headerIcon = JBColor(Color(0x6C707E), Color(0xCED0D6))
    val shadow = JBColor(Color(0x19, 0x2C, 0x4C, 0x0C), Color(0, 0, 0, 0x22))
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
