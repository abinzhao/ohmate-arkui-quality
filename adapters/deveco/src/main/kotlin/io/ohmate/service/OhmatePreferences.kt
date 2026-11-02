package io.ohmate.service

import com.intellij.openapi.components.PersistentStateComponent
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.State
import com.intellij.openapi.components.Storage
import com.intellij.openapi.project.Project
import java.net.URI
import java.nio.file.Path

@Service(Service.Level.PROJECT)
@State(name = "OhmatePreferences", storages = [Storage("ohmate.xml")])
class OhmatePreferences : PersistentStateComponent<OhmatePreferences.Options> {
    data class ModelOptions(var id: String = "", var name: String = "", var endpoint: String = "", var model: String = "") {
        override fun toString() = name.ifEmpty { model }
    }
    data class Options(var nodePath: String = "", var endpoint: String = "", var model: String = "", var automatic: Boolean = true,
                       var product: String = "", var models: MutableList<ModelOptions> = mutableListOf(),
                       var activeModelId: String = "", var memory: String = "", var rules: String = "",
                       var memoryEnabled: Boolean = false, var rulesEnabled: Boolean = false,
                       var traeEnabled: Boolean = false, var traePath: String = "", var traeModel: String = "",
                       var buildMode: String = "debug", var debugKitRequest: String = "auto") {
        fun detached() = copy(models = models.map { it.copy() }.toMutableList())
        fun activeModel() = models.firstOrNull { it.id == activeModelId }
    }
    private var options = Options()
    override fun getState() = options
    override fun loadState(state: Options) {
        val next = state.detached()
        if (next.models.isEmpty() && next.endpoint.isNotEmpty()) {
            next.models.add(ModelOptions("legacy", next.model, next.endpoint, next.model)); next.activeModelId = "legacy"
        }
        validate(next)
        val active = next.activeModel()
        next.endpoint = active?.endpoint ?: ""; next.model = active?.model ?: ""
        options = next
    }
    companion object {
        fun get(project: Project) = project.getService(OhmatePreferences::class.java)
        fun validate(options: Options) {
            validate(options.nodePath, "", "")
            require(options.models.size <= 16) { "最多配置 16 个模型" }
            require(options.models.map { it.id }.distinct().size == options.models.size) { "模型标识不能重复" }
            options.models.forEach {
                require(it.id.matches(Regex("[A-Za-z0-9-]{1,80}")) && it.name.isNotBlank() &&
                    it.name.length <= 100 && it.name.none(Char::isISOControl) && it.endpoint.isNotBlank()) { "请填写模型名称、地址与 ID" }
                validate("", it.endpoint, it.model)
            }
            require(options.activeModelId.isEmpty() || options.models.any { it.id == options.activeModelId } ||
                options.activeModelId == "trae-cli" && options.traeEnabled) { "活动模型不存在，请重新选择" }
            require(options.models.none { it.id == "trae-cli" }) { "模型 ID 为保留值" }
            require(options.traePath.isEmpty() || Path.of(options.traePath).isAbsolute &&
                options.traePath.length <= 4096 && options.traePath.none(Char::isISOControl)) { "TRAE CLI 请填写绝对路径或留空自动发现" }
            require(options.traeModel.length <= 200 && options.traeModel.none(Char::isISOControl)) { "TRAE 模型 ID 无效" }
            require(options.buildMode in setOf("debug", "release")) { "构建模式必须是 debug 或 release" }
            require(options.debugKitRequest in setOf("auto", "on", "off")) { "Debug Kit 构建请求必须是 auto/on/off" }
            require(options.memory.toByteArray(Charsets.UTF_8).size <= 16384 &&
                options.rules.toByteArray(Charsets.UTF_8).size <= 16384) { "记忆和规则每项最多 16 KiB" }
            require(!options.memory.contains('\u0000') && !options.rules.contains('\u0000')) { "记忆和规则含无效字符" }
        }
        fun isDeepSeek(endpoint: String) =
            endpoint.matches(Regex("https://api\\.deepseek\\.com(?::443)?(?:/v1)?/?"))
        fun validate(node: String, endpoint: String, model: String) {
            require(node.isEmpty() || Path.of(node).isAbsolute && !node.contains('\u0000')) { "Node 请填写绝对路径或留空自动发现" }
            if (endpoint.isNotEmpty()) {
                val uri = URI(endpoint)
                require((isDeepSeek(endpoint) || uri.scheme in setOf("http", "https") && uri.host in setOf("127.0.0.1", "[::1]", "::1")) &&
                    uri.userInfo == null && uri.query == null && uri.fragment == null &&
                    (uri.port == -1 || uri.port in 1..65535)) { "模型地址仅允许数字回环或 DeepSeek 官方 HTTPS，无认证、查询或片段" }
                require(model.isNotBlank() && model.length <= 200 && model.none { it.isISOControl() || it.isWhitespace() }) { "请填写有效模型 ID" }
            }
        }
    }
}
