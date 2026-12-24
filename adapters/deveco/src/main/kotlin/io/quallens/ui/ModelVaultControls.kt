package io.quallens.ui

import com.google.gson.JsonObject
import java.awt.Component
import java.util.concurrent.CompletableFuture
import javax.swing.*

/** 密钥字段只服务当前对话框，状态刷新只接收布尔值。 */
internal class ModelVaultControls(private val parent: Component,
    private val request: (JsonObject, CharArray?) -> CompletableFuture<JsonObject>,
    private val provider: () -> JsonObject, private val onSaved: () -> Unit) {
    private fun text(zh: String, en: String) = WorkbenchText.text(zh, en)
    private fun password(id: String) = JPasswordField(24).apply {
        name = id; font = WorkbenchStyles.font(12f)
        border = WorkbenchMetrics.inset(9, 10)
    }
    val key = password("quallens.settings-model-api-key").apply {
        accessibleContext.accessibleName = "API Key"
        putClientProperty("JPasswordField.cutCopyAllowed", false)
    }
    val status = WorkbenchStyles.note("").apply { name = "quallens.settings-model-vault-status" }
    private var unlocked = false
    private var configured = false
    private var pending = false
    private var revision = 0L
    private var closed = false
    val unlock = WorkbenchStyles.button(text("创建或解锁", "Create or unlock"), "quallens.settings-model-vault-unlock") {
        if (unlocked) perform("model.vault.lock") else unlockDialog()
    }
    val save = WorkbenchStyles.button(text("保存 API Key", "Save API key"), "quallens.settings-model-key-save") {
        val secret = takeDraft() ?: return@button
        perform("model.vault.save", secret)
    }
    val clear = WorkbenchStyles.button(text("清除 Key", "Clear key"), "quallens.settings-model-key-clear") {
        if (JOptionPane.showConfirmDialog(parent,
                text("同一 API 地址下的模型会同时失去此 Key。继续清除？", "Clear the key shared by models at this API address?"),
                text("清除 API Key", "Clear API key"), JOptionPane.OK_CANCEL_OPTION) == JOptionPane.OK_OPTION)
            perform("model.vault.clear")
    }
    init { controls() }

    private fun controls() {
        unlock.text = if (unlocked) text("锁定加密库", "Lock vault") else text("创建或解锁", "Create or unlock")
        unlock.accessibleContext.accessibleName = unlock.text
        save.text = if (configured) text("替换 API Key", "Replace API key") else text("保存 API Key", "Save API key")
        save.accessibleContext.accessibleName = save.text
        unlock.isEnabled = !pending
        save.isEnabled = !pending && unlocked
        clear.isEnabled = !pending && unlocked && configured
    }
    private fun unlockDialog() {
        val input = password("quallens.settings-model-vault-passphrase")
        val panel = JPanel(java.awt.BorderLayout(0, 8)).apply {
            add(JLabel(text("口令至少 12 字节。请牢记，丢失后无法解密。", "Use at least 12 bytes. A lost passphrase cannot be recovered.")),
                java.awt.BorderLayout.NORTH)
            add(input, java.awt.BorderLayout.CENTER)
        }
        try {
            if (JOptionPane.showConfirmDialog(parent, panel, text("模型加密库", "Model vault"),
                    JOptionPane.OK_CANCEL_OPTION, JOptionPane.PLAIN_MESSAGE) == JOptionPane.OK_OPTION)
                perform("model.vault.unlock", input.password)
        } finally { input.text = "" }
    }
    fun takeDraft(): CharArray? = key.password.let { if (it.isEmpty()) null else it }
    fun clearDraft() { key.text = "" }
    fun close() { closed = true; revision++; clearDraft() }
    fun refresh() {
        val generation = ++revision
        configured = false; controls()
        val payload = runCatching { payload("model.vault.status") }.getOrElse { payload("model.vault.status", false) }
        request(payload, null).whenComplete { result, failure -> SwingUtilities.invokeLater {
            if (!closed && generation == revision) update(result, failure)
        } }
    }
    private fun payload(operation: String, scoped: Boolean = true) = JsonObject().apply {
        addProperty("operation", operation)
        if (scoped && operation !in setOf("model.vault.unlock", "model.vault.lock")) add("provider", provider())
    }
    private fun perform(operation: String, secret: CharArray? = null) {
        val args = runCatching { payload(operation) }.getOrElse {
            secret?.fill('\u0000'); status.text = it.message; return
        }
        pending = true
        val generation = ++revision
        controls()
        request(args, secret).whenComplete { result, failure -> SwingUtilities.invokeLater {
            pending = false
            if (closed) return@invokeLater
            if (generation != revision) { refresh(); return@invokeLater }
            if (failure == null && operation == "model.vault.save") {
                clearDraft(); onSaved()
            }
            update(result, failure)
            if (failure == null && operation == "model.vault.unlock") refresh()
        } }
    }
    private fun update(result: JsonObject?, failure: Throwable?) {
        if (failure != null) {
            val code = Regex("MODEL_[A-Z_]+").find(failure.cause?.message ?: failure.message.orEmpty())?.value ?: "MODEL_CONNECTION"
            status.text = text("加密库操作失败：$code", "Vault operation failed: $code")
        } else {
            unlocked = result?.get("unlocked")?.asBoolean == true
            configured = result?.get("configured")?.takeUnless { it.isJsonNull }?.asBoolean == true
            status.text = when {
                !unlocked -> text("加密库未解锁。未保存的 Key 可直接测试连接。", "Vault locked. You can test a draft key without saving it.")
                configured -> text("已加密保存 · 此地址下的模型共用", "Encrypted key saved · shared by models at this address")
                else -> text("此地址未保存 API Key。无认证的本地模型可留空。", "No key saved for this address. Unauthenticated local models can leave it empty.")
            }
        }
        controls()
    }
}
