package io.quallens.ui

/** Offline composer path, including pasted CRLF and a command selected as a chip. */
fun main() {
    val draft = ComposerDraft().apply { selectCommand("/design-preview") }
    val raw = "pages/Index，WidgetCard,\r\npages/Index"
    val typed = TaskCommand.parseDraft("/design-preview --pages $raw", null)
    check(typed.action == "design-preview" && typed.prompt == raw)
    check(TaskCommand.parseDraft(draft.submission("--pages $raw"), null) == typed)
    check(TaskCommand.parseDraft(draft.submission(""), null).prompt.isEmpty())
    val testing = TaskCommand.parse("/design-preview --include-tests --pages WindowDesignFixture")
    check(testing.includeTests && testing.prompt == "WindowDesignFixture")
    check(TaskCommand.designReviewPages(listOf(typed.prompt)) == listOf("pages/Index", "WidgetCard"))
    check(TaskCommand.designReviewPages(listOf("MissingA,MissingB", "MissingB，MissingC\nMissingA")) ==
        listOf("MissingA", "MissingB", "MissingC"))
    check(TaskCommand.designReviewPages(listOf("，,\n")).isEmpty())
    check(runCatching { TaskCommand.designReviewPages((1..65).map { "Page$it" }) }.isFailure)
}
