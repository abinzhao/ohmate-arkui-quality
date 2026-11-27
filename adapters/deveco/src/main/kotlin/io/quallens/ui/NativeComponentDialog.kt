package io.quallens.ui

import com.google.gson.JsonObject
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ModalityState
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.util.ui.JBUI
import java.awt.BorderLayout
import java.awt.Component
import java.awt.Dimension
import java.awt.Font
import java.util.concurrent.CompletableFuture
import javax.swing.*
import javax.swing.event.DocumentEvent
import javax.swing.event.DocumentListener

internal class NativeComponentDialog(
    private val ownerComponent: Component,
    products: List<String>,
    currentProduct: String,
    private val contract: JsonObject?,
    private val page: String?,
    components: List<String>,
    private val generate: (JsonObject, String?) -> CompletableFuture<JsonObject>
) : DialogWrapper(ownerComponent, true) {
    private data class Template(val id: String, val label: String) {
        override fun toString() = label
    }
    private val product = JComboBox(products.toTypedArray())
    private val template = JComboBox(arrayOf(
        Template("empty-state", text("空态 / 反馈", "Empty state / feedback")),
        Template("list-item", text("列表项", "List item")),
        Template("form-field", text("表单字段", "Form field"))
    )).apply { name = "quallens.component-template" }
    private val component = JComboBox(components.distinct().toTypedArray())
    private val componentName = JTextField(24).apply {
        name = "quallens.component-name"
        text = components.firstOrNull()?.takeIf { it.matches(Regex("[A-Z][A-Za-z0-9]{0,63}")) }.orEmpty()
    }
    private val code = JTextArea(10, 40).apply {
        name = "quallens.component-preview"; isEditable = false
        font = Font(Font.MONOSPACED, Font.PLAIN, font.size)
        accessibleContext.accessibleName = text("待新增的源码和示例", "New source and example")
    }
    private val status = JTextArea(2, 36).apply {
        name = "quallens.component-status"; isEditable = false; isOpaque = false
        lineWrap = true; wrapStyleWord = true
        accessibleContext.accessibleName = text("生成状态", "Generation status")
    }
    private var previewHash: String? = null
    private var busy = false
    private var writing = false
    private var staged = false
    private var closed = false

    init {
        title = text("生成原生组件", "Generate native component")
        product.selectedItem = currentProduct.takeIf { it in products } ?: products.singleOrNull()
        setCancelButtonText(text("关闭", "Close"))
        init()
        getButton(okAction)?.name = "quallens.component-submit"
        getButton(cancelAction)?.name = "quallens.component-close"
        componentName.document.addDocumentListener(object : DocumentListener {
            override fun insertUpdate(e: DocumentEvent) = invalidatePreview()
            override fun removeUpdate(e: DocumentEvent) = invalidatePreview()
            override fun changedUpdate(e: DocumentEvent) = invalidatePreview()
        })
        listOf(product, template, component).forEach { it.addActionListener { invalidatePreview() } }
        invalidatePreview()
    }

    override fun getPreferredFocusedComponent(): JComponent = componentName

    override fun createCenterPanel(): JComponent {
        val fields = WorkbenchKit.vertical()
        fun field(label: String, control: JComponent) {
            fields.add(JLabel(label).apply { labelFor = control })
            control.maximumSize = java.awt.Dimension(Int.MAX_VALUE, control.preferredSize.height)
            fields.add(control)
        }
        page?.let { fields.add(JLabel(text("设计页：", "Design page: ") + it)) }
        if (contract != null) field(text("合同组件", "Component in contract"), component)
        if (product.itemCount > 0) field(text("目标产品", "Target product"), product)
        field(text("模板", "Template"), template)
        field(text("组件名（UpperCamelCase）", "Component name (UpperCamelCase)"), componentName)
        fields.add(status)
        fields.add(JScrollPane(code).apply {
            alignmentX = Component.LEFT_ALIGNMENT
            preferredSize = JBUI.size(440, 180)
        })
        val body = WorkbenchScrollPanel().apply {
            layout = BorderLayout()
            add(fields, BorderLayout.NORTH)
        }
        return JScrollPane(body).apply {
            border = JBUI.Borders.empty()
            horizontalScrollBarPolicy = ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER
            val screen = ownerComponent.graphicsConfiguration
            val insets = screen?.let { ownerComponent.toolkit.getScreenInsets(it) }
            val width = (screen?.bounds?.width ?: JBUI.scale(640)) - (insets?.left ?: 0) - (insets?.right ?: 0)
            val height = (screen?.bounds?.height ?: JBUI.scale(640)) - (insets?.top ?: 0) - (insets?.bottom ?: 0)
            preferredSize = Dimension(minOf(JBUI.scale(520), width - JBUI.scale(48)).coerceAtLeast(1),
                minOf(JBUI.scale(500), height - JBUI.scale(140)).coerceAtLeast(1))
            verticalScrollBar.unitIncrement = JBUI.scale(16)
        }
    }

    private fun invalidatePreview() {
        if (busy || staged) return
        previewHash = null
        code.text = ""
        setOKButtonText(text("预览新增文件", "Preview new files"))
        status.text = text("先预览源码及示例。确认后仅保存到暂存目录，编译需另行验证。",
            "Preview the source and example. Confirm to save them to staging; compile them separately.")
    }

    override fun doCancelAction() {
        if (!writing) { closed = true; super.doCancelAction() }
    }

    override fun doOKAction() {
        if (busy || staged || closed) return
        val selectedProduct = product.selectedItem as? String
        if (product.itemCount > 1 && selectedProduct == null) {
            status.text = text("请选择目标产品。", "Select a target product.")
            return
        }
        val input = JsonObject().apply {
            addProperty("name", componentName.text.trim())
            addProperty("template", (template.selectedItem as Template).id)
            selectedProduct?.let { addProperty("product", it) }
            contract?.let {
                add("contractArtifact", it); addProperty("page", page)
                addProperty("component", component.selectedItem as? String)
            }
        }
        val hash = previewHash
        writing = hash != null
        setBusy(true)
        status.text = if (writing) text("正在暂存文件…", "Staging files…") else text("正在生成预览…", "Preparing preview…")
        val result = runCatching { generate(input, hash) }
            .getOrElse { CompletableFuture.failedFuture(it) }
        result.whenComplete { value, error ->
            ApplicationManager.getApplication().invokeLater({
                if (closed) return@invokeLater
                writing = false
                setBusy(false)
                if (error != null) {
                    invalidatePreview()
                    status.text = WorkbenchText.localize(error.cause?.message ?: error.message ?: "操作失败")
                } else if (hash == null) {
                    previewHash = value.get("previewHash").asString
                    val name = value.get("name").asString
                    code.text = "--- + $name.ets ---\n${value.get("source").asString}\n" +
                        "--- + ${name}Example.ets ---\n${value.get("example").asString}"
                    code.caretPosition = 0
                    val api = "API ${value.get("compatibleApi").asInt} → ${value.get("targetApi").asInt}"
                    val appearance = value.getAsJsonObject("appearance")
                    val colors = if (appearance?.get("mode")?.asString == "project") {
                        val pair = "${appearance.get("text").asString} / ${appearance.get("surface").asString}"
                        text("工程配色：$pair", "Project colors: $pair")
                    } else text("使用系统外观", "Using system appearance")
                    status.text = text("$api · 两个新文件 · 尚未编译\n$colors", "$api · Two new files · Not compiled\n$colors")
                    setOKButtonText(text("确认暂存", "Confirm and stage"))
                } else {
                    staged = true
                    setOKActionEnabled(false)
                    listOf(product, template, component, componentName).forEach { it.isEnabled = false }
                    val directory = value.get("root").asString
                    status.text = text("已暂存至 $directory\n编译状态：未验证。", "Staged in $directory\nCompile status: unverified.")
                }
            }, ModalityState.any())
        }
    }

    private fun setBusy(active: Boolean) {
        busy = active
        listOf(product, template, component, componentName).forEach { it.isEnabled = !active }
        setOKActionEnabled(!active)
        getButton(cancelAction)?.isEnabled = !writing
    }

    private fun text(zh: String, en: String) = WorkbenchText.text(zh, en)
}
