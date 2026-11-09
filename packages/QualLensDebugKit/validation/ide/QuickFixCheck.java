import io.quallens.quickfix.QuickFixEdit;
import io.quallens.quickfix.QuickFixEdits;

import java.util.List;

/** 纯文本修复边界；真实 Intention/Undo 由宿主走查和 Node 闭环回归覆盖。 */
public class QuickFixCheck {
    static void check(boolean value, String message) { if (!value) throw new AssertionError(message); }

    public static void main(String[] args) {
        var text = "@ComponentV2\nstruct Demo {\n  @Local count: number = 0;\n  build() { Button('x').onClick(() => { this.count = this.count; }) }\n}\n";
        var target = "this.count = this.count;";
        var start = text.indexOf(target);
        var edit = new QuickFixEdit(start, start + target.length(), target, "");
        var applied = QuickFixEdits.INSTANCE.apply(text, List.of(edit));
        check(!applied.contains(target), "self assignment removed");
        check(applied.equals(text.substring(0, start) + text.substring(start + target.length())), "only target range changed");

        var image = "Image($rawfile('a.png'))";
        var inserted = QuickFixEdits.INSTANCE.apply(image,
            List.of(new QuickFixEdit(image.length(), image.length(), "", ".autoResize(true)")));
        check(inserted.equals(image + ".autoResize(true)"), "append property");

        var changed = text.substring(0, start) + "x".repeat(target.length()) + text.substring(start + target.length());
        try {
            QuickFixEdits.INSTANCE.apply(changed, List.of(edit));
            throw new AssertionError("stale edit accepted");
        } catch (IllegalArgumentException expected) {
            check(expected.getMessage().contains("源码已变化"), "stale message");
        }
        try {
            QuickFixEdits.INSTANCE.apply(text, List.of(
                new QuickFixEdit(0, 5, text.substring(0, 5), ""),
                new QuickFixEdit(3, 8, text.substring(3, 8), "")));
            throw new AssertionError("overlap accepted");
        } catch (IllegalArgumentException expected) {
            check(expected.getMessage().contains("重叠"), "overlap message");
        }
        System.out.println("QuickFixCheck PASS");
    }
}
