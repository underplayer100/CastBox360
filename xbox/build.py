"""build.py - builds the CastBox360 receiver for the Xbox 360.

It compiles src/cast.c and grafts it into a copy of Butterscotch 360 (an open source homebrew runner, MPL-2.0).
It does the same with src/h264.c and GPU Player 360 (an open source video player by HG-ERIK, GPL-3.0), which decodes H.264.
Both are downloaded from their own GitHub release and checked. The result goes to xbox/CastBox360/, ready to copy.

  python -m pip install ziglang pillow cryptography
  python build.py             build only
  python build.py --copy      build, then offer to copy it to a USB drive
"""
import ctypes, hashlib, io, os, pathlib, shutil, struct, subprocess, sys, urllib.error, urllib.request, zipfile

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'pc'))
from lang import say

URL = 'https://github.com/David2dev-svg/butterscotch-360-refresh-hotfix/releases/download/v0.3.3-hotfix/default.xex'
SHA256 = '59d88da7ebfdfe317728f76df01f3e7e50c9b801b65880ae7d7183c18271375b'
START, END = 0x820c0000, 0x820f0000     # game code of the base program, replaced by ours
PLAYER_URL = 'https://github.com/HG-ERIK/gpu-player-360/releases/download/v1.0/GPUPlayer360-1.0.zip'
PLAYER_SHA256 = '7df7805ca1b590fc68a4ec1c99d6c40cd48575ca858f809ea748c06ee2700ea3'
PLAYER_START, PLAYER_END = 0x82850700, 0x82860000   # empty end of the code of the player
PAGE = 0x10000
NOP = 0x60000000


def download(name, url, sha256):
    path = HERE / 'base' / name
    if not path.exists():
        print(say(f'downloading {url.split("/")[4]}...', f'téléchargement de {url.split("/")[4]}...'))
        path.parent.mkdir(exist_ok=True)
        try:
            path.write_bytes(urllib.request.urlopen(url, timeout=60).read())
        except urllib.error.URLError:
            # Python can stumble on an expired certificate kept by Windows. The curl of Windows checks the site in its own way
            curl = pathlib.Path(os.environ.get('SystemRoot', ''), 'System32', 'curl.exe')
            if not curl.exists():
                raise
            subprocess.run([curl, '-fsSL', '-m', '120', '-o', path, url], check=True)
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != sha256:
        sys.exit(f'{path} ' + say('is not the expected version, delete it and try again', "n'est pas la bonne version, supprime-le et recommence"))
    return data


def compile_receiver(source, start, end):
    elf, script = HERE / 'cast.elf', HERE / 'cast.ld'
    script.write_text((HERE / 'link.ld').read_text().replace('BASE', hex(start)))
    subprocess.run([sys.executable, '-m', 'ziglang', 'cc', '-target', 'powerpc-freestanding-eabihf', '-mcpu=970', '-O2',
                    '-ffreestanding', '-fno-stack-protector', '-fno-sanitize=all', '-fno-builtin', '-maltivec', '-fno-vectorize',
                    '-fno-slp-vectorize', '-fno-pic',
                    '-nostdlib', '-Wall', '-Wno-unused', '-Wl,-T,cast.ld', '-Wl,-e,entry', '-Wl,--no-gc-sections',
                    '-o', 'cast.elf', source], cwd=HERE, check=True)
    e = elf.read_bytes()
    elf.unlink()
    script.unlink()
    entry, headers = struct.unpack('>II', e[24:32])
    assert entry == start
    code = bytearray()
    for i in range(struct.unpack('>H', e[44:46])[0]):
        kind, off, va, _, size, mem = struct.unpack('>6I', e[headers + 32 * i:headers + 32 * i + 24])
        if kind != 1 or not mem or not off:
            continue
        assert mem == size, 'global variables are not allowed (the code section is read-only)'
        assert start <= va and va + size <= end, 'the receiver is too big'
        code += bytes(va - start - len(code)) + e[off:off + size]
    # AltiVec instructions that the Xbox 360 does not have (integer multiplications and sums): running one would crash it
    table, size, count = struct.unpack('>I', e[32:36])[0], *struct.unpack('>HH', e[46:50])
    text = next(s for s in (struct.unpack('>10I', e[table + size * i:table + size * i + 40]) for i in range(count)) if s[3] == start)
    for (w,) in struct.iter_unpack('>I', code[:text[5]]):
        if w >> 26 == 4 and (w & 63 in (*range(32, 35), *range(36, 42)) or w & 0x7ff in (8, 72, 264, 328, 520, 584, 776, 840,
                                                                                    1544, 1608, 1672, 1800, 1928, 782, 846, 974)):
            sys.exit(f'forbidden vector instruction {w:08x}')
    return bytes(code)


class Xex:
    def __init__(self, data):
        self.b = bytearray(data)
        self.header, self.sec = self.word(8), self.word(16)
        self.offset = 0x82000000 - self.header      # file offset = address - offset
        self.count, self.desc = self.word(self.sec + 0x180), self.sec + 0x184
        assert self.hashes() == self.count

    def word(self, off):
        return struct.unpack('>I', self.b[off:off + 4])[0]

    def get(self, va):
        return self.word(va - self.offset)

    def put(self, va, value, expected=None):
        assert expected is None or self.get(va) == expected, hex(va)
        self.b[va - self.offset:va - self.offset + 4] = struct.pack('>I', value)

    def hashes(self, write=False):
        """Each page descriptor holds the SHA-1 of the next page, the header holds the first one."""
        pages, off, good = [], self.header, 0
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
            self.b[self.sec + 0x164:self.sec + 0x178] = hashlib.sha1(self.b[self.sec + 0x17c:self.header] + self.b[:self.sec + 8]).digest()
        return good


