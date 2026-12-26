// Finds the console and talks to it (see docs/PROTOCOL.md).
const PORT = 7360;
const STRIPS = 12;
const CLOCK = 12.1765; // console clock units per millisecond
const tag = s => [...s].reduce((v, c) => v * 256 + c.charCodeAt(0), 0);
const wait = ms => new Promise(r => setTimeout(r, ms));
const header = (name, value, extra = 0) => { const v = new DataView(new ArrayBuffer(8 + extra)); v.setUint32(0, tag(name)); v.setUint32(4, value); return v; };

class XboxSender {
  constructor(ip, onEnd) {
    this.inFlight = 0; this.shown = 0; this.errors = 0; this.pending = new Map(); this.number = 0; this.next = 0;
    this.quality = 0.9; this.budget = 170000; this.maxInFlight = 6; this.bytes = 0; this.skipped = 0; this.timings = [0, 0, 0];
    // 4 big pieces of 192 lines: browsers lose time on every compression they start
    this.workers = [0, 1, 2, 3].map(i => {
      const w = new Worker('encoder.js');
      w.postMessage({ strips: [[i, i * 192, Math.min(720, i * 192 + 192)]] });
      w.onmessage = e => this.onEncoded(e.data);
      return w;
    });
    this.ws = new WebSocket(`ws://${ip}:${PORT}/`);
    this.ws.binaryType = 'arraybuffer';
    this.open = new Promise((ok, fail) => { this.ws.onopen = ok; this.ws.onerror = () => fail(new Error('refused')); });
    this.ws.onmessage = e => {
      const code = new Uint8Array(e.data)[0];
      if (code === 8) { if (this.echo) this.echo(); return; }
      this.inFlight--; this.shown++;
      if (code === 2) this.errors++;
      if (code === 3) this.quality = Math.max(0.7, this.quality - 0.05);
    };
    this.ws.onclose = () => { this.workers.forEach(w => w.terminate()); onEnd && onEnd(); };
  }
  // sends `count` blocks of `size` bytes and waits until the console has read them all; returns milliseconds
  test(size, count) {
    return new Promise((ok, fail) => {
      const t = performance.now(), timer = setTimeout(() => fail(new Error('timeout')), 15000);
      let left = count;
      this.echo = () => { if (!--left) { clearTimeout(timer); this.echo = null; ok(performance.now() - t); } };
      for (let i = 0; i < count; i++) this.ws.send(header('TEST', size, size).buffer);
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
      this.budget = Math.min(170000, Math.max(40000, 0.9 * speed / 30));
      if (level === 'slow') this.quality = 0.75;
      delay = isVideo ? (level === 'slow' ? 2500 : 1200) : Math.round(Math.min(500, Math.max(120, 90 + 3 * worst)));
      this.network = { speed, worst, delay, level };
    }
    this.maxInFlight = delay > 500 ? 40 : 6;
    this.ws.send(header('DELA', delay).buffer);
    return level;
  }
  // two Float32Array (left, right) at 48 kHz
  sendAudio(l, r) {
    if (this.ws.readyState !== 1 || this.ws.bufferedAmount > 2e6) return;
    const v = header('SONS', l.length * 4, l.length * 4), c = s => Math.max(-1, Math.min(1, s)) * 32767;
    for (let i = 0; i < l.length; i++) { v.setInt16(8 + 4 * i, c(l[i])); v.setInt16(10 + 4 * i, c(r[i])); }
    this.ws.send(v.buffer);
  }
  // at most 3 frames being compressed; the console buffer absorbs the Wi-Fi gaps
  canSend() { return this.ws.readyState === 1 && this.pending.size < 3 && this.inFlight < this.maxInFlight && this.ws.bufferedAmount < 3e6; }
  // f: VideoFrame (closed here); z: the part to keep {sx, sy, sw, sh}
  sendFrame(f, z) {
    if (!this.canSend()) { f.close(); this.skipped++; return false; }
    const k = Math.min(1280 / z.sw, 720 / z.sh), dw = z.sw * k, dh = z.sh * k, n = this.number++;
    this.pending.set(n, { ts: Math.round(performance.now() * CLOCK) >>> 0, jpegs: [], left: 4 });
    this.workers.forEach((w, i) => { const c = i < 3 ? f.clone() : f; w.postMessage({ n, f: c, ...z, dx: (1280 - dw) / 2, dy: (720 - dh) / 2, dw, dh, quality: this.quality }, [c]); });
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
      if (p.failed) this.lastError = p.failed; else this.ship(p);
    }
  }
  ship({ ts, jpegs }) {
    if (this.ws.readyState !== 1) return;
    let total = 0;
    for (let i = 0; i < STRIPS; i++) total += jpegs[i] ? jpegs[i].length : 0;
    const head = 16 + 4 * STRIPS, b = new Uint8Array(head + total), v = new DataView(b.buffer);
    [tag('CAS4'), 1280, 720, ts].forEach((x, i) => v.setUint32(4 * i, x));
    let o = head;
    for (let i = 0; i < STRIPS; i++) if (jpegs[i]) { v.setUint32(16 + 4 * i, jpegs[i].length); b.set(jpegs[i], o); o += jpegs[i].length; }
    this.ws.send(b);
    this.inFlight++; this.bytes += b.length;
    // quality follows the frame size and the network load, all the time
    this.quality = total > this.budget || this.ws.bufferedAmount > 300000 ? Math.max(0.6, this.quality - 0.04) : Math.min(0.93, this.quality + 0.005);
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
