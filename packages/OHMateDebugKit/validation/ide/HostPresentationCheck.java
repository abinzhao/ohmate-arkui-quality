import com.intellij.ide.ui.LafManager;
import com.intellij.ide.ui.UISettings;
import com.intellij.ide.ui.laf.UIThemeLookAndFeelInfo;
import com.intellij.openapi.application.PathManager;
import com.intellij.openapi.project.ProjectManager;
import com.intellij.openapi.wm.ToolWindowManager;
import com.intellij.openapi.wm.ex.ToolWindowEx;
import com.intellij.openapi.wm.ToolWindowType;
import com.intellij.openapi.actionSystem.AnActionEvent;
import com.intellij.openapi.actionSystem.ActionPlaces;
import com.intellij.ide.DataManager;
import com.sun.tools.attach.VirtualMachine;
import javax.swing.*;
import javax.imageio.ImageIO;
import java.awt.*;
import java.awt.image.BufferedImage;
import java.lang.instrument.Instrumentation;
import java.nio.file.*;
import java.util.*;
import java.util.List;
import java.util.concurrent.*;

/** Displayed host layout checks; does not claim physical IME or screen-reader operation. */
public class HostPresentationCheck {
    private static final List<String> passed = new ArrayList<>();
    private static <T> T ui(Callable<T> action) throws Exception {
        var future = new FutureTask<>(action);
        com.intellij.openapi.application.ApplicationManager.getApplication().invokeLater(future,
            com.intellij.openapi.application.ModalityState.defaultModalityState());
        return future.get(30, TimeUnit.SECONDS);
    }
    private static void check(boolean value, String message) { if (!value) throw new AssertionError(message); }
    private static Component named(Container parent, String name) {
        for (var child : parent.getComponents()) {
            if (name.equals(child.getName())) return child;
            if (child instanceof Container nested) { var found = named(nested, name); if (found != null) return found; }
        }
        return null;
    }
    private static void settled(Callable<Boolean> condition, String reason) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(30);
        int stable = 0;
        while (stable < 2) {
            stable = ui(condition) ? stable + 1 : 0;
            check(System.nanoTime() < deadline, "layout not settled: " + reason);
            Thread.sleep(60);
        }
    }
    private static void screenshot(Container root, Path file) throws Exception {
        var image = new BufferedImage(root.getWidth(), root.getHeight(), BufferedImage.TYPE_INT_ARGB);
        var graphics = image.createGraphics(); root.paintAll(graphics); graphics.dispose();
        ImageIO.write(image, "png", file.toFile());
    }
    private static void buttons(Container root) {
        for (var child : root.getComponents()) {
            if (!child.isShowing()) continue;
            if (child instanceof AbstractButton button && button.getName() != null && button.getName().startsWith("ohmate.")) {
                check(button.getWidth() > 0 && button.getHeight() > 0 &&
                    button.getX() >= 0 && button.getX() + button.getWidth() <= root.getWidth(),
                    "action clipped: " + button.getName() + " parent=" + root.getWidth() + " bounds=" + button.getBounds());
                check(button.getAccessibleContext().getAccessibleName() != null, "action missing accessible name: " + button.getName());
            }
            if (child instanceof Container nested) buttons(nested);
        }
    }
    private static Object controller(Container root) throws Exception {
        var field = root.getClass().getDeclaredField("controller"); field.setAccessible(true); return field.get(root);
    }
    private static void invoke(Object target, String method) throws Exception { target.getClass().getMethod(method).invoke(target); }
    private static void open(Container root, String page) throws Exception {
        var controller = controller(root);
        if (page.startsWith("settings-")) {
            invoke(controller, "showSettings");
            ((JTabbedPane) named(root, "ohmate.settings-tabs")).setSelectedIndex(Integer.parseInt(page.substring(9)));
        } else if (page.equals("documents")) invoke(controller, "showDocuments");
        else if (page.equals("history")) {
            // Wide layouts already show history; the title action is a toggle.
            if (!(Boolean) root.getClass().getMethod("historyVisible").invoke(root)) invoke(controller, "showHistory");
        }
        else if (page.startsWith("result")) {
            var history = (JList<?>) named(root, "ohmate.history");
            check(history.getModel().getSize() > 0, "real task result required");
            var task = history.getModel().getElementAt(0);
            controller.getClass().getMethod("selectTask", task.getClass()).invoke(controller, task);
            ((AbstractButton) named(root, page.equals("result-details") ? "ohmate.show-evidence" : "ohmate.show-result")).doClick(0);
        } else {
            String destination = page.startsWith("tools-") ? "runtime-tools" : page.startsWith("capabilities-") ? "capabilities" : page;
            controller.getClass().getMethod("settingsTool", String.class).invoke(controller, destination);
            if (page.startsWith("tools-"))
                ((JComboBox<?>) named(root, "ohmate.tool-group")).setSelectedIndex(Integer.parseInt(page.substring(6)));
            if (page.startsWith("capabilities-"))
                ((JTabbedPane) named(root, "ohmate.capabilities-tabs")).setSelectedIndex(Integer.parseInt(page.substring(13)));
        }
    }
    private static boolean pageReady(Container root, String page) throws Exception {
        String name = page.startsWith("settings-") ? "ohmate.settings-tabs" :
            page.startsWith("tools-") ? "ohmate.tool-run" :
            page.startsWith("capabilities-") ? "ohmate.capabilities-tabs" :
            page.startsWith("result") ? "ohmate.reader" :
            page.equals("history") ? "ohmate.history-search" : "ohmate." + page;
        var content = named(root, name);
        if (content == null || !content.isShowing() || content.getWidth() <= 0) return false;
        var controller = controller(root);
        var pagesField = controller.getClass().getDeclaredField("runtimePages"); pagesField.setAccessible(true);
        var pages = pagesField.get(controller);
        var request = pages.getClass().getDeclaredField("request"); request.setAccessible(true);
        return request.get(pages) == null;
    }
    /** 新会话等入口位于宿主工具窗标题栏；按 WorkbenchTitleAction.actionId 定位宿主 ActionButton。 */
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
    private static void verify(Path output, String projectPath) throws Exception {
        var project = ui(() -> Arrays.stream(ProjectManager.getInstance().getOpenProjects())
            .filter(p -> projectPath.equals(p.getBasePath())).findFirst().orElseThrow());
        var window = ui(() -> (ToolWindowEx) ToolWindowManager.getInstance(project).getToolWindow("OHMate"));
        var root = ui(() -> window.getContentManager().getContent(0).getComponent());
        var laf = LafManager.getInstance(); var settings = UISettings.getInstance();
        var originalTheme = ui(laf::getCurrentUIThemeLookAndFeel);
        int originalWidth = ui(root::getWidth);
        float originalFont = ui(settings::getFontSize2D);
        // Zero means "use the platform font"; multiplying it would set user scale
        // to zero, an invalid test setup rather than a 100% font-size scenario.
        float effectiveFont = originalFont > 0 ? originalFont : ui(() -> com.intellij.util.ui.UIUtil.getLabelFont().getSize2D());
        boolean originalOverride = ui(settings::getOverrideLafFonts);
        var originalType = ui(window::getType);
        var themes = ui(() -> {
            var result = new LinkedHashMap<String, UIThemeLookAndFeelInfo>();
            var inventory = new ArrayList<String>();
            var iterator = laf.getInstalledThemes().iterator();
            while (iterator.hasNext()) {
                var theme = iterator.next(); inventory.add(theme.getName());
                String name = theme.getName().toLowerCase(Locale.ROOT);
                String key = name.contains("high contrast") || name.contains("高对比") ? "high-contrast" : theme.isDark() ? "dark" : "light";
                result.putIfAbsent(key, theme);
            }
            Files.writeString(output.resolve("themes.txt"), String.join("\n", inventory));
            return result;
        });
        check(themes.containsKey("light") && themes.containsKey("dark"), "both installed host themes required");
        ui(() -> {
            var newTask = titleButton(window.getDecorator(), "ohmate.new-task");
            check(newTask != null && newTask.isEnabled(), "new-task title action unavailable");
            var event = AnActionEvent.createFromAnAction(newTask.getAction(), null,
                ActionPlaces.TOOLWINDOW_TITLE, DataManager.getInstance().getDataContext(newTask));
            newTask.getAction().update(event); newTask.getAction().actionPerformed(event); return null;
        });
        // Docked panes are capped by the main frame; a real floating tool window can cover all requested widths.
        var floated = new CompletableFuture<Void>();
        ui(() -> { window.setType(ToolWindowType.FLOATING, () -> floated.complete(null)); return null; });
        floated.get(30, TimeUnit.SECONDS);
        var frame = ui(() -> SwingUtilities.getWindowAncestor(root));
        var pluginLoader = root.getClass().getClassLoader();
        var preferencesClass = Class.forName("io.ohmate.service.OhmatePreferences", true, pluginLoader);
        var preferences = ui(() -> project.getService(preferencesClass));
        var originalOptions = ui(() -> preferencesClass.getMethod("getState").invoke(preferences));
        try {
            var layoutOptions = ui(() -> {
                var options = preferencesClass.getMethod("getState").invoke(preferences);
                var modelClass = Class.forName("io.ohmate.service.OhmatePreferences$ModelOptions", true, pluginLoader);
                var model = modelClass.getConstructor(String.class, String.class, String.class, String.class)
                    .newInstance("host-layout", "DeepSeek 推理模型 · deepseek-reasoner", "http://127.0.0.1:11434/v1", "local");
                var models = (List) options.getClass().getMethod("getModels").invoke(options);
                models.add(model); options.getClass().getMethod("setActiveModelId", String.class).invoke(options, "host-layout");
                preferencesClass.getMethod("loadState", options.getClass()).invoke(preferences, options);
                var field = root.getClass().getDeclaredField("controller"); field.setAccessible(true);
                var refresh = field.get(root).getClass().getDeclaredMethod("refresh"); refresh.setAccessible(true);
                refresh.invoke(field.get(root));
                return options;
            });
            for (var themeEntry : themes.entrySet()) for (float scale : new float[]{1f, 1.25f, 1.5f}) {
                var theme = themeEntry.getValue();
                ui(() -> {
                    laf.setCurrentUIThemeLookAndFeel(theme);
                    settings.setOverrideLafFonts(true); settings.setFontSize2D(effectiveFont * scale);
                    laf.updateUI(); settings.fireUISettingsChanged(); return null;
                });
                for (int width : new int[]{260, 460, 920}) {
                    ui(() -> {
                        preferencesClass.getMethod("loadState", layoutOptions.getClass()).invoke(preferences, layoutOptions);
                        invoke(controller(root), "newTask");
                        frame.setSize(frame.getWidth() + width - root.getWidth(), Math.max(frame.getHeight(), 860)); return null;
                    });
                    // IntelliJ may keep a repaint/validation pending while the displayed
                    // geometry is stable; isValid() is not a native layout completion signal.
                    settled(() -> root.isShowing() && Math.abs(root.getWidth() - width) <= 2, "home width=" + width);
                    String name = themeEntry.getKey() + "-" + scale + "-" + width;
                    ui(() -> {
                        ((JScrollPane) named(root, "ohmate.home-scroll")).getVerticalScrollBar().setValue(0);
                        check(root.isShowing(), "workbench must have a displayed native peer");
                        check(Math.abs(root.getWidth() - width) <= 2, "host width " + root.getWidth() + " differs from " + width);
                        var input = (JTextArea) named(root, "ohmate.command");
                        var send = (JComponent) named(root, "ohmate.execute");
                        var model = (JComboBox<?>) named(root, "ohmate.model-choice");
                        String selectedModel = Objects.toString(model.getSelectedItem(), "No model");
                        check(selectedModel.contains("deepseek-reasoner"), "long model fixture must be selected");
                        check(model.getWidth() >= Math.min(model.getParent().getWidth(),
                            model.getFontMetrics(model.getFont()).stringWidth(selectedModel) +
                            model.getHeight() + com.intellij.util.ui.JBUI.scale(24)), "selected model unreadable at " + width + "/" + scale);
                        check(input.getWidth() >= 100, "input width at " + width + "/" + scale);
                        check(input.getVisibleRect().height >= input.getFontMetrics(input.getFont()).getHeight(),
                            "input row not visible at " + width + "/" + scale);
                        input.setText("Check current page"); input.setCaretPosition(0);
                        var bounds = SwingUtilities.convertRectangle(send.getParent(), send.getBounds(), root);
                        check(bounds.x >= 0 && bounds.x + bounds.width <= root.getWidth() &&
                            bounds.y >= 0 && bounds.y + bounds.height <= root.getHeight(), "send button clipped");
                        check(input.getAccessibleContext().getAccessibleName() != null, "input accessibility name missing");
                        check(send.getAccessibleContext().getAccessibleName() != null, "send accessibility name missing");
                        for (var control : send.getParent().getComponents())
                            if (control != send && control.isVisible())
                                check(!control.getBounds().intersects(send.getBounds()), "send overlaps " + control.getName());
                        for (var part : ((Container) named(root, "ohmate.welcome-title")).getComponents())
                            if (part instanceof JLabel label)
                                check(label.getWidth() >= label.getFontMetrics(label.getFont()).stringWidth(label.getText()),
                                    "welcome text clipped: " + label.getText() + " actual=" + label.getWidth() +
                                    " required=" + label.getFontMetrics(label.getFont()).stringWidth(label.getText()));
                        for (String tabName : new String[]{"ohmate.home-tasks", "ohmate.home-guide-tab"}) {
                            var tab = (AbstractButton) named(root, tabName);
                            check(tab.getWidth() >= tab.getFontMetrics(tab.getFont()).stringWidth(tab.getText()) +
                                tab.getInsets().left + tab.getInsets().right, "home tab clipped");
                        }
                        screenshot(root, output.resolve(name + "-home.png"));
                        passed.add(name + "/home font=" + input.getFont().getSize2D());
                        return null;
                    });
                    for (String page : new String[]{"settings-0", "settings-1", "settings-2", "settings-3", "settings-4",
                            "tools-0", "tools-1", "tools-2", "capabilities-0", "capabilities-1",
                            "knowledge", "extensions", "evolution", "documents", "result", "result-details", "history"}) {
                        ui(() -> { open(root, page); return null; });
                        settled(() -> pageReady(root, page), page + "/" + name);
                        ui(() -> {
                            check(Math.abs(root.getWidth() - width) <= 2, "page changed host width");
                            buttons(root);
                            screenshot(root, output.resolve(name + "-" + page + ".png"));
                            passed.add(name + "/" + page); return null;
                        });
                    }
                }
            }
        } catch (Throwable failure) {
            ui(() -> { screenshot(root, output.resolve("failure.png")); return null; });
            throw failure;
        } finally {
            ui(() -> {
                preferencesClass.getMethod("loadState", originalOptions.getClass()).invoke(preferences, originalOptions);
                laf.setCurrentUIThemeLookAndFeel(originalTheme);
                settings.setOverrideLafFonts(originalOverride); settings.setFontSize2D(originalFont);
                laf.updateUI(); settings.fireUISettingsChanged(); window.setType(originalType, null);
                window.stretchWidth(originalWidth - root.getWidth());
                ((JTextArea) named(root, "ohmate.command")).setText("");
                return null;
            });
        }
    }
    public static void agentmain(String argument, Instrumentation instrumentation) {
        new Thread(() -> {
            Path output = null;
            try {
                String[] args = new String(Base64.getDecoder().decode(argument), java.nio.charset.StandardCharsets.UTF_8).split("\n");
                output = Path.of(args[0]);
                check(Path.of(PathManager.getConfigPath()).toRealPath().equals(Path.of(args[1]).toRealPath()), "isolated host required");
                check(!Path.of(PathManager.getConfigPath()).startsWith(Path.of(System.getProperty("user.home"), "Library")), "personal host forbidden");
                verify(output, args[2]);
                Files.writeString(output.resolve("result.txt"), "PASS\n" + String.join("\n", passed));
            } catch (Throwable failure) {
                try { if (output != null) Files.writeString(output.resolve("result.txt"), "FAIL\n" + String.join("\n", passed) + "\n" + failure); }
                catch (Exception writeFailure) { writeFailure.printStackTrace(); }
                failure.printStackTrace();
            }
        }, "ohmate-host-presentation").start();
    }
    public static void main(String[] args) throws Exception {
        check(args.length == 4, "PID OUTPUT ISOLATED_CONFIG PROJECT");
        Path output = Path.of(args[1]); Files.createDirectories(output);
        check(!Files.exists(output.resolve("result.txt")), "fresh output required");
        var vm = VirtualMachine.attach(args[0]);
        try {
            vm.loadAgent(Path.of(HostPresentationCheck.class.getProtectionDomain().getCodeSource().getLocation().toURI()).toString(),
                Base64.getEncoder().encodeToString(String.join("\n", args[1], args[2], args[3]).getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        } finally { vm.detach(); }
        long deadline = System.nanoTime() + TimeUnit.MINUTES.toNanos(8);
        while (!Files.exists(output.resolve("result.txt"))) {
            check(System.nanoTime() < deadline, "host presentation deadline"); Thread.sleep(200);
        }
        String result = Files.readString(output.resolve("result.txt"));
        System.out.println(result.startsWith("PASS\n") ? "PASS: " + (result.lines().count() - 1) +
            " displayed page/layout combinations; details " + output.resolve("result.txt") : result);
        check(result.startsWith("PASS\n"), "host presentation failed");
    }
}
