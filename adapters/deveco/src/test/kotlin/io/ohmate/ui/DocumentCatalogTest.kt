package io.ohmate.ui

import com.google.gson.JsonParser
import javax.swing.SwingUtilities
import org.junit.Test
import kotlin.test.*

class DocumentCatalogTest {
    @Test fun `catalog filters components and all method shapes together with search`() {
        SwingUtilities.invokeAndWait {
            val report = JsonParser.parseString("""{"taskType":"docs","status":"completed","data":{"html":"",
                "symbols":[
                {"id":"1","name":"Card","kind":"component","file":"components/Card.ets"},
                {"id":"2","name":"format","kind":"function","file":"utils/text.ets"},
                {"id":"3","name":"Tools.format","kind":"method","file":"utils/tools.ets"}],"examples":[]}}""").asJsonObject
            val panel = DocumentPanel({}, {}, {})
            panel.setReport(ReportView(report, emptyList(), "", ""))
            assertEquals(3, panel.symbols.model.size)
            panel.kindFilter.selectedIndex = 1
            assertEquals("Card", panel.symbols.model.getElementAt(0).get("name").asString)
            assertEquals(1, panel.symbols.model.size)
            panel.kindFilter.selectedIndex = 2
            assertEquals(2, panel.symbols.model.size)
            panel.search.text = "TOOLS"
            assertEquals(1, panel.symbols.model.size)
            panel.search.text = "missing"
            assertEquals(0, panel.symbols.model.size)
            panel.search.text = ""
            assertEquals(2, panel.symbols.model.size)
            panel.kindFilter.selectedIndex = 0
            assertEquals(3, panel.symbols.model.size)
        }
    }
}
