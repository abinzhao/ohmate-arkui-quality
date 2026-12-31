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
        return runtime(bridge, payload).getAsJsonObject("config");
    }
    static JsonObject runtime(CoreBridgeClient bridge, JsonObject payload) throws Exception {
        return bridge.request("runtime", payload, event -> kotlin.Unit.INSTANCE, progress -> kotlin.Unit.INSTANCE)
            .getResult().get(10, TimeUnit.SECONDS);
    }
    private static void verifySharedContract(Path file) throws Exception {
        var fixture = com.google.gson.JsonParser.parseString(Files.readString(file)).getAsJsonObject();
        for (var element : fixture.getAsJsonArray("cases")) {
            var entry = element.getAsJsonObject();
            var frame = fixture.getAsJsonObject("base").deepCopy();
            if (entry.has("identity") && entry.get("identity").getAsBoolean()) frame.add("identity", fixture.get("identity"));
            for (var field : entry.getAsJsonObject("frame").entrySet()) frame.add(field.getKey(), field.getValue());
            boolean accepted;
            try { accepted = Protocol.INSTANCE.parse(frame.toString()).equals(frame); }
            catch (RuntimeException rejected) { accepted = false; }
            check(accepted == entry.get("accept").getAsBoolean(), "Bridge 2.1 共享样例失败：" + entry.get("name").getAsString());
        }
        System.out.printf("Bridge 2.1 TS/Kotlin shared cases: %d passed%n", fixture.getAsJsonArray("cases").size());
    }
    private static void verifyFramedPipe(Path root) throws Exception {
        var fixture = root.resolve("pipe-fixture.mjs");
        Files.writeString(fixture, """
            import { createInterface } from 'node:readline';
            const schemaVersion = '2.1';
            const frame = (request, messageType, body) => ({ schemaVersion, requestId: request.requestId,
                identity: request.identity, messageType, ...body });
            const write = value => process.stdout.write(JSON.stringify(value) + '\\n');
            write({ schemaVersion, requestId: 'bridge', messageType: 'hello', payload: { coreVersion: '0.7.1' } });
            const event = (r, sequence, status, payload = {}) => frame(r, 'event', { sequence, status, phase: 'tool', payload });
            const result = (r, payload) => frame(r, 'result', { taskType: 'runtime', payload });
            let blocked, sawCancel = false;
            for await (const line of createInterface({ input: process.stdin })) {
                const r = JSON.parse(line);
                if (r.messageType === 'cancel') {
                    sawCancel = r.requestId === blocked.requestId;
                    write(frame(blocked, 'cancelled', {}));
                    write(event(blocked, 2, 'completed', { agentEvent: { phase: 'late' } }));
                    write(result(blocked, { text: 'late' }));
                } else if (r.payload.mode === 'hold') {
                    blocked = r;
                    sawCancel = false;
                    write(event(r, 1, 'running', { agentEvent: { phase: 'hold' } }));
                } else if (r.payload.mode === 'status') {
                    write(event(r, 1, 'running')); write(event(r, 2, 'completed'));
                    write(result(r, { sawCancel }));
                } else if (r.payload.mode === 'large') {
                    const body = Buffer.from(JSON.stringify(result(r, { text: '界'.repeat(1747626) + '🚀', sawCancel })) + '\\n');
                    const at = body.indexOf(Buffer.from('界')) + 1;
                    process.stdout.write('\\n' + JSON.stringify(event(r, 1, 'running')) + '\\n' +
                        JSON.stringify(event(r, 2, 'completed')) + '\\n');
                    process.stdout.write(body.subarray(0, at));
                    await new Promise(resolve => setTimeout(resolve, 10));
                    process.stdout.write(body.subarray(at));
                } else {
                    process.stdout.write('X'.repeat(8 * 1024 * 1024 + 1)); // 超限且无换行，不能等待完整帧才拒绝。
                }
            }
            """);
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var callbacks = new AtomicInteger();
        ProcessHandle process = null;
        try (var bridge = new CoreBridgeClient(root.toString(), () -> System.getenv("QUALLENS_VALIDATION_NODE"), () -> fixture)) {
            bridge.connect().get(10, TimeUnit.SECONDS);
            process = ProcessHandle.of(bridge.getPid()).orElseThrow();
            var args = new JsonObject(); args.addProperty("mode", "hold");
            var held = bridge.request("runtime", args, event -> {
                callbacks.incrementAndGet(); entered.countDown();
                try { release.await(5, TimeUnit.SECONDS); }
                catch (InterruptedException failure) { Thread.currentThread().interrupt(); }
                return kotlin.Unit.INSTANCE;
            }, ignored -> kotlin.Unit.INSTANCE);
            check(entered.await(5, TimeUnit.SECONDS), "event callback entered");
            var cancelledAt = new java.util.concurrent.CompletableFuture<Long>();
            java.awt.EventQueue.invokeAndWait(() -> {}); // 预热事件线程，单独计取消。
            long start = System.nanoTime();
            java.awt.EventQueue.invokeLater(() -> { bridge.cancel(held.getId()); cancelledAt.complete(System.nanoTime()); });
            long cancelNs;
            try { cancelNs = cancelledAt.get(300, TimeUnit.MILLISECONDS) - start; }
            catch (java.util.concurrent.TimeoutException failure) { throw new AssertionError("EDT cancel waited for busy Bridge callback (>300 ms)", failure); }
            finally { release.countDown(); }
            check(held.getResult().isCancelled(), "cancel commits before late result");

            var large = new JsonObject(); large.addProperty("mode", "large");
            var output = bridge.request("runtime", large, ignored -> kotlin.Unit.INSTANCE, ignored -> kotlin.Unit.INSTANCE)
                .getResult().get(10, TimeUnit.SECONDS);
            check(output.get("text").getAsString().equals("界".repeat(1747626) + "🚀"), "5 MiB split UTF-8 and consecutive frames are lossless");
            check(output.get("sawCancel").getAsBoolean() && callbacks.get() == 1 && held.getResult().isCancelled(),
                "the cancel reached Node and late events/results were ignored without harming the next request");
            var ready = new CountDownLatch(1);
            var notifying = new CountDownLatch(1);
            var finishNotice = new CountDownLatch(1);
            var slow = bridge.request("runtime", args, ignored -> { ready.countDown(); return kotlin.Unit.INSTANCE; },
                ignored -> kotlin.Unit.INSTANCE);
            check(ready.await(5, TimeUnit.SECONDS), "第二个请求已开始");
            var notice = slow.getResult().whenComplete((value, error) -> {
                notifying.countDown();
                try { finishNotice.await(10, TimeUnit.SECONDS); }
                catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); }
            });
            java.awt.EventQueue.invokeLater(() -> bridge.cancel(slow.getId()));
            try {
                check(notifying.await(5, TimeUnit.SECONDS) && slow.getResult().isCancelled(), "本地取消已生效");
                var independent = java.util.concurrent.CompletableFuture.supplyAsync(() -> {
                    var query = new JsonObject(); query.addProperty("mode", "status");
                    return bridge.request("runtime", query, ignored -> kotlin.Unit.INSTANCE, ignored -> kotlin.Unit.INSTANCE)
                        .getResult().join();
                });
                check(independent.get(3, TimeUnit.SECONDS).get("sawCancel").getAsBoolean(),
                    "完成监听器阻塞时子进程也应先收到取消，其他请求可以完成");
            } finally { finishNotice.countDown(); }
            check(notice.handle((value, error) -> error != null).get(3, TimeUnit.SECONDS), "监听器保留取消终态");
            var overflow = new JsonObject(); overflow.addProperty("mode", "overflow");
            try {
                bridge.request("runtime", overflow, ignored -> kotlin.Unit.INSTANCE, ignored -> kotlin.Unit.INSTANCE)
                    .getResult().get(10, TimeUnit.SECONDS);
                throw new AssertionError("oversized input frame accepted");
            } catch (java.util.concurrent.ExecutionException expected) {
                check(expected.getCause().getMessage().contains("消息超限"), "oversize is rejected before newline: " + expected.getCause());
            }
            System.out.printf("Native pipe: EDT cancel %.2f ms, 5 MiB split UTF-8, late terminal and oversize passed%n", cancelNs / 1_000_000.0);
        } finally {
            release.countDown();
            if (process != null && process.isAlive()) process.onExit().get(10, TimeUnit.SECONDS);
        }
    }
    public static void main(String[] args) throws Exception {
        verifySharedContract(Path.of(args[0]));
        var root = Files.createTempDirectory("quallens-native-config-");
        ProcessHandle ownedProcess = null;
        try {
            verifyFramedPipe(root);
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
                var result = runtime(bridge, read);
                var options = AgentConfigCodec.INSTANCE.decodeSettings(result);
                check(options.getRevision() == 1 && options.getMemory().equals(old.getMemory()), "real XmlSerializer migration");
                check(options.getActiveModelId().isEmpty() && options.getModels().isEmpty(), "legacy models do not enter the global catalogue");
                var modelPreview = new JsonObject(); modelPreview.addProperty("operation", "model.settings.importPreview");
                check(runtime(bridge, modelPreview).getAsJsonArray("available").size() == 1, "explicit preview retains the old non-TRAE model");
                for (String protocol : java.util.List.of("openai", "anthropic")) {
                    var remote = new QualLensPreferences.ModelOptions(protocol, protocol,
                        "https://models.example.org/v1", "fixture");
                    remote.setType(protocol); remote.setMaxOutputTokens(8192);
                    options.getModels().add(remote);
                }
                var modelSave = AgentConfigCodec.INSTANCE.modelSettingsSave(options);
                var modelSettings = runtime(bridge, modelSave).getAsJsonObject("modelSettings");
                var roundTrip = AgentConfigCodec.INSTANCE.withModelSettings(options, modelSettings);
                check(roundTrip.getModels().size() == 2 && roundTrip.getModels().stream()
                    .allMatch(model -> model.getMaxOutputTokens() == 8192 && model.getCredentialSource().isEmpty() &&
                        !model.getHasKey()), "native protocol and output fields round trip with credential status only");
                options.setMemory("new");
                var update = new JsonObject(); update.addProperty("operation", "config.update");
                update.addProperty("expectedRevision", options.getRevision()); update.add("config", AgentConfigCodec.INSTANCE.encode(options));
                var saved = request(bridge, update);
                check(saved.get("revision").getAsInt() == 2, "save acknowledged");
                check(saved.getAsJsonArray("models").isEmpty(), "project save omits model metadata");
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
                    var local = new QualLensPreferences.ModelOptions("loopback", "Loopback", provider.get("endpoint").getAsString(), "fixture");
                    local.setType("local");
                    roundTrip.getModels().add(local);
                    roundTrip.setActiveModelId(local.getId());
                    var localSettings = runtime(bridge, AgentConfigCodec.INSTANCE.modelSettingsSave(roundTrip)).getAsJsonObject("modelSettings");
                    input.addProperty("activeModelId", local.getId());
                    input.addProperty("configRevision", localSettings.get("revision").getAsLong());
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
