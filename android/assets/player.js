// Runs in the page opened by the app: starts the main video with its sound, makes it fill the TV, and obeys the buttons of the phone.
(() => {
  if (window.castBox) return;
  let main = null, stopped = false, filled = null, tries = 0;
  const size = v => { const r = v.getBoundingClientRect(); return r.width * r.height * (v.paused ? 1 : 20); };
  const all = (r = document) => [...r.querySelectorAll('video'), ...[...r.querySelectorAll('*')].filter(e => e.shadowRoot).flatMap(e => all(e.shadowRoot))];
  const STYLE = { position: 'fixed', left: '0', top: '0', width: '100vw', height: '100vh', 'max-width': 'none', 'max-height': 'none', margin: '0', padding: '0', border: '0', transform: 'none', 'object-fit': 'contain', background: '#000', 'z-index': '2147483647', visibility: 'visible', opacity: '1' };
  // What could stop a parent from letting the video fill the page
  const PARENT = { transform: 'none', filter: 'none', 'backdrop-filter': 'none', perspective: 'none', contain: 'none', 'will-change': 'auto', 'clip-path': 'none', 'container-type': 'normal', opacity: '1', 'z-index': 'auto' };
  // Only the video is visible: no chat, no banner. They are hidden, never answered
  const only = document.createElement('style');
  only.textContent = '*, *::before, *::after { visibility: hidden !important } html, body { background: #000 !important }';
  const up = e => e.parentElement || (e.getRootNode().host || null);
  const player = location.pathname.startsWith('/embed/') || location.hostname === 'player.twitch.tv'; // already fills the page
  // Subtitles: hidden in the players of the sites, or shown when the video has some
  let subtitles = false, asked = 0;
  const noText = document.createElement('style');
  noText.textContent = '.ytp-caption-window-container, .caption-window { display: none !important } video::cue { color: transparent !important; background: transparent !important }';
  const text = () => {
    if (!subtitles) return noText.isConnected || document.head.append(noText);
    noText.remove();
    const p = document.getElementById('movie_player'); // YouTube
    try {
      if (p && p.toggleSubtitlesOn) return p.isSubtitlesOn() || ++asked % 4 || asked > 20 || p.toggleSubtitlesOn(); // some videos have none
      const t = [...main.textTracks].filter(t => t.kind === 'subtitles' || t.kind === 'captions');
      if (t.length && !t.some(t => t.mode === 'showing')) t[0].mode = 'showing';
    } catch {}
  };
  setInterval(() => {
    const v = all().filter(v => v.readyState || v.src).sort((a, b) => size(b) - size(a))[0];
    if (!v) {
      only.remove();
      filled = null;
      // YouTube refuses to embed some videos: open their normal page instead
      const id = location.pathname.match(/^\/embed\/([\w-]{11})/);
      if (id && document.querySelector('.ytp-error') && ++tries > 3) location.href = 'https://m.youtube.com/watch?v=' + id[1];
      return;
    }
    main = v;
    text();
    if (v.muted && !stopped) v.muted = false;
    if (v.volume < 1) v.volume = 1;
    if (v.paused && !v.ended && !stopped) v.play().catch(() => {});
    if (!player && filled !== v) {
      for (const k in STYLE) v.style.setProperty(k, STYLE[k], 'important');
      try { v.setAttribute('popover', 'manual'); v.showPopover(); } catch {}
      for (let e = up(v); e; e = up(e)) for (const k in PARENT) e.style.setProperty(k, PARENT[k], 'important');
      v.removeAttribute('controls');
      document.head.append(only);
      filled = v;
    }
  }, 500);
  window.castBox = {
    toggle() { if (!main) return; stopped = !main.paused; if (stopped) main.pause(); else main.play().catch(() => {}); },
    subtitles(on) { subtitles = on; asked = 3; text(); },
    seek(s) {
      const p = document.getElementById('movie_player'); // YouTube ignores a change made on the video itself
      if (main) try { if (p && p.seekTo) p.seekTo(Math.max(0, main.currentTime + s), true); else main.currentTime += s; } catch {}
    },
  };
})();
