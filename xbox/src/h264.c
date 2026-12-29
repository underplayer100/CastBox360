// h264.c - the H.264 half of CastBox360, grafted into GPU Player 360 by build.py.
// The player thinks it reads a file: its calls to CreateFile, GetFileSizeEx, ReadFile, SetFilePointerEx and CloseHandle
// come here, and we give it what the PC sends (a live Matroska stream). At the end we go back to default.xex.
#include "common.h"
#include "web.h"
#define T ((Tv *)0x82dcfa40)      // free, zeroed end of the writable data of the player (448 bytes)
#define PLAYER_QUIT 0x190         // FFPlayer::m_quit
#define PLAYER_OPENED 0x42c       // FFPlayer::m_opened: it knows the film, and starts to play
#define LANES 3
typedef struct {
    u32 F[IMPORTS];
    u32 listener, player, over, error, busy, fresh, told;
    u32 session, got; // the cast in progress (0: a sender that cannot resume), and how many bytes of its film were received
    Stream *cur;      // the connection that has the next piece
    u32 io[LANES][2];
    Stream s[LANES];
    Guest guests[GUESTS];
} Tv;
_Static_assert(sizeof(Tv) <= 448, "no room for this");
// Our compiler saves only half of the 64-bit registers: each way in saves them whole.
#define WAY_IN(name, before)                                                                                                     \
    __asm__(".section .text.entry,\"ax\"\n" #name "_in:\n mflr 0\n stwu 1,-0x110(1)\n stw 0,0x14(1)\n"                          \
            ".irp n,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31\n .long 0xf8010000|(\\n<<21)|(0x20+8*(\\n-14))\n .endr\n" \
            before "\n bl " #name "\n"                                                                                           \
            ".irp n,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31\n .long 0xe8010000|(\\n<<21)|(0x20+8*(\\n-14))\n .endr\n" \
            " lwz 0,0x14(1)\n mtlr 0\n addi 1,1,0x110\n blr\n")
__asm__(".section .text.entry,\"ax\"\n.globl entry\nentry:\n b tv_open_in\n b tv_size_in\n b tv_read_in\n b tv_seek_in\n b tv_close_in\n b tv_clock_in\n"
        // the clock of the player first (0x82250650, FFPlayer::Clock), then tv_clock with its answer in f1
        "tv_clock_in:\n mflr 0\n stwu 1,-0x80(1)\n stw 0,0x78(1)\n stw 3,0x70(1)\n lis 12,0x8225\n ori 12,12,0x0650\n mtctr 12\n bctrl\n"
        " lwz 3,0x70(1)\n lwz 0,0x78(1)\n mtlr 0\n addi 1,1,0x80\n b tv_pick_in\n");
WAY_IN(tv_open, " mr 4,30");
WAY_IN(tv_size, "");
WAY_IN(tv_read, "");
WAY_IN(tv_seek, "");
WAY_IN(tv_close, "");
WAY_IN(tv_pick, "");

