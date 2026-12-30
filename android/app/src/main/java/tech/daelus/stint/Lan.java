package tech.daelus.stint;

import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Linking over the same Wi-Fi or hotspot: no server, no internet. web/lan.js in Java; the protocol is described there. One thread only. */
final class Lan {
    static final int PORT = 47815;
    private static final BigInteger P = new BigInteger("FFFFFFFFFFFFFFFFC90FDAA22168C234C4C6628B80DC1CD129024E088A67CC74020BBEA63B139B22514A08798E3404DDEF9519B3CD3A431B302B0A6DF25F14374FE1356D6D51C245E485B576625E7EC6F44C42E9A637ED6B0BFF5CB6F406B7EDEE386BFB5A899FA5AE9F24117C4B1FE649286651ECE45B3DC2007CB8A163BF0598DA48361C55D39A69163FA8FD24CF5F83655D23DCA3AD961C62F356208552BB9ED529077096966D670C354E4ABC9804F1746C08CA18217C32905E462E36CE3BE39E772C180E86039B2783A2EC07A28FB5C55DF06F4C52C9DE2BCBF6955817183995497CEA956AE515D2261898FA051015728E5A8AACAA68FFFFFFFFFFFFFFFF", 16);
    private static final SecureRandom RANDOM = new SecureRandom();

    interface Host { void send(String text, String to); Core state(); void applied(); void changed(); void save(JSONObject memo); long now(); }
    static final class Near { String name, at; long seen; }
    private static final class Live { long seen, told; final List<Long> clocks = new ArrayList<>(); }
    static final class Pair {
        String phase = "ask", peer, at, name, digits = "";
        boolean mine;
        private boolean leads, theirs, gives, has, on;
        private String p, r, s, c, k = "";
        private BigInteger secret;
        private long until;
        private Runnable say;
    }

    final Map<String, Near> near = new LinkedHashMap<>();
    Pair pair;
    boolean looking;
    String id, key, name;
    private final Host host;
    private long n, quiet;
    private String u = "", seen;
    private JSONArray known = new JSONArray();
    private final Map<String, Live> live = new LinkedHashMap<>();
    private final List<Long> repeat = new ArrayList<>();

    Lan(Host host, String name, JSONObject memo) {
        this.host = host; this.name = clean(name);
        id = hex(memo.optString("id"), 16) ? memo.optString("id") : random(8);
        key = hex(memo.optString("key"), 32) ? memo.optString("key") : null;
        n = memo.optLong("n"); u = memo.optString("u");
        if (memo.optJSONArray("known") != null) known = memo.optJSONArray("known");
        seen = look(); store();
    }

    static JSONObject obj(Object... kv) {
        try { JSONObject o = new JSONObject(); for (int i = 0; i < kv.length; i += 2) o.put((String) kv[i], kv[i + 1]); return o; } catch (JSONException e) { throw new IllegalStateException(e); }
    }
    private static String hex(byte[] b) { StringBuilder s = new StringBuilder(); for (byte x : b) s.append(String.format(Locale.ROOT, "%02x", x)); return s.toString(); }
    private static byte[] unhex(String t) { byte[] b = new byte[t.length() / 2]; for (int i = 0; i < b.length; i++) b[i] = (byte) Integer.parseInt(t.substring(2 * i, 2 * i + 2), 16); return b; }
    private static boolean hex(String t, int size) { return t.length() == size && t.matches("[0-9a-f]+"); }
    private static String random(int bytes) { byte[] b = new byte[bytes]; RANDOM.nextBytes(b); return hex(b); }
    static String sha256(String t) { try { return hex(MessageDigest.getInstance("SHA-256").digest(t.getBytes(StandardCharsets.UTF_8))); } catch (GeneralSecurityException e) { throw new IllegalStateException(e); } }
    static String hmac(String key, String t) {
        try { Mac m = Mac.getInstance("HmacSHA256"); m.init(new SecretKeySpec(unhex(key), "HmacSHA256")); return hex(m.doFinal(t.getBytes(StandardCharsets.UTF_8))); } catch (GeneralSecurityException e) { throw new IllegalStateException(e); }
    }
    private static String power(BigInteger base, BigInteger e) { StringBuilder s = new StringBuilder(base.modPow(e, P).toString(16)); while (s.length() < 512) s.insert(0, '0'); return s.toString(); }
    private static String xor(String a, String b) { byte[] x = unhex(a), y = unhex(b); for (int i = 0; i < x.length; i++) x[i] ^= y[i]; return hex(x); }
    private static String clean(String v) { String s = v.replaceAll("[^\\p{L}\\p{N} .,'()_-]", ""); return s.isEmpty() ? "Device" : s.substring(0, Math.min(40, s.length())); }

