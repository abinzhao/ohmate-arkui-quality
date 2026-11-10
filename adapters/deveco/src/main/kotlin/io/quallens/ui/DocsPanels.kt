package io.quallens.ui

import com.google.gson.JsonObject
import com.intellij.ui.components.JBTextField
import com.intellij.util.ui.JBUI
import io.quallens.service.QualityTask
import java.awt.*
import javax.swing.*
import javax.swing.event.DocumentEvent
import javax.swing.event.DocumentListener

/** 组件目录：契约、示例与编译状态同源；编译通过不等于交互通过。 */
class DocsPanel @JvmOverloads constructor(private val generate: () -> Unit, private val export: () -> Unit,
                private val openDoc: (JsonObject) -> Unit, private val back: () -> Unit,
                private val openFull: () -> Unit = {},
                private val preview: (JsonObject, String) -> Unit = { _, _ -> },
                private val copyExample: (String) -> Unit = {}) :
    WorkbenchPage("docs", "quallens.docs-scroll") {
    private val generated = WorkbenchKit.label("", 9f, false, WorkbenchStyles.tertiary)
    private val stats = object : JPanel(GridLayout(1, 4, JBUI.scale(4), 0)) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    }.apply { isOpaque = false }
    private val search = JBTextField().apply {
        name = "quallens.docs-search"
        emptyText.text = WorkbenchKit.text("搜索组件或方法", "Search components or methods")
        accessibleContext.accessibleName = emptyText.text
    }
    private val list = WorkbenchKit.vertical().apply { name = "quallens.docs-list" }
    private val filters = WorkbenchStyles.actions().apply { name = "quallens.docs-filters" }
    private val count = WorkbenchKit.label("", 9.5f).apply { name = "quallens.docs-count" }
    private val previewNotice = WorkbenchNotice().apply { name = "quallens.docs-preview-status" }
    private val failure = WorkbenchNotice().apply { name = "quallens.docs-failure" }
    private val noMatches = WorkbenchKit.label(WorkbenchKit.text("没有匹配结果，请调整筛选。", "No matches. Adjust the filters."))
    private var kind = "all"
    private var sampleStatus = "all"
    private val empty = WorkbenchKit.vertical()
    private val content = WorkbenchKit.vertical()
    private var task: QualityTask? = null
    private var run: JsonObject? = null
    private var data: JsonObject? = null
    private var symbols: List<JsonObject> = emptyList()
    private var examples: Map<String, JsonObject> = emptyMap()

    init {
        val group = ButtonGroup()
        listOf("all" to WorkbenchKit.text("全部", "All"), "component" to WorkbenchKit.text("组件", "Components"),
            "function" to WorkbenchKit.text("方法", "Methods")).forEach { (key, label) ->
            filters.add(WorkbenchStyles.toggle(label, key == "all").apply {
                name = "quallens.docs-kind-$key"; accessibleContext.accessibleName = label; group.add(this)
                addActionListener { kind = key; filter() }
            })
        }
        val statuses = JComboBox(arrayOf("all", "passed", "unverified", "failed", "unsupported")).apply {
            name = "quallens.docs-status-filter"
            accessibleContext.accessibleName = WorkbenchKit.text("筛选示例状态", "Filter example status")
            renderer = ListCellRenderer { _, value, _, selected, _ ->
                JLabel(if (value == "all") WorkbenchKit.text("全部状态", "All statuses") else statusLabel(value)).apply {
                    font = WorkbenchStyles.font(10f); foreground = WorkbenchStyles.text
                    isOpaque = true; background = if (selected) WorkbenchStyles.selection else WorkbenchStyles.card
                    border = JBUI.Borders.empty(4, 6)
                }
            }
            addActionListener { sampleStatus = selectedItem as String; filter() }
        }
        filters.add(statuses)
        search.document.addDocumentListener(object : DocumentListener {
            override fun insertUpdate(e: DocumentEvent) = filter()
            override fun removeUpdate(e: DocumentEvent) = filter()
            override fun changedUpdate(e: DocumentEvent) = filter()
        })
        empty.apply {
            add(WorkbenchKit.note("book", WorkbenchKit.text(
                "还没有组件用法文档。生成会读取当前工程的 components / utils 源码；不需要模型。",
                "No component usage docs yet. Generation reads components / utils in this project; no model required."), null, "quallens.docs-empty"))
            add(WorkbenchKit.gap(7))
            add(WorkbenchKit.primary(WorkbenchKit.text("生成组件用法", "Generate component usage"), "book",
                "quallens.docs-generate-empty", generate))
        }
        content.apply {
            add(WorkbenchKit.breadcrumb(WorkbenchKit.text("组件用法", "Component usage")))
            add(WorkbenchKit.gap(4))
            add(object : JPanel(BorderLayout()) {
                override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            }.apply { isOpaque = false; add(generated, BorderLayout.EAST) })
            add(WorkbenchKit.title(WorkbenchKit.text("组件用法", "Component usage")))
            add(WorkbenchKit.gap(3))
            add(WorkbenchKit.description(WorkbenchKit.text(
                "查组件和方法的参数、事件与示例。编译状态逐项标注，预览和复制可直接操作。",
                "Look up component and method contracts. Compilation status is shown per example; preview or copy directly.")))
            add(WorkbenchKit.gap(9))
            add(stats)
            add(WorkbenchKit.gap(8))
            add(WorkbenchStyles.searchField(search))
            add(filters); add(count)
            add(previewNotice)
            add(failure)
            add(WorkbenchKit.gap(6))
            add(empty)
            add(noMatches); add(list)
            add(WorkbenchKit.gap(8))
            add(WorkbenchKit.horizontal(
                WorkbenchKit.smallGhost(WorkbenchKit.text("生成 / 重新生成", "Generate / regenerate"), "refresh",
                    "quallens.docs-generate", generate),
                WorkbenchKit.smallGhost(WorkbenchKit.text("导出全部文档", "Export all docs"), "download",
                    "quallens.docs-export", export),
                WorkbenchKit.smallGhost(WorkbenchKit.text("完整文档", "Full docs"), "book",
                    "quallens.docs-full", openFull)))
            add(WorkbenchKit.gap(7))
            add(WorkbenchKit.note("info", WorkbenchKit.text(
                "示例只有编译通过才标记为可用；暂不支持的组件会说明原因。",
                "Examples are marked available only after compilation; unsupported components explain why."), WorkbenchStyles.accent))
        }
        fill(content)
        setReport(null, null)
    }

    fun setReport(task: QualityTask?, report: ReportView?) {
        this.task = task
        run = report?.report
        data = report?.report?.getAsJsonObject("data")
        symbols = data?.getAsJsonArray("symbols")?.mapNotNull { it as? JsonObject }.orEmpty()
        generated.text = report?.report?.get("finishedAt")?.asString?.let(WorkbenchKit::formatClock).orEmpty()
        val examples = data?.getAsJsonArray("examples")?.mapNotNull { it as? JsonObject }.orEmpty()
        val bySymbol = examples.associateBy { it.get("symbolId")?.asString.orEmpty() }
        val passed = examples.count { it.get("status")?.asString == "passed" }
        val unverified = examples.count { it.get("status")?.asString == "unverified" }
        val unsupported = examples.count { it.get("status")?.asString == "unsupported" }
        stats.removeAll()
        listOf(
            Triple("${symbols.size}", WorkbenchKit.text("组件与方法", "Contracts"), WorkbenchStyles.text),
            Triple("$passed", WorkbenchKit.text("示例可用", "Ready"), WorkbenchStyles.success),
            Triple("$unverified", WorkbenchKit.text("待确认", "Pending confirmation"), WorkbenchStyles.warning),
            Triple("$unsupported", WorkbenchKit.text("暂不支持", "Unsupported"), WorkbenchStyles.danger)
        ).forEach { (value, label, color) ->
            stats.add(object : JPanel(BorderLayout()) {
                override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
                override fun paintComponent(g: Graphics) {
                    val copy = g.create() as Graphics2D
                    copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                    copy.color = WorkbenchStyles.surface
                    copy.fillRoundRect(0, 0, width, height, JBUI.scale(12), JBUI.scale(12))
                    copy.color = WorkbenchStyles.line
                    copy.drawRoundRect(0, 0, width - 1, height - 1, JBUI.scale(12), JBUI.scale(12))
                    copy.dispose(); super.paintComponent(g)
                }
            }.apply {
                isOpaque = false; border = JBUI.Borders.empty(7, 6)
                add(JLabel(value).apply {
                    font = WorkbenchStyles.font(14f, true); foreground = color; horizontalAlignment = SwingConstants.CENTER
                }, BorderLayout.CENTER)
                add(JLabel(label).apply {
                    font = WorkbenchStyles.font(8.5f); foreground = WorkbenchStyles.tertiary
                    horizontalAlignment = SwingConstants.CENTER
                }, BorderLayout.SOUTH)
            })
        }
        this.examples = bySymbol
        val status = task?.status
        val unfinished = status in setOf("failed", "incomplete", "cancelled")
        failure.update(
            if (unfinished) when (status) {
                "cancelled" -> WorkbenchKit.text("生成已取消", "Generation cancelled")
                "failed" -> WorkbenchKit.text("生成失败", "Generation failed")
                else -> WorkbenchKit.text("生成未完成", "Generation did not finish")
            } else "",
            if (unfinished) task?.message?.takeIf { it.isNotBlank() }
                ?: WorkbenchKit.text("请重试；若持续失败，请查看设置 · 工具中的依赖状态。",
                    "Try again; if it keeps failing, check dependencies in Settings · Tools.") else "",
            if (status == "failed") WorkbenchStyles.danger else WorkbenchStyles.warning)
        empty.isVisible = symbols.isEmpty()
        list.isVisible = symbols.isNotEmpty()
        filter()
        revalidate(); repaint()
    }

    fun previewState(busy: Boolean, message: String) {
        previewNotice.update(if (busy) WorkbenchKit.text("正在启动原生 Previewer", "Starting native Previewer") else "",
            WorkbenchText.localize(message), WorkbenchStyles.accent)
    }

    private fun filter() {
        val query = search.text.trim().lowercase()
        val shown = symbols.filter {
            (kind == "all" || it.get("kind")?.asString == kind) &&
            (sampleStatus == "all" || (exampleOf(it)?.get("status")?.asString ?: "unsupported") == sampleStatus) &&
            (query.isEmpty() || listOf(it.get("name")?.asString, it.get("file")?.asString,
                it.get("description")?.asString, it.get("kind")?.asString)
                .any { value -> value?.lowercase()?.contains(query) == true })
        }
        list.removeAll(); shown.forEach { list.add(docRow(it)) }
        count.text = WorkbenchKit.text("${shown.size} / ${symbols.size} 项", "${shown.size} / ${symbols.size} items")
        noMatches.isVisible = shown.isEmpty() && symbols.isNotEmpty()
        revalidate(); repaint()
    }

    private fun exampleOf(symbol: JsonObject): JsonObject? = examples[symbol.get("id")?.asString.orEmpty()]
    private fun statusLabel(status: String?) = when (status) {
        "passed" -> WorkbenchKit.text("编译通过", "Compiled")
        "unverified" -> WorkbenchKit.text("未编译", "Not compiled")
        "failed" -> WorkbenchKit.text("编译失败", "Compilation failed")
        else -> WorkbenchKit.text("暂不支持", "Unsupported")
    }

    private fun docRow(symbol: JsonObject) = object : JPanel(BorderLayout(0, JBUI.scale(6))) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
        init {
            isOpaque = false; border = JBUI.Borders.empty(10, 7)
            val example = exampleOf(symbol)
            val status = example?.get("status")?.asString ?: "unsupported"
            val id = symbol.get("id")?.asString.orEmpty()
            val sample = example?.get("text")?.asString?.takeIf { it.isNotBlank() }
            val component = symbol.get("kind")?.asString == "component"
            add(WorkbenchKit.vertical().apply {
                add(WorkbenchStyles.actions(
                    WorkbenchKit.link(symbol.get("name")?.asString.orEmpty(), "quallens.docs-open-$id") { openDoc(symbol) }.apply {
                    font = Font(Font.MONOSPACED, Font.BOLD, WorkbenchStyles.font(10.5f).size)
                    },
                    WorkbenchKit.tag(if (component) WorkbenchKit.text("组件", "Component") else WorkbenchKit.text("方法", "Method"),
                        if (component) WorkbenchStyles.accent else WorkbenchStyles.info),
                    WorkbenchKit.tag(statusLabel(status), when (status) {
                        "passed" -> WorkbenchStyles.success; "failed" -> WorkbenchStyles.danger
                        "unverified" -> WorkbenchStyles.warning; else -> WorkbenchStyles.tertiary
                    })))
                add(WorkbenchKit.gap(2))
                val params = symbol.getAsJsonArray("parameters")?.size() ?: 0
                add(WorkbenchKit.label(listOf(symbol.get("file")?.asString.orEmpty(), WorkbenchKit.text("$params 个参数", "$params params"))
                    .filter { it.isNotBlank() }.joinToString(" · "), 9f, false, WorkbenchStyles.tertiary))
            }, BorderLayout.CENTER)
            add(WorkbenchStyles.actions(
                WorkbenchKit.smallGhost(WorkbenchKit.text("预览", "Preview"), "eye", "quallens.docs-preview-$id") {
                    run?.let { preview(it, id) }
                }.apply {
                    isEnabled = sample != null && status in setOf("passed", "unverified")
                    toolTipText = if (isEnabled) WorkbenchKit.text("在 DevEco 中预览示例", "Preview the example in DevEco")
                        else example?.get("reason")?.asString ?: statusLabel(status)
                },
                WorkbenchKit.smallGhost(WorkbenchKit.text("复制示例", "Copy example"), "copy", "quallens.docs-copy-$id") {
                    sample?.let(copyExample)
                }.apply { isEnabled = sample != null }
            ), BorderLayout.SOUTH)
        }
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            copy.color = WorkbenchStyles.line
            copy.fillRect(0, height - 1, width, 1)
            copy.dispose(); super.paintComponent(g)
        }
    }
}

