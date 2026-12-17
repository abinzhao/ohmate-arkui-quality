import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.intellij.ide.DataManager;
import com.intellij.ide.plugins.PluginManagerCore;
import com.intellij.openapi.actionSystem.ActionPlaces;
import com.intellij.openapi.actionSystem.AnActionEvent;
import com.intellij.openapi.actionSystem.impl.ActionButton;
import com.intellij.openapi.application.PathManager;
import com.intellij.openapi.extensions.PluginId;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.project.ProjectManager;
import com.intellij.openapi.wm.ToolWindow;
import com.intellij.openapi.wm.ToolWindowManager;
import com.sun.tools.attach.VirtualMachine;

import javax.imageio.ImageIO;
import javax.swing.*;
import javax.swing.text.JTextComponent;
import java.awt.*;
import java.lang.instrument.Instrumentation;
import java.lang.reflect.Proxy;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

/**
 * 在真实隔离 DevEco 中驱动 Workbench 的合成 Agent 任务，验证流式、审批、取消和 result 校正。
 * 模型传输由 model-stream.mjs 单独验证；本检查不宣称真实模型或物理输入。
 */
public class HostStreamCheck {
    private static final List<String> passed = new ArrayList<>();
    private static Project project;
    private static ToolWindow window;
    private static Path output;

