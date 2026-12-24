import io.quallens.service.BundleExporter;
import io.quallens.service.BundledCore;
import java.lang.management.ManagementFactory;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashMap;
import java.util.zip.ZipFile;

/** 从真实宿主classloader读取产品资源，验证原生导出仍包含完整、可核对的CLI发行物。 */
public class BundleResourcesCheck {
    static void check(boolean value, String message) { if (!value) throw new AssertionError(message); }
    public static void main(String[] args) throws Exception {
        var files = BundledCore.INSTANCE.files();
        check(files.containsKey("quallens.mjs") && files.containsKey("launcher.mjs"), "CLI entries embedded");
        check(files.containsKey("NOTICE") && files.containsKey("knowledge.json.gz"), "attribution and offline knowledge embedded");
        var identity = BundledCore.INSTANCE.identity();
        check(identity.get("manifestHash").getAsString().equals(io.quallens.bridge.Protocol.INSTANCE.hash(files.get("manifest.json"))), "about uses embedded manifest identity");
        check(identity.getAsJsonObject("resources").get("knowledge.json.gz").getAsString().equals(io.quallens.bridge.Protocol.INSTANCE.hash(files.get("knowledge.json.gz"))), "about uses actual knowledge hash");
        var corrupt = new HashMap<>(files);
        var bytes = files.get("quallens.mjs").clone(); bytes[0] ^= 1; corrupt.put("quallens.mjs", bytes);
        try { BundleExporter.INSTANCE.validateFiles(corrupt); throw new AssertionError("modified CLI accepted"); }
        catch (IllegalArgumentException expected) { check(expected.getMessage().contains("PACKAGE_HASH"), "hash failure"); }
        corrupt = new HashMap<>(files); corrupt.remove("launcher.mjs");
        try { BundleExporter.INSTANCE.validateFiles(corrupt); throw new AssertionError("missing launcher accepted"); }
        catch (IllegalArgumentException expected) { check(expected.getMessage().contains("PACKAGE_FILES"), "missing resource failure"); }
        var directory = Files.createTempDirectory("quallens-bundle-native-");
        var output = directory.resolve("integration.zip");
        try {
            verifyRuntimeCache(directory.resolve("cache"), files);
            BundleExporter.INSTANCE.export(output);
            try (var zip = new ZipFile(output.toFile())) {
                check(zip.size() == files.size(), "ZIP entry count");
                for (var item : files.entrySet()) {
                    var entry = zip.getEntry(item.getKey());
                    check(entry != null && !entry.isDirectory(), "resource entry");
                    try (var input = zip.getInputStream(entry)) {
                        check(Arrays.equals(input.readAllBytes(), item.getValue()), "ZIP bytes match embedded manifest: " + item.getKey());
                    }
                }
            }
        } finally {
            try (var paths = Files.walk(directory)) {
                for (var item : paths.sorted(Comparator.reverseOrder()).toList()) Files.deleteIfExists(item);
            }
        }
        System.out.println("Native embedded resources and exported CLI bundle: passed");
    }

    private static void verifyRuntimeCache(Path cache, java.util.Map<String, byte[]> embedded) throws Exception {
        var root = BundledCore.INSTANCE.directory(cache);
        for (var item : embedded.entrySet()) {
            check(Arrays.equals(Files.readAllBytes(root.resolve(item.getKey())), item.getValue()),
                "首次释放保留真实资源：" + item.getKey());
        }
        for (int i = 0; i < 3; i++) check(root.equals(BundledCore.INSTANCE.directory(cache)), "热启动使用同一缓存身份");

        var bean = (com.sun.management.ThreadMXBean) ManagementFactory.getThreadMXBean();
        if (bean.isThreadAllocatedMemorySupported()) {
            bean.setThreadAllocatedMemoryEnabled(true);
            long totalBytes = embedded.values().stream().mapToLong(value -> value.length).sum();
            long[] coldAllocated = new long[5];
            for (int i = 0; i < coldAllocated.length; i++) {
                long before = bean.getCurrentThreadAllocatedBytes();
                BundledCore.INSTANCE.directory(cache.resolveSibling("cold-" + i));
                coldAllocated[i] = bean.getCurrentThreadAllocatedBytes() - before;
            }
            Arrays.sort(coldAllocated);
            System.out.printf("冷缓存 5 次：P50 分配 %d 字节，资源 %d 字节%n", coldAllocated[2], totalBytes);
            check(coldAllocated[2] < totalBytes / 2, "冷释放不应在堆中复制随附资源：" + coldAllocated[2]);

            long[] allocated = new long[10], elapsed = new long[10];
            for (int i = 0; i < allocated.length; i++) {
                long bytesBefore = bean.getCurrentThreadAllocatedBytes(), started = System.nanoTime();
                BundledCore.INSTANCE.directory(cache);
                elapsed[i] = System.nanoTime() - started;
                allocated[i] = bean.getCurrentThreadAllocatedBytes() - bytesBefore;
            }
            Arrays.sort(allocated);
            Arrays.sort(elapsed);
            long median = allocated[4];
            System.out.printf("热缓存 10 次：P50 分配 %d 字节，P50 %.2f ms，资源 %d 字节%n",
                median, elapsed[4] / 1_000_000.0, totalBytes);
            check(median < totalBytes, "热缓存不应在堆中分配一整份资源：" + median);
        }

        var target = root.resolve("bridge.mjs");
        FileTime originalTime = Files.getLastModifiedTime(target);
        byte[] replacement = embedded.get("bridge.mjs").clone();
        replacement[0] ^= 1;
        Files.write(target, replacement);
        Files.setLastModifiedTime(target, originalTime);
        BundledCore.INSTANCE.directory(cache);
        check(Arrays.equals(Files.readAllBytes(target), embedded.get("bridge.mjs")), "及时修复大小与时间均不变的损坏");
        Files.delete(root.resolve("knowledge.json.gz"));
        BundledCore.INSTANCE.directory(cache);
        check(Arrays.equals(Files.readAllBytes(root.resolve("knowledge.json.gz")), embedded.get("knowledge.json.gz")),
            "修复缺失的缓存资源");
        Files.delete(target);
        var external = Files.writeString(cache.resolve("outside.txt"), "保留");
        Files.createSymbolicLink(target, external);
        try {
            BundledCore.INSTANCE.directory(cache);
            throw new AssertionError("缓存链接未被拒绝");
        } catch (IllegalArgumentException expected) {
            check(expected.getMessage().contains("PACKAGE_PATH"), "拒绝缓存符号链接");
            check(Files.isSymbolicLink(target) && Files.readString(external).equals("保留"), "未改动链接与外部原件");
        }
    }
}
