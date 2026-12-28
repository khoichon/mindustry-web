package arc.backend.teavm;

/**
 * Stand-ins for JDK methods TeaVM lacks. Nothing in the game calls these:
 * mods.gradle redirects calls in compiled mods here (its compatMethods list),
 * the bytecode counterpart of rewriteTeavmIncompatible for game sources.
 */
public class ModCompat{

    /** Anonymous classes are named Outer$1; named nested classes can't start with a digit. */
    public static boolean isAnonymousClass(Class<?> type){
        return type.getName().matches(".+\\$\\d+");
    }
}
