package io.quallens.ui

import com.google.gson.JsonObject
import java.util.concurrent.atomic.AtomicBoolean

/** 工作台重试会重放同一动作；保留材料，不重放上一次勾选的发送授权。 */
internal fun <T> appGalleryReviewAction(input: JsonObject, submit: (JsonObject) -> T): () -> T {
    val materials = input.deepCopy().apply { remove("imageConsent") }
    val consent = materials.remove("aiReview")
    val allowTextOnce = AtomicBoolean(consent?.isJsonPrimitive == true && consent.asJsonPrimitive.isBoolean && consent.asBoolean)
    return {
        val request = materials.deepCopy().apply { addProperty("aiReview", allowTextOnce.getAndSet(false)) }
        submit(request)
    }
}
