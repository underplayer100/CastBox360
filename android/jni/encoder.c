// encoder.c - small and fast baseline JPEG encoder (4:2:0, standard tables) for RGBA strips, 1280 or 1920 pixels wide.
// No library, no libc: the vector types below become NEON on ARM, SSE on x86 and SIMD in WebAssembly (used by the extension).
typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned int u32;
typedef unsigned long long u64;
typedef short i16;
typedef int i32;
typedef i16 v8 __attribute__((vector_size(16)));
typedef u16 w8 __attribute__((vector_size(16)));
typedef i32 q8 __attribute__((vector_size(32)));
typedef u32 r8 __attribute__((vector_size(32)));
typedef u32 h8 __attribute__((vector_size(32), aligned(4)));
#define FAST static inline __attribute__((always_inline)) // compiled once per width
#define API __attribute__((visibility("default")))

void *memset(void *d, int c, __SIZE_TYPE__ n) {
    volatile u8 *p = d;
    while (n--)
        *p++ = c;
    return d;
}
void *memcpy(void *d, const void *s, __SIZE_TYPE__ n) {
    volatile u8 *p = d;
    const u8 *q = s;
    while (n--)
        *p++ = *q++;
    return d;
}

static const u8 ZZ[64] = {0,  1,  8,  16, 9,  2,  3,  10, 17, 24, 32, 25, 18, 11, 4,  5,  12, 19, 26, 33, 40, 48,
                          41, 34, 27, 20, 13, 6,  7,  14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23,
                          30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63};
static const u8 QY[64] = {16, 11, 10, 16, 24,  40,  51,  61,  12, 12, 14, 19, 26,  58,  60,  55,  14, 13, 16, 24, 40,  57,
                          69, 56, 14, 17, 22,  29,  51,  87,  80, 62, 18, 22, 37,  56,  68,  109, 103, 77, 24, 35, 55, 64,
                          81, 104, 113, 92, 49, 64, 78,  87,  103, 121, 120, 101, 72, 92, 95,  98,  112, 100, 103, 99};
static const u8 QC[64] = {17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99,
                          99, 99, 47, 66, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
                          99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99};
static const float SCALE[8] = {1.f, 1.387039845f, 1.306562965f, 1.175875602f, 1.f, .785694958f, .541196100f, .275899379f};
// Huffman tables: 16 counts, then the symbols
static const u8 DC_Y[] = {0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11};
static const u8 DC_C[] = {0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11};
static const u8 AC_Y[] = {
    0,    2,    1,    3,    3,    2,    4,    3,    5,    5,    4,    4,    0,    0,    1,    0x7d, 0x01, 0x02, 0x03, 0x00,
    0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08,
    0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a,
    0x25, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49,
    0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75,
    0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98,
    0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba,
    0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
    0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa};
static const u8 AC_C[] = {
    0,    2,    1,    2,    4,    4,    3,    4,    7,    5,    4,    4,    0,    1,    2,    0x77, 0x00, 0x01, 0x02, 0x03,
    0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71, 0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91,
    0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0, 0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17,
    0x18, 0x19, 0x1a, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48,
    0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74,
    0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96,
    0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8,
    0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda,
    0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa};
static const u8 *const HUFF[4] = {DC_Y, AC_Y, DC_C, AC_C};
static u32 codes[4][256]; // code << 8 | length, filled once by setup()

API void setup(void) {
    for (i32 t = 0; t < 4; t++) {
        const u8 *v = HUFF[t] + 16;
        u32 code = 0;
        for (u32 l = 1; l <= 16; l++, code <<= 1)
            for (i32 n = HUFF[t][l - 1]; n > 0; n--)
                codes[t][*v++] = code++ << 8 | l;
    }
}

