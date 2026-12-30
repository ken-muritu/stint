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
import org.json.JSONException;
import org.json.JSONObject;

/** The one timer in this process: state, alarm, notifications and link. Main thread only. */
final class Engine {
    private static Engine one;
    static Engine get(Context c) { if (one == null) one = new Engine(c.getApplicationContext()); return one; }

    final Context app;
    final Core s = new Core();
    final Link link;
    Runnable screen;                               // the open activity, if any
    private final SharedPreferences store;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable beat = this::update;
    final NotificationManager notes;

    private Engine(Context c) {
        app = c; store = c.getSharedPreferences("stint", 0); notes = c.getSystemService(NotificationManager.class);
        try { s.read(new JSONObject(store.getString("state", "{}"))); } catch (JSONException e) { /* start fresh */ }
        channel("run", "Running timer", NotificationManager.IMPORTANCE_LOW, true);
        channel("done", "Time is up", NotificationManager.IMPORTANCE_HIGH, true);
        channel("quiet", "Time is up, no sound", NotificationManager.IMPORTANCE_HIGH, false);
        channel("update", "Updates", NotificationManager.IMPORTANCE_LOW, false);
        link = new Link(this); link.pending = store.getLong("pending", -1);
        String code = store.getString("code", null);
        if (code != null) link.start(code);
    }
    private void channel(String id, String name, int level, boolean sound) {
        NotificationChannel ch = new NotificationChannel(id, name, level);
        ch.enableVibration(level >= NotificationManager.IMPORTANCE_HIGH);
        if (!sound) ch.setSound(null, null);
        notes.createNotificationChannel(ch);
    }
    void saveLink() { store.edit().putString("code", link == null ? store.getString("code", null) : link.code).putLong("pending", link == null ? -1 : link.pending).apply(); }
    void save() { store.edit().putString("state", s.save().toString()).apply(); }

    void act(Runnable change) { change.run(); save(); link.changed(System.currentTimeMillis()); notes.cancel(2); update(); }
    void applied() { save(); update(); }
    void changed() { if (screen != null) screen.run(); }

    void update() {
        main.removeCallbacks(beat);
        long now = System.currentTimeMillis(), due = s.endAt;
        String event = s.tick(now);
        if (event != null) { save(); link.changed(due); if (!event.equals("expired")) alert(event.equals("break")); }
        AlarmManager am = app.getSystemService(AlarmManager.class);
        PendingIntent end = signal("end");
        if (s.running) try { am.setAlarmClock(new AlarmManager.AlarmClockInfo(s.endAt, open()), end); } catch (SecurityException e) { am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, s.endAt, end); }
        else am.cancel(end);
        Intent run = new Intent(app, TimerService.class);
        if (s.idle()) app.stopService(run);
        else try { app.startForegroundService(run); } catch (IllegalStateException e) { notes.notify(1, running()); }     // in the background the plain notification still shows
        changed();
        if (s.running) main.postDelayed(beat, s.left(System.currentTimeMillis()) % 1000 + 5);
    }
    PendingIntent open() { return PendingIntent.getActivity(app, 0, new Intent(app, MainActivity.class), PendingIntent.FLAG_IMMUTABLE); }
    PendingIntent signal(String what) { return PendingIntent.getBroadcast(app, 0, new Intent(app, Signals.class).setAction(what), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT); }

    Notification running() {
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
        notes.notify(2, new Notification.Builder(app, s.sound ? "done" : "quiet").setSmallIcon(R.drawable.ic_note).setColor(rest ? 0xFF30D158 : 0xFF0A84FF).setContentIntent(open()).setAutoCancel(true)
            .setCategory(Notification.CATEGORY_ALARM).setContentTitle(rest ? "Work block done" : "Break over").setContentText(s.running ? next : next + " Press play when ready.").build());
    }
    static String num(double m) { return m == Math.rint(m) ? String.valueOf((long) m) : String.valueOf(m); }
}