    private static void check(boolean value, String message) { if (!value) throw new AssertionError(message); }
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
    private static ActionButton titleButton(Container parent, String id) {
        for (var child : parent.getComponents()) {
            if (child instanceof ActionButton button && button.isShowing()) {
                var action = button.getAction();
                try {
                    if (action.getClass().getName().equals("io.quallens.ui.WorkbenchTitleAction") &&
                        id.equals(action.getClass().getMethod("getActionId").invoke(action))) return button;
                } catch (ReflectiveOperationException failure) { throw new AssertionError("title action identity", failure); }
            }
            if (child instanceof Container nested) { var found = titleButton(nested, id); if (found != null) return found; }
        }
        return null;
    }
    private static void click(String name) throws Exception {
        ui(() -> {
            var target = named(root(), name, true);
            check(target instanceof AbstractButton && ((AbstractButton) target).isEnabled(), "button unavailable: " + name);
            ((AbstractButton) target).doClick(); return null;
        });
    }
    private static void await(String reason, Callable<Boolean> condition) throws Exception {
        awaitFor(reason, 20, condition);
    }
    private static void awaitFor(String reason, long seconds, Callable<Boolean> condition) throws Exception {
        var deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(seconds);
        while (System.nanoTime() < deadline) {
            if (Boolean.TRUE.equals(ui(condition))) return;
            Thread.sleep(100);
        }
        throw new AssertionError("timeout: " + reason);
    }
    private static String answerNow() {
        var pane = named(root(), "quallens.conversation-answer", false);
        return pane instanceof JTextComponent text ? text.getText() : "";
    }
    private static String answer() throws Exception {
        return SwingUtilities.isEventDispatchThread() ? answerNow() : ui(HostStreamCheck::answerNow);
    }
    private static String filler(String prefix, int length) {
        var value = (prefix + " " + "x".repeat(length)).substring(0, length);
        return value.substring(0, Math.min(prefix.length(), value.length())) + value.substring(Math.min(prefix.length(), value.length()));
    }
    private static Class<?> pluginClass(String name) throws Exception {
        var plugin = PluginManagerCore.getPlugin(PluginId.getId("io.quallens.arkui.quality"));
        check(plugin != null, "plugin descriptor");
        return Class.forName(name, true, plugin.getPluginClassLoader());
    }
    private static Object createTask(String label) throws Exception {
        var type = pluginClass("io.quallens.service.QualityTask");
        var task = type.getDeclaredConstructor(String.class, boolean.class, String.class, boolean.class)
            .newInstance(label, false, "agent", false);
        type.getMethod("transition", String.class).invoke(task, "running");
        return task;
    }
    private static Object interaction(Object task) throws Exception {
        return task.getClass().getMethod("getInteraction").invoke(task);
    }
    private static void accept(Object task, JsonObject event) throws Exception {
        interaction(task).getClass().getMethod("accept", JsonObject.class).invoke(interaction(task), event);
    }
    private static void stream(Object task, String text) throws Exception {
        var event = new JsonObject();
        var stream = new JsonObject();
        stream.addProperty("kind", "text"); stream.addProperty("text", text); event.add("stream", stream);
        accept(task, event);
    }
    private static void approval(Object task) throws Exception {
        var event = new JsonObject();
        var ticket = new JsonObject();
        event.addProperty("phase", "approval-request");
        ticket.addProperty("id", "synthetic-approval-1");
        ticket.addProperty("expiresAt", System.currentTimeMillis() + 60000);
        ticket.addProperty("actionHash", "synthetic-action-hash");
        var action = new JsonObject();
        action.addProperty("toolId", "synthetic.read"); action.addProperty("projectRoot", ".");
        action.add("targets", new JsonArray()); action.add("capabilities", new JsonArray());
        var presentation = new JsonObject();
        presentation.addProperty("description", "Synthetic approval during stream");
        presentation.add("parameters", new JsonObject());
        ticket.add("action", action); ticket.add("presentation", presentation);
        event.add("approval", ticket); accept(task, event);
    }
    private static JsonObject result(String answer) {
        var data = new JsonObject();
        var result = new JsonObject();
        data.addProperty("answer", answer);
        result.add("data", data);
        result.addProperty("taskType", "agent");
        result.addProperty("status", "completed");
        result.addProperty("inputHash", "synthetic-input-hash");
        result.add("findings", new JsonArray());
        result.add("evidence", new JsonArray());
        result.add("missing", new JsonArray());
        result.add("errors", new JsonArray());
        return result;
    }
    private static void select(Object controller, Object task) throws Exception {
        ui(() -> {
            window.show(null); window.activate(null, true);
            var contents = window.getContentManager();
            contents.setSelectedContent(contents.getContent(0), true);
            controller.getClass().getMethod("selectTask", task.getClass()).invoke(controller, task);
            var frame = SwingUtilities.getWindowAncestor(root());
            if (frame != null) { frame.toFront(); frame.requestFocus(); }
            return null;
        });
        await("selected conversation is displayed", () -> root().isShowing());
    }
    private static void setStop(Object task) throws Exception {
        var type = task.getClass();
        var function = pluginClass("kotlin.jvm.functions.Function0");
        var stop = Proxy.newProxyInstance(function.getClassLoader(), new Class<?>[]{function}, (proxy, method, args) -> {
            if (method.getName().equals("invoke")) {
                type.getMethod("transition", String.class).invoke(task, "cancelled");
                interaction(task).getClass().getMethod("finish").invoke(interaction(task));
                return null;
            }
            if (method.getName().equals("toString")) return "synthetic-stop";
            if (method.getName().equals("hashCode")) return 1;
            if (method.getName().equals("equals")) return proxy == args[0];
            return null;
        });
        for (var method : type.getMethods()) if (method.getName().equals("setStop")) {
            method.invoke(task, stop); return;
        }
        throw new AssertionError("setStop missing");
    }
    private static void screenshot(String name) {
        try {
            // 截取本次宿主组件树，避免非前台窗口的区域落成桌面或其他应用画面。
            var image = ui(() -> {
                var workbench = root();
                check(workbench.isShowing(), "stream screenshot requires a displayed workbench");
                var capture = new java.awt.image.BufferedImage(Math.max(1, workbench.getWidth()), Math.max(1, workbench.getHeight()),
                    java.awt.image.BufferedImage.TYPE_INT_ARGB);
                var graphics = capture.createGraphics();
                try { workbench.paintAll(graphics); } finally { graphics.dispose(); }
                return capture;
            });
            check(ImageIO.write(image, "png", output.resolve(name + ".png").toFile()), "PNG writer unavailable");
        } catch (Exception failure) { throw new AssertionError("stream screenshot failed: " + name, failure); }
    }

