// Exercises what script mods use most. Each check logs one line, and the same
// lines must appear on the desktop game and in a mod build.
const math = require("lib/math");
const check = (name, value) => print("check " + name + " = " + value);

check("require", math.twice(21) + "/" + math.calls());
check("static", Vars.tilesize + " " + Items.copper.name + " " + Mathf.clamp(5, 0, 2));
check("bean", Items.copper.localizedName.length > 0 && Items.copper.hidden === false);
check("seq", Seq.with("b", "a", "c").sort().toString(","));
check("lambda", Seq.with(1, 2, 3, 4).count(boolf(i => i > 2)) + " " + Seq.with(1, 2, 3).map(i => i + 1).toString(","));
check("java", new java.lang.StringBuilder("ab").reverse().toString());
check("http", Http.get("http://localhost/").timeout); // Http has a static get(String), which once hid it from the build
try{
    null.nothing;
}catch(e){
    check("js error", e.message);
}
try{
    Seq.with().first();
}catch(e){
    check("java error", e.javaException.getClass().getSimpleName());
}

// a block with its own building; one override calls the superclass, one adds a function
const counter = extend(Wall, "counter", {
    health: 500,
    size: 1,
    buildVisibility: BuildVisibility.shown,
    category: Category.defense,
    requirements: ItemStack.with(Items.copper, 6),
    init(){
        this.super$init();
        check("block init", this.name + " " + this.health);
    },
    canReplace(other){
        return this.super$canReplace(other) || other == Blocks.copperWall;
    }
});
counter.buildType = () => {
    let ticks = 0;
    return extend(Wall.WallBuild, counter, {
        updateTile(){ ticks++; },
        ticks(){ return ticks; },
        write(write){
            this.super$write(write);
            write.i(ticks);
        },
        read(read, revision){
            this.super$read(read, revision);
            ticks = read.i();
        }
    });
};
counter.update = true;

// extends the same class with other functions
const plain = extend(Wall, "plain", {health: 40, requirements: ItemStack.with(Items.lead, 1)});

Events.on(ContentInitEvent, () => {
    check("replace", counter.canReplace(Blocks.copperWall) + " " + plain.canReplace(Blocks.copperWall));
    const build = counter.newBuilding();
    build.updateTile();
    check("building", build.ticks() + " " + (build.block == counter) + " " + (build instanceof Wall.WallBuild));
});
Events.run(Trigger.update, () => {});
check("done", counter.minfo.mod.name);
