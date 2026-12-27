package com.castbox360;

import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.List;

/** A live Matroska file with H.264 pictures (track 1) and plain 16-bit sound (track 2): what the console reads. See docs/PROTOCOL.md. */
final class Matroska {
    static byte[] join(byte[]... parts) {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        for (byte[] p : parts)
            o.write(p, 0, p.length);
        return o.toByteArray();
    }

    private static byte[] number(long value, int size) {
        byte[] b = new byte[size];
        for (int i = 0; i < size; i++)
            b[i] = (byte) (value >> 8 * (size - 1 - i));
        return b;
    }

    /** An id, a size, then the content. */
    private static byte[] element(int id, byte[]... content) {
        byte[] c = join(content);
        return join(number(id, id >>> 24 != 0 ? 4 : id >>> 16 != 0 ? 3 : id >>> 8 != 0 ? 2 : 1), number(0x10000000 | c.length, 4), c);
    }

    private static byte[] text(String s) {
        byte[] b = new byte[s.length()];
        for (int i = 0; i < b.length; i++)
            b[i] = (byte) s.charAt(i);
        return b;
    }

    private static byte[] track(int n, int type, String codec, byte[]... more) {
        return element(0xae, element(0xd7, number(n, 1)), element(0x73c5, number(n, 1)), element(0x83, number(type, 1)),
                element(0x9c, number(0, 1)), element(0x86, text(codec)), join(more));
    }

    static byte[] header(int width, int height, int fps, byte[] sps, byte[] pps) {
        byte[] avcc = join(new byte[]{1, sps[1], sps[2], sps[3], (byte) 0xff, (byte) 0xe1}, number(sps.length, 2), sps, number(1, 1), number(pps.length, 2), pps);
        return join(
                element(0x1a45dfa3, element(0x4286, number(1, 1)), element(0x42f7, number(1, 1)), element(0x42f2, number(4, 1)),
                        element(0x42f3, number(8, 1)), element(0x4282, text("matroska")), element(0x4287, number(4, 1)), element(0x4285, number(2, 1))),
                number(0x18538067, 4), number(0x01ffffffffffffffL, 8), // unknown size: live
                element(0x1549a966, element(0x2ad7b1, number(1000000, 3)), element(0x4d80, text("CastBox360")), element(0x5741, text("CastBox360"))),
                element(0x1654ae6b,
                        track(1, 1, "V_MPEG4/ISO/AVC", element(0x23e383, number(1000000000 / fps, 4)), element(0x63a2, avcc),
                                element(0xe0, element(0xb0, number(width, 2)), element(0xba, number(height, 2)))),
                        track(2, 2, "A_PCM/INT/LIT", element(0xe1, element(0xb5, number(Float.floatToIntBits(48000), 4)),
                                element(0x9f, number(2, 1)), element(0x6264, number(16, 1))))));
    }

    static byte[] block(int track, long ms, boolean key, byte[] data) {
        return element(0x1f43b675, element(0xe7, number(ms, 4)), element(0xa3, new byte[]{(byte) (0x80 | track), 0, 0, (byte) (key ? 0x80 : 0)}, data));
    }

    /** The encoder separates the parts of a picture with 00 00 01. */
    static List<byte[]> parts(byte[] b) {
        List<byte[]> all = new ArrayList<>();
        int start = -1;
        for (int i = 0; i + 2 < b.length; i++) {
            if ((b[i + 2] & 0xfe) != 0) {
                i += 2;
                continue;
            }
            if (b[i] != 0 || b[i + 1] != 0 || b[i + 2] != 1)
                continue;
            if (start >= 0)
                all.add(java.util.Arrays.copyOfRange(b, start, b[i - 1] == 0 ? i - 1 : i));
            start = i + 3;
            i += 2;
        }
        if (start >= 0)
            all.add(java.util.Arrays.copyOfRange(b, start, b.length));
        return all;
    }

    /** Matroska wants the size of each part instead. Only the picture itself and its settings are kept. */
    static byte[] sized(byte[] b) {
        ByteArrayOutputStream o = new ByteArrayOutputStream(b.length + 32);
        for (byte[] p : parts(b)) {
            int type = p.length == 0 ? 0 : p[0] & 31;
            if (type != 1 && type != 5 && type != 7 && type != 8)
                continue;
            o.write(number(p.length, 4), 0, 4);
            o.write(p, 0, p.length);
        }
        return o.toByteArray();
    }
}