def graft(data, code):
    x = Xex(data)
    # remove the debug messages of the base program: every call to its debug print becomes "return 0"
    removed = 0
    for off in range(x.header + 0x86000, x.header + 0x4f0000, 4):
        w = x.word(off)
        if w >> 26 == 18 and w & 3 == 1:
            d = w & 0x3fffffc
            if off + x.offset + d - (0x4000000 if d & 0x2000000 else 0) == 0x821a9a80:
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
    x.b[START - x.offset:START - x.offset + len(code)] = code
    x.hashes(write=True)
    assert x.hashes() == x.count and len(x.b) == len(data)
    return bytes(x.b)


def unpack_player(data):
    """The player is stored encrypted with the public development key (all zeros), without its empty parts: undo both."""
    from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
    aes = lambda key, mode, d: (lambda c: c.update(d) + c.finalize())(Cipher(algorithms.AES(key), mode).decryptor())
    b = bytearray(data)
    word = lambda off: struct.unpack('>I', b[off:off + 4])[0]
    start, sec = word(8), word(16)
    info = next(word(28 + 8 * i) for i in range(word(20)) if word(24 + 8 * i) == 0x3ff)
    assert b[info + 4:info + 8] == b'\0\1\0\1'
    key = aes(bytes(16), modes.ECB(), bytes(b[sec + 0x150:sec + 0x160]))
    raw, image, at = aes(key, modes.CBC(bytes(16)), bytes(b[start:start + (len(b) - start) // 16 * 16])), bytearray(), 0
    for off in range(info + 8, info + word(info), 8):
        size, empty = word(off), word(off + 4)
        image += raw[at:at + size] + bytes(empty)
        at += size
    assert image[:2] == b'MZ' and len(image) == word(sec + 4)
    b[info:info + 16] = struct.pack('>IHHII', 16, 0, 1, len(image), 0)      # not encrypted, one block
    return bytes(b[:start] + image)


def graft_player(data, code):
    x = Xex(unpack_player(data))
    branch = lambda va, to: 0x48000001 | (to - va) & 0x3fffffc
    # the player opens, measures, reads, moves in and closes its file, and reads its clock to draw: our six entries instead
    for i, (va, old) in enumerate(((0x822531c0, 0x82445ec8), (0x822531f4, 0x82445e58), (0x8225044c, 0x824456d8),
                                   (0x822504dc, 0x82445858), (0x82252c68, 0x824450d8), (0x82250c4c, 0x82250650))):
        x.put(va, branch(va, PLAYER_START + 4 * i), branch(va, old))
    # draw in 1920x1080 instead of 1280x720, without a depth buffer (no room for it in the memory of the GPU, and nothing uses it)
    x.put(0x8224b7d8, 0x38e00000 | 1920, 0x38e00000 | 1280)
    x.put(0x8224b7dc, 0x38c00000 | 1080, 0x38c00000 | 720)
    x.put(0x8224b800, NOP, 0x917f002c)      # EnableAutoDepthStencil stays 0
    # it may keep 900 pictures ahead instead of 300: 15 seconds at 60 pictures per second, to get over the holes of the network
    x.put(0x82254d38, 0x2b0b0000 | 900, 0x2b0b0000 | 300)
    # no log file: a slow USB stick took seconds for each line. It made the opening last up to 20 seconds, and froze the picture
    x.put(0x82257040, 0x4e800020, 0x7d8802a6)   # Log::Write returns at once
    at = PLAYER_START - x.offset
    assert not any(x.b[at:PLAYER_END - x.offset]) and not any(x.b[0x82dcfa40 - x.offset:0x82dcfc00 - x.offset])
    x.b[at:at + len(code)] = code
    x.hashes(write=True)
    assert x.hashes() == x.count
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
    out = HERE / 'CastBox360'         # Aurora shows the name of the folder
    out.mkdir(exist_ok=True)
    (out / 'default.xex').write_bytes(graft(download('default.xex', URL, SHA256), compile_receiver('src/cast.c', START, END)))
    (out / 'data.win').write_bytes(b'FORM\0\0\0\0')   # the base program wants a (here empty) game file
    # the H.264 decoder: started by default.xex when needed, never by hand
    player = zipfile.ZipFile(io.BytesIO(download('GPUPlayer360-1.0.zip', PLAYER_URL, PLAYER_SHA256)))
    (out / 'h264.xex').write_bytes(graft_player(player.read('GPUPlayer360/default.xex'), compile_receiver('src/h264.c', PLAYER_START, PLAYER_END)))
    (out / 'player.ini').write_bytes(b'autoplay=game:\\cast.mkv\r\n')
    (out / 'Media' / 'Fonts').mkdir(parents=True, exist_ok=True)
    for font in ('Text_16.fnt', 'Text_22.fnt'):
        (out / 'Media' / 'Fonts' / font).write_bytes(player.read('GPUPlayer360/Media/Fonts/' + font))
    splash(out / 'splash.png')
    shutil.copytree(HERE / 'licenses', out / 'licenses', dirs_exist_ok=True)
    print(say('done:', 'terminé :'), out)
    if '--copy' in sys.argv:
        copy_to_drive(out)
