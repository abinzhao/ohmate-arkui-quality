package io.quallens.ui

import com.google.gson.JsonObject
import com.intellij.ui.components.JBList
import com.intellij.ui.components.JBScrollPane
import com.intellij.util.ui.JBUI
import java.awt.*
import java.awt.event.ComponentAdapter
import java.awt.event.ComponentEvent
import java.awt.event.MouseAdapter
import java.awt.event.MouseEvent
import javax.swing.*
import javax.swing.event.DocumentEvent
import javax.swing.event.DocumentListener
import javax.swing.plaf.basic.BasicSplitPaneDivider
import javax.swing.plaf.basic.BasicSplitPaneUI
import kotlin.math.max

/** 知识库以资料与故障规则两个页签共享同一全局检索；详情和目录使用同一来源 hash。 */
class KnowledgePanel(private val request: (JsonObject) -> Unit) : JPanel(BorderLayout(0, WorkbenchMetrics.px(10))) {
    val query = JTextField().apply {
        name = "quallens.knowledge-query"; minimumSize = Dimension(0, 28)
        accessibleContext.accessibleName = WorkbenchText.text("全局搜索资料和故障规则", "Search references and fault rules")
        toolTipText = WorkbenchText.text("输入关键词、规则 ID 或错误码后按 Enter 搜索", "Search by keyword, rule ID or error code, then press Enter")
    }
    val entries = JBList(DefaultListModel<JsonObject>()).apply {
        name = "quallens.knowledge-entries"; selectionMode = ListSelectionModel.SINGLE_SELECTION
        accessibleContext.accessibleName = WorkbenchText.text("资料和故障规则结果", "Reference and fault-rule results")
        isOpaque = false; background = WorkbenchStyles.pane; border = WorkbenchMetrics.inset()
    }
    private val listTitle = JLabel("").apply { font = WorkbenchStyles.font(11.5f, true); foreground = WorkbenchStyles.text }
    private val listSummary = JLabel("").apply {
        name = "quallens.knowledge-summary"; font = WorkbenchStyles.font(10.5f); foreground = WorkbenchStyles.tertiary
    }
    private val message = WorkbenchStyles.note("").apply { font = WorkbenchStyles.font(10.5f) }
    private val loadingRow = WorkbenchLoading().apply { name = "quallens.knowledge-loading" }
    private val source = WorkbenchStyles.note("").apply {
        name = "quallens.knowledge-source"; font = WorkbenchStyles.font(10.5f)
        foreground = WorkbenchStyles.tertiary; isOpaque = false; border = WorkbenchMetrics.inset()
        lineWrap = false; wrapStyleWord = false; rows = 1
    }
    private val trustRight = JLabel(WorkbenchText.text("断网可用 · 引用不是现场事实", "Offline · References are not observed facts")).apply {
        font = WorkbenchStyles.font(10.5f); foreground = WorkbenchStyles.tertiary
    }
    private val detailTitle = JLabel("").apply {
        name = "quallens.knowledge-detail-title"; font = WorkbenchStyles.font(16f, true); foreground = WorkbenchStyles.text
    }
    private val detailMeta = WorkbenchStyles.note("").apply {
        name = "quallens.knowledge-detail-meta"; font = WorkbenchStyles.font(10.5f); foreground = WorkbenchStyles.tertiary
        isOpaque = false; border = WorkbenchMetrics.inset(); rows = 1; lineWrap = false; isFocusable = false
    }
    private val rangeBadge = WorkbenchBadge("", WorkbenchStyles.field, WorkbenchStyles.line, WorkbenchStyles.muted, 5, 7, 2, false)
    private val original = WorkbenchHtmlPane().apply {
        name = "quallens.knowledge-original"; isOpaque = true; background = WorkbenchStyles.card
        border = WorkbenchMetrics.inset(17, 20, 22, 20); accessibleContext.accessibleName = WorkbenchText.text("资料原文", "Reference text")
    }
    private val previous = WorkbenchStyles.button(WorkbenchText.text("上一段", "Previous"), "quallens.knowledge-previous") { readPage(max(1, currentStart - 120)) }.apply {
        putClientProperty("quallens.outline", true); font = WorkbenchStyles.font(11.5f)
        border = WorkbenchMetrics.inset(5, 8, 5, 8); icon = WorkbenchIcons.get("arrow-left", 11, WorkbenchStyles.muted)
        iconTextGap = JBUI.scale(4); foreground = WorkbenchStyles.muted
    }
    private val next = WorkbenchStyles.button(WorkbenchText.text("下一段", "Next"), "quallens.knowledge-next") { readPage(currentEnd + 1) }.apply {
        putClientProperty("quallens.outline", true); font = WorkbenchStyles.font(11.5f)
        border = WorkbenchMetrics.inset(5, 8, 5, 8); icon = WorkbenchIcons.get("chevron-right", 11, WorkbenchStyles.muted)
        iconTextGap = JBUI.scale(4); foreground = WorkbenchStyles.muted
    }
    private var sourceText = ""
    private var bodyText = ""
    private var originalMarkup: String? = null
    private var displayMetadata = false
    private val metadata = WorkbenchStyles.quiet(WorkbenchStyles.button(WorkbenchText.text("查看元数据", "Show metadata"), "quallens.knowledge-metadata") {
        displayMetadata = !displayMetadata
        renderOriginal(preservePosition = true)
    }).apply {
        font = WorkbenchStyles.font(11.5f); border = WorkbenchMetrics.inset(5, 7, 5, 7)
    }
    private val detailActions = object : JPanel(WrapLayout().apply {
        hgap = JBUI.scale(4); vgap = JBUI.scale(4)
    }) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
    }.apply {
        isOpaque = false; isVisible = false; border = WorkbenchMetrics.inset(6, 0, 0, 0)
        add(previous); add(next); add(metadata)
    }
    private val search = WorkbenchStyles.primary(WorkbenchStyles.button(
        WorkbenchText.text("搜索", "Search"), "quallens.knowledge-search") { searchGlobal() }).apply {
        icon = WorkbenchIcons.get("search", 13, WorkbenchStyles.onAccent); iconTextGap = JBUI.scale(5)
        font = WorkbenchStyles.font(12f, true); border = WorkbenchMetrics.inset(8, 11, 8, 11)
        putClientProperty("quallens.primary", true)
    }
    private val clearSearch = WorkbenchStyles.quiet(WorkbenchStyles.button(
        WorkbenchText.text("清除", "Clear"), "quallens.knowledge-clear") {
        query.text = ""
        catalog(0, rulesMode)
    }).apply {
        font = WorkbenchStyles.font(12f); border = WorkbenchMetrics.inset(8, 8, 8, 8); iconTextGap = JBUI.scale(4)
    }
    private val catalog = tabButton(WorkbenchText.text("资料库", "References"), "quallens.knowledge-catalog") { selectMode(false) }
    private val rules = tabButton(WorkbenchText.text("故障规则", "Fault rules"), "quallens.knowledge-rules") { selectMode(true) }
    private val tabBar = WorkbenchSurface(10, true).apply {
        name = "quallens.knowledge-tabs"; layout = FlowLayout(FlowLayout.LEFT, JBUI.scale(2), 0)
        background = WorkbenchStyles.pane; border = WorkbenchMetrics.inset(3, 3, 3, 3); add(catalog); add(rules)
    }
    private val searchSurface = object : WorkbenchSurface(10, true) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun getMinimumSize() = Dimension(0, preferredSize.height)
        override fun paintComponent(g: Graphics) {
            super.paintComponent(g)
            if (query.isFocusOwner) {
                val copy = g.create() as Graphics2D
                copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                copy.color = WorkbenchStyles.accent; copy.stroke = BasicStroke(JBUI.scale(1.5f))
                val arc = WorkbenchMetrics.px(10)
                copy.drawRoundRect(0, 0, width - 1, height - 1, arc, arc); copy.dispose()
            }
        }
    }.apply {
        background = WorkbenchStyles.field; layout = BorderLayout(JBUI.scale(8), 0); border = WorkbenchMetrics.inset(4, 10, 4, 10)
        add(JLabel(WorkbenchIcons.get("search", 14, WorkbenchStyles.tertiary)), BorderLayout.WEST)
        query.isOpaque = false; query.border = WorkbenchMetrics.inset(0); query.background = WorkbenchStyles.field
        query.font = WorkbenchStyles.font(12.5f); query.minimumSize = Dimension(0, 25)
        add(query, BorderLayout.CENTER)
        add(WorkbenchBadge("Enter", WorkbenchStyles.field, WorkbenchStyles.line, WorkbenchStyles.tertiary, 5, 5, 1, false), BorderLayout.EAST)
    }
    private val entriesScroll = scroll(entries).apply { border = WorkbenchMetrics.inset() }
    private val detailScroll = scroll(original).apply { border = WorkbenchMetrics.inset() }
    private val detailTitleRow = JPanel(BorderLayout()).apply {
        isOpaque = false; add(detailTitle, BorderLayout.CENTER)
    }
    private val detailMetaRow = JPanel(BorderLayout(JBUI.scale(8), 0)).apply {
        isOpaque = false; border = WorkbenchMetrics.inset(6, 0, 0, 0)
        add(detailMeta, BorderLayout.CENTER); add(rangeBadge, BorderLayout.EAST)
    }
    private val detailHead = JPanel(BorderLayout(0, 0)).apply {
        isOpaque = false; border = WorkbenchMetrics.inset(13, 16, 9, 16)
        add(detailTitleRow, BorderLayout.NORTH); add(detailMetaRow, BorderLayout.CENTER)
        add(detailActions, BorderLayout.SOUTH)
    }
    private val readingHost = WorkbenchSurface(12, true).apply {
        background = WorkbenchStyles.card; border = WorkbenchMetrics.inset(1, 1, 1, 1)
        layout = BorderLayout(); add(detailScroll, BorderLayout.CENTER)
    }
    private val detailContent = JPanel(BorderLayout()).apply {
        isOpaque = false; border = WorkbenchMetrics.inset(0, 16, 9, 16)
        add(readingHost, BorderLayout.CENTER)
    }
    private val emptyClear = WorkbenchStyles.button(WorkbenchText.text("清除搜索", "Clear search"), "quallens.knowledge-empty-clear") {
        query.text = ""
        catalog(0, rulesMode)
    }.apply {
        putClientProperty("quallens.outline", true); font = WorkbenchStyles.font(12f, true)
        border = WorkbenchMetrics.inset(6, 11, 6, 11); foreground = WorkbenchStyles.text
        icon = WorkbenchIcons.get("close", 11, WorkbenchStyles.muted); iconTextGap = JBUI.scale(5)
    }
    private val emptyTitle = JLabel("").apply { font = WorkbenchStyles.font(14f, true); foreground = WorkbenchStyles.text }
    private val emptyBody = JLabel("").apply { font = WorkbenchStyles.font(12f); foreground = WorkbenchStyles.tertiary }
    private val detailEmpty = JPanel(GridBagLayout()).apply {
        isOpaque = false; border = WorkbenchMetrics.inset(0, 16, 9, 16)
        val inner = JPanel(GridBagLayout()).apply {
            isOpaque = false; preferredSize = JBUI.size(420, 260)
            val box = JPanel().apply {
                isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS)
                add(JLabel(WorkbenchIcons.get("search", 22, WorkbenchStyles.accent)).apply {
                    alignmentX = Component.CENTER_ALIGNMENT
                    border = WorkbenchMetrics.inset(0, 0, 8, 0)
                })
                emptyTitle.alignmentX = Component.CENTER_ALIGNMENT; add(emptyTitle)
                add(Box.createVerticalStrut(WorkbenchMetrics.px(6)))
                emptyBody.alignmentX = Component.CENTER_ALIGNMENT; add(emptyBody)
                add(Box.createVerticalStrut(WorkbenchMetrics.px(12)))
                emptyClear.alignmentX = Component.CENTER_ALIGNMENT; add(emptyClear)
            }
            add(box)
        }
        add(inner)
    }
    private val detailCards = JPanel(CardLayout()).apply {
        isOpaque = false
        add(JPanel(BorderLayout()).apply {
            isOpaque = false; add(detailHead, BorderLayout.NORTH); add(detailContent, BorderLayout.CENTER)
        }, "content")
        add(detailEmpty, "empty")
    }
    private val trustBar = object : JPanel(BorderLayout(JBUI.scale(8), 0)) {
        override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
        override fun paintComponent(g: Graphics) {
            g.color = WorkbenchStyles.line; g.fillRect(0, 0, width, WorkbenchMetrics.hairline)
            super.paintComponent(g)
        }
    }.apply {
        isOpaque = false; border = WorkbenchMetrics.inset(9, 16, 10, 16)
        add(JPanel(BorderLayout(JBUI.scale(5), 0)).apply {
            isOpaque = false
            add(JLabel(WorkbenchIcons.get("check-circle", 12, WorkbenchStyles.success)), BorderLayout.WEST)
            add(source, BorderLayout.CENTER)
        }, BorderLayout.CENTER)
        add(trustRight, BorderLayout.EAST)
    }
    private val listHead = JPanel(BorderLayout(JBUI.scale(8), 0)).apply {
        isOpaque = false; border = WorkbenchMetrics.inset(11, 13, 7, 12)
        add(listTitle, BorderLayout.WEST); add(listSummary, BorderLayout.EAST)
    }
    private val statusRow = JPanel(BorderLayout(0, JBUI.scale(3))).apply {
        isOpaque = false; border = WorkbenchMetrics.inset(2, 12, 6, 12)
        add(loadingRow, BorderLayout.NORTH); add(message, BorderLayout.CENTER)
    }
    private val entriesHost = JPanel(CardLayout()).apply {
        isOpaque = false; add(entriesScroll, "list")
        add(JPanel(GridBagLayout()).apply {
            isOpaque = false
            add(JLabel(WorkbenchText.text("当前页签没有命中的资料或规则", "No matching references or rules in this tab")).apply {
                font = WorkbenchStyles.font(11.5f); foreground = WorkbenchStyles.tertiary
            })
        }, "empty")
    }
    private var offset = 0
    private var total = 0
    private var busy = false
    private var rulesMode = false
    private var populating = false
    private var searchActive = false
    private var lastSearch = ""
    private var globalItems: List<JsonObject> = emptyList()
    private var documentCount = 0
    private var ruleCount = 0
    private var currentStart = 1
    private var currentEnd = 0
    private var currentTotal = 0
    private var currentRule = false
    private var loadedOnce = false

    private inner class EntryRow : JPanel(null) {
        private val icon = object : JComponent() {
            var rule = false; var selected = false
            init { isOpaque = false }
            override fun getPreferredSize() = JBUI.size(26, 26)
            override fun getMinimumSize() = preferredSize
            override fun getMaximumSize() = preferredSize
            override fun paintComponent(g: Graphics) {
                val copy = g.create() as Graphics2D
                copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
                val arc = WorkbenchMetrics.px(7)
                copy.color = when {
                    rule && selected -> WorkbenchStyles.tint(WorkbenchStyles.warning)
                    rule -> WorkbenchStyles.card
                    selected -> WorkbenchStyles.selection
                    else -> WorkbenchStyles.card
                }
                copy.fillRoundRect(0, 0, width, height, arc, arc)
                copy.color = when {
                    rule -> WorkbenchStyles.tint(WorkbenchStyles.warning)
                    selected -> WorkbenchStyles.accent
                    else -> WorkbenchStyles.line
                }
                copy.drawRoundRect(0, 0, width - 1, height - 1, arc, arc)
                copy.dispose()
                val glyph = WorkbenchIcons.get(if (rule) "alert" else "file-code", 14,
                    if (rule) WorkbenchStyles.warning else if (selected) WorkbenchStyles.accent else WorkbenchStyles.muted)
                glyph.paintIcon(this, g, (width - glyph.iconWidth) / 2, (height - glyph.iconHeight) / 2)
            }
        }
        private val overline = JLabel("").apply {
            font = java.awt.Font(java.awt.Font.MONOSPACED, java.awt.Font.PLAIN, WorkbenchStyles.font(9.5f).size)
            foreground = WorkbenchStyles.tertiary
        }
        private val title = JLabel("").apply { font = WorkbenchStyles.font(12.5f, true); foreground = WorkbenchStyles.text }
        private val snippet = WorkbenchStyles.note("").apply {
            font = WorkbenchStyles.font(11.5f); foreground = WorkbenchStyles.tertiary
            isOpaque = false; border = WorkbenchMetrics.inset(); rows = 2; lineWrap = true; wrapStyleWord = true; isFocusable = false
        }
        private val copyPanel = JPanel(null).apply {
            isOpaque = false; add(overline); add(title); add(snippet)
        }
        var selectedState = false
        var accessible = ""
        private var hasOverline = false
        private var hasSnippet = false
        init {
            isOpaque = false; border = WorkbenchMetrics.inset(8, 10, 8, 9)
            add(icon); add(copyPanel)
        }
        fun configure(rule: Boolean, overlineText: String, titleText: String, snippetText: String, isSelected: Boolean) {
            icon.rule = rule; icon.selected = isSelected; selectedState = isSelected
            hasOverline = overlineText.isNotBlank()
            overline.isVisible = hasOverline; overline.text = overlineText
            title.text = titleText; title.foreground = WorkbenchStyles.text
            hasSnippet = snippetText.isNotBlank()
            snippet.isVisible = hasSnippet; snippet.text = snippetText
            snippet.foreground = if (isSelected) WorkbenchStyles.muted else WorkbenchStyles.tertiary
            getAccessibleContext().accessibleName = accessible
            snippet.isVisible = hasSnippet
            icon.repaint(); revalidate()
        }
        private fun contentHeight(): Int {
            val over = if (hasOverline) overline.preferredSize.height else 0
            val titleHeight = title.preferredSize.height
            val snippetHeight = if (hasSnippet) snippet.getFontMetrics(snippet.font).height * 2 + JBUI.scale(2) else 0
            return over + titleHeight + JBUI.scale(2) + snippetHeight
        }
        override fun getPreferredSize(): Dimension {
            val vertical = insets.top + insets.bottom
            return Dimension(JBUI.scale(220), maxOf(icon.preferredSize.height + vertical, contentHeight() + vertical))
        }
        override fun doLayout() {
            val pad = insets
            val iconSize = icon.preferredSize
            icon.setBounds(pad.left, pad.top + ((height - pad.top - pad.bottom - iconSize.height) / 2).coerceAtLeast(0),
                iconSize.width, iconSize.height)
            val copyX = pad.left + iconSize.width + JBUI.scale(9)
            val copyW = (width - pad.right - copyX).coerceAtLeast(0)
            val copyH = (height - pad.top - pad.bottom).coerceAtLeast(0)
            copyPanel.setBounds(copyX, pad.top, copyW, copyH)
            var y = 0
            if (hasOverline) {
                val h = overline.preferredSize.height
                overline.setBounds(0, y, copyW, h); y += h
            }
            val titleH = title.preferredSize.height
            title.setBounds(0, y, copyW, titleH); y += titleH + JBUI.scale(2)
            if (hasSnippet) {
                val remaining = (copyH - y).coerceAtLeast(snippet.getFontMetrics(snippet.font).height)
                snippet.setBounds(0, y, copyW, remaining)
            }
        }
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            val arc = WorkbenchMetrics.radiusControl
            if (selectedState) {
                copy.color = WorkbenchStyles.selection
                copy.fillRoundRect(0, 0, width, height, arc, arc)
                copy.color = WorkbenchStyles.line; copy.drawRoundRect(0, 0, width - 1, height - 1, arc, arc)
                copy.color = WorkbenchStyles.accent
                copy.fillRoundRect(2, JBUI.scale(9), JBUI.scale(2), height - JBUI.scale(18), JBUI.scale(2), JBUI.scale(2))
            }
            copy.dispose(); super.paintComponent(g)
        }
    }

    init {
        name = "quallens.knowledge"; isOpaque = true; background = WorkbenchStyles.canvas
        border = WorkbenchMetrics.inset(10, 16, 10, 16); layout = BorderLayout(0, WorkbenchMetrics.px(8))

        val searchWrap = JPanel(BorderLayout(JBUI.scale(6), 0)).apply {
            isOpaque = false; add(searchSurface, BorderLayout.CENTER)
            add(JPanel(FlowLayout(FlowLayout.RIGHT, JBUI.scale(5), 0)).apply {
                isOpaque = false; add(clearSearch); add(search)
            }, BorderLayout.EAST)
        }
        val toolbar = JPanel(BorderLayout(JBUI.scale(10), 0)).apply {
            name = "quallens.knowledge-toolbar"; isOpaque = false
            add(tabBar, BorderLayout.WEST); add(searchWrap, BorderLayout.CENTER)
        }
        add(toolbar, BorderLayout.NORTH)

        val listPanel = JPanel(BorderLayout(0, JBUI.scale(4))).apply {
            isOpaque = true; background = WorkbenchStyles.pane
            add(listHead, BorderLayout.NORTH); add(entriesHost, BorderLayout.CENTER); add(statusRow, BorderLayout.SOUTH)
        }
        val split = JSplitPane(JSplitPane.HORIZONTAL_SPLIT, listPanel, object : JPanel(BorderLayout()) {
            init {
                isOpaque = true; background = WorkbenchStyles.canvas
                add(detailCards, BorderLayout.CENTER); add(trustBar, BorderLayout.SOUTH)
            }
        }).apply {
            name = "quallens.knowledge-split"; background = WorkbenchStyles.canvas
            setUI(object : BasicSplitPaneUI() {
                override fun createDefaultDivider() = object : BasicSplitPaneDivider(this) {
                    init { border = WorkbenchMetrics.inset(); background = WorkbenchStyles.pane }
                    override fun paint(graphics: Graphics) {
                        graphics.color = WorkbenchStyles.pane
                        graphics.fillRect(0, 0, width, height)
                        graphics.color = WorkbenchStyles.line
                        graphics.drawLine(width / 2, 0, width / 2, height)
                    }
                }
            })
            resizeWeight = .28; isContinuousLayout = true
            dividerSize = JBUI.scale(8); border = WorkbenchMetrics.inset()
            var splitSized = false
            addComponentListener(object : ComponentAdapter() {
                override fun componentResized(e: ComponentEvent) {
                    if (!splitSized && width > JBUI.scale(200)) {
                        splitSized = true
                        dividerLocation = (width * 0.34).toInt().coerceAtLeast(JBUI.scale(220))
                    }
                }
            })
        }
        val splitHost = WorkbenchSurface(12, true).apply {
            background = WorkbenchStyles.canvas; border = WorkbenchMetrics.inset(1, 1, 1, 1)
            layout = BorderLayout(); add(split, BorderLayout.CENTER)
        }
        add(splitHost, BorderLayout.CENTER)
        SwingUtilities.invokeLater {
            if (split.width > JBUI.scale(200)) split.dividerLocation = (split.width * 0.33).toInt()
        }

        val renderer = object : JPanel(), ListCellRenderer<JsonObject> {
            private val row = EntryRow()
            override fun getListCellRendererComponent(list: JList<out JsonObject>, value: JsonObject, index: Int,
                                                      isSelected: Boolean, cellHasFocus: Boolean): Component {
                val sourcePath = value.get("source")?.asString.orEmpty()
                val explicitHeading = value.get("heading")?.asString?.takeIf { it.isNotBlank() }
                val heading = explicitHeading ?: sourceTitle(sourcePath)
                val snippet = value.get("snippet")?.asString?.takeIf { it.isNotBlank() }
                    ?: value.get("excerpt")?.asString?.take(180)?.takeIf { it.isNotBlank() }
                    ?: sourcePath.takeIf { it.isNotBlank() && it != heading && it != explicitHeading }
                val body = snippet.orEmpty().lineSequence().map { line ->
                    line.trim().trimStart('#', '>', '`', '*', '-').trim()
                }.filter { line -> line.isNotBlank() && line.any(Char::isLetterOrDigit) }
                    .joinToString(" ").take(180)
                val rule = value.get("faultRule")?.asBoolean == true || value.get("type")?.asString == "fault-rule"
                var overline = ""
                var titleText = heading
                if (rule) {
                    val splitIndex = heading.indexOf(" · ")
                    if (splitIndex > 0) {
                        overline = heading.substring(0, splitIndex)
                        titleText = heading.substring(splitIndex + 3)
                    }
                }
                val display = if (body.isBlank() || body == heading) heading else "$heading\n$body"
                row.accessible = display
                row.configure(rule, overline, titleText, body, isSelected)
                row.toolTipText = sourcePath.ifBlank { explicitHeading }
                row.setSize(list.width.coerceAtLeast(1), row.preferredSize.height)
                row.doLayout()
                return row
            }
        }
        entries.cellRenderer = renderer
        entries.addListSelectionListener { if (!it.valueIsAdjusting && !populating) readSelected() }
        entriesScroll.verticalScrollBar.addAdjustmentListener { maybeLoadMore() }
        query.addActionListener { search.doClick() }
        query.document.addDocumentListener(object : DocumentListener {
            override fun insertUpdate(e: DocumentEvent) = updateButtons()
            override fun removeUpdate(e: DocumentEvent) = updateButtons()
            override fun changedUpdate(e: DocumentEvent) = updateButtons()
        })
        updateTabs()
        updateButtons()
        updateListEmpty()
    }

    private fun tabButton(text: String, id: String, action: () -> Unit) = object : JToggleButton(text, false) {
        init {
            name = id; isOpaque = false; isContentAreaFilled = false; isBorderPainted = false; isFocusPainted = false
            font = WorkbenchStyles.font(12f, false); foreground = WorkbenchStyles.muted
            border = WorkbenchMetrics.inset(4, 10, 4, 10); cursor = Cursor.getPredefinedCursor(Cursor.HAND_CURSOR)
            addActionListener { action() }
        }
        override fun updateUI() {
            super.updateUI()
            font = WorkbenchStyles.font(12f, isSelected)
            foreground = if (isSelected) WorkbenchStyles.accent else WorkbenchStyles.muted
        }
        override fun paintComponent(g: Graphics) {
            val copy = g.create() as Graphics2D
            copy.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            val arc = WorkbenchMetrics.radiusControl
            if (isSelected) {
                copy.color = WorkbenchStyles.selection
                copy.fillRoundRect(0, 0, width, height, arc, arc)
                copy.color = WorkbenchStyles.tint(WorkbenchStyles.accent)
                copy.drawRoundRect(0, 0, width - 1, height - 1, arc, arc)
            }
            if (isFocusOwner) {
                copy.color = WorkbenchStyles.accent; copy.stroke = BasicStroke(JBUI.scale(1.5f))
                copy.drawRoundRect(0, 0, width - 1, height - 1, arc, arc)
            }
            copy.dispose(); super.paintComponent(g)
        }
    }

    private fun sourceTitle(path: String): String {
        val name = path.substringAfterLast('/')
        return if (name.equals("SKILL.md", true) && '/' in path) path.substringBeforeLast('/').substringAfterLast('/') else name
    }
    private fun scroll(component: JComponent) = JBScrollPane(component).apply {
        minimumSize = Dimension(0, 80); horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
        border = WorkbenchMetrics.inset(); viewport.background = WorkbenchStyles.pane; isOpaque = false
    }
    private fun selectMode(value: Boolean) {
        if (rulesMode == value && total > 0) return
        rulesMode = value
        updateTabs()
        if (searchActive) renderGlobal() else catalog(0, value)
    }
    private fun updateTabs() {
        catalog.text = WorkbenchText.text("资料库", "References")
        rules.text = WorkbenchText.text("故障规则", "Fault rules")
        catalog.isSelected = !rulesMode; rules.isSelected = rulesMode
        catalog.font = WorkbenchStyles.font(12f, !rulesMode); rules.font = WorkbenchStyles.font(12f, rulesMode)
        catalog.foreground = if (rulesMode) WorkbenchStyles.muted else WorkbenchStyles.accent
        rules.foreground = if (rulesMode) WorkbenchStyles.accent else WorkbenchStyles.muted
    }
    private fun searchGlobal() {
        if (query.text.isBlank()) return
        lastSearch = query.text.trim()
        request(JsonObject().apply {
            addProperty("operation", "knowledge.searchGlobal"); addProperty("query", lastSearch)
            addProperty("type", "all"); addProperty("offset", 0); addProperty("limit", 100)
        })
    }
    fun catalog(start: Int = 0, faultRules: Boolean = false) {
        searchActive = false; globalItems = emptyList(); updateTabs()
        request(JsonObject().apply {
            addProperty("operation", if (faultRules) "knowledge.rules" else "knowledge.catalog"); addProperty("offset", start); addProperty("limit", 40)
        })
    }
    private fun readSelected() {
        entries.selectedValue?.let { value ->
            detailTitle.text = value.get("heading")?.asString ?: sourceTitle(value.get("source")?.asString.orEmpty())
            read(value, value.get("startLine")?.asInt ?: 1)
        }
    }
    private fun readFirst() { if (entries.selectedIndex == 0) readSelected() }
    private fun read(value: JsonObject, start: Int) = request(JsonObject().apply {
        val faultRule = value.get("faultRule")?.asBoolean == true
        currentRule = faultRule
        addProperty("operation", if (faultRule) "knowledge.rules" else "knowledge.read")
        addProperty("id", (value.get("documentId") ?: value.get("id")).asString)
        addProperty("sourceHash", value.get("sourceHash").asString)
        if (!faultRule) { addProperty("startLine", start); addProperty("endLine", start + 119) }
    })
    private fun readPage(start: Int) {
        entries.selectedValue?.let { read(it, start) }
    }
    /** 目录触底续读下一页；搜索状态只使用服务端排序结果，不混入目录分页。 */
    private fun maybeLoadMore() {
        if (busy || populating || searchActive) return
        val range = entriesScroll.verticalScrollBar.model
        if (range.value + range.extent < range.maximum - JBUI.scale(8)) return
        if ((entries.model as DefaultListModel<JsonObject>).isEmpty() || offset + 40 >= total) return
        catalog(offset + 40, rulesMode)
    }
    fun loading(value: Boolean, text: String) {
        busy = value
        if (value) {
            loadingRow.start(text); message.text = ""
        } else { loadingRow.stop() }
        updateButtons(); updateListEmpty()
    }
    fun failure(text: String) {
        val friendly = when {
            text.contains("KNOWLEDGE_STALE") -> WorkbenchText.text("资料版本已更新，请重新搜索", "References changed; search again")
            text.contains("KNOWLEDGE_RANGE") -> WorkbenchText.text("读取范围无效，请重新选择条目", "Invalid read range; select an item again")
            else -> text
        }
        loading(false, friendly)
        message.text = friendly; message.foreground = WorkbenchStyles.danger
        renderMarkup("<h2>${WorkbenchText.text("暂时无法读取", "Unable to read")}</h2><p>${TaskCommand.escape(friendly)}</p>")
        source.text = WorkbenchText.text("请求失败，查询内容已保留，可重试。", "Request failed; the query is preserved and can be retried.")
        showDetailContent()
    }
    fun showResult(result: JsonObject) {
        busy = false; loadingRow.stop(); loadedOnce = true; message.foreground = WorkbenchStyles.tertiary
        when {
            result.get("kind")?.asString == "global-search" -> showGlobal(result)
            result.has("items") -> showCatalog(result)
            else -> showRead(result)
        }
        updateButtons(); updateListEmpty()
    }
    private fun showGlobal(result: JsonObject) {
        searchActive = true
        documentCount = result.getAsJsonObject("counts")?.get("documents")?.asInt ?: 0
        ruleCount = result.getAsJsonObject("counts")?.get("rules")?.asInt ?: 0
        globalItems = result.getAsJsonArray("items")?.map { it.asJsonObject } ?: emptyList()
        updateTabs()
        renderGlobal()
    }
    private fun renderGlobal() {
        fun literal(item: JsonObject) = lastSearch.isNotBlank() &&
            listOf("heading", "source", "snippet", "excerpt", "ruleId", "id").any { key ->
                item.get(key)?.takeIf { it.isJsonPrimitive }?.asString?.contains(lastSearch, ignoreCase = true) == true
            }
        val filtered = globalItems.filter { if (rulesMode) it.get("type")?.asString == "fault-rule" else it.get("type")?.asString != "fault-rule" }
            .sortedByDescending { literal(it) }
        val model = entries.model as DefaultListModel<JsonObject>
        populating = true
        try {
            model.clear(); filtered.forEach(model::addElement)
            offset = 0; total = filtered.size
            entries.selectedIndex = if (model.isEmpty) -1 else 0
        } finally { populating = false }
        listTitle.text = WorkbenchText.text("搜索结果", "Results")
        if (filtered.isEmpty()) {
            detailTitle.text = ""; detailMeta.text = ""; detailActions.isVisible = false
            renderMarkup("<h2>${WorkbenchText.text("没有匹配结果", "No matching results")}</h2><p>${
                WorkbenchText.text("当前页签没有命中项，可切换页签或清除搜索。", "No hits in this tab; switch tabs or clear the search.")
            }</p>")
            source.text = WorkbenchText.text("检索范围：内置资料与故障规则。", "Search scope: built-in references and fault rules.")
            listSummary.text = WorkbenchText.text("资料 $documentCount · 故障规则 $ruleCount", "References $documentCount · Fault rules $ruleCount")
            message.text = WorkbenchText.text("资料 $documentCount · 故障规则 $ruleCount", "References $documentCount · Fault rules $ruleCount")
            showDetailEmpty(
                WorkbenchText.text("没有匹配结果", "No matching results"),
                WorkbenchText.text("当前页签没有命中项，可切换页签或清除搜索。", "No hits in this tab; switch tabs or clear the search."))
        } else {
            val direct = filtered.count { literal(it) }
            val related = filtered.size - direct
            listSummary.text = WorkbenchText.text("字面匹配 $direct · 相关建议 $related", "$direct literal · $related related")
            message.text = ""
            source.text = WorkbenchText.text("已打开当前页签首条；检索结果不是现场结论。", "First item opened; search results are not observed facts.")
            showDetailContent()
            readFirst()
        }
        updateListEmpty()
    }
    private fun showCatalog(result: JsonObject) {
        searchActive = false
        val faultRules = result.get("ruleCatalog")?.asBoolean == true
        val start = result.get("offset")?.asInt ?: 0
        val model = entries.model as DefaultListModel<JsonObject>
        populating = true
        try {
            rulesMode = faultRules; updateTabs()
            if (start == 0) model.clear()
            result.getAsJsonArray("items")?.forEach { model.addElement(it.asJsonObject) }
            offset = start; total = result.get("total")?.asInt ?: 0
            if (start == 0) {
                detailTitle.text = ""; detailMeta.text = ""; detailActions.isVisible = false
                original.text = ""; entries.selectedIndex = if (model.isEmpty) -1 else 0
            }
        } finally { populating = false }
        listTitle.text = if (rulesMode) WorkbenchText.text("故障规则", "Fault rules") else WorkbenchText.text("资料目录", "References")
        listSummary.text = if (model.isEmpty()) WorkbenchText.text("0 条", "0") else
            WorkbenchText.text("${model.size()} / $total 条", "${model.size()} / $total")
        message.text = if (model.isEmpty()) WorkbenchText.text("暂无资料", "No references")
            else WorkbenchText.text("${model.size()} / $total 条 · ${if (rulesMode) "故障规则" else "资料目录"}",
                "${model.size()} / $total · ${if (rulesMode) "Fault rules" else "Catalog"}")
        if (start == 0) source.text = WorkbenchText.text("已自动打开首条；引用不是现场结论。", "First entry opened; references are not observed facts.")
        if (start == 0 && model.isEmpty()) {
            showDetailEmpty(WorkbenchText.text("暂无资料", "No references"),
                WorkbenchText.text("当前页签没有可读取的资料，可切换页签或清除搜索。", "No references in this tab; switch tabs or clear the search."))
        } else if (start == 0 && !model.isEmpty) {
            showDetailContent()
            readFirst()
        }
        updateListEmpty()
    }
    private fun showRead(result: JsonObject) {
        currentStart = result.get("startLine")?.asInt ?: 1
        sourceText = result.get("text")?.asString.orEmpty()
        val frontMatter = Regex("""\A---[ \t]*\r?\n(?=[\w-]+[ \t]*:)[\s\S]*?\r?\n---[ \t]*\r?\n""")
        bodyText = if (currentStart == 1) sourceText.replaceFirst(frontMatter, "").trimStart('\r', '\n') else sourceText
        displayMetadata = false
        renderOriginal()
        currentEnd = result.get("endLine")?.asInt ?: currentStart
        currentTotal = result.get("totalLines")?.asInt ?: currentEnd
        val truncated = result.get("truncated")?.asBoolean == true || currentEnd < currentTotal
        val version = result.get("versionScope")?.asString?.takeIf { it.isNotBlank() }
            ?: WorkbenchText.text("版本范围未声明", "Version scope not declared")
        val sourcePath = result.get("source")?.asString.orEmpty()
        val sourceHash = result.get("sourceHash")?.asString.orEmpty()
        source.text = "SHA-256 ${sourceHash.take(12)} · " + WorkbenchText.text("原文 hash 已核验", "Source hash verified")
        source.toolTipText = "SHA-256 $sourceHash · $currentStart:$currentEnd / $currentTotal"
        detailMeta.text = listOf(sourcePath, version).filter { it.isNotBlank() }.joinToString(" · ")
        detailMeta.toolTipText = listOf(sourcePath, version, "$currentStart:$currentEnd / $currentTotal").filter { it.isNotBlank() }.joinToString(" · ")
        if (currentRule) {
            updateRuleBadge()
        } else {
            rangeBadge.update(WorkbenchText.text("行 $currentStart–$currentEnd / $currentTotal", "Lines $currentStart–$currentEnd / $currentTotal"),
                WorkbenchStyles.field, WorkbenchStyles.line, WorkbenchStyles.muted)
        }
        rangeBadge.isVisible = true
        previous.isEnabled = !currentRule && currentStart > 1
        next.isEnabled = !currentRule && currentEnd < currentTotal
        previous.isVisible = !currentRule
        next.isVisible = !currentRule
        metadata.isVisible = bodyText != sourceText
        detailActions.isVisible = !currentRule || metadata.isVisible
        message.text = if (truncated) WorkbenchText.text("本段已截断，可继续读取后续内容", "Section truncated; continue to the next range") else ""
        showDetailContent()
    }
    private fun updateRuleBadge() {
        rangeBadge.update(WorkbenchText.text("只读规则", "Read-only rule"),
            WorkbenchStyles.tint(WorkbenchStyles.warning), WorkbenchStyles.line, WorkbenchStyles.warning)
    }
    fun themeChanged() {
        updateTabs()
        if (currentRule && rangeBadge.isVisible) updateRuleBadge()
        originalMarkup?.let { markup ->
            val dot = original.caret.dot
            val mark = original.caret.mark
            renderMarkup(markup, preservePosition = true)
            val length = original.document.length
            original.caret.setDot(mark.coerceAtMost(length))
            original.caret.moveDot(dot.coerceAtMost(length))
        }
        revalidate(); repaint()
    }
    private fun showDetailContent() {
        (detailCards.layout as CardLayout).show(detailCards, "content")
    }
    private fun showDetailEmpty(title: String, body: String) {
        emptyTitle.text = title; emptyBody.text = body
        emptyClear.isVisible = searchActive || query.text.isNotBlank()
        (detailCards.layout as CardLayout).show(detailCards, "empty")
    }
    private fun updateListEmpty() {
        val model = entries.model as DefaultListModel<JsonObject>
        if (!busy && loadedOnce && model.isEmpty()) {
            (entriesHost.layout as CardLayout).show(entriesHost, "empty")
        } else {
            (entriesHost.layout as CardLayout).show(entriesHost, "list")
        }
    }
    private fun readingCss(): String = """
        body { margin: 0; font-size: ${WorkbenchStyles.font(13.5f).size}px; line-height: 1.7; color: ${WorkbenchStyles.rgb(WorkbenchStyles.text)}; }
        h1 { font-size: ${WorkbenchStyles.font(18f).size}px; margin: 4px 0 12px; }
        h2 { font-size: ${WorkbenchStyles.font(15f).size}px; margin: 18px 0 8px; }
        h2:first-child { margin-top: 0; }
        h3, h4, h5, h6 { font-size: ${WorkbenchStyles.font(13.5f).size}px; margin: 13px 0 6px; }
        p { margin: 0 0 10px; }
        ul, ol { margin: 4px 0 12px 20px; } li { margin-bottom: 5px; }
        a { color: ${WorkbenchStyles.rgb(WorkbenchStyles.accent)}; }
        code { font-family: monospace; font-size: ${WorkbenchStyles.font(11.8f).size}px; color: ${WorkbenchStyles.rgb(WorkbenchStyles.text)}; background: ${WorkbenchStyles.rgb(WorkbenchStyles.card)}; }
        pre { font-family: monospace; font-size: ${WorkbenchStyles.font(11.8f).size}px; background: ${WorkbenchStyles.rgb(WorkbenchStyles.field)}; border: 1px solid ${WorkbenchStyles.rgb(WorkbenchStyles.line)}; margin: 8px 0 12px; padding: 10px 12px; }
        blockquote { margin: 8px 0 12px; padding: 9px 12px; color: ${WorkbenchStyles.rgb(WorkbenchStyles.text)}; background: ${WorkbenchStyles.rgb(WorkbenchStyles.field)}; border-left: 2px solid ${WorkbenchStyles.rgb(WorkbenchStyles.accent)}; }
        table { border-spacing: 0; margin: 6px 0 12px; } th { background: ${WorkbenchStyles.rgb(WorkbenchStyles.field)}; text-align: left; }
        td, th { padding: 5px 7px; border-bottom: 1px solid ${WorkbenchStyles.rgb(WorkbenchStyles.line)}; vertical-align: top; }
    """.trimIndent()
    private fun renderOriginal(preservePosition: Boolean = false) {
        metadata.isVisible = bodyText != sourceText
        val actionLabel = if (displayMetadata) WorkbenchText.text("仅看正文", "Body only") else WorkbenchText.text("查看元数据", "Show metadata")
        metadata.text = actionLabel
        metadata.toolTipText = actionLabel
        metadata.accessibleContext.accessibleName = actionLabel
        val frontMatter = if (displayMetadata) sourceText.dropLast(bodyText.length) else ""
        var content = bodyText
        val firstLine = content.lineSequence().firstOrNull { it.isNotBlank() }
        if (firstLine != null && firstLine.startsWith("# ") && detailTitle.text.isNotBlank() &&
            firstLine.removePrefix("# ").trim().equals(detailTitle.text.trim(), ignoreCase = true)) {
            content = content.lineSequence().dropWhile { it != firstLine }.drop(1).joinToString("\n").trimStart('\r', '\n')
        }
        val body = TaskCommand.markdown(content)
        val markup = if (frontMatter.isBlank()) body else
            body.replaceFirst("<body>", "<body><pre>${TaskCommand.escape(frontMatter.trimEnd())}</pre>")
        renderMarkup(markup, preservePosition)
    }
    private fun renderMarkup(markup: String, preservePosition: Boolean = false) {
        val position = detailScroll.viewport.viewPosition
        // Markdown 可复用；Swing 的 HTML 样式保存具体色值，必须在主题变化后重新生成。
        originalMarkup = markup
        original.text = WorkbenchStyles.html(markup, readingCss())
        if (preservePosition) SwingUtilities.invokeLater {
            if (originalMarkup === markup) detailScroll.viewport.viewPosition = position
        }
        else original.caretPosition = 0
    }
    private fun updateButtons() {
        search.isEnabled = !busy && query.text.isNotBlank()
        clearSearch.isVisible = searchActive || query.text.isNotBlank()
        clearSearch.isEnabled = !busy
        catalog.isEnabled = !busy; rules.isEnabled = !busy
    }
}
