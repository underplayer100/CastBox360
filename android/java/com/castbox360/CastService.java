package com.castbox360;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.AudioManager;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.DisplayMetrics;
import android.view.Display;
import android.view.Surface;

import java.io.IOException;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** The cast itself. It keeps running while the user is in another app. */
public final class CastService extends Service {
    static final String STOP = "stop", RESULT = "result", DATA = "data", IP = "ip", SOUND = "sound",
            OPEN = "open", TOGGLE = "toggle", SEEK = "seek", SUBTITLES = "subtitles", CODEC = "codec";
    static final int AUTO = 0, FORCE_H264 = 1, FORCE_JPEG = 2;
    // read by the screen of the app
    static volatile boolean running, single; // single: one video instead of the whole phone
    static volatile int message, fps;
    static volatile boolean subtitles; // chosen in the app
    static volatile float speed;

    private volatile boolean active;
    private volatile Uri source;
    private Player player; // main thread only
    private MediaProjection projection;
    private Link link;
    private H264 film; // instead of the link, when the picture is sent in H.264
    private HandlerThread events;
    private PowerManager.WakeLock screenOn;
    private WifiManager.WifiLock wifi;

    @Override
    public IBinder onBind(Intent i) {
        return null;
    }

    boolean active() {
        return active;
    }

