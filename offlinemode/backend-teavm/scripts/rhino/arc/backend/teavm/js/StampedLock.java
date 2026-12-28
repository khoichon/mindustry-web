package arc.backend.teavm.js;

/** The browser runs one thread at a time and Rhino never suspends while holding this lock. */
public class StampedLock{
    public long tryOptimisticRead(){ return 1; }
    public boolean validate(long stamp){ return true; }
    public long readLock(){ return 1; }
    public void unlockRead(long stamp){}
    public long writeLock(){ return 1; }
    public void unlockWrite(long stamp){}
    public boolean isReadLocked(){ return true; }
    public boolean isWriteLocked(){ return true; }
}
