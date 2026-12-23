package io.quallens.service

import com.google.gson.JsonObject
import com.google.gson.JsonPrimitive
import io.quallens.bridge.Protocol

/** 编译的输入身份取自选中的 Core 报告，不使用传输帧的请求哈希。 */
object DocsCompilation {
    private val hash = Regex("[a-f0-9]{64}")

    fun request(root: String, run: JsonObject, id: String): JsonObject {
        require(run.get("taskType")?.asString == "docs" && id.matches(Regex("[a-f0-9]{24}"))) { "EXAMPLE_SYMBOL" }
        val input = run.get("inputHash")?.asString.orEmpty()
        val data = run.getAsJsonObject("data")
        val sample = data.getAsJsonArray("examples").singleOrNull { it.asJsonObject.get("symbolId")?.asString == id }?.asJsonObject
        require(input.matches(hash) && sample != null && sample.get("inputHash")?.asString == input) { "STALE: 请重新生成组件文档" }
        val text = sample.get("text")?.asString.orEmpty()
        require(text.isNotBlank() && sample.get("status")?.asString != "unsupported") { "示例不可用" }
        val env = run.getAsJsonObject("environment")
        val product = env?.get("product")?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
        val parser = env?.get("parserVersion")?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
        val context = env?.get("contextHash")?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
        val locale = data.get("locale")?.asString
        require(product.isNotBlank() && parser.isNotBlank() && context.matches(hash) && locale in setOf("zh-CN", "en")) {
            "请先选择工程产品并重新生成组件文档"
        }
        return JsonObject().apply {
            addProperty("operation", "docs.compileExample"); addProperty("projectRoot", root)
            addProperty("symbolId", id); addProperty("exampleHash", Protocol.hash(text)); addProperty("product", product)
            addProperty("parserVersion", parser); addProperty("contextHash", context)
            addProperty("inputHash", input); addProperty("locale", locale)
        }
    }

    fun matches(receipt: JsonObject?, input: String, id: String): Boolean {
        if (!input.matches(hash) || receipt?.get("inputHash") != JsonPrimitive(input)) return false
        val item = receipt.get("examples")?.takeIf { it.isJsonArray }?.asJsonArray?.singleOrNull()
            ?.takeIf { it.isJsonObject }?.asJsonObject ?: return false
        return item.get("inputHash") == receipt.get("inputHash") && item.get("symbolId") == JsonPrimitive(id)
    }
}
