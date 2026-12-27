"""h264.py - H.264 cast: the PC compresses whole pictures, the graphics chip of the console decodes them.
What leaves is a live Matroska file, see docs/PROTOCOL.md."""
import json, socket, struct, threading, time, urllib.request
from fractions import Fraction
import av, numpy as np
from castbox import PORT
from lang import say


def console(ip, timeout=2):
    """What the console says about itself, or {}."""
    try:
        with urllib.request.urlopen(f'http://{ip}:{PORT}/', timeout=timeout) as r:
            return json.load(r)
    except Exception:
        return {}


def ask_mode(ip, mode):
    """The console has two programs, one for JPEG and one for H.264: asks for one of them and waits until it is there."""
    end, asked = time.time() + 30, False
    while time.time() < end:
        now = console(ip)
        if now and now.get('mode', 'jpeg') == mode:
            return
        if now and not asked:
            try:
                with socket.create_connection((ip, PORT), 5) as s:
                    s.sendall(b'H264' if mode == 'h264' else b'JPEG')
                    asked = True
                    s.recv(1)               # closed by the console
            except OSError:
                pass
        time.sleep(.3)
    raise ConnectionError(say('the console did not change program', "la console n'a pas changé de programme"))


# ---- Matroska: each element is an id, a size, then its content ----
def element(name, *content):
    c = b''.join(content)
    return bytes.fromhex(name) + struct.pack('>I', 0x10000000 | len(c)) + c


def matroska_header(width, height, fps, sps, pps):
    avcc = b'\1' + sps[1:4] + b'\xff\xe1' + struct.pack('>H', len(sps)) + sps + b'\1' + struct.pack('>H', len(pps)) + pps
    track = lambda n, kind, codec, *more: element('ae', element('d7', bytes([n])), element('73c5', bytes([n])), element('83', bytes([kind])),
                                                  element('9c', b'\0'), element('86', codec), *more)
    return (element('1a45dfa3', element('4286', b'\1'), element('42f7', b'\1'), element('42f2', b'\4'), element('42f3', b'\x08'),
                    element('4282', b'matroska'), element('4287', b'\4'), element('4285', b'\2'))
            + bytes.fromhex('18538067 01ffffffffffffff')            # unknown size: live
            + element('1549a966', element('2ad7b1', b'\x0f\x42\x40'), element('4d80', b'CastBox360'), element('5741', b'CastBox360'))
            + element('1654ae6b',
                      track(1, 1, b'V_MPEG4/ISO/AVC', element('23e383', struct.pack('>I', 10 ** 9 // fps)), element('63a2', avcc),
                            element('e0', element('b0', struct.pack('>H', width)), element('ba', struct.pack('>H', height)))),
                      track(2, 2, b'A_PCM/INT/LIT', element('e1', element('b5', struct.pack('>f', 48000)), element('9f', b'\2'), element('6264', b'\x10')))))


def block(track, ms, key, data):
    return element('1f43b675', element('e7', struct.pack('>I', ms)), element('a3', bytes([0x80 | track, 0, 0, 0x80 if key else 0]), data))


def parts(data):
    """The encoder separates the parts of a picture with 00 00 01: gives them back one by one, only the useful ones."""
    for p in data.split(b'\0\0\1')[1:]:
        p = p.rstrip(b'\0') if p[-1:] == b'\0' else p
        if p and p[0] & 31 in (1, 5, 7, 8):
            yield p


def sized(some):
    return b''.join(struct.pack('>I', len(p)) + p for p in some)


def make_encoder(width, height, fps, bitrate):
    """The graphics chip of the PC if it can do it, else the processor."""
    choices = (('h264_qsv', 'nv12', {'preset': 'veryfast', 'async_depth': '1', 'look_ahead': '0'}),
               ('h264_nvenc', 'nv12', {'preset': 'p3', 'tune': 'ull', 'zerolatency': '1'}),
               ('h264_amf', 'nv12', {'usage': 'ultralowlatency'}),
               ('libx264', 'yuv420p', {'preset': 'superfast', 'tune': 'zerolatency', 'x264-params': f'slices=4:vbv-maxrate={bitrate // 1000}:vbv-bufsize={bitrate // 2000}'}))
    av.logging.set_level(av.logging.PANIC)
    for name, form, options in choices:
        try:
            c = av.CodecContext.create(name, 'w')
            c.width, c.height, c.pix_fmt, c.options = width, height, form, options
            c.bit_rate, c.time_base, c.framerate, c.gop_size, c.max_b_frames = bitrate, Fraction(1, 1000), Fraction(fps), 300, 0
            # a first black picture proves that it works, and wakes the chip up, which takes seconds. The cast starts with it
            black = av.VideoFrame.from_ndarray(np.zeros((height, width, 3), np.uint8), 'bgr24').reformat(format=form)
            black.pts = 0
            first = list(parts(b''.join(bytes(p) for p in c.encode(black))))
            if {5, 7, 8} <= {p[0] & 31 for p in first}:
                return c, name, form, first
        except Exception:
            pass
    raise RuntimeError(say('this PC cannot make H.264', 'ce PC ne sait pas faire du H.264'))


class Film:
    """The live cast. picture() and sound() can be called from different threads."""

    def __init__(self, ip, size, fps, bitrate, delay=400):
        self.size, self.delay = size, delay / 1000
        self.encoder, self.name, self.form, first = make_encoder(*size, fps, bitrate)
        ask_mode(ip, 'h264')
        self.sock = socket.create_connection((ip, PORT), 8)
        self.sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        self.sock.settimeout(12)
        self.sock.sendall(b'H264')
        self.lock = threading.RLock()
        self.start, self.samples, self.lag, self.last, self.bytes = time.perf_counter(), 0, 0., 0, 0
        find = lambda kind: next(x for x in first if x[0] & 31 == kind)
        self.held = [matroska_header(*size, fps, find(7), find(8)), block(1, 0, True, sized(first))]

    def _send(self, data):
        # the first moments leave at once: that is the reserve of the console
        if self.held is not None:
            self.held.append(data)
            if time.perf_counter() - self.start < self.delay:
                return
            data, self.held = b''.join(self.held), None
        self.sock.sendall(data)
        self.bytes += len(data)

    def picture(self, image):
        """image: numpy BGR, already at the right size."""
        self._quiet()
        f = av.VideoFrame.from_ndarray(image, 'bgr24').reformat(format=self.form)
        self.last = max(self.last + 1, round((time.perf_counter() - self.start - self.lag) * 1000))
        f.pts = self.last
        for p in self.encoder.encode(f):
            with self.lock:
                self._send(block(1, p.pts, p.is_keyframe, sized(parts(bytes(p)))))

    def sound(self, pcm):
        """pcm: 48 kHz stereo, 16-bit little-endian. The console follows the clock of the sound, so the pictures are stamped with it."""
        with self.lock:
            late = lambda: time.perf_counter() - self.start - (self.samples + len(pcm) // 4) / 48000
            if late() > .3:
                self._silence(late())
            self.lag = self.lag * .98 + late() * .02 if self.samples else 0
            self._pcm(pcm)

    def _pcm(self, pcm):
        self._send(block(2, self.samples // 48, True, pcm))
        self.samples += len(pcm) // 4

    def _silence(self, seconds):
        for _ in range(int(seconds * 50)):
            self._pcm(bytes(3840))

    def _quiet(self):
        """No sound for a moment (or never): the clock of the console needs some anyway."""
        with self.lock:
            late = time.perf_counter() - self.start - self.samples / 48000
            if late > .4:
                self._silence(late - .1)

    def close(self):
        self.sock.close()
