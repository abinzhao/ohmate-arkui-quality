import com.google.gson.*;
import io.quallens.ui.*;
import io.quallens.service.*;

/** 发送意图与历史不依赖页面，也不把未经消费的补充送给下一轮。 */
public class ConversationCheck {
    static void check(boolean value, String message) { if (!value) throw new AssertionError(message); }
    public static void main(String[] args) {
        var parser = TaskCommand.Companion;
        var markdown = parser.markdown("# 标题\n\n**重点**与 `code`，*说明*\n\n1. 第一步\n2. 第二步\n\n> 引用\n\n| 名称 | 类型 |\n| --- | --- |\n| value | string |\n\n```ets\nconst x = '<script>';\n```");
        check(markdown.contains("<h1>") && markdown.contains("<strong>重点</strong>") &&
            markdown.contains("<code>code</code>"), "markdown keeps headings and inline emphasis");
        check(markdown.contains("<ol>") && markdown.contains("<blockquote>") &&
            markdown.contains("<table>"), "markdown renders lists, quotes and tables");
        var unsafe = parser.markdown("![image](https://example.org/image.png) [link](https://example.org)\n<script>alert(1)</script>");
        check(!unsafe.contains("<img") && !unsafe.contains("href=") && !unsafe.contains("<script>"),
            "markdown never loads remote resources or activates raw HTML");
        check(parser.markdown("```ets\n**literal**").contains("**literal**"),
            "unfinished streaming code fence remains literal and closed");
        var identifiers = parser.markdown("STREAM_PART_3 snake_case __粗体__ _强调_");
        check(identifiers.contains("STREAM_PART_3") && identifiers.contains("snake_case") &&
            identifiers.contains("<strong>粗体</strong>") && identifiers.contains("<em>强调</em>"),
            "underscores inside identifiers stay literal while standalone emphasis renders");
        check(parser.parseDraft("解释崩溃日志", null).getAction().equals("agent"), "plain text starts conversation");
        check(parser.parseDraft("邮箱 dev@example.org @同事", null).getPrompt().endsWith("@同事"), "unbound mentions stay text");
        check(parser.parseDraft("https://example.org/a/b", null).getAction().equals("agent"), "URL is not a command");
        check(parser.parseDraft("/appgallery", null).getAction().equals("appgallery"), "new fixed command");
        check(!parser.getChoices().containsValue("/ask"), "ask is not a required command");
        var draft = new ComposerDraft(); draft.selectCommand("/scan current");
        try { parser.parseDraft(draft.submission("额外参数"), null); throw new AssertionError("fixed arguments ignored"); }
        catch (IllegalStateException expected) { }
        draft.clear(); draft.selectFile("entry/page.ets");
        var intent = parser.parseDraft(draft.submission("询问 @同事"), "entry/page.ets");
        check(intent.getFile().equals("entry/page.ets") && intent.getPrompt().equals("询问 @同事"), "only selected file is bound");
        var state = new WorkbenchUiState();
        var chat = new QualityTask("chat", false, "agent", false);
        chat.setResult(JsonParser.parseString("{\"taskType\":\"agent\",\"data\":{\"history\":[],\"prompt\":\"first\",\"answer\":\"reply\",\"supplements\":[{\"text\":\"consumed\"}],\"pendingInputs\":[{\"text\":\"pending\"}]}}").getAsJsonObject());
        state.select(chat); state.select(new QualityTask("audit", false, "appgallery", false));
        var history = state.conversationHistory();
        check(history.size() == 2, "whole user/assistant turn retained after selecting a report");
        check(history.get(0).getAsJsonObject().get("content").getAsString().contains("consumed"), "consumed supplement retained");
        check(!history.toString().contains("pending"), "unconsumed supplement is not conversation history");
        state.selectConversation(null);
        check(state.conversationHistory().isEmpty(), "new conversation resets history");
        var failed = new QualityTask("fail", false, "agent", false);
        failed.transition("failed");
        check(failed.getAcceptedInput().isCompletedExceptionally(), "preaccept failure preserves recoverable draft");
        // Stream paints follow the measured cost: cheap chunks stay responsive, a
        // slow render backs off, and a pause can never defer the last frame forever.
        check(StreamPaintBudget.INSTANCE.nextAllowed(0) == 16, "an instant paint waits one frame");
        check(StreamPaintBudget.INSTANCE.nextAllowed(5) == 16, "cheap chunks keep the floor");
        check(StreamPaintBudget.INSTANCE.nextAllowed(30) == 60, "a 30ms paint waits twice its cost");
        check(StreamPaintBudget.INSTANCE.nextAllowed(5_000) == 2_000, "a slow paint is capped at two seconds");
        System.out.println("Conversation: intents, bound references, whole turns, acceptance failure and stream budget passed");
    }
}
