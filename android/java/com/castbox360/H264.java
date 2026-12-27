package com.castbox360;

import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaFormat;
import android.os.Bundle;
import android.view.Surface;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.Socket;
import java.nio.ByteBuffer;

/** H.264 cast: the video chip of the phone compresses the picture, the graphics chip of the console decodes it. */
final class H264 {
    private static final byte[] SILENCE = new byte[3840]; // 20 ms
    final Surface surface; // what is drawn here goes to the TV
    private final MediaCodec encoder;
    private final MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
    private final Socket socket;
    private final long delay, start; // milliseconds
    private final int fps;
    private int bitrate;
    private final int most;
    private boolean header;
    private ByteArrayOutputStream held = new ByteArrayOutputStream();
    private long samples, lastPicture = -1, writing, since, calmSince;
    private double lag; // how late the clock of the sound is

    H264(String ip, float speed, int delay) throws IOException {
        this.delay = delay;
        most = (int) Math.max(1.5e6f, Math.min(8e6f, speed * 8e6f * .7f));
        MediaCodec c = MediaCodec.createEncoderByType("video/avc");
        fps = speed > 1 && fast(c) ? 60 : 30;
        bitrate = Math.min(most, fps == 60 ? 6500000 : 5000000);
        MediaFormat f = MediaFormat.createVideoFormat("video/avc", Encoder.WIDTH, Encoder.HEIGHT);
        f.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface);
        f.setInteger(MediaFormat.KEY_BIT_RATE, bitrate);
        f.setInteger(MediaFormat.KEY_FRAME_RATE, fps);
        f.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 10);
        f.setFloat("max-fps-to-encoder", fps);
        f.setLong(MediaFormat.KEY_REPEAT_PREVIOUS_FRAME_AFTER, 100000); // a still picture must go on
        Surface s = null;
        Socket k = null;
        try {
            c.configure(f, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
            s = c.createInputSurface();
            k = Link.connect(ip);
            k.getOutputStream().write("H264".getBytes("US-ASCII"));
            c.start();
        } catch (IOException | RuntimeException e) {
            c.release();
            if (s != null)
                s.release();
            if (k != null)
                k.close();
            throw e instanceof IOException ? (IOException) e : new IOException(e);
        }
        encoder = c;
        surface = s;
        socket = k;
        start = now();
        since = calmSince = start;
    }

    /** Can the video chip of this phone follow 60 pictures per second? */
    private static boolean fast(MediaCodec c) {
        try {
            return c.getCodecInfo().getCapabilitiesForType("video/avc").getVideoCapabilities().areSizeAndRateSupported(Encoder.WIDTH, Encoder.HEIGHT, 60);
        } catch (RuntimeException e) {
            return false;
        }
    }

    private static long now() {
        return System.nanoTime() / 1000000;
    }

    /** Sends the next picture if there is one. Returns how many were sent. */
    int work() throws IOException {
        int i;
        try {
            i = encoder.dequeueOutputBuffer(info, 50000);
        } catch (IllegalStateException e) {
            throw new IOException(e);
        }
        quiet();
        if (i == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
            MediaFormat f = encoder.getOutputFormat();
            byte[] sps = first(f.getByteBuffer("csd-0"), 7), pps = first(f.getByteBuffer("csd-1"), 8);
            if (pps == null)
                pps = first(f.getByteBuffer("csd-0"), 8);
            if (sps == null || pps == null)
                throw new IOException("no H.264 settings");
            synchronized (this) {
                byte[] sound = held.toByteArray(); // the sound may have started before
                held.reset();
                held.write(Matroska.header(Encoder.WIDTH, Encoder.HEIGHT, fps, sps, pps));
                held.write(sound);
                header = true;
            }
            return 0;
        }
        if (i < 0)
            return 0;
        byte[] b = new byte[info.size];
        ByteBuffer o = encoder.getOutputBuffer(i);
        o.position(info.offset);
        o.get(b);
        boolean settings = (info.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0, key = (info.flags & MediaCodec.BUFFER_FLAG_KEY_FRAME) != 0;
        long time = info.presentationTimeUs / 1000;
        encoder.releaseOutputBuffer(i, false);
        if (settings || b.length == 0 || !header)
            return 0;
        // some phones stamp the pictures with another clock
        if (Math.abs(time - now()) > 2000)
            time = now();
        lastPicture = Math.max(lastPicture + 1, time - start - Math.round(lag));
        send(Matroska.block(1, lastPicture, key, Matroska.sized(b)));
        adapt();
        return 1;
    }

    private static byte[] first(ByteBuffer b, int type) {
        if (b == null)
            return null;
        byte[] all = new byte[b.remaining()];
        b.duplicate().get(all);
        for (byte[] p : Matroska.parts(all))
            if (p.length > 3 && (p[0] & 31) == type)
                return p;
        return null;
    }

    /** Little-endian stereo at 48 kHz. The console follows the clock of the sound, so the pictures are stamped with it. */
    synchronized void sound(byte[] from, int at, int size) throws IOException {
        long late = now() - start - (samples + size / 4) / 48;
        if (late > 300)
            silence(late);
        late = now() - start - (samples + size / 4) / 48;
        lag = samples == 0 ? 0 : lag * .98 + late * .02;
        pcm(java.util.Arrays.copyOfRange(from, at, at + size));
    }

    /** No sound for a moment (or never): the clock of the console needs some anyway. */
    private synchronized void quiet() throws IOException {
        long late = now() - start - samples / 48;
        if (late > 400)
            silence(late - 100);
    }

    private void silence(long ms) throws IOException {
        for (long n = ms / 20; n > 0; n--)
            pcm(SILENCE);
    }

    private void pcm(byte[] data) throws IOException {
        byte[] b = Matroska.block(2, samples / 48, true, data);
        samples += data.length / 4;
        send(b);
    }

    /** What the first moments produce leaves at once: that is the reserve of the console. */
    private synchronized void send(byte[] b) throws IOException {
        if (held != null) {
            held.write(b);
            if (!header || now() - start < delay)
                return;
            b = held.toByteArray();
            held = null;
        }
        long t = System.nanoTime();
        socket.getOutputStream().write(b);
        writing += System.nanoTime() - t;
    }

    /** Fewer bytes when the network blocks us, a bit more when all is well. */
    private void adapt() {
        long now = now(), span = now - since;
        if (span < 1500)
            return;
        long busy;
        synchronized (this) {
            busy = writing / 10000 / span; // percent of the time
            writing = 0;
        }
        since = now;
        int to = bitrate;
        if (busy > 50) {
            to = Math.max(1200000, bitrate * 7 / 10);
            calmSince = now;
        } else if (busy > 20)
            calmSince = now;
        else if (now - calmSince > 8000) {
            to = Math.min(most, bitrate * 11 / 10);
            calmSince = now;
        }
        if (to == bitrate)
            return;
        bitrate = to;
        Bundle b = new Bundle();
        b.putInt(MediaCodec.PARAMETER_KEY_VIDEO_BITRATE, to);
        encoder.setParameters(b);
    }

    /** From any thread: the cast ends. */
    void close() {
        try {
            socket.close();
        } catch (IOException ignored) {
        }
    }

    /** Only from the thread that calls work(). */
    void release() {
        close();
        try {
            encoder.stop();
        } catch (IllegalStateException ignored) {
        }
        encoder.release();
        surface.release();
    }
}
