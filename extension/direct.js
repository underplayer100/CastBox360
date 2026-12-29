// Direct cast: when the video of the page is a plain MP4 file in H.264, its pictures are already what the console wants.
// They are read from the site and sent as they are: this computer neither plays, draws nor compresses anything.
// Every error of this file starts with "film": the popup then casts the usual way.

const BLOCK = 1 << 20, KEPT = 24; // the file is read by pieces of 1 MB, and the last ones are kept
const no = why => { throw new Error('film: ' + why); };

class Film {
  constructor(url) { this.url = url; this.blocks = new Map(); this.size = 0; }
  async range(from, to) { // [from, to[
    const r = await fetch(this.url, { headers: { Range: `bytes=${from}-${to - 1}` }, credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(20000) });
    if (r.status !== 206) { if (r.body) r.body.cancel().catch(() => {}); no(`answer ${r.status}`); }
    const total = +(/\/(\d+)$/.exec(r.headers.get('Content-Range') || '') || [])[1];
    if (!total) no('unknown size');
    this.size = total;
    return new Uint8Array(await r.arrayBuffer());
  }
  block(i) {
    let b = this.blocks.get(i);
    if (b) this.blocks.delete(i); // it goes to the end: the oldest ones are first
    else {
      const from = i * BLOCK, to = Math.min(this.size, from + BLOCK);
      b = (async () => {
        for (let k = 0; ; k++) {
          try { const d = await this.range(from, to); if (d.length !== to - from) no('cut'); return d; } catch (e) { if (k === 4) throw e; await wait(500 << k); }
        }
      })();
      b.catch(() => this.blocks.delete(i));
    }
    this.blocks.set(i, b);
    while (this.blocks.size > KEPT) this.blocks.delete(this.blocks.keys().next().value);
    return b;
  }
  async read(from, size) {
    if (from + size > this.size) no('cut');
    const first = Math.floor(from / BLOCK), last = Math.floor((from + size - 1) / BLOCK), parts = [];
    for (let i = first; i <= last; i++) parts.push(this.block(i));
    for (let i = last + 1; i <= last + 2 && i * BLOCK < this.size; i++) this.block(i); // ahead
    const all = await Promise.all(parts);
    return all.length === 1 ? all[0].subarray(from - first * BLOCK, from - first * BLOCK + size) : bytes(...all.map((b, k) => b.subarray(k ? 0 : from - first * BLOCK, k === all.length - 1 ? from + size - last * BLOCK : BLOCK)));
  }

