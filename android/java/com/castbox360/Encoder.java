package com.castbox360;

import java.nio.ByteBuffer;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/** Turns a picture into a console message. Only the strips that changed are sent, so a still screen costs almost nothing. */
final class Encoder {
    static final int WIDTH = 1280, HEIGHT = 720, STRIPS = 12, HEADER = 16 + 4 * STRIPS, STRIP_ROOM = 160 << 10;
    static final double TICKS = 12176.5 / 1e9; // console clock units per nanosecond

    static {
        System.loadLibrary("castbox");
    }

    static native int encode(ByteBuffer source, int at, int stride, int rows, int quality, ByteBuffer out, int room);

    static native long fingerprint(ByteBuffer source, int at, int stride, int rows);

    static native int bounds(ByteBuffer source, int at, int stride, int width, int rows);

    static final class Packet {
        final byte[] data = new byte[HEADER + (1 << 20)];
        int size;
    }

    private final int threads = Math.max(1, Math.min(4, Runtime.getRuntime().availableProcessors() - 2));
    private final ExecutorService pool = Executors.newFixedThreadPool(threads, r -> {
        Thread t = new Thread(() -> {
            // just below the app being watched, so that the phone itself stays smooth
            android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_DEFAULT + android.os.Process.THREAD_PRIORITY_LESS_FAVORABLE);
            r.run();
        });
        t.setDaemon(true);
        return t;
    });
    private final ByteBuffer[] out = new ByteBuffer[STRIPS];
    private final long[] seen = new long[STRIPS];
    private final int[] size = new int[STRIPS], sentQuality = new int[STRIPS], calm = new int[STRIPS];
    private int quality = 80, count;
    final int top;
    int target = 100000;       // bytes per picture
    volatile boolean late;     // the console or the network cannot follow

    Encoder(int top) {
        this.top = top;
        for (int i = 0; i < STRIPS; i++)
            out[i] = ByteBuffer.allocateDirect(STRIP_ROOM);
    }

    /** @param fresh false when the picture is the same as the last time: the strips are only refined */
    void picture(ByteBuffer source, int at, int stride, boolean fresh, long time, Packet p) throws InterruptedException {
        final AtomicInteger next = new AtomicInteger(), left = new AtomicInteger(threads);
        final Object done = new Object();
        final int q = quality;
        for (int n = 0; n < threads; n++)
            pool.execute(() -> {
                try {
                    for (int i; (i = next.getAndIncrement()) < STRIPS; )
                        size[i] = strip(source, at + i * 64 * stride, stride, Math.min(64, HEIGHT - i * 64), i, q, fresh);
                } finally {
                    synchronized (done) {
                        if (left.decrementAndGet() == 0)
                            done.notify();
                    }
                }
            });
        synchronized (done) {
            while (left.get() > 0)
                done.wait();
        }
        int total = 0, o = HEADER;
        put(p.data, 0, 'C' << 24 | 'A' << 16 | 'S' << 8 | '2');
        put(p.data, 4, WIDTH);
        put(p.data, 8, HEIGHT);
        put(p.data, 12, (int) (long) (time * TICKS));
        for (int i = 0; i < STRIPS; i++) {
            if (o + size[i] > p.data.length - 2048) { // never in practice: skip the strip, it is sent again next time
                seen[i] = size[i] = 0;
            }
            put(p.data, 16 + 4 * i, size[i]);
            out[i].clear();
            out[i].get(p.data, o, size[i]);
            o += size[i];
            total += size[i];
        }
        p.size = o;
        if (total > target || late)
            quality = Math.max(35, quality - 4);
        else if (++count % 4 == 0)
            quality = Math.min(top, quality + 1);
        late = false;
    }

    private int strip(ByteBuffer source, int at, int stride, int rows, int i, int q, boolean fresh) {
        long print = fresh ? fingerprint(source, at, stride, rows) : seen[i];
        if (print != seen[i]) {
            calm[i] = 0;
        } else if (++calm[i] != 4 || sentQuality[i] >= top) {
            return 0;
        } else {
            q = top; // it stopped moving: send it once more, sharper
        }
        int n = encode(source, at, stride, rows, q, out[i], STRIP_ROOM);
        if (n < 0)
            n = encode(source, at, stride, rows, q = 30, out[i], STRIP_ROOM);
        seen[i] = n > 0 ? print : 0;
        sentQuality[i] = q;
        return Math.max(0, n);
    }

    /** Everything is sent again next time. */
    void restart() {
        java.util.Arrays.fill(seen, 0);
    }

    @Override
    public String toString() {
        return "quality " + quality + ", " + threads + " threads";
    }

    void close() {
        pool.shutdown();
    }

    static void put(byte[] b, int at, int v) {
        b[at] = (byte) (v >> 24);
        b[at + 1] = (byte) (v >> 16);
        b[at + 2] = (byte) (v >> 8);
        b[at + 3] = (byte) v;
    }
}
