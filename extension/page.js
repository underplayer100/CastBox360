// Runs in the page: makes the chosen video fill the tab, keeps it there, then puts everything back.
(() => {
  if (window.castBox) { if (window.castBox.list) return; window.castBox.restore(); } // left by an older version of the extension
  let saved = null, paused = null, resting = null, timer = 0, shape = 0, idle = 0, found = [], chosen = null;
  // Sites write the size of their player again and again (YouTube does it at once): a style sheet with !important wins, a style on the video does not.
  const S = {
    display: 'block', visibility: 'visible', position: 'fixed', inset: '0', width: '100%', height: '100%', 'min-width': '0', 'min-height': '0', 'max-width': 'none', 'max-height': 'none',
    margin: '0', padding: '0', border: '0', 'border-radius': '0', 'aspect-ratio': 'auto', transform: 'none', translate: 'none', scale: 'none', rotate: 'none', zoom: '1', 'clip-path': 'none',
    opacity: '1', filter: 'none', transition: 'none', animation: 'none', 'object-fit': 'contain', 'object-position': '50% 50%', background: '#000', 'z-index': '2147483647',
  };
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`:root{scrollbar-width:none!important}[data-castbox]{${Object.entries(S).map(([k, v]) => `${k}:${v}!important`).join(';')}}[data-castbox]::backdrop{background:#000!important}`);
  // some players are in a closed part of the page, that only extensions can open
  const inside = e => { try { return chrome.dom.openOrClosedShadowRoot(e); } catch { return e.shadowRoot; } };
  const videos = (r = document) => [...r.querySelectorAll('video'), ...[...r.querySelectorAll('*')].map(inside).filter(Boolean).flatMap(videos)];
  const value = v => { const r = v.getBoundingClientRect(); return v.readyState && r.width > 60 ? r.width * r.height * (v.paused ? 1 : 20) : 0; };
  const ranked = () => videos().map(v => [value(v), v]).filter(x => x[0]).sort((a, b) => b[0] - a[0]), best = () => ranked()[0];
  const one = () => chosen && chosen.isConnected && chosen.readyState ? chosen : (best() || [])[1]; // the one that was picked
  const tell = m => { try { chrome.runtime.sendMessage({ to: 'cast', ...m }).catch(() => {}); } catch {} }; // the extension may have been updated since
  function raise(e) { try { if (e.matches(':popover-open')) e.hidePopover(); e.setAttribute('popover', 'manual'); e.showPopover(); } catch {} } // above everything else, even a full screen
  // a site may move the video in its page (YouTube does it when it starts), which puts it back behind the rest
  const moves = new MutationObserver(() => { if (!saved) return; const { e } = saved; if (e.isConnected && !e.matches(':popover-open')) raise(e); watch(e); });
  function watch(e) { moves.disconnect(); for (let p = e.parentNode || e.host; p; p = p.parentNode || p.host) moves.observe(p, { childList: true }); }
  // Some sites place their video with rules stronger than our sheet: the picture would be sent low, cut or small. So look where
  // it really is, and if it is wrong, write our rules on the video itself: nothing is stronger.
  function placed(e) {
    const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    return Math.abs(r.left) < 2 && Math.abs(r.top) < 2 && Math.abs(r.width - innerWidth) < 20 && Math.abs(r.height - innerHeight) < 20 && s.objectFit === 'contain' && s.objectPosition === '50% 50%';
  }
  function place(e) {
    if (placed(e)) return;
    if (saved.style === undefined) saved.style = e.getAttribute('style');
    for (const [k, v] of Object.entries(S)) e.style.setProperty(k, v, 'important');
  }
  function restore() {
    clearInterval(timer); timer = 0;
    moves.disconnect();
    if (!saved) return;
    const { e, root, popover, style } = saved;
    saved = null;
    try { e.hidePopover(); } catch {}
    e.removeAttribute('data-castbox');
    if (style !== undefined) style === null ? e.removeAttribute('style') : e.setAttribute('style', style);
    popover === null ? e.removeAttribute('popover') : e.setAttribute('popover', popover);
    root.adoptedStyleSheets = root.adoptedStyleSheets.filter(s => s !== sheet);
  }
  function fill(e) {
    restore();
    const root = e.getRootNode();
    saved = { e, root, popover: e.getAttribute('popover') };
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
    e.setAttribute('data-castbox', '');
    raise(e);
    place(e);
    watch(e);
    shape = e.videoWidth / e.videoHeight || 0; idle = 0;
    timer = setInterval(keep, 1000);
    if (window.parent !== window) window.parent.postMessage('castbox-fill', '*');
  }
  // Every second: an advert, the next episode or a change of the page must not shrink or cut the picture
  function keep() {
    const { e } = saved, video = e.tagName === 'VIDEO';
    if (video) {
      idle = !e.isConnected ? 9 : e.paused && !paused ? idle + 1 : 0;
      if (idle > 2) { // stopped or gone: does another video play instead?
        const m = idle % 3 === 0 && best();
        if (m && m[1] !== e && !m[1].paused) fill(m[1]);
        else if (!e.isConnected) return;
      }
    } else if (!e.isConnected) return restore();
    const now = saved.e;
    if (!now.hasAttribute('data-castbox')) now.setAttribute('data-castbox', '');
    if (!now.matches(':popover-open')) raise(now);
    place(now);
    const s = now.videoWidth / now.videoHeight || 0;
    if (s && (now !== e || Math.abs(s - shape) > 0.005)) { shape = s; tell({ shape: s }); }
  }
  // an embedded player asks the page around it to enlarge its frame
  window.addEventListener('message', m => { if (m.data !== 'castbox-fill') return; const f = [...document.querySelectorAll('iframe')].find(f => f.contentWindow === m.source); if (f && !(saved && saved.e === f)) fill(f); });
  document.addEventListener('fullscreenchange', () => { if (saved) raise(saved.e); });
  if (window === top) window.addEventListener('resize', () => tell({ resized: 1, view: innerWidth / innerHeight }));
  // while the film is sent directly, the video rests here; moving in it moves the film on the TV
  const moved = e => tell({ seek: e.target.currentTime });
  window.castBox = {
    // is the video a plain file that the console could take as it is?
    file: () => { const v = one(); return v && /^https?:/.test(v.currentSrc) && !v.srcObject && !v.mediaKeys && v.duration < 1e6 ? v.currentSrc : ''; },
    rest: () => { const v = one(); resting = v; paused = v.paused ? null : v; v.pause(); v.addEventListener('seeked', moved); return v.currentTime; },
    wake: at => { if (!resting) return; resting.removeEventListener('seeked', moved); if (typeof at === 'number') { resting.currentTime = at; if (at > resting.duration - 1) paused = null; } resting = null; },
    list: () => (found = ranked().map(x => x[1])).map((v, i) => ({ i, score: value(v), name: v.getAttribute('aria-label') || v.title || document.title || location.host, height: v.videoHeight, seconds: v.duration < 1e6 ? v.duration : 0, playing: !v.paused })),
    coming: () => videos().some(v => !v.readyState && v.networkState === 2 && v.getBoundingClientRect().width > 60), // still loading
    pick: i => { chosen = found[i] || null; },
    flash: i => { const v = found[i]; if (!v) return; v.scrollIntoView({ block: 'nearest' }); v.animate([{ outline: '8px solid #3ddc3d', outlineOffset: '-8px' }, { outline: '8px solid #3ddc3d', outlineOffset: '-8px' }], 1500); },
    // hold: the video waits until the console is ready
    enlarge: hold => { const v = one(); if (!v) return 0; paused = v.paused || !hold ? null : v; if (paused) paused.pause(); fill(v); return shape; },
    play: () => { if (paused) paused.play().catch(() => {}); paused = null; },
    hold: () => { const e = saved && saved.e; if (e && e.tagName === 'VIDEO' && !e.paused) { paused = e; e.pause(); } },
    active: () => !!saved,
    restore,
  };
})();
