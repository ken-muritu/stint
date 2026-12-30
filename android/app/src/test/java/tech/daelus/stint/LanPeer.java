package tech.daelus.stint;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.Scanner;
import org.json.JSONObject;

/** The Android linking code as a plain program, for linux/test_lan.py: LanPeer own-address other-address */
public class LanPeer {
    static Lan lan; static final Core s = new Core();
    static void say() {
        if (lan == null) return;
        System.out.println(Lan.obj("key", lan.key == null ? JSONObject.NULL : lan.key, "pair", lan.pair == null ? JSONObject.NULL : Lan.obj("phase", lan.pair.phase, "digits", lan.pair.digits), "mode", s.mode, "running", s.running, "left", s.left(System.currentTimeMillis()), "near", new org.json.JSONArray(lan.near.keySet())));
    }
    public static void main(String[] a) throws Exception {
        DatagramSocket sock = new DatagramSocket(new InetSocketAddress(a[0], Lan.PORT));
        lan = new Lan(new Lan.Host() {
            public void send(String t, String to) { try { byte[] b = t.getBytes(StandardCharsets.UTF_8); sock.send(new DatagramPacket(b, b.length, InetAddress.getByName(to == null ? a[1] : to), Lan.PORT)); } catch (java.io.IOException e) { } }
            public Core state() { return s; } public void applied() { say(); } public void changed() { say(); } public void save(JSONObject m) { } public long now() { return System.currentTimeMillis(); }
        }, "Java ü", new JSONObject());
        Thread in = new Thread(() -> { Scanner sc = new Scanner(System.in); while (sc.hasNext()) { String c = sc.next(); synchronized (s) { if (c.equals("yes")) lan.confirm(); else if (c.equals("ask")) lan.ask(lan.near.keySet().iterator().next()); else if (c.equals("toggle")) { s.toggle(System.currentTimeMillis()); lan.changed(System.currentTimeMillis()); } say(); } } }); in.setDaemon(true); in.start();
        Thread beat = new Thread(() -> { while (true) { synchronized (s) { lan.tick(); } try { Thread.sleep(200); } catch (InterruptedException e) { return; } } }); beat.setDaemon(true); beat.start();
        synchronized (s) { lan.look(true); }
        byte[] b = new byte[5000];
        while (true) { DatagramPacket p = new DatagramPacket(b, b.length); sock.receive(p); synchronized (s) { lan.receive(new String(b, 0, p.getLength(), StandardCharsets.UTF_8), p.getAddress().getHostAddress()); } }
    }
}
