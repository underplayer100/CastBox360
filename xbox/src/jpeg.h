// jpeg.h - minimal baseline JPEG decoder (4:2:0 or grey), no global variables.
// The Xbox 360 processor has vector units but no vector multiplication of integers: the inverse DCT (the AAN algorithm) and
// the colours are computed with floats. The same code runs on a PC, for the tests.
typedef float vf __attribute__((vector_size(16)));
typedef i32 vi __attribute__((vector_size(16)));
typedef short vs __attribute__((vector_size(16)));
typedef u8 vb __attribute__((vector_size(16)));
#define ALWAYS static inline __attribute__((always_inline))
#ifdef __powerpc__
#define PACK_LOW(a, b) __builtin_shufflevector((vs)(a), (vs)(b), 1, 3, 5, 7, 9, 11, 13, 15)
#define PACK_U8(a, b) ((vb)__builtin_altivec_vpkshus(a, b))
#define FLOATS_HI(s) ((vf)__builtin_altivec_vcfsx(__builtin_altivec_vupkhsh(s), 0))
#define FLOATS_LO(s) ((vf)__builtin_altivec_vcfsx(__builtin_altivec_vupklsh(s), 0))
#define CLEAR_LINE(p) __asm__ volatile(".long 0x7c0007ec|0x200000|(%0<<11)" ::"r"(p) : "memory") // dcbzl: 128 bytes to 0
#else
#include <emmintrin.h>
#define PACK_LOW(a, b) __builtin_shufflevector((vs)(a), (vs)(b), 0, 2, 4, 6, 8, 10, 12, 14)
#define FLOATS_HI(s) __builtin_convertvector(__builtin_shufflevector(s, s, 0, 1, 2, 3), vf)
#define FLOATS_LO(s) __builtin_convertvector(__builtin_shufflevector(s, s, 4, 5, 6, 7), vf)
#define PACK_U8(a, b) ((vb)_mm_packus_epi16((__m128i)(a), (__m128i)(b)))
#define CLEAR_LINE(p) (void)(p)
#endif
typedef struct {
    vf q[4][16]; // factors, columns first
    vs c[6][8];  // coefficients of the 6 blocks, columns first
    u16 qi[4][64];
    struct {
        u16 fast[512];
        u8 val[256];
        i32 maxc[18], delta[17];
    } h[4];
    i32 hs[3], vs[3], tq[3], td[3], ta[3];
} J;
typedef struct {
    const u8 *p, *end;
    u32 acc;
    i32 nb;
} Bits; // kept in registers: on this processor, reading back what was just written is very slow
// zigzag order, columns first
static const u8 ZZ[64] = {0, 8, 1, 2, 9, 16, 24, 17, 10, 3, 4, 11, 18, 25, 32, 40, 33, 26, 19, 12, 5, 6,
                          13, 20, 27, 34, 41, 48, 56, 49, 42, 35, 28, 21, 14, 7, 15, 22, 29, 36, 43, 50, 57, 58,
                          51, 44, 37, 30, 23, 31, 38, 45, 52, 59, 60, 53, 46, 39, 47, 54, 61, 62, 55, 63};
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
ALWAYS void refill(Bits *b) {
    while (b->nb <= 24) {
        u32 c = b->p < b->end ? *b->p++ : 0;
        if (__builtin_expect(c == 0xff, 0)) {
            if (b->p < b->end && *b->p == 0)
                b->p++;
            else {
                b->p = b->end;
                c = 0;
            }
        }
        b->acc |= c << (24 - b->nb);
        b->nb += 8;
    }
}
ALWAYS i32 symbol(const J *j, Bits *b, i32 k) {
    if (b->nb < 16)
        refill(b);
    u32 r = j->h[k].fast[b->acc >> 23];
    if (__builtin_expect(r != 0, 1)) {
        b->acc <<= r >> 8;
        b->nb -= r >> 8;
        return r & 255;
    }
    i32 t = b->acc >> 16, l = 10;
    while (l < 17 && t >= j->h[k].maxc[l])
        l++;
    if (l > 16)
        return 0;
    i32 v = j->h[k].val[((b->acc >> (32 - l)) + j->h[k].delta[l]) & 255];
    b->acc <<= l;
    b->nb -= l;
    return v;
}
ALWAYS i32 bits(Bits *b, i32 n) {
    if (!n)
        return 0;
    if (b->nb < n)
        refill(b);
    i32 v = b->acc >> (32 - n);
    b->acc <<= n;
    b->nb -= n;
    return v < (1 << (n - 1)) ? v - (1 << n) + 1 : v;
}
// Reads the coefficients of a block. Returns 0 if there is only the average, or 1 + the "or" of the positions used.
ALWAYS u32 read_block(const J *j, Bits *b, i32 dc, i32 ac, i32 *pred, vs *out) {
    short *d = (short *)out;
    vs zero = {0};
    for (i32 i = 0; i < 8; i++)
        out[i] = zero;
    i32 n = symbol(j, b, dc);
    *pred += bits(b, n & 15);
    d[0] = *pred;
    u32 used = 0;
    for (i32 k = 1; k < 64;) {
        i32 r = symbol(j, b, ac), s = r & 15;
        if (!s) {
            if (r != 0xf0)
                break;
            k += 16;
            continue;
        }
        k += r >> 4;
        if (k > 63)
            break;
        u32 z = ZZ[k++];
        d[z] = bits(b, s);
        used |= z | 64;
    }
    return used;
}
// One dimension of the inverse DCT, on 4 lines at once.
ALWAYS void idct4(const vf *in, vf *out) {
    const vf r2 = {1.414213562f, 1.414213562f, 1.414213562f, 1.414213562f}, k1 = {1.847759065f, 1.847759065f, 1.847759065f, 1.847759065f},
             k2 = {1.0823922f, 1.0823922f, 1.0823922f, 1.0823922f}, k3 = {2.61312593f, 2.61312593f, 2.61312593f, 2.61312593f};
    vf a = in[0] + in[4], b = in[0] - in[4], c = in[2] + in[6], d = (in[2] - in[6]) * r2 - c;
    vf e0 = a + c, e3 = a - c, e1 = b + d, e2 = b - d;
    vf z13 = in[5] + in[3], z10 = in[5] - in[3], z11 = in[1] + in[7], z12 = in[1] - in[7];
    vf o7 = z11 + z13, z5 = (z10 + z12) * k1;
    vf o6 = (z5 - z10 * k3) - o7, o5 = (z11 - z13) * r2 - o6, o4 = (z5 - z12 * k2) - o5;
    out[0] = e0 + o7;
    out[7] = e0 - o7;
    out[1] = e1 + o6;
    out[6] = e1 - o6;
    out[2] = e2 + o5;
    out[5] = e2 - o5;
    out[3] = e3 + o4;
    out[4] = e3 - o4;
}
ALWAYS void transpose4(vf a, vf b, vf c, vf d, vf *o0, vf *o1, vf *o2, vf *o3) {
    vf p = __builtin_shufflevector(a, c, 0, 4, 1, 5), q = __builtin_shufflevector(a, c, 2, 6, 3, 7),
       r = __builtin_shufflevector(b, d, 0, 4, 1, 5), s = __builtin_shufflevector(b, d, 2, 6, 3, 7);
    *o0 = __builtin_shufflevector(p, r, 0, 4, 1, 5);
    *o1 = __builtin_shufflevector(p, r, 2, 6, 3, 7);
    *o2 = __builtin_shufflevector(q, s, 0, 4, 1, 5);
    *o3 = __builtin_shufflevector(q, s, 2, 6, 3, 7);
}
// o: 8 lines of 2 x 4 pixels
static void idct_block(const vs *c, const vf *q, u32 used, vf (*o)[2]) {
    if (!used) {
        vf v = FLOATS_HI(c[0]) * q[0];
        v = __builtin_shufflevector(v, v, 0, 0, 0, 0);
        for (i32 i = 0; i < 8; i++)
            o[i][0] = o[i][1] = v;
        return;
    }
    vf in[8], a[8], b[8], l[8], r[8];
    for (i32 i = 0; i < 8; i++)
        in[i] = FLOATS_HI(c[i]) * q[2 * i];
    idct4(in, a);
    transpose4(a[0], a[1], a[2], a[3], &l[0], &l[1], &l[2], &l[3]);
    transpose4(a[4], a[5], a[6], a[7], &r[0], &r[1], &r[2], &r[3]);
    if (used & 4) {
        for (i32 i = 0; i < 8; i++)
            in[i] = FLOATS_LO(c[i]) * q[2 * i + 1];
        idct4(in, b);
        transpose4(b[0], b[1], b[2], b[3], &l[4], &l[5], &l[6], &l[7]);
        transpose4(b[4], b[5], b[6], b[7], &r[4], &r[5], &r[6], &r[7]);
    } else {
        vf zero = {0};
        for (i32 i = 4; i < 8; i++)
            l[i] = r[i] = zero;
    }
    idct4(l, a);
    idct4(r, b);
    for (i32 i = 0; i < 8; i++) {
        o[i][0] = a[i];
        o[i][1] = b[i];
    }
}
// Adding 3 * 2^22 leaves the rounded value in the low bits of the float: no conversion needed.
#define MAGIC 12582912.0f
#define SPLAT(x) ((vf){x, x, x, x})
#define SHORTS(a, b) PACK_LOW(a, b)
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
// Copies whole lines to video memory. 'n' is a multiple of 128.
static void copy_out(u8 *dst, const u8 *src, u32 n) {
    const vb *s = (const vb *)src;
    vb *d = (vb *)dst;
    for (u32 k = n / 128; k; k--, s += 8, d += 8) {
        vb a = s[0], b = s[1], c = s[2], e = s[3], f = s[4], g = s[5], h = s[6], i = s[7];
        d[0] = a;
        d[1] = b;
        d[2] = c;
        d[3] = e;
        d[4] = f;
        d[5] = g;
        d[6] = h;
        d[7] = i;
    }
#ifdef __powerpc__
    for (u32 a = (u32)dst & ~127u, e = (u32)dst + n; a < e; a += 128)
        __asm__ volatile("dcbst 0,%0" ::"r"(a) : "memory");
#endif
}
// Decodes to 'dst' (normal memory, 128-byte aligned), and copies each row of blocks to 'video' as soon as it is ready.
// The width must be a multiple of 32.
static i32 decode_jpeg(J *j, const u8 *s, u32 n, u8 *dst, u32 pitch, u8 *video) {
    u32 i = 2, w = 0, h = 0;
    i32 nc = 0;
    const u8 *start;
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
                if (t > 3 || e + 64 > f)
                    return -3;
                for (i32 k = 0; k < 64; k++)
                    j->qi[t][k] = *e++;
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
            }
            start = f;
            break;
        } else if (m == 0xdd && (e[0] | e[1]))
            return -6;
        else if (m == 0xc2)
            return -7;
        i += 2 + l;
    }
    if (!w || w & 31 || (nc == 3 && (j->hs[0] != 2 || j->vs[0] != 2 || j->hs[1] != 1 || j->vs[1] != 1)))
        return -8;
    static const float AAN[8] = {1.0f, 1.387039845f, 1.306562965f, 1.175875602f, 1.0f, 0.785694958f, 0.5411961f, 0.275899379f};
    for (i32 c = 0; c < nc; c++)
        for (i32 k = 0; k < 64; k++) {
            u32 z = ZZ[k];
            ((float *)j->q[j->tq[c]])[z] = (float)j->qi[j->tq[c]][k] * AAN[z & 7] * AAN[z >> 3] * 0.125f;
        }
    Bits bs = {start, s + n, 0, 0}, *b = &bs;
    i32 p0 = 0, p1 = 0, p2 = 0;
    i32 dc[3], ac[3];
    for (i32 c = 0; c < 3; c++) {
        dc[c] = c < nc ? j->td[c] & 1 : 0;
        ac[c] = c < nc ? 2 + (j->ta[c] & 1) : 2;
    }
    const vf *q0 = j->q[j->tq[0]], *q1 = nc == 3 ? j->q[j->tq[1]] : q0, *q2 = nc == 3 ? j->q[j->tq[2]] : q0;
    const vf bias = SPLAT(MAGIC + 128.0f), magic = SPLAT(MAGIC), kr = SPLAT(1.402f), kgu = SPLAT(-.344136f), kgv = SPLAT(-.714136f), kb = SPLAT(1.772f);
    const vb alpha = {255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255};
    const vs zero = {0};
    vf o[8][2], u[8][2];
    vs Y[4][8], R[8], G[8], B[8];
    u32 T = nc == 3 ? 16 : 8, used[6];
    for (i32 i = 0; i < 8; i++)
        R[i] = G[i] = B[i] = zero;
    for (u32 y = 0; y < h; y += T) {
        u32 mh = h - y < T ? h - y : T;
        u8 *row = dst + y * pitch;
        for (u32 x = 0; x < w; x += 16) {
            if (nc == 3) {
                for (i32 k = 0; k < 4; k++)
                    used[k] = read_block(j, b, dc[0], ac[0], &p0, j->c[k]);
                used[4] = read_block(j, b, dc[1], ac[1], &p1, j->c[4]);
                used[5] = read_block(j, b, dc[2], ac[2], &p2, j->c[5]);
            } else
                for (i32 k = 0; k < 2; k++)
                    used[k] = read_block(j, b, dc[0], ac[0], &p0, j->c[k]);
            for (i32 k = 0; k < (nc == 3 ? 4 : 2); k++) {
                idct_block(j->c[k], q0, used[k], o);
                for (i32 i = 0; i < 8; i++)
                    Y[k][i] = SHORTS(o[i][0] + bias, o[i][1] + bias);
            }
            if (nc == 3) {
                idct_block(j->c[4], q1, used[4], u);
                idct_block(j->c[5], q2, used[5], o);
                for (i32 i = 0; i < 8; i++) {
                    vf u0 = u[i][0], u1 = u[i][1], v0 = o[i][0], v1 = o[i][1];
                    R[i] = SHORTS(v0 * kr + magic, v1 * kr + magic);
                    G[i] = SHORTS(u0 * kgu + (v0 * kgv + magic), u1 * kgu + (v1 * kgv + magic));
                    B[i] = SHORTS(u0 * kb + magic, u1 * kb + magic);
                }
            }
            u8 *d = row + 4 * x;
            if (!(x & 16))
                for (u32 a = 0; a < mh; a++)
                    CLEAR_LINE(d + a * pitch); // the whole line will be written: no need to read it from memory
            for (u32 a = 0; a < mh; a += 2) {
                const vs *l = Y[a >> 3 << 1] + (a & 7), *r = l + 8;
                vs cr = R[a >> 1], cg = G[a >> 1], cb = B[a >> 1];
#define HI(v) __builtin_shufflevector(v, v, 0, 0, 1, 1, 2, 2, 3, 3)
#define LO(v) __builtin_shufflevector(v, v, 4, 4, 5, 5, 6, 6, 7, 7)
                vs r0 = HI(cr), r1 = LO(cr), g0 = HI(cg), g1 = LO(cg), b0 = HI(cb), b1 = LO(cb);
                for (u32 e = 0; e < 2 && a + e < mh; e++) {
                    vb vr = PACK_U8(l[e] + r0, r[e] + r1), vg = PACK_U8(l[e] + g0, r[e] + g1), vl = PACK_U8(l[e] + b0, r[e] + b1);
#define MERGE_HI(a, b) __builtin_shufflevector(a, b, 0, 16, 1, 17, 2, 18, 3, 19, 4, 20, 5, 21, 6, 22, 7, 23)
#define MERGE_LO(a, b) __builtin_shufflevector(a, b, 8, 24, 9, 25, 10, 26, 11, 27, 12, 28, 13, 29, 14, 30, 15, 31)
                    vb ag0 = MERGE_HI(alpha, vg), ag1 = MERGE_LO(alpha, vg), rb0 = MERGE_HI(vr, vl), rb1 = MERGE_LO(vr, vl);
                    vb *w4 = (vb *)(d + (a + e) * pitch);
                    w4[0] = MERGE_HI(ag0, rb0);
                    w4[1] = MERGE_LO(ag0, rb0);
                    w4[2] = MERGE_HI(ag1, rb1);
                    w4[3] = MERGE_LO(ag1, rb1);
                }
            }
        }
        if (video)
            copy_out(video + y * pitch, row, mh * pitch);
    }
    return 0;
}
