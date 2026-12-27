"""castbox.py - shared code: find the console, talk to it, encode frames."""
import socket, struct, threading, time, urllib.request, json
from concurrent.futures import ThreadPoolExecutor
import cv2, numpy as np
from lang import say

VERSION = '1.1'
PORT = 7360
STRIPS = 12              # a frame is 12 horizontal JPEG strips (64 lines each in 720p, 96 in 1080p), decoded in parallel on the console
TICKS = 12176.5          # console clock units per second (time base / 4096)
WIDTH, HEIGHT = 1280, 720
_pool = ThreadPoolExecutor(4)


def probe(ip, timeout=1.0):
    try:
        with urllib.request.urlopen(f'http://{ip}:{PORT}/', timeout=timeout) as r:
            return ip if json.load(r).get('cast') else None
    except Exception:
        return None


def check_update():
    """Says when a newer version is on GitHub. Runs in the background and stays silent without internet."""
    def look():
        try:
            with urllib.request.urlopen('https://raw.githubusercontent.com/underplayer100/CastBox360/main/version.json', timeout=4) as r:
                latest = str(json.load(r)['pc'])
            if [int(n) for n in latest.split('.')] > [int(n) for n in VERSION.split('.')]:
                print(say('new version {} available:', 'nouvelle version {} disponible :').format(latest), 'https://github.com/underplayer100/CastBox360#update', flush=True)
        except Exception:
            pass
    threading.Thread(target=look, daemon=True).start()


def supports_1080p(ip):
    try:
        with urllib.request.urlopen(f'http://{ip}:{PORT}/', timeout=3) as r:
            return json.load(r).get('cast', 0) >= 4
    except Exception:
        return False


def find_xbox():
    """Scan the local /24 networks of this PC for a console running CastBox360."""
    nets = {a[4][0].rsplit('.', 1)[0] for a in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)}
    ips = [f'{n}.{i}' for n in sorted(nets, key=lambda n: not n.startswith('192.168.')) if not n.startswith('127') for i in range(1, 255)]
    with ThreadPoolExecutor(96) as pool:
        for hit in pool.map(probe, ips):
            if hit:
                pool.shutdown(wait=False, cancel_futures=True)
                return hit
    raise ConnectionError('no Xbox 360 found: open CastBox360 on the console, or pass --ip')


class Lanes:
    """Several TCP connections used in turn.
    The console never opens its TCP window beyond 64 KB, which caps a single connection at about 3.5 MB/s on Wi-Fi."""

    def __init__(self, ip, count=4):
        def connect():
            c = socket.create_connection((ip, PORT), 8)
            c.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            c.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, 1 << 19)
            c.settimeout(12)
            return c
        self.socks, self.turn, self.lock = [connect()], 0, threading.Lock()
        self.socks[0].sendall(b'VOIE' + struct.pack('>I', count))
        while len(self.socks) < count:
            self.socks.append(connect())
        if self.socks[0].recv(1) != b'\x09':
            raise ConnectionError('the console refused the parallel connections')

    def send(self, message):
        with self.lock:
            s = self.socks[self.turn % len(self.socks)]
            self.turn += 1
            s.sendall(message)

    def recv(self, n):
        return self.socks[0].recv(n)

    def close(self):
        for s in self.socks:
            s.close()


