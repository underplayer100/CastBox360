// Looks after the tab while it is cast; sleeps the rest of the time.
importScripts('tab.js');
const pause = ms => new Promise(r => setTimeout(r, ms));
let turn = 0;
// the site loaded a new page (next episode...): find its video and make it fill the tab again
chrome.tabs.onUpdated.addListener(async (id, change) => {
  if (change.status !== 'complete') return;
  const { tab, mode, size, direct } = await chrome.storage.local.get(['tab', 'mode', 'size', 'direct']);
  if (id !== tab || direct || // a film sent directly does not need its page any more
    mode !== 'video' || !await chrome.offscreen.hasDocument()) return;
  const mine = ++turn, tell = shape => chrome.runtime.sendMessage({ to: 'cast', shape }).catch(() => {});
  if ((await inPage(tab, () => !!window.castBox && window.castBox.active()).catch(() => [])).some(x => x.result)) return; // only its address changed
  tell(0); // the whole page until the video is there
  for (let i = 0; i < 25 && mine === turn && await chrome.offscreen.hasDocument(); i++) {
    const v = await enlargeVideo(tab, false, size === '1080').catch(() => false);
    if (v) return tell(v.shape);
    await pause(1000);
  }
});
// The cast stopped by itself (console switched off...): give the page its look back. The reasons are kept, to understand a problem later.
async function note(m) {
  const { journal = [] } = await chrome.storage.local.get('journal');
  await chrome.storage.local.set({ journal: [...journal, `${new Date().toLocaleString()} ${m.lost ? 'lost: ' + m.lost : 'ended: ' + m.ended}`].slice(-20) });
  if (m.ended !== undefined) restorePage(m.at);
}
// The video waits while the console gets ready again, then goes on
async function hold(on) { const { tab } = await chrome.storage.local.get('tab'); if (tab) await (on ? holdVideo(tab) : playVideo(tab)); }
chrome.runtime.onMessage.addListener(m => { if (m.to !== 'background') return; if (m.hold !== undefined) hold(m.hold); else note(m); }); // not async: it would answer in place of the hidden page
