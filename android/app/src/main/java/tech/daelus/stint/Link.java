package tech.daelus.stint;

import android.os.Handler;
import android.os.Looper;
import java.security.SecureRandom;
import java.util.function.Consumer;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import org.json.JSONException;
import org.json.JSONObject;

/** web/link.js: linking through a server of your own (sync/), for devices that are apart. Linked devices show one timer. The newest action wins; one made offline is sent on return. Main thread only. */
final class Link {
    private static final OkHttpClient HTTP = new OkHttpClient();
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Engine e;
    String code, server = "", status = "";
    long pending = -1;
    private WebSocket socket;
    private long offset, at;
    private boolean ready;
    private String seen = "";
    private int retry;
    private final Runnable connect = this::connect, lost = this::lost, ping = this::ping;

    Link(Engine e) { this.e = e; }

    static String newCode() {
        byte[] b = new byte[16]; new SecureRandom().nextBytes(b);
        StringBuilder s = new StringBuilder(); for (byte x : b) s.append(String.format("%02x", x)); return s.toString();
    }
    static String parse(String t) { Matcher m = Pattern.compile("(?:^|link=)([a-f0-9]{32})\\s*$").matcher(t.trim().toLowerCase()); return m.find() ? m.group(1) : null; }

    /** An address as typed, made into https://host, or null. */
    static String address(String t) { Matcher m = Pattern.compile("^(?:(?:https|wss)://)?([a-z0-9.-]+\\.[a-z]{2,}(?::\\d+)?)/?$").matcher(t.trim().toLowerCase()); return m.matches() ? "https://" + m.group(1) : null; }
    void start(String c) { stop(); code = c; seen = e.s.shared(0).toString(); connect(); }
    void join(String c) { setPending(-1); start(c); }
    void stop() { code = null; drop(); main.removeCallbacks(connect); status = ""; }
    private long last;
    void changed(long when) {
        if (code == null) return;
        String now = e.s.shared(0).toString();
        if (now.equals(seen)) return;
        seen = now;
        // It builds on the state before it, so it is always the later one, even within one millisecond or with clocks slightly apart.
        last = Math.max(when, Math.max(last + 1, at - offset + 1));
        setPending(last); flush();
    }
    void wake() { if (code == null) return; if (ready) ping(); else { main.removeCallbacks(connect); drop(); connect(); } }
    private void setPending(long v) { pending = v; e.saveLink(); }
    private void say(String t) { status = t; e.changed(); }

    private interface On { void run(WebSocket w, String text); }
    private WebSocket open(String path, On open, On message, On closed) {
        return HTTP.newWebSocket(new Request.Builder().url(server + path).build(), new WebSocketListener() {
            @Override public void onOpen(WebSocket w, Response r) { main.post(() -> open.run(w, null)); }
            @Override public void onMessage(WebSocket w, String t) { main.post(() -> message.run(w, t)); }
            @Override public void onClosing(WebSocket w, int c, String r) { w.close(1000, null); main.post(() -> closed.run(w, null)); }
            @Override public void onFailure(WebSocket w, Throwable t, Response r) { main.post(() -> closed.run(w, null)); }
        });
    }
    private void connect() {
        if (code == null) return;
        say("Connecting");
        socket = open("/r/" + code, (w, t) -> { if (w == socket) ping(); }, (w, t) -> { if (w == socket) receive(t); }, (w, t) -> { if (w == socket) lost(); });
        await();
    }
    private void drop() { WebSocket w = socket; socket = null; ready = false; main.removeCallbacks(ping); main.removeCallbacks(lost); if (w != null) w.cancel(); }
    private void lost() { drop(); if (code == null) return; say("Offline, will retry"); main.removeCallbacks(connect); main.postDelayed(connect, Math.min(30000, 1000L << Math.min(5, retry++))); }
    private void await() { main.removeCallbacks(lost); main.postDelayed(lost, 15000); }
    private void ping() {
        main.removeCallbacks(ping);
        if (socket == null) return;
        socket.send("{\"type\":\"hello\",\"t0\":" + System.currentTimeMillis() + "}");
        await(); main.postDelayed(ping, 30000);
    }
    private void flush() {
        if (!ready || pending < 0) return;
        try { socket.send(new JSONObject().put("type", "put").put("at", pending + offset).put("state", e.s.shared(offset)).toString()); } catch (JSONException x) { throw new IllegalStateException(x); }
    }
    private void receive(String text) {
        JSONObject m;
        try { m = new JSONObject(text); } catch (JSONException x) { return; }
        JSONObject doc = m.optJSONObject("doc");
        switch (m.optString("type")) {
            case "hello":
                main.removeCallbacks(lost);
                offset = Math.round(m.optLong("now") - (m.optLong("t0") + System.currentTimeMillis()) / 2.0);
                boolean first = !ready; ready = true; retry = 0;
                if (first) say("Linked");
                if (doc == null) { if (pending < 0) setPending(Math.max(0, 1 - offset)); flush(); }
                else if (pending >= 0 && pending + offset > doc.optLong("at")) flush();
                else if (first || doc.optLong("at") != at) take(doc);
                break;
            case "ok": at = m.optLong("at"); if (pending >= 0 && pending + offset == at) setPending(-1); break;
            case "doc": if (doc != null && (pending < 0 || pending + offset <= doc.optLong("at"))) take(doc); break;
            default:
        }
    }
    private void take(JSONObject doc) {
        at = doc.optLong("at"); setPending(-1);
        JSONObject w = doc.optJSONObject("state"); if (w == null) return;
        e.s.adopt(w, offset, System.currentTimeMillis());
        seen = e.s.shared(0).toString(); e.applied();
    }

    /** One question, one answer on the pairing socket. On a poor connection it keeps asking on fresh sockets; the first answer counts. Null when none came. */
    void ask(JSONObject q, Consumer<JSONObject> then) {
        boolean[] done = {false}; java.util.List<WebSocket> open = new java.util.ArrayList<>();
        Consumer<JSONObject> end = a -> { if (done[0]) return; done[0] = true; for (WebSocket w : open) w.cancel(); then.accept(a); };
        for (int i = 0; i < 8; i++) main.postDelayed(() -> {
            if (!done[0]) open.add(open("/pair", (x, t) -> x.send(q.toString()), (x, t) -> { try { end.accept(new JSONObject(t)); } catch (JSONException z) { /* the next attempt */ } }, (x, t) -> { }));
        }, i * 6000L);
        main.postDelayed(() -> end.accept(null), 48000);
    }
}
