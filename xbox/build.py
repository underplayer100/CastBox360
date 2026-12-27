"""build.py - builds the CastBox360 receiver for the Xbox 360.

It compiles src/cast.c and grafts it into a copy of Butterscotch 360 (an open source homebrew runner, MPL-2.0),
which is downloaded from its own GitHub release and checked. The result goes to xbox/CastBox360/, ready to copy.

  python -m pip install ziglang pillow
  python build.py             build only
  python build.py --copy      build, then offer to copy it to a USB drive
"""
import ctypes, hashlib, os, pathlib, shutil, struct, subprocess, sys, urllib.request

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'pc'))
from lang import say

URL = 'https://github.com/David2dev-svg/butterscotch-360-refresh-hotfix/releases/download/v0.3.3-hotfix/default.xex'
SHA256 = '59d88da7ebfdfe317728f76df01f3e7e50c9b801b65880ae7d7183c18271375b'
START, END = 0x820c0000, 0x820f0000     # game code of the base program, replaced by ours
HEADER, PAGE = 0x2000, 0x10000
OFFSET = 0x82000000 - HEADER            # file offset = address - OFFSET
NOP = 0x60000000


def base_xex():
    path = HERE / 'base' / 'default.xex'
    if not path.exists():
        print(say('downloading the base program...', 'téléchargement du programme de base...'))
        path.parent.mkdir(exist_ok=True)
        path.write_bytes(urllib.request.urlopen(URL, timeout=60).read())
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != SHA256:
        sys.exit(f'{path} ' + say('is not the expected version, delete it and try again', "n'est pas la bonne version, supprime-le et recommence"))
    return data


def compile_receiver():
    elf = HERE / 'cast.elf'
    subprocess.run([sys.executable, '-m', 'ziglang', 'cc', '-target', 'powerpc-freestanding-eabihf', '-mcpu=970', '-O2',
                    '-ffreestanding', '-fno-stack-protector', '-fno-sanitize=all', '-fno-builtin', '-maltivec', '-fno-vectorize',
                    '-fno-slp-vectorize', '-fno-pic',
                    '-nostdlib', '-Wall', '-Wno-unused', '-Wl,-T,link.ld', '-Wl,-e,entry', '-Wl,--no-gc-sections',
                    '-o', 'cast.elf', 'src/cast.c'], cwd=HERE, check=True)
    e = elf.read_bytes()
    elf.unlink()
    entry, headers = struct.unpack('>II', e[24:32])
    assert entry == START
    code = bytearray()
    for i in range(struct.unpack('>H', e[44:46])[0]):
        kind, off, va, _, size, mem = struct.unpack('>6I', e[headers + 32 * i:headers + 32 * i + 24])
        if kind != 1 or not mem or not off:
            continue
        assert mem == size, 'global variables are not allowed (the code section is read-only)'
        assert START <= va and va + size <= END, 'the receiver is too big'
        code += bytes(va - START - len(code)) + e[off:off + size]
    # AltiVec instructions that the Xbox 360 does not have (integer multiplications and sums): running one would crash it
    table, size, count = struct.unpack('>I', e[32:36])[0], *struct.unpack('>HH', e[46:50])
    text = next(s for s in (struct.unpack('>10I', e[table + size * i:table + size * i + 40]) for i in range(count)) if s[3] == START)
    for (w,) in struct.iter_unpack('>I', code[:text[5]]):
        if w >> 26 == 4 and (w & 63 in (*range(32, 35), *range(36, 42)) or w & 0x7ff in (8, 72, 264, 328, 520, 584, 776, 840,
                                                                                    1544, 1608, 1672, 1800, 1928, 782, 846, 974)):
            sys.exit(f'forbidden vector instruction {w:08x}')
    return bytes(code)


class Xex:
    def __init__(self, data):
        self.b = bytearray(data)
        self.sec = self.word(16)
        self.count, self.desc = self.word(self.sec + 0x180), self.sec + 0x184
        assert self.hashes() == self.count

    def word(self, off):
        return struct.unpack('>I', self.b[off:off + 4])[0]

    def get(self, va):
        return self.word(va - OFFSET)

    def put(self, va, value, expected=None):
        assert expected is None or self.get(va) == expected, hex(va)
        self.b[va - OFFSET:va - OFFSET + 4] = struct.pack('>I', value)

    def hashes(self, write=False):
        """Each page descriptor holds the SHA-1 of the next page, the header holds the first one."""
        pages, off, good = [], HEADER, 0
        for i in range(self.count):
            size = (self.word(self.desc + 24 * i) >> 4) * PAGE
            pages.append((off, size))
            off += size
        for i in reversed(range(self.count)):
            off, size = pages[i]
            d = self.desc + 24 * i
            h = hashlib.sha1(self.b[off:off + size] + self.b[d:d + 24]).digest()
            at = d - 20 if i else self.sec + 0x114
            good += self.b[at:at + 20] == h
            if write:
                self.b[at:at + 20] = h
        if write:
            self.b[self.sec + 0x164:self.sec + 0x178] = hashlib.sha1(self.b[self.sec + 0x17c:HEADER] + self.b[:self.sec + 8]).digest()
        return good