    private static void scenarios(Object controller) throws Exception {
        var streamTask = createTask("Synthetic stream");
        select(controller, streamTask);
        // 节流预算由 ConversationCheck 的 StreamPaintBudget 单元断言覆盖；宿主侧只验证
        // 首帧与后续增量确实进入真实 ConversationPanel，避免依赖 EDT 调度时序。
        stream(streamTask, filler("STREAM_PART_1", 80));
        select(controller, streamTask);
        check(answer().contains("STREAM_PART_1"), "first stream frame must render");
        stream(streamTask, filler("STREAM_PART_2", 80));
        select(controller, streamTask);
        await("stream refresh renders next chunk", () -> answer().contains("STREAM_PART_2"));
        stream(streamTask, filler("STREAM_PART_3", 260));
        select(controller, streamTask);
        await("stream refresh renders latest chunk", () -> answer().contains("STREAM_PART_3"));
        screenshot("stream-refresh");
        passed.add("stream-refresh");

        var resultTask = createTask("Synthetic result");
        select(controller, resultTask);
        stream(resultTask, "RESULT_PARTIAL");
        resultTask.getClass().getMethod("setResult", JsonObject.class).invoke(resultTask, result("RESULT_FINAL"));
        resultTask.getClass().getMethod("transition", String.class).invoke(resultTask, "completed");
        select(controller, resultTask);
        var result = answer();
        check(result.contains("RESULT_FINAL") && !result.contains("RESULT_PARTIAL"),
            "result must replace the temporary stream");
        screenshot("result-replaces-delta");
        passed.add("result-replaces-delta");

        var approvalTask = createTask("Synthetic approval");
        select(controller, approvalTask);
        stream(approvalTask, filler("APPROVAL_PARTIAL", 260));
        approval(approvalTask);
        select(controller, approvalTask);
        await("approval card", () -> {
            var allow = named(root(), "quallens.approval-allow", true);
            return allow instanceof AbstractButton && ((AbstractButton) allow).isEnabled();
        });
        check(named(root(), "quallens.stop", true) != null, "stop remains visible during approval");
        stream(approvalTask, filler("APPROVAL_CONTINUED", 260));
        select(controller, approvalTask);
        await("approval stream update", () -> answer().contains("APPROVAL_CONTINUED"));
        screenshot("approval-during-stream");
        passed.add("approval-during-stream");

        var cancelTask = createTask("Synthetic cancel");
        select(controller, cancelTask);
        stream(cancelTask, filler("CANCEL_PART_1", 260));
        select(controller, cancelTask);
        await("cancel stream visible", () -> answer().contains("CANCEL_PART_1"));
        setStop(cancelTask);
        select(controller, cancelTask);
        click("quallens.stop");
        await("cancelled task", () -> "cancelled".equals(cancelTask.getClass().getMethod("getStatus").invoke(cancelTask)));
        stream(cancelTask, filler("CANCEL_PART_2", 260));
        select(controller, cancelTask);
        check(!answer().contains("CANCEL_PART_2"), "cancel must stop later deltas");
        screenshot("cancel-stops-delta");
        passed.add("cancel-stops-delta");
    }

