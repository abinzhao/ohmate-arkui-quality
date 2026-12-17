import com.google.gson.JsonObject;
import com.intellij.openapi.application.PathManager;
import com.intellij.openapi.project.ProjectManager;
import com.intellij.openapi.wm.ToolWindowManager;
import com.sun.tools.attach.VirtualMachine;
import javax.swing.*;
import java.awt.*;
import java.lang.instrument.Instrumentation;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.BooleanSupplier;

/** Real displayed host, isolated user home, exact project and offline archives. Never attaches to a personal IDE. */
public class HostEnvironmentCheck {
    private static Container root;
    private static Object controller, service;
    private static <T> T ui(Callable<T> action) throws Exception {
        var task = new FutureTask<>(action); EventQueue.invokeLater(task); return task.get(20, TimeUnit.SECONDS);
    }
    private static void check(boolean value, String reason) { if (!value) throw new AssertionError(reason); }
    private static Object call(Object target, String name, Object... args) {
        try {
            var method = Arrays.stream(target.getClass().getMethods())
                .filter(m -> m.getName().equals(name) && m.getParameterCount() == args.length).findFirst().orElseThrow();
            return method.invoke(target, args);
        } catch (Exception failure) { throw new RuntimeException(failure); }
    }
    private static Component named(Container parent, String name) {
        for (var child : parent.getComponents()) {
            if (name.equals(child.getName())) return child;
            if (child instanceof Container nested) { var found = named(nested, name); if (found != null) return found; }
        }
        return null;
    }
    private static void await(String reason, BooleanSupplier test) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(100);
        while (!ui(test::getAsBoolean)) { check(System.nanoTime() < deadline, "timeout: " + reason); Thread.sleep(100); }
    }
    private static void click(String name) throws Exception {
        ui(() -> {
            var button = (AbstractButton) named(root, name);
            check(button != null && button.isShowing() && button.isEnabled(), "missing displayed button " + name);
            button.doClick(); return null;
        });
    }
    private static java.util.List<?> tasks() {
        try {
            var controller = root.getClass().getDeclaredField("controller"); controller.setAccessible(true);
            var owner = controller.get(root);
            var service = owner.getClass().getDeclaredField("service"); service.setAccessible(true);
            return (java.util.List<?>) call(service.get(owner), "getTasks");
        } catch (ReflectiveOperationException failure) { throw new AssertionError(failure); }
    }
    private static Object newest() { return tasks().getLast(); }
    private static String status(Object task) { return (String) call(task, "getStatus"); }
    private static Component dialogNamed(String name) {
        for (var window : Window.getWindows()) {
            if (!window.isShowing()) continue;
            var found = named(window, name);
            if (found != null) return found;
        }
        return null;
    }
    private static void clickDialog(String name) throws Exception {
        ui(() -> {
            var button = (AbstractButton) dialogNamed(name);
            check(button != null && button.isShowing() && button.isEnabled(), "missing displayed dialog button " + name);
            button.doClick(); return null;
        });
    }
    private static void diagnostics() throws Exception {
        EventQueue.invokeLater(() -> {
            try { call(controller, "openDiagnostics"); }
            catch (Exception failure) { throw new RuntimeException(failure); }
        });
        await("diagnostics dialog", () -> dialogNamed("quallens.settings-environment-install") != null);
    }
    private static void closeDiagnostics() throws Exception {
        clickDialog("quallens.diagnostics-close");
        await("diagnostics dialog closed", () -> dialogNamed("quallens.settings-environment-install") == null);
    }
    private static void verify(String[] args) throws Exception {
        Path config = Path.of(args[1]).toRealPath(), home = Path.of(args[3]).toRealPath();
        check(config.equals(Path.of(PathManager.getConfigPath()).toRealPath()), "wrong host config");
        check(home.equals(Path.of(System.getProperty("user.home")).toRealPath()), "wrong host user home");
        check(home.getParent().equals(config.getParent()) && home.toString().contains("quallens-toolchain-"), "isolated host required");
        check(!Files.exists(home.resolve(".quallens/toolchains")), "fresh home required");
        await("project open", () -> Arrays.stream(ProjectManager.getInstance().getOpenProjects()).anyMatch(p -> args[2].equals(p.getBasePath())));
        var project = ui(() -> Arrays.stream(ProjectManager.getInstance().getOpenProjects())
            .filter(p -> args[2].equals(p.getBasePath())).findFirst().orElseThrow());
        var window = ui(() -> ToolWindowManager.getInstance(project).getToolWindow("QualLens"));
        ui(() -> { window.show(null); return null; });
        await("workbench", () -> window.getContentManager().getContentCount() > 0);
        root = ui(() -> window.getContentManager().getContent(0).getComponent());
        var field = root.getClass().getDeclaredField("controller"); field.setAccessible(true); controller = field.get(root);
        field = controller.getClass().getDeclaredField("service"); field.setAccessible(true); service = field.get(controller);
        diagnostics();
        clickDialog("quallens.settings-environment-install");
        await("installation approval", () -> named(root, "quallens.approval-deny") instanceof AbstractButton b && b.isShowing() && b.isEnabled());
        var rejected = ui(HostEnvironmentCheck::newest);
        click("quallens.approval-deny");
        await("rejection", () -> !Set.of("queued", "running").contains(status(rejected)));
        check(!Files.exists(home.resolve(".quallens/toolchains")), "rejection installed dependencies");
        closeDiagnostics();
        var prepared = ui(() -> (CompletableFuture<?>) call(service, "prepareEnvironment", Path.of(args[4])));
        check(Boolean.FALSE.equals(prepared.get(90, TimeUnit.SECONDS)), "unexpected local CLI readiness");
        var payload = new JsonObject(); payload.addProperty("operation", "toolchain.execute");
        payload.addProperty("toolId", "toolchain.install");
        var options = new JsonObject(); options.addProperty("offlineDirectory", args[4]); payload.add("arguments", options);
        var installed = ui(() -> {
            var task = call(service, "runRuntime", "离线环境验收", payload); call(controller, "selectTask", task); return task;
        });
        await("offline approval", () -> named(root, "quallens.approval-allow") instanceof AbstractButton b && b.isShowing() && b.isEnabled());
        click("quallens.approval-allow");
        await("offline install", () -> !Set.of("queued", "running").contains(status(installed)));
        check(status(installed).equals("completed"), "installation failed: " + call(installed, "getMessage"));
        Path active;
        try (var paths = Files.walk(home.resolve(".quallens/toolchains"), 2)) {
            active = paths.filter(p -> p.getFileName().toString().equals("active.json")).findFirst().orElseThrow();
        }
        String release = com.google.gson.JsonParser.parseString(Files.readString(active)).getAsJsonObject().get("release").getAsString();
        // Host text intentionally redacts home paths; bind the visible suffix to the real activation receipt.
        await("managed tools refresh", () -> {
            String tools = call(service, "getTools").toString();
            Object status = call(service, "getEnvironmentStatus");
            String version = status instanceof com.google.gson.JsonObject value && value.has("cli")
                ? value.getAsJsonObject("cli").get("version").getAsString() : "";
            return tools.contains("/" + release + "/node/bin/node") && tools.contains("node v22.22.0") &&
                !version.isBlank() && tools.contains("cli " + version);
        });
        diagnostics();
        int count = ui(() -> tasks().size());
        clickDialog("quallens.settings-environment-install");
        var reused = ui(() -> {
            var f = service.getClass().getDeclaredField("environmentResult"); f.setAccessible(true);
            return (CompletableFuture<?>) f.get(service);
        });
        check(Boolean.TRUE.equals(reused.get(90, TimeUnit.SECONDS)), "installed environment not reused");
        check(count == ui(() -> tasks().size()), "reuse started another installation");
        var image = ui(() -> {
            var result = new java.awt.image.BufferedImage(root.getWidth(), root.getHeight(), java.awt.image.BufferedImage.TYPE_INT_ARGB);
            var graphics = result.createGraphics(); root.paintAll(graphics); graphics.dispose(); return result;
        });
        javax.imageio.ImageIO.write(image, "png", Path.of(args[0], "environment.png").toFile());
    }
    public static void agentmain(String argument, Instrumentation instrumentation) {
        new Thread(() -> {
            var args = new String(Base64.getDecoder().decode(argument), java.nio.charset.StandardCharsets.UTF_8).split("\n");
            try {
                verify(args);
                Files.writeString(Path.of(args[0], "result.txt"), "PASS\nmissing-dependencies-button\nreject-without-install\noffline-approved-install\nmanaged-refresh\nready-reuse\n");
            } catch (Throwable failure) {
                try { Files.writeString(Path.of(args[0], "result.txt"), "FAIL\n" + failure); } catch (Exception ignored) { }
                failure.printStackTrace();
            }
        }, "quallens-host-environment").start();
    }
    public static void main(String[] args) throws Exception {
        check(args.length == 6, "PID OUTPUT CONFIG PROJECT ISOLATED_HOME ARCHIVES");
        Path output = Path.of(args[1]); Files.createDirectories(output);
        check(!Files.exists(output.resolve("result.txt")), "fresh output required");
        var vm = VirtualMachine.attach(args[0]);
        try {
            vm.loadAgent(Path.of(HostEnvironmentCheck.class.getProtectionDomain().getCodeSource().getLocation().toURI()).toString(),
                Base64.getEncoder().encodeToString(String.join("\n", Arrays.copyOfRange(args, 1, args.length)).getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        } finally { vm.detach(); }
        long deadline = System.nanoTime() + TimeUnit.MINUTES.toNanos(5);
        while (!Files.exists(output.resolve("result.txt"))) {
            check(System.nanoTime() < deadline, "host deadline"); Thread.sleep(200);
        }
        String result = Files.readString(output.resolve("result.txt")); System.out.println(result);
        check(result.startsWith("PASS\n"), "host environment verification failed");
    }
}
