package io.ohmate.ui

import com.google.gson.JsonObject
import com.intellij.ui.components.JBList
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextField
import com.intellij.util.ui.JBUI
import io.ohmate.service.QualityTask
import java.awt.*
import java.awt.event.ComponentAdapter
import java.awt.event.ComponentEvent
import javax.swing.*
import javax.swing.event.DocumentEvent
import javax.swing.event.DocumentListener

/** 文档目录和详情独立阅读；展示来自当前工程报告的真实契约。 */
class DocumentPanel(back: () -> Unit, generate: () -> Unit, private val preview: (JsonObject) -> Unit,
                    private val previewComponent: (JsonObject, String) -> Unit = { _, _ -> }) : JPanel(BorderLayout()) {
    private val content = object : JPanel(CardLayout()) {
        override fun getPreferredSize(): Dimension {
            val visible = components.firstOrNull { it.isVisible }?.preferredSize ?: return super.getPreferredSize()
            return Dimension(visible.width + insets.left + insets.right, visible.height + insets.top + insets.bottom)
        }
    }.apply { isOpaque = false }
    private val documentScroll = JBScrollPane(object : WorkbenchScrollPanel() {
        override fun getScrollableTracksViewportHeight() = preferredSize.height < (parent?.height ?: 0)
    }.apply { isOpaque = false; layout = BorderLayout(0, JBUI.scale(5)) }).apply {
        name = "ohmate.document-scroll"; border = JBUI.Borders.empty()
        horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
        viewport.background = WorkbenchStyles.canvas
    }
    val reader = WorkbenchHtmlPane().apply { name = "ohmate.document-reader" }
    val search = JBTextField().apply {
        name = "ohmate.document-search"; emptyText.text = WorkbenchText.text("搜索组件、方法或文件…", "Search symbols or files…")
        accessibleContext.accessibleName = WorkbenchText.text("搜索组件文档", "Search component docs")
        toolTipText = WorkbenchText.text("按名称或文件路径搜索真实契约", "Search real contracts by name or file path")
    }
    val kindFilter = JComboBox(arrayOf(WorkbenchText.text("全部", "All"),
        WorkbenchText.text("组件", "Components"), WorkbenchText.text("方法", "Methods"))).apply {
        name = "ohmate.document-kind"
        accessibleContext.accessibleName = WorkbenchText.text("按契约类型筛选", "Filter contract type")
    }
    val symbols = JBList(DefaultListModel<JsonObject>()).apply {
        name = "ohmate.document-symbols"; selectionMode = ListSelectionModel.SINGLE_SELECTION
        background = WorkbenchStyles.surface; foreground = WorkbenchStyles.text
        accessibleContext.accessibleName = WorkbenchText.text("组件与方法目录", "Component and function catalog")
        selectionBackground = WorkbenchStyles.selection
    }
    private val count = QualityText()
    private val noMatches = QualityText(WorkbenchText.text("没有匹配的契约，试试其他类型或关键词。",
        "No matching contracts. Try another type or search term.")).apply { name = "ohmate.document-no-matches"; isVisible = false }
    val status: JTextArea = QualityText().apply { name = "ohmate.document-status"; isVisible = false }
    private val generateEmpty = WorkbenchStyles.primary(WorkbenchStyles.button(WorkbenchText.text("生成文档", "Generate docs"), "ohmate.document-generate-empty", generate))
    private val regenerate = WorkbenchStyles.button(WorkbenchText.text("重新生成", "Regenerate"), "ohmate.document-regenerate", generate)
    private val detailTitle = QualityText("", 13f, true).apply { foreground = WorkbenchStyles.text }
    private val previewButton = WorkbenchStyles.button(WorkbenchText.text("预览 HTML", "Preview HTML"), "ohmate.document-preview") { report?.let(preview) }
    private val componentPreview = WorkbenchStyles.button(WorkbenchText.text("在 DevEco 中预览", "Preview in DevEco"), "ohmate.component-preview") {
        selected?.let { symbol -> report?.let { previewComponent(it, symbol.get("id").asString) } }
    }
    private var previewBusy = false
    private var previewMessage: String? = null
    private var report: JsonObject? = null
    private var selected: JsonObject? = null
    private var detailOpen = false
    private var catalogPosition = Point()
    init {
        name = "ohmate.documents"; background = WorkbenchStyles.canvas
        add(WorkbenchStyles.pageHeader(WorkbenchText.text("组件文档", "Component docs"), "ohmate.close-documents", back), BorderLayout.NORTH)
        content.add(object : JPanel(BorderLayout()) {
            override fun doLayout() {
                super.doLayout()
                val group = components.firstOrNull() ?: return
                val available = width - insets.left - insets.right
                group.invalidate()
                val groupWidth = minOf(available, JBUI.scale(480)).coerceAtLeast(0)
                group.setBounds(insets.left + (available - groupWidth) / 2, insets.top, groupWidth, group.preferredSize.height)
                group.doLayout()
                group.setLocation(group.x, insets.top + maxOf(0, (height - insets.top - insets.bottom - group.preferredSize.height) / 2))
            }
        }.apply {
            isOpaque = false; border = JBUI.Borders.empty(18, 10); layout = BorderLayout()
            add(JPanel().apply {
                name = "ohmate.document-empty"; isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
                add(JLabel(WorkbenchIcons.get("document", 36)).apply { alignmentX = .5f })
                add(Box.createVerticalStrut(JBUI.scale(12)))
                add(WorkbenchStyles.centeredText(WorkbenchText.text("还没有组件文档", "No component docs yet"), 14f, true).apply { alignmentX = .5f })
                add(Box.createVerticalStrut(JBUI.scale(7)))
                add(WorkbenchStyles.centeredText(WorkbenchText.text("生成当前工程 components / utils 的文档\n支持目录搜索、契约详情与 HTML 预览",
                    "Generate docs from components / utils\nSearch the catalog, read contracts and preview HTML")).apply { alignmentX = .5f })
                add(Box.createVerticalStrut(JBUI.scale(14)))
                add(generateEmpty.apply { alignmentX = .5f })
            }, BorderLayout.CENTER)
        }, "empty")
        content.add(JPanel(BorderLayout(0, 10)).apply {
            isOpaque = false; border = JBUI.Borders.empty(12)
            add(JPanel(BorderLayout(0, 8)).apply {
                isOpaque = false
                add(JPanel(BorderLayout(JBUI.scale(8), 0)).apply {
                    isOpaque = false; add(search, BorderLayout.CENTER); add(kindFilter, BorderLayout.EAST)
                }, BorderLayout.NORTH)
                add(JPanel(BorderLayout()).apply {
                    isOpaque = false; add(count, BorderLayout.CENTER)
                    add(JPanel(WrapLayout()).apply {
                        isOpaque = false; add(previewButton)
                        add(regenerate)
                    }, BorderLayout.SOUTH)
                }, BorderLayout.CENTER)
            }, BorderLayout.NORTH)
            add(JPanel(BorderLayout()).apply {
                isOpaque = false; add(noMatches, BorderLayout.NORTH); add(symbols, BorderLayout.CENTER)
            }, BorderLayout.CENTER)
        }, "catalog")
        content.add(JPanel(BorderLayout(0, 8)).apply {
            isOpaque = false; border = JBUI.Borders.empty(12)
            add(JPanel(BorderLayout(0, JBUI.scale(5))).apply {
                isOpaque = false
                add(JPanel(WrapLayout()).apply { isOpaque = false; add(WorkbenchStyles.back("ohmate.document-detail-back", {
                    detailOpen = false; (content.layout as CardLayout).show(content, "catalog")
                    content.revalidate()
                    SwingUtilities.invokeLater { if (!detailOpen) documentScroll.viewport.viewPosition = catalogPosition }
                }, WorkbenchText.text("返回目录", "Back to catalog"))) }, BorderLayout.NORTH)
                add(detailTitle, BorderLayout.CENTER)
                add(JPanel(WrapLayout()).apply { isOpaque = false; add(componentPreview) }, BorderLayout.SOUTH)
            }, BorderLayout.NORTH)
            add(reader, BorderLayout.CENTER)
        }, "detail")
        (documentScroll.viewport.view as JPanel).apply {
            add(status.apply { border = JBUI.Borders.empty(0, 10, 6, 10) }, BorderLayout.NORTH)
            add(content, BorderLayout.CENTER)
        }
        add(documentScroll, BorderLayout.CENTER)
        val cell = WorkbenchHtmlPane()
        symbols.cellRenderer = ListCellRenderer { list, value, _, select, focused ->
            val name = QualityPresentation.value(value, "name")
            val kind = QualityPresentation.type(QualityPresentation.value(value, "kind"))
            val file = QualityPresentation.value(value, "file")
            val sample = report?.getAsJsonObject("data")?.getAsJsonArray("examples")?.firstOrNull {
                it.asJsonObject.get("symbolId") == value.get("id")
            }?.asJsonObject
            val sampleStatus = QualityPresentation.status(sample?.get("status")?.asString)
            cell.apply {
                text = QualityPresentation.html("<p><b>${QualityPresentation.escape(name)}</b> · ${QualityPresentation.tag(kind)}</p>" +
                    QualityPresentation.paragraph(file) +
                    "<p style='color:${WorkbenchStyles.rgb(WorkbenchStyles.muted)}'>${QualityPresentation.escape(sampleStatus)}</p>")
                setSize(list.width.coerceAtLeast(1), height)
                border = if (focused) JBUI.Borders.customLine(WorkbenchStyles.accent, 1)
                    else JBUI.Borders.customLine(WorkbenchStyles.line, 0, 0, 1, 0)
                background = if (select) list.selectionBackground else WorkbenchStyles.surface
                foreground = WorkbenchStyles.text
                toolTipText = WorkbenchText.text("阅读契约：", "Read contract: ") + name
                accessibleContext.accessibleName = "$name $kind $file"
            }
        }
        symbols.addComponentListener(object : ComponentAdapter() {
            override fun componentResized(e: ComponentEvent) { symbols.fixedCellHeight = -1; symbols.revalidate() }
        })
        symbols.addListSelectionListener {
            if (!it.valueIsAdjusting) symbols.selectedValue?.let { symbol ->
                if (!detailOpen) catalogPosition = documentScroll.viewport.viewPosition
                selected = symbol; detailOpen = true; renderDetail()
                (content.layout as CardLayout).show(content, "detail")
                content.revalidate()
                SwingUtilities.invokeLater { if (detailOpen && selected === symbol) documentScroll.viewport.viewPosition = Point() }
            }
        }
        search.document.addDocumentListener(object : DocumentListener {
            override fun insertUpdate(e: DocumentEvent) = filter()
            override fun removeUpdate(e: DocumentEvent) = filter()
            override fun changedUpdate(e: DocumentEvent) = filter()
        })
        kindFilter.addActionListener { filter() }
        previewButton.isEnabled = false
    }
    fun updateTask(task: QualityTask?) {
        val active = task?.status in setOf("queued", "running")
        generateEmpty.isEnabled = !active; regenerate.isEnabled = !active
        generateEmpty.text = if (active) WorkbenchText.text("正在生成…", "Generating…") else WorkbenchText.text("生成文档", "Generate docs")
        regenerate.text = if (active) WorkbenchText.text("正在生成…", "Generating…") else WorkbenchText.text("重新生成", "Regenerate")
        listOf(generateEmpty, regenerate).forEach { it.toolTipText = it.text; it.accessibleContext.accessibleName = it.text }
        val message = when (task?.status) {
            "queued", "running" -> WorkbenchText.text("正在提取组件与工具方法，完成后会显示在这里。", "Extracting components and functions. Results will appear here.")
            "failed" -> WorkbenchText.text("生成失败：", "Generation failed: ") + WorkbenchText.localize(task.message) +
                WorkbenchText.text("\n可重新生成，已有目录保留。", "\nRegenerate to retry. The existing catalog is preserved.")
            "cancelled" -> WorkbenchText.text("生成已取消，可重新生成。", "Generation cancelled. Regenerate to retry.")
            "incomplete" -> WorkbenchText.text("提取尚不完整，请查看契约详情与报告中的缺失说明。", "Extraction is incomplete. Review the missing information in contract details and the report.")
            "completed" -> if (task.result?.getAsJsonObject("data")?.getAsJsonArray("symbols")?.size() == 0)
                WorkbenchText.text("未发现组件或工具方法，请检查 components / utils 的源码与配置。",
                    "No components or functions found. Check source and configuration for components / utils.") else ""
            else -> ""
        }
        status.foreground = if (task?.status == "failed") WorkbenchStyles.danger else WorkbenchStyles.muted
        if (active && !previewBusy) previewMessage = null
        showMessage(previewMessage ?: message)
    }
    fun showMessage(message: String) {
        status.text = WorkbenchText.localize(message); status.isVisible = message.isNotBlank()
        status.accessibleContext.accessibleName = status.text; revalidate(); repaint()
    }
    fun setReport(view: ReportView?) {
        val next = view?.report?.takeIf { it.get("taskType").asString == "docs" } ?: return
        if (report === next) return
        report = next; selected = null; detailOpen = false; catalogPosition = Point(); previewMessage = null
        filter(); previewButton.isEnabled = next.getAsJsonObject("data")?.has("html") == true
        (content.layout as CardLayout).show(content, if (next.getAsJsonObject("data")?.getAsJsonArray("symbols")?.size() == 0) "empty" else "catalog")
        content.revalidate(); documentScroll.viewport.viewPosition = Point()
    }
    private fun filter() {
        val list = report?.getAsJsonObject("data")?.getAsJsonArray("symbols")?.map { it.asJsonObject } ?: emptyList()
        val query = search.text.trim()
        val filtered = list.filter {
            val component = QualityPresentation.value(it, "kind") == "component"
            (kindFilter.selectedIndex == 0 || (kindFilter.selectedIndex == 1) == component) &&
                (query.isEmpty() || listOf("name", "file", "description").joinToString(" ") { key ->
                    QualityPresentation.value(it, key)
                }.contains(query, true))
        }
        (symbols.model as DefaultListModel).apply { clear(); addAll(filtered) }
        noMatches.isVisible = filtered.isEmpty() && list.isNotEmpty()
        count.text = WorkbenchText.text("${filtered.size} / ${list.size} 个契约", "${filtered.size} / ${list.size} contracts") +
            if (report?.get("status")?.asString == "incomplete") WorkbenchText.text(" · 提取不完整", " · Incomplete extraction") else ""
    }
    private fun renderDetail() {
        val symbol = selected ?: return
        val sample = report?.getAsJsonObject("data")?.getAsJsonArray("examples")?.firstOrNull {
            it.asJsonObject.get("symbolId") == symbol.get("id")
        }?.asJsonObject
        val component = symbol.get("kind")?.asString == "component"
        componentPreview.isVisible = true
        componentPreview.isEnabled = previewBusy || sample?.get("status")?.asString in setOf("unverified", "passed") &&
            sample?.get("text")?.asString?.isNotBlank() == true
        componentPreview.toolTipText = if (componentPreview.isEnabled)
            if (component) WorkbenchText.text("创建独立 @Preview 示例并加载真实组件；可通过 Undo 撤销文件创建",
                "Create a separate @Preview example and load the real component; file creation supports Undo")
            else WorkbenchText.text("创建独立页面；点击示例中的“调用”执行真实方法并展示结果，系统能力可能需要工程 Mock；文件创建可 Undo",
                "Create a separate page; click Run to call the real method and show its result. System APIs may need project mocks; file creation supports Undo")
            else sample?.get("reason")?.asString ?: WorkbenchText.text("没有安全示例", "No safe example")
        detailTitle.text = symbol.get("name").asString
        reader.accessibleContext.accessibleName = WorkbenchText.text("契约详情：", "Contract details: ") + symbol.get("name").asString
        reader.text = QualityPresentation.html(documentContractBody(symbol, report!!.getAsJsonObject("data")))
        reader.caretPosition = 0
    }
    fun previewState(busy: Boolean, message: String) {
        previewBusy = busy
        previewMessage = message
        componentPreview.text = if (busy) WorkbenchText.text("取消预览", "Cancel preview") else WorkbenchText.text("在 DevEco 中预览", "Preview in DevEco")
        if (selected != null) renderDetail()
        showMessage(message)
    }
    fun themeChanged() {
        val caret = reader.caretPosition
        val viewport = SwingUtilities.getAncestorOfClass(JViewport::class.java, reader) as? JViewport
        val position = viewport?.viewPosition
        if (detailOpen) renderDetail()
        reader.caretPosition = minOf(caret, reader.document.length)
        if (position != null) viewport.viewPosition = position
        symbols.fixedCellHeight = -1; symbols.revalidate(); symbols.repaint()
    }
}

