import com.intellij.openapi.application.PathManager;
import com.intellij.openapi.project.ProjectManager;
import com.intellij.openapi.wm.ToolWindow;
import com.intellij.openapi.wm.ToolWindowManager;
import com.intellij.openapi.actionSystem.impl.ActionButton;
import com.intellij.openapi.actionSystem.AnActionEvent;
import com.intellij.openapi.actionSystem.ActionPlaces;
import com.intellij.ide.DataManager;
import com.sun.tools.attach.VirtualMachine;
import javax.swing.*;
import java.awt.*;
import java.awt.event.MouseEvent;
import java.lang.instrument.Instrumentation;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.BooleanSupplier;

/** Displayed host regression. Reacquire the current content for every action; never keep AX/window revisions. */
public class HostToolsCheck {
    private static ToolWindow window;
    private static Path outputPath;
    private static final java.util.List<String> passed = new ArrayList<>();
    private static void check(boolean value, String reason) { if (!value) throw new AssertionError(reason); }
    private static <T> T ui(Callable<T> action) throws Exception {
        var task = new FutureTask<>(action); EventQueue.invokeLater(task); return task.get(20, TimeUnit.SECONDS);
    }
    private static Container root() { return window.getContentManager().getContent(0).getComponent(); }
    private static Component named(Container parent, String name, boolean visible) {
        for (var child : parent.getComponents()) {
            if (name.equals(child.getName()) && (!visible || child.isShowing())) return child;
            if (child instanceof Container nested) { var found = named(nested, name, visible); if (found != null) return found; }
        }
        return null;
    }
    private static ActionButton title(Container parent, String id) {
        for (var child : parent.getComponents()) {
            if (child instanceof ActionButton button && button.isShowing()) {
                var action = button.getAction();
                if (action.getClass().getName().equals("io.ohmate.ui.WorkbenchTitleAction")) {
                    try { if (id.equals(action.getClass().getMethod("getActionId").invoke(action))) return button; }
                    catch (ReflectiveOperationException error) { throw new AssertionError(error); }
                }
            }
            if (child instanceof Container nested) { var found = title(nested, id); if (found != null) return found; }
        }
        return null;
    }
    private static void mouse(Component target, Point point) {
        check(target != null && target.isShowing() && target.isEnabled(), "click target unavailable");
        if (target instanceof JComponent component) component.scrollRectToVisible(new Rectangle(point.x, point.y, 1, 1));
        // ActionButton.click() can reuse a hidden WorkbenchPanel's cached DataContext in DS-261.
        // Dispatch the visible title action with a newly acquired context; this checks action flow,
        // not physical pointer hit testing.
        if (target instanceof ActionButton button) {
            var event = AnActionEvent.createFromAnAction(button.getAction(), null,
                ActionPlaces.TOOLWINDOW_TITLE, DataManager.getInstance().getDataContext(button));
            button.getAction().update(event);
            check(event.getPresentation().isEnabledAndVisible(), "title action unavailable");
            button.getAction().actionPerformed(event); return;
        }
        if (target instanceof AbstractButton button) { button.doClick(); return; }
        for (int event : new int[]{MouseEvent.MOUSE_PRESSED, MouseEvent.MOUSE_RELEASED, MouseEvent.MOUSE_CLICKED})
            target.dispatchEvent(new MouseEvent(target, event, System.currentTimeMillis(),
                event == MouseEvent.MOUSE_PRESSED ? MouseEvent.BUTTON1_DOWN_MASK : 0, point.x, point.y, 1, false, MouseEvent.BUTTON1));
    }
    private static void click(String name) throws Exception {
        ui(() -> {
            var target = named(root(), name, true);
            if (target == null) {
                var hidden = named(root(), name, false);
                var state = new StringBuilder("missing=").append(name).append(" window=").append(window.isVisible())
                    .append(" type=").append(window.getType()).append(" root=").append(System.identityHashCode(root())).append('\n');
                for (Component current = hidden; current != null; current = current.getParent())
                    state.append(current.getClass().getName()).append(" name=").append(current.getName())
                        .append(" visible=").append(current.isVisible()).append(" showing=").append(current.isShowing()).append('\n');
                Files.writeString(outputPath.resolve("visibility.txt"), state);
            }
            check(target != null, "missing current visible control: " + name);
            mouse(target, new Point(target.getWidth() / 2, target.getHeight() / 2)); return null;
        });
    }
    private static void await(String reason, BooleanSupplier test) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(100);
        while (!ui(test::getAsBoolean)) { check(System.nanoTime() < deadline, "timeout: " + reason); Thread.sleep(100); }
    }
    private static Object newest() {
        var history = (JList<?>) named(root(), "ohmate.history", false);
        return history == null || history.getModel().getSize() == 0 ? null : history.getModel().getElementAt(0);
    }
    private static String status(Object task) {
        try { return (String) task.getClass().getMethod("getStatus").invoke(task); }
        catch (Exception error) { throw new AssertionError(error); }
    }
    private static void settings() throws Exception {
        await("displayed settings title action", () -> {
            var button = title(((com.intellij.openapi.wm.ex.ToolWindowEx) window).getDecorator(), "ohmate.open-settings");
            if (button == null || !button.isEnabled()) return false;
            mouse(button, new Point(button.getWidth() / 2, button.getHeight() / 2)); return true;
        });
        // The startup host can reparent/hide the tool window between EDT turns.
        // Resolve and act on the same visible tabs in one turn.
        await("settings page and tools tab", () -> {
            var tabs = (JTabbedPane) named(root(), "ohmate.settings-tabs", true);
            if (tabs == null || tabs.getWidth() <= 0) return false;
            var bounds = tabs.getBoundsAt(1);
            mouse(tabs, new Point(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2));
            check(tabs.getSelectedIndex() == 1, "tools tab click"); return true;
        });
        await("tools tab content displayed", () -> named(root(), "ohmate.settings-environment-check", true) != null);
    }
    private static void terminal(String reason, Object task) throws Exception {
        String requestId = ui(() -> (String) task.getClass().getMethod("getRequestId").invoke(task));
        check(requestId != null && requestId.matches("[a-f0-9-]{36}"), "owned request identity");
        Files.writeString(outputPath.resolve("threads.txt"), "ide-tool-" + requestId + "\n",
            StandardOpenOption.CREATE, StandardOpenOption.APPEND);
        await(reason, () -> !Set.of("queued", "running").contains(status(task)));
        check(status(task).equals("completed"), reason + ": " + status(task));
    }
    private static void screenshot(String name) throws Exception {
        var image = ui(() -> {
            var component = root();
            var result = new java.awt.image.BufferedImage(component.getWidth(), component.getHeight(), java.awt.image.BufferedImage.TYPE_INT_ARGB);
            var graphics = result.createGraphics(); component.paintAll(graphics); graphics.dispose(); return result;
        });
        javax.imageio.ImageIO.write(image, "png", outputPath.resolve(name + ".png").toFile());
    }
    private static Object field(Object owner, String name) throws Exception {
        var field = owner.getClass().getDeclaredField(name); field.setAccessible(true); return field.get(owner);
    }
    private static void pageExit() throws Exception {
        ui(() -> {
            var controller = field(root(), "controller");
            var pages = field(controller, "runtimePages");
            // An unresolved read models a slow directory/search request; navigation must cancel immediately.
            var pendingField = pages.getClass().getDeclaredField("request"); pendingField.setAccessible(true);
            var pendingClass = Class.forName("io.ohmate.bridge.BridgeRequest", true, root().getClass().getClassLoader());
            for (String destination : new String[]{"showSettings", "showDocuments", "newTask", "showHistory"}) {
                controller.getClass().getMethod("settingsTool", String.class).invoke(controller, "runtime-tools");
                var future = new CompletableFuture<com.google.gson.JsonObject>();
                String id = UUID.randomUUID().toString();
                var cursorClass = Class.forName("io.ohmate.bridge.Protocol$EventCursor", true, root().getClass().getClassLoader());
                var cursor = cursorClass.getConstructors()[0].newInstance(id, new com.google.gson.JsonObject());
                pendingField.set(pages, pendingClass.getConstructors()[0].newInstance(id, future, cursor));
                controller.getClass().getMethod(destination).invoke(controller);
                check(pendingField.get(pages) == null, "page read survives " + destination);
            }
            return null;
        });
        passed.add("navigation: settings/docs/new/history immediately discard pending page reads");
    }
    private static void verify(String[] args) throws Exception {
        outputPath = Path.of(args[0]);
        Path config = Path.of(args[1]).toRealPath(), projectPath = Path.of(args[2]).toRealPath();
        check(config.equals(Path.of(PathManager.getConfigPath()).toRealPath()), "wrong IDE config");
        check(config.getFileName().toString().equals("config") && config.getParent().getFileName().toString().startsWith("ohmate-tools-host-"),
            "isolated IDE required; personal configuration is forbidden");
        check(projectPath.endsWith("packages/OHMateDebugKit"), "only the registered project is allowed");
        await("project", () -> Arrays.stream(ProjectManager.getInstance().getOpenProjects()).anyMatch(p -> projectPath.toString().equals(p.getBasePath())));
        await("project startup activities", () -> Arrays.stream(ProjectManager.getInstance().getOpenProjects())
            .filter(p -> projectPath.toString().equals(p.getBasePath()))
            .anyMatch(p -> p.isInitialized() && com.intellij.openapi.startup.StartupManager.getInstance(p).postStartupActivityPassed()));
        await("OHMate tool window registration", () -> {
            var project = Arrays.stream(ProjectManager.getInstance().getOpenProjects()).filter(p -> projectPath.toString().equals(p.getBasePath())).findFirst().orElseThrow();
            return ToolWindowManager.getInstance(project).getToolWindow("OHMate") != null;
        });
        window = ui(() -> {
            var project = Arrays.stream(ProjectManager.getInstance().getOpenProjects()).filter(p -> projectPath.toString().equals(p.getBasePath())).findFirst().orElseThrow();
            return ToolWindowManager.getInstance(project).getToolWindow("OHMate");
        });
        ui(() -> { window.show(null); return null; });
        await("tool content", () -> window.getContentManager().getContentCount() > 0);
        await("displayed workbench", () -> root().isShowing());
        pageExit();
        ui(() -> {
            if (Desktop.isDesktopSupported() && Desktop.getDesktop().isSupported(Desktop.Action.APP_REQUEST_FOREGROUND))
                Desktop.getDesktop().requestForeground(true);
            var frame = SwingUtilities.getWindowAncestor(root());
            frame.toFront(); frame.requestFocus(); return null;
        });
        for (int round = 0; round < 3; round++) {
            settings();
            Object previous = ui(HostToolsCheck::newest);
            click("ohmate.settings-environment-check");
            await("new dependency task", () -> newest() != previous);
            terminal("dependency details", ui(HostToolsCheck::newest));
            settings();
            click("ohmate.settings-runtime-tools");
            await("runtime tools", () -> named(root(), "ohmate.tool-choice", true) != null);
            // Status is now grouped under supporting tools; the default group contains diagnostics.
            ui(() -> {
                ((JComboBox<?>) named(root(), "ohmate.tool-group", true)).setSelectedIndex(2);
                check(((JComboBox<?>) named(root(), "ohmate.tool-choice", true)).getSelectedIndex() == 0, "status form"); return null;
            });
            Object before = ui(HostToolsCheck::newest);
            click("ohmate.tool-run");
            await("new analyzer task", () -> newest() != before);
            terminal("analyzer status", ui(HostToolsCheck::newest));
            passed.add("round-" + (round + 1) + ": settings/tools/dependencies/analyzers/current-content-clicks");
        }
        settings();
        ui(() -> { ((JTabbedPane) named(root(), "ohmate.settings-tabs", true)).setSelectedIndex(4); return null; });
        await("real bundled skills", () -> {
            var list = (JList<?>) named(root(), "ohmate.skill-global-entries", true);
            return list != null && list.getModel().getSize() >= 7;
        });
        ui(() -> { ((JList<?>) named(root(), "ohmate.skill-global-entries", true)).setSelectedIndex(0); return null; });
        click("ohmate.skill-read");
        await("verified skill body", () -> !((JTextArea) named(root(), "ohmate.skill-body", true)).getText().isBlank());
        screenshot("skills");
        ui(() -> { ((JTabbedPane) named(root(), "ohmate.settings-tabs", true)).setSelectedIndex(5); return null; });
        click("ohmate.mcp-refresh");
        await("MCP connection status", () -> !((JTextArea) named(root(), "ohmate.mcp-message", true)).getText().contains("Reading"));
        screenshot("mcp");
        ui(() -> { ((JTabbedPane) named(root(), "ohmate.settings-tabs", true)).setSelectedIndex(4); return null; });
        await("skill selection available", () -> named(root(), "ohmate.skill-use", true).isEnabled());
        click("ohmate.skill-use");
        await("workflow chip", () -> named(root(), "ohmate.composer", true) != null);
        passed.add("capabilities: actual bundled catalog/body/source-bound selection");
        settings(); click("ohmate.settings-runtime-tools");
        ui(() -> {
            ((JComboBox<?>) named(root(), "ohmate.tool-group", true)).setSelectedIndex(1);
            ((JComboBox<?>) named(root(), "ohmate.tool-choice", true)).setSelectedIndex(4);
            return null;
        });
        Object beforeGovernance = ui(HostToolsCheck::newest);
        click("ohmate.tool-run");
        await("new governance task", () -> newest() != beforeGovernance);
        var governance = ui(HostToolsCheck::newest);
        String governanceId = ui(() -> (String) governance.getClass().getMethod("getRequestId").invoke(governance));
        Files.writeString(outputPath.resolve("threads.txt"), "ide-tool-" + governanceId + "\n", StandardOpenOption.APPEND);
        await("governance completion", () -> !Set.of("queued", "running").contains(status(governance)));
        check(Set.of("completed", "incomplete").contains(status(governance)), "governance must return a usable report");
        ui(() -> {
            var report = (JEditorPane) named(root(), "ohmate.reader", true);
            check(report != null && !report.getText().contains("&quot;schemaVersion&quot;"), "report is readable without protocol JSON");
            return null;
        });
        click("ohmate.show-evidence");
        ui(() -> {
            check(((JEditorPane) named(root(), "ohmate.reader", true)).getText().contains("schemaVersion"), "technical details retain the source report");
            return null;
        });
        click("ohmate.show-result");
        screenshot("governance");
        passed.add("governance: real project/terminal status/readable report/technical details");
        ui(() -> {
            var controller = field(root(), "controller");
            controller.getClass().getMethod("showHistory").invoke(controller);
            return null;
        });
        await("history drawer displayed", () -> named(root(), "ohmate.history-search", true) != null);
        ui(() -> {
            var search = (JTextField) named(root(), "ohmate.history-search", true);
            check(search != null, "history search is available");
            var history = (JList<?>) named(root(), "ohmate.history", true);
            int all = history.getModel().getSize();
            search.setText("no-matching-task-274610");
            check(history.getModel().getSize() == 0, "history search filters non-matching tasks");
            search.setText("");
            check(history.getModel().getSize() == all && all >= 7, "clearing search restores history");
            return null;
        });
        passed.add("history: search/clear preserve original tasks");
        settings(); click("ohmate.settings-runtime-tools");
        ui(() -> { ((JComboBox<?>) named(root(), "ohmate.tool-group", true)).setSelectedIndex(0); return null; });
        screenshot("tools");
    }
    public static void agentmain(String argument, Instrumentation instrumentation) {
        new Thread(() -> {
            var args = new String(Base64.getDecoder().decode(argument), java.nio.charset.StandardCharsets.UTF_8).split("\n");
            try { verify(args); Files.writeString(Path.of(args[0], "result.txt"), "PASS\n" + String.join("\n", passed)); }
            catch (Throwable failure) {
                try { screenshot("failure"); } catch (Exception ignored) { }
                try { Files.writeString(Path.of(args[0], "result.txt"), "FAIL\n" + String.join("\n", passed) + "\n" + failure); } catch (Exception ignored) { }
                failure.printStackTrace();
            }
        }, "ohmate-host-tools-check").start();
    }
    public static void main(String[] args) throws Exception {
        check(args.length == 4, "PID OUTPUT CONFIG PROJECT");
        Path output = Path.of(args[1]); Files.createDirectories(output);
        check(!Files.exists(output.resolve("result.txt")), "fresh output required");
        var vm = VirtualMachine.attach(args[0]);
        try { vm.loadAgent(Path.of(HostToolsCheck.class.getProtectionDomain().getCodeSource().getLocation().toURI()).toString(),
            Base64.getEncoder().encodeToString(String.join("\n", Arrays.copyOfRange(args, 1, args.length)).getBytes(java.nio.charset.StandardCharsets.UTF_8))); }
        finally { vm.detach(); }
        long deadline = System.nanoTime() + TimeUnit.MINUTES.toNanos(7);
        while (!Files.exists(output.resolve("result.txt"))) { check(System.nanoTime() < deadline, "host deadline"); Thread.sleep(200); }
        String result = Files.readString(output.resolve("result.txt")); System.out.println(result);
        check(result.startsWith("PASS\n"), "displayed tools regression failed");
    }
}
