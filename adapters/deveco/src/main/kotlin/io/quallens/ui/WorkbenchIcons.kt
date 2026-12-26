package io.quallens.ui

import com.intellij.icons.AllIcons
import com.intellij.openapi.util.IconLoader
import com.intellij.ui.JBColor
import com.intellij.util.ui.JBUI
import java.awt.AlphaComposite
import java.awt.Color
import java.awt.Component
import java.awt.Graphics
import java.awt.Graphics2D
import java.awt.geom.AffineTransform
import java.awt.image.BufferedImage
import javax.swing.Icon
import javax.swing.LookAndFeel
import javax.swing.UIManager

/** 随缩放实时取尺寸；所有图形随插件离线分发。着色在绘制时读取颜色，跟随宿主主题切换。 */
object WorkbenchIcons {
    private data class TintedRaster(val image: BufferedImage, val argb: Int, val lookAndFeel: LookAndFeel?, val bright: Boolean)

    fun get(name: String, size: Int = 15, tint: Color? = null): Icon {
        val source = when (name) {
            "close" -> AllIcons.Actions.Close
            "chevron" -> AllIcons.General.ChevronDown
            else -> IconLoader.getIcon("/icons/$name.svg", WorkbenchIcons::class.java)
        }
        return object : Icon {
            // 仅保留最近一次的着色结果；换主题或显示器后按当前颜色和设备像素重新生成。
            @Volatile private var raster: TintedRaster? = null

            override fun getIconWidth() = JBUI.scale(size)
            override fun getIconHeight() = JBUI.scale(size)
            override fun paintIcon(c: Component?, g: Graphics, x: Int, y: Int) {
                val logicalWidth = iconWidth
                val logicalHeight = iconHeight
                if (tint == null) {
                    val copy = g.create() as Graphics2D
                    try {
                        copy.translate(x, y)
                        copy.scale(logicalWidth.toDouble() / source.iconWidth, logicalHeight.toDouble() / source.iconHeight)
                        source.paintIcon(c, copy, 0, 0)
                    } finally {
                        copy.dispose()
                    }
                    return
                }
                val scale = (g as Graphics2D).transform.scaleX.coerceAtLeast(1.0)
                val width = (logicalWidth * scale).toInt().coerceAtLeast(1)
                val height = (logicalHeight * scale).toInt().coerceAtLeast(1)
                val argb = tint.rgb
                val lookAndFeel = UIManager.getLookAndFeel()
                val bright = JBColor.isBright()
                val cached = raster
                val image = if (cached != null && cached.image.width == width && cached.image.height == height &&
                    cached.argb == argb && cached.lookAndFeel === lookAndFeel && cached.bright == bright) {
                    cached.image
                } else {
                    renderTinted(source, c, width, height, argb).also {
                        raster = TintedRaster(it, argb, lookAndFeel, bright)
                    }
                }
                g.drawImage(image, x, y, logicalWidth, logicalHeight, null)
            }
        }
    }

    private fun renderTinted(source: Icon, c: Component?, width: Int, height: Int, argb: Int): BufferedImage {
        val image = BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB)
        val layer = image.createGraphics()
        try {
            layer.scale(width.toDouble() / source.iconWidth, height.toDouble() / source.iconHeight)
            source.paintIcon(c, layer, 0, 0)
            layer.transform = AffineTransform()
            layer.composite = AlphaComposite.SrcIn
            layer.color = Color(argb, true)
            layer.fillRect(0, 0, width, height)
        } finally {
            layer.dispose()
        }
        return image
    }
}
