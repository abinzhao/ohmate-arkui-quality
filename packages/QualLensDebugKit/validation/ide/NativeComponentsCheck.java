import io.quallens.ui.*;
import io.quallens.service.QualLensPreferences;
import io.quallens.service.QualityTask;
import io.quallens.service.ExportFileChange;
import io.quallens.service.ResultBundleExporter;
import io.quallens.service.ResultBundleKind;
import javax.swing.*;
import java.awt.*;
import java.awt.event.*;
import java.util.concurrent.atomic.AtomicInteger;

/** 使用真实JBR/Swing控件；不能替代真实宿主IME、读屏和Undo事务验收。 */
public class NativeComponentsCheck {
    static void check(boolean value, String message) { if (!value) throw new AssertionError(message); }
    static void verifyAtomicReportOutput() throws Exception {
        var folder = java.nio.file.Files.createTempDirectory("quallens-report-output-");
        var target = folder.resolve("report.md");
        String oldText = "old".repeat(1000), newText = "new".repeat(1000000);
        try {
            java.nio.file.Files.writeString(target, oldText);
            var failure = new java.util.concurrent.atomic.AtomicReference<Throwable>();
            var writer = new Thread(() -> {
                try { io.quallens.service.ReportOutput.INSTANCE.write(target, newText); }
                catch (Throwable error) { failure.set(error); }
            });
            writer.start();
            while (writer.isAlive()) {
                String observed = java.nio.file.Files.readString(target);
                check(observed.equals(oldText) || observed.equals(newText), "report publication exposes only complete old/new bytes");
            }
            writer.join(); check(failure.get() == null, "report write succeeds");
            check(java.nio.file.Files.readString(target).equals(newText), "published report bytes match");
            try (var children = java.nio.file.Files.list(folder)) {
                check(children.count() == 1, "report temporary file is cleaned");
            }
            var link = folder.resolve("link.md");
            java.nio.file.Files.createSymbolicLink(link, target);
            boolean rejected = false;
            try { io.quallens.service.ReportOutput.INSTANCE.write(link, "wrong"); }
            catch (IllegalArgumentException expected) { rejected = true; }
            check(rejected && java.nio.file.Files.readString(target).equals(newText), "symlink output cannot overwrite another report");
            java.nio.file.Files.delete(link);
        } finally {
            java.nio.file.Files.deleteIfExists(target); java.nio.file.Files.deleteIfExists(folder);
        }
    }
    static void layout(Container root) {
        root.doLayout();
        for (var child : root.getComponents()) if (child instanceof Container container) layout(container);
    }
    static void verifyOfflineSiteExport() throws Exception {
        var folder = java.nio.file.Files.createTempDirectory("quallens-docs-site-");
        var target = folder.resolve("site.zip");
        var site = new com.google.gson.JsonObject();
        site.addProperty("index.html", "<a href=\"component/device.html\">Device</a>");
        site.addProperty("component/device.html", "<h1>Device</h1>");
        site.addProperty("search-index.json", "[]");
        try {
            var output = io.quallens.service.ReportOutput.INSTANCE;
            var export = output.getClass().getMethod("writeSite", java.nio.file.Path.class, com.google.gson.JsonObject.class);
            export.invoke(output, target, site);
            try (var zip = new java.util.zip.ZipFile(target.toFile())) {
                check(zip.size() == 3 && zip.getEntry("component/device.html") != null,
                    "site archive preserves detail paths and only contains this site's files");
            }
            var before = java.nio.file.Files.readAllBytes(target);
            site.addProperty("index.html", "<h1>New site</h1>");
            site.addProperty("../outside.html", "<h1>Invalid path</h1>");
            boolean rejected = false;
            try { export.invoke(output, target, site); }
            catch (java.lang.reflect.InvocationTargetException expected) { rejected = expected.getCause() instanceof IllegalArgumentException; }
            check(rejected && java.util.Arrays.equals(before, java.nio.file.Files.readAllBytes(target)),
                "failed site replacement must preserve the previous archive");
            site.remove("../outside.html"); site.remove("component/device.html");
            export.invoke(output, target, site);
            try (var zip = new java.util.zip.ZipFile(target.toFile())) {
                check(zip.size() == 2 && zip.getEntry("component/device.html") == null, "new site must not retain stale pages");
            }
        } finally {
            java.nio.file.Files.deleteIfExists(target); java.nio.file.Files.delete(folder);
        }
    }
    /** Swing 的 HTMLDocument 会把中文写成数字实体，断言前还原为可读文本。 */
    static String readable(String text) {
        var matcher = java.util.regex.Pattern.compile("&#(\\d+);").matcher(text);
        var decoded = new StringBuffer();
        while (matcher.find())
            matcher.appendReplacement(decoded, java.util.regex.Matcher.quoteReplacement(
                new String(Character.toChars(Integer.parseInt(matcher.group(1))))));
        matcher.appendTail(decoded);
        return decoded.toString();
    }
    static void maybeSnapshot(JComponent component, String name) {
        String directory = System.getenv("QUALLENS_NATIVE_SNAPSHOTS");
        if (directory == null) return;
        try {
            java.awt.image.BufferedImage image = new java.awt.image.BufferedImage(Math.max(1, component.getWidth()),
                Math.max(1, component.getHeight()), java.awt.image.BufferedImage.TYPE_INT_ARGB);
            java.awt.Graphics2D graphics = image.createGraphics(); component.printAll(graphics); graphics.dispose();
            javax.imageio.ImageIO.write(image, "png", java.nio.file.Path.of(directory, name).toFile());
        } catch (java.io.IOException failure) { throw new RuntimeException(failure); }
    }
    static Component named(Container root, String name) {
        for (var child : root.getComponents()) {
            if (name.equals(child.getName())) return child;
            if (child instanceof Container container) { var found = named(container, name); if (found != null) return found; }
        }
        return null;
    }
    static JTextArea firstTextArea(Container root) {
        for (var child : root.getComponents()) {
            if (child instanceof JTextArea area) return area;
            if (child instanceof Container container) { var found = firstTextArea(container); if (found != null) return found; }
        }
        return null;
    }
    static void clickText(JTextArea area) {
        var x = area.getWidth() / 2;
        var y = area.getHeight() / 2;
        area.dispatchEvent(new MouseEvent(area, MouseEvent.MOUSE_PRESSED, System.currentTimeMillis(), 0, x, y, 1, false, MouseEvent.BUTTON1));
        area.dispatchEvent(new MouseEvent(area, MouseEvent.MOUSE_RELEASED, System.currentTimeMillis(), 0, x, y, 1, false, MouseEvent.BUTTON1));
    }
    static JPanel cardPanel(Container root) {
        for (var child : root.getComponents()) {
            if (child instanceof JPanel panel && panel.getLayout() instanceof CardLayout) return panel;
            if (child instanceof Container container) { var found = cardPanel(container); if (found != null) return found; }
        }
        return null;
    }
    static java.awt.image.BufferedImage paint(JComponent component) {
        var size = component.getPreferredSize();
        component.setSize(size);
        component.doLayout();
        var image = new java.awt.image.BufferedImage(Math.max(1, size.width), Math.max(1, size.height),
            java.awt.image.BufferedImage.TYPE_INT_ARGB);
        var graphics = image.createGraphics();
        try { component.paint(graphics); } finally { graphics.dispose(); }
        return image;
    }
    static int[] iconPixels(Icon icon, int scale) {
        int size = (icon.getIconWidth() + 8) * scale;
        var image = new java.awt.image.BufferedImage(size, size, java.awt.image.BufferedImage.TYPE_INT_ARGB);
        var graphics = image.createGraphics();
        try {
            graphics.scale(scale, scale);
            icon.paintIcon(null, graphics, 3, 4);
        } finally { graphics.dispose(); }
        return image.getRGB(0, 0, size, size, null, 0, size);
    }
    static void verifyTintedIconPaint() {
        var icon = WorkbenchIcons.INSTANCE.get("arrow-up", 16, Color.RED);
        var target = new java.awt.image.BufferedImage(128, 128, java.awt.image.BufferedImage.TYPE_INT_ARGB);
        var screen = target.createGraphics();
        try {
            screen.scale(2, 2);
            for (int i = 0; i < 32; i++) icon.paintIcon(null, screen, 0, 0);
            var counters = java.lang.management.ManagementFactory.getThreadMXBean();
            if (counters instanceof com.sun.management.ThreadMXBean jbr && jbr.isThreadAllocatedMemoryEnabled()) {
                long edt = Thread.currentThread().threadId(), before = jbr.getThreadAllocatedBytes(edt);
                for (int i = 0; i < 256; i++) icon.paintIcon(null, screen, 0, 0);
                long allocated = jbr.getThreadAllocatedBytes(edt) - before;
                check(allocated < 512L * 1024, "repainting one HiDPI icon allocates " + allocated + " bytes on EDT");
                System.out.println("HiDPI icon allocations (256 draws): " + allocated + " bytes");
            }
        } finally { screen.dispose(); }

        String highContrast = "quallens.highContrast";
        var original = UIManager.get(highContrast);
        var tone = WorkbenchTokens.INSTANCE.getHeaderIcon();
        var themed = WorkbenchIcons.INSTANCE.get("arrow-up", 16, tone);
        try {
            UIManager.put(highContrast, false);
            var normal = iconPixels(themed, 2);
            UIManager.put(highContrast, true);
            var fresh = WorkbenchIcons.INSTANCE.get("arrow-up", 16, tone);
            var contrast = iconPixels(themed, 2);
            check(!java.util.Arrays.equals(normal, contrast), "cached icon follows the active theme color");
            check(java.util.Arrays.equals(contrast, iconPixels(fresh, 2)), "theme change renders the same pixels as a fresh icon");
            var scaled = iconPixels(themed, 1);
            check(java.util.Arrays.equals(scaled, iconPixels(WorkbenchIcons.INSTANCE.get("arrow-up", 16, tone), 1)),
                "changing displays renders the same pixels as a fresh icon at the new scale");
        } finally { UIManager.put(highContrast, original); }
    }
    static int countNamed(Container root, String name) {
        int count = 0;
        for (var child : root.getComponents()) {
            if (name.equals(child.getName())) count++;
            if (child instanceof Container nested) count += countNamed(nested, name);
        }
        return count;
    }
    static boolean hasVisiblePixels(java.awt.image.BufferedImage image) {
        for (int y = 0; y < image.getHeight(); y += Math.max(1, image.getHeight() / 24))
            for (int x = 0; x < image.getWidth(); x += Math.max(1, image.getWidth() / 24))
                if ((image.getRGB(x, y) >>> 24) != 0) return true;
        return false;
    }
    static double luminance(Color color) {
        double[] channels = {color.getRed() / 255.0, color.getGreen() / 255.0, color.getBlue() / 255.0};
        for (int index = 0; index < channels.length; index++)
            channels[index] = channels[index] <= 0.04045 ? channels[index] / 12.92 : Math.pow((channels[index] + 0.055) / 1.055, 2.4);
        return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    }
    static double contrast(Color first, Color second) {
        double left = luminance(first), right = luminance(second);
        return (Math.max(left, right) + 0.05) / (Math.min(left, right) + 0.05);
    }
    static AbstractButton firstButton(Container root) {
        for (var child : root.getComponents()) {
            if (child instanceof AbstractButton button && button.isVisible()) return button;
            if (child instanceof Container container) {
                var found = firstButton(container);
                if (found != null) return found;
            }
        }
        return null;
    }
    static AbstractButton firstFocusableButton(Container root) {
        for (var child : root.getComponents()) {
            if (child instanceof AbstractButton button && button.isVisible() && button.isFocusable()) return button;
            if (child instanceof Container container) {
                var found = firstFocusableButton(container);
                if (found != null) return found;
            }
        }
        return null;
    }
    static java.nio.file.Path temporaryBundleRoot() {
        try { return java.nio.file.Files.createTempDirectory("quallens-native-bundle-"); }
        catch (java.io.IOException error) { throw new RuntimeException(error); }
    }
    static void deleteTree(java.nio.file.Path root) {
        try (var paths = java.nio.file.Files.walk(root)) {
            paths.sorted(java.util.Comparator.reverseOrder()).forEach(path -> path.toFile().delete());
        } catch (java.io.IOException error) { throw new RuntimeException(error); }
    }
    static void createDirectory(java.nio.file.Path path) {
        try { java.nio.file.Files.createDirectories(path); }
        catch (java.io.IOException error) { throw new RuntimeException(error); }
    }
    static void writeBytes(java.nio.file.Path path, byte[] bytes) {
        try { java.nio.file.Files.write(path, bytes); }
        catch (java.io.IOException error) { throw new RuntimeException(error); }
    }
    static long fileSize(java.nio.file.Path path) {
        try { return java.nio.file.Files.size(path); }
        catch (java.io.IOException error) { throw new RuntimeException(error); }
    }
    /** 由目标控件反查所在页签并选中；设置页不再暴露按分区 id 定位的公开方法。 */
    static void selectSection(Container root, String componentName) {
        var found = named(root, "quallens.settings-tabs");
        check(found instanceof JTabbedPane, "settings tabs missing");
        var pane = (JTabbedPane) found;
        for (int index = 0; index < pane.getTabCount(); index++) {
            var view = pane.getComponentAt(index);
            if (view instanceof Container container && named(container, componentName) != null) {
                pane.setSelectedIndex(index);
                return;
            }
        }
        throw new AssertionError("settings section not found: " + componentName);
    }
    static void verifyRecentReportLayout(TaskHomePanel home, int width, float scale, String theme) {
        var title = named(home, "quallens.home-recent-title");
        check(title instanceof JLabel, "recent reports use a single-line title label at " + width + "/" + scale);
        var label = (JLabel) title;
        check(label.getWidth() >= label.getFontMetrics(label.getFont()).stringWidth(label.getText()),
            "recent report title is not wrapped or clipped at " + width + "/" + scale);
        var row = (JButton) named(home, "quallens.home-report-recent-scan-1");
        var text = (Container) ((BorderLayout) row.getLayout()).getLayoutComponent(BorderLayout.CENTER);
        for (var child : text.getComponents()) {
            if (!(child instanceof JTextArea line)) continue;
            try {
                var end = line.modelToView2D(line.getDocument().getLength());
                var bounds = SwingUtilities.convertRectangle(line, new Rectangle(0, 0, line.getWidth(), line.getHeight()), row);
                check(line.getWidth() > 0 && end != null && end.getMaxY() <= line.getHeight() &&
                    bounds.y + bounds.height <= row.getHeight() - row.getInsets().bottom,
                    "recent report text clipped at " + width + "/" + scale + "/" + theme +
                        ": " + line.getText() + ", row=" + row.getHeight() + ", text=" + bounds + ", end=" + end);
            } catch (javax.swing.text.BadLocationException failure) { throw new AssertionError(failure); }
        }
    }
    static void verifyHomeFileContext(TaskHomePanel home, JFrame frame, QualityTask task, int width) {
        String file = "ResourceLabExamples.ets";
        var context = (JPanel) named(home, "quallens.home-context-row");
        var copy = (Container) ((BorderLayout) context.getLayout()).getLayoutComponent(BorderLayout.CENTER);
        var meta = (JTextArea) copy.getComponent(1);
        home.update(file, file, "", "ready", java.util.List.of(task));
        frame.validate();
        layout(home);
        check(!meta.isVisible(), "module fallback repeats the filename at " + width);
        var title = (JLabel) named(home, "quallens.home-project");
        check(file.equals(title.getToolTipText()) && file.equals(title.getAccessibleContext().getAccessibleName()),
            "the complete filename must survive clipping");
        String shown = title.getText();
        var metrics = title.getFontMetrics(title.getFont());
        check(!shown.isBlank() && metrics.stringWidth(shown) <= title.getWidth(), "single-line title fits at " + width);
        if (metrics.stringWidth(file) > title.getWidth()) {
            check(shown.matches("(Resource(Lab)?)?…\\.ets"), "keep identifier word boundaries and extension: " +
                shown + " at viewport " + width + ", title " + title.getWidth() + ", font " + title.getFont().getSize2D() +
                ", row " + context.getWidth() + ", status " + named(home, "quallens.home-ready").getWidth());
        } else check(shown.equals(file), "title should expand back to its full name");
        var primary = (JButton) named(home, "quallens.home-check-current");
        var viewport = ((JScrollPane) named(home, "quallens.home-scroll")).getViewport();
        check(primary.isEnabled() && viewport.getViewRect().contains(
            SwingUtilities.convertRectangle(primary.getParent(), primary.getBounds(), viewport.getView())),
            "the primary action remains reachable on the first screen at " + width);
        home.update(file, "entry/src/" + file, "API 26", "ready", java.util.List.of(task));
        check(meta.isVisible() && meta.getText().equals("entry/src · API 26"), "retain only additional path and SDK info");
        String unbroken = "componentwithaverylongunbrokenidentifierforthenarrowtoolwindow.ets";
        home.update(unbroken, unbroken, "", "ready", java.util.List.of(task));
        frame.validate();
        layout(home);
        String shortName = title.getText();
        check(shortName.startsWith("c") && shortName.endsWith(".ets") && metrics.stringWidth(shortName) <= title.getWidth(),
            "an identifier without word boundaries must retain an identifiable prefix: " + shortName);
    }
    public static void main(String[] args) throws Exception {
        if (java.util.Arrays.equals(args, new String[]{"--icons-only"})) {
            SwingUtilities.invokeAndWait(NativeComponentsCheck::verifyTintedIconPaint);
            return;
        }
        boolean recentOnly = java.util.Arrays.equals(args, new String[]{"--recent-reports-only"});
        if (!recentOnly) {
            verifyAtomicReportOutput();
            verifyOfflineSiteExport();
        }
        Thread.setDefaultUncaughtExceptionHandler((thread, failure) -> {
            failure.printStackTrace(); System.exit(1);
        });
        SwingUtilities.invokeAndWait(() -> {
            if (!recentOnly) verifyTintedIconPaint();
            var chosen = new AtomicInteger();
            var opened = new AtomicInteger();
            var home = new TaskHomePanel(command -> { chosen.incrementAndGet(); return kotlin.Unit.INSTANCE; },
                task -> { opened.incrementAndGet(); return kotlin.Unit.INSTANCE; });
            var recentRun = com.google.gson.JsonParser.parseString("{\"runId\":\"recent-scan-1\",\"taskType\":\"scan\",\"status\":\"completed\"," +
                "\"startedAt\":\"2026-11-08T10:00:00+08:00\",\"finishedAt\":\"2026-11-08T10:02:00+08:00\",\"scope\":[\"a\"],\"missing\":[]," +
                "\"findings\":[{},{}],\"evidence\":[],\"environment\":{}}").getAsJsonObject();
            var recentTask = new io.quallens.service.QualityTask("scan", false, "scan", false);
            recentTask.setStatus("completed"); recentTask.setResult(recentRun);
            home.update("QualLensDebugKit", "entry", "API 26", "ready", java.util.List.of(recentTask));
            if (recentOnly) {
                var font = UIManager.getFont("Label.font");
                // 使用与完整布局测试相同的原生 peer，确保滚动区取得真实 viewport 宽度。
                var frame = new JFrame("QualLens Recent Reports");
                try {
                    frame.setContentPane(home);
                    frame.pack();
                    for (float scale : new float[]{1f, 1.25f, 1.5f}) for (int width : new int[]{260, 460, 920}) {
                        com.intellij.ui.scale.JBUIScale.setUserScaleFactor(scale);
                        UIManager.put("Label.font", font.deriveFont(font.getSize2D() * scale));
                        SwingUtilities.updateComponentTreeUI(home);
                        frame.setSize(width, 860);
                        frame.validate();
                        layout(home);
                        verifyRecentReportLayout(home, width, scale, "default");
                        verifyHomeFileContext(home, frame, recentTask, width);
                    }
                } finally {
                    frame.dispose();
                }
                System.out.println("PASS: recent report layout (3 widths × 3 font scales)");
                return;
            }
            check("QualLensDebugKit".equals(((JComponent) named(home, "quallens.home-project")).getToolTipText()), "home shows the project name");
            check(named(home, "quallens.home-report-recent-scan-1") instanceof AbstractButton, "home shows recent report rows");
            // 设计审阅与 UI 设计是两个独立入口。
            for (String name : new String[]{"quallens.home-check", "quallens.home-fault", "quallens.home-docs", "quallens.home-design-review", "quallens.home-ui-design", "quallens.home-runtime", "quallens.home-appgallery", "quallens.home-preflight"})
                check(named(home, name) instanceof AbstractButton, "home task entry missing: " + name);
            check(named(home, "quallens.home-scroll") instanceof JScrollPane, "home keeps one scrollable content column");
            check(named(home, "quallens.home-host-hint") != null, "home explains host-owned header and task lifetime");
            check(TaskCommand.Companion.parse("/design-preview").getAction().equals("design-preview"),
                "/design-preview maps to design review");
            var designCommand = TaskCommand.Companion.parse("/design 为门店店长设计设备管理首页，展示在线状态、告警和处理入口。");
            check(designCommand.getAction().equals("design") && designCommand.getPrompt().contains("设备管理首页"),
                "/design maps to UI design conversation with the requirement");
            var incompleteDesign = new DesignComposerOptions("sea-blue", "system", "native",
                new java.util.ArrayList<>(java.util.List.of("phone")), "auto", "auto", "zh-CN", null, null, null);
            check(!DesignBriefGuide.INSTANCE.missing("设计一个登录页", incompleteDesign).isEmpty(),
                "incomplete UI design requirements are rejected before generation");
            check(DesignBriefGuide.INSTANCE.missing("为门店店长设计设备管理首页，展示在线状态、告警和处理入口。", incompleteDesign).isEmpty(),
                "complete UI design requirements pass the preflight");
            var assetsForm = new AssetsFormPanel(input -> kotlin.Unit.INSTANCE,
                (device, done) -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE);
            check(named(assetsForm, "quallens.assets-shots") instanceof JTextArea, "release assets form exposes screenshot paths");
            check(named(assetsForm, "quallens.assets-logo") instanceof JTextField, "release assets form exposes the project logo path");
            check(named(assetsForm, "quallens.assets-start") instanceof AbstractButton, "release assets form exposes one primary action");
            String longPaletteToken = "brand_primary_" + "very_long_theme_identifier_".repeat(6) + "suffix";
            var designRun = com.google.gson.JsonParser.parseString("{\"taskType\":\"design-review\",\"status\":\"completed\",\"data\":{" +
                "\"summary\":\"设计审阅 · 1 个页面 · 2 个颜色 Token · 1 项发现\",\"html\":\"<html><body>review</body></html>\",\"profile\":{\"product\":\"Demo\"," +
                "\"devices\":[\"phone\"],\"pages\":[{\"title\":\"Index\",\"route\":\"pages/Index\",\"components\":[\"Text\"]}]," +
                "\"visualSystem\":{\"accent\":\"#4F7CFF\",\"colors\":[{\"name\":\"brand_primary\",\"value\":\"#4F7CFF\"}]}}," +
                "\"theme\":{\"baseColors\":2,\"darkColors\":1,\"semanticRoles\":[{\"role\":\"brand\",\"token\":\"" + longPaletteToken + "\",\"value\":\"#4F7CFF\",\"status\":\"checked\"}]}," +
                "\"audit\":{\"findings\":[{\"ruleId\":\"DESIGN-HARDCODED-COLOR\",\"severity\":\"medium\",\"message\":\"源码硬编码颜色\",\"file\":\"Index.ets\",\"suggestion\":\"改用语义颜色\"}]," +
                "\"groups\":[{\"ruleId\":\"DESIGN-HARDCODED-COLOR\",\"title\":\"源码硬编码颜色\",\"severity\":\"medium\",\"count\":2,\"impact\":\"主题切换漂移\",\"suggestion\":\"改用语义颜色\",\"verification\":\"检查深浅色\",\"files\":[\"Index.ets\"],\"h7Rules\":[\"H7-D02\"]}]," +
                "\"recommendations\":[{\"priority\":\"P1\",\"title\":\"源码硬编码颜色 · 2 处\",\"detail\":\"影响主题切换\",\"verification\":\"检查深浅色\"}]," +
                "\"coverage\":[{\"id\":\"DESIGN-HARDCODED-COLOR\",\"title\":\"源码硬编码颜色\",\"status\":\"checked\",\"checkedFiles\":1,\"findingCount\":2}]," +
                "\"summary\":{\"high\":0,\"medium\":2,\"low\":0},\"missing\":[],\"dimensions\":[]}}}").getAsJsonObject();
            var repeated = new java.util.concurrent.atomic.AtomicReference<com.google.gson.JsonObject>();
            var designResult = new DesignReviewPanel(() -> kotlin.Unit.INSTANCE, run -> kotlin.Unit.INSTANCE,
                () -> kotlin.Unit.INSTANCE, finding -> kotlin.Unit.INSTANCE, run -> { repeated.set(run); return kotlin.Unit.INSTANCE; });
            designResult.setReport(null, new ReportView(designRun, java.util.List.of(), "", java.util.List.of()));
            var repeat = (AbstractButton) named(designResult, "quallens.design-review-repeat");
            check(!repeat.isEnabled(), "legacy review cannot compare without a recorded scope");
            designRun.addProperty("runId", "previous-review");
            var designData = designRun.getAsJsonObject("data");
            designData.addProperty("comparisonEligible", true);
            designData.add("reviewOptions", new com.google.gson.JsonObject());
            designData.getAsJsonObject("audit").add("comparison", com.google.gson.JsonParser.parseString(
                "{\"available\":true,\"fresh\":1,\"open\":2,\"absent\":3}"));
            designResult.setReport(null, new ReportView(designRun, java.util.List.of(), "", java.util.List.of()));
            check(repeat.isEnabled(), "complete review can be rerun");
            repeat.doClick(0);
            check(repeated.get() == designRun, "rerun receives the selected review");
            check(((JTextArea) named(designResult, "quallens.design-review-comparison")).getText().contains("3"),
                "rerun displays the not-detected count");
            check(named(designResult, "quallens.design-review-summary") instanceof JTextArea, "design review exposes a report summary");
            check(named(designResult, "quallens.design-review-palette") instanceof JComponent, "design review exposes a palette view");
            check(hasVisiblePixels(paint((JComponent) named(designResult, "quallens.design-review-palette"))),
                "design review palette paints visible content");
            var roleToken = named(designResult, "quallens.design-review-role-token-0");
            var roleStatus = named(designResult, "quallens.design-review-role-status-0");
            check(roleToken instanceof JTextArea && ((JTextArea) roleToken).getText().equals(longPaletteToken) &&
                roleToken.isFocusable(), "palette token is fully readable and selectable without painted text");
            check(roleStatus instanceof JTextArea && roleToken.getParent() == roleStatus.getParent() &&
                java.util.Arrays.asList(roleToken.getParent().getComponents()).indexOf(roleToken) <
                java.util.Arrays.asList(roleToken.getParent().getComponents()).indexOf(roleStatus),
                "role status occupies a separate row after the token");
            check(named(designResult, "quallens.design-review-group-detail-0") instanceof JTextArea &&
                ((JTextArea) named(designResult, "quallens.design-review-group-detail-0")).getText().contains("H7-D02"),
                "design review exposes grouped findings with H7 evidence");
            var severityFilter = (JComboBox<?>) named(designResult, "quallens.design-review-severity");
            severityFilter.setSelectedIndex(1);
            check(named(designResult, "quallens.design-review-group-detail-0") == null,
                "high-only design filter hides medium findings");
            severityFilter.setSelectedIndex(2);
            check(named(designResult, "quallens.design-review-group-detail-0") instanceof JTextArea details &&
                details.getText().contains("H7-D02"),
                "medium-only design filter restores the matching rule");
            var completeReview = designRun.deepCopy();
            completeReview.addProperty("runId", "seventeen-groups");
            var expandedAudit = completeReview.getAsJsonObject("data").getAsJsonObject("audit");
            var expandedGroups = expandedAudit.getAsJsonArray("groups");
            var expandedFindings = expandedAudit.getAsJsonArray("findings");
            for (int idx = 1; idx < 17; idx++) {
                var group = expandedGroups.get(0).getAsJsonObject().deepCopy();
                group.addProperty("ruleId", "DESIGN-" + idx);
                expandedGroups.add(group);
                var item = expandedFindings.get(0).getAsJsonObject().deepCopy();
                item.addProperty("ruleId", "DESIGN-" + idx);
                expandedFindings.add(item);
            }
            designResult.setReport(null, new ReportView(completeReview, java.util.List.of(), "", java.util.List.of()));
            check(named(designResult, "quallens.design-review-group-16") != null, "all 17 review groups are reachable");
            designResult.setReport(null, new ReportView(designRun, java.util.List.of(), "", java.util.List.of()));
            check(((JComboBox<?>) named(designResult, "quallens.design-review-severity")).getSelectedIndex() == 2,
                "returning to the review preserves the severity filter");
            var assetsRun = com.google.gson.JsonParser.parseString("{\"taskType\":\"assets\",\"status\":\"completed\",\"data\":{" +
                "\"summary\":\"发布素材 · 1 个版本\",\"html\":\"<html><body>poster</body></html>\",\"spec\":{\"title\":\"Demo\"," +
                "\"subtitle\":\"Local evidence\",\"brand\":{\"accent\":\"#4F7CFF\"},\"logo\":{\"dataUri\":\"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=\"}}," +
                "\"variants\":[{\"id\":\"phone-light\"," +
                "\"fileName\":\"poster.svg\",\"width\":1080,\"height\":1920,\"theme\":\"light\"}]," +
                "\"validation\":{\"dimensions\":\"passed\",\"shotFormat\":\"passed\"}}}").getAsJsonObject();
            var assetsResult = new AssetsResultPanel(() -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE,
                java.nio.file.Path.of(".").toAbsolutePath().toString());
            assetsResult.setReport(null, new ReportView(assetsRun, java.util.List.of(), "", java.util.List.of()));
            check(named(assetsResult, "quallens.assets-preview") instanceof JComponent, "release assets result exposes the native poster board");
            check(named(assetsResult, "quallens.assets-preview").getPreferredSize().height > 0, "poster board has measurable content");
            check(hasVisiblePixels(paint((JComponent) named(assetsResult, "quallens.assets-preview"))),
                "poster board paints visible native content with an embedded logo");
            var draftAssets = assetsRun.deepCopy();
            draftAssets.addProperty("status", "incomplete");
            draftAssets.getAsJsonObject("data").getAsJsonObject("validation").add("screenshotCoverage",
                com.google.gson.JsonParser.parseString("{\"current\":1,\"minimum\":3,\"remaining\":2}"));
            assetsResult.setReport(null, new ReportView(draftAssets, java.util.List.of(), "", java.util.List.of()));
            check(named(assetsResult, "quallens.assets-readiness").isVisible(), "incomplete preview shows a visible draft state");
            var gapText = ((javax.swing.text.JTextComponent) named(assetsResult, "quallens.assets-screenshot-gap")).getText();
            check(gapText.contains("还缺 2 张") || gapText.contains("Add 2 more"), "one screenshot explicitly reports two more needed");
            var draftMeta = ((javax.swing.text.JTextComponent) named(assetsResult, "quallens.assets-meta")).getText();
            check(!draftMeta.contains("passed") && !draftMeta.contains("通过"), "partial preview suppresses passing format and dimension badges");
            var oldValidation = draftAssets.getAsJsonObject("data").getAsJsonObject("validation");
            oldValidation.remove("screenshotCoverage");
            oldValidation.add("missing", com.google.gson.JsonParser.parseString("[\"AppGallery 每设备至少 3 张不同内容截图，当前 1 张\"]"));
            assetsResult.setReport(null, new ReportView(draftAssets, java.util.List.of(), "", java.util.List.of()));
            gapText = ((javax.swing.text.JTextComponent) named(assetsResult, "quallens.assets-screenshot-gap")).getText();
            check(gapText.contains("还缺 2 张") || gapText.contains("Add 2 more"), "older archives report the same screenshot gap");
            assetsResult.setReport(null, new ReportView(assetsRun, java.util.List.of(), "", java.util.List.of()));
            check(!named(assetsResult, "quallens.assets-readiness").isVisible(), "regeneration clears stale draft state");
            var bundleRoot = temporaryBundleRoot();
            try {
                var designArtifacts = bundleRoot.resolve(".quallens/artifacts/design-review/design-review-1");
                createDirectory(designArtifacts);
                var reviewFiles = new String[]{"design-review.html", "design-review.md", "design-review.json"};
                var designArtifactArray = new com.google.gson.JsonArray();
                for (var reviewFile : reviewFiles) {
                    var reviewBytes = ("review:" + reviewFile).getBytes(java.nio.charset.StandardCharsets.UTF_8);
                    writeBytes(designArtifacts.resolve(reviewFile), reviewBytes);
                    var reviewArtifact = new com.google.gson.JsonObject();
                    reviewArtifact.addProperty("id", "artifact-" + reviewFile);
                    reviewArtifact.addProperty("role", reviewFile.endsWith(".html") ? "html" : reviewFile.endsWith(".md") ? "markdown" : "json");
                    reviewArtifact.addProperty("name", reviewFile);
                    reviewArtifact.addProperty("path", ".quallens/artifacts/design-review/design-review-1/" + reviewFile);
                    reviewArtifact.addProperty("contentType", reviewFile.endsWith(".html") ? "text/html" : "text/plain");
                    reviewArtifact.addProperty("contentHash", io.quallens.bridge.Protocol.INSTANCE.hash(reviewBytes));
                    reviewArtifact.addProperty("bytes", reviewBytes.length);
                    designArtifactArray.add(reviewArtifact);
                }
                var bundleRun = new com.google.gson.JsonObject();
                bundleRun.addProperty("runId", "design-review-1"); bundleRun.addProperty("taskType", "design-review"); bundleRun.addProperty("status", "completed");
                bundleRun.add("data", new com.google.gson.JsonObject());
                bundleRun.getAsJsonObject("data").add("artifacts", designArtifactArray);
                check(ResultBundleExporter.INSTANCE.expectedFiles(bundleRun, ResultBundleKind.DESIGN_REVIEW).size() == 3,
                    "design review bundle advertises three report files");
                var bundle = ResultBundleExporter.INSTANCE.export(bundleRun, bundleRoot, ResultBundleKind.DESIGN_REVIEW, bundleRoot);
                check(bundle.getFiles().size() == 3 && java.nio.file.Files.isRegularFile(bundle.getDirectory().resolve("design-review.html")),
                    "design review bundle writes HTML, Markdown and JSON into one run directory");
                var artifactDirectory = bundleRoot.resolve(".quallens/artifacts/assets/assets-bundle-1");
                createDirectory(artifactDirectory);
                var svgBytes = "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"8\" height=\"8\"><rect width=\"8\" height=\"8\" fill=\"#4F7CFF\"/></svg>"
                    .getBytes(java.nio.charset.StandardCharsets.UTF_8);
                var htmlBytes = "<html><body>variant</body></html>".getBytes(java.nio.charset.StandardCharsets.UTF_8);
                writeBytes(artifactDirectory.resolve("promo-1x1-light.svg"), svgBytes);
                writeBytes(artifactDirectory.resolve("promo-1x1-light.html"), htmlBytes);
                var svgArtifact = new com.google.gson.JsonObject();
                svgArtifact.addProperty("id", "artifact-svg"); svgArtifact.addProperty("role", "svg");
                svgArtifact.addProperty("name", "promo-1x1-light.svg"); svgArtifact.addProperty("path", ".quallens/artifacts/assets/assets-bundle-1/promo-1x1-light.svg");
                svgArtifact.addProperty("contentType", "image/svg+xml"); svgArtifact.addProperty("contentHash", io.quallens.bridge.Protocol.INSTANCE.hash(svgBytes));
                svgArtifact.addProperty("bytes", svgBytes.length); svgArtifact.addProperty("variantId", "1x1-light");
                var htmlArtifact = new com.google.gson.JsonObject();
                htmlArtifact.addProperty("id", "artifact-html"); htmlArtifact.addProperty("role", "html");
                htmlArtifact.addProperty("name", "promo-1x1-light.html"); htmlArtifact.addProperty("path", ".quallens/artifacts/assets/assets-bundle-1/promo-1x1-light.html");
                htmlArtifact.addProperty("contentType", "text/html"); htmlArtifact.addProperty("contentHash", io.quallens.bridge.Protocol.INSTANCE.hash(htmlBytes));
                htmlArtifact.addProperty("bytes", htmlBytes.length); htmlArtifact.addProperty("variantId", "1x1-light");
                var posterData = new com.google.gson.JsonObject();
                posterData.addProperty("manifest", "{}"); posterData.addProperty("markdown", "# Poster");
                posterData.addProperty("html", "<html></html>"); posterData.addProperty("json", "{}");
                var overviewBytes = ("<html><body>" + new String(svgBytes, java.nio.charset.StandardCharsets.UTF_8) + "</body></html>")
                    .getBytes(java.nio.charset.StandardCharsets.UTF_8);
                writeBytes(artifactDirectory.resolve("poster.html"), overviewBytes);
                var overviewArtifact = htmlArtifact.deepCopy();
                overviewArtifact.remove("variantId");
                overviewArtifact.addProperty("id", "artifact-overview");
                overviewArtifact.addProperty("name", "poster.html");
                overviewArtifact.addProperty("path", ".quallens/artifacts/assets/assets-bundle-1/poster.html");
                overviewArtifact.addProperty("contentHash", io.quallens.bridge.Protocol.INSTANCE.hash(overviewBytes));
                overviewArtifact.addProperty("bytes", overviewBytes.length);
                var posterArtifacts = new com.google.gson.JsonArray();
                posterArtifacts.add(overviewArtifact); posterData.add("artifacts", posterArtifacts);
                var posterVariant = new com.google.gson.JsonObject();
                posterVariant.addProperty("id", "1x1-light"); posterVariant.addProperty("fileName", "promo-1x1-light.svg");
                posterVariant.addProperty("width", 8); posterVariant.addProperty("height", 8); posterVariant.addProperty("theme", "light");
                posterVariant.add("artifact", svgArtifact); posterVariant.add("htmlArtifact", htmlArtifact);
                var posterVariants = new com.google.gson.JsonArray(); posterVariants.add(posterVariant); posterData.add("variants", posterVariants);
                var posterRun = new com.google.gson.JsonObject();
                posterRun.addProperty("runId", "assets-bundle-1"); posterRun.addProperty("taskType", "assets");
                posterRun.addProperty("status", "completed"); posterRun.add("data", posterData);
                var posterFiles = ResultBundleExporter.INSTANCE.expectedFiles(posterRun, ResultBundleKind.ASSETS);
                check(posterFiles.containsAll(java.util.List.of("poster-manifest.json", "poster.md", "poster.html", "poster-spec.json",
                    "promo-1x1-light.svg", "promo-1x1-light.html", "promo-1x1-light.png")), "asset bundle advertises all derived files");
                var posterBundle = ResultBundleExporter.INSTANCE.export(posterRun, bundleRoot, ResultBundleKind.ASSETS, bundleRoot);
                try {
                    check(java.util.Arrays.equals(java.nio.file.Files.readAllBytes(posterBundle.getDirectory().resolve("poster.html")),
                        overviewBytes), "overview export copies managed artwork instead of the lightweight result summary");
                } catch (java.io.IOException failure) { throw new java.io.UncheckedIOException(failure); }
                check(java.nio.file.Files.isRegularFile(posterBundle.getDirectory().resolve("promo-1x1-light.svg")) &&
                    java.nio.file.Files.isRegularFile(posterBundle.getDirectory().resolve("promo-1x1-light.html")),
                    "asset bundle writes variant SVG and standalone HTML");
                var selectionRoot = temporaryBundleRoot();
                var cancelRoot = temporaryBundleRoot();
                try {
                    var progressCalls = new java.util.concurrent.atomic.AtomicInteger();
                    var selected = ResultBundleExporter.INSTANCE.export(posterRun, selectionRoot, ResultBundleKind.ASSETS,
                        bundleRoot, java.util.Set.of("promo-1x1-light.svg", "promo-1x1-light.html"), () -> false,
                        (done, total, name) -> { progressCalls.incrementAndGet(); return kotlin.Unit.INSTANCE; });
                    check(selected.getFiles().size() == 2 && progressCalls.get() == 2 &&
                        java.nio.file.Files.isRegularFile(selected.getDirectory().resolve("promo-1x1-light.svg")) &&
                        !java.nio.file.Files.exists(selected.getDirectory().resolve("poster-manifest.json")),
                        "asset bundle supports per-file selection and progress");
                    var preview = ResultBundleExporter.INSTANCE.preview(posterRun, selectionRoot, ResultBundleKind.ASSETS, bundleRoot);
                    check(preview.stream().anyMatch(item -> item.getName().equals("promo-1x1-light.svg") &&
                        item.getChange() == ExportFileChange.SAME), "asset bundle preview identifies unchanged files");
                    var cancelled = false;
                    try {
                        ResultBundleExporter.INSTANCE.export(posterRun, cancelRoot, ResultBundleKind.ASSETS, bundleRoot,
                            java.util.Set.of("promo-1x1-light.svg"), () -> true);
                    } catch (Exception expected) { cancelled = expected instanceof InterruptedException ||
                        expected.getCause() instanceof InterruptedException; }
                    check(cancelled, "asset bundle cancellation reaches the writer");
                } finally { deleteTree(selectionRoot); deleteTree(cancelRoot); }
                if (System.getProperty("os.name").toLowerCase().contains("mac"))
                    check(posterBundle.getMissing().isEmpty() && java.nio.file.Files.isRegularFile(posterBundle.getDirectory().resolve("promo-1x1-light.png")),
                        "macOS bundle export rasterizes PNG through sips");
                var zip = ResultBundleExporter.INSTANCE.zip(posterBundle.getDirectory(),
                    bundleRoot.resolve(posterBundle.getDirectory().getFileName().toString() + ".zip"));
                check(java.nio.file.Files.isRegularFile(zip) && fileSize(zip) > 0,
                    "asset bundle can be archived as a portable ZIP");
            } finally { deleteTree(bundleRoot); }
            var docs = new DocsPanel(() -> kotlin.Unit.INSTANCE, run -> kotlin.Unit.INSTANCE,
                (run, id) -> kotlin.Unit.INSTANCE, run -> kotlin.Unit.INSTANCE, text -> kotlin.Unit.INSTANCE,
                (run, id) -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE);
            check("生成".equals(((JButton) named(docs, "quallens.docs-generate")).getToolTipText()) ||
                "Generate".equals(((JButton) named(docs, "quallens.docs-generate")).getToolTipText()), "empty docs offer Generate");
            var catalogRun = com.google.gson.JsonParser.parseString("{\"taskType\":\"docs\",\"data\":{\"symbols\":[" +
                "{\"id\":\"card\",\"name\":\"Card\",\"kind\":\"component\",\"file\":\"Card.ets\",\"parameters\":[]}," +
                "{\"id\":\"format\",\"name\":\"format\",\"kind\":\"function\",\"file\":\"utils.ets\",\"parameters\":[]}]," +
                "\"examples\":[{\"symbolId\":\"card\",\"status\":\"unverified\",\"text\":\"Card()\"}," +
                "{\"symbolId\":\"format\",\"status\":\"passed\",\"text\":\"format()\"}]}}").getAsJsonObject();
            docs.setReport(null, new ReportView(catalogRun, java.util.List.of(), "", java.util.List.of()));
            check("重新生成".equals(((JButton) named(docs, "quallens.docs-generate")).getToolTipText()) ||
                "Regenerate".equals(((JButton) named(docs, "quallens.docs-generate")).getToolTipText()), "generated docs offer Regenerate");
            check(named(docs, "quallens.docs-preview-card") instanceof JButton &&
                named(docs, "quallens.docs-copy-format") instanceof JButton,
                "component and method rows expose real preview and copy controls");
            check(named(docs, "quallens.docs-description-card") instanceof JLabel &&
                named(docs, "quallens.docs-row-actions-card") instanceof JPanel,
                "row description and right-side action group are present");
            ((JComboBox<?>) named(docs, "quallens.docs-kind-filter")).setSelectedItem("function");
            check(named(docs, "quallens.docs-preview-card") == null &&
                named(docs, "quallens.docs-preview-format") != null, "type filter shows only methods");
            ((JComboBox<?>) named(docs, "quallens.docs-kind-filter")).setSelectedItem("all");
            check(named(docs, "quallens.docs-copy-card") != null, "clearing type filter restores both types");
            var reviewForm = new AppGalleryFormPanel(input -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE);
            check(!reviewForm.getAiReview().isSelected(), "review does not implicitly enable AI");
            reviewForm.getMetadata().setText("../outside.json");
            try { reviewForm.input(); throw new AssertionError("external material accepted"); }
            catch (IllegalArgumentException expected) { }
            reviewForm.getMetadata().setText("review/metadata.json");
            reviewForm.getScreenshots().setText("review/screens\nreview/one.png");
            check(reviewForm.input().getAsJsonArray("screenshots").size() == 2, "material paths remain explicit");
            reviewForm.update(false, false);
            check(!reviewForm.getAiReview().isEnabled(), "unselected model cannot trigger AI review");
            var reviewResult = new AppGalleryResultPanel(row -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE,
                () -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE);
            var riskJson = com.google.gson.JsonParser.parseString(
                "{\"id\":\"privacy-risk\",\"ruleId\":\"AG-PR-02\",\"category\":\"compliance\",\"message\":\"权限缺场景\",\"confidence\":1," +
                "\"compliance\":{\"dimension\":\"privacy\",\"clause\":\"隐私\",\"detector\":\"static\"}}").getAsJsonObject();
            var reviewData = com.google.gson.JsonParser.parseString(
                "{\"findings\":[],\"missing\":[\"人工待补\"],\"data\":{\"disclaimer\":\"仅供预检\",\"summary\":{\"blockers\":1,\"gaps\":1}," +
                "\"ai\":{\"status\":\"disabled\"},\"dimensions\":[],\"checks\":[]}}").getAsJsonObject();
            var riskRow = new FindingRow(riskJson, 1, "entry/module.json5:1");
            reviewResult.setReport(null, new ReportView(reviewData, java.util.List.of(riskRow), "", java.util.List.of()));
            reviewResult.getDimension().setSelectedIndex(5); reviewResult.getDetector().setSelectedIndex(1);
            check(reviewResult.getFindings().getModel().getSize() == 1, "dimension and detector filters retain applicable risk");
            reviewResult.getDimension().setSelectedIndex(1);
            check(reviewResult.getFindings().getModel().getSize() == 0, "other dimension hides privacy risk");
            check(named(reviewResult, "quallens.appgallery-category") instanceof JComboBox,
                "review exposes three result categories");
            var directedData = com.google.gson.JsonParser.parseString(
                "{\"findings\":[],\"missing\":[],\"data\":{\"disclaimer\":\"仅供预检\",\"summary\":{\"triggeredRules\":3}," +
                "\"ai\":{\"status\":\"disabled\"},\"dimensions\":[],\"checks\":[],\"results\":{" +
                "\"compliant\":[{\"checkId\":\"AG-PR-02:declaration\",\"ruleId\":\"AG-PR-02\",\"title\":\"权限声明\"," +
                "\"dimension\":\"privacy\",\"detector\":\"static\",\"certainty\":\"confirmed\",\"reason\":\"权限配置匹配\"," +
                "\"suggestion\":\"继续核验实际使用\",\"evidenceRefs\":[\"module.json5\"],\"findingIds\":[]}]," +
                "\"nonCompliant\":[{\"checkId\":\"AG-PR-04:consent-text\",\"ruleId\":\"AG-PR-04\",\"title\":\"默认同意候选\"," +
                "\"dimension\":\"privacy\",\"detector\":\"heuristic\",\"certainty\":\"candidate\",\"reason\":\"登录即同意\"," +
                "\"suggestion\":\"复核同意操作\",\"evidenceRefs\":[\"Login.ets\"],\"findingIds\":[]}]," +
                "\"missing\":[{\"checkId\":\"AG-UR-07:support-text\",\"ruleId\":\"AG-UR-07\",\"title\":\"客服方式\"," +
                "\"dimension\":\"user-rights\",\"detector\":\"heuristic\",\"certainty\":\"unverified\",\"reason\":\"支付缺少客服线索\"," +
                "\"suggestion\":\"补充客服方式\",\"evidenceRefs\":[\"Pay.ets\"],\"findingIds\":[]}]}}}").getAsJsonObject();
            reviewResult.getDimension().setSelectedIndex(0); reviewResult.getDetector().setSelectedIndex(0);
            reviewResult.setReport(null, new ReportView(directedData, java.util.List.of(), "", java.util.List.of()));
            var reviewCategory = (JComboBox<?>) named(reviewResult, "quallens.appgallery-category");
            check(reviewResult.getFindings().getModel().getSize() == 3, "all triggered items visible");
            reviewCategory.setSelectedIndex(2);
            check(reviewResult.getFindings().getModel().getSize() == 1, "missing category is independent from findings");
            check(((JTextArea) named(reviewResult, "quallens.appgallery-item-detail")).getText().contains("补充客服方式"),
                "selected missing item shows a concrete fix");
            reviewCategory.setSelectedIndex(3);
            check(reviewResult.getFindings().getModel().getSize() == 1, "compliant category retains scoped checks");
            reviewCategory.setSelectedIndex(0);
            reviewResult.getSearch().setText("Pay.ets");
            check(reviewResult.getFindings().getModel().getSize() == 1, "search resolves evidence files");
            reviewResult.getSearch().setText("no-matching-review-item");
            check(reviewResult.getFindings().getModel().getSize() == 0, "search has an explicit empty state");
            reviewResult.getSearch().setText("");
            check(reviewResult.getFindings().getModel().getSize() == 3, "clearing search restores results");
            var missingItems = directedData.getAsJsonObject("data").getAsJsonObject("results").getAsJsonArray("missing");
            var template = missingItems.get(0).getAsJsonObject().deepCopy();
            for (int index = 1; index < 25; index++) {
                var item = template.deepCopy(); item.addProperty("checkId", "review-" + index); missingItems.add(item);
            }
            reviewResult.setReport(null, new ReportView(directedData, java.util.List.of(), "", java.util.List.of()));
            check(reviewResult.getFindings().getModel().getSize() == 12, "long review starts with a scrollable batch");
            check(named(reviewResult, "quallens.appgallery-more") == null, "review list has no extra show-more button");
            reviewResult.setSize(460, 900); layout(reviewResult);
            var findingsScroll = (JScrollPane) named(reviewResult, "quallens.appgallery-findings-scroll");
            findingsScroll.getVerticalScrollBar().setValue(findingsScroll.getVerticalScrollBar().getMaximum());
            check(reviewResult.getFindings().getModel().getSize() == 27, "reaching the list end loads the next batch");
            reviewCategory.setSelectedIndex(2);
            check(reviewResult.getFindings().getModel().getSize() == 12, "changing category resets the batch");
            for (String textName : new String[]{"quallens.appgallery-summary", "quallens.appgallery-item-title", "quallens.appgallery-item-detail"}) {
                var text = (JTextArea) named(reviewResult, textName);
                check(((javax.swing.text.DefaultCaret) text.getCaret()).getUpdatePolicy() ==
                    javax.swing.text.DefaultCaret.NEVER_UPDATE, "report text does not move the viewport automatically");
            }
            missingItems.asList().subList(1, missingItems.size()).clear();
            reviewResult.setReport(null, new ReportView(directedData, java.util.List.of(), "", java.util.List.of()));
            reviewCategory.setSelectedIndex(0);
            var sends = new AtomicInteger(); var stops = new AtomicInteger(); var scopes = new AtomicInteger();
            var composer = new ComposerPanel(() -> { sends.incrementAndGet(); return kotlin.Unit.INSTANCE; },
                (query, done) -> { done.invoke(java.util.List.of()); return kotlin.Unit.INSTANCE; },
                file -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE, model -> kotlin.Unit.INSTANCE,
                () -> { stops.incrementAndGet(); return kotlin.Unit.INSTANCE; },
                anchor -> { scopes.incrementAndGet(); return kotlin.Unit.INSTANCE; }, anchor -> kotlin.Unit.INSTANCE,
                () -> kotlin.Unit.INSTANCE);
            check(named(composer, "quallens.ai") == null,
                "composer exposes one model dropdown without a duplicate status chip");
            var frame = new JFrame("QualLens Native Components");
            var root = new JPanel(new BorderLayout());
            root.setBackground(WorkbenchStyles.INSTANCE.getCanvas());
            // 页面标题与返回由宿主工具窗标题栏承载；内容区不再包含自绘头部。
            root.add(new TaskHomePanel(command -> { composer.choose(command); return kotlin.Unit.INSTANCE; }), BorderLayout.CENTER);
            var composerArea = new JPanel(new BorderLayout());
            composerArea.setBorder(com.intellij.util.ui.JBUI.Borders.empty(8, 12, 10, 12));
            composerArea.add(composer);
            root.add(composerArea, BorderLayout.SOUTH);
            frame.setContentPane(root);
            try {
                // Components are measured in an undisplayed native peer. macOS hover animations
                // require an IDE Application and are exercised by the separate host acceptance.
                frame.pack(); frame.setSize(460, 860); frame.validate(); layout(root);
                var options = new QualLensPreferences.Options();
                composer.update(false, "", options, false, false);
                check(!composer.getSend().isEnabled(), "empty draft cannot send");
                var idleIcon = composer.getSend().getIcon();
                composer.update(false, "", options, false, false);
                check(composer.getSend().getIcon() == idleIcon, "an unchanged composer refresh keeps its rendered icon");
                var command = composer.getCommand();
                command.setFont(command.getFont().deriveFont(command.getFont().getSize2D() * 1.5f));
                command.setText("多行草稿\n".repeat(25));
                frame.setSize(260, 360); frame.validate(); layout(root);
                check(root.getWidth() <= 260 && root.getHeight() <= 360,
                    "short workbench fixture did not enter its requested bounds: " + root.getSize());
                check(composer.getPreferredSize().height <= 180,
                    "large text draft in a short workbench leaves at least half the height for results: " +
                        composer.getPreferredSize().height + ", frame=" + frame.getHeight() + ", root=" + root.getHeight());
                check(composer.getSend().getWidth() > 0 && composer.getModel().getWidth() > 0,
                    "short workbench retains model and send controls");
                command.setFont(command.getFont().deriveFont(command.getFont().getSize2D() / 1.5f));
                command.setText(""); frame.setSize(460, 860); layout(root);
                var placeholder = named(composer, "quallens.placeholder");
                check(placeholder instanceof JLabel && placeholder.isVisible() &&
                    !((JLabel) placeholder).getText().isEmpty(),
                    "empty composer shows its placeholder before any input");
                String composerSnapshots = System.getenv("QUALLENS_NATIVE_SNAPSHOTS");
                if (composerSnapshots != null) {
                    var image = new java.awt.image.BufferedImage(Math.max(1, composer.getWidth()),
                        Math.max(1, composer.getHeight()), java.awt.image.BufferedImage.TYPE_INT_ARGB);
                    var graphics = image.createGraphics(); composer.printAll(graphics); graphics.dispose();
                    try { javax.imageio.ImageIO.write(image, "png", java.nio.file.Path.of(composerSnapshots, "composer-empty.png").toFile()); }
                    catch (java.io.IOException failure) { throw new RuntimeException(failure); }
                }
                command.requestFocus();
                check(placeholder.isVisible(), "empty focused composer keeps its placeholder visible");
                composer.getCommand().setText("用户问题");
                check(!placeholder.isVisible(), "composer hides its placeholder after input");
                composer.choose("/appgallery");
                check(composer.getCommand().getText().equals("用户问题"), "choosing task preserves typed draft");
                check(composer.submissionText().equals("/appgallery 用户问题"), "command chip belongs to draft");
                composer.showError("已有对话在后台运行");
                composer.clearDraft();
                check(!named(composer, "quallens.command-error").isVisible(), "successful draft reset clears obsolete input warnings");
                composer.update(true, "running", options, true, false);
                composer.getCommand().setText("补充要求");
                check(composer.getSend() == composer.getStop(), "send and stop share one action button");
                composer.getCommand().getActionMap().get("quallens.accept").actionPerformed(new ActionEvent(composer, 0, ""));
                check(sends.get() == 1 && stops.get() == 0, "Enter supplements an active agent");
                composer.getSend().doClick(0); check(stops.get() == 1 && sends.get() == 1, "the single action button stops an active task");
                composer.update(true, "waiting", options, true, true);
                check(composer.getSend().isEnabled() && "quallens.stop".equals(composer.getSend().getName()),
                    "pending acknowledgement keeps the stop action available");
                composer.getCommand().getActionMap().get("quallens.accept").actionPerformed(new ActionEvent(composer, 0, ""));
                check(sends.get() == 1, "pending acknowledgement blocks duplicate steering");
                composer.update(true, "scan", options, false, false);
                check(composer.getSend().isEnabled() && "quallens.stop".equals(composer.getSend().getName()),
                    "deterministic task keeps the same stop action");
                composer.getCommand().getActionMap().get("quallens.accept").actionPerformed(new ActionEvent(composer, 0, ""));
                check(sends.get() == 1, "deterministic task does not accept agent steering");
                composer.update(false, "", options, false, false);
                var ime = new java.text.AttributedString("拼音");
                composer.getCommand().dispatchEvent(new InputMethodEvent(composer.getCommand(),
                    InputMethodEvent.INPUT_METHOD_TEXT_CHANGED, ime.getIterator(), 0, null, null));
                composer.getCommand().getActionMap().get("quallens.accept").actionPerformed(new ActionEvent(composer, 0, ""));
                check(sends.get() == 1, "uncommitted IME Enter is not submitted");
                composer.getCommand().dispatchEvent(new InputMethodEvent(composer.getCommand(),
                    InputMethodEvent.INPUT_METHOD_TEXT_CHANGED, null, 0, null, null));
                var shift = composer.getCommand().getInputMap().get(KeyStroke.getKeyStroke(KeyEvent.VK_ENTER, InputEvent.SHIFT_DOWN_MASK));
                check(!"quallens.accept".equals(shift), "Shift+Enter retains native line break action");
                composer.clearDraft();
                composer.showReference("entry/src/main/ets/pages/VeryLongPageName.ets", "文件", "长文件路径");
                composer.getCommand().setText("询问 @同事");
                composer.getCommand().append(" 的事情");
                check("entry/src/main/ets/pages/VeryLongPageName.ets".equals(composer.getSelectedFile()),
                    "unbound mention edits must not remove an explicitly selected file");
                composer.getCommand().setText("核对当前页面的状态与布局");
                options.getModels().add(new QualLensPreferences.ModelOptions("local", "DeepSeek 推理模型 · deepseek-reasoner", "http://127.0.0.1:11434/v1", "local"));
                options.setActiveModelId("local");
                composer.update(false, "", options, false, false);
                var baseFont = UIManager.getFont("Label.font");
                for (boolean dark : new boolean[]{false, true}) for (float scale : new float[]{1f, 1.25f, 1.5f}) for (int width : new int[]{260, 460, 920}) {
                    com.intellij.ui.JBColor.setDark(dark);
                    com.intellij.ui.scale.JBUIScale.setUserScaleFactor(scale);
                    UIManager.put("Label.font", baseFont.deriveFont(baseFont.getSize2D() * scale));
                    SwingUtilities.updateComponentTreeUI(root);
                    frame.setSize(width, 860); frame.validate(); layout(root);
                    check(composer.getWidth() > 0 && composer.getCommand().getWidth() >= 120, "input width at " + width);
                    var send = composer.getSend();
                    check(send.getX() >= 0 && send.getX() + send.getWidth() <= send.getParent().getWidth(), "send button contained at " + width);
                    var model = composer.getModel();
                    check(model.getWidth() >= Math.min(com.intellij.util.ui.JBUI.scale(96), model.getParent().getWidth()),
                        "selected model trigger keeps a usable width at " + width + " / " + scale);
                    check(model.getToolTipText().contains(model.getSelectedItem().toString()), "full model name available when constrained");
                    check(composer.getHeight() < root.getHeight() / 2, "composer leaves content space at " + width);
                    var scope = composer.getScope();
                    var scopeBounds = SwingUtilities.convertRectangle(scope.getParent(), scope.getBounds(), composer);
                    var sendBounds = SwingUtilities.convertRectangle(send.getParent(), send.getBounds(), composer);
                    var modelBounds = SwingUtilities.convertRectangle(model.getParent(), model.getBounds(), composer);
                    check(scope.isVisible() && scopeBounds.x >= 0 && scopeBounds.width > 0 &&
                        scopeBounds.x + scopeBounds.width <= composer.getWidth(), "scope chip stays inside the composer at " + width + " / " + scale);
                    check(!scopeBounds.intersects(sendBounds), "scope chip never overlaps the send button at " + width + " / " + scale);
                    check(!modelBounds.intersects(scopeBounds), "model trigger never overlaps the scope chip at " + width + " / " + scale);
                    for (var control : send.getParent().getComponents())
                        if (control != send && control.isVisible())
                            check(!control.getBounds().intersects(send.getBounds()), "send overlaps " + control.getName() + " at " + width + "/" + scale);
                    String output = System.getenv("QUALLENS_NATIVE_SNAPSHOTS");
                    if (output != null && ((width == 460 && scale == 1) || (width == 260 && scale == 1.5f))) {
                        var image = new java.awt.image.BufferedImage(root.getWidth(), root.getHeight(), java.awt.image.BufferedImage.TYPE_INT_ARGB);
                        var graphics = image.createGraphics(); root.printAll(graphics); graphics.dispose();
                        try { javax.imageio.ImageIO.write(image, "png", java.nio.file.Path.of(output, "native-" + width + "-" + scale + "-" + dark + ".png").toFile()); }
                        catch (java.io.IOException failure) { throw new RuntimeException(failure); }
                    }
                }
                composer.getScope().doClick(0);
                check(scopes.get() == 1, "scope chip opens the project scope menu");
                composer.choose("/scan project");
                var removeCommand = named(composer, "quallens.remove-command");
                check(removeCommand != null && removeCommand.isVisible(), "selected command chip is visible");
                var chip = removeCommand.getParent();
                JLabel commandLabel = null;
                for (var child : chip.getComponents())
                    if (child instanceof JLabel label && label.getText() != null && !label.getText().isEmpty()) commandLabel = label;
                check(commandLabel != null && (commandLabel.getText().equals("工程扫描") || commandLabel.getText().equals("Project scan")),
                    "command chip shows the localized description: " + (commandLabel == null ? "missing" : commandLabel.getText()));
                check(commandLabel != null && !commandLabel.getText().contains("/scan"),
                    "raw command identifier is hidden from the composer");
                composer.setSize(460, 180); layout(composer);
                var chipBounds = SwingUtilities.convertRectangle(chip.getParent(), chip.getBounds(), composer);
                var inputRow = composer.getCommand();
                var inputBounds = SwingUtilities.convertRectangle(inputRow.getParent(), inputRow.getBounds(), composer);
                check(chipBounds.y < inputBounds.y + inputBounds.height && inputBounds.y < chipBounds.y + chipBounds.height,
                    "command chip and input text share the same row");
                check(inputRow.getLineWrap(), "long text still wraps automatically");
                composer.clearDraft();
                var approved = new AtomicInteger();
                var approvalPanel = new ApprovalPanel((task, id, allow) -> {
                    check(id.equals("a1") && allow, "approval action bound to displayed ticket");
                    approved.incrementAndGet(); return kotlin.Unit.INSTANCE;
                });
                var task = new io.quallens.service.QualityTask("approval", false, "agent", false); task.transition("running");
                var ticket = new com.google.gson.JsonObject(); ticket.addProperty("id", "a1");
                ticket.addProperty("expiresAt", System.currentTimeMillis() + 60000); ticket.add("action", new com.google.gson.JsonObject());
                var approvalEvent = SessionInteractionCheck.event("approval-request"); approvalEvent.add("approval", ticket);
                task.getInteraction().accept(approvalEvent); approvalPanel.update(task);
                ((JButton) named(approvalPanel, "quallens.approval-allow")).doClick(0);
                check(approved.get() == 1, "approval card invokes the action");
                task.transition("cancelled"); approvalPanel.update(task);
                check(!approvalPanel.isVisible(), "terminal task has no actionable approval card");
                var conversation = new ConversationPanel();
                var chat = new io.quallens.service.QualityTask("chat", false, "agent", false);
                chat.transition("running");
                var snapshot = new com.google.gson.JsonObject();
                snapshot.addProperty("configRevision", 7);
                var provider = new com.google.gson.JsonObject();
                provider.addProperty("type", "local");
                provider.addProperty("endpoint", "http://127.0.0.1:11434/v1");
                provider.addProperty("model", "qwen2.5-coder");
                provider.addProperty("name", "本地模型 A");
                snapshot.add("provider", provider);
                snapshot.addProperty("prompt", "检查页面");
                chat.setConversation(snapshot);
                conversation.update(chat, true);
                var chatHistory = readable(((JEditorPane) named(conversation, "quallens.conversation-context")).getText());
                check(chatHistory.contains("本地模型 A") &&
                    chatHistory.contains(WorkbenchText.INSTANCE.text("OpenAI 兼容 · 本地", "OpenAI-compatible · local")) &&
                    chatHistory.contains(WorkbenchText.INSTANCE.text("配置版本 7", "Config revision 7")),
                    "expandable context keeps the active model, provider kind and config revision");
                var chatAnswer = readable(((JEditorPane) named(conversation, "quallens.conversation-answer")).getText());
                check(!chatAnswer.contains("QualLens · 本地模型 A"), "answer follows the reference without an author label");
                var ruleTask = new io.quallens.service.QualityTask("rules", false, "agent", false);
                ruleTask.transition("running");
                var ruleSnapshot = new com.google.gson.JsonObject();
                ruleSnapshot.addProperty("configRevision", 7);
                ruleSnapshot.addProperty("prompt", "检查页面");
                ruleTask.setConversation(ruleSnapshot);
                conversation.update(ruleTask, true);
                check(readable(((JEditorPane) named(conversation, "quallens.conversation-context")).getText()).contains(
                    WorkbenchText.INSTANCE.text("未配置模型", "No model configured")),
                    "conversation without a provider does not imply a model reply");
                var queries = new java.util.ArrayList<com.google.gson.JsonObject>();
                var knowledge = new KnowledgePanel(request -> { queries.add(request); return kotlin.Unit.INSTANCE; });
                knowledge.getQuery().setText("ArkTS");
                ((JButton) named(knowledge, "quallens.knowledge-search")).doClick(0);
                check(queries.getLast().get("operation").getAsString().equals("knowledge.searchGlobal") &&
                    queries.getLast().get("query").getAsString().equals("ArkTS"), "knowledge uses global search");
                knowledge.loading(true, "loading");
                knowledge.failure("KNOWLEDGE_STALE");
                check(knowledge.getQuery().getText().equals("ArkTS"), "failed search preserves query");
                var entries = com.google.gson.JsonParser.parseString("{\"items\":[{\"id\":\"doc\",\"source\":\"source.md\",\"sourceHash\":\"hash\"}],\"total\":1,\"offset\":0}").getAsJsonObject();
                knowledge.showResult(entries);
                check(knowledge.getEntries().getSelectedIndex() == 0, "first catalog entry is selected by default");
                var renderedEntry = knowledge.getEntries().getCellRenderer().getListCellRendererComponent(
                    knowledge.getEntries(), knowledge.getEntries().getModel().getElementAt(0), 0, false, false);
                check(renderedEntry instanceof JComponent &&
                    "source.md".equals(renderedEntry.getAccessibleContext().getAccessibleName()),
                    "catalog item does not repeat the source as title and snippet");
                check(queries.getLast().get("operation").getAsString().equals("knowledge.read") &&
                    queries.getLast().get("sourceHash").getAsString().equals("hash"), "default selection auto-reads with bound hash");
                var knowledgePage = new com.google.gson.JsonObject();
                knowledgePage.addProperty("text", "---\nname: catalog-metadata-fixture\n---\n\n# Readable heading\nBody");
                knowledgePage.addProperty("sourceHash", "hash");
                knowledge.showResult(knowledgePage);
                knowledge.setSize(980, 660); layout(knowledge);
                maybeSnapshot(knowledge, "knowledge-page.png");
                var original = (JEditorPane) named(knowledge, "quallens.knowledge-original");
                var metadata = (AbstractButton) named(knowledge, "quallens.knowledge-metadata");
                check(original.getText().contains("Readable heading") && !original.getText().contains("catalog-metadata-fixture"),
                    "knowledge opens on the document body");
                metadata.doClick(0);
                check(original.getText().contains("catalog-metadata-fixture"), "source metadata remains available on request");
                check(metadata.getText().equals(WorkbenchText.INSTANCE.text("仅看正文", "Body only")) &&
                    metadata.getText().equals(metadata.getAccessibleContext().getAccessibleName()) &&
                    metadata.getText().equals(metadata.getToolTipText()),
                    "expanded metadata action keeps visible label, accessible name and tooltip in sync");
                metadata.doClick(0);
                check(!original.getText().contains("catalog-metadata-fixture") &&
                    metadata.getText().equals(WorkbenchText.INSTANCE.text("查看元数据", "Show metadata")) &&
                    metadata.getText().equals(metadata.getAccessibleContext().getAccessibleName()) &&
                    metadata.getText().equals(metadata.getToolTipText()),
                    "collapsed metadata action restores the body and matching labels");
                check(named(knowledge, "quallens.knowledge-tabs") != null && named(knowledge, "quallens.knowledge-next") != null &&
                    named(knowledge, "quallens.knowledge-previous") != null && named(knowledge, "quallens.knowledge-more") == null,
                    "knowledge exposes tabs and long-document navigation");
                ((AbstractButton) named(knowledge, "quallens.knowledge-rules")).doClick(0);
                check(queries.getLast().get("operation").getAsString().equals("knowledge.rules"), "fault rules use shared catalog");
                var global = com.google.gson.JsonParser.parseString("{\"kind\":\"global-search\",\"counts\":{\"documents\":1,\"rules\":1}," +
                    "\"items\":[{\"type\":\"document\",\"documentId\":\"doc\",\"heading\":\"ArkTS 文档\",\"source\":\"doc.md\",\"sourceHash\":\"hash\",\"startLine\":1,\"snippet\":\"文档命中\"}," +
                    "{\"type\":\"fault-rule\",\"id\":\"PROC-TEST\",\"heading\":\"PROC-TEST · 故障规则\",\"source\":\"规则库\",\"sourceHash\":\"hash\",\"faultRule\":true,\"snippet\":\"规则命中\"}]}").getAsJsonObject();
                knowledge.showResult(global);
                check(knowledge.getEntries().getModel().getSize() == 1 && knowledge.getEntries().getModel().getElementAt(0).get("type").getAsString().equals("fault-rule"),
                    "global search respects the active fault-rule tab");
                ((AbstractButton) named(knowledge, "quallens.knowledge-catalog")).doClick(0);
                check(knowledge.getEntries().getModel().getSize() == 1 && knowledge.getEntries().getModel().getElementAt(0).get("type").getAsString().equals("document"),
                    "global search shows document hits on the catalog tab");
                var briefSubmissions = new java.util.ArrayList<DesignBriefGuide.BriefDraft>();
                var briefChanges = new java.util.ArrayList<DesignComposerOptions>();
                var briefCancelled = new AtomicInteger();
                var brief = new DesignBriefPanel(draft -> { briefSubmissions.add(draft); return kotlin.Unit.INSTANCE; },
                    nextOptions -> { briefChanges.add(nextOptions); return kotlin.Unit.INSTANCE; },
                    () -> { briefCancelled.incrementAndGet(); return kotlin.Unit.INSTANCE; });
                brief.startNew(new DesignComposerOptions("harmony", "system", "native",
                    new java.util.ArrayList<>(java.util.List.of("phone")), "auto", "auto", "zh-CN", null, null, null));
                brief.setSize(740, 900); layout(brief);
                maybeSnapshot(brief, "design-brief-empty.png");
                check(named(brief, "quallens.design-brief-product") instanceof JTextField &&
                    named(brief, "quallens.design-brief-users") instanceof JTextField &&
                    named(brief, "quallens.design-brief-desc") instanceof JTextArea,
                    "UI design brief collects product, users and page description in the conversation");
                check(named(brief, "quallens.design-brief-device-phone") instanceof JToggleButton &&
                    named(brief, "quallens.design-brief-device-tablet") instanceof JToggleButton,
                    "UI design brief keeps multi-select device chips");
                ((JButton) named(brief, "quallens.design-brief-submit")).doClick(0);
                check(named(brief, "quallens.design-brief-error") instanceof WorkbenchNotice notice &&
                    (notice.getMessage().contains("还需要补充") || notice.getMessage().contains("Still needed")),
                    "brief card blocks empty submission with existing guidance text");
                ((JTextField) named(brief, "quallens.design-brief-product")).setText("门店设备管理");
                ((JTextField) named(brief, "quallens.design-brief-users")).setText("门店店长与巡店员");
                ((JTextArea) named(brief, "quallens.design-brief-desc")).setText("首页展示门店设备总览与告警，顶部提供搜索与筛选入口，点击告警进入设备详情。");
                ((JToggleButton) named(brief, "quallens.design-brief-device-tablet")).doClick(0);
                ((JToggleButton) named(brief, "quallens.design-brief-theme-dark")).doClick(0);
                check(!briefChanges.isEmpty() && briefChanges.get(briefChanges.size() - 1).getDevices().contains("tablet"),
                    "brief card syncs multi-select devices to design options");
                brief.setSize(740, 900); layout(brief);
                maybeSnapshot(brief, "design-brief-filled.png");
                ((JButton) named(brief, "quallens.design-brief-submit")).doClick(0);
                check(briefSubmissions.size() == 1, "complete brief card submits through the existing design callback");
                var submitted = briefSubmissions.get(0);
                check(submitted.getProduct().equals("门店设备管理") && submitted.getUsers().equals("门店店长与巡店员") &&
                    submitted.getOptions().getDevices().contains("tablet") && submitted.getOptions().getTheme().equals("dark"),
                    "submitted brief carries structured fields and options");
                var submittedPrompt = DesignBriefGuide.INSTANCE.prompt(submitted);
                check((submittedPrompt.contains("【产品/场景】") || submittedPrompt.contains("[Product/Scenario]")) &&
                    (submittedPrompt.contains("【页面描述】") || submittedPrompt.contains("[Page description]")) &&
                    submittedPrompt.contains("门店设备管理") && submittedPrompt.contains("首页展示门店设备总览"),
                    "brief card serializes into the existing template prompt format");
                check(DesignBriefGuide.INSTANCE.missing(submitted).isEmpty(), "complete structured brief passes deterministic validation");
                brief.startRevision("design-1", "settings", "Settings", "Settings flow", 2,
                    new DesignComposerOptions("harmony", "system", "native",
                        new java.util.ArrayList<>(java.util.List.of("phone")), "auto", "auto", "zh-CN", "design-1", "settings", "Settings"),
                    "改成库存设置");
                brief.setSize(740, 900); layout(brief);
                check(((JTextArea) named(brief, "quallens.design-brief-revision")).getText().equals("改成库存设置"),
                    "revision brief preserves the typed requirement");
                ((JButton) named(brief, "quallens.design-brief-submit")).doClick(0);
                check(briefSubmissions.size() == 2 && "settings".equals(briefSubmissions.get(1).getOptions().getTargetPageId()),
                    "revision brief submits against the pinned page target");
                ((JButton) named(brief, "quallens.design-brief-close")).doClick(0);
                check(briefCancelled.get() == 1, "brief card close cancels UI design mode");
                var preflightRun = com.google.gson.JsonParser.parseString("{\"runId\":\"preflight-fixture\",\"taskType\":\"preflight\",\"status\":\"completed\",\"inputHash\":\"h\",\"startedAt\":\"2026-01-01T00:00:00Z\",\"finishedAt\":\"2026-01-01T00:00:01Z\",\"environment\":{},\"missing\":[],\"errors\":[],\"evidence\":[],\"scope\":[\"entry/A.ets\"],\"findings\":[" +
                    "{\"id\":\"f1\",\"severity\":\"high\",\"ruleId\":\"RULE-A\",\"category\":\"structure\",\"file\":\"entry/A.ets\",\"line\":12,\"column\":3,\"message\":\"高风险问题 A\",\"messageEn\":\"High risk A\",\"suggestion\":\"修复 A\",\"suggestionEn\":\"Fix A\"}," +
                    "{\"id\":\"f2\",\"severity\":\"high\",\"ruleId\":\"RULE-A\",\"category\":\"structure\",\"file\":\"entry/B.ets\",\"line\":8,\"column\":1,\"message\":\"高风险问题 A\",\"messageEn\":\"High risk A\",\"suggestion\":\"修复 A\",\"suggestionEn\":\"Fix A\"}," +
                    "{\"id\":\"f3\",\"severity\":\"medium\",\"ruleId\":\"DESIGN-B\",\"category\":\"attribute\",\"file\":\"entry/C.ets\",\"line\":22,\"column\":2,\"message\":\"需复核问题 B\",\"messageEn\":\"Review B\",\"suggestion\":\"修复 B\",\"suggestionEn\":\"Fix B\"}," +
                    "{\"id\":\"f4\",\"severity\":\"low\",\"ruleId\":\"DESIGN-B\",\"category\":\"attribute\",\"file\":\"entry/D.ets\",\"line\":30,\"column\":6,\"message\":\"低风险变体 B1\",\"messageEn\":\"Low variant B1\",\"suggestion\":\"修复 B\",\"suggestionEn\":\"Fix B\"}],\"data\":{" +
                    "\"summary\":\"代码 2 · 设计 2 组 · 上架 0 需整改 · 故障证据待补\",\"sections\":{\"code\":{\"status\":\"completed\",\"findings\":2,\"gaps\":[],\"detail\":\"10 个源码快照 · 2 项发现\"}," +
                    "\"design\":{\"status\":\"completed\",\"findings\":2,\"gaps\":[\"缺少真机证据\"],\"detail\":\"3 个文件 · 1 组问题\"}," +
                    "\"appgallery\":{\"status\":\"completed\",\"findings\":0,\"gaps\":[],\"detail\":\"5 项检查\"},\"crash\":{\"status\":\"no-evidence\",\"findings\":0,\"gaps\":[\"未提供崩溃日志\"],\"detail\":\"未提供故障证据\"}}," +
                    "\"report\":{\"official\":[\"未导入官方 AppAnalyzer 报告；官方体检项保持待补\"],\"local\":[\"代码：2 项发现（高 2）\",\"设计：1 组问题\"],\"pending\":[\"缺少真机证据\",\"未提供崩溃日志\",\"需人工复核策略\"]}}}").getAsJsonObject();
                var preflightPanel = new PreflightPanel();
                preflightPanel.update(preflightRun);
                preflightPanel.setSize(740, 1100); layout(preflightPanel);
                maybeSnapshot(preflightPanel, "preflight-panel.png");
                check(named(preflightPanel, "quallens.preflight-filter-high") instanceof JToggleButton &&
                    named(preflightPanel, "quallens.preflight-filter-medium") instanceof JToggleButton &&
                    named(preflightPanel, "quallens.preflight-source-design") instanceof JToggleButton,
                    "preflight exposes severity and source filters");
                check(named(preflightPanel, "quallens.preflight-group-RULE-A") != null &&
                    named(preflightPanel, "quallens.preflight-group-DESIGN-B") != null,
                    "preflight groups findings by rule with severity labels");
                var preflightCount = named(preflightPanel, "quallens.preflight-count");
                check(preflightCount instanceof JLabel && ((JLabel) preflightCount).getText().contains("3") &&
                    ((JLabel) preflightCount).getText().contains("4"),
                    "preflight shows grouped counts");
                ((JToggleButton) named(preflightPanel, "quallens.preflight-filter-high")).doClick(0);
                check(named(preflightPanel, "quallens.preflight-group-RULE-A") != null &&
                    named(preflightPanel, "quallens.preflight-group-DESIGN-B") == null,
                    "preflight severity filter hides other groups");
                ((JButton) named(preflightPanel, "quallens.preflight-clear")).doClick(0);
                check(named(preflightPanel, "quallens.preflight-group-DESIGN-B") != null,
                    "preflight reset restores all groups");
                ((JButton) named(preflightPanel, "quallens.preflight-pending-toggle")).doClick(0);
                check(named(preflightPanel, "quallens.preflight-pending-list") instanceof JScrollPane pendingList &&
                    pendingList.isVisible(), "preflight expands pending evidence on demand");
                var references = new java.util.ArrayList<String>();
                var evidence = new EvidencePanel(id -> { references.add(id); return kotlin.Unit.INSTANCE; });
                var report = com.google.gson.JsonParser.parseString(
                    "{\"runId\":\"run\",\"inputHash\":\"hash\",\"environment\":{},\"evidence\":[" +
                    "{\"id\":\"fact:message\",\"source\":\"log\",\"result\":\"original\"}," +
                    "{\"id\":\"ref\",\"source\":\"knowledge.search\",\"result\":\"reference\"}],\"data\":{}}").getAsJsonObject();
                var indexed = EvidenceIndex.INSTANCE.entries(report);
                check(indexed.stream().anyMatch(item -> item.getLabel().contains("资料") || item.getLabel().contains("Reference")),
                    "knowledge references distinguished from imported facts");
                evidence.showEntries(indexed, false);
                evidence.getEntries().setSelectedIndex(1);
                check(!((JButton) named(evidence, "quallens.evidence-reference")).isEnabled(), "archive has no reference action");
                evidence.showEntries(indexed, true); evidence.getEntries().setSelectedIndex(1);
                ((JButton) named(evidence, "quallens.evidence-reference")).doClick(0);
                check(references.equals(java.util.List.of("fact:message")), "current evidence references exact id");
                var tools = new RuntimeToolsPanel(request -> { queries.add(request); return kotlin.Unit.INSTANCE; });
                tools.select("device.logs");
                ((JTextField) named(tools, "quallens.tool-device")).setText("emulator-1");
                ((JTextField) named(tools, "quallens.tool-bundleName")).setText("com.example.validation");
                ((JButton) named(tools, "quallens.tool-run")).doClick(0);
                var log = queries.getLast();
                check(log.get("toolId").getAsString().equals("device.logs") &&
                    log.getAsJsonObject("arguments").get("followSeconds").getAsInt() == 0, "logs default to a bounded one-shot request");
                tools.select("scaffold.preview");
                check(((JButton) named(tools, "quallens.tool-run")).getText().contains("预览") ||
                    ((JButton) named(tools, "quallens.tool-run")).getText().contains("Preview"), "scaffold UI states preview-only boundary");
                tools.select("heavy.heap");
                check(named(tools, "quallens.tool-input") instanceof JTextField, "heavy heap form is available");
                ((JTextField) named(tools, "quallens.tool-input")).setText("diagnostics/sample.heapsnapshot");
                ((JButton) named(tools, "quallens.tool-run")).doClick(0);
                var heapRequest = queries.get(queries.size() - 1);
                check(heapRequest.get("toolId").getAsString().equals("heavy.heap") &&
                    heapRequest.getAsJsonObject("arguments").get("input").getAsString().equals("diagnostics/sample.heapsnapshot"),
                    "heavy form dispatches exact registered arguments");
                tools.select("device.list"); tools.select("heavy.heap");
                check(((JTextField) named(tools, "quallens.tool-input")).getText().equals("diagnostics/sample.heapsnapshot"),
                    "tool switches retain the heap input draft");
                tools.select("deep.trace");
                check(named(tools, "quallens.tool-pid") instanceof JTextField, "deep trace offers the process filter");
                ((JTextField) named(tools, "quallens.tool-input")).setText("diagnostics/trace.txt");
                ((JTextField) named(tools, "quallens.tool-frameBudgetMs")).setText("16.67");
                ((JButton) named(tools, "quallens.tool-run")).doClick(0);
                var traceArgs = queries.getLast().getAsJsonObject("arguments");
                check(queries.getLast().get("toolId").getAsString().equals("deep.trace") &&
                    traceArgs.get("frameBudgetMs").getAsDouble() == 16.67 &&
                    !traceArgs.has("baseline") && !traceArgs.has("pid"), "optional trace inputs omitted and fractional budget preserved");
                tools.select("govern.impact");
                ((JTextField) named(tools, "quallens.tool-changedFiles")).setText("entry/Page.ets, common/Model.ts");
                ((JButton) named(tools, "quallens.tool-run")).doClick(0);
                check(queries.getLast().getAsJsonObject("arguments").getAsJsonArray("changedFiles").size() == 2,
                    "governance change list maps to the registered array schema");
                tools.select("govern.dependencies");
                ((JButton) named(tools, "quallens.tool-run")).doClick(0);
                check(queries.getLast().get("toolId").getAsString().equals("govern.dependencies") &&
                    queries.getLast().getAsJsonObject("arguments").size() == 0, "project governance needs no invented evidence");
                tools.loading(true);
                check(!((JButton) named(tools, "quallens.tool-run")).isEnabled(), "running tools block duplicate submissions");
                tools.loading(false);
                var memoryActions = new java.util.ArrayList<String>();
                var preferences = new PreferencesPanel(value -> java.util.concurrent.CompletableFuture.completedFuture(value),
                    action -> { memoryActions.add(action); return kotlin.Unit.INSTANCE; },
                    modelProvider -> java.util.concurrent.CompletableFuture.failedFuture(new IllegalStateException("probe unavailable")));
                var settings = new QualLensPreferences.Options();
                check(((JTabbedPane) named(preferences, "quallens.settings-tabs")).getTabCount() == 5,
                    "settings has five tabs including skill");
                check(countNamed(preferences, "quallens.settings-model-add") == 1,
                    "model add action is not duplicated");
                settings.setMemory("保留工程记忆"); settings.setMemoryEnabled(true);
                settings.setContextStatus(com.google.gson.JsonParser.parseString(
                    "{\"contexts\":{\"memory\":{\"status\":\"needs-review\",\"reasons\":[\"sdk\"],\"metadata\":null}}}").getAsJsonObject());
                preferences.load(settings);
                selectSection(preferences, "quallens.settings-memory-summary");
                check(named(preferences, "quallens.settings-deepseek-add") == null, "all providers use the same model management entry");
                check(named(preferences, "quallens.settings-context-sources") instanceof JTextArea,
                    "memory exposes bounded project context sources");
                check(named(preferences, "quallens.settings-skills") instanceof JPanel,
                    "skill tab exposes a skill list");
                var summary = (JTextArea) named(preferences, "quallens.settings-memory-summary");
                check(summary.getText().contains("保留工程记忆") && summary.getText().contains("sdk"),
                    "stale memory remains visible with reason");
                ((JButton) named(preferences, "quallens.settings-memory-review")).doClick(0);
                check(memoryActions.equals(java.util.List.of("memory-review")), "memory review requests a separate host preview");
                settings.getRules().add(new QualLensPreferences.RuleOptions("project-rules", "工程规则", "工程规则正文", true, false));
                settings.getGlobalRules().add(new QualLensPreferences.RuleOptions("global-default", "HarmonyOS 默认规则", "默认规则正文", false, true));
                settings.setRulesLength("compact");
                preferences.load(settings); selectSection(preferences, "quallens.settings-rule-project-rules");
                check(named(preferences, "quallens.settings-rule-project-rules") != null, "project rules are listed after saving");
                // 常规页是唯一设置页的首个页签；截图与窄宽检查都覆盖它。
                selectSection(preferences, "quallens.settings-general-auto");
                check(((JToggleButton) named(preferences, "quallens.settings-rule-toggle-project-rules")).isSelected(),
                    "project rule reflects its own enabled switch");
                check(!((JToggleButton) named(preferences, "quallens.settings-rule-toggle-global-default")).isSelected(),
                    "global default rule reflects the saved switch");
                check(((JToggleButton) named(preferences, "quallens.settings-rules-compact")).isSelected(),
                    "rules length reflects the saved compact mode");
                var rulesSummary = ((JTextArea) named(preferences, "quallens.settings-rules-summary")).getText();
                check(rulesSummary.contains("1 条规则") || rulesSummary.contains("1 rules"),
                    "project rule count remains visible after saving");
                var referenceConversation = new ConversationPanel();
                var conversationTask = new QualityTask("chat", false, "agent", false);
                conversationTask.setStatus("completed");
                conversationTask.setResult(com.google.gson.JsonParser.parseString(
                    "{\"startedAt\":\"2026-11-10T10:00:00Z\",\"finishedAt\":\"2026-11-10T10:00:05Z\"," +
                    "\"data\":{\"history\":[],\"prompt\":\"测试圆角气泡\",\"answer\":\"# 结论先行\\n\\n正文与 `code`\\n\\n> 引用\"}}").getAsJsonObject());
                referenceConversation.update(conversationTask, true);
                referenceConversation.setSize(740, 720); layout(referenceConversation);
                maybeSnapshot(referenceConversation, "conversation-complete.png");
                check(named(referenceConversation, "quallens.conversation-user-bubble") instanceof WorkbenchSurface,
                    "user bubble is a native rounded surface");
                check(!(named(referenceConversation, "quallens.conversation-answer-surface") instanceof WorkbenchSurface),
                    "assistant answer has no card background");
                check(((JLabel) named(referenceConversation, "quallens.conversation-status")).getText().contains("5"),
                    "completion status uses actual report timing");
                var contextToggle = ((JButton) named(referenceConversation, "quallens.conversation-expand")).getText();
                check(contextToggle.contains("上下文") || contextToggle.contains("Context"),
                    "completed turn without steps exposes context without an empty process status");
                referenceConversation.setSize(460, 500); layout(referenceConversation);
                var bubble = named(referenceConversation, "quallens.conversation-user-bubble");
                check(bubble.getWidth() > 0 && bubble.getWidth() < 300 && bubble.getWidth() <= 340,
                    "short user bubble follows content width: " + bubble.getWidth());
                var failedConversation = new ConversationPanel();
                var failedChat = new QualityTask("failed chat", false, "agent", false);
                failedChat.setStatus("failed"); failedChat.setMessage("请选择已配置的模型；可在设置 > 模型中添加，草稿已保留");
                failedConversation.update(failedChat, true);
                check(named(failedConversation, "quallens.conversation-error").isVisible(),
                    "failed conversation renders one system error notice");
                check(!named(failedConversation, "quallens.conversation-answer").isVisible(),
                    "failed conversation does not render the system error as an assistant answer");
                var failedStatus = ((JLabel) named(failedConversation, "quallens.conversation-status")).getText();
                check(failedStatus.contains("失败") || failedStatus.contains("Failed"),
                    "failed conversation uses the unified failed status");
                var resultPanel = new TaskResultPanel(
                    row -> kotlin.Unit.INSTANCE,
                    () -> kotlin.Unit.INSTANCE,
                    () -> kotlin.Unit.INSTANCE,
                    () -> kotlin.Unit.INSTANCE,
                    () -> kotlin.Unit.INSTANCE,
                    (taskValue, id, allow) -> kotlin.Unit.INSTANCE,
                    id -> kotlin.Unit.INSTANCE,
                    () -> kotlin.Unit.INSTANCE,
                    reportObject -> false,
                    () -> kotlin.Unit.INSTANCE,
                    designObject -> kotlin.Unit.INSTANCE,
                    (designId, pageId, title) -> kotlin.Unit.INSTANCE,
                    designObject -> kotlin.Unit.INSTANCE,
                    (contract, page, components) -> kotlin.Unit.INSTANCE,
                    contract -> kotlin.Unit.INSTANCE,
                    (symbolRow, kind) -> kotlin.Unit.INSTANCE);
                var agentTask = new QualityTask("agent", false, "agent", false);
                agentTask.setStatus("failed"); agentTask.setMessage("请选择已配置的模型；可在设置 > 模型中添加，草稿已保留");
                var agentState = new WorkbenchUiState(); agentState.select(agentTask);
                resultPanel.update(agentState, true, null);
                check(!named(resultPanel, "quallens.task-header").isVisible(),
                    "agent result hides the generic task status header");
                check(!named(resultPanel, "quallens.task-tabs").isVisible(),
                    "agent result hides generic result tabs");
                check(!named(resultPanel, "quallens.task-actions").isVisible(),
                    "agent result hides the generic task action bar");
                check(named(resultPanel, "quallens.conversation-error").isVisible(),
                    "agent result keeps one inline error notice");
                var buildTask = new QualityTask("build", false, "build", false);
                buildTask.setStatus("failed");
                buildTask.setRuntimeResult(com.google.gson.JsonParser.parseString("""
                    {"toolId":"toolchain.build","data":{"diagnosticCoverage":"partial","steps":[{"status":"failed"}],"firstDiagnostic":{
                    "severity":"error","code":"10605008","message":"Build diagnostic fixture","step":"构建",
                    "stream":"stderr","outputLine":8,"location":{"file":"entry/Index.ets","line":9,"column":2},
                    "sourceHash":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
                    "guidance":{"explanation":"已核验的说明","explanationEn":"Verified explanation",
                    "verification":"同条件重跑","verificationEn":"Rebuild with the same settings"}}}}
                    """).getAsJsonObject());
                var buildState = new WorkbenchUiState(); buildState.select(buildTask);
                resultPanel.update(buildState, true, null);
                check(resultPanel.getSummary().getText().contains("10605008") &&
                    resultPanel.getSummary().getText().contains("entry/Index.ets:9:2"),
                    "build result presents the first diagnostic instead of the envelope");
                check(named(resultPanel, "quallens.build-first-diagnostic").isVisible(),
                    "build result exposes a single contextual action to the first diagnostic");
                check(resultPanel.getReader().getText().contains(WorkbenchText.INSTANCE.isChinese() ? "同条件重跑" : "Rebuild with the same settings"),
                    "build result displays the offline verification step");
                var noLocation = new QualityTask("build", false, "build", false);
                noLocation.setStatus("failed");
                noLocation.setRuntimeResult(com.google.gson.JsonParser.parseString("""
                    {"toolId":"toolchain.build","data":{"steps":[{"status":"failed","stderr":"Raw build line without a verified location"}],
                    "firstDiagnostic":{"severity":"error","message":"Build diagnostic fixture","stream":"stderr","outputLine":8}}}
                    """).getAsJsonObject());
                buildState.select(noLocation);
                resultPanel.update(buildState, true, null);
                var rawOutput = (JButton) named(resultPanel, "quallens.build-first-diagnostic");
                check(rawOutput.isVisible() && !resultPanel.getReader().getText().contains("Raw build line without a verified location"),
                    "a diagnostic without verified source offers the raw output action on the result page");
                rawOutput.doClick(0);
                check(resultPanel.getReader().getText().contains("Raw build line without a verified location"),
                    "one action opens the original build output when source navigation is unavailable");
                var evolution = new EvolutionPanel(request -> { queries.add(request); return kotlin.Unit.INSTANCE; });
                evolution.showCatalog(com.google.gson.JsonParser.parseString(
                    "{\"enabled\":true,\"candidates\":[{\"id\":\"candidate\",\"name\":\"检查来源\",\"version\":0,\"status\":\"pending\"," +
                    "\"trigger\":\"检查时\",\"text\":\"先核对原文\",\"requiredTools\":[\"source.read\"],\"source\":{\"runId\":\"origin\"}}]}").getAsJsonObject());
                evolution.getEntries().setSelectedIndex(0);
                check(!((JButton) named(evolution, "quallens.evolution-activate")).isEnabled(), "unreplayed candidate cannot activate");
                ((JButton) named(evolution, "quallens.evolution-replay")).doClick(0);
                check(queries.getLast().get("action").getAsString().equals("replay"), "replay requests a scoped preview");
                check(queries.getLast().get("id").getAsString().equals("candidate"), "replay binds selected candidate");
                evolution.loading(true, "pending");
                check(!((JButton) named(evolution, "quallens.evolution-reject")).isEnabled(), "busy candidates cannot submit duplicate changes");
                var navigations = new AtomicInteger();
                var exports = new AtomicInteger();
                var sitePreviews = new AtomicInteger();
                var documents = new DocsPanel(() -> kotlin.Unit.INSTANCE,
                    run -> { exports.incrementAndGet(); return kotlin.Unit.INSTANCE; },
                    (run, id) -> kotlin.Unit.INSTANCE,
                    run -> { sitePreviews.incrementAndGet(); return kotlin.Unit.INSTANCE; },
                    text -> kotlin.Unit.INSTANCE,
                    (run, id) -> kotlin.Unit.INSTANCE,
                    () -> { navigations.incrementAndGet(); return kotlin.Unit.INSTANCE; });
                check(!((JButton) named(documents, "quallens.docs-export")).isEnabled(),
                    "empty documents cannot export a missing report");
                check(!((JButton) named(documents, "quallens.docs-site")).isEnabled(),
                    "empty documents cannot preview a missing site");
                var docsRun = com.google.gson.JsonParser.parseString(
                    "{\"taskType\":\"docs\",\"status\":\"completed\",\"inputHash\":\"h\",\"findings\":[],\"evidence\":[],\"missing\":[],\"errors\":[]," +
                    "\"data\":{\"html\":\"<html></html>\",\"symbols\":[" +
                    "{\"id\":\"aaaaaaaaaaaaaaaaaaaaaaaa\",\"name\":\"LabMetric\",\"kind\":\"component\",\"file\":\"entry/src/main/ets/components/LabExamples.ets\"," +
                    "\"description\":\"指标\",\"signature\":\"export struct LabMetric\",\"returnType\":\"ArkUI\",\"parameters\":[]}," +
                    "{\"id\":\"bbbbbbbbbbbbbbbbbbbbbbbb\",\"name\":\"boundedValue\",\"kind\":\"function\",\"file\":\"entry/src/main/ets/utils/FaultCases.ets\"," +
                    "\"description\":\"有界值\",\"signature\":\"export function boundedValue(value: number, maximum: number): number\",\"returnType\":\"number\",\"parameters\":[]}]," +
                    "\"examples\":[{\"symbolId\":\"aaaaaaaaaaaaaaaaaaaaaaaa\",\"status\":\"passed\",\"text\":\"@Preview\",\"inputHash\":\"h\"}," +
                    "{\"symbolId\":\"bbbbbbbbbbbbbbbbbbbbbbbb\",\"status\":\"unverified\",\"text\":\"@Preview\",\"inputHash\":\"h\"}]}}").getAsJsonObject();
                documents.setReport(null, new ReportView(docsRun, java.util.List.of(), "", java.util.List.of()));
                check(((Container) named(documents, "quallens.docs-list")).getComponentCount() == 2, "catalog lists every extracted contract");
                var export = (JButton) named(documents, "quallens.docs-export");
                check(export.isEnabled(), "a generated report can export the site and manifest");
                export.doClick(0);
                check(exports.get() == 1, "export hands the current report to the shared export flow");
                var site = (JButton) named(documents, "quallens.docs-site");
                check(site.isEnabled(), "a generated report can preview the static site in place");
                site.doClick(0);
                check(sitePreviews.get() == 1, "full site preview stays in the unified documents page");
                var preflightTask = new QualityTask("Release preflight", false, "preflight", false);
                preflightTask.setStatus("completed"); preflightTask.setResult(preflightRun);
                var preflightState = new WorkbenchUiState(); preflightState.select(preflightTask);
                resultPanel.setReport(new ReportView(preflightRun, java.util.List.of(), "", java.util.List.of()));
                resultPanel.update(preflightState, false, null);
                resultPanel.setSize(740, 980); layout(resultPanel);
                maybeSnapshot(resultPanel, "preflight-result-panel.png");
                check(named(resultPanel, "quallens.preflight") instanceof PreflightPanel &&
                    named(resultPanel, "quallens.preflight-filter-high") != null,
                    "preflight task result uses the structured filterable findings panel");
                var timelineRun = com.google.gson.JsonParser.parseString(
                    "{\"taskType\":\"scan\",\"status\":\"incomplete\",\"inputHash\":\"h\",\"findings\":[],\"evidence\":[" +
                    "{\"id\":\"source:entry/src/main/ets/Index.ets:abc\",\"source\":\"entry/src/main/ets/Index.ets\",\"contentHash\":\"abc\"}]," +
                    "\"missing\":[\"未采集真机 Trace\"],\"errors\":[]," +
                    "\"timeline\":{\"schemaVersion\":\"quallens.report-timeline/1\",\"steps\":[" +
                    "{\"id\":\"scope\",\"kind\":\"scope\",\"status\":\"done\",\"count\":3,\"refs\":[]}," +
                    "{\"id\":\"findings\",\"kind\":\"findings\",\"status\":\"warn\",\"count\":2,\"refs\":[" +
                    "{\"id\":\"source:entry/src/main/ets/Index.ets:abc\",\"source\":\"entry/src/main/ets/Index.ets\",\"kind\":\"file\"}]}," +
                    "{\"id\":\"gaps\",\"kind\":\"gaps\",\"status\":\"missing\",\"count\":1,\"refs\":[]}]},\"data\":{}}").getAsJsonObject();
                var timelineTask = new QualityTask("scan", false, "scan", false);
                timelineTask.setStatus("incomplete"); timelineTask.setResult(timelineRun);
                var timelineState = new WorkbenchUiState(); timelineState.select(timelineTask);
                var timelineView = new ReportView(timelineRun, java.util.List.of(), "",
                    java.util.List.of(new EvidenceEntry("source:entry/src/main/ets/Index.ets:abc", "证据 · Index", "{}",
                        "source:entry/src/main/ets/Index.ets:abc")));
                resultPanel.update(timelineState, true, null);
                var readTab = (AbstractButton) named(resultPanel, "quallens.show-reader");
                readTab.doClick(0);
                resultPanel.update(timelineState, true, null);
                resultPanel.setReport(timelineView);
                check(readTab.isSelected() && !resultPanel.getReader().getText().contains("Preparing report") &&
                    !resultPanel.getReader().getText().contains("报告准备中"), "first Read click must survive the scan projection");
                var nextScan = timelineRun.deepCopy();
                timelineTask.setResult(nextScan);
                resultPanel.update(timelineState, true, null);
                var evidenceTab = (AbstractButton) named(resultPanel, "quallens.show-evidence");
                evidenceTab.doClick(0);
                resultPanel.setReport(new ReportView(nextScan, java.util.List.of(), "", timelineView.getEvidenceEntries()));
                check(evidenceTab.isSelected() &&
                    ((JComboBox<?>) named(resultPanel, "quallens.evidence-entries")).getItemCount() == 1,
                    "first Evidence click must show the projected entries");
                timelineTask.setResult(timelineRun);
                resultPanel.update(timelineState, true, null);
                readTab.doClick(0);
                var newerScan = timelineRun.deepCopy();
                timelineTask.setResult(newerScan);
                resultPanel.update(timelineState, true, null);
                resultPanel.setReport(new ReportView(newerScan, java.util.List.of(), "", timelineView.getEvidenceEntries()));
                check(((AbstractButton) named(resultPanel, "quallens.show-result")).isSelected(),
                    "a reading click cannot carry over to another scan report");
                timelineTask.setResult(timelineRun);
                resultPanel.update(timelineState, true, null);
                resultPanel.setReport(timelineView);
                frame.setContentPane(resultPanel); frame.setSize(520, 760); frame.validate(); layout(resultPanel);
                check(named(resultPanel, "quallens.timeline-panel").isVisible(), "timeline panel renders the reading path");
                check(named(resultPanel, "quallens.timeline-step-scope") != null, "timeline keeps the scope step");
                var findingsStep = (Container) named(resultPanel, "quallens.timeline-step-findings");
                check(findingsStep != null, "timeline keeps the findings step");
                var badge = (AbstractButton) named(findingsStep, "quallens.timeline-evidence-findings-0");
                check(badge != null && badge.isFocusable(), "findings step exposes a keyboard-reachable evidence action");
                badge.doClick();
                var evidenceList = (JComboBox<?>) named(resultPanel, "quallens.evidence-entries");
                check(evidenceList.getSelectedItem() instanceof EvidenceEntry entry && entry.getId().startsWith("source:"),
                    "clicking a timeline badge selects that evidence entry");
                // D3/D4: simulated five-persona trial and five-step report reading.
                var trialJson = new com.google.gson.JsonObject();
                var trials = new com.google.gson.JsonArray();
                String[] personas = {"首次扫描", "分析故障", "组件文档", "设计审阅", "UI 设计"};
                String[] personaButtons = {"quallens.home-check", "quallens.home-fault", "quallens.home-docs",
                    "quallens.home-design-review", "quallens.home-ui-design"};
                int completedTrials = 0;
                for (int personaIndex = 0; personaIndex < personas.length; personaIndex++) {
                    chosen.set(0);
                    home.update("QualLensDebugKit", "entry", "API 26", "ready", java.util.List.of(recentTask));
                    long began = System.nanoTime();
                    int clicks = 0;
                    var entryButton = (AbstractButton) named(home, personaButtons[personaIndex]);
                    check(entryButton != null, "trial entry missing: " + personaButtons[personaIndex]);
                    entryButton.doClick(0); clicks += 1;
                    boolean completed;
                    if (personaIndex == 0) {
                        chosen.set(0);
                        var form = new CheckFormPanel(scope -> { chosen.incrementAndGet(); return kotlin.Unit.INSTANCE; },
                            () -> kotlin.Unit.INSTANCE);
                        form.setSize(460, 600); layout(form);
                        var start = (AbstractButton) named(form, "quallens.check-start");
                        check(start != null, "first-scan start action missing");
                        start.doClick(0); clicks += 1;
                        completed = chosen.get() > 0;
                        check(clicks <= 3, "first scan must start within three clicks");
                    } else completed = chosen.get() > 0;
                    if (completed) completedTrials += 1;
                    var trial = new com.google.gson.JsonObject();
                    trial.addProperty("persona", personas[personaIndex]);
                    trial.addProperty("completed", completed);
                    trial.addProperty("clicks", clicks);
                    trial.addProperty("ms", Math.round((System.nanoTime() - began) / 1_000_000.0));
                    trials.add(trial);
                }
                check(completedTrials >= 4, "simulated trial needs at least four completions");
                long readStarted = System.nanoTime();
                int readingSteps = 0;
                if (named(resultPanel, "quallens.timeline-panel") != null) readingSteps += 1;
                if (named(resultPanel, "quallens.timeline-step-scope") != null) readingSteps += 1;
                if (named(resultPanel, "quallens.timeline-step-findings") != null) readingSteps += 1;
                ((AbstractButton) named(resultPanel, "quallens.timeline-evidence-findings-0")).doClick(0); readingSteps += 1;
                if (((JComboBox<?>) named(resultPanel, "quallens.evidence-entries")).getSelectedItem() instanceof EvidenceEntry)
                    readingSteps += 1;
                check(readingSteps == 5, "scan report must be readable in five steps");
                var reading = new com.google.gson.JsonObject();
                reading.addProperty("steps", readingSteps);
                reading.addProperty("ms", Math.round((System.nanoTime() - readStarted) / 1_000_000.0));
                trialJson.add("trials", trials);
                trialJson.add("reading", reading);
                trialJson.addProperty("completed", completedTrials);
                // Restore counters for the later layout matrix assertions.
                chosen.set(0); opened.set(0);
                String trialOutput = System.getenv("QUALLENS_TRIAL_OUTPUT");
                if (trialOutput != null) {
                    try { java.nio.file.Files.writeString(java.nio.file.Path.of(trialOutput), trialJson.toString()); }
                    catch (java.io.IOException failure) { throw new RuntimeException(failure); }
                }
                var scanView = new ReportView(com.google.gson.JsonParser.parseString("{\"taskType\":\"scan\",\"data\":{}}").getAsJsonObject(),
                    java.util.List.of(), "", java.util.List.of());
                documents.setReport(new QualityTask("scan", false, "scan", false), scanView);
                check(((Container) named(documents, "quallens.docs-list")).getComponentCount() == 2 && export.isEnabled(),
                    "a non-docs report must not erase the existing documents catalog");
                ((JComboBox<?>) named(documents, "quallens.docs-kind-filter")).setSelectedItem("function");
                check(named(documents, "quallens.docs-open-bbbbbbbbbbbbbbbbbbbbbbbb") != null &&
                    named(documents, "quallens.docs-open-aaaaaaaaaaaaaaaaaaaaaaaa") == null, "method filter keeps only methods");
                ((AbstractButton) named(documents, "quallens.docs-open-bbbbbbbbbbbbbbbbbbbbbbbb")).doClick(0);
                check("boundedValue".equals(documents.getDetailName()) && navigations.get() == 1,
                    "selecting a contract opens its detail and renames the host title");
                check(((JButton) named(documents, "quallens.docs-detail-preview")).isEnabled(), "methods also offer native Previewer rendering");
                var compilation = (WorkbenchNotice) named(documents, "quallens.docs-compile-receipt");
                var errorLink = named(documents, "quallens.docs-example-error");
                documents.compilationState(docsRun, "bbbbbbbbbbbbbbbbbbbbbbbb", "Compiler receipt", "Historical failure",
                    Color.RED, () -> { throw new AssertionError("stale compiler location must not be invoked"); });
                documents.refreshCompilationValidity(run -> run == docsRun);
                check(compilation.getMessage().contains("Compiler receipt") && errorLink.isVisible(),
                    "a current receipt retains its status and compiler link");
                documents.refreshCompilationValidity(run -> false);
                check((compilation.getMessage().contains("过期") || compilation.getMessage().contains("stale")) &&
                    !compilation.getMessage().contains("Historical failure") && !errorLink.isVisible() &&
                    !named(documents, "quallens.docs-example-compile").isEnabled(),
                    "an invalidated open receipt no longer displays its old status or compiler link");
                check("boundedValue".equals(documents.getDetailName()), "receipt invalidation keeps the selected contract");
                check(((JButton) named(documents, "quallens.docs-site")).isEnabled(), "details keep the header static-site action");
                var previousContent = frame.getContentPane();
                frame.setContentPane(documents); frame.setSize(460, 860); frame.validate(); layout(documents);
                var detailTitle = named(documents, "quallens.docs-detail-title");
                var detailTags = named(documents, "quallens.docs-detail-tag");
                check(detailTitle != null && detailTags != null && detailTags.isVisible(), "detail tags remain visible beside the title");
                int tagGap = detailTags.getX() - detailTitle.getX() - detailTitle.getWidth();
                check(tagGap >= 0 && tagGap <= com.intellij.util.ui.JBUI.scale(8),
                    "detail tags follow the title with a normal gap: " + tagGap);
                frame.setContentPane(previousContent); frame.validate();
                var detailHtml = ((JEditorPane) named(documents, "quallens.docs-detail-reader")).getText();
                int usedBy = Math.max(detailHtml.indexOf("使用页面"), detailHtml.indexOf("Used by pages"));
                int contract = Math.max(detailHtml.indexOf("契约"), detailHtml.indexOf("Contract"));
                check(usedBy >= 0 && contract >= 0 && usedBy < contract, "used-by section precedes the contract section");
                ((JButton) named(documents, "quallens.docs-site")).doClick(0);
                check(sitePreviews.get() == 2, "detail site preview uses the shared floating preview");
                ((JButton) named(documents, "quallens.docs-back-to-catalog")).doClick(0);
                check(documents.getDetailName() == null && navigations.get() == 2,
                    "the in-page action returns from detail to catalog");
                check(!documents.closeDetail(), "catalog has no further in-page back step");
                var noSite = docsRun.deepCopy();
                noSite.getAsJsonObject("data").remove("html");
                noSite.getAsJsonObject("data").add("site", new com.google.gson.JsonObject());
                documents.setReport(null, new ReportView(noSite, java.util.List.of(), "", java.util.List.of()));
                check(export.isEnabled() && !((JButton) named(documents, "quallens.docs-site")).isEnabled(),
                    "an empty site object keeps JSON export but disables site preview");
                // Preview plan accepts only Core's standalone page (one @Entry + @Preview) and keeps the bytes unchanged.
                var id = "48c19e873f54aaaaaaaaaaaa";
                var previewPage = "import { boundedValue as Subject } from '../utils/FaultCases';\n\n@Entry\n@Preview({ title: 'boundedValue' })\n" +
                    "@ComponentV2\nstruct QualLens_48c19e873f54 {\n  build() {\n    Button('调用 / Run').onClick((): void => {})\n  }\n}\n";
                java.util.function.Function<String, com.google.gson.JsonObject> previewRun = text -> {
                    var run = com.google.gson.JsonParser.parseString("{\"taskType\":\"docs\",\"inputHash\":\"h\",\"data\":{\"symbols\":[" +
                        "{\"id\":\"" + id + "\",\"kind\":\"function\",\"file\":\"entry/src/main/ets/utils/FaultCases.ets\"}],\"examples\":[" +
                        "{\"symbolId\":\"" + id + "\",\"status\":\"passed\",\"inputHash\":\"h\"," +
                        "\"file\":\"entry/src/main/ets/quallens_examples/QualLens_48c19e873f54.ets\"}]}}").getAsJsonObject();
                    run.getAsJsonObject("data").getAsJsonArray("examples").get(0).getAsJsonObject().addProperty("text", text);
                    return run;
                };
                var plan = io.quallens.service.ComponentPreviewPlan.Companion.from(previewRun.apply(previewPage), id);
                check(plan.getText().equals(previewPage) && plan.getRelative().equals("entry/src/main/ets/quallens_examples/QualLens_48c19e873f54.ets"),
                    "preview writes the generated page byte-for-byte");
                for (var invalid : java.util.List.of(previewPage.replace("@Entry\n", ""), previewPage.replace("@Preview({ title: 'boundedValue' })\n", ""),
                        previewPage + "\n@Entry\n@ComponentV2\nstruct Other {\n  build() {}\n}\n", previewPage.replace(".onClick(", ".onAppear("))) {
                    boolean rejected;
                    try { io.quallens.service.ComponentPreviewPlan.Companion.from(previewRun.apply(invalid), id); rejected = false; }
                    catch (IllegalArgumentException expected) { rejected = true; }
                    check(rejected, "preview rejects pages without the generated Entry/Preview header or click-only method call");
                }
                // 预览示例和报告导出都是产物：重复操作不能使当前报告失效。
                check(io.quallens.service.QualityInputFiles.INSTANCE.generatedExample(plan.getRelative()),
                    "managed preview examples are excluded from project quality inputs");
                check(!io.quallens.service.QualityInputFiles.INSTANCE.generatedExample("entry/src/main/ets/components/LabExamples.ets"),
                    "regular component sources remain project quality inputs");
                check(io.quallens.service.QualityInputFiles.INSTANCE.source("entry/src/main/ets/pages/Index.ets") &&
                    io.quallens.service.QualityInputFiles.INSTANCE.source("entry/src/main/ets/utils/FaultCases.ts"),
                    "ArkTS and TypeScript sources advance the source generation");
                check(!io.quallens.service.QualityInputFiles.INSTANCE.source("quallens-components.html") &&
                    !io.quallens.service.QualityInputFiles.INSTANCE.source("quallens-components.json") &&
                    !io.quallens.service.QualityInputFiles.INSTANCE.source("quallens-quality-0.1.0.zip"),
                    "exported report artifacts do not invalidate the current run");
                // 依赖锁属于独立输入：只淘汰依赖图结果，不再算配置或源码变化。
                check(io.quallens.service.QualityInputFiles.INSTANCE.dependencies("oh-package-lock.json5") &&
                    io.quallens.service.QualityInputFiles.INSTANCE.dependencies("entry/oh-package-lock.json5"),
                    "lockfiles advance only the dependency input generation");
                check(!io.quallens.service.QualityInputFiles.INSTANCE.configuration("oh-package-lock.json5") &&
                    !io.quallens.service.QualityInputFiles.INSTANCE.relevant("oh-package-lock.json5"),
                    "lockfiles are not configuration inputs");
                check(io.quallens.service.QualityInputFiles.INSTANCE.configuration("build-profile.json5") &&
                    io.quallens.service.QualityInputFiles.INSTANCE.relevant("build-profile.json5"),
                    "project configuration remains a configuration input");
                var checkForm = new CheckFormPanel(scope -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE);
                var checkRunning = new RunProgressPanel("check", () -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE);
                var findingOpened = new AtomicInteger();
                var checkResult = new CheckResultPanel(row -> { findingOpened.incrementAndGet(); return kotlin.Unit.INSTANCE; },
                    () -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE,
                    () -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE, mode -> kotlin.Unit.INSTANCE);
                var checkDetail = new FindingDetailPanel(() -> kotlin.Unit.INSTANCE,
                    row -> kotlin.Unit.INSTANCE, row -> kotlin.Unit.INSTANCE, row -> kotlin.Unit.INSTANCE);
                var faultForm = new FaultFormPanel(() -> kotlin.Unit.INSTANCE, path -> kotlin.Unit.INSTANCE,
                    () -> kotlin.Unit.INSTANCE, (path, kind, size) -> kotlin.Unit.INSTANCE);
                check(named(faultForm, "quallens.fault-ai") == null &&
                    named(faultForm, "quallens.fault-review-boundary") != null,
                    "fault import is rules-only and explains the explicit model review on the results page");
                var faultRunning = new RunProgressPanel("fault", () -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE);
                var faultResult = new FaultResultPanel(() -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE,
                    () -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE,
                    () -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE, (file, line, column) -> kotlin.Unit.INSTANCE,
                    () -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE,
                    toolId -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE);
                var docsCatalog = new DocsPanel(() -> kotlin.Unit.INSTANCE, run -> kotlin.Unit.INSTANCE,
                    (run, symbolId) -> kotlin.Unit.INSTANCE, run -> kotlin.Unit.INSTANCE, text -> kotlin.Unit.INSTANCE,
                    (run, symbolId) -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE);
                var runtimePanel = new RuntimePanel(() -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE);
                var historyPanel = new HistoryPanel(historyTask -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE);
                java.nio.file.Path uiDir;
                try { uiDir = java.nio.file.Files.createTempDirectory("quallens-ui-preferences"); }
                catch (java.io.IOException failure) { throw new RuntimeException(failure); }
                try {
                    var ui = new io.quallens.service.UiPreferences(uiDir);
                    check(ui.getState().getNotifyOnDone(), "UI preferences default notify on");
                    check(!ui.getState().getAiAssist(), "UI preferences default AI off");
                    ui.update(new io.quallens.service.UiPreferences.Options(false, "file", true, 7));
                    var reloaded = new io.quallens.service.UiPreferences(uiDir);
                    check(!reloaded.getState().getNotifyOnDone() && reloaded.getState().getDefaultScope().equals("file") &&
                        reloaded.getState().getAiAssist() && reloaded.getState().getReportRetentionDays() == 7,
                        "UI preferences persist atomically");
                    check(java.nio.file.Files.exists(uiDir.resolve(".quallens/agent/ui.json")), "UI preferences file exists");
                } finally {
                    try (var files = java.nio.file.Files.walk(uiDir)) {
                        files.sorted(java.util.Comparator.reverseOrder()).forEach(path -> {
                            try { java.nio.file.Files.deleteIfExists(path); } catch (java.io.IOException ignored) { }
                        });
                    } catch (java.io.IOException failure) { throw new RuntimeException(failure); }
                }
                docsCatalog.setReport(null, new ReportView(docsRun, java.util.List.of(), "", java.util.List.of()));
                docsCatalog.openDetail(docsRun.getAsJsonObject("data").getAsJsonArray("symbols").get(0).getAsJsonObject());
                var scanRun = com.google.gson.JsonParser.parseString("{\"runId\":\"fixture-scan-1\",\"taskType\":\"scan\",\"status\":\"completed\"," +
                    "\"startedAt\":\"2026-11-06T10:16:00+08:00\",\"finishedAt\":\"2026-11-06T10:17:42+08:00\",\"inputHash\":\"hash\"," +
                    "\"environment\":{},\"scope\":[\"a\",\"b\"],\"missing\":[\"未保存缓冲区\"],\"errors\":[],\"evidence\":[],\"findings\":[{" +
                    "\"id\":\"ARK-1\",\"ruleId\":\"arkui-test\",\"category\":\"state\",\"severity\":\"high\",\"confidence\":0.96," +
                    "\"file\":\"entry/src/main/ets/pages/Home.ets\",\"range\":{\"start\":0,\"end\":1},\"message\":\"LazyForEach 缺少 keyGenerator\"," +
                    "\"suggestion\":\"使用稳定 id\",\"applicableVersions\":\"API 26\",\"fixCapability\":\"safe-local\",\"status\":\"open\"," +
                    "\"evidence\":[\"Home.ets:124 · LazyForEach 仅两个参数\"],\"fixPlan\":{\"file\":\"entry/src/main/ets/pages/Home.ets\"," +
                    "\"revision\":\"1\",\"contentHash\":\"h\",\"edits\":[{\"start\":0,\"end\":1,\"expectedText\":\"LazyForEach(items)\"," +
                    "\"newText\":\"LazyForEach(items, key)\"}]}}]}").getAsJsonObject();
                var scanTask = new QualityTask("scan", false, "scan", false);
                scanTask.setStatus("completed"); scanTask.setResult(scanRun);
                var scanFinding = scanRun.getAsJsonArray("findings").get(0).getAsJsonObject();
                var scanRow = new FindingRow(scanFinding, 1, "entry/src/main/ets/pages/Home.ets:124:3");
                checkResult.setReport(scanTask, new ReportView(scanRun, java.util.List.of(scanRow), "", java.util.List.of()));
                var findings = (JList<?>) named(checkResult, "quallens.check-findings");
                check(findings != null && findings.getModel().getSize() == 1, "check result exposes the finding list");
                findings.setSelectedIndex(0);
                findings.dispatchEvent(new MouseEvent(findings, MouseEvent.MOUSE_CLICKED, System.currentTimeMillis(), 0,
                    1, 1, 1, false, MouseEvent.BUTTON1));
                check(findingOpened.get() == 0, "single click only selects a finding");
                findings.dispatchEvent(new MouseEvent(findings, MouseEvent.MOUSE_CLICKED, System.currentTimeMillis(), 0,
                    1, 1, 2, false, MouseEvent.BUTTON1));
                check(findingOpened.get() == 1, "double click opens the selected finding");
                findings.getActionMap().get("quallens.finding-open").actionPerformed(
                    new ActionEvent(findings, ActionEvent.ACTION_PERFORMED, "quallens.finding-open"));
                check(findingOpened.get() == 2, "Enter opens the selected finding");
                var ruleFilter = (JTextField) named(checkResult, "quallens.check-rule-id");
                check(ruleFilter != null, "rule ID filter must exist in the native result");
                ruleFilter.setText("arkui");
                check(findings.getModel().getSize() == 0, "rule filter matches a complete ID, not a prefix");
                ruleFilter.setText("arkui-test");
                check(findings.getModel().getSize() == 1 && scanRun.getAsJsonArray("findings").size() == 1,
                    "rule ID only filters the current native list");
                ruleFilter.setText("");
                scanRun.add("data", com.google.gson.JsonParser.parseString("""
                    {"ruleDetails":{"arkui-test":{"phase":"示例阶段","phaseEn":"Fixture phase",
                    "nearMiss":"示例反例","nearMissEn":"Fixture negative example"}}}
                    """));
                // 状态色按真实终态区分，运行卡不再固定为绿色。
                check(io.quallens.ui.QualityPresentation.INSTANCE.color("completed").equals(WorkbenchStyles.INSTANCE.getSuccess()) &&
                    io.quallens.ui.QualityPresentation.INSTANCE.color("incomplete").equals(WorkbenchStyles.INSTANCE.getWarning()) &&
                    !io.quallens.ui.QualityPresentation.INSTANCE.color("completed").equals(
                        io.quallens.ui.QualityPresentation.INSTANCE.color("incomplete")),
                    "task status colors follow completed/incomplete states");
                checkDetail.show(scanRow, scanTask);
                check(named(checkDetail, "quallens.rule-detail-nearMiss") != null,
                    "report rule details show the report's near-miss example");
                var removedEdit = named(checkDetail, "quallens.check-diff-removed-0-0");
                var addedEdit = named(checkDetail, "quallens.check-diff-added-0-0");
                check(removedEdit instanceof JTextArea && addedEdit instanceof JTextArea &&
                    ((JTextArea) removedEdit).getText().equals("- LazyForEach(items)") &&
                    ((JTextArea) addedEdit).getText().equals("+ LazyForEach(items, key)") &&
                    !removedEdit.getParent().getBackground().equals(addedEdit.getParent().getBackground()),
                    "inline safe fix presents distinct, selectable removed and added code");
                var crashRun = com.google.gson.JsonParser.parseString("{\"runId\":\"fixture-crash-1\",\"taskType\":\"crash\",\"status\":\"incomplete\"," +
                    "\"startedAt\":\"2026-11-06T10:15:00+08:00\",\"finishedAt\":\"2026-11-06T10:15:38+08:00\",\"inputHash\":\"hash\",\"environment\":{},\"scope\":[\"fault\"]," +
                    "\"missing\":[\"缺少 SourceMap\"],\"errors\":[],\"evidence\":[],\"findings\":[],\"data\":{" +
                    "\"facts\":{\"family\":\"js\",\"errorName\":\"TypeError\",\"message\":\"Cannot read property length of undefined\",\"sessionId\":\"s1\"," +
                    "\"frames\":[{\"raw\":\"at a (entry/src/main/ets/Page.ets:2:3)\",\"file\":\"entry/src/main/ets/Page.ets\",\"line\":2,\"column\":3}]}," +
                    "\"symbols\":{\"status\":\"completed\",\"summary\":\"已还原 1/1 个栈帧\",\"identityBasis\":\"caller-manifest\",\"missing\":[]," +
                    "\"frames\":[{\"raw\":\"at a (Page.ts:1:6)\",\"verified\":true,\"original\":{\"file\":\"entry/src/main/ets/Page.ets\",\"line\":2,\"column\":3}}]}," +
                    "\"freezeLink\":{\"status\":\"completed\",\"summary\":\"主线程阻塞\",\"missing\":[]," +
                    "\"waitChain\":[{\"from\":\"main\",\"to\":\"worker\",\"waitSeconds\":6,\"line\":12,\"kind\":\"lock\"}],\"cycles\":[]," +
                    "\"resources\":[{\"kind\":\"cpu\",\"value\":91,\"unit\":\"%\",\"state\":\"abnormal\",\"line\":20}],\"sampleCount\":3,\"hotspotCount\":1}," +
                    "\"errorCodeChains\":[{\"code\":\"2501000\",\"modules\":[{\"module\":\"sample\",\"heading\":\"Operation failed\"," +
                    "\"source\":\"hmos-apifault-analysis/references/knowledge/sample/error_codes.json\",\"sourceHash\":\"h\",\"startLine\":1,\"endLine\":2," +
                    "\"requiredEvidence\":[\"核对调用API与状态\"],\"exclusions\":[]}]}]," +
                    "\"candidates\":[{\"pattern\":{\"id\":\"p1\",\"name\":\"异步数据未就绪\",\"cause\":\"缓存尚未 hydrate\",\"fix\":\"补齐空态\"}," +
                    "\"confidence\":0.85,\"evidenceIds\":[\"fact:message\"]}],\"top1\":{\"pattern\":{\"id\":\"p1\",\"name\":\"异步数据未就绪\"}," +
                    "\"confidence\":0.85,\"evidenceIds\":[\"fact:message\"]},\"ai\":{\"status\":\"not-configured\"}," +
                    "\"reproduction\":{\"environment\":\"Pixel 8\",\"build\":\"release\",\"session\":\"s1\",\"triggerPath\":\"冷启动\",\"expected\":\"空态\"," +
                    "\"actual\":\"TypeError\",\"evidence\":\"3 帧\",\"next\":\"补 SourceMap\"},\"association\":{\"status\":\"unavailable\",\"missing\":[\"会话\"]}}}").getAsJsonObject();
                var crashTask = new QualityTask("crash", false, "crash", false);
                crashTask.setStatus("incomplete"); crashTask.setResult(crashRun);
                for (var reason : java.util.List.of("original-identity-conflict", "original-sample-limit",
                    "original-sample-conflict", "sample-limit", "sample-conflict")) {
                    var freezeRun = crashRun.deepCopy();
                    var freezeData = freezeRun.getAsJsonObject("data");
                    freezeData.getAsJsonObject("facts").addProperty("family", "freeze");
                    var receipt = new com.google.gson.JsonObject();
                    receipt.addProperty("status", "rejected");
                    receipt.addProperty("reason", reason);
                    freezeData.add("freezeSupplement", receipt);
                    crashTask.setResult(freezeRun);
                    faultResult.setReport(crashTask, new ReportView(freezeRun, java.util.List.of(), "", java.util.List.of()), "");
                    boolean replace = reason.startsWith("original-");
                    check((named(faultResult, "quallens.fault-freeze-replace-original") != null) == replace,
                        "replace the Freeze original only for a problem with the original: " + reason);
                    check((named(faultResult, "quallens.fault-freeze-sample") != null) != replace,
                        "choose another attachment only for an attachment problem: " + reason);
                }
                crashTask.setResult(crashRun);
                faultResult.setReport(crashTask, new ReportView(crashRun, java.util.List.of(), "", java.util.List.of()), "");
                // 异步页面必须显示行内加载态，完成后隐藏；隐藏时不占布局高度。
                home.update("QualLensDebugKit", "entry", "API 26", "starting", java.util.List.of(recentTask));
                check(named(home, "quallens.home-loading").isVisible(), "home shows a loading state while Core is connecting");
                home.update("QualLensDebugKit", "entry", "API 26", "ready", java.util.List.of(recentTask));
                check(!named(home, "quallens.home-loading").isVisible(), "home hides the loading state when Core is ready");
                knowledge.loading(true, "读取中");
                check(named(knowledge, "quallens.knowledge-loading").isVisible(), "knowledge shows a loading state while reading");
                knowledge.loading(false, "");
                check(!named(knowledge, "quallens.knowledge-loading").isVisible(), "knowledge hides the loading state after reading");
                evolution.loading(true, "核验中");
                check(named(evolution, "quallens.evolution-loading").isVisible(), "evolution shows a loading state while checking");
                evolution.loading(false, "");
                check(!named(evolution, "quallens.evolution-loading").isVisible(), "evolution hides the loading state after checking");
                var runningDocs = new QualityTask("docs", false, "docs", false);
                runningDocs.setStatus("running");
                documents.updateTask(runningDocs);
                check(named(documents, "quallens.docs-loading").isVisible(), "documents show a loading state while generating");
                documents.updateTask(null);
                check(!named(documents, "quallens.docs-loading").isVisible(), "documents hide the loading state when idle");
                preferences.busy("读取中");
                check(named(preferences, "quallens.settings-loading").isVisible(), "settings shows a loading state while reading");
                preferences.idle();
                check(!named(preferences, "quallens.settings-loading").isVisible(), "settings hides the loading state when idle");
                var layoutPages = new java.util.ArrayList<JComponent>();
                java.util.Collections.addAll(layoutPages,
                    knowledge, tools, preferences, evolution, documents, reviewForm, reviewResult,
                    designResult, assetsForm, assetsResult,
                    home, checkForm, checkRunning, checkResult, checkDetail, faultForm, faultRunning, faultResult,
                    docsCatalog, runtimePanel, historyPanel, resultPanel);
                var minimumReportWidth = new java.util.TreeMap<Integer, Integer>();
                for (var page : layoutPages) {
                    frame.setContentPane(page);
                    var widths = new int[]{260, 320, 460, 600, 920, 1440};
                    for (int themeIndex = 0; themeIndex < 3; themeIndex++) {
                        boolean dark = themeIndex == 1, contrastMode = themeIndex == 2;
                        String theme = contrastMode ? "high-contrast" : dark ? "dark" : "light";
                        for (float scale : new float[]{1f, 1.25f, 1.5f}) for (int width : widths) {
                        com.intellij.ui.JBColor.setDark(dark);
                        UIManager.put("quallens.highContrast", contrastMode);
                        com.intellij.ui.scale.JBUIScale.setUserScaleFactor(scale);
                        UIManager.put("Label.font", baseFont.deriveFont(baseFont.getSize2D() * scale));
                        SwingUtilities.updateComponentTreeUI(page);
                        int height = page == designResult && width < 920 ? (width == 260 ? 360 : 600) : 860;
                        frame.setSize(width, height);
                        frame.validate();
                        // The prepared report can be measured at the requested content size even
                        // if the undisplayed window peer reports a previous size.
                        if (page == resultPanel) page.setSize(width, height);
                        layout(page);
                        verifyButtons(page);
                        verifyAccessible(page, page.getClass().getSimpleName() + "/" + width + "/" + scale + "/" + theme);
                        // 视觉合同：正文与语义色对比度、可访问名称在每个窗口/字号/主题组合下都必须成立。
                        verifyContrast(theme, width, scale);
                        var focusTarget = firstFocusableButton(page);
                        if (firstButton(page) != null)
                            check(focusTarget != null, "no interactive control can take focus at " + width + "/" + scale);
                        if (focusTarget != null) {
                            var accessible = focusTarget.getAccessibleContext();
                            check(accessible != null && (accessible.getAccessibleName() != null || focusTarget.getToolTipText() != null),
                                "interactive control lacks an accessible label at " + width + "/" + scale);
                        }
                        if (page == checkForm && width == 920 && scale == 1f) {
                            var start = named(checkForm, "quallens.check-start");
                            check(start.getWidth() > 0 && start.getWidth() <= start.getPreferredSize().width,
                                "start check keeps its natural width in a wide pane");
                        }
                        if (page == home && width == 920 && scale == 1f) {
                            var first = named(home, "quallens.home-check");
                            var second = named(home, "quallens.home-fault");
                            check(first.getY() == second.getY() && first.getX() + first.getWidth() <= second.getX(),
                                "wide home uses two task columns without overlap");
                        }
                        if (page == home && width == 1440 && scale == 1f) {
                            var grid = (Container) named(home, "quallens.home-tasks");
                            check(grid != null && grid.getComponentCount() >= 4, "home task grid exposes four entries");
                            var first = grid.getComponent(0);
                            var second = grid.getComponent(1);
                            var fourth = grid.getComponent(3);
                            check(first.getY() == fourth.getY() && first.getX() < second.getX() &&
                                second.getX() < fourth.getX() && fourth.getX() + fourth.getWidth() <= grid.getWidth(),
                                "wide home uses four task columns without overlap");
                        }
                        if (page == resultPanel && width >= 920) {
                            var reportColumn = (JPanel) named(resultPanel, "quallens.result-column");
                            int readingWidth = reportColumn.getComponent(0).getWidth();
                            check(readingWidth >= width * .82,
                                "result reading surface uses at least 82% of the wide pane: requested=" + width +
                                    ", pane=" + page.getWidth() +
                                    ", available=" + reportColumn.getWidth() + ", reading=" + readingWidth +
                                    ", scale=" + scale + ", dark=" + dark);
                            minimumReportWidth.merge(width, readingWidth, Math::min);
                        }
                        if (page == checkResult && width == 920 && scale == 1f) {
                            var overview = (JPanel) named(checkResult, "quallens.run-strip");
                            check(overview.getComponentCount() == 4 && overview.getComponent(0).getY() == overview.getComponent(3).getY(),
                                "wide report overview fits four cards in one row");
                        }
                        if (page == designResult) {
                            // A second layout uses widths obtained after the viewport was resized.
                            layout(page);
                            var swatches = named(page, "quallens.design-review-palette");
                            var token = (JTextArea) named(page, "quallens.design-review-role-token-0");
                            var status = (JTextArea) named(page, "quallens.design-review-role-status-0");
                            check(swatches.getHeight() >= swatches.getPreferredSize().height &&
                                token.getHeight() >= token.getPreferredSize().height &&
                                status.getHeight() >= status.getPreferredSize().height &&
                                !token.getBounds().intersects(status.getBounds()),
                                "design palette and role lines are not clipped at " + width + "/" + scale);
                            check(token.getText().equals(longPaletteToken) && token.getHeight() >=
                                token.getFontMetrics(token.getFont()).getHeight() &&
                                (width >= 920 || token.getHeight() > token.getFontMetrics(token.getFont()).getHeight()),
                                "long palette token reflows without dropping characters at " + width + "/" + scale);
                        }
                        if (page == preferences) {
                            var settingsTabs = (JTabbedPane) named(preferences, "quallens.settings-tabs");
                            int expectedPlacement = width >= com.intellij.util.ui.JBUI.scale(840)
                                ? JTabbedPane.LEFT : JTabbedPane.TOP;
                            check(settingsTabs.getTabPlacement() == expectedPlacement,
                                "settings tabs use responsive placement at " + width + "/" + scale + ": " +
                                    settingsTabs.getTabPlacement());
                            if (width == 1440) {
                                check(settingsTabs.getWidth() >= width * .82 &&
                                    settingsTabs.getWidth() <= com.intellij.util.ui.JBUI.scale(1240),
                                    "wide settings uses available space up to a readable content limit");
                            }
                            if (settingsTabs.getTabPlacement() == JTabbedPane.LEFT) {
                                var general = (JComponent) named(page, "quallens.settings-section-general");
                                var tab = settingsTabs.getBoundsAt(0);
                                var content = SwingUtilities.convertPoint(general, 0, 0, settingsTabs);
                                check(tab.width >= com.intellij.util.ui.JBUI.scale(128) &&
                                    content.x - (tab.x + tab.width) >= com.intellij.util.ui.JBUI.scale(16),
                                    "wide settings has a readable navigation column and content gutter");
                                for (String choiceId : new String[]{"scope", "retention"}) {
                                    var choices = (JPanel) named(page, "quallens.settings-general-" + choiceId);
                                    check(choices.getParent().getParent().getHeight() <= com.intellij.util.ui.JBUI.scale(80),
                                        "wide settings row does not keep obsolete wrapping height: " + choiceId);
                                    for (var control : choices.getComponents()) {
                                        var option = (AbstractButton) control;
                                        int textWidth = option.getFontMetrics(option.getFont().deriveFont(Font.BOLD)).stringWidth(option.getText());
                                        check(option.getWidth() >= textWidth + option.getInsets().left + option.getInsets().right &&
                                            option.getHeight() == option.getPreferredSize().height,
                                            "wide settings shows complete, compact choice: " + option.getText());
                                    }
                                }
                            }
                        }
                        if (page == home) verifyRecentReportLayout(home, width, scale, theme);
                        if (page == documents && width == 460 && scale == 1f) {
                            var searchBar = named(documents, "quallens.docs-search-bar");
                            var filters = named(documents, "quallens.docs-filters");
                            check(searchBar != null && filters != null &&
                                searchBar.getY() + searchBar.getHeight() / 2 == filters.getY() + filters.getHeight() / 2,
                                "docs search and filters are vertically centered on one row at 460px: search=" +
                                    (searchBar == null ? "null" : searchBar.getBounds()) + " filters=" +
                                    (filters == null ? "null" : filters.getBounds()));
                            var preview = named(documents, "quallens.docs-preview-bbbbbbbbbbbbbbbbbbbbbbbb");
                            var copy = named(documents, "quallens.docs-copy-bbbbbbbbbbbbbbbbbbbbbbbb");
                            check(preview != null && copy != null && preview.getY() == copy.getY(),
                                "row preview and copy icons share the right-side action line");
                            check(((JButton) named(documents, "quallens.docs-generate")).getText().isEmpty() &&
                                ((JButton) named(documents, "quallens.docs-export")).getText().isEmpty() &&
                                ((JButton) named(documents, "quallens.docs-site")).getText().isEmpty(),
                                "page actions are icon-only");
                            check(((JButton) named(documents, "quallens.docs-open-bbbbbbbbbbbbbbbbbbbbbbbb")).getHorizontalAlignment() ==
                                SwingConstants.LEFT, "catalog names are left aligned");
                        }
                        if (page == documents && width == 260 && scale == 1.5f) {
                            var header = named(documents, "quallens.docs-header");
                            var actions = named(documents, "quallens.docs-header-actions");
                            check(header != null && actions != null && actions.getY() + actions.getHeight() <= header.getHeight(),
                                "docs actions remain contained in the narrow header");
                        }
                        if (page == home && width == 460 && scale == 1f && !dark && !contrastMode) {
                            var checkRow = (JButton) named(home, "quallens.home-check");
                            var checkText = firstTextArea(checkRow);
                            check(checkText != null, "task row exposes clickable text");
                            clickText(checkText);
                            check(chosen.get() == 1, "clicking task text starts the task");
                            var reportRow = (JButton) named(home, "quallens.home-report-recent-scan-1");
                            var reportText = firstTextArea(reportRow);
                            check(reportText != null, "report row exposes clickable text");
                            clickText(reportText);
                            check(opened.get() == 1, "clicking report text opens the result");
                        }
                        String snapshots = System.getenv("QUALLENS_NATIVE_SNAPSHOTS");
                        if (snapshots != null && (page == home || page == checkResult || page == resultPanel || page == preferences)) {
                            var label = page.getName() == null ? page.getClass().getSimpleName() : page.getName();
                            var contractImage = new java.awt.image.BufferedImage(Math.max(1, page.getWidth()),
                                Math.max(1, page.getHeight()), java.awt.image.BufferedImage.TYPE_INT_ARGB);
                            var contractGraphics = contractImage.createGraphics(); page.printAll(contractGraphics);
                            contractGraphics.dispose();
                            try { javax.imageio.ImageIO.write(contractImage, "png", java.nio.file.Path.of(snapshots,
                                "contract-" + label + "-" + width + "-" + scale + "-" + (dark ? "dark" : "light") + ".png").toFile()); }
                            catch (java.io.IOException failure) { throw new RuntimeException(failure); }
                        }
                        if (snapshots != null && page == preferences && width == 920 && scale == 1f && !dark && !contrastMode) {
                            var image = new java.awt.image.BufferedImage(page.getWidth(), Math.max(1, page.getHeight()),
                                java.awt.image.BufferedImage.TYPE_INT_ARGB);
                            var graphics = image.createGraphics(); page.printAll(graphics); graphics.dispose();
                            try { javax.imageio.ImageIO.write(image, "png", java.nio.file.Path.of(snapshots, "page-preferences-920.png").toFile()); }
                            catch (java.io.IOException failure) { throw new RuntimeException(failure); }
                        }
                        if (snapshots != null && width == 460 && scale == 1f && !dark && !contrastMode) {
                            if (page == documents) {
                                var scroll = (JScrollPane) named(documents, "quallens.docs-scroll");
                                scroll.getViewport().setViewPosition(new Point(0, 0));
                                layout(page);
                            }
                            var image = new java.awt.image.BufferedImage(page.getWidth(), Math.max(1, page.getHeight()),
                                java.awt.image.BufferedImage.TYPE_INT_ARGB);
                            var graphics = image.createGraphics(); page.printAll(graphics); graphics.dispose();
                            String label = page == documents ? "docs-main" :
                                page.getName() == null ? page.getClass().getSimpleName() : page.getName();
                            try { javax.imageio.ImageIO.write(image, "png", java.nio.file.Path.of(snapshots, "page-" + label + ".png").toFile()); }
                            catch (java.io.IOException failure) { throw new RuntimeException(failure); }
                            if (page == documents) {
                                var scroll = (JScrollPane) named(documents, "quallens.docs-scroll");
                                scroll.getViewport().setViewPosition(new Point(0, com.intellij.util.ui.JBUI.scale(220)));
                                layout(page);
                                var listImage = new java.awt.image.BufferedImage(page.getWidth(), Math.max(1, page.getHeight()),
                                    java.awt.image.BufferedImage.TYPE_INT_ARGB);
                                var listGraphics = listImage.createGraphics(); page.printAll(listGraphics); listGraphics.dispose();
                                try { javax.imageio.ImageIO.write(listImage, "png", java.nio.file.Path.of(snapshots, "page-docs-list.png").toFile()); }
                                catch (java.io.IOException failure) { throw new RuntimeException(failure); }
                            }
                        }
                        }
                    }
                }
                System.out.println("Native report reading widths (pane -> minimum, all themes at 100/125/150%): " + minimumReportWidth);
            } finally {
                UIManager.put("quallens.highContrast", false);
                com.intellij.ui.JBColor.setDark(false);
                com.intellij.ui.scale.JBUIScale.setUserScaleFactor(1f);
                composer.dispose(); frame.dispose();
            }
        });
        if (recentOnly) return;
        System.out.println("Native components: draft, steering, cancellation, IME event, scope menu, document detail return and 260/320/460/600/920/1440 containment passed");
        System.out.println("Native visual contract: 260/320/460/600/920/1440 x 100/125/150% x light/dark/high-contrast passed (54 grid points per page)");
    }
    /** M3：颜色不变量在浅色、深色与高对比下都必须达到 4.5:1。 */
    static void verifyContrast(String theme, int width, float scale) {
        var s = WorkbenchStyles.INSTANCE;
        var pairs = new Color[][]{
            {s.getText(), s.getCanvas()}, {s.getText(), s.getSurface()}, {s.getText(), s.getCard()},
            {s.getMuted(), s.getSurface()}, {s.getMuted(), s.getCanvas()}, {s.getTertiary(), s.getSurface()},
            {s.getAccent(), s.getSurface()}, {s.getOnAccent(), s.getPrimaryFill()},
            {s.getSuccess(), s.getSurface()}, {s.getWarning(), s.getSurface()}, {s.getDanger(), s.getSurface()}
        };
        for (var pair : pairs) {
            double ratio = contrast(pair[0], pair[1]);
            check(ratio >= 4.5, "contrast below 4.5:1 at " + width + "/" + scale + "/" + theme +
                String.format(java.util.Locale.ROOT, " (%.2f)", ratio));
        }
    }

