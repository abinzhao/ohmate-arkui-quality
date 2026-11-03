import io.ohmate.ui.*;
import io.ohmate.service.OhmatePreferences;
import javax.swing.*;
import java.awt.*;
import java.awt.event.*;
import java.util.concurrent.atomic.AtomicInteger;

/** 使用真实JBR/Swing控件；不能替代真实宿主IME、读屏和Undo事务验收。 */
public class NativeComponentsCheck {
    static void check(boolean value, String message) { if (!value) throw new AssertionError(message); }
    static void layout(Container root) {
        root.doLayout();
        for (var child : root.getComponents()) if (child instanceof Container container) layout(container);
    }
    static Component named(Container root, String name) {
        for (var child : root.getComponents()) {
            if (name.equals(child.getName())) return child;
            if (child instanceof Container container) { var found = named(container, name); if (found != null) return found; }
        }
        return null;
    }
    static JPanel cardPanel(Container root) {
        for (var child : root.getComponents()) {
            if (child instanceof JPanel panel && panel.getLayout() instanceof CardLayout) return panel;
            if (child instanceof Container container) { var found = cardPanel(container); if (found != null) return found; }
        }
        return null;
    }
    public static void main(String[] args) throws Exception {
        Thread.setDefaultUncaughtExceptionHandler((thread, failure) -> {
            failure.printStackTrace(); System.exit(1);
        });
        SwingUtilities.invokeAndWait(() -> {
            var home = new TaskHomePanel(command -> kotlin.Unit.INSTANCE);
            var cards = cardPanel(home);
            check(cards != null && cards.getComponentCount() > 1, "home retains multiple responsive card layouts");
            var accessibility = cards.getAccessibleContext();
            for (int step = 0; step < cards.getComponentCount(); step++) {
                check(accessibility.getAccessibleChildrenCount() == 1, "hidden cards must not enter the accessibility tree");
                check(((Component) accessibility.getAccessibleChild(0)).isVisible(), "accessible child is the active card");
                ((CardLayout) cards.getLayout()).next(cards);
            }
            var sends = new AtomicInteger(); var stops = new AtomicInteger(); var scopes = new AtomicInteger();
            var composer = new ComposerPanel(() -> { sends.incrementAndGet(); return kotlin.Unit.INSTANCE; },
                (query, done) -> { done.invoke(java.util.List.of()); return kotlin.Unit.INSTANCE; },
                file -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE, model -> kotlin.Unit.INSTANCE,
                () -> { stops.incrementAndGet(); return kotlin.Unit.INSTANCE; }, anchor -> kotlin.Unit.INSTANCE,
                anchor -> { scopes.incrementAndGet(); return kotlin.Unit.INSTANCE; }, anchor -> kotlin.Unit.INSTANCE);
            var frame = new JFrame("OHMate Native Components");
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
                var options = new OhmatePreferences.Options();
                composer.update(false, "", options, false, false);
                check(!composer.getSend().isEnabled(), "empty draft cannot send");
                composer.getCommand().setText("用户问题");
                composer.choose("/ask");
                check(composer.getCommand().getText().equals("用户问题"), "choosing task preserves typed draft");
                check(composer.submissionText().equals("/ask 用户问题"), "command chip belongs to draft");
                composer.clearDraft(); composer.update(true, "running", options, true, false);
                composer.getCommand().setText("补充要求"); composer.getSend().doClick(0);
                check(sends.get() == 1 && stops.get() == 0, "send supplements rather than cancelling");
                composer.getStop().doClick(0); check(stops.get() == 1, "stop remains independently available");
                composer.update(true, "waiting", options, true, true);
                check(!composer.getSend().isEnabled() && composer.getStop().isEnabled(), "pending acknowledgement blocks duplicate send");
                composer.update(true, "scan", options, false, false);
                check(!composer.getSend().isEnabled(), "deterministic task does not accept agent steering");
                composer.update(false, "", options, false, false);
                var ime = new java.text.AttributedString("拼音");
                composer.getCommand().dispatchEvent(new InputMethodEvent(composer.getCommand(),
                    InputMethodEvent.INPUT_METHOD_TEXT_CHANGED, ime.getIterator(), 0, null, null));
                composer.getCommand().getActionMap().get("ohmate.accept").actionPerformed(new ActionEvent(composer, 0, ""));
                check(sends.get() == 1, "uncommitted IME Enter is not submitted");
                composer.getCommand().dispatchEvent(new InputMethodEvent(composer.getCommand(),
                    InputMethodEvent.INPUT_METHOD_TEXT_CHANGED, null, 0, null, null));
                var shift = composer.getCommand().getInputMap().get(KeyStroke.getKeyStroke(KeyEvent.VK_ENTER, InputEvent.SHIFT_DOWN_MASK));
                check(!"ohmate.accept".equals(shift), "Shift+Enter retains native line break action");
                composer.clearDraft();
                composer.chooseSkill("builtin:quality-scan", "质量扫描");
                composer.showReference("entry/src/main/ets/pages/VeryLongPageName.ets", "文件", "长文件路径");
                composer.getCommand().setText("核对当前页面的状态与布局");
                options.getModels().add(new OhmatePreferences.ModelOptions("local", "DeepSeek 推理模型 · deepseek-reasoner", "http://127.0.0.1:11434/v1", "local"));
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
                    int readable = model.getFontMetrics(model.getFont()).stringWidth(model.getSelectedItem().toString()) +
                        model.getHeight() + com.intellij.util.ui.JBUI.scale(24);
                    check(model.getWidth() >= Math.min(readable, model.getParent().getWidth()),
                        "selected model remains readable at " + width + " / " + scale);
                    check(model.getToolTipText().contains(model.getSelectedItem().toString()), "full model name available when constrained");
                    check(composer.getHeight() < root.getHeight() / 2, "composer leaves content space at " + width);
                    var scope = composer.getScope();
                    check(scope.getX() >= 0 && scope.getWidth() > 0 && scope.getX() + scope.getWidth() <= send.getX(),
                        "scope chip stays left of the send button at " + width + " / " + scale);
                    check(model.getX() >= scope.getX() + scope.getWidth() || model.getY() + model.getHeight() <= scope.getY(),
                        "model trigger never overlaps the scope chip at " + width + " / " + scale);
                    for (var control : send.getParent().getComponents())
                        if (control != send && control.isVisible())
                            check(!control.getBounds().intersects(send.getBounds()), "send overlaps " + control.getName() + " at " + width + "/" + scale);
                    var welcome = (Container) named(root, "ohmate.welcome-title");
                    for (var label : welcome.getComponents()) {
                        check(label.getX() >= 0 && label.getX() + label.getWidth() <= welcome.getWidth(), "welcome title contained at " + width + " / " + scale);
                        if (label instanceof JLabel text)
                            check(text.getWidth() >= text.getFontMetrics(text.getFont()).stringWidth(text.getText()),
                                "welcome title text clipped at " + width + "/" + scale);
                    }
                    for (String name : new String[]{"ohmate.home-tasks", "ohmate.home-guide-tab"}) {
                        var tab = (AbstractButton) named(root, name);
                        check(tab.getWidth() >= tab.getFontMetrics(tab.getFont()).stringWidth(tab.getText()) +
                            tab.getInsets().left + tab.getInsets().right, "home tab text clipped at " + width + "/" + scale);
                    }
                    String output = System.getenv("OHMATE_NATIVE_SNAPSHOTS");
                    if (output != null && ((width == 460 && scale == 1) || (width == 260 && scale == 1.5f))) {
                        var image = new java.awt.image.BufferedImage(root.getWidth(), root.getHeight(), java.awt.image.BufferedImage.TYPE_INT_ARGB);
                        var graphics = image.createGraphics(); root.printAll(graphics); graphics.dispose();
                        try { javax.imageio.ImageIO.write(image, "png", java.nio.file.Path.of(output, "native-" + width + "-" + scale + "-" + dark + ".png").toFile()); }
                        catch (java.io.IOException failure) { throw new RuntimeException(failure); }
                    }
                }
                composer.getScope().doClick(0);
                check(scopes.get() == 1, "scope chip opens the project scope menu");
                var approved = new AtomicInteger();
                var approvalPanel = new ApprovalPanel((task, id, allow) -> {
                    check(id.equals("a1") && allow, "approval action bound to displayed ticket");
                    approved.incrementAndGet(); return kotlin.Unit.INSTANCE;
                });
                var task = new io.ohmate.service.QualityTask("approval", false, "agent", false); task.transition("running");
                var ticket = new com.google.gson.JsonObject(); ticket.addProperty("id", "a1");
                ticket.addProperty("expiresAt", System.currentTimeMillis() + 60000); ticket.add("action", new com.google.gson.JsonObject());
                var approvalEvent = SessionInteractionCheck.event("approval-request"); approvalEvent.add("approval", ticket);
                task.getInteraction().accept(approvalEvent); approvalPanel.update(task);
                ((JButton) named(approvalPanel, "ohmate.approval-allow")).doClick(0);
                check(approved.get() == 1, "approval card invokes the action");
                task.transition("cancelled"); approvalPanel.update(task);
                check(!approvalPanel.isVisible(), "terminal task has no actionable approval card");
                var queries = new java.util.ArrayList<com.google.gson.JsonObject>();
                var knowledge = new KnowledgePanel(request -> { queries.add(request); return kotlin.Unit.INSTANCE; });
                knowledge.getQuery().setText("ArkTS");
                ((JButton) named(knowledge, "ohmate.knowledge-search")).doClick(0);
                check(queries.getLast().get("query").getAsString().equals("ArkTS"), "knowledge uses explicit search");
                knowledge.loading(true, "loading");
                knowledge.failure("KNOWLEDGE_STALE");
                check(knowledge.getQuery().getText().equals("ArkTS"), "failed search preserves query");
                var entries = com.google.gson.JsonParser.parseString("{\"items\":[{\"id\":\"doc\",\"source\":\"source.md\",\"sourceHash\":\"hash\"}],\"total\":1,\"offset\":0}").getAsJsonObject();
                knowledge.showResult(entries);
                knowledge.getEntries().setSelectedIndex(0);
                ((JButton) named(knowledge, "ohmate.knowledge-read")).doClick(0);
                check(queries.getLast().get("sourceHash").getAsString().equals("hash"), "reading binds source hash");
                ((JButton) named(knowledge, "ohmate.knowledge-rules")).doClick(0);
                check(queries.getLast().get("operation").getAsString().equals("knowledge.rules"), "fault rules use shared catalog");
                var extensionPanel = new ExtensionsPanel(request -> { queries.add(request); return kotlin.Unit.INSTANCE; },
                    () -> kotlin.Unit.INSTANCE);
                extensionPanel.showCatalog(com.google.gson.JsonParser.parseString(
                    "{\"extensions\":[{\"id\":\"sample\",\"name\":\"Sample\",\"version\":\"0.1.0\",\"hash\":\"abc\",\"enabled\":false,\"versions\":[],\"mcpServers\":[]}],\"enabledMcpServers\":[]}").getAsJsonObject());
                extensionPanel.getEntries().setSelectedIndex(0);
                ((JButton) named(extensionPanel, "ohmate.extension-toggle")).doClick(0);
                check(queries.getLast().get("action").getAsString().equals("enable"), "enable only requests a preview");
                extensionPanel.loading(true, "pending");
                check(!((JButton) named(extensionPanel, "ohmate.extension-remove")).isEnabled(), "pending view cannot dispatch duplicate mutation");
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
                check(!((JButton) named(evidence, "ohmate.evidence-reference")).isEnabled(), "archive has no reference action");
                evidence.showEntries(indexed, true); evidence.getEntries().setSelectedIndex(1);
                ((JButton) named(evidence, "ohmate.evidence-reference")).doClick(0);
                check(references.equals(java.util.List.of("fact:message")), "current evidence references exact id");
                var tools = new RuntimeToolsPanel(request -> { queries.add(request); return kotlin.Unit.INSTANCE; });
                tools.select("device.logs");
                ((JTextField) named(tools, "ohmate.tool-device")).setText("emulator-1");
                ((JTextField) named(tools, "ohmate.tool-bundleName")).setText("com.example.validation");
                ((JButton) named(tools, "ohmate.tool-run")).doClick(0);
                var log = queries.getLast();
                check(log.get("toolId").getAsString().equals("device.logs") &&
                    log.getAsJsonObject("arguments").get("followSeconds").getAsInt() == 0, "logs default to a bounded one-shot request");
                tools.select("scaffold.preview");
                check(((JButton) named(tools, "ohmate.tool-run")).getText().contains("预览") ||
                    ((JButton) named(tools, "ohmate.tool-run")).getText().contains("Preview"), "scaffold UI states preview-only boundary");
                tools.select("heavy.heap");
                check(named(tools, "ohmate.tool-input") instanceof JTextField, "heavy heap form is available");
                ((JTextField) named(tools, "ohmate.tool-input")).setText("diagnostics/sample.heapsnapshot");
                ((JButton) named(tools, "ohmate.tool-run")).doClick(0);
                var heapRequest = queries.get(queries.size() - 1);
                check(heapRequest.get("toolId").getAsString().equals("heavy.heap") &&
                    heapRequest.getAsJsonObject("arguments").get("input").getAsString().equals("diagnostics/sample.heapsnapshot"),
                    "heavy form dispatches exact registered arguments");
                tools.select("device.list"); tools.select("heavy.heap");
                check(((JTextField) named(tools, "ohmate.tool-input")).getText().equals("diagnostics/sample.heapsnapshot"),
                    "tool switches retain the heap input draft");
                tools.select("deep.trace");
                check(named(tools, "ohmate.tool-pid") instanceof JTextField, "deep trace offers the process filter");
                ((JTextField) named(tools, "ohmate.tool-input")).setText("diagnostics/trace.txt");
                ((JTextField) named(tools, "ohmate.tool-frameBudgetMs")).setText("16.67");
                ((JButton) named(tools, "ohmate.tool-run")).doClick(0);
                var traceArgs = queries.getLast().getAsJsonObject("arguments");
                check(queries.getLast().get("toolId").getAsString().equals("deep.trace") &&
                    traceArgs.get("frameBudgetMs").getAsDouble() == 16.67 &&
                    !traceArgs.has("baseline") && !traceArgs.has("pid"), "optional trace inputs omitted and fractional budget preserved");
                tools.select("govern.impact");
                ((JTextField) named(tools, "ohmate.tool-changedFiles")).setText("entry/Page.ets, common/Model.ts");
                ((JButton) named(tools, "ohmate.tool-run")).doClick(0);
                check(queries.getLast().getAsJsonObject("arguments").getAsJsonArray("changedFiles").size() == 2,
                    "governance change list maps to the registered array schema");
                tools.select("govern.dependencies");
                ((JButton) named(tools, "ohmate.tool-run")).doClick(0);
                check(queries.getLast().get("toolId").getAsString().equals("govern.dependencies") &&
                    queries.getLast().getAsJsonObject("arguments").size() == 0, "project governance needs no invented evidence");
                tools.loading(true);
                check(!((JButton) named(tools, "ohmate.tool-run")).isEnabled(), "running tools block duplicate submissions");
                tools.loading(false);
                var chosenSkills = new java.util.ArrayList<String>();
                var capabilities = new CapabilityPanel(request -> { queries.add(request); return kotlin.Unit.INSTANCE; },
                    (key, name) -> { chosenSkills.add(key); return kotlin.Unit.INSTANCE; }, () -> kotlin.Unit.INSTANCE, "/project");
                capabilities.showCatalog(com.google.gson.JsonParser.parseString(
                    "{\"skills\":[{\"key\":\"scan:one\",\"name\":\"质量检查\",\"description\":\"扫描页面\",\"scope\":\"builtin\",\"source\":\"bundle\",\"contentHash\":\"hash\"}," +
                    "{\"key\":\"scan:two\",\"name\":\"质量检查\",\"description\":\"工程流程\",\"scope\":\"project\",\"source\":\"project\",\"contentHash\":\"other\"}]}").getAsJsonObject());
                capabilities.getEntries().setSelectedIndex(1);
                ((JButton) named(capabilities, "ohmate.skill-read")).doClick(0);
                check(queries.getLast().get("key").getAsString().equals("scan:two"), "skill read binds source-qualified key");
                capabilities.showBody(com.google.gson.JsonParser.parseString(
                    "{\"key\":\"scan:one\",\"text\":\"stale body\",\"contentHash\":\"hash\"}").getAsJsonObject());
                check(!capabilities.getBody().getText().contains("stale body"), "late body from another source cannot replace the selection");
                ((JButton) named(capabilities, "ohmate.skill-use")).doClick(0);
                check(chosenSkills.equals(java.util.List.of("scan:two")), "selected skill keeps exact source identity");
                var memoryActions = new java.util.ArrayList<String>();
                var preferences = new PreferencesPanel(value -> java.util.concurrent.CompletableFuture.completedFuture(value),
                    () -> kotlin.Unit.INSTANCE,
                    action -> { memoryActions.add(action); return kotlin.Unit.INSTANCE; });
                var settings = new OhmatePreferences.Options();
                settings.setMemory("保留工程记忆"); settings.setMemoryEnabled(true);
                settings.setContextStatus(com.google.gson.JsonParser.parseString(
                    "{\"contexts\":{\"memory\":{\"status\":\"needs-review\",\"reasons\":[\"sdk\"],\"metadata\":null}}}").getAsJsonObject());
                preferences.load(settings); preferences.focusSection("memory");
                var summary = (JTextArea) named(preferences, "ohmate.settings-memory-summary");
                check(summary.getText().contains("保留工程记忆") && summary.getText().contains("sdk"),
                    "stale memory remains visible with reason");
                ((JButton) named(preferences, "ohmate.settings-memory-review")).doClick(0);
                check(memoryActions.equals(java.util.List.of("memory-review")), "memory review requests a separate host preview");
                ((JButton) named(preferences, "ohmate.settings-environment-install")).doClick(0);
                ((JButton) named(preferences, "ohmate.settings-environment-offline")).doClick(0);
                ((JButton) named(preferences, "ohmate.settings-environment-check")).doClick(0);
                ((JButton) named(preferences, "ohmate.settings-environment-cancel")).doClick(0);
                check(memoryActions.subList(1, 5).equals(java.util.List.of("environment-install", "environment-offline",
                    "environment-check", "environment-cancel")), "environment controls route to host-owned setup and cancellation");
                check(named(preferences, "ohmate.settings-evolution") instanceof JButton, "memory offers candidate lifecycle entry");
                var evolution = new EvolutionPanel(request -> { queries.add(request); return kotlin.Unit.INSTANCE; });
                evolution.showCatalog(com.google.gson.JsonParser.parseString(
                    "{\"enabled\":true,\"candidates\":[{\"id\":\"candidate\",\"name\":\"检查来源\",\"version\":0,\"status\":\"pending\"," +
                    "\"trigger\":\"检查时\",\"text\":\"先核对原文\",\"requiredTools\":[\"source.read\"],\"source\":{\"runId\":\"origin\"}}]}").getAsJsonObject());
                evolution.getEntries().setSelectedIndex(0);
                check(!((JButton) named(evolution, "ohmate.evolution-activate")).isEnabled(), "unreplayed candidate cannot activate");
                ((JButton) named(evolution, "ohmate.evolution-replay")).doClick(0);
                check(queries.getLast().get("action").getAsString().equals("replay"), "replay requests a scoped preview");
                check(queries.getLast().get("id").getAsString().equals("candidate"), "replay binds selected candidate");
                evolution.loading(true, "pending");
                check(!((JButton) named(evolution, "ohmate.evolution-reject")).isEnabled(), "busy candidates cannot submit duplicate changes");
                var navigations = new AtomicInteger();
                var exports = new AtomicInteger();
                var documents = new DocumentPanel(() -> kotlin.Unit.INSTANCE, run -> kotlin.Unit.INSTANCE, (run, id) -> kotlin.Unit.INSTANCE,
                    () -> { navigations.incrementAndGet(); return kotlin.Unit.INSTANCE; },
                    run -> { exports.incrementAndGet(); return kotlin.Unit.INSTANCE; });
                var docsRun = com.google.gson.JsonParser.parseString(
                    "{\"taskType\":\"docs\",\"status\":\"completed\",\"inputHash\":\"h\",\"findings\":[],\"evidence\":[],\"missing\":[],\"errors\":[]," +
                    "\"data\":{\"html\":\"<html></html>\",\"symbols\":[" +
                    "{\"id\":\"aaaaaaaaaaaaaaaaaaaaaaaa\",\"name\":\"LabMetric\",\"kind\":\"component\",\"file\":\"entry/src/main/ets/components/LabExamples.ets\"," +
                    "\"description\":\"指标\",\"signature\":\"export struct LabMetric\",\"returnType\":\"ArkUI\",\"parameters\":[]}," +
                    "{\"id\":\"bbbbbbbbbbbbbbbbbbbbbbbb\",\"name\":\"boundedValue\",\"kind\":\"function\",\"file\":\"entry/src/main/ets/utils/FaultCases.ets\"," +
                    "\"description\":\"有界值\",\"signature\":\"export function boundedValue(value: number, maximum: number): number\",\"returnType\":\"number\",\"parameters\":[]}]," +
                    "\"examples\":[{\"symbolId\":\"aaaaaaaaaaaaaaaaaaaaaaaa\",\"status\":\"passed\",\"text\":\"@Preview\",\"inputHash\":\"h\"}," +
                    "{\"symbolId\":\"bbbbbbbbbbbbbbbbbbbbbbbb\",\"status\":\"unverified\",\"text\":\"@Preview\",\"inputHash\":\"h\"}]}}").getAsJsonObject();
                documents.setReport(new ReportView(docsRun, java.util.List.of(), "", "", java.util.List.of()));
                check(documents.getSymbols().getModel().getSize() == 2, "catalog lists every extracted contract");
                var export = (JButton) named(documents, "ohmate.document-export");
                check(export.isEnabled(), "a generated report can export the site and manifest");
                export.doClick(0);
                check(exports.get() == 1, "export hands the current report to the shared export flow");
                ((JToggleButton) named(documents, "ohmate.document-kind-function")).doClick(0);
                check(documents.getSymbols().getModel().getSize() == 1, "method filter keeps only methods");
                documents.getSymbols().setSelectedIndex(0);
                check(documents.getDetailOpen() && "boundedValue".equals(documents.getDetailName()) && navigations.get() == 1,
                    "selecting a contract opens its detail and renames the host title");
                check(((JButton) named(documents, "ohmate.component-preview")).isEnabled(), "methods also offer native Previewer rendering");
                check(documents.closeDetail() && !documents.getDetailOpen() && navigations.get() == 2,
                    "the single host back action returns from detail to catalog");
                check(!documents.closeDetail(), "catalog has no further in-page back step");
                // Preview plan accepts only Core's standalone page (one @Entry + @Preview) and keeps the bytes unchanged.
                var id = "48c19e873f54aaaaaaaaaaaa";
                var previewPage = "import { boundedValue as Subject } from '../utils/FaultCases';\n\n@Entry\n@Preview({ title: 'boundedValue' })\n" +
                    "@ComponentV2\nstruct OHMate_48c19e873f54 {\n  build() {\n    Button('调用 / Run').onClick((): void => {})\n  }\n}\n";
                java.util.function.Function<String, com.google.gson.JsonObject> previewRun = text -> {
                    var run = com.google.gson.JsonParser.parseString("{\"taskType\":\"docs\",\"inputHash\":\"h\",\"data\":{\"symbols\":[" +
                        "{\"id\":\"" + id + "\",\"kind\":\"function\",\"file\":\"entry/src/main/ets/utils/FaultCases.ets\"}],\"examples\":[" +
                        "{\"symbolId\":\"" + id + "\",\"status\":\"passed\",\"inputHash\":\"h\"," +
                        "\"file\":\"entry/src/main/ets/ohmate_examples/OHMate_48c19e873f54.ets\"}]}}").getAsJsonObject();
                    run.getAsJsonObject("data").getAsJsonArray("examples").get(0).getAsJsonObject().addProperty("text", text);
                    return run;
                };
                var plan = io.ohmate.service.ComponentPreviewPlan.Companion.from(previewRun.apply(previewPage), id);
                check(plan.getText().equals(previewPage) && plan.getRelative().equals("entry/src/main/ets/ohmate_examples/OHMate_48c19e873f54.ets"),
                    "preview writes the generated page byte-for-byte");
                for (var invalid : java.util.List.of(previewPage.replace("@Entry\n", ""), previewPage.replace("@Preview({ title: 'boundedValue' })\n", ""),
                        previewPage + "\n@Entry\n@ComponentV2\nstruct Other {\n  build() {}\n}\n", previewPage.replace(".onClick(", ".onAppear("))) {
                    boolean rejected;
                    try { io.ohmate.service.ComponentPreviewPlan.Companion.from(previewRun.apply(invalid), id); rejected = false; }
                    catch (IllegalArgumentException expected) { rejected = true; }
                    check(rejected, "preview rejects pages without the generated Entry/Preview header or click-only method call");
                }
                for (var page : java.util.List.of(knowledge, extensionPanel, tools, preferences, evolution, documents, capabilities)) {
                    frame.setContentPane(page);
                    for (boolean dark : new boolean[]{false, true}) for (float scale : new float[]{1f, 1.25f, 1.5f}) for (int width : new int[]{260, 460, 920}) {
                        com.intellij.ui.JBColor.setDark(dark); UIManager.put("Label.font", baseFont.deriveFont(baseFont.getSize2D() * scale));
                        SwingUtilities.updateComponentTreeUI(page);
                        frame.setSize(width, 860); frame.validate(); layout(page);
                        verifyButtons(page);
                    }
                }
            } finally { com.intellij.ui.scale.JBUIScale.setUserScaleFactor(1f); composer.dispose(); frame.dispose(); }
        });
        System.out.println("Native components: draft, steering, cancellation, IME event, scope menu, document detail return and 260/460/920 containment passed");
    }
    static void verifyButtons(Container container) {
        for (var child : container.getComponents()) {
            if (child instanceof JButton button && button.isVisible() && container.getWidth() > 0)
                check(button.getX() >= 0 && button.getX() + button.getWidth() <= container.getWidth(),
                    "page action contained: " + button.getName() + " " + container.getWidth() + " x=" + button.getX() +
                        " w=" + button.getWidth() + " font=" + button.getFont().getSize2D());
            if (child instanceof Container nested) verifyButtons(nested);
        }
    }
}
