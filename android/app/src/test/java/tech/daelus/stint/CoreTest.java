package tech.daelus.stint;

import static org.junit.Assert.*;
import org.junit.Test;

public class CoreTest {
    @Test public void rules() {
        long T = 1_800_000_000_000L, M = 60_000; Core s = new Core();
        s.toggle(T); assertEquals(25 * M, s.left(T)); s.toggle(T + 5 * M); assertEquals(20 * M, s.left(T + 99 * M));
        s.toggle(T + 60 * M); assertEquals(T + 80 * M, s.endAt); s.add(5, T + 60 * M); assertEquals(25 * M, s.left(T + 60 * M));
        long end = s.endAt; assertNull(s.tick(end - 1)); assertEquals("break", s.tick(end + 500)); assertEquals(end + 5 * M, s.endAt); assertEquals(1, s.sessions);
        Core o = new Core(); o.adopt(s.shared(7000), 4000, end); assertEquals(s.endAt + 3000, o.endAt); assertTrue(o.running); assertEquals(1, o.today(end));
        assertEquals("work", s.tick(s.endAt)); assertFalse(s.running); s.toggle(end); s.skip(end); assertEquals(1, s.sessions);
        assertEquals("expired", s.tick(s.endAt + 2 * Core.STALE)); assertTrue(s.idle()); assertEquals("00:01", Core.clock(1)); assertEquals("120:00", Core.clock(120 * M));
    }
}
