// Hidden page that captures the tab and sends it to the console.
let view = 0; // width / height of the tab
chrome.runtime.onMessage.addListener((m, _, reply) => {
  if (m.to !== 'cast') return;
  if (m.resized) { view = m.view; return; }
  run(m).then(reply, e => reply({ error: e.message }));
  return true;
});

async function run({ streamId, ip, shape, view: v, size, codec }) {
  view = v;
  let info = null;
  for (const end = Date.now() + 10000; !(info = await probeXbox(ip, 3000)) && Date.now() < end;) await wait(500); // it may be coming back from another cast
  if (!info) { setTimeout(() => window.close(), 300); throw new Error('refused'); }
  // automatic: H.264 for a video (lighter and finer), JPEG for a whole tab (it arrives sooner)
  const smallPC = (navigator.hardwareConcurrency || 8) <= 4; // its video chip works, not its processor
  const canH264 = !!info && info.cast >= 6 && typeof VideoEncoder === 'function', h264 = canH264 && (codec === 'h264' || (codec === 'auto' && (!!shape || smallPC)));
  if (info && info.mode === 'h264' && !h264) info = await consoleMode(ip, 'jpeg');
  const hd = size === '1080' && !!info && info.cast >= 4;
  const width = Math.min(hd ? 2560 : 1920, Math.round((hd ? 1920 : 1280) * Math.max(1, (v || 16 / 9) / (shape || v || 16 / 9)) / 2) * 2);
  const source = { chromeMediaSource: 'tab', chromeMediaSourceId: streamId };
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { mandatory: source }, video: { mandatory: { ...source, maxWidth: width, maxHeight: Math.round(width * 9 / 32) * 2, maxFrameRate: h264 && !hd ? 60 : 30 } } });
  const track = stream.getVideoTracks()[0], end = () => { stream.getTracks().forEach(t => t.stop()); setTimeout(() => window.close(), 300); };
  const x = h264 ? new H264Sender(ip, end, hd, shape ? 700 : 500) : new XboxSender(ip, end, hd);
  x.pieces = !!info && info.cast >= 5;
  let level;
  if (h264) try { await x.start(); } catch (e) { x.ws && x.ws.close(); end(); throw e; }
  else try { await x.open; if (info && info.cast >= 4) await x.join(3); level = await x.adapt(!!shape, info && info.cast >= 3); } catch (e) { x.ws.close(); end(); throw e; }
  // 720p after all: Chrome makes the picture smaller by itself, much faster than we would
  x.onSmaller = () => track.applyConstraints({ width: { max: Math.round(width * 1280 / 1920) }, height: { max: Math.round(width * 1280 / 1920 * 9 / 32) * 2 } }).catch(() => {});
  if (hd && !x.hd) x.onSmaller();
  x.onHalfRate = () => track.applyConstraints({ frameRate: { max: 30 } }).catch(() => {});
  if (h264 && !hd && x.fps <= 30) x.onHalfRate();
  window.stats = { x, audio: 0, read: 0 };
  // the sound goes to the TV: the tab becomes silent on the PC, like with a Chromecast
  if (stream.getAudioTracks().length) {
    const ac = new AudioContext({ sampleRate: 48000 });
    await ac.audioWorklet.addModule('audio.js');
    const n = new AudioWorkletNode(ac, 'castbox-audio', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 2, channelCountMode: 'explicit' });
    n.port.onmessage = e => { stats.audio += e.data[0].length; x.sendAudio(e.data[0], e.data[1]); };
    ac.createMediaStreamSource(stream).connect(n);
    n.connect(ac.destination);
    ac.resume();
  }
  track.onended = () => x.ws.close();
  // useful part: the tab is centred in the captured picture, and the video is centred in the tab
  const crop = (W, H) => { let sw = W, sh = H; for (const r of [view, shape]) if (r) { if (sw / sh > r) sw = sh * r; else sh = sw / r; } return { sx: (W - sw) / 2, sy: (H - sh) / 2, sw, sh }; };
  const reader = new MediaStreamTrackProcessor({ track, maxBufferSize: 1 }).readable.getReader();
  let seen = 0, last = null;
  // a still tab sends no more frames: repeat the last one to keep the connection alive
  setInterval(() => { if (last && performance.now() - seen > 1000) x.sendFrame(last.clone(), crop(last.displayWidth, last.displayHeight)); }, 1000);
  (async () => {
    for (;;) {
      const { value: f, done } = await reader.read();
      if (done) break;
      stats.read++; seen = performance.now();
      if (last) last.close();
      last = f.clone();
      x.sendFrame(f, crop(f.displayWidth, f.displayHeight));
    }
  })();
  // the TV shows the first picture, still, while the connection settles; then the video starts
  if (h264 && shape) await x.ready(4000);
  return { level, hd: x.hd, h264, warning: x.refused || (codec === 'h264' && !h264 ? 'old_console_h264' : '') || (size === '1080' && !hd ? 'old_console' : '') };
}
