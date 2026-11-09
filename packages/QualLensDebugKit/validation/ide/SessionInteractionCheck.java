import com.google.gson.JsonObject;
import io.quallens.service.SessionInteraction;
import java.util.concurrent.CompletableFuture;

/** 用户动作必须等远端确认；归档和终态不能重新授予运行权限。 */
public class SessionInteractionCheck {
    static void check(boolean value, String message) { if (!value) throw new AssertionError(message); }
    static JsonObject event(String phase) {
        var event = new JsonObject(); event.addProperty("phase", phase); event.addProperty("text", phase); return event;
    }
    static void rejected(Runnable action) {
        try { action.run(); throw new AssertionError("action should be rejected"); }
        catch (IllegalStateException expected) { }
    }
    public static void main(String[] args) throws Exception {
        var session = new SessionInteraction();
        var queued = session.supplement("追加要求", text -> CompletableFuture.completedFuture(kotlin.Unit.INSTANCE));
        check(!queued.isDone(), "pipe write is not a remote queue acknowledgement");
        rejected(() -> session.supplement("double send", text -> CompletableFuture.completedFuture(kotlin.Unit.INSTANCE)));
        session.accept(event("input-queued"));
        check(queued.isDone() && !queued.isCompletedExceptionally(), "remote queue acknowledges exact pending draft");
        var refused = session.supplement("保留草稿", text -> CompletableFuture.completedFuture(kotlin.Unit.INSTANCE));
        session.accept(event("input-rejected"));
        check(refused.isCompletedExceptionally(), "rejected draft remains recoverable");
        for (int i = 0; i < 200; i++) session.accept(event("model"));
        var approval = event("approval-request"); var ticket = new JsonObject();
        ticket.addProperty("id", "a1"); ticket.addProperty("expiresAt", System.currentTimeMillis() + 60000);
        var action = new JsonObject(); action.addProperty("toolId", "toolchain.build"); ticket.add("action", action);
        approval.add("approval", ticket); session.accept(approval);
        check(session.getApproval().get("id").getAsString().equals("a1"), "approval survives bounded display history");
        session.getApproval().addProperty("id", "tampered");
        check(session.getApproval().get("id").getAsString().equals("a1"), "presentation receives a copy");
        rejected(() -> session.decide("old", true, (id, allow) -> CompletableFuture.completedFuture(kotlin.Unit.INSTANCE)));
        var decided = session.decide("a1", false, (id, allow) -> {
            check(!allow, "deny is not converted to approve"); return CompletableFuture.completedFuture(kotlin.Unit.INSTANCE);
        });
        check(!decided.isDone(), "approval waits for remote receipt");
        session.accept(event("approval-received"));
        check(decided.isDone() && session.getApproval() == null, "approved scope is no longer actionable");
        var beforeStream = session.getRevision();
        var streamEvent = new JsonObject(); streamEvent.addProperty("phase", "stream");
        var streamPayload = new JsonObject(); streamPayload.addProperty("kind", "text"); streamPayload.addProperty("text", "流式");
        streamEvent.add("stream", streamPayload); session.accept(streamEvent);
        check(session.streamSnapshot().equals("流式"), "stream deltas accumulate outside bounded history");
        check(session.getRevision() == beforeStream, "stream deltas do not consume the 160-event history");
        check(session.getStreamRevision() == 1L, "stream revision tracks deltas for merged rendering");
        for (int i = 0; i < 100; i++) {
            var chunk = new JsonObject(); chunk.addProperty("phase", "stream");
            var payload = new JsonObject(); payload.addProperty("kind", "text"); payload.addProperty("text", "x".repeat(1024));
            chunk.add("stream", payload); session.accept(chunk);
        }
        check(session.streamSnapshot().length() <= 65536, "stream buffer stays bounded");
        var pending = session.supplement("结束前追加", text -> CompletableFuture.completedFuture(kotlin.Unit.INSTANCE));
        session.finish();
        check(pending.isCompletedExceptionally(), "termination rejects unacknowledged input");
        session.accept(approval);
        check(session.getApproval() == null, "late event cannot revive terminal approval");
        rejected(() -> session.supplement("late", text -> CompletableFuture.completedFuture(kotlin.Unit.INSTANCE)));
        check(session.getEvents().size() <= 160, "render history stays bounded");
        var failed = new SessionInteraction();
        var failure = failed.supplement("retry", text -> CompletableFuture.failedFuture(new IllegalStateException("pipe")));
        check(failure.isCompletedExceptionally() && !failed.getSending(), "transport failure releases local pending input");
        var concurrent = new SessionInteraction();
        var concurrentAck = concurrent.supplement("并发确认", text -> {
            try {
                CompletableFuture.runAsync(() -> concurrent.accept(event("input-queued"))).get(1, java.util.concurrent.TimeUnit.SECONDS);
                return CompletableFuture.completedFuture(kotlin.Unit.INSTANCE);
            } catch (Exception error) { return CompletableFuture.failedFuture(error); }
        });
        check(concurrentAck.isDone() && !concurrentAck.isCompletedExceptionally(), "transport and receive locks cannot deadlock");
        var root = java.nio.file.Files.createTempDirectory("quallens-text-input-");
        try {
            var source = root.resolve("trace.txt"); java.nio.file.Files.writeString(source, "用户日志\n中文");
            var attachment = io.quallens.service.TextAttachment.Companion.read(source);
            check(attachment.getName().equals("trace.txt") && !attachment.prompt().contains(root.toString()), "attachment omits absolute path");
            java.nio.file.Files.writeString(source, "changed");
            check(attachment.getText().equals("用户日志\n中文"), "import keeps an explicit snapshot");
            java.nio.file.Files.write(source, new byte[]{(byte)0xc0, (byte)0xaf});
            try { io.quallens.service.TextAttachment.Companion.read(source); throw new AssertionError("invalid UTF8 accepted"); }
            catch (Exception expected) { check(expected instanceof java.nio.charset.CharacterCodingException, "malformed UTF8 rejected by decoder"); }
            java.nio.file.Files.writeString(source, "x".repeat(16385));
            try { io.quallens.service.TextAttachment.Companion.read(source); throw new AssertionError("oversize accepted"); }
            catch (IllegalArgumentException expected) { }
            var secret = root.resolve("secret.txt");
            try { io.quallens.service.TextAttachment.Companion.read(secret); throw new AssertionError("sensitive path accepted"); }
            catch (IllegalArgumentException expected) { check(expected.getMessage().contains("敏感"), "sensitive path rejected before read"); }
        } finally {
            try (var paths = java.nio.file.Files.walk(root)) {
                for (var path : paths.sorted(java.util.Comparator.reverseOrder()).toList()) java.nio.file.Files.deleteIfExists(path);
            }
        }
        System.out.println("Session interaction: queue acknowledgement, approval ownership, history bounds and terminal guards passed");
    }
}
