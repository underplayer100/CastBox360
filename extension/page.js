// Runs in the page: makes the chosen video fill the tab, then puts everything back.
(() => {
  if (window.castBox) return;
  let saved = null, paused = null;
  const videos = (r = document) => [...r.querySelectorAll('video'), ...[...r.querySelectorAll('*')].filter(e => e.shadowRoot).flatMap(e => videos(e.shadowRoot))];
  const value = v => { const r = v.getBoundingClientRect(); return v.readyState && r.width > 60 ? r.width * r.height * (v.paused ? 1 : 20) : 0; };
  const best = () => videos().map(v => [value(v), v]).filter(x => x[0]).sort((a, b) => b[0] - a[0])[0];
  function restore() {
    if (!saved) return;
    const { e, style, popover } = saved;
    saved = null;
    try { e.hidePopover(); } catch {}
    style === null ? e.removeAttribute('style') : e.setAttribute('style', style);
    popover === null ? e.removeAttribute('popover') : e.setAttribute('popover', popover);
  }
  function fill(e) {
    restore();
    saved = { e, style: e.getAttribute('style'), popover: e.getAttribute('popover') };
    const S = { position: 'fixed', inset: '0', left: '0', top: '0', width: '100vw', height: '100vh', 'max-width': 'none', 'max-height': 'none', 'min-width': '0', 'min-height': '0', margin: '0', padding: '0', border: '0', transform: 'none', opacity: '1', 'object-fit': 'contain', background: '#000', 'z-index': '2147483647' };
    for (const k in S) e.style.setProperty(k, S[k], 'important');
    try { e.setAttribute('popover', 'manual'); e.showPopover(); } catch {}
    if (window.parent !== window) window.parent.postMessage('castbox-fill', '*');
  }
  // an embedded player asks the page around it to enlarge its frame
  window.addEventListener('message', m => { if (m.data !== 'castbox-fill') return; const f = [...document.querySelectorAll('iframe')].find(f => f.contentWindow === m.source); if (f) fill(f); });
  if (window === top) window.addEventListener('resize', () => { try { chrome.runtime.sendMessage({ to: 'cast', resized: 1, view: innerWidth / innerHeight }).catch(() => {}); } catch {} });
  window.castBox = {
    score: () => (best() || [0])[0],
    enlarge: () => { const m = best(); if (!m) return 0; const v = m[1]; paused = v.paused ? null : v; if (paused) paused.pause(); fill(v); return v.videoWidth / v.videoHeight || 0; },
    play: () => { if (paused) paused.play().catch(() => {}); paused = null; },
    restore,
  };
})();
