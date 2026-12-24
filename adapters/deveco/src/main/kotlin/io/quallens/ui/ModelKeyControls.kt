package io.quallens.ui

import com.google.gson.JsonObject
import io.quallens.service.QualLensPreferences
import java.awt.Component
import java.util.concurrent.CompletableFuture
import javax.swing.*

/** 已保存的明文只在用户点击查看后放入当前弹窗；填写的草稿单独决定是否替换。 */
internal class ModelKeyControls(private val parent: Component,
    private val request: (JsonObject, CharArray?) -> CompletableFuture<JsonObject>,
    private val modelRevision: Long, private val provider: () -> JsonObject,
    private val matchingModels: () -> List<QualLensPreferences.ModelOptions>) {
    private fun text(zh: String, en: String) = WorkbenchText.text(zh, en)
    val key = JPasswordField(24).apply {
        name = "quallens.settings-model-api-key"; font = WorkbenchStyles.font(12f)
        border = WorkbenchMetrics.inset(9, 10)
        accessibleContext.accessibleName = "API Key"
        putClientProperty("JPasswordField.cutCopyAllowed", false)
    }
    private val mask = key.echoChar
    val status = WorkbenchStyles.note("").apply { name = "quallens.settings-model-key-status" }
    private var shown = false
    private var savedVisible = false
    private var clearPending = false
    private var closed = false
    private var generation = 0L
    val eye = WorkbenchStyles.button(text("显示 Key", "Show key"), "quallens.settings-model-key-reveal") { toggle() }
        .apply { icon = WorkbenchIcons.get("eye", 16, WorkbenchStyles.onAccent) }
    val clear = WorkbenchStyles.button(text("清除 Key", "Clear key"), "quallens.settings-model-key-clear") {
        val affected = matchingModels().joinToString("、") { ModelDisplay.primary(it) }
        if (JOptionPane.showConfirmDialog(parent,
                text("保存后以下模型将失去共用 Key：$affected", "Saving will clear the shared key for: $affected"),
                text("清除 API Key", "Clear API key"), JOptionPane.OK_CANCEL_OPTION) == JOptionPane.OK_OPTION) {
            reset(); clearPending = true; update()
        }
    }
    init { update() }

    private fun update() {
        val configured = matchingModels().any { it.hasKey }
        eye.text = if (shown) text("隐藏 Key", "Hide key") else text("显示 Key", "Show key")
        eye.accessibleContext.accessibleName = eye.text
        eye.isEnabled = !closed
        clear.isEnabled = configured && !clearPending
        status.text = when {
            clearPending -> text("保存后清除。输入新 Key 可替换。", "Clears on save. Enter a new key to replace it instead.")
            configured -> text("已保存 · 同地址的模型共用。留空保留。", "Saved · shared at this address. Leave blank to keep it.")
            else -> text("未保存 Key。无认证的本地模型可留空。", "No saved key. Unauthenticated local models can leave it blank.")
        }
    }
    private fun toggle() {
        if (shown) {
            if (savedVisible) key.text = ""
            shown = false; savedVisible = false; key.echoChar = mask; key.isEditable = true; update()
            return
        }
        if (key.document.length != 0) { shown = true; key.echoChar = '\u0000'; update(); return }
        val item = matchingModels().firstOrNull { it.hasKey && !clearPending } ?: return
        val token = ++generation
        eye.isEnabled = false
        request(JsonObject().apply {
            addProperty("operation", "model.settings.reveal"); addProperty("modelId", item.id)
            addProperty("expectedRevision", modelRevision)
            add("provider", provider())
        }, null).whenComplete { result, failure -> SwingUtilities.invokeLater {
            if (closed || token != generation) return@invokeLater
            val saved = result?.get("apiKey")?.asString.orEmpty()
            if (failure == null && saved.isNotEmpty() && key.document.length == 0) {
                key.isEditable = false; key.text = saved
                savedVisible = true; shown = true; key.echoChar = '\u0000'
            }
            update()
            if (failure != null) status.text = text("无法读取 Key，请重新打开模型设置。", "Could not read the key. Reopen model settings.")
        } }
    }
    fun draft(): CharArray? = if (savedVisible) null else key.password.takeIf { it.isNotEmpty() }
    fun change(modelId: String, draft: CharArray?): JsonObject? =
        if (draft == null && !clearPending) null else JsonObject().apply {
            addProperty("modelId", modelId); addProperty("action", if (draft != null) "replace" else "clear")
        }
    fun reset() {
        generation++; shown = false; savedVisible = false; clearPending = false
        key.echoChar = mask; key.isEditable = true; key.text = ""; update()
    }
    fun close() { closed = true; reset() }
}
