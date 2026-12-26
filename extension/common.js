// Finds the console and talks to it (see docs/PROTOCOL.md).
const PORT = 7360;
const STRIPS = 12;
const CLOCK = 12.1765; // console clock units per millisecond
const tag = s => [...s].reduce((v, c) => v * 256 + c.charCodeAt(0), 0);
const wait = ms => new Promise(r => setTimeout(r, ms));
const header = (name, value, extra = 0) => { const v = new DataView(new ArrayBuffer(8 + extra)); v.setUint32(0, tag(name)); v.setUint32(4, value); return v; };

class XboxSender {
  constructor(ip, onEnd, hd) {
    this.hd = hd; this.force = false; this.gap = 0; this.lastLate = 0; this.lastFrame = 0; this.turn = 0;
    this.inFlight = 0; this.shown = 0; this.errors = 0; this.pending = new Map(); this.number = 0; this.next = 0;
    this.quality = 0.9; this.budget = 170000; this.maxInFlight = 6; this.bytes = 0; this.skipped = 0; this.timings = [0, 0, 0];
    this.workers = [0, 1, 2, 3].map(i => {
      const w = new Worker('encoder.js');
      w.postMessage({ index: i });
      w.onmessage = e => this.onEncoded(e.data);
      return w;
    });
    this.ip = ip;
    this.ws = this.connect();
    this.lanes = [this.ws];
    this.open = this.ws.opened;
    this.ws.onmessage = e => {
      const code = new Uint8Array(e.data)[0];
      if (code === 8) { if (this.echo) this.echo(); return; }
      if (code === 9) { if (this.joined) this.joined(); return; }
      this.inFlight--; this.shown++;
      if (code === 2) this.errors++;
      if (code === 3) this.slowDown();
    };
    this.ws.onclose = () => { this.workers.forEach(w => w.terminate()); this.lanes.forEach(w => w.close()); onEnd && onEnd(); };
  }
  connect() {
    const w = new WebSocket(`ws://${this.ip}:${PORT}/`);
    w.binaryType = 'arraybuffer';
    w.opened = new Promise((ok, fail) => { w.onopen = ok; w.onerror = () => fail(new Error('refused')); });
    return w;
  }
  // several connections used in turn: the console never lets more than 64 KB wait on one of them
  async join(count) {
    const done = new Promise((ok, fail) => { this.joined = ok; setTimeout(() => fail(new Error('timeout')), 10000); }), all = [this.ws];
    this.ws.send(header('VOIE', count).buffer);
    while (all.length < count) { const w = this.connect(); w.onclose = () => this.ws.close(); await w.opened; all.push(w); }
    await done;
    this.lanes = all;
  }
  send(b) { this.lanes[this.turn++ % this.lanes.length].send(b); }
  get waiting() { return this.lanes.reduce((n, w) => n + w.bufferedAmount, 0); }
  // the console is late: lighter pictures, and fewer of them if that was not enough
  slowDown() {
    this.quality = Math.max(0.6, this.quality - 0.05);
    const now = performance.now();
    if (now - this.lastLate < 1000) return;
    if (now - this.lastLate < 8000) this.gap = Math.min(66, Math.max(33, this.gap * 1.2));
    this.lastLate = now;
  }
  // sends `count` blocks of `size` bytes and waits until the console has read them all; returns milliseconds
  test(size, count) {
    return new Promise((ok, fail) => {
      const t = performance.now(), timer = setTimeout(() => fail(new Error('timeout')), 15000);
      let left = count;
      this.echo = () => { if (!--left) { clearTimeout(timer); this.echo = null; ok(performance.now() - t); } };
      for (let i = 0; i < count; i++) this.send(header('TEST', size, size).buffer);
    });
  }
  // measures the network, then picks the quality and the buffer: nothing to configure
  async adapt(isVideo, canTest) {
    let delay = isVideo ? 1200 : 150, level = '';
    if (canTest) {
      let worst = 0;
      for (let i = 0; i < 8; i++) { worst = Math.max(worst, await this.test(0, 1)); await wait(10); }
      const speed = 6 * 262144 / await this.test(65536, 24) * 1000; // bytes per second
      level = speed > 2.8e6 ? 'excellent' : speed > 1.4e6 ? 'good' : 'slow';
      if (this.hd && speed < 2.8e6) { this.hd = false; this.refused = 'net_too_slow'; }
      this.budget = Math.min(this.hd ? 380000 : 170000, Math.max(40000, 0.9 * speed / 30));
      if (level === 'slow') this.quality = 0.75;
      delay = isVideo ? (level === 'slow' ? 2500 : 1200) : Math.round(Math.min(500, Math.max(120, 90 + 3 * worst)));
      this.network = { speed, worst, delay, level };
    }
    this.maxInFlight = delay > 500 ? 40 : 6;
    this.send(header('DELA', delay).buffer);
    return level;
  }
  // two Float32Array (left, right) at 48 kHz
  sendAudio(l, r) {
    if (this.ws.readyState !== 1 || this.waiting > 2e6) return;
    const v = header('SONS', l.length * 4, l.length * 4), c = s => Math.max(-1, Math.min(1, s)) * 32767;
    for (let i = 0; i < l.length; i++) { v.setInt16(8 + 4 * i, c(l[i])); v.setInt16(10 + 4 * i, c(r[i])); }
    this.send(v.buffer);
  }
  // at most 3 frames being compressed; the console buffer absorbs the Wi-Fi gaps
  canSend() { return this.ws.readyState === 1 && this.pending.size < 3 && this.inFlight < this.maxInFlight && this.waiting < 3e6; }
  // f: VideoFrame (closed here); z: the part to keep {sx, sy, sw, sh}
  sendFrame(f, z) {
    const now = performance.now(), [width, height] = this.hd ? [1920, 1080] : [1280, 720];
    if (now - this.lastFrame < this.gap - 5 || !this.canSend()) { f.close(); this.skipped++; return false; }
    this.lastFrame = now;
    const k = Math.min(width / z.sw, height / z.sh), dw = z.sw * k, dh = z.sh * k, n = this.number++, force = this.force;
    this.force = false;
    this.pending.set(n, { ts: Math.round(now * CLOCK) >>> 0, jpegs: [], left: 4 });
    this.workers.forEach((w, i) => { const c = i < 3 ? f.clone() : f; w.postMessage({ n, f: c, ...z, width, height, dx: (width - dw) / 2, dy: (height - dh) / 2, dw, dh, force, quality: this.quality }, [c]); });
    return true;
  }
  onEncoded(m) {
    const c = this.pending.get(m.n);
    if (!c) return;
    if (m.error) c.failed = m.error; else for (const [i, b] of m.jpegs) c.jpegs[i] = new Uint8Array(b);
    c.left--;
    if (m.times) this.timings = m.times.map((v, i) => this.timings[i] * 0.95 + v * 0.05);
    // frames leave in order
    for (let p; (p = this.pending.get(this.next)) && !p.left; this.next++) {
      this.pending.delete(this.next);
      if (p.failed) { this.lastError = p.failed; this.force = true; } else this.ship(p); // a lost frame: the next one is sent whole
    }
  }
  ship({ ts, jpegs }) {
    if (this.ws.readyState !== 1) return;
    let total = 0;
    for (let i = 0; i < STRIPS; i++) total += jpegs[i] ? jpegs[i].length : 0;
    const head = 16 + 4 * STRIPS, b = new Uint8Array(head + total), v = new DataView(b.buffer);
    [tag('CAS2'), this.hd ? 1920 : 1280, this.hd ? 1080 : 720, ts].forEach((x, i) => v.setUint32(4 * i, x));
    let o = head;
    for (let i = 0; i < STRIPS; i++) if (jpegs[i]) { v.setUint32(16 + 4 * i, jpegs[i].length); b.set(jpegs[i], o); o += jpegs[i].length; }
    this.send(b);
    this.inFlight++; this.bytes += b.length;
    // quality follows the frame size and the network load, all the time
    this.quality = total > this.budget || this.waiting > 300000 ? Math.max(0.6, this.quality - 0.04) : Math.min(0.93, this.quality + 0.005);
  }
}

async function probeXbox(ip, ms = 1500) {
  try { const j = await (await fetch(`http://${ip}:${PORT}/`, { signal: AbortSignal.timeout(ms), cache: 'no-store' })).json(); return j.cast ? { ...j, ip } : null; } catch { return null; }
}
async function scanForXbox(prefixes, onFound) {
  const all = prefixes.flatMap(p => Array.from({ length: 254 }, (_, i) => p + (i + 1))), found = [];
  let k = 0;
  await Promise.all(Array.from({ length: 48 }, async () => { while (k < all.length) { const x = await probeXbox(all[k++]); if (x) { found.push(x); onFound && onFound(x); } } }));
  return found;
}