    private void store() { host.save(obj("id", id, "key", key == null ? "" : key, "n", n, "u", u, "known", known)); }
    private String look() { return host.state().shared(0).toString(); }
    private String tag() { return hmac(key, "group").substring(0, 12); }
    private JSONObject friend(String i) { for (int x = 0; x < known.length(); x++) if (known.optJSONObject(x) != null && known.optJSONObject(x).optString("id").equals(i)) return known.optJSONObject(x); return null; }
    private void remember(String i, String who, String at) {
        JSONArray a = new JSONArray().put(obj("id", i, "name", who, "at", at));
        for (int x = 0; x < known.length() && a.length() < 8; x++) { JSONObject o = known.optJSONObject(x); if (o != null && !o.optString("id").equals(i)) a.put(o); }
        known = a;
    }
    private boolean heard(String i) { Live l = live.get(i); return l != null && host.now() - l.seen < 90000; }
    /** Linked devices: name, and whether heard in the last minute and a half. */
    Map<String, Boolean> peers() { Map<String, Boolean> m = new LinkedHashMap<>(); for (int x = 0; x < known.length(); x++) { JSONObject o = known.optJSONObject(x); if (o != null) m.merge(o.optString("name"), heard(o.optString("id")), (a, b) -> a || b); } return m; }

    void look(boolean on) { looking = on; near.clear(); if (on) here(); else if (pair != null && !pair.phase.equals("done")) pair = null; host.changed(); }
    void changed(long at) {
        String now = look(); if (now.equals(seen)) return;
        seen = now; n = Math.max(n + 1, at); u = random(4); store(); wake();
    }
    void wake() { if (key == null) return; doc(null); repeat.clear(); repeat.add(host.now() + 900); repeat.add(host.now() + 2900); }
    void unlink() { key = null; n = 0; u = ""; known = new JSONArray(); live.clear(); repeat.clear(); store(); host.changed(); }

    private void packet(JSONObject m, String to) { try { host.send(m.put("v", 1).put("i", id).toString(), to); } catch (JSONException e) { throw new IllegalStateException(e); } }
    private void here() { packet(obj("t", "here", "name", name), null); }
    private void doc(String to) {
        String body = obj("i", id, "name", name, "w", host.now(), "n", n, "u", u, "s", host.state().shared(0)).toString();
        JSONObject m = obj("t", "doc", "g", tag(), "b", body, "m", hmac(key, body));
        packet(m, to);
        if (to == null) for (int x = 0; x < known.length(); x++) { JSONObject o = known.optJSONObject(x); if (o != null && !o.optString("at").isEmpty()) packet(m, o.optString("at")); }   // some routers drop messages to everyone
    }
    void tick() {
        long t = host.now();
        if (looking && t / 1000 % 2 == 0) here();
        if (near.values().removeIf(d -> t - d.seen > 8000)) host.changed();
        if (pair != null) { if (t > pair.until) { pair = null; host.changed(); } else if (pair.say != null) pair.say.run(); }
        if (key == null) return;
        if (!repeat.isEmpty() && t >= repeat.get(0)) { repeat.remove(0); doc(null); }
        if (t - quiet >= (looking || host.state().running ? 15000 : 45000)) { quiet = t; doc(null); }
    }

    // ---- pairing
    private Pair begin(boolean leads, String peer, String at, String who) {
        Pair p = new Pair(); p.leads = leads; p.peer = peer; p.at = at; p.name = clean(who); p.secret = new BigInteger(256, RANDOM); p.p = power(BigInteger.valueOf(2), p.secret); p.r = random(16); p.until = host.now() + 90000; p.has = key != null; p.on = !host.state().idle();
        return pair = p;
    }
    void ask(String i) {
        Near d = near.get(i); if (d == null) return;
        Pair p = begin(true, i, d.at, d.name);
        p.say = () -> packet(obj("t", "ask", "to", i, "name", name, "c", sha256(p.p + p.r)), p.at);
        p.say.run(); host.changed();
    }
    void cancel() { if (pair != null) packet(obj("t", "no", "to", pair.peer), pair.at); pair = null; host.changed(); }
    private boolean agree(Pair p, JSONObject m) {
        String q = m.optString("p"), r = m.optString("r"); BigInteger v = new BigInteger(q, 16); boolean has = m.optBoolean("has"), on = m.optBoolean("on");
        if (v.compareTo(BigInteger.valueOf(2)) < 0 || v.compareTo(P.subtract(BigInteger.valueOf(2))) > 0) return false;
        p.s = sha256(power(v, p.secret) + (p.leads ? p.p + q + p.r + r : q + p.p + r + p.r));
        p.digits = String.format(Locale.ROOT, "%04d", Long.parseLong(sha256("show" + p.s).substring(0, 12), 16) % 10000);
        // The linked one hands over the key; when neither is, the one with a timer going, so that a link never loses it.
        p.gives = p.leads ? p.has || !has && (p.on || !on) : !has && (p.has || p.on && !on);
        p.phase = "check"; return true;
    }
    void confirm() {
        Pair p = pair; if (p == null || !p.phase.equals("check") || p.mine) return;
        p.mine = true;
        if (p.gives && key == null) { key = random(16); n = host.now(); u = random(4); store(); }
        String k = p.gives ? xor(key, hmac(p.s, "wrap").substring(0, 32)) : ""; Runnable before = p.say;
        p.say = () -> { if (before != null && !p.theirs) before.run(); packet(obj("t", "yes", "to", p.peer, "k", k, "m", hmac(p.s, "yes" + id + k)), p.at); };
        p.say.run(); finish(p); host.changed();
    }
    private void finish(Pair p) {
        if (!p.mine || !p.theirs || p.phase.equals("done")) return;
        p.phase = "done"; p.until = host.now() + 8000;       // keep saying yes for a while: the other side may have missed it
        if (!p.gives) { key = xor(p.k, hmac(p.s, "wrap").substring(0, 32)); n = 0; u = ""; known = new JSONArray(); live.clear(); }
        near.remove(p.peer); remember(p.peer, p.name, p.at); store(); wake(); host.changed();
    }

