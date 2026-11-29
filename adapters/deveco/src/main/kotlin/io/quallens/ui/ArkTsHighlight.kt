package io.quallens.ui

/** Offline presentation only. Tokenization never changes or executes the source. */
internal object ArkTsHighlight {
    private val tokens = Regex("""//[^\r\n]*|/\*[\s\S]*?(?:\*/|$)|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`|@[A-Za-z_$][\w$]*|\b(?:export|default|import|from|as|struct|class|interface|enum|extends|implements|private|public|protected|static|readonly|const|let|return|if|else|new|this|function|async|await|throw|try|catch|void|string|number|boolean|true|false|null|undefined)\b|\b(?:0x[\da-fA-F]+|\d+(?:\.\d+)?)\b""")
    fun code(source: String, styles: (String) -> String = { "" }): String = buildString {
        append("<pre>")
        var position = 0
        for (match in tokens.findAll(source)) {
            append(TaskCommand.escape(source.substring(position, match.range.first)))
            val text = match.value
            val token = when {
                text.startsWith('/') -> "comment"
                text.first() in "\"'`" -> "string"
                text.first() == '@' -> "decorator"
                text.first().isDigit() -> "number"
                else -> "keyword"
            }
            val color = styles(token)
            append("<span class='tok-$token'")
            if (color.isNotBlank()) append(" style='color:$color'")
            append(">")
            append(TaskCommand.escape(text)); append("</span>")
            position = match.range.last + 1
        }
        append(TaskCommand.escape(source.substring(position))); append("</pre>")
    }
}
