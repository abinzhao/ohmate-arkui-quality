package io.quallens.ui

import com.intellij.openapi.util.IconLoader
import com.intellij.icons.AllIcons
import com.intellij.util.ui.JBUI
import java.awt.AlphaComposite
import java.awt.Color
import java.awt.Component
import java.awt.Graphics
import java.awt.image.BufferedImage
import javax.swing.Icon

/** 随缩放实时取尺寸；所有图形随插件离线分发。着色在绘制时读取颜色，跟随宿主主题切换。 */
object WorkbenchIcons {
    fun get(name: String, size: Int = 15, tint: Color? = null): Icon {
        val source = when (name) {
            "close" -> AllIcons.Actions.Close
            "chevron" -> AllIcons.General.ChevronDown
            else -> IconLoader.getIcon("/icons/$name.svg", WorkbenchIcons::class.java)
        }
        return object : Icon {
            override fun getIconWidth() = JBUI.scale(size)
            override fun getIconHeight() = JBUI.scale(size)
            override fun paintIcon(c: Component?, g: Graphics, x: Int, y: Int) {
                val copy = g.create() as java.awt.Graphics2D
                copy.translate(x, y)
                if (tint == null) {
                    copy.scale(iconWidth.toDouble() / source.iconWidth, iconHeight.toDouble() / source.iconHeight)
                    source.paintIcon(c, copy, 0, 0); copy.dispose(); return
                }
                // Paint the vector once at device size, then replace its colour with the current theme token.
                val scale = copy.transform.scaleX.coerceAtLeast(1.0)
                val width = (iconWidth * scale).toInt().coerceAtLeast(1); val height = (iconHeight * scale).toInt().coerceAtLeast(1)
                val image = BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB)
                val layer = image.createGraphics()
                layer.scale(width.toDouble() / source.iconWidth, height.toDouble() / source.iconHeight)
                source.paintIcon(c, layer, 0, 0)
                layer.transform = java.awt.geom.AffineTransform()
                layer.composite = AlphaComposite.SrcIn; layer.color = tint; layer.fillRect(0, 0, width, height); layer.dispose()
                copy.drawImage(image, 0, 0, iconWidth, iconHeight, null); copy.dispose()
            }
        }
    }
}
