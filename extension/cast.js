// Hidden page that captures the tab and sends it to the console.
let view = 0, shape = 0; // width / height of the tab, and of the video when only the video is sent
chrome.runtime.onMessage.addListener((m, _, reply) => {
  if (m.to !== 'cast') return;
  if (m.resized) { view = m.view; return; }
  if (!m.streamId) { shape = m.shape; return; } // another video, or an advert, with another shape
  run(m).then(reply, e => reply({ error: e.message }));
  return true;
});

async function run({ streamId, ip, shape: s, view: v, size, codec, reserve }) {
  view = v; shape = s;
  let info = null;
  for (const end = Date.now() + 25000; !(info = await probeXbox(ip, 3000)) && Date.now() < end;) await wait(500); // it may be coming back from another cast
  if (!info) { setTimeout(() => window.close(), 300); throw new Error('refused'); }
  // automatic: H.264 for a video (lighter and finer), JPEG for a whole tab (it arrives sooner)
  const smallPC = (navigator.hardwareConcurrency || 8) <= 4; // its video chip works, not its processor
  const canH264 = !!info && info.cast >= 6 && typeof VideoEncoder === 'function', h264 = canH264 && (codec === 'h264' || (codec === 'auto' && (!!shape || smallPC)));
  if (info && info.mode === 'h264' && !h264) info = await consoleMode(ip, 'jpeg');
  const hd = size === '1080' && !!info && info.cast >= 4;
  const width = Math.min(hd ? 2560 : 1920, Math.round((hd ? 1920 : 1280) * Math.max(1, (v || 16 / 9) / (shape || v || 16 / 9)) / 2) * 2);
  const source = { chromeMediaSource: 'tab', chromeMediaSourceId: streamId };
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { mandatory: source }, video: { mandatory: { ...source, maxWidth: width, maxHeight: Math.round(width * 9 / 32) * 2, maxFrameRate: h264 && !hd ? 60 : 30 } } });
  const track = stream.getVideoTracks()[0], sound = stream.getAudioTracks()[0], usable = () => track.readyState === 'live';
  // one connection to the console, ready to receive; over() is called when it ends
  let level, big = hd; // big: 1080p, until it proves too heavy
  const connect = async over => {
    const x = h264 ? new H264Sender(ip, over, big, !shape ? 500 : reserve === 'live' ? 700 : 4000) : new XboxSender(ip, over, big);
    if (hd && h264) x.fps = 30; // the capture was opened for that
    x.pieces = !!info && info.cast >= 5;
    try {
      if (h264) await x.start();
      else { await x.open; if (info && info.cast >= 4) await x.join(3); level = await x.adapt(!!shape, info && info.cast >= 3); }
    } catch (e) { x.stop(); throw e; }
    // 720p after all: Chrome makes the picture smaller by itself, much faster than we would
    x.onSmaller = () => track.applyConstraints({ width: { max: Math.round(width * 1280 / 1920) }, height: { max: Math.round(width * 1280 / 1920 * 9 / 32) * 2 } }).catch(() => {});
    if (hd && !x.hd) x.onSmaller();
    x.onHalfRate = () => track.applyConstraints({ frameRate: { max: 30 } }).catch(() => {});
    if (h264 && !hd && x.fps <= 30) x.onHalfRate();
    x.onTrouble = why => chrome.runtime.sendMessage({ to: 'background', lost: /^network/.test(why) ? why : 'encoder, ' + why }).catch(() => {});
    return x;
  };
  let x = null; // null while there is no connection
  const stats = window.stats = { x, audio: 0, read: 0, reconnections: 0 };
  // The Wi-Fi, the console or the graphics chip may stop for a moment: connect again instead of ending the cast
  const casting = new Promise((ready, fail) => (async () => {
    let why = '', failures = 0;
    while (usable()) {
      let over, since = 0;
      const gone = new Promise(r => over = r);
      try {
        const y = await connect(over);
        x = stats.x = y; since = performance.now();
        ready();
        track.onended = () => y.stop();
        const code = await gone;
        why = `${y.closed || code || 'closed'}`;
        if (code === 4000) break; // stopped with the controller
        if (y.tooBig) { big = false; failures--; }
      } catch (e) { why = e.message; }
      x = null;
      if (since && performance.now() - since > 60000) failures = 0;
      if (!usable() || ++failures > 3) break;
      stats.reconnections++;
      chrome.runtime.sendMessage({ to: 'background', lost: why }).catch(() => {});
      let back = null;
      for (const end = Date.now() + 25000; !(back = await probeXbox(ip, 3000)) && Date.now() < end;) await wait(500);
      if (!back) break;
    }
    if (!usable()) why = 'tab ' + why;
    fail(new Error(why || 'refused'));
    stream.getTracks().forEach(t => t.stop());
    chrome.runtime.sendMessage({ to: 'background', ended: why }).catch(() => {});
    setTimeout(() => window.close(), 300);
  })());
  casting.catch(() => {});
  // The sound goes to the TV: the tab becomes silent on the PC, like with a Chromecast. It is read directly from the capture:
  // an AudioContext gets slower, and leaves holes, when the browser is not in front.
  if (sound) readSound(sound, (l, r) => { if (!x) return; stats.audio += l.length; x.sendAudio(l, r); });
  await casting;
  // useful part: the tab is centred in the captured picture, and the video is centred in the tab
  const crop = (W, H) => {
    let sw = W, sh = H;
    for (const r of [view, shape]) if (r) { if (sw / sh > r) sw = sh * r; else sh = sw / r; }
    // black bars are needed on the TV: take them from the tab when it has some, so the picture does not have to be drawn again
    if (h264 && shape) { const w = sh * 16 / 9, h = sw * 9 / 16; if (w > sw && w <= W) sw = w; else if (h > sh && h <= H) sh = h; }
    return { sx: (W - sw) / 2, sy: (H - sh) / 2, sw, sh };
  };
  const reader = new MediaStreamTrackProcessor({ track, maxBufferSize: 3 }).readable.getReader();
  let seen = 0, came = 0, last = null; // when the last picture was sent, and when it came
  // A still tab sends no more frames: repeat the last one to keep the connection alive. And quickly at the start of an H.264 cast,
  // while the video waits: the console needs a few dozen pictures to begin, otherwise it takes 5 seconds and stays that late.
  setInterval(() => { if (x && last && performance.now() - seen > (h264 && performance.now() - x.t0 < 6000 ? 30 : 1000)) { seen = performance.now(); x.sendFrame(new VideoFrame(last, { timestamp: Math.round(last.timestamp + (seen - came) * 1000) }), crop(last.displayWidth, last.displayHeight)); } }, 33);
  (async () => {
    for (;;) {
      const { value: f, done } = await reader.read();
      if (done) break;
      stats.read++; came = seen = performance.now();
      if (last) last.close();
      last = f.clone();
      if (x) x.sendFrame(f, crop(f.displayWidth, f.displayHeight)); else f.close();
    }
  })();
  // the TV shows the first picture, still, while the connection settles; then the video starts
  if (h264 && shape && x) await x.ready(4000);
  const y = stats.x;
  return { level, hd: y.hd, h264, warning: y.refused || (codec === 'h264' && !h264 ? 'old_console_h264' : '') || (size === '1080' && !hd ? 'old_console' : '') };
}

