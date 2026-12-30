package io.quallens.ui

internal fun comparisonEvidenceLabel(attempts: Int?, chinese: Boolean): String = when {
    attempts == null || attempts < 0 -> if (chinese) "计划证据（请求次数未知）" else "Planned evidence (request count unknown)"
    attempts == 0 -> if (chinese) "计划证据（未请求）" else "Planned evidence (not requested)"
    else -> if (chinese) "请求证据" else "Request evidence"
}

/** 一个对照归属一个故障报告和一代输入；晚到结果不能跨报告刷新。 */
internal data class CrashComparisonIdentity(val reportId: String, val importGeneration: Long,
    val configEpoch: Long, val sourceEpoch: Long) {
    fun accepts(reportId: String?, importGeneration: Long, configEpoch: Long, sourceEpoch: Long): Boolean =
        this.reportId == reportId && this.importGeneration == importGeneration &&
            this.configEpoch == configEpoch && this.sourceEpoch == sourceEpoch
}
