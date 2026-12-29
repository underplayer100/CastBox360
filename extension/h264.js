// H.264 cast: the browser compresses the picture itself, and the console decodes it with its graphics chip.
// What we send is a live Matroska file (see docs/PROTOCOL.md): H.264 pictures and plain 16-bit sound.

// ---- Matroska: each element is an id, a size, then its content ----
const bytes = (...parts) => {
  const all = parts.map(p => typeof p === 'number' ? [p] : typeof p === 'string' ? new TextEncoder().encode(p) : p);
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of all) { out.set(p, o); o += p.length; }
  return out;
};
const big = (n, size) => Array.from({ length: size }, (_, i) => Math.floor(n / 256 ** (size - 1 - i)) & 255);
const element = (id, ...content) => { const c = bytes(...content); return bytes(id, 0x10 | c.length >> 24, big(c.length, 3), c); };
const EBML = [0x1a, 0x45, 0xdf, 0xa3], SEGMENT = [0x18, 0x53, 0x80, 0x67], INFO = [0x15, 0x49, 0xa9, 0x66], TRACKS = [0x16, 0x54, 0xae, 0x6b], CLUSTER = [0x1f, 0x43, 0xb6, 0x75];

function matroskaHeader(width, height, fps, sps, pps) {
  const avcc = bytes(1, sps[1], sps[2], sps[3], 0xff, 0xe1, big(sps.length, 2), sps, 1, big(pps.length, 2), pps);
  const track = (n, type, codec, ...more) => element([0xae], element([0xd7], n), element([0x73, 0xc5], n), element([0x83], type), element([0x9c], 0), element([0x86], codec), ...more);
  const rate = new Uint8Array(4); new DataView(rate.buffer).setFloat32(0, 48000);
  return bytes(
    element(EBML, element([0x42, 0x86], 1), element([0x42, 0xf7], 1), element([0x42, 0xf2], 4), element([0x42, 0xf3], 8), element([0x42, 0x82], 'matroska'), element([0x42, 0x87], 4), element([0x42, 0x85], 2)),
    SEGMENT, 0x01, [255, 255, 255, 255, 255, 255, 255], // unknown size: live
    element(INFO, element([0x2a, 0xd7, 0xb1], big(1000000, 3)), element([0x4d, 0x80], 'CastBox360'), element([0x57, 0x41], 'CastBox360')),
    element(TRACKS,
      track(1, 1, 'V_MPEG4/ISO/AVC', element([0x23, 0xe3, 0x83], big(Math.round(1e9 / fps), 4)), element([0x63, 0xa2], avcc), element([0xe0], element([0xb0], big(width, 2)), element([0xba], big(height, 2)))),
      track(2, 2, 'A_PCM/INT/LIT', element([0xe1], element([0xb5], rate), element([0x9f], 2), element([0x62, 0x64], 16)))));
}
const matroskaBlock = (track, ms, key, data) => element(CLUSTER, element([0xe7], big(ms, 4)), element([0xa3], 0x80 | track, 0, 0, key ? 0x80 : 0, data));

// The encoder separates the parts of a picture with 00 00 01. Matroska wants their sizes instead.
function splitParts(b) {
  const parts = [];
  let start = -1;
  for (let i = 0; i + 2 < b.length; i++) {
    if (b[i + 2] > 1) { i += 2; continue; }
    if (b[i] || b[i + 1] || b[i + 2] !== 1) continue;
    if (start >= 0) parts.push(b.subarray(start, b[i - 1] === 0 ? i - 1 : i));
    start = i + 3; i += 2;
  }
  if (start >= 0) parts.push(b.subarray(start));
  return parts;
}

