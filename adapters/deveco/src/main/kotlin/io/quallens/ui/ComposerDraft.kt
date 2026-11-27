package io.quallens.ui

import com.google.gson.JsonArray
import com.google.gson.JsonObject

data class DesignComposerOptions(
    var palette: String = "harmony",
    var theme: String = "system",
    var style: String = "native",
    var devices: MutableList<String> = mutableListOf("phone"),
    var scope: String = "auto",
    var pageType: String = "auto",
    var locale: String = "zh-CN",
    var parentDesignId: String? = null,
    var targetPageId: String? = null,
    var targetPageTitle: String? = null
) {
    fun json(): JsonObject = JsonObject().apply {
        addProperty("palette", palette)
        addProperty("theme", theme)
        addProperty("style", style)
        add("devices", JsonArray().apply { devices.forEach(::add) })
        addProperty("scope", scope)
        addProperty("pageType", pageType)
        addProperty("locale", locale)
        parentDesignId?.let { addProperty("parentDesignId", it) }
    }
}

/** 标签是草稿本身的一部分；提交不会借用上一次文件选择。 */
class ComposerDraft {
    var command: String? = null
        private set
    var file: String? = null
        private set
    var designOptions = DesignComposerOptions()
        private set

    fun selectCommand(value: String) {
        require(value in TaskCommand.choices.values)
        if (value == "/design" && command != value) designOptions = DesignComposerOptions()
        command = value
    }
    fun selectFile(value: String) {
        require(TaskCommand.validReference(value))
        file = value
    }
    fun removeCommand() { command = null }
    fun removeFile() { file = null }
    fun updateDesignOptions(block: (DesignComposerOptions) -> Unit) { block(designOptions) }
    fun clear() { command = null; file = null; designOptions = DesignComposerOptions() }
    fun submission(text: String): String {
        val typed = text.trim()
        val base = if (typed.startsWith('/')) typed else listOfNotNull(command, typed.takeIf { it.isNotEmpty() }).joinToString(" ")
        return if (file != null && !base.endsWith(" @\"$file\""))
            "$base @\"$file\"" else base
    }
}
