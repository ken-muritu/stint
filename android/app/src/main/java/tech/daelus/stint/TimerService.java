package tech.daelus.stint;

import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

/** Keeps the timer and its notification alive while a block is on. */
public final class TimerService extends Service {
    @Override public IBinder onBind(Intent i) { return null; }
    @Override public int onStartCommand(Intent i, int f, int id) {
        Engine e = Engine.get(this);
        boolean over = e.s.idle() && !(e.follow && e.linked());
        e.sys.post(() -> {
            if (Build.VERSION.SDK_INT >= 34) startForeground(1, e.running(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE); else startForeground(1, e.running());
            if (over) { stopForeground(STOP_FOREGROUND_REMOVE); stopSelf(id); }
        });
        if (!over && i == null) e.update();             // brought back by Android
        return START_STICKY;
    }
}