    void receive(String text, String at) {
        if (text.length() > 4000) return;
        JSONObject m; try { m = new JSONObject(text); } catch (JSONException | StackOverflowError e) { return; }
        String i = m.optString("i"), t = m.optString("t"); Pair p = pair; boolean ours = p != null && p.peer.equals(i);
        if (m.optInt("v") != 1 || !hex(i, 16) || i.equals(id) || m.has("to") && !m.optString("to").equals(id)) return;
        boolean half = hex(m.optString("p"), 512) && hex(m.optString("r"), 32);
        if (t.equals("doc")) heard(m, i, at);
        else if (t.equals("here") && looking) {
            if (key != null && friend(i) != null) return;
            boolean old = near.containsKey(i);
            if (old || near.size() < 20) { Near d = new Near(); d.name = clean(m.optString("name")); d.at = at; d.seen = host.now(); near.put(i, d); }
            if (!old) { here(); host.changed(); }
        } else if (t.equals("ask") && looking && hex(m.optString("c"), 64)) {
            if (p != null && !(ours && p.leads && p.phase.equals("ask") && i.compareTo(id) < 0)) return;     // both tapped at once: the lower id leads
            Pair q = begin(false, i, at, m.optString("name")); q.c = m.optString("c");
            q.say = () -> packet(obj("t", "key", "to", i, "p", q.p, "r", q.r, "has", q.has, "on", q.on), q.at);
            q.say.run(); host.changed();
        } else if (!ours) return;
        else if (t.equals("key") && p.leads && p.phase.equals("ask") && half) {
            if (!agree(p, m)) return;
            p.say = () -> packet(obj("t", "open", "to", i, "p", p.p, "r", p.r, "has", p.has, "on", p.on), p.at);
            p.say.run(); host.changed();
        } else if (t.equals("open") && !p.leads && p.phase.equals("ask") && half) {
            if (!sha256(m.optString("p") + m.optString("r")).equals(p.c) || !agree(p, m)) pair = null;
            p.say = null; host.changed();
        } else if (t.equals("yes") && p.s != null && !p.theirs) {
            String k = m.optString("k");
            if (!m.optString("m").equals(hmac(p.s, "yes" + i + k)) || !(p.gives ? k.isEmpty() : hex(k, 32))) return;
            p.theirs = true; p.k = k; finish(p);
        } else if (t.equals("no") && !p.phase.equals("done")) { pair = null; host.changed(); }
    }
    private void heard(JSONObject m, String i, String at) {
        String b = m.optString("b");
        if (key == null || !m.optString("g").equals(tag()) || !m.optString("m").equals(hmac(key, b))) return;
        JSONObject d; try { d = new JSONObject(b); } catch (JSONException e) { return; }
        JSONObject s = d.optJSONObject("s");
        if (s == null || !d.optString("i").equals(i) || !d.has("w") || !d.has("n")) return;
        long t = host.now(), dn = d.optLong("n"); String du = d.optString("u"); boolean was = heard(i);
        Live l = live.computeIfAbsent(i, x -> new Live()); l.seen = t;
        l.clocks.add(t - d.optLong("w")); if (l.clocks.size() > 10) l.clocks.remove(0);      // delays only add, so the smallest is closest to the truth
        JSONObject old = friend(i); String who = clean(d.optString("name"));
        if (old == null || !old.optString("at").equals(at) || !old.optString("name").equals(who)) { remember(i, who, at); store(); }
        int order = dn != n ? Long.compare(dn, n) : du.compareTo(u);
        if (order > 0) {
            host.state().adopt(s, -Collections.min(l.clocks), t);
            n = dn; u = du; seen = look(); store(); host.applied();
        } else if (order < 0 && t - l.told > 400) { l.told = t; doc(at); }
        if (!was) host.changed();
    }
}
