// cast.c - CastBox360 receiver, grafted into a base Xbox 360 executable by build.py.
// No global variables: the code lives in a read-only section, all state is allocated at startup.
typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned int u32;
typedef unsigned long long u64;
typedef int i32;
#define TAG(a, b, c, d) ((u32)(a) << 24 | (b) << 16 | (c) << 8 | (d))
#define PORT 7360
#define STRIPS 12
#define WORKERS 5
#define LANES 8          // most parallel connections
#define SURFACES 10      // decoded frames kept ahead
#define STORE 0x2000000u // store of compressed frames: 32 MB
#define QUEUE 1024u
#define SETS 4           // frames shared by the decoding threads (3 at a time)
#define MAX_FRAME 0x100000
// Calls into functions of the base executable. Its ABI wants 0x80 spare stack bytes for the callee.
#define TH(n, adr)                                                                                                               \
    __asm__(".text\n" #n ":\n mflr 0\n stw 0,4(1)\n stwu 1,-0x90(1)\n lis 12," #adr "@h\n ori 12,12," #adr                       \
            "@l\n mtctr 12\n bctrl\n addi 1,1,0x90\n lwz 0,4(1)\n mtlr 0\n blr\n")
i32 draw_screen(void *ls, i32 empty, const char *txt, float p);
TH(draw_screen, 0x8216f91c);
void *create_texture(const void *px, i32 w, i32 h);
TH(create_texture, 0x8217188c);
i32 lock_rect(void *t, u32 level, u32 *lr, void *r, u32 fl);
TH(lock_rect, 0x821f4688);
i32 unlock_rect(void *t, u32 level);
TH(unlock_rect, 0x821f24d0);
i32 get_video_mode(void *m);
TH(get_video_mode, 0x821aa1d0);
i32 get_av_pack(void);
TH(get_av_pack, 0x821aa2d0);
i32 get_proc_address(u32 mod, u32 ord, u32 *out);
TH(get_proc_address, 0x821aa390);
i32 nt_allocate(u32 *base, u32 *size, u32 type, u32 prot, u32 dbg);
TH(nt_allocate, 0x821a9d00);
i32 ke_delay(u32 mode, u32 alert, void *interval);
TH(ke_delay, 0x821a9b10);
i32 xinput_get_state(u32 user, u32 fl, void *st);
TH(xinput_get_state, 0x821aa330);
i32 launch_title(u32, u32);
TH(launch_title, 0x821aa360);
i32 audio_open(u32 *callback, u32 *drv);
TH(audio_open, 0x821aa2a0);
i32 audio_close(u32 drv);
TH(audio_close, 0x821aa2c0);
i32 audio_submit(u32 drv, float *frame);
TH(audio_submit, 0x821aa2b0);
// D3DXCompileShader(src, length, 0, 0, "main", profile, 0, &code, &errors, 0)
i32 compile_shader(const char *src, u32 len, const char *entry, const char *profile, u32 **code, u32 **errors);
__asm__(".text\ncompile_shader:\n mflr 0\n stw 0,4(1)\n stwu 1,-0x90(1)\n mr 10,7\n stw 8,84(1)\n mr 8,6\n mr 7,5\n li 5,0\n "
        "li 6,0\n li 9,0\n stw 9,92(1)\n lis 12,0x821fcda0@h\n ori 12,12,0x821fcda0@l\n mtctr 12\n bctrl\n addi 1,1,0x90\n "
        "lwz 0,4(1)\n mtlr 0\n blr\n");
u32 create_pixel_shader(u32 code);
TH(create_pixel_shader, 0x821e7690);
// Indirect call: r3 = function, arguments shifted by one register.
u32 call_fn(u32 fn, u32 a, u32 b, u32 c, u32 d, u32 e, u32 f);
__asm__(".text\ncall_fn:\n mflr 0\n stw 0,4(1)\n stwu 1,-0x90(1)\n mtctr 3\n mr 3,4\n mr 4,5\n mr 5,6\n mr 6,7\n mr 7,8\n mr "
        "8,9\n bctrl\n addi 1,1,0x90\n lwz 0,4(1)\n mtlr 0\n blr\n");