def network_test(link):
    """About one second at the start: measures the network and picks every setting, so there is nothing to configure."""
    worst = 0
    for _ in range(12):
        t = time.perf_counter()
        link.send(b'TEST' + bytes(4))
        if not link.recv(1):
            raise ConnectionError('closed by the console')
        worst = max(worst, time.perf_counter() - t)
        time.sleep(.01)
    block, count, speed = b'TEST' + struct.pack('>I', 1 << 16) + bytes(1 << 16), 24, 0
    for _ in range(2):                                      # best of two: Wi-Fi often has short dips
        t, left = time.perf_counter(), count
        for _ in range(count):
            link.send(block)
        while left > 0:
            got = len(link.recv(left))
            if not got:
                raise ConnectionError('closed by the console')
            left -= got
        speed = max(speed, count * (1 << 16) / (time.perf_counter() - t))       # bytes per second
    level = 'excellent' if speed > 5e6 else 'good' if speed > 2.5e6 else 'limited' if speed > 1.2e6 else 'slow'
    # only what moves is sent, so 60 fps already works well from 2 MB/s
    net = dict(speed=speed, fps=60 if speed > 2e6 else 30, delay=int(min(400, max(80, 60 + 3000 * worst))))
    words = dict(excellent='excellent', good='bon', limited='limité', slow='lent')
    print(say(f'network: {level} ({speed / 1e6:.1f} MB/s, up to {worst * 1000:.0f} ms) -> {net["fps"]} fps, {net["delay"]} ms buffer',
              f'réseau : {words[level]} ({speed / 1e6:.1f} Mo/s, {worst * 1000:.0f} ms au pire) -> {net["fps"]} images/s, réserve de {net["delay"]} ms'), flush=True)
    if speed < 2.5e6:
        print(say('tip: plug the console or the PC into the router with a cable, or move closer to the Wi-Fi',
                  'conseil : branche la console ou le PC à la box avec un câble, ou rapproche-toi du Wi-Fi'))
    return net


def frame_budget(net, fps, most=170000):
    return int(min(most, max(40000, .9 * net['speed'] / fps)))


class Encoder:
    """Only sends the strips that changed. Lowers quality under load, then refines strips once they stop moving."""

    def __init__(self, quality=95, target=170000, size=(WIDTH, HEIGHT)):
        self.size, self.lines = size, 96 if size[1] > 720 else 64
        self.top = self.quality = quality
        self.target = target         # bytes per frame
        self.prev, self.sent_q, self.calm = [None] * STRIPS, [0] * STRIPS, [0] * STRIPS
        self.busy = self.late = False
        self.count = 0

    def _strip(self, frame, i):
        z = frame[i * self.lines:(i + 1) * self.lines]
        if not len(z):
            return b''
        q = self.quality
        if self.prev[i] is None or not np.array_equal(z, self.prev[i]):
            self.prev[i], self.calm[i] = z.copy(), 0
        else:
            self.calm[i] += 1
            if self.calm[i] != 6 or self.sent_q[i] >= self.top:
                return b''
            q = self.top
        self.sent_q[i] = q
        return cv2.imencode('.jpg', z, [cv2.IMWRITE_JPEG_QUALITY, q])[1].tobytes()

    def packet(self, frame, timestamp=None):
        if timestamp is None:
            timestamp = time.perf_counter()
        strips = list(_pool.map(lambda i: self._strip(frame, i), range(STRIPS)))
        if sum(map(len, strips)) > self.target or self.busy or self.late:
            self.quality = max(45, self.quality - 3)
        elif self.count % 4 == 0:
            self.quality = min(self.top, self.quality + 1)
        self.count += 1
        self.late = False
        head = struct.pack(f'>4s{3 + STRIPS}I', b'CAS2', *self.size, int(timestamp * TICKS) & 0xffffffff, *map(len, strips))
        return head + b''.join(strips)


def audio_message(pcm):
    """pcm: 48 kHz stereo, 16-bit big-endian."""
    return b'SONS' + struct.pack('>I', len(pcm)) + pcm


def to_pcm(x, rate):
    """float32 (n, channels) at any rate -> 48 kHz stereo 16-bit big-endian"""
    x = x[:, :2] if x.shape[1] > 1 else np.repeat(x, 2, 1)
    if rate > 48000 and rate % 48000 == 0:
        k = rate // 48000
        x, rate = x[:len(x) // k * k].reshape(-1, k, 2).mean(1), 48000
    if rate != 48000:
        pos = np.arange(round(len(x) * 48000 / rate)) * rate / 48000
        x = np.stack([np.interp(pos, np.arange(len(x)), x[:, c]) for c in (0, 1)], 1)
    return (np.clip(x, -1, 1) * 32767).astype('>i2').tobytes()
