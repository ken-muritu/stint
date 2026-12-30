package tech.daelus.stint;

import android.content.Context;
import android.net.wifi.WifiManager;
import android.os.Handler;
import android.os.Looper;
import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.BiConsumer;

/** The UDP socket for Lan. Sends off the main thread, hears on it. */
final class Air {
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService out = Executors.newSingleThreadExecutor();
    private final BiConsumer<String, String> heard;
    private final WifiManager.MulticastLock lock;
    private volatile DatagramSocket sock;

    Air(Context c, BiConsumer<String, String> heard) {
        this.heard = heard;
        WifiManager w = (WifiManager) c.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        lock = w == null ? null : w.createMulticastLock("stint"); if (lock != null) lock.setReferenceCounted(false);
    }
    /** Messages to everyone reach an Android phone only while this lock is held; it costs battery, so only while looking. */
    void listenToAll(boolean on) { if (lock == null) return; try { if (on) lock.acquire(); else if (lock.isHeld()) lock.release(); } catch (RuntimeException e) { /* some makers forbid it */ } }

    void open() {
        if (sock != null) return;
        try {
            DatagramSocket s = new DatagramSocket(null); s.setReuseAddress(true); s.setBroadcast(true); s.bind(new InetSocketAddress(Lan.PORT)); sock = s;
            Thread t = new Thread(() -> {
                byte[] b = new byte[5000];
                while (!s.isClosed()) try {
                    DatagramPacket p = new DatagramPacket(b, b.length); s.receive(p);
                    String text = new String(b, 0, p.getLength(), StandardCharsets.UTF_8), at = p.getAddress().getHostAddress();
                    main.post(() -> { if (sock == s) heard.accept(text, at); });
                } catch (IOException e) { if (!s.isClosed()) try { Thread.sleep(500); } catch (InterruptedException x) { return; } }
            }, "stint-air"); t.setDaemon(true); t.start();
        } catch (IOException e) { sock = null; }                 // port taken: tried again on the next tick
    }
    void close() { DatagramSocket s = sock; sock = null; if (s != null) s.close(); listenToAll(false); }

    void send(String text, String to) {
        DatagramSocket s = sock; if (s == null) return;
        byte[] b = text.getBytes(StandardCharsets.UTF_8);
        out.execute(() -> {
            try { for (InetAddress a : to != null ? Collections.singletonList(InetAddress.getByName(to)) : everyone()) try { s.send(new DatagramPacket(b, b.length, a, Lan.PORT)); } catch (IOException e) { /* the next repeat gets through */ } }
            catch (IOException e) { /* no network */ }
        });
    }
    private static List<InetAddress> everyone() throws IOException {
        List<InetAddress> all = new ArrayList<>();
        for (NetworkInterface n : Collections.list(NetworkInterface.getNetworkInterfaces())) if (n.isUp() && !n.isLoopback() && !n.isPointToPoint())
            for (InterfaceAddress a : n.getInterfaceAddresses()) if (a.getBroadcast() != null) all.add(a.getBroadcast());
        return all;
    }
}
