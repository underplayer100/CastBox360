const $ = id => document.getElementById(id), msg = (k, ...a) => chrome.i18n.getMessage(k, a), say = t => $('status').textContent = t;

// a row of choices behaves like a <select>: $('mode').value
for (const id of ['mode', 'reserve', 'size']) {
  const all = [...$(id).querySelectorAll('input')];
  Object.defineProperty($(id), 'value', { get: () => all.find(i => i.checked).value, set: v => { for (const i of all) i.checked = i.value === v; } });
}
// the reserve only exists for a video sent in H.264
function showReserve() {
  $('reserve').hidden = $('mode').value !== 'video' || $('codec').value === 'jpeg';
  $('reserveHint').textContent = msg($('reserve').value === 'smooth' ? 'hintSmooth' : 'hintLive');
}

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
async function lastConsole(ip, stopped) {
  for (let i = 0; i < 4 && !stopped(); i++) { const x = await probeXbox(ip); if (x) return x; await wait(1500); }
  return null;
}

let scanning = null; // the search in progress
async function search(everywhere) {
  const mine = scanning = {}, stopped = () => scanning !== mine;
  $('search').disabled = true;
  $('list').replaceChildren();
  say(msg('searching'));
  const { ip, ips = [] } = await chrome.storage.local.get(['ip', 'ips']), known = [...new Set([ip, ...ips].filter(Boolean))], found = new Set(known);
  let any = false;
  const add = x => { if (stopped()) return; any = true; found.add(x.ip); addConsole(x); };
  // usually the console is one we know: asking the 254 addresses of the network each time would be a waste
  if (!everywhere && known.length && (await Promise.all(known.map(async k => { const x = await probeXbox(k); if (x) add(x); return x; }))).some(Boolean)) { if (!stopped()) $('search').disabled = false; return; }
  // the consoles used before and the home network at the same time: one that is off must not make the others wait
  const near = [...new Set([...known.map(x => x.replace(/\d+$/, '')), '192.168.1.'])];
  await Promise.all([...known.map(async k => { const x = await lastConsole(k, stopped); if (x) add(x); }), scanForXbox(near, add, stopped)]);
  if (!any && !stopped()) await scanForXbox(['192.168.0.', '10.0.0.'].filter(p => !near.includes(p)), add, stopped);
  if (stopped()) return;
  chrome.storage.local.set({ ips: [...found].slice(-8) });
  if (!any) say(msg('notFound'));
  $('search').disabled = false;
}

// gives the work to a new hidden page
async function toCast(m) {
  if (await chrome.offscreen.hasDocument()) await chrome.offscreen.closeDocument();
  await chrome.offscreen.createDocument({ url: 'cast.html', reasons: ['USER_MEDIA'], justification: 'Send the tab to the Xbox 360' });
  return chrome.runtime.sendMessage({ to: 'cast', ...m });
}
// Stops the cast. A film sent directly goes on in the page from where the TV was
async function stopCast() {
  const { at } = await chrome.runtime.sendMessage({ to: 'cast', where: 1 }).catch(() => null) || {};
  await chrome.offscreen.closeDocument();
  await restorePage(at);
}
// The video to cast. If several could be the right one, the person chooses: pointing at a button makes its video flash in the page
async function chooseVideo(tab) {
  say(msg('looking'));
  let { videos, coming } = await look(tab);
  for (let i = 0; i < 8 && !videos.length && coming; i++) { await wait(1000); ({ videos, coming } = await look(tab)); }
  if (videos.length < 2 || videos[1].score * 4 < videos[0].score) return videos[0] || null;
  say(msg('which'));
  const time = s => new Date(s * 1000).toISOString().slice(s < 3600 ? 14 : 11, 19);
  const v = await new Promise(ok => $('videos').replaceChildren(...videos.slice(0, 6).map((v, i) => {
    const b = Object.assign(document.createElement('button'), { textContent: `${i + 1}. ${v.playing ? '▶ ' : ''}${v.name || msg('videoOnly')}`, onclick: () => ok(v), onpointerenter: () => flash(tab, v), onfocus: () => flash(tab, v) });
    b.append(Object.assign(document.createElement('small'), { textContent: [v.seconds && time(v.seconds), v.height && v.height + 'p'].filter(Boolean).join(' · ') }));
    return b;
  })));
  $('videos').replaceChildren();
  return v;
}
async function cast(ip) {
  scanning = null; // no more search: the network is for the video
  $('search').disabled = false;
  try {
    const { id: tab, width, height } = await currentTab(), wish = $('mode').value, size = $('size').value, codec = $('codec').value, reserve = $('reserve').value;
    const chosen = wish === 'video' ? await chooseVideo(tab) : null, mode = chosen ? 'video' : 'tab';
    if (chosen && codec !== 'jpeg') { // a plain file goes directly to the console, if it can
      const film = await plainFile(tab, chosen);
      if (film) {
        say(msg('testing'));
        await chrome.storage.local.set({ ip, mode, wish, size, codec, reserve, tab, direct: true });
        const r = await toCast({ film, ip });
        if (r && !r.error) { say(result(r)); $('stop').hidden = false; return; }
        if (r && !r.error.startsWith('film')) throw new Error(r.error === 'refused' ? msg('refused') : r.error);
        await wakeVideo(tab);
      }
    }
    const video = chosen ? await enlargeVideo(tab, chosen, true, size === '1080') : { shape: 0 };
    if (mode !== wish) { $('mode').value = mode; showReserve(); }
    say(msg('testing'));
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab });
    await chrome.storage.local.set({ ip, mode, wish, size, codec, reserve, tab, direct: false });
    const r = await toCast({ streamId, ip, size, codec, reserve, shape: video.shape, view: width / height });
    if (r && r.error) throw new Error(r.error === 'refused' ? msg('refused') : r.error); // the hidden page cannot translate
    await playVideo(tab); // the console is ready: the video starts again, nothing is lost
    say((mode !== wish ? msg('wholeInstead') + ' ' : '') + result(r));
    $('stop').hidden = false;
  } catch (e) {
    const { tab } = await chrome.storage.local.get('tab');
    if (tab) await playVideo(tab);
    restorePage();
    say(msg('failed', e.message));
  }
}


