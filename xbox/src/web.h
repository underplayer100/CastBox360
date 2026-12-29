// web.h - tiny HTTP (console discovery) and WebSocket server, no global variables.
// READ(ctx,buf,n) reads exactly n bytes, 0 if disconnected.
typedef struct Stream {
    struct Stream *next; // where the WebSocket message after this one arrives (itself with a single connection)
    void *io;
    i32 ws; // 0: plain TCP, 1: WebSocket, then 2: closed by the PC, or 3: closed, but it will come back
    u32 left;
    u8 m[4] __attribute__((aligned(4)));
    u32 mi;
} Stream;
static i32 READ(void *io, u8 *d, u32 n);
static u32 rol(u32 x, i32 n) { return x << n | x >> (32 - n); }
static void sha1(const u8 *s, u32 n, u8 *o) {
    u32 h[5] = {0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0};
    u32 tot = ((n + 8) / 64 + 1) * 64;
    u32 w[80];
    for (u32 b = 0; b < tot; b += 64) {
        for (i32 i = 0; i < 16; i++) {
            u32 v = 0;
            for (i32 k = 0; k < 4; k++) {
                u32 p = b + i * 4 + k;
                u8 c = p < n ? s[p] : p == n ? 0x80 : p >= tot - 4 ? (u8)((n * 8) >> (8 * (tot - 1 - p))) : 0;
                v = v << 8 | c;
            }
            w[i] = v;
        }
        for (i32 i = 16; i < 80; i++)
            w[i] = rol(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
        u32 A = h[0], B = h[1], C = h[2], D = h[3], E = h[4];
        for (i32 i = 0; i < 80; i++) {
            u32 f, k;
            if (i < 20) {
                f = (B & C) | (~B & D);
                k = 0x5a827999;
            } else if (i < 40) {
                f = B ^ C ^ D;
                k = 0x6ed9eba1;
            } else if (i < 60) {
                f = (B & C) | (B & D) | (C & D);
                k = 0x8f1bbcdc;
            } else {
                f = B ^ C ^ D;
                k = 0xca62c1d6;
            }
            u32 t = rol(A, 5) + f + E + k + w[i];
            E = D;
            D = C;
            C = rol(B, 30);
            B = A;
            A = t;
        }
        h[0] += A;
        h[1] += B;
        h[2] += C;
        h[3] += D;
        h[4] += E;
    }
    for (i32 i = 0; i < 20; i++)
        o[i] = h[i / 4] >> (24 - 8 * (i & 3));
}
static char b64(u32 v) { return v < 26 ? 'A' + v : v < 52 ? 'a' + v - 26 : v < 62 ? '0' + v - 52 : v == 62 ? '+' : '/'; }
static char *base64(char *p, const u8 *s, i32 n) {
    for (i32 i = 0; i < n; i += 3) {
        u32 v = s[i] << 16 | (i + 1 < n ? s[i + 1] << 8 : 0) | (i + 2 < n ? s[i + 2] : 0);
        *p++ = b64(v >> 18);
        *p++ = b64(v >> 12 & 63);
        *p++ = i + 1 < n ? b64(v >> 6 & 63) : '=';
        *p++ = i + 2 < n ? b64(v & 63) : '=';
    }
    *p = 0;
    return p;
}
static char lower(char c) { return c >= 'A' && c <= 'Z' ? c + 32 : c; }
// finds "name:" at the start of a line and copies its value
static i32 header_field(const char *t, const char *name, char *o, i32 max) {
    for (; *t; t++)
        if (t[0] == '\n') {
            const char *a = t + 1, *b = name;
            while (*b && lower(*a) == *b) {
                a++;
                b++;
            }
            if (!*b && *a == ':') {
                a++;
                while (*a == ' ')
                    a++;
                i32 n = 0;
                while (*a && *a != '\r' && n < max - 1)
                    o[n++] = *a++;
                o[n] = 0;
                return n;
            }
        }
    return 0;
}
// The first 4 bytes are already in r. Returns 1 = WebSocket ready (reply in o), 0 = plain HTTP reply then close, -1 = error.
static i32 handshake(void *io, char *r, char *o, const char *info) {
    i32 n = 4;
    while (n < 1800) {
        if (!READ(io, (u8 *)r + n, 1))
            return -1;
        n++;
        if (n >= 4 && r[n - 1] == '\n' && r[n - 2] == '\r' && r[n - 3] == '\n')
            break;
    }
    r[n] = 0;
    if (n >= 1800)
        return -1;
    char c[128];
    if (r[0] == 'G' && (n = header_field(r, "sec-websocket-key", c, 64))) {
        put_str(c + n, "258EAFA5-E914-47DA-95CA-C5AB0DC85B11");
        u8 h[20];
        sha1((u8 *)c, n + 36, h);
        char *p =
            put_str(o, "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ");
        p = base64(p, h, 20);
        put_str(p, "\r\n\r\n");
        return 1;
    }
    char *p = put_str(o, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nAccess-Control-Allow-Origin: "
                         "*\r\nAccess-Control-Allow-Private-Network: true\r\nConnection: close\r\nContent-Length: ");
    n = 0;
    while (info[n])
        n++;
    p = put_num(p, n);
    p = put_str(p, "\r\n\r\n");
    put_str(p, info);
    return 0;
}
// Reads the header of the next WebSocket message that carries data. Returns 0 at the end.
static i32 next_message(Stream *f) {
    while (!f->left) {
        u8 e[8];
        if (!READ(f->io, e, 2))
            return 0;
        u32 op = e[0] & 15, l = e[1] & 127, mq = e[1] >> 7;
        if (l == 126) {
            if (!READ(f->io, e, 2))
                return 0;
            l = e[0] << 8 | e[1];
        } else if (l == 127) {
            if (!READ(f->io, e, 8) || e[0] | e[1] | e[2] | e[3])
                return 0;
            l = (u32)e[4] << 24 | e[5] << 16 | e[6] << 8 | e[7];
        }
        for (i32 i = 0; i < 4; i++)
            f->m[i] = 0;
        if (mq && !READ(f->io, f->m, 4))
            return 0;
        f->mi = 0;
        if (op == 8) { // the end. Code 4001: the PC only changes connections and comes back
            u8 z[2];
            if (l < 2)
                f->ws = 2;
            else if (READ(f->io, z, 2))
                f->ws = ((z[0] ^ f->m[0]) << 8 | (z[1] ^ f->m[1])) == 4001 ? 3 : 2;
            return 0;
        }
        if (op > 2) {
            u8 z;
            while (l--)
                if (!READ(f->io, &z, 1))
                    return 0;
            continue;
        }
        f->left = l;
    }
    return 1;
}
// Decodes g bytes just read from the current message.
static void unmask(Stream *f, u8 *d, u32 g) {
    u32 i = 0;
    for (; i < g && (f->mi & 3); i++)
        d[i] ^= f->m[f->mi++ & 3];
    for (u32 k = *(u32 *)f->m; i + 4 <= g; i += 4) // 4 bytes at a time
        *(u32 *)(d + i) ^= k;
    for (; i < g; i++)
        d[i] ^= f->m[f->mi++ & 3];
    f->left -= g;
}
// Reads n bytes. WebSocket messages arrive in turn on the parallel connections: at the end of each one, *pf moves to the next.
static i32 stream_read(Stream **pf, u8 *d, u32 n) {
    Stream *f = *pf;
    if (!f->ws)
        return READ(f->io, d, n);
    while (n) {
        if (!next_message(f))
            return 0;
        u32 g = n < f->left ? n : f->left;
        if (!READ(f->io, d, g))
            return 0;
        unmask(f, d, g);
        d += g;
        n -= g;
        if (!f->left)
            *pf = f = f->next;
    }
    return 1;
}
// A browser often opens a second connection just in case, and sends nothing on it: waiting for one connection alone would block
// everything for 15 seconds. This looks once at all the new ones and returns the one that has spoken (its first 4 bytes in *tag),
// or 0. To be called about every 20 ms; the silent ones are closed after a few seconds.
enum { GUESTS = 6 };
typedef struct {
    u32 c, got, age, first;
} Guest;
static void no_guests(Guest *g) {
    for (volatile i32 i = 0; i < GUESTS; i++)
        g[i].c = 0;
}
static u32 next_guest(u32 *F, u32 listener, Guest *g, u32 *tag) {
    for (i32 i = 0; i < GUESTS; i++) {
        u32 one = 1, c = g[i].c;
        if (!c) {
            c = call_fn(F[ACCEPT], 1, listener, 0, 0, 0, 0);
            if (c == 0xffffffff)
                continue;
            call_fn(F[IOCTL], 1, c, 0x8004667e, (u32)&one, 0, 0);
            g[i].c = c;
            g[i].got = g[i].age = 0;
        }
        i32 n = call_fn(F[RECV], 1, c, (u32)&g[i].first + g[i].got, 4 - g[i].got, 0, 0);
        if (n > 0 && (g[i].got += n) == 4) {
            *tag = g[i].first;
            g[i].c = 0;
            return c;
        }
        if (n == 0 || (n < 0 && call_fn(F[WERR], 0, 0, 0, 0, 0, 0) != 10035) || ++g[i].age > 200) {
            call_fn(F[CLOSE], 1, c, 0, 0, 0, 0);
            g[i].c = 0;
        }
    }
    return 0;
}