#include "jpeg.h"
static char *put_str(char *p, const char *s) {
    while (*s)
        *p++ = *s++;
    *p = 0;
    return p;
}
static char *put_num(char *p, u32 n) {
    char t[12];
    i32 i = 0;
    do {
        t[i++] = '0' + n % 10;
        n /= 10;
    } while (n);
    while (i)
        *p++ = t[--i];
    *p = 0;
    return p;
}
#include "web.h"
i32 create_thread(u32 *h, u32 stack, u32 *id, void *xapi, void *fn, void *ctx, u32 fl);
TH(create_thread, 0x821a9a90);
static u32 le32(u32 a) { return __builtin_bswap32(*(volatile u32 *)a); }
static u32 kernel_export(u32 ord) {
    u32 B = 0x80040000, pe = B + le32(B + 0x3c), ed = B + le32(pe + 0x78);
    return B + le32(B + le32(ed + 0x1c) + 4 * (ord - le32(ed + 0x10)));
}
static char *put_hex(char *p, u32 n) {
    for (i32 i = 28; i >= 0; i -= 4) {
        u32 q = n >> i & 15;
        *p++ = q < 10 ? '0' + q : 'a' + q - 10;
    }
    *p = 0;
    return p;
}
static void sleep_ms(i32 ms) {
    long long t = -(long long)ms * 10000;
    ke_delay(1, 0, &t);
}
static u32 buttons(void) {
    u32 st[8];
    for (i32 i = 0; i < 8; i++)
        st[i] = 0;
    u32 b = 0;
    for (u32 k = 0; k < 4; k++) {
        if (!xinput_get_state(k, 1, st))
            b |= st[1] >> 16;
    }
    return b;
}
typedef struct {
    const u8 *src;
    u32 n;
    u8 *dst;
    u8 *shadow;
    i32 res;
    u32 h;
    u32 copy;
    volatile u32 over;
} Strip; // shadow: working copy in normal (cached) memory, video memory is very slow to read
typedef struct {
    volatile u32 done;
    u32 pitch, start, k, ts, hd, bad;
    Strip b[STRIPS];
} Set; // the strips of one frame
typedef struct {
    volatile u32 taken, limit; // strips given to the threads, and strips ready, since the start
    Set s[SETS];
} Jobs;
typedef struct {
    Jobs *t;
    J j __attribute__((aligned(128)));
} Worker;
#define BARRIER __asm__ volatile("sync" ::: "memory")
#define RELAX __asm__ volatile("or 31,31,31")
// Decodes one strip, the oldest one. Returns 0 if there is nothing to do.
static u32 work(Worker *f) {
    Jobs *t = f->t;
    u32 i;
    do {
        i = t->taken;
        if (i == t->limit)
            return 0;
    } while (!__sync_bool_compare_and_swap(&t->taken, i, i + 1));
    BARRIER;
    u32 set = i / STRIPS, k = i % STRIPS;
    Set *s = &t->s[set % SETS];
    Strip *b = &s->b[k];
    while (!t->s[(set + SETS - 1) % SETS].b[k].over) // same strip of the frame before, on another thread
        RELAX;
    BARRIER;
    if (b->n)
        b->res = decode_jpeg(&f->j, b->src, b->n, b->shadow, s->pitch, b->copy ? b->dst : 0);
    if (b->copy && (!b->n || b->res))
        copy_out(b->dst, b->shadow, b->h * s->pitch);
    BARRIER;
    b->over = 1;
    __sync_fetch_and_add(&s->done, 1);
    return 1;
}
static void worker_main(Worker *f) {
    for (u32 i = 0;;) {
        if (work(f)) {
            i = 0;
            continue;
        }
        RELAX;
        if (++i > 30000) {
            sleep_ms(1);
            i = 20000;
        }
    }
}
static u32 ticks(void) {
    u32 h, l, hi2;
    do {
        __asm__ volatile("mftbu %0\n mftb %1\n mftbu %2" : "=r"(h), "=r"(l), "=r"(hi2));
    } while (h != hi2);
    return h << 20 | l >> 12;
}
// Audio: ring of 1048576 stereo samples, 48 kHz 16-bit big-endian. The kernel calls audio_callback every 256 samples.
#define RING 1048576u
typedef struct {
    float o[6 * 256];
    volatile u32 w, r;
    volatile u32 drv;
    u32 target;
    volatile u32 movie, start_tick, r0;
    u32 playing, callbacks, underruns, skips;
    i32 res;
    u32 submitted;
    short a[RING * 2];
} Audio;
static u32 audio_callback(u32 **pp) {
    Audio *S = (Audio *)*pp;
    u32 w = S->w, r = S->r, n = w - r;
    BARRIER;
    S->callbacks++;
    if (S->movie) { // buffered movie: the sound follows the picture clock
        i32 el = (i32)(ticks() - S->start_tick);
        if (S->movie < 2 || el < 0)
            S->playing = 0;
        else {
            u32 v = S->r0 + (u32)((double)el * (4096.0 * 48000.0 / 49875000.0));
            if ((i32)(v - r) > 4800 && (i32)(w - v) >= 256) {
                r = v;
                n = w - r;
                S->skips++;
            }
            if (n >= 256)
                S->playing = 1;
            else if (S->playing) {
                S->playing = 0;
                S->underruns++;
            }
        }
    } else {
        if (n > S->target + 9600) {
            r = w - S->target;
            n = S->target;
            S->skips++;
        } // more than 200 ms behind: catch up
        if (!S->playing && n >= S->target)
            S->playing = 1;
        if (S->playing && n < 256) {
            S->playing = 0;
            S->underruns++;
        }
    }
    float *o = S->o;
    for (i32 i = 0; i < 6 * 256; i++)
        o[i] = 0.0f;
    if (S->playing) {
        for (u32 i = 0; i < 256; i++) {
            short *e = &S->a[((r + i) & (RING - 1)) * 2];
            o[i] = (float)e[0] * (1.0f / 32768.0f);
            o[256 + i] = (float)e[1] * (1.0f / 32768.0f);
        }
        r += 256;
    }
    S->r = r;
    if (S->drv)
        S->submitted = audio_submit(S->drv, o);
    return 0;
}
static void quit(Audio *S) {
    if (S && S->drv) {
        u32 d = S->drv;
        S->drv = 0;
        audio_close(d);
    }
    launch_title(0, 0);
}
enum { XSTART, WSTART, SOCK, CLOSE, IOCTL, SETOPT, BIND, LISTEN, ACCEPT, RECV, SEND, WERR, SHUT, IMPORTS };
static const u8 ORDINALS[IMPORTS] = {51, 1, 3, 4, 6, 7, 11, 13, 14, 18, 22, 27, 5};
static i32 recv_all(u32 fn, u32 c, u8 *d, u32 n) {
    while (n) {
        i32 g = call_fn(fn, 1, c, (u32)d, n, 0, 0);
        if (g <= 0)
            return 0;
        d += g;
        n -= g;
    }
    return 1;
}
static i32 READ(void *io, u8 *d, u32 n) {
    u32 *q = io;
    return recv_all(q[0], q[1], d, n);
}
// State shared by the network, decode and main threads (the main one draws at every TV refresh).
typedef struct {
    u32 pos, end, ts, g, hd, n[STRIPS];
} Frame; // g: strips per JPEG (1, or 3 for 'CAS4'); hd: 1920x1080 with strips of 96 lines instead of 1280x720 with 64
typedef struct {
    u8 *res;
    volatile u32 write_idx, read_idx, read_pos;
    volatile u32 flush;
    u32 write_pos, delay;
    volatile u32 late;
    Frame q[QUEUE];
    u32 F[IMPORTS];
    u32 listener, buf, out_w, out_h;
    Jobs *jobs;
    Worker *self;
    Audio *S;
    u32 pitch[2], can_hd, last_hd, last_g, hd[SURFACES]; // [0]: 720p, [1]: 1080p
    u8 *px[2][SURFACES];
    u8 *shadow;
    u32 version[STRIPS], surface_version[SURFACES][STRIPS];
    u32 ts[SURFACES];
    volatile u32 written, displayed;
    volatile i32 base;
    volatile u32 connected, sock, stop;
    u32 sharp;
    volatile u32 shown, repeated, skips, starved, received, decoded, decode_ticks;
} State;
// Any connection that is not raw TCP: HTTP status, or start of a WebSocket (returns 1). 'first' holds the 4 bytes already read.
static i32 answer_http(State *E, u32 *io, u32 first) {
    u32 *F = E->F, c = io[1];
    Audio *S = E->S;
    char req[2000], rep[900], inf[600];
    *(u32 *)req = first;
    char *z = put_str(inf, "{\"cast\":"); // 4 or more: 1080p, 5: messages can be cut in pieces
    z = put_num(z, E->can_hd ? 5 : 3);
    z = put_str(z, ",\"name\":\"Xbox 360\",\"nom\":\"Xbox 360\",\"output\":\"");
    z = put_num(z, E->out_w);
    z = put_str(z, "x");
    z = put_num(z, E->out_h);
    z = put_str(z, "\",\"audio\":\"");
    z = put_hex(z, S->res);
    u32 val[] = {S->callbacks, S->w,        S->underruns, S->skips,   E->received,
                 E->shown,     E->repeated, E->skips,     E->starved, E->decode_ticks, E->sharp != 0, E->decoded};
    const char *nm = "audio_callbacks\0audio_received\0audio_underruns\0audio_skips\0frames\0shown\0repeated\0skipped\0starved\0decode_ticks\0sharp\0decoded";
    z = put_str(z, "\"");
    for (u32 i = 0; i < 12; i++) {
        z = put_str(z, ",\"");
        z = put_str(z, nm);
        z = put_str(z, "\":");
        z = put_num(z, val[i]);
        while (*nm)
            nm++;
        nm++;
    }
    put_str(z, "}");
    i32 k2 = handshake(io, req, rep, inf);
    if (k2 >= 0) {
        u32 l = 0;
        while (rep[l])
            l++;
        call_fn(F[SEND], 1, c, (u32)rep, l, 0, 0);
    }
    return k2;
}
static void network_main(State *E) {
    u32 *F = E->F, listener = E->listener, buf = E->buf;
    Jobs *jobs = E->jobs;
    Audio *S = E->S;
    u32 one;
    for (;;) {
        u32 c = call_fn(F[ACCEPT], 1, listener, 0, 0, 0, 0);
        if (c == 0xffffffff) {
            sleep_ms(30);
            continue;
        }
        one = 0;
        call_fn(F[IOCTL], 1, c, 0x8004667e, (u32)&one, 0, 0);
        one = 1;
        call_fn(F[SETOPT], 1, c, 6, 1, (u32)&one, 4);
        u32 ios[LANES][2], *io = ios[0];
        Stream fs[LANES], *fx = fs;
        for (u32 i = 0; i < LANES; i++) {
            ios[i][0] = F[RECV];
            fs[i].io = ios[i];
            fs[i].next = &fs[i];
            fs[i].ws = 0;
            fs[i].left = fs[i].mi = 0;
        }
        io[1] = c;
        u32 e[4 + STRIPS], have_tag = 0;
        one = 15000;
        call_fn(F[SETOPT], 1, c, 0xffff, 0x1006, (u32)&one, 4);
        if (!READ(io, (u8 *)e, 4)) {
            call_fn(F[CLOSE], 1, c, 0, 0, 0, 0);
            continue;
        }
        if (e[0] == TAG('C', 'A', 'S', '2') || e[0] == TAG('C', 'A', 'S', '4') || e[0] == TAG('S', 'O', 'N', 'S') || e[0] == TAG('D', 'E', 'L', 'A') || e[0] == TAG('F', 'I', 'L', 'M') ||
            e[0] == TAG('V', 'O', 'I', 'E') || e[0] == TAG('T', 'E', 'S', 'T'))
            have_tag = 4;
        else {
            i32 k2 = answer_http(E, io, e[0]);
            if (k2 < 1) {
                call_fn(F[SHUT], 1, c, 1, 0, 0, 0);
                sleep_ms(30);
                call_fn(F[CLOSE], 1, c, 0, 0, 0, 0);
                continue;
            }
            fx->ws = 1;
        }
        S->movie = 0;
        S->target = 4800;
        S->r = S->w;
        S->r0 = S->w;
        S->playing = 0;
        S->underruns = S->skips = E->received = E->shown = E->repeated = E->skips = E->starved = E->decoded = E->decode_ticks = 0;
        E->delay = 1218;
        E->late = 0;
        E->displayed = E->written;
        E->sock = c;
        E->stop = 0;
        u32 first = 1, lane_count = 1, lane = 0;
        BARRIER;
        for (;;) {
            if (!fx->ws)
                fx = &fs[lane++ % lane_count]; // raw TCP: whole messages arrive in turn on the parallel connections
            // messages: see docs/PROTOCOL.md
            if (!have_tag && !stream_read(&fx, (u8 *)e, 4))
                break;
            have_tag = 0;
            if (e[0] == TAG('T', 'E', 'S', 'T')) { // speed test: read and drop m bytes, then answer
                u32 m, ok2 = 1;
                if (!stream_read(&fx, (u8 *)&m, 4) || m > 0x400000)
                    break;
                while (m && ok2) {
                    u32 g = m < MAX_FRAME ? m : MAX_FRAME;
                    ok2 = stream_read(&fx, (u8 *)buf, g);
                    m -= g;
                }
                u8 echo[3] = {0x82, 1, 8};
                if (!ok2 || (i32)call_fn(F[SEND], 1, c, (u32)echo + (fx->ws ? 0 : 2), fx->ws ? 3 : 1, 0, 0) <= 0)
                    break;
                continue;
            }
            if (e[0] == TAG('S', 'O', 'N', 'S')) {
                u32 n;
                if (!stream_read(&fx, (u8 *)&n, 4) || n & 3 || n > 65536)
                    break;
                n >>= 2;
                while (S->w + n - S->r > RING && S->movie && !E->stop)
                    sleep_ms(2);
                while (n) {
                    u32 o = S->w & (RING - 1), g = RING - o;
                    if (g > n)
                        g = n;
                    if (!stream_read(&fx, (u8 *)&S->a[o * 2], g * 4))
                        break;
                    BARRIER;
                    S->w += g;
                    n -= g;
                }
                if (n)
                    break;
                continue;
            }
            if (e[0] == TAG('V', 'O', 'I', 'E')) {
                u32 m;
                if (!stream_read(&fx, (u8 *)&m, 4) || m < 1 || m > LANES || lane_count > 1)
                    break;
                u32 tries = 0;
                while (lane_count < m && tries++ < 150) {
                    u32 z = call_fn(F[ACCEPT], 1, listener, 0, 0, 0, 0);
                    if (z == 0xffffffff) {
                        sleep_ms(20);
                        continue;
                    }
                    one = 0;
                    call_fn(F[IOCTL], 1, z, 0x8004667e, (u32)&one, 0, 0);
                    one = 15000;
                    call_fn(F[SETOPT], 1, z, 0xffff, 0x1006, (u32)&one, 4);
                    ios[lane_count][1] = z;
                    if (fx->ws) {
                        u32 q;
                        if (!READ(ios[lane_count], (u8 *)&q, 4) || answer_http(E, ios[lane_count], q) != 1) {
                            call_fn(F[SHUT], 1, z, 1, 0, 0, 0);
                            call_fn(F[CLOSE], 1, z, 0, 0, 0, 0);
                            continue;
                        }
                        fs[lane_count].ws = 1;
                    }
                    one = 1;
                    call_fn(F[SETOPT], 1, z, 6, 1, (u32)&one, 4);
                    lane_count++;
                }
                lane = 0;
                if (lane_count < m)
                    break;
                for (u32 i = 0; i < m; i++)
                    fs[i].next = &fs[(i + 1) % m];
                fx = fs;
                u8 ok1[3] = {0x82, 1, 9};
                call_fn(F[SEND], 1, c, (u32)ok1 + (fx->ws ? 0 : 2), fx->ws ? 3 : 1, 0, 0);
                continue;
            }
            if (e[0] == TAG('D', 'E', 'L', 'A') || e[0] == TAG('F', 'I', 'L', 'M')) {
                u32 m;
                if (!stream_read(&fx, (u8 *)&m, 4) || m < 40 || m > 8000)
                    break;
                if (e[0] == TAG('F', 'I', 'L', 'M'))
                    S->movie = 1;
                E->delay = m * 12176 / 1000;
                S->target = m * 48;
                continue;
            }
            if ((e[0] != TAG('C', 'A', 'S', '2') && e[0] != TAG('C', 'A', 'S', '4')) || !stream_read(&fx, (u8 *)(e + 1), sizeof e - 4))
                break;
            u32 tot = 0, ok = 1;
            for (i32 i = 0; i < STRIPS; i++) {
                if (e[4 + i] > MAX_FRAME)
                    ok = 0;
                tot += (e[4 + i] + 127) & ~127u;
            }
            u32 hd = E->can_hd && e[1] == 1920 && e[2] == 1080;
            if (!ok || (!hd && (e[1] != 1280 || e[2] != 720)) || tot > MAX_FRAME)
                break;
            u32 o = E->write_pos & (STORE - 1), pos = o + tot > STORE
                                                          ? E->write_pos + STORE - o
                                                          : E->write_pos; // contiguous: skip the end of the store if needed
            while ((pos + tot - E->read_pos > STORE || E->write_idx - E->read_idx >= QUEUE - 1) && !E->stop)
                sleep_ms(1);
            if (E->stop)
                break;
            Frame *q = &E->q[E->write_idx % QUEUE];
            u32 a = (u32)E->res + (pos & (STORE - 1));
            q->pos = pos;
            q->end = pos + tot;
            q->ts = e[3];
            q->hd = hd;
            q->g = e[0] == TAG('C', 'A', 'S', '4') ? 3 : 1;
            for (i32 i = 0; i < STRIPS; i++) {
                q->n[i] = e[4 + i];
                if (e[4 + i] && !stream_read(&fx, (u8 *)a, e[4 + i])) {
                    ok = 0;
                    break;
                }
                a += (e[4 + i] + 127) & ~127u;
            }
            if (!ok)
                break;
            i32 d = (i32)(ticks() - e[3]);
            if (first) {
                E->base = d;
                if (S->movie) {
                    S->start_tick = ticks() + E->delay;
                    BARRIER;
                    S->movie = 2;
                }
            } else if (S->movie)
                ;
            else if (d - E->base < 0)
                E->base = d;
            else if (!(E->received & 7))
                E->base++;
            first = 0;
            E->write_pos = q->end;
            E->received++;
            BARRIER;
            E->write_idx++;
            u8 reply[3] = {0x82, 1, 1};
            if (E->late) {
                reply[2] = E->late;
                E->late = 0;
            }
            if ((i32)call_fn(F[SEND], 1, c, (u32)reply + (fx->ws ? 0 : 2), fx->ws ? 3 : 1, 0, 0) <= 0)
                break;
        }
        E->flush = 1;
        BARRIER;
        while (E->read_idx != E->write_idx)
            sleep_ms(1);
        E->connected = 0;
        E->sock = 0;
        BARRIER;
        E->flush = 0;
        S->movie = 0;
        S->r = S->w;
        for (u32 i = 0; i < lane_count; i++)
            call_fn(F[CLOSE], 1, ios[i][1], 0, 0, 0, 0);
    }
}
// Shares the strips of a frame between the threads.
static void start_frame(State *E, Frame *q, u32 set, u32 k) {
    Jobs *jobs = E->jobs;
    Set *s = &jobs->s[set % SETS];
    u32 g = q->g, hd = q->hd, pitch = E->pitch[hd], hb = (hd ? 96 : 64) * g, width = hd ? 1920 : 1280, height = hd ? 1080 : 720,
        a = (u32)E->res + (q->pos & (STORE - 1));
    s->start = ticks();
    s->pitch = pitch;
    s->done = s->bad = 0;
    if (hd != E->last_hd) { // other size: the working copy starts again from black
        for (u32 i = 0; i < 1080 * E->pitch[E->can_hd] / 4; i++)
            ((u32 *)E->shadow)[i] = 0xff000000;
        for (u32 i = 0; i < STRIPS; i++)
            E->version[i]++;
    }
    E->last_hd = hd;
    E->last_g = g;
    if ((i32)(s->start - q->ts - (u32)E->base) - (i32)E->delay > 0)
        E->late = 3;
    for (u32 i = 0; i < STRIPS; i++) {
        Strip *b = &s->b[i];
        u32 y = i * hb;
        b->src = (u8 *)a;
        b->n = q->n[i];
        b->res = 0;
        a += (b->n + 127) & ~127u;
        b->h = y >= height ? 0 : height - y < hb ? height - y : hb;
        b->dst = E->px[hd][k] + y * pitch;
        b->shadow = E->shadow + y * pitch;
        if (b->n && jpeg_size(b->src, b->n) != (width << 16 | b->h)) {
            b->n = 0;
            s->bad = 1;
        }
        b->copy = 0;
        for (u32 j = i * g; j < i * g + g && j < STRIPS; j++) {
            if (b->n)
                E->version[j]++;
            if (b->h && (E->surface_version[k][j] != E->version[j] || E->hd[k] != hd))
                b->copy = 1;
            E->surface_version[k][j] = E->version[j];
        }
        b->over = 0;
    }
    E->ts[k] = q->ts;
    E->hd[k] = hd;
    BARRIER;
    jobs->limit += STRIPS;
}
// Decode thread: prepares the frames slightly ahead of the display, and decodes like the other threads. Up to 3 frames are
// shared at once, so no thread waits for the end of a frame. Replies: 2 = unreadable frame, 3 = running late (the sender lightens).
static void decode_main(State *E) {
    Jobs *jobs = E->jobs;
    u32 started = 0, finished = 0, last_end = ticks();
    for (;;) {
        u32 moved = 0;
        Set *s = &jobs->s[finished % SETS];
        if (started != finished && s->done == STRIPS) { // the oldest frame is ready
            BARRIER;
            for (i32 i = 0; i < STRIPS; i++)
                if (s->b[i].res)
                    s->bad = 1;
            if (s->bad)
                E->late = 2;
            u32 now = ticks();
            E->decode_ticks += now - ((i32)(last_end - s->start) > 0 ? last_end : s->start);
            last_end = now;
            E->decoded++;
            Frame *q = &E->q[E->read_idx % QUEUE];
            BARRIER;
            E->written++;
            E->connected = 1;
            BARRIER;
            E->read_pos = q->end;
            BARRIER;
            E->read_idx++;
            finished++;
            moved = 1;
        }
        u32 going = started - finished, next = E->read_idx + going;
        if (next != E->write_idx && going < SETS - 1) {
            BARRIER;
            Frame *q = &E->q[next % QUEUE];
            if (E->flush) {
                if (!going) {
                    E->read_pos = q->end;
                    BARRIER;
                    E->read_idx++;
                    moved = 1;
                }
            } else if (E->written + going - E->displayed < SURFACES - 2 && (!going || (q->hd == E->last_hd && q->g == E->last_g))) {
                start_frame(E, q, started, (E->written + going + 1) % SURFACES);
                started++;
                moved = 1;
            }
        }
        if (work(E->self) || moved)
            continue;
        if (started != finished)
            RELAX;
        else
            sleep_ms(1);
    }
}
__attribute__((section(".text.entry"), noreturn)) void entry(u32 *ls) {
    char s[200], *p;
    u32 v[24], F[IMPORTS], x = 0, buf = 0, sz = 0, mod = 0;
    for (i32 i = 0; i < 24; i++)
        v[i] = 0;
    get_video_mode(v);
    u32 pack = get_av_pack();
    p = put_str(s, "Output ");
    p = put_num(p, v[0]);
    p = put_str(p, "x");
    p = put_num(p, v[1]);
    p = put_str(p, v[2] ? "i" : "p");
    p = put_str(p, v[3] ? " 16/9" : " 4/3");
    p = put_str(p, v[4] ? " HD" : " SD");
    p = put_str(p, " cable ");
    p = put_num(p, pack);
    char *q = p;
    draw_screen(ls, 0, s, 0.1f);
    u32 r = call_fn(kernel_export(405), (u32) "xam.xex", (u32)&mod, 0, 0, 0, 0);
    for (i32 i = 0; i < IMPORTS; i++) {
        F[i] = 0;
        if (get_proc_address(mod, ORDINALS[i], &F[i]) && !x)
            x = 1000 + i;
    }
    // XamResetInactivity: called while casting, like video apps do, so the console does not dim the picture or turn off.
    // It only says "someone is here", no setting is changed: the normal screen saver comes back after the cast.
    u32 stay_awake = 0, last_awake = 0;
    get_proc_address(mod, 0x1a1, &stay_awake);
    u32 os = MAX_FRAME + 0x1000 + WORKERS * ((sizeof(Worker) + 255) & ~127u);
    u32 oe = (os + sizeof(Audio) + 127) & ~127u;
    sz = oe + sizeof(State);
    Audio *S = 0;
    nt_allocate(&buf, &sz, 0x3000, 4, 0);
    Jobs *jobs = (Jobs *)(buf + MAX_FRAME);
    Worker *self = 0;
    if (buf) {
        jobs->taken = jobs->limit = 0;
        for (i32 i = 0; i < SETS * STRIPS; i++)
            jobs->s[i / STRIPS].b[i % STRIPS].over = 1;
        for (i32 i = 0; i < WORKERS; i++) {
            Worker *f = (Worker *)(buf + MAX_FRAME + 0x1000 + i * ((sizeof(Worker) + 255) & ~127u));
            f->t = jobs;
            if (!i) {
                self = f;
                continue;
            }
            u32 h = 0, id = 0;
            if (create_thread(&h, 0x10000, &id, 0, (void *)worker_main, f, 0x01000000u << i) < 0)
                x = 2000 + i;
        }
    }
    if (buf) {
        S = (Audio *)(buf + os);
        S->movie = 0;
        S->target = 4800;
        S->w = S->r = S->drv = S->playing = S->callbacks = S->underruns = S->skips = 0;
        u32 cb[2] = {(u32)audio_callback, (u32)S}, d = 0;
        S->res = audio_open(cb, &d);
        if (S->res >= 0)
            S->drv = d;
    }
    void *T[2][SURFACES];
    State *E = 0;
    if (buf) {
        E = (State *)(buf + oe);
        for (u32 i = 0; i < sizeof(State) / 4; i++)
            ((u32 *)E)[i] = 0;
        u32 om = 0, oz = 1088 * 7680;
        nt_allocate(&om, &oz, 0x3000, 4, 0);
        if (!om)
            x = 3200;
        u32 rm = 0, rz = STORE;
        nt_allocate(&rm, &rz, 0x3000, 4, 0);
        if (!rm)
            x = 3201;
        for (i32 i = 0; i < 2 * SURFACES && rm; i++) { // 720p surfaces, then 1080p ones (optional)
            u32 lr[2] = {0, 0}, hd = i >= SURFACES, k = i % SURFACES;
            void *t = create_texture((void *)rm, hd ? 1920 : 1280, hd ? 1080 : 720);
            if (t) {
                lock_rect(t, 0, lr, 0, 0);
                unlock_rect(t, 0);
            }
            if (!lr[1] || lr[0] > 7680) {
                if (!hd)
                    x = 3000 + i;
                break;
            }
            T[hd][k] = t;
            E->pitch[hd] = lr[0];
            E->px[hd][k] = (u8 *)lr[1];
            E->can_hd = i == 2 * SURFACES - 1;
        }
        E->res = (u8 *)rm;
        E->shadow = (u8 *)om;
        for (u32 i = 0; i < STRIPS; i++)
            E->version[i] = 1;
    }
    if (r || x || !buf) {
        p = put_str(q, " INIT ERROR ");
        p = put_hex(p, r);
        p = put_str(p, " ");
        p = put_num(p, x);
        for (;;) {
            draw_screen(ls, 0, s, 1.0f);
            if (buttons() & 0x2000)
                launch_title(0, 0);
        }
    }
    u8 cfg[16];
    for (i32 i = 0; i < 16; i++)
        cfg[i] = 0;
    cfg[0] = 13;
    cfg[1] = 1;
    cfg[3] = 10;
    cfg[4] = 255;
    cfg[5] = 32;
    u32 e1 = call_fn(F[XSTART], 1, (u32)cfg, 0, 0, 0, 0);
    u32 wd[128];
    u32 e2 = call_fn(F[WSTART], 1, 0x0202, (u32)wd, 0, 0, 0);
    u32 listener = call_fn(F[SOCK], 1, 2, 1, 6, 0, 0), one = 1;
    u32 ad[4] = {0x00020000 | PORT, 0, 0, 0};
    u32 e3 = call_fn(F[SETOPT], 1, listener, 0xffff, 0x5801, (u32)&one, 4);
    one = 1;
    call_fn(F[SETOPT], 1, listener, 0xffff, 4, (u32)&one, 4);
    u32 e4 = call_fn(F[BIND], 1, listener, (u32)ad, 16, 0, 0), e5 = call_fn(F[LISTEN], 1, listener, 8, 0, 0, 0);
    one = 1;
    call_fn(F[IOCTL], 1, listener, 0x8004667e, (u32)&one, 0, 0);
    p = put_str(q, e1 | e2 | e4 | e5 ? "  NETWORK ERROR " : "  ready, port ");
    if (e1 | e2 | e4 | e5) {
        p = put_num(p, e1);
        p = put_str(p, " ");
        p = put_num(p, e2);
        p = put_str(p, " ");
        p = put_num(p, e3);
        p = put_str(p, " ");
        p = put_num(p, e4);
        p = put_str(p, " ");
        p = put_num(p, e5);
    } else
        p = put_num(p, PORT);
    p = put_str(p, "   (B: quit)");
    for (i32 i = 0; i < IMPORTS; i++)
        E->F[i] = F[i];
    E->listener = listener;
    E->buf = buf;
    E->out_w = v[0];
    E->out_h = v[1];
    E->jobs = jobs;
    E->self = self;
    E->S = S;
    {
        u32 h = 0, id = 0;
        create_thread(&h, 0x10000, &id, 0, (void *)decode_main, E, 0x20000000u);
        create_thread(&h, 0x10000, &id, 0, (void *)network_main, E, 0x10000000u);
    }
    // The screen is 1920x1080. 720p frames are enlarged with a sharp filter (Catmull-Rom), better than the plain bilinear one.
    static const char SHARP[] =
        "sampler2D s:register(s0);float4 main(float2 t:TEXCOORD0,float4 c:TEXCOORD1):COLOR0{"
        "float2 z=float2(1280,720),p=t*z,q=floor(p-.5)+.5,f=p-q,"
        "a=f*(-.5+f*(1-.5*f)),b=1+f*f*(-2.5+1.5*f),d=f*(.5+f*(2-1.5*f)),e=f*f*(-.5+.5*f),"
        "m=b+d,u=(q+d/m)/z,v=(q-1)/z,w=(q+2)/z;"
        "float A=m.x*a.y,B=a.x*m.y,C=m.x*m.y,D=e.x*m.y,E=m.x*e.y;"
        "return float4((tex2D(s,float2(u.x,v.y)).rgb*A+tex2D(s,float2(v.x,u.y)).rgb*B+tex2D(s,u).rgb*C"
        "+tex2D(s,float2(w.x,u.y)).rgb*D+tex2D(s,float2(u.x,w.y)).rgb*E)/(A+B+C+D+E),1);}";
    u32 plain = ls[5], sharp = 0, *code = 0, *errors = 0;
    if (compile_shader(SHARP, sizeof SHARP - 1, "main", "ps_3_0", &code, &errors) >= 0 && code)
        sharp = create_pixel_shader(call_fn((*(u32 **)code)[3], (u32)code, 0, 0, 0, 0, 0));
    E->sharp = sharp;
    if (!sharp)
        sharp = plain;
    u32 old_texture = ls[1], old_w = ls[7], old_h = ls[8];
    for (;;) {
        if (!E->connected) {
            ls[1] = old_texture;
            ls[7] = old_w;
            ls[8] = old_h;
            ls[5] = plain;
            draw_screen(ls, 0, s, 0.5f);
            if (buttons() & 0x2000)
                quit(S);
            continue;
        }
        if (stay_awake && ticks() - last_awake > 12176) { // once per second
            last_awake = ticks();
            call_fn(stay_awake, 0, 0, 0, 0, 0, 0);
        }
        u32 displayed = E->displayed, avail = E->written - displayed, now = ticks();
        BARRIER;
#define DUE(q) ((i32)(now - E->ts[(q) % SURFACES] - (u32)E->base) - (i32)E->delay)
        if (!avail)
            E->starved++;
        else if (DUE(displayed + 1) >= 0) {
            displayed++;
            while (E->written != displayed && DUE(displayed + 1) > 250) {
                displayed++;
                E->skips++;
            }
            E->shown++; // one frame per refresh; skip when more than 20 ms late
            u32 lr[2];
            void *t = T[E->hd[displayed % SURFACES]][displayed % SURFACES];
            lock_rect(t, 0, lr, 0, 0);
            unlock_rect(t, 0);
            BARRIER;
            E->displayed = displayed;
        } else
            E->repeated++;
        u32 hd = E->hd[displayed % SURFACES];
        ls[1] = (u32)T[hd][displayed % SURFACES];
        ls[5] = hd ? plain : sharp;
        ls[7] = hd ? 1920 : 1280;
        ls[8] = hd ? 1080 : 720;
        draw_screen(ls, 0, " ", 0.0f);
        if (buttons() & 0x2000) {
            E->stop = 1;
            if (E->sock)
                call_fn(F[SHUT], 1, E->sock, 2, 0, 0, 0);
            while (E->connected)
                sleep_ms(10);
            while (buttons() & 0x2000)
                sleep_ms(10);
        }
    }
}
