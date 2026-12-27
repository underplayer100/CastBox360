package com.castbox360;

import java.io.IOException;
import java.io.InputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.Socket;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** The connection with the console: see docs/PROTOCOL.md. */
final class Link {
    static final int PORT = 7360, LANES = 4;
    private final Socket[] lanes = new Socket[LANES];
    private int turn;
    private InputStream answers;
    float speed;  // MB/s
    int fps = 30, delay = 150;

    Link(String ip, boolean video) throws IOException {
        try {
            lanes[0] = connect(ip);
            byte[] m = new byte[8];
            Encoder.put(m, 0, 'V' << 24 | 'O' << 16 | 'I' << 8 | 'E');
            Encoder.put(m, 4, LANES);
            lanes[0].getOutputStream().write(m);
            for (int i = 1; i < LANES; i++)
                lanes[i] = connect(ip);
            answers = lanes[0].getInputStream();
            if (answer() != 9)
                throw new IOException("refused");
            test();
            if (video) // nobody touches the picture: a longer buffer hides the Wi-Fi dips
                delay = Math.max(delay, 600);
            message('D' << 24 | 'E' << 16 | 'L' << 8 | 'A', delay);
        } catch (IOException e) {
            close();
            throw e;
        }
    }

    static Socket connect(String ip) throws IOException {
        Socket s = new Socket();
        s.setTcpNoDelay(true);
        s.setSendBufferSize(1 << 18);
        s.connect(new InetSocketAddress(ip, PORT), 5000);
        s.setSoTimeout(12000);
        return s;
    }

    synchronized void send(byte[] data, int size) throws IOException {
        lanes[turn++ % LANES].getOutputStream().write(data, 0, size);
    }

    private void message(int tag, int value) throws IOException {
        byte[] m = new byte[8];
        Encoder.put(m, 0, tag);
        Encoder.put(m, 4, value);
        send(m, 8);
    }

    int answer() throws IOException {
        int r = answers.read();
        if (r < 0)
            throw new IOException("closed by the console");
        return r;
    }

    /** About one second: measures the network and picks every setting. */
    private void test() throws IOException {
        int tag = 'T' << 24 | 'E' << 16 | 'S' << 8 | 'T';
        long worst = 0, best = Long.MAX_VALUE;
        for (int i = 0; i < 12; i++) {
            long t = System.nanoTime();
            message(tag, 0);
            answer();
            worst = Math.max(worst, System.nanoTime() - t);
        }
        byte[] block = new byte[8 + 65536];
        Encoder.put(block, 0, tag);
        Encoder.put(block, 4, 65536);
        for (int pass = 0; pass < 2; pass++) {
            long t = System.nanoTime();
            for (int i = 0; i < 16; i++)
                send(block, block.length);
            for (int i = 0; i < 16; i++)
                answer();
            best = Math.min(best, System.nanoTime() - t);
        }
        speed = 16 * 65536 / 1e6f / (best / 1e9f);
        fps = speed > 2 ? 60 : 30;
        delay = (int) Math.min(400, Math.max(100, 80 + 3 * worst / 1000000));
    }

    /** Bytes that one picture may use when there is one every 'gap' nanoseconds: a 24 fps movie can be sharper than a 60 fps game. */
    int budget(long gap) {
        return (int) Math.min(170000, Math.max(30000, .8f * speed * 1e6f * gap / 1e9f));
    }

    void close() {
        for (Socket s : lanes)
            try {
                if (s != null)
                    s.close();
            } catch (IOException ignored) {
            }
    }

    // ---- looking for the console ----

    /** What the console says about itself, or null. */
    static String info(String ip, int timeout) {
        try (Socket s = new Socket()) {
            s.connect(new InetSocketAddress(ip, PORT), timeout);
            s.setSoTimeout(1500);
            s.getOutputStream().write("GET / HTTP/1.0\r\n\r\n".getBytes("US-ASCII"));
            byte[] b = new byte[1024];
            int n = 0, r;
            while (n < b.length && (r = s.getInputStream().read(b, n, b.length - n)) > 0) {
                n += r;
                String s1 = new String(b, 0, n, "US-ASCII");
                if (s1.contains("\"cast\"") && s1.contains("}"))
                    return s1;
            }
        } catch (IOException | RuntimeException ignored) {
        }
        return null;
    }

    static boolean probe(String ip, int timeout) {
        return info(ip, timeout) != null;
    }

    /** The console has two programs, one for JPEG and one for H.264: asks for one of them and waits until it is there. */
    static void mode(String ip, boolean h264) throws IOException, InterruptedException {
        boolean asked = false;
        for (long end = System.nanoTime() + 30000000000L; System.nanoTime() < end; Thread.sleep(300)) {
            String now = info(ip, 1500);
            if (now == null)
                continue;
            if (now.contains("\"h264\"") == h264)
                return;
            if (!asked)
                try (Socket s = connect(ip)) {
                    s.getOutputStream().write((h264 ? "H264" : "JPEG").getBytes("US-ASCII"));
                    asked = true;
                    s.getInputStream().read(); // closed by the console
                } catch (IOException ignored) {
                }
        }
        throw new IOException("the console did not change");
    }

    /** Tries the last address, then every address of the local networks. */
    static String find(String last) {
        if (last != null && probe(last, 1500))
            return last;
        LinkedHashSet<String> nets = new LinkedHashSet<>();
        try {
            List<NetworkInterface> all = Collections.list(NetworkInterface.getNetworkInterfaces());
            Collections.sort(all, (a, b) -> Boolean.compare(b.getName().startsWith("wlan"), a.getName().startsWith("wlan")));
            for (NetworkInterface n : all)
                for (InetAddress a : Collections.list(n.getInetAddresses()))
                    if (a instanceof Inet4Address && a.isSiteLocalAddress())
                        nets.add(a.getHostAddress().substring(0, a.getHostAddress().lastIndexOf('.') + 1));
        } catch (IOException | RuntimeException ignored) {
        }
        for (String net : nets) {
            AtomicReference<String> found = new AtomicReference<>();
            ExecutorService pool = Executors.newFixedThreadPool(48);
            List<Future<?>> jobs = new ArrayList<>();
            for (int i = 1; i < 255; i++) {
                String ip = net + i;
                jobs.add(pool.submit(() -> {
                    if (found.get() == null && probe(ip, 900))
                        found.compareAndSet(null, ip);
                }));
            }
            pool.shutdown();
            try {
                while (found.get() == null && !pool.awaitTermination(50, TimeUnit.MILLISECONDS))
                    ;
            } catch (InterruptedException e) {
                pool.shutdownNow();
                return null;
            }
            pool.shutdownNow();
            if (found.get() != null)
                return found.get();
        }
        return null;
    }
}
