// Work done in the tab that is cast, shared by the popup and by the background worker.
const inPage = (tabId, func, frameIds, args = [], world = 'ISOLATED') => chrome.scripting.executeScript({ target: frameIds ? { tabId, frameIds } : { tabId, allFrames: true }, func, args, world });

// finds the biggest video (even in an embedded player) and makes it fill the tab
async function enlargeVideo(tabId, hold, hd) {
  await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['page.js'] }).catch(() => []);
  const scores = await inPage(tabId, () => window.castBox ? window.castBox.score() : 0);
  const best = scores.filter(x => x.result > 0).sort((a, b) => b.result - a.result)[0];
  if (!best) return false;
  const [r] = await inPage(tabId, hold => window.castBox.enlarge(hold), [best.frameId], [hold]);
  await inPage(tabId, sharper, [best.frameId], [hd ? 'hd1080' : 'hd720'], 'MAIN').catch(() => {});
  return { shape: r.result };
}
// YouTube chooses its quality from the size it gave to its player, not from the one we give: ask for what the TV will show
function sharper(wanted) {
  const p = document.getElementById('movie_player') || document.querySelector('.html5-video-player');
  if (!p || !p.setPlaybackQualityRange || !p.getAvailableQualityLevels) return;
  const all = p.getAvailableQualityLevels().filter(q => q !== 'auto'), i = Math.max(0, all.indexOf(wanted)), now = all.indexOf(p.getPlaybackQuality()); // best first
  if (all.length && (now < 0 || now > i)) { p.setPlaybackQualityRange(all[i], all[i]); p.castBox = true; }
}
const playVideo = tabId => inPage(tabId, () => window.castBox && window.castBox.play()).catch(() => {});
const holdVideo = tabId => inPage(tabId, () => window.castBox && window.castBox.hold()).catch(() => {});
async function restorePage() {
  const { tab } = await chrome.storage.local.get('tab');
  if (!tab) return;
  await inPage(tab, () => { if (window.castBox) { window.castBox.play(); window.castBox.restore(); } }).catch(() => {});
  await inPage(tab, () => { const p = document.querySelector('.html5-video-player'); if (p && p.castBox) { p.setPlaybackQualityRange('auto', 'auto'); p.castBox = false; } }, null, [], 'MAIN').catch(() => {});
}
