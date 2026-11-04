import com.intellij.util.xmlb.XmlSerializer;
import io.ohmate.service.OhmatePreferences;
import org.jdom.Element;

/** 真实宿主序列化器的开发回归，不修改用户 .idea 配置。 */
public class ModelMigrationCheck {
    static void check(boolean value, String message) {
        if (!value) throw new AssertionError(message);
    }
    public static void main(String[] args) {
        check(!com.intellij.openapi.components.PersistentStateComponent.class.isAssignableFrom(OhmatePreferences.class),
            "legacy XML must no longer be rewritten by IDE persistence");
        var legacy = new OhmatePreferences.Options();
        legacy.getModels().add(new OhmatePreferences.ModelOptions("local", "本地", "http://127.0.0.1:11434/v1", "local"));
        legacy.setActiveModelId("trae-cli");
        legacy.setMemory("工程记忆\n原样保留");
        legacy.getRules().add(new OhmatePreferences.RuleOptions("project-rules", "工程规则", "规则", true, false));
        legacy.setMemoryEnabled(true);
        var xml = XmlSerializer.serialize(legacy);
        xml.addContent(new Element("option").setAttribute("name", "traeEnabled").setAttribute("value", "true"));
        xml.addContent(new Element("option").setAttribute("name", "futureField").setAttribute("value", "retain"));
        var preferences = new OhmatePreferences();
        preferences.loadState(XmlSerializer.deserialize(xml, OhmatePreferences.Options.class));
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
        preferences.loadState(new OhmatePreferences.Options());
        check(preferences.getState().getActiveModelId().isEmpty(), "empty model selection");
        System.out.println("Native model migration: XML, removed/missing provider, context and failed-save checks passed");
    }
}
