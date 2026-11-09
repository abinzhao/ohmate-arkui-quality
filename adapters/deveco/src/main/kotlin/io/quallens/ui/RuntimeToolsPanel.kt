package io.quallens.ui

import com.google.gson.JsonObject
import com.google.gson.JsonArray
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.DocumentAdapter
import com.intellij.util.ui.JBUI
import java.awt.BorderLayout
import java.awt.Dimension
import java.nio.file.Path
import javax.swing.*
import javax.swing.event.DocumentEvent

/** 表单只映射已登记参数，不拼命令；副作用统一转任务页核对审批。 */
class RuntimeToolsPanel @JvmOverloads constructor(private val request: (JsonObject) -> Unit, private val projectRoot: String? = null) : JPanel(BorderLayout(0, 8)) {
    private fun t(zh: String, en: String) = WorkbenchText.text(zh, en)
    private val forms = ToolCatalog.forms()
    private val group = JComboBox(ToolGroup.entries.map { t(it.zh, it.en) }.toTypedArray()).apply {
        name = "quallens.tool-group"; accessibleContext.accessibleName = t("任务分类", "Task category")
    }
    private val choice = JComboBox<ToolForm>().apply {
        name = "quallens.tool-choice"; minimumSize = Dimension(0, 28); accessibleContext.accessibleName = t("操作", "Operation")
    }
    private val fields = linkedMapOf<ToolField, JComponent>()
    private val drafts = HashMap<String, Map<String, String>>()
    private var previous: ToolForm? = null
    private var busy = false
    private var switching = false
    private val form = WorkbenchScrollPanel().apply { isOpaque = false; layout = BoxLayout(this, BoxLayout.Y_AXIS) }
    private val message = WorkbenchStyles.note("")
    private val loadingRow = WorkbenchLoading().apply { name = "quallens.tools-loading" }
    private val run = WorkbenchStyles.primary(WorkbenchStyles.button(t("执行", "Run"), "quallens.tool-run") { submit() })
    init {
        name = "quallens.runtime-tools"; isOpaque = false; border = JBUI.Borders.empty(16, 20, 12, 20)
        add(JPanel(BorderLayout(0, 8)).apply {
            isOpaque = false; add(WorkbenchStyles.pageIntro(t("分析与工具", "Analysis & tools"),
                t("选择要解决的问题，再补充资料。结果会保留在任务历史中。", "Choose a task and supply its inputs. Results remain in task history.")), BorderLayout.NORTH)
            add(JPanel(java.awt.GridLayout(2, 1, 0, JBUI.scale(8))).apply { isOpaque = false; add(group); add(choice) }, BorderLayout.CENTER)
        }, BorderLayout.NORTH)
        add(JBScrollPane(form).apply { border = JBUI.Borders.empty(); viewport.background = WorkbenchStyles.canvas
            horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER }, BorderLayout.CENTER)
        add(JPanel(BorderLayout()).apply {
            isOpaque = false
            add(loadingRow, BorderLayout.NORTH); add(message, BorderLayout.CENTER)
            add(JPanel(WrapLayout()).apply { isOpaque = false; add(run) }, BorderLayout.SOUTH)
        }, BorderLayout.SOUTH)
        choice.addActionListener { if (!switching && choice.selectedItem != null) render() }
        group.addActionListener { changeGroup() }; changeGroup()
    }
    fun select(id: String) {
        val selected = forms.firstOrNull { it.id == id } ?: return
        group.selectedIndex = category(id); choice.selectedItem = selected
    }
    fun category(index: Int) { group.selectedIndex = index }
    private fun category(id: String) = forms.firstOrNull { it.id == id }?.group?.ordinal ?: ToolGroup.SUPPORT.ordinal
    fun title(id: String): String = forms.firstOrNull { it.id == id }?.label ?: t("工具操作", "Tool action")
    fun loading(value: Boolean) {
        busy = value
        if (value) loadingRow.start(t("正在执行工具…", "Running the tool…")) else loadingRow.stop()
        updateRun()
    }
    private fun saveDraft() { previous?.let { drafts[it.id] = fields.map { (field, input) -> field.id to value(input) }.toMap() } }
    private fun changeGroup() {
        saveDraft(); previous = null; switching = true
        choice.model = DefaultComboBoxModel(forms.filter { it.group.ordinal == group.selectedIndex }.toTypedArray())
        switching = false; render()
    }
    private fun value(input: JComponent) = if (input is JTextField) input.text else (input as JComboBox<*>).selectedItem.toString()
    private fun render() {
        saveDraft()
        val selected = choice.selectedItem as ToolForm; previous = selected; fields.clear(); form.removeAll()
        choice.toolTipText = selected.label
        group.toolTipText = group.selectedItem.toString()
        form.add(QualityText(selected.label, 13f, true).apply { foreground = WorkbenchStyles.text })
        form.add(WorkbenchStyles.note(selected.hint))
        for (field in selected.fields) {
            val stored = drafts[selected.id]?.get(field.id) ?: field.initial
            val input: JComponent = if (field.choices.isEmpty()) JTextField(stored)
                else JComboBox(field.choices.toTypedArray()).apply { selectedItem = stored }
            input.name = "quallens.tool-${field.id}"; input.accessibleContext.accessibleName = field.label
            input.minimumSize = Dimension(0, 28); fields[field] = input
            if (input is JTextField) input.document.addDocumentListener(object : DocumentAdapter() {
                override fun textChanged(event: DocumentEvent) { updateRun() }
            })
            form.add(Box.createVerticalStrut(JBUI.scale(10)))
            form.add(object : JPanel(BorderLayout(0, 4)) {
                override fun getMaximumSize() = Dimension(Int.MAX_VALUE, preferredSize.height)
            }.apply {
                isOpaque = false
                add(QualityText(field.label, 13f).apply { foreground = WorkbenchStyles.text }, BorderLayout.NORTH)
                add(JPanel(BorderLayout(JBUI.scale(4), 0)).apply {
                    isOpaque = false; add(input, BorderLayout.CENTER)
                    if (field.file) add(WorkbenchStyles.button(t("选择…", "Choose…"), "quallens.tool-browse-${field.id}") {
                        val chooser = JFileChooser(projectRoot).apply { fileSelectionMode = JFileChooser.FILES_AND_DIRECTORIES }
                        if (chooser.showOpenDialog(this@RuntimeToolsPanel) == JFileChooser.APPROVE_OPTION) {
                            val selectedPath = chooser.selectedFile.toPath().toAbsolutePath().normalize()
                            val root = projectRoot?.let { Path.of(it).toAbsolutePath().normalize() }
                            if (root != null && selectedPath.startsWith(root)) (input as JTextField).text = root.relativize(selectedPath).toString()
                            else message.text = t("请选择当前工程内的资料。", "Choose a file inside this project.")
                        }
                    }, BorderLayout.EAST)
                }, BorderLayout.CENTER)
            })
        }
        form.add(Box.createVerticalGlue())
        run.text = if (selected.id == "scaffold.preview") t("预览", "Preview")
            else if (selected.id.startsWith("deep.") || selected.id.startsWith("govern.")) t("开始分析", "Run analysis")
            else t("执行", "Run")
        message.text = ""; updateRun(); revalidate(); repaint()
    }
    private fun updateRun() {
        val valid = fields.all { (field, input) -> field.optional || value(input).isNotBlank() }
        run.isEnabled = !busy && valid
        run.toolTipText = if (busy) t("已有工具任务运行中", "A tool task is running")
            else if (!valid) t("请填写必填资料", "Supply the required inputs") else run.text
    }
    private fun submit() {
        runCatching {
            val args = JsonObject()
            for ((field, input) in fields) {
                val text = value(input).trim()
                if (text.isEmpty() && field.optional) continue
                require(text.isNotEmpty() && '\u0000' !in text) { "${field.label}: ${t("请输入有效值", "Enter a value")}" }
                if (field.array) args.add(field.id, JsonArray().apply {
                    text.split(',').map(String::trim).filter(String::isNotEmpty).distinct().forEach { entry ->
                        if (field.number) add(entry.toLongOrNull() ?: error(t("对象 ID 必须为整数", "Object ID must be an integer"))) else add(entry)
                    }
                    require(size() > 0) { t("列表不能为空", "List cannot be empty") }
                })
                else if (field.decimal) args.addProperty(field.id, text.toDoubleOrNull()?.takeIf { it.isFinite() && it in 1.0..1000.0 }
                    ?: error(t("帧预算需在 1–1000 毫秒之间", "Frame budget must be 1–1000 ms")))
                else if (field.number) args.addProperty(field.id, text.toIntOrNull() ?: error("${field.label}: ${t("请输入整数", "Enter an integer")}"))
                else args.addProperty(field.id, text)
            }
            request(JsonObject().apply {
                addProperty("operation", "toolchain.execute"); addProperty("toolId", (choice.selectedItem as ToolForm).id); add("arguments", args)
            })
        }.onFailure { message.text = it.message.orEmpty() }
    }
}
