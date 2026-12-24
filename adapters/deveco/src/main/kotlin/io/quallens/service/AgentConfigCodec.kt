package io.quallens.service

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.intellij.openapi.util.JDOMUtil
import io.quallens.bridge.Protocol
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path

/** 原生表单投影保留 Runtime 字段；校验、迁移和写事务只在共享 ConfigStore 中实现。 */
object AgentConfigCodec {
    fun decode(config: JsonObject): QualLensPreferences.Options {
        require(config.get("schemaVersion").asInt == 2 && config.get("revision").asLong >= 0)
        val selection = config.getAsJsonObject("selection")
        return QualLensPreferences.Options(
            nodePath = config.getAsJsonObject("tools").get("nodePath").asString,
            cliPath = config.getAsJsonObject("tools").get("cliPath")?.asString ?: "",
            automatic = selection.get("automatic").asBoolean, product = selection.get("product").asString,
            models = config.getAsJsonArray("models").map { element ->
                val model = element.asJsonObject; val provider = model.getAsJsonObject("provider")
                val capabilities = provider.getAsJsonObject("capabilities")
                QualLensPreferences.ModelOptions(model.get("id").asString, model.get("name").asString,
                    provider.get("endpoint").asString, provider.get("model").asString,
                    provider.get("type")?.takeUnless { it.isJsonNull }?.asString ?: "",
                    provider.get("reasoning")?.takeUnless { it.isJsonNull }?.asString ?: "",
                    capabilities?.get("tools")?.takeUnless { it.isJsonNull }?.asBoolean,
                    capabilities?.get("reasoning")?.takeUnless { it.isJsonNull }?.asBoolean,
                    capabilities?.get("contextTokens")?.takeUnless { it.isJsonNull }?.asInt,
                    provider.get("maxOutputTokens")?.takeUnless { it.isJsonNull }?.asInt,
                    provider.getAsJsonObject("credential")?.get("source")?.asString ?: "",
                    provider.getAsJsonObject("credential")?.get("name")?.asString ?: "")
            }.toMutableList(),
            activeModelId = config.get("activeModelId").asString,
            memory = config.getAsJsonObject("memory").get("text").asString,
            memoryEnabled = config.getAsJsonObject("memory").get("enabled").asBoolean,
            autoExtract = config.getAsJsonObject("memoryConfig")?.get("autoExtract")?.takeUnless { it.isJsonNull }?.asBoolean ?: true,
            globalMemoryEnabled = config.getAsJsonObject("memoryConfig")?.get("globalMemory")?.takeUnless { it.isJsonNull }?.asBoolean ?: true,
            memoryBudget = config.getAsJsonObject("memoryConfig")?.get("budget")?.takeUnless { it.isJsonNull }?.asString ?: "standard",
            memoryMigrationNotice = config.getAsJsonObject("memoryConfig")?.get("migrationNotice")?.takeUnless { it.isJsonNull }?.asBoolean ?: false,
            globalRules = ruleEntries(config.getAsJsonObject("globalRules")),
            rules = ruleEntries(config.getAsJsonObject("rules")),
            rulesLength = config.get("rulesLength")?.asString ?: "full",
            buildMode = selection.get("buildMode").asString, debugKitRequest = selection.get("debugKitRequest").asString,
            revision = config.get("revision").asLong, shared = config.deepCopy()
        ).also { QualLensPreferences.validate(it) }
    }
    private fun ruleEntries(group: JsonObject): MutableList<QualLensPreferences.RuleOptions> =
        group.getAsJsonArray("entries").map { element ->
            val entry = element.asJsonObject
            QualLensPreferences.RuleOptions(entry.get("id").asString, entry.get("title").asString,
                entry.get("text").asString, entry.get("enabled").asBoolean, entry.get("builtin")?.asBoolean ?: false)
        }.toMutableList()
    fun decodeSettings(result: JsonObject): QualLensPreferences.Options {
        val base = decode(result.getAsJsonObject("config"))
        val global = result.getAsJsonObject("globalMemory")
        val project = result.getAsJsonObject("projectMemory")
        fun field(group: JsonObject?, key: String) = group?.get(key)?.takeUnless { it.isJsonNull }?.asString.orEmpty()
        val displayed = field(project, "text").ifEmpty { base.memory }
        return base.copy(contextStatus = result.getAsJsonObject("memory")?.deepCopy(),
            globalMemory = field(global, "text"), globalMemoryHash = field(global, "hash"),
            globalMemoryPath = field(global, "path"), projectMemoryPath = field(project, "path"),
            memory = displayed, loadedProjectMemory = displayed)
    }
    fun encode(options: QualLensPreferences.Options): JsonObject {
        QualLensPreferences.validate(options)
        val config = checkNotNull(options.shared?.deepCopy()) { "CONFIG_NOT_READY: 共享配置尚未加载" }
        require(config.get("revision").asLong == options.revision) { "CONFIG_REVISION" }
        config.addProperty("activeModelId", options.activeModelId)
        config.add("models", JsonArray().apply { options.models.forEach { model ->
            add(JsonObject().apply {
                addProperty("id", model.id); addProperty("name", model.name)
                add("provider", provider(model))
            })
        } })
        config.getAsJsonObject("tools").addProperty("nodePath", options.nodePath)
        config.getAsJsonObject("tools").addProperty("cliPath", options.cliPath)
        config.addProperty("rulesLength", options.rulesLength)
        config.getAsJsonObject("selection").apply {
            addProperty("automatic", options.automatic); addProperty("product", options.product)
            addProperty("buildMode", options.buildMode); addProperty("debugKitRequest", options.debugKitRequest)
        }
        config.getAsJsonObject("memory").apply { addProperty("text", options.memory); addProperty("enabled", options.memoryEnabled) }
        config.add("memoryConfig", JsonObject().apply {
            addProperty("autoExtract", options.autoExtract); addProperty("budget", options.memoryBudget)
            addProperty("globalMemory", options.globalMemoryEnabled); addProperty("migrationNotice", options.memoryMigrationNotice)
        })
        config.add("globalRules", ruleGroup(options.globalRules, config.getAsJsonObject("globalRules")))
        config.add("rules", ruleGroup(options.rules, config.getAsJsonObject("rules")))
        return config
    }
    /** Diff against the form's own snapshot, not the most recently refreshed service state. */
    fun settingsSave(options: QualLensPreferences.Options): JsonObject {
        val next = encode(options)
        val loaded = decode(checkNotNull(options.shared))
        options.loadedProjectMemory?.let { loaded.memory = it }
        val before = encode(loaded)
        val changes = JsonObject()
        for ((group, value) in next.entrySet()) {
            if (value == before.get(group)) continue
            if (value.isJsonObject) {
                val old = before.getAsJsonObject(group)
                for ((key, item) in value.asJsonObject.entrySet()) {
                    if (item != old?.get(key)) changes.add("$group.$key", item)
                }
            } else changes.add(group, value)
        }
        return JsonObject().apply {
            addProperty("operation", "settings.save")
            if (changes.size() != 0) add("project", JsonObject().apply {
                addProperty("expectedRevision", options.revision); add("changes", changes)
            })
            if ((options.globalMemoryHash.isNotEmpty() || options.globalMemory.isNotEmpty()) &&
                Protocol.hash(options.globalMemory) != options.globalMemoryHash) {
                require(options.globalMemoryHash.isNotEmpty()) { "CONFIG_NOT_READY" }
                add("global", JsonObject().apply {
                    addProperty("expectedHash", options.globalMemoryHash); addProperty("text", options.globalMemory)
                })
            }
        }
    }
    fun provider(model: QualLensPreferences.ModelOptions): JsonObject = JsonObject().apply {
        addProperty("type", QualLensPreferences.providerType(model.endpoint, model.type))
        addProperty("endpoint", model.endpoint); addProperty("model", model.model)
        if (model.reasoning.isNotBlank()) addProperty("reasoning", model.reasoning)
        model.maxOutputTokens?.let { addProperty("maxOutputTokens", it) }
        if (model.credentialSource.isNotEmpty()) add("credential", JsonObject().apply {
            addProperty("source", model.credentialSource)
            if (model.credentialSource != "vault") addProperty("name", model.credentialName)
        })
        if (model.tools != null || model.reasoningCapability != null || model.contextTokens != null)
            add("capabilities", JsonObject().apply {
                model.tools?.let { addProperty("tools", it) }
                model.reasoningCapability?.let { addProperty("reasoning", it) }
                model.contextTokens?.let { addProperty("contextTokens", it) }
            })
    }
    /** 条目数组由表单重建；已有元数据随共享配置保留，保存后由 Runtime 按正文变化重算。 */
    private fun ruleGroup(entries: List<QualLensPreferences.RuleOptions>, previous: JsonObject?): JsonObject =
        JsonObject().apply {
            add("entries", JsonArray().apply { entries.forEach { entry ->
                add(JsonObject().apply {
                    addProperty("id", entry.id); addProperty("title", entry.title); addProperty("text", entry.text)
                    addProperty("enabled", entry.enabled)
                    if (entry.builtin) addProperty("builtin", true)
                })
            } })
            previous?.get("metadata")?.takeUnless { it.isJsonNull }?.let { add("metadata", it.deepCopy()) }
        }

