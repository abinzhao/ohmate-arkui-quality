package io.quallens.ui

import com.google.gson.JsonObject

/** 读取 Core 随报告保存的结论。旧报告缺字段时仅沿用可直接观察的状态。 */
internal data class ReportReading(val scope: String, val execution: String, val coverage: String, val verification: String) {
    companion object {
        private fun obj(source: JsonObject?, key: String) = source?.get(key)?.takeIf { it.isJsonObject }?.asJsonObject
        private fun value(source: JsonObject?, key: String) =
            source?.get(key)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString
        private fun flag(source: JsonObject?, key: String) =
            source?.get(key)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isBoolean }?.asBoolean == true
        fun read(run: JsonObject): ReportReading {
            val report = obj(run, "report")
            val facts = obj(report, "reading")
            val process = obj(report, "execution")
            val states = listOf(value(run, "status"), value(report, "status"), value(facts, "execution"))
            val execution = if (flag(process, "cancelled")) "cancelled" else
                listOf("cancelled", "failed", "incomplete", "running", "queued", "completed").firstOrNull { it in states } ?: "unknown"
            val scope = (value(facts, "scope") ?: value(obj(run, "data"), "scanScope"))
                ?.takeIf { it in setOf("current-file", "project", "changed") } ?: "unknown"
            val coverage = when {
                execution == "incomplete" -> "partial"
                execution != "completed" -> "unknown"
                flag(process, "truncated") -> "partial"
                listOf("missing", "errors").any { run.get(it)?.takeIf { field -> field.isJsonArray }?.asJsonArray?.size()?.let { n -> n > 0 } == true } -> "partial"
                report?.get("gaps")?.takeIf { it.isJsonArray }?.asJsonArray?.any { it.isJsonObject && value(it.asJsonObject, "kind") != "suggestion" } == true -> "partial"
                else -> value(facts, "coverage")?.takeIf { it == "partial" || it == "complete" } ?: "unknown"
            }
            val legacy = value(obj(report, "verification"), "status")
            val declared = value(facts, "verification") ?: legacy
            val verification = when {
                declared != "verified" -> declared
                legacy != null && legacy != "verified" -> legacy
                execution == "completed" && !flag(process, "truncated") -> "verified"
                else -> "unknown"
            }?.takeIf { it in setOf("verified", "partial", "not-run", "stale") } ?: "unknown"
            return ReportReading(scope, execution, coverage, verification)
        }
    }
}
