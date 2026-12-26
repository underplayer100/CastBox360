package com.castbox360;

import java.nio.ByteBuffer;

/**
 * Phones are wider than TVs. A full screen 16:9 video has black bars on its sides, and showing the whole phone would add bars above and
 * below too. When only the middle of the phone is used, this class asks for a bigger picture and keeps the middle, so the video fills
 * the TV. As soon as something appears on the sides (menu, game...), the whole phone is shown again.
 */
final class Framing {
    int offset; // first column to send
    private int width = Encoder.WIDTH, outside, screenWidth, screenHeight;
    private int left, right;
    private long since;

    /** Returns the width that the next pictures should have. */
    int look(ByteBuffer picture, int stride, int w, int h, long now) {
        if (w != screenWidth || h != screenHeight) {
            screenWidth = w;
            screenHeight = h;
            return whole(now);
        }
        float shape = (float) w / h, tv = 16f / 9;
        if (shape < tv + .06f || shape > 2.6f)
            return width;
        if (width == Encoder.WIDTH) {
            int rows = Math.min(Encoder.HEIGHT, (int) (Encoder.WIDTH / shape)) & ~3, top = (Encoder.HEIGHT - rows) / 2;
            int b = Encoder.bounds(picture, top * stride, stride, width, rows), l = b >> 16, r = (short) b;
            if (l > r)
                return width; // all black: no idea yet
            left = Math.min(left, l);
            right = Math.max(right, r);
            if (right - left + 1 > rows * tv + 8) {
                left = width;
                right = -1;
                since = now;
            } else if (now - since > 1500000000L && right - left > rows * tv * .7f) {
                width = Math.round(Encoder.HEIGHT * shape) & ~1;
                offset = Math.round((left + right + 1) / 2f / Encoder.WIDTH * width) - Encoder.WIDTH / 2;
                offset = Math.max(0, Math.min(width - Encoder.WIDTH, offset));
                outside = 0;
            }
        } else {
            int b = Encoder.bounds(picture, 0, stride, width, Encoder.HEIGHT), l = b >> 16, r = (short) b;
            outside = l <= r && (l < offset - 6 || r > offset + Encoder.WIDTH + 5) ? outside + 1 : 0;
            if (outside >= 2)
                return whole(now);
        }
        return width;
    }

    private int whole(long now) {
        offset = 0;
        left = Encoder.WIDTH;
        right = -1;
        since = now;
        return width = Encoder.WIDTH;
    }
}
