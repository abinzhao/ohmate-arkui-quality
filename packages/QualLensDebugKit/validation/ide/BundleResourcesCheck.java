import io.quallens.service.BundleExporter;
import io.quallens.service.BundledCore;
import java.nio.file.Files;
import java.util.Arrays;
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
        } finally { Files.deleteIfExists(output); Files.delete(directory); }
        System.out.println("Native embedded resources and exported CLI bundle: passed");
    }
}
