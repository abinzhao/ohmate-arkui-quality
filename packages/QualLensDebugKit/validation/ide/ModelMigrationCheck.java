import com.intellij.util.xmlb.XmlSerializer;
import io.quallens.service.QualLensPreferences;
import org.jdom.Element;

/** 真实宿主序列化器的开发回归，不修改用户 .idea 配置。 */
public class ModelMigrationCheck {
    static void check(boolean value, String message) {
        if (!value) throw new AssertionError(message);
    }
    public static void main(String[] args) {
        check(!com.intellij.openapi.components.PersistentStateComponent.class.isAssignableFrom(QualLensPreferences.class),
            "legacy XML must no longer be rewritten by IDE persistence");
        var legacy = new QualLensPreferences.Options();
        legacy.getModels().add(new QualLensPreferences.ModelOptions("local", "本地", "http://127.0.0.1:11434/v1", "local"));
        legacy.setActiveModelId("trae-cli");
        legacy.setMemory("工程记忆\n原样保留");
        legacy.getRules().add(new QualLensPreferences.RuleOptions("project-rules", "工程规则", "规则", true, false));
        legacy.setMemoryEnabled(true);
        var xml = XmlSerializer.serialize(legacy);
        xml.addContent(new Element("option").setAttribute("name", "traeEnabled").setAttribute("value", "true"));
        xml.addContent(new Element("option").setAttribute("name", "futureField").setAttribute("value", "retain"));
        var preferences = new QualLensPreferences();
        preferences.loadState(XmlSerializer.deserialize(xml, QualLensPreferences.Options.class));
        check(preferences.getState().getActiveModelId().isEmpty(), "removed provider must become no model");
        check(preferences.getState().getModels().size() == 1, "other models must survive");
        check(preferences.getState().getMemory().equals(legacy.getMemory()), "memory text must survive");
        check(preferences.getState().getMemoryEnabled(), "memory enabled state must survive");
        check(xml.getChildren("option").stream().anyMatch(e -> "futureField".equals(e.getAttributeValue("name"))),
            "source XML must not be changed");
        var missing = preferences.getState().detached();
        missing.setActiveModelId("gone");
        preferences.loadState(missing);
        check(preferences.getState().getActiveModelId().isEmpty(), "missing active model must clear without selecting another");
        var invalid = preferences.getState().detached();
        invalid.getModels().get(0).setEndpoint("https://example.org");
        try { preferences.loadState(invalid); throw new AssertionError("invalid model was saved"); }
        catch (IllegalArgumentException expected) { /* 原配置保持 */ }
        check(preferences.getState().getModels().get(0).getEndpoint().startsWith("http://127.0.0.1"), "failed save must preserve state");
        preferences.loadState(new QualLensPreferences.Options());
        check(preferences.getState().getActiveModelId().isEmpty(), "empty model selection");
        var shared = com.google.gson.JsonParser.parseString("""
            {"schemaVersion":2,"revision":0,"models":[],"activeModelId":"","tools":{"nodePath":"","cliPath":""},
             "rulesLength":"full","selection":{"automatic":true,"product":"","buildMode":"debug","debugKitRequest":"auto"},
             "memory":{"text":"","enabled":false},"globalRules":{"entries":[]},"rules":{"entries":[]}}
            """).getAsJsonObject();
        var configured = new QualLensPreferences.Options();
        configured.setShared(shared); configured.setRevision(0);
        configured.getModels().add(new QualLensPreferences.ModelOptions("m", "本地能力", "http://127.0.0.1:11434/v1", "local",
            "local", "low", true, true, 32000));
        var project = io.quallens.service.AgentConfigCodec.INSTANCE.encode(configured);
        check(project.getAsJsonArray("models").isEmpty(), "project settings do not persist user models");
        var encoded = io.quallens.service.AgentConfigCodec.INSTANCE.modelSettingsSave(configured);
        var provider = encoded.getAsJsonArray("models").get(0).getAsJsonObject().getAsJsonObject("provider");
        check("local".equals(provider.get("type").getAsString()) && "low".equals(provider.get("reasoning").getAsString())
            && provider.getAsJsonObject("capabilities").get("tools").getAsBoolean()
            && provider.getAsJsonObject("capabilities").get("contextTokens").getAsInt() == 32000,
            "capability overrides and reasoning must be written to user model settings");
        var decoded = io.quallens.service.AgentConfigCodec.INSTANCE.decodeModel(encoded.getAsJsonArray("models").get(0).getAsJsonObject());
        check(Boolean.TRUE.equals(decoded.getTools()) && "low".equals(decoded.getReasoning())
            && Integer.valueOf(32000).equals(decoded.getContextTokens()), "IDE save and reload must preserve capabilities");
        System.out.println("Native model migration: XML, removed/missing provider, context and failed-save checks passed");
    }
}
