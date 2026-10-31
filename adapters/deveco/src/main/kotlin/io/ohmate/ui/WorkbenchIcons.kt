package io.ohmate.ui

import com.intellij.openapi.util.IconLoader
import com.intellij.icons.AllIcons
import com.intellij.util.IconUtil
import com.intellij.util.ui.JBUI
import java.awt.Component
import java.awt.Graphics
import javax.swing.Icon

/** 随缩放实时取尺寸；所有图形随插件离线分发。 */
object WorkbenchIcons {
    fun get(name: String, size: Int = 15): Icon {
        val source = when (name) {
            "back" -> AllIcons.Actions.Back
            "add" -> AllIcons.General.Add
            "settings" -> AllIcons.General.Settings
            "document" -> AllIcons.FileTypes.Any_type
            "close" -> AllIcons.Actions.Close
            "chevron" -> AllIcons.General.ChevronDown
            "send" -> IconUtil.colorize(AllIcons.Actions.MoveUp, java.awt.Color.WHITE, false, false)
            else -> IconLoader.getIcon("/icons/$name.svg", WorkbenchIcons::class.java)
        }
        return object : Icon {
            override fun getIconWidth() = JBUI.scale(size)
            override fun getIconHeight() = JBUI.scale(size)
            override fun paintIcon(c: Component?, g: Graphics, x: Int, y: Int) {
                val copy = g.create() as java.awt.Graphics2D
                copy.translate(x, y)
                copy.scale(iconWidth.toDouble() / source.iconWidth, iconHeight.toDouble() / source.iconHeight)
                source.paintIcon(c, copy, 0, 0); copy.dispose()
            }
        }
    }
}
