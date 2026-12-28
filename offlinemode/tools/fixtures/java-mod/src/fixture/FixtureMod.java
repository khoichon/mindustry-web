package fixture;

import arc.*;
import arc.util.*;
import mindustry.*;
import mindustry.content.*;
import mindustry.game.EventType.*;
import mindustry.mod.*;
import mindustry.type.*;

import java.util.concurrent.*;

public class FixtureMod extends Mod{
    /** Written by Json through reflection. */
    public static class Config{
        public int number = 3;
        public String text = "saved";
    }

    public FixtureMod(){
        Events.on(ClientLoadEvent.class, e -> check());
        Events.on(ServerLoadEvent.class, e -> check()); //lets the same jar be checked on the desktop server
    }

    @Override
    public void loadContent(){
        new CounterBlock("counter"){{
            requirements(Category.effect, ItemStack.with(Items.copper, 1));
        }};
        new InheritedCounter("inherited"){{
            requirements(Category.effect, ItemStack.with(Items.copper, 1));
        }};
    }

    /** Logs one line that tools/mod-test.mjs waits for, or an error it fails on. */
    void check(){
        try{
            // Mindustry's ExecutorService is a different type in the web build.
            ExecutorService executor = Vars.mainExecutor;
            Future<Integer> future = executor.submit(() -> 21);
            require(future.get() * 2 == 42, "executor");

            require(Vars.content.block("fixture-java-inherited").newBuilding() instanceof CounterBlock.CounterBuild, "inherited building");
            require(((CounterBlock)Vars.content.block("fixture-java-json-counter")).step == 5, "JSON block of a mod class");
            require(new Object(){}.getClass().isAnonymousClass(), "isAnonymousClass");
            require(!getClass().isAnonymousClass(), "isAnonymousClass on a named class");
            require(InheritedCounter.class.getDeclaredClasses().length == 0, "getDeclaredClasses");

            Core.settings.putJson("fixture-java-config", new Config(){{ number = 7; }});
            require(Core.settings.getJson("fixture-java-config", Config.class, Config::new).number == 7, "settings");
            require(Core.bundle.get("block.fixture-java-counter.name").equals("Counter"), "bundle");
            Log.info("[fixture-java] all checks passed");
        }catch(Throwable t){
            Log.err("[fixture-java] check failed", t);
        }
    }

    static void require(boolean value, String name){
        if(!value) throw new IllegalStateException(name);
    }
}
