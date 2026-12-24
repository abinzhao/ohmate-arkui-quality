package io.quallens.ui

import io.quallens.service.QualLensPreferences
import io.quallens.service.SettingsSaveFailure
import io.quallens.service.AgentConfigCodec
import com.google.gson.JsonObject
import java.util.UUID

/** 表单草稿独立于编辑控件和持久配置；验证后的候选在远端保存成功前不替换已保存值。 */
internal class SettingsDraft {
    private var saved = QualLensPreferences.Options()
    private var working = saved.detached()
    fun load(options: QualLensPreferences.Options) {
        saved = options.detached(); working = options.detached()
    }
    fun applyModels(settings: JsonObject) {
        saved = AgentConfigCodec.withModelSettings(saved, settings)
        working = AgentConfigCodec.withModelSettings(working, settings)
    }
    fun snapshot(): QualLensPreferences.Options = working.detached().copy(endpoint = "", model = "")
    fun dirty(): Boolean = snapshot().copy(endpoint = saved.endpoint, model = saved.model) != saved
    fun saveFailed(failure: Throwable, rollback: QualLensPreferences.Options?) {
        val partial = generateSequence(failure) { it.cause }.filterIsInstance<SettingsSaveFailure>().firstOrNull()
        val confirmed = partial?.confirmed
        if (confirmed != null && partial.receipt.get("project")?.asString == "saved") {
            val candidate = snapshot()
            load(confirmed)
            if (partial.receipt.get("global")?.asString !in setOf("saved", "unchanged"))
                commit(confirmed.copy(globalMemory = candidate.globalMemory, globalMemoryHash = candidate.globalMemoryHash))
        } else if (rollback != null) load(confirmed ?: rollback)
    }
    fun commit(candidate: QualLensPreferences.Options) {
        val next = candidate.detached()
        require(next.nodePath.none(Char::isISOControl)) { "Node 请填写绝对路径或留空自动发现" }
        require(next.cliPath.none(Char::isISOControl)) { "DevEco CLI 请填写绝对路径或留空自动发现" }
        next.models.forEach {
            require(it.name.none(Char::isISOControl) && it.endpoint.none(Char::isISOControl) && it.model.none(Char::isISOControl)) {
                "模型名称、地址与 ID 不能含控制字符"
            }
        }
        next.nodePath = next.nodePath.trim()
        next.cliPath = next.cliPath.trim()
        QualLensPreferences.validate(next)
        working = next
    }
    fun proposeModel(id: String?, name: String, endpoint: String, model: String, active: Boolean): QualLensPreferences.Options {
        require(name.none(Char::isISOControl) && endpoint.none(Char::isISOControl) && model.none(Char::isISOControl)) {
            "模型名称、地址与 ID 不能含控制字符"
        }
        val next = snapshot()
        val existing = next.models.indexOfFirst { it.id == id }
        require(id == null || existing >= 0) { "模型不存在，请重新选择" }
        require(existing >= 0 || next.models.size < 16) { "最多配置 16 个模型" }
        // 编辑已有模型时保留共享配置中的协议与能力覆盖；原生表单未展示的字段不能因保存而丢失。
        val previous = next.models.getOrNull(existing)
        val item = QualLensPreferences.ModelOptions(id ?: UUID.randomUUID().toString(), name.trim(), endpoint.trim(), model.trim(),
            previous?.type ?: "", previous?.reasoning ?: "",
            previous?.tools, previous?.reasoningCapability, previous?.contextTokens)
        if (existing >= 0) next.models[existing] = item else next.models.add(item)
        if (active) next.activeModelId = item.id else if (next.activeModelId == item.id) next.activeModelId = ""
        QualLensPreferences.validate(next)
        return next
    }
    /** 原生表单显式提交能力覆盖；id 由调用方生成，已有 id 视为编辑。 */
    fun proposeModel(candidate: QualLensPreferences.ModelOptions, active: Boolean): QualLensPreferences.Options {
        require(candidate.name.none(Char::isISOControl) && candidate.endpoint.none(Char::isISOControl) &&
            candidate.model.none(Char::isISOControl)) { "模型名称、地址与 ID 不能含控制字符" }
        val next = snapshot()
        val existing = next.models.indexOfFirst { it.id == candidate.id }
        require(existing >= 0 || next.models.size < 16) { "最多配置 16 个模型" }
        val item = candidate.copy(name = candidate.name.trim(), endpoint = candidate.endpoint.trim(), model = candidate.model.trim())
        if (existing >= 0) next.models[existing] = item else next.models.add(item)
        if (active) next.activeModelId = item.id else if (next.activeModelId == item.id) next.activeModelId = ""
        QualLensPreferences.validate(next)
        return next
    }
}
