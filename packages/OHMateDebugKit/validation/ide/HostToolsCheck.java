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
            return button != null && button.isEnabled();
        });
        ui(() -> {
            var button = title(((com.intellij.openapi.wm.ex.ToolWindowEx) window).getDecorator(), "ohmate.open-settings");
            check(button != null, "current settings title button");
            mouse(button, new Point(button.getWidth() / 2, button.getHeight() / 2)); return null;
        });
        await("settings page", () -> named(root(), "ohmate.settings-tabs", true) != null);
        ui(() -> {
            var tabs = (JTabbedPane) named(root(), "ohmate.settings-tabs", true);
            var bounds = tabs.getBoundsAt(1);
            mouse(tabs, new Point(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2));
            check(tabs.getSelectedIndex() == 1, "tools tab click"); return null;
        });
    }
    private static void terminal(String reason, Object task) throws Exception {
        String requestId = ui(() -> (String) task.getClass().getMethod("getRequestId").invoke(task));
        check(requestId != null && requestId.matches("[a-f0-9-]{36}"), "owned request identity");
        Files.writeString(outputPath.resolve("threads.txt"), "ide-tool-" + requestId + "\n",
            StandardOpenOption.CREATE, StandardOpenOption.APPEND);
        await(reason, () -> !Set.of("queued", "running").contains(status(task)));
        check(status(task).equals("completed"), reason + ": " + status(task));
    }
    private static void verify(String[] args) throws Exception {
        outputPath = Path.of(args[0]);
        Path config = Path.of(args[1]).toRealPath(), projectPath = Path.of(args[2]).toRealPath();
        check(config.equals(Path.of(PathManager.getConfigPath()).toRealPath()), "wrong IDE config");
        check(config.getFileName().toString().equals("config") && config.getParent().getFileName().toString().startsWith("ohmate-tools-host-"),
            "isolated IDE required; personal configuration is forbidden");
        check(projectPath.endsWith("packages/OHMateDebugKit"), "only the registered project is allowed");
        await("project", () -> Arrays.stream(ProjectManager.getInstance().getOpenProjects()).anyMatch(p -> projectPath.toString().equals(p.getBasePath())));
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
            // The initial form is the offline heavy tool status; exercise its real shared Bridge call.
            ui(() -> { check(((JComboBox<?>) named(root(), "ohmate.tool-choice", true)).getSelectedIndex() == 0, "status form"); return null; });
            Object before = ui(HostToolsCheck::newest);
            click("ohmate.tool-run");
            await("new analyzer task", () -> newest() != before);
            terminal("analyzer status", ui(HostToolsCheck::newest));
            passed.add("round-" + (round + 1) + ": settings/tools/dependencies/analyzers/current-content-clicks");
        }
        settings(); click("ohmate.settings-runtime-tools");
        var image = ui(() -> {
            var root = root();
            var result = new java.awt.image.BufferedImage(root.getWidth(), root.getHeight(), java.awt.image.BufferedImage.TYPE_INT_ARGB);
            var graphics = result.createGraphics(); root.paintAll(graphics); graphics.dispose(); return result;
        });
        javax.imageio.ImageIO.write(image, "png", Path.of(args[0], "tools.png").toFile());
    }
    public static void agentmain(String argument, Instrumentation instrumentation) {
        new Thread(() -> {
            var args = new String(Base64.getDecoder().decode(argument), java.nio.charset.StandardCharsets.UTF_8).split("\n");
            try { verify(args); Files.writeString(Path.of(args[0], "result.txt"), "PASS\n" + String.join("\n", passed)); }
            catch (Throwable failure) {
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
