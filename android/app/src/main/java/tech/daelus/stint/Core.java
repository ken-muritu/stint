package tech.daelus.stint;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** The timing rules of web/core.js: milliseconds against the wall clock, so pausing never drifts. */
final class Core {
    static final long STALE = 3_600_000, LATE = 2000;
    String mode = "idle", day = "";
    boolean running, autoBreak = true, autoWork, sound = true;
    long endAt, leftMs, totalMs;
    double workMin = 25, breakMin = 5;
    int sessions;
    JSONArray workPresets = list(15, 25, 45, 60, 90), breakPresets = list(3, 5, 10, 15);

    private static JSONArray list(int... v) { JSONArray a = new JSONArray(); for (int x : v) a.put(x); return a; }
    static boolean valid(double m) { return m >= .1 && m <= 600; }
    static String date(long at) { return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date(at)); }
    static String clock(long ms) { long t = (ms + 999) / 1000; return String.format(Locale.US, "%02d:%02d", t / 60, t % 60); }

    boolean idle() { return mode.equals("idle"); }
    boolean resting() { return mode.equals("break"); }
    long left(long now) { return running ? Math.max(0, endAt - now) : leftMs; }
    int today(long now) { return day.equals(date(now)) ? sessions : 0; }

    private void phase(String m, boolean run, long from) {
        mode = m; running = run;
        leftMs = totalMs = Math.round((m.equals("work") ? workMin : breakMin) * 60) * 1000;
        endAt = from + leftMs;
    }
    void toggle(long now) {
        if (idle()) phase("work", true, now);
        else if (running) { leftMs = left(now); running = false; }
        else { if (leftMs <= 0) phase(mode, false, now); running = true; endAt = now + leftMs; }
    }
    void add(int minutes, long now) {
        long ms = left(now) + minutes * 60_000L;
        if (idle() || ms <= 0) return;
        totalMs = Math.max(ms, totalMs + minutes * 60_000L); leftMs = ms;
        if (running) endAt = now + ms;
    }
    void stop() { mode = "idle"; running = false; endAt = leftMs = totalMs = 0; }
    private void count(long at) { String d = date(at); sessions = d.equals(day) ? sessions + 1 : 1; day = d; }
    private void advance(long from, boolean done) {
        if (mode.equals("work")) { if (done) count(from); phase("break", autoBreak, from); }
        else phase("work", autoWork, from);
    }
    void skip(long now) { if (!idle()) advance(now, false); }
    /** "break" or "work" when that phase has just begun, "expired" when an old one was closed, else null. */
    String tick(long now) {
        if (!running || now < endAt) return null;
        long late = now - endAt;
        if (late > STALE) { if (mode.equals("work")) count(endAt); stop(); return "expired"; }
        advance(late <= LATE ? endAt : now, true);
        return mode;
    }

    /** What linked devices share; offset is relay clock minus this clock. */
    JSONObject shared(long offset) {
        try {
            return new JSONObject().put("mode", mode).put("running", running).put("leftMs", leftMs).put("totalMs", totalMs).put("workMin", workMin).put("breakMin", breakMin)
                .put("sessions", sessions).put("autoBreak", autoBreak).put("autoWork", autoWork).put("workPresets", workPresets).put("breakPresets", breakPresets).put("endAt", running ? endAt + offset : 0);
        } catch (JSONException e) { throw new IllegalStateException(e); }
    }
    void adopt(JSONObject w, long offset, long now) {
        int before = sessions;
        read(w);
        endAt = running ? w.optLong("endAt") - offset : 0;
        if (sessions != before) day = date(now);
    }
    JSONObject save() { try { return shared(0).put("sound", sound).put("day", day); } catch (JSONException e) { throw new IllegalStateException(e); } }
    void read(JSONObject w) {
        String m = w.optString("mode", mode);
        mode = m.equals("work") || m.equals("break") ? m : "idle";
        running = w.optBoolean("running", running) && !idle();
        leftMs = Math.max(0, w.optLong("leftMs", leftMs)); totalMs = Math.max(0, w.optLong("totalMs", totalMs)); endAt = w.optLong("endAt", endAt);
        double a = w.optDouble("workMin", workMin), b = w.optDouble("breakMin", breakMin);
        if (valid(a)) workMin = a;
        if (valid(b)) breakMin = b;
        sessions = Math.max(0, w.optInt("sessions", sessions));
        autoBreak = w.optBoolean("autoBreak", autoBreak); autoWork = w.optBoolean("autoWork", autoWork); sound = w.optBoolean("sound", sound);
        day = w.optString("day", day);
        if (w.optJSONArray("workPresets") != null) workPresets = w.optJSONArray("workPresets");
        if (w.optJSONArray("breakPresets") != null) breakPresets = w.optJSONArray("breakPresets");
    }
}
