import com.google.gson.JsonParser;
import io.quallens.service.QualityTask;
import io.quallens.ui.TaskResultPanel;
import io.quallens.ui.WorkbenchText;
import io.quallens.ui.WorkbenchUiState;
import javax.swing.SwingUtilities;
import kotlin.Unit;
import kotlin.jvm.functions.Function0;

/** Detached Swing reader: no IDE project, device or Build directory is needed. */
public class ScanActionCountsCheck {
    private static void expect(TaskResultPanel panel, String summary, String findings, String actions, String raw) {
        var run = JsonParser.parseString("""
            {"taskType":"scan","status":"completed","inputHash":"fixture","scope":[],"evidence":[],"errors":[],"missing":[],
             "findings":%s,"data":%s}
            """.formatted(findings, summary == null ? "{}" : "{\"actionSummary\":" + summary + "}")).getAsJsonObject();
        var task = new QualityTask("scan", false, "scan", true);
        task.setStatus("completed");
        task.setResult(run);
        var state = new WorkbenchUiState();
        state.select(task);
        panel.update(state, false, null);
        var text = panel.getSummary().getText();
        var zh = WorkbenchText.INSTANCE.isChinese();
        var unknown = zh ? "未知" : "Unknown";
        if (!text.contains((zh ? "剩余行动：" : "Remaining actions: ") + (actions == null ? unknown : actions)) ||
            !text.contains((zh ? "原始发现：" : "Raw findings: ") + (raw == null ? unknown : raw)))
            throw new AssertionError("Unexpected task summary: " + text);
    }

    public static void main(String[] args) throws Exception {
        SwingUtilities.invokeAndWait(() -> {
            Function0<Unit> noop = () -> Unit.INSTANCE;
            var panel = new TaskResultPanel(row -> Unit.INSTANCE, noop, noop, noop, noop, (task, id, allow) -> Unit.INSTANCE,
                id -> Unit.INSTANCE, noop, run -> false, noop, run -> Unit.INSTANCE, (id, page, title) -> Unit.INSTANCE,
                run -> Unit.INSTANCE, (run, page, ids) -> Unit.INSTANCE, run -> Unit.INSTANCE, (row, kind) -> Unit.INSTANCE);
            expect(panel, "{\"actionCount\":1,\"rawFindingCount\":2}", "[{},{}]", "1", "2");
            expect(panel, null, "[{},{}]", null, null);
            expect(panel, null, "[]", null, null);
            expect(panel, "{\"actionCount\":0,\"rawFindingCount\":0}", "[]", "0", "0");
            expect(panel, "{\"actionCount\":1.5,\"rawFindingCount\":9}", "[{}]", null, "9");
        });
        System.out.println("QL-44 Swing scan count cases: 5 passed (" + WorkbenchText.INSTANCE.getContentLocale() + ")");
    }
}
