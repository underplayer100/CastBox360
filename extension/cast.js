// Hidden page that captures the tab and sends it to the console.
let view = 0, shape = 0; // width / height of the tab, and of the video when only the video is sent
let change = null; // applies new settings to the cast in progress
chrome.runtime.onMessage.addListener((m, _, reply) => {
  if (m.to !== 'cast') return;
  if (m.film) { direct(m).then(reply, e => reply({ error: e.message })); return true; }
  if (m.where) { reply({ at: film ? film.position() : null }); return; }
  if (m.seek !== undefined) { if (film) film.seek(m.seek); return; }
  if (m.resized) { view = m.view; return; }
  if (m.settings) { if (m.shape !== undefined) shape = m.shape; if (change) change(m.settings).then(reply, e => reply({ error: e.message })); else reply({ error: 'refused' }); return true; }
  if (!m.streamId) { shape = m.shape; return; } // another video, or an advert, with another shape
  run(m).then(reply, e => reply({ error: e.message }));
  return true;
});
const tell = m => chrome.runtime.sendMessage({ to: 'background', ...m }).catch(() => {});
// The console, as soon as it answers: it may be coming back from another cast
async function found(ip, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(500)) { const x = await probeXbox(ip, 3000); if (x) return x; }
  return null;
}

// ---- the film is sent directly: see direct.js ----
let film = null; // what the TV shows then
async function direct({ film: { url, at }, ip }) {
  const file = new Film(url);
  try { await Promise.race([file.open(), wait(12000).then(() => no('slow site'))]); } catch (e) { throw new Error(/^film/.test(e.message) ? e.message : 'film: ' + e.message); }
  const info = await found(ip, 25000);
  if (!info) throw new Error('refused');
  if (!(info.cast >= 7)) throw new Error('film: old console');
  let x = null, moved = false;
  film = {
    position: () => x ? x.position() : at,
    seek: to => { if (Math.abs(to - film.position()) < 1) return; at = to; moved = true; if (x) x.stop(); },
  };
  return new Promise((ok, fail) => (async () => {
    let why = '';
    for (let failures = 0; ;) {
      let over;
      const gone = new Promise(r => over = r), y = new DirectSender(ip, over, file, at);
      moved = false;
      window.stats = { x: y, reconnections: failures };
      try {
        y.onTrouble = why => tell({ lost: why });
        x = y;
        await y.start();
        await y.ready(45000);
        if (!y.opened) y.drop('the console does not start');
        if (!y.over) ok({ direct: true, h264: true, hd: y.hd });
        const code = await gone;
        why = `${y.closed || code}`;
        if (code === 4000 || y.finished) break; // stopped with the controller, or the end
      } catch (e) { why = e.message; y.stop(); }
      if (moved) failures = 0;
      else {
        at = y.position();
        tell({ lost: why });
        if (y.opened && performance.now() - y.opened > 60000) failures = 0;
        if (++failures > 3) break;
      }
      x = null;
      if (!await found(ip, 45000)) break;
    }
    at = film.position();
    film = null;
    fail(new Error(why));
    tell({ ended: why, at });
    setTimeout(() => window.close(), 300);
  })());
}

