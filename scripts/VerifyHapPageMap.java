import com.ohos.hapsigntool.codesigning.sign.PageInfoGenerator;
import com.ohos.hapsigntool.zip.Zip;
import java.io.File;
import java.util.HexFormat;

/** Read-only verification using the SDK signer's own executable-page map implementation. */
class VerifyHapPageMap {
    public static void main(String[] args) throws Exception {
        if (args.length != 1) throw new IllegalArgumentException("Expected one signed HAP");
        Zip zip = new Zip(new File(args[0]));
        System.out.println(HexFormat.of().formatHex(new PageInfoGenerator(zip).generateBitMap()));
    }
}