    /** M3：所有可见按钮与下拉框需要可访问名称、文本或提示。 */
    static void verifyAccessible(Container root, String context) {
        for (var child : root.getComponents()) {
            if (child instanceof JComponent comp && !comp.isVisible()) continue;
            if (child instanceof AbstractButton button) {
                // Swing 自带的页签滚动箭头属于 LAF 内部实现，无产品可访问名称。
                String cls = button.getClass().getName();
                if (cls.startsWith("javax.swing.plaf.") || cls.startsWith("com.apple.laf.") ||
                    cls.startsWith("sun.swing.") || button.getParent() instanceof JComboBox<?>) continue;
                var accessible = button.getAccessibleContext();
                String name = accessible == null ? null : accessible.getAccessibleName();
                boolean labeled = (name != null && !name.isBlank()) ||
                    (button.getToolTipText() != null && !button.getToolTipText().isBlank()) ||
                    (button.getText() != null && !button.getText().isBlank());
                check(labeled, "button lacks accessible label at " + context + ": class=" + button.getClass().getName() +
                    " name=" + button.getName() + " parent=" + (button.getParent() == null ? "null" : button.getParent().getClass().getName()));
            } else if (child instanceof JComboBox<?> combo) {
                var accessible = combo.getAccessibleContext();
                String name = accessible == null ? null : accessible.getAccessibleName();
                boolean labeled = (name != null && !name.isBlank()) ||
                    (combo.getToolTipText() != null && !combo.getToolTipText().isBlank());
                check(labeled, "combo lacks accessible label at " + context + ": " + combo.getName());
            }
            if (child instanceof Container nested) verifyAccessible(nested, context);
        }
    }

    static void verifyButtons(Container container) {
        for (var child : container.getComponents()) {
            if (child instanceof JButton button && button.isVisible() && container.getWidth() > 0) {
                check(button.getX() >= 0 && button.getX() + button.getWidth() <= container.getWidth(),
                    "page action contained: " + button.getName() + " " + container.getWidth() + " x=" + button.getX() +
                        " w=" + button.getWidth() + " font=" + button.getFont().getSize2D());
                if (button instanceof WorkbenchButton)
                    check(button.getWidth() <= button.getPreferredSize().width + 1,
                        "action button keeps natural width: " + button.getName() + " " +
                            button.getWidth() + "/" + button.getPreferredSize().width);
            }
            if (child instanceof Container nested) verifyButtons(nested);
        }
    }
}
