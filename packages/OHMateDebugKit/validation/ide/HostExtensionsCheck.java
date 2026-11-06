import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.intellij.openapi.application.PathManager;
import com.intellij.openapi.project.ProjectManager;
import com.intellij.openapi.wm.ToolWindowManager;
import com.sun.tools.attach.VirtualMachine;
import javax.swing.*;
import java.awt.*;
import java.lang.instrument.Instrumentation;
import java.nio.file.*;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.BooleanSupplier;

/** Exercises real extension transactions through the displayed host; test bundles contain no executable code. */
public class HostExtensionsCheck {
    private static Container root;
    private static com.intellij.openapi.wm.ToolWindow toolWindow;
    private static <T> T ui(Callable<T> action) throws Exception {
        var task = new FutureTask<>(action); EventQueue.invokeLater(task); return task.get(15, TimeUnit.SECONDS);
    }
    private static void check(boolean value, String reason) { if (!value) throw new AssertionError(reason); }
    private static Component named(Container parent, String name) {
        for (var child : parent.getComponents()) {
            if (name.equals(child.getName())) return child;
            if (child instanceof Container nested) { var found = named(nested, name); if (found != null) return found; }
        }
        return null;
    }
    private static Component control(String name) {
        var found = named(root, name);
        if (found != null && found.isShowing()) return found;
        for (var window : Window.getWindows()) if (window.isShowing()) {
            found = named(window, name); if (found != null && found.isShowing()) return found;
        }
        return null;
    }
    private static <T> T component(Container parent, Class<T> type) {
        for (var child : parent.getComponents()) if (child.isShowing()) {
            if (type.isInstance(child)) return type.cast(child);
            if (child instanceof Container nested) { var found = component(nested, type); if (found != null) return found; }
        }
        return null;
    }
    private static <T> T dialog(Class<T> type) {
        for (var window : Window.getWindows()) if (window.isShowing() && window instanceof Dialog) {
            var found = component(window, type); if (found != null) return found;
        }
        return null;
    }
    private static void await(String reason, BooleanSupplier test) throws Exception {
        long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(60);
        while (!ui(test::getAsBoolean)) { check(System.nanoTime() < end, "timeout: " + reason); Thread.sleep(100); }
    }
    private static void click(String name) throws Exception {
        ui(() -> {
            if (name.equals("ohmate.open-settings") || name.equals("ohmate.new-task")) {
                // 设置与新会话位于宿主工具窗标题栏，按 WorkbenchTitleAction.actionId 定位 ActionButton。
                var title = titleButton(((com.intellij.openapi.wm.ex.ToolWindowEx) toolWindow).getDecorator(), name);
                check(title != null && title.isEnabled(), "title action unavailable: " + name);
                EventQueue.invokeLater(title::click); return null;
            }
            var button = (AbstractButton) control(name); check(button != null && button.isEnabled(), "button unavailable: " + name);
            EventQueue.invokeLater(button::doClick); return null;
        });
    }
    private static com.intellij.openapi.actionSystem.impl.ActionButton titleButton(Container parent, String id) {
        for (var child : parent.getComponents()) {
            if (child instanceof com.intellij.openapi.actionSystem.impl.ActionButton button && button.isShowing()) {
                var action = button.getAction();
                try {
                    if (action.getClass().getName().equals("io.ohmate.ui.WorkbenchTitleAction") &&
                        id.equals(action.getClass().getMethod("getActionId").invoke(action))) return button;
                } catch (ReflectiveOperationException failure) { throw new AssertionError("title action identity", failure); }
            }
            if (child instanceof Container nested) { var found = titleButton(nested, id); if (found != null) return found; }
        }
        return null;
    }
    private static Object newest() { return ((JList<?>) named(root, "ohmate.history")).getModel().getElementAt(0); }
    private static String status(Object task) {
        try { return task.getClass().getMethod("getStatus").invoke(task).toString(); }
        catch (Exception failure) { throw new RuntimeException(failure); }
    }
    private static void approveChange(Object before) throws Exception {
        await("review diff", () -> dialog(JOptionPane.class) != null);
        ui(() -> { dialog(JOptionPane.class).setValue(JOptionPane.OK_OPTION); return null; });
        await("new extension task", () -> newest() != before);
        var task = ui(HostExtensionsCheck::newest);
        await("scoped approval", () -> control("ohmate.approval-allow") != null && control("ohmate.approval-allow").isEnabled());
        click("ohmate.approval-allow");
        await("extension transaction", () -> !Set.of("queued", "running").contains(status(task)));
        check(status(task).equals("completed"), "extension transaction failed: " + task);
    }
    private static void openExtensions() throws Exception {
        click("ohmate.open-settings");
        if (control("ohmate.settings-full") != null) click("ohmate.settings-full");
        await("settings", () -> control("ohmate.settings-tabs") != null);
        ui(() -> { ((JTabbedPane) control("ohmate.settings-tabs")).setSelectedIndex(5); return null; });
        click("ohmate.mcp-manage");
        await("catalog ready", () -> control("ohmate.extension-install") != null && control("ohmate.extension-install").isEnabled());
    }
    private static JsonObject select(String id) throws Exception {
        return ui(() -> {
            var list = (JList<?>) control("ohmate.extension-entries");
            for (int i = 0; i < list.getModel().getSize(); i++) {
                var value = (JsonObject) list.getModel().getElementAt(i);
                if (value.get("id").getAsString().equals(id)) { list.setSelectedIndex(i); return value; }
            }
            return null;
        });
    }
    private static void action(String control) throws Exception {
        Object before = ui(HostExtensionsCheck::newest); click(control); approveChange(before); openExtensions();
    }
    private static void install(Path output, String id, String version) throws Exception {
        String body = "# Host validation " + version + "\nRead registered evidence.";
        var skill = new JsonObject();
        for (var entry : Map.of("id", "host-proof", "version", version, "name", "host-proof", "description", "Host validation",
            "source", "local:validation", "entry", "host-proof/SKILL.md").entrySet()) skill.addProperty(entry.getKey(), entry.getValue());
        skill.addProperty("contentHash", HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(body.getBytes(java.nio.charset.StandardCharsets.UTF_8))));
        skill.add("references", new JsonArray()); var required = new JsonArray(); required.add("quality.scan"); skill.add("requiredTools", required);
        var compatibility = new JsonObject(); compatibility.addProperty("runtime", "0.1.0"); skill.add("compatibility", compatibility);
        var manifest = new JsonObject(); manifest.addProperty("schemaVersion", 1);
        for (var entry : Map.of("id", id, "version", version, "name", "Host validation", "source", "local:validation", "license", "MIT").entrySet())
            manifest.addProperty(entry.getKey(), entry.getValue());
        manifest.add("tools", new JsonArray()); manifest.add("mcpServers", new JsonArray());
        var skills = new JsonArray(); skills.add(skill); manifest.add("skills", skills);
        var files = new JsonObject(); files.addProperty("host-proof/SKILL.md", body);
        var bundle = new JsonObject(); bundle.addProperty("schemaVersion", 1); bundle.add("manifest", manifest); bundle.add("files", files);
        var file = output.resolve(version + ".json"); Files.writeString(file, bundle.toString());
        Object before = ui(HostExtensionsCheck::newest);
        click("ohmate.extension-install"); await("file chooser", () -> dialog(JFileChooser.class) != null);
        ui(() -> { var chooser = dialog(JFileChooser.class); chooser.setSelectedFile(file.toFile()); chooser.approveSelection(); return null; });
        approveChange(before); openExtensions();
        check(select(id).get("version").getAsString().equals(version), "installed version mismatch");
    }
    private static void verify(Path output, String projectPath) throws Exception {
        var project = ui(() -> Arrays.stream(ProjectManager.getInstance().getOpenProjects()).filter(p -> projectPath.equals(p.getBasePath())).findFirst().orElseThrow());
        toolWindow = ui(() -> ToolWindowManager.getInstance(project).getToolWindow("OHMate"));
        root = ui(() -> toolWindow.getContentManager().getContent(0).getComponent());
        click("ohmate.open-settings");
        if (control("ohmate.settings-full") != null) click("ohmate.settings-full");
        await("model settings", () -> control("ohmate.settings-tabs") != null);
        ui(() -> { ((JTabbedPane) control("ohmate.settings-tabs")).setSelectedIndex(0); return null; });
        int models = ui(() -> ((JComboBox<?>) named(root, "ohmate.model-choice")).getItemCount());
        click("ohmate.settings-model-add"); await("model editor", () -> control("ohmate.settings-dialog-cancel") != null);
        click("ohmate.settings-dialog-cancel"); await("model editor closed", () -> control("ohmate.settings-dialog-cancel") == null);
        check(models == ui(() -> ((JComboBox<?>) named(root, "ohmate.model-choice")).getItemCount()), "cancel created a model");
        openExtensions();
        String id = "host-check-" + UUID.randomUUID();
        Files.writeString(output.resolve("owned-extension.txt"), id);
        try {
            install(output, id, "0.1.0");
            check(!select(id).get("enabled").getAsBoolean(), "installation must not enable source");
            action("ohmate.extension-toggle");
            check(select(id).get("enabled").getAsBoolean(), "enable did not persist");
            action("ohmate.extension-toggle");
            check(!select(id).get("enabled").getAsBoolean(), "disable did not persist");
            install(output, id, "0.2.0");
            ui(() -> {
                var versions = (JComboBox<?>) control("ohmate.extension-version");
                for (int i = 0; i < versions.getItemCount(); i++) if (versions.getItemAt(i).toString().startsWith("0.1.0")) {
                    versions.setSelectedIndex(i); return null;
                }
                throw new AssertionError("previous version missing");
            });
            action("ohmate.extension-restore");
            check(select(id).get("version").getAsString().equals("0.1.0"), "version not restored");
        } finally {
            openExtensions();
            var installed = select(id);
            if (installed != null) {
                if (installed.get("enabled").getAsBoolean()) { action("ohmate.extension-toggle"); select(id); }
                action("ohmate.extension-remove");
            }
        }
        check(select(id) == null, "test extension remains installed");
        click("ohmate.new-task");
    }
    public static void agentmain(String argument, Instrumentation instrumentation) {
        new Thread(() -> {
            Path output = null;
            try {
                var args = new String(Base64.getDecoder().decode(argument), java.nio.charset.StandardCharsets.UTF_8).split("\n");
                output = Path.of(args[0]);
                check(Path.of(PathManager.getConfigPath()).toRealPath().equals(Path.of(args[1]).toRealPath()), "isolated host required");
                check(!Path.of(PathManager.getConfigPath()).startsWith(Path.of(System.getProperty("user.home"), "Library")), "personal host forbidden");
                verify(output, args[2]); Files.writeString(output.resolve("result.txt"), "PASS\nmodel-editor-cancel\nextension-import-enable-disable-update-restore-uninstall\n");
            } catch (Throwable failure) {
                try { if (output != null) Files.writeString(output.resolve("result.txt"), "FAIL\n" + failure); }
                catch (Exception writeFailure) { writeFailure.printStackTrace(); }
                failure.printStackTrace();
            }
        }, "ohmate-host-extensions").start();
    }
    public static void main(String[] args) throws Exception {
        check(args.length == 4, "PID OUTPUT ISOLATED_CONFIG PROJECT");
        Path output = Path.of(args[1]); Files.createDirectories(output); check(!Files.exists(output.resolve("result.txt")), "fresh output required");
        var vm = VirtualMachine.attach(args[0]);
        try {
            vm.loadAgent(Path.of(HostExtensionsCheck.class.getProtectionDomain().getCodeSource().getLocation().toURI()).toString(),
                Base64.getEncoder().encodeToString(String.join("\n", args[1], args[2], args[3]).getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        } finally { vm.detach(); }
        long end = System.nanoTime() + TimeUnit.MINUTES.toNanos(6);
        while (!Files.exists(output.resolve("result.txt"))) { check(System.nanoTime() < end, "host extensions deadline"); Thread.sleep(200); }
        String result = Files.readString(output.resolve("result.txt")); System.out.println(result); check(result.startsWith("PASS\n"), "host extensions failed");
    }
}
