package io.ohmate.ui

data class CompletionToken(val symbol: Char, val query: String, val start: Int, val end: Int)

data class TaskCommand(val action: String, val file: String? = null, val prompt: String = "") {
    companion object {
        val choices = linkedMapOf("工程扫描" to "/scan project", "当前文件" to "/scan current",
            "组件文档" to "/docs", "Crash 分析" to "/crash", "工程配置" to "/context",
            "质量接入" to "/integration", "构建检查" to "/build", "设置" to "/settings",
            "工程记忆" to "/memory", "工程规则" to "/rules", "问答分析" to "/ask", "取消任务" to "/cancel", "重新执行" to "/retry")
        fun completion(text: String, caret: Int): CompletionToken? {
            val end = caret.coerceIn(0, text.length)
            val prefix = text.substring(0, end)
            val match = Regex("(?:^|\\s)(@[^\\n@]*|/[^\\n@/]*)$").find(prefix) ?: return null
            val start = match.range.first + if (match.value.first().isWhitespace()) 1 else 0
            val token = match.groupValues[1]
            return CompletionToken(token.first(), token.drop(1), start, end)
        }
        fun validReference(path: String): Boolean = path.isNotBlank() && path.length <= 1024 &&
            !path.startsWith('/') && !path.contains('\\') && !Regex("^[A-Za-z]:").containsMatchIn(path) &&
            path.split('/').none { it == ".." || it == "." || it.isEmpty() } &&
            path.none { it.isISOControl() || it == '"' || it == '@' }
        fun referencePath(text: String): String? = Regex("""(?:^|\s)@(?:"([^"]+)"|(\S+))\s*$""").find(text)
            ?.let { it.groupValues[1].ifEmpty { it.groupValues[2] } }?.takeIf(::validReference)
        fun withoutReference(text: String): String =
            if (referencePath(text) != null) text.replace(Regex("""(?:^|\s)@(?:"[^"]+"|\S+)\s*$"""), "") else text
        fun parse(text: String): TaskCommand {
            val trimmed = text.trim()
            val match = Regex("""\s+@(?:"([^"]+)"|(\S+))$""").find(trimmed)
            val file = match?.let { it.groupValues[1].ifEmpty { it.groupValues[2] } }
            require(file == null || validReference(file)) { "请选择工程内的相对文件路径" }
            val command = match?.let { trimmed.substring(0, it.range.first) } ?: trimmed
            if (!command.startsWith('/') || command.startsWith("/ask ")) {
                val prompt = command.removePrefix("/ask ").trim()
                require(prompt.isNotEmpty() && prompt.length <= 16000 && !prompt.contains('\u0000')) { "请输入问题，最多16000字符" }
                return TaskCommand("agent", file, prompt)
            }
            val action = when (command.replace(Regex("\\s+"), " ")) {
                "/scan", "/scan project" -> "scan-project"
                "/scan current" -> "scan-current"
                "/docs" -> "docs"
                "/context" -> "context"
                "/integration" -> "integration"
                "/build" -> "build"
                "/crash" -> "crash"
                "/cancel" -> "cancel"
                "/retry" -> "retry"
                "/settings" -> "settings"
                "/memory" -> "memory"
                "/rules" -> "rules"
                else -> error("未知命令；输入 / 选择，或直接输入问题进行分析")
            }
            return TaskCommand(action, file)
        }
        fun escape(text: String) = text.replace("&", "&amp;").replace("<", "&lt;")
            .replace(">", "&gt;").replace("\"", "&quot;").replace("'", "&#39;")
        /** 原生只读子集：不加载图片、不激活链接、不执行原始 HTML。 */
        fun markdown(text: String): String {
            var code = false
            val body = buildString {
                val paragraph = ArrayList<String>()
                fun flush() {
                    if (paragraph.isNotEmpty()) { append("<p>${paragraph.joinToString("<br>")}</p>"); paragraph.clear() }
                }
                text.lines().forEach { line ->
                    if (line.startsWith("```")) { flush(); append(if (code) "</pre>" else "<pre>"); code = !code }
                    else if (code) append(escape(line) + "\n")
                    else if (line.isBlank()) flush()
                    else if (line.startsWith("#")) { flush(); append("<h2>${escape(line.trimStart('#', ' '))}</h2>") }
                    else if (line.startsWith("- ")) { flush(); append("<p>• ${escape(line.removePrefix("- "))}</p>") }
                    else paragraph.add(escape(line))
                }
                flush()
                if (code) append("</pre>")
            }
            return "<html><body>$body</body></html>"
        }
    }
}
