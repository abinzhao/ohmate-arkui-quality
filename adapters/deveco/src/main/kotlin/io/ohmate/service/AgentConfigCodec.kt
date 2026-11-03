package io.ohmate.service

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.intellij.openapi.util.JDOMUtil
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path

/** 原生表单投影保留 Runtime 字段；校验、迁移和写事务只在共享 ConfigStore 中实现。 */
object AgentConfigCodec {
    fun decode(config: JsonObject): OhmatePreferences.Options {
        require(config.get("schemaVersion").asInt == 1 && config.get("revision").asLong >= 0)
        val selection = config.getAsJsonObject("selection")
        return OhmatePreferences.Options(
            nodePath = config.getAsJsonObject("tools").get("nodePath").asString,
            automatic = selection.get("automatic").asBoolean, product = selection.get("product").asString,
            models = config.getAsJsonArray("models").map { element ->
                val model = element.asJsonObject; val provider = model.getAsJsonObject("provider")
                OhmatePreferences.ModelOptions(model.get("id").asString, model.get("name").asString,
                    provider.get("endpoint").asString, provider.get("model").asString)
            }.toMutableList(),
            activeModelId = config.get("activeModelId").asString,
            memory = config.getAsJsonObject("memory").get("text").asString,
            memoryEnabled = config.getAsJsonObject("memory").get("enabled").asBoolean,
            rules = config.getAsJsonObject("rules").get("text").asString,
            rulesEnabled = config.getAsJsonObject("rules").get("enabled").asBoolean,
            buildMode = selection.get("buildMode").asString, debugKitRequest = selection.get("debugKitRequest").asString,
            revision = config.get("revision").asLong, shared = config.deepCopy()
        ).also { OhmatePreferences.validate(it) }
    }
    fun encode(options: OhmatePreferences.Options): JsonObject {
        OhmatePreferences.validate(options)
        val config = checkNotNull(options.shared?.deepCopy()) { "CONFIG_NOT_READY: 共享配置尚未加载" }
        require(config.get("revision").asLong == options.revision) { "CONFIG_REVISION" }
        config.addProperty("activeModelId", options.activeModelId)
        config.add("models", JsonArray().apply { options.models.forEach { model ->
            add(JsonObject().apply {
                addProperty("id", model.id); addProperty("name", model.name)
                add("provider", JsonObject().apply {
                    addProperty("type", if (OhmatePreferences.isDeepSeek(model.endpoint)) "deepseek" else "local")
                    addProperty("endpoint", model.endpoint); addProperty("model", model.model)
                })
            })
        } })
        config.getAsJsonObject("tools").addProperty("nodePath", options.nodePath)
        config.getAsJsonObject("selection").apply {
            addProperty("automatic", options.automatic); addProperty("product", options.product)
            addProperty("buildMode", options.buildMode); addProperty("debugKitRequest", options.debugKitRequest)
        }
        config.getAsJsonObject("memory").apply { addProperty("text", options.memory); addProperty("enabled", options.memoryEnabled) }
        config.getAsJsonObject("rules").apply { addProperty("text", options.rules); addProperty("enabled", options.rulesEnabled) }
        return config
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
        val json = read(".ohmate/agent/config.json")
        val node = if (json != null) JsonParser.parseString(json).asJsonObject.getAsJsonObject("tools").get("nodePath").asString
        else read(".idea/ohmate.xml")?.let { xml ->
            require(!xml.contains("<!DOCTYPE") && !xml.contains("<!ENTITY")) { "CONFIG_XML" }
            val components = JDOMUtil.load(xml).getChildren("component").filter { it.getAttributeValue("name") == "OhmatePreferences" }
            require(components.size <= 1) { "CONFIG_XML" }
            val values = components.firstOrNull()?.getChildren("option")?.filter { it.getAttributeValue("name") == "nodePath" } ?: emptyList()
            require(values.size <= 1) { "CONFIG_XML" }
            values.firstOrNull()?.getAttributeValue("value") ?: ""
        } ?: ""
        OhmatePreferences.validate(node, "", "")
        return node
    }
}
