// Compression worker: reads its part of the frame, scales it and returns JPEG pieces.
// (Drawing the video frame directly takes 200 ms; reading the pixels, then drawing them, is much faster.)
let pieces = [], top0 = 0, bottom0 = 0, pixels = null, tmp = null, tctx = null, queue = Promise.resolve();
const canvas = (w, h) => { const c = new OffscreenCanvas(w, h); return [c, c.getContext('2d', { alpha: false, willReadFrequently: true })]; };
onmessage = ({ data: m }) => {
  if (m.strips) {
    pieces = m.strips.map(([i, a, b]) => { const [c, x] = canvas(1280, b - a); return { i, a, b, c, x }; });
    top0 = pieces[0].a; bottom0 = pieces[pieces.length - 1].b;
    return;
  }
  queue = queue.then(() => encode(m)); // one frame at a time: the buffers are shared
};
async function encode(m) {
  const jpegs = [], transfer = [], t0 = performance.now();
  let t1 = t0, t2 = t0;
  try {
    const f = m.f, k = m.dh / m.sh, even = v => Math.floor(v / 2) * 2, X = even(m.sx), W = Math.min(f.codedWidth, even(m.sx + m.sw + 1)) - X;
    const y0 = Math.max(even(m.sy), even(m.sy + (top0 - m.dy) / k - 2)), y1 = Math.min(even(m.sy + m.sh + 1), f.codedHeight, even(m.sy + (bottom0 - m.dy) / k + 4)), H = y1 - y0;
    let im = null;
    if (H > 0 && W > 0) {
      const o = { rect: { x: X, y: y0, width: W, height: H }, format: 'RGBX' }, n = f.allocationSize(o);
      if (!pixels || pixels.length !== n) pixels = new Uint8ClampedArray(n);
      await f.copyTo(pixels, o);
      im = new ImageData(pixels, W, H);
    }
    f.close(); t1 = performance.now();
    const dx = m.dx + (X - m.sx) * k, dy = m.dy + (y0 - m.sy) * k, sharp = Math.abs(k - 1) < 0.004;
    if (im && !sharp) { if (!tmp || tmp.width !== W || tmp.height !== H) [tmp, tctx] = canvas(W, H); tctx.putImageData(im, 0, 0); }
    for (const p of pieces) {
      p.x.fillStyle = '#000'; p.x.fillRect(0, 0, 1280, p.b - p.a);
      if (im) sharp ? p.x.putImageData(im, Math.round(dx), Math.round(dy) - p.a) : p.x.drawImage(tmp, 0, 0, W, H, dx, dy - p.a, W * k, H * k);
    }
    t2 = performance.now();
    await Promise.all(pieces.map(async p => { const b = await (await p.c.convertToBlob({ type: 'image/jpeg', quality: m.quality })).arrayBuffer(); jpegs.push([p.i, b]); transfer.push(b); }));
    postMessage({ n: m.n, jpegs, times: [t1 - t0, t2 - t1, performance.now() - t2] }, transfer);
  } catch (e) { try { m.f.close(); } catch {} postMessage({ n: m.n, error: String(e) }); }
}
