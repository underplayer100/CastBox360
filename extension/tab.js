// Work done in the tab that is cast, shared by the popup and by the background worker.
const soon = ms => new Promise(r => setTimeout(r, ms)), PATIENCE = 1200;
const inject = (tabId, frameIds, what) => chrome.scripting.executeScript({ target: frameIds ? { tabId, frameIds } : { tabId, allFrames: true }, injectImmediately: true, ...what });
// Everywhere in the page, or in some frames. An advert that never finishes loading never answers: the others must not wait for it
function inPage(tabId, func, frameIds, args = [], world = 'ISOLATED') {
  const done = inject(tabId, frameIds, { func, args, world });
  return frameIds ? done : Promise.race([done, soon(PATIENCE).then(() => [])]);
}
// The videos of the page, the most likely first, even in embedded players. Each frame answers by itself, for the same reason
async function look(tabId) {
  const mark = String(Math.random()), videos = [];
  let active = false, coming = false;
  const hear = (m, from) => { if (m.castBox !== mark || !from.tab || from.tab.id !== tabId) return; active = active || m.active; coming = coming || m.coming; videos.push(...m.videos.map(v => ({ ...v, frameId: from.frameId }))); };
  const answer = async mark => {
    for (let i = 0; i < 50 && !(window.castBox && window.castBox.list); i++) await new Promise(r => setTimeout(r, 20));
    if (window.castBox && window.castBox.list) await chrome.runtime.sendMessage({ castBox: mark, active: window.castBox.active(), coming: window.castBox.coming(), videos: window.castBox.list() }).catch(() => {});
  };
  chrome.runtime.onMessage.addListener(hear);
  await Promise.race([Promise.allSettled([inject(tabId, null, { files: ['page.js'] }), inject(tabId, null, { func: answer, args: [mark] })]), soon(PATIENCE)]);
  chrome.runtime.onMessage.removeListener(hear);
  return { active, coming, videos: videos.sort((a, b) => b.score - a.score) };
}
const best = async tabId => (await look(tabId)).videos[0];
const pick = (tabId, v) => inPage(tabId, i => window.castBox.pick(i), [v.frameId], [v.i]);
// makes a video flash in the page, to know which one it is
const flash = (tabId, v) => inPage(tabId, i => window.castBox.flash(i), [v.frameId], [v.i]).catch(() => {});
// If this video is a plain file: its address, and where it is now. It stops playing here
async function plainFile(tabId, v) {
  await pick(tabId, v);
  const [{ result: url }] = await inPage(tabId, () => window.castBox.file(), [v.frameId]);
  if (!url) return null;
  const [{ result: at }] = await inPage(tabId, () => window.castBox.rest(), [v.frameId]);
  return { url, at };
}
// The video plays here again, from `at` if it is known
const wakeVideo = (tabId, at = null) => inPage(tabId, at => { if (window.castBox) { window.castBox.wake(at); window.castBox.play(); } }, null, [at]).catch(() => {});
// makes a video fill the tab
async function enlargeVideo(tabId, v, hold, hd) {
  if (!v) return false;
  await pick(tabId, v);
  const [r] = await inPage(tabId, hold => window.castBox.enlarge(hold), [v.frameId], [hold]);
  await inPage(tabId, sharper, [v.frameId], [hd ? 'hd1080' : 'hd720'], 'MAIN').catch(() => {});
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
async function restorePage(at = null) {
  const { tab } = await chrome.storage.local.get('tab');
  if (!tab) return;
  const all = [wakeVideo(tab, at), inPage(tab, () => { if (window.castBox) window.castBox.restore(); }).catch(() => {})];
  await inPage(tab, () => { const p = document.querySelector('.html5-video-player'); if (p && p.castBox) { p.setPlaybackQualityRange('auto', 'auto'); p.castBox = false; } }, null, [], 'MAIN').catch(() => {});
  await Promise.all(all);
}
