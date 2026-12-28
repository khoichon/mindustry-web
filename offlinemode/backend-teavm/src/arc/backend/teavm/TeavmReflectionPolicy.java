package arc.backend.teavm;

import org.teavm.extension.Autoregistered;
import org.teavm.extension.introspect.*;
import org.teavm.extension.spi.reflection.SimpleReflectionPolicy;

import java.util.*;
import java.util.function.*;

/**
 * Compile-time TeaVM extension, NOT part of the emitted game code (nothing
 * references it at runtime, so dead-code elimination drops it from the JS).
 *
 * Why this exists: TeaVM only exposes a field to java.lang.reflect when the
 * dependency analyzer saw it accessed by ordinary code somewhere in the
 * program. arc's Json -- which Mindustry uses for settings, saves,
 * schematics, rules and mod metadata -- enumerates fields purely
 * reflectively via getDeclaredFields(), so under a stock TeaVM build every
 * serialized class degenerates to
 * "SerializationException: Field not found: <name> (<Class>)" at runtime
 * (first observed: Rules.spawns while loading the Vars asset).
 *
 * The fix per TeaVM's "Compiler extensions" docs: a ReflectionPolicy,
 * discovered by the TeaVM compiler through ServiceLoader (the
 * \@Autoregistered annotation processor writes the META-INF/services
 * entry), declaring which members reflection may see. Here: every
 * non-transient instance field of every arc/mindustry class, restoring
 * JVM-like behavior for Json at the cost of keeping those fields alive.
 */
@Autoregistered
public class TeavmReflectionPolicy extends SimpleReflectionPolicy{
    @Override
    protected void setup(){
        // INSTANCE to skip statics (Json never reads them), not(TRANSIENT)
        // because arc Json skips transient fields anyway -- neither needs
        // reflection metadata paid for in output size.
        //
        // Scope deliberately narrow: every reflectable field drags its TYPE
        // into TeaVM's dependency graph, and a policy covering all of
        // arc+mindustry exhausts the Gradle daemon's 8 GiB heap during the
        // TeaVM compile (and arc.struct alone crashes the compiler outright
        // with a bare NPE in its metadata generation). What Json actually
        // walks reflectively is the Mindustry data classes (Rules,
        // Schematics, mod metadata, map objectives, content) plus the arc
        // VALUE types those reference (Color, Vec2/geometry). Collections
        // (Seq/ObjectMap/IntSeq) have their own Json read/write paths and
        // never need their internal fields reflectable. If a serialized
        // type is ever missing, arc Json names it precisely at runtime:
        // "SerializationException: Field not found: <field> (<class>)" --
        // add that class's package here.
        selectPackage("mindustry", true)
            .reflectableFields(f -> INSTANCE.test(f) && !TRANSIENT.test(f))
            // arc Json instantiates deserialized classes through their
            // no-arg constructor reflectively (Json.newDefaultInstance ->
            // getDeclaredConstructor); TeaVM models constructors as methods
            // named <init>, so they ride the same reflectable-methods path.
            .reflectableMethods(m -> m.name().equals("<init>"));
        selectPackage("arc.graphics", true)
            .reflectableFields(f -> INSTANCE.test(f) && !TRANSIENT.test(f))
            // Json also CONSTRUCTS arc value types it finds in serialized
            // data (Color, Vec2, ...) through their no-arg ctors -- without
            // this, launching a map dies at "Error constructing instance of
            // class: arc.math.geom.Vec2" inside Rules.objectives.
            .reflectableMethods(m -> m.name().equals("<init>"));
        selectPackage("arc.math", true)
            .reflectableFields(f -> INSTANCE.test(f) && !TRANSIENT.test(f))
            .reflectableMethods(m -> m.name().equals("<init>"));
        // arc.struct gets constructors only: arc Json special-cases the
        // collection VALUES but still instantiates the collection class
        // itself reflectively (e.g. an ObjectIntMap field), and reflectable
        // FIELDS on arc.struct crash the TeaVM compiler (see note above).
        selectPackage("arc.struct", true).reflectableMethods(m -> m.name().equals("<init>"));

        // ContentParser resolves names in mod JSON ("craftEffect: smeltsmoke",
        // "unitSort: strongest", "envRequired: space") with getField(name) on
        // exactly these classes. Without their statics, any mod naming a
        // built-in effect, sound or sort fails with NoSuchFieldException.
        // Every one of these fields is assigned in the class's initializer, so
        // keeping them costs metadata, not extra game code.
        for(String name : new String[]{
            "arc.graphics.Blending", "arc.math.Interp", "mindustry.content.Bullets", "mindustry.content.Fx",
            "mindustry.content.Loadouts", "mindustry.entities.UnitSorts", "mindustry.entities.part.DrawPart$PartProgress",
            "mindustry.gen.Musics", "mindustry.gen.Sounds", "mindustry.graphics.CacheLayer",
            "mindustry.world.meta.BuildVisibility", "mindustry.world.meta.Env"
        }){
            selectClass(name).reflectableFields(f -> STATIC.test(f) && PUBLIC.test(f));
        }

        // Mod builds (mods.gradle): mods get what the game's own classes get,
        // plus lookup by class name, since mod JSON may say "type: my.mod.MyWall".
        for(String name : ModReflection.packages){
            selectPackage(name)
                .foundByName()
                .reflectableFields(f -> INSTANCE.test(f) && !TRANSIENT.test(f))
                .reflectableMethods(m -> m.name().equals("<init>"));
        }

        if(ModReflection.scriptNames.length > 0) keepForScripts();
    }

