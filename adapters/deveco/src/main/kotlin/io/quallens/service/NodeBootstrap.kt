package io.quallens.service

import com.google.gson.JsonParser
import com.google.gson.JsonObject
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.nio.channels.FileChannel
import java.net.URI
import java.security.MessageDigest
import java.util.zip.GZIPInputStream

/** Only prepares the runtime needed to start Bridge; dependency installation stays in the shared Node service. */
object NodeBootstrap {
    private val manifest by lazy {
        JsonParser.parseString(requireNotNull(javaClass.getResourceAsStream("/toolchains/node-release.json"))
            .bufferedReader().use { it.readText() }).asJsonObject
    }
    fun platform(): String {
        val os = System.getProperty("os.name").lowercase()
        val arch = System.getProperty("os.arch").lowercase()
        val key = (if (os.contains("mac")) "darwin" else if (os.contains("linux")) "linux" else "unsupported") +
            "-" + (if (arch in setOf("aarch64", "arm64")) "arm64" else if (arch in setOf("x86_64", "amd64")) "x64" else "unsupported")
        require(manifest.getAsJsonObject("platforms").has(key)) { "尚未支持此系统的受管安装" }
        return key
    }
    private fun folder(home: Path, create: Boolean): Path {
        var current = home.toRealPath()
        for (part in listOf(".quallens", "toolchains", platform())) {
            current = current.resolve(part)
            if (create && !Files.exists(current, NOFOLLOW_LINKS)) Files.createDirectory(current)
            require(Files.isDirectory(current, NOFOLLOW_LINKS) && current.toRealPath() == current) { "受管目录不可用或含符号链接" }
        }
        return current
    }
    private fun hash(file: Path): String {
        require(Files.isRegularFile(file, NOFOLLOW_LINKS)) { "受管文件不可用" }
        val digest = MessageDigest.getInstance("SHA-256")
        Files.newInputStream(file).use { input ->
            val chunk = ByteArray(65536)
            while (true) { val n = input.read(chunk); if (n < 0) break; digest.update(chunk, 0, n) }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }
    private fun json(file: Path, limit: Long = 8 * 1024 * 1024): JsonObject {
        require(Files.isRegularFile(file, NOFOLLOW_LINKS) && Files.size(file) <= limit) { "受管元数据不可用" }
        return JsonParser.parseString(Files.readString(file)).asJsonObject
    }
    fun managed(home: Path = Path.of(System.getProperty("user.home"))): Path? {
        val target = home.resolve(".quallens/toolchains").resolve(platform())
        if (!Files.exists(target, NOFOLLOW_LINKS)) return null
        val root = folder(home, false)
        val active = root.resolve("active.json")
        if (Files.exists(active, NOFOLLOW_LINKS)) {
            val pointer = json(active, 8192)
            val release = pointer.get("release").asString
            require(Regex("[a-f0-9-]{36}").matches(release)) { "受管版本身份无效" }
            val version = root.resolve(release)
            require(Files.isDirectory(version, NOFOLLOW_LINKS)) { "受管版本不存在" }
            val receipt = version.resolve("receipt.json")
            require(hash(receipt) == pointer.get("receipt").asString) { "受管版本收据已变化" }
            val executable = version.resolve("node/bin/node")
            require(listOf(version.resolve("node"), executable.parent).all { Files.isDirectory(it, NOFOLLOW_LINKS) }) { "受管Node目录无效" }
            require(hash(executable) == json(receipt).getAsJsonObject("files").get("node/bin/node").asString) { "受管Node已损坏" }
            return executable
        }
        val version = root.resolve("bootstrap-${manifest.get("version").asString}")
        if (!Files.exists(version, NOFOLLOW_LINKS)) return null
        require(Files.isDirectory(version, NOFOLLOW_LINKS) && Files.isDirectory(version.resolve("bin"), NOFOLLOW_LINKS)) { "Node引导目录无效" }
        val receipt = json(version.resolve("receipt.json"))
        require(receipt.get("archive").asString == manifest.getAsJsonObject("platforms").get(platform()).asString &&
            receipt.get("nodeHash").asString == hash(version.resolve("bin/node"))) { "Node引导内容已损坏" }
        return version.resolve("bin/node")
    }
    fun install(home: Path = Path.of(System.getProperty("user.home")), offline: Path? = null,
                progress: (String) -> Unit = {}): Path {
        fun cancelled() { if (Thread.currentThread().isInterrupted) throw InterruptedException("Node配置已取消") }
        cancelled()
        managed(home)?.let { return it }
        val root = folder(home, true)
        require(!Files.isSymbolicLink(root.resolve("bootstrap.lock"))) { "引导锁路径无效" }
        FileChannel.open(root.resolve("bootstrap.lock"), StandardOpenOption.CREATE, StandardOpenOption.WRITE).use { channel ->
            (channel.tryLock() ?: error("另一窗口正在配置Node")).use {
                managed(home)?.let { return it }
                require(Files.getFileStore(root).usableSpace >= 512L * 1024 * 1024) { "Node引导至少需要512MiB空间" }
                val stage = Files.createTempDirectory(root, ".bootstrap-")
                try {
                    val version = manifest.get("version").asString
                    val name = "node-v$version-${platform()}.tar.gz"
                    val archive = stage.resolve(name)
                    progress("准备Node $version · ${if (offline == null) "nodejs.org" else "离线包"}")
                    val source = if (offline != null) {
                        val file = offline.toRealPath().resolve(name)
                        require(Files.isRegularFile(file, NOFOLLOW_LINKS)) { "离线包缺少$name" }
                        Files.newInputStream(file)
                    } else {
                        val connection = URI("https://nodejs.org/dist/v$version/$name").toURL().openConnection() as java.net.HttpURLConnection
                        connection.instanceFollowRedirects = false
                        connection.connectTimeout = 15000; connection.readTimeout = 15000
                        require(connection.responseCode == 200) { "Node下载失败：HTTP ${connection.responseCode}" }
                        connection.inputStream
                    }
                    source.use { input -> Files.newOutputStream(archive, StandardOpenOption.CREATE_NEW).use { output ->
                        val bytes = ByteArray(65536); var total = 0L
                        while (true) {
                            cancelled(); val n = input.read(bytes); if (n < 0) break
                            total += n; require(total <= 128L * 1024 * 1024) { "Node下载超过上限" }; output.write(bytes, 0, n)
                        }
                    } }
                    require(hash(archive) == manifest.getAsJsonObject("platforms").get(platform()).asString) { "Node下载哈希不符" }
                    extract(archive, stage, name.removeSuffix(".tar.gz"), ::cancelled)
                    Files.delete(archive)
                    val executable = stage.resolve("bin/node")
                    require(executable.toFile().setExecutable(true, true)) { "Node执行权限设置失败" }
                    val receipt = JsonObject().apply {
                        addProperty("archive", manifest.getAsJsonObject("platforms").get(platform()).asString)
                        addProperty("nodeHash", hash(executable))
                    }
                    Files.writeString(stage.resolve("receipt.json"), receipt.toString(), StandardOpenOption.CREATE_NEW)
                    cancelled()
                    val target = root.resolve("bootstrap-$version")
                    Files.move(stage, target, StandardCopyOption.ATOMIC_MOVE)
                    return target.resolve("bin/node")
                } finally {
                    if (Files.exists(stage, NOFOLLOW_LINKS)) Files.walk(stage).use { paths ->
                        paths.sorted(Comparator.reverseOrder()).forEach { Files.delete(it) }
                    }
                }
            }
        }
    }
    private fun extract(archive: Path, target: Path, prefix: String, cancelled: () -> Unit) {
        GZIPInputStream(Files.newInputStream(archive)).use { input ->
            var total = 0L; val found = mutableSetOf<String>()
            while (true) {
                cancelled()
                val h = input.readNBytes(512); require(h.size == 512) { "Node归档不完整" }
                if (h.all { it == 0.toByte() }) break
                fun text(offset: Int, count: Int) = String(h, offset, count, Charsets.UTF_8).substringBefore('\u0000')
                val checksum = text(148, 8).trim().toInt(8)
                require(checksum == h.indices.sumOf { if (it in 148..155) 32 else h[it].toInt() and 255 }) { "Node归档校验失败" }
                val size = text(124, 12).trim().toLong(8)
                require(size in 0..(256L * 1024 * 1024)) { "Node归档超过上限" }
                total += 512 + (size + 511) / 512 * 512
                require(total <= 512L * 1024 * 1024) { "Node归档超过上限" }
                val name = text(0, 100)
                val selected = name.removePrefix("$prefix/")
                val write = name == "$prefix/bin/node" || name == "$prefix/LICENSE"
                val output = if (write) {
                    require(text(156, 1) in listOf("", "0") && found.add(selected)) { "Node归档类型无效" }
                    Files.createDirectories(target.resolve(selected).parent)
                    Files.newOutputStream(target.resolve(selected), StandardOpenOption.CREATE_NEW)
                } else null
                try {
                    var remaining = size
                    while (remaining > 0) {
                        cancelled(); val bytes = input.readNBytes(minOf(65536L, remaining).toInt())
                        require(bytes.isNotEmpty()) { "Node归档不完整" }
                        output?.write(bytes); remaining -= bytes.size
                    }
                } finally { output?.close() }
                require(input.readNBytes(((512 - size % 512) % 512).toInt()).size == ((512 - size % 512) % 512).toInt()) { "Node归档不完整" }
            }
            require(found == setOf("bin/node", "LICENSE")) { "Node归档缺少运行时或许可" }
        }
    }
}
