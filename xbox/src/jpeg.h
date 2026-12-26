// jpeg.h - minimal baseline JPEG decoder (4:2:0 or grey), no global variables.
// The inverse DCT follows the integer IDCT of stb_image (public domain).
typedef struct {
    u16 q[4][64];
    struct {
        u16 fast[512];
        u8 val[256];
        i32 maxc[18], delta[17];
    } h[4];
    i32 hs[3], vs[3], tq[3], td[3], ta[3], pred[3];
    short y[4][64], cb[64], cr[64];
    const u8 *p, *end;
    u32 acc;
    i32 nb;
} J;
static const u8 ZZ[64] = {0,  1,  8,  16, 9,  2,  3,  10, 17, 24, 32, 25, 18, 11, 4,  5,  12, 19, 26, 33, 40, 48,
                          41, 34, 27, 20, 13, 6,  7,  14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23,
                          30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63};
static void build_huff(J *j, i32 k, const u8 *s) {
    i32 code = 0, n = 0;
    const u8 *v = s + 16;
    for (i32 i = 0; i < 512; i++)
        j->h[k].fast[i] = 0;
    for (i32 l = 1; l <= 16; l++) {
        j->h[k].delta[l] = n - code;
        for (i32 c = 0; c < s[l - 1]; c++, n++, code++) {
            j->h[k].val[n] = v[n];
            if (l <= 9) {
                i32 b = code << (9 - l);
                for (i32 i = 0; i < 1 << (9 - l); i++)
                    j->h[k].fast[b + i] = l << 8 | v[n];
            }
        }
        j->h[k].maxc[l] = code << (16 - l);
        code <<= 1;
    }
    j->h[k].maxc[17] = 0x7fffffff;
}
static inline void refill(J *j) {
    while (j->nb <= 24) {
        u32 c = j->p < j->end ? *j->p++ : 0;
        if (c == 0xff) {
            if (j->p < j->end && *j->p == 0)
                j->p++;
            else {
                j->p = j->end;
                c = 0;
            }
        }
        j->acc |= c << (24 - j->nb);
        j->nb += 8;
    }
}
static inline i32 symbol(J *j, i32 k) {
    if (j->nb < 16)
        refill(j);
    u32 r = j->h[k].fast[j->acc >> 23];
    if (r) {
        j->acc <<= r >> 8;
        j->nb -= r >> 8;
        return r & 255;
    }
    i32 t = j->acc >> 16, l = 10;
    while (l < 17 && t >= j->h[k].maxc[l])
        l++;
    if (l > 16)
        return 0;
    i32 v = j->h[k].val[((j->acc >> (32 - l)) + j->h[k].delta[l]) & 255];
    j->acc <<= l;
    j->nb -= l;
    return v;
}
static inline i32 bits(J *j, i32 n) {
    if (!n)
        return 0;
    if (j->nb < n)
        refill(j);
    i32 v = j->acc >> (32 - n);
    j->acc <<= n;
    j->nb -= n;
    return v < (1 << (n - 1)) ? v - (1 << n) + 1 : v;
}
#define F(x) ((i32)((x) * 4096 + .5))
#define DCT(s0, s1, s2, s3, s4, s5, s6, s7)                                                                                      \
    i32 t0, t1, t2, t3, p1, p2, p3, p4, p5, x0, x1, x2, x3;                                                                      \
    p2 = s2;                                                                                                                     \
    p3 = s6;                                                                                                                     \
    p1 = (p2 + p3) * F(.5411961f);                                                                                               \
    t2 = p1 - p3 * F(1.847759065f);                                                                                              \
    t3 = p1 + p2 * F(.765366865f);                                                                                               \
    p2 = s0;                                                                                                                     \
    p3 = s4;                                                                                                                     \
    t0 = (p2 + p3) * 4096;                                                                                                       \
    t1 = (p2 - p3) * 4096;                                                                                                       \
    x0 = t0 + t3;                                                                                                                \
    x3 = t0 - t3;                                                                                                                \
    x1 = t1 + t2;                                                                                                                \
    x2 = t1 - t2;                                                                                                                \
    t0 = s7;                                                                                                                     \
    t1 = s5;                                                                                                                     \
    t2 = s3;                                                                                                                     \
    t3 = s1;                                                                                                                     \
    p3 = t0 + t2;                                                                                                                \
    p4 = t1 + t3;                                                                                                                \
    p1 = t0 + t3;                                                                                                                \
    p2 = t1 + t2;                                                                                                                \
    p5 = (p3 + p4) * F(1.175875602f);                                                                                            \
    t0 = t0 * F(.298631336f);                                                                                                    \
    t1 = t1 * F(2.053119869f);                                                                                                   \
    t2 = t2 * F(3.072711026f);                                                                                                   \
    t3 = t3 * F(1.501321110f);                                                                                                   \
    p1 = p5 - p1 * F(.899976223f);                                                                                               \
    p2 = p5 - p2 * F(2.562915447f);                                                                                              \
    p3 = -p3 * F(1.961570560f);                                                                                                  \
    p4 = -p4 * F(.390180644f);                                                                                                   \
    t3 += p1 + p4;                                                                                                               \
    t2 += p2 + p3;                                                                                                               \
    t1 += p2 + p4;                                                                                                               \
    t0 += p1 + p3;