def graft(data, code):
    x = Xex(data)
    # remove the debug messages of the base program: every call to its debug print becomes "return 0"
    removed = 0
    for off in range(HEADER + 0x86000, HEADER + 0x4f0000, 4):
        w = x.word(off)
        if w >> 26 == 18 and w & 3 == 1:
            d = w & 0x3fffffc
            if off + OFFSET + d - (0x4000000 if d & 0x2000000 else 0) == 0x821a9a80:
                x.b[off:off + 4] = b'\x38\x60\0\0'
                removed += 1
    assert removed >= 11
    # quitting goes back to the dashboard (XamLoaderLaunchTitle instead of a full exit)
    for va, op in ((0x821aa360, 1), (0x821aa364, 2)):
        x.put(va, op << 24 | 420, op << 24 | 425)
    # once the screen is set up, jump into our code with the display object in r3
    x.put(0x8216d5a0, 0x7f63db78)
    x.put(0x8216d5a4, 0x48000000 | (START - 0x8216d5a4) & 0x3fffffc)
    # no loading bar
    for va in (0x8216fc80, 0x8216fc98, 0x8216fd80, 0x8216fd98, 0x8216fe84, 0x8216fe9c):
        x.put(va, NOP)
    # draw in 1920x1080 instead of 1280x720. The screen memory of the GPU (10 MB) has no room for a depth buffer: we need none
    li = lambda reg, value: 14 << 26 | reg << 21 | value
    for va, reg, old, new in ((0x8216d1f0, 3, 1280, 1920), (0x8216d1f8, 3, 720, 1080), (0x82171a30, 4, 1280, 1920), (0x82171a40, 4, 720, 1080),
                              (0x8216f9e4, 6, 31, 15)):     # the last one: clear the picture, not the depth
        x.put(va, li(reg, new), li(reg, old))
    x.put(0x8216d210, NOP, 0x9061089c)      # EnableAutoDepthStencil stays 0
    # positions on the screen, and size of the text
    for va, old, new in ((0x820850bc, 1280, 1920), (0x82084fd4, 720, 1080), (0x8208507c, 654, 981), (0x82085098, .42, .63)):
        f = lambda v: struct.unpack('>I', struct.pack('>f', v))[0]
        x.put(va, f(new), f(old))
    # smooth enlargement (linear filter instead of point)
    for va in (0x82171c90, 0x82171ca4, 0x82171ccc, 0x82171ce0):
        x.put(va, li(5, 1), li(5, 0))
    x.b[START - OFFSET:START - OFFSET + len(code)] = code
    x.hashes(write=True)
    assert x.hashes() == x.count and len(x.b) == len(data)
    return bytes(x.b)


def splash(path):
    from PIL import Image, ImageDraw, ImageFont
    im = Image.new('RGB', (1280, 720))
    d = ImageDraw.Draw(im)
    for y in range(720):
        d.line((0, y, 1280, y), fill=(12 + y // 40, 10 + y // 60, 28 + y // 14))
    d.rounded_rectangle((440, 170, 840, 420), 18, outline='white', width=8)
    d.line((560, 460, 720, 460), fill='white', width=8)
    for r in (40, 80, 120):
        d.arc((460 - r, 400 - r, 460 + r, 400 + r), 270, 360, fill=(250, 190, 60), width=10)
    d.text((640, 520), 'CastBox360', font=ImageFont.load_default(54), anchor='mm', fill='white')
    d.text((640, 575), say('Waiting for your PC or phone...', "En attente d'un PC ou d'un mobile..."), font=ImageFont.load_default(28), anchor='mm', fill=(190, 190, 210))
    im.save(path)


def copy_to_drive(folder):
    """Copies the program to Apps on a USB drive. Only adds files, never deletes or formats anything."""
    drives = [f'{c}:' for c in 'DEFGHIJKLMNOPQRSTUVWXYZ' if os.path.exists(f'{c}:/')]
    usb = [d for d in drives if ctypes.windll.kernel32.GetDriveTypeW(d + '\\') == 2 or os.path.isdir(d + '/Aurora')]
    print(say('\nUSB drives found:', '\nClés USB trouvées :'), ', '.join(usb) or say('none', 'aucune'))
    letter = input(say('Letter of your Xbox drive (or just Enter to copy the folder yourself): ', 'Lettre de la clé de ta Xbox (ou juste Entrée pour copier le dossier toi-même) : ')).strip(' :\\').upper()
    if letter and f'{letter}:' in usb:
        target = pathlib.Path(f'{letter}:/Apps/{folder.name}')
        shutil.copytree(folder, target, dirs_exist_ok=True)
        print(say(f'copied to {target}: plug the drive back into the Xbox and start Aurora', f'copié dans {target} : rebranche la clé sur la Xbox et lance Aurora'))
    else:
        print(say('copy this folder to the Apps folder of your Xbox drive:', 'copie ce dossier dans le dossier Apps de la clé de ta Xbox :') + f'\n  {folder}')


if __name__ == '__main__':
    code = compile_receiver()
    out = HERE / 'CastBox360'         # Aurora shows the name of the folder
    out.mkdir(exist_ok=True)
    (out / 'default.xex').write_bytes(graft(base_xex(), code))
    (out / 'data.win').write_bytes(b'FORM\0\0\0\0')   # the base program wants a (here empty) game file
    splash(out / 'splash.png')
    print(say('done:', 'terminé :'), out)
    if '--copy' in sys.argv:
        copy_to_drive(out)
