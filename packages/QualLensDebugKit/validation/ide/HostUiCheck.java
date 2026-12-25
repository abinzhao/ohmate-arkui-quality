import com.intellij.openapi.application.PathManager;
import com.intellij.openapi.project.ProjectManager;
import com.intellij.openapi.wm.ToolWindowManager;
import com.intellij.openapi.vfs.LocalFileSystem;
import com.intellij.openapi.fileEditor.FileDocumentManager;
import com.intellij.openapi.fileEditor.FileEditorManager;
import com.intellij.openapi.command.undo.UndoManager;
import com.google.gson.JsonObject;
import com.sun.tools.attach.VirtualMachine;
import javax.swing.*;
import javax.swing.text.JTextComponent;
import java.awt.*;
import java.awt.event.ActionEvent;
import java.awt.image.BufferedImage;
import java.lang.instrument.Instrumentation;
import java.nio.file.*;
import java.util.*;
import java.util.List;
import java.util.concurrent.*;
import java.util.function.BooleanSupplier;
import javax.imageio.ImageIO;

/**
 * Opt-in integration check attached to an isolated, real DevEco process.
 * No standalone Application or model substitute. Does not prove physical IME or screen-reader behavior.
 */
public class HostUiCheck {
    private static final List<String> passed = new ArrayList<>();
    private static Container root;
    private static com.intellij.openapi.wm.ToolWindow toolWindow;
    private static Path output;
    private static volatile Throwable asyncFailure;
    /** 标题栏动作是宿主绘制的 ActionButton；按 WorkbenchTitleAction.actionId 定位，不依赖内容区自绘头部。 */
    private static final Set<String> titleActions = Set.of("quallens.back", "quallens.open-history", "quallens.new-task",
        "quallens.open-documents", "quallens.open-settings");
    private static com.intellij.openapi.actionSystem.impl.ActionButton titleButton(Container parent, String id) {
        for (Component child : parent.getComponents()) {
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
    private static com.intellij.openapi.actionSystem.impl.ActionButton titleButton(String id) {
        var decorator = ((com.intellij.openapi.wm.ex.ToolWindowEx) toolWindow).getDecorator();
        var button = titleButton(decorator, id);
        check(button != null && button.isEnabled(), "title action unavailable: " + id);
        return button;
    }
    private static void check(boolean ok, String message) { if (!ok) throw new AssertionError(message); }
    private static <T> T ui(Callable<T> action) throws Exception {
        var task = new FutureTask<>(action);
        EventQueue.invokeLater(task);
        return task.get(15, TimeUnit.SECONDS);
    }
    private static <T> T writeUi(Callable<T> action) throws Exception {
        var task = new FutureTask<>(action);
        com.intellij.openapi.application.ApplicationManager.getApplication().invokeLater(task,
            com.intellij.openapi.application.ModalityState.defaultModalityState());
        return task.get(30, TimeUnit.SECONDS);
    }
    private static byte[] normalized(byte[] bytes) {
        return bytes == null ? null : new String(bytes, java.nio.charset.StandardCharsets.UTF_8)
            .replace("\r\n", "\n").replace('\r', '\n').getBytes(java.nio.charset.StandardCharsets.UTF_8);
    }
    private static byte[] cleanBuildFixture(byte[] original) {
        String before = new String(original, java.nio.charset.StandardCharsets.UTF_8);
        String fixture = before.replace("import { quallensQuality } from '../../build/node/hvigor-plugin.cjs';", "")
            .replace("plugins: [quallensQuality()]", "plugins: []");
        check(!fixture.equals(before) && !fixture.contains("quallensQuality"), "unique project must have the expected handwritten build fixture");
        return fixture.getBytes(java.nio.charset.StandardCharsets.UTF_8);
    }
    private static void restoreBuildFixture(Path project, byte[] original) throws Exception {
        byte[] clean = cleanBuildFixture(original);
        check(Arrays.equals(normalized(clean), normalized(effective(project, "hvigorfile.ts"))),
            "test fixture changed; preserve it for recovery");
        writeUi(() -> {
            var file = LocalFileSystem.getInstance().findFileByNioFile(project.resolve("hvigorfile.ts"));
            com.intellij.openapi.application.ApplicationManager.getApplication().runWriteAction(() -> {
                try { file.setBinaryContent(original); } catch (Exception failure) { throw new RuntimeException(failure); }
            });
            var documents = FileDocumentManager.getInstance();
            var document = documents.getCachedDocument(file);
            if (document != null) documents.reloadFromDisk(document);
            return null;
        });
        check(Arrays.equals(original, Files.readAllBytes(project.resolve("hvigorfile.ts"))), "original build fixture not restored byte for byte");
    }
    private static Component named(Container parent, String name) {
        for (Component child : parent.getComponents()) {
            if (name.equals(child.getName())) return child;
            if (child instanceof Container nested) { var result = named(nested, name); if (result != null) return result; }
        }
        return null;
    }
    private static Object field(Object target, String name) throws ReflectiveOperationException {
        var field = target.getClass().getDeclaredField(name); field.setAccessible(true); return field.get(target);
    }
    private static AbstractButton button(String name) {
        var component = named(root, name);
        check(component instanceof AbstractButton && component.isShowing() && component.isEnabled(), "button unavailable: " + name);
        return (AbstractButton) component;
    }
    private static void click(String name) throws Exception {
        ui(() -> { if (titleActions.contains(name)) titleButton(name).click(); else button(name).doClick(); return null; });
    }
    private static void modalClick(String name) throws Exception {
        // A background task can be terminal before the EDT publishes its action state.
        await("modal action ready: " + name, () -> {
            var target = named(root, name);
            return target instanceof AbstractButton && target.isShowing() && target.isEnabled();
        });
        ui(() -> {
            var target = button(name);
            EventQueue.invokeLater(() -> {
                try { target.doClick(); } catch (Throwable failure) { asyncFailure = failure; }
            });
            return null;
        });
    }
    private static <T> T visible(Class<T> type, Container parent) {
        for (Component child : parent.getComponents()) {
            if (child.isShowing() && type.isInstance(child)) return type.cast(child);
            if (child instanceof Container nested) { T result = visible(type, nested); if (result != null) return result; }
        }
        return null;
    }
    private static <T> T dialog(Class<T> type) {
        for (Window window : Window.getWindows()) if (window.isShowing() && window instanceof Dialog) {
            var result = visible(type, window); if (result != null) return result;
        }
        return null;
    }
    private static void confirm() throws Exception {
        await("review dialog", () -> dialog(JOptionPane.class) != null);
        ui(() -> { dialog(JOptionPane.class).setValue(JOptionPane.OK_OPTION); return null; });
    }
    private static void await(String name, BooleanSupplier condition) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(90);
        while (!ui(condition::getAsBoolean)) {
            if (asyncFailure != null) throw new AssertionError("asynchronous UI action", asyncFailure);
            if (System.nanoTime() > deadline) throw new AssertionError("timeout: " + name + "; focus=" + ui(() -> {
                var owner = KeyboardFocusManager.getCurrentKeyboardFocusManager().getFocusOwner();
                return owner == null ? "none" : owner.getClass().getName() + "/" + owner.getName();
            }));
            // A bounded integration wait for asynchronous Bridge/EDT work, never on the EDT.
            Thread.sleep(100);
        }
    }
    private static String text(String name) {
        Component component = named(root, name);
        return component instanceof JTextComponent input ? input.getText() :
            component instanceof JLabel label ? label.getText() : "";
    }
    private static void snapshot(String name) throws Exception {
        snapshot(root, name);
    }
    private static void snapshot(Component component, String name) throws Exception {
        ui(() -> {
            check(component.isShowing() && component.getWidth() > 0, "host workbench must be displayed");
            var image = new BufferedImage(component.getWidth(), component.getHeight(), BufferedImage.TYPE_INT_ARGB);
            var graphics = image.createGraphics();
            component.paintAll(graphics); graphics.dispose();
            ImageIO.write(image, "png", output.resolve(name + ".png").toFile());
            return null;
        });
    }
    private static JDialog knowledgeWindow() {
        for (var window : Window.getWindows()) {
            if (window instanceof JDialog dialog && dialog.isShowing() && named(dialog, "quallens.knowledge") != null) return dialog;
        }
        return null;
    }
    private static void tabs(int index) throws Exception {
        ui(() -> { ((JTabbedPane) named(root, "quallens.settings-tabs")).setSelectedIndex(index); return null; });
    }
    private static void settingsTool(String action) throws Exception {
        ui(() -> {
            var controller = field(root, "controller");
            controller.getClass().getMethod("settingsTool", String.class).invoke(controller, action);
            return null;
        });
    }
    private static void title(String chinese, String english) throws Exception {
        await("host title " + chinese, () -> {
            var content = toolWindow.getContentManager().getContent(0);
            return content != null && List.of(chinese, english).contains(content.getDisplayName());
        });
    }
    private static Object newest() {
        try {
            var service = field(field(root, "controller"), "service");
            var tasks = (List<?>) service.getClass().getMethod("getTasks").invoke(service);
            return tasks.isEmpty() ? null : tasks.getLast();
        } catch (ReflectiveOperationException failure) { throw new AssertionError(failure); }
    }
    private static String status(Object task) {
        try { return (String) task.getClass().getMethod("getStatus").invoke(task); }
        catch (Exception error) { throw new RuntimeException(error); }
    }
    private static JsonObject result(Object task) {
        try { return (JsonObject) task.getClass().getMethod("getResult").invoke(task); }
        catch (Exception error) { throw new RuntimeException(error); }
    }
    private static Object newTask(String control) throws Exception {
        Object before = ui(HostUiCheck::newest);
        click(control);
        await("new task after " + control, () -> newest() != null && newest() != before);
        return ui(HostUiCheck::newest);
    }
    /** 检查、故障与文档由表单按钮直接启动，不经过输入区发送。 */
    private static Object startTask(String control) throws Exception {
        Object before = ui(HostUiCheck::newest);
        click(control);
        await("new task after " + control, () -> newest() != null && newest() != before);
        return ui(HostUiCheck::newest);
    }
    private static List<?> crashTasks() {
        try {
            var service = field(field(root, "controller"), "service");
            var tasks = (List<?>) service.getClass().getMethod("getTasks").invoke(service);
            var matching = new ArrayList<>();
            for (var task : tasks) {
                if ("crash".equals(task.getClass().getMethod("getType").invoke(task)) &&
                    !Boolean.TRUE.equals(task.getClass().getMethod("getArchived").invoke(task))) matching.add(task);
            }
            return matching;
        } catch (ReflectiveOperationException failure) { throw new AssertionError(failure); }
    }
    private static Object importedCrash(Path archive) throws Exception {
        var before = ui(HostUiCheck::crashTasks);
        String hash = java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256")
            .digest(Files.readAllBytes(archive)));
        click("quallens.fault-start");
        var matched = new ArrayList<>();
        await("crash task for the selected ZIP", () -> {
            for (var task : crashTasks()) {
                if (before.contains(task)) continue;
                try {
                    var input = (JsonObject) task.getClass().getMethod("getCrashInput").invoke(task);
                    if (input == null || !input.has("importPath")) continue;
                    var copy = Path.of(input.get("importPath").getAsString());
                    if (copy.getParent().getFileName().toString().equals(hash)) matched.add(task);
                } catch (ReflectiveOperationException failure) { throw new AssertionError(failure); }
            }
            return !matched.isEmpty();
        });
        check(matched.size() == 1, "expected one crash task for the selected ZIP");
        return matched.getFirst();
    }
    /** 高级任务仍可通过白名单命令触发，避免把内部工具重新铺回首页。 */
    private static void command(String text) throws Exception {
        ui(() -> { ((JTextArea) named(root, "quallens.command")).setText(text); return null; });
    }
    private static void terminal(Object task, String expected) throws Exception {
        await("task terminal", () -> !Set.of("queued", "running").contains(status(task)));
        check(expected.equals(status(task)), "task expected " + expected + " but was " + status(task) + ": " + task);
    }
    private static void evolution() throws Exception {
        settingsTool("evolution");
        await("candidate settings loaded", () -> named(root, "quallens.evolution-toggle").isEnabled());
    }
    private static Object candidateChange() throws Exception {
        Object before = ui(HostUiCheck::newest);
        click("quallens.evolution-toggle"); confirm();
        await("candidate task", () -> newest() != null && newest() != before);
        await("approval card", () -> named(root, "quallens.approval-allow").isShowing() &&
            named(root, "quallens.approval-allow").isEnabled());
        return ui(HostUiCheck::newest);
    }
    private static void approvalFlow() throws Exception {
        evolution();
        String original = ui(() -> button("quallens.evolution-toggle").getText());
        Object denied = candidateChange();
        snapshot("approval");
        click("quallens.approval-deny");
        terminal(denied, "failed");
        check(denied.toString().contains("APPROVAL_REJECTED"), "denial must retain its explicit reason");
        evolution();
        check(original.equals(ui(() -> button("quallens.evolution-toggle").getText())), "denial changed candidate settings");
        Object cancelled = candidateChange();
        click("quallens.stop");
        terminal(cancelled, "cancelled");
        evolution();
        check(original.equals(ui(() -> button("quallens.evolution-toggle").getText())), "cancellation changed candidate settings");
        Object allowed = candidateChange();
        click("quallens.approval-allow"); terminal(allowed, "completed");
        try {
            evolution();
            check(!original.equals(ui(() -> button("quallens.evolution-toggle").getText())), "approval did not change settings");
        } finally {
            Object restore = candidateChange();
            click("quallens.approval-allow"); terminal(restore, "completed");
        }
        evolution();
        check(original.equals(ui(() -> button("quallens.evolution-toggle").getText())), "candidate settings not restored");
        passed.add("approval-deny-cancel-allow-restore");
        click("quallens.new-task");
    }
    private static byte[] effective(Path project, String relative) throws Exception {
        Path path = project.resolve(relative);
        return ui(() -> {
            var file = LocalFileSystem.getInstance().findFileByNioFile(path);
            var document = file == null ? null : FileDocumentManager.getInstance().getCachedDocument(file);
            if (document != null) return document.getText().getBytes(java.nio.charset.StandardCharsets.UTF_8);
            return Files.exists(path) ? Files.readAllBytes(path) : null;
        });
    }
    private static void integrationFlow(com.intellij.openapi.project.Project project) throws Exception {
        Path sourcePath = Path.of(project.getBasePath(), "hvigorfile.ts");
        byte[] original = Files.readAllBytes(sourcePath);
        click("quallens.new-task"); command("/integration");
        Object conflict = newTask("quallens.execute"); terminal(conflict, "failed");
        check(conflict.toString().contains("已有非管理接入") && Arrays.equals(original, Files.readAllBytes(sourcePath)),
            "existing handwritten integration must remain untouched");
        passed.add("handwritten-integration-conflict-preserved");
        byte[] clean = cleanBuildFixture(original);
        Files.write(output.resolve("hvigorfile-original.bin"), original);
        var file = ui(() -> LocalFileSystem.getInstance().findFileByNioFile(sourcePath));
        var documents = FileDocumentManager.getInstance();
        writeUi(() -> {
            var document = documents.getDocument(file);
            check(!documents.isDocumentUnsaved(document), "do not replace an unsaved user document");
            com.intellij.openapi.application.ApplicationManager.getApplication().runWriteAction(() -> {
                try { file.setBinaryContent(clean); } catch (Exception failure) { throw new RuntimeException(failure); }
            });
            return null;
        });
        Throwable originalFailure = null;
        try { integrationTransaction(project); }
        catch (Exception | AssertionError failure) { originalFailure = failure; throw failure; }
        finally { try { restoreBuildFixture(Path.of(project.getBasePath()), original); }
            catch (Exception | AssertionError failure) { if (originalFailure != null) originalFailure.addSuppressed(failure); else throw failure; } }
    }
    private static void integrationTransaction(com.intellij.openapi.project.Project project) throws Exception {
        click("quallens.new-task"); command("/integration");
        Object preview = newTask("quallens.execute"); terminal(preview, "completed");
        JsonObject plan = result(preview).getAsJsonObject("data");
        check(!plan.getAsJsonArray("files").isEmpty(), "integration must exercise a real file transaction");
        Path projectPath = Path.of(project.getBasePath());
        Map<String, byte[]> original = new LinkedHashMap<>();
        for (var entry : plan.getAsJsonArray("files")) {
            String path = entry.getAsJsonObject().get("path").getAsString();
            original.put(path, effective(projectPath, path));
        }
        modalClick("quallens.apply-plan"); confirm();
        await("integration apply task", () -> newest() != preview);
        Object applied = ui(HostUiCheck::newest); terminal(applied, "completed");
        var manager = UndoManager.getInstance(project);
        var editor = ui(() -> {
            var file = LocalFileSystem.getInstance().findFileByNioFile(projectPath.resolve("hvigorfile.ts"));
            return FileEditorManager.getInstance(project).openFile(file, true)[0];
        });
        writeUi(() -> { check(manager.isUndoAvailable(editor), "integration Undo unavailable"); manager.undo(editor); return null; });
        for (var entry : original.entrySet())
            check(Arrays.equals(entry.getValue(), effective(projectPath, entry.getKey())), "Undo mismatch: " + entry.getKey());
        writeUi(() -> { check(manager.isRedoAvailable(editor), "integration Redo unavailable"); manager.redo(editor); return null; });
        try {
            for (var value : plan.getAsJsonArray("files")) {
                var entry = value.getAsJsonObject();
                byte[] expected = entry.get("newText").isJsonNull() ? null :
                    entry.has("encoding") ? Base64.getDecoder().decode(entry.get("newText").getAsString()) :
                    entry.get("newText").getAsString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
                byte[] actual = effective(projectPath, entry.get("path").getAsString());
                check(entry.has("encoding") ? Arrays.equals(expected, actual) : Arrays.equals(normalized(expected), normalized(actual)),
                    "Redo content mismatch: " + entry.get("path").getAsString());
            }
        } finally { writeUi(() -> { manager.undo(editor); return null; }); }
        for (var entry : original.entrySet())
            check(Arrays.equals(entry.getValue(), effective(projectPath, entry.getKey())), "final Undo mismatch: " + entry.getKey());
        passed.add("integration-preview-apply-undo-redo-restore");
    }
    private static void analysisFlow(com.intellij.openapi.project.Project project) throws Exception {
        ui(() -> {
            var file = LocalFileSystem.getInstance().findFileByNioFile(Path.of(project.getBasePath(), "entry/src/main/ets/entryability/EntryAbility.ets"));
            check(file != null, "validation source missing");
            FileEditorManager.getInstance(project).openFile(file, true);
            return null;
        });
        click("quallens.new-task"); click("quallens.home-check");
        Object scan = startTask("quallens.check-file-start"); terminal(scan, "completed");
        check(result(scan).get("taskType").getAsString().equals("scan"), "scan report missing");
        click("quallens.check-full-report");
        click("quallens.show-evidence");
        String scanRunId = result(scan).get("runId").getAsString();
        // Projection runs after the terminal event. A previous task's nonempty
        // combo is not evidence that this scan has reached the displayed view.
        await("current scan evidence", () -> {
            var entries = (JComboBox<?>) named(root, "quallens.evidence-entries");
            if (entries.getItemCount() <= 1) return false;
            try {
                String original = entries.getItemAt(0).getClass().getMethod("getText").invoke(entries.getItemAt(0)).toString();
                return original.contains(scanRunId);
            } catch (ReflectiveOperationException failure) { throw new AssertionError(failure); }
        });
        ui(() -> { ((JComboBox<?>) named(root, "quallens.evidence-entries")).setSelectedIndex(1); return null; });
        check(!ui(() -> text("quallens.evidence-original")).isBlank(), "evidence original missing");
        snapshot("scan-evidence-before-reference");
        await("current evidence can be referenced", () -> named(root, "quallens.evidence-reference").isEnabled());
        click("quallens.evidence-reference");
        snapshot("scan-evidence");
        passed.add("current-source-scan-evidence-reference");
        click("quallens.new-task"); click("quallens.home-docs");
        Object docs = startTask("quallens.docs-generate");
        await("document extraction", () -> !Set.of("queued", "running").contains(status(docs)));
        check(Set.of("completed", "incomplete").contains(status(docs)) && result(docs) != null, "docs failed: " + docs);
        check(result(docs).getAsJsonObject("data").has("symbols"), "docs must retain real symbol catalog");
        await("document catalog", () -> ((Container) named(root, "quallens.docs-list")).getComponentCount() > 0);
        var symbol = result(docs).getAsJsonObject("data").getAsJsonArray("symbols").get(0).getAsJsonObject();
        ui(() -> {
            var docsPanel = root.getClass().getMethod("getDocs").invoke(root);
            docsPanel.getClass().getMethod("openDetail", JsonObject.class).invoke(docsPanel, symbol);
            return null;
        });
        await("document detail", () -> named(root, "quallens.docs-detail-reader").isShowing());
        check(ui(() -> ((JEditorPane) named(root, "quallens.docs-detail-reader")).getText().contains(symbol.get("name").getAsString())),
            "document contract missing");
        String contract = symbol.get("name").getAsString();
        title(contract, contract);
        snapshot("documents"); click("quallens.back");
        await("document catalog return", () -> named(root, "quallens.docs-list").isShowing());
        title("组件/方法文档", "Component/method docs");
        passed.add("component-docs-catalog-detail-native-back");
        click("quallens.new-task"); click("quallens.home-fault");
        Path log = output.resolve("imported-jscrash.log");
        Files.writeString(log, "Reason: TypeError\nError message: Cannot read property name of undefined\nStacktrace:\n at render (page.ets:12:1)\n");
        modalClick("quallens.fault-import");
        await("crash file chooser", () -> dialog(JFileChooser.class) != null);
        ui(() -> { var chooser = dialog(JFileChooser.class); chooser.setSelectedFile(log.toFile()); chooser.approveSelection(); return null; });
        await("crash import selected", () -> named(root, "quallens.fault-start").isEnabled());
        Object crash = startTask("quallens.fault-start");
        await("crash analysis", () -> !Set.of("queued", "running").contains(status(crash)));
        check(Set.of("completed", "incomplete").contains(status(crash)), "crash failed: " + crash);
        var crashData = result(crash).getAsJsonObject("data");
        check(crashData.has("redactedLog"), "imported log must remain traceable");
        check(crashData.getAsJsonObject("association").get("status").getAsString().equals("unavailable") &&
            !crashData.getAsJsonObject("association").getAsJsonArray("missing").isEmpty(),
            "mechanism completion cannot erase missing session and timeline");
        check(!status(crash).equals("completed") || crashData.getAsJsonObject("ai").get("status").getAsString().equals("completed"),
            "completed crash requires an actual validated model selection");
        click("quallens.fault-full-report");
        click("quallens.show-evidence");
        await("crash evidence", () -> ((JComboBox<?>) named(root, "quallens.evidence-entries")).getItemCount() > 1);
        snapshot("crash-evidence");
        passed.add("crash-import-mechanism-association-separation");
    }
    private static void verifyIssueImport(Path archive) throws Exception {
        check(Files.isRegularFile(archive) && archive.toString().endsWith(".zip"), "an exported issue ZIP is required");
        check(Files.size(archive) <= 16L * 1024 * 1024, "issue ZIP exceeds the import limit");
        byte[] original = Files.readAllBytes(archive);
        JsonObject manifest;
        try (var zip = new java.util.zip.ZipFile(archive.toFile())) {
            var manifestEntry = zip.getEntry("manifest.json");
            check(manifestEntry != null && manifestEntry.getSize() <= 65536, "issue manifest required");
            try (var input = zip.getInputStream(manifestEntry)) {
                byte[] bytes = input.readNBytes(65537);
                check(bytes.length <= 65536, "issue manifest exceeds the size limit");
                manifest = com.google.gson.JsonParser.parseString(new String(bytes, java.nio.charset.StandardCharsets.UTF_8)).getAsJsonObject();
            }
        }
        String scope = manifest.get("scope").getAsString();
        check(Set.of("device-faultlog", "single-hap").contains(scope), "unknown issue scope");
        boolean withSession = scope.equals("single-hap");
        // The existing project can restore a previous task instead of showing Home.
        ui(() -> {
            var controller = field(root, "controller");
            controller.getClass().getMethod("openFaultForm").invoke(controller);
            return null;
        });
        var before = ui(HostUiCheck::crashTasks);
        modalClick("quallens.fault-import");
        await("cancelable issue file chooser", () -> dialog(JFileChooser.class) != null);
        ui(() -> { dialog(JFileChooser.class).cancelSelection(); return null; });
        await("cancel closes chooser", () -> dialog(JFileChooser.class) == null);
        check(ui(HostUiCheck::crashTasks).equals(before), "cancel must not create a crash task");
        passed.add("desktop-issue-chooser-cancel");

        modalClick("quallens.fault-import");
        await("issue file chooser", () -> dialog(JFileChooser.class) != null);
        ui(() -> {
            var chooser = dialog(JFileChooser.class);
            chooser.setSelectedFile(archive.toFile()); chooser.approveSelection();
            return null;
        });
        await("issue ZIP selected", () -> named(root, "quallens.fault-start").isEnabled());
        Object task = importedCrash(archive);
        terminal(task, "incomplete");
        var report = result(task);
        check(report != null && report.has("taskType") && report.get("taskType").getAsString().equals("crash"),
            "issue import selected a different task: " + (report == null ? "no result" : report.get("taskType")));
        check(!report.getAsJsonArray("missing").isEmpty(), "missing evidence must remain visible in the report");
        var data = report.getAsJsonObject("data");
        var issue = data.getAsJsonObject("issue");
        var facts = data.getAsJsonObject("facts");
        check(issue != null && issue.getAsJsonArray("attachments").equals(manifest.getAsJsonArray("attachments")),
            "archive attachments not projected; data fields=" + data.keySet());
        check(facts.getAsJsonArray("frames").size() > 0, "the actual fault stack was not projected");
        var timeline = facts.getAsJsonArray("timeline");
        var association = data.getAsJsonObject("association");
        check(withSession ? !timeline.isEmpty() && issue.get("session").equals(manifest.get("session")) :
            timeline.isEmpty() && association.get("status").getAsString().equals("unavailable") &&
                !association.getAsJsonArray("missing").isEmpty(), "timeline and association must match the archive scope");
        await("full fault report action ready", () -> {
            var action = named(root, "quallens.fault-full-report");
            return action != null && action.isShowing() && action.isEnabled();
        });
        click("quallens.fault-full-report");
        await("read report action ready", () -> {
            var action = named(root, "quallens.show-reader");
            return action != null && action.isShowing() && action.isEnabled();
        });
        click("quallens.show-reader");
        await("rendered issue and context in report", () -> {
            var reader = named(root, "quallens.reader");
            if (!(reader instanceof JEditorPane pane) || !pane.isShowing()) return false;
            // HTML 序列化会把中文标题转换为实体。检查用户实际读到的文档文本。
            var document = pane.getDocument();
            String text;
            try { text = document.getText(0, document.getLength()); }
            catch (javax.swing.text.BadLocationException failure) { throw new AssertionError(failure); }
            // 缺证文案也会包含“崩溃前时间线缺失”；只把独立标题算作时间线展示。
            boolean timelineHeading = text.lines().map(String::strip)
                .anyMatch(line -> line.equals("Pre-crash timeline") || line.equals("崩溃前时间线"));
            return text.contains(issue.get("bundle").getAsString()) &&
                issue.getAsJsonArray("attachments").asList().stream().allMatch(attachment ->
                    text.contains(attachment.getAsJsonObject().get("name").getAsString())) &&
                (withSession ? timelineHeading && text.contains(timeline.get(0).getAsJsonObject().get("at").getAsString()) :
                    !timelineHeading && (text.contains("Context association") || text.contains("上下文关联")));
        });
        snapshot("desktop-issue-report");
        check(Arrays.equals(original, Files.readAllBytes(archive)), "source archive was changed");
        passed.add("desktop-issue-import: scope=" + scope + ", frames=" + facts.getAsJsonArray("frames").size() +
            ", timeline=" + facts.getAsJsonArray("timeline").size() + ", attachments=" + issue.getAsJsonArray("attachments").size() +
            ", missing=" + report.getAsJsonArray("missing").size());

        Path malformed = output.resolve("invalid-issue.zip");
        byte[] badBytes = "Not a QualLens ZIP archive.\n".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        Files.write(malformed, badBytes, java.nio.file.StandardOpenOption.CREATE_NEW);
        JsonObject previous = report.deepCopy();
        ui(() -> {
            var controller = field(root, "controller");
            controller.getClass().getMethod("openFaultForm").invoke(controller);
            return null;
        });
        modalClick("quallens.fault-import");
        await("invalid ZIP file chooser", () -> dialog(JFileChooser.class) != null);
        ui(() -> {
            var chooser = dialog(JFileChooser.class);
            chooser.setSelectedFile(malformed.toFile()); chooser.approveSelection();
            return null;
        });
        await("invalid ZIP selected", () -> named(root, "quallens.fault-start").isEnabled());
        Object invalid = importedCrash(malformed);
        terminal(invalid, "failed");
        check(previous.equals(result(task)), "a failed import must not change the previous report");
        check(Arrays.equals(original, Files.readAllBytes(archive)) &&
            Arrays.equals(badBytes, Files.readAllBytes(malformed)), "an import rewrote input bytes");
        passed.add("desktop-invalid-zip-keeps-previous-report");
        ui(() -> {
            var controller = field(root, "controller");
            controller.getClass().getMethod("openFaultForm").invoke(controller);
            return null;
        });
        modalClick("quallens.fault-import");
        await("retry issue file chooser", () -> dialog(JFileChooser.class) != null);
        ui(() -> {
            var chooser = dialog(JFileChooser.class);
            chooser.setSelectedFile(archive.toFile()); chooser.approveSelection();
            return null;
        });
        await("retry issue selected", () -> named(root, "quallens.fault-start").isEnabled());
        Object retry = importedCrash(archive);
        terminal(retry, "incomplete");
        check(result(retry).getAsJsonObject("data").getAsJsonObject("issue").equals(issue) &&
            Arrays.equals(original, Files.readAllBytes(archive)), "retry must recover the same archive facts without modifying inputs");
        passed.add("desktop-issue-retry");
    }
    private static void verify(String projectPath, Path issue) throws Exception {
        await("isolated HarmonyOS project open", () -> Arrays.stream(ProjectManager.getInstance().getOpenProjects())
            .anyMatch(p -> projectPath.equals(p.getBasePath())));
        var project = ui(() -> Arrays.stream(ProjectManager.getInstance().getOpenProjects())
            .filter(p -> projectPath.equals(p.getBasePath())).findFirst().orElseThrow());
        await("project startup activities", () -> project.isInitialized() &&
            com.intellij.openapi.startup.StartupManager.getInstance(project).postStartupActivityPassed());
        await("registered QualLens workbench", () -> ToolWindowManager.getInstance(project).getToolWindow("QualLens") != null);
        ui(() -> {
            toolWindow = ToolWindowManager.getInstance(project).getToolWindow("QualLens");
            toolWindow.activate(null, true);
            return null;
        });
        await("QualLens workbench content", () -> toolWindow.getContentManager().getContentCount() > 0);
        ui(() -> {
            var contents = toolWindow.getContentManager();
            var content = contents.getContent(0);
            contents.setSelectedContent(content, true);
            root = content.getComponent();
            return null;
        });
        await("workbench visible", () -> root.isShowing());
        check(ui(() -> named(root, "quallens.header") == null), "content area must not paint a second header");
        ui(() -> {
            if (Desktop.isDesktopSupported() && Desktop.getDesktop().isSupported(Desktop.Action.APP_REQUEST_FOREGROUND))
                Desktop.getDesktop().requestForeground(true);
            var frame = SwingUtilities.getWindowAncestor(root);
            frame.toFront(); frame.requestFocus();
            return null;
        });
        passed.add("real-tool-window");
        if (issue != null) { verifyIssueImport(issue); return; }
        snapshot("home");
        ui(() -> {
            var command = (JTextArea) named(root, "quallens.command");
            command.setText("宿主输入验证");
            var binding = command.getInputMap().get(KeyStroke.getKeyStroke("shift ENTER"));
            command.getActionMap().get(binding).actionPerformed(new ActionEvent(command, 0, ""));
            check(command.getText().contains("\n"), "Shift+Enter must insert newline");
            command.setText("宿主草稿");
            command.requestFocusInWindow();
            return null;
        });
        await("input focused before opening history", () -> KeyboardFocusManager.getCurrentKeyboardFocusManager().getFocusOwner() == named(root, "quallens.command"));
        click("quallens.open-history");
        await("history page", () -> named(root, "quallens.history").isShowing());
        click("quallens.back");
        await("history focus return", () -> KeyboardFocusManager.getCurrentKeyboardFocusManager().getFocusOwner() == named(root, "quallens.command"));
        passed.add("draft-newline-history-focus");
        click("quallens.open-settings");
        await("settings", () -> named(root, "quallens.settings-tabs") != null &&
            named(root, "quallens.preferences").isShowing());
        title("设置", "Settings");
        tabs(4);
        await("rules policy", () -> named(root, "quallens.settings-rules-length") != null);
        check(named(root, "quallens.settings-rules-full") instanceof JToggleButton &&
            named(root, "quallens.settings-rules-compact") instanceof JToggleButton, "rules budget choices");
        check(named(root, "quallens.settings-global-rules-create") != null, "global rules can be added");
        passed.add("settings-rules-policy");
        settingsTool("knowledge");
        title("设置", "Settings");
        await("knowledge catalog", () -> knowledgeWindow() != null &&
            ((JList<?>) named(knowledgeWindow(), "quallens.knowledge-entries")).getModel().getSize() > 0 &&
            !named(knowledgeWindow(), "quallens.knowledge-loading").isVisible());
        ui(() -> {
            ((JTextField) named(knowledgeWindow(), "quallens.knowledge-query")).setText("LazyForEach");
            ((AbstractButton) named(knowledgeWindow(), "quallens.knowledge-search")).doClick(0);
            return null;
        });
        await("knowledge search", () -> named(knowledgeWindow(), "quallens.knowledge-search").isEnabled() &&
            ((JList<?>) named(knowledgeWindow(), "quallens.knowledge-entries")).getModel().getSize() > 0);
        await("knowledge original", () -> ((JEditorPane) named(knowledgeWindow(), "quallens.knowledge-original")).getDocument().getLength() > 30);
        snapshot(ui(() -> knowledgeWindow().getContentPane()), "knowledge");
        ui(() -> { knowledgeWindow().dispose(); return null; });
        passed.add("bundled-catalog-search-hash-read");
        title("设置", "Settings");
        evolution();
        title("改进候选", "Improvement candidates");
        await("evolution", () -> named(root, "quallens.evolution").isShowing());
        snapshot("evolution");
        click("quallens.back");
        title("设置", "Settings");
        settingsTool("runtime-tools");
        title("工具操作", "Tool actions");
        await("tool form", () -> named(root, "quallens.runtime-tools").isShowing());
        Object deviceTask = newTask("quallens.tool-run");
        terminal(deviceTask, "completed");
        passed.add("evolution-device-navigation");
        click("quallens.new-task");
        await("new task home", () -> named(root, "quallens.home").isShowing());
        command("/context");
        terminal(newTask("quallens.execute"), "completed");
        passed.add("home-command-context");
        snapshot("context");
        approvalFlow();
        analysisFlow(project);
        integrationFlow(project);
        click("quallens.new-task");
        ui(() -> { ((JTextArea) named(root, "quallens.command")).setText(""); return null; });
    }
    public static void agentmain(String argument, Instrumentation instrumentation) {
        new Thread(() -> {
            try {
                String[] args = new String(Base64.getDecoder().decode(argument), java.nio.charset.StandardCharsets.UTF_8).split("\n");
                output = Path.of(args[0]);
                check(Path.of(PathManager.getConfigPath()).toRealPath().equals(Path.of(args[1]).toRealPath()), "wrong host config");
                check(!Path.of(PathManager.getConfigPath()).startsWith(Path.of(System.getProperty("user.home"), "Library")), "personal host forbidden");
                Path issue = args.length > 3 && args[3].startsWith("--issue=") ? Path.of(args[3].substring(8)) : null;
                if (args.length > 3 && issue == null) restoreBuildFixture(Path.of(args[2]), Files.readAllBytes(Path.of(args[3])));
                verify(args[2], issue);
                Files.writeString(output.resolve("result.txt"), "PASS\n" + String.join("\n", passed));
            } catch (Throwable error) {
                try { Files.writeString(output.resolve("result.txt"), "FAIL\n" + String.join("\n", passed) + "\n" + error); }
                catch (Exception writeFailure) { writeFailure.printStackTrace(); }
                error.printStackTrace();
            }
        }, "quallens-host-verification").start();
    }
    public static void main(String[] args) throws Exception {
        check(args.length == 4 || args.length == 5, "PID OUTPUT ISOLATED_CONFIG PROJECT [OWNED_FIXTURE_BACKUP|--issue=ZIP]");
        Path folder = Path.of(args[1]);
        Files.createDirectories(folder);
        check(!Files.exists(folder.resolve("result.txt")), "use a fresh output directory");
        var vm = VirtualMachine.attach(args[0]);
        try {
            var jar = Path.of(HostUiCheck.class.getProtectionDomain().getCodeSource().getLocation().toURI());
            vm.loadAgent(jar.toString(), Base64.getEncoder().encodeToString(String.join("\n", Arrays.copyOfRange(args, 1, args.length))
                .getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        } finally { vm.detach(); }
        long deadline = System.nanoTime() + TimeUnit.MINUTES.toNanos(12);
        while (!Files.exists(folder.resolve("result.txt"))) {
            check(System.nanoTime() < deadline, "host validation deadline");
            Thread.sleep(200);
        }
        String result = Files.readString(folder.resolve("result.txt"));
        System.out.println(result);
        check(result.startsWith("PASS\n"), "host integration check failed");
    }
}
