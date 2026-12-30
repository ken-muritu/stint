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
import org.json.JSONException;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private static final int BLUE = 0xFF0A84FF, GREEN = 0xFF30D158, SOFT = 0x1FFFFFFF, CARD = 0x17FFFFFF, DIM = 0xA6FFFFFF, WHITE = 0xFFFFFFFF;
    private static final int[] WORK = {15, 25, 45, 60, 90}, REST = {3, 5, 10, 15}, STEPS = {5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 75, 90, 120, 180};
    private Engine e;
    private Ring ring;
    private Key less, more, stop, play, skip;
    private TextView what, time, until, done, linkState, pin, note, update, linkButton;
    private LinearLayout workRow, options, joinRow;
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

        LinearLayout card = box(true); card.setBackground(round(CARD, dp(16))); card.setPadding(dp(14), dp(14), dp(14), dp(14));
        linkState = text("", 15, WHITE, false); card.addView(linkState, at(-1, -2, 0, 0));
        pin = text("", 36, WHITE, false); pin.setFontFeatureSettings("tnum"); pin.setTextIsSelectable(true); card.addView(pin, at(-2, -2, 0, dp(10)));
        EditText code = new EditText(this); code.setHint("6-digit code"); code.setInputType(InputType.TYPE_CLASS_NUMBER); code.setTextColor(WHITE); code.setHintTextColor(DIM); code.setTextSize(17); code.setBackground(round(SOFT, dp(12))); code.setPadding(dp(14), 0, dp(14), 0);
        code.setSingleLine(); code.setImeOptions(android.view.inputmethod.EditorInfo.IME_ACTION_DONE); code.setOnEditorActionListener((v, a, k) -> { claim(code); return false; });
        joinRow = box(false); joinRow.addView(code, at(0, dp(48), 1, 0)); LinearLayout.LayoutParams jp = at(-2, dp(48), 0, 0); jp.leftMargin = dp(8); joinRow.addView(button("Link", BLUE, () -> claim(code)), jp); card.addView(joinRow, at(-1, -2, 0, dp(12)));
        LinearLayout row = box(false); row.addView(button("Show a code", SOFT, this::offer), at(0, dp(48), 1, 0)); linkButton = button("Unlink", SOFT, () -> { e.link.stop(); e.saveLink(); pin.setText(""); draw(); }); LinearLayout.LayoutParams up = at(-2, dp(48), 0, 0); up.leftMargin = dp(8); row.addView(linkButton, up); card.addView(row, at(-1, -2, 0, dp(8)));
        note = text("", 13, DIM, false); card.addView(note, at(-1, -2, 0, dp(8)));
        page.addView(card, at(-1, -2, 0, dp(12)));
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
    private void offer() {
        String code = e.link.code != null ? e.link.code : Link.newCode();
        note.setText("Getting a code…");
        try {
            e.link.ask(new JSONObject().put("type", "offer").put("code", code), a -> {
                if (a == null || !a.optString("type").equals("pin")) { note.setText("Could not get a code. Check your connection and try again."); return; }
                if (e.link.code == null) { e.link.join(code); e.saveLink(); }
                String p = a.optString("pin"); pin.setText(p.substring(0, 3) + " " + p.substring(3)); note.setText("Type it on the other device within 5 minutes."); draw();
                pin.postDelayed(() -> { pin.setText(""); note.setText(""); draw(); }, a.optLong("ttl", 300000));
            });
        } catch (JSONException x) { throw new IllegalStateException(x); }
    }
    private void claim(EditText field) {
        String t = field.getText().toString().replaceAll("\\s", "");
        if (!t.matches("\\d{6}")) { note.setText("Type the 6 digits shown on the other device."); return; }
        note.setText("Checking…");
        try {
            e.link.ask(new JSONObject().put("type", "claim").put("pin", t), a -> {
                String code = a == null ? null : Link.parse(a.optString("code"));
                if (code == null) { note.setText(a != null && a.optString("type").equals("nope") ? "That code is wrong or has expired." : "Could not check the code. Try again in a minute."); return; }
                field.setText(""); note.setText(""); e.link.join(code); e.saveLink(); draw();
            });
        } catch (JSONException x) { throw new IllegalStateException(x); }
    }

    private void draw() {
        long now = System.currentTimeMillis(); Core s = e.s; boolean idle = s.idle();
        String t = Core.clock(idle ? Math.round(s.workMin * 60000) : s.left(now));
        what.setText(s.resting() ? "Break" : "Work"); time.setText(t); time.setTextSize(t.length() > 5 ? 46 : 58);
        until.setText(idle ? "minutes" : s.running ? "until " + android.text.format.DateFormat.getTimeFormat(this).format(s.endAt) : "paused");
        play.sign = s.running ? "pause" : "play"; play.setContentDescription(s.running ? "Pause" : idle ? "Start" : "Resume"); play.paint(s.resting() ? GREEN : BLUE); play.invalidate(); ring.invalidate();
        stop.setEnabled(!idle); skip.setEnabled(!idle); workRow.setVisibility(idle ? View.VISIBLE : View.GONE);
        for (Runnable m : marks) m.run();
        boolean linked = e.link.code != null;
        linkState.setText(linked ? "Other devices: " + e.link.status.toLowerCase() : "Use one timer on your phone and computers");
        joinRow.setVisibility(linked ? View.GONE : View.VISIBLE); linkButton.setVisibility(linked ? View.VISIBLE : View.GONE); pin.setVisibility(pin.length() > 0 ? View.VISIBLE : View.GONE); note.setVisibility(note.length() > 0 ? View.VISIBLE : View.GONE);
        int n = s.today(now); done.setText((n == 0 ? "None" : n) + " done today · Stint " + BuildConfig.VERSION_NAME);
        update.setVisibility(Updater.ready != null ? View.VISIBLE : View.GONE); update.setText("Update to Stint " + Updater.ready);
    }
    @Override protected void onStart() { super.onStart(); e.screen = this::draw; e.link.wake(); e.update(); draw(); Updater.check(this, this::draw); }
    @Override protected void onStop() { super.onStop(); e.screen = null; }
}
