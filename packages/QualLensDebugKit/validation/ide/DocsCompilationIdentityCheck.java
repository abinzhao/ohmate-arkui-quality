import com.google.gson.JsonParser;
import java.nio.file.Files;
import io.quallens.bridge.Protocol;
import io.quallens.service.QualityInputFiles;
import io.quallens.service.DocsCompilation;

/** 无需启动 IDE，通过实际服务使用的请求构造与回执判定验证文档身份。 */
public class DocsCompilationIdentityCheck {
    static void check(boolean value) { if (!value) throw new AssertionError(); }
    public static void main(String[] args) throws Exception {
        var files = QualityInputFiles.INSTANCE;
        check(files.docsProfile("entry/src/main/resources/base/profile/main_pages.json"));
        check(files.docsProfile("entry/src/main/resources/base/profile/custom_routes.json"));
        check(!files.docsProfile("entry/src/main/resources/rawfile/main_pages.json"));
        check(!files.docsProfile("entry/src/main/resources/base/profile/sub/custom.json"));
        check(!files.configuration("entry/src/main/resources/base/profile/main_pages.json"));
        var tmp = Files.createTempDirectory("quallens-doc-input-");
        var path = tmp.resolve("doc.ets"); var link = tmp.resolve("linked.ets");
        try {
            String raw = "row1\r\nrow2\nrow3\r\n";
            Files.writeString(path, raw);
            String editor = raw.replace("\r\n", "\n");
            var saved = files.savedDocsSnapshot(tmp,"doc.ets",Files.size(path),editor);
            check(saved.getFirst().equals(raw) && saved.getSecond().equals(Protocol.INSTANCE.hash(raw)));
            try { files.savedDocsSnapshot(tmp,"doc.ets",Files.size(path),"edited"); throw new AssertionError(); }
            catch (IllegalArgumentException expected) { }
            Files.createSymbolicLink(link,path);
            try { files.savedDocsSnapshot(tmp,"linked.ets",Files.size(path),editor); throw new AssertionError(); }
            catch (IllegalArgumentException expected) { }
            try { files.savedDocsSnapshot(tmp,"doc.ets",1024L*1024+1,editor); throw new AssertionError(); }
            catch (IllegalArgumentException expected) { }
        } finally { Files.deleteIfExists(link); Files.deleteIfExists(path); Files.delete(tmp); }
        var hash = "a".repeat(64); var id = "b".repeat(24);
        var run = JsonParser.parseString("""
            {"taskType":"docs","environment":{"product":"default","parserVersion":"parser"},"data":{"locale":"en",
            "examples":[{"text":"example","status":"unverified"}]}}
            """).getAsJsonObject();
        run.addProperty("inputHash", hash);
        run.getAsJsonObject("environment").addProperty("contextHash", "c".repeat(64));
        var sample = run.getAsJsonObject("data").getAsJsonArray("examples").get(0).getAsJsonObject();
        sample.addProperty("symbolId",id); sample.addProperty("inputHash",hash);
        var guard = DocsCompilation.INSTANCE;
        var payload = guard.request("/project",run,id);
        check(payload.get("inputHash").getAsString().equals(hash) && payload.get("locale").getAsString().equals("en"));
        var receipt = JsonParser.parseString("{\"exitCode\":0,\"examples\":[{}]}").getAsJsonObject();
        var item = receipt.getAsJsonArray("examples").get(0).getAsJsonObject();
        item.addProperty("symbolId",id); item.addProperty("inputHash",hash);
        check(!guard.matches(receipt,hash,id));
        receipt.addProperty("inputHash",hash); check(guard.matches(receipt,hash,id));
        check(!guard.matches(receipt,"d".repeat(64),id));
        check(!guard.matches(receipt,hash,"0".repeat(24)));
        item.addProperty("inputHash","e".repeat(64)); check(!guard.matches(receipt,hash,id));
        sample.addProperty("inputHash","e".repeat(64));
        try { guard.request("/project",run,id); throw new AssertionError(); } catch (IllegalArgumentException expected) { }
        System.out.println("通过：页面表范围、选中报告请求、回执身份及符号拒收");
    }
}
