// Compression worker: takes a quarter of the frame (3 of its 12 strips) and returns JPEG strips, or nothing for strips that did not change.
// The encoder is written in C (android/jni/encoder.c): several times faster than the one of the browser.
let index = 0, wasm = null, memory = null, base = 0, tmp = null, tctx = null, out = null, octx = null;
let size = '', seen = [], sent = [], calm = [];
const ROOM = 1 << 20, TOP = 93;
const align = v => (v + 63) & ~63;
const canvas = (w, h) => { const c = new OffscreenCanvas(w, h); return [c, c.getContext('2d', { alpha: false, willReadFrequently: true })]; };
const ready = fetch('encoder.wasm').then(r => r.arrayBuffer()).then(b => WebAssembly.instantiate(b)).then(({ instance }) => {
  wasm = instance.exports; memory = wasm.memory; base = align(wasm.__heap_base.value); wasm.setup();
});
let queue = ready;
onmessage = ({ data: m }) => {
  if (m.index !== undefined) { index = m.index; return; }
  queue = queue.then(() => encode(m)); // one frame at a time: the buffers are shared
};
const reserve = end => { const missing = end - memory.buffer.byteLength; if (missing > 0) memory.grow(Math.ceil(missing / 65536)); };

// m: f (VideoFrame), sx sy sw sh (part to keep), dx dy dw dh (where it goes), width height (size of the picture), quality, force
async function encode(m) {
  const jpegs = [], transfer = [], t0 = performance.now(), { width, height } = m, stride = width * 4, lines = height > 720 ? 96 : 64;
  let t1 = t0, t2 = t0;
  try {
    const top = index * 3 * lines, bottom = Math.min(height, top + 3 * lines), rows = Math.ceil((bottom - top) / 16) * 16;
    const f = m.f, k = m.dh / m.sh, even = v => Math.floor(v / 2) * 2, sharp = Math.abs(k - 1) < 0.004;
    const X = even(m.sx), W = Math.min(f.codedWidth, even(m.sx + m.sw + 1)) - X, dx = m.dx + (X - m.sx) * k;
    const y0 = Math.max(even(m.sy), even(m.sy + (top - m.dy) / k - 2)), y1 = Math.min(even(m.sy + m.sh + 1), f.codedHeight, even(m.sy + (bottom - m.dy) / k + 4)), H = y1 - y0;
    const picture = base, jpeg = align(picture + stride * rows), source = align(jpeg + ROOM);
    let from = picture, pitch = stride;
    if (H > 0 && W > 0) {
      const o = { rect: { x: X, y: y0, width: W, height: H }, format: 'RGBX' }, n = f.allocationSize(o);
      reserve(source + n);
      await f.copyTo(new Uint8Array(memory.buffer, source, n), o);
    } else reserve(source);
    f.close(); t1 = performance.now();
    const all = new Uint8Array(memory.buffer), left = Math.round(dx), up = Math.round(m.dy + (y0 - m.sy) * k) - top; // position of the source in our part
    if (sharp && H > 0 && left <= 0 && left + W >= width && up <= 0 && up + H >= rows) { from = source - up * W * 4 - left * 4; pitch = W * 4; } // nothing to move
    else {
      all.fill(0, picture, picture + stride * rows);
      if (H > 0 && W > 0 && sharp) {
        const x0 = Math.max(0, left), w = Math.min(width, left + W) - x0;
        for (let y = Math.max(0, up); y < Math.min(rows, up + H) && w > 0; y++) { const a = source + ((y - up) * W + x0 - left) * 4; all.copyWithin(picture + y * stride + x0 * 4, a, a + w * 4); }
      } else if (H > 0 && W > 0) {
        if (!tmp || tmp.width !== W || tmp.height !== H) [tmp, tctx] = canvas(W, H);
        if (!out || out.width !== width || out.height !== rows) [out, octx] = canvas(width, rows);
        tctx.putImageData(new ImageData(new Uint8ClampedArray(memory.buffer, source, W * H * 4), W, H), 0, 0);
        octx.fillStyle = '#000'; octx.fillRect(0, 0, width, rows);
        octx.imageSmoothingQuality = 'high';
        octx.drawImage(tmp, 0, 0, W, H, dx, m.dy + (y0 - m.sy) * k - top, W * k, H * k);
        all.set(octx.getImageData(0, 0, width, rows).data, picture);
      }
    }
    t2 = performance.now();
    if (size !== width + 'x' + height || m.force) { size = width + 'x' + height; seen = []; }
    const [encode, print] = width > 1280 ? [wasm.encode_hd, wasm.fingerprint_hd] : [wasm.encode, wasm.fingerprint];
    for (let i = 0; i < 3; i++) {
      const y = i * lines, h = Math.min(lines, bottom - top - y);
      if (h <= 0) break;
      const now = print(from + y * pitch, pitch, h);
      let q = Math.round(m.quality * 100);
      if (now === seen[i]) { // same picture: nothing to send, but improve it once when it stops moving
        if (++calm[i] !== 6 || sent[i] >= TOP) continue;
        q = TOP;
      } else calm[i] = 0;
      let n;
      while ((n = encode(from + y * pitch, pitch, h, q, jpeg, ROOM)) < 0 && q > 20) q -= 15;
      if (n < 0) throw new Error('frame too big');
      seen[i] = now; sent[i] = q;
      const b = memory.buffer.slice(jpeg, jpeg + n);
      jpegs.push([index * 3 + i, b]); transfer.push(b);
    }
    postMessage({ n: m.n, jpegs, times: [t1 - t0, t2 - t1, performance.now() - t2] }, transfer);
  } catch (e) { try { m.f.close(); } catch {} seen = []; postMessage({ n: m.n, error: String(e) }); }
}