    private static void verify(String[] args) throws Exception {
        output = Path.of(args[0]);
        Path config = Path.of(args[1]).toRealPath(), projectPath = Path.of(args[2]).toRealPath();
        check(Path.of(PathManager.getConfigPath()).toRealPath().equals(config), "wrong IDE config");
        check(config.getFileName().toString().equals("config") && config.getParent().getFileName().toString().startsWith("quallens-stream-host-"),
            "isolated IDE required; personal configuration is forbidden");
        check(projectPath.endsWith("packages/QualLensDebugKit"), "only the registered project is allowed");
        await("project", () -> Arrays.stream(ProjectManager.getInstance().getOpenProjects())
            .anyMatch(value -> projectPath.toString().equals(value.getBasePath())));
        project = Arrays.stream(ProjectManager.getInstance().getOpenProjects())
            .filter(value -> projectPath.toString().equals(value.getBasePath())).findFirst().orElseThrow();
        awaitFor("project startup activities", 100, () -> project.isInitialized() &&
            com.intellij.openapi.startup.StartupManager.getInstance(project).postStartupActivityPassed());
        await("QualLens tool window registration", () -> ToolWindowManager.getInstance(project).getToolWindow("QualLens") != null);
        window = ui(() -> ToolWindowManager.getInstance(project).getToolWindow("QualLens"));
        // DevEco 261 新 UI 下 show(null) 可能保留折叠状态；显式激活并选中内容，
        // 与 HostPresentationCheck 使用同一稳定入口，截图才能看到真实工作台。
        await("tool content", () -> window.getContentManager().getContentCount() > 0);
        // 工具不依赖索引，但 DevEco 的工具窗容器会在索引期隐藏内容；先等宿主可展示。
        awaitFor("workbench host ready", 150, () -> !com.intellij.openapi.project.DumbService.isDumb(project) &&
            com.intellij.openapi.wm.WindowManager.getInstance().getFrame(project) != null);
        ui(() -> {
            if (Desktop.isDesktopSupported() && Desktop.getDesktop().isSupported(Desktop.Action.APP_REQUEST_FOREGROUND))
                Desktop.getDesktop().requestForeground(true);
            window.show(null); window.activate(null, true);
            var contents = window.getContentManager();
            contents.setSelectedContent(contents.getContent(0), true);
            var frame = SwingUtilities.getWindowAncestor(root());
            if (frame != null) { frame.toFront(); frame.requestFocus(); }
            return null;
        });
        try { awaitFor("displayed workbench after startup", 100, () -> root().isShowing()); }
        catch (Throwable failure) {
            ui(() -> {
                var diagnostic = new StringBuilder("visible=" + window.isVisible() + " active=" + window.isActive() + " type=" + window.getType() + "\n");
                var manager = window.getContentManager();
                diagnostic.append("contents=").append(manager.getContentCount()).append(" selected=").append(manager.getSelectedContent()).append("\n");
                for (Component current = root(); current != null; current = current.getParent())
                    diagnostic.append(current.getClass().getName()).append(" name=").append(current.getName())
                        .append(" visible=").append(current.isVisible()).append(" showing=").append(current.isShowing()).append("\n");
                for (var item : Window.getWindows()) diagnostic.append("window=").append(item.getClass().getName())
                    .append(" showing=").append(item.isShowing()).append(" size=").append(item.getSize())
                    .append(item instanceof Dialog dialog ? " title=" + dialog.getTitle() : "").append("\n");
                Files.writeString(output.resolve("visibility.txt"), diagnostic.toString()); return null;
            });
            throw failure;
        }
        Thread.sleep(1000);
        var controller = window.getContentManager().getContent(0).getDisposer();
        check(controller != null, "workbench controller missing");
        scenarios(controller);
    }

    public static void agentmain(String argument, Instrumentation instrumentation) {
        new Thread(() -> {
            var args = new String(Base64.getDecoder().decode(argument), java.nio.charset.StandardCharsets.UTF_8).split("\n");
            try {
                Files.createDirectories(Path.of(args[0]));
                verify(args);
                Files.writeString(Path.of(args[0], "result.txt"), "PASS\n" + String.join("\n", passed));
            } catch (Throwable failure) {
                try { screenshot("failure"); } catch (Throwable ignored) { }
                try { Files.writeString(Path.of(args[0], "result.txt"), "FAIL\n" + String.join("\n", passed) + "\n" + failure); }
                catch (Exception ignored) { }
                failure.printStackTrace();
            }
        }, "quallens-host-stream-check").start();
    }

    public static void main(String[] args) throws Exception {
        check(args.length == 6, "PID OUTPUT CONFIG PROJECT PORT AGENT_JAR");
        Path output = Path.of(args[1]); Files.createDirectories(output);
        check(!Files.exists(output.resolve("result.txt")), "fresh output required");
        var vm = VirtualMachine.attach(args[0]);
        try {
            vm.loadAgent(args[5], Base64.getEncoder().encodeToString(String.join("\n", Arrays.copyOfRange(args, 1, 5))
                .getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        } finally { vm.detach(); }
        var deadline = System.nanoTime() + TimeUnit.MINUTES.toNanos(12);
        while (!Files.exists(output.resolve("result.txt"))) {
            check(System.nanoTime() < deadline, "host deadline"); Thread.sleep(200);
        }
        var result = Files.readString(output.resolve("result.txt"));
        System.out.println(result);
        check(result.startsWith("PASS\n"), "host stream regression failed");
    }
}
