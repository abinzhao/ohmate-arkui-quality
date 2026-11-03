package io.ohmate.service

import com.intellij.openapi.components.Service
import com.intellij.openapi.project.Project
import java.net.URI
import java.nio.file.Path
import com.google.gson.JsonObject

@Service(Service.Level.PROJECT)
class OhmatePreferences {
    data class ModelOptions(var id: String = "", var name: String = "", var endpoint: String = "", var model: String = "") {
        override fun toString() = name.ifEmpty { model }
    }
    data class Options(var nodePath: String = "", var endpoint: String = "", var model: String = "", var automatic: Boolean = true,
                       var product: String = "", var models: MutableList<ModelOptions> = mutableListOf(),
                       var activeModelId: String = "", var memory: String = "", var rules: String = "",
                       var memoryEnabled: Boolean = false, var rulesEnabled: Boolean = false,
                       var buildMode: String = "debug", var debugKitRequest: String = "auto",
                       var revision: Long = 0, var shared: JsonObject? = null, var contextStatus: JsonObject? = null) {
        fun detached() = copy(models = models.map { it.copy() }.toMutableList(), shared = shared?.deepCopy(), contextStatus = contextStatus?.deepCopy())
        fun activeModel() = models.firstOrNull { it.id == activeModelId }
    }
    @Volatile private var options = Options()
    val state get() = options.detached()
    fun loadState(state: Options) {
        val next = state.detached()
        val removedProvider = next.activeModelId == "trae-cli"
        next.models.removeAll { it.id == "trae-cli" }
        if (next.models.isEmpty() && next.endpoint.isNotEmpty() && !removedProvider) {
            next.models.add(ModelOptions("legacy", next.model, next.endpoint, next.model)); next.activeModelId = "legacy"
        }
        if (removedProvider || next.models.none { it.id == next.activeModelId }) next.activeModelId = ""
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
                require(it.id.matches(Regex("[A-Za-z0-9_.:-]{1,128}")) && it.name.isNotBlank() &&
                    it.name.length <= 100 && it.name.none(Char::isISOControl) && it.endpoint.isNotBlank()) { "请填写模型名称、地址与 ID" }
                validate("", it.endpoint, it.model)
            }
            require(options.activeModelId.isEmpty() || options.models.any { it.id == options.activeModelId }) { "活动模型不存在，请重新选择" }
            require(options.models.none { it.id == "trae-cli" }) { "模型 ID 为保留值" }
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