  async open() {
    await this.range(0, 2);
    let moov = null;
    for (let at = 0, n = 0; at + 8 <= this.size && !moov; n++) {
      if (n > 50) no('not an MP4');
      const v = data(await this.read(at, Math.min(16, this.size - at))), type = type4(v, 4);
      if (!n && type !== 'ftyp') no('not an MP4');
      const small = v.getUint32(0), size = small === 1 ? Number(v.getBigUint64(8)) : small || this.size - at, head = small === 1 ? 16 : 8;
      if (size < head) no('damaged');
      if (type === 'moov') { if (size > 64e6) no('too big'); moov = data((await this.read(at + head, size - head)).slice()); }
      at += size;
    }
    if (!moov) no('no index');
    const top = children(moov, 0, moov.byteLength);
    if (top.mvex) no('in fragments');
    const scale = this.clock(top.mvhd[0]);
    for (const t of top.trak || []) {
      const track = children(t), media = children(track.mdia[0]), kind = type4(media.hdlr[0], 8);
      if (kind === 'vide' && !this.video) this.video = this.track(track, media, scale, picture);
      if (kind === 'soun' && !this.audio) this.audio = this.track(track, media, scale, sound);
    }
    const v = this.video;
    if (!v || !v.count) no('no picture');
    this.duration = v.dts[v.count - 1] - v.dts[0];
    this.fps = Math.round((v.count - 1) / Math.max(0.1, this.duration) * 100) / 100;
    // what the graphics chip of the console can follow
    if (v.width > 1920 || v.height > 1088 || this.fps > (v.width > 1280 || v.height > 720 ? 31 : 61)) no(`${v.width}x${v.height} at ${this.fps}`);
    this.end = Math.max(v.dts[v.count - 1], this.audio && this.audio.count ? this.audio.dts[this.audio.count - 1] : 0);
    return this;
  }
  clock(v) { return v.getUint32(v.getUint8(0) ? 20 : 12); } // of mvhd and mdhd: units per second
  // The tables of a track, turned into one line per sample: where it is, its size, when it is decoded and shown (seconds)
  track(track, media, movie, describe) {
    const t = children(children(media.minf[0]).stbl[0]), scale = this.clock(media.mdhd[0]), what = describe(t.stsd[0], track.tkhd[0]);
    let shift = 0; // the edit list says which moment of the track is the start of the film
    const edits = track.edts && children(track.edts[0]).elst;
    if (edits) {
      const e = edits[0], long = e.getUint8(0), n = e.getUint32(4), line = long ? 20 : 12;
      let real = 0;
      for (let i = 0; i < n; i++) {
        const o = 8 + i * line, length = long ? Number(e.getBigUint64(o)) : e.getUint32(o), from = long ? Number(e.getBigInt64(o + 8)) : e.getInt32(o + 4);
        if (from < 0) shift += length / movie; else { if (real++) no('edited'); shift -= from / scale; }
      }
    }
    const z = t.stsz && t.stsz[0], count = z ? z.getUint32(8) : 0, same = z ? z.getUint32(4) : 0;
    if (!z || count > 5e6) no('no sizes');
    const size = new Uint32Array(count), at = new Float64Array(count), dts = new Float64Array(count), pts = new Float64Array(count), key = new Uint8Array(count);
    for (let i = 0; i < count; i++) size[i] = same || z.getUint32(12 + 4 * i);
    const far = t.co64 && t.co64[0], places = far || t.stco[0], chunks = places.getUint32(4), c = t.stsc[0], groups = c.getUint32(4);
    for (let i = 0, g = 0, k = 0; k < chunks && i < count; k++) {
      while (g + 1 < groups && c.getUint32(8 + 12 * (g + 1)) <= k + 1) g++;
      let o = far ? Number(far.getBigUint64(8 + 8 * k)) : places.getUint32(8 + 4 * k);
      for (let n = c.getUint32(12 + 12 * g); n > 0 && i < count; n--, i++) { at[i] = o; o += size[i]; }
    }
    // tables of (how many samples, value)
    const each = (v, f) => { let i = 0; for (let k = 0, n = v.getUint32(4); k < n && i < count; k++) for (let j = v.getUint32(8 + 8 * k); j > 0 && i < count; j--) f(i++, 12 + 8 * k); };
    let now = 0;
    each(t.stts[0], (i, o) => { dts[i] = now / scale + shift; now += t.stts[0].getUint32(o); });
    pts.set(dts);
    if (t.ctts) each(t.ctts[0], (i, o) => { pts[i] += t.ctts[0].getInt32(o) / scale; });
    if (t.stss) for (let k = 0, n = t.stss[0].getUint32(4); k < n; k++) key[t.stss[0].getUint32(8 + 4 * k) - 1] = 1; else key.fill(1);
    return { ...what, count, size, at, dts, pts, key };
  }
  header() {
    const v = this.video, a = this.audio, rate = new Uint8Array(4), tracks = [];
    tracks.push(matroskaTrack(1, 1, 'V_MPEG4/ISO/AVC', element([0x23, 0xe3, 0x83], big(Math.round(1e9 / this.fps), 4)), element([0x63, 0xa2], v.setup),
      element([0xe0], element([0xb0], big(v.width, 2)), element([0xba], big(v.height, 2)), element([0x54, 0xb0], big(Math.round(v.width * v.pixel), 2)), element([0x54, 0xba], big(v.height, 2)))));
    if (a) {
      new DataView(rate.buffer).setFloat32(0, a.rate);
      tracks.push(matroskaTrack(2, 2, a.codec, a.setup ? element([0x63, 0xa2], a.setup) : [], element([0xe1], element([0xb5], rate), element([0x9f], a.channels))));
    }
    return matroskaStart(...tracks);
  }
  // The samples from the last whole picture before `at`, pictures and sound mixed in the order of time
  *from(at) {
    const v = this.video, a = this.audio;
    let i = 0, j = 0;
    for (let k = 0; k < v.count && v.dts[k] <= at; k++) if (v.key[k] && v.pts[k] <= at) i = k;
    const base = v.pts[i];
    if (a) while (j < a.count && a.pts[j] < base) j++;
    yield base;
    while (i < v.count || (a && j < a.count)) {
      const s = i < v.count && (!a || j >= a.count || v.dts[i] <= a.dts[j]) ? v : a, k = s === v ? i++ : j++;
      if (s.pts[k] < base) continue; // it needs pictures from before
      yield { track: s === v ? 1 : 2, at: s.at[k], size: s.size[k], time: s.pts[k], key: !!s.key[k] };
    }
  }
}