    /** 启动 Node 之前仅投影路径，避免“需要 Node 才能读取 Node 设置”；不导入其余字段、不写旧文件。 */
    fun bootstrapNode(root: Path): String {
        fun read(relative: String): String? {
            var current = root.toRealPath()
            for (part in Path.of(relative)) {
                current = current.resolve(part)
                if (!Files.exists(current, LinkOption.NOFOLLOW_LINKS)) return null
                require(!Files.isSymbolicLink(current)) { "CONFIG_SYMLINK" }
            }
            require(Files.isRegularFile(current) && Files.size(current) <= 256 * 1024) { "CONFIG_SIZE" }
            return Files.readString(current)
        }
        val json = read(".quallens/agent/config.json")
        val node = if (json != null) JsonParser.parseString(json).asJsonObject.getAsJsonObject("tools").get("nodePath").asString
        else read(".idea/quallens.xml")?.let { xml ->
            require(!xml.contains("<!DOCTYPE") && !xml.contains("<!ENTITY")) { "CONFIG_XML" }
            val components = JDOMUtil.load(xml).getChildren("component").filter { it.getAttributeValue("name") == "QualLensPreferences" }
            require(components.size <= 1) { "CONFIG_XML" }
            val values = components.firstOrNull()?.getChildren("option")?.filter { it.getAttributeValue("name") == "nodePath" } ?: emptyList()
            require(values.size <= 1) { "CONFIG_XML" }
            values.firstOrNull()?.getAttributeValue("value") ?: ""
        } ?: ""
        QualLensPreferences.validate(node, "", "")
        return node
    }
}
