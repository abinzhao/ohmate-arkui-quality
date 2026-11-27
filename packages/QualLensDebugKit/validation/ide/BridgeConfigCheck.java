import com.google.gson.JsonObject;
import com.intellij.util.xmlb.XmlSerializer;
import com.intellij.openapi.util.JDOMUtil;
import io.quallens.bridge.CoreBridgeClient;
import io.quallens.bridge.Protocol;
import io.quallens.service.AgentConfigCodec;
import io.quallens.service.QualLensPreferences;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicInteger;
import com.sun.net.httpserver.HttpServer;

/** 真实宿主 SDK + 产品 Node Bridge 往返；临时目录只保存 FS 故障输入，不含 HarmonyOS 工程标记。 */
public class BridgeConfigCheck {
    static void check(boolean value, String message) { if (!value) throw new AssertionError(message); }
    static JsonObject request(CoreBridgeClient bridge, JsonObject payload) throws Exception {
        return bridge.request("runtime", payload, event -> kotlin.Unit.INSTANCE, progress -> kotlin.Unit.INSTANCE)
            .getResult().get(10, TimeUnit.SECONDS).getAsJsonObject("config");
    }
    public static void main(String[] args) throws Exception {
        var root = Files.createTempDirectory("quallens-native-config-");
        ProcessHandle ownedProcess = null;
        try {
            var old = new QualLensPreferences.Options();
            old.getModels().add(new QualLensPreferences.ModelOptions("local", "本地", "http://127.0.0.1:11434/v1", "local"));
            old.setMemory("旧记忆\n<&>"); old.setMemoryEnabled(true); old.setActiveModelId("trae-cli");
            var component = XmlSerializer.serialize(old).setName("component").setAttribute("name", "QualLensPreferences");
            component.addContent(new org.jdom.Element("option").setAttribute("name", "futureField").setAttribute("value", "keep"));
            var xml = JDOMUtil.writeElement(new org.jdom.Element("project").setAttribute("version", "4").addContent(component));
            Files.createDirectory(root.resolve(".idea")); Files.writeString(root.resolve(".idea/quallens.xml"), xml);
            check(AgentConfigCodec.INSTANCE.bootstrapNode(root).isEmpty(), "default bootstrap path");
            try (var bridge = new CoreBridgeClient(root.toString(), () -> System.getenv("QUALLENS_VALIDATION_NODE"),
                    () -> Path.of(System.getenv("QUALLENS_VALIDATION_BRIDGE")))) {
                bridge.connect().get(10, TimeUnit.SECONDS);
                ownedProcess = ProcessHandle.of(bridge.getPid()).orElseThrow();
                var read = new JsonObject(); read.addProperty("operation", "config.read");
                var config = request(bridge, read);
                var options = AgentConfigCodec.INSTANCE.decode(config);
                check(options.getRevision() == 1 && options.getMemory().equals(old.getMemory()), "real XmlSerializer migration");
                check(options.getActiveModelId().isEmpty() && options.getModels().size() == 1, "TRAE removal");
                for (String protocol : java.util.List.of("openai", "anthropic")) {
                    var remote = new QualLensPreferences.ModelOptions(protocol, protocol,
                        "https://models.example.org/v1", "fixture");
                    remote.setType(protocol); remote.setMaxOutputTokens(8192);
                    remote.setCredentialSource("env"); remote.setCredentialName("QUALLENS_FIXTURE_MODEL_KEY");
                    options.getModels().add(remote);
                }
                options.setMemory("new");
                var update = new JsonObject(); update.addProperty("operation", "config.update");
                update.addProperty("expectedRevision", options.getRevision()); update.add("config", AgentConfigCodec.INSTANCE.encode(options));
                var saved = request(bridge, update);
                check(saved.get("revision").getAsInt() == 2, "save acknowledged");
                var roundTrip = AgentConfigCodec.INSTANCE.decode(saved);
                check(roundTrip.getModels().stream().filter(model -> java.util.Set.of("openai", "anthropic").contains(model.getType()))
                    .allMatch(model -> model.getMaxOutputTokens() == 8192 && model.getCredentialSource().equals("env") &&
                        model.getCredentialName().equals("QUALLENS_FIXTURE_MODEL_KEY")), "native protocol/reference/output fields round trip");
                try { request(bridge, update); throw new AssertionError("stale save accepted"); }
                catch (java.util.concurrent.ExecutionException expected) {
                    check(expected.getCause().getMessage().contains("CONFIG_CONFLICT"), "stable failure code");
                }
                check(options.getMemory().equals("new"), "caller draft retained after conflict");
                check(Files.readString(root.resolve(".idea/quallens.xml")).equals(xml), "XML preserved byte for byte");
                var nativeTask = new io.quallens.service.QualityTask("knowledge", false, "runtime", false);
                var nativeDone = new CountDownLatch(1);
                var settled = new AtomicInteger();
                var settledStatus = new java.util.concurrent.atomic.AtomicReference<String>();
                var runner = new io.quallens.service.RuntimeTaskRunner(bridge, () -> {
                    if (!java.util.Set.of("queued", "running").contains(nativeTask.getStatus())) nativeDone.countDown();
                    return kotlin.Unit.INSTANCE;
                }, null, () -> {
                    settledStatus.set(nativeTask.getStatus()); settled.incrementAndGet();
                    return kotlin.Unit.INSTANCE;
                });
                var catalog = new JsonObject(); catalog.addProperty("operation", "knowledge.catalog");
                runner.start(nativeTask, catalog);
                check(nativeDone.await(10, TimeUnit.SECONDS), "native deterministic task completed");
                check(nativeTask.getStatus().equals("completed") && nativeTask.getRuntimeResult().has("items"), "native result remains available");
                check(settled.get() == 1 && "completed".equals(settledStatus.get()), "settled callback must run once after completion");
                check(nativeTask.getResult() == null, "tool result cannot become a quality cache report");
                var archive = new io.quallens.service.ReportArchive(root);
                var invalidRuntime = new JsonObject();
                invalidRuntime.addProperty("schemaVersion", "1.0"); invalidRuntime.addProperty("runId", "runtime-invalid");
                invalidRuntime.addProperty("status", "completed"); invalidRuntime.addProperty("taskType", "runtime");
                invalidRuntime.addProperty("archiveKind", "runtime"); invalidRuntime.addProperty("label", "工具结果");
                invalidRuntime.addProperty("runtimeResponse", "invalid");
                try { archive.save(invalidRuntime); throw new AssertionError("malformed runtime archive accepted"); }
                catch (IllegalArgumentException expected) { /* A runtime archive must contain an object response. */ }
                archive.save(nativeTask);
                var restoredTask = new io.quallens.service.ReportArchive(root).loadTasks().get(0);
                check(restoredTask.getArchived() && restoredTask.getStatus().equals("completed"), "restart restores terminal tool history");
                check(restoredTask.getResult() == null && restoredTask.getRuntimeResult().equals(nativeTask.getRuntimeResult()),
                    "restored tool response stays separate from quality reports");
                check(restoredTask.getInteraction().getApproval() == null && restoredTask.getStop() == null &&
                    restoredTask.getRequestId() == null, "restored task cannot replay approval or process actions");
                check(("runtime-" + nativeTask.getRequestId()).equals(restoredTask.getReportId()) &&
                    restoredTask.getReportId().equals(nativeTask.getReportId()), "archive and live result share report identity");
                var history = new io.quallens.service.TaskHistory();
                history.add(nativeTask);
                history.replaceArchives(java.util.List.of(restoredTask));
                check(history.size() == 1 && history.get(0) == nativeTask, "archive reload must not duplicate the live result");
                var archiveFile = root.resolve(".quallens/runs/runtime-" + nativeTask.getRequestId() + ".json");
                var archivedBytes = Files.readString(archiveFile);
                Files.writeString(archiveFile, archivedBytes.replace("\"contentHash\":\"", "\"contentHash\":\"0"));
                check(archive.loadTasks().isEmpty(), "tampered archive is ignored");
                Files.writeString(archiveFile, archivedBytes);
                Files.writeString(root.resolve("fd.log"), "Process name: io.example.validation\nPid: 100\nFD count: 4\n");
                var deepDone = new CountDownLatch(1);
                var deepTask = new io.quallens.service.QualityTask("文件句柄分析", false, "runtime", false);
                var deepRunner = new io.quallens.service.RuntimeTaskRunner(bridge, () -> {
                    if (!java.util.Set.of("queued", "running").contains(deepTask.getStatus())) deepDone.countDown();
                    return kotlin.Unit.INSTANCE;
                });
                var deepPayload = com.google.gson.JsonParser.parseString(
                    "{\"operation\":\"toolchain.execute\",\"toolId\":\"deep.fd\",\"arguments\":{\"input\":\"fd.log\"}}").getAsJsonObject();
                deepRunner.start(deepTask, deepPayload);
                check(deepDone.await(10, TimeUnit.SECONDS), "deep analysis finishes through the native runtime");
                check(deepTask.getRuntimeResult() != null && deepTask.getResult() == null, "deep report stays separate from quality cache");
                check(!deepTask.getMessage().contains("\"schemaVersion\"") &&
                    deepTask.getMessage().length() < 500, "default result summary is readable, not raw protocol JSON");
                var preview = new JsonObject(); preview.addProperty("operation", "memory.preview"); preview.addProperty("kind", "memory");
                var plan = bridge.request("runtime", preview, eventValue -> kotlin.Unit.INSTANCE, progress -> kotlin.Unit.INSTANCE).getResult().get(10, TimeUnit.SECONDS);
                var cancelled = new io.quallens.service.QualityTask("memory", false, "runtime", false);
                var approvalReady = new CountDownLatch(1);
                var cancellingRunner = new io.quallens.service.RuntimeTaskRunner(bridge, () -> {
                    if (cancelled.getInteraction().getApproval() != null) approvalReady.countDown();
                    return kotlin.Unit.INSTANCE;
                });
                var apply = new JsonObject(); apply.addProperty("operation", "memory.review"); apply.add("plan", plan.getAsJsonObject("plan"));
                cancellingRunner.start(cancelled, apply);
                check(approvalReady.await(10, TimeUnit.SECONDS), "native runtime action displays scoped approval");
                var parallelApproval = new java.util.concurrent.CompletableFuture<Void>();
                var parallel = bridge.request("runtime", apply.deepCopy(), eventValue -> {
                    if ("approval-request".equals(eventValue.get("phase").getAsString())) parallelApproval.complete(null);
                    return kotlin.Unit.INSTANCE;
                }, progress -> kotlin.Unit.INSTANCE);
                parallel.getResult().whenComplete((value, failure) -> {
                    if (failure != null) parallelApproval.completeExceptionally(failure);
                });
                var revisionBefore = request(bridge, read).get("revision").getAsInt();
                try {
                    parallelApproval.get(10, TimeUnit.SECONDS);
                    check(cancelled.getInteraction().getApproval() != null, "independent runtime request preserves the first approval");
                } finally { bridge.cancel(parallel.getId()); }
                cancelled.transition("cancelled"); var retained = cancelled.getMessage(); cancelled.getStop().invoke();
                request(bridge, read);
                check(cancelled.getStatus().equals("cancelled") && cancelled.getRuntimeResult() == null && cancelled.getMessage().equals(retained),
                    "cancelled tool does not publish late result");
                check(request(bridge, read).get("revision").getAsInt() == revisionBefore, "cancelled approval does not update config");
                var identity = new JsonObject();
                identity.addProperty("threadId", "thread"); identity.addProperty("turnId", "turn");
                identity.addProperty("generation", 1); identity.addProperty("inputHash", "a".repeat(64));
                var cursor = new Protocol.EventCursor("r", identity);
                var event = new JsonObject(); event.addProperty("schemaVersion", Protocol.VERSION); event.addProperty("requestId", "r");
                event.addProperty("messageType", "event"); event.add("identity", identity);
                event.addProperty("sequence", 1); event.addProperty("status", "running"); event.addProperty("phase", "context"); event.add("payload", new JsonObject());
                check(cursor.accept(event) && !cursor.accept(event), "duplicate event rejected");
                event.addProperty("sequence", 3); check(!cursor.accept(event), "event gap rejected");
                event.addProperty("sequence", 2); event.addProperty("status", "cancelled"); check(cursor.accept(event), "cancel accepted");
                event.addProperty("sequence", 3); event.addProperty("status", "completed"); check(!cursor.accept(event), "late completion rejected");
                check(CoreBridgeClient.class.getMethod("steer", String.class, String.class) != null, "native steering entry");
                check(CoreBridgeClient.class.getMethod("approve", String.class, String.class, boolean.class) != null, "native approval entry");
                var steer = new JsonObject(); steer.addProperty("schemaVersion", Protocol.VERSION); steer.addProperty("requestId", "r");
                steer.addProperty("messageType", "steer"); steer.add("identity", identity);
                var supplement = new JsonObject(); supplement.addProperty("text", "请核对最新输入"); steer.add("payload", supplement);
                Protocol.INSTANCE.parse(steer.toString());
                supplement.addProperty("approved", true);
                try { Protocol.INSTANCE.parse(steer.toString()); throw new AssertionError("untrusted steering fields"); }
                catch (IllegalArgumentException expected) { /* Schema rejects a forged authority field. */ }
                var model = HttpServer.create(new java.net.InetSocketAddress("127.0.0.1", 0), 0);
                var release = new CountDownLatch(1); var started = new CountDownLatch(1); var queued = new CountDownLatch(1);
                var approvalRejected = new CountDownLatch(1);
                var calls = new AtomicInteger(); var received = new java.util.concurrent.CopyOnWriteArrayList<String>();
                var interaction = new io.quallens.service.SessionInteraction();
                model.createContext("/v1/chat/completions", exchange -> {
                    received.add(new String(exchange.getRequestBody().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8));
                    int call = calls.incrementAndGet();
                    if (call == 1) {
                        started.countDown();
                        try { release.await(10, TimeUnit.SECONDS); } catch (InterruptedException failure) { Thread.currentThread().interrupt(); }
                    }
                    var decision = new JsonObject(); decision.addProperty("type", "final");
                    decision.addProperty("text", call == 1 ? "premature" : "with supplement"); decision.addProperty("tool", "");
                    decision.add("arguments", new JsonObject()); decision.add("citations", new com.google.gson.JsonArray());
                    var message = new JsonObject(); message.addProperty("content", decision.toString());
                    var choice = new JsonObject(); choice.addProperty("finish_reason", "stop"); choice.add("message", message);
                    var choices = new com.google.gson.JsonArray(); choices.add(choice);
                    var response = new JsonObject(); response.add("choices", choices);
                    var bytes = response.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
                    exchange.sendResponseHeaders(200, bytes.length); exchange.getResponseBody().write(bytes); exchange.close();
                });
                model.start();
                try {
                    var input = new JsonObject(); input.addProperty("projectRoot", root.toString()); input.addProperty("prompt", "question");
                    var provider = new JsonObject(); provider.addProperty("type", "local"); provider.addProperty("model", "fixture");
                    provider.addProperty("endpoint", "http://127.0.0.1:" + model.getAddress().getPort() + "/v1"); input.add("provider", provider);
                    var accepted = new java.util.concurrent.atomic.AtomicBoolean();
                    var agent = bridge.request("agent", input, updateEvent -> {
                        interaction.accept(updateEvent);
                        if ("turn-accepted".equals(updateEvent.get("phase").getAsString())) accepted.set(true);
                        if ("input-queued".equals(updateEvent.get("phase").getAsString())) queued.countDown();
                        if ("approval-rejected".equals(updateEvent.get("phase").getAsString())) approvalRejected.countDown();
                        return kotlin.Unit.INSTANCE;
                    }, progress -> kotlin.Unit.INSTANCE);
                    // 真实宿主会先探测 SDK 与工具链；本机首次模型请求约 14s，窗口留出余量。
                    check(started.await(30, TimeUnit.SECONDS), "real model transport started");
                    check(accepted.get(), "native Bridge receives Runtime acknowledgement before model");
                    bridge.approve(agent.getId(), "forged-ticket", true).get(5, TimeUnit.SECONDS);
                    check(approvalRejected.await(5, TimeUnit.SECONDS), "forged native approval rejected without ending the turn");
                    interaction.supplement("extra requirement", text -> bridge.steer(agent.getId(), text)).get(5, TimeUnit.SECONDS);
                    check(queued.await(5, TimeUnit.SECONDS), "remote queue acknowledged");
                    release.countDown();
                    var report = agent.getResult().get(10, TimeUnit.SECONDS);
                    check(report.getAsJsonObject("data").get("answer").getAsString().equals("with supplement"), "final uses new input");
                    check(calls.get() == 2 && received.get(1).contains("extra requirement"), "input reached next model request");
                    try { bridge.steer(agent.getId(), "late").get(); throw new AssertionError("late input accepted"); }
                    catch (java.util.concurrent.ExecutionException expected) { check(expected.getCause().getMessage().contains("TURN_TERMINAL"), "late input refused"); }
                } finally { release.countDown(); model.stop(0); }
            }
            System.out.println("Native Bridge2: XML migration, config transactions, cursor and JVM-to-Node steering passed");
        } finally {
            // close 发起异步终止；等待本测试拥有的 Node 退出后再删除其产物，避免目录清理竞争。
            if (ownedProcess != null && ownedProcess.isAlive()) ownedProcess.onExit().get(10, TimeUnit.SECONDS);
            try (var files = Files.walk(root)) {
                for (var file : files.sorted(java.util.Comparator.reverseOrder()).toList()) Files.deleteIfExists(file);
            }
        }
    }
}
