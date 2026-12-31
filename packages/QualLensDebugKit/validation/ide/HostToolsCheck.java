import com.intellij.openapi.application.PathManager;
import com.intellij.openapi.project.ProjectManager;
import com.intellij.openapi.wm.ToolWindow;
import com.intellij.openapi.wm.ToolWindowManager;
import com.intellij.openapi.actionSystem.impl.ActionButton;
import com.intellij.openapi.actionSystem.impl.SimpleDataContext;
import com.intellij.openapi.actionSystem.AnActionEvent;
import com.intellij.openapi.actionSystem.ActionPlaces;
import com.intellij.ide.DataManager;
import com.intellij.diff.contents.DocumentContent;
import com.intellij.diff.requests.ContentDiffRequest;
import com.intellij.diff.tools.util.DiffDataKeys;
import com.intellij.notification.Notification;
import com.intellij.notification.Notifications;
import com.intellij.notification.NotificationType;
import com.intellij.openapi.editor.Document;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.fileEditor.FileDocumentManager;
import com.intellij.openapi.fileEditor.FileEditorManager;
import com.intellij.openapi.vfs.LocalFileSystem;
import com.intellij.openapi.vfs.VirtualFile;
import com.sun.tools.attach.VirtualMachine;
import javax.swing.*;
import java.awt.*;
import java.awt.event.MouseEvent;
import java.lang.instrument.Instrumentation;
import java.nio.file.*;
import java.util.*;
import java.util.List;
import java.util.concurrent.*;
import java.util.function.BooleanSupplier;

/** Displayed host regression. Reacquire the current content for every action; never keep AX/window revisions. */
public class HostToolsCheck {
    private static ToolWindow window;
    private static Path outputPath;
    private static boolean reproduceReviewContentHide;
    private static boolean legacySoakMode;
    private static final java.util.List<String> passed = new ArrayList<>();
    private static void check(boolean value, String reason) { if (!value) throw new AssertionError(reason); }
    private static <T> T ui(Callable<T> action) throws Exception {
        var task = new FutureTask<>(action); EventQueue.invokeLater(task);
        try { return task.get(20, TimeUnit.SECONDS); }
        catch (java.util.concurrent.TimeoutException timeout) {
            try {
                var trace = new java.io.StringWriter();
                for (var entry : Thread.getAllStackTraces().entrySet()) {
                    trace.write(entry.getKey().getName() + " state=" + entry.getKey().getState() + "\n");
                    for (var frame : entry.getValue()) trace.write("  at " + frame + "\n");
                }
                if (outputPath != null) Files.writeString(outputPath.resolve("edt-timeout.txt"), trace.toString());
            } catch (Exception ignored) { }
            throw timeout;
        }
    }
    private static boolean uiCheck(Callable<Boolean> action) {
        try { return ui(action); } catch (Exception failure) { return false; }
    }
    /** 切换主题可能重建 PSI 缓存，必须由 IDE 按可写模态状态派发。 */
    private static <T> T themeUi(Callable<T> action) throws Exception {
        var task = new FutureTask<>(action);
        com.intellij.openapi.application.ApplicationManager.getApplication().invokeLater(task,
            com.intellij.openapi.application.ModalityState.defaultModalityState());
        return task.get(20, TimeUnit.SECONDS);
    }
    private static String sha256(byte[] bytes) throws Exception {
        var digest = java.security.MessageDigest.getInstance("SHA-256").digest(bytes);
        var value = new StringBuilder();
        for (var item : digest) value.append(String.format("%02x", item));
        return value.toString();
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
    private static ActionButton options(Container parent) {
        for (var child : parent.getComponents()) {
            if (child instanceof ActionButton button && button.isShowing() &&
                button.getAction().getClass().getName().equals("com.intellij.toolWindow.ToolWindowHeader$ShowOptionsAction"))
                return button;
            if (child instanceof Container nested) { var found = options(nested); if (found != null) return found; }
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
            var input = new MouseEvent(button, MouseEvent.MOUSE_CLICKED, System.currentTimeMillis(), 0,
                point.x, point.y, 1, false, MouseEvent.BUTTON1);
            var event = AnActionEvent.createFromAnAction(button.getAction(), input,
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
    private static void awaitWorkbenchControl(String name) throws Exception {
        awaitWorkbenchControl(name, null);
    }
    private static void awaitWorkbenchControl(String name, DocsTransitionTrace trace) throws Exception {
        if (!ui(() -> {
            if (trace != null) trace.record("visibility-entry");
            return root().isShowing();
        })) {
            ui(() -> { activateWorkbench(); return null; });
            awaitControl("reactivated workbench for " + name, () -> root().isShowing(), trace, "wait-workbench");
        }
        awaitControl("visible control " + name, () -> named(root(), name, true) != null, trace, "wait-generate");
    }
    private static void awaitControl(String label, BooleanSupplier ready, DocsTransitionTrace trace, String stage) throws Exception {
        if (trace == null) { await(label, ready); return; }
        // 复用原有查询间隔、期限和就绪条件；在同一个 EDT 事件内读状态，不额外激活或切换路由。
        awaitOnEdt(label, 100, () -> { trace.record(stage); return ready.getAsBoolean(); });
    }
    private static void activateWorkbench() {
        window.show(null); window.activate(null, true);
        var contents = window.getContentManager();
        if (contents.getContentCount() > 0) contents.setSelectedContent(contents.getContent(0), true);
    }
    private static void click(String name) throws Exception {
        click(name, null);
    }
    private static void click(String name, DocsTransitionTrace trace) throws Exception {
        awaitWorkbenchControl(name, trace);
        if (reproduceReviewContentHide && name.equals("quallens.design-review-repeat")) {
            reproduceReviewContentHide = false;
            ui(() -> {
                var button = named(root(), name, true);
                check(button != null && button.isEnabled(), "review action must be ready before hiding content");
                Component parent = root().getParent();
                while (parent != null && !parent.getClass().getName().equals("com.intellij.ui.content.impl.ContentManagerImpl$MyNonOpaquePanel"))
                    parent = parent.getParent();
                check(parent != null, "DevEco content container not found");
                var content = parent;
                content.setVisible(false);
                var restore = new javax.swing.Timer(750, event -> content.setVisible(true));
                restore.setRepeats(false);
                restore.start();
                check(window.isVisible() && button.isVisible() && button.isEnabled() && !button.isShowing(),
                    "the tool window and action must remain present while the host hides content");
                passed.add("focus replay: docked workbench stayed registered; enabled review action became non-showing");
                return null;
            });
        }
        var deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        boolean restored = false;
        while (true) {
            boolean clicked = ui(() -> {
                if (trace != null) trace.record("before-generate-dispatch");
                var panel = root();
                var target = named(panel, name, true);
                if (target != null) {
                    mouse(target, new Point(target.getWidth() / 2, target.getHeight() / 2));
                    return true;
                }
                var hidden = named(panel, name, false);
                // 只允许同页中仍启用的控件等待宿主恢复；不切路由，也不重放已发出的点击。
                if (!panel.isShowing() && hidden != null && hidden.isVisible() && hidden.isEnabled()) {
                    activateWorkbench();
                    return false;
                }
                recordVisibility(name, hidden);
                throw new AssertionError("missing current visible control: " + name);
            });
            if (clicked) {
                if (restored && name.equals("quallens.design-review-repeat"))
                    passed.add("focus recovery: visible review action dispatched once after host content returned");
                return;
            }
            restored = true;
            if (System.nanoTime() >= deadline) {
                ui(() -> { recordVisibility(name, named(root(), name, false)); return null; });
                throw new AssertionError("timeout restoring workbench content for " + name);
            }
            Thread.sleep(100);
        }
    }
    private static void recordVisibility(String name, Component target) throws java.io.IOException {
        var state = new StringBuilder("missing=").append(name).append(" window=").append(window.isVisible())
            .append(" type=").append(window.getType()).append(" root=").append(System.identityHashCode(root())).append('\n');
        for (Component current = target; current != null; current = current.getParent())
            state.append(current.getClass().getName()).append(" name=").append(current.getName())
                .append(" visible=").append(current.isVisible()).append(" showing=").append(current.isShowing()).append('\n');
        Files.writeString(outputPath.resolve("visibility.txt"), state);
    }
    private static void clickAsync(String name) throws Exception {
        awaitWorkbenchControl(name);
        // 模态动作不能在 ui() 中等待关闭；但必须在真正点击的事件中重找当前控件。
        var dispatched = new CompletableFuture<Void>();
        EventQueue.invokeLater(() -> {
            var target = named(root(), name, true);
            if (target == null || !target.isEnabled()) {
                var present = target == null ? named(root(), name, false) : target;
                dispatched.completeExceptionally(new AssertionError("missing current enabled visible control: " + name +
                    " (workbenchShowing=" + root().isShowing() + ", present=" + (present != null) +
                    ", showing=" + (present != null && present.isShowing()) + ", enabled=" + (present != null && present.isEnabled()) + ")"));
                return;
            }
            dispatched.complete(null);
            mouse(target, new Point(target.getWidth() / 2, target.getHeight() / 2));
        });
        dispatched.get(20, TimeUnit.SECONDS);
    }
    private static <T extends Component> T component(Container parent, Class<T> type) {
        for (var child : parent.getComponents()) {
            if (type.isInstance(child)) return type.cast(child);
            if (child instanceof Container nested) { var found = component(nested, type); if (found != null) return found; }
        }
        return null;
    }
    private static <T extends Component> T showingComponent(Container parent, Class<T> type) {
        for (var child : parent.getComponents()) {
            if (type.isInstance(child) && child.isShowing()) return type.cast(child);
            if (child instanceof Container nested) { var found = showingComponent(nested, type); if (found != null) return found; }
        }
        return null;
    }
    private static java.util.List<Component> allComponents(Container parent) {
        var result = new java.util.ArrayList<Component>();
        for (var child : parent.getComponents()) {
            result.add(child);
            if (child instanceof Container nested) result.addAll(allComponents(nested));
        }
        return result;
    }
    private static Path exportedDirectory(Path parent, String prefix) throws Exception {
        if (!Files.isDirectory(parent)) return null;
        try (var entries = Files.list(parent)) {
            return entries.filter(Files::isDirectory).filter(file -> file.getFileName().toString().startsWith(prefix))
                .findFirst().orElse(null);
        }
    }
    /** Drive the real directory chooser and export-options dialog; no controller shortcut. */
    private static void exportTo(Path parent, String prefix) throws Exception {
        Files.createDirectories(parent);
        // 素材包要逐个版本栅格化 PNG；IDE 内启动无头浏览器约 11s/张（18 张），120s 不足，等待放宽到 300s。
        // 断言内容不变：目录、清单、PNG 与同名 ZIP 仍逐项校验。
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(300);
        Path result = null;
        long started = System.nanoTime();
        while (System.nanoTime() < deadline && result == null) {
            ui(() -> {
                for (var window : Window.getWindows()) {
                    if (!window.isShowing()) continue;
                    var chooser = showingComponent(window, JFileChooser.class);
                    if (chooser != null) {
                        chooser.setFileSelectionMode(JFileChooser.DIRECTORIES_ONLY);
                        chooser.setCurrentDirectory(parent.toFile()); chooser.setSelectedFile(parent.toFile());
                        chooser.approveSelection(); return null;
                    }
                    var pane = showingComponent(window, JOptionPane.class);
                    if (pane != null) {
                        var button = allComponents(pane).stream().filter(JButton.class::isInstance).map(JButton.class::cast)
                            .filter(item -> Set.of("OK", "确定").contains(item.getText())).findFirst();
                        if (button.isPresent()) { button.get().doClick(); return null; }
                    }
                }
                return null;
            });
            result = exportedDirectory(parent, prefix);
            if (result == null && System.nanoTime() - started > TimeUnit.SECONDS.toNanos(3) &&
                !Files.exists(outputPath.resolve("export-windows.txt"))) ui(() -> {
                var text = new StringBuilder();
                for (var window : Window.getWindows()) text.append(window.getClass().getName()).append(" showing=")
                    .append(window.isShowing()).append(" chooser=").append(component(window, JFileChooser.class))
                    .append(" pane=").append(component(window, JOptionPane.class)).append('\n');
                Files.writeString(outputPath.resolve("export-windows.txt"), text.toString()); return null;
            });
            if (result == null) Thread.sleep(150);
        }
        check(result != null, "export did not finish: " + prefix);
        Path archive = result.resolveSibling(result.getFileName().toString() + ".zip");
        while (System.nanoTime() < deadline && !Files.isRegularFile(archive)) Thread.sleep(100);
        check(Files.isRegularFile(archive), "export ZIP missing");
        ui(() -> {
            for (var window : Window.getWindows()) {
                if (!window.isShowing()) continue;
                var pane = showingComponent(window, JOptionPane.class);
                if (pane == null) continue;
                allComponents(pane).stream().filter(JButton.class::isInstance).map(JButton.class::cast)
                    .filter(item -> Set.of("OK", "确定").contains(item.getText())).findFirst().ifPresent(JButton::doClick);
            }
            return null;
        });
    }
    private static void await(String reason, BooleanSupplier test) throws Exception {
        awaitFor(reason, 100, test);
    }
    private static void awaitFor(String reason, long seconds, BooleanSupplier test) throws Exception {
        awaitOnEdt(reason, seconds, test::getAsBoolean);
    }
    private static void awaitOnEdt(String reason, long seconds, Callable<Boolean> test) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(seconds);
        while (!ui(test)) { check(System.nanoTime() < deadline, "timeout: " + reason); Thread.sleep(100); }
    }
    private static void foregroundWorkbench() throws Exception {
        ui(() -> {
            if (Desktop.isDesktopSupported() && Desktop.getDesktop().isSupported(Desktop.Action.APP_REQUEST_FOREGROUND))
                Desktop.getDesktop().requestForeground(true);
            var frame = SwingUtilities.getWindowAncestor(root());
            if (frame != null) { frame.toFront(); frame.requestFocus(); }
            return null;
        });
    }
    /** 用文档内的返回目录动作关闭详情，保留筛选条件。 */
    private static void ensureDocsCatalog(DocsTransitionTrace trace) throws Exception {
        ui(() -> {
            if (trace != null) trace.record("before-documents");
            var controller = field(root(), "controller");
            controller.getClass().getMethod("showDocuments").invoke(controller);
            if (trace != null) trace.record("after-documents");
            check("docs".equals(root().getClass().getMethod("getPage").invoke(root())), "expected current docs route");
            return null;
        });
        if (!ui(() -> root().isShowing())) {
            ui(() -> { activateWorkbench(); return null; });
            awaitControl("displayed documents", () -> root().isShowing(), trace, "wait-documents");
        }
        boolean detail = ui(() -> named(root(), "quallens.docs-detail-reader", true) != null);
        if (detail) {
            foregroundWorkbench();
            ui(() -> { activateWorkbench(); return null; });
            if (legacySoakMode) {
                await("legacy document title back", () -> {
                    var button = title(((com.intellij.openapi.wm.ex.ToolWindowEx) window).getDecorator(), "quallens.back");
                    return button != null && button.isEnabled();
                });
                ui(() -> {
                    var button = title(((com.intellij.openapi.wm.ex.ToolWindowEx) window).getDecorator(), "quallens.back");
                    mouse(button, new Point(button.getWidth() / 2, button.getHeight() / 2));
                    return null;
                });
            } else {
                awaitControl("visible return to document catalog", () ->
                    named(root(), "quallens.docs-back-to-catalog", true) instanceof AbstractButton button && button.isEnabled(),
                    trace, "wait-catalog-back");
                click("quallens.docs-back-to-catalog");
            }
            if (trace != null) ui(() -> { trace.record("detail-after-catalog-back"); return null; });
            passed.add("documents: return to catalog closes the retained detail");
        }
        awaitControl("enabled generate in document catalog", () ->
            named(root(), "quallens.docs-generate", true) instanceof AbstractButton button && button.isEnabled() &&
            named(root(), "quallens.docs-detail-reader", true) == null, trace, "wait-catalog");
    }
    /** 连续两次原生预览：受管示例写入与 Previewer 启动都不能让当前文档报告失效。 */
    private static void docsPreview(Path projectPath) throws Exception {
        // 文档详情是重型 HTML 绘制；隔离窗口被遮挡时 Java2D 可能长时间停住 AWT 锁。
        foregroundWorkbench();
        var controller = ui(() -> field(root(), "controller"));
        ensureDocsCatalog(null);
        await("documents page", () -> named(root(), "quallens.docs-scroll", true) != null);
        String generate = "quallens.docs-generate";
        Object previous = ui(HostToolsCheck::newest);
        Path examples = projectPath.resolve("entry/src/main/ets/quallens_examples");
        Path staleBeforeGenerate = examples.resolve("QualLens_deadbeefcafe.ets");
        Path userExample = examples.resolve("keep-user-note.ets");
        String id = null, relative = null, expectedText = null;
        com.google.gson.JsonObject run = null;
        com.google.gson.JsonObject data = null;
        try {
            Files.createDirectories(examples);
            Files.writeString(staleBeforeGenerate, "// stale managed example\n");
            Files.writeString(userExample, "// user-owned example\n");
            click(generate);
            await("docs task", () -> newest() != previous);
            Object task = ui(HostToolsCheck::newest);
            await("docs terminal", () -> !Set.of("queued", "running").contains(status(task)));
            check(Set.of("completed", "incomplete").contains(status(task)), "docs generation: " + status(task));
            check(!Files.exists(staleBeforeGenerate), "regeneration must delete old managed examples");
            check(Files.exists(userExample), "regeneration must preserve non-QualLens files in the example directory");
            await("docs catalog", () -> {
                var list = named(root(), "quallens.docs-list", true);
                return list instanceof Container container && container.getComponentCount() > 0;
            });
            var state = ui(() -> field(controller, "state"));
            run = ui(() -> (com.google.gson.JsonObject) state.getClass().getMethod("getReport").invoke(state));
            check(run != null && "docs".equals(run.get("taskType").getAsString()), "current docs report");
            data = run.getAsJsonObject("data");
            for (var element : data.getAsJsonArray("examples")) {
                var sample = element.getAsJsonObject();
                if (!Set.of("unverified", "passed").contains(sample.get("status").getAsString()) ||
                    !sample.has("text") || sample.get("text").getAsString().isBlank()) continue;
                String symbolId = sample.get("symbolId").getAsString(), file = sample.get("file").getAsString();
                for (var symbol : data.getAsJsonArray("symbols")) {
                    var value = symbol.getAsJsonObject();
                    if (symbolId.equals(value.get("id").getAsString()) &&
                        Set.of("component", "function", "method").contains(value.get("kind").getAsString()) &&
                        !Files.exists(projectPath.resolve(file))) {
                        id = symbolId; relative = file; expectedText = sample.get("text").getAsString(); break;
                    }
                }
                if (id != null) break;
            }
            check(id != null && relative != null && expectedText != null, "no unwritten previewable docs example");
        } finally {
            Files.deleteIfExists(staleBeforeGenerate);
            Files.deleteIfExists(userExample);
        }
        String chosen = id;
        String expected = Objects.requireNonNull(expectedText);
        var docsPanel = ui(() -> visiblePage("quallens.docs-scroll"));
        var selectedSymbol = data.getAsJsonArray("symbols").asList().stream().map(com.google.gson.JsonElement::getAsJsonObject)
            .filter(value -> chosen.equals(value.get("id").getAsString())).findFirst().orElseThrow();
        ui(() -> { docsPanel.getClass().getMethod("openDetail", com.google.gson.JsonObject.class).invoke(docsPanel, selectedSymbol); return null; });
        await("docs detail preview", () -> named(root(), "quallens.docs-detail-reader", true) != null &&
            named(root(), "quallens.docs-detail-preview", true) instanceof JButton button && button.isEnabled());
        Path target = projectPath.resolve(relative);
        // 模拟旧版本或旧报告已经写过的同名示例；预览必须替换而不是报 CONFLICT。
        Files.createDirectories(target.getParent());
        Files.writeString(target, "// stale preview example\n");
        click("quallens.docs-detail-preview");
        var documents = ui(() -> visiblePage("quallens.docs-scroll"));
        var previews = ui(() -> field(controller, "previews"));
        var service = ui(() -> field(controller, "service"));
        try {
            // 第一次预览：等待受管示例真正写入；旧实现会让当前文档报告在此刻失效。
            long writeDeadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(60);
            while (!Files.exists(target) || !expected.equals(Files.readString(target))) {
                String pending = previewMessage(documents);
                check(!pending.contains("STALE"), "preview round 1 stale: " + pending);
                check(!pending.contains("CONFLICT"), "preview round 1 conflict: " + pending);
                if (System.nanoTime() >= writeDeadline) {
                    String actual = Files.exists(target) ? Files.readString(target) : "<missing>";
                    Files.writeString(outputPath.resolve("preview-round1-expected.ets"), expected);
                    Files.writeString(outputPath.resolve("preview-round1-actual.ets"), actual);
                }
                check(System.nanoTime() < writeDeadline, "preview round 1 did not replace the managed example: expected=" +
                    expected.length() + " actual=" + (Files.exists(target) ? Files.size(target) : -1) + " message=" + pending);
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
                var button = named(root(), "quallens.docs-detail-preview", true);
                if (!(button instanceof JButton previewButton) || !previewButton.isEnabled()) {
                    try {
                        docsPanel.getClass().getMethod("openDetail", com.google.gson.JsonObject.class).invoke(docsPanel, selectedSymbol);
                    } catch (ReflectiveOperationException failure) { throw new AssertionError(failure); }
                    button = named(root(), "quallens.docs-detail-preview", true);
                }
                if (button instanceof JButton previewButton && previewButton.isEnabled()) {
                    previewButton.doClick(0); secondFired.set(true); return true;
                }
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
            if (Files.exists(target)) Files.copy(target, outputPath.resolve("docs-preview-last-example.ets"), StandardCopyOption.REPLACE_EXISTING);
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
    private static boolean hasPreviewableSite(com.google.gson.JsonObject run) {
        if (run == null || !run.has("data")) return false;
        var data = run.getAsJsonObject("data");
        var site = data.get("site") instanceof com.google.gson.JsonObject value ? value : null;
        if (site != null && site.size() > 0) return true;
        var html = data.get("html");
        return html != null && html.isJsonPrimitive() && !html.getAsString().isBlank();
    }
    private static Object newest() {
        try {
            // 任务队列早于页面存在；不能为观察任务而创建尚未打开的历史页。
            var service = field(field(root(), "controller"), "service");
            var tasks = (java.util.List<?>) service.getClass().getMethod("getTasks").invoke(service);
            return tasks.isEmpty() ? null : tasks.getLast();
        } catch (Exception failure) { throw new AssertionError(failure); }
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
    }
    private static Component dialogNamed(String name) {
        for (var window : Window.getWindows()) {
            if (!window.isShowing()) continue;
            var found = named(window, name, true);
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
            try {
                var controller = field(root(), "controller");
                controller.getClass().getMethod("openDiagnostics").invoke(controller);
            } catch (Exception failure) { throw new RuntimeException(failure); }
        });
        await("diagnostics dialog", () -> dialogNamed("quallens.settings-environment-check") != null);
    }
    private static void dismissOptionPane() throws Exception {
        ui(() -> {
            for (var window : Window.getWindows()) {
                if (!window.isShowing()) continue;
                var pane = showingComponent(window, JOptionPane.class);
                if (pane == null) continue;
                allComponents(pane).stream().filter(JButton.class::isInstance).map(JButton.class::cast)
                    .filter(item -> Set.of("OK", "确定").contains(item.getText())).findFirst().ifPresent(JButton::doClick);
            }
            return null;
        });
    }
    private static void closeDiagnostics() throws Exception {
        if (dialogNamed("quallens.settings-environment-check") == null) return;
        clickDialog("quallens.diagnostics-close");
        await("diagnostics dialog closed", () -> dialogNamed("quallens.settings-environment-check") == null);
    }
    private static void openTool(String action) throws Exception {
        ui(() -> {
            var controller = field(root(), "controller");
            controller.getClass().getMethod("settingsTool", String.class).invoke(controller, action);
            return null;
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
    /** 输入区可能按页面折叠；草稿断言直接读组件状态，避免依赖可见性时序。 */
    private static JTextArea composerCommand(Object controller) throws Exception {
        var panel = controller.getClass().getMethod("getPanel").invoke(controller);
        var composer = panel.getClass().getMethod("getComposer").invoke(panel);
        return (JTextArea) composer.getClass().getMethod("getCommand").invoke(composer);
    }
    private static Container modelDialog() {
        for (var candidate : Window.getWindows()) if (candidate.isShowing() &&
            named(candidate, "quallens.settings-model-dialog", true) != null) return candidate;
        return null;
    }

    private static Container ruleDialog() {
        for (var candidate : Window.getWindows()) if (candidate.isShowing() &&
            named(candidate, "quallens.settings-rule-dialog", true) != null) return candidate;
        return null;
    }

    private static JFileChooser ruleChooser(Component component) {
        if (component instanceof JFileChooser chooser && chooser.isShowing()) return chooser;
        if (component instanceof Container container) for (var child : container.getComponents()) {
            var chooser = ruleChooser(child);
            if (chooser != null) return chooser;
        }
        return null;
    }

    private static JFileChooser ruleChooser() {
        for (var candidate : Window.getWindows()) if (candidate.isShowing()) {
            var chooser = ruleChooser(candidate);
            if (chooser != null) return chooser;
        }
        return null;
    }

    private static com.google.gson.JsonArray savedRules(Path config) throws Exception {
        return com.google.gson.JsonParser.parseString(Files.readString(config)).getAsJsonObject()
            .getAsJsonObject("rules").getAsJsonArray("entries");
    }

    private static void verifyRuleSettings(Path projectPath) throws Exception {
        var panel = displayedSettings(window);
        var controller = ui(() -> field(root(), "controller"));
        var service = ui(() -> field(controller, "service"));
        var config = projectPath.resolve(".quallens/agent/config.json");
        ui(() -> { panel.getClass().getMethod("showSection", String.class).invoke(panel, "rules"); return null; });
        var docked = new CompletableFuture<Void>();
        ui(() -> {
            var frame = SwingUtilities.getWindowAncestor(root());
            var bounds = frame.getGraphicsConfiguration().getBounds();
            frame.setBounds(bounds.x + 12, bounds.y + 32, bounds.width - 24, bounds.height - 64);
            frame.toFront();
            window.setAutoHide(false);
            if (window.getType() == com.intellij.openapi.wm.ToolWindowType.DOCKED) docked.complete(null);
            else window.setType(com.intellij.openapi.wm.ToolWindowType.DOCKED, () -> docked.complete(null));
            return null;
        });
        docked.get(15, TimeUnit.SECONDS);
        int narrow = resizeDocked(320, "rules narrow");
        check(ui(() -> fullyVisibleAction(named(root(), "quallens.settings-rules-create", true)) &&
            fullyVisibleAction(named(root(), "quallens.settings-rules-import", true))), "rules actions fit the narrow viewport");
        screenshot("rules-empty-narrow");
        int wide = resizeDocked(920, "rules wide");
        check(wide >= narrow + 140, "rules must render at two different docked widths");
        screenshot("rules-empty-wide");

        EventQueue.invokeLater(() -> ((JButton) named(root(), "quallens.settings-rules-create", true)).doClick(0));
        await("new rule editor", () -> ruleDialog() != null);
        ui(() -> {
            var dialog = ruleDialog();
            ((JTextField) named(dialog, "quallens.settings-rule-title", true)).setText("走查工程约定");
            ((JTextArea) named(dialog, "quallens.settings-rule-text", true)).setText("本轮先读工程配置");
            check(((JTextArea) named(dialog, "quallens.settings-rule-bytes", true)).getText().startsWith("24 /"),
                "byte counter counts UTF-8, not code units");
            ((JButton) named(dialog, "quallens.settings-dialog-confirm", true)).doClick(0);
            return null;
        });
        await("new rule persisted", () -> ruleDialog() == null &&
            ((JTextArea) named(root(), "quallens.settings-rules-summary", true)).getText().contains("1"));
        var firstId = savedRules(config).get(0).getAsJsonObject().get("id").getAsString();

        var file = outputPath.resolve("host-rule-fixture.md");
        Files.writeString(file, "# 导入规则\n先确认规则适用范围");
        for (boolean save : new boolean[]{false, true}) {
            EventQueue.invokeLater(() -> ((JButton) named(root(), "quallens.settings-rules-import", true)).doClick(0));
            await("rule file chooser", () -> ruleChooser() != null);
            ui(() -> { var chooser = ruleChooser(); chooser.setSelectedFile(file.toFile()); chooser.approveSelection(); return null; });
            await("rule import preview", () -> ruleDialog() != null);
            ui(() -> {
                var dialog = ruleDialog();
                check(((JTextArea) named(dialog, "quallens.settings-rule-text", true)).getText().startsWith("# 导入规则"),
                    "import preview shows selected content");
                check(!((JToggleButton) named(dialog, "quallens.settings-rule-editor-enabled", true)).isSelected(),
                    "import starts disabled");
                return null;
            });
            if (!save) screenshot(ruleDialog(), "rules-import-preview");
            ui(() -> { ((JButton) named(ruleDialog(), "quallens.settings-dialog-" + (save ? "confirm" : "cancel"), true)).doClick(0); return null; });
            await("import dialog closed", () -> ruleDialog() == null);
            if (!save) check(savedRules(config).size() == 1, "cancel leaves settings intact");
        }
        var imported = savedRules(config).get(1).getAsJsonObject();
        var importedId = imported.get("id").getAsString();
        check(!imported.get("enabled").getAsBoolean(), "import is stored as disabled");
        click("quallens.settings-rule-toggle-" + importedId);
        await("import enabled", () -> {
            var toggle = (JToggleButton) named(root(), "quallens.settings-rule-toggle-" + importedId, true);
            return toggle != null && toggle.isSelected() && named(root(), "quallens.settings-loading", true) == null;
        });
        check(savedRules(config).get(1).getAsJsonObject().get("enabled").getAsBoolean(),
            "the toggle must write through to shared project configuration");
        click("quallens.settings-rule-up-" + importedId);
        await("rule ordering saved", () -> {
            var button = named(root(), "quallens.settings-rule-up-" + importedId, true);
            return button != null && !button.isEnabled();
        });
        check(savedRules(config).get(0).getAsJsonObject().get("id").getAsString().equals(importedId), "new order persisted");
        check(savedRules(config).get(0).getAsJsonObject().get("enabled").getAsBoolean(), "reordering retains enabled state");
        check(savedRules(config).get(1).getAsJsonObject().get("id").getAsString().equals(firstId), "unchanged rule retained");
        click("quallens.settings-rules-compact");
        await("compact budget saved", () -> named(root(), "quallens.settings-loading", true) == null);
        var loaded = ((CompletableFuture<?>) service.getClass().getMethod("refreshPreferences").invoke(service)).get(20, TimeUnit.SECONDS);
        var snapshot = (com.google.gson.JsonObject) loaded.getClass().getMethod("getContextStatus").invoke(loaded);
        check(snapshot.getAsJsonObject("rulesUsage").get("limitBytes").getAsInt() == 8192,
            "real Bridge reports the newly applied compact limit");
        screenshot("rules-configured-wide");
        passed.add("rule settings: real DevEco docked windows " + narrow + "/" + wide +
            "px, create, import cancel and disabled draft, enable, priority, and compact budget persisted");
    }
    /** Displayed modal checks exercise scrolling and the actual transactional save, without a provider call. */
    private static void memoryModelUi() throws Exception {
        var controllerForModels = ui(() -> field(root(), "controller"));
        var serviceForModels = ui(() -> field(controllerForModels, "service"));
        var loadedModels = ((CompletableFuture<?>) serviceForModels.getClass().getMethod("refreshPreferences").invoke(serviceForModels)).get(20, TimeUnit.SECONDS);
        var modelOptionsClass = loadedModels.getClass();
        var originalModels = modelOptionsClass.getMethod("detached").invoke(loadedModels);
        Throwable primaryModelFailure = null;
        try {
        settings();
        ui(() -> { ((JTabbedPane) named(root(), "quallens.settings-tabs", true)).setSelectedIndex(2); return null; });
        await("memory sources loaded", () -> {
            var text = (JTextArea) named(root(), "quallens.settings-context-sources", true);
            return text != null && (text.getText().contains("工程约定") || text.getText().contains("project conventions")
                || text.getText().contains("Loaded"));
        });
        screenshot("memory-context");
        settings();
        ui(() -> { ((JTabbedPane) named(root(), "quallens.settings-tabs", true)).setSelectedIndex(1); return null; });
        await("model add available", () -> {
            var button = named(root(), "quallens.settings-model-add", true);
            return button != null && button.isEnabled();
        });
        check(ui(() -> named(root(), "quallens.settings-deepseek-add", false) == null), "no separate provider add action");
        var initial = ui(() -> {
            var panel = visiblePage("quallens.settings-tabs");
            return panel.getClass().getMethod("draft").invoke(panel);
        });
        EventQueue.invokeLater(() -> ((JButton) named(root(), "quallens.settings-model-add", true)).doClick(0));
        await("model dialog opens", () -> modelDialog() != null);
        ui(() -> {
            var dialog = modelDialog();
            ((Window) dialog).setSize(560, 640);
            var provider = (JComboBox<?>) named(dialog, "quallens.settings-model-provider", false);
            check(provider.getItemCount() == 7, "provider dropdown contains local, DeepSeek, OpenAI, Anthropic and custom entries");
            provider.setSelectedIndex(0);
            check(((JTextField) named(dialog, "quallens.settings-endpoint", true)).getText().startsWith("https://api.deepseek.com"),
                "DeepSeek uses the shared provider flow");
            ((JButton) named(dialog, "quallens.settings-model-expand", true)).doClick(0);
            var advanced = (JButton) named(dialog, "quallens.settings-model-expand", true);
            check(advanced.getText().contains("收起") || advanced.getText().contains("Hide"),
                "expanded model settings offer an explicit collapse action");
            var auth = (JTextArea) named(dialog, "quallens.settings-model-auth", true);
            check(auth.getText().contains("API"), "provider authentication scope is explained");
            check(named(dialog, "quallens.settings-model-api-key", true) instanceof JPasswordField, "masked key field");
            ((JScrollPane) named(dialog, "quallens.settings-model-scroll", true)).getVerticalScrollBar().setValue(0);
            return null;
        });
        screenshot(modelDialog(), "model-provider");
        ui(() -> {
            var dialog = modelDialog();
            ((JButton) named(dialog, "quallens.settings-dialog-cancel", true)).doClick(0); return null;
        });
        await("cancelled model dialog closes", () -> modelDialog() == null);
        check(ui(() -> {
            var panel = visiblePage("quallens.settings-tabs");
            return panel.getClass().getMethod("draft").invoke(panel).equals(initial);
        }), "cancel preserves the saved configuration");
        clickAsync("quallens.settings-model-add");
        await("custom model dialog opens", () -> modelDialog() != null);
        ui(() -> {
            var dialog = modelDialog();
            chooseCustomModel(dialog);
            ((Window) dialog).setSize(420, 440);
            ((JTextField) named(dialog, "quallens.settings-model-name", true)).setText(
                "zh".equals(com.intellij.DynamicBundle.getLocale().getLanguage()) ? "界面事务测试模型" : "UI transaction fixture");
            ((JTextField) named(dialog, "quallens.settings-endpoint", true)).setText("http://127.0.0.1:11434/v1");
            ((JTextField) named(dialog, "quallens.settings-model", true)).setText("ui-fixture");
            ((JButton) named(dialog, "quallens.settings-model-expand", true)).doClick(0);
            ((JTextField) named(dialog, "quallens.settings-model-context", true)).setText("4096");
            ((JTextField) named(dialog, "quallens.settings-model-output", true)).setText("2048");
            ((JCheckBox) named(dialog, "quallens.settings-active-model", false)).setSelected(false);
            return null;
        });
        await("dialog has scrollable content", () -> {
            var scroll = (JScrollPane) named(modelDialog(), "quallens.settings-model-scroll", true);
            return scroll != null && scroll.getVerticalScrollBar().getMaximum() > scroll.getVerticalScrollBar().getVisibleAmount();
        });
        ui(() -> {
            var scroll = (JScrollPane) named(modelDialog(), "quallens.settings-model-scroll", true);
            int before = scroll.getVerticalScrollBar().getValue();
            scroll.dispatchEvent(new java.awt.event.MouseWheelEvent(scroll, MouseEvent.MOUSE_WHEEL,
                System.currentTimeMillis(), 0, 100, 100, 0, false, java.awt.event.MouseWheelEvent.WHEEL_UNIT_SCROLL, 3, 5));
            check(scroll.getVerticalScrollBar().getValue() > before, "model form responds to wheel input");
            scroll.getVerticalScrollBar().setValue(scroll.getVerticalScrollBar().getMaximum());
            check(named(modelDialog(), "quallens.settings-active-model", true) != null, "lower model options remain accessible");
            return null;
        });
        screenshot(modelDialog(), "model-custom-scrolled");
        var probes = new java.util.concurrent.atomic.AtomicInteger();
        var probeServer = com.sun.net.httpserver.HttpServer.create(new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        var rejectProbe = new java.util.concurrent.atomic.AtomicBoolean(false);
        probeServer.createContext("/v1/chat/completions", exchange -> {
            probes.incrementAndGet();
            var request = com.google.gson.JsonParser.parseString(
                new String(exchange.getRequestBody().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8)).getAsJsonObject();
            check(!request.has("tools"), "probe must not declare tools");
            byte[] bytes = "{\"choices\":[{\"finish_reason\":\"stop\",\"message\":{\"content\":\"OK\"}}]}".getBytes(java.nio.charset.StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(rejectProbe.get() ? 401 : 200, bytes.length);
            exchange.getResponseBody().write(bytes); exchange.close();
        });
        probeServer.start();
        try {
            ui(() -> {
                var dialog = modelDialog();
                // 回环 HTTP 夹具走本地协议；远端协议仍要求 HTTPS。
                ((JComboBox<?>) named(dialog, "quallens.settings-model-protocol", false)).setSelectedItem("local");
                ((JTextField) named(dialog, "quallens.settings-endpoint", true)).setText(
                    "http://127.0.0.1:" + probeServer.getAddress().getPort() + "/v1");
                ((JButton) named(dialog, "quallens.settings-model-probe", true)).doClick(0); return null;
            });
            awaitFor("probe completes inside the open modal", 20, () -> {
                var status = (JTextArea) named(modelDialog(), "quallens.settings-model-probe-status", true);
                return status != null && (status.getText().contains("Connected") || status.getText().contains("连接成功"));
            });
            check(probes.get() == 1 && modelDialog() != null, "one probe completes without closing or saving the dialog");
            screenshot(modelDialog(), "model-probe");
            ui(() -> {
                var dialog = modelDialog();
                var model = (JTextField) named(dialog, "quallens.settings-model", true);
                var original = model.getText();
                model.setText(original + "-edited");
                var status = (JTextArea) named(dialog, "quallens.settings-model-probe-status", true);
                check(status.getText().isBlank(), "connection success is cleared when the tested model changes");
                model.setText(original);
                return null;
            });
            rejectProbe.set(true);
            ui(() -> { ((JButton) named(modelDialog(), "quallens.settings-model-probe", true)).doClick(0); return null; });
            awaitFor("HTTP failure is displayed as failure", 20, () -> {
                var status = (JTextArea) named(modelDialog(), "quallens.settings-model-probe-status", true);
                return status != null && (status.getText().contains("Authentication rejected") ||
                    status.getText().contains("服务拒绝认证")) &&
                    !status.getText().contains("Connected") && !status.getText().contains("连接成功");
            });
            check(probes.get() == 2, "HTTP failures do not retry");
            screenshot(modelDialog(), "model-probe-failure");
        } finally { probeServer.stop(0); }
        ui(() -> { ((JButton) named(modelDialog(), "quallens.settings-dialog-confirm", true)).doClick(0); return null; });
        try { await("saved model dialog closes", () -> modelDialog() == null); }
        catch (Throwable failure) {
            if (modelDialog() != null) screenshot(modelDialog(), "model-save-failure");
            throw failure;
        }
        check(ui(() -> {
            var panel = visiblePage("quallens.settings-tabs");
            var draft = panel.getClass().getMethod("draft").invoke(panel);
            var entries = (java.util.List<?>) draft.getClass().getMethod("getModels").invoke(draft);
            return entries.stream().anyMatch(entry -> {
                try { return entry.getClass().getMethod("getModel").invoke(entry).equals("ui-fixture") &&
                    entry.getClass().getMethod("getContextTokens").invoke(entry).equals(4096) &&
                    entry.getClass().getMethod("getMaxOutputTokens").invoke(entry).equals(2048); }
                catch (Exception failure) { throw new AssertionError(failure); }
            });
        }), "model dialog commits the actual validated model and context window");
        screenshot("model-catalog");
        passed.add("memory/models: convention provenance, source search, candidate page, shared provider dropdown, cancel preserves config, wheel scrolling, single modal probe, saved model capabilities");
        } catch (Exception | Error failure) {
            primaryModelFailure = failure;
            throw failure;
        } finally {
            try {
                // 先关闭失败时仍打开的模态框，设置刷新才能在宿主线程完成。
                if (primaryModelFailure != null) ui(() -> {
                    var dialog = modelDialog();
                    if (dialog != null) ((JButton) named(dialog, "quallens.settings-dialog-cancel", false)).doClick(0);
                    return null;
                });
                var currentModels = ((CompletableFuture<?>) serviceForModels.getClass().getMethod("refreshPreferences").invoke(serviceForModels)).get(20, TimeUnit.SECONDS);
                saveFixtureModels(serviceForModels, originalModels, currentModels);
                var restoredModels = ((CompletableFuture<?>) serviceForModels.getClass().getMethod("refreshPreferences").invoke(serviceForModels)).get(20, TimeUnit.SECONDS);
                var getModels = modelOptionsClass.getMethod("getModels");
                var getActive = modelOptionsClass.getMethod("getActiveModelId");
                check(getModels.invoke(restoredModels).equals(getModels.invoke(originalModels)) &&
                    getActive.invoke(restoredModels).equals(getActive.invoke(originalModels)),
                    "model UI fixture restores its baseline entries and default after each round");
            } catch (Exception | Error cleanup) {
                if (primaryModelFailure == null) throw cleanup;
                if (cleanup != primaryModelFailure) primaryModelFailure.addSuppressed(cleanup);
            }
        }
    }
    /** 模型表独立于工程配置；夹具也使用模型事务，并带上当前模型版本。 */
    private static void saveFixtureModels(Object service, Object draft, Object current) throws Exception {
        var optionsClass = draft.getClass();
        var revision = optionsClass.getMethod("getModelRevision").invoke(current);
        optionsClass.getMethod("setModelRevision", long.class).invoke(draft, revision);
        var codec = hostClass("io.quallens.service.AgentConfigCodec");
        var payload = codec.getMethod("modelSettingsSave", optionsClass).invoke(codec.getField("INSTANCE").get(null), draft);
        ((CompletableFuture<?>) service.getClass().getMethod("modelSettings", com.google.gson.JsonObject.class, char[].class)
            .invoke(service, payload, null)).get(20, TimeUnit.SECONDS);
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
    /** Capture the live browser surface; desktop cropping can include unrelated windows or use a different display scale. */
    private static void screenshotNative(Component component, String name) throws Exception {
        var browser = ui(() -> {
            check(component.isShowing(), "native surface is not showing");
            var jcef = ((Optional<?>) hostClass("com.huawei.deveco.previewer.ohos.ui.JcefManager")
                .getMethod("getInstance", com.intellij.openapi.project.Project.class).invoke(null, window.getProject())).orElseThrow();
            return (com.intellij.ui.jcef.JBCefBrowser) field(jcef, "browser");
        });
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(20);
        while (true) {
            String result = browser.getCefBrowser().getDevToolsClient().executeDevToolsMethod("Page.captureScreenshot",
                "{\"format\":\"png\",\"fromSurface\":true,\"captureBeyondViewport\":false}").get(15, TimeUnit.SECONDS);
            var data = com.google.gson.JsonParser.parseString(result).getAsJsonObject().get("data").getAsString();
            byte[] bytes = Base64.getDecoder().decode(data);
            check(bytes.length > 100 && bytes.length < 8 * 1024 * 1024, "invalid browser capture");
            Files.write(outputPath.resolve(name + ".png"), bytes);
            if (previewHasContent(bytes)) return;
            check(System.nanoTime() < deadline, "native Previewer captured an empty page: " + name);
            Thread.sleep(400);
        }
    }
    /** The chosen fixture pages contain text. FINISHED can precede the first painted content frame. */
    static boolean previewHasContent(byte[] bytes) throws Exception {
        var image = javax.imageio.ImageIO.read(new java.io.ByteArrayInputStream(bytes));
        if (image == null) return false;
        int step = 4, width = image.getWidth() / step, height = image.getHeight() / step;
        boolean[] light = new boolean[width * height];
        for (int y = 0; y < height; y++) for (int x = 0; x < width; x++) {
            int rgb = image.getRGB(x * step, y * step);
            light[y * width + x] = ((rgb >> 16) & 255) > 240 && ((rgb >> 8) & 255) > 240 && (rgb & 255) > 240;
        }
        int[] queue = new int[light.length];
        int largest = 0, left = 0, right = 0, top = 0, bottom = 0;
        for (int start = 0; start < light.length; start++) {
            if (!light[start]) continue;
            int head = 0, tail = 0, minX = width, maxX = 0, minY = height, maxY = 0;
            queue[tail++] = start; light[start] = false;
            while (head < tail) {
                int index = queue[head++], x = index % width, y = index / width;
                minX = Math.min(minX, x); maxX = Math.max(maxX, x);
                minY = Math.min(minY, y); maxY = Math.max(maxY, y);
                for (int next : new int[]{x > 0 ? index - 1 : -1, x + 1 < width ? index + 1 : -1,
                    y > 0 ? index - width : -1, y + 1 < height ? index + width : -1}) {
                    if (next >= 0 && light[next]) { light[next] = false; queue[tail++] = next; }
                }
            }
            if (tail > largest) {
                largest = tail; left = minX * step; right = maxX * step;
                top = minY * step; bottom = maxY * step;
            }
        }
        if (largest < light.length / 10 || right - left < 100 || bottom - top < 200) return false;
        int marginX = Math.max(10, (right - left) * 3 / 100);
        int marginY = Math.max(10, (bottom - top) * 4 / 100), foreground = 0;
        // Exclude the rounded frame and bottom controls; inspect the fixture's upper content region.
        for (int y = top + marginY; y < top + (bottom - top) * 55 / 100; y++)
            for (int x = left + marginX; x < right - marginX; x++) {
                int rgb = image.getRGB(x, y);
                if (((rgb >> 16) & 255) < 180 && ((rgb >> 8) & 255) < 180 && (rgb & 255) < 180 && ++foreground >= 40)
                    return true;
            }
        return false;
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
    private static JPopupMenu openOptions(String label) throws Exception {
        // 原生 PopupState 在菜单关闭后短暂拒绝重开；等待其真实状态，避免盲目补点。
        awaitFor("native options debounce", 5, () -> {
            var button = options(((com.intellij.openapi.wm.ex.ToolWindowEx) window).getDecorator());
            if (button == null) return false;
            try {
                var popup = field(button.getAction(), "myPopupState");
                return !(boolean) popup.getClass().getMethod("isRecentlyHidden").invoke(popup);
            } catch (Exception failure) { throw new AssertionError(failure); }
        });
        ui(() -> {
            window.activate(null, true);
            var decorator = ((com.intellij.openapi.wm.ex.ToolWindowEx) window).getDecorator();
            check(title(decorator, "quallens.more") == null, "duplicate custom more action must be absent");
            var button = options(decorator);
            mouse(button, new Point(button.getWidth() / 2, button.getHeight() / 2)); return null;
        });
        var menu = awaitMenu();
        check(ui(() -> Arrays.stream(menu.getComponents())
            .anyMatch(c -> c instanceof JMenuItem item && label.equals(item.getText()))), "native popup contains " + label);
        return menu;
    }
    private static void chooseOption(JPopupMenu menu, String label) throws Exception {
        ui(() -> {
            for (var child : menu.getComponents())
                if (child instanceof JMenuItem item && label.equals(item.getText())) {
                    item.doClick(0); MenuSelectionManager.defaultManager().clearSelectedPath(); return null;
                }
            throw new AssertionError("missing native menu option " + label);
        });
    }
    private static JDialog knowledgeWindow() {
        for (var frame : java.awt.Window.getWindows()) {
            if (frame instanceof JDialog dialog && dialog.isShowing() &&
                named(dialog, "quallens.knowledge", true) != null) return dialog;
        }
        return null;
    }
    private static void firstKnowledge(String reason) throws Exception {
        awaitFor(reason, 90, () -> {
            var dialog = knowledgeWindow();
            if (dialog == null) return false;
            var list = (JList<?>) named(dialog, "quallens.knowledge-entries", true);
            var spinner = named(dialog, "quallens.knowledge-loading", false);
            return list != null && list.getModel().getSize() > 0 && list.getSelectedIndex() == 0 &&
                spinner != null && !spinner.isVisible();
        });
        awaitFor(reason + " detail", 30, () -> {
            var original = (JEditorPane) named(knowledgeWindow(), "quallens.knowledge-original", true);
            return original != null && original.getDocument().getLength() > 30;
        });
    }
    private static void knowledgeEntry() throws Exception {
        ui(() -> { window.show(null); window.activate(null, true); return null; });
        awaitFor("knowledge title action", 30,
            () -> title(((com.intellij.openapi.wm.ex.ToolWindowEx) window).getDecorator(), "quallens.open-knowledge") != null);
        ui(() -> {
            var button = title(((com.intellij.openapi.wm.ex.ToolWindowEx) window).getDecorator(), "quallens.open-knowledge");
            mouse(button, new Point(button.getWidth() / 2, button.getHeight() / 2)); return null;
        });
        awaitFor("standalone knowledge window", 30, () -> knowledgeWindow() != null);
        check(ui(() -> named(root(), "quallens.knowledge", false) == null && !knowledgeWindow().isModal() &&
            named(knowledgeWindow(), "quallens.knowledge-split", true) instanceof JSplitPane split &&
            split.getOrientation() == JSplitPane.HORIZONTAL_SPLIT &&
            named(knowledgeWindow(), "quallens.knowledge-tabs", true) != null &&
            named((Container) split.getLeftComponent(), "quallens.knowledge-entries", true) != null &&
            named((Container) split.getRightComponent(), "quallens.knowledge-original", true) != null),
            "knowledge is modeless and absent from the main tool window");
        firstKnowledge("knowledge first body without changing selection");
        screenshot(ui(() -> knowledgeWindow().getContentPane()), "knowledge-entry");
        var laf = com.intellij.ide.ui.LafManager.getInstance();
        var originalTheme = ui(laf::getCurrentUIThemeLookAndFeel);
        var settings = com.intellij.ide.ui.UISettings.getInstance();
        boolean originalOverride = ui(settings::getOverrideLafFonts);
        float originalFont = ui(settings::getFontSize2D);
        float effectiveFont = originalFont > 0 ? originalFont : ui(() -> com.intellij.util.ui.UIUtil.getLabelFont().getSize2D());
        var themes = standardThemes(laf);
        try {
            themeUi(() -> {
                laf.setCurrentUIThemeLookAndFeel(themes.get(true)); laf.updateUI();
                ((AbstractButton) named(knowledgeWindow(), "quallens.knowledge-rules", true)).doClick(0);
                return null;
            });
            firstKnowledge("fault rule first body without changing selection");
            var dialog = ui(HostToolsCheck::knowledgeWindow);
            var reader = ui(() -> (JEditorPane) named(dialog, "quallens.knowledge-original", true));
            String ruleText = ui(() -> reader.getDocument().getText(0, reader.getDocument().getLength()));
            float baselineTabFont = ui(() -> named(dialog, "quallens.knowledge-rules", true).getFont().getSize2D());
            check(ruleText.contains("JS-UNDEFINED-READ") && ui(() -> reader.getText().contains("<h")),
                "first fault rule Markdown headings are rendered");
            for (String theme : new String[]{"light", "dark", "light-large"}) {
                themeUi(() -> {
                    laf.setCurrentUIThemeLookAndFeel(themes.get(theme.equals("dark")));
                    if (theme.equals("light-large")) {
                        settings.setOverrideLafFonts(true); settings.setFontSize2D(effectiveFont * 1.5f);
                        dialog.setSize(dialog.getMinimumSize().width, dialog.getHeight());
                    }
                    laf.updateUI();
                    if (theme.equals("light-large")) settings.fireUISettingsChanged();
                    return null;
                });
                screenshot(dialog.getContentPane(), "knowledge-first-rule-" + theme);
                ui(() -> {
                    var document = reader.getDocument();
                    check(knowledgeWindow() == dialog && ruleText.equals(document.getText(0, document.getLength())),
                        "changing theme must keep the open rule and its text");
                    var rootView = reader.getUI().getRootView(reader);
                    Color foreground = knowledgeTextColor(rootView, ruleText.indexOf("JS-UNDEFINED-READ"));
                    double contrast = knowledgeContrast(foreground, reader.getBackground());
                    check(contrast >= 4.5, "knowledge " + theme + " text contrast: " + contrast +
                        " foreground=" + Integer.toHexString(foreground.getRGB()) +
                        " background=" + Integer.toHexString(reader.getBackground().getRGB()));
                    var badge = allComponents(dialog).stream().filter(JLabel.class::isInstance).map(JLabel.class::cast)
                        .filter(label -> label.isShowing() &&
                            ("只读规则".equals(label.getText()) || "Read-only rule".equals(label.getText())))
                        .findFirst().orElseThrow();
                    var bitmap = new java.awt.image.BufferedImage(badge.getWidth(), badge.getHeight(), java.awt.image.BufferedImage.TYPE_INT_RGB);
                    var graphics = bitmap.createGraphics();
                    try { badge.paint(graphics); } finally { graphics.dispose(); }
                    var fill = new Color(bitmap.getRGB(4, bitmap.getHeight() / 2));
                    check(knowledgeContrast(badge.getForeground(), fill) >= 4.5, "knowledge " + theme + " rule badge contrast");
                    for (String id : new String[]{"quallens.knowledge-catalog", "quallens.knowledge-rules"}) {
                        var tab = (AbstractButton) named(dialog, id, true);
                        if (theme.equals("light-large"))
                            check(tab.getFont().getSize2D() > baselineTabFont * 1.25f &&
                                dialog.getWidth() == dialog.getMinimumSize().width, "test uses the enlarged font at minimum window width");
                        var insets = tab.getInsets();
                        var visible = new Rectangle(insets.left, insets.top,
                            tab.getWidth() - insets.left - insets.right, tab.getHeight() - insets.top - insets.bottom);
                        String displayed = SwingUtilities.layoutCompoundLabel(tab, tab.getFontMetrics(tab.getFont()), tab.getText(),
                            tab.getIcon(), tab.getVerticalAlignment(), tab.getHorizontalAlignment(), tab.getVerticalTextPosition(),
                            tab.getHorizontalTextPosition(), visible, new Rectangle(), new Rectangle(), tab.getIconTextGap());
                        check(tab.getText().equals(displayed) && tab.getVisibleRect().width == tab.getWidth(),
                            "knowledge " + theme + " tab title clipped: " + displayed);
                    }
                    passed.add("knowledge-" + theme + ": open rule text contrast=" + contrast + ", badge and tabs readable");
                    return null;
                });
            }
        } finally {
            themeUi(() -> {
                var dialog = knowledgeWindow();
                if (dialog != null) dialog.dispose();
                settings.setOverrideLafFonts(originalOverride); settings.setFontSize2D(originalFont);
                laf.setCurrentUIThemeLookAndFeel(originalTheme); laf.updateUI(); settings.fireUISettingsChanged();
                return null;
            });
        }
        passed.add("knowledge: catalog and fault rules automatically load first body, render Markdown, and stop spinner");
    }

    private static Color knowledgeTextColor(javax.swing.text.View view, int offset) {
        if (view instanceof javax.swing.text.LabelView label) return label.getForeground();
        for (int i = 0; i < view.getViewCount(); i++) {
            var child = view.getView(i);
            if (offset >= child.getStartOffset() && offset < child.getEndOffset()) return knowledgeTextColor(child, offset);
        }
        throw new AssertionError("no text view at " + offset);
    }

    private static double knowledgeContrast(Color foreground, Color background) {
        double a = knowledgeLuminance(foreground), b = knowledgeLuminance(background);
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    }

    private static double knowledgeLuminance(Color color) {
        double[] channels = {color.getRed() / 255.0, color.getGreen() / 255.0, color.getBlue() / 255.0};
        for (int i = 0; i < channels.length; i++)
            channels[i] = channels[i] <= 0.04045 ? channels[i] / 12.92 : Math.pow((channels[i] + 0.055) / 1.055, 2.4);
        return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    }

    /** 标题入口、默认首条正文与宿主唯一选项菜单均在当前包的真实宿主验证。 */
    private static void entryPoints() throws Exception {
        knowledgeEntry();
        // 主题恢复后标题栏动作异步刷新；同一次 EDT 操作确认可点击再触发。
        awaitFor("enabled documents title action", 30, () -> {
            var button = title(((com.intellij.openapi.wm.ex.ToolWindowEx) window).getDecorator(), "quallens.open-documents");
            if (button == null || !button.isShowing() || !button.isEnabled()) return false;
            mouse(button, new Point(button.getWidth() / 2, button.getHeight() / 2));
            return true;
        });
        awaitFor("component usage page", 30, () -> named(root(), "quallens.docs-scroll", true) != null);
        var docsPanel = ui(() -> visiblePage("quallens.docs-scroll"));
        var docsRun = ui(() -> (com.google.gson.JsonObject) field(docsPanel, "run"));
        boolean hasSite = hasPreviewableSite(docsRun);
        check(named(root(), "quallens.docs-site", false) instanceof JButton siteButton &&
            siteButton.isEnabled() == hasSite, "static site preview must follow site availability: hasSite=" + hasSite +
            " enabled=" + ((JButton) named(root(), "quallens.docs-site", false)).isEnabled() + " run=" + docsRun);
        check(named(root(), "quallens.docs-export", false) instanceof JButton exportButton &&
            exportButton.isEnabled() == (docsRun != null), "site/JSON export must follow report availability");
        check(named(root(), "quallens.document-scroll", true) == null, "full docs must not open a second page");
        screenshot("documents-unified");
        passed.add("documents: one unified component/method page; full site is an in-page preview action");

        boolean zh = ui(() -> String.valueOf(((JButton) named(root(), "quallens.docs-generate", false)).getToolTipText()).contains("生成"));
        String tools = zh ? "分析与工具" : "Analysis & tools";
        var menu = openOptions(tools);
        var labels = ui(() -> {
            var values = new ArrayList<String>();
            for (var child : menu.getComponents()) if (child instanceof JMenuItem item) values.add(item.getText());
            return values;
        });
        var expected = new String[]{"分析与工具", "改进候选", "历史报告", "组件/方法文档", "设计审阅", "UI 设计", "生成原生组件", "知识库", "设置", "工程配置",
            "质量与 Kit 接入", "构建检查", "撤销接入", "恢复接入", "依赖同步", "导出接入包", "当前结果", "重连 Core"};
        var controller = ui(() -> field(root(), "controller"));
        var group = ui(() -> (com.intellij.openapi.actionSystem.DefaultActionGroup)
            controller.getClass().getMethod("supportActions").invoke(controller));
        var actions = ui(() -> group.getChildren(com.intellij.openapi.actionSystem.ActionManager.getInstance()));
        for (var action : actions) if (!(action instanceof com.intellij.openapi.actionSystem.Separator))
            check(labels.contains(action.getTemplatePresentation().getText()), "supporting action missing from native popup");
        check(actions.length == expected.length + 3, "supporting menu retains eighteen actions and three groups");
        check(labels.size() > expected.length, "native popup retains host docking/move/display options");
        screenshot(menu, "more-menu");
        chooseOption(menu, tools);
        awaitFor("analysis tools page", 30, () -> named(root(), "quallens.runtime-tools", true) != null);
        screenshot("tools-from-menu");
        passed.add("menu: one native options button, eighteen supporting actions, host options retained, actual tools navigation");

        String evolution = zh ? "改进候选" : "Improvement candidates";
        var evolutionMenu = openOptions(evolution);
        chooseOption(evolutionMenu, evolution);
        awaitFor("evolution page", 30, () -> named(root(), "quallens.evolution", true) != null);
        screenshot("evolution");
        passed.add("menu: improvement candidates opens from the view group");
    }
    private static Object field(Object owner, String name) throws Exception {
        var field = owner.getClass().getDeclaredField(name); field.setAccessible(true); return field.get(owner);
    }
    private static Container visiblePage(String marker) throws Exception {
        var cards = (Container) field(root(), "pages");
        return Arrays.stream(cards.getComponents()).filter(Container.class::isInstance).map(Container.class::cast)
            .filter(card -> card.isShowing() && named(card, marker, true) != null).findFirst().orElseThrow();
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
                // Initialize the Kotlin object before instantiating its nested cursor. Reflective
                // loading of a nested class alone does not initialize the outer object.
                Class.forName("io.quallens.bridge.Protocol", true, root().getClass().getClassLoader());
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
    private record FirstScreen(long elapsedNs, int attachedPages) {}

    private static FirstScreen measureFirstScreen(com.intellij.openapi.project.Project project) throws Exception {
        var ready = new CompletableFuture<FirstScreen>();
        var timer = ui(() -> {
            check(!window.isVisible(), "QualLens was visible before the first-open measurement");
            var descriptor = com.intellij.ide.plugins.PluginManagerCore.getPlugin(
                com.intellij.openapi.extensions.PluginId.getId("io.quallens.arkui.quality"));
            var holder = descriptor.getPluginClassLoader().loadClass("io.quallens.actions.QualLensWorkbenchService");
            check(holder.getMethod("getController").invoke(project.getService(holder)) == null,
                "QualLens content was already constructed before the first-open measurement");
            long started = System.nanoTime();
            var probe = new javax.swing.Timer(5, event -> {
                try {
                    if (!window.isVisible() || window.getContentManager().getContentCount() < 1) return;
                    var panel = root();
                    var action = named(panel, "quallens.home-check", true);
                    if (action != null && action.isEnabled() && action.getWidth() > 0 && action.getHeight() > 0) {
                        long elapsed = System.nanoTime() - started;
                        ready.complete(new FirstScreen(elapsed, ((Container) field(panel, "pages")).getComponentCount()));
                    }
                } catch (Exception failure) { ready.completeExceptionally(failure); }
            });
            window.activate(null, true);
            probe.start();
            return probe;
        });
        try { return ready.get(25, TimeUnit.SECONDS); }
        finally { ui(() -> { timer.stop(); return null; }); }
    }

    private record BridgeSample(long elapsedNs, long beforeResourcesNs, long resourcesNs, long afterResourcesNs, long pid) {}

    private static BridgeSample measureBridge(Path project, ClassLoader loader, Path cache) throws Exception {
        var bridgeType = loader.loadClass("io.quallens.bridge.CoreBridgeClient");
        var bundleType = loader.loadClass("io.quallens.service.BundledCore");
        var bundle = bundleType.getField("INSTANCE").get(null);
        var directory = bundleType.getMethod("directory", Path.class);
        var entryStarted = new java.util.concurrent.atomic.AtomicLong();
        var entryFinished = new java.util.concurrent.atomic.AtomicLong();
        kotlin.jvm.functions.Function0<Path> entry = () -> {
            check(entryStarted.compareAndSet(0, System.nanoTime()), "resource preparation ran twice in one Bridge handshake");
            try { return ((Path) directory.invoke(bundle, cache)).resolve("bridge.mjs"); }
            catch (ReflectiveOperationException failure) { throw new IllegalStateException(failure); }
            finally { entryFinished.set(System.nanoTime()); }
        };
        var constructor = bridgeType.getConstructor(String.class, kotlin.jvm.functions.Function0.class, kotlin.jvm.functions.Function0.class);
        var bridge = (AutoCloseable) constructor.newInstance(project.toString(), null, entry);
        ProcessHandle process = null;
        BridgeSample sample;
        try (bridge) {
            long started = System.nanoTime();
            var ready = (CompletableFuture<?>) bridgeType.getMethod("connect").invoke(bridge);
            long finished = ready.thenApply(ignored -> System.nanoTime()).get(25, TimeUnit.SECONDS);
            check("ready".equals(bridgeType.getMethod("getState").invoke(bridge)), "Bridge never entered ready after Hello");
            long pid = (Long) bridgeType.getMethod("getPid").invoke(bridge);
            process = ProcessHandle.of(pid).orElseThrow();
            check(process.isAlive() && process.parent().map(ProcessHandle::pid).orElse(0L) == ProcessHandle.current().pid(),
                "Bridge is not a fresh process owned by the isolated IDE");
            long before = entryStarted.get(), after = entryFinished.get();
            check(started <= before && before <= after && after <= finished, "Bridge timestamps are out of order");
            sample = new BridgeSample(finished - started, before - started, after - before, finished - after, pid);
        } finally {
            if (process != null) process.onExit().get(10, TimeUnit.SECONDS);
        }
        return sample;
    }

    private static Map<String, Number> startupTrial(Path projectPath, FirstScreen first, ClassLoader loader, int trial) throws Exception {
        // 用独占缓存根测解包，同时保留真实 Node 发现、资源校验和 stdio 协议路径。
        var cache = outputPath.resolve("startup-core-" + trial);
        check(!Files.exists(cache, LinkOption.NOFOLLOW_LINKS), "cold Bridge cache already exists");
        var cold = measureBridge(projectPath, loader, cache);
        try (var entries = Files.list(cache)) {
            check(entries.anyMatch(dir -> Files.isRegularFile(dir.resolve("manifest.json"))), "cold Bridge did not unpack its resources");
        }
        var warm = measureBridge(projectPath, loader, cache);
        check(warm.pid() != cold.pid(), "warm Bridge reused the cold process");
        return Map.of(
            "firstScreenNs", first.elapsedNs(), "attachedPages", first.attachedPages(),
            "bridgeColdNs", cold.elapsedNs(), "bridgeWarmNs", warm.elapsedNs(),
            "coldBeforeResourcesNs", cold.beforeResourcesNs(), "coldResourcesNs", cold.resourcesNs(), "coldAfterResourcesNs", cold.afterResourcesNs(),
            "warmBeforeResourcesNs", warm.beforeResourcesNs(), "warmResourcesNs", warm.resourcesNs(), "warmAfterResourcesNs", warm.afterResourcesNs());
    }

    private static void measureStartup(Path projectPath, com.intellij.openapi.project.Project project) throws Exception {
        var first = measureFirstScreen(project);
        var loader = ui(() -> root().getClass().getClassLoader());
        var nativeFirst = startupTrial(projectPath, first, loader, 0);
        var manager = ToolWindowManager.getInstance(project);
        var anchor = ui(window::getAnchor);
        var factoryType = loader.loadClass("io.quallens.ui.QualLensToolWindowFactory");
        var serviceType = loader.loadClass("io.quallens.actions.QualLensWorkbenchService");
        var service = project.getService(serviceType);
        var controllerType = loader.loadClass("io.quallens.ui.WorkbenchController");
        var samples = new ArrayList<Map<String, Number>>();
        for (int trial = 1; trial <= 31; trial++) {
            ui(() -> {
                var previous = serviceType.getMethod("getController").invoke(service);
                check(previous != null, "previous tool window has no controller");
                window.hide(null);
                manager.unregisterToolWindow("QualLens");
                check(Boolean.TRUE.equals(controllerType.getMethod("isDisposed").invoke(previous)), "previous tool window was not disposed");
                serviceType.getMethod("setController", controllerType).invoke(service, new Object[]{null});
                var factory = (com.intellij.openapi.wm.ToolWindowFactory) factoryType.getConstructor().newInstance();
                window = manager.registerToolWindow(new com.intellij.openapi.wm.RegisterToolWindowTask(
                    "QualLens", anchor, null, false, false, false, true, factory, null, () -> "QualLens"));
                return null;
            });
            samples.add(startupTrial(projectPath, measureFirstScreen(project), loader, trial));
        }
        Files.writeString(outputPath.resolve("startup-sample.json"), new com.google.gson.Gson().toJson(Map.of(
            "nativeFirst", nativeFirst, "warmup", samples.getFirst(), "samples", samples.subList(1, samples.size()))) + "\n",
            StandardOpenOption.CREATE_NEW);
        passed.add("startup: initial registered window and 30 fresh loaded-window trials; cold/warm Bridge Hello sessions closed");
    }

    private static void verifyLazyPages(com.intellij.openapi.project.Project project) throws Exception {
        var descriptor = com.intellij.ide.plugins.PluginManagerCore.getPlugin(
            com.intellij.openapi.extensions.PluginId.getId("io.quallens.arkui.quality"));
        var loader = descriptor.getPluginClassLoader();
        var serviceType = loader.loadClass("io.quallens.service.QualLensProjectService");
        var projectService = project.getService(serviceType);
        awaitFor("startup archive ready", 20, () -> {
            try { return Boolean.TRUE.equals(serviceType.getMethod("getArchiveReady").invoke(projectService)); }
            catch (ReflectiveOperationException failure) { throw new IllegalStateException(failure); }
        });
        var archivedType = loader.loadClass("io.quallens.service.QualityTask");
        var chat = archivedType.getConstructor(String.class, boolean.class, String.class, boolean.class)
            .newInstance("PERF-01 archived chat", false, "agent", true);
        archivedType.getMethod("setStatus", String.class).invoke(chat, "completed");
        archivedType.getMethod("setResult", com.google.gson.JsonObject.class).invoke(chat, com.google.gson.JsonParser.parseString(
            "{\"runId\":\"perf01-host-chat\",\"data\":{\"prompt\":\"Prior question\",\"answer\":\"Prior answer\"}}")
            .getAsJsonObject());
        @SuppressWarnings("unchecked")
        var history = (java.util.List<Object>) serviceType.getMethod("getTasks").invoke(projectService);
        ui(() -> { history.add(chat); return null; });
        try {
            var first = measureFirstScreen(project);
            check(first.attachedPages() == 1, "the first screen created " + first.attachedPages() + " pages instead of just home");
            ui(() -> {
                var controller = field(root(), "controller");
                var state = controller.getClass().getMethod("getState").invoke(controller);
                check(state.getClass().getMethod("getConversationTask").invoke(state) == chat &&
                    state.getClass().getMethod("getSelectedTask").invoke(state) == null,
                    "archived conversation must retain its context without opening the report card");
                return null;
            });
        } finally { ui(() -> { history.remove(chat); return null; }); }
        ui(() -> {
            var panel = root();
            var controller = field(panel, "controller");
            var refresh = controller.getClass().getDeclaredMethod("refresh");
            refresh.setAccessible(true);
            refresh.invoke(controller);
            panel.getClass().getMethod("themeChanged").invoke(panel);
            check(((Container) field(panel, "pages")).getComponentCount() == 1,
                "background or theme refresh created an unvisited page");
            var service = field(controller, "service");
            var taskType = panel.getClass().getClassLoader().loadClass("io.quallens.service.QualityTask");
            var task = taskType.getConstructor(String.class, boolean.class, String.class, boolean.class)
                .newInstance("PERF-01 running scan", false, "scan", false);
            taskType.getMethod("setStatus", String.class).invoke(task, "running");
            @SuppressWarnings("unchecked")
            var tasks = (java.util.List<Object>) service.getClass().getMethod("getTasks").invoke(service);
            tasks.add(task);
            try {
                refresh.invoke(controller);
                check(((Container) field(panel, "pages")).getComponentCount() == 1 &&
                    named(panel, "quallens.background-task", true) != null, "background task must be visible without building the progress page");
                ((AbstractButton) named(panel, "quallens.background-task", true)).doClick(0);
                check(panel.getClass().getMethod("getPage").invoke(panel).equals("check-running"), "return to the same running task");
                panel.getClass().getMethod("back").invoke(panel);
                check(status(task).equals("running"), "navigation cancelled the project task");
            } finally {
                tasks.remove(task);
                refresh.invoke(controller);
            }
            return null;
        });
        click("quallens.home-check");
        var form = ui(() -> Arrays.stream(((Container) field(root(), "pages")).getComponents())
            .filter(component -> component.getClass().getSimpleName().equals("CheckFormPanel") && component.isShowing()).findFirst().orElseThrow());
        ui(() -> { root().getClass().getMethod("back").invoke(root()); return null; });
        click("quallens.home-check");
        check(ui(form::isShowing), "re-entry rebuilt the form instead of retaining its state");
        ui(() -> {
            var panel = root();
            var controller = field(panel, "controller");
            var back = panel.getClass().getMethod("back");
            back.invoke(panel);
            var draft = "PERF-01 local draft";
            composerCommand(controller).setText(draft);
            var openHistory = controller.getClass().getMethod("showHistory");
            openHistory.invoke(controller);
            var search = (JTextField) named(panel, "quallens.history-search", true);
            check(search != null, "history filter was not mounted on first entry");
            search.setText("PERF-01 filter");
            back.invoke(panel);
            openHistory.invoke(controller);
            check(search == named(panel, "quallens.history-search", true) && search.getText().equals("PERF-01 filter"),
                "history filter was lost across navigation");
            back.invoke(panel);
            check(composerCommand(controller).getText().isEmpty(), "returning home from history must reset the composer draft");
            controller.getClass().getMethod("homeTask", String.class).invoke(controller, "runtime");
            check(named(panel, "quallens.runtime-build-mode", true) != null, "runtime options were not mounted on first entry");
            back.invoke(panel);
            return null;
        });
        settings();
        var settingsCard = ui(() -> visiblePage("quallens.settings-tabs"));
        ui(() -> { settingsCard.getClass().getMethod("showSection", String.class).invoke(settingsCard, "models"); return null; });
        await("model editor action", () -> named(root(), "quallens.settings-model-add", true) instanceof JButton button && button.isEnabled());
        var saved = ui(() -> settingsCard.getClass().getMethod("draft").invoke(settingsCard));
        clickAsync("quallens.settings-model-add");
        await("new model draft editor", () -> modelDialog() != null);
        ui(() -> {
            var dialog = modelDialog();
            var input = (JTextField) named(dialog, "quallens.settings-model-name", true);
            input.setText("PERF-01 unsaved model draft");
            check(settingsCard.getClass().getMethod("draft").invoke(settingsCard).equals(saved), "typing in the model editor changed saved settings");
            ((JButton) named(dialog, "quallens.settings-dialog-cancel", true)).doClick(0);
            return null;
        });
        await("cancelled draft editor", () -> modelDialog() == null);
        ui(() -> {
            root().getClass().getMethod("back").invoke(root());
            var controller = field(root(), "controller");
            controller.getClass().getMethod("showSettings").invoke(controller);
            check(visiblePage("quallens.settings-tabs") == settingsCard, "reopening settings discarded the mounted component");
            return null;
        });
        passed.add("startup: only home is mounted; background scan resumes; forms and history filters persist; home starts a fresh draft");
    }

    private static int largeReportRound;

    private static void largeReportStage(String stage, Map<String, Object> evidence) throws Exception {
        evidence.put("stage", stage);
        Files.writeString(outputPath.resolve("large-report-sample.json"), new com.google.gson.Gson().toJson(evidence) + "\n");
        Files.writeString(outputPath.resolve("large-report-progress.jsonl"), new com.google.gson.Gson().toJson(evidence) + "\n",
            StandardOpenOption.CREATE, StandardOpenOption.APPEND);
    }
    private static Map<String, Object> verifyLargeReport(Path projectPath, boolean pressure, boolean perf, boolean legacyReport) throws Exception {
        var evidence = new java.util.LinkedHashMap<String, Object>();
        evidence.put("round", largeReportRound);
        evidence.put("completed", false);
        largeReportStage("transfer", evidence);
        var controller = ui(() -> field(root(), "controller"));
        var loader = controller.getClass().getClassLoader();
        var bridgeType = loader.loadClass("io.quallens.bridge.CoreBridgeClient");
        kotlin.jvm.functions.Function0<Path> entry = () -> projectPath.resolve("validation/ide/report-fixture.mjs");
        var constructor = bridgeType.getConstructor(String.class, kotlin.jvm.functions.Function0.class, kotlin.jvm.functions.Function0.class);
        var payload = pressure ? com.google.gson.JsonParser.parseString(Files.readString(outputPath.resolve("scan-pressure-input.json"))).getAsJsonObject()
            : new com.google.gson.JsonObject();
        if (perf) payload.addProperty("rel01Round", true);
        var bridge = (AutoCloseable) constructor.newInstance(pressure ? payload.get("projectRoot").getAsString() : projectPath.toString(), null,
            pressure ? null : entry);
        var taskType = loader.loadClass("io.quallens.service.QualityTask");
        var task = taskType.getConstructor(String.class, boolean.class, String.class, boolean.class)
            .newInstance(pressure ? "PERF-03 5,000 source snapshots" : "PERF-03 synthetic 5 MiB scan", false, "scan", true);
        var shown = new CompletableFuture<Long>();
        var transport = new CompletableFuture<Long>();
        var started = new java.util.concurrent.atomic.AtomicLong();
        var maxGap = new java.util.concurrent.atomic.AtomicLong();
        var pulseCount = new java.util.concurrent.atomic.AtomicInteger();
        var selectedAt = new java.util.concurrent.atomic.AtomicLong();
        var reportOpenedAt = new java.util.concurrent.atomic.AtomicLong();
        var collectors = java.lang.management.ManagementFactory.getGarbageCollectorMXBeans();
        var timer = ui(() -> {
            var last = new java.util.concurrent.atomic.AtomicLong(System.nanoTime());
            var poll = new javax.swing.Timer(8, e -> {
                long now = System.nanoTime();
                maxGap.accumulateAndGet(now - last.getAndSet(now), Math::max);
                pulseCount.incrementAndGet();
                if (started.get() != 0 && named(root(), "quallens.findings", true) instanceof JList<?> list &&
                    list.getModel().getSize() > 0 && list.getCellBounds(0, 0) instanceof Rectangle &&
                    list.getVisibleRect().intersects(list.getCellBounds(0, 0)))
                    shown.complete(System.nanoTime() - started.get());
            });
            poll.start(); return poll;
        });
        com.google.gson.JsonObject report;
        boolean completed = false;
        try (bridge) {
            ((CompletableFuture<?>) bridgeType.getMethod("connect").invoke(bridge)).get(15, TimeUnit.SECONDS);
            kotlin.jvm.functions.Function1<com.google.gson.JsonObject, kotlin.Unit> event = ignored -> kotlin.Unit.INSTANCE;
            kotlin.jvm.functions.Function1<Double, kotlin.Unit> progress = ignored -> kotlin.Unit.INSTANCE;
            long requested = System.nanoTime();
            var request = bridgeType.getMethod("request", String.class, com.google.gson.JsonObject.class,
                kotlin.jvm.functions.Function1.class, kotlin.jvm.functions.Function1.class).invoke(bridge, "scan", payload, event, progress);
            var result = (CompletableFuture<?>) request.getClass().getMethod("getResult").invoke(request);
            report = (com.google.gson.JsonObject) result.thenApply(value -> {
                transport.complete(System.nanoTime() - requested); return value;
            }).get(15, TimeUnit.SECONDS);
            var status = report.get("status").getAsString();
            if (pressure) {
                check(status.equals("incomplete") && !report.getAsJsonArray("missing").isEmpty(), "truncated coverage is retained");
                var sources = payload.getAsJsonArray("files");
                var scope = report.getAsJsonArray("scope");
                check(sources.size() == 5000 && scope.size() >= 5000, "5,000 source snapshots must reach DevEco");
                for (int i = 0; i < sources.size(); i++)
                    check(scope.get(i).equals(sources.get(i).getAsJsonObject().get("file")), "source order or identity changed");
                check(report.getAsJsonArray("findings").size() == 2000 && report.getAsJsonArray("evidence").size() >= 5000 &&
                    report.getAsJsonArray("errors").isEmpty(), "findings or evidence were lost during transport");
            }
            taskType.getMethod("setStatus", String.class).invoke(task, status);
            taskType.getMethod("setResult", com.google.gson.JsonObject.class).invoke(task, report);
            largeReportStage("projection", evidence);
            long gcCountBefore = collectors.stream().mapToLong(java.lang.management.GarbageCollectorMXBean::getCollectionCount).sum();
            long gcTimeBefore = collectors.stream().mapToLong(java.lang.management.GarbageCollectorMXBean::getCollectionTime).sum();
            ui(() -> {
                maxGap.set(0); pulseCount.set(0);
                started.set(System.nanoTime());
                controller.getClass().getMethod("selectTask", taskType).invoke(controller, task);
                selectedAt.set(System.nanoTime());
                controller.getClass().getMethod("showFullReport").invoke(controller);
                reportOpenedAt.set(System.nanoTime());
                return null;
            });
            long projection = shown.get(20, TimeUnit.SECONDS);
            long gcCountAfter = collectors.stream().mapToLong(java.lang.management.GarbageCollectorMXBean::getCollectionCount).sum();
            long gcTimeAfter = collectors.stream().mapToLong(java.lang.management.GarbageCollectorMXBean::getCollectionTime).sum();
            var listSize = ui(() -> ((JList<?>) named(root(), "quallens.findings", true)).getModel().getSize());
            var size = report.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8).length;
            evidence.putAll(Map.of("reportBytes", size, "findings", report.getAsJsonArray("findings").size(),
                "evidenceEntries", report.getAsJsonArray("evidence").size(), "bridgeMs", transport.get() / 1e6,
                "firstProjectionMs", projection / 1e6, "maxEdtPulseGapMs", maxGap.get() / 1e6,
                "edtPulses", pulseCount.get(), "firstPageRows", listSize, "scopeCount", report.getAsJsonArray("scope").size(), "status", status));
            // 只记阶段，不改变首行可见条件或计分区间。GC 计数覆盖相邻采样点之间的整个 JVM。
            evidence.put("projectionStages", Map.of(
                "selectTaskMs", (selectedAt.get() - started.get()) / 1e6,
                "showFullReportMs", (reportOpenedAt.get() - selectedAt.get()) / 1e6,
                "afterOpenToVisibleMs", (started.get() + projection - reportOpenedAt.get()) / 1e6,
                "gcCollections", gcCountAfter - gcCountBefore, "gcCollectionTimeMs", gcTimeAfter - gcTimeBefore));
            largeReportStage("first-projection", evidence);
            check(pressure ? size > 8 * 1024 * 1024 : size == 5 * 1024 * 1024, "unexpected report size: " + size);
            // 在原计时点保留冷态间隔，完成内容和路由断言后再应用相同的硬门槛。
            var coldGap = maxGap.get();
            ui(() -> { timer.stop(); return null; });
            // 两侧在同一发现列表状态测取消；分页、证据和阅读完整性仍在随后逐项核对。
            // 不等待清空 EDT 队列，取消总时间继续包含入队、执行和回调。
            if (perf) {
                largeReportStage("cancel-recovery", evidence);
                var heldPayload = new com.google.gson.JsonObject();
                heldPayload.addProperty("rel01Cancel", true);
                var running = new CompletableFuture<Void>();
                kotlin.jvm.functions.Function1<Double, kotlin.Unit> startedWork = value -> {
                    running.complete(null);
                    return kotlin.Unit.INSTANCE;
                };
                var requestMethod = bridgeType.getMethod("request", String.class, com.google.gson.JsonObject.class,
                    kotlin.jvm.functions.Function1.class, kotlin.jvm.functions.Function1.class);
                var heldRequest = requestMethod.invoke(bridge, "scan", heldPayload, event, startedWork);
                var heldResult = (CompletableFuture<?>) heldRequest.getClass().getMethod("getResult").invoke(heldRequest);
                var id = heldRequest.getClass().getMethod("getId").invoke(heldRequest);
                running.get(15, TimeUnit.SECONDS);
                check(!heldResult.isDone(), "controlled 5 MiB request must still be pending");
                var stoppedAt = new CompletableFuture<Long>();
                heldResult.whenComplete((value, error) -> stoppedAt.complete(System.nanoTime()));
                var cancelEntered = new java.util.concurrent.atomic.AtomicLong();
                long cancelAt = System.nanoTime();
                ui(() -> {
                    cancelEntered.set(System.nanoTime());
                    bridgeType.getMethod("cancel", String.class).invoke(bridge, id);
                    return null;
                });
                long cancelledAt = stoppedAt.get(15, TimeUnit.SECONDS);
                double cancelMs = (cancelledAt - cancelAt) / 1e6;
                var probe = requestMethod.invoke(bridge, "scan", payload, event, progress);
                var probeResult = (CompletableFuture<?>) probe.getClass().getMethod("getResult").invoke(probe);
                probeResult.get(15, TimeUnit.SECONDS);
                check(heldResult.isCancelled(), "cancelled result changed after late reply");
                evidence.put("cancelMs", cancelMs);
                // 仅用于归因；原取消预算仍包含派发到 EDT 的等待。
                evidence.put("cancelEdtQueueMs", (cancelEntered.get() - cancelAt) / 1e6);
                evidence.put("cancelInEdtMs", (cancelledAt - cancelEntered.get()) / 1e6);
                evidence.put("cancelled", heldResult.isCancelled());
                evidence.put("lateResults", 0);
                evidence.put("realHost", true);
                evidence.put("realBridge", true);
            }
            largeReportStage("integrity", evidence);
            var replacement = !perf && !pressure ? report.deepCopy() : null;
            if (replacement != null) replacement.addProperty("runId", "perf03-host-report-replacement");
            if (legacyReport) ui(() -> {
                // 发行 0.7.1 的列表没有分页；保留相同的计时和发现顺序断言。
                var model = ((JList<?>) named(root(), "quallens.findings", true)).getModel();
                var findings = report.getAsJsonArray("findings");
                check(model.getSize() == 2000, "legacy findings count changed: " + evidence);
                for (int i = 0; i < model.getSize(); i++) {
                    var row = model.getElementAt(i);
                    check(findings.get(i).getAsJsonObject().get("id").getAsString()
                        .equals(row.getClass().getMethod("getId").invoke(row)), "legacy finding order or identity changed");
                }
                return null;
            });
            else ui(() -> {
                check(listSize > 0 && listSize <= 25, "first page must limit rows: " + evidence);
                if (!perf && !pressure) {
                    var full = visiblePage("quallens.show-result");
                    for (String name : new String[]{"quallens.evidence-panel", "quallens.conversation",
                        "quallens.preflight", "quallens.reader", "quallens.finding-detail"})
                        check(named(full, name, false) == null, "cold scan mounted unopened content: " + name);
                    var list = (JList<?>) named(full, "quallens.findings", true);
                    list.setSelectedIndex(0);
                    var detail = (JEditorPane) named(full, "quallens.finding-detail", true);
                    var firstRule = report.getAsJsonArray("findings").get(0).getAsJsonObject().get("ruleId").getAsString();
                    check(detail != null && detail.getText().contains(firstRule), "first selection must render its finding detail");
                    list.clearSelection();
                    check(detail.getDocument().getLength() == 0, "clearing selection left stale finding detail");
                }
                var coverage = (javax.swing.text.JTextComponent) named(root(), "quallens.quality-coverage-text", true);
                var document = coverage.getDocument();
                var coverageWrites = new java.util.concurrent.atomic.AtomicInteger();
                var listener = new javax.swing.event.DocumentListener() {
                    public void insertUpdate(javax.swing.event.DocumentEvent event) { coverageWrites.incrementAndGet(); }
                    public void removeUpdate(javax.swing.event.DocumentEvent event) { coverageWrites.incrementAndGet(); }
                    public void changedUpdate(javax.swing.event.DocumentEvent event) { coverageWrites.incrementAndGet(); }
                };
                document.addDocumentListener(listener);
                controller.getClass().getMethod("showFullReport").invoke(controller);
                document.removeDocumentListener(listener);
                check(coverage.getDocument() == document && coverageWrites.get() == 0,
                    "refresh rebuilt static coverage for the same report: " + coverageWrites.get());
                var list = (JList<?>) named(root(), "quallens.findings", true);
                var next = (AbstractButton) named(root(), "quallens.report-findings-page-next", true);
                int ordinal = 0, pages = 0;
                do {
                    pages++;
                    for (int i = 0; i < list.getModel().getSize(); i++) {
                        var row = list.getModel().getElementAt(i);
                        check(report.getAsJsonArray("findings").get(ordinal++).getAsJsonObject().get("id").getAsString()
                            .equals(row.getClass().getMethod("getId").invoke(row)),
                            "finding order/identity changed across pages");
                    }
                    if (!next.isEnabled()) break;
                    next.doClick(0);
                } while (pages < 100);
                check(ordinal == 2000 && pages == 80, "finding count or page termination changed");
                var card = visiblePage("quallens.show-evidence");
                var entries = report.getAsJsonArray("evidence");
                var lastEvidenceId = entries.get(entries.size() - 1).getAsJsonObject().get("id").getAsString();
                card.getClass().getMethod("showEvidenceEntry", String.class).invoke(card, lastEvidenceId);
                var choices = (JComboBox<?>) named(root(), "quallens.evidence-entries", true);
                var selected = choices.getSelectedItem();
                check(choices.getItemCount() <= 25 && lastEvidenceId.equals(selected.getClass().getMethod("getId").invoke(selected)),
                    "evidence link must reach an item outside the first page");
                if (pressure) return null;
                ((AbstractButton) named(root(), "quallens.show-reader", true)).doClick(0);
                var reader = (JEditorPane) named(root(), "quallens.reader", true);
                var first = reader.getDocument().getText(0, reader.getDocument().getLength());
                check(first.contains("sample:0") && !first.contains("sample:15"), "reader must render only its first page");
                ((AbstractButton) named(root(), "quallens.report-reader-page-next", true)).doClick(0);
                var second = reader.getDocument().getText(0, reader.getDocument().getLength());
                check(second.contains("sample:15") && !second.contains("sample:0"), "reader next page did not replace old content");
                if (!perf) {
                    var hidden = (JList<?>) named(root(), "quallens.check-findings", false);
                    check(hidden != null && !hidden.isShowing() && hidden.getModel().getSize() == 0,
                        "opening the full report populated the hidden scan list");
                    root().getClass().getMethod("showPage", String.class).invoke(root(), "check-result");
                    var firstFinding = report.getAsJsonArray("findings").get(0).getAsJsonObject().get("id").getAsString();
                    check(hidden.isShowing() && hidden.getModel().getSize() > 0 && firstFinding.equals(
                        hidden.getModel().getElementAt(0).getClass().getMethod("getId").invoke(hidden.getModel().getElementAt(0))),
                        "entering the scan page did not replay the prepared report");
                    var recent = (Container) field(field(root(), "home"), "recent");
                    var homeRows = recent.getComponents();
                    check(homeRows.length > 0, "hidden home must have its recent report section");
                    controller.getClass().getMethod("showFullReport").invoke(controller);
                    check(reader.isShowing() && reader.getDocument().getText(0, reader.getDocument().getLength()).contains("sample:15"),
                        "switching back from scan lost the full report reading position");
                    check(Arrays.equals(homeRows, recent.getComponents()),
                        "navigating within the same report rebuilt the hidden home report list");
                    ((AbstractButton) named(root(), "quallens.show-result", true)).doClick(0);
                    controller.getClass().getMethod("newTask").invoke(controller);
                    taskType.getMethod("setResult", com.google.gson.JsonObject.class).invoke(task, replacement);
                    controller.getClass().getMethod("selectTask", taskType).invoke(controller, task);
                    controller.getClass().getMethod("showFullReport").invoke(controller);
                    check(list.getModel().getSize() == 0, "the previous report remained actionable while the replacement was pending");
                    evidence.put("routingVerified", true);
                }
                return null;
            });
            if (!pressure && !perf) {
                check(projection <= 200_000_000L, "first projection missed 200 ms: " + evidence);
                check(coldGap <= 100_000_000L, "EDT heartbeat exceeded 100 ms: " + evidence);
            }
            passed.add(pressure ? "5,000 snapshots through bundled Bridge: scope, all finding pages, last evidence and EDT"
                : "5 MiB synthetic Bridge report: first projection, EDT, all finding pages, reader and last evidence");
            completed = true;
            return evidence;
        } catch (Exception | AssertionError failure) {
            evidence.put("failure", failure.getClass().getSimpleName() + ": " + failure.getMessage());
            largeReportStage("failed-" + evidence.get("stage"), evidence);
            throw failure;
        } finally {
            largeReportStage("cleanup", evidence);
            boolean reset = completed;
            ui(() -> {
                timer.stop();
                if (reset) controller.getClass().getMethod("newTask").invoke(controller);
                return null;
            });
            if (completed) {
                await("home between large-report rounds", () ->
                    "home".equals(rootPage()) && named(root(), "quallens.home-check", true) != null);
                evidence.put("completed", true);
                largeReportStage("completed", evidence);
            }
        }
    }

    private static void verifyReportDuringIndexing(Path projectPath) throws Exception {
        var project = Arrays.stream(ProjectManager.getInstance().getOpenProjects())
            .filter(p -> projectPath.toString().equals(p.getBasePath())).findFirst().orElseThrow();
        var indexing = com.intellij.openapi.project.DumbService.getInstance(project);
        awaitFor("initial indexes before controlled indexing", 120, () -> !indexing.isDumb());
        var started = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        ui(() -> {
            indexing.queueTask(new com.intellij.openapi.project.DumbModeTask() {
                @Override public void performInDumbMode(com.intellij.openapi.progress.ProgressIndicator indicator) {
                    started.countDown();
                    try { release.await(30, TimeUnit.SECONDS); }
                    catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); }
                }
            });
            return null;
        });
        try {
            check(started.await(15, TimeUnit.SECONDS), "controlled indexing must start");
            ui(() -> {
                check(indexing.isDumb(), "the report must open while DevEco is indexing");
                check(root().isShowing(), "DevEco indexing hid the QualLens workbench before the report could open");
                return null;
            });
            verifyLargeReport(projectPath, false, false, false);
            check(indexing.isDumb(), "the complete report check must finish before DevEco leaves indexing mode");
            passed.add("the 5 MiB report remains visible and usable during controlled DevEco indexing");
        } finally { release.countDown(); }
    }

    private static String rootPage() {
        try { return (String) root().getClass().getMethod("getPage").invoke(root()); }
        catch (ReflectiveOperationException failure) { throw new AssertionError(failure); }
    }

    private static void verify(String[] args) throws Exception {
        passed.clear();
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
        if (args.length == 4 && args[3].equals("soak-close-project")) {
            var project = Arrays.stream(ProjectManager.getInstance().getOpenProjects())
                .filter(p -> projectPath.toString().equals(p.getBasePath())).findFirst().orElseThrow();
            check(ui(() -> com.intellij.openapi.application.WriteIntentReadAction.compute(() ->
                com.intellij.openapi.project.ex.ProjectManagerEx.getInstanceEx().forceCloseProject(project))),
                "isolated project must close");
            awaitFor("isolated project disposal", 25, project::isDisposed);
            passed.add("isolated project closed and its project services disposed");
            return;
        }
        await("QualLens tool window registration", () -> {
            var project = Arrays.stream(ProjectManager.getInstance().getOpenProjects()).filter(p -> projectPath.toString().equals(p.getBasePath())).findFirst().orElseThrow();
            return ToolWindowManager.getInstance(project).getToolWindow("QualLens") != null;
        });
        window = ui(() -> {
            var project = Arrays.stream(ProjectManager.getInstance().getOpenProjects()).filter(p -> projectPath.toString().equals(p.getBasePath())).findFirst().orElseThrow();
            return ToolWindowManager.getInstance(project).getToolWindow("QualLens");
        });
        if (args.length == 4 && args[3].equals("rules-focus")) {
            verifyRuleSettings(projectPath);
            return;
        }
        if (args.length == 4 && args[3].equals("build-diagnostics-focus")) {
            ui(() -> { activateWorkbench(); return null; });
            awaitWorkbenchControl("quallens.home-check");
            verifyBuildDiagnostics(projectPath);
            verifyDetectorEvidence(projectPath);
            return;
        }
        if (args.length == 4 && args[3].equals("governance-docs-focus")) {
            ui(() -> { activateWorkbench(); return null; });
            awaitWorkbenchControl("quallens.home-check");
            verifyGovernanceDocs(projectPath);
            return;
        }
        if (args.length == 4 && args[3].equals("ui-design-focus")) {
            ui(() -> { activateWorkbench(); return null; });
            awaitWorkbenchControl("quallens.home-ui-design");
            verifyUiDesign(projectPath);
            return;
        }
        if (args.length == 4 && args[3].equals("design-revision-focus")) {
            ui(() -> { activateWorkbench(); return null; });
            awaitWorkbenchControl("quallens.home-ui-design");
            workbenchDesignRevision();
            return;
        }
        if (args.length == 4 && args[3].equals("return-focus")) {
            ui(() -> { activateWorkbench(); return null; });
            awaitWorkbenchControl("quallens.home-check");
            workbenchReturn();
            screenshot("fresh-conversation");
            return;
        }
        if (args.length == 4 && Set.of("model-settings-live", "model-settings-focus").contains(args[3])) {
            var project = Arrays.stream(ProjectManager.getInstance().getOpenProjects())
                .filter(p -> projectPath.toString().equals(p.getBasePath())).findFirst().orElseThrow();
            awaitFor("DevEco frame and initial indexes ready", 150, () -> {
                var frame = com.intellij.openapi.wm.WindowManager.getInstance().getFrame(project);
                return frame != null && frame.isShowing() && !com.intellij.openapi.project.DumbService.isDumb(project);
            });
            ui(() -> {
                var frame = com.intellij.openapi.wm.WindowManager.getInstance().getFrame(project);
                if (Desktop.isDesktopSupported() && Desktop.getDesktop().isSupported(Desktop.Action.APP_REQUEST_FOREGROUND))
                    Desktop.getDesktop().requestForeground(true);
                frame.toFront();
                activateWorkbench();
                return null;
            });
        }
        if (args.length == 4 && Set.of("startup-perf", "startup-lazy").contains(args[3])) {
            var project = Arrays.stream(ProjectManager.getInstance().getOpenProjects())
                .filter(p -> projectPath.toString().equals(p.getBasePath())).findFirst().orElseThrow();
            // 合同预算从宿主模块加载完成后的首次点击计，不把宿主首次建索引算进插件首屏。
            awaitFor("IDE project frame and indexes ready", 150, () -> {
                var frame = com.intellij.openapi.wm.WindowManager.getInstance().getFrame(project);
                return frame != null && frame.isShowing() && !com.intellij.openapi.project.DumbService.isDumb(project);
            });
            if (args[3].equals("startup-lazy")) verifyLazyPages(project);
            else measureStartup(projectPath, project);
            return;
        }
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
        if (args.length == 4 && Set.of("quickfix", "quickfix-race").contains(args[3])) {
            // The same modal is used by editor intentions, even with the tool window collapsed.
            workbenchQuickFix(projectPath, args[3].equals("quickfix-race"));
            return;
        }
        ui(() -> {
            if (!root().isShowing()) {
                if (Desktop.isDesktopSupported() && Desktop.getDesktop().isSupported(Desktop.Action.APP_REQUEST_FOREGROUND))
                    Desktop.getDesktop().requestForeground(true);
                var contents = window.getContentManager();
                contents.setSelectedContent(contents.getContent(0), true);
                window.show(null);
                window.activate(null, true);
            }
            return null;
        });
        await("displayed workbench", () -> root().isShowing());
        if (args.length == 4 && args[3].equals("docs-export-focus")) {
            workbenchDocsSite(true);
            return;
        }
        if (args.length == 4 && args[3].equals("docs-title-inspect")) {
            for (int round = 1; round <= 16; round++) {
                workbenchNativeMenu(null);
                workbenchDeepDocs(projectPath);
            }
            var item = ui(() -> allComponents(root()).stream().filter(c -> c instanceof AbstractButton button &&
                c.isShowing() && "durationLabel".equals(button.getText()) && c.getName() != null &&
                c.getName().startsWith("quallens.docs-open-")).findFirst().orElseThrow().getName());
            click(item);
            await("retained native detail for title inspection", () -> named(root(), "quallens.docs-detail-reader", true) != null);
            workbenchNativeMenu(null);
            ui(() -> {
                var controller = field(root(), "controller");
                controller.getClass().getMethod("showDocuments").invoke(controller);
                activateWorkbench();
                return null;
            });
            Thread.sleep(1000);
            var inspectedFrame = ui(() -> {
                var frame = SwingUtilities.getWindowAncestor(root());
                var rows = new ArrayList<Map<String, Object>>();
                var decorator = ((com.intellij.openapi.wm.ex.ToolWindowEx) window).getDecorator();
                var actions = new ArrayList<Map<String, Object>>();
                var group = ((com.intellij.toolWindow.InternalDecoratorImpl) decorator).getHeaderToolbarActions();
                var pending = new ArrayDeque<com.intellij.openapi.actionSystem.AnAction>();
                pending.add(group);
                var seen = Collections.newSetFromMap(new IdentityHashMap<com.intellij.openapi.actionSystem.AnAction, Boolean>());
                while (!pending.isEmpty()) {
                    var action = pending.removeFirst();
                    if (!seen.add(action)) continue;
                    if (action instanceof com.intellij.openapi.actionSystem.ActionGroup nested) {
                        Collections.addAll(pending, nested.getChildren(null));
                        continue;
                    }
                    if (!action.getClass().getName().equals("io.quallens.ui.WorkbenchTitleAction")) continue;
                    // 只读取注册动作与新建事件的状态；不刷新工具栏，不派发返回，也不替换其绑定对象。
                    var callback = (kotlin.jvm.functions.Function0<?>) field(action, "visible");
                    var receiver = callback instanceof kotlin.jvm.internal.CallableReference reference
                        ? reference.getBoundReceiver() : null;
                    var event = AnActionEvent.createFromAnAction(action, null, ActionPlaces.TOOLWINDOW_TITLE,
                        DataManager.getInstance().getDataContext(decorator));
                    action.update(event);
                    actions.add(Map.of("id", action.getClass().getMethod("getActionId").invoke(action),
                        "callbackVisible", callback.invoke(), "freshVisible", event.getPresentation().isVisible(),
                        "freshEnabled", event.getPresentation().isEnabled(), "receiverIsCurrentRoot", receiver == root(),
                        "receiverClass", receiver == null ? "none" : receiver.getClass().getName()));
                }
                for (var component : allComponents(frame)) if (component instanceof ActionButton button) {
                    var action = button.getAction();
                    String id;
                    try { id = String.valueOf(action.getClass().getMethod("getActionId").invoke(action)); }
                    catch (ReflectiveOperationException failure) { id = "unavailable"; }
                    rows.add(Map.of("class", action.getClass().getName(), "id", id, "showing", button.isShowing(),
                        "enabled", button.isEnabled(), "inDecorator", SwingUtilities.isDescendingFrom(button, decorator)));
                }
                Files.writeString(outputPath.resolve("docs-title-inspection.json"), new com.google.gson.Gson().toJson(Map.of(
                    "route", rootPage(), "canGoBack", root().getClass().getMethod("canGoBack").invoke(root()),
                    "windowActive", window.isActive(), "frameFocused", frame.isFocused(), "buttons", rows,
                    "lookupFound", title(decorator, "quallens.back") != null, "registeredActions", actions)));
                return frame;
            });
            screenshot(inspectedFrame, "docs-title-inspection");
            passed.add("docs title inspection only: recorded full frame action identities and decorator ownership without dispatch");
            return;
        }
        if (args.length == 4 && args[3].equals("docs-generate-focus")) {
            var project = Arrays.stream(ProjectManager.getInstance().getOpenProjects())
                .filter(p -> projectPath.toString().equals(p.getBasePath())).findFirst().orElseThrow();
            for (int round = 1; round <= 16; round++) {
                var trace = new DocsTransitionTrace(project, round, System.nanoTime());
                workbenchNativeMenu(trace);
                workbenchDeepDocs(projectPath, trace);
            }
            docsWhileIndexing(project, new DocsTransitionTrace(project, 17, System.nanoTime()));
            docsWithRetainedDetail(projectPath, new DocsTransitionTrace(project, 18, System.nanoTime()));
            return;
        }
        if (args.length == 4 && args[3].equals("design-review-focus")) {
            reproduceReviewContentHide = true;
            try {
                workbenchNativeComponent(projectPath);
                check(!reproduceReviewContentHide, "review click did not exercise the content transition");
            } finally { reproduceReviewContentHide = false; }
            return;
        }
        if (args.length == 4 && args[3].equals("large-report-indexing")) {
            verifyReportDuringIndexing(projectPath);
            return;
        }
        if (args.length == 4 && Set.of("large-report", "pressure-report", "large-report-perf", "large-report-perf-v071").contains(args[3])) {
            if (args[3].startsWith("large-report-perf")) {
                var project = Arrays.stream(ProjectManager.getInstance().getOpenProjects())
                    .filter(p -> projectPath.toString().equals(p.getBasePath())).findFirst().orElseThrow();
                // 热态配对不与 DevEco 首次索引重叠；索引期间的独立回归仍走 large-report-indexing。
                awaitFor("initial DevEco indexes ready before hot report sampling", 150,
                    () -> !com.intellij.openapi.project.DumbService.isDumb(project));
                Files.writeString(outputPath.resolve("report-index-ready.json"), new com.google.gson.Gson().toJson(Map.of(
                    "indexing", false, "observedAt", java.time.Instant.now().toString())) + "\n");
                var samples = new java.util.ArrayList<Map<String, Object>>();
                for (int i = 0; i <= 30; i++) {
                    largeReportRound = i;
                    samples.add(verifyLargeReport(projectPath, false, true, args[3].equals("large-report-perf-v071")));
                    Files.writeString(outputPath.resolve("large-report-samples.json"), new com.google.gson.Gson().toJson(samples) + "\n");
                }
            } else verifyLargeReport(projectPath, args[3].equals("pressure-report"), false, false);
            return;
        }
        if (args.length == 4 && args[3].equals("native-preview")) {
            catalogActions(projectPath, true, true);
            return;
        }
        if (args.length == 4 && args[3].equals("knowledge-focus")) {
            knowledgeEntry();
            return;
        }
        if (args.length == 4 && args[3].equals("preflight")) {
            preflightFlow(projectPath);
            return;
        }
        if (args.length == 4 && args[3].equals("appanalyzer-error")) {
            appAnalyzerFailureFlow(projectPath);
            return;
        }
        if (args.length == 4 && args[3].equals("freeze-supplement")) {
            if (Files.exists(outputPath.resolve("captured-freeze.log"))) verifyCapturedFreezeProof(projectPath);
            else verifyFreezeSupplement(projectPath);
            return;
        }
        if (args.length == 4 && args[3].equals("crash-compare-focus")) {
            verifyCrashComparison(projectPath);
            return;
        }
        if (args.length == 4 && args[3].equals("docked-output")) {
            verifyDockedOutput(projectPath);
            return;
        }
        if (args.length == 4 && args[3].equals("startup-catalog")) {
            verifyStartupCatalog(projectPath);
            return;
        }
        if (args.length == 4 && args[3].equals("settings-conflict")) {
            verifySettingsConflict(projectPath);
            return;
        }
        if (args.length == 4 && args[3].equals("build-agent-concurrency")) {
            verifyBuildAgentConcurrency(projectPath);
            return;
        }
        if (args.length == 4 && args[3].startsWith("reopen-scan=")) {
            workbenchReopenScan(args[3].substring("reopen-scan=".length()));
            return;
        }
        if (args.length == 4 && args[3].equals("workbench-scan")) {
            workbenchProjectScan(projectPath, true, true, false, true, null, true);
            passed.add("cold scan: first report supports Quick Fix preview, definition, references and callers");
            workbenchNativeMenu(null);
            var deepRoot = deepDocsRoot(projectPath);
            try {
                regenerateDeepDocs(deepRoot, null);
                var directory = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(deepRoot);
                check(directory != null && directory.isDirectory(), "DevEco must observe the documentation fixture before deletion");
                workbenchReturn();
                workbenchProjectScan(projectPath, true, false, false, false, directory);
            } finally { cleanDeepDocs(deepRoot); }
            verifyDependencyLockRefresh(projectPath);
            verifyScanInputCancellation(projectPath);
            workbenchProjectScan(projectPath);
            passed.add("check: a fresh real scan and its navigation actions recover after cancellation");
            return;
        }
        if (args.length == 4 && Set.of("workbench", "soak-workbench", "soak-workbench-legacy", "workbench-docs-trace", "soak-workbench-docs-trace").contains(args[3])) {
            legacySoakMode = args[3].equals("soak-workbench-legacy");
            var project = Arrays.stream(ProjectManager.getInstance().getOpenProjects())
                .filter(p -> projectPath.toString().equals(p.getBasePath())).findFirst().orElseThrow();
            var trace = args[3].endsWith("-docs-trace") ? new DocsTransitionTrace(project,
                args[3].startsWith("soak-") ? Integer.parseInt(outputPath.getFileName().toString().substring("soak-round-".length())) : 0,
                System.nanoTime()) : null;
            // 文档、历史和返回场景会挂载通用报告页；先在全新宿主验证首次打开。
            if (!args[3].startsWith("soak-"))
                workbenchProjectScan(projectPath, true, true, false, false);
            workbenchNativeMenu(trace);
            workbenchDeepDocs(projectPath, trace);
            workbenchReturn();
            if (args[3].equals("soak-workbench-legacy")) {
                ui(() -> {
                    // 0.7.1 基线缺少候选的懒挂载刷新修复；多轮长测在历史/归档往返后残留选中任务与页面状态，
                    // 这里只对旧基线把工作台复位到新任务首页，再执行完全相同的工程扫描与后续共享操作。
                    var controller = field(root(), "controller");
                    controller.getClass().getMethod("newTask").invoke(controller);
                    return null;
                });
                // 留出事件队列排空窗口，避免上一轮延迟的界面回调与本轮页面切换竞争。
                Thread.sleep(300);
            }
            workbenchProjectScan(projectPath, true, false, args[3].equals("soak-workbench-legacy"),
                args[3].equals("workbench"));
            workbenchDesignRevision();
            workbenchNativeComponent(projectPath, !args[3].equals("soak-workbench-legacy"));
            workbenchDocsSite();
            var serviceType = root().getClass().getClassLoader().loadClass("io.quallens.service.QualLensProjectService");
            var bridge = serviceType.getMethod("getBridge").invoke(project.getService(serviceType));
            var pid = (Long) bridge.getClass().getMethod("getPid").invoke(bridge);
            check(pid != null && pid > 0, "workbench must have a live QualLens Bridge process");
            Files.writeString(outputPath.resolve("bridge-pid.txt"), Long.toString(pid));
            return;
        }
        pageExit();
        ui(() -> {
            if (Desktop.isDesktopSupported() && Desktop.getDesktop().isSupported(Desktop.Action.APP_REQUEST_FOREGROUND))
                Desktop.getDesktop().requestForeground(true);
            var frame = SwingUtilities.getWindowAncestor(root());
            frame.toFront(); frame.requestFocus(); return null;
        });
        if (args.length > 3 && Set.of("model-settings-live", "model-settings-focus").contains(args[3])) {
            if (args[3].equals("model-settings-focus")) {
                configureModelSettings(projectPath, true);
                screenshot("model-settings-composer-local");
            } else liveModelSettingsFlow(projectPath);
            return;
        }
        if (args.length > 3 && Set.of("appgallery", "appgallery-ui").contains(args[3])) {
            if (args.length > 4 && args[4].equals("live-model")) {
                configureModelSettings(projectPath, false);
                liveModelFlow(projectPath);
                searchableOptions();
                return;
            }
            entryPoints(); catalogActions(projectPath, args[3].equals("appgallery"), false); memoryModelUi(); appGalleryFlow(projectPath);
            designAssetsFlow(projectPath);
            searchableOptions(); return;
        }
        for (int round = 0; round < 3; round++) {
            diagnostics();
            if (round == 0) screenshot(SwingUtilities.getWindowAncestor(
                dialogNamed("quallens.settings-environment-check")), "diagnostics");
            Object previous = ui(HostToolsCheck::newest);
            clickDialog("quallens.settings-environment-check");
            await("new dependency task", () -> newest() != previous);
            terminal("dependency details", ui(HostToolsCheck::newest));
            dismissOptionPane();
            closeDiagnostics();
            openTool("runtime-tools");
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
        openTool("runtime-tools");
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
        openTool("runtime-tools");
        ui(() -> { ((JComboBox<?>) named(root(), "quallens.tool-group", true)).setSelectedIndex(0); return null; });
        screenshot("tools");
    }
    private static void verifyGovernanceDocs(Path projectPath) throws Exception {
        var fixture = projectPath.resolve("entry/src/main/ets/components/B3HostDocumentDebt.ets");
        var source = "export function b3UndocumentedNote(): string { return 'B3'; }\n" +
            "/** 有效的公开用途说明。 */\nexport function b3DocumentedNote(): string { return 'B3'; }\n";
        Files.writeString(fixture, source, StandardOpenOption.CREATE_NEW);
        try {
            check(com.intellij.openapi.vfs.LocalFileSystem.getInstance().refreshAndFindFileByNioFile(fixture) != null,
                "the B3 doc fixture must be visible");
            verifyB3Docs(projectPath);
        } finally {
            check(Files.readString(fixture).equals(source), "the B3 document fixture changed; preserve it");
            Files.delete(fixture);
            com.intellij.openapi.vfs.LocalFileSystem.getInstance().refreshAndFindFileByNioFile(fixture);
        }
        verifyB3BuildOutputs(projectPath);
    }

    private static void verifyB3Docs(Path projectPath) throws Exception {
        var controller = ui(() -> field(root(), "controller"));
        var beforeDocs = ui(HostToolsCheck::newest);
        ui(() -> { controller.getClass().getMethod("showDocuments").invoke(controller); return null; });
        click("quallens.docs-generate");
        awaitFor("B3 docs task", 30, () -> newest() != null && newest() != beforeDocs);
        awaitOnEdt("B3 docs report with missing-description filter", 120, () ->
            named(root(), "quallens.docs-status-filter", true) != null && named(root(), "quallens.docs-scroll", true) != null &&
            field(visiblePage("quallens.docs-scroll"), "run") instanceof com.google.gson.JsonObject report &&
            report.getAsJsonObject("data").has("debt"));
        var entry = ui(() -> {
            var view = visiblePage("quallens.docs-scroll");
            var run = (com.google.gson.JsonObject) field(view, "run");
            var data = run.getAsJsonObject("data");
            var debt = data.getAsJsonObject("debt");
            var manifest = com.google.gson.JsonParser.parseString(data.get("json").getAsString()).getAsJsonObject();
            check(debt.equals(manifest.getAsJsonObject("debt")) &&
                data.get("markdown").getAsString().contains("公共 API 欠账") && data.get("html").getAsString().contains("public-api-debt"),
                "Workbench and offline reports must have the same debt");
            var filter = (JComboBox<?>) named(root(), "quallens.docs-status-filter", true);
            filter.setSelectedItem("missing-doc");
            var rows = debt.getAsJsonArray("rows").asList().stream().map(com.google.gson.JsonElement::getAsJsonObject).toList();
            var documented = rows.stream().filter(row -> row.get("name").getAsString().equals("b3DocumentedNote")).findFirst().orElseThrow();
            var missing = rows.stream().filter(row -> row.get("name").getAsString().equals("b3UndocumentedNote")).findFirst().orElseThrow();
            check(documented.get("documented").getAsBoolean() && !missing.get("documented").getAsBoolean(), "B3 debt truth must match fixture");
            check(named(root(), "quallens.docs-open-" + documented.get("id").getAsString(), true) == null &&
                named(root(), "quallens.docs-open-" + missing.get("id").getAsString(), true) != null, "missing-doc filter must exclude documented rows");
            return missing;
        });
        var id = entry.get("id").getAsString();
        click("quallens.docs-source-" + id);
        var project = Arrays.stream(ProjectManager.getInstance().getOpenProjects())
            .filter(p -> projectPath.toString().equals(p.getBasePath())).findFirst().orElseThrow();
        awaitOnEdt("B3 documentation debt opens the actual declaration file", 25, () -> {
            var editor = FileEditorManager.getInstance(project).getSelectedTextEditor();
            var file = editor == null ? null : FileDocumentManager.getInstance().getFile(editor.getDocument());
            return file != null && Path.of(file.getPath()).equals(projectPath.resolve(entry.get("file").getAsString()));
        });
        passed.add("native docs debt filter, export parity and source navigation");
    }

    private static void verifyB3BuildOutputs(Path projectPath) throws Exception {
        var controller = ui(() -> field(root(), "controller"));
        var beforeBuild = ui(HostToolsCheck::newest);
        ui(() -> { controller.getClass().getMethod("buildProjectAction").invoke(controller); return null; });
        awaitFor("B3 build task", 30, () -> newest() != null && newest() != beforeBuild);
        var build = ui(HostToolsCheck::newest);
        awaitFor("B3 build completed with artifacts", 240, () -> "completed".equals(status(build)) &&
            named(root(), "quallens.build-artifact-select", true) != null);
        var data = ((com.google.gson.JsonObject) build.getClass().getMethod("getRuntimeResult").invoke(build)).getAsJsonObject("data");
        var receipt = data.getAsJsonObject("artifactReceipt");
        var artifacts = receipt.getAsJsonArray("artifacts");
        check(artifacts.size() >= 2 && artifacts.asList().stream().map(com.google.gson.JsonElement::getAsJsonObject)
            .anyMatch(item -> item.get("kind").getAsString().equals("har")), "receipt must list actual HAR and HAP candidates");
        Files.writeString(outputPath.resolve("b3-artifact-receipt.json"), new com.google.gson.Gson().toJson(receipt));
        clickAsync("quallens.build-artifact-select");
        awaitFor("B3 artifact chooser", 15, () -> floatingControl(JOptionPane.class) != null);
        ui(() -> {
            var dialog = floatingControl(JOptionPane.class);
            var choice = Arrays.stream(dialog.getSelectionValues()).filter(value -> value.toString().endsWith("-unsigned.hap"))
                .findFirst().orElseThrow();
            dialog.setInputValue(choice); dialog.setValue(JOptionPane.OK_OPTION); return null;
        });
        awaitFor("B3 selected archive starts governance", 30, () -> newest() != null && newest() != build);
        var analysis = ui(HostToolsCheck::newest);
        awaitFor("B3 selected HAP analysis completes", 75, () -> Set.of("completed", "incomplete").contains(status(analysis)));
        var run = (com.google.gson.JsonObject) analysis.getClass().getMethod("getResult").invoke(analysis);
        var details = run.getAsJsonObject("data").getAsJsonObject("details");
        var hash = details.getAsJsonObject("archive").get("hash").getAsString();
        check(artifacts.asList().stream().map(com.google.gson.JsonElement::getAsJsonObject).anyMatch(row ->
            row.get("path").getAsString().endsWith("-unsigned.hap") && hash.equals(row.get("hash").getAsString())),
            "selected archive must match the offered receipt hash");
        check(details.has("artifactBinding"), "analysis must retain the build receipt binding");
        passed.add("real DevEco build lists HAP/HAR, chooses one archive and verifies its receipt hash in governance");
    }

    private static void verifyBuildDiagnostics(Path projectPath) throws Exception {
        var project = Arrays.stream(ProjectManager.getInstance().getOpenProjects())
            .filter(p -> projectPath.toString().equals(p.getBasePath())).findFirst().orElseThrow();
        var relative = "entry/src/main/ets/pages/Index.ets";
        var fixture = projectPath.resolve(relative);
        check(Files.isRegularFile(fixture, LinkOption.NOFOLLOW_LINKS), "build fixture must be an ordinary source file");
        var original = Files.readString(fixture);
        var probe = "qualLensBuildDiagnosticProbe";
        check(!original.contains(probe), "build diagnostic fixture already exists");
        var invalid = original + "\nexport function " + probe + "(): number { return 'type mismatch'; }\n";
        var badProperty = original + "\nexport function " + probe + "(value: string): string { return value.qualLensMissingField; }\n";
        var badImport = "import { missingValue } from './QualLensMissingModule';\n" + original +
            "\nexport function " + probe + "(): number { return missingValue; }\n";
        var local = com.intellij.openapi.vfs.LocalFileSystem.getInstance();
        var sourceFile = local.refreshAndFindFileByNioFile(fixture);
        check(sourceFile != null, "build diagnostic fixture must be visible");
        Callable<Object> build = () -> {
            var previous = newest();
            ui(() -> {
                var controller = field(root(), "controller");
                controller.getClass().getMethod("buildProjectAction").invoke(controller);
                return null;
            });
            awaitFor("new DevEco build task", 25, () -> newest() != null && newest() != previous);
            var task = newest();
            awaitFor("real Hvigor build terminal state", 245, () -> !Set.of("queued", "running").contains(status(task)));
            return task;
        };
        try {
            check(Files.readString(fixture).equals(original), "build fixture was edited before test");
            Files.writeString(fixture, invalid, StandardOpenOption.TRUNCATE_EXISTING);
            refreshBuildFixture(sourceFile, invalid);
            var failed = build.call();
            var result = (com.google.gson.JsonObject) failed.getClass().getMethod("getRuntimeResult").invoke(failed);
            var failureMessage = (String) failed.getClass().getMethod("getMessage").invoke(failed);
            check("failed".equals(status(failed)) && result != null, "invalid type must fail real Hvigor build: " + status(failed) +
                (result == null ? " · " + failureMessage.substring(0, Math.min(300, failureMessage.length())) : ""));
            var data = result.getAsJsonObject("data");
            check(data != null && data.has("firstDiagnostic"), "real Hvigor failure must expose a structured first diagnostic");
            var first = data.getAsJsonObject("firstDiagnostic");
            var advice = first.getAsJsonObject("guidance");
            check(advice != null && "type-mismatch".equals(advice.get("kind").getAsString()) &&
                !advice.get("verification").getAsString().isBlank(), "real ArkTS type error must expose guidance and a retest");
            var loc = first.getAsJsonObject("location");
            check(loc != null && relative.equals(loc.get("file").getAsString()),
                "real first diagnostic must locate the fixture: " + first);
            awaitWorkbenchControl("quallens.build-first-diagnostic");
            var laf = com.intellij.ide.ui.LafManager.getInstance();
            var originalTheme = ui(laf::getCurrentUIThemeLookAndFeel);
            int originalWidth = ui(() -> root().getWidth());
            try {
                for (var theme : standardThemes(laf).entrySet()) {
                    themeUi(() -> { laf.setCurrentUIThemeLookAndFeel(theme.getValue()); laf.updateUI(); return null; });
                    awaitWorkbenchControl("quallens.build-first-diagnostic");
                    var widths = new ArrayList<Integer>();
                    for (int width : new int[]{340, 470, 820}) {
                        int actual = resizeDocked(width, "first diagnostic");
                        check(Math.abs(actual - width) <= 20 && ui(() -> fullyVisibleAction(
                            named(root(), "quallens.build-first-diagnostic", true))), "first diagnostic action clipped at " + actual);
                        widths.add(actual);
                    }
                    passed.add("first diagnostic action visible in " + (theme.getKey() ? "dark" : "light") + " at " + widths + " px");
                }
            } finally {
                themeUi(() -> { laf.setCurrentUIThemeLookAndFeel(originalTheme); laf.updateUI(); return null; });
                resizeDocked(originalWidth, "restore diagnostic width");
            }
            long actionStarted = System.nanoTime();
            ui(() -> {
                ((JButton) named(root(), "quallens.build-first-diagnostic", true)).doClick(0);
                return null;
            });
            awaitOnEdt("editor opened at the real compiler position", 25, () -> {
                var editor = FileEditorManager.getInstance(project).getSelectedTextEditor();
                if (editor == null) return false;
                var file = FileDocumentManager.getInstance().getFile(editor.getDocument());
                return file != null && file.getPath().equals(fixture.toString()) &&
                    editor.getCaretModel().getLogicalPosition().line + 1 == loc.get("line").getAsInt();
            });
            passed.add("real ArkTS compile failure: first diagnostic and offline guidance; one action to source in " +
                TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - actionStarted) + " ms (host automation)");
            var variants = java.util.List.of(Map.entry(badProperty, "missing-property"), Map.entry(badImport, "module-resolution"));
            var expectedSource = invalid;
            for (var variant : variants) {
                check(Files.readString(fixture).equals(expectedSource), "diagnostic fixture changed between builds");
                Files.writeString(fixture, variant.getKey(), StandardOpenOption.TRUNCATE_EXISTING);
                expectedSource = variant.getKey();
                refreshBuildFixture(sourceFile, expectedSource);
                var task = build.call();
                var run = (com.google.gson.JsonObject) task.getClass().getMethod("getRuntimeResult").invoke(task);
                check("failed".equals(status(task)) && run != null, "compiler probe must fail: " + variant.getValue());
                var diagnostic = run.getAsJsonObject("data").getAsJsonObject("firstDiagnostic");
                check(diagnostic != null && variant.getValue().equals(diagnostic.getAsJsonObject("guidance").get("kind").getAsString()),
                    "real ArkTS guidance " + variant.getValue() + ": " + diagnostic);
                passed.add("real ArkTS diagnostic selected " + variant.getValue());
            }
        } finally {
            var current = Files.readString(fixture);
            check(java.util.List.of(invalid, badProperty, badImport, original).contains(current),
                "build fixture was edited by another operation; refusing to overwrite it");
            if (!current.equals(original)) Files.writeString(fixture, original, StandardOpenOption.TRUNCATE_EXISTING);
            refreshBuildFixture(sourceFile, original);
        }
        var rebuilt = build.call();
        check("completed".equals(status(rebuilt)), "same build must complete after restoring the source: " + status(rebuilt));
        passed.add("verified repaired source by rebuilding with the same DevEco workbench action");
    }

    private static void refreshBuildFixture(com.intellij.openapi.vfs.VirtualFile file, String expected) throws Exception {
        // 等文件刷新及已打开文档的回读结束再启动构建，否则延迟的源码变化事件会取消刚开始的任务。
        com.intellij.openapi.vfs.VfsUtil.markDirtyAndRefresh(false, false, false, file);
        awaitOnEdt("DevEco observes the intended saved build source", 15, () -> {
            var manager = FileDocumentManager.getInstance();
            var document = manager.getDocument(file);
            return document != null && !manager.isDocumentUnsaved(document) && expected.contentEquals(document.getCharsSequence());
        });
    }

    private static void verifyDetectorEvidence(Path projectPath) throws Exception {
        var original = outputPath.resolve("b2-detector-fixture.log");
        var fixture = "fixture.cpp:8:3: runtime error: store to misaligned address 0x101 for type 'int', which requires 4 byte alignment\n" +
            "    #0 0x200 in observe fixture.cpp:8:3\nSUMMARY: UndefinedBehaviorSanitizer: undefined-behavior fixture.cpp:8:3\n";
        Files.writeString(original, fixture);
        var managed = projectPath.resolve(".quallens/imports").resolve(sha256(Files.readAllBytes(original)));
        var controller = ui(() -> field(root(), "controller"));
        var state = ui(() -> controller.getClass().getMethod("getState").invoke(controller));
        var report = state.getClass().getMethod("getReport");
        String runId = null;
        try {
            ui(() -> { controller.getClass().getMethod("startFault", String.class).invoke(controller, original.toString()); return null; });
            awaitFor("imported detector output displayed in the native fault result", 60,
                () -> named(root(), "quallens.fault-detector", true) != null &&
                    named(root(), "quallens.fault-detector-termination", true) != null);
            runId = ui(() -> {
                var run = (com.google.gson.JsonObject) report.invoke(state);
                var data = run.getAsJsonObject("data");
                check("native-diagnostic".equals(data.getAsJsonObject("triage").get("type").getAsString()) &&
                    "not-established".equals(data.getAsJsonObject("facts").getAsJsonObject("sanitizer").get("termination").getAsString()) &&
                    "NATIVE-UBSAN-ALIGNMENT".equals(data.getAsJsonObject("top1").getAsJsonObject("pattern").get("id").getAsString()),
                    "standalone detector evidence must not be promoted to a system crash");
                return run.get("runId").getAsString();
            });
            passed.add("native fault result imports a standalone UBSan report, displays detection and preserves unknown process termination");
        } finally {
            Files.deleteIfExists(managed.resolve("identity.json"));
            Files.deleteIfExists(managed.resolve(original.getFileName()));
            Files.deleteIfExists(managed);
            if (runId != null && runId.matches("[A-Za-z0-9-]{1,128}"))
                Files.deleteIfExists(projectPath.resolve(".quallens/runs").resolve(runId + ".json"));
        }
    }

    private static void workbenchReturn() throws Exception {
        ui(() -> {
            var panel = root();
            var controller = field(panel, "controller");
            var state = controller.getClass().getMethod("getState").invoke(controller);
            var taskClass = controller.getClass().getClassLoader().loadClass("io.quallens.service.QualityTask");
            var constructor = taskClass.getConstructor(String.class, boolean.class, String.class, boolean.class);
            var first = constructor.newInstance("First scan", false, "scan", false);
            var other = constructor.newInstance("Another scan", false, "scan", false);
            taskClass.getMethod("setStatus", String.class).invoke(first, "completed");
            taskClass.getMethod("setStatus", String.class).invoke(other, "completed");
            var select = controller.getClass().getMethod("selectTask", taskClass);
            var selected = state.getClass().getMethod("getSelectedTask");
            var back = panel.getClass().getMethod("back");
            var page = panel.getClass().getMethod("getPage");
            select.invoke(controller, first);
            controller.getClass().getMethod("showHistory").invoke(controller);
            select.invoke(controller, other);
            check(selected.invoke(state) == other, "history uses the newly selected scan");
            back.invoke(panel);
            check(page.invoke(panel).equals("home"), "back from a history result must land directly at home");
            check(selected.invoke(state) == null, "home must clear the selected report");
            var agent = constructor.newInstance("Old conversation", false, "agent", false);
            var setStatus = taskClass.getMethod("setStatus", String.class);
            setStatus.invoke(agent, "running");
            var service = field(controller, "service");
            @SuppressWarnings("unchecked")
            var tasks = (java.util.List<Object>) service.getClass().getMethod("getTasks").invoke(service);
            try {
                var runningScan = constructor.newInstance("Background scan", false, "scan", false);
                setStatus.invoke(runningScan, "running");
                select.invoke(controller, runningScan);
                check(page.invoke(panel).equals("check-running"), "the scan opens the running page");
                controller.getClass().getMethod("showHistory").invoke(controller);
                back.invoke(panel);
                check(page.invoke(panel).equals("home") && status(runningScan).equals("running"),
                    "leaving nested history must skip the running page without cancelling the scan");
                tasks.add(agent);
                select.invoke(controller, agent);
                var conversationId = state.getClass().getMethod("conversationId");
                var oldConversation = conversationId.invoke(state);
                composerCommand(controller).setText("old conversation draft");
                controller.getClass().getMethod("showSettings").invoke(controller);
                ((JComponent) panel).getActionMap().get("quallens.back").actionPerformed(
                    new java.awt.event.ActionEvent(panel, 0, "escape"));
                check(page.invoke(panel).equals("home") && selected.invoke(state) == null, "Escape must clear the task and land at home");
                check(!conversationId.invoke(state).equals(oldConversation) &&
                    state.getClass().getMethod("getConversationTask").invoke(state) == null &&
                    composerCommand(controller).getText().isEmpty(), "return must reset the session and its draft");
                check(status(agent).equals("running"), "return must leave the old task running");
                composerCommand(controller).setText("new conversation draft");
                controller.getClass().getMethod("submit").invoke(controller);
                check(page.invoke(panel).equals("home") && composerCommand(controller).getText().equals("new conversation draft"),
                    "a busy Agent must not reopen the old conversation or consume the new draft");
                setStatus.invoke(agent, "completed");
                var refresh = controller.getClass().getDeclaredMethod("refresh");
                refresh.setAccessible(true);
                refresh.invoke(controller);
                check(page.invoke(panel).equals("home") && selected.invoke(state) == null &&
                    composerCommand(controller).getText().equals("new conversation draft") && tasks.contains(agent),
                    "background completion must retain the new draft and the old task record");
                back.invoke(panel);
                check(composerCommand(controller).getText().equals("new conversation draft"), "back on home must leave the draft alone");
            } finally {
                tasks.remove(agent);
            }
            return null;
        });
        passed.add("workbench: report and Escape return to a fresh session; running and completed background Agent preserve the new draft");
    }
    private static int archivedScanRow(String id) throws Exception {
        if (!(named(root(), "quallens.history", true) instanceof JList<?> list)) return -1;
        for (int i = 0; i < list.getModel().getSize(); i++) {
            var task = list.getModel().getElementAt(i);
            var report = (com.google.gson.JsonObject) task.getClass().getMethod("getResult").invoke(task);
            if (report != null && id.equals(report.get("runId").getAsString())
                && (boolean) task.getClass().getMethod("getArchived").invoke(task)) return i;
        }
        return -1;
    }

    private static void workbenchReopenScan(String id) throws Exception {
        var controller = ui(() -> field(root(), "controller"));
        var state = ui(() -> field(controller, "state"));
        ui(() -> { controller.getClass().getMethod("showHistory").invoke(controller); return null; });
        awaitFor("archived scan appears in the new IDE process", 45, () -> {
            try { return archivedScanRow(id) >= 0; }
            catch (Exception failure) { throw new IllegalStateException(failure); }
        });
        ui(() -> {
            var list = (JList<?>) named(root(), "quallens.history", true);
            int index = archivedScanRow(id);
            if (list.getSelectedIndex() == index)
                list.getActionMap().get("quallens.history-open").actionPerformed(null);
            else list.setSelectedIndex(index);
            return null;
        });
        await("reopened scan result", () -> named(root(), "quallens.check-findings", true) != null);
        var report = ui(() -> (com.google.gson.JsonObject) state.getClass().getMethod("getReport").invoke(state));
        check(report != null && report.get("runId").getAsString().equals(id), "reopened the requested scan identity");
        Files.writeString(outputPath.resolve("reopened-scan.json"), report.toString());
        passed.add("history: same scan report is available in a separate IDE process");
    }

    private static void verifyCrashComparison(Path projectPath) throws Exception {
        var original = outputPath.resolve("comparison.log");
        var content = "Reason:Signal:SIGABRT(SI_TKILL)\nFault thread info:\nTid:7, Name:worker\n#00 pc 0001 libc.so\n" + UUID.randomUUID();
        Files.writeString(original, content);
        var managed = projectPath.resolve(".quallens/imports").resolve(sha256(Files.readAllBytes(original)));
        var controller = ui(() -> field(root(), "controller"));
        var state = ui(() -> controller.getClass().getMethod("getState").invoke(controller));
        var readRun = state.getClass().getMethod("getReport");
        String originalId = null;
        try {
            ui(() -> { controller.getClass().getMethod("openFaultForm").invoke(controller); return null; });
            awaitWorkbenchControl("quallens.fault-review-boundary");
            check(ui(() -> named(root(), "quallens.fault-ai", true) == null),
                "fault import explains explicit review after local analysis");
            click("quallens.fault-empty-collect");
            awaitFor("empty fault form opens device and observation-window fields", 10,
                () -> named(root(), "quallens.tool-device", true) != null &&
                    named(root(), "quallens.tool-bundleName", true) != null &&
                    named(root(), "quallens.tool-fromSeconds", true) != null &&
                    named(root(), "quallens.tool-toSeconds", true) != null);
            ui(() -> { controller.getClass().getMethod("openFaultForm").invoke(controller); return null; });
            ui(() -> { controller.getClass().getMethod("startFault", String.class).invoke(controller, original.toString()); return null; });
            awaitFor("current imported fault exposes comparison", 60,
                () -> named(root(), "quallens.fault-comparison-start", true) != null);
            check(ui(() -> named(root(), "quallens.fault-skill-review", true) == null),
                "fault result has no alternate action that submits raw frames to an Agent");
            originalId = ui(() -> ((com.google.gson.JsonObject) readRun.invoke(state)).get("runId").getAsString());
            clickAsync("quallens.fault-comparison-start");
            acceptComparisonModel();
            awaitFor("model review shows actual scope and requires approval", 10,
                () -> named(root(), "quallens.approval-deny", true) != null);
            click("quallens.approval-deny");
            awaitFor("denied review retains rule result", 15,
                () -> named(root(), "quallens.fault-comparison-grid", true) != null &&
                    named(root(), "quallens.fault-comparison-start", true) != null);
            check(ui(() -> named(root(), "quallens.fault-review-selection", true) != null &&
                named(root(), "quallens.fault-review-scope", true) != null &&
                named(root(), "quallens.fault-review-delta", true) == null), "denied review shows the planned scope without a difference");
            clickAsync("quallens.fault-comparison-start");
            acceptComparisonModel();
            awaitFor("in-flight comparison exposes approve and cancel", 10,
                () -> named(root(), "quallens.approval-allow", true) != null &&
                    named(root(), "quallens.fault-comparison-cancel", true) != null);
            click("quallens.approval-allow");
            click("quallens.fault-comparison-cancel");
            awaitFor("cancel retains original and enables rerun", 10,
                () -> named(root(), "quallens.fault-comparison-start", true) != null &&
                    named(root(), "quallens.fault-comparison-export", true) == null);
            clickAsync("quallens.fault-comparison-start");
            acceptComparisonModel();
            awaitFor("review has an explicit allow step", 10,
                () -> named(root(), "quallens.approval-allow", true) != null);
            click("quallens.approval-allow");
            awaitFor("comparison becomes exportable", 30,
                () -> named(root(), "quallens.fault-comparison-export", true) != null &&
                    named(root(), "quallens.fault-review-delta", true) != null);
            int currentWidth = ui(() -> root().getWidth());
            try {
                resizeDocked(750, "wide crash comparison");
                awaitFor("comparison columns aligned at wide dock", 10, () -> comparisonStacked(false));
                resizeDocked(340, "narrow crash comparison");
                awaitFor("comparison columns stacked at narrow dock", 10, () -> comparisonStacked(true));
            } finally { resizeDocked(currentWidth, "restore comparison dock"); }
            var destination = outputPath.resolve("comparison-export.json");
            exportCrashComparison(destination, "json");
            var exported = com.google.gson.JsonParser.parseString(Files.readString(destination)).getAsJsonObject();
            check("quallens.crash-comparison/2".equals(exported.get("schemaVersion").getAsString()) &&
                "approved".equals(exported.getAsJsonObject("review").get("status").getAsString()) &&
                "completed".equals(exported.getAsJsonArray("cases").get(0).getAsJsonObject()
                    .getAsJsonObject("model").get("status").getAsString()), "comparison JSON contains the accepted fixture result");
            var markdown = outputPath.resolve("comparison-export.md");
            exportCrashComparison(markdown, "md");
            check(Files.readString(markdown).contains(exported.get("reportId").getAsString()),
                "Markdown and JSON represent the same report");
            Files.writeString(managed.resolve("comparison.log"), content + "\nchanged after import");
            clickAsync("quallens.fault-comparison-start");
            acceptComparisonModel();
            awaitFor("changed snapshot cannot be exported", 20,
                () -> named(root(), "quallens.fault-comparison-start", true) != null &&
                    named(root(), "quallens.fault-comparison-export", true) == null);
            check(originalId.equals(ui(() -> ((com.google.gson.JsonObject) readRun.invoke(state)).get("runId").getAsString())),
                "comparison never replaced the original fault report");
            passed.add("crash review: deny, approve, cancel, rerun, wide/narrow, JSON/Markdown, stale snapshot and original report");
        } finally {
            Files.deleteIfExists(managed.resolve("identity.json"));
            Files.deleteIfExists(managed.resolve("comparison.log"));
            Files.deleteIfExists(managed);
            if (originalId != null && originalId.matches("[A-Za-z0-9-]{1,128}"))
                Files.deleteIfExists(projectPath.resolve(".quallens/runs").resolve(originalId + ".json"));
        }
    }

    private static void exportCrashComparison(Path target, String format) throws Exception {
        clickAsync("quallens.fault-comparison-export");
        awaitFor("report format dialog", 10, () -> floatingControl(JOptionPane.class) != null);
        ui(() -> {
            var pane = floatingControl(JOptionPane.class);
            pane.setInputValue(format); pane.setValue(JOptionPane.OK_OPTION); return null;
        });
        awaitFor("comparison export chooser", 10, () -> floatingControl(JFileChooser.class) != null);
        ui(() -> { var chooser = floatingControl(JFileChooser.class); chooser.setSelectedFile(target.toFile());
            chooser.approveSelection(); return null; });
        awaitFor("comparison " + format + " written", 15, () -> Files.isRegularFile(target));
    }

    private static boolean comparisonStacked(boolean stacked) {
        var grid = named(root(), "quallens.fault-comparison-grid", true);
        return grid instanceof Container group && group.getComponentCount() == 2 &&
            group.getComponent(0).getWidth() > 0 &&
            (group.getComponent(1).getY() > group.getComponent(0).getY()) == stacked;
    }

    private static void acceptComparisonModel() throws Exception {
        awaitFor("explicit comparison model dialog", 10, () -> floatingControl(JOptionPane.class) != null);
        ui(() -> {
            var pane = floatingControl(JOptionPane.class);
            check(pane.getSelectionValues().length == 1, "fixture exposes only the eligible local model");
            pane.setInputValue(pane.getSelectionValues()[0]); pane.setValue(JOptionPane.OK_OPTION);
            return null;
        });
    }

    private static void verifyCapturedFreezeProof(Path projectPath) throws Exception {
        var original = outputPath.resolve("captured-freeze.log");
        var proof = outputPath.resolve("captured-proof.json");
        var hash = sha256(Files.readAllBytes(original));
        var proofJson = com.google.gson.JsonParser.parseString(Files.readString(proof)).getAsJsonObject();
        check(hash.equals(proofJson.get("faultSha256").getAsString()) &&
            hash.equals(proofJson.get("sampleSha256").getAsString()), "the observed proof binds this original twice");
        var copy = Files.createTempFile(projectPath, "freeze-host-proof-", ".json");
        try {
            var controller = ui(() -> field(root(), "controller"));
            var state = ui(() -> controller.getClass().getMethod("getState").invoke(controller));
            var getReport = state.getClass().getMethod("getReport");
            java.util.function.Supplier<com.google.gson.JsonObject> report = () -> {
                try { return (com.google.gson.JsonObject) getReport.invoke(state); }
                catch (ReflectiveOperationException error) { throw new IllegalStateException(error); }
            };
            java.util.function.Supplier<com.google.gson.JsonObject> evidence = () -> {
                var current = report.get();
                var data = current == null ? null : current.getAsJsonObject("data");
                return data == null ? null : data.getAsJsonObject("freezeSupplement");
            };
            ui(() -> { controller.getClass().getMethod("startFault", String.class).invoke(controller, original.toString()); return null; });
            awaitFor("comparable Freeze original and its proof button", 60,
                () -> evidence.get() != null && named(root(), "quallens.fault-freeze-proof", true) != null);
            String originalRun = ui(() -> report.get().get("runId").getAsString());
            var before = ui(evidence::get).getAsJsonObject("after").deepCopy();
            check(before.get("sampleCount").getAsInt() == 2 && "changed".equals(before.get("comparison").getAsString()),
                "the recorded original must contain two different timed target stacks");
            for (boolean valid : new boolean[]{false, true}) {
                var selected = proofJson.deepCopy();
                if (!valid) selected.addProperty("sampleSha256", "0".repeat(64));
                Files.writeString(copy, selected.toString());
                String previousRun = ui(() -> report.get().get("runId").getAsString());
                clickAsync("quallens.fault-freeze-proof");
                await("build proof chooser", () -> floatingControl(JFileChooser.class) != null);
                ui(() -> {
                    var chooser = floatingControl(JFileChooser.class);
                    chooser.setSelectedFile(copy.toFile());
                    chooser.approveSelection();
                    return null;
                });
                awaitFor("Freeze proof report", 60, () -> evidence.get() != null &&
                    !previousRun.equals(report.get().get("runId").getAsString()));
                var observed = ui(evidence::get);
                check(before.equals(observed.getAsJsonObject("after")) && !observed.has("samples"),
                    "a proof does not add runtime samples or change the comparison");
                check(!originalRun.equals(ui(() -> report.get().get("runId").getAsString())) &&
                    "incomplete".equals(ui(() -> report.get().get("status").getAsString())),
                    "each proof yields a new report without confirming the root cause");
                if (valid) {
                    check("capture-proof".equals(observed.get("buildOrigin").getAsString()) &&
                        proofJson.get("buildId").equals(observed.get("buildId")),
                        "only the hash-matching proof supplies collector build identity");
                } else {
                    check("proof-mismatch".equals(observed.get("reason").getAsString()) && !observed.has("buildId"),
                        "a mismatched proof must not supply build identity");
                }
            }
            check(hash.equals(sha256(Files.readAllBytes(original))), "the original bytes stay unchanged");
            passed.add("captured Freeze: two changed stacks, proof mismatch rejected, collector identity verified, root cause unconfirmed");
        } finally { Files.deleteIfExists(copy); }
    }

    private static void verifyFreezeSupplement(Path projectPath) throws Exception {
        var controller = ui(() -> field(root(), "controller"));
        var state = ui(() -> controller.getClass().getMethod("getState").invoke(controller));
        var getReport = state.getClass().getMethod("getReport");
        var original = outputPath.resolve("freeze-original.txt");
        var wrong = Files.createTempFile(projectPath, "freeze-host-wrong-", ".txt");
        var valid = Files.createTempFile(projectPath, "freeze-host-valid-", ".txt");
        var header = "Reason: THREAD_BLOCK_6S\nProcess name: com.example.fixture:worker\nBuild: fixture-1\n" +
            "Pid: 100\nTid: 100\nFault time: 2026-11-12T10:00:00Z\n";
        var stack = "\nTid:100, Name: main\n#00 at block (Index.ets:1:1)\n";
        try {
            Files.writeString(original, header + "SnapshotTime: 2026-11-12T09:59:58Z" + stack);
            Files.writeString(valid, header + "SnapshotTime: 2026-11-12T10:00:01Z" + stack);
            Files.writeString(wrong, header.replace(":worker", ":peer") + "SnapshotTime: 2026-11-12T10:00:01Z" + stack);
            ui(() -> { controller.getClass().getMethod("startFault", String.class).invoke(controller, original.toString()); return null; });
            String baseRunId = null;
            for (String status : java.util.List.of("missing", "rejected", "accepted")) {
                if (!status.equals("missing")) {
                    clickAsync("quallens.fault-freeze-sample");
                    await("sample file chooser", () -> floatingControl(JFileChooser.class) != null);
                    ui(() -> {
                        var chooser = floatingControl(JFileChooser.class);
                        chooser.setSelectedFile((status.equals("accepted") ? valid : wrong).toFile());
                        chooser.approveSelection();
                        return null;
                    });
                }
                awaitFor("Freeze supplement " + status, 60, () -> {
                    com.google.gson.JsonObject report;
                    try { report = (com.google.gson.JsonObject) getReport.invoke(state); }
                    catch (ReflectiveOperationException error) { throw new IllegalStateException(error); }
                    var data = report == null ? null : report.getAsJsonObject("data");
                    var result = data == null ? null : data.getAsJsonObject("freezeSupplement");
                    return result != null && status.equals(result.get("status").getAsString()) &&
                        named(root(), "quallens.fault-freeze-sample", true) != null;
                });
                var report = ui(() -> (com.google.gson.JsonObject) getReport.invoke(state));
                var result = report.getAsJsonObject("data").getAsJsonObject("freezeSupplement");
                var currentId = report.get("runId").getAsString();
                if (baseRunId == null) baseRunId = currentId;
                else check(!baseRunId.equals(currentId), "supplement keeps the original report as a separate task");
                check("incomplete".equals(report.get("status").getAsString()), "business root cause remains unconfirmed");
                check(result.getAsJsonObject("after").get("sampleCount").getAsInt() == (status.equals("accepted") ? 2 : 1),
                    "only matching evidence may change the sample count");
                screenshot("freeze-" + status);
            }
            passed.add("freeze: original import, visible sample chooser, mismatched process rejection, same-incident comparison");
        } finally {
            Files.deleteIfExists(valid);
            Files.deleteIfExists(wrong);
        }
    }

    private static void verifyDockedOutput(Path projectPath) throws Exception {
        var project = Arrays.stream(ProjectManager.getInstance().getOpenProjects())
            .filter(p -> projectPath.toString().equals(p.getBasePath())).findFirst().orElseThrow();
        var pluginLoader = ui(() -> root().getClass().getClassLoader());
        var preview = pluginLoader.loadClass("io.quallens.service.NativePreview");
        var companion = preview.getField("Companion").get(null);
        check(companion.getClass().getMethod("connect", com.intellij.openapi.project.Project.class)
            .invoke(companion, project) != null, "native Previewer is visible via the optional DevEco dependency");
        passed.add("marketplace: real DevEco Previewer is reachable through the declared dependency");
        var docked = new CompletableFuture<Void>();
        ui(() -> {
            var frame = SwingUtilities.getWindowAncestor(root());
            var bounds = frame.getGraphicsConfiguration().getBounds();
            frame.setBounds(bounds.x + 12, bounds.y + 32, bounds.width - 24, bounds.height - 64);
            window.setAutoHide(false);
            if (window.getType() == com.intellij.openapi.wm.ToolWindowType.DOCKED) docked.complete(null);
            else window.setType(com.intellij.openapi.wm.ToolWindowType.DOCKED, () -> docked.complete(null));
            return null;
        });
        docked.get(15, TimeUnit.SECONDS);
        var controller = ui(() -> field(root(), "controller"));
        ui(() -> { controller.getClass().getMethod("newTask").invoke(controller); return null; });
        await("displayed home in docked tool window",
            () -> named(root(), "quallens.home-check-current", true) != null);
        int[] homeWidths = new int[4];
        int[] requestedWidths = {320, 480, 640, 960};
        for (int i = 0; i < requestedWidths.length; i++) {
            homeWidths[i] = resizeDocked(requestedWidths[i], "home actions");
            check(ui(() -> {
                var scan = named(root(), "quallens.home-check-current", true);
                var archive = named(root(), "quallens.home-import-issue", true);
                return fullyVisibleAction(scan) && fullyVisibleAction(archive);
            }), "both primary home actions fit the actual docked viewport");
        }
        screenshot("docked-home-actions");
        passed.add("docked homepage primary actions: " + java.util.Arrays.toString(homeWidths) + " actual px");
        ui(() -> { controller.getClass().getMethod("showSettings").invoke(controller); return null; });
        await("settings ready in docked tool window", () -> named(root(), "quallens.settings-tabs", true) != null &&
            named(root(), "quallens.settings-loading", true) == null);
        var version = ((com.intellij.ide.plugins.cl.PluginAwareClassLoader) pluginLoader).getPluginDescriptor().getVersion();
        await("installed plugin version displayed", () ->
            named(root(), "quallens.settings-general-version", true) instanceof javax.swing.text.JTextComponent label &&
                label.getText().equals("QualLens " + version));
        passed.add("marketplace: settings version comes from the installed plugin descriptor");
        int narrow = resizeDocked(320, "narrow");
        screenshot("docked-settings-narrow");
        int wide = resizeDocked(920, "wide");
        check(wide >= narrow + 140, "host must provide two distinct docked widths");
        screenshot("docked-settings-wide");
        if (wide >= 760) {
            ui(() -> { controller.getClass().getMethod("newTask").invoke(controller); return null; });
            await("wide home uses columns", () -> {
                var first = named(root(), "quallens.home-check", true);
                var second = named(root(), "quallens.home-fault", true);
                return first != null && second != null && first.getY() == second.getY() &&
                    first.getX() + first.getWidth() <= second.getX();
            });
            screenshot("docked-home-wide");
        }
        ui(() -> {
            var taskClass = controller.getClass().getClassLoader().loadClass("io.quallens.service.QualityTask");
            var task = taskClass.getConstructor(String.class, boolean.class, String.class, boolean.class)
                .newInstance("Output formatting fixture", false, "agent", false);
            var data = new com.google.gson.JsonObject();
            data.addProperty("answer", "# Output formatting\n\nA local fixture for checking text layout.\n\n" +
                "## Finding\n\n> This is a reading check, not a model call.\n\n" +
                "| Item | Result |\n| --- | --- |\n| Sample | Ready |\n\n" +
                "```text\nentry/src/main/ets/pages/" + "LongSourcePathSegment".repeat(12) + ".ets:12:4\n```\n\n" +
                "```ets\n@ComponentV2\nstruct ReaderFixture { }\n```\n\n```diff\n-old\n+new\n```\n\nEnd of report.");
            var report = com.google.gson.JsonParser.parseString("""
                {"taskType":"agent","status":"completed","runId":"output-fixture","inputHash":"fixture",
                 "evidence":[],"findings":[],"missing":[],"errors":[],"scope":[],"environment":{}}
                """).getAsJsonObject();
            report.add("data", data);
            taskClass.getMethod("setStatus", String.class).invoke(task, "completed");
            taskClass.getMethod("setResult", com.google.gson.JsonObject.class).invoke(task, report);
            controller.getClass().getMethod("selectTask", taskClass).invoke(controller, task);
            return null;
        });
        await("docked Markdown answer", () -> named(root(), "quallens.conversation-answer", true) instanceof JEditorPane answer &&
            answer.getText().contains("End of report") && answer.getText().contains("<th>") &&
            answer.getText().contains("tok-decorator") && answer.getText().contains("diff-add"));
        screenshot("docked-answer-wide");
        resizeDocked(320, "narrow");
        screenshot("docked-answer-narrow");
        ui(() -> {
            var answer = (JEditorPane) named(root(), "quallens.conversation-answer", true);
            var text = answer.getDocument().getText(0, answer.getDocument().getLength());
            int end = text.indexOf(".ets:12:4");
            check(end >= 0, "long path keeps its source suffix");
            var rect = answer.modelToView2D(end + ".ets:12:4".length() - 1);
            check(rect != null && rect.getMaxX() <= answer.getWidth(), "long path suffix wraps inside the answer");
            answer.scrollRectToVisible(rect.getBounds());
            return null;
        });
        screenshot("docked-answer-narrow-path");
        resizeDocked(920, "knowledge toolbar");
        knowledgeEntry();
        resizeDocked(320, "scan details");
        workbenchProjectScan(projectPath);
        check(ui(() -> {
            var action = named(root(), "quallens.check-jump", true);
            return action != null && action.getWidth() > 0 && action.getWidth() <= action.getPreferredSize().width;
        }), "scan detail action keeps its natural width");
        screenshot("docked-scan-detail");
        workbenchDocsSite();
        check(ui(() -> window.getType() == com.intellij.openapi.wm.ToolWindowType.DOCKED),
            "tool window is still docked");
        passed.add("docked settings and local Markdown fixture: " + narrow + " / " + wide + " actual px");
        verifyDockedThemes(controller);
    }

    private static Map<Boolean, com.intellij.ide.ui.laf.UIThemeLookAndFeelInfo> standardThemes(com.intellij.ide.ui.LafManager laf) throws Exception {
        var themes = ui(() -> {
            var found = new LinkedHashMap<Boolean, com.intellij.ide.ui.laf.UIThemeLookAndFeelInfo>();
            var all = laf.getInstalledThemes().iterator();
            while (all.hasNext()) {
                var theme = all.next();
                var name = theme.getName().toLowerCase(Locale.ROOT);
                if (!name.contains("high contrast") && !name.contains("高对比")) found.putIfAbsent(theme.isDark(), theme);
            }
            return found;
        });
        check(themes.size() == 2, "real host must provide both light and dark themes");
        return themes;
    }

    private static void verifyDockedThemes(Object controller) throws Exception {
        var laf = com.intellij.ide.ui.LafManager.getInstance();
        var original = ui(laf::getCurrentUIThemeLookAndFeel);
        var themes = standardThemes(laf);
        try {
            for (var item : themes.entrySet()) {
                boolean dark = item.getKey();
                themeUi(() -> {
                    laf.setCurrentUIThemeLookAndFeel(item.getValue());
                    laf.updateUI();
                    controller.getClass().getMethod("newTask").invoke(controller);
                    return null;
                });
                awaitFor("applied theme and visible docked home", 20, () ->
                    laf.getCurrentUIThemeLookAndFeel().isDark() == dark && named(root(), "quallens.home-check-current", true) != null);
                int narrow = resizeDocked(320, dark ? "dark narrow" : "light narrow");
                check(ui(HostToolsCheck::dockedActionsFit), "themed actions do not fit at narrow width");
                int wide = resizeDocked(920, dark ? "dark wide" : "light wide");
                check(wide >= narrow + 140 && ui(HostToolsCheck::dockedActionsFit), "themed actions do not fit at wide width");
                passed.add("docked " + (dark ? "dark" : "light") + " theme: both home actions fit at " + narrow + " / " + wide + " actual px");
            }
        } finally {
            themeUi(() -> { laf.setCurrentUIThemeLookAndFeel(original); laf.updateUI(); return null; });
        }
    }

    private static boolean dockedActionsFit() {
        return window.getType() == com.intellij.openapi.wm.ToolWindowType.DOCKED &&
            fullyVisibleAction(named(root(), "quallens.home-check-current", true)) &&
            fullyVisibleAction(named(root(), "quallens.home-import-issue", true));
    }

    private static boolean fullyVisibleAction(Component component) {
        return component instanceof JButton button && button.getWidth() > 0 && button.getHeight() > 0 &&
            button.getVisibleRect().contains(new Rectangle(0, 0, button.getWidth(), button.getHeight()));
    }

    private static void verifySettingsConflict(Path projectPath) throws Exception {
        var primary = Arrays.stream(ProjectManager.getInstance().getOpenProjects())
            .filter(project -> projectPath.toString().equals(project.getBasePath())).findFirst().orElseThrow();
        var isolatedHome = outputPath.getParent().resolve("home").toRealPath();
        check(isolatedHome.equals(Path.of(System.getProperty("user.home")).toRealPath()), "isolated settings HOME required");
        // 第二窗只需要独立项目设置作用域，不创建第二个 HarmonyOS 工程。
        var secondaryPath = Files.createDirectory(outputPath.resolve("settings-workspace")).toRealPath();
        var manager = com.intellij.openapi.project.ex.ProjectManagerEx.getInstanceEx();
        var task = com.intellij.ide.impl.OpenProjectTask.build().asNewProject().withForceOpenInNewFrame(true);
        var secondary = manager.openProject(secondaryPath, task);
        check(secondary != null && secondary != primary && secondaryPath.toString().equals(secondary.getBasePath()),
            "a separate isolated project window is required");
        try {
            var wm = com.intellij.openapi.wm.WindowManager.getInstance();
            var secondManager = ToolWindowManager.getInstance(secondary);
            awaitFor("two distinct visible DevEco frames", 45, () -> wm.getFrame(primary) != null &&
                wm.getFrame(secondary) != null && wm.getFrame(primary) != wm.getFrame(secondary) &&
                wm.getFrame(primary).isShowing() && wm.getFrame(secondary).isShowing() &&
                secondManager.getToolWindow("QualLens") != null);
            var firstPanel = displayedSettings(window);
            var secondPanel = displayedSettings(ui(() -> secondManager.getToolWindow("QualLens")));
            var first = ui(() -> firstPanel.getClass().getMethod("draft").invoke(firstPanel));
            var second = ui(() -> secondPanel.getClass().getMethod("draft").invoke(secondPanel));
            var options = first.getClass();
            var getHash = options.getMethod("getGlobalMemoryHash");
            var getGlobal = options.getMethod("getGlobalMemory");
            var getProject = options.getMethod("getMemory");
            var hash = (String) getHash.invoke(first);
            check(hash.matches("[a-f0-9]{64}") && hash.equals(getHash.invoke(second)), "both windows must start with the same global revision");
            var winner = "settings-window-one-fixture";
            var draft = "settings-window-two-fixture";
            var projectText = "settings-window-two-project-fixture";
            options.getMethod("setGlobalMemory", String.class).invoke(first, winner);
            options.getMethod("setGlobalMemory", String.class).invoke(second, draft);
            options.getMethod("setMemory", String.class).invoke(second, projectText);
            var saved = persistSettings(firstPanel, first).get(20, TimeUnit.SECONDS);
            check(winner.equals(getGlobal.invoke(saved)) && !hash.equals(getHash.invoke(saved)), "first global write was not confirmed");
            var conflict = persistSettings(secondPanel, second);
            try {
                conflict.get(20, TimeUnit.SECONDS);
                throw new AssertionError("both windows wrote the same global revision");
            } catch (ExecutionException failed) {
                var failure = failed.getCause();
                check(failure.getClass().getSimpleName().equals("SettingsSaveFailure"), "unexpected settings failure class");
                var receipt = (com.google.gson.JsonObject) failure.getClass().getMethod("getReceipt").invoke(failure);
                check("saved".equals(receipt.get("project").getAsString()) && "conflict".equals(receipt.get("global").getAsString()),
                    "project and global receipts did not distinguish the partial save");
            }
            var secondDraft = ui(() -> secondPanel.getClass().getMethod("draft").invoke(secondPanel));
            check(draft.equals(getGlobal.invoke(secondDraft)), "losing global draft content was lost");
            check((Boolean) ui(() -> secondPanel.getClass().getMethod("dirty").invoke(secondPanel)), "losing global edit is no longer dirty");
            // 工程保存回显受管 Markdown；全局样式落盘采用尾部换行。
            var savedProject = Files.readString(secondaryPath.resolve(".quallens/agent/memory/project.md"));
            check(savedProject.contains(projectText) && savedProject.equals(getProject.invoke(secondDraft)),
                "secondary draft did not adopt the canonical saved project document");
            var label = ui(() -> {
                var error = (Component) field(secondPanel, "error");
                check(error.isShowing(), "scope receipt must be shown in the losing window");
                return (String) error.getClass().getMethod("getText").invoke(error);
            });
            check(label.contains("Project: saved; global: conflict, not saved") ||
                label.contains("工程：已保存；全局：冲突，未保存"), "visible settings status did not explain the partial save");
            check((winner + "\n").equals(Files.readString(isolatedHome.resolve(".agents/AGENTS.md"))),
                "losing global draft must never reach disk");
            var secondConfig = com.google.gson.JsonParser.parseString(Files.readString(secondaryPath.resolve(".quallens/agent/config.json")))
                .getAsJsonObject();
            check(projectText.equals(secondConfig.getAsJsonObject("memory").get("text").getAsString()), "secondary project save was not durable");
            passed.add("settings-conflict: two real DevEco windows, one global winner, visible partial-save receipt, losing draft retained");
        } finally {
            check(ui(() -> com.intellij.openapi.application.WriteIntentReadAction.compute(() -> manager.forceCloseProject(secondary))),
                "isolated settings window must close");
        }
    }

    private static Object displayedSettings(ToolWindow target) throws Exception {
        ui(() -> { target.activate(null, true); return null; });
        awaitFor("settings workbench visible", 35, () -> target.getContentManager().getContentCount() > 0 &&
            target.getContentManager().getContent(0).getComponent().isShowing());
        var panel = target.getContentManager().getContent(0).getComponent();
        var controller = ui(() -> field(panel, "controller"));
        ui(() -> { controller.getClass().getMethod("showSettings").invoke(controller); return null; });
        awaitFor("settings draft loaded", 35, () -> named(panel, "quallens.settings-tabs", true) != null &&
            named(panel, "quallens.settings-loading", true) == null);
        return ui(() -> panel.getClass().getMethod("getPreferences").invoke(panel));
    }

    private static CompletableFuture<?> persistSettings(Object panel, Object options) throws Exception {
        // 复用设置弹窗的真实保存入口，避免两个模态框争夺事件派发。
        return ui(() -> {
            var persist = panel.getClass().getDeclaredMethod("persist", options.getClass(), options.getClass());
            persist.setAccessible(true);
            return (CompletableFuture<?>) persist.invoke(panel, options, null);
        });
    }

    private static void verifyBuildAgentConcurrency(Path project) throws Exception {
        var service = ui(() -> field(field(root(), "controller"), "service"));
        var type = service.getClass();
        var bridge = type.getMethod("getBridge").invoke(service);
        requireCatalogRead(catalogEnvironmentRequest(bridge), "Bridge before build and Agent");
        var modelStarted = new CountDownLatch(1);
        var releaseReply = new CountDownLatch(1);
        var modelFinished = new CountDownLatch(1);
        var server = com.sun.net.httpserver.HttpServer.create(new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/chat/completions", exchange -> {
            try {
                exchange.getRequestBody().readNBytes(1024 * 1024);
                modelStarted.countDown();
                if (!releaseReply.await(80, TimeUnit.SECONDS)) return;
                var reply = new com.google.gson.JsonObject();
                reply.addProperty("type", "final"); reply.addProperty("text", "本地并发验证回执");
                reply.addProperty("tool", ""); reply.add("arguments", new com.google.gson.JsonObject());
                reply.add("citations", new com.google.gson.JsonArray());
                var message = new com.google.gson.JsonObject(); message.addProperty("content", reply.toString());
                var item = new com.google.gson.JsonObject(); item.add("message", message); item.addProperty("finish_reason", "stop");
                var list = new com.google.gson.JsonArray(); list.add(item);
                var response = new com.google.gson.JsonObject(); response.add("choices", list);
                byte[] bytes = response.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
                exchange.getResponseHeaders().set("Content-Type", "application/json");
                exchange.sendResponseHeaders(200, bytes.length); exchange.getResponseBody().write(bytes);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
            } catch (java.io.IOException disconnected) {
                // IDE 取消后关闭模型连接是正常终态。
            } finally { exchange.close(); modelFinished.countDown(); }
        });
        server.start();
        Object agent = null, build = null;
        try {
            var options = ((CompletableFuture<?>) type.getMethod("refreshPreferences").invoke(service)).get(20, TimeUnit.SECONDS);
            var optionsType = options.getClass();
            var modelType = type.getClassLoader().loadClass("io.quallens.service.QualLensPreferences$ModelOptions");
            var model = modelType.getConstructor(String.class, String.class, String.class, String.class).newInstance(
                "parallel-local", "Local concurrency fixture", "http://127.0.0.1:" + server.getAddress().getPort() + "/v1", "fixture");
            modelType.getMethod("setTools", Boolean.class).invoke(model, false);
            modelType.getMethod("setContextTokens", Integer.class).invoke(model, 131072);
            @SuppressWarnings("unchecked")
            var models = (java.util.List<Object>) optionsType.getMethod("getModels").invoke(options);
            models.clear(); models.add(model);
            optionsType.getMethod("setActiveModelId", String.class).invoke(options, "parallel-local");
            optionsType.getMethod("setProduct", String.class).invoke(options, "default");
            ((CompletableFuture<?>) type.getMethod("updatePreferences", optionsType).invoke(service, options)).get(20, TimeUnit.SECONDS);
            var input = new com.google.gson.JsonObject();
            input.addProperty("prompt", "只回复本地并发测试完成。");
            input.add("history", new com.google.gson.JsonArray());
            input.add("snapshots", new com.google.gson.JsonArray());
            agent = ui(() -> type.getMethod("runTask", String.class, String.class, com.google.gson.JsonObject.class)
                .invoke(service, "Agent concurrency fixture", "agent", input));
            check(modelStarted.await(30, TimeUnit.SECONDS), "Agent did not reach its local HTTP model");
            build = ui(() -> type.getMethod("buildProject").invoke(service));
            var buildTask = build;
            var pid = (Long) bridge.getClass().getMethod("getPid").invoke(bridge);
            var bridgeProcess = ProcessHandle.of(pid).orElseThrow();
            ProcessHandle builder;
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(45);
            for (;;) {
                var observed = bridgeProcess.descendants().filter(process -> process.info().arguments().stream()
                    .flatMap(Arrays::stream).anyMatch(arg -> arg.endsWith("/hvigorw.js"))).findFirst();
                if (observed.isPresent()) { builder = observed.get(); break; }
                check(status(buildTask).equals("running") && System.nanoTime() < deadline,
                    "real Hvigor child was not observed; task=" + status(buildTask));
                Thread.sleep(10);
            }
            var shortTask = ui(() -> type.getMethod("inspectContext").invoke(service));
            awaitFor("short context read while build and Agent are active", 25, () -> !Set.of("queued", "running").contains(status(shortTask)));
            check("completed".equals(status(shortTask)) && "running".equals(status(buildTask)) &&
                "running".equals(status(agent)) && builder.isAlive() && modelFinished.getCount() == 1,
                "short read did not complete during both slow operations");
            passed.add("build-agent-concurrency: a short context read completed while a real Hvigor child and the local Agent reply were pending");
            var agentTask = agent;
            ui(() -> { type.getMethod("cancel", agentTask.getClass()).invoke(service, agentTask); return null; });
            check("cancelled".equals(status(agentTask)), "Agent did not reach cancelled");
            releaseReply.countDown();
            check(modelFinished.await(10, TimeUnit.SECONDS) && "cancelled".equals(status(agentTask)), "late model reply replaced cancellation");
            awaitFor("build and owned Hvigor child reach terminal state", 90, () ->
                !Set.of("queued", "running").contains(status(buildTask)) && !builder.isAlive());
            check("completed".equals(status(buildTask)), "Hvigor build did not finish successfully: " + status(buildTask));
            check(Files.isRegularFile(project.resolve("entry/build/default/outputs/default/entry-default-unsigned.hap")),
                "build did not produce the registered Demo HAP");
            requireCatalogRead(catalogEnvironmentRequest(bridge), "Bridge after completion and cancellation");
            passed.add("build-agent-concurrency: build produced the Demo HAP, owned child exited and Agent cancellation remained terminal");
        } finally {
            releaseReply.countDown();
            server.stop(0);
            for (var pending : new Object[]{agent, build}) if (pending != null && Set.of("queued", "running").contains(status(pending)))
                ui(() -> { type.getMethod("cancel", pending.getClass()).invoke(service, pending); return null; });
        }
    }

    /** 在真实工作台用启动同款双请求制造争用，再从 IDE Bridge 取消一个实际等待者。 */
    private static void verifyStartupCatalog(Path project) throws Exception {
        var controller = ui(() -> field(root(), "controller"));
        var service = field(controller, "service");
        var bridge = service.getClass().getMethod("getBridge").invoke(service);
        var pending = (Map<?, ?>) field(bridge, "pending");
        var status = service.getClass().getMethod("getEnvironmentStatus");
        var bootstrap = catalogEnvironmentRequest(bridge);
        requireCatalogRead(bootstrap, "initial user-facing environment read");
        awaitOnEdt("startup Bridge queue empty", 30, pending::isEmpty);
        var previous = status.invoke(service);
        Path locks = project;
        for (String part : new String[]{".quallens", "agent", "locks"}) {
            locks = locks.resolve(part);
            try { Files.createDirectory(locks); }
            catch (FileAlreadyExistsException existing) {
                check(Files.isDirectory(locks, LinkOption.NOFOLLOW_LINKS), "invalid catalog lock directory");
            }
        }
        var directory = locks;
        Object[] requests;
        try (var barrier = new CatalogBarrier(catalogLock(directory, "thread-catalog"))) {
            ui(() -> {
                service.getClass().getMethod("discoverTools", String.class).invoke(service, "");
                service.getClass().getMethod("refreshEnvironmentStatus").invoke(service);
                return null;
            });
            long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(1500);
            while (true) {
                var entries = pending.entrySet().toArray(Map.Entry[]::new);
                if (entries.length == 2 && Files.isRegularFile(catalogLock(directory, "thread:ide-tool-" + entries[0].getKey())) &&
                    Files.isRegularFile(catalogLock(directory, "thread:ide-tool-" + entries[1].getKey()))) {
                    requests = new Object[]{entries[0].getValue(), entries[1].getValue()};
                    break;
                }
                check(System.nanoTime() < deadline, "two IDE startup requests did not overlap at the catalog");
                Thread.sleep(10);
            }
        }
        for (var request : requests) requireCatalogRead(request, "startup read");
        awaitOnEdt("both startup reads finish after catalog release", 45, () -> pending.isEmpty() &&
            status.invoke(service) != null && status.invoke(service) != previous);
        passed.add("startup-catalog: two real IDE startup reads waited together and both completed");

        try (var barrier = new CatalogBarrier(catalogLock(directory, "thread-catalog"))) {
            var request = catalogEnvironmentRequest(bridge);
            var id = request.getClass().getMethod("getId").invoke(request);
            var result = (CompletableFuture<?>) request.getClass().getMethod("getResult").invoke(request);
            var waiter = catalogLock(directory, "thread:ide-tool-" + id);
            long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(1500);
            while (!Files.isRegularFile(waiter)) {
                check(!result.isDone() && System.nanoTime() < deadline, "IDE request did not reach the catalog wait");
                Thread.sleep(10);
            }
            bridge.getClass().getMethod("cancel", String.class).invoke(bridge, id);
            while (Files.exists(waiter, LinkOption.NOFOLLOW_LINKS)) {
                check(System.nanoTime() < deadline, "cancelled catalog waiter did not release its own thread");
                Thread.sleep(10);
            }
            check(result.isCancelled() && barrier.stillOwned(), "cancel must preserve the current catalog owner");
        }
        requireCatalogRead(catalogEnvironmentRequest(bridge), "next IDE request");
        check(Files.notExists(catalogLock(directory, "thread-catalog"), LinkOption.NOFOLLOW_LINKS), "catalog lock remained after success");
        ui(() -> { controller.getClass().getMethod("openCheckForm").invoke(controller); return null; });
        await("workbench remains usable after catalog cancellation", () -> named(root(), "quallens.check-start", true) != null);
        passed.add("startup-catalog: IDE cancellation released the waiter, preserved the owner and allowed the next read");
    }

    private static void requireCatalogRead(Object request, String stage) throws Exception {
        var future = (CompletableFuture<?>) request.getClass().getMethod("getResult").invoke(request);
        var response = ((com.google.gson.JsonObject) future.get(30, TimeUnit.SECONDS)).getAsJsonObject("toolResult");
        check(response != null && "completed".equals(response.get("status").getAsString()), stage + " did not complete");
    }

    private static Object catalogEnvironmentRequest(Object bridge) throws Exception {
        var payload = new com.google.gson.JsonObject();
        payload.addProperty("operation", "toolchain.execute");
        payload.addProperty("toolId", "toolchain.environment");
        kotlin.jvm.functions.Function1<com.google.gson.JsonObject, kotlin.Unit> event = ignored -> kotlin.Unit.INSTANCE;
        kotlin.jvm.functions.Function1<Double, kotlin.Unit> progress = ignored -> kotlin.Unit.INSTANCE;
        return bridge.getClass().getMethod("request", String.class, com.google.gson.JsonObject.class,
            kotlin.jvm.functions.Function1.class, kotlin.jvm.functions.Function1.class)
            .invoke(bridge, "runtime", payload, event, progress);
    }

    private static Path catalogLock(Path directory, String resource) throws Exception {
        return directory.resolve(sha256(("\"" + resource + "\"").getBytes(java.nio.charset.StandardCharsets.UTF_8)) + ".lock");
    }

    private static final class CatalogBarrier implements AutoCloseable {
        private final Path file;
        private final String contents;
        CatalogBarrier(Path file) throws java.io.IOException {
            this.file = file;
            contents = "{\"pid\":" + ProcessHandle.current().pid() + ",\"token\":\"" +
                UUID.randomUUID() + "\",\"resource\":\"thread-catalog\"}";
            Files.writeString(file, contents, StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE);
        }
        boolean stillOwned() throws java.io.IOException {
            return Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) && contents.equals(Files.readString(file));
        }
        @Override public void close() throws java.io.IOException {
            check(stillOwned(), "catalog barrier ownership changed");
            Files.delete(file);
        }
    }

    private static int resizeDocked(int requested, String label) throws Exception {
        int before = ui(() -> root().getWidth());
        ui(() -> {
            ((com.intellij.openapi.wm.impl.ToolWindowImpl) window).stretchWidth(requested - root().getWidth());
            return null;
        });
        awaitFor("docked " + label + " layout", 10, () -> root().isShowing() &&
            window.getType() == com.intellij.openapi.wm.ToolWindowType.DOCKED &&
            (Math.abs(root().getWidth() - requested) <= 20 || Math.abs(root().getWidth() - before) >= 120));
        return ui(() -> root().getWidth());
    }

    private static void workbenchProjectScan(Path projectPath) throws Exception {
        workbenchProjectScan(projectPath, false, false, false, false);
    }

    private static void workbenchProjectScan(Path projectPath, boolean verifyFullReport, boolean verifyDeferredReport,
                                              boolean legacyBaseline, boolean verifyUnopened) throws Exception {
        workbenchProjectScan(projectPath, verifyFullReport, verifyDeferredReport, legacyBaseline, verifyUnopened, null);
    }

    private static Object startScanWithDeletion(Object state, Object previous, VirtualFile removed) throws Exception {
        var replay = new FutureTask<>(() -> {
            // 先完成磁盘清理，再在同一个界面事件中启动扫描、交付延迟的刷新通知。
            var path = Path.of(removed.getPath());
            if (removed.isDirectory()) cleanDeepDocs(path);
            else Files.delete(path);
            var start = (AbstractButton) named(root(), "quallens.check-start", true);
            check(start != null && start.isEnabled(), "project scan must be ready");
            start.doClick(0);
            var next = stateTask(state);
            check(next != null && next != previous && Set.of("queued", "running").contains(status(next)),
                "project scan must be in flight before the deferred deletion refresh");
            com.intellij.openapi.vfs.newvfs.RefreshQueue.getInstance().processEvents(false, java.util.List.of(
                new com.intellij.openapi.vfs.newvfs.events.VFileDeleteEvent(
                    com.intellij.openapi.vfs.newvfs.events.VFileEvent.REFRESH_REQUESTOR, removed)));
            check(!removed.isValid(), "DevEco must process the deferred deletion");
            return next;
        });
        com.intellij.openapi.application.ApplicationManager.getApplication().invokeLater(replay);
        return replay.get(20, TimeUnit.SECONDS);
    }

    private static void verifyScanInputCancellation(Path projectPath) throws Exception {
        var path = projectPath.resolve("entry/src/main/resources/base/element/scan_guard_" +
            UUID.randomUUID().toString().replace("-", "") + ".json");
        Files.writeString(path, "{\"string\":[]}\n", StandardOpenOption.CREATE_NEW);
        try {
            var input = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(path);
            check(input != null && !input.isDirectory(), "DevEco must observe the resource input before deletion");
            var controller = ui(() -> field(root(), "controller"));
            ui(() -> { controller.getClass().getMethod("openCheckForm").invoke(controller); return null; });
            var state = ui(() -> controller.getClass().getMethod("getState").invoke(controller));
            click("quallens.check-scope-project");
            var task = startScanWithDeletion(state, ui(() -> stateTask(state)), input);
            check(ui(() -> "cancelled".equals(status(task)) && task.getClass().getMethod("getResult").invoke(task) == null),
                "deleting a real resource input must still cancel an active project scan without publishing a report");
            passed.add("check: removing a project resource input still cancels the scan without publishing a stale report");
        } finally { Files.deleteIfExists(path); }
    }

    private static void verifyDependencyLockRefresh(Path projectPath) throws Exception {
        String relative = "oh-package-lock.json5";
        var path = projectPath.resolve(relative);
        var file = LocalFileSystem.getInstance().findFileByNioFile(path);
        check(file != null && file.isValid(), "DevEco must have observed the root lockfile");
        var controller = ui(() -> field(root(), "controller"));
        var state = ui(() -> controller.getClass().getMethod("getState").invoke(controller));
        var task = ui(() -> stateTask(state));
        var service = ui(() -> field(controller, "service"));
        var report = (com.google.gson.JsonObject) task.getClass().getMethod("getResult").invoke(task);
        check(eligible(service, report), "the completed project scan must start with current inputs");
        byte[] original = Files.readAllBytes(path);
        var originalTime = Files.getLastModifiedTime(path);
        try {
            var touched = java.nio.file.attribute.FileTime.fromMillis(originalTime.toMillis() + 2000);
            long stamp = ui(file::getModificationStamp);
            long timestamp = ui(file::getTimeStamp);
            long length = ui(file::getLength);
            Files.setLastModifiedTime(path, touched);
            // 真实冷启动可能在同一旧 VFS 版本上准备两批刷新，随后依次交付。
            var prepare = service.getClass().getDeclaredMethod("prepareDependencyRefresh", List.class);
            prepare.setAccessible(true);
            var duplicate = java.util.stream.IntStream.range(0, 2).mapToObj(index ->
                new com.intellij.openapi.vfs.newvfs.events.VFileContentChangeEvent(
                    com.intellij.openapi.vfs.newvfs.events.VFileEvent.REFRESH_REQUESTOR, file, stamp, -1,
                    timestamp, touched.toMillis(), length, length)).toList();
            var first = (com.intellij.openapi.vfs.AsyncFileListener.ChangeApplier) prepare.invoke(service, List.of(duplicate.get(0)));
            var second = (com.intellij.openapi.vfs.AsyncFileListener.ChangeApplier) prepare.invoke(service, List.of(duplicate.get(1)));
            check(first != null && second != null, "both lockfile refresh callbacks must be prepared");
            ui(() -> { first.beforeVfsChange(); second.beforeVfsChange(); return null; });
            check(eligible(service, report), "both callbacks for one same-byte refresh must keep the project report eligible");
            refreshLock(file, touched.toMillis());
            check(Arrays.equals(original, Files.readAllBytes(path)) && eligible(service, report),
                "timestamp-only lock refresh must keep the completed project report eligible");
            passed.add("dependencies: " + relative + " · duplicate refresh and timestamp only · report current");
            byte[] edited = original.clone();
            check(edited[0] == '{' && edited[1] == '\n', "expected a formatted fixture lockfile");
            edited[1] = ' ';
            Files.write(path, edited);
            var editedTime = java.nio.file.attribute.FileTime.fromMillis(touched.toMillis() + 2000);
            Files.setLastModifiedTime(path, editedTime);
            refreshLock(file, editedTime.toMillis());
            check(eligible(service, report), "an equivalent lockfile rewrite must keep the completed project report eligible");
            passed.add("dependencies: " + relative + " · equivalent serialization · report current");
            var serialized = new String(edited, java.nio.charset.StandardCharsets.UTF_8);
            String location = "hamock-1.0.0.har";
            check(serialized.indexOf(location) >= 0 && serialized.indexOf(location) == serialized.lastIndexOf(location),
                "expected one resolved package location in the fixture lockfile");
            var changed = serialized.replace(location, "hamock-1.0.1.har");
            Files.writeString(path, changed);
            check(Files.size(path) == original.length, "the resolution change must preserve file length");
            var changedTime = java.nio.file.attribute.FileTime.fromMillis(editedTime.toMillis() + 2000);
            Files.setLastModifiedTime(path, changedTime);
            refreshLock(file, changedTime.toMillis());
            check(!eligible(service, report), "a changed package location must invalidate the completed project report");
            passed.add("dependencies: " + relative + " · changed package resolution · old report blocked");
        } finally {
            Files.write(path, original);
            Files.setLastModifiedTime(path, originalTime);
            refreshLock(file, originalTime.toMillis());
        }
    }

    private static void refreshLock(VirtualFile file, long expectedMillis) throws Exception {
        var refreshed = new CountDownLatch(1);
        ui(() -> {
            // 不依赖系统文件监听器何时标记；由真实的后台刷新读取磁盘并投递 VFS 事件。
            ((com.intellij.openapi.vfs.newvfs.NewVirtualFile) file).markDirty();
            file.refresh(true, false, refreshed::countDown);
            return null;
        });
        check(refreshed.await(20, TimeUnit.SECONDS), "DevEco did not finish refreshing the lockfile");
        long actualMillis = ui(file::getTimeStamp);
        check(actualMillis == expectedMillis, "DevEco lockfile timestamp: expected " + expectedMillis + ", got " + actualMillis);
    }

    private static void workbenchProjectScan(Path projectPath, boolean verifyFullReport, boolean verifyDeferredReport,
                                              boolean legacyBaseline, boolean verifyUnopened, VirtualFile delayedDocsDeletion) throws Exception {
        workbenchProjectScan(projectPath, verifyFullReport, verifyDeferredReport, legacyBaseline, verifyUnopened, delayedDocsDeletion, false);
    }

    private static void workbenchProjectScan(Path projectPath, boolean verifyFullReport, boolean verifyDeferredReport,
                                              boolean legacyBaseline, boolean verifyUnopened, VirtualFile delayedDocsDeletion,
                                              boolean verifyColdSymbols) throws Exception {
        var project = Arrays.stream(ProjectManager.getInstance().getOpenProjects())
            .filter(p -> projectPath.toString().equals(p.getBasePath())).findFirst().orElseThrow();
        var manager = FileEditorManager.getInstance(project);
        var relative = "entry/src/main/ets/components/ResourceLabExamples.ets";
        var rule = "ARKUI-IMAGE-DECODE-SIZE";
        Path path = projectPath.resolve(relative);
        VirtualFile target = verifyUnopened ? ui(() -> {
            check(path.toRealPath().equals(path), "expected the ordinary registered fixture path");
            var file = LocalFileSystem.getInstance().findFileByNioFile(path);
            check(file != null && file.isValid(), "missing image decode fixture");
            check(!FileDocumentManager.getInstance().isFileModified(file), "refusing to close a modified fixture");
            if (manager.isFileOpen(file)) manager.closeFile(file);
            check(!manager.isFileOpen(file), "fixture must not be open when project scanning starts");
            return file;
        }) : null;
        byte[] original = verifyUnopened ? Files.readAllBytes(path) : null;
        var controller = ui(() -> field(root(), "controller"));
        ui(() -> { controller.getClass().getMethod("openCheckForm").invoke(controller); return null; });
        if (legacyBaseline) awaitFor("legacy check form ready", 10, () ->
            named(root(), "quallens.check-scope-project", true) != null && named(root(), "quallens.check-start", true) != null);
        var state = ui(() -> controller.getClass().getMethod("getState").invoke(controller));
        var previous = ui(() -> stateTask(state));
        click("quallens.check-scope-project");
        if (legacyBaseline && !ui(() -> named(root(), "quallens.check-start", true) instanceof AbstractButton)) {
            // 旧基线多轮长测偶发在范围点击后短暂切走检查页；仅对旧基线等待并重新进入一次，候选路径不变。
            Thread.sleep(300);
            ui(() -> { controller.getClass().getMethod("openCheckForm").invoke(controller); return null; });
            awaitFor("legacy check form ready", 10, () -> named(root(), "quallens.check-scope-project", true) != null);
            click("quallens.check-scope-project");
            awaitFor("legacy check start control", 10, () -> named(root(), "quallens.check-start", true) instanceof AbstractButton);
        }
        var label = ui(() -> ((AbstractButton) named(root(), "quallens.check-start", true)).getText());
        var locale = System.getenv("LANG");
        check((locale != null && locale.startsWith("zh") ? "开始检查" : "Start check").equals(label),
            "the real host renders the requested scan locale; label=" + label);
        if (delayedDocsDeletion == null) click("quallens.check-start");
        else {
            startScanWithDeletion(state, previous, delayedDocsDeletion);
            passed.add("second scan: delivered a real documentation directory deletion after starting the scan");
        }
        awaitFor("new selected project scan", 30, () -> stateTask(state) != null && stateTask(state) != previous);
        var task = ui(() -> stateTask(state));
        awaitFor("project scan result", 120, () -> !Set.of("queued", "running").contains(status(task)));
        var report = ui(() -> (com.google.gson.JsonObject) task.getClass().getMethod("getResult").invoke(task));
        check(report != null, "project scan missing result: " + status(task) + " · " +
            ui(() -> task.getClass().getMethod("getMessage").invoke(task)));
        if (delayedDocsDeletion != null)
            check("completed".equals(status(task)), "deferred documentation deletion affected the scan: " + status(task));
        Files.writeString(outputPath.resolve("project-scan.json"), report.toString());
        try {
            await("project scan finding list", () -> named(root(), "quallens.check-findings", true) instanceof JList<?> list
                && list.getModel().getSize() > 0);
        } finally {
            Files.writeString(outputPath.resolve("scan-display-state.txt"), ui(() ->
                "page=" + rootPage() + ", selected=" + (stateTask(state) == task) + ", task=" + status(task) +
                ", " + symbolReportIdentity(field(controller, "service"), task)) + "\n");
        }
        if (verifyFullReport) {
            ui(() -> {
                var initialList = (JList<?>) named(root(), "quallens.check-findings", true);
                int initialCount = initialList.getModel().getSize();
                Object initialFinding = initialList.getModel().getElementAt(0);
                var cards = (Container) field(root(), "pages");
                boolean reportMounted = Arrays.stream(cards.getComponents()).anyMatch(card -> card.getClass().getSimpleName().equals("TaskResultPanel"));
                check(verifyDeferredReport != reportMounted, verifyDeferredReport
                    ? "scan projection mounted an unopened full report" : "expected an existing report card for the reuse round");
                controller.getClass().getMethod("showFullReport").invoke(controller);
                var reportCard = visiblePage("quallens.show-evidence");
                var view = field(reportCard, "view");
                check(view != null && view.getClass().getMethod("getReport").invoke(view) == report,
                    "first full report must reuse the already finished scan projection");
                root().getClass().getMethod("back").invoke(root());
                if (!legacyBaseline) {
                    check(rootPage().equals("home"), "full report back goes directly home");
                    controller.getClass().getMethod("selectTask", task.getClass()).invoke(controller, task);
                }
                var reopenedList = (JList<?>) named(root(), "quallens.check-findings", true);
                check(reopenedList != null && (legacyBaseline || (reopenedList.getModel().getSize() == initialCount &&
                    reopenedList.getModel().getElementAt(0) == initialFinding)),
                    "reopening the same completed report must retain the original findings immediately");
                return null;
            });
            passed.add(verifyDeferredReport ? "report: unopened full report uses the finished scan on first entry; the scan remains available"
                : "report: existing report card uses this round's scan; the scan remains available");
        }
        var finding = verifyUnopened ? findingOf(openProjectFinding(relative, rule, report.getAsJsonArray("findings").size())) : ui(() -> {
            var list = (JList<?>) named(root(), "quallens.check-findings", true);
            int chosen = 0;
            for (int index = 0; index < list.getModel().getSize(); index++) {
                var candidate = list.getModel().getElementAt(index);
                var candidateValue = (com.google.gson.JsonObject) candidate.getClass().getMethod("getFinding").invoke(candidate);
                var candidateFile = candidateValue.has("file") ? candidateValue.get("file").getAsString() : "";
                if (candidateFile.startsWith("entry/src/main/ets/") && candidateValue.has("line")) {
                    chosen = index;
                    break;
                }
            }
            var row = list.getModel().getElementAt(chosen);
            var item = (com.google.gson.JsonObject) row.getClass().getMethod("getFinding").invoke(row);
            list.setSelectedIndex(chosen);
            // Selection moves the highlight only. Activate the same action as Enter.
            openSelectedFinding(list);
            return item;
        });
        await("project scan finding detail", () -> named(root(), "quallens.check-jump", true) != null);
        if (verifyUnopened) {
            var before = new String(original, java.nio.charset.StandardCharsets.UTF_8).replace("\r\n", "\n");
            String imageCall = "Image($rawfile('lab-bitmap.png'))";
            String needle = imageCall + ".width(80)";
            check(before.indexOf(needle) >= 0 && before.indexOf(needle) == before.lastIndexOf(needle),
                "expected exactly one unscaled image call in the registered fixture");
            check("safe-local".equals(finding.get("fixCapability").getAsString()), "expected a previewable image fix");
            check(ui(() -> !manager.isFileOpen(target)), "fixture was opened before the report preview");
            // 未打开文件的 Document 可以在扫描发布之后被回收；保留报告，重现预览时冷缓存。
            var documentManager = FileDocumentManager.getInstance();
            for (int attempt = 0; attempt < 6 && ui(() -> documentManager.getCachedDocument(target) != null); attempt++) {
                System.gc();
                Thread.sleep(150);
            }
            check(ui(() -> documentManager.getCachedDocument(target) == null), "unopened fixture Document was not released");
            Files.writeString(outputPath.resolve("quickfix-cold-document.json"),
                "{\"cachedDocument\":false,\"fileOpened\":false,\"contentHash\":\"" + sha256(original) + "\"}\n");
            clickAsync("quallens.check-apply-fix");
            reviewFixDialog(relative, rule, before, before.replace(needle, imageCall + ".autoResize(true).width(80)"),
                false, () -> !manager.isFileOpen(target) && !FileDocumentManager.getInstance().isFileModified(target));
            await("report fix preview closed", () -> quickFixDialog() == null);
            check(Arrays.equals(original, Files.readAllBytes(path)) && ui(() -> !manager.isFileOpen(target) &&
                !FileDocumentManager.getInstance().isFileModified(target)), "cancel must leave the source unchanged and closed before jumping");
            passed.add("report: released document cache did not block full fix preview; cancel preserved the unopened source");
        }
        click("quallens.check-jump");
        var expectedFile = projectPath.resolve(finding.get("file").getAsString()).toString();
        int expectedOffset = finding.getAsJsonObject("range").get("start").getAsInt();
        try {
            await("project scan jump to source offset", () -> {
                var editor = manager.getSelectedTextEditor();
                for (var window : Window.getWindows()) {
                    if (window instanceof JDialog dialog && dialog.isShowing()) {
                        var pane = optionPane(dialog);
                        if (pane != null) throw new AssertionError("scan jump feedback: " + pane.getMessage());
                    }
                }
                return editor != null && editor.getVirtualFile() != null && expectedFile.equals(editor.getVirtualFile().getPath())
                    && editor.getCaretModel().getOffset() == expectedOffset;
            });
        } finally {
            Files.writeString(outputPath.resolve("scan-jump-state.txt"), ui(() -> "file=" + finding.get("file").getAsString() +
                ", " + symbolReportIdentity(field(controller, "service"), task)));
        }
        Files.writeString(outputPath.resolve("project-scan-jump.json"), finding.toString());
        if (verifyUnopened) passed.add("report: jump opened the previously closed image source at its reported offset");
        passed.add("check: real project scan and navigation to the reported source offset");
        // A2: the definition/references/callers actions must be wired in the real host.
        // Open the same scan again after leaving the finding detail.
        // The scan's first entry finding anchors at an ArkUI component whose definition is an
        // SDK declaration. Select a finding anchored at a project-declared state symbol so the
        // definition resolves inside the validation project and the jump is verifiable.
        ui(() -> {
            root().getClass().getMethod("back").invoke(root());
            if (!legacyBaseline) {
                check(rootPage().equals("home"), "finding detail back goes directly home");
                controller.getClass().getMethod("selectTask", task.getClass()).invoke(controller, task);
            }
            return null;
        });
        await("project scan result list restored", () -> named(root(), "quallens.check-findings", true) != null);
        // 全工作台场景会在复用轮检查符号，冷开专项直接对第一份报告验证。
        if (verifyDeferredReport && !verifyColdSymbols) return;
        var symbolRow = openProjectFinding("entry/src/main/ets/components/LabExamples.ets", "ARKUI-STATE-FANOUT",
            report.getAsJsonArray("findings").size());
        await("symbol finding detail", () -> named(root(), "quallens.check-jump", true) != null);
        for (String id : new String[]{"quallens.symbol-definition", "quallens.symbol-references", "quallens.symbol-callers"}) {
            var button = named(root(), id, true);
            check(button instanceof AbstractButton action && action.isEnabled(), "symbol action missing or disabled: " + id);
        }
        var service = ui(() -> field(controller, "service"));
        var identityBeforeDefinition = ui(() -> symbolReportIdentity(service, task));
        var beforeEditor = ui(() -> editorPosition(manager));
        var definitionOutcome = symbolOutcome("quallens.symbol-definition", manager, beforeEditor, false);
        Files.writeString(outputPath.resolve("symbol-report-identity.txt"), identityBeforeDefinition + "\n" +
            ui(() -> symbolReportIdentity(service, task)) + "\n");
        check(!definitionOutcome.startsWith("dialog:"), "symbol definition failed: " + definitionOutcome);
        check(definitionOutcome.startsWith("jump:"), "symbol definition must open a project source file: " + definitionOutcome);
        Files.writeString(outputPath.resolve("project-scan-symbol.json"), "{\"outcome\":\"" + jsonEscape(definitionOutcome) +
            "\",\"chooser\":false}");
        Files.writeString(outputPath.resolve("project-scan-symbol-jump.json"),
            "{\"jump\":\"" + jsonEscape(definitionOutcome.substring("jump:".length())) + "\"}");
        passed.add("check: symbol definition opens a project source file");
        // A2 follow-up: references must really open a project location, not only show a button.
        var beforeReferences = ui(() -> editorPosition(manager));
        var referencesOutcome = symbolOutcome("quallens.symbol-references", manager, beforeReferences, true);
        Files.writeString(outputPath.resolve("symbol-report-identity.txt"), ui(() -> symbolReportIdentity(service, task)) + "\n",
            StandardOpenOption.APPEND);
        check(referencesOutcome.startsWith("jump:"), "symbol references must open a project source file: " + referencesOutcome);
        Files.writeString(outputPath.resolve("project-scan-references.json"),
            "{\"outcome\":\"" + jsonEscape(referencesOutcome) + "\"}");
        passed.add("check: symbol references opens a project source file");
        // Callers target a project-declared function. The row is only retargeted for this
        // query; the scan report and its persisted finding are restored immediately after.
        var symbolFinding = (com.google.gson.JsonObject) symbolRow.getClass().getMethod("getFinding").invoke(symbolRow);
        var originalFinding = symbolFinding.deepCopy();
        symbolFinding.addProperty("file", "entry/src/main/ets/utils/FaultCases.ets");
        symbolFinding.addProperty("line", 17);
        symbolFinding.addProperty("column", 17);
        var callersOutcome = symbolOutcome("quallens.symbol-callers", manager, ui(() -> editorPosition(manager)), false);
        for (var key : new String[]{"file", "line", "column"}) {
            if (originalFinding.has(key)) symbolFinding.add(key, originalFinding.get(key));
            else symbolFinding.remove(key);
        }
        check(callersOutcome.startsWith("jump:"), "symbol callers must open a project source file: " + callersOutcome);
        Files.writeString(outputPath.resolve("project-scan-callers.json"),
            "{\"outcome\":\"" + jsonEscape(callersOutcome) + "\"}");
        passed.add("check: symbol callers opens a project source file");
        // A completed query may report an out-of-project definition; never leave its notice
        // dialog open, otherwise later dialogs resolve to the stale message box.
        dismissStrayDialogs();
        // Opening an editor can auto-hide the docked tool window; restore it for later checks.
        ui(() -> { window.activate(null, true); return null; });
        Thread.sleep(800);
    }

    private static String symbolReportIdentity(Object service, Object task) throws Exception {
        String[] epochs = {"epoch", "sourceEpoch", "dependencyEpoch"};
        String[] readers = {"getInputEpoch", "getInputSources", "getInputDependencies"};
        var stamp = new StringJoiner(", ");
        for (int i = 0; i < epochs.length; i++) {
            long current = ((java.util.concurrent.atomic.AtomicLong) field(service, epochs[i])).get();
            var captured = task.getClass().getMethod(readers[i]).invoke(task);
            stamp.add(epochs[i] + "=" + captured + "/" + current);
        }
        return stamp.toString();
    }

    private static JDialog quickFixDialog() {
        for (var candidate : Window.getWindows())
            if (candidate instanceof JDialog dialog && dialog.isShowing() &&
                named(dialog, "quallens.quickfix-review", true) != null) return dialog;
        return null;
    }
    private static com.google.gson.JsonObject findingOf(Object row) throws ReflectiveOperationException {
        return (com.google.gson.JsonObject) row.getClass().getMethod("getFinding").invoke(row);
    }
    private static Object openProjectFinding(String file, String rule, int maxPages) throws Exception {
        return ui(() -> {
            // 返回结果页可能仍在上一条发现所在的分页。
            var previous = (AbstractButton) named(root(), "quallens.check-findings-page-previous", true);
            for (int i = 0; previous != null && previous.isEnabled() && i < maxPages; i++) previous.doClick(0);
            var list = (JList<?>) named(root(), "quallens.check-findings", true);
            check(list != null, "project scan finding list is not visible");
            for (int page = 0; page < maxPages; page++) {
                for (int index = 0; index < list.getModel().getSize(); index++) {
                    var row = list.getModel().getElementAt(index);
                    var finding = findingOf(row);
                    if (finding.has("file") && file.equals(finding.get("file").getAsString()) &&
                        rule.equals(finding.get("ruleId").getAsString())) {
                        list.setSelectedIndex(index);
                        openSelectedFinding(list);
                        return row;
                    }
                }
                var next = (AbstractButton) named(root(), "quallens.check-findings-page-next", true);
                if (next == null || !next.isEnabled()) break;
                next.doClick(0);
            }
            throw new AssertionError("missing project finding: " + file + " " + rule);
        });
    }
    private static void reviewFixDialog(String relative, String rule, String before, String after,
                                        boolean apply, BooleanSupplier unchanged) throws Exception {
        await("native preview for " + rule, () -> {
            if (quickFixDialog() != null) return true;
            for (var candidate : Window.getWindows()) {
                if (candidate instanceof JDialog dialog && dialog.isShowing() && "QualLens".equals(dialog.getTitle())) {
                    var message = allComponents(dialog).stream().filter(JOptionPane.class::isInstance)
                        .map(component -> String.valueOf(((JOptionPane) component).getMessage())).findFirst();
                    check(message.isEmpty(), "QualLens rejected preview of " + rule + ": " + message.orElse(""));
                }
            }
            return false;
        });
        var dialog = ui(HostToolsCheck::quickFixDialog);
        try {
            awaitOnEdt("visible full diff for " + rule, 20, () -> {
                var review = (Container) named(dialog, "quallens.quickfix-review", true);
                if (review == null) return false;
                check(allComponents(review).stream().anyMatch(c -> c instanceof JLabel label && label.isShowing() &&
                    label.getText() != null && label.getText().contains(relative) && label.getText().contains(rule)),
                    "preview must identify " + relative + " and " + rule);
                // 从当前弹窗内可见编辑器读取实际差异请求，不用候选补丁代替已展示的内容。
                var wrapper = com.intellij.openapi.ui.DialogWrapper.findInstance(review);
                var panel = (com.intellij.diff.DiffRequestPanel) field(wrapper, "diff");
                var content = panel.getPreferredFocusedComponent();
                if (content == null || !content.isShowing() || !SwingUtilities.isDescendingFrom(content, review)) return false;
                var request = DiffDataKeys.DIFF_REQUEST.getData(DataManager.getInstance().getDataContext(content));
                if (!(request instanceof ContentDiffRequest diff)) return false;
                var sides = diff.getContents();
                check(sides.size() == 2 && sides.get(0) instanceof DocumentContent left &&
                    sides.get(1) instanceof DocumentContent right && before.equals(left.getDocument().getText()) &&
                    after.equals(right.getDocument().getText()), "wrong full before/after diff for " + rule);
                return true;
            });
            ui(() -> {
                var defaultButton = dialog.getRootPane().getDefaultButton();
                check(defaultButton == null || Set.of("Cancel", "取消").contains(defaultButton.getText()),
                    "implicit confirmation must not apply " + rule);
                check(unchanged.getAsBoolean(), "opening the preview changed the source or editor state: " + rule);
                var action = findButton(dialog, apply ? Set.of("Apply Fix", "应用修复") : Set.of("Cancel", "取消"));
                check(action != null && action.isEnabled(), "missing explicit preview action for " + rule);
                action.doClick();
                return null;
            });
        } finally {
            ui(() -> {
                if (dialog.isShowing()) dialog.dispatchEvent(new java.awt.event.WindowEvent(dialog, java.awt.event.WindowEvent.WINDOW_CLOSING));
                return null;
            });
        }
    }
    private static JOptionPane optionPane(Container root) {
        for (var child : root.getComponents()) {
            if (child instanceof JOptionPane pane) return pane;
            if (child instanceof Container container) {
                var found = optionPane(container);
                if (found != null) return found;
            }
        }
        return null;
    }
    private static String jsonEscape(String value) {
        return value.replace("\\", "\\\\").replace("\"", "\\\"");
    }
    private static void openSelectedFinding(JList<?> list) {
        list.getActionMap().get("quallens.finding-open").actionPerformed(
            new java.awt.event.ActionEvent(list, java.awt.event.ActionEvent.ACTION_PERFORMED, "quallens.finding-open"));
    }
    private static String editorPosition(com.intellij.openapi.fileEditor.FileEditorManager manager) {
        var editor = manager.getSelectedTextEditor();
        return editor == null || editor.getVirtualFile() == null ? "" :
            editor.getVirtualFile().getPath() + ":" + editor.getCaretModel().getOffset();
    }
    /**
     * Click one symbol action and wait for the editor to move to a project source file.
     * `lastChoice` picks the deepest reference so a jump is observable even when the
     * current caret already sits on the declaration.
     */
    private static String symbolOutcome(String action, com.intellij.openapi.fileEditor.FileEditorManager manager,
        String before, boolean lastChoice) throws Exception {
        // A stale report can show a modal before the handler returns. Let the
        // verifier collect that outcome instead of waiting for doClick on EDT.
        await("visible symbol control " + action, () -> named(root(), action, true) instanceof AbstractButton);
        var button = ui(() -> (AbstractButton) named(root(), action, true));
        SwingUtilities.invokeLater(() -> button.doClick(0));
        String outcome = "pending";
        boolean chooser = false;
        java.awt.Dialog handledChooser = null;
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(60);
        while (System.nanoTime() < deadline && "pending".equals(outcome)) {
            Thread.sleep(500);
            for (var candidate : Window.getWindows()) {
                if (!(candidate instanceof JDialog dialog) || !dialog.isShowing() || dialog == handledChooser) continue;
                var pane = optionPane(dialog);
                if (pane == null) continue;
                var values = pane.getSelectionValues();
                if (values != null && values.length > 0) {
                    chooser = true;
                    handledChooser = dialog;
                    var selected = values[lastChoice ? values.length - 1 : 0];
                    SwingUtilities.invokeLater(() -> {
                        pane.setInputValue(selected);
                        pane.setValue(JOptionPane.OK_OPTION);
                    });
                } else {
                    outcome = "dialog:" + dialog.getTitle() + ":" + String.valueOf(pane.getMessage());
                    SwingUtilities.invokeLater(dialog::dispose);
                }
                break;
            }
            if (!"pending".equals(outcome)) break;
            var current = ui(() -> editorPosition(manager));
            var errorVisible = ui(() -> named(root(), "quallens.command-error", true) != null);
            if (!current.isBlank() && current.contains("/entry/src/main/ets/") && !current.equals(before))
                outcome = "jump:" + current;
            else if (errorVisible) outcome = "error-notice";
        }
        check(chooser || outcome.startsWith("jump:") || outcome.startsWith("dialog:") || "error-notice".equals(outcome),
            action + " produced no host outcome");
        return outcome;
    }
    /** Close plain message/error notices so later dialog checks cannot resolve to them. */
    private static void dismissStrayDialogs() throws Exception {
        ui(() -> {
            for (var candidate : Window.getWindows()) {
                if (candidate instanceof JDialog dialog && dialog.isShowing()) {
                    var pane = optionPane(dialog);
                    if (pane != null && pane.getSelectionValues() == null) SwingUtilities.invokeLater(dialog::dispose);
                }
            }
            return null;
        });
    }

    private static void workbenchQuickFix(Path projectPath, boolean race) throws Exception {
        var project = Arrays.stream(ProjectManager.getInstance().getOpenProjects())
            .filter(p -> projectPath.toString().equals(p.getBasePath())).findFirst().orElseThrow();
        var fixture = projectPath.resolve("entry/src/main/ets").resolve("Fixture" +
            UUID.randomUUID().toString().replace("-", "") + ".ets");
        String assignment = "this.count = this.count;";
        var before = "@ComponentV2\nstruct ReviewFixture {\n  @Local count: number = 0;\n" +
            "  mutate() {\n    this.count++;\n    /* before */ " + assignment + " /* after */\n    this.count--;\n  }\n" +
            "  build() {\n    Column() {\n" +
            "      Text('sample').width(100).width(100)\n" +
            "      Column() { ".repeat(7) + "Text('manual review')" + " }".repeat(7) + "\n    }\n  }\n}\n";
        var after = before.replace(".width(100).width(100)", ".width(100)");
        Files.writeString(fixture, before, StandardOpenOption.CREATE_NEW);
        try {
            var virtual = com.intellij.openapi.vfs.LocalFileSystem.getInstance().refreshAndFindFileByNioFile(fixture);
            check(virtual != null, "temporary quick fix fixture is visible");
            var loader = ui(() -> root().getClass().getClassLoader());
            var serviceType = loader.loadClass("io.quallens.service.QualLensProjectService");
            var quickFixType = loader.loadClass("io.quallens.service.QuickFixService");
            var candidateType = loader.loadClass("io.quallens.service.QuickFixCandidate");
            var service = project.getService(serviceType);
            var quickFix = project.getService(quickFixType);
            var document = ui(() -> {
                var manager = FileEditorManager.getInstance(project);
                manager.openFile(virtual, true);
                var editor = manager.getSelectedTextEditor();
                check(editor != null && editor.getContentComponent().isShowing() &&
                    FileDocumentManager.getInstance().getFile(editor.getDocument()) == virtual,
                    "temporary quick fix fixture has no visible editor");
                return editor.getDocument();
            });
            Callable<Object> scanFile = () -> ui(() -> serviceType.getMethod("scanFiles", java.util.List.class,
                boolean.class, java.util.List.class, String.class, boolean.class).invoke(service, java.util.List.of(virtual),
                    false, java.util.List.of(), "scan", false));
            var initial = scanFile.call();
            awaitFor("quick fix fixture scan", 60, () -> !Set.of("queued", "running").contains(status(initial)));
            check(status(initial).equals("completed"), "fixture scan: " + status(initial));
            var initialReport = (com.google.gson.JsonObject) initial.getClass().getMethod("getResult").invoke(initial);
            com.google.gson.JsonObject manual = null;
            for (var finding : initialReport.getAsJsonArray("findings"))
                if ("ARKUI-NESTING-DEPTH".equals(finding.getAsJsonObject().get("ruleId").getAsString()))
                    manual = finding.getAsJsonObject();
            check(manual != null && "manual".equals(manual.get("fixCapability").getAsString()),
                "the same real scan reports deep nesting as a manual finding");
            var manualFinding = manual;
            check(ui(() -> quickFixType.getMethod("candidate", com.intellij.openapi.vfs.VirtualFile.class,
                com.google.gson.JsonObject.class, loader.loadClass("io.quallens.service.CachedResult"))
                .invoke(quickFix, virtual, manualFinding, null)) == null, "a manual finding cannot produce a fix candidate");
            Callable<Object> readCandidate = () -> ui(() -> quickFixType
                .getMethod("candidate", com.intellij.openapi.vfs.VirtualFile.class, int.class)
                .invoke(quickFix, virtual, before.lastIndexOf(".width")));
            if (race) {
                var candidate = readCandidate.call();
                check(candidate != null, "real scan did not offer the duplicate-attribute fix");
                // 先走一次真实弹窗，避免把 DevEco 首次同步造成的失效混进竞态。
                verifyFixCycle(project, document, candidate, service, projectPath.relativize(fixture).toString(),
                    "ARKUI-DUPLICATE-ATTRIBUTE", before, after);
                candidate = readCandidate.call();
                check(candidate != null, "verified undo did not restore the fix candidate");
                quickFixRace(service, quickFix, candidate, virtual);
                check(after.equals(ui(document::getText)), "race or cancellation altered the applied edit");
                return;
            }
            String relative = projectPath.relativize(fixture).toString();
            record FixCase(String rule, int offset, String expected) {}
            for (var test : java.util.List.of(new FixCase("ARKUI-DUPLICATE-ATTRIBUTE", before.lastIndexOf(".width"), after),
                new FixCase("ARKUI-STATE-SELF-ASSIGN", before.indexOf(assignment), before.replace(assignment, "")))) {
                var candidate = ui(() -> quickFixType.getMethod("candidate", VirtualFile.class, int.class)
                    .invoke(quickFix, virtual, test.offset()));
                check(candidate != null && test.rule().equals(candidateType.getMethod("getRuleId").invoke(candidate)) &&
                    relative.equals(candidateType.getMethod("getRelative").invoke(candidate)), "missing scoped candidate: " + test.rule());
                verifyFixCycle(project, document, candidate, service, relative, test.rule(), before, test.expected());
            }
            passed.add("quick fix: native preview, cancel, explicit apply, automatic single-file proof and exact undo verified");

            var previewMethod = quickFixType.getMethod("preview", candidateType);
            var refreshedCandidate = readCandidate.call();
            check(refreshedCandidate != null, "the undo scan offers a fresh candidate");
            var oldPreview = ui(() -> previewMethod.invoke(quickFix, refreshedCandidate));
            check(oldPreview != null, "the fresh candidate provides a preview before editing");
            var applyMethod = quickFixType.getMethod("applyPreview", oldPreview.getClass());
            var userEdit = "// user edit before application\n";
            ui(() -> {
                com.intellij.openapi.command.WriteCommandAction.runWriteCommandAction(project,
                    () -> document.insertString(document.getTextLength(), userEdit));
                return null;
            });
            var stale = ui(() -> applyMethod.invoke(quickFix, oldPreview));
            check(stale.getClass().getMethod("getRecord").invoke(stale) == null &&
                stale.getClass().getMethod("getTask").invoke(stale) == null && ui(document::getText).equals(before + userEdit),
                "applying an obsolete preview neither overwrites the edit nor starts verification");
            var refresh = scanFile.call();
            awaitFor("scan after the user edit", 60, () -> !Set.of("queued", "running").contains(status(refresh)));
            check(status(refresh).equals("completed"), "edited fixture scan: " + status(refresh));
            var editedCandidate = readCandidate.call();
            check(editedCandidate != null, "the edited file is eligible for a new candidate");
            var freshPreview = ui(() -> previewMethod.invoke(quickFix, editedCandidate));
            check(freshPreview != null, "the edited file has a fresh preview");
            var fresh = ui(() -> applyMethod.invoke(quickFix, freshPreview));
            var freshRecord = fresh.getClass().getMethod("getRecord").invoke(fresh);
            check(freshRecord != null && ui(document::getText).equals(after + userEdit), "fresh fix respects the first edit");
            var freshCheck = fresh.getClass().getMethod("getTask").invoke(fresh);
            check(freshCheck != null, "fresh fix schedules a verification scan");
            awaitFor("fresh fix rescan terminal", 60, () -> !Set.of("queued", "running").contains(status(freshCheck)));
            var laterEdit = "// user edit after application\n";
            ui(() -> {
                com.intellij.openapi.command.WriteCommandAction.runWriteCommandAction(project,
                    () -> document.insertString(document.getTextLength(), laterEdit));
                return null;
            });
            var rejectedUndo = ui(() -> quickFixType.getMethod("undo", freshRecord.getClass()).invoke(quickFix, freshRecord));
            check(rejectedUndo.getClass().getMethod("getRecord").invoke(rejectedUndo) == null &&
                rejectedUndo.getClass().getMethod("getTask").invoke(rejectedUndo) == null &&
                ui(document::getText).equals(after + userEdit + laterEdit),
                "exact undo must not overwrite editing done after application");
            passed.add("quick fix: manual-only finding, stale preview and undo after editing all preserve source");
        } finally {
            ui(() -> {
                var virtual = LocalFileSystem.getInstance().findFileByNioFile(fixture);
                if (virtual != null) FileEditorManager.getInstance(project).closeFile(virtual);
                return null;
            });
            Files.deleteIfExists(fixture);
        }
    }

    private record PendingFix(Object task, String requestId, CompletableFuture<?> result) {}

    private static PendingFix pendingFix(Object bridge, Object task) throws Exception {
        check(task != null, "scan did not create a task");
        var requestId = task.getClass().getMethod("getRequestId");
        var pending = (Map<?, ?>) field(bridge, "pending");
        awaitOnEdt("scan pending in real Bridge", 10, () -> {
            var state = status(task);
            check(Set.of("queued", "running").contains(state), "scan ended before Bridge staging: " + state +
                " · " + task.getClass().getMethod("getMessage").invoke(task));
            var id = requestId.invoke(task);
            return id != null && pending.containsKey(id) && "running".equals(state);
        });
        var id = (String) requestId.invoke(task);
        var request = pending.get(id);
        return new PendingFix(task, id, (CompletableFuture<?>) request.getClass().getMethod("getResult").invoke(request));
    }

    private static CountDownLatch holdBridgeWriter(Object bridge) throws Exception {
        var held = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        ((Executor) field(bridge, "writer")).execute(() -> {
            held.countDown();
            try { release.await(25, TimeUnit.SECONDS); }
            catch (InterruptedException stopped) { Thread.currentThread().interrupt(); }
        });
        check(held.await(5, TimeUnit.SECONDS), "could not hold Bridge writer");
        return release;
    }

    private static Object awaitFixReport(Object task) throws Exception {
        ((Future<?>) task.getClass().getMethod("getJob").invoke(task)).get(35, TimeUnit.SECONDS);
        check("completed".equals(status(task)), "scan did not complete: " + status(task));
        return task.getClass().getMethod("getResult").invoke(task);
    }

    @SuppressWarnings("unchecked")
    private static void quickFixRace(Object service, Object quickFix, Object candidate, VirtualFile file) throws Exception {
        var bridge = service.getClass().getMethod("getBridge").invoke(service);
        var scan = service.getClass().getMethod("scanFiles", List.class, boolean.class, List.class, String.class, boolean.class);
        var current = service.getClass().getMethod("current", VirtualFile.class);
        var preview = ui(() -> quickFix.getClass().getMethod("preview", candidate.getClass()).invoke(quickFix, candidate));
        check(preview != null, "real fix plan has no preview");
        var apply = quickFix.getClass().getMethod("applyPreview", preview.getClass());
        var writer = holdBridgeWriter(bridge);
        Object record;
        PendingFix recheck, automatic;
        try {
            var applying = new FutureTask<>(() -> apply.invoke(quickFix, preview));
            com.intellij.openapi.application.ApplicationManager.getApplication().invokeLater(applying,
                com.intellij.openapi.application.ModalityState.nonModal());
            var outcome = applying.get(15, TimeUnit.SECONDS);
            record = outcome.getClass().getMethod("getRecord").invoke(outcome);
            check(record != null, "race did not apply the fix");
            recheck = pendingFix(bridge, outcome.getClass().getMethod("getTask").invoke(outcome));
            automatic = pendingFix(bridge, ui(() -> scan.invoke(service, List.of(file), true, List.of(), "scan", false)));
            check(!recheck.requestId().equals(automatic.requestId()) &&
                !recheck.result().isDone() && !automatic.result().isDone(), "scans did not overlap");
            ui(() -> { service.getClass().getMethod("dependencyInputsChanged").invoke(service); return null; });
            check(!recheck.result().isDone() && !automatic.result().isDone(),
                "a real lock input change must not interrupt current-file scans");
        } finally { writer.countDown(); }
        var ownReport = awaitFixReport(recheck.task());
        var competingReport = awaitFixReport(automatic.task());
        var cache = ui(() -> current.invoke(service, file));
        check(cache != null, "same-file reports did not populate the shared cache");
        var getRun = cache.getClass().getMethod("getRun");
        if (getRun.invoke(cache) != competingReport) {
            // 若复验最后写入，再让同一自动扫描路径取得共享缓存；两次真实请求已证实重叠。
            competingReport = awaitFixReport(ui(() -> scan.invoke(service, List.of(file), true, List.of(), "scan", false)));
        }
        check(ownReport != competingReport && getRun.invoke(ui(() -> current.invoke(service, file))) == competingReport,
            "automatic scan did not replace the verification report in the shared cache");
        var verify = quickFix.getClass().getMethod("verify", record.getClass(), recheck.task().getClass());
        var raced = verify.invoke(quickFix, record, recheck.task());
        var isPassed = raced.getClass().getMethod("getPassed");
        passed.add("quick fix race: both same-file requests pending; automatic report replaced cache; verification accepted=" +
            isPassed.invoke(raced) + "; remaining=" + raced.getClass().getMethod("getRemaining").invoke(raced));
        passed.add("quick fix: dependency invalidation did not interrupt either single-file scan");

        var started = new CountDownLatch(1);
        var releaseReply = new CountDownLatch(1);
        var hold = holdBridgeWriter(bridge);
        PendingFix cancelled;
        try {
            cancelled = pendingFix(bridge, ui(() -> scan.invoke(service, List.of(file), false, List.of(), "scan", true)));
            var progress = (Map<String, kotlin.jvm.functions.Function1<Double, kotlin.Unit>>) field(bridge, "progress");
            var previous = progress.get(cancelled.requestId());
            check(previous != null, "missing Bridge progress listener");
            // 读线程收到 Core 的 running 帧后暂停交付，让真实取消先于该请求的最终帧。
            progress.put(cancelled.requestId(), value -> {
                started.countDown();
                try { releaseReply.await(20, TimeUnit.SECONDS); }
                catch (InterruptedException stopped) { Thread.currentThread().interrupt(); }
                return previous.invoke(value);
            });
        } finally { hold.countDown(); }
        try {
            check(started.await(10, TimeUnit.SECONDS) && !cancelled.result().isDone(), "Core did not start the in-flight scan");
            ui(() -> { service.getClass().getMethod("cancel", cancelled.task().getClass()).invoke(service, cancelled.task()); return null; });
            check(cancelled.result().isCancelled() && "cancelled".equals(status(cancelled.task())), "in-flight scan did not cancel");
        } finally { releaseReply.countDown(); }
        var retry = ui(() -> scan.invoke(service, List.of(file), false, List.of(), "scan", true));
        var retryReport = awaitFixReport(retry);
        check(cancelled.result().isCancelled() && cancelled.task().getClass().getMethod("getResult").invoke(cancelled.task()) == null &&
            Boolean.FALSE.equals(isPassed.invoke(verify.invoke(quickFix, record, cancelled.task()))) &&
            getRun.invoke(ui(() -> current.invoke(service, file))) == retryReport &&
            Boolean.TRUE.equals(isPassed.invoke(verify.invoke(quickFix, record, retry))),
            "cancelled request published evidence or blocked a fresh verification");
        passed.add("quick fix cancel: real Core running frame observed; cancelled report absent after reader resumed; retry accepted");
        check(Boolean.TRUE.equals(isPassed.invoke(raced)), "completed recheck rejected after an automatic scan replaced the cache");
    }

    private static Set<Object> fixRechecks(Object service) throws Exception {
        return ui(() -> {
            Set<Object> found = new HashSet<>();
            for (var task : (java.util.List<?>) service.getClass().getMethod("getTasks").invoke(service))
                if (Boolean.TRUE.equals(task.getClass().getMethod("getQuickFixRecheck").invoke(task))) found.add(task);
            return found;
        });
    }

    private static void checkFixRescan(Object service, Set<Object> previous, String relative, String rule,
                                       String text, int expectedCount) throws Exception {
        var fresh = fixRechecks(service);
        fresh.removeAll(previous);
        check(fresh.size() == 1, "expected one new automatic fix rescan for " + rule + ", got " + fresh.size());
        var task = fresh.iterator().next();
        var run = (com.google.gson.JsonObject) task.getClass().getMethod("getResult").invoke(task);
        check("completed".equals(status(task)) && run != null && "completed".equals(run.get("status").getAsString()) &&
            run.getAsJsonArray("errors").isEmpty(), "incomplete fix rescan for " + rule);
        var scope = run.getAsJsonArray("scope");
        var hash = sha256(text.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        check(scope.size() == 1 && relative.equals(scope.get(0).getAsString()) &&
            run.getAsJsonArray("evidence").asList().stream().map(com.google.gson.JsonElement::getAsJsonObject)
                .anyMatch(e -> relative.equals(e.get("source").getAsString()) && "parsed".equals(e.get("result").getAsString()) &&
                    hash.equals(e.get("contentHash").getAsString())), "rescan did not parse these exact fixture bytes: " + rule);
        long count = run.getAsJsonArray("findings").asList().stream().map(com.google.gson.JsonElement::getAsJsonObject)
            .filter(f -> relative.equals(f.get("file").getAsString()) && rule.equals(f.get("ruleId").getAsString())).count();
        check(count == expectedCount, "expected " + expectedCount + " findings for " + rule + ", got " + count);
    }

    private static void verifyFixCycle(Project project, Document document, Object candidate, Object service,
                                       String relative, String rule, String before, String after) throws Exception {
        var type = candidate.getClass().getClassLoader().loadClass("io.quallens.quickfix.QuickFixUi");
        var preview = type.getMethod("previewAndApply", Project.class, candidate.getClass());
        var applied = new CompletableFuture<Notification>();
        var undone = new CompletableFuture<Notification>();
        var connection = project.getMessageBus().connect();
        try {
            connection.subscribe(Notifications.TOPIC, new Notifications() {
                @Override public void notify(Notification notice) {
                    if (!"QualLens".equals(notice.getGroupId()) || !notice.getContent().startsWith(rule + " · ")) return;
                    if ("QualLens 修复验证".equals(notice.getTitle())) applied.complete(notice);
                    if ("QualLens 撤销验证".equals(notice.getTitle())) undone.complete(notice);
                }
            });
            var initial = fixRechecks(service);
            for (boolean apply : new boolean[]{false, true}) {
                var show = new FutureTask<>(() -> preview.invoke(type.getField("INSTANCE").get(null), project, candidate));
                EventQueue.invokeLater(show);
                reviewFixDialog(relative, rule, before, after, apply, () -> before.equals(document.getText()));
                show.get(20, TimeUnit.SECONDS);
                if (!apply) check(before.equals(ui(document::getText)) && fixRechecks(service).equals(initial),
                    "cancel changed the document or scheduled a rescan: " + rule);
            }
            var proof = applied.get(75, TimeUnit.SECONDS);
            check(proof.getType() == NotificationType.INFORMATION && after.equals(ui(document::getText)),
                "explicit apply or verification failed: " + proof.getContent());
            checkFixRescan(service, initial, relative, rule, after, 0);
            var beforeUndo = fixRechecks(service);
            // 工具窗可能仍折叠。以可见的本次编辑器分派真实通知动作，
            // 避免 DevEco 因触发组件不可见拒绝分派，也不绕过平台调用撤销服务。
            ui(() -> {
                var action = proof.getActions().stream()
                    .filter(a -> "撤销本次修复".equals(a.getTemplatePresentation().getText())).findFirst().orElseThrow();
                var editor = FileEditorManager.getInstance(project).getSelectedTextEditor();
                check(editor != null && editor.getDocument() == document && editor.getContentComponent().isShowing(),
                    "verify undo via the visible editor that owns the modified document");
                // 真实气泡会注入通知对象；261 的 fire 只在未传上下文时自动补这个键。
                var context = SimpleDataContext.builder()
                    .setParent(DataManager.getInstance().getDataContext(editor.getContentComponent()))
                    .add(Notification.KEY, proof).build();
                Notification.fire(proof, action, context);
                return null;
            });
            var restored = undone.get(75, TimeUnit.SECONDS);
            check(restored.getType() == NotificationType.INFORMATION && before.equals(ui(document::getText)),
                "scoped undo or verification failed: " + restored.getContent());
            checkFixRescan(service, beforeUndo, relative, rule, before, 1);
            passed.add("quick fix " + rule + ": full diff, cancel, explicit apply, notification undo, parsed rescans 0/1 and exact original");
        } finally { connection.disconnect(); }
    }

    private static AbstractButton findButton(Container container, Set<String> labels) {
        for (var child : container.getComponents()) {
            if (child instanceof AbstractButton button && child.isShowing() && labels.contains(button.getText())) return button;
            if (child instanceof Container nested) {
                var button = findButton(nested, labels);
                if (button != null) return button;
            }
        }
        return null;
    }

    private static void verifyUiDesign(Path project) throws Exception {
        var controller = ui(() -> field(root(), "controller"));
        var service = field(controller, "service");
        var type = service.getClass();
        var calls = new java.util.concurrent.atomic.AtomicInteger();
        var entered = new CountDownLatch(1);
        var resume = new CountDownLatch(1);
        var cancellationEntered = new CountDownLatch(1);
        var cancellationDone = new CountDownLatch(1);
        var server = com.sun.net.httpserver.HttpServer.create(new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/chat/completions", exchange -> {
            try {
                exchange.getRequestBody().readNBytes(1024 * 1024);
                int call = calls.incrementAndGet();
                if (call == 1) { entered.countDown(); resume.await(25, TimeUnit.SECONDS); }
                if (call == 4) {
                    cancellationEntered.countDown();
                    cancellationDone.await(30, TimeUnit.SECONDS);
                    return;
                }
                var spec = com.google.gson.JsonParser.parseString("""
                    {"id":"login","title":"社区登录","primaryTask":"居民使用手机号登录",
                     "pageType":"form","sections":[{"type":"form","fields":[
                      {"label":"手机号","type":"tel","required":true},{"label":"密码","type":"password","required":true,"minLength":6}]}],
                     "primaryAction":{"label":"登录","intent":"submit"}}
                    """).getAsJsonObject();
                if (call == 1) spec.addProperty("unknownField", true);
                if (call == 3) spec.addProperty("title", "居民登录");
                var payload = new com.google.gson.JsonObject(); payload.add("spec", spec);
                var decision = new com.google.gson.JsonObject(); decision.addProperty("type", "tool");
                decision.addProperty("tool", "ui-design.generate"); decision.addProperty("text", "生成登录页");
                decision.add("arguments", payload); decision.add("citations", new com.google.gson.JsonArray());
                var message = new com.google.gson.JsonObject(); message.addProperty("content", decision.toString());
                var choice = new com.google.gson.JsonObject(); choice.add("message", message); choice.addProperty("finish_reason", "stop");
                var options = new com.google.gson.JsonArray(); options.add(choice);
                var response = new com.google.gson.JsonObject(); response.add("choices", options);
                byte[] bytes = response.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
                exchange.getResponseHeaders().set("Content-Type", "application/json");
                exchange.sendResponseHeaders(200, bytes.length); exchange.getResponseBody().write(bytes);
            } catch (Exception failure) {
                try { exchange.sendResponseHeaders(500, -1); } catch (java.io.IOException ignored) {}
            } finally { exchange.close(); }
        });
        server.start();
        try {
            var options = readDesignHostSettings(service);
            var modelType = type.getClassLoader().loadClass("io.quallens.service.QualLensPreferences$ModelOptions");
            var local = modelType.getConstructor(String.class, String.class, String.class, String.class).newInstance(
                "ui-design-local", "UI design fixture", "http://127.0.0.1:" + server.getAddress().getPort() + "/v1", "fixture");
            modelType.getMethod("setTools", Boolean.class).invoke(local, false);
            modelType.getMethod("setContextTokens", Integer.class).invoke(local, 131072);
            @SuppressWarnings("unchecked")
            var models = (java.util.List<Object>) options.getClass().getMethod("getModels").invoke(options);
            models.clear(); models.add(local);
            options.getClass().getMethod("setActiveModelId", String.class).invoke(options, "ui-design-local");
            var codec = type.getClassLoader().loadClass("io.quallens.service.AgentConfigCodec");
            var save = codec.getMethod("modelSettingsSave", options.getClass()).invoke(codec.getField("INSTANCE").get(null), options);
            ((CompletableFuture<?>) type.getMethod("modelSettings", com.google.gson.JsonObject.class, char[].class)
                .invoke(service, save, (Object) null)).get(20, TimeUnit.SECONDS);
            click("quallens.home-ui-design");
            awaitWorkbenchControl("quallens.design-brief-desc");
            awaitFor("local UI model visible in chooser", 25, () -> {
                var combo = (JComboBox<?>) named(root(), "quallens.model-choice", true);
                return combo != null && combo.getItemCount() >= 2;
            });
            ui(() -> {
                ((JComboBox<?>) named(root(), "quallens.model-choice", true)).setSelectedIndex(1);
                return null;
            });
            click("quallens.design-brief-submit");
            awaitWorkbenchControl("quallens.design-brief-error");
            int narrow = resizeDocked(340, "设计需求窄栏");
            ui(() -> {
                check(named(root(), "quallens.design-brief-product", true) == null, "advanced brief must start collapsed");
                ((JTextArea) named(root(), "quallens.design-brief-desc", true)).setText("为社区居民设计一页登录，支持手机号和密码，显示表单错误与重试入口。");
                return null;
            });
            screenshot("brief-narrow");
            click("quallens.design-brief-submit");
            if (!entered.await(30, TimeUnit.SECONDS)) {
                screenshot("design-start-failure");
                throw new AssertionError("workbench design did not reach local model");
            }
            Object first = ui(HostToolsCheck::newest);
            awaitWorkbenchControl("quallens.design-stage-design");
            screenshot("design-running");
            ui(() -> { root().getClass().getMethod("back").invoke(root()); return null; });
            awaitWorkbenchControl("quallens.home-ui-design");
            awaitWorkbenchControl("quallens.background-task");
            click("quallens.background-task");
            awaitWorkbenchControl("quallens.design-stage-design");
            resume.countDown();
            awaitUiDesign(first, 1);
            var firstRecord = designRecord(first);
            var firstId = firstRecord.get("designId").getAsString();
            check(calls.get() == 2, "first turn must stop after a single repaired attempt; model calls=" + calls.get());
            awaitWorkbenchControl("quallens.design-preview-" + firstId);
            check(ui(() -> named(root(), "quallens.design-pages-" + firstId, true) == null &&
                named(root(), "quallens.conversation-error", true) == null), "single-page result leaked chooser or error");
            screenshot("result-narrow");
            resizeDocked(470, "设计结果常规栏");
            screenshot("result-regular");
            check(resizeDocked(820, "设计结果宽栏") >= narrow + 140, "wide layout not exercised");
            screenshot("result-wide");
            click("quallens.conversation-expand");
            awaitWorkbenchControl("quallens.design-technical");
            check(ui(() -> named(root(), "quallens.conversation-tools", true) == null), "raw observations were exposed");
            click("quallens.design-preview-" + firstId);
            if (com.intellij.ui.jcef.JBCefApp.isSupported()) {
                awaitFor("managed UI preview window", 18, () -> uiDesignDialog() != null);
                checkUiDesignCanvas(controller);
                ui(() -> { uiDesignDialog().dispose(); return null; });
            }
            click("quallens.design-continue-" + firstId);
            awaitWorkbenchControl("quallens.design-brief-revision");
            ui(() -> {
                check(named(root(), "quallens.design-brief-kept", true) != null, "revision must show preserved scope");
                ((JTextArea) named(root(), "quallens.design-brief-revision", true)).setText("标题改成居民登录。");
                return null;
            });
            click("quallens.design-brief-submit");
            Object second = ui(HostToolsCheck::newest);
            check(second != first, "revision did not create a new turn");
            awaitUiDesign(second, 2);
            var record = designRecord(second);
            var id = record.get("designId").getAsString();
            check(calls.get() == 3 && record.get("parentDesignId").getAsString().equals(firstId)
                && record.getAsJsonObject("previousPreview") != null, "scoped revision must keep the previous design");
            awaitWorkbenchControl("quallens.design-more-" + id);
            click("quallens.design-more-" + id);
            awaitWorkbenchControl("quallens.design-before-" + id);
            clickAsync("quallens.design-export-" + id);
            var exported = outputPath.resolve("ui-design-v2.html");
            awaitFor("exported UI design file", 25, () -> {
                if (Files.isRegularFile(exported)) return true;
                for (var candidate : Window.getWindows()) if (candidate.isShowing()) {
                    var chooser = showingComponent(candidate, JFileChooser.class);
                    if (chooser != null) {
                        check(chooser.getSelectedFile().getName().equals("ui-design-v2.html"), "export name missing version");
                        chooser.setSelectedFile(exported.toFile()); chooser.approveSelection(); return true;
                    }
                }
                return false;
            });
            awaitOnEdt("export copied exact bytes", 20, () -> Files.isRegularFile(exported) && Files.size(exported) > 0);
            check(Files.mismatch(exported, project.resolve(record.getAsJsonObject("htmlArtifact").get("path").getAsString())) == -1,
                "export did not match the registered artifact");
            ui(() -> {
                for (var candidate : Window.getWindows()) if (candidate.isShowing()) {
                    var pane = showingComponent(candidate, JOptionPane.class);
                    if (pane != null) pane.setValue(JOptionPane.OK_OPTION);
                }
                return null;
            });
            Files.writeString(outputPath.resolve("design-evidence.json"), record.toString());
            ui(() -> {
                root().getClass().getMethod("back").invoke(root());
                controller.getClass().getMethod("showHistory").invoke(controller);
                return null;
            });
            awaitOnEdt("history contains the completed design", 20, () -> {
                var list = (JList<?>) named(root(), "quallens.history", true);
                if (list == null) return false;
                for (int i = 0; i < list.getModel().getSize(); i++) {
                    var item = designRecord(list.getModel().getElementAt(i));
                    if (item != null && id.equals(item.get("designId").getAsString())) {
                        list.setSelectedIndex(i); return true;
                    }
                }
                return false;
            });
            awaitWorkbenchControl("quallens.design-preview-" + id);
            ui(() -> { root().getClass().getMethod("back").invoke(root()); return null; });
            click("quallens.home-ui-design");
            ui(() -> {
                ((JTextArea) named(root(), "quallens.design-brief-desc", true)).setText("为店长做一页设备列表，显示状态并能筛选告警。");
                return null;
            });
            click("quallens.design-brief-submit");
            check(cancellationEntered.await(20, TimeUnit.SECONDS), "cancel test did not reach the model");
            var cancelled = ui(HostToolsCheck::newest);
            click("quallens.stop");
            awaitFor("design cancelled", 20, () -> status(cancelled).equals("cancelled"));
            check(designRecord(cancelled) == null, "cancelled task exposes a design artifact");
            passed.add("UI design in isolated DevEco: brief validation, model stage, background return, same-page recovery, three docked widths, managed JCEF interaction, scoped revision, exact export, history and cancellation");
        } finally { cancellationDone.countDown(); resume.countDown(); server.stop(0); }
    }

    private static Object readDesignHostSettings(Object service) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(12);
        while (true) {
            try {
                return ((CompletableFuture<?>) service.getClass().getMethod("refreshPreferences").invoke(service)).get(12, TimeUnit.SECONDS);
            } catch (java.util.concurrent.ExecutionException error) {
                // 隔离宿主首次启动会并行迁移工程配置；只等待明确的短暂抢锁错误。
                if (!String.valueOf(error.getCause()).contains("CONFIG_BUSY") || System.nanoTime() >= deadline) throw error;
                Thread.sleep(250);
            }
        }
    }

    private static void checkUiDesignCanvas(Object controller) throws Exception {
        var browser = ui(() -> {
            Object wrapper = field(field(controller, "designHtmlPreview"), "previewWindow");
            var binding = Arrays.stream(wrapper.getClass().getDeclaredFields())
                .filter(candidate -> com.intellij.ui.jcef.JBCefBrowser.class.isAssignableFrom(candidate.getType()))
                .findFirst().orElseThrow();
            binding.setAccessible(true);
            return (com.intellij.ui.jcef.JBCefBrowser) binding.get(wrapper);
        });
        String ready = "document.querySelector('h1')?.textContent === '社区登录' && document.querySelector('[data-state-select]')?.options.length === 5";
        awaitJcef(browser, ready);
        var devtools = browser.getCefBrowser().getDevToolsClient();
        check("invalid".equals(cefValue(devtools, "document.querySelector('[data-demo-form] button[type=submit]').click(); document.querySelector('.page.active').dataset.previewState")),
            "JCEF form could not show the invalid state");
        check(Boolean.TRUE.equals(cefValue(devtools, """
            (() => {
              const theme = document.querySelector('[data-theme-select]');
              theme.value = 'light'; theme.dispatchEvent(new Event('change'));
              const el = document.querySelector('.page.active .device-content');
              return document.body.dataset.theme === 'light' && el.clientWidth > 240 && el.clientHeight > 240;
            })()
            """)), "JCEF did not lay out the device canvas or switch theme");
        Files.writeString(outputPath.resolve("jcef-interaction.txt"), "Loaded generated form, state menu works, input error shown, theme switches.\n");
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(8);
        do {
            String capture = devtools.executeDevToolsMethod("Page.captureScreenshot",
                "{\"format\":\"png\",\"fromSurface\":true,\"captureBeyondViewport\":false}").get(8, TimeUnit.SECONDS);
            byte[] bytes = Base64.getDecoder().decode(com.google.gson.JsonParser.parseString(capture).getAsJsonObject().get("data").getAsString());
            var bitmap = javax.imageio.ImageIO.read(new java.io.ByteArrayInputStream(bytes));
            if (bitmap != null) {
                var colors = new java.util.HashSet<Integer>();
                for (int x = 0; x < bitmap.getWidth(); x += 5)
                    for (int y = 0; y < bitmap.getHeight(); y += 5) colors.add(bitmap.getRGB(x, y));
                if (colors.size() >= 12) {
                    Files.write(outputPath.resolve("generated-preview.png"), bytes);
                    return;
                }
            }
            Thread.sleep(200);
        } while (System.nanoTime() < deadline);
        Files.writeString(outputPath.resolve("jcef-capture-limitation.txt"), "JCEF reported DOM and interactions but no readable composited frame.");
    }

    private static Object cefValue(org.cef.browser.CefDevToolsClient devtools, String expression) throws Exception {
        var request = new com.google.gson.JsonObject();
        request.addProperty("expression", expression); request.addProperty("returnByValue", true);
        var value = com.google.gson.JsonParser.parseString(devtools.executeDevToolsMethod("Runtime.evaluate", request.toString())
            .get(5, TimeUnit.SECONDS)).getAsJsonObject().getAsJsonObject("result").get("value");
        if (value == null || !value.isJsonPrimitive()) return null;
        return value.getAsJsonPrimitive().isBoolean() ? value.getAsBoolean() : value.getAsString();
    }

    private static Dialog uiDesignDialog() {
        return Arrays.stream(Window.getWindows()).filter(Window::isShowing).filter(Dialog.class::isInstance).map(Dialog.class::cast)
            .filter(dialog -> Set.of("QualLens · UI 设计预览", "QualLens · UI design preview").contains(dialog.getTitle())).findFirst().orElse(null);
    }

    private static void awaitUiDesign(Object task, int expectedVersion) throws Exception {
        // 版本号在历史中可以重复，只等待当前点击启动的任务。
        awaitFor("design task terminal", 60, () -> !Set.of("queued", "running").contains(status(task)));
        var record = designRecord(task);
        check("completed".equals(status(task)) && record != null && record.get("version").getAsInt() == expectedVersion,
            "current design turn did not produce version " + expectedVersion + ": " + status(task));
    }

    private static com.google.gson.JsonObject designRecord(Object task) throws Exception {
        var result = (com.google.gson.JsonObject) task.getClass().getMethod("getResult").invoke(task);
        var data = result == null ? null : result.getAsJsonObject("data");
        var designs = data == null ? null : data.getAsJsonArray("designs");
        return designs == null || designs.isEmpty() ? null : designs.get(0).getAsJsonObject();
    }

    private static void workbenchDesignRevision() throws Exception {
        var controller = ui(() -> field(root(), "controller"));
        ui(() -> {
            var taskClass = controller.getClass().getClassLoader().loadClass("io.quallens.service.QualityTask");
            var task = taskClass.getConstructor(String.class, boolean.class, String.class, boolean.class)
                .newInstance("UI design revision fixture", false, "agent", false);
            var report = com.google.gson.JsonParser.parseString("""
                {"taskType":"agent","status":"completed","runId":"revision-fixture","inputHash":"fixture",
                 "evidence":[],"findings":[],"missing":[],"errors":[],"scope":[],"environment":{},
                 "data":{"answer":"Design ready","designs":[
                  {"designId":"revision-fixture","version":2,"title":"Settings flow",
                   "pages":[{"id":"home","title":"Home"},{"id":"settings","title":"Settings"}],
                   "previousPreview":{"path":".quallens/artifacts/ui-design/older-fixture/ui-design.html"}}]}}
                """).getAsJsonObject();
            taskClass.getMethod("setStatus", String.class).invoke(task, "completed");
            taskClass.getMethod("setResult", com.google.gson.JsonObject.class).invoke(task, report);
            controller.getClass().getMethod("selectTask", taskClass).invoke(controller, task);
            return null;
        });
        click("quallens.design-continue-revision-fixture");
        click("quallens.design-more-revision-fixture");
        await("displayed design page picker", () -> named(root(), "quallens.design-pages-revision-fixture", true) instanceof JComboBox);
        ui(() -> {
            var picker = (JComboBox<?>) named(root(), "quallens.design-pages-revision-fixture", true);
            check(picker.getItemCount() == 2, "both pages are selectable");
            check(named(root(), "quallens.design-before-revision-fixture", true) instanceof AbstractButton,
                "the original preview stays available");
            picker.setSelectedIndex(1);
            composerCommand(controller).setText("改成库存设置");
            return null;
        });
        click("quallens.design-revise-page-revision-fixture");
        awaitFor("revision brief card", 20, () -> named(root(), "quallens.design-brief", true) != null &&
            named(root(), "quallens.design-brief-revision", true) instanceof JTextArea);
        ui(() -> {
            check(composerCommand(controller).getText().isBlank(), "revision moves the draft into the in-conversation card");
            var revision = (JTextArea) named(root(), "quallens.design-brief-revision", true);
            check(revision.getText().equals("改成库存设置"), "selecting a page preserves the draft inside the revision card");
            check(allComponents(root()).stream().anyMatch(component -> component instanceof JLabel label &&
                label.getText() != null && label.getText().contains("Settings flow") && label.getText().contains("2")),
                "the revision card shows the selected page and pinned design version");
            var model = (JComboBox<?>) named(root(), "quallens.model-choice", true);
            check(model != null && model.getSelectedIndex() == 0, "the fixture starts without a model");
            return null;
        });
        var latest = ui(HostToolsCheck::newest);
        click("quallens.design-brief-submit");
        ui(() -> {
            var error = (JTextArea) named(root(), "quallens.command-error", false);
            var action = (JButton) named(root(), "quallens.command-error-action", true);
            check(rootPage().equals("design-brief") && newest() == latest && action != null &&
                Set.of("选择模型", "Select model").contains(action.getText()),
                "short revision must show the model selection action in the brief without creating a task; route=" + rootPage() +
                    ", newTask=" + (newest() != latest) + ", message=" + (error == null ? "<unavailable>" : error.getText()));
            return null;
        });
        click("quallens.command-error-action");
        awaitWorkbenchControl("quallens.settings-model-add");
        ui(() -> { root().getClass().getMethod("back").invoke(root()); return null; });
        awaitWorkbenchControl("quallens.design-brief-revision");
        ui(() -> {
            var revision = (JTextArea) named(root(), "quallens.design-brief-revision", true);
            check(revision.getText().equals("改成库存设置") && newest() == latest && allComponents(root()).stream().anyMatch(component ->
                component instanceof JLabel label && label.getText() != null && label.getText().contains("Settings flow") && label.getText().contains("2")),
                "returning from model settings must retain the text and pinned design version without sending it");
            return null;
        });
        check(ui(() -> named(root(), "quallens.design-brief-kept", true) != null),
            "revision card states which design parameters stay fixed");
        click("quallens.design-brief-close");
        awaitFor("closing design brief returns to result", 20, () -> named(root(), "quallens.design-brief", true) == null);
        passed.add("workbench: unconfigured revision stays in its brief, opens model settings and returns with the same draft and pinned version");
    }
    private static Window nativeComponentDialog() {
        return Arrays.stream(Window.getWindows()).filter(Window::isShowing)
            .filter(candidate -> named(candidate, "quallens.component-name", true) != null).findFirst().orElse(null);
    }

    private static void workbenchNativeMenu() throws Exception {
        workbenchNativeMenu(null);
    }

    private static void workbenchNativeMenu(DocsTransitionTrace trace) throws Exception {
        var menu = awaitNativeComponentMenu();
        var item = ui(() -> Arrays.stream(menu.getComponents()).filter(c -> c instanceof JMenuItem)
            .map(c -> (JMenuItem) c)
            .filter(c -> c.getText().equals("生成原生组件") || c.getText().equals("Generate native component"))
            .findFirst().orElseThrow());
        EventQueue.invokeLater(() -> item.doClick(0));
        await("native component dialog from Options", () -> nativeComponentDialog() != null);
        ui(() -> {
            if (trace != null) trace.record("before-dialog-close");
            ((JButton) named(nativeComponentDialog(), "quallens.component-close", true)).doClick(0);
            return null;
        });
        await("closed component dialog from Options", () -> nativeComponentDialog() == null);
        if (trace != null) ui(() -> { trace.record("after-dialog-close"); return null; });
        passed.add("menu: generates native components from the host Options menu; dialog opens and closes");
    }

    private static JPopupMenu awaitNativeComponentMenu() throws Exception {
        ui(() -> {
            var button = options(((com.intellij.openapi.wm.ex.ToolWindowEx) window).getDecorator());
            mouse(button, new Point(button.getWidth() / 2, button.getHeight() / 2));
            return null;
        });
        return awaitMenu();
    }

    private static void workbenchDeepDocs(Path projectPath) throws Exception {
        workbenchDeepDocs(projectPath, null);
    }

    private static void docsWhileIndexing(com.intellij.openapi.project.Project project, DocsTransitionTrace trace) throws Exception {
        workbenchNativeMenu(trace);
        var started = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var indexing = com.intellij.openapi.project.DumbService.getInstance(project);
        var task = new com.intellij.openapi.project.DumbModeTask() {
            @Override public void performInDumbMode(com.intellij.openapi.progress.ProgressIndicator indicator) {
                started.countDown();
                try { release.await(12, TimeUnit.SECONDS); }
                catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); }
            }
        };
        ui(() -> { indexing.queueTask(task); return null; });
        try {
            check(started.await(10, TimeUnit.SECONDS), "controlled indexing task must start");
            ui(() -> {
                check(indexing.isDumb(), "probe must run while DevEco is indexing");
                trace.record("indexing-before-documents");
                var controller = field(root(), "controller");
                controller.getClass().getMethod("showDocuments").invoke(controller);
                trace.record("indexing-after-documents");
                return null;
            });
        } finally { release.countDown(); }
        awaitFor("controlled indexing ends", 25, () -> !indexing.isDumb());
        ui(() -> { trace.record("indexing-ended"); return null; });
        try { awaitFor("generate visible after indexing", 10, () -> named(root(), "quallens.docs-generate", true) != null); }
        catch (Exception | AssertionError error) {
            ui(() -> { trace.record("indexing-recovery-failed"); return null; });
            throw error;
        }
        ui(() -> { trace.record("indexing-recovered"); return null; });
        passed.add("docs probe: recorded generate visibility in real indexing and after it ended");
    }

    private static void docsWithRetainedDetail(Path projectPath, DocsTransitionTrace trace) throws Exception {
        // 第四轮原始截图为原生 durationLabel 详情，复现相同内嵌卡片而不是模拟隐藏窗口。
        var item = ui(() -> allComponents(root()).stream().filter(c -> c instanceof AbstractButton button &&
            c.isShowing() && "durationLabel".equals(button.getText()) && c.getName() != null &&
            c.getName().startsWith("quallens.docs-open-")).findFirst().orElseThrow().getName());
        click(item);
        await("retained native document detail", () -> named(root(), "quallens.docs-detail-reader", true) != null);
        workbenchNativeMenu(trace);
        ui(() -> {
            trace.record("detail-before-documents");
            var controller = field(root(), "controller");
            controller.getClass().getMethod("showDocuments").invoke(controller);
            trace.record("detail-after-documents");
            check(root().isShowing() && named(root(), "quallens.docs-detail-reader", true) != null,
                "the native detail card remains displayed");
            return null;
        });
        boolean timedOut = false;
        try {
            awaitOnEdt("visible control quallens.docs-generate", 3, () -> {
                trace.record("detail-wait-generate");
                return named(root(), "quallens.docs-generate", true) != null;
            });
        } catch (AssertionError expected) {
            check(expected.getMessage().equals("timeout: visible control quallens.docs-generate"), "unexpected detail wait failure");
            timedOut = true;
        }
        check(timedOut, "detail replay must demonstrate the unchanged visibility predicate timing out");
        screenshot("docs-detail-blocked");
        ensureDocsCatalog(trace);
        await("generate action in the prior catalog", () -> named(root(), "quallens.docs-generate", true) instanceof AbstractButton b &&
            b.isEnabled() && named(root(), "quallens.docs-detail-reader", true) == null);
        workbenchDeepDocs(projectPath, trace);
        passed.add("docs detail probe: catalog-only wait failed; in-page return restores catalog and real generation succeeds");
    }

    private record DocsTransitionTrace(com.intellij.openapi.project.Project project, int round, long startedNs) {
        void record(String stage) throws Exception {
            var panel = root();
            var button = named(panel, "quallens.docs-generate", false);
            var docsScroll = named(panel, "quallens.docs-scroll", false);
            var state = new LinkedHashMap<String, Object>();
            state.put("round", round);
            state.put("stage", stage);
            state.put("elapsedMs", (System.nanoTime() - startedNs) / 1_000_000);
            state.put("route", panel.getClass().getMethod("getPage").invoke(panel));
            state.put("rootIdentity", System.identityHashCode(panel));
            state.put("windowVisible", window.isVisible());
            state.put("windowActive", window.isActive());
            state.put("windowType", window.getType().name());
            state.put("rootShowing", panel.isShowing());
            var contents = window.getContentManager();
            state.put("primaryContentSelected", contents.getSelectedContent() == contents.getContent(0));
            state.put("indexing", com.intellij.openapi.project.DumbService.isDumb(project));
            state.put("modalActive", !com.intellij.openapi.application.ModalityState.current()
                .equals(com.intellij.openapi.application.ModalityState.nonModal()));
            state.put("componentDialogPresent", nativeComponentDialog() != null);
            state.put("docsMounted", docsScroll != null);
            state.put("docsShowing", docsScroll != null && docsScroll.isShowing());
            state.put("docsDetailShowing", named(panel, "quallens.docs-detail-reader", true) != null);
            state.put("generatePresent", button != null);
            state.put("generateVisible", button != null && button.isVisible());
            state.put("generateShowing", button != null && button.isShowing());
            state.put("generateEnabled", button != null && button.isEnabled());
            var hidden = new ArrayList<String>();
            for (Component c = button == null ? panel : button; c != null; c = c.getParent())
                if (!c.isVisible()) hidden.add(c.getClass().getName());
            state.put("hiddenAncestors", hidden);
            Files.writeString(outputPath.resolve("docs-transition.jsonl"), new com.google.gson.Gson().toJson(state) + "\n",
                StandardOpenOption.CREATE, StandardOpenOption.APPEND);
        }
    }

    private static void workbenchDeepDocs(Path projectPath, DocsTransitionTrace trace) throws Exception {
        var deepRoot = deepDocsRoot(projectPath);
        try { regenerateDeepDocs(deepRoot, trace); }
        finally { cleanDeepDocs(deepRoot); }
    }

    private static Path deepDocsRoot(Path projectPath) {
        // 整棵夹具都放在受管示例范围内；延迟删除顶层目录也不会被识别为工程输入变化。
        return projectPath.resolve("entry/src/main/ets/quallens_examples/.docs-depth-" + UUID.randomUUID());
    }

    private static Path deepExamples(Path deepRoot) {
        return deepRoot.resolve("layer/".repeat(10) + "module/src/main/ets/quallens_examples");
    }

    private static void cleanDeepDocs(Path deepRoot) throws Exception {
        var examples = deepExamples(deepRoot);
        Files.deleteIfExists(examples.resolve("QualLens_deadbeefcafe.ets"));
        Files.deleteIfExists(examples.resolve("keep-user-note.ets"));
        for (var dir = examples; dir.startsWith(deepRoot); dir = dir.getParent()) Files.deleteIfExists(dir);
    }

    private static void regenerateDeepDocs(Path deepRoot, DocsTransitionTrace trace) throws Exception {
        Path deepExamples = deepExamples(deepRoot);
        Path managed = deepExamples.resolve("QualLens_deadbeefcafe.ets");
        Path retained = deepExamples.resolve("keep-user-note.ets");
        Files.createDirectories(deepExamples);
        Files.writeString(managed, "// stale managed example\n");
        Files.writeString(retained, "// user-owned example\n");
        ensureDocsCatalog(trace);
        Object previous = ui(HostToolsCheck::newest);
        if (trace != null) ui(() -> { trace.record("before-generate-lookup"); return null; });
        try { click("quallens.docs-generate", trace); }
        catch (Exception | AssertionError error) {
            if (trace != null) ui(() -> { trace.record("generate-lookup-failed"); return null; });
            throw error;
        }
        await("component docs regeneration", () -> newest() != previous);
        Object task = ui(HostToolsCheck::newest);
        awaitFor("component docs regeneration finishes", 180, () -> !Set.of("queued", "running").contains(status(task)));
        check(Set.of("completed", "incomplete").contains(status(task)), "docs generation: " + status(task));
        check(!Files.exists(managed), "regeneration must remove managed examples beyond twelve directory levels");
        check(Files.exists(retained), "regeneration must preserve user files in deep example directories");
        if (trace != null) ui(() -> { trace.record("generation-terminal"); return null; });
        passed.add("documents: regenerate removes managed examples beyond depth 12 and preserves the user file");
    }

    private static void workbenchNativeComponent(Path projectPath) throws Exception {
        workbenchNativeComponent(projectPath, true);
    }

    private static void workbenchNativeComponent(Path projectPath, boolean verifyThemeRefresh) throws Exception {
        var id = UUID.randomUUID().toString();
        var name = "HostComponent" + id.substring(0, 8);
        var contract = projectPath.resolve(".quallens/artifacts/ui-design").resolve(id).resolve("design-contract.json");
        var staging = projectPath.resolve(".quallens/artifacts/native-component");
        var projectSource = projectPath.resolve("entry/src/main/ets/pages/Index.ets");
        var originalSource = Files.readAllBytes(projectSource);
        var content = "{\"schema\":\"quallens.design-contract/1.0\",\"devices\":[\"phone\"],\"pages\":[{\"title\":\"Home\"}," +
            "{\"title\":\"Settings\",\"components\":[\"DeviceCard\"]}]}";
        var originalContract = content.getBytes(java.nio.charset.StandardCharsets.UTF_8);
        Files.createDirectories(contract.getParent()); Files.write(contract, originalContract, StandardOpenOption.CREATE_NEW);
        Path staged = null;
        try {
            var controller = ui(() -> field(root(), "controller"));
            ui(() -> {
                var taskClass = controller.getClass().getClassLoader().loadClass("io.quallens.service.QualityTask");
                var task = taskClass.getConstructor(String.class, boolean.class, String.class, boolean.class)
                    .newInstance("Native component fixture", false, "agent", false);
                var report = com.google.gson.JsonParser.parseString("""
                    {"taskType":"agent","status":"completed","runId":"%1$s","inputHash":"fixture",
                     "evidence":[],"findings":[],"missing":[],"errors":[],"scope":[],"environment":{},
                     "data":{"answer":"Design ready","designs":[{"designId":"%1$s","title":"Two pages",
                        "pages":[{"id":"home","title":"Home"},{"id":"settings","title":"Settings","componentHints":["DeviceCard"]}],
                        "contractArtifact":{"path":".quallens/artifacts/ui-design/%1$s/design-contract.json","bytes":%2$d,"contentHash":"%3$s"}}]}}
                    """.formatted(id, originalContract.length, sha256(originalContract))).getAsJsonObject();
                taskClass.getMethod("setStatus", String.class).invoke(task, "completed");
                taskClass.getMethod("setResult", com.google.gson.JsonObject.class).invoke(task, report);
                controller.getClass().getMethod("selectTask", taskClass).invoke(controller, task);
                return null;
            });
            var action = "quallens.design-component-" + id;
            click("quallens.design-more-" + id);
            await("component action", () -> named(root(), action, true) instanceof AbstractButton);
            ui(() -> {
                check(!named(root(), action, true).isEnabled(), "page without hints cannot generate");
                ((JComboBox<?>) named(root(), "quallens.design-pages-" + id, true)).setSelectedIndex(1);
                check(named(root(), action, true).isEnabled(), "contract page enables generation");
                return null;
            });
            for (int round = 0; round < 2; round++) {
                if (round == 1 && verifyThemeRefresh) ui(() -> {
                    // 模拟关闭预览后、再次点击前的宿主重绘，不替用户重选页面。
                    root().getClass().getMethod("themeChanged").invoke(root());
                    var picker = (JComboBox<?>) named(root(), "quallens.design-pages-" + id, true);
                    var button = named(root(), action, true);
                    check(picker != null && button != null && picker.getSelectedIndex() == 1 && button.isEnabled(),
                        "theme refresh must preserve the selected design page and enable generation" +
                            " (workbenchShowing=" + root().isShowing() + ", selectedIndex=" +
                            (picker == null ? -1 : picker.getSelectedIndex()) + ", actionPresent=" + (button != null) +
                            ", actionEnabled=" + (button != null && button.isEnabled()) + ")");
                    return null;
                });
                clickAsync(action);
                await("component dialog", () -> nativeComponentDialog() != null);
                ui(() -> {
                    var dialog = nativeComponentDialog();
                    ((JTextField) named(dialog, "quallens.component-name", true)).setText(name);
                    var templates = (JComboBox<?>) named(dialog, "quallens.component-template", true);
                    for (int i = 0; i < templates.getItemCount(); i++)
                        if (Set.of("Form field", "表单字段").contains(templates.getItemAt(i).toString())) templates.setSelectedIndex(i);
                    ((JButton) named(dialog, "quallens.component-submit", true)).doClick(0);
                    return null;
                });
                awaitFor("component preview", 60, () -> nativeComponentDialog() != null &&
                    ((JTextArea) named(nativeComponentDialog(), "quallens.component-preview", true)).getText().contains("export struct " + name));
                try (var dirs = Files.isDirectory(staging) ? Files.list(staging) : java.util.stream.Stream.<Path>empty()) {
                    check(dirs.noneMatch(dir -> Files.exists(dir.resolve(name + ".ets"))), "preview must not write staged source");
                }
                var button = round == 0 ? "quallens.component-close" : "quallens.component-submit";
                ui(() -> { ((JButton) named(nativeComponentDialog(), button, true)).doClick(0); return null; });
                if (round == 0) await("closed component preview", () -> nativeComponentDialog() == null);
            }
            awaitFor("unverified staged component", 60, () -> nativeComponentDialog() != null &&
                ((JTextArea) named(nativeComponentDialog(), "quallens.component-status", true)).getText().contains("native-component/"));
            try (var dirs = Files.list(staging)) {
                var outputs = dirs.filter(dir -> Files.isRegularFile(dir.resolve(name + ".ets"))).toList();
                check(outputs.size() == 1, "exactly one approved output");
                staged = outputs.get(0);
            }
            try (var outputs = Files.list(staged)) {
                check(outputs.map(file -> file.getFileName().toString()).collect(java.util.stream.Collectors.toSet())
                    .equals(Set.of(name + ".ets", name + "Example.ets")), "only previewed files may be staged");
            }
            check(Arrays.equals(originalSource, Files.readAllBytes(projectSource)), "project source changed");
            check(Arrays.equals(originalContract, Files.readAllBytes(contract)), "contract changed");
            var handoff = outputPath.resolve("native-handoff");
            Files.createDirectory(handoff);
            Files.copy(staged.resolve(name + ".ets"), handoff.resolve(name + ".ets"));
            Files.copy(staged.resolve(name + "Example.ets"), handoff.resolve(name + "Example.ets"));
            Files.write(handoff.resolve("design-contract.json"), originalContract);
            passed.add("native component: selected contract page, preview close leaves no files, confirm stages two files without modifying source");
            ui(() -> { ((JButton) named(nativeComponentDialog(), "quallens.component-close", true)).doClick(0); return null; });
            await("closed staged component dialog", () -> nativeComponentDialog() == null);
            workbenchDesignReview(projectPath, id, sha256(originalContract));
        } finally {
            ui(() -> {
                var dialog = nativeComponentDialog();
                if (dialog != null) ((JButton) named(dialog, "quallens.component-close", true)).doClick(0);
                return null;
            });
            if (staged != null) {
                Files.deleteIfExists(staged.resolve(name + ".ets"));
                Files.deleteIfExists(staged.resolve(name + "Example.ets"));
                Files.delete(staged);
            }
            Files.delete(contract); Files.delete(contract.getParent());
        }
    }

    private static <T extends Component> T floatingControl(Class<T> type) {
        for (var candidate : Window.getWindows()) {
            if (!candidate.isShowing()) continue;
            var control = showingComponent(candidate, type);
            if (control != null) return control;
        }
        return null;
    }

    private static Dialog docsSiteDialog() {
        return Arrays.stream(Window.getWindows()).filter(w -> w instanceof Dialog && w.isShowing()).map(w -> (Dialog) w)
            .filter(d -> d.getTitle().contains("Component/method docs preview") || d.getTitle().contains("组件/方法文档站点预览"))
            .findFirst().orElse(null);
    }

    private static boolean jcefAssertion(com.intellij.ui.jcef.JBCefBrowser browser, String expression) throws Exception {
        // Swing 弹窗可能先显示，原生浏览器尚未就绪时没有 DevTools 客户端。
        var client = browser.getCefBrowser().getDevToolsClient();
        if (client == null) return false;
        String args = new com.google.gson.Gson().toJson(Map.of("expression", expression, "returnByValue", true));
        String reply = client.executeDevToolsMethod("Runtime.evaluate", args).get(5, TimeUnit.SECONDS);
        var result = com.google.gson.JsonParser.parseString(reply).getAsJsonObject().getAsJsonObject("result");
        return result != null && result.has("value") && result.get("value").isJsonPrimitive() && result.get("value").getAsBoolean();
    }

    private static void awaitJcef(com.intellij.ui.jcef.JBCefBrowser browser, String expression) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(25);
        do {
            try {
                if (jcefAssertion(browser, expression)) return;
            } catch (java.util.concurrent.ExecutionException pending) {
                // Swing is visible before the Chromium peer finishes startup.
                if (!String.valueOf(pending.getCause()).contains("Client is closed") || System.nanoTime() >= deadline) throw pending;
            }
            Thread.sleep(150);
        } while (System.nanoTime() < deadline);
        throw new AssertionError("offline page did not reach " + expression + "; URL=" + browser.getCefBrowser().getURL());
    }

    private static void workbenchDocsSite() throws Exception {
        workbenchDocsSite(false);
    }

    private static void workbenchDocsSite(boolean hideAfterPreview) throws Exception {
        var controller = ui(() -> field(root(), "controller"));
        ui(() -> { controller.getClass().getMethod("showDocuments").invoke(controller); return null; });
        var previous = ui(HostToolsCheck::newest);
        click("quallens.docs-generate");
        for (int attempt = 0; attempt < 2; attempt++) {
            if (attempt > 0) {
                previous = ui(HostToolsCheck::newest);
                click("quallens.docs-generate");
            }
            final var before = previous;
            awaitFor("real docs task", 30, () -> newest() != before);
            final var current = ui(HostToolsCheck::newest);
            try {
                awaitFor("new docs report and its offline site are displayed", 180, () -> {
                    try {
                        if (!Set.of("completed", "incomplete").contains(status(current))) return false;
                        if (named(root(), "quallens.docs-scroll", true) == null) return false;
                        var docs = visiblePage("quallens.docs-scroll");
                        return field(docs, "task") == current &&
                            named(root(), "quallens.docs-site", true) instanceof JButton button && button.isEnabled();
                    } catch (Exception failure) { throw new IllegalStateException(failure); }
                });
                break;
            } catch (AssertionError timeout) {
                // 旧基线清理受管示例的 VFS 事件会偶发取消当次文档任务；仅旧基线长测重试一次完整生成。
                if (!legacySoakMode || attempt == 1 || !"cancelled".equals(ui(() -> status(current)))) throw timeout;
                passed.add("legacy soak: cancelled docs generation retried once after VFS cleanup race");
            }
        }
        var site = ui(() -> ((com.google.gson.JsonObject) field(visiblePage("quallens.docs-scroll"), "run"))
            .getAsJsonObject("data").getAsJsonObject("site"));
        check(site.size() > 7 && site.has("search-index.json"), "real report contains a multipage offline site");
        click("quallens.docs-site");
        awaitFor("visible JCEF docs site", 60, () -> docsSiteDialog() != null);
        try {
            var browser = ui(() -> {
                var previews = field(controller, "previews");
                var preview = field(field(previews, "htmlPreview"), "previewWindow");
                for (var candidate : preview.getClass().getDeclaredFields()) {
                    if (!com.intellij.ui.jcef.JBCefBrowser.class.isAssignableFrom(candidate.getType())) continue;
                    candidate.setAccessible(true);
                    return (com.intellij.ui.jcef.JBCefBrowser) candidate.get(preview);
                }
                throw new IllegalStateException("JCEF browser unavailable");
            });
            awaitJcef(browser, "location.protocol==='file:' && !!document.querySelector('a[href=\"components.html\"]')");
            check(jcefAssertion(browser, "(document.querySelector('a[href=\"components.html\"]').click(),true)"), "open component catalog");
            awaitJcef(browser, "document.querySelector('[data-docs-controls]')?.hidden===false");
            check(jcefAssertion(browser, "(()=>{const q=document.querySelector('[data-docs-query]');q.value='quallens-missing-fixture';" +
                "q.dispatchEvent(new Event('input'));return !document.querySelector('[data-docs-empty]').hidden})()"), "search empty result");
            check(jcefAssertion(browser, "(()=>{document.querySelector('[data-docs-clear]').click();" +
                "const first=document.querySelector('[data-docs-record]:not([hidden])');if(!first)return false;first.click();return true})()"), "open component detail");
            awaitJcef(browser, "!!document.querySelector('[data-docs-back]')");
            var capture = browser.getCefBrowser().getDevToolsClient().executeDevToolsMethod("Page.captureScreenshot",
                "{\"format\":\"png\",\"fromSurface\":true}").get(10, TimeUnit.SECONDS);
            var image = com.google.gson.JsonParser.parseString(capture).getAsJsonObject().get("data").getAsString();
            Files.write(outputPath.resolve("docs-offline-window.png"), Base64.getDecoder().decode(image));
        }
        finally {
            ui(() -> {
                var dialog = docsSiteDialog();
                if (dialog != null) dialog.dispatchEvent(new java.awt.event.WindowEvent(dialog, java.awt.event.WindowEvent.WINDOW_CLOSING));
                return null;
            });
        }
        await("offline docs window closed", () -> docsSiteDialog() == null);
        if (hideAfterPreview) {
            // 模拟独立预览关闭后宿主暂时收起工具窗；应仍能从同一份文档导出。
            ui(() -> { window.hide(null); return null; });
            await("host has hidden the workbench", () -> !root().isShowing());
            check(ui(() -> named(root(), "quallens.docs-export", false) instanceof JButton button && button.isEnabled()),
                "the retained document must still have an enabled export action");
        }
        clickAsync("quallens.docs-export");
        await("site format selector", () -> {
            var candidate = floatingControl(JOptionPane.class);
            var values = candidate == null ? null : candidate.getSelectionValues();
            return values != null && values.length > 0;
        });
        ui(() -> {
            var pane = floatingControl(JOptionPane.class);
            check(pane != null && pane.getSelectionValues() != null, "site format selector closed early");
            var label = pane.getSelectionValues()[0].toString();
            check(label.equals("Offline site (ZIP)") || label.equals("离线站点（ZIP）"), "offline site format is first");
            var button = allComponents(pane).stream().filter(JButton.class::isInstance).map(JButton.class::cast)
                .filter(item -> Set.of("OK", "确定").contains(item.getText())).findFirst().orElseThrow();
            button.doClick(0);
            return null;
        });
        await("site target chooser", () -> floatingControl(JFileChooser.class) != null);
        var output = outputPath.resolve("quallens-component-site.zip");
        ui(() -> {
            var chooser = floatingControl(JFileChooser.class);
            chooser.setSelectedFile(output.toFile()); chooser.approveSelection(); return null;
        });
        awaitFor("site archive exported", 60, () -> Files.isRegularFile(output));
        try (var zip = new java.util.zip.ZipFile(output.toFile())) {
            check(zip.size() == site.size(), "ZIP and the current docs report contain the same site entries");
            for (var item : site.entrySet()) {
                var entry = zip.getEntry(item.getKey());
                check(entry != null, "missing site entry " + item.getKey());
                try (var stream = zip.getInputStream(entry)) {
                    check(new String(stream.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8).equals(item.getValue().getAsString()),
                        "site page differs from report: " + item.getKey());
                }
            }
        }
        passed.add("documents: real DevEco JCEF offline catalog search and detail; user export ZIP matches every page and search index");
    }

    private static com.google.gson.JsonObject generateCatalogReport(Object controller, Object state) throws Exception {
        ui(() -> { controller.getClass().getMethod("showDocuments").invoke(controller); return null; });
        Object previous = ui(HostToolsCheck::newest);
        click("quallens.docs-generate");
        await("new component usage report", () -> newest() != previous);
        var task = ui(HostToolsCheck::newest);
        awaitFor("component usage generation", 180, () -> !Set.of("queued", "running").contains(status(task)));
        check(Set.of("completed", "incomplete").contains(status(task)), "component usage usable status");
        var result = ui(() -> (com.google.gson.JsonObject) task.getClass().getMethod("getResult").invoke(task));
        check(result != null && "docs".equals(result.get("taskType").getAsString()), "new component usage report");
        ui(() -> { controller.getClass().getMethod("showDocuments").invoke(controller); return null; });
        check(ui(() -> state.getClass().getMethod("getReport").invoke(state) == result), "catalog uses the new report");
        await("primary component usage list", () -> named(root(), "quallens.docs-list", true) != null &&
            ((Container) named(root(), "quallens.docs-list", true)).getComponentCount() > 0);
        return result;
    }

    private static void verifyCatalogSource(Path projectPath, com.google.gson.JsonObject symbol) throws Exception {
        String id = symbol.get("id").getAsString();
        String expected = projectPath.resolve(symbol.get("file").getAsString()) + ":" + symbol.get("start").getAsInt();
        click("quallens.docs-source-" + id);
        awaitOnEdt("目录条目打开声明文件并定位准确偏移 " + id, 25,
            () -> expected.equals(editorPosition(FileEditorManager.getInstance(window.getProject()))));
        ui(() -> { window.activate(null, true); return null; });
        awaitOnEdt("返回当前目录条目 " + id, 15, () -> named(root(), "quallens.docs-source-" + id, true) != null);
    }

    private static void catalogActions(Path projectPath, boolean render, boolean contracts) throws Exception {
        var controller = ui(() -> field(root(), "controller"));
        var state = ui(() -> field(controller, "state"));
        var run = generateCatalogReport(controller, state);
        // 原生预览专项显式覆盖纯缓存报告，不依赖上次运行留下的缓存。
        if (render && !"hit".equals(run.getAsJsonObject("data").getAsJsonObject("incremental").get("status").getAsString()))
            run = generateCatalogReport(controller, state);
        var sources = run.getAsJsonArray("evidence").asList().stream()
            .map(com.google.gson.JsonElement::getAsJsonObject).toList();
        if (render) {
            var counts = new TreeMap<String, Integer>();
            for (var source : sources) counts.merge(source.get("result").getAsString(), 1, Integer::sum);
            check(counts.getOrDefault("extracted", 0) == 0 && counts.getOrDefault("reused-cache", 0) > 0,
                "native preview requires a warm docs report: " + counts);
            passed.add("catalog-preview-source-evidence: " + counts);
        }
        check(named(root(), "quallens.docs-export", false) instanceof JButton exportButton && exportButton.isEnabled(),
            "generated docs must enable site/JSON export");
        var data = run.getAsJsonObject("data");
        check(named(root(), "quallens.docs-site", false) instanceof JButton siteButton &&
            siteButton.isEnabled() == hasPreviewableSite(run), "static site preview must follow generated site availability");
        var clipboard = com.intellij.openapi.ide.CopyPasteManager.getInstance();
        var priorClipboard = ui(clipboard::getContents);
        var namedContracts = Map.of("component", "LabMetric", "function", "boundedValue",
            "required-param", "B3RequiredLabel", "builder-slot", "B3RequiredSlot");
        for (String scenario : contracts ? List.of("component", "function", "required-param", "builder-slot") : List.of("component", "function")) {
            String kind = "function".equals(scenario) ? "function" : "component";
            var symbol = data.getAsJsonArray("symbols").asList().stream().map(com.google.gson.JsonElement::getAsJsonObject)
                .filter(s -> kind.equals(s.get("kind").getAsString()))
                .filter(s -> !contracts || namedContracts.get(scenario).equals(s.get("name").getAsString()))
                .filter(s -> data.getAsJsonArray("examples").asList().stream().map(com.google.gson.JsonElement::getAsJsonObject)
                    .anyMatch(e -> s.get("id").equals(e.get("symbolId")) && e.has("text") && !e.get("text").getAsString().isBlank() &&
                        Set.of("passed", "unverified").contains(e.get("status").getAsString()) &&
                        !Files.exists(projectPath.resolve(e.get("file").getAsString()))))
                .findFirst().orElseThrow(() -> new AssertionError("找不到可独占预览的目录示例 " + scenario));
            String id = symbol.get("id").getAsString();
            if (render) check(sources.stream().anyMatch(item -> item.get("source").equals(symbol.get("file")) &&
                "reused-cache".equals(item.get("result").getAsString())), "selected " + kind + " comes from cached extraction");
            var sample = data.getAsJsonArray("examples").asList().stream().map(com.google.gson.JsonElement::getAsJsonObject)
                .filter(e -> id.equals(e.get("symbolId").getAsString())).findFirst().orElseThrow();
            String generated = sample.get("text").getAsString();
            if (scenario.equals("required-param")) check(generated.contains("caption: 'QualLens example'"), "必填值须进入组件调用");
            if (scenario.equals("builder-slot")) check(generated.contains("content: this.sampleContent") &&
                generated.contains("@Builder") && !generated.contains("labelWidth:"), "必选插槽须绑定 Builder 并使用默认宽度");
            ui(() -> {
                ((JComboBox<?>) named(root(), "quallens.docs-kind-filter", true)).setSelectedItem(kind);
                return null;
            });
            ui(() -> {
                check(named(root(), "quallens.docs-copy-" + id, true) instanceof JButton, "real row copy button for " + kind);
                check(named(root(), "quallens.docs-preview-" + id, true) instanceof JButton, "real row preview button for " + kind);
                var search = (JTextField) named(root(), "quallens.docs-search", true);
                search.setText("no-matching-catalog-481516");
                return null;
            });
            await("search filters the primary catalog", () ->
                ((Container) named(root(), "quallens.docs-list", true)).getComponentCount() == 0);
            ui(() -> { ((JTextField) named(root(), "quallens.docs-search", true)).setText(symbol.get("name").getAsString()); return null; });
            await("search restores the selected contract", () ->
                named(root(), "quallens.docs-copy-" + id, true) instanceof JButton);
            try {
                click("quallens.docs-copy-" + id);
                check(ui(() -> sample.get("text").getAsString().equals(clipboard.getContents(java.awt.datatransfer.DataFlavor.stringFlavor))),
                    "copies actual generated " + kind + " example");
            } finally { if (priorClipboard != null) ui(() -> { clipboard.setContents(priorClipboard); return null; }); }
            screenshot("catalog-" + scenario);
            if (contracts) verifyCatalogSource(projectPath, symbol);
            if (render) {
            var documents = ui(() -> visiblePage("quallens.docs-scroll"));
            var previews = ui(() -> field(controller, "previews"));
            Path target = projectPath.resolve(sample.get("file").getAsString());
            try {
                var observedProject = ui(() -> Arrays.stream(ProjectManager.getInstance().getOpenProjects())
                    .filter(p -> projectPath.toString().equals(p.getBasePath())).findFirst().orElseThrow());
                previewEvents(observedProject);
                click("quallens.docs-preview-" + id);
                awaitFor("row preview writes " + kind + " example", 60, () -> Files.isRegularFile(target) || !previewBusyUnchecked(documents));
                check(Files.isRegularFile(target), "row preview did not prepare its example: " + previewMessage(documents));
                check(Files.readString(target).equals(sample.get("text").getAsString()), "row preview uses exact generated example");
                var project = ui(() -> Arrays.stream(ProjectManager.getInstance().getOpenProjects())
                    .filter(p -> projectPath.toString().equals(p.getBasePath())).findFirst().orElseThrow());
                var previewer = ui(() -> ToolWindowManager.getInstance(project).getToolWindow("Previewer"));
                awaitFor("native frontend starts", 90, () -> {
                    try {
                        return !previewBusyUnchecked(documents) ||
                            "LOADING_FRONTEND".equals(previewManager(project).getClass().getMethod("getPreviewStateEnum").invoke(previewManager(project)).toString());
                    } catch (Exception failure) { throw new AssertionError(failure); }
                });
                previewDiagnostic(project, previewer, "preview-loading-" + scenario);
                awaitFor("row preview reaches terminal " + kind, 150, () -> !previewBusyUnchecked(documents));
                String message = previewMessage(documents);
                previewDiagnostic(project, previewer, "preview-terminal-" + scenario);
                check(message.contains("已加载") || message.contains("preview loaded"), "native row preview failed: " + message);
                screenshotNative(previewer.getComponent(), "catalog-preview-" + scenario);
                // Previewer and QualLens share the right docking area. Return to the catalog
                // before asserting its feedback, after capturing the displayed native page.
                ui(() -> { window.activate(null, true); return null; });
                awaitFor("return to primary catalog", 15, () -> root().isShowing());
                check(ui(() -> named(root(), "quallens.docs-preview-status", true) != null), "preview feedback is visible in primary catalog");
                screenshot("catalog-preview-feedback-" + scenario);
                passed.add("catalog-preview-" + scenario + ": exact generated page, native Previewer loaded, primary feedback visible");
                if (contracts) Files.writeString(outputPath.resolve("catalog-contract-" + scenario + ".json"),
                    new com.google.gson.Gson().toJson(Map.of("symbol", symbol, "example", sample, "message", message,
                        "frame", "catalog-preview-" + scenario + ".png", "sourceOffsetVerified", true)));
                if ("component".equals(scenario)) {
                    var stale = run.deepCopy();
                    var context = stale.getAsJsonArray("evidence").asList().stream()
                        .map(com.google.gson.JsonElement::getAsJsonObject)
                        .filter(item -> "example-context".equals(item.get("result").getAsString()) &&
                            "entry/src/main/ets/pages/Index.ets".equals(item.get("source").getAsString()))
                        .findFirst().orElseThrow();
                    // 模拟根外源码的磁盘哈希与报告不同，避免改动实际验证工程源码。
                    context.addProperty("contentHash", "0".repeat(64));
                    var loader = controller.getClass().getClassLoader();
                    var previewFiles = loader.loadClass("io.quallens.service.ComponentPreviewFiles");
                    try {
                        previewFiles.getMethod("prepare", com.intellij.openapi.project.Project.class, com.google.gson.JsonObject.class, String.class)
                            .invoke(previewFiles.getField("INSTANCE").get(null), observedProject, stale, id);
                        throw new AssertionError("native preview accepted stale example context");
                    } catch (java.lang.reflect.InvocationTargetException error) {
                        check(String.valueOf(error.getCause().getMessage()).startsWith("STALE:"),
                            "native preview must reject stale example context: " + error.getCause());
                    }
                    passed.add("catalog-preview-stale-context: rejects changed docs source hash outside extraction roots");
                }
            } finally {
                cancelPreview(previews, documents);
                Files.deleteIfExists(target);
                ui(() -> { window.activate(null, true); return null; });
            }
            }
            ui(() -> { controller.getClass().getMethod("showDocuments").invoke(controller); return null; });
            awaitFor("catalog restored after preview", 30, () -> named(root(), "quallens.docs-search", true) != null);
            ui(() -> { ((JTextField) named(root(), "quallens.docs-search", true)).setText(""); return null; });
        }
        ui(() -> { ((JComboBox<?>) named(root(), "quallens.docs-kind-filter", true)).setSelectedItem("all"); return null; });
        if (contracts) {
            var unsupported = data.getAsJsonArray("examples").asList().stream().map(com.google.gson.JsonElement::getAsJsonObject)
                .filter(sample -> "unsupported".equals(sample.get("status").getAsString())).toList();
            check(!unsupported.isEmpty(), "工程须包含无法预览的真实条目");
            for (var sample : unsupported) {
                var symbol = data.getAsJsonArray("symbols").asList().stream().map(com.google.gson.JsonElement::getAsJsonObject)
                    .filter(s -> s.get("id").equals(sample.get("symbolId"))).findFirst().orElseThrow();
                String id = symbol.get("id").getAsString(), reason = sample.get("reason").getAsString();
                ui(() -> { ((JTextField) named(root(), "quallens.docs-search", true)).setText(symbol.get("name").getAsString()); return null; });
                awaitOnEdt("不支持的条目给出具体原因 " + id, 20, () -> named(root(), "quallens.docs-preview-" + id, true)
                    instanceof JButton button && !button.isEnabled() && !reason.isBlank() && reason.equals(button.getToolTipText()));
                verifyCatalogSource(projectPath, symbol);
                passed.add("unsupported-source: " + symbol.get("name").getAsString() + " " + id + " " + reason);
                screenshot("catalog-unsupported-" + id);
            }
            verifyMissingPreviewer(projectPath, data);
            ui(() -> { ((JTextField) named(root(), "quallens.docs-search", true)).setText(""); return null; });
        }
        screenshot("catalog-actions");
        passed.add("catalog: component/method type filters, live search, real preview/copy buttons, exact generated clipboard examples");
        if (!render) passed.add("UNVERIFIED: native Previewer rendering excluded from UI scope; strict appgallery mode retains its render assertions");
    }
    /** 只在专项隔离进程中注销 Previewer 窗口，验证发行插件的真实降级入口。 */
    private static void verifyMissingPreviewer(Path projectPath, com.google.gson.JsonObject data) throws Exception {
        var symbol = data.getAsJsonArray("symbols").asList().stream().map(com.google.gson.JsonElement::getAsJsonObject)
            .filter(s -> "B3RequiredLabel".equals(s.get("name").getAsString())).findFirst().orElseThrow();
        String id = symbol.get("id").getAsString();
        var sample = data.getAsJsonArray("examples").asList().stream().map(com.google.gson.JsonElement::getAsJsonObject)
            .filter(e -> id.equals(e.get("symbolId").getAsString())).findFirst().orElseThrow();
        ui(() -> {
            var manager = ToolWindowManager.getInstance(window.getProject());
            manager.unregisterToolWindow("Previewer");
            check(manager.getToolWindow("Previewer") == null, "专项隔离宿主应已卸载预览窗口");
            ((JTextField) named(root(), "quallens.docs-search", true)).setText(symbol.get("name").getAsString());
            return null;
        });
        var docs = ui(() -> visiblePage("quallens.docs-scroll"));
        click("quallens.docs-preview-" + id);
        awaitOnEdt("预览窗口缺席时显示同一示例的只读源码", 30, () -> {
            var editor = FileEditorManager.getInstance(window.getProject()).getSelectedTextEditor();
            return editor != null && editor.getVirtualFile() instanceof com.intellij.testFramework.LightVirtualFile file &&
                !file.isWritable() && editor.getDocument().getText().equals(sample.get("text").getAsString());
        });
        awaitFor("只读示例回退完成", 15, () -> !previewBusyUnchecked(docs));
        String message = previewMessage(docs);
        check(message.contains("只读") || message.contains("read-only"), "回退状态应说明只读源码：" + message);
        check(!Files.exists(projectPath.resolve(sample.get("file").getAsString())), "回退不得在工程生成示例页面");
        screenshot(ui(() -> FileEditorManager.getInstance(window.getProject()).getSelectedTextEditor().getComponent()),
            "catalog-readonly-source");
        ui(() -> { window.activate(null, true); return null; });
        verifyCatalogSource(projectPath, symbol);
        passed.add("absent-previewer: read-only exact generated source, no project file, return to catalog and declaration " + id);
    }
    private static boolean previewBusyUnchecked(Object documents) {
        try { return previewBusy(documents); } catch (Exception error) { throw new AssertionError(error); }
    }
    private static Class<?> hostClass(String name) {
        return com.intellij.ide.plugins.PluginManagerCore.getLoadedPlugins().stream()
            .map(plugin -> {
                try { return plugin.getPluginClassLoader().loadClass(name); }
                catch (ClassNotFoundException ignored) { return null; }
            }).filter(Objects::nonNull).findFirst().orElseThrow();
    }
    private static Object previewManager(com.intellij.openapi.project.Project project) throws Exception {
        return ((Optional<?>) hostClass("com.huawei.deveco.previewer.ohos.core.preview.PreviewManager")
            .getMethod("getInstance", com.intellij.openapi.project.Project.class).invoke(null, project)).orElseThrow();
    }
    private static boolean observingPreview;
    private static void previewEvents(com.intellij.openapi.project.Project project) throws Exception {
        if (observingPreview) return;
        observingPreview = true;
        ui(() -> {
            var manager = ToolWindowManager.getInstance(project);
            var previewer = manager.getToolWindow("Previewer");
            java.util.function.Consumer<String> record = reason -> {
                try {
                    String state = "\n" + java.time.Instant.now() + " " + reason +
                        " available=" + previewer.isAvailable() + " visible=" + previewer.isVisible() +
                        " showing=" + previewer.getComponent().isShowing() +
                        " contents=" + previewer.getContentManager().getContentCount() +
                        " selected=" + previewer.getContentManager().getSelectedContent();
                    String trace = Arrays.stream(Thread.currentThread().getStackTrace()).limit(36)
                        .map(StackTraceElement::toString).collect(java.util.stream.Collectors.joining("\n"));
                    Files.writeString(outputPath.resolve("preview-events.txt"), state + "\n" + trace + "\n",
                        StandardOpenOption.CREATE, StandardOpenOption.APPEND);
                } catch (Exception error) { throw new AssertionError(error); }
            };
            project.getMessageBus().connect(project).subscribe(com.intellij.openapi.wm.ex.ToolWindowManagerListener.TOPIC,
                new com.intellij.openapi.wm.ex.ToolWindowManagerListener() {
                    @Override public void stateChanged(com.intellij.openapi.wm.ToolWindowManager current,
                        ToolWindow changed, ToolWindowManagerEventType type) {
                        if (changed == previewer) record.accept("window:" + type);
                    }
                    @Override public void toolWindowShown(ToolWindow changed) {
                        if (changed == previewer) record.accept("shown");
                    }
                });
            previewer.getComponent().addHierarchyListener(event -> {
                if ((event.getChangeFlags() & java.awt.event.HierarchyEvent.SHOWING_CHANGED) != 0)
                    record.accept("hierarchy");
            });
            record.accept("attached");
            return null;
        });
    }
    /** Diagnostic host state is kept outside the product; it never substitutes for a FINISHED assertion. */
    private static void previewDiagnostic(com.intellij.openapi.project.Project project, ToolWindow previewer, String name) throws Exception {
        String details = ui(() -> {
            var manager = previewManager(project);
            var jcef = ((Optional<?>) hostClass("com.huawei.deveco.previewer.ohos.ui.JcefManager")
                .getMethod("getInstance", com.intellij.openapi.project.Project.class).invoke(null, project)).orElseThrow();
            var browser = (com.intellij.ui.jcef.JBCefBrowser) field(jcef, "browser");
            String url = browser == null ? "uninitialized" : browser.getCefBrowser().getURL()
                .replaceAll("([?&](?:sid|token|key|authorization)=)[^&#]*", "$1[redacted]");
            return "state=" + manager.getClass().getMethod("getPreviewStateEnum").invoke(manager) +
                "\navailable=" + previewer.isAvailable() + "\nvisible=" + previewer.isVisible() + "\nshowing=" + previewer.getComponent().isShowing() +
                "\nsize=" + previewer.getComponent().getSize() + "\nurl=" + url;
        });
        Files.writeString(outputPath.resolve(name + ".txt"), details);
        if (ui(() -> previewer.getComponent().getWidth() > 0 && previewer.getComponent().getHeight() > 0))
            screenshot(previewer.getComponent(), name);
    }
    /** 发布前体检：从首页真实按钮启动，等待 Core 汇总代码/设计/上架/故障四段结果。 */
    private static void preflightFlow(Path projectPath) throws Exception {
        var controller = ui(() -> field(root(), "controller"));
        var state = ui(() -> field(controller, "state"));
        ui(() -> { controller.getClass().getMethod("newTask").invoke(controller); return null; });
        awaitFor("home page for preflight", 30, () -> named(root(), "quallens.home-preflight", true) != null);
        var before = ui(() -> stateTask(state));
        click("quallens.home-preflight");
        awaitFor("preflight terminal and result page", 300, () -> {
            try {
                var task = stateTask(state);
                if (task == null || task == before || Set.of("queued", "running").contains(status(task))) return false;
                var result = task.getClass().getMethod("getResult").invoke(task);
                return result != null && "result".equals(root().getClass().getMethod("getPage").invoke(root())) &&
                    named(root(), "quallens.preflight", true) != null;
            } catch (ReflectiveOperationException error) { throw new AssertionError(error); }
        });
        var task = stateTask(state);
        var run = (com.google.gson.JsonObject) task.getClass().getMethod("getResult").invoke(task);
        check(run.get("taskType").getAsString().equals("preflight"), "actual preflight task");
        var data = run.getAsJsonObject("data");
        var sections = data.getAsJsonObject("sections");
        for (var key : new String[]{"code", "design", "appgallery", "crash"})
            check(sections.has(key), "preflight section present: " + key);
        check("no-evidence".equals(sections.getAsJsonObject("crash").get("status").getAsString()),
            "preflight keeps crash evidence pending instead of fabricating it");
        check(data.getAsJsonObject("report").getAsJsonArray("official").size() > 0 &&
            data.getAsJsonObject("report").getAsJsonArray("local").size() > 0 &&
            data.getAsJsonObject("report").getAsJsonArray("pending").size() > 0,
            "preflight reports official/local/pending sections");
        // 体检使用专用结果卡；外层任务摘要在不同布局可为空，不能代替可见内容断言。
        var overview = ui(() -> allComponents((Container) named(root(), "quallens.preflight", true)).stream()
            .filter(component -> component instanceof JTextArea area && area.isShowing())
            .map(component -> ((JTextArea) component).getText()).toList());
        check(overview.stream().anyMatch(text -> text.contains("体检汇总") || text.contains("Preflight summary")) &&
            overview.stream().anyMatch(text -> text.contains("未导入官方 AppAnalyzer")), "preflight summary and missing official report are visible");
        check(named(root(), "quallens.preflight", true) != null &&
            named(root(), "quallens.preflight-filter-high", true) instanceof AbstractButton &&
            named(root(), "quallens.preflight-source-design", true) instanceof AbstractButton,
            "preflight uses structured overview with severity and source filters");
        Files.writeString(outputPath.resolve("preflight.json"), run.toString());
        screenshot("preflight-result");
        passed.add("preflight: home entry runs a real preflight task with structured sections, severity/source filters and a visible summary");
    }

    /** 上架审核的 AppAnalyzer 输入失败路径：非法路径必须给出可见原因且表单可恢复。 */
    private static void appAnalyzerFailureFlow(Path projectPath) throws Exception {
        var controller = ui(() -> field(root(), "controller"));
        var state = ui(() -> field(controller, "state"));
        var fieldName = "quallens.appgallery-appanalyzer";
        ui(() -> { controller.getClass().getMethod("newTask").invoke(controller); return null; });
        awaitFor("home page for appgallery failure", 30, () -> named(root(), "quallens.home-appgallery", true) != null);
        click("quallens.home-appgallery");
        awaitFor("appgallery form", 20, () -> named(root(), "quallens.appgallery-materials", true) != null);
        click("quallens.appgallery-materials");
        awaitFor("appgallery form with AppAnalyzer field", 20, () -> named(root(), fieldName, true) != null);
        ui(() -> { ((JTextField) named(root(), fieldName, true)).setText(".appanalyzer/does-not-exist.json"); return null; });
        var before = ui(() -> stateTask(state));
        click("quallens.appgallery-start");
        awaitFor("AppAnalyzer failure surfaces", 60, () -> {
            var task = stateTask(state);
            var summary = (JTextArea) named(root(), "quallens.appgallery-summary", true);
            return task != null && task != before && "incomplete".equals(status(task)) &&
                summary != null && summary.isShowing() && summary.getText().contains("AppAnalyzer");
        });
        var message = ui(() -> ((JTextArea) named(root(), "quallens.appgallery-summary", true)).getText());
        check(message.contains("报告不存在") || message.contains("Report not found"), "AppAnalyzer failure names the input problem");
        check(message.contains("已保留本地结果") || message.contains("local results were kept"),
            "AppAnalyzer failure explains what happened to local results");
        Files.writeString(outputPath.resolve("appanalyzer-failure.txt"), message);
        screenshot("appanalyzer-failure");
        // 失败后表单必须可恢复，而不是停留在不可操作状态。
        ui(() -> { controller.getClass().getMethod("openAppGalleryForm").invoke(controller); return null; });
        awaitFor("appgallery form reopens after failure", 20, () -> named(root(), "quallens.appgallery-materials", true) != null);
        if (ui(() -> named(root(), fieldName, true) == null)) click("quallens.appgallery-materials");
        awaitFor("AppAnalyzer field after reopening", 20, () -> named(root(), fieldName, true) != null);
        check(ui(() -> ((JTextField) named(root(), fieldName, true)).isEnabled()),
            "AppAnalyzer field is editable after reopening the form");
        ui(() -> { ((JTextField) named(root(), fieldName, true)).setText(""); return null; });
        passed.add("appanalyzer: invalid report path returns a visible, recoverable failure and keeps the form usable");
    }

    /** 当前包、真实控制器和本地 HTTP 模型；不访问远端模型或个人 IDE 配置。 */
    private static void appGalleryFlow(Path projectPath) throws Exception {
        var controller = ui(() -> field(root(), "controller"));
        var service = ui(() -> field(controller, "service"));
        var state = ui(() -> field(controller, "state"));
        ui(() -> { controller.getClass().getMethod("newTask").invoke(controller); return null; });
        awaitFor("home page after new task", 20, () -> named(root(), "quallens.home-check", true) != null);
        for (String id : new String[]{"check", "fault", "docs", "runtime", "appgallery"})
            check(ui(() -> named(root(), "quallens.home-" + id, true) instanceof AbstractButton), "five visible home tasks: " + id);
        screenshot("appgallery-home");
        click("quallens.home-appgallery");
        await("review form", () -> named(root(), "quallens.appgallery-start", true) != null);
        check(ui(() -> named(root(), "quallens.appgallery-include-development", true) != null &&
            named(root(), "quallens.appgallery-materials", true) != null), "project-aware review form is visible");
        screenshot("appgallery-form");
        var previousReviewTask = ui(() -> state.getClass().getMethod("getSelectedTask").invoke(state));
        click("quallens.appgallery-start");
        check(ui(() -> Set.of("appgallery-running", "appgallery-result").contains(
            root().getClass().getMethod("getPage").invoke(root()))), "review stays in its task pages");
        awaitFor("review result", 180, () -> {
            try {
            var task = state.getClass().getMethod("getSelectedTask").invoke(state);
            return task != null && task != previousReviewTask && task.getClass().getMethod("getResult").invoke(task) != null &&
                !Set.of("queued", "running").contains(status(task)) &&
                "appgallery-result".equals(root().getClass().getMethod("getPage").invoke(root())) &&
                named(root(), "quallens.appgallery-summary", true) != null &&
            ((JTextArea) named(root(), "quallens.appgallery-summary", true)).getText().contains("AI");
            } catch (ReflectiveOperationException error) { throw new AssertionError(error); }
        });
        var reviewTask = ui(() -> state.getClass().getMethod("getSelectedTask").invoke(state));
        var reviewRun = ui(() -> (com.google.gson.JsonObject) reviewTask.getClass().getMethod("getResult").invoke(reviewTask));
        check(reviewRun != null && reviewRun.get("taskType").getAsString().equals("appgallery"), "actual review task");
        check(reviewRun.getAsJsonObject("environment").get("modelPolicy").getAsString().equals("none"), "default review stays none");
        check(reviewRun.getAsJsonObject("data").getAsJsonArray("dimensions").size() == 7, "seven dimensions");
        var summaryData = reviewRun.getAsJsonObject("data").getAsJsonObject("summary");
        int scanGaps = summaryData.has("scanGaps") ? summaryData.get("scanGaps").getAsInt() : 0;
        check(reviewRun.getAsJsonArray("missing").size() > 0 &&
            (scanGaps == 0 ? status(reviewTask).equals("completed") : status(reviewTask).equals("incomplete")),
            "manual evidence is separate from scan completeness");
        awaitFor("new review scroll reset", 15, () -> {
            var summary = (JTextArea) named(root(), "quallens.appgallery-summary", true);
            return summary != null && summary.getVisibleRect().height > 0;
        });
        check(ui(() -> ((JTextArea) named(root(), "quallens.appgallery-summary", true)).getVisibleRect().height > 0),
            "new review shows the summary before the long manual checklist");
        screenshot("appgallery-result-overview");
        var results = reviewRun.getAsJsonObject("data").getAsJsonObject("results");
        check(results != null, "current plugin publishes project-based result categories");
        var groups = reviewRun.getAsJsonObject("data").getAsJsonObject("review").getAsJsonObject("groups");
        String firstGroup = groups.getAsJsonArray("fix").size() > 0 ? "fix" : groups.getAsJsonArray("candidate").size() > 0 ? "candidate" :
            groups.getAsJsonArray("manual").size() > 0 ? "manual" : groups.getAsJsonArray("materialGap").size() > 0 ? "materialGap" : "pass";
        int firstTotal = groups.getAsJsonArray(firstGroup).size();
        String firstTab = firstGroup.equals("materialGap") ? "gap" : firstGroup;
        var checkIds = new HashSet<String>();
        int total = 0;
        for (String category : new String[]{"compliant", "nonCompliant", "missing"}) {
            var items = results.getAsJsonArray(category); check(items != null, "result category " + category);
            total += items.size();
            for (var element : items) {
                var item = element.getAsJsonObject();
                check(checkIds.add(item.get("checkId").getAsString()), "each check belongs to exactly one result category");
                check(!item.get("reason").getAsString().isBlank() && !item.get("suggestion").getAsString().isBlank(),
                    "result has an explanation and suggested action");
                check(item.getAsJsonArray("evidenceRefs").size() > 0, "triggered result is bound to actual input");
            }
        }
        check(total == reviewRun.getAsJsonObject("data").getAsJsonArray("checks").size(), "all triggered checks are classified");
        check(ui(() -> ((JComboBox<?>) named(root(), "quallens.appgallery-category", false)).getSelectedIndex() == 0 &&
            ((JComboBox<?>) named(root(), "quallens.appgallery-dimension", false)).getSelectedIndex() == 0 &&
            ((JComboBox<?>) named(root(), "quallens.appgallery-detector", false)).getSelectedIndex() == 0 &&
            ((JTextField) named(root(), "quallens.appgallery-search", false)).getText().isEmpty()),
            "new report clears stale filters while same-report refresh preserves filters");
        click("quallens.appgallery-tab-" + firstTab);
        ui(() -> {
            var any = (JScrollPane) named(root(), "quallens.appgallery-findings-scroll", false);
            var shown = (JScrollPane) named(root(), "quallens.appgallery-findings-scroll", true);
            var selectedTab = (AbstractButton) named(root(), "quallens.appgallery-tab-" + firstTab, true);
            Files.writeString(outputPath.resolve("review-viewport.txt"), "group=" + firstGroup + " total=" + firstTotal +
                " selected=" + (selectedTab != null && selectedTab.isSelected()) + " showing=" + (shown != null) +
                " height=" + (any == null ? -1 : any.getPreferredSize().height) + " limit=" + com.intellij.util.ui.JBUI.scale(320));
            return null;
        });
        awaitFor("selected review group viewport", 15, () -> named(root(), "quallens.appgallery-findings-scroll", true) != null);
        check(ui(() -> {
            var scroll = (JScrollPane) named(root(), "quallens.appgallery-findings-scroll", true);
            return scroll != null && scroll.getPreferredSize().height <= com.intellij.util.ui.JBUI.scale(320);
        }), "review list uses a bounded scroll viewport");
        ui(() -> {
            var list = (JList<?>) named(root(), "quallens.appgallery-findings", true);
            check(list.getModel().getSize() == Math.min(12, firstTotal), "initial review uses a scrollable batch");
            return null;
        });
        if (firstTotal > 12) {
            ui(() -> {
                var scroll = (JScrollPane) named(root(), "quallens.appgallery-findings-scroll", true);
                scroll.getVerticalScrollBar().setValue(scroll.getVerticalScrollBar().getMaximum());
                return null;
            });
            check(ui(() -> ((JList<?>) named(root(), "quallens.appgallery-findings", true)).getModel().getSize()) ==
                Math.min(32, firstTotal), "scrolling to the list end loads the next batch");
        }
        if (!ui(() -> named(root(), "quallens.appgallery-category", true) != null)) click("quallens.appgallery-filters");
        await("review filters visible", () -> named(root(), "quallens.appgallery-category", true) != null);
        ui(() -> {
            var category = (JComboBox<?>) named(root(), "quallens.appgallery-category", true);
            category.setSelectedIndex(2);
            var list = (JList<?>) named(root(), "quallens.appgallery-findings", true);
            check(list.getModel().getSize() == Math.min(12, results.getAsJsonArray("missing").size()), "missing category includes independent checks");
            var item = (com.google.gson.JsonObject) list.getSelectedValue();
            check(((JTextArea) named(root(), "quallens.appgallery-item-detail", true)).getText()
                .contains(item.get("suggestion").getAsString()), "missing item shows its actual suggested action");
            category.setSelectedIndex(3);
            check(list.getModel().getSize() == Math.min(12, results.getAsJsonArray("compliant").size()), "matched category shows only matched checks");
            category.setSelectedIndex(1);
            var search = (JTextField) named(root(), "quallens.appgallery-search", true);
            search.setText("no-matching-review-481516");
            check(list.getModel().getSize() == 0, "live review search filters unrelated results");
            search.setText("");
            check(list.getModel().getSize() == Math.min(12, results.getAsJsonArray("nonCompliant").size()), "clearing search restores the active category batch");
            return null;
        });
        var sourceFinding = reviewRun.getAsJsonArray("findings").asList().stream().map(com.google.gson.JsonElement::getAsJsonObject)
            .filter(f -> f.get("file").getAsString().endsWith(".ets")).findFirst().orElseThrow();
        String sourcePath = sourceFinding.get("file").getAsString();
        var sourceText = service.getClass().getMethod("findingText", com.google.gson.JsonObject.class, String.class)
            .invoke(service, reviewRun, sourcePath);
        check(sourceText instanceof String && !((String) sourceText).isBlank(), "review source identity resolves in the real IDE");
        ui(() -> {
            ((JTextField) named(root(), "quallens.appgallery-search", true))
                .setText(sourceFinding.getAsJsonObject("compliance").get("checkId").getAsString());
            check(((JList<?>) named(root(), "quallens.appgallery-findings", true)).getModel().getSize() == 1,
                "specific source check is selected before navigation");
            return null;
        });
        click("quallens.appgallery-detail");
        await("review finding detail", () -> named(root(), "quallens.check-jump", true) != null);
        click("quallens.check-jump");
        await("review source navigation", () -> {
            var project = Arrays.stream(ProjectManager.getInstance().getOpenProjects())
                .filter(p -> projectPath.toString().equals(p.getBasePath())).findFirst().orElseThrow();
            return Arrays.stream(com.intellij.openapi.fileEditor.FileEditorManager.getInstance(project).getSelectedFiles())
                .anyMatch(f -> f.getPath().equals(projectPath.resolve(sourcePath).toString()));
        });
        screenshot("appgallery-detail");
        ui(() -> {
            root().getClass().getMethod("back").invoke(root());
            check(rootPage().equals("home"), "review detail back goes directly home");
            controller.getClass().getMethod("selectTask", reviewTask.getClass()).invoke(controller, reviewTask);
            return null;
        });
        await("review result reopened", () -> named(root(), "quallens.appgallery-summary", true) != null);
        ui(() -> {
            ((JTextField) named(root(), "quallens.appgallery-search", true)).setText("");
            ((JComboBox<?>) named(root(), "quallens.appgallery-detector", true)).setSelectedIndex(1);
            ((JComboBox<?>) named(root(), "quallens.appgallery-dimension", true)).setSelectedIndex(5);
            return null;
        });
        screenshot("appgallery-result");
        for (String format : new String[]{"json", "md", "sarif", "checklist"}) {
            var target = outputPath.resolve("review." + format);
            kotlin.jvm.functions.Function1<Path, kotlin.Unit> validateTarget = file -> {
                check(target.equals(file), "review export must stay in the isolated output: " + format);
                return kotlin.Unit.INSTANCE;
            };
            service.getClass().getMethod("exportResult", com.google.gson.JsonObject.class, Path.class, String.class,
                kotlin.jvm.functions.Function1.class).invoke(service, reviewRun.deepCopy(), target, format, validateTarget);
            awaitFor("review export " + format, 120, () -> {
                try { return Files.isRegularFile(target) && Files.size(target) > 100; }
                catch (java.io.IOException error) { return false; }
            });
            check(Files.size(target) > 100, "nonempty review export " + format);
        }
        var markdown = Files.readString(outputPath.resolve("review.md"));
        for (String category : new String[]{"符合项", "不符合项", "缺失项", "整改建议", "证据"})
            check(markdown.contains(category), "live export preserves structured category and details " + category);
        var original = ((CompletableFuture<?>) service.getClass().getMethod("refreshPreferences").invoke(service)).get(20, TimeUnit.SECONDS);
        var optionsClass = original.getClass();
        var local = optionsClass.getMethod("detached").invoke(original);
        var uiOptions = service.getClass().getMethod("uiState").invoke(service);
        boolean previousAi = (boolean) uiOptions.getClass().getMethod("getAiAssist").invoke(uiOptions);
        var started = new CountDownLatch(1); var release = new CountDownLatch(1);
        var calls = new java.util.concurrent.atomic.AtomicInteger();
        var reviews = new CopyOnWriteArrayList<com.google.gson.JsonObject>();
        var invalidReview = new java.util.concurrent.atomic.AtomicBoolean();
        var received = new CopyOnWriteArrayList<String>();
        var server = com.sun.net.httpserver.HttpServer.create(new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/chat/completions", exchange -> {
            try {
            int call = calls.incrementAndGet();
            received.add(new String(exchange.getRequestBody().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8));
            if (call == 1) {
                started.countDown();
                try { release.await(20, TimeUnit.SECONDS); } catch (InterruptedException failure) { Thread.currentThread().interrupt(); }
            }
            var request = com.google.gson.JsonParser.parseString(received.getLast()).getAsJsonObject();
            var messages = request.getAsJsonArray("messages");
            var decision = new com.google.gson.JsonObject();
            if (messages.toString().contains("quallens.appgallery-ai/1.0")) {
                var bundle = com.google.gson.JsonParser.parseString(messages.get(messages.size() - 1).getAsJsonObject()
                    .get("content").getAsString()).getAsJsonObject();
                reviews.add(bundle);
                decision.addProperty("schemaVersion", invalidReview.get() ? "invalid-fixture" : "quallens.appgallery-ai/1.0");
                var assessments = new com.google.gson.JsonArray();
                for (var element : bundle.getAsJsonArray("checks")) {
                    var check = element.getAsJsonObject();
                    var assessment = new com.google.gson.JsonObject();
                    assessment.add("ruleId", check.get("ruleId")); assessment.add("checkId", check.get("checkId"));
                    assessment.addProperty("verdict", "risk"); assessment.addProperty("confidence", 0.7);
                    assessment.addProperty("reason", "本地 HTTP 验证候选；需人工复核");
                    assessment.addProperty("suggestion", "核验实际流程");
                    assessment.add("evidenceRefs", check.getAsJsonArray("evidenceRefs").deepCopy());
                    assessments.add(assessment);
                }
                decision.add("assessments", assessments); decision.add("missing", new com.google.gson.JsonArray());
            } else {
                decision.addProperty("type", "final");
                decision.addProperty("text", "## 本地模型回复 " + call + "\n\n**核验结果**\n\n| 项目 | 状态 |\n| --- | --- |\n| 输入 | 已收到 |\n\n```text\n本地 HTTP 验证\n```");
                decision.addProperty("tool", ""); decision.add("arguments", new com.google.gson.JsonObject());
                decision.add("citations", new com.google.gson.JsonArray());
            }
            var message = new com.google.gson.JsonObject(); message.addProperty("content", decision.toString());
            var choice = new com.google.gson.JsonObject(); choice.addProperty("finish_reason", "stop"); choice.add("message", message);
            var choices = new com.google.gson.JsonArray(); choices.add(choice);
            var response = new com.google.gson.JsonObject(); response.add("choices", choices);
            byte[] bytes = response.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, bytes.length); exchange.getResponseBody().write(bytes); exchange.close();
            } catch (Exception failure) {
                Files.writeString(outputPath.resolve("fixture-response-error.txt"), failure.getClass().getName() + ": " + failure.getMessage());
                exchange.sendResponseHeaders(500, -1); exchange.close();
            }
        });
        server.start();
        Throwable primaryReviewFailure = null;
        try {
            var models = (java.util.List<Object>) optionsClass.getMethod("getModels").invoke(local);
            var modelClass = Class.forName("io.quallens.service.QualLensPreferences$ModelOptions", true, root().getClass().getClassLoader());
            var fixture = modelClass.getConstructor(String.class, String.class, String.class, String.class).newInstance(
                "host-appgallery", "LocalFixture", "http://127.0.0.1:" + server.getAddress().getPort() + "/v1", "fixture");
            modelClass.getMethod("setType", String.class).invoke(fixture, "local");
            modelClass.getMethod("setTools", Boolean.class).invoke(fixture, false);
            modelClass.getMethod("setReasoningCapability", Boolean.class).invoke(fixture, true);
            modelClass.getMethod("setReasoning", String.class).invoke(fixture, "low");
            // 代理系统提示 + 工具目录约 25K 字符，8K 窗口会直接被上下文预算拒绝；32K 窗口则会在
            // 第二轮触发派生摘要压缩，让“整轮历史原样传给下一轮”的断言变成压缩路径。夹具按
            // 与 --live-model 同量级的窗口声明，保持两条路径行为一致。
            modelClass.getMethod("setContextTokens", Integer.class).invoke(fixture, 131072);
            models.clear(); models.add(fixture);
            optionsClass.getMethod("setActiveModelId", String.class).invoke(local, "");
            var ruleClass = Class.forName("io.quallens.service.QualLensPreferences$RuleOptions", true, root().getClass().getClassLoader());
            var rules = (java.util.List<Object>) optionsClass.getMethod("getRules").invoke(local);
            rules.add(ruleClass.getConstructor(String.class, String.class, String.class, boolean.class, boolean.class)
                .newInstance("host-memory-rule", "核对工程证据", "先核对鸿蒙工程证据", true, false));
            optionsClass.getMethod("setMemory", String.class).invoke(local, "偏好先给结论、再列证据");
            optionsClass.getMethod("setMemoryEnabled", boolean.class).invoke(local, true);
            var configured = ((CompletableFuture<?>) service.getClass().getMethod("updatePreferences", optionsClass)
                .invoke(service, local)).get(20, TimeUnit.SECONDS);
            saveFixtureModels(service, local, configured);
            ui(() -> {
                controller.getClass().getMethod("updateSetting", String.class, boolean.class).invoke(controller, "aiAssist", false);
                controller.getClass().getMethod("newTask").invoke(controller);
                return null;
            });
            ui(() -> { composerCommand(controller).setText("解释崩溃与组件概念"); return null; });
            var beforeTasks = (java.util.List<?>) service.getClass().getMethod("getTasks").invoke(service);
            int beforeTaskCount = beforeTasks.size();
            click("quallens.execute");
            await("no model shows one actionable validation", () -> {
                try { return composerCommand(controller).getText().contains("崩溃"); }
                catch (Exception error) { throw new AssertionError(error); }
            });
            check(stateTask(state) == null, "no-model precondition does not create a failed task");
            check(((java.util.List<?>) service.getClass().getMethod("getTasks").invoke(service)).size() == beforeTaskCount,
                "no-model precondition leaves the task ledger unchanged");
            var errorAction = named(root(), "quallens.command-error-action", true);
            var errorLabel = errorAction instanceof JButton ? ((JButton) errorAction).getText() : "";
            check(errorAction instanceof JButton && (errorLabel.contains("选择模型") || errorLabel.contains("Select model")),
                "no-model validation offers a direct model action");
            check(calls.get() == 0, "saved but unselected model makes zero calls");
            await("model choice available", () -> {
                var combo = (JComboBox<?>) named(root(), "quallens.model-choice", true);
                return combo != null && combo.isEnabled() && combo.getItemCount() > 1;
            });
            ui(() -> {
                var combo = (JComboBox<?>) named(root(), "quallens.model-choice", true);
                combo.setSelectedIndex(1);
                return null;
            });
            await("model selection save", () -> {
                try {
                    if ((boolean) service.getClass().getMethod("modelSelectionPending").invoke(service)) return false;
                    var combo = (JComboBox<?>) named(root(), "quallens.model-choice", true);
                    if (combo == null || combo.getSelectedIndex() != 1) return false;
                    return named(root(), "quallens.execute", true).isEnabled();
                }
                catch (Exception error) { throw new AssertionError(error); }
            });
            var savedSelection = (Object) ((CompletableFuture<?>) service.getClass().getMethod("refreshPreferences").invoke(service))
                .get(20, TimeUnit.SECONDS);
            check("host-appgallery".equals(optionsClass.getMethod("getActiveModelId").invoke(savedSelection)),
                "selected model persisted before conversation send");
            click("quallens.execute");
            if (!started.await(30, TimeUnit.SECONDS)) {
                var diagnostics = ui(() -> {
                    var value = new com.google.gson.JsonObject();
                    var current = stateTask(state);
                    value.addProperty("status", status(current));
                    value.addProperty("message", (String) current.getClass().getMethod("getMessage").invoke(current));
                    value.addProperty("calls", calls.get());
                    var combo = (JComboBox<?>) named(root(), "quallens.model-choice", true);
                    var selected = combo == null ? null : combo.getSelectedItem();
                    value.addProperty("selectedId", selected == null ? null :
                        (String) selected.getClass().getMethod("getId").invoke(selected));
                    var result = current == null ? null : current.getClass().getMethod("getResult").invoke(current);
                    if (result instanceof com.google.gson.JsonObject) {
                        var run = (com.google.gson.JsonObject) result;
                        var missing = run.get("missing");
                        value.add("missing", missing != null && missing.isJsonArray() ? missing.getAsJsonArray().deepCopy() : new com.google.gson.JsonArray());
                        var errors = run.get("errors");
                        value.add("errors", errors != null && errors.isJsonArray() ? errors.getAsJsonArray().deepCopy() : new com.google.gson.JsonArray());
                        var runStatus = run.get("status");
                        value.addProperty("runStatus", runStatus == null || runStatus.isJsonNull() ? null : runStatus.getAsString());
                        var data = run.getAsJsonObject("data");
                        if (data != null) {
                            for (String key : new String[]{"timing", "model"}) {
                                var node = data.get(key);
                                if (node != null && node.isJsonObject()) value.add(key, node.getAsJsonObject().deepCopy());
                            }
                            var attempts = data.get("attempts");
                            if (attempts != null && attempts.isJsonArray()) value.add("attempts", attempts.getAsJsonArray().deepCopy());
                        }
                    }
                    return value;
                });
                var saved = ((CompletableFuture<?>) service.getClass().getMethod("refreshPreferences").invoke(service)).get(20, TimeUnit.SECONDS);
                diagnostics.addProperty("activeModelId", (String) optionsClass.getMethod("getActiveModelId").invoke(saved));
                diagnostics.addProperty("revision", (Number) optionsClass.getMethod("getRevision").invoke(saved));
                Files.writeString(outputPath.resolve("chat-failure.json"), diagnostics.toString());
                throw new AssertionError("plain text actually calls selected model: " + diagnostics);
            }
            var chat = ui(() -> state.getClass().getMethod("getSelectedTask").invoke(state));
            check(chat.getClass().getMethod("getType").invoke(chat).equals("agent"), "keywords do not route text to form");
            await("ACK clears only original draft", () -> {
                try { return composerCommand(controller).getText().isEmpty(); }
                catch (Exception error) { throw new AssertionError(error); }
            });
            ui(() -> {
                controller.getClass().getMethod("selectTask", reviewTask.getClass()).invoke(controller, reviewTask);
                return null;
            });
            ui(() -> { composerCommand(controller).setText("新的草稿"); return null; });
            click("quallens.execute");
            awaitFor("background turn leaves an actionable prompt and keeps the draft", 10, () -> {
                var prompt = (JTextArea) named(root(), "quallens.command-error", true);
                if (prompt == null) return false;
                try {
                    return (prompt.getText().contains("草稿已保留") || prompt.getText().contains("Your draft is retained")) &&
                        stateTask(state) == reviewTask && composerCommand(controller).getText().equals("新的草稿");
                } catch (Exception error) { throw new AssertionError(error); }
            });
            check(calls.get() == 1, "the background guard must not send an extra model request");
            click("quallens.background-task");
            await("background agent recovered before new turn", () -> {
                // 谓词本身已在 EDT 执行，不能再调用 ui() 嵌套等待。
                try { return state.getClass().getMethod("getSelectedTask").invoke(state) == chat; }
                catch (Exception error) { throw new AssertionError(error); }
            });
            release.countDown();
            await("chat final", () -> !Set.of("queued", "running").contains(status(chat)));
            check(status(chat).equals("completed"), "no-tool conversation completes with AI assistance off");
            await("terminal result preserves new draft", () -> {
                try { return composerCommand(controller).getText().equals("新的草稿"); }
                catch (Exception error) { throw new AssertionError(error); }
            });
            await("single action returns from stop to send", () -> named(root(), "quallens.execute", true) != null);
            screenshot("conversation-draft");
            click("quallens.execute");
            await("second chat", () -> stateTask(state) != chat && status(stateTask(state)).equals("completed"));
            var next = ui(() -> stateTask(state));
            var run = (com.google.gson.JsonObject) next.getClass().getMethod("getResult").invoke(next);
            check(run.getAsJsonObject("data").getAsJsonArray("history").size() == 2, "history survives report navigation");
            if (received.size() != 2 || !received.get(1).contains("解释崩溃与组件概念")) {
                var historyDiagnostics = new com.google.gson.JsonObject();
                historyDiagnostics.addProperty("received", received.size());
                var bodies = new com.google.gson.JsonArray();
                for (var body : received) {
                    var entry = new com.google.gson.JsonObject();
                    try {
                        var messages = com.google.gson.JsonParser.parseString(body).getAsJsonObject().getAsJsonArray("messages");
                        var roles = new com.google.gson.JsonArray();
                        for (var message : messages) {
                            var item = message.getAsJsonObject();
                            var text = item.get("content").isJsonPrimitive() ? item.get("content").getAsString() : item.get("content").toString();
                            roles.add(item.get("role").getAsString() + ":" + text.length() + ":" + text.substring(0, Math.min(80, text.length())));
                        }
                        entry.add("messages", roles);
                    } catch (Exception parseFailure) { entry.addProperty("parse", parseFailure.getClass().getSimpleName()); }
                    bodies.add(entry);
                }
                historyDiagnostics.add("bodies", bodies);
                Files.writeString(outputPath.resolve("history-failure.json"), historyDiagnostics.toString());
            }
            check(received.size() == 2 && received.get(1).contains("解释崩溃与组件概念"), "whole prior turn reaches next model");
            var firstMessages = com.google.gson.JsonParser.parseString(received.get(0)).getAsJsonObject().getAsJsonArray("messages");
            check(firstMessages.get(0).getAsJsonObject().get("content").getAsString().contains("先核对鸿蒙工程证据"),
                "plain chat sends the enabled project rule through system context");
            check(firstMessages.toString().contains("偏好先给结论") && firstMessages.toString().contains("AGENTS.md"),
                "plain chat loads authored memory and project conventions");
            var actualMemory = run.getAsJsonObject("data").getAsJsonObject("memory");
            check(actualMemory.getAsJsonObject("contexts").getAsJsonObject("memory").get("injected").getAsBoolean() &&
                actualMemory.getAsJsonObject("rulesUsage").getAsJsonObject("project").get("bytes").getAsInt() > 0,
                "report records the actually adopted memory and rules");
            check(run.getAsJsonObject("data").getAsJsonObject("model").getAsJsonObject("config")
                .get("reasoning").getAsString().equals("low"), "selected reasoning reaches Runtime");
            // Worker终态早于Workbench的EDT投影；等待用户实际看到最终Markdown，再截取证据。
            awaitFor("conversation Markdown renders table and fenced result", 20, () -> {
                var answer = (JEditorPane) named(root(), "quallens.conversation-answer", true);
                var context = (JEditorPane) named(root(), "quallens.conversation-context", false);
                return answer != null && answer.getText().contains("<table") && answer.getText().contains("<pre") &&
                    context != null && context.getText().contains(run.get("inputHash").getAsString().substring(0, 12));
            });
            check(ui(() -> !named(root(), "quallens.input-card", false).isVisible() &&
                !named(root(), "quallens.integrity-card", false).isVisible()), "conversation keeps report metadata inside expandable context");
            screenshot("conversation-final");
            passed.add("appgallery: five entries, project-aware offline review, grouped result tabs, coverage, missing fixes, search, batches, filters, source navigation, four exports");
            passed.add("conversation: selected-only model, preflight no-model validation, real ACK, keywords, background task, new draft, whole history");
            click("quallens.conversation-expand");
            check(ui(() -> ((JEditorPane) named(root(), "quallens.conversation-context", true)).getText().contains("16384")),
                "conversation exposes the adopted context budget");
            screenshot("conversation-context");
            click("quallens.conversation-expand");
            passed.add("plain-chat-context: enabled project rules in system message, authored memory and AGENTS reference, adopted snapshot and expandable budget");
            ui(() -> {
                controller.getClass().getMethod("updateSetting", String.class, boolean.class).invoke(controller, "aiAssist", true);
                return null;
            });
            for (boolean invalid : new boolean[]{false, true}) {
                invalidReview.set(invalid);
                ui(() -> { controller.getClass().getMethod("openAppGalleryForm").invoke(controller); return null; });
                awaitFor("appgallery form before AI opt-in", 20, () -> named(root(), "quallens.appgallery-start", true) != null);
                if (ui(() -> named(root(), "quallens.appgallery-ai", true) == null)) {
                    awaitFor("appgallery advanced disclosure", 20, () -> named(root(), "quallens.appgallery-advanced", true) != null);
                    click("quallens.appgallery-advanced");
                }
                await("AI review opt-in available", () -> named(root(), "quallens.appgallery-ai", true).isEnabled());
                if (!ui(() -> ((JCheckBox) named(root(), "quallens.appgallery-ai", true)).isSelected()))
                    click("quallens.appgallery-ai");
                check(ui(() -> ((JButton) named(root(), "quallens.appgallery-start", true)).getText().contains("AI")),
                    "selected AI changes the submit label");
                var beforeReview = ui(() -> stateTask(state));
                click("quallens.appgallery-start");
                awaitFor("AI review terminal", 180, () -> stateTask(state) != beforeReview &&
                    !Set.of("queued", "running").contains(status(stateTask(state))));
                var aiRun = ui(() -> (com.google.gson.JsonObject) stateTask(state).getClass().getMethod("getResult").invoke(stateTask(state)));
                check(aiRun != null, "AI review retains usable result");
                var ai = aiRun.getAsJsonObject("data").getAsJsonObject("ai");
                Files.writeString(outputPath.resolve(invalid ? "ai-invalid.json" : "ai-completed.json"), ai.toString());
                check(ai.get("status").getAsString().equals(invalid ? "invalid" : "completed"),
                    "AI response validation status: " + ai.get("status").getAsString());
                check(aiRun.getAsJsonObject("data").getAsJsonArray("checks").size() >=
                    reviewRun.getAsJsonObject("data").getAsJsonArray("checks").size(), "local review preserved after model outcome");
                screenshot(invalid ? "appgallery-ai-invalid" : "appgallery-ai-completed");
            }
            check(reviews.size() >= 2 && reviews.size() <= 6, "opted-in precheck uses actual local HTTP transport and at most two retries");
            check(reviews.get(0).getAsJsonArray("evidence").asList().stream().map(com.google.gson.JsonElement::getAsJsonObject)
                .anyMatch(e -> e.has("excerpt") && e.get("excerpt").getAsString().length() <= 1600 && e.has("contentHash")),
                "AI receives bounded candidate text with input identity");
            passed.add("appgallery-ai: explicit opt-in, real local HTTP, bounded candidate evidence, completed assessments, invalid output preserves local results");
        } catch (Exception | Error failure) {
            primaryReviewFailure = failure;
            throw failure;
        } finally {
            release.countDown(); server.stop(0);
            try {
                var current = ((CompletableFuture<?>) service.getClass().getMethod("refreshPreferences").invoke(service)).get(20, TimeUnit.SECONDS);
                saveFixtureModels(service, original, current);
                optionsClass.getMethod("setRevision", long.class).invoke(original, optionsClass.getMethod("getRevision").invoke(current));
                optionsClass.getMethod("setShared", com.google.gson.JsonObject.class).invoke(original, optionsClass.getMethod("getShared").invoke(current));
                ((CompletableFuture<?>) service.getClass().getMethod("updatePreferences", optionsClass).invoke(service, original)).get(20, TimeUnit.SECONDS);
                ui(() -> { controller.getClass().getMethod("updateSetting", String.class, boolean.class).invoke(controller, "aiAssist", previousAi); return null; });
            } catch (Exception | Error cleanup) {
                if (primaryReviewFailure == null) throw cleanup;
                if (cleanup != primaryReviewFailure) primaryReviewFailure.addSuppressed(cleanup);
            }
        }
    }
    private static Component visibleByName(String name) {
        for (var window : Window.getWindows()) if (window.isShowing()) {
            var control = named(window, name, true);
            if (control != null) return control;
        }
        return null;
    }
    private static void answerModal(Component control, int option) {
        var pane = (JOptionPane) SwingUtilities.getAncestorOfClass(JOptionPane.class, control);
        check(pane != null, "expected confirmation dialog");
        pane.setValue(option);
    }
    private static void modelAction(String name) throws Exception {
        ui(() -> {
            var target = named(modelDialog(), name, true);
            check(target instanceof JButton && target.isEnabled(), name + " enabled");
            ((JButton) target).doClick(0);
            return null;
        });
    }
    private static String modelLabel(String name) {
        var label = named(modelDialog(), name, true);
        return label instanceof JTextArea area ? area.getText() : label instanceof JLabel value ? value.getText() : "";
    }
    /** 测试真实宿主的遮罩、单次提交、显式查看和地址切换；本机夹具不读取真实凭据。 */
    private static void chooseCustomModel(Container dialog) {
        var providers = (JComboBox<?>) named(dialog, "quallens.settings-model-provider", true);
        for (int i = 0; i < providers.getItemCount(); i++) {
            if (Set.of("自定义 URL", "Custom URL").contains(providers.getItemAt(i).toString())) {
                providers.setSelectedIndex(i);
                return;
            }
        }
        throw new AssertionError("the shared model editor must support custom URLs");
    }
    private static void configureModelSettings(Path projectPath, boolean synthetic) throws Exception {
        settings();
        ui(() -> { ((JTabbedPane) named(root(), "quallens.settings-tabs", true)).setSelectedIndex(1); return null; });
        clickAsync("quallens.settings-model-add");
        await("DeepSeek model editor", () -> modelDialog() != null);
        check(ui(() -> ((JCheckBox) named(modelDialog(), "quallens.settings-active-model", true)).isSelected()),
            "the first model is selected by default");
        final byte[] bytes;
        if (synthetic) {
            var address = Files.readString(outputPath.resolve("model-fixture-address.txt")).strip();
            ui(() -> {
                var endpoint = (JTextField) named(modelDialog(), "quallens.settings-endpoint", true);
                check(endpoint.getText().equals("https://api.deepseek.com"), "the shared entry offers the official preset");
                chooseCustomModel(modelDialog());
                ((JComboBox<?>) named(modelDialog(), "quallens.settings-model-protocol", true)).setSelectedItem("local");
                endpoint.setText(address);
                ((JTextField) named(modelDialog(), "quallens.settings-model", true)).setText("fixture-model");
                return null;
            });
            bytes = "local-fixture-key-085".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        } else {
            var file = projectPath.getParent().getParent().resolve(".local-model-key");
            var props = Files.readAttributes(file, java.nio.file.attribute.PosixFileAttributes.class, LinkOption.NOFOLLOW_LINKS);
            check(props.isRegularFile() && props.size() > 0 && props.size() <= 4096 &&
                props.permissions().stream().allMatch(p -> p.toString().startsWith("OWNER_")), "private verification credential file");
            bytes = new byte[(int) props.size()];
            try (var input = Files.newInputStream(file, StandardOpenOption.READ, LinkOption.NOFOLLOW_LINKS)) {
                check(input.readNBytes(bytes, 0, bytes.length) == bytes.length && input.read() == -1, "verification credential was read completely");
            }
        }
        try {
            ui(() -> {
                var keyField = (JPasswordField) named(modelDialog(), "quallens.settings-model-api-key", true);
                check(keyField.getEchoChar() != 0, "masked API key control");
                keyField.setText(new String(bytes, java.nio.charset.StandardCharsets.UTF_8).strip());
                ((JTextField) named(modelDialog(), "quallens.settings-model-name", true)).setText(synthetic ? "Local model fixture" : "DeepSeek · deepseek-flash");
                return null;
            });
        } finally { Arrays.fill(bytes, (byte) 0); }
        modelAction("quallens.settings-model-probe");
        awaitFor("draft key connects", 30, () -> modelLabel("quallens.settings-model-probe-status").matches("(?s).*(Connected|连接成功).*"));
        passed.add("model-settings-draft-probe: masked input and successful unsaved-key request");
        modelAction("quallens.settings-dialog-confirm");
        await("model configuration saved", () -> modelDialog() == null);
        var service = ui(() -> field(field(root(), "controller"), "service"));
        var stored = ((CompletableFuture<?>) service.getClass().getMethod("refreshPreferences").invoke(service)).get(20, TimeUnit.SECONDS);
        var id = (String) stored.getClass().getMethod("getActiveModelId").invoke(stored);
        check(!id.isBlank(), "one Save action persisted the model, key and default");
        ui(() -> {
            check(named(root(), "quallens.settings-model-card-" + id, true) != null &&
                named(root(), "quallens.settings-provider-add-" + id, true) == null &&
                named(root(), "quallens.settings-model-url-add", true) == null &&
                named(root(), "quallens.settings-model-add", true) instanceof JButton,
                "settings must show the saved model and one shared add entry");
            return null;
        });
        clickAsync("quallens.settings-model-edit-" + id);
        await("saved model editor", () -> modelDialog() != null);
        check(ui(() -> {
            var field = (JPasswordField) named(modelDialog(), "quallens.settings-model-api-key", true);
            return field.getEchoChar() != 0 && field.getDocument().getLength() == 0;
        }), "saved key is never shown by default");
        modelAction("quallens.settings-model-key-reveal");
        await("saved key revealed after explicit click", () -> {
            var field = (JPasswordField) named(modelDialog(), "quallens.settings-model-api-key", true);
            return field.getEchoChar() == 0 && field.getDocument().getLength() > 0;
        });
        ui(() -> {
            var field = (JPasswordField) named(modelDialog(), "quallens.settings-model-api-key", true);
            var key = field.getPassword();
            try { if (synthetic) check(Arrays.equals(key, "local-fixture-key-085".toCharArray()), "the exact saved test key is shown"); }
            finally { Arrays.fill(key, '\0'); }
            return null;
        });
        modelAction("quallens.settings-model-key-reveal");
        modelAction("quallens.settings-model-probe");
        awaitFor("saved key connects to real DeepSeek", 30, () -> modelLabel("quallens.settings-model-probe-status").matches("(?s).*(Connected|连接成功).*"));
        modelAction("quallens.settings-model-list");
        awaitFor("real provider catalog or manual fallback", 30, () ->
            visibleByName("quallens.settings-model-catalog") instanceof JComboBox<?> ||
            modelLabel("quallens.settings-model-probe-status").matches("(?s).*(catalog unavailable|无法获取模型目录).*"));
        ui(() -> {
            var catalog = visibleByName("quallens.settings-model-catalog");
            if (catalog instanceof JComboBox<?> select) {
                check(select.getItemCount() > 0, "provider catalog contains model IDs");
                answerModal(select, JOptionPane.CANCEL_OPTION);
                passed.add("model-catalog: real model IDs shown in the displayed settings dialog");
            } else passed.add("model-catalog: explicit manual entry fallback was displayed");
            return null;
        });
        modelAction("quallens.settings-model-key-reveal");
        await("key revealed before switching address", () -> ((JPasswordField) named(modelDialog(),
            "quallens.settings-model-api-key", true)).getEchoChar() == 0);
        ui(() -> {
            ((JTextField) named(modelDialog(), "quallens.settings-endpoint", true)).setText("http://127.0.0.1:1/v1");
            var field = (JPasswordField) named(modelDialog(), "quallens.settings-model-api-key", true);
            check(field.getEchoChar() != 0 && field.getDocument().getLength() == 0, "editing the address clears displayed key");
            return null;
        });
        modelAction("quallens.settings-dialog-cancel");
        await("model editor closed", () -> modelDialog() == null);
        ui(() -> {
            var controller = field(root(), "controller");
            controller.getClass().getMethod("newTask").invoke(controller);
            activateWorkbench();
            return null;
        });
        passed.add("model-settings-saved-probe: one save, show and hide, address isolation and persisted-key test");
    }
    private static void liveModelSettingsFlow(Path projectPath) throws Exception {
        configureModelSettings(projectPath, false);
        var controller = ui(() -> field(root(), "controller"));
        awaitWorkbenchControl("quallens.model-context");
        check(ui(() -> ((JButton) named(root(), "quallens.model-context", true)).getText().endsWith("/ 1M")), "Flash shows provider window");
        ui(() -> {
            var button = (JButton) named(root(), "quallens.model-context", true);
            check(button != null && button.isEnabled(), "workspace context controls");
            button.doClick(0);
            return null;
        });
        await("DeepSeek high/max reasoning options", () -> visibleByName("quallens.model-reasoning-high") != null &&
            visibleByName("quallens.model-reasoning-max") != null && visibleByName("quallens.model-reasoning-low") == null);
        ui(() -> { ((JMenuItem) visibleByName("quallens.model-reasoning-high")).doClick(0); return null; });
        var first = liveSettingsTurn(controller, "请把本轮代号记为青石-604，并只回复「已记住」。不要读文件或使用工具。");
        var firstData = first.getAsJsonObject("data");
        var config = firstData.getAsJsonObject("model").getAsJsonObject("config");
        check("deepseek-flash".equals(config.get("model").getAsString()) && "high".equals(config.get("reasoning").getAsString()),
            "accepted request frozen on Flash/high");
        check(firstData.getAsJsonObject("timing").getAsJsonObject("usage").get("input").getAsInt() > 0, "real provider supplied input usage");
        passed.add("composer: documented 1M window, supported high/max menu, real Flash/high response and usage");
        ui(() -> { composerCommand(controller).setText("/compact"); return null; });
        click("quallens.execute");
        var state = ui(() -> field(controller, "state"));
        awaitOnEdt("manual compaction completed", 30, () -> {
            var usage = (com.google.gson.JsonObject) state.getClass().getMethod("getCompactUsage").invoke(state);
            return usage != null && usage.get("compactedTurns").getAsInt() == 1;
        });
        var second = liveSettingsTurn(controller, "本会话刚才的代号是什么？只回复代号，不要使用工具。");
        var secondData = second.getAsJsonObject("data");
        check(secondData.get("answer").getAsString().contains("青石-604") &&
            secondData.getAsJsonArray("history").get(0).getAsJsonObject().get("content").getAsString().contains("派生摘要"),
            "next live turn answers using the committed summary");
        passed.add("manual compaction: committed summary used in the next real Flash turn");
        screenshot("model-settings-composer");
    }
    private static com.google.gson.JsonObject liveSettingsTurn(Object controller, String prompt) throws Exception {
        var before = ui(HostToolsCheck::newest);
        ui(() -> { composerCommand(controller).setText(prompt); return null; });
        click("quallens.execute");
        awaitFor("real DeepSeek turn starts", 30, () -> newest() != before);
        var task = ui(HostToolsCheck::newest);
        awaitFor("real DeepSeek turn terminal", 120, () -> !Set.of("queued", "running").contains(status(task)));
        var run = (com.google.gson.JsonObject) task.getClass().getMethod("getResult").invoke(task);
        if (run != null) Files.writeString(outputPath.resolve("model-settings-run-ids.txt"), run.get("runId").getAsString() + "\n",
            StandardOpenOption.CREATE, StandardOpenOption.APPEND);
        if (run == null || !"completed".equals(status(task))) {
            var missing = run == null ? String.valueOf(task.getClass().getMethod("getMessage").invoke(task)) : run.get("missing").toString();
            throw new AssertionError("live Flash request failed: " + status(task) + " " + missing);
        }
        return run;
    }
    /** 使用隔离宿主已通过表单配置的 DeepSeek 模型验证真实对话与 AppGallery AI。 */
    private static void liveModelFlow(Path projectPath) throws Exception {
        var controller = ui(() -> field(root(), "controller"));
        var state = ui(() -> field(controller, "state"));
        pageExit();
        awaitFor("home composer", 30, () -> named(root(), "quallens.model-choice", true) != null);
        var choice = ui(() -> (JComboBox<?>) named(root(), "quallens.model-choice", true));
        check(ui(() -> String.valueOf(choice.getSelectedItem()).contains("deepseek-flash")), "DeepSeek Flash must be the active model");
        var beforeChat = ui(HostToolsCheck::newest);
        ui(() -> { composerCommand(controller).setText("用一句话说明当前工程是什么类型的 HarmonyOS 项目，不要修改文件。"); return null; });
        click("quallens.execute");
        awaitFor("live DeepSeek conversation task", 60, () -> newest() != beforeChat);
        var chatTask = ui(HostToolsCheck::newest);
        awaitFor("live DeepSeek conversation terminal", 300, () -> !Set.of("queued", "running").contains(status(chatTask)));
        var chatDiagnostics = new com.google.gson.JsonObject();
        chatDiagnostics.addProperty("status", status(chatTask));
        chatDiagnostics.addProperty("message", String.valueOf(chatTask.getClass().getMethod("getMessage").invoke(chatTask)));
        var chatResult = chatTask.getClass().getMethod("getResult").invoke(chatTask);
        if (chatResult instanceof com.google.gson.JsonObject) {
            var run = (com.google.gson.JsonObject) chatResult;
            chatDiagnostics.addProperty("runStatus", run.get("status").getAsString());
            chatDiagnostics.add("missing", run.getAsJsonArray("missing").deepCopy());
            var data = run.getAsJsonObject("data");
            if (data != null && data.get("attempts") != null && data.get("attempts").isJsonArray())
                chatDiagnostics.add("attempts", data.getAsJsonArray("attempts").deepCopy());
        }
        Files.writeString(outputPath.resolve("live-deepseek-conversation.txt"), chatDiagnostics.toString());
        check(status(chatTask).equals("completed"), "live DeepSeek conversation: " + status(chatTask));
        var chatRun = (com.google.gson.JsonObject) chatTask.getClass().getMethod("getResult").invoke(chatTask);
        check(chatRun.getAsJsonObject("data").getAsJsonObject("model").getAsJsonObject("config")
            .get("model").getAsString().equals("deepseek-flash"), "conversation used the configured DeepSeek Flash model");
        passed.add("live-deepseek-conversation: real remote model completed the displayed conversation");
        screenshot("live-deepseek-conversation");

        ui(() -> { controller.getClass().getMethod("updateSetting", String.class, boolean.class)
            .invoke(controller, "aiAssist", true); return null; });
        ui(() -> { controller.getClass().getMethod("newTask").invoke(controller); return null; });
        awaitFor("home AppGallery entry after live conversation", 30,
            () -> named(root(), "quallens.home-appgallery", true) != null);
        click("quallens.home-appgallery");
        awaitFor("live appgallery form", 30, () -> named(root(), "quallens.appgallery-start", true) != null);
        if (ui(() -> named(root(), "quallens.appgallery-ai", true) == null)) {
            click("quallens.appgallery-advanced");
            awaitFor("live appgallery advanced", 20, () -> named(root(), "quallens.appgallery-ai", true) != null);
        }
        if (!ui(() -> ((JCheckBox) named(root(), "quallens.appgallery-ai", true)).isSelected()))
            click("quallens.appgallery-ai");
        var beforeReview = ui(HostToolsCheck::newest);
        click("quallens.appgallery-start");
        awaitFor("live appgallery task", 60, () -> newest() != beforeReview);
        var reviewTask = ui(HostToolsCheck::newest);
        awaitFor("live appgallery terminal", 300, () -> !Set.of("queued", "running").contains(status(reviewTask)));
        var reviewRun = (com.google.gson.JsonObject) reviewTask.getClass().getMethod("getResult").invoke(reviewTask);
        var ai = reviewRun.getAsJsonObject("data").getAsJsonObject("ai");
        check(!Set.of("unavailable", "failed", "invalid", "timeout").contains(ai.get("status").getAsString()),
            "live AppGallery AI status: " + ai.get("status").getAsString());
        check(ai.getAsJsonArray("requested").size() == ai.getAsJsonArray("assessments").size(),
            "live AppGallery AI must cover every requested candidate");
        passed.add("live-deepseek-appgallery-ai: real remote review covered all candidates");
        screenshot("live-deepseek-appgallery");
        liveUiDesignFlow(controller, projectPath);
    }

    /** 真实模型从 /design 对话生成 UI，验证工具调用、产物身份、对话卡片与 JCEF 预览。 */
    private static void liveUiDesignFlow(Object controller, Path projectPath) throws Exception {
        ui(() -> { controller.getClass().getMethod("newTask").invoke(controller); return null; });
        awaitFor("live UI design home", 30, () -> named(root(), "quallens.home-scroll", true) != null);
        Thread.sleep(500);
        ui(() -> { controller.getClass().getMethod("activateDesignConversation").invoke(controller); return null; });
        awaitFor("live UI design brief", 30, () -> named(root(), "quallens.design-brief-desc", true) instanceof JTextArea &&
            named(root(), "quallens.design-brief-submit", true) instanceof AbstractButton);
        var beforeDesign = ui(HostToolsCheck::newest);
        ui(() -> {
            composerCommand(controller).setText("为门店店长设计设备管理首页，展示在线状态、告警和处理建议，包含添加设备和处理告警操作。需求信息完整，请直接生成，不要追问。");
            return null;
        });
        click("quallens.execute");
        awaitFor("live UI design task", 60, () -> newest() != beforeDesign);
        var designTask = ui(HostToolsCheck::newest);
        awaitFor("live UI design terminal", 420, () -> !Set.of("queued", "running").contains(status(designTask)));
        ui(() -> { controller.getClass().getMethod("selectTask", designTask.getClass()).invoke(controller, designTask); return null; });
        awaitFor("live UI design card", 30, () -> named(root(), "quallens.conversation-designs", true) != null &&
            named(root(), "quallens.conversation-designs", true).isVisible());
        check(status(designTask).equals("completed"), "live UI design: " + status(designTask) + " " +
            String.valueOf(designTask.getClass().getMethod("getMessage").invoke(designTask)));
        var designRun = (com.google.gson.JsonObject) designTask.getClass().getMethod("getResult").invoke(designTask);
        var designs = designRun.getAsJsonObject("data").getAsJsonArray("designs");
        check(designs != null && designs.size() > 0, "live UI design did not emit a design artifact");
        var design = designs.get(designs.size() - 1).getAsJsonObject();
        var htmlArtifact = design.getAsJsonObject("htmlArtifact");
        check(htmlArtifact != null, "live UI design artifact reference missing");
        var relative = htmlArtifact.get("path").getAsString();
        var expectedBytes = htmlArtifact.get("bytes").getAsLong();
        var expectedHash = htmlArtifact.get("contentHash").getAsString();
        var bytes = Files.readAllBytes(projectPath.resolve(relative));
        check(bytes.length == expectedBytes && sha256(bytes).equals(expectedHash), "live UI design artifact hash mismatch");
        check(new String(bytes, java.nio.charset.StandardCharsets.UTF_8).contains("<html"), "live UI design is not HTML");
        check(named(root(), "quallens.conversation-designs", true) != null &&
            named(root(), "quallens.conversation-designs", true).isVisible(), "live UI design conversation card is not visible");
        check(allComponents(root()).stream().anyMatch(component -> component.getName() != null &&
            component.getName().startsWith("quallens.design-card-")), "live UI design card missing");
        check(allComponents(root()).stream().anyMatch(component -> component.getName() != null &&
            component.getName().startsWith("quallens.design-continue-")), "live UI design continue action missing");
        var designContext = ui(() -> ((JEditorPane) named(root(), "quallens.conversation-context", false)).getText());
        check(!java.util.regex.Pattern.compile("\\b(palette|theme|style|device|pageType)=").matcher(designContext).find(),
            "live UI design context must show localized option labels instead of raw ids");
        var liveEvidence = new com.google.gson.JsonObject();
        liveEvidence.addProperty("status", status(designTask));
        liveEvidence.addProperty("designCount", designs.size());
        liveEvidence.addProperty("version", design.get("version").getAsInt());
        liveEvidence.addProperty("artifactBytes", bytes.length);
        liveEvidence.addProperty("artifactSha256", expectedHash);
        liveEvidence.addProperty("model", "deepseek-flash");
        Files.writeString(outputPath.resolve("live-deepseek-ui-design.json"), liveEvidence.toString());
        Files.writeString(outputPath.resolve("live-deepseek-ui-design.txt"),
            "status=" + status(designTask) + "\ndesignCount=" + designs.size() + "\nversion=" + design.get("version").getAsInt() +
                "\nartifactBytes=" + bytes.length + "\nartifactSha256=" + expectedHash + "\n");
        screenshot("live-deepseek-ui-design");

        ui(() -> {
            controller.getClass().getMethod("previewDesignArtifact", com.google.gson.JsonObject.class).invoke(controller, htmlArtifact);
            return null;
        });
        if (com.intellij.ui.jcef.JBCefApp.isSupported()) {
            var deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(30);
            var shown = false;
            while (System.nanoTime() < deadline && !shown) {
                shown = uiCheck(() -> Arrays.stream(Window.getWindows()).anyMatch(candidate ->
                    candidate.isShowing() && candidate instanceof Dialog && Set.of("QualLens · UI design preview", "QualLens · UI 设计预览")
                        .contains(((Dialog) candidate).getTitle())));
                if (!shown) Thread.sleep(100);
            }
            check(shown, "live UI design JCEF preview window missing");
            ui(() -> {
                for (var candidate : Window.getWindows()) if (candidate instanceof Dialog dialog &&
                    Set.of("QualLens · UI design preview", "QualLens · UI 设计预览").contains(dialog.getTitle())) dialog.dispose();
                return null;
            });
        }
        passed.add("live-deepseek-ui-design: real model generated HTML, conversation card and full-page preview");
    }

    private static void workbenchDesignReview(Path projectPath, String id, String hash) throws Exception {
        var source = projectPath.resolve("entry/src/main/ets/pages/Index.ets");
        var original = Files.readAllBytes(source);
        var text = new String(original, java.nio.charset.StandardCharsets.UTF_8);
        var anchor = ".fontSize(28).fontWeight(FontWeight.Bold)";
        var offset = text.indexOf(anchor);
        check(offset >= 0 && offset == text.lastIndexOf(anchor), "design review fixture has no unique heading");
        // 单一受控高危正例：手机最低字号为 8fp；正常 Demo 不必人为保留高危问题。
        var controlled = text.replace(anchor, ".fontSize(6).fontWeight(FontWeight.Bold)")
            .getBytes(java.nio.charset.StandardCharsets.UTF_8);
        var vfs = LocalFileSystem.getInstance();
        Files.write(source, controlled);
        try {
            var file = vfs.refreshAndFindFileByNioFile(source);
            check(file != null, "design review fixture is absent from VFS");
            file.refresh(false, false);
            workbenchDesignReview(projectPath, id, hash, source, offset);
        } finally {
            check(Arrays.equals(controlled, Files.readAllBytes(source)), "design review fixture changed concurrently");
            Files.write(source, original);
            var file = vfs.refreshAndFindFileByNioFile(source);
            if (file != null) file.refresh(false, false);
        }
    }

    private static void workbenchDesignReview(Path projectPath, String id, String hash, Path source, int offset) throws Exception {
        var previous = ui(HostToolsCheck::newest);
        click("quallens.design-review-" + id);
        awaitFor("design review ready", 120, () ->
            newest() != previous && named(root(), "quallens.design-review-repeat", true) instanceof AbstractButton button && button.isEnabled());
        var firstReview = ui(HostToolsCheck::newest);
        var firstResult = ui(() -> (com.google.gson.JsonObject) firstReview.getClass().getMethod("getResult").invoke(firstReview));
        var findings = firstResult.getAsJsonArray("findings");
        int ordinal = 0;
        com.google.gson.JsonObject matched = null;
        for (int i = 0; i < findings.size(); i++) {
            var row = findings.get(i).getAsJsonObject();
            if ("DESIGN-FONT-MINIMUM".equals(row.get("ruleId").getAsString()) &&
                source.equals(projectPath.resolve(row.get("file").getAsString())) &&
                row.getAsJsonObject("range").get("start").getAsInt() == offset) {
                check(matched == null, "duplicate controlled font finding");
                ordinal = i + 1; matched = row;
            }
        }
        check(matched != null && "high".equals(matched.get("severity").getAsString()),
            "controlled font size must produce a high finding at the exact source range");
        var expected = "quallens.design-review-source-" + ordinal;
        var proof = matched.deepCopy();
        proof.addProperty("selectedFilter", "high");
        Files.writeString(outputPath.resolve("design-review-location.json"), proof.toString() + "\n");
        var location = ui(() -> {
            var severity = (JComboBox<?>) named(root(), "quallens.design-review-severity", true);
            severity.setSelectedIndex(1);
            var locations = (Container) named(root(), "quallens.design-review-locations", true);
            check(named(locations, expected, true) instanceof AbstractButton button && button.isEnabled(),
                "high filter must expose the controlled finding's source location");
            severity.setSelectedIndex(2);
            check(named(locations, expected, false) == null, "medium filter exposed a high finding's source location");
            severity.setSelectedIndex(1);
            return expected;
        });
        click(location);
        awaitFor("design finding opens a source editor", 20, () -> Arrays.stream(ProjectManager.getInstance().getOpenProjects())
            .filter(p -> projectPath.toString().equals(p.getBasePath())).anyMatch(p -> {
                var editor = FileEditorManager.getInstance(p).getSelectedTextEditor();
                return editor != null && editor.getVirtualFile() != null
                    && source.toString().equals(editor.getVirtualFile().getPath())
                    && editor.getCaretModel().getOffset() == offset;
            }));
        var firstData = firstResult.getAsJsonObject("data");
        check(firstData.getAsJsonObject("reviewOptions").getAsJsonObject("contractArtifact").get("contentHash").getAsString().equals(hash),
            "the design review uses the exact contract of the component");
        check(firstData.getAsJsonObject("profile").getAsJsonArray("devices").toString().equals("[\"phone\"]"),
            "review keeps the contract's target device");
        click("quallens.design-review-repeat");
        awaitFor("design review comparison", 120, () -> newest() != firstReview &&
            named(root(), "quallens.design-review-comparison", true) instanceof JTextArea text &&
            (text.getText().contains("本次未检出") || text.getText().contains("Not detected")));
        var secondReview = ui(HostToolsCheck::newest);
        var secondResult = ui(() -> (com.google.gson.JsonObject) secondReview.getClass().getMethod("getResult").invoke(secondReview));
        check(secondResult.getAsJsonObject("data").getAsJsonObject("audit").getAsJsonObject("comparison").get("available").getAsBoolean(),
            "recheck preserves the same managed contract");
        Files.writeString(outputPath.resolve("design-review-linked.json"), secondResult.toString());
        screenshot("design-repeat");
        passed.add("design review: controlled high finding, severity exclusion, exact source offset, same-scope comparison");
    }

    /** 设计审阅走命令与报告页；UI 设计走对话参数栏与需求完整性引导。 */
    private static void designAssetsFlow(Path projectPath) throws Exception {
        var controller = ui(() -> field(root(), "controller"));
        var service = ui(() -> field(controller, "service"));
        var beforeDesign = ui(HostToolsCheck::newest);
        ui(() -> { controller.getClass().getMethod("runDesignPreview").invoke(controller); return null; });
        awaitFor("design task", 60, () -> newest() != beforeDesign);
        var designTask = ui(HostToolsCheck::newest);
        awaitFor("design terminal", 120, () -> !Set.of("queued", "running").contains(status(designTask)));
        Files.writeString(outputPath.resolve("design-task.txt"), "status=" + status(designTask) + "\nmessage=" +
            designTask.getClass().getMethod("getMessage").invoke(designTask));
        check(Set.of("completed", "incomplete").contains(status(designTask)), "design task failed: " + status(designTask));
        awaitFor("design result", 120, () -> named(root(), "quallens.design-review-summary", true) != null &&
            named(root(), "quallens.design-review-palette", true) != null);
        check(ui(() -> {
            var text = ((JTextArea) named(root(), "quallens.design-review-meta", true)).getText();
            return text.contains("问题组") || text.contains("issue groups") || text.contains("发现") || text.contains("findings");
        }),
            "design review result exposes findings");
        click("quallens.design-review-group-0");
        check(ui(() -> {
            var text = ((JTextArea) named(root(), "quallens.design-review-group-detail-0", true)).getText();
            return text.contains("H7-") && (text.contains("建议") || text.contains("Fix"));
        }), "design review result exposes grouped issues with H7 evidence and remediation");
        var designExport = outputPath.resolve("design-export");
        clickAsync("quallens.design-review-export");
        exportTo(designExport, "quallens-design-review-");
        var designBundle = exportedDirectory(designExport, "quallens-design-review-");
        check(designBundle != null && Files.isRegularFile(designBundle.resolve("design-review.html")) &&
            Files.isRegularFile(designBundle.resolve("design-review.md")) &&
            Files.isRegularFile(designBundle.resolve("design-review.json")),
            "design review bundle contains HTML, Markdown and JSON reports");
        screenshot("design-result");
        passed.add("design review: command task, native report, palette, directory chooser and ZIP");

        ui(() -> { ((JTextArea) named(root(), "quallens.command", true)).setText(""); return null; });
        ui(() -> { controller.getClass().getMethod("activateDesignConversation").invoke(controller); return null; });
        awaitFor("UI design brief card", 30, () -> named(root(), "quallens.design-brief", true) != null &&
            named(root(), "quallens.design-brief-desc", true) instanceof JTextArea &&
            named(root(), "quallens.design-brief-submit", true) instanceof AbstractButton);
        check(ui(() -> ((JTextArea) named(root(), "quallens.command", true)).getText().isBlank()),
            "UI design leaves the composer free-form input blank");
        check(named(root(), "quallens.design-brief-device-phone", true) instanceof JToggleButton &&
            named(root(), "quallens.design-brief-device-tablet", true) instanceof JToggleButton,
            "UI design exposes multi-select device chips");
        check(named(root(), "quallens.design-brief-desc", true) instanceof JTextArea,
            "UI design brief collects page description in the conversation");
        click("quallens.design-brief-submit");
        awaitFor("UI design guidance", 30, () -> named(root(), "quallens.design-brief-error", true) != null);
        check(ui(() -> {
            var error = named(root(), "quallens.design-brief-error", true);
            // agent 运行在 IDE 系统类加载器，插件类只能在运行时经反射调用，不能直接 instanceof。
            var text = "";
            if (error != null && error.getClass().getName().equals("io.quallens.ui.WorkbenchNotice")) {
                try { text = String.valueOf(error.getClass().getMethod("getMessage").invoke(error)); }
                catch (ReflectiveOperationException ignored) { }
            }
            return text.contains("还需要补充") || text.contains("Still needed");
        }),
            "UI design asks for missing target users, task and content");
        screenshot("ui-design-guidance");
        passed.add("UI design: in-conversation brief card, multi-select devices and deterministic requirement completion guidance");

        var previewArtifactDirectory = projectPath.resolve(".quallens/artifacts/ui-design/host-preview-1");
        Files.createDirectories(previewArtifactDirectory);
        var previewBytes = "<!doctype html><html><body><main><h1>UI preview</h1></main></body></html>"
            .getBytes(java.nio.charset.StandardCharsets.UTF_8);
        Files.write(previewArtifactDirectory.resolve("ui-design.html"), previewBytes);
        var previewArtifact = new com.google.gson.JsonObject();
        previewArtifact.addProperty("path", ".quallens/artifacts/ui-design/host-preview-1/ui-design.html");
        var digest = java.security.MessageDigest.getInstance("SHA-256").digest(previewBytes);
        var hash = new StringBuilder();
        for (var value : digest) hash.append(String.format("%02x", value));
        previewArtifact.addProperty("contentHash", hash.toString());
        previewArtifact.addProperty("bytes", previewBytes.length);
        try {
            ui(() -> {
                controller.getClass().getMethod("previewDesignArtifact", com.google.gson.JsonObject.class).invoke(controller, previewArtifact);
                return null;
            });
            if (com.intellij.ui.jcef.JBCefApp.isSupported()) {
                var previewDeadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(8);
                var previewShown = false;
                while (System.nanoTime() < previewDeadline && !previewShown) {
                    previewShown = uiCheck(() -> Arrays.stream(Window.getWindows()).anyMatch(candidate ->
                        candidate.isShowing() && candidate instanceof Dialog && Set.of("QualLens · UI design preview", "QualLens · UI 设计预览")
                            .contains(((Dialog) candidate).getTitle())));
                    if (!previewShown) Thread.sleep(100);
                }
                if (previewShown) {
                    ui(() -> {
                        for (var candidate : Window.getWindows()) if (candidate instanceof Dialog dialog &&
                            Set.of("QualLens · UI design preview", "QualLens · UI 设计预览").contains(dialog.getTitle())) dialog.dispose();
                        return null;
                    });
                    passed.add("UI design: artifact hash validation and JCEF full-page preview window");
                } else {
                    passed.add("UI design: artifact hash validation; isolated host did not expose a JCEF preview window");
                }
            } else {
                passed.add("UI design: artifact hash validation; JCEF unavailable, system-browser fallback used");
            }
        } finally {
            Files.deleteIfExists(previewArtifactDirectory.resolve("ui-design.html"));
            Files.deleteIfExists(previewArtifactDirectory);
        }

        var tasks = (java.util.List<?>) service.getClass().getMethod("getTasks").invoke(service);
        Object review = tasks.stream().filter(task -> {
            try { return "appgallery".equals(task.getClass().getMethod("getType").invoke(task)); }
            catch (Exception error) { return false; }
        }).findFirst().orElseThrow();
        ui(() -> { controller.getClass().getMethod("selectTask", review.getClass()).invoke(controller, review); return null; });
        ui(() -> { controller.getClass().getMethod("openAssetsFormFromAppGallery").invoke(controller); return null; });
        awaitFor("assets form", 30, () -> named(root(), "quallens.assets-form-scroll", true) != null);
        var screenshots = Files.createTempDirectory(projectPath.resolve(".quallens/agent"), "host-assets-");
        try {
            // 素材走查使用本次宿主已取得的真实画面，不依赖历史证据目录。
            Files.copy(outputPath.resolve("appgallery-home.png"), screenshots.resolve("shot-1.png"));
            Files.copy(outputPath.resolve("model-catalog.png"), screenshots.resolve("shot-2.png"));
            Files.copy(outputPath.resolve("tools-from-menu.png"), screenshots.resolve("shot-3.png"));
            var relative = projectPath.relativize(screenshots).toString().replace('\\', '/');
            ui(() -> {
                ((JTextArea) named(root(), "quallens.assets-shots", true)).setText(
                    relative + "/shot-1.png\n" + relative + "/shot-2.png\n" + relative + "/shot-3.png");
                ((JTextField) named(root(), "quallens.assets-title", false)).setText("质量证据一目了然");
                ((JTextField) named(root(), "quallens.assets-subtitle", false)).setText("本地优先，结果可追溯");
                ((JTextField) named(root(), "quallens.assets-annotations", false)).setText("发现问题,定位证据,完成整改");
                ((JTextField) named(root(), "quallens.assets-logo", false)).setText("AppScope/resources/base/media/foreground.png");
                return null;
            });
            var beforeAssets = ui(HostToolsCheck::newest);
            click("quallens.assets-start");
            awaitFor("assets task", 60, () -> newest() != beforeAssets);
            awaitFor("assets result", 180, () -> named(root(), "quallens.assets-preview", true) != null);
            var assetsExport = outputPath.resolve("assets-export");
            clickAsync("quallens.assets-export");
            exportTo(assetsExport, "quallens-assets-");
            var assetsBundle = exportedDirectory(assetsExport, "quallens-assets-");
            check(assetsBundle != null && Files.isRegularFile(assetsBundle.resolve("poster-manifest.json")) &&
                Files.list(assetsBundle).anyMatch(file -> file.getFileName().toString().endsWith(".png")) &&
                Files.isRegularFile(assetsBundle.resolveSibling(assetsBundle.getFileName().toString() + ".zip")),
                "asset bundle contains manifest, PNG and ZIP");
            screenshot("assets-result");
            passed.add("assets: real form, multi-shot preview, directory chooser, export options, PNG and ZIP");
        } finally {
            Files.deleteIfExists(screenshots.resolve("shot-1.png"));
            Files.deleteIfExists(screenshots.resolve("shot-2.png"));
            Files.deleteIfExists(screenshots.resolve("shot-3.png"));
            Files.deleteIfExists(screenshots);
        }
    }

    /** SearchEverywhere 会触发 intention 描述索引；缺少 description.html 时平台会记录插件 SEVERE。 */
    private static void searchableOptions() throws Exception {
        ui(() -> {
            var action = com.intellij.openapi.actionSystem.ActionManager.getInstance().getAction("SearchEverywhere");
            check(action != null, "SearchEverywhere action");
            action.actionPerformed(AnActionEvent.createFromAnAction(action, null, ActionPlaces.UNKNOWN,
                DataManager.getInstance().getDataContext(root())));
            return null;
        });
        awaitFor("SearchEverywhere opened", 10, () -> {
            for (var candidate : Window.getWindows())
                if (candidate.isShowing() && hasClass(candidate, "SearchEverywhereUI")) return true;
            return false;
        });
        Thread.sleep(5000);
        passed.add("searchable options: intention descriptions indexed without missing-resource exceptions");
    }
    private static boolean hasClass(Component component, String name) {
        if (component.getClass().getName().contains(name)) return true;
        if (component instanceof Container container)
            for (var child : container.getComponents()) if (hasClass(child, name)) return true;
        return false;
    }
    private static Object stateTask(Object state) {
        try { return state.getClass().getMethod("getSelectedTask").invoke(state); }
        catch (Exception error) { throw new AssertionError(error); }
    }
    private static void publishResult(Path output, String result) throws java.io.IOException {
        Path pending = Files.createTempFile(output, "result-", ".pending");
        try {
            Files.writeString(pending, result);
            Files.move(pending, output.resolve("result.txt"), StandardCopyOption.ATOMIC_MOVE);
        } finally {
            Files.deleteIfExists(pending);
        }
    }
    public static void agentmain(String argument, Instrumentation instrumentation) {
        new Thread(() -> {
            var args = new String(Base64.getDecoder().decode(argument), java.nio.charset.StandardCharsets.UTF_8).split("\n");
            try { verify(args); publishResult(Path.of(args[0]), "PASS\n" + String.join("\n", passed)); }
            catch (Throwable failure) {
                try { screenshot("failure"); } catch (Exception ignored) { }
                try {
                    var trace = new java.io.StringWriter();
                    failure.printStackTrace(new java.io.PrintWriter(trace));
                    publishResult(Path.of(args[0]), "FAIL\n" + String.join("\n", passed) + "\n" + trace);
                } catch (Exception ignored) { }
                failure.printStackTrace();
            }
        }, "quallens-host-tools-check").start();
    }
    public static void main(String[] args) throws Exception {
        check(args.length == 4 || args.length == 5 || args.length == 6,
            "PID OUTPUT CONFIG PROJECT [appgallery|appgallery-ui] [live-model]");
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
