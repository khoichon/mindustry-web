package fixture;

/** Declares no building of its own: it must get CounterBlock's. */
public class InheritedCounter extends CounterBlock{
    public InheritedCounter(String name){
        super(name);
    }
}