    @Override
    public int onStartCommand(Intent i, int flags, int id) {
        if (i == null || STOP.equals(i.getAction())) {
            finish(R.string.ended);
            return START_NOT_STICKY;
        }
        if (running) {
            if (player != null && OPEN.equals(i.getAction()))
                player.open(source = i.getData());
            else if (player != null && TOGGLE.equals(i.getAction()))
                player.toggle();
            else if (player != null && SEEK.equals(i.getAction()))
                player.seek(i.getIntExtra(SEEK, 10));
            else if (player != null && SUBTITLES.equals(i.getAction()))
                player.subtitles();
            return START_NOT_STICKY;
        }
        if (i.getAction() != null) { // a button of an old cast
            stopSelf();
            return START_NOT_STICKY;
        }
        source = i.getData();
        single = source != null;
        Intent data = i.getParcelableExtra(DATA);
        running = active = true;
        fps = 0;
        message = R.string.searching;
        if (Build.VERSION.SDK_INT >= 29)
            startForeground(1, notification(), data != null ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
                    : ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        else
            startForeground(1, notification());
        events = new HandlerThread("events");
        events.start();
        if (data != null) try {
            projection = ((MediaProjectionManager) getSystemService(MEDIA_PROJECTION_SERVICE)).getMediaProjection(i.getIntExtra(RESULT, Activity.RESULT_CANCELED), data);
            projection.registerCallback(new Ended(this), new Handler(events.getLooper()));
        } catch (RuntimeException e) {
            finish(R.string.refused);
            return START_NOT_STICKY;
        }
        String ip = i.getStringExtra(IP);
        boolean sound = data != null && i.getBooleanExtra(SOUND, true) && Build.VERSION.SDK_INT >= 29;
        int codec = i.getIntExtra(CODEC, AUTO);
        new Thread(() -> cast(ip, sound, codec), "cast").start();
        return START_NOT_STICKY;
    }

    /** The user stopped the capture from Android itself. */
    private static final class Ended extends MediaProjection.Callback {
        private final CastService cast;

        Ended(CastService cast) {
            this.cast = cast;
        }

        @Override
        public void onStop() {
            cast.finish(R.string.ended);
        }
    }

    private Notification notification() {
        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel c = new NotificationChannel("cast", getString(R.string.channel), NotificationManager.IMPORTANCE_LOW);
            ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).createNotificationChannel(c);
            b = new Notification.Builder(this, "cast");
        } else {
            b = new Notification.Builder(this).setPriority(Notification.PRIORITY_LOW);
        }
        int f = Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0;
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), f);
        PendingIntent stop = PendingIntent.getService(this, 1, new Intent(this, CastService.class).setAction(STOP), f);
        return b.setSmallIcon(R.drawable.tv).setContentTitle(getString(R.string.channel)).setContentText("CastBox360").setOngoing(true)
                .setContentIntent(open).addAction(new Notification.Action.Builder(R.drawable.tv, getString(R.string.stop), stop).build())
                .build();
    }

    // ---- the cast ----

    private void cast(String ip, boolean sound, int codec) {
        int why = R.string.not_found;
        try {
            SharedPreferences p = getSharedPreferences("cast", MODE_PRIVATE);
            if (ip == null || ip.isEmpty())
                ip = Link.find(p.getString(IP, null));
            if (ip == null || !active)
                return;
            message = R.string.testing;
            String console = Link.info(ip, 3000);
            // automatic: H.264 for a video (lighter and finer), JPEG for the whole phone (it arrives sooner)
            Matcher v = Pattern.compile("\"cast\":(\\d+)").matcher(console == null ? "" : console);
            boolean h264 = v.find() && Integer.parseInt(v.group(1)) >= 6 && (codec == FORCE_H264 || codec == AUTO && single);
            if (console != null && console.contains("\"h264\"")) // it is still in the other program
                Link.mode(ip, false);
            Link l = new Link(ip, single);
            H264 f = null;
            if (h264) {
                l.close(); // it has measured the network
                Link.mode(ip, true);
                f = new H264(ip, l.speed, single ? 1000 : 400);
            }
            synchronized (this) {
                link = l;
                film = f;
            }
            H264 to = f;
            why = R.string.lost;
            p.edit().putString(IP, ip).apply();
            speed = l.speed;
            stayAwake();
            if (sound) {
                mute(this);
                new Thread(() -> {
                    android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_AUDIO);
                    try {
                        Sound.run(projection, l, to, this, single);
                    } catch (IOException e) {
                        finish(R.string.lost);
                    } catch (RuntimeException e) { // refused by the phone: at least keep its own sound
                        unmute(this);
                    }
                }, "sound").start();
            }
            message = R.string.casting;
            if (f != null)
                film(f);
            else
                pictures(l);
        } catch (IOException | InterruptedException | RuntimeException e) {
            android.util.Log.w("CastBox360", "stopped", e);
        } finally {
            finish(why);
        }
    }

    private final Object fresh = new Object();
    private int waiting; // pictures announced by the screen and not read yet

    private ImageReader reader(int width) {
        ImageReader r = ImageReader.newInstance(width, Encoder.HEIGHT, PixelFormat.RGBA_8888, 3);
        r.setOnImageAvailableListener(x -> {
            synchronized (fresh) {
                waiting++;
                fresh.notify();
            }
        }, new Handler(events.getLooper()));
        return r;
    }

    /** The screen that goes to the TV: a copy of the phone, or an invisible one with only the video. */
    private VirtualDisplay screen(Surface to) {
        if (source == null)
            return projection.createVirtualDisplay("CastBox360", Encoder.WIDTH, Encoder.HEIGHT, 320, DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, to, null, null);
        VirtualDisplay screen = ((DisplayManager) getSystemService(DISPLAY_SERVICE)).createVirtualDisplay("CastBox360", Encoder.WIDTH, Encoder.HEIGHT, 160, to,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_PRESENTATION | DisplayManager.VIRTUAL_DISPLAY_FLAG_OWN_CONTENT_ONLY);
        main.post(() -> {
            try {
                player = new Player(this, screen.getDisplay());
                player.show();
                player.open(source);
            } catch (RuntimeException e) { // no WebView on this phone...
                android.util.Log.w("CastBox360", "player", e);
                finish(R.string.bad_video);
            }
        });
        return screen;
    }

    private void release(VirtualDisplay screen) {
        if (source != null)
            main.post(() -> {
                closePlayer();
                screen.release();
            });
        else
            screen.release();
    }

    /** H.264: the screen is drawn straight into the encoder of the phone. */
    private void film(H264 f) throws IOException {
        VirtualDisplay screen = screen(f.surface);
        try {
            int shown = 0;
            long since = System.nanoTime();
            while (active) {
                shown += f.work();
                long now = System.nanoTime();
                if (now - since > 1000000000L) {
                    fps = Math.round(shown * 1e9f / (now - since));
                    shown = 0;
                    since = now;
                }
            }
        } finally {
            release(screen);
            f.release();
        }
    }

    private void pictures(Link l) throws InterruptedException {
        ArrayBlockingQueue<Encoder.Packet> ready = new ArrayBlockingQueue<>(1), empty = new ArrayBlockingQueue<>(3);
        for (int i = 0; i < 3; i++)
            empty.add(new Encoder.Packet());
        Encoder encoder = new Encoder(90);
        new Thread(() -> sender(l, encoder, ready, empty), "network").start();

        Display display = ((DisplayManager) getSystemService(DISPLAY_SERVICE)).getDisplay(Display.DEFAULT_DISPLAY);
        DisplayMetrics m = new DisplayMetrics();
        ImageReader reader = reader(Encoder.WIDTH);
        VirtualDisplay screen = screen(reader.getSurface());
        Image image = null;
        Framing framing = new Framing();
        long last = 0, cost = 0, lastFresh = 0, gap = 33000000;
        int count = 0;
        try {
            while (active) {
                synchronized (fresh) {
                    if (waiting == 0)
                        fresh.wait(80);
                    waiting = 0;
                }
                // slow phones: a steady 30 pictures per second is nicer than an irregular 45
                long now = System.nanoTime(), period = 1000000000L / (cost > 13000000 ? 30 : l.fps), early = last + period - now;
                if (early > 3000000)
                    Thread.sleep(early / 1000000);
                Image next = reader.acquireLatestImage();
                now = System.nanoTime();
                if (next != null) {
                    if (image != null)
                        image.close();
                    image = next;
                } else if (image == null || now - last < 80000000) {
                    continue;
                }
                last = now;
                if (next != null) {
                    gap += (Math.max(16000000, Math.min(80000000, now - lastFresh)) - gap) / 8;
                    lastFresh = now;
                    encoder.target = l.budget(gap);
                }
                Image.Plane plane = image.getPlanes()[0];
                if (next != null && source == null) {
                    display.getRealMetrics(m);
                    int width = framing.look(plane.getBuffer(), plane.getRowStride(), m.widthPixels, m.heightPixels, now);
                    if (width != reader.getWidth()) { // see Framing: the picture gets bigger or smaller on the TV
                        ImageReader old = reader;
                        reader = reader(width);
                        screen.resize(width, Encoder.HEIGHT, 320);
                        screen.setSurface(reader.getSurface());
                        image.close();
                        image = null;
                        old.close();
                        continue;
                    }
                }
                Encoder.Packet p = empty.take();
                encoder.picture(plane.getBuffer(), framing.offset * 4, plane.getRowStride(), next != null, now, p);
                if (next != null)
                    cost += (System.nanoTime() - now - cost) / 16;
                if (++count % 120 == 0 && android.util.Log.isLoggable("CastBox360", android.util.Log.DEBUG)) // adb shell setprop log.tag.CastBox360 DEBUG
                    android.util.Log.d("CastBox360", "encode " + cost / 100000 / 10f + " ms, " + p.size / 1000 + " KB, " + encoder + ", width " + reader.getWidth());
                while (active && !ready.offer(p, 200, TimeUnit.MILLISECONDS))
                    encoder.late = true;
            }
        } finally {
            release(screen);
            if (image != null)
                image.close();
            reader.close();
            encoder.close();
        }
    }

    private void sender(Link l, Encoder encoder, ArrayBlockingQueue<Encoder.Packet> ready, ArrayBlockingQueue<Encoder.Packet> empty) {
        int pending = 0, shown = 0;
        long since = System.nanoTime();
        try {
            while (active) {
                Encoder.Packet p = ready.poll(200, TimeUnit.MILLISECONDS);
                if (p == null)
                    continue;
                l.send(p.data, p.size);
                empty.put(p);
                shown++;
                for (pending++; pending >= 4; pending--)
                    if (l.answer() == 3)
                        encoder.late = true;
                long now = System.nanoTime();
                if (now - since > 1000000000L) {
                    fps = Math.round(shown * 1e9f / (now - since));
                    shown = 0;
                    since = now;
                }
            }
        } catch (IOException e) {
            finish(R.string.ended); // B on the controller, or the network went away
        } catch (InterruptedException ignored) {
        }
    }

    private final Handler main = new Handler(android.os.Looper.getMainLooper());

    private void closePlayer() {
        if (player == null)
            return;
        player.close();
        player.dismiss();
        player = null;
    }

    /** Can be called from any thread, several times. */
    void finish(int why) {
        synchronized (this) {
            if (active) {
                active = false;
                message = why;
            }
            if (link != null)
                link.close();
            if (film != null)
                film.close();
            link = null;
            film = null;
        }
        stopSelf();
    }

    @Override
    public void onDestroy() {
        finish(R.string.ended);
        closePlayer();
        unmute(this);
        if (projection != null)
            projection.stop();
        if (events != null)
            events.quitSafely();
        if (screenOn != null && screenOn.isHeld())
            screenOn.release();
        if (wifi != null && wifi.isHeld())
            wifi.release();
        running = false;
    }

    /** The phone screen may dim to save the battery, but it must not turn off: the TV shows what it shows. With a single video, it may. */
    @SuppressWarnings("deprecation")
    private void stayAwake() {
        screenOn = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(
                single ? PowerManager.PARTIAL_WAKE_LOCK : PowerManager.SCREEN_DIM_WAKE_LOCK, "castbox360:cast");
        screenOn.acquire(6 * 3600 * 1000L);
        wifi = ((WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE)).createWifiLock(
                Build.VERSION.SDK_INT >= 34 ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY : WifiManager.WIFI_MODE_FULL_HIGH_PERF, "castbox360");
        wifi.acquire();
    }

    // The capture happens before the volume, so the phone can be silent. The old volume is saved: it comes back even after a crash.
    static void mute(Context c) {
        AudioManager a = (AudioManager) c.getSystemService(AUDIO_SERVICE);
        int v = a.getStreamVolume(AudioManager.STREAM_MUSIC);
        if (v == 0)
            return;
        c.getSharedPreferences("cast", MODE_PRIVATE).edit().putInt("volume", v).commit();
        try {
            a.setStreamVolume(AudioManager.STREAM_MUSIC, 0, 0);
        } catch (SecurityException ignored) {
        }
    }

    static void unmute(Context c) {
        SharedPreferences p = c.getSharedPreferences("cast", MODE_PRIVATE);
        int v = p.getInt("volume", 0);
        if (v == 0)
            return;
        p.edit().remove("volume").commit();
        try {
            ((AudioManager) c.getSystemService(AUDIO_SERVICE)).setStreamVolume(AudioManager.STREAM_MUSIC, v, 0);
        } catch (SecurityException ignored) {
        }
    }
}
