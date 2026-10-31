package io.ohmate

import io.ohmate.service.OhmatePreferences
import io.ohmate.ui.PreferencesPanel
import io.ohmate.ui.SettingsDraft
import org.junit.Test
import java.awt.Container
import javax.swing.JComponent
import javax.swing.JList
import javax.swing.JTabbedPane
import javax.swing.SwingUtilities
import javax.swing.plaf.basic.BasicHTML
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertFails
import kotlin.test.assertNull
import kotlin.test.assertTrue

class PreferencesPanelSettingsTest {
    private fun onEdt(action: () -> Unit) {
        if (SwingUtilities.isEventDispatchThread()) action() else SwingUtilities.invokeAndWait(action)
    }

    @Test fun confirmedTogglePersistsImmediatelyAndLeavesNoDraft() = onEdt {
        var writes = 0
        val panel = PreferencesPanel({ writes++ }, {}, {})
        panel.load(OhmatePreferences.Options(automatic = false))
        panel.auto.doClick()
        assertEquals(1, writes)
        assertTrue(panel.draft().automatic)
        assertFalse(panel.dirty())
    }
    @Test fun failedPersistenceRestoresPreviousOptionsAndToggle() = onEdt {
        val panel = PreferencesPanel({ error("Save failed") }, {}, {})
        val saved = OhmatePreferences.Options(automatic = false)
        panel.load(saved)
        panel.auto.doClick()
        assertEquals(saved, panel.draft())
        assertFalse(panel.auto.isSelected)
        assertFalse(panel.dirty())
        assertTrue(panel.error.isVisible)
    }

    @Test fun unconfirmedNewModelDoesNotEnterDraft() = onEdt {
        val panel = PreferencesPanel({}, {}, {})
        panel.load(OhmatePreferences.Options())
        panel.modelName.text = "Local"
        panel.endpoint.text = "http://127.0.0.1:8080/v1"
        panel.model.text = "local"
        assertEquals(emptyList(), panel.draft().models)
        assertFalse(panel.dirty())
    }

    @Test fun unconfirmedEditorValuesDoNotChangeSavedModelOrContext() = onEdt {
        val options = OhmatePreferences.Options(
            models = mutableListOf(OhmatePreferences.ModelOptions("local", "Local", "http://127.0.0.1:8080/v1", "local")),
            activeModelId = "local", memory = "Saved memory", rules = "Saved rules"
        )
        val panel = PreferencesPanel({}, {}, {})
        panel.load(options)
        panel.modelName.text = "Unconfirmed"
        panel.node.text = "/unconfirmed/node"
        panel.memory.text = "Unconfirmed memory"
        panel.rules.text = "Unconfirmed rules"
        assertEquals(options, panel.draft())
        assertEquals("Local", options.models.single().name)
        assertFalse(panel.dirty())
    }

    @Test fun focusSectionKeepsAllFiveTabsReachableAtNarrowWidths() = onEdt {
        val panel = PreferencesPanel({}, {}, {})
        fun tabs(root: Container): JTabbedPane? = root.components.firstNotNullOfOrNull {
            if (it is JTabbedPane) it else (it as? Container)?.let(::tabs)
        }
        val tabs = requireNotNull(tabs(panel))
        assertEquals(5, tabs.tabCount)
        tabs.setSize(260, 480)
        tabs.doLayout()
        listOf("models", "tools", "memory", "rules", "about").forEachIndexed { index, section ->
            panel.focusSection(section)
            tabs.doLayout()
            assertEquals(index, tabs.selectedIndex)
            val bounds = tabs.getBoundsAt(index)
            assertTrue(bounds.width > 0 && bounds.x >= 0 && bounds.x + bounds.width <= tabs.width)
        }
    }

    @Test fun narrowSettingsKeepNavigationAndSelectedContentWithinBounds() = onEdt {
        val panel = PreferencesPanel({}, {}, {})
        panel.load(OhmatePreferences.Options(
            models = mutableListOf(OhmatePreferences.ModelOptions("local", "A long local model name", "http://127.0.0.1:8080/v1", "local"))
        ))
        fun layout(root: Container) {
            root.doLayout()
            root.components.filterIsInstance<Container>().forEach(::layout)
        }
        fun named(root: Container, name: String): JComponent? = root.components.firstNotNullOfOrNull {
            if (it.name == name) it as? JComponent else (it as? Container)?.let { child -> named(child, name) }
        }
        listOf(260, 480, 1200).forEach { width ->
            panel.setSize(width, 480)
            repeat(4) { layout(panel) }
            listOf("ohmate.settings-close", "ohmate.settings-model-add", "ohmate.settings-model-card-local").forEach { name ->
                val component = requireNotNull(named(panel, name))
                val bounds = SwingUtilities.convertRectangle(component.parent, component.bounds, panel)
                assertTrue(bounds.x >= 0 && bounds.x + bounds.width <= width, "$name at $width: $bounds")
                assertTrue(component.visibleRect.width > 0, "$name at $width is clipped")
            }
        }
    }