static void decode_block(J *j, i32 c, short *o) {
    short d[64];
    for (i32 i = 0; i < 64; i++)
        d[i] = 0;
    const u16 *q = j->q[j->tq[c]];
    i32 n = symbol(j, j->td[c] & 1), last = 0;
    j->pred[c] += bits(j, n & 15);
    d[0] = j->pred[c] * q[0];
    i32 a = 2 + (j->ta[c] & 1);
    for (i32 k = 1; k < 64;) {
        i32 r = symbol(j, a), s = r & 15;
        if (!s) {
            if (r != 0xf0)
                break;
            k += 16;
            continue;
        }
        k += r >> 4;
        if (k > 63)
            break;
        d[ZZ[k]] = bits(j, s) * q[k];
        last = k++;
    }
    if (!last) {
        i32 v = (d[0] + 4) >> 3;
        for (i32 i = 0; i < 64; i++)
            o[i] = v;
        return;
    }
    i32 v[64];
    for (i32 i = 0; i < 8; i++) {
        short *e = d + i;
        if (!(e[8] | e[16] | e[24] | e[32] | e[40] | e[48] | e[56])) {
            i32 z = e[0] * 4;
            for (i32 k = 0; k < 64; k += 8)
                v[i + k] = z;
            continue;
        }
        DCT(e[0], e[8], e[16], e[24], e[32], e[40], e[48], e[56]) x0 += 512;
        x1 += 512;
        x2 += 512;
        x3 += 512;
        v[i] = (x0 + t3) >> 10;
        v[i + 56] = (x0 - t3) >> 10;
        v[i + 8] = (x1 + t2) >> 10;
        v[i + 48] = (x1 - t2) >> 10;
        v[i + 16] = (x2 + t1) >> 10;
        v[i + 40] = (x2 - t1) >> 10;
        v[i + 24] = (x3 + t0) >> 10;
        v[i + 32] = (x3 - t0) >> 10;
    }
    for (i32 i = 0; i < 64; i += 8) {
        i32 *e = v + i;
        DCT(e[0], e[1], e[2], e[3], e[4], e[5], e[6], e[7]) x0 += 65536;
        x1 += 65536;
        x2 += 65536;
        x3 += 65536;
        o[i] = (x0 + t3) >> 17;
        o[i + 7] = (x0 - t3) >> 17;
        o[i + 1] = (x1 + t2) >> 17;
        o[i + 6] = (x1 - t2) >> 17;
        o[i + 2] = (x2 + t1) >> 17;
        o[i + 5] = (x2 - t1) >> 17;
        o[i + 3] = (x3 + t0) >> 17;
        o[i + 4] = (x3 - t0) >> 17;
    }
}
static inline u32 clamp(i32 x) { return x < 0 ? 0 : x > 255 ? 255 : x; }
// reads the size: width<<16|height, 0 if unsupported
static u32 jpeg_size(const u8 *s, u32 n) {
    for (u32 i = 2; i + 9 < n;) {
        if (s[i] != 0xff)
            return 0;
        u32 m = s[i + 1], l = s[i + 2] << 8 | s[i + 3];
        if (m == 0xc0)
            return (s[i + 7] << 8 | s[i + 8]) << 16 | (s[i + 5] << 8 | s[i + 6]);
        if (m == 0xda || m == 0xc2)
            return 0;
        i += 2 + l;
    }
    return 0;
}
static i32 decode_jpeg(J *j, const u8 *s, u32 n, u8 *dst, u32 pitch) {
    u32 i = 2, w = 0, h = 0;
    i32 nc = 0;
    for (;;) {
        if (i + 4 > n || s[i] != 0xff)
            return -1;
        u32 m = s[i + 1], l = s[i + 2] << 8 | s[i + 3];
        const u8 *e = s + i + 4, *f = s + i + 2 + l;
        if (f > s + n)
            return -2;
        if (m == 0xdb)
            while (e < f) {
                i32 t = *e++;
                if (t > 3)
                    return -3;
                for (i32 k = 0; k < 64; k++)
                    j->q[t][k] = *e++;
            }
        else if (m == 0xc4)
            while (e < f) {
                i32 t = *e++, c = 0;
                for (i32 k = 0; k < 16; k++)
                    c += e[k];
                if (c > 256 || (t & 0xee))
                    return -4;
                build_huff(j, (t >> 4) * 2 + (t & 1), e);
                e += 16 + c;
            }
        else if (m == 0xc0) {
            h = e[1] << 8 | e[2];
            w = e[3] << 8 | e[4];
            nc = e[5];
            if (nc != 1 && nc != 3)
                return -5;
            for (i32 c = 0; c < nc; c++) {
                j->hs[c] = e[7 + 3 * c] >> 4;
                j->vs[c] = e[7 + 3 * c] & 15;
                j->tq[c] = e[8 + 3 * c] & 3;
            }
        } else if (m == 0xda) {
            for (i32 c = 0; c < nc; c++) {
                j->td[c] = e[2 + 2 * c] >> 4;
                j->ta[c] = e[2 + 2 * c] & 15;
                j->pred[c] = 0;
            }
            j->p = f;
            break;
        } else if (m == 0xdd && (e[0] | e[1]))
            return -6;
        else if (m == 0xc2)
            return -7;
        i += 2 + l;
    }
    if (!w || (nc == 3 && (j->hs[0] != 2 || j->vs[0] != 2 || j->hs[1] != 1 || j->vs[1] != 1)))
        return -8;
    j->end = s + n;
    j->acc = 0;
    j->nb = 0;
    for (i32 k = 0; k < 64; k++)
        j->cb[k] = j->cr[k] = 0;
    u32 T = nc == 3 ? 16 : 8;
    if (nc == 1) {
        j->hs[0] = j->vs[0] = 1;
    }
    for (u32 y = 0; y < h; y += T)
        for (u32 x = 0; x < w; x += T) {
            if (nc == 3) {
                for (i32 k = 0; k < 4; k++)
                    decode_block(j, 0, j->y[k]);
                decode_block(j, 1, j->cb);
                decode_block(j, 2, j->cr);
            } else
                decode_block(j, 0, j->y[0]);
            u32 mh = h - y < T ? h - y : T, mw = w - x < T ? w - x : T;
            for (u32 b = 0; b < mh; b += 2) {
                u32 *L0 = (u32 *)(dst + (y + b) * pitch) + x, *L1 = b + 1 < mh ? (u32 *)(dst + (y + b + 1) * pitch) + x : L0;
                for (u32 a = 0; a < mw; a += 2) {
                    i32 c = nc == 3 ? (b >> 1) * 8 + (a >> 1) : 0, u = j->cb[c], v = j->cr[c];
                    i32 r = (v * 5743) >> 12, g = (u * 1410 + v * 2925) >> 12, B = (u * 7258) >> 12;
                    const short *Y = j->y[(b >> 3) * 2 + (a >> 3)] + (b & 7) * 8 + (a & 7);
#define PX(L, k, yy)                                                                                                             \
    {                                                                                                                            \
        i32 q = (yy) + 128;                                                                                                      \
        u32 R = q + r, G = q - g, D = q + B;                                                                                     \
        if ((R | G | D) > 255) {                                                                                                 \
            R = clamp(q + r);                                                                                                    \
            G = clamp(q - g);                                                                                                    \
            D = clamp(q + B);                                                                                                    \
        }                                                                                                                        \
        (L)[a + k] = 0xff000000 | R << 16 | G << 8 | D;                                                                          \
    }
                    if (L1 != L0) {
                        PX(L1, 0, Y[8]) if (a + 1 < mw) PX(L1, 1, Y[9])
                    }
                    PX(L0, 0, Y[0]) if (a + 1 < mw) PX(L0, 1, Y[1])
                }
            }
        }
    return 0;
}
