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
    this.progress = performance.now(); this.waited = 0; this.doubt = 0; this.inFlight = 0; this.shown = 0; this.errors = 0; this.pending = new Map(); this.number = 0; this.next = 0;
    this.quality = hd ? 0.6 : 0.8; this.budget = this.ceiling = 170000; this.maxInFlight = 6; this.bytes = 0; this.skipped = 0; this.timings = [0, 0, 0];
    this.workers = [0, 1, 2, 3].map(i => {
      const w = new Worker('encoder.js');
      w.postMessage({ index: i });
      w.onmessage = e => this.onEncoded(e.data);
      w.onerror = e => { e.preventDefault(); this.drop('encoder: ' + e.message); };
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
      this.inFlight--; this.shown++; this.progress = performance.now();
      if (code === 2) this.errors++;
      if (code === 3) this.slowDown();
    };
    this.onEnd = onEnd;
    this.ws.onclose = e => this.end(e.code, e.reason);
    this.timer = setInterval(() => this.guard(performance.now()), 500);
  }
  end(code, reason) {
    if (this.over) return;
    this.over = true;
    this.closed = `${code} ${reason}`.trim();
    clearInterval(this.timer);
    this.workers.forEach(w => w.terminate());
    this.lanes.forEach(w => w.close());
    if (this.onEnd) this.onEnd(code);
  }
  // Gives this connection up at once: closing it politely would wait for a network that no longer answers
  drop(why) { this.end(0, why); this.ws.close(); }
  stop() { this.ws.close(); }
  // Without this, a network or an encoder that stops for good would freeze the picture for ever
  guard(now) {
    const { waiting } = this;
    if (waiting < this.waited || (!waiting && !this.inFlight)) this.progress = now;
    this.waited = waiting;
    const why = now - this.progress > 8000 ? 'network blocked' : this.pending.size && now - this.lastFrame > 4000 ? 'encoder stopped' : '';
    this.doubt = why ? this.doubt + 1 : 0; // several times in a row: a computer that wakes up looks blocked for an instant
    if (this.doubt > 3) this.drop(why);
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
  // each piece goes to the next connection, so all of them work at the same time (console version 5)
  send(b) {
    const a = b instanceof Uint8Array ? b : new Uint8Array(b), piece = this.pieces ? 16384 : a.length;
    for (let o = 0; o < a.length; o += piece) this.lanes[this.turn++ % this.lanes.length].send(a.subarray(o, o + piece));
  }
  get most() { return this.hd ? 380000 : 170000; } // no picture needs more bytes than that
  get least() { return this.hd ? 0.45 : 0.6; } // lowest quality: 1080p hides the defects better
  get waiting() { return this.lanes.reduce((n, w) => n + w.bufferedAmount, 0); }
  // 1080p is too heavy for this network or this computer: 720p from now on
  smaller() {
    if (!this.hd) return;
    this.hd = false; this.force = true; this.quality = 0.6;
    if (this.onSmaller) this.onSmaller();
  }
  // 1080p only stays if it is smooth: called for each picture of the source, sent or not
  watch(now, sent) {
    if (!this.hd) return;
    if (this.waiting < 500000 || this.quality > this.least + 0.03) this.heavy = now; // when the queue started to grow
    if (now - (this.heavy || now) > 1500) { this.smaller(); return; }
    this.missed = (this.missed || 0) * 0.98 + (sent ? 0 : 0.02); // about 2 seconds of memory
    if (this.missed > 0.3) this.smaller();
  }
  // the console is late: lighter pictures, and fewer of them if that was not enough
  slowDown() {
    this.quality = Math.max(this.least, this.quality - 0.05);
    const now = performance.now();
    if (now - this.lastLate < 1000) return;
    this.budget = Math.max(40000, this.budget * 0.8);
    if (this.hd) { this.smaller(); return; }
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
      let speed = 0; // bytes per second, best of four: Wi-Fi often has short dips
      for (let i = 0; i < 4 && speed < 2.8e6; i++) speed = Math.max(speed, 6 * 262144 / await this.test(65536, 24) * 1000);
      level = speed > 2.8e6 ? 'excellent' : speed > 1.4e6 ? 'good' : 'slow';
      if (this.hd && speed < 1.8e6) { this.hd = false; this.refused = 'net_too_slow'; }
      this.budget = Math.min(this.most, Math.max(40000, 0.7 * speed / 30));
      this.ceiling = Math.max(40000, speed / 30);
      if (level === 'slow') this.quality = 0.75;
      delay = isVideo ? (level === 'slow' ? 2500 : 1200) : Math.round(Math.min(500, Math.max(120, 90 + 3 * worst)));
      this.network = { speed, worst, delay, level };
    }
    this.maxInFlight = delay > 500 ? 40 : 6;
    this.send(header('DELA', delay).buffer);
    return level;
  }
  // two Float32Array (left, right) at 48 kHz. Sent in big packets: many small ones would hold up the pictures on the other connections
  sendAudio(l, r) {
    if (this.over || this.ws.readyState !== 1 || this.waiting > 2e6) return;
    const size = this.maxInFlight > 6 ? 3840 : 960, c = s => Math.max(-1, Math.min(1, s)) * 32767; // 80 ms for videos, or 20 ms
    for (let i = 0; i < l.length; i++) {
      if (!this.sound) { this.sound = header('SONS', size * 4, size * 4); this.filled = 0; }
      this.sound.setInt16(8 + 4 * this.filled, c(l[i])); this.sound.setInt16(10 + 4 * this.filled, c(r[i]));
      if (++this.filled === size) { this.send(this.sound.buffer); this.sound = null; }
    }
  }
  // at most 3 frames being compressed; the console buffer absorbs the Wi-Fi gaps
  canSend() { return !this.over && this.ws.readyState === 1 && this.pending.size < 3 && this.inFlight < this.maxInFlight && this.waiting < 3e6; }
  // f: VideoFrame (closed here); z: the part to keep {sx, sy, sw, sh}
  sendFrame(f, z) {
    const now = performance.now();
    if (now - this.lastFrame < this.gap - 5 || !this.canSend()) { f.close(); this.skipped++; this.watch(now, false); return false; }
    this.lastFrame = now;
    this.watch(now, true);
    const [width, height] = this.hd ? [1920, 1080] : [1280, 720];
    const k = Math.min(width / z.sw, height / z.sh), dw = z.sw * k, dh = z.sh * k, n = this.number++, force = this.force;
    this.force = false;
    this.pending.set(n, { ts: Math.round(now * CLOCK) >>> 0, hd: this.hd, jpegs: [], left: 4 });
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
  ship({ ts, hd, jpegs }) {
    if (this.ws.readyState !== 1) return;
    let total = 0;
    for (let i = 0; i < STRIPS; i++) total += jpegs[i] ? jpegs[i].length : 0;
    const head = 16 + 4 * STRIPS, b = new Uint8Array(head + total), v = new DataView(b.buffer);
    [tag('CAS2'), hd ? 1920 : 1280, hd ? 1080 : 720, ts].forEach((x, i) => v.setUint32(4 * i, x));
    let o = head;
    for (let i = 0; i < STRIPS; i++) if (jpegs[i]) { v.setUint32(16 + 4 * i, jpegs[i].length); b.set(jpegs[i], o); o += jpegs[i].length; }
    this.send(b);
    this.inFlight++; this.bytes += b.length;
    // the measure at the start is only a first guess: pictures get more bytes while they leave at once, fewer when they queue
    const queue = this.inFlight / (this.maxInFlight > 6 ? 10 : 4), now = performance.now();
    this.usual = this.usual ? this.usual * 0.95 + total * 0.05 : total; // usual size of a picture
    const full = queue > 1 || this.waiting > 200000;
    if (full && now - (this.lastFull || 0) > 2000) { this.lastFull = now; this.ceiling = Math.max(40000, Math.min(this.ceiling, this.usual * 0.9)); } // remember what was too much
    else if (!full) this.ceiling *= 1.001; // and try a bit more later, very slowly
    this.budget = Math.min(this.most, this.ceiling, Math.max(40000, this.budget * (full ? 0.95 : queue < 0.5 ? 1.01 : 1)));
    if (this.gap && now - this.lastLate > 4000) { this.gap = this.gap > 36 ? this.gap * 0.85 : 0; this.lastLate = now - 1000; } // all good again
    // quality follows the frame size and the network load, all the time
    this.quality = total > this.budget || full ? Math.max(this.least, this.quality - 0.04) : Math.min(0.93, this.quality + 0.005);
  }
}

async function probeXbox(ip, ms = 1500) {
  try { const j = await (await fetch(`http://${ip}:${PORT}/`, { signal: AbortSignal.timeout(ms), cache: 'no-store' })).json(); return j.cast ? { ...j, ip } : null; } catch { return null; }
}
async function scanForXbox(prefixes, onFound, stopped = () => false) {
  const all = prefixes.flatMap(p => Array.from({ length: 254 }, (_, i) => p + (i + 1))), found = [];
  let k = 0;
  await Promise.all(Array.from({ length: 48 }, async () => { while (k < all.length && !stopped()) { const x = await probeXbox(all[k++]); if (x) { found.push(x); onFound && onFound(x); } } }));
  return found;
}