const data = b => new DataView(b.buffer, b.byteOffset, b.byteLength);
const type4 = (v, o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
const cut = (v, from, to) => new DataView(v.buffer, v.byteOffset + from, to - from);
const raw = v => new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
// the boxes inside a box: { type: [content, ...] }
function children(v, from = 0, to = v.byteLength) {
  const all = {};
  for (let o = from; o + 8 <= to;) {
    const small = v.getUint32(o), head = small === 1 ? 16 : 8, size = small === 1 ? Number(v.getBigUint64(o + 8)) : small || to - o;
    if (size < head || o + size > to) break;
    (all[type4(v, o + 4)] = all[type4(v, o + 4)] || []).push(cut(v, o + head, o + size));
    o += size;
  }
  return all;
}
const entry = stsd => { const [[type, [v]]] = Object.entries(children(stsd, 8)); return [type, v]; };
function picture(stsd, tkhd) {
  const [type, v] = entry(stsd);
  if (type !== 'avc1') no('pictures in ' + type);
  const c = children(v, 78), setup = c.avcC && raw(c.avcC[0]), m = tkhd.getUint8(0) ? 52 : 40; // m: the matrix that turns the picture
  if (!setup || ![66, 77, 88, 100].includes(setup[1]) || setup[3] > 42) no('H.264 profile');
  if (tkhd.getInt32(m) <= 0 || tkhd.getInt32(m + 4) || tkhd.getInt32(m + 12)) no('turned');
  const p = c.pasp && c.pasp[0], pixel = p && p.getUint32(4) ? p.getUint32(0) / p.getUint32(4) : 1;
  return { setup, width: v.getUint16(24), height: v.getUint16(26), pixel: pixel > 0.2 && pixel < 5 ? pixel : 1 };
}
function sound(stsd) {
  const [type, v] = entry(stsd), what = { channels: v.getUint16(16) || 2, rate: v.getUint32(24) / 65536 || 48000 };
  if (type === 'ac-3') return { ...what, codec: 'A_AC3' };
  if (type === 'ec-3') return { ...what, codec: 'A_EAC3' };
  const c = type === 'mp4a' && children(v, 28 + [0, 16, 36][v.getUint16(8)]);
  if (!c || !c.esds) no('sound in ' + type);
  // descriptors one inside the other: a number, a size, a content
  const e = c.esds[0];
  let codec = 0, setup = null;
  for (let o = 4; o + 2 <= e.byteLength;) {
    const n = e.getUint8(o++); let size = 0, b;
    do { b = e.getUint8(o++); size = size * 128 + (b & 127); } while (b & 128);
    if (n === 3) { const f = e.getUint8(o + 2); o += 3 + (f & 128 ? 2 : 0) + (f & 64 ? 1 + e.getUint8(o + 3) : 0) + (f & 32 ? 2 : 0); }
    else if (n === 4) { codec = e.getUint8(o); o += 13; }
    else if (n === 5) { setup = raw(cut(e, o, o + size)); break; }
    else o += size;
  }
  if (codec === 0x40 && setup) return { ...what, codec: 'A_AAC', setup };
  if (codec === 0x69 || codec === 0x6b) return { ...what, codec: 'A_MPEG/L3' };
  return no('sound ' + codec);
}

// Sends a film to the console as fast as it takes it: it keeps up to 900 pictures or 32 MB ahead
class DirectSender extends H264Sender {
  constructor(ip, onEnd, film, at) {
    super(ip, onEnd, film.video.height > 720, 0);
    this.film = film; this.at = at; this.paused = 0; this.still = 0; this.finished = false;
  }
  async start() {
    const info = await consoleMode(this.ip, 'h264');
    if (!(info.cast >= 7)) no('old console');
    this.session = 1 + Math.floor(Math.random() * 0xfffffffe);
    this.held = null;
    await this.connect(10000);
    this.t0 = this.looked = performance.now();
    this.timer = setInterval(() => this.look(performance.now()), 250);
    this.feed().catch(e => this.drop(e.message));
  }
  // Nothing leaves although much waits: the film is on pause on the TV, or a connection is stuck. The console only answers when it
  // lacks data, never during a pause: so if it answers, new connections are needed
  look(now) {
    const waiting = this.waiting, gone = this.given - waiting;
    if (waiting > 100000 && gone === this.goneBefore && !this.linking) this.still += now - this.looked;
    else { if (this.still > 1500) this.paused += this.still; this.still = 0; }
    this.goneBefore = gone; this.looked = now;
    if (this.still < 3000 || now - (this.asked || 0) < 3000) return;
    this.asked = now;
    probeXbox(this.ip, 1500).then(x => { if (x && x.busy && this.still > 3000 && !this.over) this.relink('blocked'); });
  }
  end(code, reason) { this.left = this.left || performance.now(); super.end(code, reason); }
  // where the TV is in the film, in seconds
  position() {
    if (!this.opened) return this.at;
    return Math.min(this.film.end, this.at + Math.max(0, (this.left || performance.now()) - this.opened - this.paused - (this.still > 1500 ? this.still : 0)) / 1000);
  }
  async feed() {
    const samples = this.film.from(this.at);
    const base = this.at = samples.next().value;
    this.send(this.film.header());
    let pack = [], size = 0;
    const leave = async () => {
      while (!this.over && (this.linking || !this.live || this.waiting > 600000)) await wait(15); // a lost connection comes back first: nothing may be missing
      this.send(bytes(...pack)); pack = []; size = 0;
    };
    for (const s of samples) {
      const sample = await this.film.read(s.at, s.size);
      if (this.over) return;
      const b = matroskaBlock(s.track, Math.round((s.time - base) * 1000), s.key, sample);
      pack.push(b); size += b.length;
      if (s.track === 1) this.shown++;
      if (size > 48000) await leave();
    }
    if (size) await leave();
    // the TV still has up to 40 seconds to show: closing now would cut the end. An empty element now and then says we are still here
    for (let n = 1; !this.over && (this.waiting || this.position() < this.film.end - 0.05); n++) { await wait(250); if (n % 20 === 0) this.send(element([0xec])); }
    await wait(1000);
    this.finished = true;
    this.stop();
  }
}