// Asks the console for one of its two programs, and waits until it is there.
async function consoleMode(ip, mode) {
  const end = Date.now() + 30000;
  for (let asked = false; Date.now() < end; await wait(300)) {
    const info = await probeXbox(ip, 2000);
    if (!info) continue;
    if ((info.mode || 'jpeg') === mode) return info;
    if (asked) continue;
    const w = new WebSocket(`ws://${ip}:${PORT}/`);
    asked = await new Promise(r => { w.onopen = () => { w.send(new TextEncoder().encode(mode === 'h264' ? 'H264' : 'JPEG')); r(true); }; w.onerror = () => r(false); });
  }
  throw new Error('refused');
}

class H264Sender {
  constructor(ip, onEnd, hd, delay) {
    this.ip = ip; this.onEnd = onEnd; this.hd = hd; this.delay = delay;
    [this.width, this.height] = hd ? [1920, 1080] : [1280, 720];
    this.fps = hd ? 30 : 60; // what the graphics chip of the console can follow
    this.limit = this.most = hd ? 14e6 : 10e6; this.bitrate = hd ? 9e6 : 7e6;
    this.shown = this.skipped = this.bytes = this.samples = this.repairs = 0;
    this.held = []; this.lastChange = 0; this.lag = 0; this.caught = 0; this.played = 0; this.packets = 0; this.refused = 0;
    this.given = 0; this.history = []; this.thinned = 0; this.turn = 0; this.holes = []; this.spare = 0; this.stalled = 0;
  }
  async start() {
    this.canvas = new OffscreenCanvas(this.width, this.height);
    this.draw = this.canvas.getContext('2d', { alpha: false, desynchronized: true });
    await Promise.all([consoleMode(this.ip, 'h264'), this.chooseEncoder()]); // both take a few seconds
    this.ws = new WebSocket(`ws://${this.ip}:${PORT}/`);
    this.ws.binaryType = 'arraybuffer';
    await new Promise((ok, fail) => { this.ws.onopen = ok; this.ws.onerror = () => fail(new Error('refused')); setTimeout(() => fail(new Error('timeout')), 10000); });
    this.ws.send(new TextEncoder().encode('H264'));
    this.ws.onclose = e => this.end(e.code, e.reason);
    this.t0 = performance.now();
    this.timer = setInterval(() => { this.fillSilence(); this.adapt(performance.now()); }, 100);
  }
  end(code, reason) {
    if (this.over) return;
    this.over = true;
    this.closed = `${code} ${reason} ${this.lastError || ''}`.trim();
    clearInterval(this.timer);
    if (this.encoder && this.encoder.state !== 'closed') this.encoder.close();
    if (this.onEnd) this.onEnd(code);
  }
  // Gives this connection up at once: closing it politely would wait for a network that no longer answers
  drop(why) { this.end(0, why); this.ws.close(); }
  config(hardware) {
    return { codec: this.hd ? 'avc1.640028' : 'avc1.640020', width: this.width, height: this.height, bitrate: Math.round(this.bitrate), framerate: this.fps, latencyMode: 'realtime', bitrateMode: this.rateMode, hardwareAcceleration: hardware, avc: { format: 'annexb' } };
  }
  // the graphics chip if this computer has one that can do it, else the processor
  async chooseEncoder() {
    // a constant rate if possible: a change of scene must not send ten times more at once
    for (const [h, rate] of [['prefer-hardware', 'constant'], ['prefer-hardware', 'variable'], ['prefer-software', 'constant'], ['prefer-software', 'variable']]) {
      this.rateMode = rate;
      const ok = await VideoEncoder.isConfigSupported(this.config(h)).catch(() => null);
      if (!ok || !ok.supported) continue;
      this.hardware = h;
      if (h === 'prefer-software') this.fps = 30; // no video chip for this: spare the processor
      this.newEncoder();
      // the first pictures take a long time: better now than during the video
      for (let i = 0; i < 3; i++) { const f = new VideoFrame(this.canvas, { timestamp: i * 33333 }); this.encoder.encode(f, { keyFrame: !i }); f.close(); }
      try { await this.encoder.flush(); return; } catch { this.lastError = ''; }
    }
    throw new Error('no H.264');
  }
  get waiting() { return this.ws.bufferedAmount; }
  // the console starts reading at once, but the pictures and the sound of the first moments leave together: that is its reserve
  send(b) {
    this.bytes += b.length;
    if (this.held) {
      this.held.push(b);
      if (performance.now() - this.t0 < this.delay) return;
      b = bytes(...this.held); this.held = null;
    }
    if (this.ws.readyState === 1) { this.ws.send(b); this.given += b.length; }
  }
  // When the picture must be shown, in microseconds. The browser gives us the pictures at irregular moments: two of them would
  // fall in the same refresh of the TV, and the console would drop one. So we use the moment of the capture, on a grid of 1/60 s.
  stamp(taken, clock) {
    const gap = clock - taken;
    this.gap = this.gap === undefined || Math.abs(gap - this.gap) > 100 ? gap : this.gap + (gap - this.gap) * 0.01;
    const slot = Math.round((taken + this.gap) * 0.06);
    if (slot < (this.slot || 0)) return null; // more pictures than the TV can show: this one is too many
    this.slot = Math.max((this.slot || 0) + 1, slot);
    return Math.round(this.slot / 0.00006);
  }
  // f: VideoFrame (closed here); z: the part to keep {sx, sy, sw, sh}
  sendFrame(f, z) {
    const now = performance.now();
    if (this.encoder.encodeQueueSize > 2) { if (!this.stuck) this.stuck = now; else if (now - this.stuck > 1500) this.renew('stuck'); } else this.stuck = 0;
    if (this.over || this.ws.readyState !== 1 || this.encoder.state !== 'configured' || this.encoder.encodeQueueSize > 2) { this.watchComputer(now, this.encoder.encodeQueueSize > 2); f.close(); this.skipped++; return false; }
    this.watchComputer(now, false);
    const one = this.oneIn(now);
    if (!one || this.turn++ % one) { f.close(); this.skipped++; this.thinned++; return false; }
    const time = this.stamp(f.timestamp / 1000 - this.caught, now - this.t0 - this.caught - this.lag);
    if (time === null) { f.close(); this.skipped++; return false; }
    const k = Math.min(this.width / z.sw, this.height / z.sh), dw = z.sw * k, dh = z.sh * k, g = this.draw;
    let p;
    if (dw > this.width * 0.99 && dh > this.height * 0.99) { // it fills the screen: the encoder cuts and resizes by itself, much less work for the computer
      const even = n => Math.floor(n / 2) * 2, r = f.visibleRect;
      p = new VideoFrame(f, { timestamp: time, visibleRect: { x: r.x + even(z.sx), y: r.y + even(z.sy), width: even(z.sw), height: even(z.sh) } });
    } else {
      g.fillStyle = '#000'; g.fillRect(0, 0, this.width, this.height);
      g.drawImage(f, z.sx, z.sy, z.sw, z.sh, (this.width - dw) / 2, (this.height - dh) / 2, dw, dh);
      p = new VideoFrame(this.canvas, { timestamp: time });
    }
    f.close();
    this.encoder.encode(p, { keyFrame: !this.started });
    p.close();
    this.started = true;
    return true;
  }
  onEncoded(c) {
    if (!this.t0) return; // a warm-up picture
    const b = new Uint8Array(c.byteLength);
    c.copyTo(b);
    const parts = splitParts(b).filter(p => [1, 5, 7, 8].includes(p[0] & 31));
    if (!this.header) {
      const sps = parts.find(p => (p[0] & 31) === 7), pps = parts.find(p => (p[0] & 31) === 8);
      if (!sps || !pps) return;
      this.header = true;
      this.send(matroskaHeader(this.width, this.height, this.fps, sps, pps));
      this.queued && this.queued.forEach(q => this.send(q)); this.queued = null;
    }
    this.send(matroskaBlock(1, Math.round(c.timestamp / 1000), c.type === 'key', bytes(...parts.flatMap(p => [big(p.length, 4), p]))));
    this.shown++;
  }
  // milliseconds of film since the start, without what was cut to catch up
  clock() { return performance.now() - this.t0 - this.caught; }
  // Guesses where the console is in the film: it goes forward as long as it has something to play. After a long hole it has
  // stopped, so everything stays late. Called every 100 ms.
  follow() {
    const now = performance.now();
    if (now - this.t0 < this.delay + 700) { this.followed = now; return; } // it reads for a while before it starts
    const arrived = this.held ? 0 : this.samples / 48 - this.waiting / (this.bitrate / 8 + 192000) * 1000;
    const passed = now - (this.followed || now), from = this.played;
    if (arrived > 0) this.played = Math.min(Math.max(this.played, arrived), this.played + passed);
    this.followed = now;
    if (from) this.reserve(now, passed - (this.played - from));
    // what is normal: the smallest delay seen in the first seconds
    if (now - this.t0 < this.delay + 4000) this.normal = this.samples / 48 - this.played;
  }
  // The console stopped for `lost` milliseconds. A network that does it again needs a bigger reserve: part of the delay won by the
  // hole is kept instead of being caught up. It is given back little by little once the network has been good for a while.
  reserve(now, lost) {
    if (lost > 10) { this.stalled += lost; this.stalledAt = now; return; }
    if (this.stalled && now - this.stalledAt > 1000) {
      if (this.stalled > 150) {
        this.holes = [...this.holes.filter(t => now - t < 180000), now];
        this.spare = Math.min(1500, Math.max(this.spare, (this.holes.length - (this.delay < 600 ? 1 : 0)) * 400)); // a whole tab is used live: be patient once
      }
      this.stalled = 0;
    }
    if (this.spare && now - Math.max(this.holes[this.holes.length - 1], this.eased || 0) > 60000) { this.spare = Math.max(0, this.spare - 300); this.eased = now; }
  }
  // milliseconds of delay the console has gained since the start. Nothing to win back while the network is still busy
  behindBy() { return this.normal === undefined || performance.now() - this.t0 < this.delay + 4000 || this.waiting > 60000 ? 0 : this.samples / 48 - this.played - this.normal; }
  // To catch up, a tiny piece of sound (3 to 10 ms) is taken out now and then, where the wave repeats itself: both sides melt into
  // each other. Playing faster would change the voice and the music; this cannot be heard. The console follows the sound.
  shorter(l, r) {
    if (++this.packets % 6) return [l, r];
    const N = l.length, mid = i => l[i] + r[i];
    let best = 0, cut = 0, power = 0;
    for (let i = 0; i < N; i += 4) power += mid(i) ** 2;
    for (let p = 144; p <= 480; p += 2) {
      let same = 0, a = 1e-9, b = 1e-9;
      for (let i = 0; i < N - p; i += 4) { const u = mid(i), v = mid(i + p); same += u * v; a += u * u; b += v * v; }
      const score = same / Math.sqrt(a * b);
      if (score > best) { best = score; cut = p; }
    }
    if (power < 1e-4) cut = 480; // silence: any place is good
    else if (best < 0.8 && ++this.refused < 8) { this.packets--; return [l, r]; } // no good place here: try the next packet
    this.refused = 0; cut = cut || 240; this.caught += cut / 48;
    const n = N - cut, join = a => Float32Array.from({ length: n }, (_, i) => { const w = i / (n - 1); return a[i] * (1 - w) + a[i + cut] * w; });
    return [join(l), join(r)];
  }
  newEncoder() {
    const mine = new VideoEncoder({ output: c => { if (this.encoder === mine) this.onEncoded(c); }, error: e => { this.lastError = String(e); if (this.encoder === mine && this.t0) this.renew(this.lastError); } });
    this.encoder = mine;
    mine.configure(this.config(this.hardware));
  }
  // The graphics chip sometimes gives up in the middle of a film: a new encoder goes on at once, the console sees nothing but a short pause
  renew(why) {
    const now = performance.now();
    this.stuck = 0;
    this.renewed = [...(this.renewed || []).filter(t => now - t < 60000), now];
    if (this.onTrouble) this.onTrouble(why);
    if (this.ws.readyState !== 1) return;
    if (this.renewed.length > 6) { this.ws.close(); return; }
    if (this.renewed.length > 3) { this.hardware = 'prefer-software'; this.fps = 30; if (this.onHalfRate) this.onHalfRate(); }
    if (this.encoder.state !== 'closed') this.encoder.close();
    this.started = false; // begins with a whole picture
    try { this.newEncoder(); } catch (e) { this.lastError = String(e); this.ws.close(); }
  }
  // two Float32Array (left, right) at 48 kHz
  sendAudio(l, r) {
    if (!this.t0 || this.over || this.ws.readyState !== 1) return;
    // the clock of the sound is the one the console follows: pictures are stamped with it
    const behind = this.behindBy();
    this.catching = behind > this.spare + (this.catching ? 100 : 400);
    if (this.catching) [l, r] = this.shorter(l, r);
    const late = this.clock() - (this.samples + l.length) / 48;
    if (late > 300) this.silence(late);
    this.lag = this.samples ? this.lag * 0.99 + (this.clock() - (this.samples + l.length) / 48) * 0.01 : 0;
    const v = new DataView(new ArrayBuffer(l.length * 4)), c = s => Math.max(-1, Math.min(1, s)) * 32767;
    for (let i = 0; i < l.length; i++) { v.setInt16(4 * i, c(l[i]), true); v.setInt16(4 * i + 2, c(r[i]), true); }
    this.pcm(new Uint8Array(v.buffer));
  }
  pcm(data) {
    const b = matroskaBlock(2, Math.round(this.samples / 48), true, data);
    this.samples += data.length / 4;
    if (this.header) this.send(b); else (this.queued = this.queued || []).push(b);
  }
  // no sound for a moment: the console needs some anyway, its clock depends on it
  silence(ms) { this.repairs++; for (let n = Math.floor(ms / 20); n > 0; n--) this.pcm(new Uint8Array(3840)); }
  fillSilence() {
    if (!this.t0) return;
    this.follow();
    const late = this.clock() - this.samples / 48;
    if (late > 400) this.silence(late - 100);
  }
  // ---- Quality of service. The sound always leaves; then come the smoothness, and last the finesse of the picture. ----
  // Bytes per second the network really takes, seen over the last 2 seconds; 0 when nothing waits, because then we cannot know.
  // `steady`: it was slow all the time, and not stopped then fast again.
  measure(now) {
    const waiting = this.waiting, gone = this.given - waiting, h = this.history, last = h[h.length - 1];
    if (!waiting || !last || gone > last.gone) this.progress = now;
    h.push({ now, gone, waiting });
    while (now - h[0].now > 2000) h.shift();
    const k = h.findLastIndex(x => !x.waiting) + 1, first = h[k];
    if (!first || now - first.now < 800) { this.speed = 0; return; }
    this.speed = Math.max(1, (gone - first.gone) / (now - first.now) * 1000);
    let still = first, longest = 0;
    for (const x of h.slice(k)) { if (x.gone > still.gone) still = x; longest = Math.max(longest, x.now - still.now); }
    this.steady = longest < 400;
  }
  get settled() { return this.t0 && performance.now() - this.t0 > this.delay + 2500; } // the reserve that leaves at once always queues
  // Which pictures leave: 1 = all, 2 = one in two... 0 = none. Fewer pictures, but regular, long before the TV has nothing to show
  oneIn() {
    const second = this.bitrate / 8 + 192000, late = this.waiting / Math.max(second, this.speed || 0), r = this.delay / 1000;
    if (!this.settled) return late > 3 ? 0 : late > 1.2 * r ? 2 : 1;
    return late < 0.4 * r ? 1 : late < r ? 2 : late < 2 * r ? 4 : late < 3 ? 12 : 0;
  }
  // The rate follows what the network takes. Wi-Fi often stops for a second: one step down is enough then, and the quality comes
  // back right after. Only a network that stays slow lowers it for good.
  adapt(now) {
    this.measure(now);
    if (now - this.progress > 8000) { this.drop('network blocked'); return; } // it will not come back by itself
    const second = this.bitrate / 8;
    if (!this.settled) { // the first moments: the reserve is still leaving, but its speed already tells what this network can do
      const room = Math.max(1.5e6, (this.speed - 192000) * 8 * 0.8);
      if (this.speed && this.steady && room < this.bitrate * 0.92) { this.most = room; this.setRate(room, now); }
      return;
    }
    const full = !this.held && this.waiting > second * 0.35, calm = this.waiting < second * 0.1;
    if (!calm) this.lastBusy = now;
    const quiet = now - (this.lastBusy || 0);
    let to = 0;
    if (full && now - this.lastChange > (this.before ? 1000 : 300) && !(this.speed > 1.3 * (second + 192000))) { // (it is already emptying)
      const room = Math.max(1.5e6, (this.speed - 192000) * 8 * 0.8); // without the sound, and with a margin
      if (now - (this.cameBack || -1e9) < 8000) this.most = Math.max(1.5e6, this.bitrate * 0.9); // it was too much for this network
      if (!this.before) { this.before = this.bitrate * 0.9; this.most = Math.min(this.most, this.bitrate * 0.95); }
      if (this.speed && this.steady) this.before = this.most = Math.min(this.before, Math.max(room, this.before * 0.75)); // slow, not stopped: no need to try again soon
      to = Math.max(1.5e6, this.speed ? Math.min(this.bitrate * 0.85, Math.max(this.bitrate * 0.4, room)) : this.bitrate * 0.7);
    } else if (this.before && quiet > 1500) { to = Math.min(this.most, this.before); this.before = 0; this.cameBack = now; }
    else if (calm && now - this.lastChange > 6000 && quiet > 6000) { this.most = Math.min(this.limit, this.most * 1.1); to = Math.min(this.most, this.bitrate * 1.12); }
    if (to) this.setRate(to, now);
    // 1080p with so little is only fog
    if (this.hd && this.bitrate < 2.5e6) { this.poor = this.poor || now; if (now - this.poor > 10000) this.smaller('network'); } else this.poor = 0;
  }
  // 1080p is too much for this computer or this network: the cast starts again in 720p, once
  smaller(why) { this.tooBig = true; this.drop('1080p too heavy: ' + why); }
  setRate(to, now) {
    if (to === this.bitrate || !this.started) return;
    this.bitrate = to; this.lastChange = now;
    if (this.encoder.state === 'configured') this.encoder.configure(this.config(this.hardware));
  }
  // a small computer: 30 pictures per second that all arrive are better than 60 with holes
  watchComputer(now, behind) {
    this.behind = (this.behind || 0) * 0.98 + (behind ? 0.02 : 0);
    if (now - this.t0 < this.delay + 3000) return;
    if (this.fps > 30) { if (this.behind > 0.15) this.halfRate(); return; }
    if (!this.hd || this.behind < 0.2) this.heavy = 0;
    else if (!this.heavy) this.heavy = now;
    else if (now - this.heavy > 3000) this.smaller('computer');
  }
  halfRate() {
    this.fps = 30; this.behind = 0;
    if (this.onHalfRate) this.onHalfRate();
    if (this.started) this.encoder.configure(this.config(this.hardware));
  }
  // the console has what it needs to start, and nothing queues on the way
  async ready(ms) {
    const end = performance.now() + ms;
    for (let calm = 0; performance.now() < end && calm < 5; await wait(100)) calm = this.header && !this.held && this.waiting < 20000 ? calm + 1 : 0;
  }
}
