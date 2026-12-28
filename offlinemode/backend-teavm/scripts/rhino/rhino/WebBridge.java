package rhino;

import arc.backend.teavm.js.*;

import java.lang.reflect.*;
import java.util.*;

/**
 * What Rhino does with runtime class loading on the desktop, done with classes
 * generated at build time. scripts.gradle redirects Rhino's own calls here.
 */
public class WebBridge{
    // Classes stay in arrays: the compiler keeps what reflection needs for every
    // class that might come out of a lookup, and a Map could hold any class.
    private static final Class<?>[] classes = ScriptTable.classes(), adapterBases = ScriptTable.adapterBases(), adapters = ScriptTable.adapters();
    private static Map<String, Integer> classIndex;
    private static ResourceBundle messages;
    private static final Map<Thread, Object[]> contexts = new HashMap<>();

    /** Implemented by the generated classes behind extend() and JavaAdapter. */
    public interface Adapter{
        Scriptable scriptDelegee();
    }

    /** Class.forName and ClassLoader.loadClass: only classes that the scripts name exist here. */
    public static Class<?> forName(String name) throws ClassNotFoundException{
        Integer index = indexOf(name);
        if(index == null) throw new ClassNotFoundException(name);
        return classes[index];
    }

    private static Integer indexOf(String name){
        if(classIndex == null){
            classIndex = new HashMap<>();
            String[] names = ScriptTable.names();
            for(int i = 0; i < names.length; i++) classIndex.put(names[i], i);
        }
        return classIndex.get(name);
    }

    /** Scripts can only construct what they can name; asking for every class would keep all constructors in the game. */
    public static Constructor<?>[] getConstructors(Class<?> type){
        for(Class<?> adapter : adapters){
            if(adapter == type) return adapter.getDeclaredConstructors();
        }
        Integer index = indexOf(type.getName());
        return index == null ? new Constructor<?>[0] : classes[index].getConstructors();
    }

    public static Constructor<?>[] getDeclaredConstructors(Class<?> type){
        return getConstructors(type);
    }

    public static Class<?> loadClass(ClassLoader loader, String name) throws ClassNotFoundException{
        return forName(name);
    }

    /** Every call from a script to a Java method. */
    public static Object invoke(Method method, Object target, Object[] args) throws IllegalAccessException, InvocationTargetException{
        if(method.getDeclaringClass() == Class.class && method.getName().equals("forName")){
            try{
                return forName((String)args[0]);
            }catch(ClassNotFoundException e){
                throw new InvocationTargetException(e);
            }
        }
        if(target instanceof Method inner && method.getName().equals("invoke")){
            return invoke(inner, args[0], (Object[])args[1]);
        }
        Object result = method.invoke(target, args);
        // TeaVM returns JavaScript's undefined here, which is not a Java value
        return method.getReturnType() == void.class ? null : result;
    }

    public static ResourceBundle getBundle(String name, Locale locale){
        if(messages == null){
            Map<String, Object> values = new HashMap<>();
            String[] text = ScriptTable.messages();
            for(int i = 0; i < text.length; i += 2) values.put(text[i], text[i + 1]);
            messages = new ResourceBundle(){
                @Override
                protected Object handleGetObject(String key){
                    return values.get(key);
                }

                @Override
                public Enumeration<String> getKeys(){
                    return Collections.enumeration(values.keySet());
                }
            };
        }
        return messages;
    }

    /** Per thread, because a script waiting on the network must not share its call stack with the game's. */
    public static Object getThreadContextHelper(){
        Thread thread = Thread.currentThread();
        Object[] result = contexts.get(thread);
        if(result == null){
            contexts.keySet().removeIf(t -> !t.isAlive() && contexts.get(t)[0] == null);
            contexts.put(thread, result = new Object[1]);
        }
        return result;
    }

    // ---- interfaces: java.lang.reflect.Proxy ----

    public static Object getInterfaceProxyHelper(ContextFactory factory, Class<?>[] interfaces){
        return interfaces;
    }

    public static Object newInterfaceProxy(Object helper, ContextFactory factory, InterfaceAdapter adapter, Object target, Scriptable scope){
        Class<?>[] interfaces = (Class<?>[])helper;
        return Proxy.newProxyInstance(WebBridge.class.getClassLoader(), interfaces, (proxy, method, args) -> {
            if(method.getDeclaringClass() == Object.class){
                switch(method.getName()){
                    case "equals": return proxy == args[0];
                    case "hashCode": return target.hashCode();
                    case "toString": return "Proxy[" + target + "]";
                }
            }
            return adapter.invoke(factory, target, scope, proxy, method, args);
        });
    }

    // ---- classes: one generated subclass per class the scripts extend ----

    public static Object createAdapter(Context cx, Scriptable scope, Object[] args){
        if(args.length == 2 && args[0] instanceof NativeJavaClass type && type.getClassObject().isInterface()){
            Object made = InterfaceAdapter.create(cx, type.getClassObject(), ScriptableObject.ensureScriptableObject(args[1]));
            return cx.getWrapFactory().wrapAsJavaObject(cx, scope, made, null);
        }
        return JavaAdapter.js_createAdapter(cx, scope, args);
    }

    public static Class<?> getAdapterClass(Scriptable scope, Class<?> superClass, Class<?>[] interfaces, Scriptable object){
        Class<?> type = null;
        for(int i = 0; i < adapterBases.length && interfaces.length == 0; i++){
            if(adapterBases[i] == superClass) type = adapters[i];
        }
        if(type == null){
            throw Context.reportRuntimeError("The mod build has no script subclass of " + superClass.getName()
                + (interfaces.length == 0 ? "" : " with interfaces") + ". Write the class name directly in extend(...).");
        }
        return type;
    }

    /** Called at the start of each generated override: false leaves the call to the superclass. */
    public static boolean overrides(Scriptable delegee, String method){
        return delegee != null && ScriptableObject.getProperty(delegee, method) instanceof Function;
    }

    /** Lets scripts reach functions they added in extend() after the object has been through Java code. */
    public static class AdapterWrapFactory extends WrapFactory{
        @Override
        public Scriptable wrapAsJavaObject(Context cx, Scriptable scope, Object object, Class<?> staticType){
            Scriptable result = super.wrapAsJavaObject(cx, scope, object, staticType);
            if(object instanceof Adapter adapter && result.getPrototype() == null) result.setPrototype(adapter.scriptDelegee());
            return result;
        }
    }
}
