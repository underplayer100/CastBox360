// common.h - what both programs share: types, text, calls into the console. No global variables.
typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned int u32;
typedef unsigned long long u64;
typedef int i32;
#define TAG(a, b, c, d) ((u32)(a) << 24 | (b) << 16 | (c) << 8 | (d))
#define PORT 7360
// Indirect call: r3 = function, arguments shifted by one register.
u32 call_fn(u32 fn, u32 a, u32 b, u32 c, u32 d, u32 e, u32 f);
__asm__(".text\ncall_fn:\n mflr 0\n stw 0,4(1)\n stwu 1,-0x90(1)\n mtctr 3\n mr 3,4\n mr 4,5\n mr 5,6\n mr 6,7\n mr 7,8\n mr "
        "8,9\n bctrl\n addi 1,1,0x90\n lwz 0,4(1)\n mtlr 0\n blr\n");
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
// network functions of xam.xex
enum { XSTART, WSTART, SOCK, CLOSE, IOCTL, SETOPT, BIND, LISTEN, ACCEPT, RECV, SEND, WERR, SHUT, IMPORTS };
static const u8 ORDINALS[IMPORTS] = {51, 1, 3, 4, 6, 7, 11, 13, 14, 18, 22, 27, 5};