/** 文档详情：参数、事件、示例与限制；预览和示例编译状态分开表达。 */
class DocDetailPanel(private val back: () -> Unit, private val preview: (JsonObject, String) -> Unit,
                     private val copyExample: (String) -> Unit) : WorkbenchPage("docs-detail", "quallens.docs-detail-scroll") {
    private var run: JsonObject? = null

    fun show(run: JsonObject?, symbol: JsonObject) {
        this.run = run
        val data = run?.getAsJsonObject("data")
        val example = data?.getAsJsonArray("examples")?.firstOrNull {
            it.asJsonObject.get("symbolId")?.asString == symbol.get("id")?.asString
        }?.asJsonObject
        val params = symbol.getAsJsonArray("parameters")?.map { it.asJsonObject }.orEmpty()
        val events = params.filter { it.get("role")?.asString == "event" }
        val status = example?.get("status")?.asString ?: "unsupported"
        val statusText = when (status) {
            "passed" -> WorkbenchKit.text("示例已编译", "Example compiled")
            "failed" -> WorkbenchKit.text("示例编译失败", "Example failed")
            "unverified" -> WorkbenchKit.text("示例未编译", "Example not compiled")
            else -> WorkbenchKit.text("暂不支持安全示例", "No safe example")
        }
        val statusColor = when (status) {
            "passed" -> WorkbenchStyles.success
            "unverified" -> WorkbenchStyles.warning
            "failed" -> WorkbenchStyles.danger
            else -> WorkbenchStyles.tertiary
        }
        val content = WorkbenchKit.vertical().apply {
            add(WorkbenchKit.breadcrumb(WorkbenchKit.text("组件用法", "Component usage"),
                symbol.get("name")?.asString.orEmpty()))
            add(WorkbenchKit.gap(6))
            add(object : JPanel(BorderLayout()) {
                override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            }.apply { isOpaque = false; add(WorkbenchKit.tag(statusText, statusColor), BorderLayout.EAST) })
            add(WorkbenchKit.title(symbol.get("name")?.asString.orEmpty()))
            add(WorkbenchKit.gap(3))
            add(WorkbenchKit.description(symbol.get("description")?.asString?.takeIf { it.isNotBlank() }
                ?: WorkbenchKit.text("源码未提供用途说明。", "No description in the source.")))
            add(WorkbenchKit.gap(9))
            add(codeBlock(symbol.get("signature")?.asString ?: symbol.get("returnType")?.asString.orEmpty(), "quallens.doc-signature"))
            if (params.isNotEmpty()) {
                add(WorkbenchKit.gap(9))
                add(WorkbenchKit.section(WorkbenchKit.text("参数", "Parameters"), WorkbenchKit.text("${params.size} 项", "${params.size} items")))
                add(WorkbenchKit.gap(3))
                add(table(params, WorkbenchKit.text("名称", "Name"), WorkbenchKit.text("类型", "Type"),
                    WorkbenchKit.text("角色", "Role"), WorkbenchKit.text("默认 / 可选", "Default / optional")))
            }
            if (events.isNotEmpty()) {
                add(WorkbenchKit.gap(9))
                add(WorkbenchKit.section(WorkbenchKit.text("事件", "Events")))
                add(WorkbenchKit.gap(3))
                events.forEach { event ->
                    add(object : JPanel(BorderLayout(JBUI.scale(6), 0)) {
                        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
                    }.apply {
                        isOpaque = false; border = JBUI.Borders.empty(4, 0)
                        add(JLabel(WorkbenchIcons.get("zap", 11, WorkbenchStyles.tertiary)), BorderLayout.WEST)
                        add(WorkbenchKit.label(event.get("name")?.asString.orEmpty(), 9.5f, false, WorkbenchStyles.text), BorderLayout.CENTER)
                        add(JLabel(event.get("type")?.asString.orEmpty()).apply {
                            font = WorkbenchStyles.font(9f); foreground = WorkbenchStyles.tertiary
                        }, BorderLayout.EAST)
                    })
                }
            }
            add(WorkbenchKit.gap(9))
            add(WorkbenchKit.section(WorkbenchKit.text("示例 · 状态管理 V2", "Example · state management V2")))
            add(WorkbenchKit.gap(3))
            val text = example?.get("text")?.asString?.takeIf { it.isNotBlank() }
            if (text != null) add(codeBlock(text, "quallens.doc-example"))
            else add(WorkbenchKit.note("alert", example?.get("reason")?.asString?.let(WorkbenchText::localize)
                ?: WorkbenchKit.text("暂不支持安全示例。", "No safe example is available.")))
            add(WorkbenchKit.gap(8))
            add(WorkbenchKit.collapsible("quallens.doc-technical", WorkbenchKit.text("技术详情", "Technical details"),
                WorkbenchKit.vertical(
                    WorkbenchKit.label(WorkbenchKit.text("组件名", "Component") + " · " + symbol.get("name")?.asString.orEmpty(),
                        9f, false, WorkbenchStyles.tertiary),
                    WorkbenchKit.label(WorkbenchKit.text("API 版本", "API") + " · " + (symbol.get("since")?.asString?.ifBlank { null } ?: "—"),
                        9f, false, WorkbenchStyles.tertiary),
                    WorkbenchKit.label(WorkbenchKit.text("示例状态", "Example") + " · " + statusText,
                        9f, false, WorkbenchStyles.tertiary))))
            add(WorkbenchKit.gap(9))
            add(WorkbenchKit.horizontal(
                WorkbenchKit.primary(WorkbenchKit.text("在 DevEco 中预览", "Preview in DevEco"), "eye", "quallens.doc-preview") {
                    run?.let { symbol.get("id")?.asString?.let { id -> preview(it, id) } }
                },
                WorkbenchKit.ghost(WorkbenchKit.text("复制示例", "Copy example"), "copy", "quallens.doc-copy") {
                    text?.let(copyExample)
                }.apply { isEnabled = text != null }))
            add(WorkbenchKit.gap(8))
            add(WorkbenchKit.note("alert", WorkbenchKit.text(
                "示例只有真实编译通过才标记为可用；暂不支持的组件会说明原因。",
                "Examples are marked available only after a real compilation; unsupported components explain why.")))
        }
        fill(content)
    }

    private fun codeBlock(value: String, name: String) = object : JPanel(BorderLayout()) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            copy.color = WorkbenchStyles.card
            copy.fillRoundRect(0, 0, width, height, JBUI.scale(12), JBUI.scale(12))
            copy.dispose(); super.paintComponent(g)
        }
    }.apply {
        this.name = name; isOpaque = false; border = JBUI.Borders.empty(8, 9)
        add(QualityText(value, 9.5f).apply {
            font = Font(Font.MONOSPACED, Font.PLAIN, WorkbenchStyles.font(9.5f).size)
            foreground = WorkbenchStyles.muted
        }, BorderLayout.CENTER)
    }

    private fun table(params: List<JsonObject>, vararg headers: String): JComponent = object : JPanel(GridLayout(0, 4, JBUI.scale(5), JBUI.scale(2))) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
    }.apply {
        isOpaque = false
        headers.forEach { add(WorkbenchKit.label(it, 8.5f, true, WorkbenchStyles.tertiary)) }
        params.forEach { parameter ->
            add(WorkbenchKit.label(parameter.get("name")?.asString.orEmpty(), 9f, false, WorkbenchStyles.text))
            add(WorkbenchKit.label(parameter.get("type")?.asString.orEmpty(), 9f, false, WorkbenchStyles.muted).apply {
                font = Font(Font.MONOSPACED, Font.PLAIN, WorkbenchStyles.font(9f).size)
            })
            add(WorkbenchKit.label(when (parameter.get("role")?.asString) {
                "event" -> WorkbenchKit.text("事件", "Event")
                "slot" -> WorkbenchKit.text("插槽", "Slot")
                else -> WorkbenchKit.text("参数", "Parameter")
            }, 9f, false, WorkbenchStyles.muted))
            add(WorkbenchKit.label(if (parameter.get("optional")?.takeUnless { it.isJsonNull }?.asBoolean == true)
                WorkbenchKit.text("可选", "Optional") else WorkbenchKit.text("必填", "Required"), 9f, false, WorkbenchStyles.tertiary))
        }
    }
}
