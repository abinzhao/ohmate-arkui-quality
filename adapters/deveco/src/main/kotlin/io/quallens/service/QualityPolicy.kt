package io.quallens.service

object QualityPolicy {
    fun blocks(policy: String, complete: Boolean, high: Int) = policy == "block" && (!complete || high > 0)
}
