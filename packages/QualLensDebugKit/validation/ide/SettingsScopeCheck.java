import com.google.gson.JsonParser;
import io.quallens.bridge.Protocol;
import io.quallens.service.AgentConfigCodec;
import io.quallens.service.SettingsSaveFailure;
import io.quallens.ui.SettingsDraft;
import java.util.Set;

/** Uses the native form projection and its retry logic, without launching a host or writing project settings. */
public class SettingsScopeCheck {
    static void check(boolean ok, String why) { if (!ok) throw new AssertionError(why); }

    public static void main(String[] args) {
        var codec = AgentConfigCodec.INSTANCE;
        var response = JsonParser.parseString("""
            {"config":{"schemaVersion":2,"revision":0,"models":[],"activeModelId":"","tools":{"nodePath":"","cliPath":""},
             "rulesLength":"full","selection":{"automatic":true,"product":"","buildMode":"debug","debugKitRequest":"auto"},
             "memory":{"text":"legacy text","enabled":true},"globalRules":{"entries":[]},"rules":{"entries":[]}},
             "projectMemory":{"text":"visible extracted text"},"globalMemory":{"text":"first style"}}
            """).getAsJsonObject();
        var global = response.getAsJsonObject("globalMemory");
        var originalHash = Protocol.INSTANCE.hash("first style");
        global.addProperty("hash", originalHash);
        var draft = new SettingsDraft();
        draft.load(codec.decodeSettings(response));
        check(codec.settingsSave(draft.snapshot()).keySet().equals(Set.of("operation")), "unchanged projected memory");
        var candidate = draft.snapshot();
        candidate.setAutomatic(false);
        var project = codec.settingsSave(candidate);
        check(!project.has("global"), "project-only save must not write global text");
        check(project.getAsJsonObject("project").getAsJsonObject("changes").keySet().equals(Set.of("selection.automatic")),
            "unchanged project memory must not replace extracted entries");
        candidate.setGlobalMemory("losing draft");
        draft.commit(candidate);
        response.getAsJsonObject("config").addProperty("revision", 1);
        response.getAsJsonObject("config").getAsJsonObject("selection").addProperty("automatic", false);
        global.addProperty("text", "winning style"); global.addProperty("hash", Protocol.INSTANCE.hash("winning style"));
        var receipt = JsonParser.parseString("{\"project\":\"saved\",\"global\":\"conflict\"}").getAsJsonObject();
        var failure = new SettingsSaveFailure(receipt, codec.decodeSettings(response), "MEMORY_STALE");
        check(failure.getMessage().contains("MEMORY_STALE"), "conflict must remain visible");
        check(failure.getMessage().contains("Project: saved; global: conflict, not saved") ||
            failure.getMessage().contains("工程：已保存；全局：冲突，未保存"), "show both scopes to the user");
        draft.saveFailed(failure, null);
        var retry = codec.settingsSave(draft.snapshot());
        check(draft.dirty() && draft.snapshot().getRevision() == 1 && !draft.snapshot().getAutomatic(), "adopt committed scope");
        check(retry.keySet().equals(Set.of("operation", "global")), "never replay project commit");
        check(retry.getAsJsonObject("global").get("expectedHash").getAsString().equals(originalHash),
            "never silently rebase a losing global edit onto the winning hash");
        check(retry.getAsJsonObject("global").get("text").getAsString().equals("losing draft"), "retain user's draft");
        draft.load(codec.decodeSettings(response));
        check(!draft.dirty() && draft.snapshot().getGlobalMemory().equals("winning style"), "explicit reload shows winning bytes");
        System.out.println("Settings scope diff, receipt, retry and reload passed");
    }
}