typedef struct {
    u8 *p;
    u64 acc;
    i32 n; // bits waiting in acc
} Bits;
static inline void put(Bits *b, u32 v, i32 n) {
    b->acc = b->acc << n | v;
    b->n += n;
    if (b->n >= 32) {
        b->n -= 32;
        u32 w = b->acc >> b->n;
        if ((w & 0x80808080u) & ((w & 0x7f7f7f7fu) + 0x01010101u)) { // maybe a 0xff byte: it must be followed by 0
            for (i32 s = 24; s >= 0; s -= 8) {
                u8 c = w >> s;
                *b->p++ = c;
                if (c == 0xff)
                    *b->p++ = 0;
            }
        } else {
            b->p[0] = w >> 24;
            b->p[1] = w >> 16;
            b->p[2] = w >> 8;
            b->p[3] = w;
            b->p += 4;
        }
    }
}
static inline v8 mul(v8 a, i32 k) { return __builtin_convertvector((__builtin_convertvector(a, q8) * k + 16384) >> 15, v8); }
// 8-point forward DCT (Arai, Agui, Nakajima): the missing scale factors are folded into the quantization
static inline void dct(v8 *d) {
    v8 t0 = d[0] + d[7], t7 = d[0] - d[7], t1 = d[1] + d[6], t6 = d[1] - d[6], t2 = d[2] + d[5], t5 = d[2] - d[5],
       t3 = d[3] + d[4], t4 = d[3] - d[4];
    v8 a = t0 + t3, b = t0 - t3, c = t1 + t2, e = mul(t1 - t2 + b, 23170);
    d[0] = a + c;
    d[4] = a - c;
    d[2] = b + e;
    d[6] = b - e;
    a = t4 + t5;
    c = t6 + t7;
    v8 z5 = mul(a - c, 12540), z2 = mul(a, 17734) + z5, z4 = mul(c, 42813) + z5, z3 = mul(t5 + t6, 23170);
    v8 x = t7 + z3, y = t7 - z3;
    d[5] = y + z2;
    d[3] = y - z2;
    d[1] = x + z4;
    d[7] = x - z4;
}
#define LO(a, b) __builtin_shufflevector(a, b, 0, 8, 1, 9, 2, 10, 3, 11)
#define HI(a, b) __builtin_shufflevector(a, b, 4, 12, 5, 13, 6, 14, 7, 15)
static inline void transpose(v8 *d) {
    v8 a0 = LO(d[0], d[4]), a1 = HI(d[0], d[4]), a2 = LO(d[1], d[5]), a3 = HI(d[1], d[5]), a4 = LO(d[2], d[6]),
       a5 = HI(d[2], d[6]), a6 = LO(d[3], d[7]), a7 = HI(d[3], d[7]);
    v8 b0 = LO(a0, a4), b1 = HI(a0, a4), b2 = LO(a1, a5), b3 = HI(a1, a5), b4 = LO(a2, a6), b5 = HI(a2, a6), b6 = LO(a3, a7),
       b7 = HI(a3, a7);
    d[0] = LO(b0, b4);
    d[1] = HI(b0, b4);
    d[2] = LO(b1, b5);
    d[3] = HI(b1, b5);
    d[4] = LO(b2, b6);
    d[5] = HI(b2, b6);
    d[6] = LO(b3, b7);
    d[7] = HI(b3, b7);
}
typedef struct {
    w8 bias[8], recip[8]; // in transposed order, like the output of the two DCT passes
} Quant;
static inline u32 size_of(u32 a) { return a ? 32 - __builtin_clz(a) : 0; }
static void block(Bits *out, const u8 *src, i32 pitch, const Quant *q, const u8 *order, i32 *pred, const u32 *dc, const u32 *ac) {
    typedef u8 b8 __attribute__((vector_size(8), aligned(1)));
    v8 d[8];
    for (i32 i = 0; i < 8; i++)
        d[i] = __builtin_convertvector(*(const b8 *)(src + i * pitch), v8) - 128;
    dct(d);
    transpose(d);
    dct(d);
    u64 any = 0;
    for (i32 i = 0; i < 8; i++) {
        v8 s = d[i] >> 15;
        w8 a = (w8)((d[i] ^ s) - s) + q->bias[i];
        a = __builtin_convertvector((__builtin_convertvector(a, r8) * __builtin_convertvector(q->recip[i], r8)) >> 16, w8);
        d[i] = ((v8)a ^ s) - s;
        typedef u64 d2 __attribute__((vector_size(16)));
        d2 g = (d2)d[i];
        any |= i ? g[0] | g[1] : (g[0] | g[1]) ^ g[0];
        if (!i)
            any |= g[0] & ~(u64)0xffff; // every coefficient but the average (little-endian)
    }
    const i16 *z = (const i16 *)d;
    i32 v = z[0] - *pred, m = v >> 31;
    *pred = z[0];
    u32 n = size_of((v ^ m) - m), c = dc[n];
    put(out, (c >> 8) << n | ((v + m) & ((1u << n) - 1)), (c & 255) + n);
    if (!any) {
        put(out, ac[0] >> 8, ac[0] & 255);
        return;
    }
    i32 run = 0;
    for (i32 k = 1; k < 64; k++) {
        v = z[order[k]];
        if (!v) {
            run++;
            continue;
        }
        for (; run > 15; run -= 16)
            put(out, ac[0xf0] >> 8, ac[0xf0] & 255);
        m = v >> 31;
        n = size_of((v ^ m) - m);
        c = ac[run << 4 | n];
        put(out, (c >> 8) << n | ((v + m) & ((1u << n) - 1)), (c & 255) + n);
        run = 0;
    }
    if (run)
        put(out, ac[0] >> 8, ac[0] & 255);
}
FAST void colors(const i32 WIDTH, const u8 *restrict s, u32 stride, u8 *restrict y, u8 *restrict cb, u8 *restrict cr) {
    for (i32 r = 0; r < 16; r++) {
        const u8 *restrict p = s + r * stride;
        u8 *restrict o = y + r * WIDTH;
        for (i32 x = 0; x < WIDTH; x++)
            o[x] = (u16)(77 * p[x * 4] + 150 * p[x * 4 + 1] + 29 * p[x * 4 + 2] + 128) >> 8;
    }
    for (i32 r = 0; r < 8; r++) {
        const u8 *restrict p = s + 2 * r * stride, *restrict q = p + stride;
        u8 *restrict ob = cb + r * (WIDTH / 2), *restrict or = cr + r * (WIDTH / 2);
        for (i32 x = 0; x < WIDTH / 2; x++) {
            i32 a = p[x * 8] + p[x * 8 + 4] + q[x * 8] + q[x * 8 + 4], b = p[x * 8 + 1] + p[x * 8 + 5] + q[x * 8 + 1] + q[x * 8 + 5],
                c = p[x * 8 + 2] + p[x * 8 + 6] + q[x * 8 + 2] + q[x * 8 + 6];
            ob[x] = (-43 * a - 85 * b + 128 * c + 131583) >> 10;
            or[x] = (128 * a - 107 * b - 21 * c + 131583) >> 10;
        }
    }
}
// One JPEG of WIDTH x rows. The source must have a multiple of 16 lines (the extra ones are not shown).
// Returns its size, or -1 when it does not fit in 'room' bytes.
FAST i32 encode_any(const i32 WIDTH, const u8 *src, u32 stride, i32 rows, i32 quality, u8 *out, i32 room) {
    Quant q[2];
    u8 order[64], *p = out, *end = out + room;
    if (room < 32768)
        return -1;
    quality = quality < 5 ? 5 : quality > 95 ? 95 : quality;
    i32 k = quality < 50 ? (i32)(5000.f / quality) : 200 - 2 * quality; // no integer division: old ARM chips have none
    *p++ = 0xff, *p++ = 0xd8;
    for (i32 t = 0; t < 2; t++) {
        *p++ = 0xff, *p++ = 0xdb, *p++ = 0, *p++ = 67, *p++ = t;
        for (i32 i = 0; i < 64; i++) {
            i32 n = ZZ[i], v = ((t ? QC : QY)[n] * k + 50) / 100, row = n >> 3, col = n & 7;
            v = v < 1 ? 1 : v > 255 ? 255 : v;
            *p++ = v;
            float f = 8 * v * SCALE[row] * SCALE[col], r = 65536 / f;
            order[i] = col << 3 | row;
            ((u16 *)q[t].bias)[order[i]] = f * .5f;
            ((u16 *)q[t].recip)[order[i]] = r > 65535 ? 65535 : r + .5f;
        }
    }
    const u8 sof[] = {0xff, 0xc0, 0, 17, 8, rows >> 8, rows, WIDTH >> 8, WIDTH & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1};
    for (u32 i = 0; i < sizeof sof; i++)
        *p++ = sof[i];
    for (i32 t = 0; t < 4; t++) {
        i32 n = 16;
        for (i32 i = 0; i < 16; i++)
            n += HUFF[t][i];
        *p++ = 0xff, *p++ = 0xc4, *p++ = 0, *p++ = n + 3, *p++ = (t & 1) << 4 | t >> 1;
        for (i32 i = 0; i < n; i++)
            *p++ = HUFF[t][i];
    }
    const u8 sos[] = {0xff, 0xda, 0, 12, 3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0};
    for (u32 i = 0; i < sizeof sos; i++)
        *p++ = sos[i];
    Bits b = {p, 0, 0};
    i32 dy = 0, db = 0, dr = 0;
    u8 y[16 * 1920], cb[8 * 960], cr[8 * 960];
    for (i32 r = 0; r < rows; r += 16) {
        colors(WIDTH, src + r * stride, stride, y, cb, cr);
        for (i32 x = 0; x < WIDTH / 16; x++) {
            if (end - b.p < 4096) // more than the largest possible 16x16 block
                return -1;
            const u8 *s = y + x * 16;
            block(&b, s, WIDTH, &q[0], order, &dy, codes[0], codes[1]);
            block(&b, s + 8, WIDTH, &q[0], order, &dy, codes[0], codes[1]);
            block(&b, s + 8 * WIDTH, WIDTH, &q[0], order, &dy, codes[0], codes[1]);
            block(&b, s + 8 * WIDTH + 8, WIDTH, &q[0], order, &dy, codes[0], codes[1]);
            block(&b, cb + x * 8, WIDTH / 2, &q[1], order, &db, codes[2], codes[3]);
            block(&b, cr + x * 8, WIDTH / 2, &q[1], order, &dr, codes[2], codes[3]);
        }
    }
    put(&b, (1u << 7) - 1, 7);
    for (b.n -= 8; b.n >= 0; b.n -= 8) {
        u8 c = b.acc >> b.n;
        *b.p++ = c;
        if (c == 0xff)
            *b.p++ = 0;
    }
    *b.p++ = 0xff, *b.p++ = 0xd9;
    return b.p - out;
}
API i32 encode(const u8 *src, u32 stride, i32 rows, i32 quality, u8 *out, i32 room) {
    return encode_any(1280, src, stride, rows, quality, out, room);
}
API i32 encode_hd(const u8 *src, u32 stride, i32 rows, i32 quality, u8 *out, i32 room) {
    return encode_any(1920, src, stride, rows, quality, out, room);
}
// Fingerprint of a strip: tells whether anything changed, without keeping a copy of the picture.
FAST u64 fingerprint_any(const i32 WIDTH, const u8 *src, u32 stride, i32 rows) {
    h8 h = {1, 2, 3, 4, 5, 6, 7, 8};
    for (i32 r = 0; r < rows; r++) {
        const h8 *p = (const h8 *)(src + r * stride);
        for (i32 i = 0; i < WIDTH / 8; i++)
            h = (h ^ p[i]) * 0x9e3779b1u;
        h ^= h >> 15;
    }
    u64 o = 0;
    for (i32 i = 0; i < 8; i++)
        o = (o ^ h[i]) * 0x9e3779b97f4a7c15ull, o ^= o >> 29;
    return o;
}
API u64 fingerprint(const u8 *src, u32 stride, i32 rows) { return fingerprint_any(1280, src, stride, rows); }
API u64 fingerprint_hd(const u8 *src, u32 stride, i32 rows) { return fingerprint_any(1920, src, stride, rows); }
// First and last columns that are not black: left << 16 | right (left > right when everything is black).
API i32 bounds(const u8 *src, u32 stride, i32 width, i32 rows) {
    i32 l = width, r = -1;
    for (i32 y = 0; y < rows; y += 4) {
        const u32 *p = (const u32 *)(src + y * stride);
        for (i32 x = 0; x < l; x++)
            if (p[x] & 0xe0e0e0) {
                l = x;
                break;
            }
        for (i32 x = width - 1; x > r; x--)
            if (p[x] & 0xe0e0e0) {
                r = x;
                break;
            }
    }
    return l << 16 | (r & 0xffff);
}

#ifndef NO_JNI
// JNI without jni.h: only two functions of the table are needed
typedef void *const **Env;
static u8 *address(Env e, void *buffer) { return ((u8 * (*)(Env, void *))(*e)[230])(e, buffer); } // GetDirectBufferAddress
API i32 JNI_OnLoad(void *vm, void *reserved) {
    setup();
    return 0x00010006;
}
API i32 Java_com_castbox360_Encoder_encode(Env e, void *c, void *src, i32 at, i32 stride, i32 rows, i32 quality, void *out, i32 room) {
    u8 *s = address(e, src), *o = address(e, out);
    return s && o ? encode(s + at, stride, rows, quality, o, room) : -1;
}
API long long Java_com_castbox360_Encoder_fingerprint(Env e, void *c, void *src, i32 at, i32 stride, i32 rows) {
    u8 *s = address(e, src);
    return s ? fingerprint(s + at, stride, rows) : 0;
}
API i32 Java_com_castbox360_Encoder_bounds(Env e, void *c, void *src, i32 at, i32 stride, i32 width, i32 rows) {
    u8 *s = address(e, src);
    return s ? bounds(s + at, stride, width, rows) : 0;
}
#endif
