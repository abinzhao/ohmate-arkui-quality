import com.intellij.ide.ui.LafManager;
import com.intellij.ide.ui.UISettings;
import com.intellij.ide.ui.laf.UIThemeLookAndFeelInfo;
import com.intellij.openapi.application.PathManager;
import com.intellij.openapi.project.ProjectManager;
import com.intellij.openapi.wm.ToolWindowManager;
import com.intellij.openapi.wm.ex.ToolWindowEx;
import com.intellij.openapi.wm.ToolWindowType;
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
            var result = new LinkedHashMap<Boolean, UIThemeLookAndFeelInfo>();
            var iterator = laf.getInstalledThemes().iterator();
            while (iterator.hasNext()) { var theme = iterator.next(); result.putIfAbsent(theme.isDark(), theme); }
            return result;
        });
        check(themes.size() == 2, "both installed host themes required");
        ui(() -> {
            var newTask = titleButton(window.getDecorator(), "ohmate.new-task");
            check(newTask != null && newTask.isEnabled(), "new-task title action unavailable");
            newTask.click(); return null;
        });
        // Docked panes are capped by the main frame; a real floating tool window can cover all requested widths.
        var floated = new CompletableFuture<Void>();
        ui(() -> { window.setType(ToolWindowType.FLOATING, () -> floated.complete(null)); return null; });
        floated.get(30, TimeUnit.SECONDS);
        var frame = ui(() -> SwingUtilities.getWindowAncestor(root));
        try {
            for (var theme : themes.values()) for (float scale : new float[]{1f, 1.25f, 1.5f}) {
                ui(() -> {
                    laf.setCurrentUIThemeLookAndFeel(theme);
                    settings.setOverrideLafFonts(true); settings.setFontSize2D(effectiveFont * scale);
                    laf.updateUI(); settings.fireUISettingsChanged(); return null;
                });
                for (int width : new int[]{260, 460, 920}) {
                    ui(() -> { frame.setSize(frame.getWidth() + width - root.getWidth(), Math.max(frame.getHeight(), 860)); return null; });
                    long resized = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
                    while (!ui(() -> root.isShowing() && Math.abs(root.getWidth() - width) <= 2)) {
                        check(System.nanoTime() < resized, "native resize not settled at " + width);
                        Thread.sleep(100);
                    }
                    ui(() -> {
                        check(root.isShowing(), "workbench must have a displayed native peer");
                        check(Math.abs(root.getWidth() - width) <= 2, "host width " + root.getWidth() + " differs from " + width);
                        var input = (JTextArea) named(root, "ohmate.command");
                        var send = (JComponent) named(root, "ohmate.execute");
                        var model = (JComboBox<?>) named(root, "ohmate.model-choice");
                        String selectedModel = Objects.toString(model.getSelectedItem(), "No model");
                        check(model.getWidth() >= Math.min(160, model.getFontMetrics(model.getFont()).stringWidth(selectedModel) +
                            model.getHeight() + 20), "selected model unreadable at " + width + "/" + scale);
                        check(input.getWidth() >= 100, "input width at " + width + "/" + scale);
                        check(input.getVisibleRect().height >= input.getFontMetrics(input.getFont()).getHeight(),
                            "input row not visible at " + width + "/" + scale);
                        input.setText("Check current page"); input.setCaretPosition(0);
                        var bounds = SwingUtilities.convertRectangle(send.getParent(), send.getBounds(), root);
                        check(bounds.x >= 0 && bounds.x + bounds.width <= root.getWidth() &&
                            bounds.y >= 0 && bounds.y + bounds.height <= root.getHeight(), "send button clipped");
                        check(input.getAccessibleContext().getAccessibleName() != null, "input accessibility name missing");
                        check(send.getAccessibleContext().getAccessibleName() != null, "send accessibility name missing");
                        String name = (theme.isDark() ? "dark" : "light") + "-" + scale + "-" + width;
                        var image = new BufferedImage(root.getWidth(), root.getHeight(), BufferedImage.TYPE_INT_ARGB);
                        var graphics = image.createGraphics(); root.paintAll(graphics); graphics.dispose();
                        ImageIO.write(image, "png", output.resolve(name + ".png").toFile());
                        passed.add(name + " font=" + input.getFont().getSize2D());
                        return null;
                    });
                }
            }
        } finally {
            ui(() -> {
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
        long deadline = System.nanoTime() + TimeUnit.MINUTES.toNanos(4);
        while (!Files.exists(output.resolve("result.txt"))) {
            check(System.nanoTime() < deadline, "host presentation deadline"); Thread.sleep(200);
        }
        String result = Files.readString(output.resolve("result.txt")); System.out.println(result);
        check(result.startsWith("PASS\n"), "host presentation failed");
    }
}
