import io.quallens.service.NodeBootstrap;
import java.nio.file.*;
import java.util.Comparator;
import java.util.concurrent.TimeUnit;

/** Real official offline archive; no PATH Node, npm, Bridge, Studio or personal home is used by bootstrap. */
public class NodeBootstrapCheck {
    public static void main(String[] args) throws Exception {
        var home = Files.createTempDirectory("quallens-native-bootstrap-");
        try {
            if (NodeBootstrap.INSTANCE.managed(home) != null) throw new AssertionError("unexpected runtime");
            var node = NodeBootstrap.INSTANCE.install(home, Path.of(System.getenv("QUALLENS_TEST_ARCHIVES")),
                text -> { System.out.println(text); return kotlin.Unit.INSTANCE; });
            if (!node.equals(NodeBootstrap.INSTANCE.managed(home))) throw new AssertionError("different managed identity");
            var builder = new ProcessBuilder(node.toString(), "--version");
            builder.environment().clear(); builder.environment().put("PATH", "/usr/bin:/bin");
            var process = builder.start();
            if (!process.waitFor(5, TimeUnit.SECONDS) || process.exitValue() != 0 ||
                !new String(process.getInputStream().readAllBytes()).trim().equals("v22.22.0")) throw new AssertionError("runtime unusable");
            if (!NodeBootstrap.INSTANCE.install(home, home, text -> kotlin.Unit.INSTANCE).equals(node))
                throw new AssertionError("ready runtime not reused");
            Files.writeString(node, "broken", StandardOpenOption.APPEND);
            try { NodeBootstrap.INSTANCE.managed(home); throw new AssertionError("tampered runtime accepted"); }
            catch (IllegalArgumentException expected) { }
            System.out.println("Node bootstrap: offline install, native execution, reuse and tamper rejection passed");
        } finally {
            Files.walk(home).sorted(Comparator.reverseOrder()).forEach(file -> {
                try { Files.delete(file); } catch (Exception failure) { throw new RuntimeException(failure); }
            });
        }
    }
}
