package io.quallens.ui

/** 一个对照归属一个故障报告和一代输入；晚到结果不能跨报告刷新。 */
internal data class CrashComparisonIdentity(val reportId: String, val importGeneration: Long,
    val configEpoch: Long, val sourceEpoch: Long) {
    fun accepts(reportId: String?, importGeneration: Long, configEpoch: Long, sourceEpoch: Long): Boolean =
        this.reportId == reportId && this.importGeneration == importGeneration &&
            this.configEpoch == configEpoch && this.sourceEpoch == sourceEpoch
}
