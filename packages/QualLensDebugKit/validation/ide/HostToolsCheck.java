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
                if (action.getClass().getName().equals("io.quallens.ui.WorkbenchTitleAction")) {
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
        awaitFor(reason, 100, test);
    }
    private static void awaitFor(String reason, long seconds, BooleanSupplier test) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(seconds);
        while (!ui(test::getAsBoolean)) { check(System.nanoTime() < deadline, "timeout: " + reason); Thread.sleep(100); }
    }
    /** 连续两次原生预览：受管示例写入与 Previewer 启动都不能让当前文档报告失效。 */
    private static void docsPreview(Path projectPath) throws Exception {
        // 文档详情是重型 HTML 绘制；隔离窗口被遮挡时 Java2D 可能长时间停住 AWT 锁。
        ui(() -> {
            if (Desktop.isDesktopSupported() && Desktop.getDesktop().isSupported(Desktop.Action.APP_REQUEST_FOREGROUND))
                Desktop.getDesktop().requestForeground(true);
            var frame = SwingUtilities.getWindowAncestor(root());
            if (frame != null) { frame.toFront(); frame.requestFocus(); }
            return null;
        });
        var controller = ui(() -> field(root(), "controller"));
        ui(() -> { controller.getClass().getMethod("showAdvancedDocuments").invoke(controller); return null; });
        await("documents page", () -> named(root(), "quallens.documents", true) != null);
        String generate = ui(() -> named(root(), "quallens.document-generate-empty", true) != null
            ? "quallens.document-generate-empty" : "quallens.document-regenerate");
        Object previous = ui(HostToolsCheck::newest);
        click(generate);
        await("docs task", () -> newest() != previous);
        Object task = ui(HostToolsCheck::newest);
        await("docs terminal", () -> !Set.of("queued", "running").contains(status(task)));
        check(Set.of("completed", "incomplete").contains(status(task)), "docs generation: " + status(task));
        await("docs catalog", () -> {
            var list = (JList<?>) named(root(), "quallens.document-symbols", true);
            return list != null && list.getModel().getSize() > 0;
        });
        var state = ui(() -> field(controller, "state"));
        var run = ui(() -> (com.google.gson.JsonObject) state.getClass().getMethod("getReport").invoke(state));
        check(run != null && "docs".equals(run.get("taskType").getAsString()), "current docs report");
        var data = run.getAsJsonObject("data");
        String id = null, relative = null;
        for (var element : data.getAsJsonArray("examples")) {
            var sample = element.getAsJsonObject();
            if (!Set.of("unverified", "passed").contains(sample.get("status").getAsString()) ||
                !sample.has("text") || sample.get("text").getAsString().isBlank()) continue;
            String symbolId = sample.get("symbolId").getAsString(), file = sample.get("file").getAsString();
            for (var symbol : data.getAsJsonArray("symbols")) {
                var value = symbol.getAsJsonObject();
                if (symbolId.equals(value.get("id").getAsString()) &&
                    Set.of("component", "function", "method").contains(value.get("kind").getAsString()) &&
                    !Files.exists(projectPath.resolve(file))) { id = symbolId; relative = file; break; }
            }
            if (id != null) break;
        }
        check(id != null && relative != null, "no unwritten previewable docs example");
        String chosen = id;
        // 报告投影迟到时会重建列表并退出详情；选择、确认与首次点击必须在同一 EDT 临界区完成，
        // 否则等待期间出现的按钮会在下一次投影后消失。fired 保证只触发一次预览。
        var fired = new java.util.concurrent.atomic.AtomicBoolean();
        await("docs detail preview", () -> {
            if (fired.get()) return true;
            var list = (JList<?>) named(root(), "quallens.document-symbols", true);
            if (list == null) return false;
            int index = -1;
            for (int i = 0; i < list.getModel().getSize(); i++) {
                var symbol = (com.google.gson.JsonObject) list.getModel().getElementAt(i);
                if (chosen.equals(symbol.get("id").getAsString())) { index = i; break; }
            }
            if (index < 0) return false;
            if (list.getSelectedIndex() != index) list.setSelectedIndex(index);
            var button = named(root(), "quallens.component-preview", true);
            if (!(button instanceof JButton previewButton) || !previewButton.isEnabled()) return false;
            previewButton.doClick(0); fired.set(true); return true;
        });
        var documents = ui(() -> field(root(), "documents"));
        var previews = ui(() -> field(controller, "previews"));
        var service = ui(() -> field(controller, "service"));
        Path target = projectPath.resolve(relative);
        try {
            // 第一次预览：等待受管示例真正写入；旧实现会让当前文档报告在此刻失效。
            long writeDeadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(60);
            while (!Files.exists(target)) {
                String pending = previewMessage(documents);
                check(!pending.contains("STALE"), "preview round 1 stale: " + pending);
                check(System.nanoTime() < writeDeadline, "preview round 1 did not write the managed example");
                Thread.sleep(100);
            }
            check(!previewMessage(documents).contains("STALE"), "preview round 1 stale: " + previewMessage(documents));
            check(eligible(service, run), "preview round 1 invalidated the docs report");
            passed.add("docs-preview-round-1: managed example written without invalidating the report");
            // Previewer/Hvigor may refresh generated lockfiles after the first run.
            // That only advances dependency inputs and must not expire a docs report.
            cancelPreview(previews, documents);
            ui(() -> { service.getClass().getMethod("dependencyInputsChanged").invoke(service); return null; });
            check(eligible(service, run), "lock refresh must not expire a docs report");
            Thread.sleep(2000);
            // 取消预览后详情可能重建，窄窗下列表也可能被详情替换。优先点击当前可见的
            // 预览按钮；按钮缺失时再在仍可见的列表中选择同一符号。仍然要求真实点击。
            var secondFired = new java.util.concurrent.atomic.AtomicBoolean();
            await("docs detail preview round 2", () -> {
                if (secondFired.get()) return true;
                var button = named(root(), "quallens.component-preview", true);
                if (button instanceof JButton previewButton && previewButton.isEnabled()) {
                    previewButton.doClick(0); secondFired.set(true); return true;
                }
                var list = (JList<?>) named(root(), "quallens.document-symbols", true);
                if (list == null) return false;
                int index = -1;
                for (int i = 0; i < list.getModel().getSize(); i++) {
                    var symbol = (com.google.gson.JsonObject) list.getModel().getElementAt(i);
                    if (chosen.equals(symbol.get("id").getAsString())) { index = i; break; }
                }
                if (index < 0) return false;
                if (list.getSelectedIndex() != index) list.setSelectedIndex(index);
                return false;
            });
            // 先确认第二轮真的开始，避免点击未生效时把初始提示当成终态。
            long started = System.nanoTime() + TimeUnit.SECONDS.toNanos(15);
            while (!previewBusyNow(documents)) {
                String pending = previewMessage(documents);
                check(!pending.contains("STALE"), "preview round 2 stale: " + pending);
                check(System.nanoTime() < started, "preview round 2 did not start: " + pending);
                Thread.sleep(200);
            }
            // 等待 Previewer 到达终态（FINISHED 或失败状态）；控制器自身 120 秒截止，这里留出余量。
            long terminal = System.nanoTime() + TimeUnit.SECONDS.toNanos(150);
            while (previewBusyNow(documents)) {
                String pending = previewMessage(documents);
                check(!pending.contains("STALE"), "preview round 2 stale: " + pending);
                check(System.nanoTime() < terminal, "preview round 2 did not reach a terminal state: " + pending);
                Thread.sleep(500);
            }
            String message = previewMessage(documents);
            check(!message.contains("STALE"), "preview round 2 stale: " + message);
            check(eligible(service, run), "preview round 2 invalidated the docs report");
            passed.add("docs-preview-round-2 terminal: " + message.replace('\n', ' '));
            // 配置变化仍然使文档报告失效；依赖锁刷新与配置输入已分离。
            ui(() -> { service.getClass().getMethod("configurationChanged").invoke(service); return null; });
            check(!eligible(service, run), "configuration change must expire the docs report");
            passed.add("docs-preview-config-refresh-expires");
            screenshot("docs-preview");
        } finally {
            try { cancelPreview(previews, documents); } catch (Exception ignored) { }
            Files.deleteIfExists(target);
            var parent = target.getParent();
            try {
                if (parent != null && Files.exists(parent))
                    try (var entries = Files.list(parent)) { if (entries.findAny().isEmpty()) Files.delete(parent); }
            } catch (Exception ignored) { }
        }
    }
    private static boolean eligible(Object service, com.google.gson.JsonObject run) throws Exception {
        return ui(() -> (Boolean) service.getClass()
            .getMethod("findingEligible", com.google.gson.JsonObject.class).invoke(service, run));
    }
    private static boolean previewBusyNow(Object documents) throws Exception {
        return ui(() -> previewBusy(documents));
    }
    private static void cancelPreview(Object previews, Object documents) throws Exception {
        ui(() -> { previews.getClass().getMethod("cancel").invoke(previews); return null; });
        await("preview cancelled", () -> {
            try { return !previewBusy(documents); } catch (Exception failure) { throw new AssertionError(failure); }
        });
    }
    private static boolean previewBusy(Object documents) throws Exception {
        // awaitFor already evaluates the predicate on EDT; nesting ui() would deadlock the EDT future.
        var field = documents.getClass().getDeclaredField("previewBusy"); field.setAccessible(true);
        return field.getBoolean(documents);
    }
    private static String previewMessage(Object documents) throws Exception {
        return ui(() -> {
            var field = documents.getClass().getDeclaredField("previewNotice"); field.setAccessible(true);
            var notice = field.get(documents);
            return (String) notice.getClass().getMethod("getMessage").invoke(notice);
        });
    }
    private static Object newest() {
        var history = (JList<?>) named(root(), "quallens.history", false);
        return history == null || history.getModel().getSize() == 0 ? null : history.getModel().getElementAt(0);
    }
    private static String status(Object task) {
        try { return (String) task.getClass().getMethod("getStatus").invoke(task); }
        catch (Exception error) { throw new AssertionError(error); }
    }
    private static void settings() throws Exception {
        // Native Previewer may take focus and hide this tool window; reactivate it before reading title actions.
        ui(() -> { window.show(null); window.activate(null, true); return null; });
        await("displayed settings title action", () -> {
            var button = title(((com.intellij.openapi.wm.ex.ToolWindowEx) window).getDecorator(), "quallens.open-settings");
            if (button == null || !button.isEnabled()) return false;
            mouse(button, new Point(button.getWidth() / 2, button.getHeight() / 2)); return true;
        });
        await("settings page", () -> named(root(), "quallens.settings-tabs", true) != null);
        // The startup host can reparent/hide the tool window between EDT turns.
        // Resolve and act on the same visible tabs in one turn. Tab order: general, models, tools, memory, rules.
        await("settings page and tools tab", () -> {
            var tabs = (JTabbedPane) named(root(), "quallens.settings-tabs", true);
            if (tabs == null || tabs.getWidth() <= 0) return false;
            var bounds = tabs.getBoundsAt(2);
            mouse(tabs, new Point(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2));
            check(tabs.getSelectedIndex() == 2, "tools tab click"); return true;
        });
        // A delayed settings refresh can restore the previously selected tab after the first click.
        // Re-click the visible Tools tab and still require its content before continuing.
        await("tools tab content displayed", () -> {
            if (named(root(), "quallens.settings-environment-check", true) != null) return true;
            var tabs = (JTabbedPane) named(root(), "quallens.settings-tabs", true);
            if (tabs != null && tabs.getWidth() > 0 && tabs.getSelectedIndex() != 2) {
                var bounds = tabs.getBoundsAt(2);
                mouse(tabs, new Point(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2));
            }
            return named(root(), "quallens.settings-environment-check", true) != null;
        });
    }
    private static void terminal(String reason, Object task) throws Exception {
        String requestId = ui(() -> (String) task.getClass().getMethod("getRequestId").invoke(task));
        check(requestId != null && requestId.matches("[a-f0-9-]{36}"), "owned request identity");
        Files.writeString(outputPath.resolve("threads.txt"), "ide-tool-" + requestId + "\n",
            StandardOpenOption.CREATE, StandardOpenOption.APPEND);
        await(reason, () -> !Set.of("queued", "running").contains(status(task)));
        String state = status(task);
        if (!state.equals("completed")) {
            // 失败必须留下任务自身的原因；只报状态无法区分 Bridge 未启动、工具拒绝或环境缺失。
            var message = ui(() -> (String) task.getClass().getMethod("getMessage").invoke(task));
            var result = ui(() -> (com.google.gson.JsonObject) task.getClass().getMethod("getResult").invoke(task));
            Files.writeString(outputPath.resolve("terminal-" + reason.replaceAll("[^a-z0-9]+", "-") + ".txt"),
                "status=" + state + "\nmessage=" + message + "\nresult=" + result + "\n");
        }
        check(state.equals("completed"), reason + ": " + state);
    }
    private static void screenshot(String name) throws Exception {
        screenshot(root(), name);
    }
    private static void screenshot(Component component, String name) throws Exception {
        var image = ui(() -> {
            var result = new java.awt.image.BufferedImage(component.getWidth(), component.getHeight(), java.awt.image.BufferedImage.TYPE_INT_ARGB);
            var graphics = result.createGraphics(); component.paintAll(graphics); graphics.dispose(); return result;
        });
        javax.imageio.ImageIO.write(image, "png", outputPath.resolve(name + ".png").toFile());
    }
    private static JPopupMenu visibleMenu() throws Exception {
        return ui(() -> {
            for (var element : MenuSelectionManager.defaultManager().getSelectedPath())
                if (element instanceof JPopupMenu menu && menu.isShowing()) return menu;
            for (var window : Window.getWindows()) {
                if (!window.isVisible()) continue;
                var found = findPopup(window);
                if (found != null && found.isShowing()) return found;
            }
            return null;
        });
    }
    private static JPopupMenu findPopup(Component component) {
        if (component instanceof JPopupMenu menu) return menu;
        if (component instanceof Container container)
            for (var child : container.getComponents()) {
                var found = findPopup(child);
                if (found != null) return found;
            }
        return null;
    }
    private static JMenuItem menuItem(Container menu, String name) {
        for (var child : menu.getComponents()) {
            if (child instanceof JMenuItem item && name.equals(item.getName())) return item;
            if (child instanceof Container nested) {
                var found = menuItem(nested, name);
                if (found != null) return found;
            }
        }
        return null;
    }
    private static JPopupMenu awaitMenu() throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(15);
        JPopupMenu menu;
        while ((menu = visibleMenu()) == null) {
            check(System.nanoTime() < deadline, "more menu did not open");
            Thread.sleep(100);
        }
        return menu;
    }
    /** 标题栏入口、组件文档唯一入口与更多菜单分组必须由真实宿主点击验证。 */
    private static void entryPoints() throws Exception {
        ui(() -> { window.show(null); window.activate(null, true); return null; });
        awaitFor("knowledge title action", 30,
            () -> title(((com.intellij.openapi.wm.ex.ToolWindowEx) window).getDecorator(), "quallens.open-knowledge") != null);
        ui(() -> {
            var button = title(((com.intellij.openapi.wm.ex.ToolWindowEx) window).getDecorator(), "quallens.open-knowledge");
            mouse(button, new Point(button.getWidth() / 2, button.getHeight() / 2)); return null;
        });
        awaitFor("knowledge page", 30, () -> named(root(), "quallens.knowledge", true) != null);
        awaitFor("knowledge catalog", 90, () -> {
            var list = (JList<?>) named(root(), "quallens.knowledge-entries", true);
            return list != null && list.getModel().getSize() > 0;
        });
        var knowledgeLoading = named(root(), "quallens.knowledge-loading", false);
        check(knowledgeLoading != null && !knowledgeLoading.isVisible(), "knowledge loading state must stop after the catalog loads");
        screenshot("knowledge-entry");
        passed.add("knowledge: title action opens the catalog directly");

        awaitFor("documents title action", 30,
            () -> title(((com.intellij.openapi.wm.ex.ToolWindowEx) window).getDecorator(), "quallens.open-documents") != null);
        ui(() -> {
            var button = title(((com.intellij.openapi.wm.ex.ToolWindowEx) window).getDecorator(), "quallens.open-documents");
            mouse(button, new Point(button.getWidth() / 2, button.getHeight() / 2)); return null;
        });
        awaitFor("component usage page", 30, () -> named(root(), "quallens.docs-scroll", true) != null);
        click("quallens.docs-full");
        awaitFor("full documents page", 30, () -> named(root(), "quallens.document-scroll", true) != null);
        screenshot("documents-full");
        passed.add("documents: one title entry; full docs opened from the page");

        ui(() -> {
            var button = title(((com.intellij.openapi.wm.ex.ToolWindowEx) window).getDecorator(), "quallens.more");
            mouse(button, new Point(button.getWidth() / 2, button.getHeight() / 2)); return null;
        });
        var menu = awaitMenu();
        for (String id : new String[]{"quallens.more-tools", "quallens.more-evolution", "quallens.context",
            "quallens.integration", "quallens.build", "quallens.integration-remove", "quallens.integration-recover",
            "quallens.sync", "quallens.bundle", "quallens.current-result", "quallens.reconnect"})
            check(menuItem(menu, id) != null, "missing more-menu item: " + id);
        check(menuItem(menu, "quallens.more-knowledge") == null, "legacy knowledge menu item must be removed");
        check(menuItem(menu, "quallens.documents-advanced") == null, "legacy full-docs menu item must be removed");
        long groups = Arrays.stream(menu.getComponents()).filter(child -> child instanceof JMenuItem item && !item.isEnabled()).count();
        check(groups == 3, "more menu must show three group headers: " + groups);
        screenshot(menu, "more-menu");
        ui(() -> {
            ((JMenuItem) menuItem(menu, "quallens.more-tools")).doClick(0);
            MenuSelectionManager.defaultManager().clearSelectedPath(); return null;
        });
        awaitFor("analysis tools page", 30, () -> named(root(), "quallens.runtime-tools", true) != null);
        screenshot("tools-from-menu");
        passed.add("menu: view/integration/session groups; legacy knowledge/docs entries removed");

        ui(() -> {
            window.activate(null, true);
            var button = title(((com.intellij.openapi.wm.ex.ToolWindowEx) window).getDecorator(), "quallens.more");
            mouse(button, new Point(button.getWidth() / 2, button.getHeight() / 2)); return null;
        });
        var evolutionMenu = awaitMenu();
        ui(() -> {
            ((JMenuItem) menuItem(evolutionMenu, "quallens.more-evolution")).doClick(0);
            MenuSelectionManager.defaultManager().clearSelectedPath(); return null;
        });
        awaitFor("evolution page", 30, () -> named(root(), "quallens.evolution", true) != null);
        screenshot("evolution");
        passed.add("menu: improvement candidates opens from the view group");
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
            var pendingClass = Class.forName("io.quallens.bridge.BridgeRequest", true, root().getClass().getClassLoader());
            for (String destination : new String[]{"showSettings", "showDocuments", "newTask", "showHistory"}) {
                controller.getClass().getMethod("settingsTool", String.class).invoke(controller, "runtime-tools");
                var future = new CompletableFuture<com.google.gson.JsonObject>();
                String id = UUID.randomUUID().toString();
                var cursorClass = Class.forName("io.quallens.bridge.Protocol$EventCursor", true, root().getClass().getClassLoader());
                var cursor = cursorClass.getConstructors()[0].newInstance(id, new com.google.gson.JsonObject());
                pendingField.set(pages, pendingClass.getConstructors()[0].newInstance(id, future, cursor));
                controller.getClass().getMethod(destination).invoke(controller);
                check(pendingField.get(pages) == null, "page read survives " + destination);
            }
            return null;
        });
        passed.add("navigation: settings/docs/new/history immediately discard pending page reads");
    }
    /**
     * 动态附加可能早于 IDE 应用对象创建；此时 ProjectManager 与服务均为 null。
     * 以“应用存在、未释放、ProjectManager 已注册”为就绪条件，超时报告真实状态，
     * 而不是让首次轮询抛 NPE。
     */
    private static boolean applicationReady() {
        var application = com.intellij.openapi.application.ApplicationManager.getApplication();
        if (application == null || application.isDisposed()) return false;
        try {
            return ProjectManager.getInstance() != null;
        } catch (RuntimeException unavailable) {
            return false;
        }
    }
    private static void awaitApplication() throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(180);
        while (!applicationReady()) {
            if (System.nanoTime() > deadline)
                throw new AssertionError("application not ready: created=" +
                    (com.intellij.openapi.application.ApplicationManager.getApplication() != null));
            Thread.sleep(100);
        }
    }
    private static void verify(String[] args) throws Exception {
        outputPath = Path.of(args[0]);
        awaitApplication();
        Path config = Path.of(args[1]).toRealPath(), projectPath = Path.of(args[2]).toRealPath();
        check(config.equals(Path.of(PathManager.getConfigPath()).toRealPath()), "wrong IDE config");
        check(config.getFileName().toString().equals("config") && config.getParent().getFileName().toString().startsWith("quallens-tools-host-"),
            "isolated IDE required; personal configuration is forbidden");
        check(projectPath.endsWith("packages/QualLensDebugKit"), "only the registered project is allowed");
        await("project", () -> Arrays.stream(ProjectManager.getInstance().getOpenProjects()).anyMatch(p -> projectPath.toString().equals(p.getBasePath())));
        await("project startup activities", () -> Arrays.stream(ProjectManager.getInstance().getOpenProjects())
            .filter(p -> projectPath.toString().equals(p.getBasePath()))
            .anyMatch(p -> p.isInitialized() && com.intellij.openapi.startup.StartupManager.getInstance(p).postStartupActivityPassed()));
        await("QualLens tool window registration", () -> {
            var project = Arrays.stream(ProjectManager.getInstance().getOpenProjects()).filter(p -> projectPath.toString().equals(p.getBasePath())).findFirst().orElseThrow();
            return ToolWindowManager.getInstance(project).getToolWindow("QualLens") != null;
        });
        window = ui(() -> {
            var project = Arrays.stream(ProjectManager.getInstance().getOpenProjects()).filter(p -> projectPath.toString().equals(p.getBasePath())).findFirst().orElseThrow();
            return ToolWindowManager.getInstance(project).getToolWindow("QualLens");
        });
        // DevEco 261 new UI can leave a tool window selected but not expanded when shown
        // without activation; activate is required before the displayed-workbench check.
        // Select content 0 explicitly: a hidden secondary content otherwise keeps root() invisible.
        ui(() -> {
            window.activate(null, true);
            var contents = window.getContentManager();
            if (contents.getContentCount() > 0) contents.setSelectedContent(contents.getContent(0), true);
            return null;
        });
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
            click("quallens.settings-environment-check");
            await("new dependency task", () -> newest() != previous);
            terminal("dependency details", ui(HostToolsCheck::newest));
            settings();
            click("quallens.settings-runtime-tools");
            await("runtime tools", () -> named(root(), "quallens.tool-choice", true) != null);
            // Status is now grouped under supporting tools; the default group contains diagnostics.
            ui(() -> {
                ((JComboBox<?>) named(root(), "quallens.tool-group", true)).setSelectedIndex(2);
                check(((JComboBox<?>) named(root(), "quallens.tool-choice", true)).getSelectedIndex() == 0, "status form"); return null;
            });
            Object before = ui(HostToolsCheck::newest);
            await("runtime tool run enabled", () -> {
                var run = named(root(), "quallens.tool-run", false);
                return run instanceof AbstractButton button && button.isEnabled();
            });
            ui(() -> {
                var run = named(root(), "quallens.tool-run", false);
                if (run instanceof JComponent component) component.scrollRectToVisible(new Rectangle(0, 0, 1, 1));
                ((AbstractButton) run).doClick(); return null;
            });
            await("new analyzer task", () -> newest() != before);
            terminal("analyzer status", ui(HostToolsCheck::newest));
            passed.add("round-" + (round + 1) + ": settings/tools/dependencies/analyzers/current-content-clicks");
        }
        settings(); click("quallens.settings-runtime-tools");
        ui(() -> {
            ((JComboBox<?>) named(root(), "quallens.tool-group", true)).setSelectedIndex(1);
            ((JComboBox<?>) named(root(), "quallens.tool-choice", true)).setSelectedIndex(4);
            return null;
        });
        Object beforeGovernance = ui(HostToolsCheck::newest);
        await("governance run enabled", () -> named(root(), "quallens.tool-run", true).isEnabled());
        click("quallens.tool-run");
        // 大型验证夹具让治理任务显著变重；宿主回归仍要求真实终态，不缩短范围或伪造完成。
        awaitFor("new governance task", 300, () -> newest() != beforeGovernance);
        var governance = ui(HostToolsCheck::newest);
        String governanceId = ui(() -> (String) governance.getClass().getMethod("getRequestId").invoke(governance));
        Files.writeString(outputPath.resolve("threads.txt"), "ide-tool-" + governanceId + "\n", StandardOpenOption.APPEND);
        awaitFor("governance completion", 300, () -> !Set.of("queued", "running").contains(status(governance)));
        check(Set.of("completed", "incomplete").contains(status(governance)), "governance must return a usable report");
        // Tool-launched governance opens the shared full report page directly; the check-result
        // entry is only present when the task is opened from the check flow.
        if (named(root(), "quallens.check-full-report", true) != null) click("quallens.check-full-report");
        await("governance full report", () -> named(root(), "quallens.reader", true) != null);
        ui(() -> {
            var report = (JEditorPane) named(root(), "quallens.reader", true);
            check(report != null && !report.getText().contains("&quot;schemaVersion&quot;"), "report is readable without protocol JSON");
            return null;
        });
        click("quallens.show-evidence");
        ui(() -> {
            check(((JEditorPane) named(root(), "quallens.reader", true)).getText().contains("schemaVersion"), "technical details retain the source report");
            return null;
        });
        click("quallens.show-result");
        screenshot("governance");
        passed.add("governance: real project/terminal status/readable report/technical details");
        ui(() -> {
            var controller = field(root(), "controller");
            controller.getClass().getMethod("showHistory").invoke(controller);
            return null;
        });
        await("history drawer displayed", () -> named(root(), "quallens.history-search", true) != null);
        ui(() -> {
            var search = (JTextField) named(root(), "quallens.history-search", true);
            check(search != null, "history search is available");
            var history = (JList<?>) named(root(), "quallens.history", true);
            int all = history.getModel().getSize();
            search.setText("no-matching-task-274610");
            check(history.getModel().getSize() == 0, "history search filters non-matching tasks");
            search.setText("");
            check(history.getModel().getSize() == all && all >= 7, "clearing search restores history");
            return null;
        });
        passed.add("history: search/clear preserve original tasks");
        docsPreview(projectPath);
        entryPoints();
        settings(); click("quallens.settings-runtime-tools");
        ui(() -> { ((JComboBox<?>) named(root(), "quallens.tool-group", true)).setSelectedIndex(0); return null; });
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
        }, "quallens-host-tools-check").start();
    }
    public static void main(String[] args) throws Exception {
        check(args.length == 4, "PID OUTPUT CONFIG PROJECT");
        Path output = Path.of(args[1]); Files.createDirectories(output);
        check(!Files.exists(output.resolve("result.txt")), "fresh output required");
        var vm = VirtualMachine.attach(args[0]);
        try { vm.loadAgent(Path.of(HostToolsCheck.class.getProtectionDomain().getCodeSource().getLocation().toURI()).toString(),
            Base64.getEncoder().encodeToString(String.join("\n", Arrays.copyOfRange(args, 1, args.length)).getBytes(java.nio.charset.StandardCharsets.UTF_8))); }
        finally { vm.detach(); }
        long deadline = System.nanoTime() + TimeUnit.MINUTES.toNanos(12);
        while (!Files.exists(output.resolve("result.txt"))) { check(System.nanoTime() < deadline, "host deadline"); Thread.sleep(200); }
        String result = Files.readString(output.resolve("result.txt")); System.out.println(result);
        check(result.startsWith("PASS\n"), "displayed tools regression failed");
    }
}
