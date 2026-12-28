const $ = id => document.getElementById(id), msg = (k, ...a) => chrome.i18n.getMessage(k, a), say = t => $('status').textContent = t;

async function currentTab() { return (await chrome.tabs.query({ active: true, currentWindow: true }))[0]; }

function addConsole(x) {
  if ([...$('list').children].some(b => b.dataset.ip === x.ip)) return;
  const b = Object.assign(document.createElement('button'), { className: 'go', textContent: msg('castTo', x.name || 'Xbox 360'), title: x.ip });
  b.dataset.ip = x.ip;
  b.onclick = () => cast(x.ip);
  $('list').append(b);
  say('');
}

// asks a few times: the console needs some seconds to come back after an H.264 cast
async function lastConsole(ip) {
  for (let i = 0; ip && i < 4; i++) { const x = await probeXbox(ip); if (x) return x; await wait(1500); }
  return null;
}

async function search() {
  $('search').disabled = true;
  $('list').replaceChildren();
  say(msg('searching'));
  const { ip } = await chrome.storage.local.get('ip'), known = await lastConsole(ip);
  if (known) addConsole(known);
  else {
    const last = ip ? ip.replace(/\d+$/, '') : null;
    const found = await scanForXbox([...new Set([last, '192.168.1.', '192.168.0.', '10.0.0.'].filter(Boolean))], addConsole);
    if (!found.length) say(msg('notFound'));
  }
  $('search').disabled = false;
}

async function cast(ip) {
  try {
    const { id: tab, width, height } = await currentTab(), mode = $('mode').value, size = $('size').value, codec = $('codec').value;
    const video = mode === 'video' ? await enlargeVideo(tab) : { shape: 0 };
    if (!video) throw new Error(msg('noVideo'));
    say(msg('testing'));
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab });
    await chrome.storage.local.set({ ip, mode, size, codec, tab });
    if (await chrome.offscreen.hasDocument()) await chrome.offscreen.closeDocument();
    await chrome.offscreen.createDocument({ url: 'cast.html', reasons: ['USER_MEDIA'], justification: 'Send the tab to the Xbox 360' });
    const r = await chrome.runtime.sendMessage({ to: 'cast', streamId, ip, size, codec, shape: video.shape, view: width / height });
    if (r && r.error) throw new Error(r.error === 'refused' ? msg('refused') : r.error); // the hidden page cannot translate
    await playVideo(tab); // the console is ready: the video starts again, nothing is lost
    say(msg('casting') + (r && (r.hd || r.h264) ? ` ${r.hd ? '1080p' : '720p'} ${r.h264 ? 'H.264' : 'JPEG'}.` : '') + (r && r.level ? ' ' + msg('net_' + r.level) : '') + (r && r.warning ? ' ' + msg(r.warning) : ''));
    $('stop').hidden = false;
  } catch (e) {
    const { tab } = await chrome.storage.local.get('tab');
    if (tab) await playVideo(tab);
    restorePage();
    say(msg('failed', e.message));
  }
}

const inPage = (tabId, func, frameIds) => chrome.scripting.executeScript({ target: frameIds ? { tabId, frameIds } : { tabId, allFrames: true }, func });

// finds the biggest video (even in an embedded player) and makes it fill the tab
async function enlargeVideo(tabId) {
  await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['page.js'] }).catch(() => []);
  const scores = await inPage(tabId, () => window.castBox ? window.castBox.score() : 0);
  const best = scores.filter(x => x.result > 0).sort((a, b) => b.result - a.result)[0];
  if (!best) return false;
  const [r] = await inPage(tabId, () => window.castBox.enlarge(), [best.frameId]);
  return { shape: r.result };
}
async function playVideo(tabId) { await inPage(tabId, () => window.castBox && window.castBox.play()).catch(() => {}); }
async function restorePage() {
  const { tab } = await chrome.storage.local.get('tab');
  if (tab) await inPage(tab, () => window.castBox && window.castBox.restore()).catch(() => {});
}

// Extensions installed by hand cannot update themselves: once a day, look at the version number on GitHub and show a link.
const newer = (a, b) => { const x = a.split('.'), y = b.split('.'); for (let i = 0; i < 3; i++) if ((x[i] | 0) !== (y[i] | 0)) return (x[i] | 0) > (y[i] | 0); return false; };
async function checkUpdate() {
  let { latest, checked } = await chrome.storage.local.get(['latest', 'checked']);
  if (!(Date.now() - checked < 864e5)) try {
    latest = String((await (await fetch('https://raw.githubusercontent.com/underplayer100/CastBox360/main/version.json', { signal: AbortSignal.timeout(5000), cache: 'no-store', credentials: 'omit' })).json()).extension);
    await chrome.storage.local.set({ latest, checked: Date.now() });
  } catch { return; } // no internet: next time
  if (latest && newer(latest, chrome.runtime.getManifest().version)) { $('update').textContent = msg('update', latest); $('update').hidden = false; }
}

async function start() {
  checkUpdate();
  document.querySelectorAll('[data-i18n]').forEach(e => e.textContent = msg(e.dataset.i18n));
  const { mode, size, codec } = await chrome.storage.local.get(['mode', 'size', 'codec']);
  if (mode === 'video' || mode === 'tab') $('mode').value = mode;
  if (size === '720' || size === '1080') $('size').value = size;
  if (['auto', 'h264', 'jpeg'].includes(codec)) $('codec').value = codec;
  $('search').onclick = search;
  $('stop').onclick = async () => { await chrome.offscreen.closeDocument(); await restorePage(); $('stop').hidden = true; say(msg('stopped')); search(); };
  if (await chrome.offscreen.hasDocument()) { $('stop').hidden = false; say(msg('casting')); } else search();
}
start();
