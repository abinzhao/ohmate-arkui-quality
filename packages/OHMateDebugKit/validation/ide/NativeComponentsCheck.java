import io.ohmate.ui.*;
import io.ohmate.service.OhmatePreferences;
import io.ohmate.service.QualityTask;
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
            // 原型首页不再使用欢迎页/指引标签，四个主任务与最近报告是固定结构。
            for (String name : new String[]{"ohmate.home-check", "ohmate.home-fault", "ohmate.home-docs", "ohmate.home-runtime"})
                check(named(home, name) instanceof AbstractButton, "home task entry missing: " + name);
            check(named(home, "ohmate.home-scroll") instanceof JScrollPane, "home keeps one scrollable content column");
            check(named(home, "ohmate.home-host-hint") != null, "home explains host-owned header and task lifetime");
            var sends = new AtomicInteger(); var stops = new AtomicInteger(); var scopes = new AtomicInteger();
            var composer = new ComposerPanel(() -> { sends.incrementAndGet(); return kotlin.Unit.INSTANCE; },
                (query, done) -> { done.invoke(java.util.List.of()); return kotlin.Unit.INSTANCE; },
                file -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE, model -> kotlin.Unit.INSTANCE,
                onLoaded -> java.util.List.of(),
                () -> { stops.incrementAndGet(); return kotlin.Unit.INSTANCE; },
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
                composer.choose("/scan project");
                var removeCommand = named(composer, "ohmate.remove-command");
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
                var task = new io.ohmate.service.QualityTask("approval", false, "agent", false); task.transition("running");
                var ticket = new com.google.gson.JsonObject(); ticket.addProperty("id", "a1");
                ticket.addProperty("expiresAt", System.currentTimeMillis() + 60000); ticket.add("action", new com.google.gson.JsonObject());
                var approvalEvent = SessionInteractionCheck.event("approval-request"); approvalEvent.add("approval", ticket);
                task.getInteraction().accept(approvalEvent); approvalPanel.update(task);
                ((JButton) named(approvalPanel, "ohmate.approval-allow")).doClick(0);
                check(approved.get() == 1, "approval card invokes the action");
                task.transition("cancelled"); approvalPanel.update(task);
                check(!approvalPanel.isVisible(), "terminal task has no actionable approval card");
                var conversation = new ConversationPanel();
                var chat = new io.ohmate.service.QualityTask("chat", false, "agent", false);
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
                var chatHistory = readable(((JEditorPane) named(conversation, "ohmate.conversation-history")).getText());
                check(chatHistory.contains("本地模型 A") &&
                    chatHistory.contains(WorkbenchText.INSTANCE.text("OpenAI 兼容 · 本地", "OpenAI-compatible · local")) &&
                    chatHistory.contains(WorkbenchText.INSTANCE.text("配置版本 7", "Config revision 7")),
                    "conversation header shows the active model, provider kind and config revision");
                var chatAnswer = readable(((JEditorPane) named(conversation, "ohmate.conversation-answer")).getText());
                check(chatAnswer.contains("OHMate · 本地模型 A"), "answer bubble is attributed to the active model");
                var ruleTask = new io.ohmate.service.QualityTask("rules", false, "agent", false);
                ruleTask.transition("running");
                var ruleSnapshot = new com.google.gson.JsonObject();
                ruleSnapshot.addProperty("configRevision", 7);
                ruleSnapshot.addProperty("prompt", "检查页面");
                ruleTask.setConversation(ruleSnapshot);
                conversation.update(ruleTask, true);
                check(readable(((JEditorPane) named(conversation, "ohmate.conversation-history")).getText()).contains(
                    WorkbenchText.INSTANCE.text("未配置模型 · 规则分析", "No model · rule analysis")),
                    "conversation without a provider states the rule-analysis fallback");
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
                check(knowledge.getEntries().getSelectedIndex() == 0, "first catalog entry is selected by default");
                check(queries.getLast().get("operation").getAsString().equals("knowledge.read") &&
                    queries.getLast().get("sourceHash").getAsString().equals("hash"), "default selection auto-reads with bound hash");
                check(named(knowledge, "ohmate.knowledge-read") == null && named(knowledge, "ohmate.knowledge-next") == null &&
                    named(knowledge, "ohmate.knowledge-previous") == null && named(knowledge, "ohmate.knowledge-more") == null,
                    "catalog paging and read buttons are removed");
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
                var skillsPanel = new SettingsSkillsPanel(request -> { queries.add(request); return kotlin.Unit.INSTANCE; },
                    (key, name) -> { chosenSkills.add(key); return kotlin.Unit.INSTANCE; }, () -> kotlin.Unit.INSTANCE);
                skillsPanel.showCatalog(com.google.gson.JsonParser.parseString(
                    "{\"skills\":[{\"key\":\"scan:one\",\"name\":\"质量检查\",\"description\":\"扫描页面\",\"scope\":\"builtin\",\"source\":\"bundle\",\"contentHash\":\"hash\"}," +
                    "{\"key\":\"scan:two\",\"name\":\"质量检查\",\"description\":\"工程流程\",\"scope\":\"project\",\"source\":\"project\",\"contentHash\":\"other\"}]}").getAsJsonObject());
                skillsPanel.getProjectEntries().setSelectedIndex(0);
                ((JButton) named(skillsPanel, "ohmate.skill-read")).doClick(0);
                check(queries.getLast().get("key").getAsString().equals("scan:two"), "skill read binds source-qualified key");
                skillsPanel.showBody(com.google.gson.JsonParser.parseString(
                    "{\"key\":\"scan:one\",\"text\":\"stale body\",\"contentHash\":\"hash\"}").getAsJsonObject());
                check(!skillsPanel.getBody().getText().contains("stale body"), "late body from another source cannot replace the selection");
                ((JButton) named(skillsPanel, "ohmate.skill-use")).doClick(0);
                check(chosenSkills.equals(java.util.List.of("scan:two")), "selected skill keeps exact source identity");
                skillsPanel.showMarket(com.google.gson.JsonParser.parseString(
                    "{\"pageNum\":1,\"pageSize\":12,\"total\":2,\"items\":[" +
                    "{\"enName\":\"skill-one\",\"name\":\"页面检查\",\"version\":\"1.0.0\",\"description\":\"市场技能\"}," +
                    "{\"enName\":\"skill-two\",\"name\":\"性能检查\",\"version\":\"1.1.0\",\"description\":\"另一技能\"}]}").getAsJsonObject());
                check(skillsPanel.getMarketEntries().getModel().getSize() == 2, "skill market renders the returned page");
                var marketInstall = (JButton) named(skillsPanel, "ohmate.skill-market-install");
                check(!marketInstall.isEnabled(), "market install needs an explicit entry selection");
                skillsPanel.getMarketEntries().setSelectedIndex(0);
                check(marketInstall.isEnabled(), "selecting a market entry enables install preview");
                marketInstall.doClick(0);
                check(queries.getLast().get("operation").getAsString().equals("market.preview") &&
                    queries.getLast().get("kind").getAsString().equals("skill") &&
                    queries.getLast().get("key").getAsString().equals("skill-one"),
                    "market install binds the entry enName for preview");
                ((JButton) named(skillsPanel, "ohmate.skill-market-search-button")).doClick(0);
                check(queries.getLast().get("operation").getAsString().equals("market.skills"),
                    "market search requests the paged skill catalog");
                skillsPanel.marketLoading(true, "loading");
                check(!((JButton) named(skillsPanel, "ohmate.skill-market-search-button")).isEnabled() &&
                    !marketInstall.isEnabled(), "market loading blocks duplicate requests");
                skillsPanel.marketLoading(false, "");
                var manageActions = new java.util.concurrent.atomic.AtomicInteger();
                var mcpPanel = new SettingsMcpPanel(request -> { queries.add(request); return kotlin.Unit.INSTANCE; },
                    () -> kotlin.Unit.INSTANCE, () -> { manageActions.incrementAndGet(); return kotlin.Unit.INSTANCE; }, "/project",
                    () -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE);
                mcpPanel.showCatalog(com.google.gson.JsonParser.parseString(
                    "{\"revision\":1,\"extensions\":[{\"id\":\"ext\",\"name\":\"Ext\",\"enabled\":true,\"mcpServers\":[" +
                    "{\"id\":\"ctx\",\"command\":\"/bin/node\",\"args\":[],\"executableHash\":\"hash\",\"toolPermissions\":{}}]}]," +
                    "\"enabledMcpServers\":[\"ctx\"],\"builtinMcp\":{\"id\":\"deveco\",\"enabled\":false}}").getAsJsonObject());
                mcpPanel.showMcp(com.google.gson.JsonParser.parseString(
                    "{\"servers\":[{\"id\":\"ctx\",\"state\":\"ready\"}],\"failures\":[]}").getAsJsonObject());
                check(named(mcpPanel, "ohmate.mcp-toggle-ctx") instanceof JToggleButton, "MCP source exposes an enable switch");
                check(((JToggleButton) named(mcpPanel, "ohmate.mcp-toggle-ctx")).isSelected(), "enabled MCP source reflects saved state");
                ((JButton) named(mcpPanel, "ohmate.mcp-manage")).doClick(0);
                check(manageActions.get() == 1, "MCP page exposes the extension management entry");
                mcpPanel.showMarket(com.google.gson.JsonParser.parseString(
                    "{\"pageNum\":1,\"pageSize\":12,\"total\":1,\"items\":[" +
                    "{\"id\":\"abc12345\",\"enName\":\"hmos-mcp\",\"name\":\"鸿蒙工具\",\"deployType\":\"Local\"," +
                    "\"description\":\"市场 MCP\"}]}").getAsJsonObject());
                check(mcpPanel.getMarketEntries().getModel().getSize() == 1, "MCP market renders the returned page");
                var marketMcpInstall = (JButton) named(mcpPanel, "ohmate.mcp-market-install");
                check(!marketMcpInstall.isEnabled(), "MCP market install needs an explicit entry selection");
                mcpPanel.getMarketEntries().setSelectedIndex(0);
                marketMcpInstall.doClick(0);
                check(queries.getLast().get("operation").getAsString().equals("market.preview") &&
                    queries.getLast().get("kind").getAsString().equals("mcp") &&
                    queries.getLast().get("key").getAsString().equals("abc12345"),
                    "MCP market preview binds the registry id");
                ((JButton) named(mcpPanel, "ohmate.mcp-market-search-button")).doClick(0);
                check(queries.getLast().get("operation").getAsString().equals("market.mcps"),
                    "MCP market search requests the paged MCP catalog");
                mcpPanel.marketLoading(true, "loading");
                check(!((JButton) named(mcpPanel, "ohmate.mcp-market-search-button")).isEnabled() &&
                    !marketMcpInstall.isEnabled(), "MCP market loading blocks duplicate requests");
                mcpPanel.marketLoading(false, "");
                var memoryActions = new java.util.ArrayList<String>();
                var preferences = new PreferencesPanel(value -> java.util.concurrent.CompletableFuture.completedFuture(value),
                    () -> kotlin.Unit.INSTANCE,
                    action -> { memoryActions.add(action); return kotlin.Unit.INSTANCE; },
                    request -> { queries.add(request); return kotlin.Unit.INSTANCE; },
                    (key, name) -> { chosenSkills.add(key); return kotlin.Unit.INSTANCE; },
                    () -> kotlin.Unit.INSTANCE, "/project",
                    modelProvider -> java.util.concurrent.CompletableFuture.failedFuture(new IllegalStateException("probe unavailable")));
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
                settings.getRules().add(new OhmatePreferences.RuleOptions("project-rules", "工程规则", "工程规则正文", true, false));
                settings.getGlobalRules().add(new OhmatePreferences.RuleOptions("global-default", "HarmonyOS 默认规则", "默认规则正文", false, true));
                settings.setRulesLength("compact");
                preferences.load(settings); preferences.focusSection("rules");
                check(named(preferences, "ohmate.settings-rule-project-rules") != null, "project rules are listed after saving");
                check(((JToggleButton) named(preferences, "ohmate.settings-rule-toggle-project-rules")).isSelected(),
                    "project rule reflects its own enabled switch");
                check(!((JToggleButton) named(preferences, "ohmate.settings-rule-toggle-global-default")).isSelected(),
                    "global default rule reflects the saved switch");
                check(((JComboBox<?>) named(preferences, "ohmate.settings-rules-length")).getSelectedIndex() == 1,
                    "rules length reflects the saved compact mode");
                var rulesSummary = ((JTextArea) named(preferences, "ohmate.settings-rules-summary")).getText();
                check(rulesSummary.contains("1 条规则") || rulesSummary.contains("1 rules"),
                    "project rule count remains visible after saving");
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
                // 预览示例和报告导出都是产物：重复操作不能使当前报告失效。
                check(io.ohmate.service.QualityInputFiles.INSTANCE.generatedExample(plan.getRelative()),
                    "managed preview examples are excluded from project quality inputs");
                check(!io.ohmate.service.QualityInputFiles.INSTANCE.generatedExample("entry/src/main/ets/components/LabExamples.ets"),
                    "regular component sources remain project quality inputs");
                check(io.ohmate.service.QualityInputFiles.INSTANCE.source("entry/src/main/ets/pages/Index.ets") &&
                    io.ohmate.service.QualityInputFiles.INSTANCE.source("entry/src/main/ets/utils/FaultCases.ts"),
                    "ArkTS and TypeScript sources advance the source generation");
                check(!io.ohmate.service.QualityInputFiles.INSTANCE.source("ohmate-components.html") &&
                    !io.ohmate.service.QualityInputFiles.INSTANCE.source("ohmate-components.json") &&
                    !io.ohmate.service.QualityInputFiles.INSTANCE.source("ohmate-quality-0.1.0.zip"),
                    "exported report artifacts do not invalidate the current run");
                // 依赖锁属于独立输入：只淘汰依赖图结果，不再算配置或源码变化。
                check(io.ohmate.service.QualityInputFiles.INSTANCE.dependencies("oh-package-lock.json5") &&
                    io.ohmate.service.QualityInputFiles.INSTANCE.dependencies("entry/oh-package-lock.json5"),
                    "lockfiles advance only the dependency input generation");
                check(!io.ohmate.service.QualityInputFiles.INSTANCE.configuration("oh-package-lock.json5") &&
                    !io.ohmate.service.QualityInputFiles.INSTANCE.relevant("oh-package-lock.json5"),
                    "lockfiles are not configuration inputs");
                check(io.ohmate.service.QualityInputFiles.INSTANCE.configuration("build-profile.json5") &&
                    io.ohmate.service.QualityInputFiles.INSTANCE.relevant("build-profile.json5"),
                    "project configuration remains a configuration input");
                var checkForm = new CheckFormPanel(scope -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE);
                var checkRunning = new RunProgressPanel("check", () -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE);
                var checkResult = new CheckResultPanel(row -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE,
                    () -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE);
                var checkDetail = new FindingDetailPanel(() -> kotlin.Unit.INSTANCE,
                    row -> kotlin.Unit.INSTANCE, row -> kotlin.Unit.INSTANCE, row -> kotlin.Unit.INSTANCE);
                var faultForm = new FaultFormPanel(() -> kotlin.Unit.INSTANCE, path -> kotlin.Unit.INSTANCE,
                    () -> kotlin.Unit.INSTANCE, (path, kind, size) -> kotlin.Unit.INSTANCE);
                var faultRunning = new RunProgressPanel("fault", () -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE);
                var faultResult = new FaultResultPanel(() -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE,
                    () -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE);
                var docsCatalog = new DocsPanel(() -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE,
                    symbol -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE);
                var docDetail = new DocDetailPanel(() -> kotlin.Unit.INSTANCE,
                    (run, symbolId) -> kotlin.Unit.INSTANCE, text -> kotlin.Unit.INSTANCE);
                var runtimePanel = new RuntimePanel(() -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE, () -> kotlin.Unit.INSTANCE);
                var historyPanel = new HistoryPanel(historyTask -> kotlin.Unit.INSTANCE);
                var settingsHome = new SettingsHomePanel(() -> kotlin.Unit.INSTANCE);
                java.nio.file.Path uiDir;
                try { uiDir = java.nio.file.Files.createTempDirectory("ohmate-ui-preferences"); }
                catch (java.io.IOException failure) { throw new RuntimeException(failure); }
                try {
                    var ui = new io.ohmate.service.UiPreferences(uiDir);
                    check(ui.getState().getNotifyOnDone(), "UI preferences default notify on");
                    check(!ui.getState().getAiAssist(), "UI preferences default AI off");
                    ui.update(new io.ohmate.service.UiPreferences.Options(false, "file", true, 7));
                    var reloaded = new io.ohmate.service.UiPreferences(uiDir);
                    check(!reloaded.getState().getNotifyOnDone() && reloaded.getState().getDefaultScope().equals("file") &&
                        reloaded.getState().getAiAssist() && reloaded.getState().getReportRetentionDays() == 7,
                        "UI preferences persist atomically");
                    check(java.nio.file.Files.exists(uiDir.resolve(".ohmate/agent/ui.json")), "UI preferences file exists");
                } finally {
                    try (var files = java.nio.file.Files.walk(uiDir)) {
                        files.sorted(java.util.Comparator.reverseOrder()).forEach(path -> {
                            try { java.nio.file.Files.deleteIfExists(path); } catch (java.io.IOException ignored) { }
                        });
                    } catch (java.io.IOException failure) { throw new RuntimeException(failure); }
                }
                docsCatalog.setReport(null, new ReportView(docsRun, java.util.List.of(), "", "", java.util.List.of()));
                docDetail.show(docsRun, docsRun.getAsJsonObject("data").getAsJsonArray("symbols").get(0).getAsJsonObject());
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
                checkResult.setReport(scanTask, new ReportView(scanRun, java.util.List.of(scanRow), "", "", java.util.List.of()));
                checkDetail.show(scanRow, scanTask);
                var crashRun = com.google.gson.JsonParser.parseString("{\"runId\":\"fixture-crash-1\",\"taskType\":\"crash\",\"status\":\"incomplete\"," +
                    "\"startedAt\":\"2026-11-06T10:15:00+08:00\",\"finishedAt\":\"2026-11-06T10:15:38+08:00\",\"inputHash\":\"hash\",\"environment\":{},\"scope\":[\"fault\"]," +
                    "\"missing\":[\"缺少 SourceMap\"],\"errors\":[],\"evidence\":[],\"findings\":[],\"data\":{" +
                    "\"facts\":{\"family\":\"js\",\"errorName\":\"TypeError\",\"message\":\"Cannot read property length of undefined\",\"sessionId\":\"s1\",\"frames\":[]}," +
                    "\"candidates\":[{\"pattern\":{\"id\":\"p1\",\"name\":\"异步数据未就绪\",\"cause\":\"缓存尚未 hydrate\",\"fix\":\"补齐空态\"}," +
                    "\"confidence\":0.85,\"evidenceIds\":[\"fact:message\"]}],\"top1\":{\"pattern\":{\"id\":\"p1\",\"name\":\"异步数据未就绪\"}," +
                    "\"confidence\":0.85,\"evidenceIds\":[\"fact:message\"]},\"ai\":{\"status\":\"not-configured\"}," +
                    "\"reproduction\":{\"environment\":\"Pixel 8\",\"build\":\"release\",\"session\":\"s1\",\"triggerPath\":\"冷启动\",\"expected\":\"空态\"," +
                    "\"actual\":\"TypeError\",\"evidence\":\"3 帧\",\"next\":\"补 SourceMap\"},\"association\":{\"status\":\"unavailable\",\"missing\":[\"会话\"]}}}").getAsJsonObject();
                var crashTask = new QualityTask("crash", false, "crash", false);
                crashTask.setStatus("incomplete"); crashTask.setResult(crashRun);
                faultResult.setReport(crashTask, new ReportView(crashRun, java.util.List.of(), "", "", java.util.List.of()));
                var layoutPages = new java.util.ArrayList<JComponent>(java.util.List.of(
                    knowledge, extensionPanel, tools, preferences, evolution, documents,
                    home, checkForm, checkRunning, checkResult, checkDetail, faultForm, faultRunning, faultResult,
                    docsCatalog, docDetail, runtimePanel, historyPanel, settingsHome));
                for (var page : layoutPages) {
                    frame.setContentPane(page);
                    for (boolean dark : new boolean[]{false, true}) for (float scale : new float[]{1f, 1.25f, 1.5f}) for (int width : new int[]{260, 460, 920}) {
                        com.intellij.ui.JBColor.setDark(dark); com.intellij.ui.scale.JBUIScale.setUserScaleFactor(scale);
                        UIManager.put("Label.font", baseFont.deriveFont(baseFont.getSize2D() * scale));
                        SwingUtilities.updateComponentTreeUI(page);
                        frame.setSize(width, 860); frame.validate(); layout(page);
                        verifyButtons(page);
                        String snapshots = System.getenv("OHMATE_NATIVE_SNAPSHOTS");
                        if (snapshots != null && width == 460 && scale == 1f && !dark) {
                            var image = new java.awt.image.BufferedImage(page.getWidth(), Math.max(1, page.getHeight()),
                                java.awt.image.BufferedImage.TYPE_INT_ARGB);
                            var graphics = image.createGraphics(); page.printAll(graphics); graphics.dispose();
                            String label = page.getName() == null ? page.getClass().getSimpleName() : page.getName();
                            try { javax.imageio.ImageIO.write(image, "png", java.nio.file.Path.of(snapshots, "page-" + label + ".png").toFile()); }
                            catch (java.io.IOException failure) { throw new RuntimeException(failure); }
                        }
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
