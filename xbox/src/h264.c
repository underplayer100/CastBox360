// h264.c - the H.264 half of CastBox360, grafted into GPU Player 360 by build.py.
// The player thinks it reads a file: its calls to CreateFile, GetFileSizeEx, ReadFile, SetFilePointerEx and CloseHandle
// come here, and we give it what the PC sends (a live Matroska stream). At the end we go back to default.xex.
#include "common.h"
#include "web.h"
#define T ((Tv *)0x82dcfa40)      // free, zeroed end of the writable data of the player (448 bytes)
#define PLAYER_QUIT 0x190         // FFPlayer::m_quit
typedef struct {
    u32 F[IMPORTS];
    u32 listener, sock, player, over, error, io[2];
    Stream s;
} Tv;
// Our compiler saves only half of the 64-bit registers: each way in saves them whole.
#define WAY_IN(name, before)                                                                                                     \
    __asm__(".section .text.entry,\"ax\"\n" #name "_in:\n mflr 0\n stwu 1,-0x110(1)\n stw 0,0x14(1)\n"                          \
            ".irp n,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31\n .long 0xf8010000|(\\n<<21)|(0x20+8*(\\n-14))\n .endr\n" \
            before "\n bl " #name "\n"                                                                                           \
            ".irp n,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31\n .long 0xe8010000|(\\n<<21)|(0x20+8*(\\n-14))\n .endr\n" \
            " lwz 0,0x14(1)\n mtlr 0\n addi 1,1,0x110\n blr\n")
__asm__(".section .text.entry,\"ax\"\n.globl entry\nentry:\n b tv_open_in\n b tv_size_in\n b tv_read_in\n b tv_seek_in\n b tv_close_in\n");
WAY_IN(tv_open, " mr 4,30");
WAY_IN(tv_size, "");
WAY_IN(tv_read, "");
WAY_IN(tv_seek, "");
WAY_IN(tv_close, "");

static void sleep_ms(i32 ms) {
    long long t = -(long long)ms * 10000;
    call_fn(kernel_export(90), 1, 0, (u32)&t, 0, 0, 0);
}
static i32 stopped(void) { return *(volatile u32 *)(T->player + PLAYER_QUIT) != 0; }
// One recv, up to n bytes. Gives up when the player stops, or after 15 seconds of silence. 0 = the end.
// The connection never blocks: a recv that ran out of time would leave it unusable.
static i32 some(u32 c, u8 *d, u32 n) {
    for (i32 k = 0; k < 5000 && !stopped(); k++) {
        i32 g = call_fn(T->F[RECV], 1, c, (u32)d, n, 0, 0);
        if (g >= 0)
            return g;
        u32 e = call_fn(T->F[WERR], 0, 0, 0, 0, 0, 0);
        if (e != 10035) {
            T->error = e;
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
static void go_back(void) {
    T->over = 1;
    u8 bye[4] = {0x88, 2, 4000 >> 8, 4000 & 255}; // stopped with the controller: the PC must not connect again
    if (T->sock && T->s.ws && stopped()) {
        call_fn(T->F[SEND], 1, T->sock, (u32)bye, 4, 0, 0);
        call_fn(T->F[SHUT], 1, T->sock, 1, 0, 0, 0);
        sleep_ms(200); // time to leave
    }
    if (T->sock)
        call_fn(T->F[CLOSE], 1, T->sock, 0, 0, 0, 0);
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
// CreateFile: opens the network and waits for the PC (30 seconds at most).
__attribute__((used)) static u32 tv_open(const char *path, u32 player) {
    T->player = player;
    T->sock = T->listener = T->over = 0;
    u32 *F = T->F;
    if (!start_network())
        go_back();
    Guest guests[GUESTS];
    no_guests(guests);
    for (i32 k = 0; k < 1500 && !stopped(); k++) {
        u32 tag = 0, one = 0x10000, c = next_guest(F, T->listener, guests, &tag);
        if (!c) {
            sleep_ms(20);
            continue;
        }
        call_fn(F[SETOPT], 1, c, 0xffff, 0x1002, (u32)&one, 4);
        T->io[0] = F[RECV];
        T->io[1] = c;
        Stream *s = &T->s;
        s->next = s;
        s->io = T->io;
        s->ws = s->left = s->mi = 0;
        char req[2000] __attribute__((aligned(4))), rep[900];
        *(u32 *)req = tag;
        i32 r = 2; // plain TCP
        if (tag != TAG('H', '2', '6', '4') && tag != TAG('J', 'P', 'E', 'G'))
            r = handshake(T->io, req, rep, "{\"mode\":\"h264\",\"cast\":6,\"name\":\"Xbox 360\",\"nom\":\"Xbox 360\"}");
        if (r == 0 || r == 1) {
            u32 l = 0;
            while (rep[l])
                l++;
            call_fn(F[SEND], 1, c, (u32)rep, l, 0, 0);
        }
        s->ws = r == 1;
        if (r == 1 && !stream_read(&s, (u8 *)&tag, 4))
            r = -1;
        if (r > 0 && tag == TAG('H', '2', '6', '4')) {
            T->sock = c;
            return 0x360;
        }
        if (r > 0)
            go_back(); // someone wants the other program
        call_fn(F[SHUT], 1, c, 1, 0, 0, 0);
        sleep_ms(30);
        call_fn(F[CLOSE], 1, c, 0, 0, 0, 0);
    }
    go_back();
    return 0xffffffff;
}
// GetFileSizeEx: unknown (-1), so the player reads straight ahead.
__attribute__((used)) static u32 tv_size(u32 file, i32 *size) {
    size[0] = size[1] = -1;
    return 1;
}
// ReadFile: whatever has arrived.
__attribute__((used)) static u32 tv_read(u32 file, u8 *d, u32 n, u32 *got) {
    Stream *s = &T->s;
    *got = 0;
    if (T->over)
        return 1; // the end of the file: the player asks again several times
    if (s->ws && !next_message(s))
        go_back(); // the PC has stopped: no need to play what is left
    i32 g = some(T->sock, d, s->ws && s->left < n ? s->left : n);
    if (g <= 0)
        go_back();
    if (s->ws)
        unmask(s, d, g);
    *got = g;
    return 1;
}
__attribute__((used)) static u32 tv_seek(u32 file) { return 0; }
__attribute__((used)) static u32 tv_close(u32 file) {
    go_back();
    return 1;
}
