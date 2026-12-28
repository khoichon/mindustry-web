package arc.backend.teavm;

/**
 * Stand-ins for java.lang.Class methods that TeaVM lacks or gets wrong.
 * mods.gradle redirects calls in compiled mods here (its compatMethods list);
 * for game sources, rewriteTeavmIncompatible in build.gradle does it.
 */
public class ClassCompat{

    /** Missing from TeaVM. Anonymous classes are named Outer$1; other nested classes can't start with a digit. */
    public static boolean isAnonymousClass(Class<?> type){
        return type.getName().matches(".+\\$\\d+");
    }

    /**
     * TeaVM 0.15.0 fails with a JavaScript TypeError, instead of returning an
     * empty array, for a class that has reflection data but no nested classes.
     */
    public static Class<?>[] getDeclaredClasses(Class<?> type){
        try{
            return type.getDeclaredClasses();
        }catch(Throwable t){
            return new Class<?>[0];
        }
    }

    /** Class.newInstance: TeaVM needs every candidate class to be constructible, this only the ones used. */
    public static Object newInstance(Class<?> type) throws InstantiationException, IllegalAccessException{
        try{
            var constructor = type.getDeclaredConstructor();
            constructor.setAccessible(true);
            return constructor.newInstance();
        }catch(java.lang.reflect.InvocationTargetException e){
            if(e.getCause() instanceof RuntimeException r) throw r;
            throw new RuntimeException(e.getCause());
        }catch(NoSuchMethodException e){
            throw new InstantiationException(type.getName());
        }
    }
}
