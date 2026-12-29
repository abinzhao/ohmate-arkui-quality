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
    // 中文宿主的证据截图不得混入英文业务句子；技术专名与版本号放行，
    // 可用 -Dquallens.englishAllowlist=Word1,Word2 追加白名单。
    private static final Set<String> ENGLISH_ALLOW = new LinkedHashSet<>(Arrays.asList(
        "quallens", "debug", "kit", "deepseek", "deveco", "cli", "node", "core", "api", "har", "hap", "hsp",
        "json", "utf", "ai", "url", "uri", "hvigor", "arkts", "arkui", "harmonyos", "ide", "sdk", "sarif",
        "junit", "sbom", "http", "https", "llm", "ui", "ux", "v1", "v2", "ets", "ts", "mib", "kib", "gib",
        "macos", "windows", "linux"));
    private static final Set<String> DATA_SURFACES = new LinkedHashSet<>(Arrays.asList(
        "quallens.home-recent", "quallens.reader", "quallens.evidence-panel", "quallens.evidence-entries",
        "quallens.evidence-original", "quallens.history", "quallens.history-list-scroll", "quallens.tool-run",
        "quallens.docs-scroll", "quallens.knowledge", "quallens.evolution", "quallens.settings-general-model",
        "quallens.settings-skills"));
    private static final java.util.regex.Pattern ENGLISH_RUN =
        java.util.regex.Pattern.compile("[A-Za-z][A-Za-z'.-]*(?: +[A-Za-z][A-Za-z'.-]*){2,}");
    private static boolean chineseHost() { return "zh".equals(com.intellij.DynamicBundle.getLocale().getLanguage()); }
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
    /** Hidden CardLayout pages can keep stale geometry; only the selected card is user-visible. */
    private static boolean isVisibleCards(Container container) {
        for (Class<?> type = container.getClass(); type != null; type = type.getSuperclass())
            if (type.getName().equals("io.quallens.ui.VisibleCardPanel")) return true;
        return false;
    }
    private static boolean inSelectedCard(Component target) {
        for (var parent = target.getParent(); parent != null; parent = parent.getParent()) {
            // 设置页签会保留未选中页的旧几何；只检查当前选中页，避免隐藏页的 2px 宽度被当成裁切。
            if (parent instanceof JTabbedPane pane && pane.getSelectedComponent() != null &&
                !SwingUtilities.isDescendingFrom(target, pane.getSelectedComponent())) return false;
            if (!isVisibleCards(parent)) continue;
            Component selected = null;
            for (var child : parent.getComponents()) if (child.isVisible()) { selected = child; break; }
            if (selected != null && !SwingUtilities.isDescendingFrom(target, selected)) return false;
        }
        return true;
    }
    private static String pageOf(Container root) {
        try { return String.valueOf(root.getClass().getMethod("getPage").invoke(root)); }
        catch (ReflectiveOperationException failure) { return "unknown"; }
    }
    private static String ancestry(Component component) {
        var chain = new StringBuilder();
        for (var current = component; current != null; current = current.getParent()) {
            chain.append('>').append(current.getClass().getSimpleName()).append('[').append(current.getName())
                .append(' ').append(current.getWidth()).append('x').append(current.getHeight()).append(']');
        }
        return chain.toString();
    }
    private static void clipped(Container root, AbstractButton button) throws Exception {
        var diagnostics = new StringBuilder("page=").append(pageOf(root)).append('\n')
            .append("text=").append(button.getText()).append('\n')
            .append("preferred=").append(button.getPreferredSize()).append('\n');
        for (Component current = button; current != null; current = current.getParent()) {
            diagnostics.append(current.getClass().getName()).append(" showing=").append(current.isShowing())
                .append(" visible=").append(current.isVisible()).append(" bounds=").append(current.getBounds()).append('\n');
            if (current instanceof Container container && isVisibleCards(container))
                for (var child : container.getComponents())
                    diagnostics.append("  child ").append(child.getClass().getName()).append(" visible=")
                        .append(child.isVisible()).append(" showing=").append(child.isShowing()).append('\n');
        }
        Files.writeString(Path.of("/tmp/quallens-clip-diag.txt"), diagnostics.toString());
        check(false, "action clipped: " + button.getName() + " parent=" + root.getWidth() + " bounds=" + button.getBounds());
    }
    private static void buttons(Container root) {
        for (var child : root.getComponents()) {
            if (!child.isShowing() || !inSelectedCard(child)) continue;
            if (child instanceof AbstractButton button && button.getName() != null && button.getName().startsWith("quallens.")) {
                if (!(button.getWidth() > 0 && button.getHeight() > 0 &&
                    button.getX() >= 0 && button.getX() + button.getWidth() <= root.getWidth())) {
                    try { clipped(root, button); } catch (Exception failure) { throw new AssertionError(failure); }
                }
                check(button.getAccessibleContext().getAccessibleName() != null, "action missing accessible name: " + button.getName());
            }
            if (child instanceof Container nested) buttons(nested);
        }
    }
    /** Wait for visible actions to receive their first non-zero bounds after an async page refresh. */
    private static boolean actionsSized(Container root) {
        for (var child : root.getComponents()) {
            if (!child.isShowing() || !inSelectedCard(child)) continue;
            if (child instanceof AbstractButton button && button.getName() != null &&
                button.getName().startsWith("quallens.") && (button.getWidth() <= 0 || button.getHeight() <= 0)) return false;
            if (child instanceof Container nested && !actionsSized(nested)) return false;
        }
        return true;
    }
    /** 换行文本按当前实际宽度重测；高度不足即末行被裁切，与 preferredSize 的旧测量无关。 */
    private static void wrappedText(Container parent) {
        for (var child : parent.getComponents()) {
            if (!child.isShowing() || !inSelectedCard(child)) continue;
            // 只检查按测量高度布局的换行文本（QualityText）：最大高度等于首选高度时，
            // 父布局不会补偿少算的行数；其余可拉伸文本（如证据原文）由滚动容器承载。
            if (child instanceof JTextArea area && area.getLineWrap() && area.getWidth() > 0 && area.getHeight() > 0
                    && area.getMaximumSize().height == area.getPreferredSize().height) {
                var insets = area.getInsets();
                var view = ((javax.swing.plaf.TextUI) area.getUI()).getRootView(area);
                view.setSize(Math.max(1, area.getWidth() - insets.left - insets.right), Float.MAX_VALUE);
                int needed = (int) Math.ceil(view.getPreferredSpan(javax.swing.text.View.Y_AXIS))
                    + insets.top + insets.bottom;
                check(area.getHeight() + 1 >= needed, "wrapped text clipped: " + area.getName() + " page=" + pageOf(parent)
                    + " height=" + area.getHeight() + " needed=" + needed + " width=" + area.getWidth()
                    + " text=\"" + area.getText().replace('\n', ' ').substring(0, Math.min(60, area.getText().length()))
                    + "\" ancestry=" + ancestry(area));
            }
            if (child instanceof Container nested) wrappedText(nested);
        }
    }
    /** 设置页签在 260px + 150% 下必须完整可见，不能只露出选中项的一部分。 */
    private static void selectedTab(Container root) {
        var tabs = named(root, "quallens.settings-tabs");
        if (!(tabs instanceof JTabbedPane pane) || !pane.isShowing() || pane.getTabCount() == 0) return;
        var bounds = pane.getBoundsAt(pane.getSelectedIndex());
        check(bounds != null && bounds.width > 0 && bounds.x >= 0 && bounds.x + bounds.width <= pane.getWidth()
                && bounds.y >= 0 && bounds.y + bounds.height <= pane.getHeight(),
            "selected tab clipped: " + bounds + " pane=" + pane.getSize() + " policy=" + pane.getTabLayoutPolicy());
    }
    /** 中文宿主下检查界面自身文案；任务数据、报告正文与历史列表不属于界面文案。 */
    private static void englishChrome(Container root) {
        if (!chineseHost()) return;
        var allow = new LinkedHashSet<>(ENGLISH_ALLOW);
        for (String word : System.getProperty("quallens.englishAllowlist", "").split(","))
            if (!word.isBlank()) allow.add(word.trim().toLowerCase(Locale.ROOT));
        englishChrome(root, allow);
    }
    private static void englishChrome(Container parent, Set<String> allow) {
        for (var child : parent.getComponents()) {
            if (!child.isShowing() || !inSelectedCard(child)) continue;
            if (child.getName() != null && DATA_SURFACES.contains(child.getName())) continue;
            String copy = null;
            if (child instanceof JLabel label) copy = label.getText();
            else if (child instanceof AbstractButton button) copy = button.getText();
            else if (child instanceof JTextArea area) copy = area.getText();
            else if (child instanceof JEditorPane pane) copy = pane.getText();
            if (copy != null && !copy.isBlank() && !copy.startsWith("<html>")) englishSentence(copy, allow, child);
            if (child instanceof Container nested) englishChrome(nested, allow);
        }
    }
    private static void englishSentence(String copy, Set<String> allow, Component owner) {
        var matcher = ENGLISH_RUN.matcher(copy.replace('\n', ' '));
        while (matcher.find()) {
            boolean technical = true;
            for (String word : matcher.group().split(" +")) {
                String bare = word.replaceAll("^[^A-Za-z]+|[.,;:]+$", "");
                if (!allow.contains(bare.toLowerCase(Locale.ROOT)) && !bare.matches("(?i)v?\\d+(\\.\\d+)*")) {
                    technical = false; break;
                }
            }
            check(technical, "untranslated UI copy in Chinese host: \"" + matcher.group()
                + "\" owner=" + owner.getClass().getName());
        }
    }
    private static Object controller(Container root) throws Exception {
        var field = root.getClass().getDeclaredField("controller"); field.setAccessible(true); return field.get(root);
    }
    private static void invoke(Object target, String method) throws Exception { target.getClass().getMethod(method).invoke(target); }
    private record ScanReport(Object task, String inputHash, String firstRule) {}
    private static AbstractButton readyButton(Container root, String name) {
        var target = named(root, name);
        return target instanceof AbstractButton button && button.isShowing() && button.isEnabled() &&
            button.getWidth() > 0 && button.getHeight() > 0 && inSelectedCard(button) ? button : null;
    }
    private static void press(Container root, String name) throws Exception {
        settled(() -> readyButton(root, name) != null, "control ready: " + name);
        ui(() -> {
            var button = readyButton(root, name);
            check(button != null, "control disappeared before click: " + name);
            button.doClick(0);
            return null;
        });
    }
    private static void reportStage(Path output, String scenario, String stage) throws Exception {
        Files.writeString(output.resolve("report-opening.tsv"), scenario + "\t" + stage + "\n",
            StandardOpenOption.CREATE, StandardOpenOption.APPEND);
    }
    private static ScanReport scanForPresentation(Container root, Path output) throws Exception {
        var controller = ui(() -> controller(root));
        ui(() -> { invoke(controller, "openCheckForm"); return null; });
        press(root, "quallens.check-scope-project");
        press(root, "quallens.check-start");
        var state = ui(() -> controller.getClass().getMethod("getState").invoke(controller));
        var selected = state.getClass().getMethod("getSelectedTask");
        var task = ui(() -> selected.invoke(state));
        check(task != null, "the project scan did not start");
        waitFor(() -> !Set.of("queued", "running").contains(task.getClass().getMethod("getStatus").invoke(task)),
            "project scan terminal state");
        var report = (com.google.gson.JsonObject) task.getClass().getMethod("getResult").invoke(task);
        check(report != null && "scan".equals(report.get("taskType").getAsString()) &&
            !report.getAsJsonArray("findings").isEmpty() && !report.getAsJsonArray("evidence").isEmpty(),
            "a new real scan with findings and evidence is required");
        settled(() -> named(root, "quallens.check-findings") instanceof JList<?> list &&
            list.isShowing() && list.getModel().getSize() > 0, "real scan summary displayed");
        var target = new ScanReport(task, report.get("inputHash").getAsString(),
            report.getAsJsonArray("findings").get(0).getAsJsonObject().get("ruleId").getAsString());
        reportStage(output, "scan", "result-mounted\t" + target.inputHash());
        return target;
    }
    private static void openReport(Container root, ScanReport scan, String page, Path output, String scenario) throws Exception {
        ui(() -> {
            var controller = controller(root);
            controller.getClass().getMethod("selectTask", scan.task().getClass()).invoke(controller, scan.task());
            invoke(controller, "showFullReport");
            check("result".equals(pageOf(root)), "full report route is not mounted");
            return null;
        });
        reportStage(output, scenario, "report-mounted");
        String action = page.equals("result") ? "quallens.show-reader" : "quallens.show-evidence";
        settled(() -> readyButton(root, action) != null, "report control ready: " + scenario);
        reportStage(output, scenario, "control-ready\t" + action);
        ui(() -> {
            var button = readyButton(root, action);
            check(button != null, "first report action became unavailable");
            button.doClick(0);
            return null;
        });
        settled(() -> {
            if (!pageReady(root, page)) return false;
            if (page.equals("result")) {
                var reader = (JEditorPane) named(root, "quallens.reader");
                var document = reader.getDocument();
                return document.getText(0, document.getLength()).contains(scan.firstRule());
            }
            var entries = named(root, "quallens.evidence-entries");
            var original = named(root, "quallens.evidence-original");
            return entries instanceof JComboBox<?> list && list.getItemCount() > 0 &&
                original instanceof JTextArea text && !text.getText().isBlank();
        }, "first click opened actual report content: " + scenario);
        reportStage(output, scenario, "first-click-content-visible");
    }
    private static void open(Container root, String page) throws Exception {
        // The resized floating tool window can lose activation between matrix iterations.
        // Reactivate the displayed window before asking the controller to switch pages.
        var project = ProjectManager.getInstance().getOpenProjects()[0];
        var window = ToolWindowManager.getInstance(project).getToolWindow("QualLens");
        if (window != null) { window.show(null); window.activate(null, true); }
        var controller = controller(root);
        if (page.startsWith("settings-")) {
            invoke(controller, "openFullSettings");
            ((JTabbedPane) named(root, "quallens.settings-tabs")).setSelectedIndex(Integer.parseInt(page.substring(9)));
        } else if (page.equals("docs")) invoke(controller, "showDocuments");
        else if (page.equals("history")) {
            if (!(Boolean) root.getClass().getMethod("historyVisible").invoke(root)) invoke(controller, "showHistory");
        }
        else {
            String destination = page.startsWith("tools-") ? "runtime-tools" : page;
            controller.getClass().getMethod("settingsTool", String.class).invoke(controller, destination);
            if (page.startsWith("tools-"))
                ((JComboBox<?>) named(root, "quallens.tool-group")).setSelectedIndex(Integer.parseInt(page.substring(6)));
        }
    }
    /** 知识库是独立的无模态窗口，不属于工具窗主卡片。 */
    private static Window knowledgeWindow() {
        for (var window : Window.getWindows())
            if (window instanceof JDialog dialog && dialog.isShowing() &&
                named(dialog, "quallens.knowledge") != null) return dialog;
        return null;
    }
    private static Container presentationTarget(Container root, String page) {
        if (!page.equals("knowledge")) return root;
        var window = knowledgeWindow();
        return window instanceof Container container ? container : null;
    }
    private static boolean pageReady(Container root, String page) throws Exception {
        // 非运行时报告的证据页使用独立 EvidencePanel；只有报告正文才落在 reader。
        String name = page.startsWith("settings-") ? "quallens.settings-tabs" :
            page.startsWith("tools-") ? "quallens.tool-run" :
            page.equals("result-details") ? "quallens.evidence-panel" :
            page.startsWith("result") ? "quallens.reader" :
            page.equals("docs") ? "quallens.docs-scroll" : page.equals("history") ? "quallens.history-search" : "quallens." + page;
        var target = presentationTarget(root, page);
        var content = target == null ? null : named(target, name);
        if (content == null || !content.isShowing() || content.getWidth() <= 0 || !inSelectedCard(content)) return false;
        if (page.equals("knowledge")) return true;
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
                    if (action.getClass().getName().equals("io.quallens.ui.WorkbenchTitleAction") &&
                        id.equals(action.getClass().getMethod("getActionId").invoke(action))) return button;
                } catch (ReflectiveOperationException failure) { throw new AssertionError("title action identity", failure); }
            }
            if (child instanceof Container nested) { var found = titleButton(nested, id); if (found != null) return found; }
        }
        return null;
    }
    /** Presentation can run without the tools suite first; wait for the isolated project and tool window. */
    private static void waitFor(Callable<Boolean> condition, String reason) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(120);
        while (!Boolean.TRUE.equals(ui(condition))) {
            check(System.nanoTime() < deadline, "timeout: " + reason);
            Thread.sleep(100);
        }
    }
    /** 动态附加可能早于 IDE 应用创建；invokeLater 在 application 为 null 时会直接 NPE。 */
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
    private static void verify(Path output, String projectPath) throws Exception {
        awaitApplication();
        waitFor(() -> Arrays.stream(ProjectManager.getInstance().getOpenProjects())
            .anyMatch(p -> projectPath.equals(p.getBasePath()) && p.isInitialized()), "project initialization");
        waitFor(() -> {
            var p = Arrays.stream(ProjectManager.getInstance().getOpenProjects())
                .filter(candidate -> projectPath.equals(candidate.getBasePath())).findFirst().orElse(null);
            return p != null && ToolWindowManager.getInstance(p).getToolWindow("QualLens") != null;
        }, "QualLens tool window registration");
        var project = ui(() -> Arrays.stream(ProjectManager.getInstance().getOpenProjects())
            .filter(p -> projectPath.equals(p.getBasePath())).findFirst().orElseThrow());
        var window = ui(() -> (ToolWindowEx) ToolWindowManager.getInstance(project).getToolWindow("QualLens"));
        // DevEco 261 new UI can keep the content collapsed after show(null); activate
        // expands it and explicitly selects content 0 before geometry and repaint checks.
        ui(() -> {
            window.activate(null, true);
            var contents = window.getContentManager();
            if (contents.getContentCount() > 0) contents.setSelectedContent(contents.getContent(0), true);
            return null;
        });
        var root = ui(() -> window.getContentManager().getContent(0).getComponent());
        waitFor(root::isShowing, "displayed workbench");
        waitFor(() -> titleButton(window.getDecorator(), "quallens.new-task") != null, "new-task title action");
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
            var newTask = titleButton(window.getDecorator(), "quallens.new-task");
            check(newTask != null && newTask.isEnabled(), "new-task title action unavailable");
            var event = AnActionEvent.createFromAnAction(newTask.getAction(), null,
                ActionPlaces.TOOLWINDOW_TITLE, DataManager.getInstance().getDataContext(newTask));
            newTask.getAction().update(event); newTask.getAction().actionPerformed(event); return null;
        });
        // Docked panes are capped by the main frame; a real floating tool window can cover all requested widths.
        var floated = new CompletableFuture<Void>();
        ui(() -> { window.setAutoHide(false); window.setType(ToolWindowType.FLOATING, () -> floated.complete(null)); return null; });
        floated.get(30, TimeUnit.SECONDS);
        var frame = ui(() -> SwingUtilities.getWindowAncestor(root));
        // 浮动工具窗默认最小尺寸可能来自宿主内容首选宽度；矩阵需要真实 260px 内容列，
        // 因此只放开宿主窗口约束，产品自身的 WorkbenchPanel.minimumSize=260 仍保留。
        ui(() -> {
            frame.setMinimumSize(new Dimension(1, 1));
            window.getComponent().setMinimumSize(new Dimension(1, 1));
            return null;
        });
        var pluginLoader = root.getClass().getClassLoader();
        var preferencesClass = Class.forName("io.quallens.service.QualLensPreferences", true, pluginLoader);
        var preferences = ui(() -> project.getService(preferencesClass));
        var originalOptions = ui(() -> preferencesClass.getMethod("getState").invoke(preferences));
        Throwable primary = null;
        try {
            var scan = scanForPresentation(root, output);
            var layoutOptions = ui(() -> {
                var options = preferencesClass.getMethod("getState").invoke(preferences);
                var modelClass = Class.forName("io.quallens.service.QualLensPreferences$ModelOptions", true, pluginLoader);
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
                        window.setAutoHide(false); window.show(null); window.activate(null, true);
                        window.stretchWidth(width - root.getWidth());
                        frame.setSize(frame.getWidth() + width - root.getWidth(), Math.max(frame.getHeight(), 860)); return null;
                    });
                    Files.writeString(output.resolve("layout-debug.txt"), "root=" + ui(root::getSize) +
                        " frame=" + ui(frame::getSize) + " tool=" + ui(() -> window.getComponent().getSize()));
                    // IntelliJ may keep a repaint/validation pending while the displayed
                    // geometry is stable; isValid() is not a native layout completion signal.
                    settled(() -> root.isShowing() && Math.abs(root.getWidth() - width) <= 2, "home width=" + width);
                    String name = themeEntry.getKey() + "-" + scale + "-" + width;
                    ui(() -> {
                        ((JScrollPane) named(root, "quallens.home-scroll")).getVerticalScrollBar().setValue(0);
                        check(root.isShowing(), "workbench must have a displayed native peer");
                        check(Math.abs(root.getWidth() - width) <= 2, "host width " + root.getWidth() + " differs from " + width);
                        var input = (JTextArea) named(root, "quallens.command");
                        var send = (JComponent) named(root, "quallens.execute");
                        var model = (JComboBox<?>) named(root, "quallens.model-choice");
                        // The shared config refresh can replace loadState with the real active model;
                        // keep this as a UI-only long-name fixture so the narrow-width layout stays deterministic.
                        // Detach listeners while selecting it: the fixture is not a persisted model and must
                        // not trigger a save/validation error.
                        boolean fixture = false;
                        for (int i = 0; i < model.getItemCount(); i++)
                            if (String.valueOf(model.getItemAt(i)).contains("deepseek-reasoner")) fixture = true;
                        var listeners = model.getActionListeners();
                        for (var listener : listeners) model.removeActionListener(listener);
                        try {
                            if (!fixture) {
                                var modelClass = Class.forName("io.quallens.service.QualLensPreferences$ModelOptions", true, pluginLoader);
                                var item = modelClass.getConstructor(String.class, String.class, String.class, String.class)
                                    .newInstance("host-layout", "DeepSeek 推理模型 · deepseek-reasoner", "http://127.0.0.1:11434/v1", "local");
                                ((MutableComboBoxModel) model.getModel()).addElement(item);
                            }
                            for (int i = 0; i < model.getItemCount(); i++)
                                if (String.valueOf(model.getItemAt(i)).contains("deepseek-reasoner")) { model.setSelectedIndex(i); break; }
                            model.setToolTipText("DeepSeek 推理模型 · deepseek-reasoner · http://127.0.0.1:11434/v1");
                        } finally {
                            for (var listener : listeners) model.addActionListener(listener);
                        }
                        String selectedModel = Objects.toString(model.getSelectedItem(), "No model");
                        check(selectedModel.contains("deepseek-reasoner"), "long model fixture must be selected");
                        int modelWidth = model.getWidth(), available = model.getParent().getWidth();
                        int needed = model.getFontMetrics(model.getFont()).stringWidth(selectedModel) + model.getHeight() +
                            com.intellij.util.ui.JBUI.scale(24);
                        // At 260px the model is intentionally ellipsized on its own row; full identity
                        // remains in the tooltip/popup. Either fully readable or compact-with-tooltip passes.
                        boolean full = modelWidth >= Math.min(available, needed);
                        boolean compact = modelWidth >= Math.min(available, com.intellij.util.ui.JBUI.scale(96)) &&
                            model.getToolTipText() != null && model.getToolTipText().contains("deepseek-reasoner");
                        check(full || compact, "selected model unreadable at " + width + "/" + scale);
                        check(input.getWidth() >= 100, "input width at " + width + "/" + scale);
                        check(input.getVisibleRect().height >= input.getFontMetrics(input.getFont()).getHeight(),
                            "input row not visible at " + width + "/" + scale);
                        input.setText(chineseHost() ? "检查当前页面" : "Check current page"); input.setCaretPosition(0);
                        var bounds = SwingUtilities.convertRectangle(send.getParent(), send.getBounds(), root);
                        check(bounds.x >= 0 && bounds.x + bounds.width <= root.getWidth() &&
                            bounds.y >= 0 && bounds.y + bounds.height <= root.getHeight(), "send button clipped");
                        check(input.getAccessibleContext().getAccessibleName() != null, "input accessibility name missing");
                        check(send.getAccessibleContext().getAccessibleName() != null, "send accessibility name missing");
                        for (var control : send.getParent().getComponents())
                            if (control != send && control.isVisible())
                                check(!control.getBounds().intersects(send.getBounds()), "send overlaps " + control.getName());
                        for (String taskName : new String[]{"quallens.home-check", "quallens.home-fault", "quallens.home-docs", "quallens.home-runtime"}) {
                            var entry = (AbstractButton) named(root, taskName);
                            check(entry != null && entry.getWidth() > 0 && entry.getAccessibleContext().getAccessibleName() != null,
                                "home task entry unavailable or unlabelled: " + taskName);
                        }
                        wrappedText(root);
                        englishChrome(root);
                        screenshot(root, output.resolve(name + "-home.png"));
                        passed.add(name + "/home font=" + input.getFont().getSize2D());
                        return null;
                    });
                    for (String page : new String[]{"settings-0", "settings-1", "settings-2", "settings-3", "settings-4",
                            "tools-0", "tools-1", "tools-2",
                            "knowledge", "evolution", "docs", "result", "result-details", "history"}) {
                        String scenario = name + "/" + page;
                        if (page.startsWith("result")) openReport(root, scan, page, output, scenario);
                        else ui(() -> { open(root, page); return null; });
                        var target = new Container[1];
                        settled(() -> {
                            var current = presentationTarget(root, page);
                            if (current == null) return false;
                            target[0] = current;
                            return pageReady(root, page) && actionsSized(current);
                        }, page + "/" + name);
                        ui(() -> {
                            if (!page.equals("knowledge"))
                                check(Math.abs(root.getWidth() - width) <= 2, "page changed host width");
                            buttons(target[0]);
                            wrappedText(target[0]);
                            if (page.startsWith("settings-")) selectedTab(root);
                            englishChrome(target[0]);
                            screenshot(target[0], output.resolve(name + "-" + page + ".png"));
                            passed.add(name + "/" + page); return null;
                        });
                        if (page.startsWith("result")) reportStage(output, scenario, "layout-verified");
                    }
                }
            }
        } catch (Throwable failure) {
            primary = failure;
            try {
                var trace = new java.io.StringWriter();
                failure.printStackTrace(new java.io.PrintWriter(trace));
                Files.writeString(output.resolve("verify-failure.txt"), trace.toString());
                ui(() -> { screenshot(root, output.resolve("failure.png")); return null; });
            } catch (Throwable extra) { primary.addSuppressed(extra); }
        } finally {
            // 恢复阶段若再抛平台异常，保留首个失败并记为 suppressed，避免掩盖真实失败原因。
            try {
                ui(() -> {
                    preferencesClass.getMethod("loadState", originalOptions.getClass()).invoke(preferences, originalOptions);
                    laf.setCurrentUIThemeLookAndFeel(originalTheme);
                    settings.setOverrideLafFonts(originalOverride); settings.setFontSize2D(originalFont);
                    laf.updateUI(); settings.fireUISettingsChanged(); window.setType(originalType, null);
                    window.stretchWidth(originalWidth - root.getWidth());
                    ((JTextArea) named(root, "quallens.command")).setText("");
                    return null;
                });
            } catch (Throwable restoreFailure) {
                if (primary != null) primary.addSuppressed(restoreFailure);
                else primary = restoreFailure;
            }
        }
        if (primary != null) {
            if (primary instanceof Exception exception) throw exception;
            throw new RuntimeException(primary);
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
                // 证据必须能区分英文轮与中文轮；否则中文断言未命中时仍会写出 PASS。
                Files.writeString(output.resolve("result.txt"), "PASS\nlocale=" +
                    com.intellij.DynamicBundle.getLocale().toLanguageTag() + "\n" + String.join("\n", passed));
            } catch (Throwable failure) {
                try { if (output != null) Files.writeString(output.resolve("result.txt"), "FAIL\n" + String.join("\n", passed) + "\n" + failure); }
                catch (Exception writeFailure) { writeFailure.printStackTrace(); }
                failure.printStackTrace();
            }
        }, "quallens-host-presentation").start();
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
        System.out.println(result.startsWith("PASS\n") ? "PASS: " + (result.lines().count() - 2) +
            " displayed page/layout combinations; details " + output.resolve("result.txt") : result);
        check(result.startsWith("PASS\n"), "host presentation failed");
    }
}