    @Test fun userSuppliedModelNamesAreNeverRenderedAsHtml() = onEdt {
        val panel = PreferencesPanel({}, {}, {})
        val value = OhmatePreferences.ModelOptions("local", "<html><b>Local</b></html>", "http://127.0.0.1:8080/v1", "local")
        val rendered = panel.modelChoice.renderer.getListCellRendererComponent(JList(), value, 0, false, false) as JComponent
        assertNull(rendered.getClientProperty(BasicHTML.propertyKey))
    }

    @Test fun proposedModelIsDetachedAndCancelledProposalHasNoSideEffects() {
        val state = SettingsDraft()
        val proposal = state.proposeModel(null, "Local", "http://127.0.0.1:8080/v1", "local", true)
        assertTrue(state.snapshot().models.isEmpty())
        assertFalse(state.dirty())
        state.commit(proposal)
        assertEquals("Local", state.snapshot().activeModel()?.name)
        proposal.models.single().name = "Changed outside"
        assertEquals("Local", state.snapshot().models.single().name)
        assertTrue(state.dirty())
    }

    @Test fun invalidModelAndNodeNeverReplaceWorkingDraft() {
        val state = SettingsDraft()
        listOf("https://example.org/v1", "http://localhost:8080/v1",
            "http://user:secret@127.0.0.1:8080/v1", "http://127.0.0.1:8080/v1?token=secret",
            "http://127.0.0.1:0/v1").forEach { endpoint ->
            assertFails { state.proposeModel(null, "Local", endpoint, "local", true) }
        }
        listOf("", "local\u0000", "local\r", "local\n").forEach { model ->
            assertFails { state.proposeModel(null, "Local", "http://127.0.0.1:8080/v1", model, true) }
        }
        listOf("relative/node", "/node\u0000", "/node\n").forEach { node ->
            assertFails { state.commit(state.snapshot().copy(nodePath = node)) }
        }
        assertTrue(state.snapshot().models.isEmpty())
        assertFalse(state.dirty())
    }

    @Test fun modelLimitStillAllowsEditingAndIpv6Loopback() {
        val state = SettingsDraft()
        repeat(16) { index ->
            state.commit(state.proposeModel(null, "Local $index", "http://127.0.0.1:8080/v1", "local-$index", index == 0))
        }
        val before = state.snapshot()
        assertFails { state.proposeModel(null, "Extra", "http://127.0.0.1:8080/v1", "extra", false) }
        assertEquals(before, state.snapshot())
        state.commit(state.proposeModel(before.models.first().id, "IPv6", "http://[::1]:8080/v1", "ipv6", true))
        assertEquals(16, state.snapshot().models.size)
        assertEquals("IPv6", state.snapshot().activeModel()?.name)
    }

    @Test fun contextUsesUtf8LimitAndInvalidCommitIsAtomic() {
        val state = SettingsDraft()
        state.commit(state.snapshot().copy(memory = "a".repeat(16384), memoryEnabled = true))
        val before = state.snapshot()
        assertFails { state.commit(before.copy(memory = "a".repeat(16385))) }
        assertFails { state.commit(before.copy(rules = "\u0000")) }
        assertFails { state.commit(before.copy(rules = "\u4e2d".repeat(5462))) }
        assertEquals(before, state.snapshot())
        state.commit(before.copy(memory = "", memoryEnabled = false))
        assertFalse(state.dirty())
    }

    @Test fun legacyProjectionDoesNotCreateFalseDirtyStateAndLoadDiscardsChanges() {
        val options = OhmatePreferences.Options(
            endpoint = "http://127.0.0.1:8080/v1", model = "local",
            models = mutableListOf(OhmatePreferences.ModelOptions("local", "Local", "http://127.0.0.1:8080/v1", "local")),
            activeModelId = "local"
        )
        val state = SettingsDraft()
        state.load(options)
        assertFalse(state.dirty())
        state.commit(state.proposeModel("local", "Updated", "http://127.0.0.1:8080/v1", "local", false))
        assertEquals("Local", options.models.single().name)
        state.load(options)
        assertFalse(state.dirty())
        assertEquals("Local", state.snapshot().activeModel()?.name)
    }
}
