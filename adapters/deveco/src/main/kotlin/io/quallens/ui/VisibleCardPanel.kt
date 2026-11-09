package io.quallens.ui

import java.awt.CardLayout
import javax.accessibility.Accessible
import javax.accessibility.AccessibleContext
import javax.swing.JPanel

/** CardLayout retains drafts, but hidden pages must not be traversed by native accessibility clients. */
open class VisibleCardPanel : JPanel(CardLayout()) {
    override fun getAccessibleContext(): AccessibleContext {
        if (accessibleContext == null) accessibleContext = AccessibleVisibleCards()
        return accessibleContext
    }

    protected inner class AccessibleVisibleCards : AccessibleJPanel() {
        private fun visibleChildren() = components.filter { it.isVisible && it is Accessible }
        override fun getAccessibleChildrenCount(): Int = visibleChildren().size
        override fun getAccessibleChild(index: Int): Accessible? = visibleChildren().getOrNull(index) as? Accessible
    }
}
