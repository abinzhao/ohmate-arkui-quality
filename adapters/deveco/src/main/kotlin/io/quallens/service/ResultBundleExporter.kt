package io.quallens.service

import com.google.gson.JsonObject
import io.quallens.bridge.Protocol
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.util.concurrent.TimeUnit
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

enum class ResultBundleKind(val taskType: String, val folderPrefix: String) {
    DESIGN("design", "quallens-design"),
    ASSETS("assets", "quallens-assets")
}

data class ResultBundleExport(val directory: Path, val files: List<Path>, val missing: List<String>, val archive: Path? = null)

enum class ExportFileChange { NEW, SAME, CHANGED, GENERATED }

data class ExportFilePreview(val name: String, val change: ExportFileChange,
    val existingBytes: Long?, val sourceBytes: Long?)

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
                val artifacts = data.getAsJsonArray("artifacts")
                if (artifacts != null && artifacts.size() > 0)
                    artifacts.map { requiredText(it.asJsonObject, "name") }
                else {
                    listOf("markdown", "html", "json", "svg").forEach { requiredText(data, it) }
                    listOf("design-contract.md", "design-board.html", "design-spec.json", "design-cover.svg")
                }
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
                data.getAsJsonArray("artifacts")?.forEach { raw ->
                    val artifact = raw.asJsonObject
                    val role = artifact.get("role")?.asString.orEmpty()
                    if (role == "screenshot" || role == "logo") files += "inputs/" + requiredText(artifact, "name")
                }
                files.toList()
            }
        }
    }

    fun preview(run: JsonObject, parent: Path, kind: ResultBundleKind, projectRoot: Path): List<ExportFilePreview> {
        val target = parent.toRealPath().resolve(bundleDirectoryName(run, kind))
        val artifacts = artifactIndex(run)
        return expectedFiles(run, kind).map { name ->
            val existing = target.resolve(name)
            val exists = Files.isRegularFile(existing) && !Files.isSymbolicLink(existing)
            val existingBytes = if (exists) Files.size(existing) else null
            val artifact = artifacts[name]
            val sourceBytes = artifact?.get("bytes")?.asLong
            val sourceHash = artifact?.get("contentHash")?.asString
            val change = when {
                !exists -> ExportFileChange.NEW
                artifact == null -> ExportFileChange.GENERATED
                sourceHash != null && existingBytes != null && existingBytes <= MAX_FILE_BYTES &&
                    sourceHash == Protocol.hash(Files.readAllBytes(existing)) -> ExportFileChange.SAME
                else -> ExportFileChange.CHANGED
            }
            ExportFilePreview(name, change, existingBytes, sourceBytes)
        }
    }

    @JvmOverloads
    fun export(run: JsonObject, parent: Path, kind: ResultBundleKind, projectRoot: Path,
        selection: Set<String>? = null, cancelled: () -> Boolean = { false },
        progress: ((Int, Int, String) -> Unit)? = null): ResultBundleExport {
        val data = run.getAsJsonObject("data") ?: throw IllegalArgumentException("EXPORT_DATA")
        require(run.get("taskType")?.asString == kind.taskType) { "EXPORT_TASK_TYPE" }
        val available = expectedFiles(run, kind).toSet()
        val requested = selection ?: available
        require(requested.isNotEmpty()) { "EXPORT_SELECTION" }
        require(available.containsAll(requested)) { "EXPORT_SELECTION" }
        val root = parent.toRealPath()
        require(Files.isDirectory(root)) { "EXPORT_DIRECTORY" }
        val directory = root.resolve(bundleDirectoryName(run, kind)).normalize()
        require(directory.parent == root) { "EXPORT_PATH" }
        if (Files.exists(directory)) require(Files.isDirectory(directory) && !Files.isSymbolicLink(directory)) { "EXPORT_PATH" }
        else Files.createDirectory(directory)

        val written = mutableListOf<Path>()
        val missing = mutableListOf<String>()
        var completed = 0
        val total = requested.size
        fun wanted(name: String): Boolean = name in requested
        fun checkCancelled() { if (cancelled()) throw InterruptedException("EXPORT_CANCELLED") }
        fun step(name: String) { completed += 1; progress?.invoke(completed, total, name) }
        when (kind) {
            ResultBundleKind.DESIGN -> {
                val artifacts = data.getAsJsonArray("artifacts")
                if (artifacts != null && artifacts.size() > 0) artifacts.forEach { raw ->
                    checkCancelled()
                    val artifact = raw.asJsonObject
                    val name = requiredText(artifact, "name")
                    if (!wanted(name)) return@forEach
                    copyArtifact(projectRoot, artifact, directory.resolve(name), written)
                    step(name)
                } else {
                    for ((name, key) in listOf("design-contract.md" to "markdown", "design-board.html" to "html",
                        "design-spec.json" to "json", "design-cover.svg" to "svg")) {
                        checkCancelled(); if (!wanted(name)) continue
                        write(directory, name, requiredText(data, key), written); step(name)
                    }
                }
            }
            ResultBundleKind.ASSETS -> {
                for ((name, key) in listOf("poster-manifest.json" to "manifest", "poster.md" to "markdown",
                    "poster.html" to "html", "poster-spec.json" to "json")) {
                    checkCancelled(); if (!wanted(name)) continue
                    write(directory, name, requiredText(data, key), written); step(name)
                }
                data.getAsJsonArray("artifacts")?.forEach { raw ->
                    checkCancelled()
                    val artifact = raw.asJsonObject
                    val role = artifact.get("role")?.asString.orEmpty()
                    if (role != "screenshot" && role != "logo") return@forEach
                    val name = "inputs/" + requiredText(artifact, "name")
                    if (!wanted(name)) return@forEach
                    val inputs = directory.resolve("inputs")
                    if (!Files.exists(inputs)) Files.createDirectory(inputs)
                    else require(Files.isDirectory(inputs) && !Files.isSymbolicLink(inputs)) { "EXPORT_INPUT_PATH" }
                    copyArtifact(projectRoot, artifact, inputs.resolve(requiredText(artifact, "name")), written)
                    step(name)
                }
                data.getAsJsonArray("variants")?.forEach { raw ->
                    checkCancelled()
                    val variant = raw.asJsonObject
                    val svgName = requiredName(variant, "fileName", ".svg")
                    val htmlName = svgName.removeSuffix(".svg") + ".html"
                    val pngName = svgName.removeSuffix(".svg") + ".png"
                    if (!wanted(svgName) && !wanted(htmlName) && !wanted(pngName)) return@forEach
                    var svgPath: Path? = null
                    var temporarySvg = false
                    if (wanted(svgName)) {
                        svgPath = if (variant.has("artifact")) {
                            copyArtifact(projectRoot, variant.getAsJsonObject("artifact"), directory.resolve(svgName), written)
                        } else {
                            val svg = requiredText(variant, "svg")
                            require(validSvg(svg)) { "EXPORT_SVG" }
                            write(directory, svgName, svg, written)
                        }
                        step(svgName)
                    } else if (wanted(pngName)) {
                        svgPath = if (variant.has("artifact")) {
                            artifactSource(projectRoot, variant.getAsJsonObject("artifact"))
                        } else {
                            val svg = requiredText(variant, "svg")
                            require(validSvg(svg)) { "EXPORT_SVG" }
                            val temporary = Files.createTempFile(directory, ".quallens-svg-", ".svg")
                            Files.writeString(temporary, svg, Charsets.UTF_8)
                            temporarySvg = true
                            temporary
                        }
                    }
                    if (wanted(htmlName)) {
                        if (variant.has("htmlArtifact"))
                        copyArtifact(projectRoot, variant.getAsJsonObject("htmlArtifact"),
                            directory.resolve(htmlName), written)
                        else write(directory, htmlName, requiredText(variant, "html"), written)
                        step(htmlName)
                    }
                    if (wanted(pngName)) {
                        val png = directory.resolve(pngName)
                        if (svgPath != null && rasterize(svgPath, png, cancelled)) written.add(png)
                        else missing += "无法将 $svgName 栅格化为 PNG；需要 macOS sips、Linux rsvg-convert、ImageMagick 或 Edge/Chrome"
                        step(pngName)
                    }
                    if (temporarySvg && svgPath != null) Files.deleteIfExists(svgPath)
                }
            }
        }
        checkCancelled()
        return ResultBundleExport(directory, written.sortedBy { it.fileName.toString() }, missing)
    }

    fun zip(directory: Path, target: Path): Path {
        require(Files.isDirectory(directory) && !Files.isSymbolicLink(directory)) { "EXPORT_ZIP_SOURCE" }
        val parent = directory.parent.toRealPath()
        val absoluteTarget = target.toAbsolutePath().normalize()
        require(absoluteTarget.parent?.toRealPath() == parent && (!Files.exists(absoluteTarget) ||
            Files.isRegularFile(absoluteTarget) && !Files.isSymbolicLink(absoluteTarget))) {
            "EXPORT_ZIP_PATH"
        }
        val temporary = Files.createTempFile(parent, ".quallens-zip-", ".tmp")
        try {
            ZipOutputStream(Files.newOutputStream(temporary)).use { zip ->
                Files.walk(directory).use { paths -> paths.sorted().forEach { file ->
                    if (!Files.isRegularFile(file)) return@forEach
                    require(!Files.isSymbolicLink(file)) { "EXPORT_ZIP_FILE" }
                    zip.putNextEntry(ZipEntry(directory.relativize(file).toString().replace('\\', '/')).apply { time = 0 })
                    Files.copy(file, zip); zip.closeEntry()
                } }
            }
            try { Files.move(temporary, absoluteTarget, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE) }
            catch (_: java.nio.file.AtomicMoveNotSupportedException) {
                Files.move(temporary, absoluteTarget, StandardCopyOption.REPLACE_EXISTING)
            }
        } finally { Files.deleteIfExists(temporary) }
        return absoluteTarget
    }

    private fun artifactIndex(run: JsonObject): Map<String, JsonObject> {
        val result = linkedMapOf<String, JsonObject>()
        val data = run.getAsJsonObject("data") ?: return result
        data.getAsJsonArray("artifacts")?.forEach { raw ->
            val artifact = raw.asJsonObject
            artifact.get("name")?.asString?.let { name ->
                result[name] = artifact
                if (artifact.get("role")?.asString in setOf("screenshot", "logo")) result["inputs/$name"] = artifact
            }
        }
        data.getAsJsonArray("variants")?.forEach { raw ->
            val variant = raw.asJsonObject
            for (key in listOf("artifact", "htmlArtifact")) variant.get(key)?.takeUnless { it.isJsonNull }?.asJsonObject?.let { artifact ->
                artifact.get("name")?.asString?.let { result[it] = artifact }
            }
        }
        return result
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

    private fun artifactSource(projectRoot: Path, artifact: JsonObject): Path {
        val relative = requiredText(artifact, "path")
        require(!Path.of(relative).isAbsolute && relative.split('/', '\\').none { it == ".." || it.isBlank() }) { "EXPORT_ARTIFACT_PATH" }
        val root = projectRoot.toRealPath()
        val source = root.resolve(relative).normalize()
        require(source.startsWith(root) && !Files.isSymbolicLink(source)) { "EXPORT_ARTIFACT_PATH" }
        val bytes = Files.readAllBytes(source)
        val expectedBytes = artifact.get("bytes")?.asLong ?: -1
        val expectedHash = artifact.get("contentHash")?.asString.orEmpty()
        require(bytes.size <= MAX_FILE_BYTES && bytes.size.toLong() == expectedBytes && Protocol.hash(bytes) == expectedHash) {
            "EXPORT_ARTIFACT_HASH"
        }
        return source
    }

    private fun copyArtifact(projectRoot: Path, artifact: JsonObject, target: Path, written: MutableList<Path>): Path {
        val source = artifactSource(projectRoot, artifact)
        val bytes = Files.readAllBytes(source)
        val name = requiredText(artifact, "name")
        require(safeName.matches(name) && !name.contains("..")) { "EXPORT_FILE_NAME" }
        val temporary = Files.createTempFile(target.parent, ".quallens-export-", ".tmp")
        try {
            Files.write(temporary, bytes)
            try { Files.move(temporary, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE) }
            catch (_: java.nio.file.AtomicMoveNotSupportedException) {
                Files.move(temporary, target, StandardCopyOption.REPLACE_EXISTING)
            }
        } finally { Files.deleteIfExists(temporary) }
        written.add(target)
        return target
    }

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

    private fun rasterize(svg: Path, png: Path, cancelled: () -> Boolean): Boolean {
        val text = runCatching { Files.readString(svg).take(4096) }.getOrDefault("")
        val width = Regex("\\bwidth=\"(\\d+)\"").find(text)?.groupValues?.get(1)?.toIntOrNull()
        val height = Regex("\\bheight=\"(\\d+)\"").find(text)?.groupValues?.get(1)?.toIntOrNull()
        val nativeCommands = mutableListOf<Pair<List<String>, Path?>>().apply {
            when {
            System.getProperty("os.name").startsWith("Mac", ignoreCase = true) ->
                add(listOf("/usr/bin/sips", "-s", "format", "png", svg.toString(), "--out", png.toString()) to null)
            System.getProperty("os.name").startsWith("Linux", ignoreCase = true) ->
                addAll(listOf(listOf("rsvg-convert", "-o", png.toString(), svg.toString()) to null,
                    listOf("magick", svg.toString(), png.toString()) to null))
            else -> add(listOf("magick", svg.toString(), png.toString()) to null)
            }
        }
        val browserCommands = mutableListOf<Pair<List<String>, Path?>>().apply {
            if (width != null && height != null) {
                val roots = listOf(System.getenv("PROGRAMFILES(X86)"), System.getenv("PROGRAMFILES"), System.getenv("LOCALAPPDATA"))
                    .filterNotNull()
                val browsers = when {
                    System.getProperty("os.name").startsWith("Mac", ignoreCase = true) ->
                        listOf("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
                    System.getProperty("os.name").startsWith("Win", ignoreCase = true) -> roots.flatMap { root ->
                        listOf(Path.of(root, "Microsoft", "Edge", "Application", "msedge.exe").toString(),
                            Path.of(root, "Google", "Chrome", "Application", "chrome.exe").toString())
                    } + listOf("msedge.exe", "chrome.exe")
                    else -> listOf("google-chrome", "chromium", "chromium-browser")
                }
                for (browser in browsers) {
                    val profile = Files.createTempDirectory("quallens-raster-")
                    add(listOf(browser, "--headless=new", "--disable-gpu", "--hide-scrollbars",
                        "--run-all-compositor-stages-before-draw", "--force-device-scale-factor=1",
                        "--default-background-color=00000000", "--user-data-dir=$profile",
                        "--window-size=$width,$height", "--screenshot=$png", svg.toUri().toString()) to profile)
                }
            }
        }
        // 浏览器优先保证中文、透明度和 Web 字体一致；原生转换器作为回退。
        val commands = browserCommands + nativeCommands
        Files.deleteIfExists(png)
        for ((command, profile) in commands) {
            val process = try { ProcessBuilder(command).redirectErrorStream(true)
                .redirectOutput(ProcessBuilder.Redirect.DISCARD).start() } catch (_: Exception) {
                profile?.let { runCatching { deleteTree(it) } }
                continue
            }
            var finished = false
            try {
                val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(30)
                while (System.nanoTime() < deadline) {
                    if (cancelled()) { process.destroyForcibly(); Files.deleteIfExists(png); throw InterruptedException("EXPORT_CANCELLED") }
                    if (process.waitFor(100, TimeUnit.MILLISECONDS)) { finished = true; break }
                }
            } catch (_: InterruptedException) { Thread.currentThread().interrupt() }
            if (!finished) process.destroyForcibly()
            if (cancelled()) { Files.deleteIfExists(png); throw InterruptedException("EXPORT_CANCELLED") }
            if (finished && process.exitValue() == 0 && validPng(png, width, height)) {
                profile?.let { runCatching { deleteTree(it) } }
                return true
            }
            Files.deleteIfExists(png)
            profile?.let { runCatching { deleteTree(it) } }
        }
        return false
    }

    private fun deleteTree(path: Path) {
        if (!Files.exists(path)) return
        Files.walk(path).use { paths -> paths.sorted(Comparator.reverseOrder()).forEach { Files.deleteIfExists(it) } }
    }

    private fun validPng(path: Path, width: Int?, height: Int?): Boolean = runCatching {
        Files.isRegularFile(path) && !Files.isSymbolicLink(path) && Files.size(path) in 8..(64L * 1024 * 1024) &&
            Files.newInputStream(path).use { input ->
                val header = ByteArray(24); input.read(header) == 24 &&
                    header.copyOfRange(0, 8).contentEquals(byteArrayOf(-119, 80, 78, 71, 13, 10, 26, 10)) &&
                    (width == null || height == null || java.nio.ByteBuffer.wrap(header, 16, 4).int == width &&
                        java.nio.ByteBuffer.wrap(header, 20, 4).int == height)
            }
    }.getOrDefault(false)
}