static void sleep_ms(i32 ms) {
    long long t = -(long long)ms * 10000;
    call_fn(kernel_export(90), 1, 0, (u32)&t, 0, 0, 0);
}
static i32 stopped(void) { return *(volatile u32 *)(T->player + PLAYER_QUIT) != 0; }
static i32 visitor(void);
enum { SILENCE = 1 };
// One recv, up to n bytes. 0 = this connection is over (T->error says why), the player stops, or newer connections replace it.
// The connection never blocks: a recv that ran out of time would leave it unusable.
static i32 some(u32 c, u8 *d, u32 n) {
    i32 patience = T->busy ? 700 : T->session ? 8000 : 5000; // 2, 24 or 15 seconds
    T->error = SILENCE;
    for (i32 k = 0; k < patience && !stopped(); k++) {
        i32 g = call_fn(T->F[RECV], 1, c, (u32)d, n, 0, 0);
        if (g > 0) {
            T->error = 0;
            return g;
        }
        u32 e = g ? call_fn(T->F[WERR], 0, 0, 0, 0, 0, 0) : 0;
        if (e != 10035) {
            T->error = e;
            return 0;
        }
        // nothing comes: the PC may have lost this connection, and be at the door with new ones
        if (!T->busy && T->session && !(k & 7) && visitor()) {
            T->fresh = 1;
            return 0;
        }
        sleep_ms(3);
    }
    return 0;
}
static i32 READ(void *io, u8 *d, u32 n) {
    while (n) {
        i32 g = some(((u32 *)io)[1], d, n);
        if (g <= 0)
            return 0;
        d += g;
        n -= g;
    }
    return 1;
}
static void hang_up(u32 c, i32 politely) {
    if (politely) {
        call_fn(T->F[SHUT], 1, c, 1, 0, 0, 0);
        sleep_ms(30);
    }
    call_fn(T->F[CLOSE], 1, c, 0, 0, 0, 0);
}
static void go_back(void) {
    T->over = 1;
    u8 bye[4] = {0x88, 2, 4000 >> 8, 4000 & 255}; // stopped with the controller: the PC must not connect again
    if (stopped()) {
        for (volatile i32 i = 0; i < LANES; i++) // on all of them: one that closes without a word looks like an accident
            if (T->io[i][1] && T->s[i].ws) {
                call_fn(T->F[SEND], 1, T->io[i][1], (u32)bye, 4, 0, 0);
                call_fn(T->F[SHUT], 1, T->io[i][1], 1, 0, 0, 0);
            }
        sleep_ms(200); // time to leave
    }
    for (volatile i32 i = 0; i < LANES; i++)
        if (T->io[i][1])
            hang_up(T->io[i][1], 0);
    if (T->listener)
        call_fn(T->F[CLOSE], 1, T->listener, 0, 0, 0, 0);
    call_fn(0x8284fe10, (u32) "game:\\default.xex", 0, 0, 0, 0, 0); // XamLoaderLaunchTitle
    for (;;)
        sleep_ms(1000);
}
static i32 start_network(void) {
    u32 mod = 0, one = 1, *F = T->F;
    if (call_fn(kernel_export(405), (u32) "xam.xex", (u32)&mod, 0, 0, 0, 0))
        return 0;
    for (i32 i = 0; i < IMPORTS; i++)
        if (call_fn(kernel_export(407), mod, ORDINALS[i], (u32)&F[i], 0, 0, 0))
            return 0;
    u32 cfg[4] = {0x0d01000a, 0xff200000, 0, 0}, wd[128]; // the same settings as cast.c
    if (call_fn(F[XSTART], 1, (u32)cfg, 0, 0, 0, 0) | call_fn(F[WSTART], 1, 0x0202, (u32)wd, 0, 0, 0))
        return 0;
    u32 l = T->listener = call_fn(F[SOCK], 1, 2, 1, 6, 0, 0);
    call_fn(F[SETOPT], 1, l, 0xffff, 0x5801, (u32)&one, 4);
    one = 1;
    call_fn(F[SETOPT], 1, l, 0xffff, 4, (u32)&one, 4);
    u32 ad[4] = {0x00020000 | PORT, 0, 0, 0};
    if (call_fn(F[BIND], 1, l, (u32)ad, 16, 0, 0) | call_fn(F[LISTEN], 1, l, 8, 0, 0, 0))
        return 0;
    one = 1;
    call_fn(F[IOCTL], 1, l, 0x8004667e, (u32)&one, 0, 0);
    return 1;
}
static u32 be32(const u8 *b) { return (u32)b[0] << 24 | b[1] << 16 | b[2] << 8 | b[3]; }
// Talks with a new connection until it says what it wants, in *tag. Returns 0 if it only asked for the status, or left.
static i32 hello(Stream *s, u32 *io, u32 *tag) {
    u32 *F = T->F, one = 0x10000;
    call_fn(F[SETOPT], 1, io[1], 0xffff, 0x1002, (u32)&one, 4);
    s->next = s;
    s->io = io;
    s->ws = s->left = s->mi = 0;
    if (*tag == TAG('H', '2', '6', '4') || *tag == TAG('J', 'P', 'E', 'G'))
        return 1; // plain TCP
    char req[2000] __attribute__((aligned(4))), rep[900];
    *(u32 *)req = *tag;
    i32 r = handshake(io, req, rep, T->cur ? "{\"mode\":\"h264\",\"cast\":7,\"busy\":1,\"name\":\"Xbox 360\",\"nom\":\"Xbox 360\"}"
                                          : "{\"mode\":\"h264\",\"cast\":7,\"busy\":0,\"name\":\"Xbox 360\",\"nom\":\"Xbox 360\"}");
    if (r < 0)
        return 0;
    u32 l = 0;
    while (rep[l])
        l++;
    call_fn(F[SEND], 1, io[1], (u32)rep, l, 0, 0);
    s->ws = r;
    return r && stream_read(&s, (u8 *)tag, 4);
}
// Puts the connections of a cast in place of the old ones, and says from where the film must go on.
static i32 join(Stream *first, u32 *io) {
    u32 *F = T->F, n, have = 1, c[LANES] = {io[1], 0, 0};
    u8 v[8], w[8];
    if (!stream_read(&first, v, 8) || !be32(v) || (n = be32(v + 4)) < 1 || n > LANES)
        return 0;
    if (T->cur && be32(v) != T->session)
        go_back(); // another cast: start from the beginning
    for (i32 k = 0; k < 250 && have < n && !stopped(); k++) {
        u32 tag, one[2] = {F[RECV], next_guest(F, T->listener, T->guests, &tag)};
        if (!one[1]) {
            sleep_ms(10);
            continue;
        }
        Stream s, *p = &s;
        u32 i = 0;
        if (hello(&s, one, &tag) && s.ws && tag == TAG('L', 'A', 'N', 'E') && stream_read(&p, w, 8) && be32(w) == be32(v))
            i = be32(w + 4);
        if (!i || i >= n || c[i]) {
            hang_up(one[1], 1);
            continue;
        }
        c[i] = one[1];
        have++;
    }
    if (have < n) {
        for (u32 i = 1; i < LANES; i++)
            if (c[i])
                hang_up(c[i], 0);
        return 0;
    }
    for (u32 i = 0; i < LANES; i++) {
        if (T->io[i][1])
            hang_up(T->io[i][1], 0);
        T->io[i][0] = F[RECV];
        T->io[i][1] = c[i];
        Stream *s = &T->s[i];
        s->next = &T->s[i + 1 < n ? i + 1 : 0];
        s->io = T->io[i];
        s->ws = 1;
        s->left = s->mi = 0;
    }
    T->session = be32(v);
    T->cur = T->s;
    T->told = 0;
    u8 go[7] = {0x82, 5, 9, T->got >> 24, T->got >> 16, T->got >> 8, T->got};
    call_fn(F[SEND], 1, c[0], (u32)go, 7, 0, 0);
    return 1;
}
// Looks at the door, once. Returns 1 when somebody sends a film: T->cur is then ready to be read.
static i32 visitor(void) {
    u32 tag = 0, io[2] = {T->F[RECV], next_guest(T->F, T->listener, T->guests, &tag)};
    if (!io[1])
        return 0;
    Stream s;
    i32 r = 0;
    T->busy = 1;
    if (hello(&s, io, &tag)) {
        if (tag == TAG('H', 'V', 'I', 'D') && s.ws)
            r = join(&s, io);
        else if (T->cur || tag != TAG('H', '2', '6', '4'))
            go_back(); // someone wants the other program, or another cast
        else {
            T->io[0][0] = io[0];
            T->io[0][1] = io[1];
            T->s[0] = s;
            T->s[0].next = T->cur = &T->s[0];
            T->s[0].io = T->io[0];
            r = 1;
        }
    }
    T->busy = 0;
    if (!r)
        hang_up(io[1], 1);
    return r;
}
// CreateFile: opens the network and waits for the PC (30 seconds at most).
__attribute__((used)) static u32 tv_open(const char *path, u32 player) {
    T->player = player;
    T->listener = T->over = T->busy = T->fresh = T->told = T->session = T->got = 0;
    T->cur = 0;
    for (volatile i32 i = 0; i < LANES; i++)
        T->io[i][1] = 0;
    no_guests(T->guests);
    if (!start_network())
        go_back();
    for (i32 k = 0; k < 1500 && !stopped(); k++) {
        if (visitor())
            return 0x360;
        sleep_ms(20);
    }
    go_back();
    return 0xffffffff;
}
// GetFileSizeEx: unknown (-1), so the player reads straight ahead.
__attribute__((used)) static u32 tv_size(u32 file, i32 *size) {
    size[0] = size[1] = -1;
    return 1;
}
// ReadFile: whatever has arrived. When the connections are lost, the TV keeps its last picture while the PC comes back with
// new ones; it then sends exactly what is missing, so the player never knows.
__attribute__((used)) static u32 tv_read(u32 file, u8 *d, u32 n, u32 *got) {
    *got = 0;
    if (T->over)
        return 1; // the end of the file: the player asks again several times
    // opening takes a few seconds, and reads very little: tell the PC when it is over, so it does not blame the network
    if (T->session && !T->told && *(volatile u32 *)(T->player + PLAYER_OPENED)) {
        u8 ready[3] = {0x82, 1, 10};
        T->told = 1;
        call_fn(T->F[SEND], 1, T->io[0][1], (u32)ready, 3, 0, 0);
    }
    for (;;) {
        Stream *s = T->cur;
        i32 g = 0;
        if (!s->ws || next_message(s))
            g = some(((u32 *)s->io)[1], d, s->ws && s->left < n ? s->left : n);
        if (g > 0) {
            if (s->ws)
                unmask(s, d, g);
            if (!s->left)
                T->cur = s->next;
            T->got += g;
            *got = g;
            return 1;
        }
        if (T->fresh) {
            T->fresh = 0;
            continue;
        }
        // closed by the PC, silent for too long, or a sender that cannot resume: no need to play what is left
        if (!T->session || s->ws == 2 || T->error == SILENCE || stopped())
            go_back();
        i32 k = s->ws == 3 ? 1000 : 400; // 20 seconds if it said it would come back, else 8: the browser may have been closed
        while (k-- && !stopped() && !visitor())
            sleep_ms(20);
        if (k < 0 || stopped())
            go_back();
    }
}
__attribute__((used)) static u32 tv_seek(u32 file) { return 0; }
__attribute__((used)) static u32 tv_close(u32 file) {
    go_back();
    return 1;
}
// The time that the player uses to choose the picture to show. It shows the newest one that is due, and drops the others. But a
// video has 60 pictures per second and a TV 59.94: every 17 seconds there is one too many, and around that moment the clock (it
// follows the sound, by steps of 5 ms) made two pictures due, then none, then two... 40 pictures were lost instead of one.
// So a picture that is only just due waits for the next refresh of the TV when there is an older one to show.
#define FRAMES 8
#define FRAME_PTS(i) (*(volatile double *)(player + 0x208 + 0x38 * (i)))  // FFPlayer::m_frames
#define FRAME_READY(i) (*(volatile u32 *)(player + 0x218 + 0x38 * (i)) == 1)
__attribute__((used)) static double tv_pick(double clock, u32 player) {
    double due = clock + 0.005, first = 1e9, second = 1e9; // the player shows what comes before due
    for (i32 i = 0; i < FRAMES; i++)
        if (FRAME_READY(i)) {
            double t = FRAME_PTS(i);
            if (t < first) {
                second = first;
                first = t;
            } else if (t < second)
                second = t;
        }
    return clock >= 0 && second <= due && second > due - 0.012 && first < second - 0.001 ? second - 0.0055 : clock;
}
