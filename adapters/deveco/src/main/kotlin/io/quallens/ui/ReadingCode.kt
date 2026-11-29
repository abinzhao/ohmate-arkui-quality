package io.quallens.ui

internal object ReadingCode {
    fun html(language: String, source: String, closed: Boolean = true): String {
        val syntax = language.lowercase()
        val label = when (syntax) {
            "ets", "arkts" -> "ArkTS"
            "ts", "typescript" -> "TypeScript"
            "js", "javascript" -> "JavaScript"
            "json" -> "JSON"
            "json5" -> "JSON5"
            "sh", "shell", "bash", "zsh" -> "Shell"
            "diff", "patch" -> "Diff"
            else -> language.take(40)
        }
        val info = listOf(label, if (closed) "" else "…")
            .filter { it.isNotBlank() }.joinToString(" · ")
        val prefix = if (info.isEmpty()) "" else "<p class='code-label'>${TaskCommand.escape(info)}</p>"
        val content = when (label) {
            "ArkTS", "TypeScript", "JavaScript", "JSON", "JSON5" -> ArkTsHighlight.code(source)
            "Diff" -> source.lines().joinToString("\n", "<pre>", "</pre>") { line ->
                val token = when {
                    line.startsWith("+++") || line.startsWith("---") || line.startsWith("@@") -> "diff-hunk"
                    line.startsWith('+') -> "diff-add"
                    line.startsWith('-') -> "diff-remove"
                    else -> ""
                }
                if (token.isEmpty()) TaskCommand.escape(line)
                else "<span class='$token'>${TaskCommand.escape(line)}</span>"
            }
            else -> "<pre>${TaskCommand.escape(source)}</pre>"
        }
        return prefix + content
    }
}
