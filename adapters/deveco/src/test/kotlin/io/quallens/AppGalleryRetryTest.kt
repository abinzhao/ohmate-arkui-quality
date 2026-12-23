package io.quallens

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import io.quallens.ui.appGalleryReviewAction
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Test

class AppGalleryRetryTest {
    @Test
    fun `retry keeps materials but never replays consent against the current model`() {
        val input = JsonObject().apply {
            addProperty("aiReview", true)
            addProperty("metadata", "review.json")
            add("screenshots", JsonArray().apply { add("shots/a.png") })
            add("imageConsent", JsonObject())
        }
        var model = "A"
        val received = mutableListOf<Pair<String, JsonObject>>()
        val action = appGalleryReviewAction(input) { received.add(model to it.deepCopy()) }
        action()
        model = "B"
        action()
        model = "A"
        action()
        assertEquals(listOf("A" to true, "B" to false, "A" to false), received.map { (id, request) ->
            id to request.get("aiReview").asBoolean
        })
        for ((_, request) in received) {
            assertEquals(input.get("metadata"), request.get("metadata"))
            assertEquals(input.get("screenshots"), request.get("screenshots"))
            assertFalse(request.has("imageConsent"))
        }
        val local = appGalleryReviewAction(JsonObject()) { it.get("aiReview")?.asBoolean == true }
        assertFalse(local())
        assertFalse(local())
        val fresh = appGalleryReviewAction(input) { it.get("aiReview").asBoolean }
        assertEquals(true, fresh())
        assertFalse(fresh())
    }

    @Test
    fun `failed first dispatch consumes consent before a retry can use it`() {
        val input = JsonObject().apply { addProperty("aiReview", true) }
        var attempt = 0
        val action = appGalleryReviewAction(input) {
            if (++attempt == 1) error("fixture dispatch failed")
            it.get("aiReview").asBoolean
        }
        assertThrows(IllegalStateException::class.java) { action() }
        assertFalse(action())
    }
}
