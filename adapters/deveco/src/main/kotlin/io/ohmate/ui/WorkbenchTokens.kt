package io.ohmate.ui

import com.intellij.ui.JBColor
import java.awt.Color

/** v05冷白/石墨语义色；JBColor跟随宿主，尺寸由JBUI随宿主缩放。 */
object WorkbenchTokens {
    val canvas = JBColor.namedColor("Panel.background", JBColor(Color.WHITE, Color(0x1E2024)))
    val surface = canvas
    val input = canvas
    val card = JBColor(Color(0xF4F5F7), Color(0x282B31))
    val history = card
    val elevated = JBColor(Color(0xEDF0F4), Color(0x30343C))
    val hover = JBColor(Color(0xEDF1F7), Color(0x30343C))
    val line = JBColor(Color(0xE8EAF0), Color(0x32353C))
    val strongLine = JBColor(Color(0xCDD2DD), Color(0x484E58))
    val text = JBColor.namedColor("Label.foreground", JBColor(Color(0x20232B), Color(0xEFF1F6)))
    val muted = JBColor.namedColor("Label.infoForeground", JBColor(Color(0x626A78), Color(0xA0A6B1)))
    val tertiary = JBColor(Color(0x717783), Color(0x9198A5))
    val accent = JBColor.namedColor("Link.activeForeground", JBColor(Color(0x2769E8), Color(0x82B0FF)))
    val primaryFill = JBColor(Color(0x2769E8), Color(0x3979F6))
    val primaryHover = JBColor(Color(0x205CD0), Color(0x4B89FF))
    val selection = JBColor(Color(0xEFF5FF), Color(0x25324A))
    val danger = JBColor(Color(0xB93838), Color(0xF07878))
    val warning = JBColor(Color(0x906A13), Color(0xDDBB70))
    val success = JBColor(Color(0x257C4F), Color(0x76BDA0))
    /** 原生工具窗标题栏图标色，与宿主新 UI 图标保持同一明度。 */
    val headerIcon = JBColor(Color(0x6C707E), Color(0xCED0D6))
    val shadow = JBColor(Color(0x19, 0x2C, 0x4C, 0x0C), Color(0, 0, 0, 0x22))
    const val historyBreakpoint = 800
    const val historyWidth = 180
    const val minimumWidth = 260
    const val contentWidth = 600
}