// Changes the rate of a sound to 48 kHz without touching the treble: each sample is computed from the 32 nearest ones (windowed
// sinc). The capture has the rate of the sound card, often 44.1 kHz. Takes and returns one Float32Array per channel.
function to48k(rate) {
  const gcd = (a, b) => b ? gcd(b, a % b) : a, g = gcd(rate, 48000), den = 48000 / g, step = rate / g;
  if (rate === 48000) return p => p;
  const wide = Math.max(1, rate / 48000), half = Math.ceil(16 * wide), taps = 2 * half, limit = 0.95 / wide;
  const table = Array.from({ length: den }, (_, k) => {
    const t = Float32Array.from({ length: taps }, (_, j) => {
      const x = j - half + 1 - k / den, y = Math.PI * x * limit, u = (x / half + 1) / 2;
      return (y ? Math.sin(y) / y : 1) * (0.42 - 0.5 * Math.cos(2 * Math.PI * u) + 0.08 * Math.cos(4 * Math.PI * u));
    }), sum = t.reduce((a, b) => a + b);
    return t.map(v => v / sum);
  });
  let old = null, at = 0; // at: position in 1/den of a sample
  return channels => {
    old = old || channels.map(() => new Float32Array(taps));
    const long = channels.map((c, k) => { const p = new Float32Array(taps + c.length); p.set(old[k]); p.set(c, taps); old[k] = p.slice(c.length); return p; });
    const end = channels[0].length * den, n = Math.ceil((end - at) / step), out = channels.map(() => new Float32Array(n));
    for (let i = 0; i < n; i++, at += step) {
      const from = Math.floor(at / den) + 1, t = table[at % den];
      long.forEach((p, k) => { let v = 0; for (let j = 0; j < taps; j++) v += p[from + j] * t[j]; out[k][i] = v; });
    }
    at -= end;
    return out;
  };
}
// Gives the sound in packets of 960 samples (20 ms) at 48 kHz.
async function readSound(track, give) {
  const reader = new MediaStreamTrackProcessor({ track, maxBufferSize: 100 }).readable.getReader();
  let l = new Float32Array(960), r = new Float32Array(960), n = 0, rate = 0, convert;
  for (;;) {
    const { value: s, done } = await reader.read();
    if (done) return;
    if (s.sampleRate !== rate) { rate = s.sampleRate; convert = to48k(rate); }
    const [L, R] = convert([0, 1].map(k => { const p = new Float32Array(s.numberOfFrames); s.copyTo(p, { planeIndex: Math.min(k, s.numberOfChannels - 1), format: 'f32-planar' }); return p; }));
    s.close();
    for (let i = 0; i < L.length;) {
      const m = Math.min(960 - n, L.length - i);
      l.set(L.subarray(i, i + m), n); r.set(R.subarray(i, i + m), n); n += m; i += m;
      if (n === 960) { give(l, r); l = new Float32Array(960); r = new Float32Array(960); n = 0; }
    }
  }
}
