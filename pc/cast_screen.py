"""cast_screen.py - cast the whole PC screen, with sound, to CastBox360.

  python cast_screen.py               cast the screen (the PC speakers are muted meanwhile)
  python cast_screen.py --codec h264 --1080p
  python cast_screen.py --test 10     10 seconds of test pattern and beeps
"""
import argparse, atexit, queue, struct, sys, threading, time
import cv2, numpy as np
from castbox import Encoder, Lanes, WIDTH, HEIGHT, audio_message, check_update, find_xbox, frame_budget, network_test, to_pcm
from h264 import ask_mode, console
from lang import say


def test_pattern(size):
    WIDTH, HEIGHT = size
    base = np.zeros((HEIGHT, WIDTH, 3), np.uint8)
    base[..., 0] = np.linspace(0, 255, WIDTH)[None]
    base[..., 1] = np.linspace(0, 255, HEIGHT)[:, None]
    base[..., 2] = 90
    i = 0
    while True:
        im = base.copy()
        cv2.circle(im, (int((np.sin(i / 20) + 1) * .5 * (WIDTH - 80)) + 40, HEIGHT // 2), 40, (255, 255, 255), -1)
        cv2.putText(im, f'Frame {i}', (20, 50), 0, 1.4, (255, 255, 255), 3)
        i += 1
        yield im


def screen(size, fps=60):
    import dxcam
    WIDTH, HEIGHT = size
    cam = dxcam.create(output_color='BGR')
    cam.start(target_fps=fps, video_mode=True)
    while True:
        im = cam.get_latest_frame()
        h, w = im.shape[:2]
        if (w, h) != (WIDTH, HEIGHT):
            im = cv2.resize(im, (WIDTH, HEIGHT), interpolation=cv2.INTER_AREA if w > WIDTH * 1.3 else cv2.INTER_LINEAR)
        yield im


def beeps(send, stop):
    k, start = 0, time.perf_counter()
    while not stop.is_set():
        i = np.arange(k, k + 960)
        x = .12 * np.sin(2 * np.pi * 440 * i / 48000) * ((i // 24000) % 2 == 0)
        send(to_pcm(x[:, None], 48000))
        k += 960
        time.sleep(max(0, start + k / 48000 - time.perf_counter()))


def pc_sound(send, stop):
    import pyaudiowpatch as pa
    p = pa.PyAudio()
    dev = p.get_default_wasapi_loopback()
    rate, ch = int(dev['defaultSampleRate']), dev['maxInputChannels']

    def callback(data, n, *_):
        send(to_pcm(np.frombuffer(data, np.float32).reshape(-1, ch), rate))
        return None, pa.paContinue
    s = p.open(format=pa.paFloat32, channels=ch, rate=rate, input=True, input_device_index=dev['index'],
               frames_per_buffer=rate // 100, stream_callback=callback)
    stop.wait()
    s.close()
    p.terminate()


class MutedSpeakers:
    """Mutes the PC speakers while casting (the loopback capture still hears everything) and always restores them."""

    def __init__(self):
        self.volume = None
        try:
            import ctypes
            from pycaw.pycaw import AudioUtilities
            v = AudioUtilities.GetSpeakers().EndpointVolume
            if v.GetMute():
                return
            self.volume = v
            atexit.register(self.restore)
            self.handler = ctypes.WINFUNCTYPE(ctypes.c_int, ctypes.c_uint)(lambda e: (self.restore(), 0)[1])
            ctypes.windll.kernel32.SetConsoleCtrlHandler(self.handler, 1)
            v.SetMute(1, None)
        except Exception as e:
            print(say('PC speakers not muted:', 'le son du PC reste allumé :'), e)

    def restore(self):
        if self.volume:
            self.volume.SetMute(0, None)
            self.volume = None


def cast_h264(ip, a):
    """The graphics chip of the console decodes the picture: finer and lighter for the network, but it arrives a bit later."""
    from h264 import Film
    size = (1920, 1080) if a.hd else (WIDTH, HEIGHT)
    fps = 30 if a.hd else 60            # what the graphics chip of the console can follow
    film, stop = Film(ip, size, fps, 10_000_000 if a.hd else 8_000_000), threading.Event()
    print(say('connected to', 'connecté à'), ip, f'H.264 {size[1]}p ({film.name})', say('- press Ctrl+C to stop', '- Ctrl+C pour arrêter'), flush=True)

    def audio():
        try:
            (beeps if a.test else pc_sound)(lambda pcm: film.sound(np.frombuffer(pcm, '>i2').astype('<i2').tobytes()), stop)
        except OSError:
            stop.set()
        except Exception as e:
            print(say('no sound:', 'pas de son :'), e)
    speakers = None if a.no_sound or a.keep_pc_sound or a.test else MutedSpeakers()
    if not a.no_sound:
        threading.Thread(target=audio, daemon=True).start()
    start = last = due = time.perf_counter()
    count = shown = sent = 0
    try:
        for im in test_pattern(size) if a.test else screen(size, fps):
            film.picture(im)
            count += 1
            shown += 1
            now = time.perf_counter()
            if stop.is_set() or a.test and now - start > a.test:
                break
            if now - last >= 3:
                print(f'{shown / (now - last):.0f}', say('fps,', 'images/s,'), f'{(film.bytes - sent) / (now - last) / 1e6:.1f}', say('MB/s', 'Mo/s'), flush=True)
                last, shown, sent = now, 0, film.bytes
            due = max(due + 1 / fps, now - .05)
            time.sleep(max(0, due - now))
    except (OSError, KeyboardInterrupt) as e:
        print(say('stopped', 'arrêté'), e or '')
    stop.set()
    film.close()
    print(say('average', 'moyenne'), f'{count / (time.perf_counter() - start):.1f}', say('fps', 'images/s'))


def choose(a):
    """Asks how to send the picture when nothing was said on the command line."""
    print(say('How should the picture be sent?\n  1  automatic (JPEG: less delay, good for games)\n  2  H.264 720p (finer picture, less network, a bit more delay)\n  3  H.264 1080p\n  4  JPEG',
              "Comment envoyer l'image ?\n  1  automatique (JPEG : moins de retard, bien pour les jeux)\n  2  H.264 720p (belle image, moins de réseau, un peu plus de retard)\n  3  H.264 1080p\n  4  JPEG"))
    answer = input(say('Your choice (Enter = 1): ', 'Ton choix (Entrée = 1) : ')).strip()
    a.codec, a.hd = 'h264' if answer in ('2', '3') else 'jpeg', answer == '3'


def main():
    p = argparse.ArgumentParser(description='Cast the PC screen to a homebrew Xbox 360.')
    p.add_argument('--ip', help='console address (found automatically by default)')
    p.add_argument('--test', type=float, metavar='SECONDS', help='send a test pattern instead of the screen')
    p.add_argument('--quality', type=int, default=95)
    p.add_argument('--delay', type=int, metavar='MS', help='buffer kept on the console, 40-2000 (automatic by default)')
    p.add_argument('--codec', choices=('auto', 'h264', 'jpeg'), help='how the picture is sent (asked by default)')
    p.add_argument('--1080p', dest='hd', action='store_true', help='1080p, only with H.264')
    p.add_argument('--no-sound', action='store_true')
    p.add_argument('--keep-pc-sound', action='store_true', help='do not mute the PC speakers')
    a = p.parse_args()
    check_update()
    if a.hd and not a.codec:
        a.codec = 'h264'
    if not a.codec and not a.test and sys.stdin.isatty():
        choose(a)
    ip = a.ip or find_xbox()
    info = console(ip)
    if a.codec == 'h264' and info.get('cast', 0) >= 6:
        return cast_h264(ip, a)
    if a.codec == 'h264':
        print(say('for H.264, update CastBox360 on the console: casting in JPEG', 'pour le H.264, mets à jour CastBox360 sur la console : je passe en JPEG'))
    if info.get('mode') == 'h264':          # it is still in the other program
        ask_mode(ip, 'jpeg')
    link = Lanes(ip)
    print(say('connected to', 'connecté à'), ip, say('- press Ctrl+C to stop', '- Ctrl+C pour arrêter'))
    net = network_test(link)
    enc, stop, frames = Encoder(a.quality, frame_budget(net, net['fps'])), threading.Event(), queue.Queue(1)
    link.send(b'DELA' + struct.pack('>I', a.delay or net['delay']))

    def send_audio(pcm):
        try:
            link.send(audio_message(pcm))
        except OSError:
            stop.set()

    def audio():
        try:
            (beeps if a.test else pc_sound)(send_audio, stop)
        except Exception as e:
            print(say('no sound:', 'pas de son :'), e)

    def video():
        due = time.perf_counter()
        for im in test_pattern((WIDTH, HEIGHT)) if a.test else screen((WIDTH, HEIGHT)):
            if stop.is_set():
                return
            data = enc.packet(im)
            enc.busy = frames.full()
            while not stop.is_set():
                try:
                    frames.put(data, timeout=.5)
                    break
                except queue.Full:
                    pass
            due = max(due + 1 / net['fps'], time.perf_counter() - .05)
            time.sleep(max(0, due - time.perf_counter()))
    speakers = None if a.no_sound or a.keep_pc_sound or a.test else MutedSpeakers()
    if not a.no_sound:
        threading.Thread(target=audio, daemon=True).start()
    threading.Thread(target=video, daemon=True).start()
    start = last = time.time()
    pending = total = shown = sent = 0
    try:
        while not a.test or time.time() - start < a.test:
            data = frames.get(timeout=5)
            link.send(data)
            sent += len(data)
            pending += 1
            while pending >= 4:
                r = link.recv(1)
                if not r:
                    raise ConnectionError('closed by the console')
                pending -= 1
                total += 1
                shown += 1
                enc.late |= r == b'\3'
            now = time.time()
            if now - last >= 3:
                print(f'{shown / (now - last):.0f}', say('fps,', 'images/s,'), f'{sent / (now - last) / 1e6:.1f}', say('MB/s, quality', 'Mo/s, qualité'), enc.quality, flush=True)
                last, shown, sent = now, 0, 0
    except (OSError, queue.Empty, KeyboardInterrupt) as e:
        print(say('stopped', 'arrêté'), e or '')
    stop.set()
    print(say('average', 'moyenne'), f'{total / (time.time() - start):.1f}', say('fps', 'images/s'))


if __name__ == '__main__':
    main()
