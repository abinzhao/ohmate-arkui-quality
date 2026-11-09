import com.intellij.openapi.util.JDOMUtil;
import com.intellij.util.xmlb.XmlSerializer;
import io.quallens.service.QualLensPreferences;
import io.quallens.ui.SettingsDraft;
import java.nio.file.Path;

/** Runs against compiled plugin classes and the real host SDK; no second application project. */
public class ModelPreferencesCheck {
    static void check(boolean value, String message) {
        if (!value) throw new AssertionError(message);
    }
    public static void main(String[] args) throws Exception {
        var options = XmlSerializer.deserialize(JDOMUtil.load(Path.of(args[0])).getChild("component"),
            QualLensPreferences.Options.class);
        var preferences = new QualLensPreferences();
        preferences.loadState(options);
        check(preferences.getState().getActiveModelId().equals("deepseek"), "active model must survive XML load");
        check(preferences.getState().getModel().equals("deepseek-flash"), "model must survive XML load");
        check(QualLensPreferences.Companion.isDeepSeek(preferences.getState().getEndpoint()), "provider selection");
        var draft = new SettingsDraft();
        draft.load(preferences.getState());
        for (String endpoint : new String[] {"http://api.deepseek.com", "https://api.deepseek.com.evil.test",
            "https://api.deepseek.com:444", "https://api.deepseek.com/v1/../v1", "https://user@api.deepseek.com"}) {
            try {
                draft.proposeModel("deepseek", "invalid", endpoint, "deepseek-flash", true);
                throw new AssertionError("invalid endpoint accepted: " + endpoint);
            } catch (IllegalArgumentException expected) {
                check(!draft.dirty(), "invalid proposal must leave saved settings intact");
            }
        }
        var proposed = draft.proposeModel("deepseek", "DeepSeek v1", "https://api.deepseek.com/v1", "deepseek-flash", true);
        check(!draft.dirty(), "proposal must not commit before confirmation");
        draft.commit(proposed);
        check(draft.dirty(), "confirmed change becomes a draft");
        preferences.loadState(draft.snapshot());
        check(preferences.getState().getEndpoint().endsWith("/v1"), "confirmed selection persists");
        QualLensPreferences.Companion.validate("", "http://127.0.0.1:11434/v1", "local");
        check(!QualLensPreferences.Companion.isDeepSeek("http://127.0.0.1:11434/v1"), "local stays local");
        System.out.println("IDE model XML, provider validation and draft transaction checks passed");
    }
}
