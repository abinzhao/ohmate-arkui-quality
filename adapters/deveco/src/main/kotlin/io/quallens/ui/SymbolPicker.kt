package io.quallens.ui

import com.intellij.util.ui.JBUI
import java.awt.BorderLayout
import java.awt.Component
import java.awt.Dimension
import java.nio.file.Files
import java.nio.file.Path
import javax.swing.Box
import javax.swing.BoxLayout
import javax.swing.JFileChooser
import javax.swing.JLabel
import javax.swing.JOptionPane
import javax.swing.JPanel
import javax.swing.JTextField

internal data class SymbolSelection(val map: String, val identity: String?, val nameCache: String?)

/** 只接受工程内的映射资料；选择后由 Core 重新核对构建清单，不在这里推断构建关系。 */
internal object SymbolPicker {
    fun choose(parent: Component, projectRoot: String): SymbolSelection? {
        val root = Path.of(projectRoot).toAbsolutePath().normalize()
        val map = row(parent, root, "SourceMap", "sourceMaps.json", required = true)
        val identity = row(parent, root, WorkbenchText.text("构建清单（可选）", "Build identity (optional)"),
            "build-info.json", required = false)
        val nameCache = row(parent, root, WorkbenchText.text("混淆名称缓存（可选）", "Name cache (optional)"),
            "nameCache.json", required = false)
        val panel = JPanel().apply {
            layout = BoxLayout(this, BoxLayout.Y_AXIS)
            border = JBUI.Borders.empty(10)
            add(map.panel); add(Box.createVerticalStrut(JBUI.scale(8)))
            add(identity.panel); add(Box.createVerticalStrut(JBUI.scale(8)))
            add(nameCache.panel); add(Box.createVerticalStrut(JBUI.scale(8)))
            add(JLabel("<html>映射与构建清单必须与故障构建一致；身份不一致时报告标为缺口，不使用猜测位置。<br/>" +
                "确认后重新分析同一份已导入日志。</html>").apply {
                font = WorkbenchStyles.font(9f); foreground = WorkbenchStyles.tertiary
            })
        }
        val title = WorkbenchText.text("还原崩溃位置", "Symbolize crash location")
        if (JOptionPane.showConfirmDialog(parent, panel, title,
                JOptionPane.OK_CANCEL_OPTION, JOptionPane.PLAIN_MESSAGE) != JOptionPane.OK_OPTION) return null
        val mapPath = relative(root, map.text.text)
        if (mapPath == null) {
            JOptionPane.showMessageDialog(parent, WorkbenchText.text("请选择工程内存在的 SourceMap 文件。",
                "Choose an existing SourceMap inside the project."), title, JOptionPane.WARNING_MESSAGE)
            return null
        }
        return SymbolSelection(mapPath, relative(root, identity.text.text), relative(root, nameCache.text.text))
    }

    private class Row(val panel: JPanel, val text: JTextField)

    private fun row(parent: Component, root: Path, label: String, initial: String, required: Boolean): Row {
        val text = JTextField().apply {
            name = "quallens.symbol-$initial"
            minimumSize = Dimension(0, 28)
            accessibleContext.accessibleName = label
        }
        val browse = WorkbenchStyles.button(WorkbenchText.text("选择…", "Choose…"), "quallens.symbol-browse-$initial") {
            val chooser = JFileChooser(root.toFile()).apply { fileSelectionMode = JFileChooser.FILES_ONLY }
            if (chooser.showOpenDialog(parent) == JFileChooser.APPROVE_OPTION) {
                val selected = chooser.selectedFile.toPath().toAbsolutePath().normalize()
                val relative = runCatching { root.relativize(selected).toString().replace('\\', '/') }.getOrNull()
                text.text = if (relative == null || relative.startsWith("..")) "" else relative
            }
        }
        val panel = JPanel(BorderLayout(0, JBUI.scale(4))).apply {
            isOpaque = false
            add(JLabel(if (required) "$label *" else label).apply {
                font = WorkbenchStyles.font(10.5f); foreground = WorkbenchStyles.text
            }, BorderLayout.NORTH)
            add(JPanel(BorderLayout(JBUI.scale(6), 0)).apply {
                isOpaque = false
                add(text, BorderLayout.CENTER)
                add(browse, BorderLayout.EAST)
            }, BorderLayout.CENTER)
        }
        return Row(panel, text)
    }

    private fun relative(root: Path, value: String): String? {
        val trimmed = value.trim()
        if (trimmed.isEmpty()) return null
        val path = runCatching { root.resolve(trimmed).normalize() }.getOrNull() ?: return null
        if (!path.startsWith(root) || !Files.isRegularFile(path)) return null
        return root.relativize(path).toString().replace('\\', '/')
    }
}