    /**
     * Mods with scripts: Rhino finds everything by reflection. Keeping the whole
     * game would be far too much, so keep the members whose names the scripts
     * mention, counting "x.size" as a mention of getSize(), isSize() and setSize().
     */
    private void keepForScripts(){
        Set<String> names = Set.of(ModReflection.scriptNames);
        Predicate<IntrospectMember> mentioned = m -> {
            // arc.util.Reflect is how scripts reach private members
            if(!PUBLIC.test(m) && !PROTECTED.test(m) && !names.contains("Reflect")) return false;
            // A type TeaVM doesn't have in the signature would break the output.
            if(m instanceof IntrospectMethod method && method.parameters().stream().anyMatch(p -> !exists(p.type()))) return false;
            String name = m.name();
            if(names.contains(name)) return true;
            int prefix = name.startsWith("get") || name.startsWith("set") ? 3 : name.startsWith("is") ? 2 : 0;
            return prefix > 0 && name.length() > prefix
                && names.contains(Character.toLowerCase(name.charAt(prefix)) + name.substring(prefix + 1));
        };
        for(String name : new String[]{"arc", "mindustry", "java.lang", "java.util", "java.io", "java.net"}){
            selectPackage(name, true).reflectableMethods(mentioned::test).reflectableFields(mentioned::test);
        }
        // scripts can use the jar mods in the same build
        for(String name : ModReflection.packages){
            selectPackage(name).reflectableMethods(mentioned::test).reflectableFields(mentioned::test);
        }
        // constructors of the classes themselves
        selectClasses(c -> names.contains(c.name().substring(Math.max(c.name().lastIndexOf('.'), c.name().lastIndexOf('$')) + 1)))
            .reflectableMethods(m -> m.name().equals("<init>"));
        selectPackage("scripts.adapters").reflectableMembers(m -> true);
        // functions passed where Java expects an interface
        selectClasses(c -> c.isInterface() && (c.name().startsWith("arc.") || c.name().startsWith("mindustry.") || c.name().equals("java.lang.Runnable")
            || c.name().equals("java.util.Comparator")) && !c.name().startsWith("mindustry.gen.")).proxyable();

        // Rhino's reflection on itself
        selectClass("rhino.Scriptable").proxyable();
        selectPackage("rhino", true).reflectableMethods(m -> m.name().equals("<init>") || m.name().equals("init") || m.name().startsWith("js")
            || m.name().matches("getExternalArrayLength|[gs]etStack\\w*|[gs]etPrepareStackTrace|doubleValue"));
    }

    private boolean exists(IntrospectClass<?> type){
        while(type != null && type.isArray()) type = type.componentType();
        return type != null && (type.isPrimitive() || environment().findClass(type.name()) != null);
    }

    // TeaVM asks about classes it could not find, too, as null, and the
    // predicates of SimpleReflectionPolicy don't expect that.

    @Override
    public Collection<IntrospectMember> classAccessibleMembers(IntrospectClass<?> type){
        return type == null || type.name().endsWith("$$_nativeData") ? List.of() : super.classAccessibleMembers(type);
    }

    @Override
    public boolean isClassFoundByName(IntrospectClass<?> type){
        return type != null && super.isClassFoundByName(type);
    }
}
