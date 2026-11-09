package io.quallens.service

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.StandardCopyOption

/**
 * 工作台 UI 偏好：只保存普通开发者可见的检查提醒、默认范围、AI 辅助与报告保留时间。
 * 与模型/记忆/规则配置分开，避免扩展共享 config schema；文件仍是工程级、原子写入且不含凭据。
 */
class UiPreferences(private val root: Path) {
    data class Options(
        var notifyOnDone: Boolean = true,
        var defaultScope: String = "project",
        var aiAssist: Boolean = false,
        var reportRetentionDays: Int = 30
    )

    @Volatile private var current = Options()
    @Volatile var warning: String = ""
        private set

    val state: Options get() = current.copy()

    init { current = read() }

    fun update(options: Options): Options {
        validate(options)
        write(options)
        current = options.copy()
        warning = ""
        return state
    }

    fun reset(): Options = update(Options())

    private fun read(): Options = runCatching {
        val file = file()
        if (!Files.exists(file, LinkOption.NOFOLLOW_LINKS)) return Options()
        require(!Files.isSymbolicLink(file)) { "UI 配置不能是符号链接" }
        require(Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) && Files.size(file) <= 16 * 1024) { "UI 配置大小超限" }
        val json = JsonParser.parseString(Files.readString(file)).asJsonObject
        Options(
            notifyOnDone = json.get("notifyOnDone")?.asBoolean ?: true,
            defaultScope = json.get("defaultScope")?.asString ?: "project",
            aiAssist = json.get("aiAssist")?.asBoolean ?: false,
            reportRetentionDays = json.get("reportRetentionDays")?.asInt ?: 30
        ).also(::validate)
    }.getOrElse {
        warning = "UI 偏好读取失败，已使用默认值：${it.message ?: it.javaClass.simpleName}"
        Options()
    }

    private fun write(options: Options) {
        val directory = root.resolve(".quallens/agent")
        for (relative in listOf(".quallens", ".quallens/agent")) {
            val path = root.resolve(relative)
            require(!Files.isSymbolicLink(path)) { "配置目录不能是符号链接" }
            Files.createDirectories(path)
        }
        val target = directory.resolve("ui.json")
        require(!Files.isSymbolicLink(target)) { "UI 配置不能是符号链接" }
        val json = JsonObject().apply {
            addProperty("notifyOnDone", options.notifyOnDone)
            addProperty("defaultScope", options.defaultScope)
            addProperty("aiAssist", options.aiAssist)
            addProperty("reportRetentionDays", options.reportRetentionDays)
        }
        val temporary = Files.createTempFile(directory, "ui-", ".tmp")
        try {
            Files.writeString(temporary, json.toString())
            Files.move(temporary, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        } finally { Files.deleteIfExists(temporary) }
    }

    private fun file(): Path = root.resolve(".quallens/agent/ui.json")

    companion object {
        fun validate(options: Options) {
            require(options.defaultScope in setOf("file", "project", "changed")) { "默认检查范围无效" }
            require(options.reportRetentionDays in setOf(7, 30, 90)) { "报告保留时间必须是 7 / 30 / 90 天" }
        }
    }
}
