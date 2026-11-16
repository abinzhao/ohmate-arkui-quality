import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import io.quallens.service.RuntimeReport;

/** 测试报告指引必须在宿主报告里按界面语言渲染，且不改变发现与待核验结构。 */
public class RuntimeReportCheck {
    static void check(boolean value, String message) { if (!value) throw new AssertionError(message); }

    private static JsonObject response(boolean withGuidance) {
        var guidance = new JsonArray();
        if (withGuidance) {
            var item = new JsonObject();
            item.addProperty("id", "TEST-GUIDE-NO-CASES");
            item.addProperty("priority", "action");
            item.addProperty("title", "未从结果中识别到测试用例");
            item.addProperty("titleEn", "No test cases were parsed from the result");
            item.addProperty("detail", "先确认模块名与 scope 是否覆盖测试目录。");
            item.addProperty("detailEn", "Confirm the module and scope cover the test directory.");
            item.addProperty("skill", "hmos-local-test");
            guidance.add(item);
        }
        var details = new JsonObject();
        details.add("guidance", guidance);
        var data = new JsonObject();
        data.addProperty("summary", "测试质量：0 项发现");
        data.add("details", details);
        var toolResult = new JsonObject();
        toolResult.add("data", data);
        var response = new JsonObject();
        response.add("toolResult", toolResult);
        return response;
    }

    public static void main(String[] args) {
        var chinese = RuntimeReport.Companion.from(response(true), "测试质量", true);
        check(chinese.getMarkdown().contains("## 下一步建议"), "Chinese guidance heading");
        check(chinese.getMarkdown().contains("未从结果中识别到测试用例"), "Chinese guidance title");
        check(chinese.getMarkdown().contains("先确认模块名与 scope 是否覆盖测试目录。"), "Chinese guidance detail");
        check(!chinese.getMarkdown().contains("No test cases were parsed"), "Chinese report must not mix English guidance");

        var english = RuntimeReport.Companion.from(response(true), "Test quality", false);
        check(english.getMarkdown().contains("## Next steps"), "English guidance heading");
        check(english.getMarkdown().contains("No test cases were parsed from the result"), "English guidance title");
        check(!english.getMarkdown().contains("下一步建议"), "English report must not mix Chinese guidance");

        var plain = RuntimeReport.Companion.from(response(false), "Test quality", false);
        check(!plain.getMarkdown().contains("Next steps"), "absent guidance must not render a section");
        check(plain.getSummary().contains("测试质量"), "summary is unchanged");
        System.out.println("Runtime report guidance: passed");
    }
}
