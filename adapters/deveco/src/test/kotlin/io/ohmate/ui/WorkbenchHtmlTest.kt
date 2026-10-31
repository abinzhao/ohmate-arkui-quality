package io.ohmate.ui

import org.junit.Assert.*
import org.junit.Test
import java.io.StringReader
import javax.swing.text.html.HTMLEditorKit
import javax.swing.JPanel
import javax.swing.BoxLayout
import javax.swing.SwingUtilities
import javax.swing.JViewport
import javax.swing.JLabel
import javax.swing.border.AbstractBorder
import javax.swing.border.EmptyBorder
import java.awt.Component
import java.awt.Dimension
import java.awt.Insets

class WorkbenchHtmlTest {
    @Test fun `compact report renders content without exposing stylesheet source`() {
        val kit = HTMLEditorKit()
        val document = kit.createDefaultDocument()
        kit.read(StringReader(QualityPresentation.html("<p>QualityCard</p>")), document, 0)
        val rendered = document.getText(0, document.length)
        assertTrue(rendered.contains("QualityCard"))
        assertFalse(rendered.contains("margin-bottom"))
        assertFalse(rendered.contains("h2 {"))
    }
    @Test fun `natural text heights remain valid during parent layout and font changes`() {
        SwingUtilities.invokeAndWait {
            val panel = JPanel().apply { layout = BoxLayout(this, BoxLayout.Y_AXIS); setSize(320, 1000) }
            val text = QualityText("A long component contract and explanation. ".repeat(30))
            val html = WorkbenchHtmlPane().apply { this.text = QualityPresentation.html("<p>QualityCard contract</p>") }
            val note = WorkbenchStyles.note("A wrapped note. ".repeat(10))
            panel.add(text); panel.add(html); panel.add(note)
            val wide = panel.preferredSize.height
            panel.setSize(160, 1000); panel.invalidate()
            val narrow = panel.preferredSize.height
            assertTrue(narrow >= wide)
            text.font = text.font.deriveFont(text.font.size2D * 1.5f)
            panel.invalidate()
            assertTrue(panel.preferredSize.height > narrow)
            panel.setSize(160, 10000); panel.doLayout()
            assertEquals(note.preferredSize.height, note.height)
        }
    }
    @Test fun `child measurement does not query a viewport border that invalidates its parent`() {
        SwingUtilities.invokeAndWait {
            val page = WorkbenchScrollPanel().apply {
                layout = BoxLayout(this, BoxLayout.Y_AXIS); border = EmptyBorder(10, 12, 10, 12)
            }
            val viewport = JViewport().apply { view = page; extentSize = Dimension(320, 300) }
            var borderReads = 0
            page.border = object : AbstractBorder() {
                override fun getBorderInsets(component: Component): Insets {
                    borderReads++; page.revalidate()
                    return Insets(10, 12, 10, 12)
                }
            }
            val row = JPanel(WrapLayout()).apply { add(JLabel("First")); add(JLabel("Second")) }
            val text = QualityText("A wrapping description. ".repeat(20))
            page.add(row); page.add(text)
            borderReads = 0
            assertTrue(row.preferredSize.height > 0)
            assertTrue(text.preferredSize.height > 0)
            assertEquals(0, borderReads)
            assertEquals(12, page.measurementInsets().left)
            assertTrue(viewport.extentSize.width > 0)
        }
    }
    @Test fun `limited task group reserves all rows inside a wider viewport`() {
        SwingUtilities.invokeAndWait {
            val page = WorkbenchScrollPanel()
            val viewport = JViewport().apply { view = page; extentSize = Dimension(1200, 600) }
            val row = JPanel(WrapLayout(480)).apply {
                repeat(6) { add(JLabel("Task").apply { preferredSize = Dimension(176, 45) }) }
            }
            page.add(row)
            val height = row.preferredSize.height
            row.setSize(480, height); row.doLayout()
            assertTrue(row.components.all { it.y + it.height <= height })
            assertTrue(row.components.map { it.y }.distinct().size >= 3)
            assertEquals(1200, viewport.extentSize.width)
        }
    }
}
