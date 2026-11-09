package io.quallens.ui

/** 标签是草稿本身的一部分；提交不会借用上一次文件选择。 */
class ComposerDraft {
    var command: String? = null
        private set
    var file: String? = null
        private set

    fun selectCommand(value: String) {
        require(value in TaskCommand.choices.values)
        command = value
    }
    fun selectFile(value: String) {
        require(TaskCommand.validReference(value))
        file = value
    }
    fun removeCommand() { command = null }
    fun removeFile() { file = null }
    fun clear() { command = null; file = null }
    fun submission(text: String): String {
        val typed = text.trim()
        val base = if (typed.startsWith('/')) typed else listOfNotNull(command, typed.takeIf { it.isNotEmpty() }).joinToString(" ")
        return if (file != null && !Regex("""(?:^|\s)@(?:"[^"]+"|\S+)""").containsMatchIn(base))
            "$base @\"$file\"" else base
    }
}
