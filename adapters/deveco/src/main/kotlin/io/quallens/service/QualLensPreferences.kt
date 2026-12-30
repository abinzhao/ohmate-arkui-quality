package io.quallens.service

import com.intellij.openapi.components.Service
import com.intellij.openapi.project.Project
import java.net.URI
import java.nio.file.Path
import com.google.gson.JsonObject

@Service(Service.Level.PROJECT)
class QualLensPreferences {
    data class ModelOptions @JvmOverloads constructor(
        var id: String = "", var name: String = "", var endpoint: String = "", var model: String = "",
        var type: String = "", var reasoning: String = "",
        var tools: Boolean? = null, var reasoningCapability: Boolean? = null,
        var contextTokens: Int? = null, var maxOutputTokens: Int? = null,
        var credentialSource: String = "", var credentialName: String = "", var hasKey: Boolean = false,
        var images: Boolean? = null, var contextUnknown: Boolean = false) {
        override fun toString() = name.ifEmpty { model }
    }
    data class RuleOptions(var id: String = "", var title: String = "", var text: String = "",
                           var enabled: Boolean = true, var builtin: Boolean = false) {
        override fun toString() = title.ifEmpty { id }
    }
    data class Options(var nodePath: String = "", var cliPath: String = "", var endpoint: String = "", var model: String = "",
                       var automatic: Boolean = true,
                       var product: String = "", var models: MutableList<ModelOptions> = mutableListOf(),
                       var activeModelId: String = "", var memory: String = "",
                       var globalRules: MutableList<RuleOptions> = mutableListOf(),
                       var rules: MutableList<RuleOptions> = mutableListOf(),
                       var memoryEnabled: Boolean = true,
                       var globalMemory: String = "", var globalMemoryPath: String = "", var globalMemoryHash: String = "", var globalMemoryEnabled: Boolean = true,
                       var projectMemoryPath: String = "", var autoExtract: Boolean = true,
                       var memoryBudget: String = "standard", var memoryMigrationNotice: Boolean = false,
                       var rulesLength: String = "full",
                       var buildMode: String = "debug", var debugKitRequest: String = "auto",
                       var revision: Long = 0, var shared: JsonObject? = null, var contextStatus: JsonObject? = null,
                       val loadedProjectMemory: String? = null, var modelRevision: Long = 0, var modelSettingsError: String = "",
                       val projectMemoryHash: String = "", val projectMemoryRevision: Long = 0) {
        fun detached() = copy(models = models.map { it.copy() }.toMutableList(),
            globalRules = globalRules.map { it.copy() }.toMutableList(),
            rules = rules.map { it.copy() }.toMutableList(),
            shared = shared?.deepCopy(), contextStatus = contextStatus?.deepCopy())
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
        fun get(project: Project) = project.getService(QualLensPreferences::class.java)
        fun validate(options: Options) {
            validate(options.nodePath, "", "")
            require(options.models.size <= 16) { "最多配置 16 个模型" }
            require(options.models.map { it.id }.distinct().size == options.models.size) { "模型标识不能重复" }
            options.models.forEach {
                require(it.id.matches(Regex("[A-Za-z0-9_.:-]{1,128}")) && it.name.isNotBlank() &&
                    it.name.length <= 100 && it.name.none(Char::isISOControl) && it.endpoint.isNotBlank()) { "请填写模型名称、地址与 ID" }
                validate("", it.endpoint, it.model, it.type, it.reasoning, it.tools, it.reasoningCapability,
                    it.contextTokens, it.maxOutputTokens, it.credentialSource, it.credentialName)
            }
            require(options.activeModelId.isEmpty() || options.models.any { it.id == options.activeModelId }) { "活动模型不存在，请重新选择" }
            require(options.models.none { it.id == "trae-cli" }) { "模型 ID 为保留值" }
            require(options.buildMode in setOf("debug", "release")) { "构建模式必须是 debug 或 release" }
            require(options.debugKitRequest in setOf("auto", "on", "off")) { "Debug Kit 构建请求必须是 auto/on/off" }
            require(options.rulesLength in setOf("full", "compact")) { "规则长度限制必须是 full 或 compact" }
            require(options.cliPath.isEmpty() || Path.of(options.cliPath).isAbsolute && !options.cliPath.contains('\u0000')) {
                "DevEco CLI 请填写绝对路径或留空自动发现"
            }
            require(options.memory.toByteArray(Charsets.UTF_8).size <= 16384) { "项目记忆最多 16 KiB" }
            require(!options.memory.contains('\u0000')) { "项目记忆含无效字符" }
            require(options.globalMemory.toByteArray(Charsets.UTF_8).size <= 65536) { "全局记忆最多 64 KiB" }
            require(!options.globalMemory.contains('\u0000')) { "全局记忆含无效字符" }
            require(options.memoryBudget in setOf("standard", "compact", "minimal")) { "记忆预算必须是 standard/compact/minimal" }
            validateRules("全局规则", options.globalRules)
            validateRules("工程规则", options.rules)
        }
        private fun validateRules(label: String, entries: List<RuleOptions>) {
            require(entries.size <= 64) { "${label}最多 64 条" }
            require(entries.map { it.id }.distinct().size == entries.size) { "${label}标识不能重复" }
            entries.forEach {
                require(it.id.matches(Regex("[A-Za-z0-9_.:-]{1,128}")) && it.title.isNotBlank() &&
                    it.title.length <= 100 && it.title.none(Char::isISOControl)) { "${label}请填写规则标题" }
                require(!it.text.contains('\u0000') && it.text.toByteArray(Charsets.UTF_8).size <= 16384) {
                    "每条规则正文最多 16 KiB"
                }
            }
            require(entries.sumOf { it.text.toByteArray(Charsets.UTF_8).size } <= 65536) { "${label}正文合计最多 64 KiB" }
        }
        fun isDeepSeek(endpoint: String) =
            endpoint.matches(Regex("https://api\\.deepseek\\.com(?::443)?(?:/v1)?/?"))
        fun providerType(endpoint: String, explicit: String = ""): String = when {
            explicit in setOf("local", "deepseek", "openai", "anthropic") -> explicit
            isDeepSeek(endpoint) -> "deepseek"
            else -> "local"
        }
        fun validate(node: String, endpoint: String, model: String) =
            validate(node, endpoint, model, "", "", null, null, null)
        /** 能力覆盖与推理档位在原生表单、CLI 与 Runtime 使用同一组边界。 */
        fun validate(node: String, endpoint: String, model: String, type: String, reasoning: String,
                     tools: Boolean?, reasoningCapability: Boolean?, contextTokens: Int?,
                     maxOutputTokens: Int? = null, credentialSource: String = "", credentialName: String = "") {
            require(node.isEmpty() || Path.of(node).isAbsolute && !node.contains('\u0000')) { "Node 请填写绝对路径或留空自动发现" }
            if (endpoint.isNotEmpty()) {
                val uri = URI(endpoint)
                val protocol = providerType(endpoint, type)
                require((when (protocol) {
                    "deepseek" -> isDeepSeek(endpoint)
                    "local" -> uri.scheme in setOf("http", "https") && uri.host in setOf("127.0.0.1", "[::1]", "::1")
                    else -> uri.scheme == "https" && !uri.host.isNullOrEmpty()
                }) &&
                    uri.userInfo == null && uri.query == null && uri.fragment == null &&
                    (uri.port == -1 || uri.port in 1..65535)) {
                    "本地协议使用数字回环；远端协议使用 HTTPS，地址不含认证、查询或片段"
                }
                require(type.isEmpty() || type in setOf("local", "deepseek", "openai", "anthropic")) { "模型协议无效" }
                require(reasoning.isEmpty() || reasoning in setOf("off", "low", "medium", "high", "max")) { "推理档位无效" }
                val levels = when {
                    reasoningCapability == false || protocol == "anthropic" -> emptySet()
                    protocol == "deepseek" -> setOf("low", "medium", "high", "max")
                    reasoningCapability == true -> setOf("low", "medium", "high")
                    else -> emptySet()
                }
                require(reasoning in setOf("", "off") || reasoning in levels) { "当前协议不支持所选推理档位" }
                require(protocol != "anthropic" || reasoningCapability != true) { "Anthropic 签名推理续接尚未支持" }
                require(contextTokens == null || contextTokens in 1..10_000_000) { "上下文上限无效" }
                require(maxOutputTokens == null || maxOutputTokens in 1..1_000_000) { "最大输出 token 数需在 1–1000000" }
                require(credentialSource in setOf("", "vault") && credentialName.isEmpty() ||
                    credentialSource in setOf("env", "keychain") &&
                    credentialName.matches(if (credentialSource == "env") Regex("[A-Za-z_][A-Za-z0-9_]{0,127}")
                        else Regex("[A-Za-z0-9_.:-]{1,128}"))) { "模型凭据配置无效" }
                require(model.isNotBlank() && model.length <= 200 && model.none { it.isISOControl() || it.isWhitespace() }) { "请填写有效模型 ID" }
            }
        }
    }
}
