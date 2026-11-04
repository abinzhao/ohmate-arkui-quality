package io.ohmate.ui

import io.ohmate.service.OhmatePreferences
import java.util.UUID

/** 表单草稿独立于编辑控件和持久配置；验证后的候选在远端保存成功前不替换已保存值。 */
internal class SettingsDraft {
    private var saved = OhmatePreferences.Options()
    private var working = saved.detached()
    fun load(options: OhmatePreferences.Options) {
        saved = options.detached(); working = options.detached()
    }
    fun snapshot(): OhmatePreferences.Options = working.detached().copy(endpoint = "", model = "")
    fun dirty(): Boolean = snapshot().copy(endpoint = saved.endpoint, model = saved.model) != saved
    fun commit(candidate: OhmatePreferences.Options) {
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
        OhmatePreferences.validate(next)
        working = next
    }
    fun proposeModel(id: String?, name: String, endpoint: String, model: String, active: Boolean): OhmatePreferences.Options {
        require(name.none(Char::isISOControl) && endpoint.none(Char::isISOControl) && model.none(Char::isISOControl)) {
            "模型名称、地址与 ID 不能含控制字符"
        }
        val next = snapshot()
        val existing = next.models.indexOfFirst { it.id == id }
        require(id == null || existing >= 0) { "模型不存在，请重新选择" }
        require(existing >= 0 || next.models.size < 16) { "最多配置 16 个模型" }
        val item = OhmatePreferences.ModelOptions(id ?: UUID.randomUUID().toString(), name.trim(), endpoint.trim(), model.trim())
        if (existing >= 0) next.models[existing] = item else next.models.add(item)
        if (active) next.activeModelId = item.id else if (next.activeModelId == item.id) next.activeModelId = ""
        OhmatePreferences.validate(next)
        return next
    }
}