const result = r => msg('casting') + (r && (r.hd || r.h264) ? ` ${r.hd ? '1080p' : '720p'} ${r.h264 ? 'H.264' : 'JPEG'}.` : '') + (r && r.direct ? ' ' + msg('direct') : '') + (r && r.level ? ' ' + msg('net_' + r.level) : '') + (r && r.warning ? ' ' + msg(r.warning) : '');
// New settings for the cast in progress. The console starts again with them when it has to; the video waits meanwhile
let turn = 0;
async function apply() {
  const mine = ++turn, settings = { size: $('size').value, codec: $('codec').value, reserve: $('reserve').value }, mode = $('mode').value;
  say(msg('applying'));
  try {
    const old = await chrome.storage.local.get(['tab', 'mode', 'direct', 'ip']);
    if (old.direct) {
      if (mode === 'video' && settings.codec !== 'jpeg') { await chrome.storage.local.set(settings); return say(msg('casting') + ' ' + msg('direct')); } // the file is what it is
      if ((await currentTab()).id !== old.tab) throw new Error(msg('otherTab'));
      await stopCast();
      return cast(old.ip);
    }
    let shape;
    if (mode !== old.mode) {
      if (mode === 'video') { const v = await enlargeVideo(old.tab, await chooseVideo(old.tab), false, settings.size === '1080'); if (!v) { $('mode').value = 'tab'; showReserve(); throw new Error(msg('noVideo')); } shape = v.shape; }
      else { await restorePage(); shape = 0; }
    } else if (mode === 'video') await inPage(old.tab, sharper, null, [settings.size === '1080' ? 'hd1080' : 'hd720'], 'MAIN').catch(() => {});
    await chrome.storage.local.set({ ...settings, mode, wish: mode });
    const r = await chrome.runtime.sendMessage({ to: 'cast', settings, shape });
    if (mine !== turn) return; // changed again since
    if (r && r.error) throw new Error(r.error === 'refused' ? msg('refused') : r.error);
    say(result(r));
  } catch (e) { if (mine === turn) say(e.message); }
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
  $('codec').ariaLabel = msg('codec');
  $('version').textContent = chrome.runtime.getManifest().version;
  const casting = await chrome.offscreen.hasDocument(), { mode: now, wish, size, codec, reserve } = await chrome.storage.local.get(['mode', 'wish', 'size', 'codec', 'reserve']), mode = casting ? now : wish || now;
  if (mode === 'video' || mode === 'tab') $('mode').value = mode;
  if (size === '720' || size === '1080') $('size').value = size;
  if (['auto', 'h264', 'jpeg'].includes(codec)) $('codec').value = codec;
  if (reserve === 'smooth' || reserve === 'live') $('reserve').value = reserve;
  showReserve();
  document.onchange = () => { showReserve(); if (!$('stop').hidden) apply(); };
  $('search').onclick = () => search(true);
  $('stop').onclick = async () => { $('stop').hidden = true; say(msg('stopped')); await stopCast(); search(); };
  if (casting) { $('stop').hidden = false; say(msg('casting')); } else search();
}
start();
