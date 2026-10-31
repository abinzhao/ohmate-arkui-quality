package io.ohmate.ui

import java.awt.event.FocusEvent
import java.awt.event.ActionEvent
import java.awt.event.KeyEvent
import java.awt.event.InputEvent
import java.awt.event.InputMethodEvent
import java.text.AttributedString
import java.awt.image.BufferedImage
import javax.swing.JButton
import javax.swing.SwingUtilities
import javax.swing.KeyStroke
import org.junit.Test
import kotlin.test.*

class ComposerAppearanceTest {
    @Test fun `enter sends shift enter adds newline and composing text is never sent`() {
        SwingUtilities.invokeAndWait {
            var submissions = 0
            val panel = ComposerPanel({ submissions++ }, { _, ready -> ready(emptyList()) }, {}, {}, {})
            fun enter(modifiers: Int = 0) {
                val key = panel.command.inputMap.get(KeyStroke.getKeyStroke(KeyEvent.VK_ENTER, modifiers))
                panel.command.actionMap.get(key).actionPerformed(ActionEvent(panel.command, 0, "test"))
            }
            panel.command.text = "inspect"
            enter()
            assertEquals(1, submissions)
            assertEquals("inspect", panel.command.text)
            panel.command.caretPosition = panel.command.document.length
            enter(InputEvent.SHIFT_DOWN_MASK)
            assertEquals("inspect\n", panel.command.text)
            assertEquals(1, submissions)
            val composing = InputMethodEvent(panel.command, InputMethodEvent.INPUT_METHOD_TEXT_CHANGED,
                AttributedString("中文").iterator, 0, null, null)
            panel.command.inputMethodListeners.forEach { it.inputMethodTextChanged(composing) }
            enter()
            assertEquals(1, submissions)
            panel.dispose()
        }
    }
    @Test fun `input focus remains visible across composer controls and clears on leaving`() {
        SwingUtilities.invokeAndWait {
            val panel = ComposerPanel({}, { _, ready -> ready(emptyList()) }, {}, {}, {})
            panel.setSize(380, 140)
            fun border(): Int {
                val image = BufferedImage(380, 140, BufferedImage.TYPE_INT_ARGB)
                val graphics = image.createGraphics()
                panel.paint(graphics); graphics.dispose()
                return image.getRGB(190, 1)
            }
            val unfocused = border()
            panel.command.focusListeners.forEach { it.focusGained(FocusEvent(panel.command, FocusEvent.FOCUS_GAINED)) }
            val focused = border()
            assertNotEquals(unfocused, focused, "Focused input must have a visible border")
            panel.command.focusListeners.forEach { it.focusLost(FocusEvent(panel.command, FocusEvent.FOCUS_LOST, false, panel.model)) }
            assertEquals(focused, border(), "Model choice remains inside the composer")
            panel.model.focusListeners.forEach { it.focusLost(FocusEvent(panel.model, FocusEvent.FOCUS_LOST, false, JButton())) }
            assertEquals(unfocused, border(), "Focus styling clears outside the composer")
            panel.dispose()
        }
    }
}
