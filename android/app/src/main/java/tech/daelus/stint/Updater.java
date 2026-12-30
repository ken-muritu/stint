package tech.daelus.stint;

import android.app.Notification;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** New versions come from Stint's GitHub releases. Android only accepts one signed with the same key. */
final class Updater {
    private static final String LATEST = "https://github.com/ken-muritu/stint/releases/latest";
    static String ready;                           // version downloaded and waiting
    private static boolean busy;

    static void plan(Context c) {
        JobScheduler js = c.getSystemService(JobScheduler.class);
        if (js.getPendingJob(1) == null) js.schedule(new JobInfo.Builder(1, new ComponentName(c, UpdateJob.class)).setPeriodic(12 * 3_600_000L).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true).build());
    }
    private static int code(String v) { int n = 0; for (String p : v.split("\\.")) n = n * 100 + Integer.parseInt(p); return n; }
    private static File file(Context c) { return new File(c.getCacheDir(), "stint.apk"); }

    static void check(Context c, Runnable then) {
        Handler main = new Handler(Looper.getMainLooper());
        if (busy || ready != null) { main.post(then); return; }
        busy = true;
        new Thread(() -> {
            String found = null;
            try {
                HttpURLConnection h = (HttpURLConnection) new URL(LATEST).openConnection();
                h.setInstanceFollowRedirects(false); h.setConnectTimeout(10000); h.setReadTimeout(10000);
                String to = h.getHeaderField("Location"); h.disconnect();
                String v = to == null ? "" : to.substring(to.lastIndexOf('/') + 1).replaceFirst("^v", "");
                if (v.matches("\\d+\\.\\d+\\.\\d+") && code(v) > code(BuildConfig.VERSION_NAME)) {
                    HttpURLConnection d = (HttpURLConnection) new URL("https://github.com/ken-muritu/stint/releases/download/v" + v + "/stint.apk").openConnection();
                    d.setConnectTimeout(10000); d.setReadTimeout(20000);
                    File part = new File(c.getCacheDir(), "part");
                    try (InputStream in = d.getInputStream(); OutputStream out = new FileOutputStream(part)) { copy(in, out); }
                    if (d.getContentLengthLong() == part.length() && part.renameTo(file(c))) found = v;
                }
            } catch (IOException | NumberFormatException e) { /* offline or no such file: try again later */ }
            String v = found;
            main.post(() -> { busy = false; ready = v; then.run(); });
        }).start();
    }
    private static void copy(InputStream in, OutputStream out) throws IOException { byte[] b = new byte[65536]; for (int n; (n = in.read(b)) > 0; ) out.write(b, 0, n); }

    static void tell(Context c) {
        if (ready == null) return;
        Engine e = Engine.get(c);
        if (Build.VERSION.SDK_INT >= 31 && e.s.idle()) install(c);       // newer phones may update quietly
        else e.notes.notify(3, new Notification.Builder(c, "update").setSmallIcon(R.drawable.ic_note).setContentTitle("Stint " + ready + " is ready").setContentText("Open Stint to update.").setContentIntent(e.open()).setAutoCancel(true).build());
    }
    static void install(Context c) {
        try {
            PackageInstaller pi = c.getPackageManager().getPackageInstaller();
            PackageInstaller.SessionParams p = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            p.setAppPackageName(c.getPackageName());
            if (Build.VERSION.SDK_INT >= 31) p.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
            int id = pi.createSession(p);
            try (PackageInstaller.Session s = pi.openSession(id)) {
                try (InputStream in = new FileInputStream(file(c)); OutputStream out = s.openWrite("stint", 0, file(c).length())) { copy(in, out); s.fsync(out); }
                int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
                s.commit(PendingIntent.getBroadcast(c, 1, new Intent(c, Signals.class).setAction("install"), flags).getIntentSender());
            }
        } catch (IOException | RuntimeException e) { ready = null; }
    }
    @SuppressWarnings("deprecation")
    static void answer(Context c, Intent i) {
        if (i.getIntExtra(PackageInstaller.EXTRA_STATUS, 1) != PackageInstaller.STATUS_PENDING_USER_ACTION) return;
        Intent ask = i.getParcelableExtra(Intent.EXTRA_INTENT);
        if (ask != null && Engine.get(c).screen != null) c.startActivity(ask.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }
}
