package com.castbox360;

import android.annotation.TargetApi;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioPlaybackCaptureConfiguration;
import android.media.AudioRecord;
import android.media.projection.MediaProjection;

import java.io.IOException;

/** Sends the sound played by the other apps (Android 10 or newer). Never opens the microphone. */
@TargetApi(29)
final class Sound {
    static void run(MediaProjection projection, Link link, H264 film, CastService cast, boolean onlyOurs) throws IOException {
        AudioPlaybackCaptureConfiguration.Builder b = new AudioPlaybackCaptureConfiguration.Builder(projection)
                .addMatchingUsage(AudioAttributes.USAGE_MEDIA).addMatchingUsage(AudioAttributes.USAGE_GAME)
                .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN);
        if (onlyOurs) // the sound of the video, not of the other apps
            b.addMatchingUid(android.os.Process.myUid());
        AudioPlaybackCaptureConfiguration what = b.build();
        AudioFormat format = new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(48000)
                .setChannelMask(AudioFormat.CHANNEL_IN_STEREO).build();
        int min = AudioRecord.getMinBufferSize(48000, AudioFormat.CHANNEL_IN_STEREO, AudioFormat.ENCODING_PCM_16BIT);
        AudioRecord r = new AudioRecord.Builder().setAudioFormat(format).setBufferSizeInBytes(Math.max(4 * min, 38400))
                .setAudioPlaybackCaptureConfig(what).build();
        try {
            r.startRecording();
            byte[] m = new byte[8 + 3840]; // 20 ms: many small packets would hold up the pictures
            Encoder.put(m, 0, 'S' << 24 | 'O' << 16 | 'N' << 8 | 'S');
            while (cast.active()) {
                int n = r.read(m, 8, 3840) & ~3;
                if (n <= 0)
                    break;
                if (film != null) {
                    film.sound(m, 8, n);
                    continue;
                }
                for (int i = 8; i < 8 + n; i += 2) { // the console is big-endian
                    byte t = m[i];
                    m[i] = m[i + 1];
                    m[i + 1] = t;
                }
                Encoder.put(m, 4, n);
                link.send(m, 8 + n);
            }
        } finally {
            r.release();
        }
    }
}
