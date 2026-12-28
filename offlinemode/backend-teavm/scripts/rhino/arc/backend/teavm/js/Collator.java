package arc.backend.teavm.js;

import org.teavm.jso.*;

import java.util.*;

/** The part of java.text.Collator that String.localeCompare needs, by the browser. */
public class Collator{
    public static Collator getInstance(Locale locale){
        return new Collator();
    }

    public void setStrength(int strength){}

    public void setDecomposition(int mode){}

    public int compare(String a, String b){
        return localeCompare(a, b);
    }

    @JSBody(params = {"a", "b"}, script = "return a.localeCompare(b);")
    private static native int localeCompare(String a, String b);
}
