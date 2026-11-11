package io.quallens.service

import com.google.gson.JsonObject
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.util.concurrent.TimeUnit

enum class ResultBundleKind(val taskType: String, val folderPrefix: String) {
    DESIGN("design", "quallens-design"),
    ASSETS("assets", "quallens-assets")
}

data class ResultBundleExport(val directory: Path, val files: List<Path>, val missing: List<String>)

/** 从同一份任务结果派生可审阅的多文件包；不重新分析，也不伪造缺失的平台产物。 */
object ResultBundleExporter {
    private const val MAX_FILE_BYTES = 32 * 1024 * 1024
    private val safeName = Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,160}")

    fun bundleDirectoryName(run: JsonObject, kind: ResultBundleKind): String {
        val runId = run.get("runId")?.takeUnless { it.isJsonNull }?.asString.orEmpty()
        val suffix = runId.filter { it.isLetterOrDigit() }.take(8).ifBlank { "latest" }
        return "${kind.folderPrefix}-$suffix"
    }

    fun expectedFiles(run: JsonObject, kind: ResultBundleKind): List<String> {
        require(run.get("taskType")?.asString == kind.taskType) { "EXPORT_TASK_TYPE" }
        val data = run.getAsJsonObject("data") ?: throw IllegalArgumentException("EXPORT_DATA")
        return when (kind) {
            ResultBundleKind.DESIGN -> {
                listOf("markdown", "html", "json", "svg").forEach { requiredText(data, it) }
                listOf("design-contract.md", "design-board.html", "design-spec.json", "design-cover.svg")
            }
            ResultBundleKind.ASSETS -> {
                listOf("manifest", "markdown", "html", "json").forEach { requiredText(data, it) }
                val files = linkedSetOf("poster-manifest.json", "poster.md", "poster.html", "poster-spec.json")
                data.getAsJsonArray("variants")?.forEach { raw ->
                    val variant = raw.asJsonObject
                    val svg = requiredName(variant, "fileName", ".svg")
                    files += svg
                    files += svg.removeSuffix(".svg") + ".html"
                    files += svg.removeSuffix(".svg") + ".png"
                }
                files.toList()
            }
        }
    }

    fun export(run: JsonObject, parent: Path, kind: ResultBundleKind): ResultBundleExport {
        val data = run.getAsJsonObject("data") ?: throw IllegalArgumentException("EXPORT_DATA")
        require(run.get("taskType")?.asString == kind.taskType) { "EXPORT_TASK_TYPE" }
        val root = parent.toRealPath()
        require(Files.isDirectory(root)) { "EXPORT_DIRECTORY" }
        val directory = root.resolve(bundleDirectoryName(run, kind)).normalize()
        require(directory.parent == root) { "EXPORT_PATH" }
        if (Files.exists(directory)) require(Files.isDirectory(directory) && !Files.isSymbolicLink(directory)) { "EXPORT_PATH" }
        else Files.createDirectory(directory)

        val written = mutableListOf<Path>()
        val missing = mutableListOf<String>()
        when (kind) {
            ResultBundleKind.DESIGN -> {
                write(directory, "design-contract.md", requiredText(data, "markdown"), written)
                write(directory, "design-board.html", requiredText(data, "html"), written)
                write(directory, "design-spec.json", requiredText(data, "json"), written)
                write(directory, "design-cover.svg", requiredText(data, "svg"), written)
            }
            ResultBundleKind.ASSETS -> {
                write(directory, "poster-manifest.json", requiredText(data, "manifest"), written)
                write(directory, "poster.md", requiredText(data, "markdown"), written)
                write(directory, "poster.html", requiredText(data, "html"), written)
                write(directory, "poster-spec.json", requiredText(data, "json"), written)
                data.getAsJsonArray("variants")?.forEach { raw ->
                    val variant = raw.asJsonObject
                    val svgName = requiredName(variant, "fileName", ".svg")
                    val svg = requiredText(variant, "svg")
                    require(validSvg(svg)) { "EXPORT_SVG" }
                    val svgPath = write(directory, svgName, svg, written)
                    write(directory, svgName.removeSuffix(".svg") + ".html", requiredText(variant, "html"), written)
                    val png = directory.resolve(svgName.removeSuffix(".svg") + ".png")
                    if (rasterize(svgPath, png)) written.add(png)
                    else missing += "无法将 $svgName 栅格化为 PNG；需要 macOS sips、Linux rsvg-convert 或 ImageMagick"
                }
            }
        }
        return ResultBundleExport(directory, written.sortedBy { it.fileName.toString() }, missing)
    }

    private fun requiredText(value: JsonObject, key: String): String {
        val text = value.get(key)?.takeUnless { it.isJsonNull }?.asString ?: throw IllegalArgumentException("EXPORT_DATA: $key")
        require(text.isNotBlank() && text.toByteArray(Charsets.UTF_8).size <= MAX_FILE_BYTES) { "EXPORT_DATA: $key" }
        return text
    }

    private fun requiredName(value: JsonObject, key: String, suffix: String): String {
        val name = requiredText(value, key)
        require(safeName.matches(name) && name.endsWith(suffix, ignoreCase = true) && !name.contains("..")) { "EXPORT_FILE_NAME" }
        return name
    }

    private fun validSvg(svg: String): Boolean = svg.trimStart().startsWith("<svg") &&
        !Regex("(?is)<script|\\son[a-z]+\\s*=|href\\s*=\\s*[\"'](?!data:)").containsMatchIn(svg)

    private fun write(directory: Path, name: String, content: String, written: MutableList<Path>): Path {
        require(safeName.matches(name) && !name.contains("..")) { "EXPORT_FILE_NAME" }
        val target = directory.resolve(name).normalize()
        require(target.parent == directory && !Files.isSymbolicLink(target)) { "EXPORT_PATH" }
        val temporary = Files.createTempFile(directory, ".quallens-export-", ".tmp")
        try {
            Files.writeString(temporary, content, Charsets.UTF_8)
            try { Files.move(temporary, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE) }
            catch (_: java.nio.file.AtomicMoveNotSupportedException) {
                Files.move(temporary, target, StandardCopyOption.REPLACE_EXISTING)
            }
        } finally { Files.deleteIfExists(temporary) }
        written.add(target)
        return target
    }

    private fun rasterize(svg: Path, png: Path): Boolean {
        val commands = when {
            System.getProperty("os.name").startsWith("Mac", ignoreCase = true) ->
                listOf(listOf("/usr/bin/sips", "-s", "format", "png", svg.toString(), "--out", png.toString()))
            System.getProperty("os.name").startsWith("Linux", ignoreCase = true) ->
                listOf(listOf("rsvg-convert", "-o", png.toString(), svg.toString()),
                    listOf("magick", svg.toString(), png.toString()))
            else -> listOf(listOf("magick", svg.toString(), png.toString()),
                listOf("rsvg-convert", "-o", png.toString(), svg.toString()))
        }
        Files.deleteIfExists(png)
        for (command in commands) {
            val process = try { ProcessBuilder(command).redirectErrorStream(true)
                .redirectOutput(ProcessBuilder.Redirect.DISCARD).start() } catch (_: Exception) { continue }
            val finished = try { process.waitFor(30, TimeUnit.SECONDS) } catch (_: InterruptedException) {
                Thread.currentThread().interrupt(); false
            }
            if (!finished) process.destroyForcibly()
            if (finished && process.exitValue() == 0 && validPng(png)) return true
            Files.deleteIfExists(png)
        }
        return false
    }

    private fun validPng(path: Path): Boolean = runCatching {
        Files.isRegularFile(path) && !Files.isSymbolicLink(path) && Files.size(path) in 8..(64L * 1024 * 1024) &&
            Files.newInputStream(path).use { input ->
                val signature = ByteArray(8); input.read(signature) == 8 &&
                    signature.contentEquals(byteArrayOf(-119, 80, 78, 71, 13, 10, 26, 10))
            }
    }.getOrDefault(false)
}
