package io.quallens.ui

data class CompletionToken(val symbol: Char, val query: String, val start: Int, val end: Int)

data class TaskCommand(val action: String, val file: String? = null, val prompt: String = "", val includeTests: Boolean = false) {
    companion object {
        val choices = linkedMapOf("工程扫描" to "/scan project", "当前文件" to "/scan current",
            "组件/方法文档" to "/docs", "分析故障" to "/crash", "发布前体检" to "/preflight", "工程配置" to "/context",
            "设计审阅" to "/design-preview", "UI 设计" to "/design", "质量接入" to "/integration", "构建检查" to "/build", "上架审核" to "/appgallery",
            "压缩上下文" to "/compact", "取消任务" to "/cancel", "重新执行" to "/retry")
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
        fun designReviewPages(values: Iterable<String>): List<String> =
            values.flatMap { it.split(',', '，', '\n') }.map { it.trim() }.filter { it.isNotEmpty() }.distinct()
                .also { require(it.size <= 64) { "设计审阅最多选择 64 个页面" } }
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
            // Page filters need the original newlines; other commands normalize whitespace below.
            Regex("""^/design-preview(?:\s+(--include-tests))?(?:\s+--pages(?:\s+|=)([\s\S]+))?$""").matchEntire(command)?.let {
                return TaskCommand("design-preview", file, it.groupValues[2], it.groupValues[1].isNotEmpty())
            }
            val normalized = command.replace(Regex("\\s+"), " ")
            val action = when {
                normalized == "/scan" || normalized == "/scan project" -> "scan-project"
                normalized == "/scan current" -> "scan-current"
                normalized == "/docs" -> "docs"
                normalized == "/context" -> "context"
                normalized == "/integration" -> "integration"
                normalized == "/build" -> "build"
                normalized == "/crash" -> "crash"
                normalized == "/preflight" -> "preflight"
                normalized == "/appgallery" -> "appgallery"
                normalized == "/design-preview" -> "design-preview"
                normalized == "/design" || normalized == "/ui-design" -> "design"
                normalized.startsWith("/design ") || normalized.startsWith("/ui-design ") ->
                    return TaskCommand("design", file, normalized.substringAfter(' ').trim())
                normalized == "/cancel" -> "cancel"
                normalized == "/compact" -> "compact"
                normalized == "/retry" -> "retry"
                else -> error("未知命令；输入 / 选择任务，或直接输入问题进行分析")
            }
            return TaskCommand(action, file)
        }
        /** 仅候选选择的文件才有引用语义；聊天中的邮箱与 @ 提及保持原文。 */
        fun parseDraft(text: String, boundFile: String?): TaskCommand {
            val trimmed = text.trim()
            val command = if (boundFile != null) {
                require(validReference(boundFile)) { "引用文件路径无效" }
                val suffix = " @\"$boundFile\""
                require(trimmed.endsWith(suffix)) { "请选择 @ 文件并等待引用加载完成" }
                trimmed.removeSuffix(suffix).trim()
            } else trimmed
            val parsed = if (!command.startsWith('/') || command.startsWith("/ask ")) {
                val prompt = command.removePrefix("/ask ").trim()
                require(prompt.isNotEmpty() && prompt.length <= 16000 && '\u0000' !in prompt) { "请输入问题，最多16000字符" }
                TaskCommand("agent", prompt = prompt)
            } else {
                require(!Regex("""(?:^|\s)@""").containsMatchIn(command)) { "请通过 @ 候选绑定文件" }
                parse(command)
            }
            return parsed.copy(file = boundFile)
        }
        fun escape(text: String) = text.replace("&", "&amp;").replace("<", "&lt;")
            .replace(">", "&gt;").replace("\"", "&quot;").replace("'", "&#39;")
        /** 原生只读子集：不加载图片、不激活链接、不执行原始 HTML。 */
        fun markdown(text: String): String {
            val lines = text.lines()
            val body = StringBuilder()
            val paragraph = ArrayList<String>()
            val lists = ArrayDeque<Pair<Int, String>>()
            var fence: String? = null
            var language = ""
            val code = StringBuilder()
            var codeLines = 0
            var quoted = false
            fun flush() {
                if (paragraph.isNotEmpty()) {
                    body.append("<p>${paragraph.joinToString("<br>") { markdownInline(it) }}</p>")
                    paragraph.clear()
                }
            }
            fun closeListLevel() {
                val (_, tag) = lists.removeLast()
                body.append("</li></$tag>")
            }
            fun closeList() { while (lists.isNotEmpty()) closeListLevel() }
            fun closeQuote() { if (quoted) body.append("</blockquote>"); quoted = false }
            fun flushCode(closed: Boolean) {
                body.append(ReadingCode.html(language, code.toString(), closed))
                code.setLength(0)
                codeLines = 0
                fence = null
            }
            fun cells(line: String) = line.trim().removePrefix("|").removeSuffix("|")
                .split(Regex("(?<!\\\\)\\|")).map { it.trim().replace("\\|", "|") }
            var index = 0
            while (index < lines.size) {
                val line = lines[index++]
                val trimmed = line.trimStart()
                val marker = Regex("^(`{3,}|~{3,})(.*)$").find(trimmed)
                val openFence = fence
                if (openFence != null) {
                    if (marker != null && marker.groupValues[1].first() == openFence.first() &&
                        marker.groupValues[1].length >= openFence.length && marker.groupValues[2].isBlank()) {
                        flushCode(true)
                    } else {
                        if (codeLines++ > 0) code.append('\n')
                        code.append(line)
                    }
                    continue
                }
                if (marker != null) {
                    flush(); closeList(); closeQuote()
                    fence = marker.groupValues[1]
                    language = marker.groupValues[2].trim().substringBefore(' ').substringBefore('\t')
                    continue
                }
                if (line.isBlank()) { flush(); closeList(); closeQuote(); continue }
                if (index < lines.size && line.contains('|') && cells(lines[index]).size == cells(line).size &&
                    cells(lines[index]).all { Regex(":?-{3,}:?").matches(it) }) {
                    flush(); closeList(); closeQuote()
                    body.append("<table><tr>")
                    val headers = cells(line)
                    headers.forEach { body.append("<th>${markdownInline(it)}</th>") }
                    body.append("</tr>"); index++
                    while (index < lines.size && lines[index].contains('|') && lines[index].isNotBlank()) {
                        val values = cells(lines[index++]); body.append("<tr>")
                        headers.indices.forEach { body.append("<td>${markdownInline(values.getOrElse(it) { "" })}</td>") }
                        body.append("</tr>")
                    }
                    body.append("</table>"); continue
                }
                if (trimmed.startsWith(">")) {
                    flush(); closeList()
                    if (!quoted) { body.append("<blockquote>"); quoted = true }
                    body.append("<p>${markdownInline(trimmed.removePrefix(">").trimStart())}</p>"); continue
                }
                closeQuote()
                val heading = Regex("^(#{1,6})\\s+(.+?)\\s*#*\\s*$").find(trimmed)
                val item = Regex("^(?:([-+*])\\s+|\\d+[.)]\\s+)(.*)$").find(trimmed)
                when {
                    heading != null -> {
                        flush(); closeList()
                        val level = heading.groupValues[1].length
                        body.append("<h$level>${markdownInline(heading.groupValues[2])}</h$level>")
                    }
                    Regex("^(?:-{3,}|\\*{3,}|_{3,})$").matches(trimmed) -> {
                        flush(); closeList(); body.append("<hr>")
                    }
                    item != null -> {
                        flush()
                        val tag = if (item.groupValues[1].isEmpty()) "ol" else "ul"
                        val indent = (line.length - trimmed.length).coerceAtMost(24)
                        while (lists.lastOrNull()?.first?.let { it > indent } == true) closeListLevel()
                        if (lists.lastOrNull()?.first == indent && lists.last().second != tag) closeListLevel()
                        if (lists.lastOrNull()?.first == indent) body.append("</li>")
                        else { body.append("<$tag>"); lists.addLast(indent to tag) }
                        val value = item.groupValues[2].replace(Regex("^\\[ \\] "), "☐ ")
                            .replace(Regex("^\\[[xX]\\] "), "☑ ")
                        body.append("<li>${markdownInline(value)}")
                    }
                    else -> { closeList(); paragraph.add(line) }
                }
            }
            flush(); closeList(); closeQuote()
            if (fence != null) flushCode(false)
            return "<html><body>$body</body></html>"
        }
        private fun markdownInline(text: String, depth: Int = 0): String {
            if (depth > 3) return escape(text)
            val tokens = Regex("`([^`]+)`|\\*\\*(.+?)\\*\\*|(?<![\\p{L}\\p{N}_])__(.+?)__(?![\\p{L}\\p{N}_])|" +
                "\\*([^*]+)\\*|(?<![\\p{L}\\p{N}_])_([^_]+)_(?![\\p{L}\\p{N}_])|!?\\[([^\\]]*)\\]\\([^)]*\\)")
            return buildString {
                var offset = 0
                tokens.findAll(text).forEach { match ->
                    append(escape(text.substring(offset, match.range.first)))
                    val groups = match.groupValues
                    when {
                        groups[1].isNotEmpty() -> append("<code>${escape(groups[1])}</code>")
                        groups[2].isNotEmpty() || groups[3].isNotEmpty() ->
                            append("<strong>${markdownInline(groups[2].ifEmpty { groups[3] }, depth + 1)}</strong>")
                        groups[4].isNotEmpty() || groups[5].isNotEmpty() ->
                            append("<em>${markdownInline(groups[4].ifEmpty { groups[5] }, depth + 1)}</em>")
                        else -> append(escape(groups[6]))
                    }
                    offset = match.range.last + 1
                }
                append(escape(text.substring(offset)))
            }
        }
    }
}
