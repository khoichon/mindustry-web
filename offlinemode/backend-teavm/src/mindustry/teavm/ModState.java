package mindustry.teavm;

import arc.Events;
import arc.struct.*;
import arc.util.serialization.Jval;
import mindustry.Vars;
import mindustry.ctype.*;
import mindustry.game.EventType.SaveLoadEvent;
import mindustry.gen.Groups;
import mindustry.mod.Mods.LoadedMod;
import mindustry.world.*;
import org.teavm.jso.JSBody;

/**
 * Publishes what the mod loader ended up with as window.__msModState, a JSON
 * string, so tools/mod-test.mjs can check it without reading pixels. Set once,
 * when loading has finished. If there are mods, window.__msModWorld then holds
 * how many modded blocks and units each opened save contains.
 */
public class ModState{

    public static void publish(){
        Jval mods = Jval.newArray();
        for(LoadedMod mod : Vars.mods.list()){
            Jval buildings = Jval.newObject(), errors = Jval.newArray();
            for(Block block : Vars.content.blocks()){
                if(block.minfo.mod != mod || !block.hasBuilding()) continue;
                try{
                    buildings.put(block.name, block.newBuilding().getClass().getName());
                }catch(Throwable t){ //runs mod code, which must not stop the report
                    errors.add(block.name + "'s building: " + t);
                }
            }

            Jval content = Jval.newArray(), overrides = Jval.newArray();
            var files = mod.root.child("content").findAll(f -> true).map(f -> f.nameWithoutExtension());
            for(Seq<Content> list : Vars.content.getContentMap()){
                for(Content c : list){
                    if(!(c instanceof MappableContent m)) continue;
                    if(c.minfo.mod == mod) content.add(m.name);
                    //modified vanilla content keeps no owner, only the file that changed it
                    else if(mod.enabled() && c.minfo.mod == null && c.minfo.sourceFile != null && files.contains(m.name)) overrides.add(m.name);
                }
            }
            for(Content c : mod.erroredContent){
                errors.add((c.minfo.sourceFile == null ? c.toString() : c.minfo.sourceFile.path()) + ": " + c.minfo.error);
            }
            mods.add(Jval.newObject()
                .put("name", mod.name)
                .put("file", mod.file.name())
                .put("state", mod.state.name())
                .put("title", arc.util.Strings.stripColors(mod.meta.displayName))
                .put("java", mod.isJava())
                .put("code", mod.main != null || mod.root.child("scripts").findAll(f -> f.extEquals("js")).any())
                .put("errors", errors)
                .put("content", content)
                .put("buildings", buildings)
                .put("overrides", overrides));
        }
        set("__msModState", mods.toString());

        if(Vars.mods.list().any()) Events.on(SaveLoadEvent.class, e -> {
            ObjectIntMap<String> counts = new ObjectIntMap<>();
            //not Groups.build: it leaves out blocks that never update, such as walls
            for(Tile tile : Vars.world.tiles){
                if(tile.isCenter() && tile.build != null && tile.block().minfo.mod != null) counts.increment(tile.block().name);
            }
            Groups.unit.each(u -> u.type.minfo.mod != null, u -> counts.increment(u.type.name));
            Jval world = Jval.newObject();
            for(var entry : counts) world.put(entry.key, entry.value);
            set("__msModWorld", world.toString());
        });
    }

    @JSBody(params = {"name", "json"}, script = "window[name] = json;")
    private static native void set(String name, String json);
}
