package io.quallens.service

import com.google.gson.GsonBuilder
import com.google.gson.JsonElement
import com.google.gson.JsonObject

/** 工具报告的只读投影；保持质量缓存隔离，正文按段落限量，原始协议放技术详情。 */
data class RuntimeReport(val summary: String, val markdown: String, val details: String) {
    companion object {
        private fun text(value: JsonElement?): String =
            if (value == null || value.isJsonNull) "" else if (value.isJsonPrimitive) value.asString else ""
        private fun items(value: JsonObject?, key: String) =
            value?.get(key)?.takeIf { it.isJsonArray }?.asJsonArray?.toList().orEmpty()
        fun from(response: JsonObject, label: String): RuntimeReport {
            val result = response.getAsJsonObject("toolResult")
            val report = result?.get("data")?.takeIf { it.isJsonObject }?.asJsonObject
            val data = if (report?.has("taskType") == true) report.getAsJsonObject("data") else report
            val missing = (items(result, "missing") + items(report, "missing") + items(report, "errors")).map(::text).distinct().filter(String::isNotBlank)
            val summary = text(data?.get("summary")).ifBlank {
                if (missing.isEmpty()) "$label：操作已结束，请核对结果。" else "$label：还有 ${missing.size} 项需要核验。"
            }.take(480)
            var truncated = false
            val markdown = buildString {
                val findings = items(report, "findings")
                if (findings.isNotEmpty()) {
                    append("## 发现与建议\n\n")
                    findings.take(100).filter { it.isJsonObject }.forEach { value ->
                        val finding = value.asJsonObject
                        append("- ${text(finding.get("message"))}\n\n${text(finding.get("file"))}\n\n${text(finding.get("suggestion"))}\n\n")
                    }
                    if (findings.size > 100) truncated = true
                }
                var rowsRemaining = 100
                items(data, "sections").filter { it.isJsonObject }.take(32).forEach { value ->
                    val section = value.asJsonObject
                    append("## ${text(section.get("title"))}\n\n")
                    val columns = items(section, "columns").map(::text)
                    val rows = items(section, "rows")
                    rows.take(rowsRemaining).filter { it.isJsonArray }.forEach { row ->
                        append(row.asJsonArray.mapIndexed { i, cell -> "${columns.getOrNull(i).orEmpty()}：${text(cell).ifBlank { "—" }}" }
                            .joinToString("\n") + "\n\n")
                    }
                    if (rows.size > rowsRemaining) truncated = true
                    rowsRemaining = (rowsRemaining - rows.size).coerceAtLeast(0)
                }
                if (missing.isNotEmpty()) append("## 待核验\n\n" + missing.take(100).joinToString("\n") { "- $it" } + "\n\n")
                val notes = items(data, "notes").map(::text).filter(String::isNotBlank)
                if (notes.isNotEmpty()) append("## 说明\n\n" + notes.take(50).joinToString("\n") { "- $it" } + "\n\n")
                if (data != null && !data.has("sections")) {
                    for (key in listOf("message", "text", "output")) text(data.get(key)).takeIf(String::isNotBlank)?.let { append("$it\n\n") }
                    val entries = items(data, "items") + items(data, "devices") + items(data, "emulators") + items(data, "artifacts")
                    entries.take(100).filter { it.isJsonObject }.forEach { entry ->
                        val fields = entry.asJsonObject
                        append("- " + listOf("name", "id", "state", "path", "description").map { text(fields.get(it)) }.filter(String::isNotBlank).joinToString(" · ") + "\n")
                    }
                }
                if (isBlank()) append("操作已结束。运行记录可在技术详情中查看。")
            }
            val raw = GsonBuilder().setPrettyPrinting().create().toJson(response)
            val suffix = "\n\n[显示已截断；完整数据请导出报告。]"
            return RuntimeReport(summary, markdown.take(64000) + if (truncated || markdown.length > 64000) suffix else "",
                raw.take(64000) + if (raw.length > 64000) suffix else "")
        }
    }
}
