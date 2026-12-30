package tech.daelus.stint;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.content.res.ColorStateList;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private static final int BLUE = 0xFF0A84FF, GREEN = 0xFF30D158, SOFT = 0x1FFFFFFF, CARD = 0x17FFFFFF, DIM = 0xA6FFFFFF, WHITE = 0xFFFFFFFF;
    private static final int[] WORK = {15, 25, 45, 60, 90}, REST = {3, 5, 10, 15}, STEPS = {5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 75, 90, 120, 180};
    private Engine e;
    private Ring ring;
    private Key less, more, stop, play, skip;
    private TextView what, time, until, done, linkState, pin, note, update, linkButton, warn, yes, serverLink, serverPin, serverNote;
    private EditText server;
    private boolean serverOpen;
    private LinearLayout workRow, options, nearby, pairRow, followBox, serverCard;
    private final List<Runnable> marks = new ArrayList<>();

    private int dp(float v) { return Math.round(v * getResources().getDisplayMetrics().density); }
    private static GradientDrawable round(int colour, float r) { GradientDrawable d = new GradientDrawable(); d.setColor(colour); d.setCornerRadius(r); return d; }
    private TextView text(String t, float size, int colour, boolean bold) {
        TextView v = new TextView(this); v.setText(t); v.setTextSize(size); v.setTextColor(colour); v.setIncludeFontPadding(false);
        if (bold) v.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL)); return v;
    }
    private LinearLayout box(boolean vertical) { LinearLayout l = new LinearLayout(this); l.setOrientation(vertical ? LinearLayout.VERTICAL : LinearLayout.HORIZONTAL); l.setGravity(vertical ? Gravity.CENTER_HORIZONTAL : Gravity.CENTER_VERTICAL); return l; }
    private static LinearLayout.LayoutParams at(int w, int h, float weight, int top) { LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(w, h, weight); p.topMargin = top; return p; }
    private void act(Runnable r) {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != 0) requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, 1);
        e.act(r);
    }

    /** What is left, as an arc that empties clockwise. */
    private final class Ring extends View {
        final Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        Ring(Context c) { super(c); p.setStyle(Paint.Style.STROKE); p.setStrokeCap(Paint.Cap.ROUND); p.setStrokeWidth(dp(11)); }
        @Override protected void onDraw(Canvas c) {
            float t = p.getStrokeWidth() / 2 + 1, w = getWidth();
            int colour = e.s.resting() ? GREEN : BLUE;
            if (!e.s.idle() && !e.s.running) colour = colour & 0xFFFFFF | 0x80000000;
            p.setColor(colour & 0xFFFFFF | 0x33000000); c.drawOval(t, t, w - t, w - t, p);
            float f = e.s.idle() || e.s.totalMs == 0 ? 1 : Math.min(1, e.s.left(System.currentTimeMillis()) / (float) e.s.totalMs);
            p.setColor(colour); if (f > 0) c.drawArc(t, t, w - t, w - t, -90 + 360 * (1 - f), 360 * f, false, p);
        }
    }
    /** A round button with a drawn symbol. */
    private final class Key extends View {
        final Paint p = new Paint(Paint.ANTI_ALIAS_FLAG); String sign; float k;
        Key(String sign, String name, int size, Runnable r) { super(MainActivity.this); this.sign = sign; k = size / 48f; setContentDescription(name); setLayoutParams(new LinearLayout.LayoutParams(dp(size), dp(size))); paint(SOFT); setOnClickListener(v -> act(r)); }
        void paint(int colour) { setBackground(new RippleDrawable(ColorStateList.valueOf(0x40FFFFFF), round(colour, dp(99)), null)); }
        @Override protected void onDraw(Canvas c) {
            float u = dp(1) * k, m = getWidth() / 2f; p.setColor(WHITE); c.translate(m, m); c.scale(u, u);
            Path t = new Path(); t.moveTo(-6, -8); t.lineTo(8, 0); t.lineTo(-6, 8); t.close();
            switch (sign) {
                case "+": c.drawRoundRect(-1.2f, -8, 1.2f, 8, 1, 1, p);
                case "-": c.drawRoundRect(-8, -1.2f, 8, 1.2f, 1, 1, p); break;
                case "stop": c.drawRoundRect(-6, -6, 6, 6, 1.5f, 1.5f, p); break;
                case "pause": c.drawRoundRect(-7, -8, -2, 8, 1, 1, p); c.drawRoundRect(2, -8, 7, 8, 1, 1, p); break;
                case "skip": c.translate(-2, 0); c.drawPath(t, p); c.drawRect(8, -8, 10.5f, 8, p); break;
                default: c.drawPath(t, p);
            }
        }
        @Override public void setEnabled(boolean on) { super.setEnabled(on); setAlpha(on ? 1 : .35f); }
    }
    private interface Pick { double now(); }
    private LinearLayout segments(int[] choices, Pick now, java.util.function.IntConsumer set) {
        LinearLayout r = box(false); r.setBackground(round(CARD, dp(11))); r.setPadding(dp(3), dp(3), dp(3), dp(3));
        for (int m : choices) {
            TextView v = text(String.valueOf(m), 15, WHITE, true); v.setGravity(Gravity.CENTER); v.setMinWidth(dp(44)); v.setContentDescription(m + " minutes");
            v.setOnClickListener(x -> act(() -> set.accept(m))); r.addView(v, at(0, dp(42), 1, 0));
            marks.add(() -> v.setBackground(now.now() == m ? round(0x3DFFFFFF, dp(9)) : null));
        }
        return r;
    }
    private void toggle(LinearLayout to, String name, java.util.function.BooleanSupplier now, java.util.function.Consumer<Boolean> set) {
        Switch w = new Switch(this); w.setText(name); w.setTextSize(15); w.setTextColor(WHITE);
        w.setTrackTintList(new ColorStateList(new int[][] {{android.R.attr.state_checked}, {}}, new int[] {GREEN, 0x80FFFFFF})); w.setThumbTintList(ColorStateList.valueOf(WHITE));
        w.setOnClickListener(v -> act(() -> set.accept(w.isChecked()))); marks.add(() -> w.setChecked(now.getAsBoolean()));
        to.addView(w, at(-1, dp(48), 0, 0));
    }
    private TextView button(String t, int colour, Runnable r) {
        TextView v = text(t, 15, WHITE, true); v.setGravity(Gravity.CENTER); v.setPadding(dp(16), 0, dp(16), 0);
        v.setBackground(new RippleDrawable(ColorStateList.valueOf(0x40FFFFFF), round(colour, dp(12)), null)); v.setOnClickListener(x -> r.run()); return v;
    }

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        e = Engine.get(this);
        LinearLayout page = box(true); page.setPadding(dp(20), dp(24), dp(20), dp(24));

        update = button("", BLUE, () -> Updater.install(this)); page.addView(update, at(-1, dp(48), 0, 0));
        FrameLayout dial = new FrameLayout(this); ring = new Ring(this); dial.addView(ring, new FrameLayout.LayoutParams(dp(248), dp(248), Gravity.CENTER));
        LinearLayout mid = box(true); what = text("", 16, WHITE, true); time = text("", 58, WHITE, false); time.setTypeface(Typeface.create("sans-serif-light", Typeface.NORMAL)); time.setFontFeatureSettings("tnum"); until = text("", 14, DIM, false);
        mid.addView(what, at(-2, -2, 0, 0)); mid.addView(time, at(-2, -2, 0, dp(4))); mid.addView(until, at(-2, -2, 0, dp(4))); dial.addView(mid, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));
        page.addView(dial, at(-1, dp(248), 0, dp(24)));

        less = new Key("-", "Less", 48, () -> nudge(-1)); more = new Key("+", "More", 48, () -> nudge(1));
        stop = new Key("stop", "Stop", 56, e.s::stop); play = new Key("play", "Start", 80, () -> e.s.toggle(System.currentTimeMillis())); skip = new Key("skip", "Skip", 56, () -> e.s.skip(System.currentTimeMillis()));
        LinearLayout keys = box(false); keys.setGravity(Gravity.CENTER); int[] gap = {0, 14, 14, 14, 14}; Key[] all = {less, stop, play, skip, more};
        for (int i = 0; i < 5; i++) { ((LinearLayout.LayoutParams) all[i].getLayoutParams()).leftMargin = dp(gap[i]); keys.addView(all[i]); }
        page.addView(keys, at(-1, -2, 0, dp(28)));

        workRow = segments(WORK, () -> e.s.workMin, m -> e.s.workMin = m); page.addView(workRow, at(-1, -2, 0, dp(28)));

        options = box(true); options.setBackground(round(CARD, dp(16))); options.setPadding(dp(14), dp(10), dp(14), dp(6));
        LinearLayout line = box(false); line.addView(text("Break", 15, WHITE, false), at(0, -2, 1, 0)); line.addView(segments(REST, () -> e.s.breakMin, m -> e.s.breakMin = m)); options.addView(line, at(-1, -2, 0, 0));
        toggle(options, "Start breaks automatically", () -> e.s.autoBreak, v -> e.s.autoBreak = v); toggle(options, "Start work automatically", () -> e.s.autoWork, v -> e.s.autoWork = v); toggle(options, "Chime", () -> e.s.sound, v -> e.s.sound = v);
        page.addView(options, at(-1, -2, 0, dp(16)));

        toggle(options, "Ring in silent mode", () -> e.loud, v -> { e.loud = v; e.options(); });

        warn = button("", 0x40FF9F0A, this::fixWarning); warn.setTextSize(14); page.addView(warn, at(-1, dp(48), 0, dp(12)));
        LinearLayout card = box(true); card.setBackground(round(CARD, dp(16))); card.setPadding(dp(14), dp(14), dp(14), dp(14));
        linkState = text("", 15, WHITE, true); card.addView(linkState, at(-1, -2, 0, 0));
        note = text("", 13, DIM, false); note.setLineSpacing(0, 1.15f); card.addView(note, at(-1, -2, 0, dp(6)));
        nearby = box(true); card.addView(nearby, at(-1, -2, 0, 0));
        pin = text("", 40, WHITE, false); pin.setFontFeatureSettings("tnum"); pin.setLetterSpacing(.12f); card.addView(pin, at(-2, -2, 0, dp(12)));
        pairRow = box(false); yes = button("They match", BLUE, () -> e.lan.confirm()); pairRow.addView(button("Cancel", SOFT, () -> e.lan.cancel()), at(0, dp(48), 1, 0)); LinearLayout.LayoutParams yp = at(0, dp(48), 1, 0); yp.leftMargin = dp(8); pairRow.addView(yes, yp); card.addView(pairRow, at(-1, -2, 0, dp(12)));
        followBox = box(true); toggle(followBox, "Follow in the background", () -> e.follow, v -> { e.follow = v; e.options(); checkWarning(); }); card.addView(followBox, at(-1, -2, 0, dp(4)));
        linkButton = button("Unlink this phone", SOFT, this::unlink); card.addView(linkButton, at(-1, dp(48), 0, dp(4)));
        page.addView(card, at(-1, -2, 0, dp(12)));

        serverLink = text("Devices that are apart", 13, DIM, false); serverLink.setPadding(dp(8), dp(12), dp(8), dp(12)); serverLink.setOnClickListener(v -> { serverOpen = !serverOpen; draw(); }); page.addView(serverLink, at(-2, -2, 0, dp(4)));
        serverCard = box(true); serverCard.setBackground(round(CARD, dp(16))); serverCard.setPadding(dp(14), dp(14), dp(14), dp(14));
        TextView about = text("Linking works over the same Wi-Fi or hotspot. To link from anywhere, run Stint's small server yourself and enter its address on each device.", 13, DIM, false); about.setLineSpacing(0, 1.15f); serverCard.addView(about, at(-1, -2, 0, 0));
        server = field("Server address", InputType.TYPE_TEXT_VARIATION_URI | InputType.TYPE_CLASS_TEXT); server.setText(e.link.server.replace("https://", "")); serverCard.addView(server, at(-1, dp(48), 0, dp(12)));
        EditText code = field("6-digit code", InputType.TYPE_CLASS_NUMBER); code.setOnEditorActionListener((v, a, k) -> { claim(code); return false; });
        LinearLayout joinRow = box(false); joinRow.addView(code, at(0, dp(48), 1, 0)); LinearLayout.LayoutParams jp = at(-2, dp(48), 0, 0); jp.leftMargin = dp(8); joinRow.addView(button("Link", BLUE, () -> claim(code)), jp); serverCard.addView(joinRow, at(-1, -2, 0, dp(8)));
        serverCard.addView(button("Show a code", SOFT, this::offer), at(-1, dp(48), 0, dp(8)));
        serverPin = text("", 34, WHITE, false); serverPin.setFontFeatureSettings("tnum"); serverCard.addView(serverPin, at(-2, -2, 0, dp(10)));
        serverNote = text("", 13, DIM, false); serverCard.addView(serverNote, at(-1, -2, 0, dp(8)));
        page.addView(serverCard, at(-1, -2, 0, 0));
        done = text("", 13, DIM, false); page.addView(done, at(-2, -2, 0, dp(16)));

        FrameLayout hold = new FrameLayout(this); hold.addView(page, new FrameLayout.LayoutParams(Math.min(dp(420), getResources().getDisplayMetrics().widthPixels), -2, Gravity.CENTER_HORIZONTAL));
        ScrollView scroll = new ScrollView(this); scroll.setFitsSystemWindows(true); scroll.addView(hold); setContentView(scroll);
        Updater.plan(this);
    }
    private void nudge(int way) {
        if (!e.s.idle()) { e.s.add(way, System.currentTimeMillis()); return; }
        double best = e.s.workMin;
        for (int m : STEPS) if (way > 0 ? m > e.s.workMin && best == e.s.workMin : m < e.s.workMin) best = m;
        e.s.workMin = best;
    }
    private EditText field(String hint, int type) {
        EditText f = new EditText(this); f.setHint(hint); f.setInputType(type); f.setSingleLine(); f.setImeOptions(android.view.inputmethod.EditorInfo.IME_ACTION_DONE); f.setTextColor(WHITE); f.setHintTextColor(DIM); f.setTextSize(16);
        f.setBackground(round(SOFT, dp(12))); f.setPadding(dp(14), 0, dp(14), 0); return f;
    }
    private void unlink() { if (e.link.code != null) { e.link.stop(); e.saveLink(); } e.lan.unlink(); e.update(); checkWarning(); }

    // ---- through a server of your own
    private boolean useServer() {
        String a = Link.address(server.getText().toString());
        if (a == null) { serverNote.setText("Enter the server's address first, such as stint.example.com."); draw(); return false; }
        if (!a.equals(e.link.server)) { if (e.link.code != null) e.link.stop(); e.link.server = a; e.saveLink(); }
        return true;
    }
    private void joinServer(String code) { if (e.lan.key != null) e.lan.unlink(); e.link.join(code); e.saveLink(); e.update(); checkWarning(); }
    private void offer() {
        if (!useServer()) return;
        String code = e.link.code != null ? e.link.code : Link.newCode();
        serverNote.setText("Getting a code…"); draw();
        e.link.ask(Lan.obj("type", "offer", "code", code), a -> {
            if (a == null || !a.optString("type").equals("pin")) { serverNote.setText(refused(a)); draw(); return; }
            if (e.link.code == null) joinServer(code);
            String p = a.optString("pin"); serverPin.setText(p.substring(0, 3) + " " + p.substring(3)); serverNote.setText("Type it on your other devices within 5 minutes."); draw();
            serverPin.postDelayed(() -> { serverPin.setText(""); serverNote.setText(""); draw(); }, a.optLong("ttl", 300000));
        });
    }
    private void claim(EditText field) {
        String t = field.getText().toString().replaceAll("\\s", "");
        if (!useServer()) return;
        if (!t.matches("\\d{6}")) { serverNote.setText("Type the 6 digits shown on the other device."); draw(); return; }
        serverNote.setText("Checking…"); draw();
        e.link.ask(Lan.obj("type", "claim", "pin", t), a -> {
            String code = a == null ? null : Link.parse(a.optString("code"));
            if (code == null) { serverNote.setText(refused(a)); draw(); return; }
            field.setText(""); serverNote.setText(""); joinServer(code); draw();
        });
    }
    private static String refused(JSONObject a) {
        if (a == null) return "Could not reach the server. Check the address and your connection.";
        switch (a.optString("type")) { case "nope": return "No such code. It may have expired, or a digit is off."; case "closed": return "This server is private."; default: return "The server is busy. Try again in a minute."; }
    }

    // ---- things Android may be blocking
    private String warning;
    /** Asked away from the screen's thread: on a busy phone Android can take seconds to answer. */
    private void checkWarning() {
        new Thread(() -> { String w = findWarning(); runOnUiThread(() -> { if (!java.util.Objects.equals(w, warning)) { warning = w; draw(); } }); }).start();
    }
    private String findWarning() {
        if (e.muted()) return "Notifications are off, so Stint cannot ring";
        if (e.linked() && e.follow && !getSystemService(android.os.PowerManager.class).isIgnoringBatteryOptimizations(getPackageName())) return "Let Stint keep up while the phone sleeps";
        return null;
    }
    private void fixWarning() {
        android.net.Uri me = android.net.Uri.parse("package:" + getPackageName());
        android.content.Intent i = warning != null && warning.startsWith("Notifications") ? new android.content.Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getPackageName())
            : new android.content.Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, me);
        try { startActivity(i); } catch (android.content.ActivityNotFoundException x) { startActivity(new android.content.Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, me)); }
    }
    @Override public void onRequestPermissionsResult(int c, String[] p, int[] r) { checkWarning(); }

    private void drawLink() {
        Lan.Pair p = e.lan.pair; boolean lan = e.lan.key != null, srv = e.link.code != null, linked = lan || srv, busy = p != null && !p.phase.equals("done");
        StringBuilder who = new StringBuilder(), rows = new StringBuilder();
        for (java.util.Map.Entry<String, Boolean> d : e.lan.peers().entrySet()) who.append(who.length() > 0 ? "\n" : "").append(d.getKey()).append(d.getValue() ? ", nearby" : ", not on this network");
        linkState.setText(busy ? p.name : linked ? "Linked" : "Link your devices");
        note.setText(busy ? p.phase.equals("ask") ? "Connecting…" : p.mine ? "Now tap the same on the other device." : "Does the other device show the same number?"
            : srv ? "Through your server: " + e.link.status.toLowerCase() : lan ? who.length() > 0 ? who : "Waiting for the other device" : e.lan.near.isEmpty() ? "Open Stint on another device on this Wi-Fi or hotspot. It appears here." : "Tap one to link it.");
        for (java.util.Map.Entry<String, Lan.Near> d : e.lan.near.entrySet()) rows.append(d.getKey()).append(d.getValue().name);
        String shown = busy || srv ? "" : rows.toString();
        if (!shown.equals(nearby.getTag())) {                // rebuilt only when the list changed, so a tap is never lost
            nearby.setTag(shown); nearby.removeAllViews();
            if (!shown.isEmpty()) for (java.util.Map.Entry<String, Lan.Near> d : e.lan.near.entrySet()) { String id = d.getKey(); nearby.addView(button(d.getValue().name, BLUE, () -> e.lan.ask(id)), at(-1, dp(48), 0, dp(8))); }
        }
        pin.setText(busy ? p.digits : ""); pin.setVisibility(busy && !p.digits.isEmpty() ? View.VISIBLE : View.GONE);
        pairRow.setVisibility(busy ? View.VISIBLE : View.GONE); yes.setVisibility(busy && p.phase.equals("check") && !p.mine ? View.VISIBLE : View.GONE);
        followBox.setVisibility(linked && !busy ? View.VISIBLE : View.GONE); linkButton.setVisibility(linked && !busy ? View.VISIBLE : View.GONE);
        serverCard.setVisibility(serverOpen ? View.VISIBLE : View.GONE); serverPin.setVisibility(serverPin.length() > 0 ? View.VISIBLE : View.GONE); serverNote.setVisibility(serverNote.length() > 0 ? View.VISIBLE : View.GONE);
        warn.setVisibility(warning != null ? View.VISIBLE : View.GONE); warn.setText(warning);
    }
    private void draw() {
        long now = System.currentTimeMillis(); Core s = e.s; boolean idle = s.idle();
        String t = Core.clock(idle ? Math.round(s.workMin * 60000) : s.left(now));
        what.setText(s.resting() ? "Break" : "Work"); time.setText(t); time.setTextSize(t.length() > 5 ? 46 : 58);
        until.setText(idle ? "minutes" : s.running ? "until " + android.text.format.DateFormat.getTimeFormat(this).format(s.endAt) : "paused");
        play.sign = s.running ? "pause" : "play"; play.setContentDescription(s.running ? "Pause" : idle ? "Start" : "Resume"); play.paint(s.resting() ? GREEN : BLUE); play.invalidate(); ring.invalidate();
        stop.setEnabled(!idle); skip.setEnabled(!idle); workRow.setVisibility(idle ? View.VISIBLE : View.GONE);
        for (Runnable m : marks) m.run();
        drawLink();
        int n = s.today(now); done.setText((n == 0 ? "None" : n) + " done today · Stint " + BuildConfig.VERSION_NAME);
        update.setVisibility(Updater.ready != null ? View.VISIBLE : View.GONE); update.setText("Update to Stint " + Updater.ready);
    }
    @Override protected void onStart() { super.onStart(); e.visible(this::draw); e.update(); draw(); checkWarning(); Updater.check(this, this::draw); }
    @Override protected void onStop() { super.onStop(); e.visible(null); }
}
