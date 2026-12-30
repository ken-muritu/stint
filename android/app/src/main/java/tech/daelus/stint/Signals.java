package tech.daelus.stint;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** The alarm, the notification buttons, restarts and the installer's answer. */
public final class Signals extends BroadcastReceiver {
    @Override public void onReceive(Context c, Intent i) {
        Engine e = Engine.get(c);
        long now = System.currentTimeMillis();
        switch (String.valueOf(i.getAction())) {
            case "toggle": e.act(() -> e.s.toggle(now)); break;
            case "skip": e.act(() -> e.s.skip(now)); break;
            case "stop": e.act(e.s::stop); break;
            case "install": Updater.answer(c, i); break;
            case Intent.ACTION_TIME_CHANGED: e.clockSet(); break;
            default: Updater.plan(c); e.update();
        }
        PendingResult r = goAsync(); e.sys.post(r::finish);      // Android keeps Stint awake until the alarm is set
    }
}