// ---- the tab is captured ----
// wanted: the settings {size, codec, reserve}. They may change during the cast
async function run({ streamId, ip, shape: s, view: v, size, codec, reserve }) {
  view = v; shape = s;
  let wanted = { size, codec, reserve }, info = await found(ip, 25000);
  if (!info) { setTimeout(() => window.close(), 300); throw new Error('refused'); }
  const smallPC = (navigator.hardwareConcurrency || 8) <= 4; // its video chip works, not its processor
  let tooBig = false; // 1080p proved too heavy
  // automatic: H.264 for a video (lighter and finer), JPEG for a whole tab (it arrives sooner)
  const choose = () => {
    const can = info.cast >= 6 && typeof VideoEncoder === 'function', h264 = can && (wanted.codec === 'h264' || (wanted.codec === 'auto' && (!!shape || smallPC)));
    return { h264, hd: wanted.size === '1080' && info.cast >= 4 && !tooBig, delay: !h264 ? 0 : !shape ? 500 : wanted.reserve === 'live' ? 700 : 4000 };
  };
  const wide = hd => Math.min(hd ? 2560 : 1920, Math.round((hd ? 1920 : 1280) * Math.max(1, (view || 16 / 9) / (shape || view || 16 / 9)) / 2) * 2);
  const source = { chromeMediaSource: 'tab', chromeMediaSourceId: streamId };
  // Chrome really gives this size until the end, and only announces a smaller one later. So it must be big, to allow 1080p later,
  // except when the processor does the work: a whole tab in JPEG, or an old computer
  const first = choose(), most = first.hd || (first.h264 && !first.light) ? 2560 : wide(false, first.light);
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { mandatory: source }, video: { mandatory: { ...source, maxWidth: most, maxHeight: Math.round(most * 9 / 32) * 2, maxFrameRate: 60 } } });
  const track = stream.getVideoTracks()[0], sound = stream.getAudioTracks()[0], usable = () => track.readyState === 'live';
  // Chrome makes the picture smaller by itself, much faster than we would
  const limit = (hd, fps) => { const w = wide(hd); return track.applyConstraints({ width: { max: w }, height: { max: Math.round(w * 9 / 32) * 2 }, frameRate: { max: fps } }).catch(() => {}); };
  let plan, level;
  // one connection to the console, ready to receive; over() is called when it ends
  const connect = async over => {
    plan = choose();
    const { h264, hd, delay } = plan;
    if (info.mode === 'h264' && !h264) info = await consoleMode(ip, 'jpeg');
    const x = h264 ? new H264Sender(ip, over, hd, delay) : new XboxSender(ip, over, hd);
    x.pieces = info.cast >= 5;
    await limit(hd, h264 ? x.fps : 30);
    try {
      if (h264) await x.start();
      else { await x.open; if (info.cast >= 4) await x.join(3); level = await x.adapt(!!shape, info.cast >= 3); }
    } catch (e) { x.stop(); throw e; }
    x.onSmaller = () => limit(false, 30);
    x.onHalfRate = () => limit(x.hd, 30);
    if (x.hd !== hd || (h264 && !hd && x.fps <= 30)) limit(x.hd, 30);
    x.onTrouble = why => tell({ lost: /^network/.test(why) ? why : 'encoder, ' + why });
    return x;
  };
  let x = null; // null while there is no connection
  const stats = window.stats = { x, audio: 0, read: 0, reconnections: 0 };
  const summary = y => ({ level: plan.h264 ? '' : level, hd: y.hd, h264: plan.h264, warning: y.refused || (wanted.codec === 'h264' && !plan.h264 ? 'old_console_h264' : '') || (tooBig ? 'net_too_slow' : '') || (wanted.size === '1080' && info.cast < 4 ? 'old_console' : '') });
  let waiting = []; // those who want to know when the TV shows the cast again
  let changing = false;
  change = async w => {
    wanted = w; tooBig = false;
    if (x && JSON.stringify(choose()) === JSON.stringify(plan)) return summary(x);
    const again = new Promise((ok, fail) => waiting.push({ ok, fail }));
    if (x) { changing = true; x.stop(); } // else it is connecting: it will see the difference
    return again;
  };
  // the video waits while the console gets ready, so nothing of it is lost
  const settle = async y => {
    if (plan.h264 && shape) await y.ready(30000);
    if (y.over) return;
    tell({ hold: false });
    waiting.splice(0).forEach(w => w.ok(summary(y)));
  };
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
        if (JSON.stringify(choose()) !== JSON.stringify(plan)) { changing = true; y.stop(); } else settle(y);
        const code = await gone;
        why = `${y.closed || code || 'closed'}`;
        if (code === 4000) break; // stopped with the controller
        if (y.tooBig) { tooBig = true; failures--; }
      } catch (e) { why = e.message; }
      x = null;
      if (since && performance.now() - since > 60000) failures = 0;
      if (changing) { changing = false; failures--; } else if (usable()) { stats.reconnections++; tell({ lost: why }); }
      if (!usable() || ++failures > 3) break;
      if (shape) tell({ hold: true });
      const back = await found(ip, 45000);
      if (!back) break;
      info = back;
    }
    if (!usable()) why = 'tab ' + why;
    fail(new Error(why || 'refused'));
    waiting.splice(0).forEach(w => w.fail(new Error(why || 'refused')));
    stream.getTracks().forEach(t => t.stop());
    tell({ hold: false });
    tell({ ended: why });
    setTimeout(() => window.close(), 300);
  })());
  casting.catch(() => {});
  // The sound goes to the TV: the tab becomes silent on the PC, like with a Chromecast. It is read directly from the capture:
  // an AudioContext gets slower, and leaves holes, when the browser is not in front.
  if (sound) readSound(sound, (l, r) => { if (!x) return; stats.audio += l.length; x.sendAudio(l, r); });
  await casting;
  // useful part: the tab is centred in the captured picture, and the video is centred in the tab
  // In real pixels: since the end of 2026 Chrome may give a picture of 2560x1440 and only say that it is to be shown as 1280x720
  const crop = f => {
    const { width: W, height: H } = f.visibleRect;
    let sw = W, sh = H;
    for (const r of [view, shape]) if (r) { if (sw / sh > r) sw = sh * r; else sh = sw / r; }
    // black bars are needed on the TV: take them from the tab when it has some, so the picture does not have to be drawn again
    if (plan.h264 && shape) { const w = sh * 16 / 9, h = sw * 9 / 16; if (w > sw && w <= W) sw = w; else if (h > sh && h <= H) sh = h; }
    return { sx: (W - sw) / 2, sy: (H - sh) / 2, sw, sh };
  };
  const reader = new MediaStreamTrackProcessor({ track, maxBufferSize: 3 }).readable.getReader();
  let seen = 0, came = 0, last = null; // when the last picture was sent, and when it came
  // A still tab sends no more frames: repeat the last one to keep the connection alive. And quickly at the start of an H.264 cast,
  // while the video waits: the console needs a few dozen pictures to begin, otherwise it takes 5 seconds and stays that late.
  setInterval(() => { if (x && last && performance.now() - seen > (plan.h264 && (!x.begun(performance.now()) || performance.now() - x.t0 < 6000) ? 30 : 1000)) { seen = performance.now(); x.sendFrame(new VideoFrame(last, { timestamp: Math.round(last.timestamp + (seen - came) * 1000) }), crop(last)); } }, 33);
  (async () => {
    for (;;) {
      const { value: f, done } = await reader.read();
      if (done) break;
      stats.read++; came = seen = performance.now();
      if (last) last.close();
      last = f.clone();
      if (x) x.sendFrame(f, crop(f)); else f.close();
    }
  })();
  // the TV shows the first picture, still, while the connection settles; then the video starts
  return new Promise((ok, fail) => { if (x && (!plan.h264 || !shape || x.begun(performance.now()))) ok(summary(x)); else waiting.push({ ok, fail }); });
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
