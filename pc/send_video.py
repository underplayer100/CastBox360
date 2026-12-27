"""send_video.py - let the console buffer a video ahead of time and play it on its own clock.
The PC converts in the background and displays nothing.

  python send_video.py movie.mp4
  python send_video.py https://example.com/video.mp4
  python send_video.py movie.mp4 --1080p      sharper, for films (24 to 30 fps)
"""
import argparse, struct, threading, time
import av, numpy as np
from castbox import Encoder, Lanes, WIDTH, HEIGHT, audio_message, check_update, find_xbox, frame_budget, network_test, supports_1080p
from lang import say


def fit(frame, size):
    width, height = size
    k = min(width / frame.width, height / frame.height)
    w, h = round(frame.width * k / 2) * 2, round(frame.height * k / 2) * 2
    im = frame.reformat(w, h, 'bgr24').to_ndarray()
    if (w, h) == size:
        return im
    out = np.zeros((height, width, 3), np.uint8)
    y, x = (height - h) // 2, (width - w) // 2
    out[y:y + h, x:x + w] = im
    return out


def play(source, ip, lead=3000, hd=False):
    if hd and not supports_1080p(ip):
        hd = print(say('the CastBox360 on your console is too old for 1080p, using 720p: install it again to update it',
                       'le CastBox360 de ta console est trop ancien pour le 1080p, je passe en 720p : réinstalle-le pour le mettre à jour'))
    media = av.open(source)
    v = media.streams.video[0]
    v.codec_context.thread_type = 'AUTO'
    a = media.streams.audio[0] if media.streams.audio else None
    fps = float(v.average_rate or 30)
    print(f'{fps:.0f}', say('fps,', 'images/s,'), f'{(media.duration or 0) / 1e6:.0f} s')
    link, state = Lanes(ip), dict(late=0, closed=False)
    net = network_test(link)
    link.send(b'FILM' + struct.pack('>I', lead))
    if hd and net['speed'] < 2.8e6:
        hd = print(say('this network is too slow for 1080p, using 720p', 'le réseau est trop lent pour le 1080p, je passe en 720p'))
    size = (1920, 1080) if hd else (WIDTH, HEIGHT)
    half = fps > 45 and (hd or net['fps'] < 60)     # drop to half the frames in 1080p or on a limited network
    rate = fps / 2 if half else fps
    enc = Encoder(92, min(int((6e6 if hd else 2.4e6) / max(rate, 24)), frame_budget(net, rate, 380000 if hd else 170000)), size)

    def replies():
        link.socks[0].settimeout(None)
        try:
            while r := link.recv(256):
                state['late'] += r.count(3)
                enc.late |= 3 in r
        except OSError:
            pass
        state['closed'] = True
    threading.Thread(target=replies, daemon=True).start()
    resampler = av.AudioResampler('s16', 'stereo', 48000)
    origin = started = None
    samples = index = 0
    pos, last = 0, time.time()

    def sound(pcm):
        for i in range(0, len(pcm), 32768):
            link.send(audio_message(pcm[i:i + 32768]))
    try:
        for f in media.decode(*[s for s in (v, a) if s]):
            if state['closed']:
                raise ConnectionError('stopped on the console')
            if f.time is None:
                continue
            if origin is None:
                origin = f.time
            t = f.time - origin
            if isinstance(f, av.VideoFrame):
                if fps > 45 and not half and state['late'] > 12:
                    half = True
                    enc.target *= 2
                    print(say('too heavy for 60 fps, switching to a steady 30', 'trop lourd pour 60 images/s, je passe à 30'))
                index += 1
                if half and index % 2:
                    continue
                link.send(enc.packet(fit(f, size), max(0, t)))
                pos, started = t, started or time.time()
            else:
                for g in resampler.resample(f):
                    x = g.to_ndarray().reshape(-1, 2)
                    gap = round(t * 48000) - samples
                    if gap > 2400:              # sound starting later than the picture
                        sound(bytes(gap * 4))
                        samples += gap
                    sound(x.astype('>i2').tobytes())
                    samples += len(x)
                    t += len(x) / 48000
            now = time.time()
            if now - last > 3 and started:
                last = now
                print(f'{pos:.0f} s', say('sent,', 'envoyées,'), f'{pos - max(0, now - started - lead / 1000):.0f} s', say('ahead, quality', "d'avance, qualité"), enc.quality, flush=True)
        end = started + lead / 1000 + pos + .5
        print(say('fully buffered, {:.0f} s left to play', 'tout est envoyé, encore {:.0f} s à regarder').format(max(0, end - time.time())))
        while time.time() < end and not state['closed']:
            time.sleep(.2)
    except (OSError, KeyboardInterrupt) as e:
        print(say('stopped', 'arrêté'), e or '')
    link.close()


if __name__ == '__main__':
    p = argparse.ArgumentParser(description='Play a video file or a direct link on a homebrew Xbox 360.')
    p.add_argument('source', nargs='?')
    p.add_argument('--1080p', dest='hd', action='store_true', help='send 1080p instead of 720p: sharper, for films')
    p.add_argument('--ip', help='console address (found automatically by default)')
    args = p.parse_args()
    check_update()
    source = args.source or input(say('Drop a video here, or paste a direct link (mp4, webm...): ', 'Glisse une vidéo ici, ou colle un lien direct (mp4, webm...) : ')).strip('" ')
    play(source, args.ip or find_xbox(), hd=args.hd)
