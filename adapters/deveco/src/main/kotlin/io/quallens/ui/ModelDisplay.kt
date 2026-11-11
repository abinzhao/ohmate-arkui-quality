package io.quallens.ui

import io.quallens.service.QualLensPreferences

/**
 * 模型展示的唯一投影：触发器只显示去重后的短名称，弹层/提示保留真实模型 ID。
 * 这样既避免同名条目无法区分，也避免把 name + model 重复铺在输入区。
 */
object ModelDisplay {
    fun primary(item: QualLensPreferences.ModelOptions?): String =
        item?.name?.trim()?.ifBlank { item.model.trim() }.orEmpty()

    fun secondary(item: QualLensPreferences.ModelOptions?): String? {
        if (item == null) return null
        val name = primary(item)
        val model = item.model.trim()
        return model.takeIf { it.isNotBlank() && !name.contains(it, ignoreCase = true) }
    }

    fun shortSuffix(item: QualLensPreferences.ModelOptions?): String =
        item?.model?.trim().orEmpty().substringAfterLast('/').substringAfterLast(':').take(12)

    fun trigger(item: QualLensPreferences.ModelOptions?, duplicateNames: Set<String>): String {
        if (item == null || item.id.isEmpty()) return WorkbenchText.text("未选择模型", "Select a model")
        val name = primary(item).ifBlank { WorkbenchText.text("未选择模型", "Select a model") }
        if (name.lowercase() !in duplicateNames) return name
        val suffix = shortSuffix(item)
        return if (suffix.isNotBlank() && !name.contains(suffix, ignoreCase = true)) "$name · $suffix" else name
    }

    fun provider(item: QualLensPreferences.ModelOptions): String =
        when (QualLensPreferences.providerType(item.endpoint, item.type)) {
            "deepseek" -> WorkbenchText.text("DeepSeek 官方", "DeepSeek")
            "openai" -> "OpenAI"
            "anthropic" -> "Anthropic"
            else -> WorkbenchText.text("本地/兼容", "Local/compatible")
        }

    fun full(item: QualLensPreferences.ModelOptions?): String {
        if (item == null || item.id.isEmpty()) return WorkbenchText.text("未选择模型", "Select a model")
        return listOf(primary(item), secondary(item), provider(item))
            .filterNotNull().filter { it.isNotBlank() }.distinct().joinToString(" · ")
    }

    fun duplicateNames(models: List<QualLensPreferences.ModelOptions>): Set<String> =
        models.groupBy { primary(it).lowercase() }.filterValues { it.size > 1 }.keys
}
