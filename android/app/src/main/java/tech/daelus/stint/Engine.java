package tech.daelus.stint;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import org.json.JSONException;
import org.json.JSONObject;

/** The one timer in this process: state, alarm, notifications and links. Main thread only. */
final class Engine implements Lan.Host {
    private static Engine one;
    static Engine get(Context c) { if (one == null) one = new Engine(c.getApplicationContext()); return one; }

    final Context app;
    final Core s = new Core();
    final Link link;                               // through a server of your own
    final Lan lan;                                 // over the same Wi-Fi
    private final Air air;
    boolean follow, loud;                          // follow linked devices in the background; ring in silent mode
    private String lastMode = "idle";
    private boolean lastRunning;
    private long lastEnd;
    Runnable screen;                               // the open activity, if any
    private final SharedPreferences store;
    private final Handler main = new Handler(Looper.getMainLooper());
    /** Calls into Android go through here, in order: on a busy phone one can take seconds, and the screen must not wait for it. */
    final Handler sys;
    private final Runnable beat = () -> step(false);
    final NotificationManager notes;

    private Engine(Context c) {
        // Kept where it can be read before the first unlock after a restart, so an alarm still rings then.
        android.os.HandlerThread t = new android.os.HandlerThread("system"); t.start(); sys = new Handler(t.getLooper());
        app = c; Context d = c.isDeviceProtectedStorage() ? c : c.createDeviceProtectedStorageContext();
        if (c.getSystemService(android.os.UserManager.class).isUserUnlocked()) d.moveSharedPreferencesFrom(c, "stint");
        store = d.getSharedPreferences("stint", 0); notes = c.getSystemService(NotificationManager.class);
        try { s.read(new JSONObject(store.getString("state", "{}"))); } catch (JSONException e) { /* start fresh */ }
        channel("run", "Running timer", NotificationManager.IMPORTANCE_LOW, true);
        channel("done", "Time is up", NotificationManager.IMPORTANCE_HIGH, true);
        channel("quiet", "Time is up, no sound", NotificationManager.IMPORTANCE_HIGH, false);
        loudChannel();
        channel("link", "Linked devices", NotificationManager.IMPORTANCE_MIN, false);
        channel("update", "Updates", NotificationManager.IMPORTANCE_LOW, false);
        follow = store.getBoolean("follow", true); loud = store.getBoolean("loud", false);
        remember();
        link = new Link(this); link.pending = store.getLong("pending", -1); link.server = store.getString("server", "");
        JSONObject memo = new JSONObject(); try { memo = new JSONObject(store.getString("lan", "{}")); } catch (JSONException e) { /* start fresh */ }
        lan = new Lan(this, name(c), memo); air = new Air(c, lan::receive);
        String code = store.getString("code", null);
        if (code != null && !link.server.isEmpty()) link.start(code);
    }
    private static String name(Context c) {
        String n = android.provider.Settings.Global.getString(c.getContentResolver(), "device_name");
        return n == null || n.isEmpty() ? android.os.Build.MODEL : n;
    }
    private void loudChannel() {
        NotificationChannel ch = new NotificationChannel("loud", "Time is up, also in silent mode", NotificationManager.IMPORTANCE_HIGH);
        ch.enableVibration(true); ch.setBypassDnd(true);
        ch.setSound(android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_NOTIFICATION), new android.media.AudioAttributes.Builder().setUsage(android.media.AudioAttributes.USAGE_ALARM).build());
        notes.createNotificationChannel(ch);
    }
    private void channel(String id, String name, int level, boolean sound) {
        NotificationChannel ch = new NotificationChannel(id, name, level);
        ch.enableVibration(level >= NotificationManager.IMPORTANCE_HIGH);
        if (!sound) ch.setSound(null, null);
        notes.createNotificationChannel(ch);
    }
    void saveLink() { store.edit().putString("server", link == null ? store.getString("server", "") : link.server).putString("code", link == null ? store.getString("code", null) : link.code).putLong("pending", link == null ? -1 : link.pending).apply(); }
    void save() { store.edit().putString("state", s.save().toString()).putLong("boot", System.currentTimeMillis() - SystemClock.elapsedRealtime()).apply(); remember(); }
    void options() { store.edit().putBoolean("follow", follow).putBoolean("loud", loud).apply(); update(); }
    private void remember() { lastMode = s.mode; lastRunning = s.running; lastEnd = s.endAt; }

    // ---- Lan.Host
    @Override public Core state() { return s; }
    @Override public void send(String text, String to) { if (air != null) air.send(text, to); }
    @Override public void save(JSONObject memo) { store.edit().putString("lan", memo.toString()).apply(); }
    @Override public long now() { return System.currentTimeMillis(); }

    boolean linked() { return lan.key != null || link.code != null; }
    /** The clock was set by hand: a running block keeps its length. */
    void clockSet() {
        long boot = System.currentTimeMillis() - SystemClock.elapsedRealtime(), shift = boot - store.getLong("boot", boot);
        if (s.running && Math.abs(shift) > 1500) s.endAt += shift;
        save(); update();
    }
    /** Android has been told not to let Stint make itself heard. */
    boolean muted() {
        NotificationChannel ch = notes.getNotificationChannel(loud ? "loud" : s.sound ? "done" : "quiet");
        return !notes.areNotificationsEnabled() || ch != null && ch.getImportance() == NotificationManager.IMPORTANCE_NONE;
    }
    private final Runnable pulse = this::pulse;
    private void pulse() {
        main.removeCallbacks(pulse);
        boolean on = screen != null || lan.key != null && (!s.idle() || follow);
        if (!on) { air.close(); return; }
        air.open(); air.listenToAll(screen != null); lan.tick();
        main.postDelayed(pulse, screen != null || lan.pair != null ? 1000 : SystemClock.elapsedRealtime() < fast ? 1000 : 15000);
    }
    private long fast;                             // tick every second until then: a change is being repeated
    void visible(Runnable r) { screen = r; lan.look(r != null); if (r != null) { link.wake(); lan.wake(); } pulse(); }
    private void tell(long at) { link.changed(at); lan.changed(at); fast = SystemClock.elapsedRealtime() + 4000; }

    void act(Runnable change) { change.run(); save(); pulse(); tell(System.currentTimeMillis()); sys.post(() -> notes.cancel(2)); update(); }
    /** Another device changed the timer. If it only moved on a moment before this one would have, ring here too. */
    @Override public void applied() {
        boolean ended = lastRunning && System.currentTimeMillis() >= lastEnd - 3000 && !s.idle() && !s.mode.equals(lastMode);
        save(); if (ended) alert(s.resting()); update();
    }
    @Override public void changed() { if (screen != null) screen.run(); }

    void update() { step(true); }
    /** Moves the timer on. The alarm and the service are set again only when something changed: each is a call Android may take seconds to answer. */
    private void step(boolean changed) {
        main.removeCallbacks(beat);
        long now = System.currentTimeMillis(), due = s.endAt;
        String event = s.tick(now);
        if (event != null) { save(); tell(due); if (!event.equals("expired")) alert(event.equals("break")); }
        if (changed || event != null) schedule();
        changed(); if (changed || event != null) pulse();
        long left = s.left(System.currentTimeMillis());
        if (s.running) main.postDelayed(beat, (screen != null ? left % 1000 : left) + 5);
    }
    private void schedule() {
        boolean on = s.running, stay = !s.idle() || follow && linked(); long at = s.endAt;
        sys.post(() -> {
            AlarmManager am = app.getSystemService(AlarmManager.class);
            PendingIntent end = signal("end");
            if (on) try { am.setAlarmClock(new AlarmManager.AlarmClockInfo(at, open()), end); } catch (SecurityException e) { am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, end); }
            else am.cancel(end);
            Intent run = new Intent(app, TimerService.class);
            if (!stay) app.stopService(run);
            else try { app.startForegroundService(run); } catch (IllegalStateException e) { notes.notify(1, running()); }     // in the background the plain notification still shows
        });
    }
    PendingIntent open() { return PendingIntent.getActivity(app, 0, new Intent(app, MainActivity.class), PendingIntent.FLAG_IMMUTABLE); }
    PendingIntent signal(String what) { return PendingIntent.getBroadcast(app, 0, new Intent(app, Signals.class).setAction(what), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT); }

    Notification running() {
        if (s.idle()) return new Notification.Builder(app, "link").setSmallIcon(R.drawable.ic_note).setContentIntent(open()).setOngoing(true).setShowWhen(false).setContentTitle("Linked, ready").setContentText("Starts and stops with your other devices").build();
        Notification.Builder b = new Notification.Builder(app, "run").setSmallIcon(R.drawable.ic_note).setContentIntent(open()).setOngoing(true).setOnlyAlertOnce(true)
            .setColor(s.resting() ? 0xFF30D158 : 0xFF0A84FF).setCategory(Notification.CATEGORY_STOPWATCH).setVisibility(Notification.VISIBILITY_PUBLIC)
            .setContentTitle(s.resting() ? "Break" : "Work");
        if (s.running) b.setUsesChronometer(true).setChronometerCountDown(true).setShowWhen(true).setWhen(s.endAt).setContentText("until " + android.text.format.DateFormat.getTimeFormat(app).format(s.endAt));
        else b.setShowWhen(false).setContentText("Paused, " + Core.clock(s.leftMs) + " left");
        for (String[] a : new String[][] {{"toggle", s.running ? "Pause" : "Resume"}, {"skip", "Skip"}, {"stop", "Stop"}}) b.addAction(new Notification.Action.Builder(null, a[1], signal(a[0])).build());
        return b.build();
    }
    private void alert(boolean rest) {
        String next = rest ? "Take " + num(s.breakMin) + " minutes." : "Next: " + num(s.workMin) + " minutes of work.";
        String sound = loud ? "loud" : s.sound ? "done" : "quiet", then = s.running ? next : next + " Press play when ready.";
        sys.post(() -> notes.notify(2, new Notification.Builder(app, sound).setSmallIcon(R.drawable.ic_note).setColor(rest ? 0xFF30D158 : 0xFF0A84FF).setContentIntent(open()).setAutoCancel(true)
            .setCategory(Notification.CATEGORY_ALARM).setContentTitle(rest ? "Work block done" : "Break over").setContentText(then).build()));
    }
    static String num(double m) { return m == Math.rint(m) ? String.valueOf((long) m) : String.valueOf(m); }
}
