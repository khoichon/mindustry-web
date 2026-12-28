package arc.backend.teavm.js;

import org.teavm.jso.*;

/** java.text.Normalizer, by the browser. */
public class Normalizer{
    public enum Form{ NFD, NFC, NFKD, NFKC }

    public static String normalize(CharSequence text, Form form){
        return normalize(text.toString(), form.name());
    }

    @JSBody(params = {"text", "form"}, script = "return text.normalize(form);")
    private static native String normalize(String text, String form);
}
