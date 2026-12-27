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
    this.held = []; this.lastChange = 0; this.lag = 0;
  }
  async start() {
    this.canvas = new OffscreenCanvas(this.width, this.height);
    this.draw = this.canvas.getContext('2d', { alpha: false, desynchronized: true });
    await Promise.all([consoleMode(this.ip, 'h264'), this.chooseEncoder()]); // both take a few seconds
    this.ws = new WebSocket(`ws://${this.ip}:${PORT}/`);
    this.ws.binaryType = 'arraybuffer';
    await new Promise((ok, fail) => { this.ws.onopen = ok; this.ws.onerror = () => fail(new Error('refused')); });
    this.ws.send(new TextEncoder().encode('H264'));
    this.ws.onclose = e => { this.closed = `${e.code} ${e.reason} ${this.lastError || ''}`; chrome.storage && chrome.storage.local.set({ lastEnd: this.closed }); clearInterval(this.timer); if (this.encoder && this.encoder.state !== 'closed') this.encoder.close(); this.onEnd && this.onEnd(); };
    this.t0 = performance.now();
    this.timer = setInterval(() => this.fillSilence(), 100);
  }
  config(hardware) {
    return { codec: this.hd ? 'avc1.640028' : 'avc1.640020', width: this.width, height: this.height, bitrate: Math.round(this.bitrate), framerate: this.fps, latencyMode: 'realtime', hardwareAcceleration: hardware, avc: { format: 'annexb' } };
  }
  // the graphics chip if this computer has one that can do it, else the processor
  async chooseEncoder() {
    for (const h of ['prefer-hardware', 'prefer-software']) {
      const ok = await VideoEncoder.isConfigSupported(this.config(h)).catch(() => null);
      if (!ok || !ok.supported) continue;
      this.hardware = h;
      this.encoder = new VideoEncoder({ output: c => this.onEncoded(c), error: e => { this.lastError = String(e); this.ws && this.ws.close(); } });
      this.encoder.configure(this.config(h));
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
    if (this.ws.readyState === 1) this.ws.send(b);
  }
  // f: VideoFrame (closed here); z: the part to keep {sx, sy, sw, sh}
  sendFrame(f, z) {
    const now = performance.now();
    this.adapt(now);
    if (this.ws.readyState !== 1 || this.encoder.state !== 'configured' || this.encoder.encodeQueueSize > 2 || this.waiting > this.bitrate / 8 * 2) { f.close(); this.skipped++; return false; }
    const k = Math.min(this.width / z.sw, this.height / z.sh), dw = z.sw * k, dh = z.sh * k, g = this.draw;
    if (dw < this.width - 1 || dh < this.height - 1) { g.fillStyle = '#000'; g.fillRect(0, 0, this.width, this.height); }
    g.drawImage(f, z.sx, z.sy, z.sw, z.sh, (this.width - dw) / 2, (this.height - dh) / 2, dw, dh);
    f.close();
    const time = Math.max((this.lastTime || 0) + 1000, Math.round((now - this.t0 - this.lag) * 1000)), p = new VideoFrame(this.canvas, { timestamp: time });
    this.lastTime = time;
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
  // two Float32Array (left, right) at 48 kHz
  sendAudio(l, r) {
    if (!this.t0 || this.ws.readyState !== 1) return;
    // the clock of the sound is the one the console follows: pictures are stamped with it
    const late = performance.now() - this.t0 - (this.samples + l.length) / 48;
    if (late > 300) this.silence(late);
    this.lag = this.samples ? this.lag * 0.99 + (performance.now() - this.t0 - (this.samples + l.length) / 48) * 0.01 : 0;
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
    const late = performance.now() - this.t0 - this.samples / 48;
    if (late > 400) this.silence(late - 100);
  }
  // follows the network: fewer bytes when they queue, a bit more when all is well
  adapt(now) {
    if (now - this.t0 < this.delay + 2500) return; // the reserve that leaves at once always queues
    const second = this.bitrate / 8, full = !this.held && this.waiting > second * 0.6, calm = this.waiting < second * 0.1;
    if (!calm) this.lastBusy = now;
    let to = 0;
    if (full && now - this.lastChange > 1500) to = Math.max(1.5e6, this.bitrate * 0.7);
    else if (calm && now - this.lastChange > 6000 && now - (this.lastBusy || 0) > 6000) { this.most = Math.min(this.limit, this.most * 1.05); to = Math.min(this.most, this.bitrate * 1.12); }
    if (!to || to === this.bitrate || !this.started) return;
    if (full) this.most = Math.max(2e6, Math.min(this.most, this.bitrate * 0.95));
    this.bitrate = to; this.lastChange = now;
    if (this.encoder.state === 'configured') this.encoder.configure(this.config(this.hardware));
  }
}