/** Both readers show the same contract and example facts. */
internal fun documentContractBody(symbol: JsonObject, data: JsonObject): String {
        val sample = data.getAsJsonArray("examples")?.firstOrNull {
            it.asJsonObject.get("symbolId").asString == symbol.get("id").asString
        }?.asJsonObject
        val sampleStatus = when (sample?.get("status")?.asString) {
            "passed" -> WorkbenchText.text("编译通过", "Compilation passed")
            "failed" -> WorkbenchText.text("编译失败", "Compilation failed")
            "unverified" -> WorkbenchText.text("尚未编译", "Not compiled")
            else -> WorkbenchText.text("暂无安全调用示例", "No safe invocation example")
        }
        val sampleText = sample?.get("text")?.asString?.takeIf { it.isNotBlank() }
        val sampleReason = sample?.get("reason")?.asString ?: WorkbenchText.text("暂不支持安全示例", "Safe examples are not supported yet")
        fun value(key: String) = QualityPresentation.value(symbol, key)
        val parameters = symbol.getAsJsonArray("parameters")
        return (
            "<p>${QualityPresentation.tag(QualityPresentation.type(value("kind")))} · " +
                "${QualityPresentation.tag(sampleStatus, QualityPresentation.color(sample?.get("status")?.asString ?: "unsupported"))}</p>" +
                QualityPresentation.paragraph(value("file")) +
                QualityPresentation.paragraph(WorkbenchText.localize(value("description"))) +
                QualityPresentation.section(WorkbenchText.text("签名 · 原文", "Signature · Original"), ArkTsHighlight.code(value("signature"))) +
                QualityPresentation.section(WorkbenchText.text("参数 / 属性 / 事件", "Parameters / properties / events"),
                    if (parameters == null || parameters.size() == 0) QualityPresentation.paragraph(WorkbenchText.text("无参数", "No parameters"))
                    else parameters.joinToString("") { p ->
                        val v = p.asJsonObject
                        val required = if (v.get("optional").asBoolean) WorkbenchText.text("可选", "Optional") else WorkbenchText.text("必填", "Required")
                        "<p><b>${QualityPresentation.escape(QualityPresentation.value(v, "name"))}</b> · ${QualityPresentation.tag(required)}</p>" +
                            ArkTsHighlight.code(QualityPresentation.value(v, "type")) +
                            v.get("defaultValue")?.takeUnless { it.isJsonNull }?.let {
                                QualityPresentation.paragraph(WorkbenchText.text("默认值", "Default value")) + ArkTsHighlight.code(it.asString)
                            }.orEmpty()
                    }) +
                QualityPresentation.section(WorkbenchText.text("返回值", "Return type"), ArkTsHighlight.code(value("returnType"))) +
                QualityPresentation.section(WorkbenchText.text("调用示例", "Invocation example"),
                    QualityPresentation.paragraph(sampleStatus) +
                        if (sampleText != null) ArkTsHighlight.code(sampleText)
                        else QualityPresentation.paragraph(WorkbenchText.localize(sampleReason))) +
                value("unsupported").takeIf { it.isNotBlank() }?.let {
                    QualityPresentation.section(WorkbenchText.text("限制与缺失", "Limitations and missing information"),
                        QualityPresentation.paragraph(WorkbenchText.localize(it)))
                }.orEmpty())
}
