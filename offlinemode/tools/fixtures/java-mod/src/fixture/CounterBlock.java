package fixture;

import arc.util.io.*;
import mindustry.gen.*;
import mindustry.world.*;

/** A block with its own building and save format. */
public class CounterBlock extends Block{
    public int step = 1;

    public CounterBlock(String name){
        super(name);
        update = true;
        solid = true;
    }

    public class CounterBuild extends Building{
        public int count = 1000;

        @Override
        public void updateTile(){
            count += step;
        }

        @Override
        public void write(Writes write){
            super.write(write);
            write.i(count);
        }

        @Override
        public void read(Reads read, byte revision){
            super.read(read, revision);
            count = read.i();
        }
    }
}
