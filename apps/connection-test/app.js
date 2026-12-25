'use strict';
const $ = id => document.getElementById(id);
const MAX_PLAYERS = 9;
const started = Date.now();
const log = [];
const peers = new Map();   // guests when hosting; only the host when joining
let role = null, current = null, stream = null, scanning = 0, wake = null;
let internet = null, roster = [], myName = '', codeText = '', busy = false;

function note(text) {
  log.push(`${((Date.now() - started) / 1000).toFixed(0)}s ${text}`);
  if (log.length > 300) log.shift();
}
function alertUser(text) { $('alert').textContent = text || ''; $('alert').hidden = !text; }
function view(id) {
  for (const s of ['home', 'show', 'scan', 'table']) $(s).hidden = s !== id;
  if (id !== 'scan') scanning++;
  scrollTo(0, 0);
}

/* Saved copy, install and internet status */
async function setupOffline() {
  if (!('serviceWorker' in navigator)) {
    $('saved').textContent = 'This browser cannot save the page for offline use.';
    return;
  }
  try {
    await navigator.serviceWorker.register('sw.js');
    await navigator.serviceWorker.ready;
    navigator.storage?.persist?.().catch(() => {});
    $('saved').textContent = 'Saved on this phone. It opens without internet.';
    note('saved for offline');
  } catch (e) {
    $('saved').textContent = 'Could not save to this phone. Check the internet, then reload.';
    note('save failed: ' + e.message);
  }
}
const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let installEvent = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; $('install').hidden = false; });
addEventListener('appinstalled', () => { $('install').hidden = true; note('installed'); });
$('install').onclick = async () => {
  if (!installEvent) return;
  installEvent.prompt();
  await installEvent.userChoice;
  installEvent = null;
  $('install').hidden = true;
};
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
$('iosHelp').hidden = !isIOS || installed;

// navigator.onLine is true on a hotspot with no data, so ask the web address itself.
async function checkInternet() {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 5000);
  let now = false;
  try { now = (await fetch('manifest.webmanifest?probe=' + Date.now(), { cache: 'no-store', signal: stop.signal })).ok; } catch {}
  clearTimeout(timer);
  if (now !== internet) note(now ? 'internet on' : 'internet off');
  internet = now;
  $('net').textContent = now ? 'Internet: on' : 'Internet: off (testing without data)';
}

/* Camera. Allowing it also makes browsers share the real local address. */
async function openCamera() {
  if (stream?.getVideoTracks().some(t => t.readyState === 'live')) return true;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } } });
    return true;
  } catch (e) { note('camera: ' + (e.name || e)); return false; }
}
function closeCamera() { stream?.getTracks().forEach(t => t.stop()); stream = null; $('cam').srcObject = null; }

async function scan(title, text, onCode) {
  view('scan');
  const run = ++scanning;
  $('scanTitle').textContent = title;
  $('scanText').textContent = text;
  $('paste').value = '';
  const accept = async raw => {
    if (busy || run !== scanning) return;
    busy = true;
    try { await onCode(raw.trim()); }
    catch (e) { if (run === scanning) $('scanText').textContent = e.message; note('code: ' + e.message); }
    finally { busy = false; }
  };
  $('usePaste').onclick = () => accept($('paste').value);
  if (!await openCamera()) {
    if (run === scanning) $('scanText').textContent = 'The camera is blocked. Allow it in your browser settings, or paste the text code below.';
    return;
  }
  if (run !== scanning) return;
  const cam = $('cam');
  cam.srcObject = stream;
  await cam.play().catch(() => {});
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let last = '';
  const tick = async () => {
    if (run !== scanning) return;
    if (cam.videoWidth && !busy) {
      const side = Math.min(cam.videoWidth, cam.videoHeight), size = Math.min(side, 720);
      canvas.width = canvas.height = size;
      ctx.drawImage(cam, (cam.videoWidth - side) / 2, (cam.videoHeight - side) / 2, side, side, 0, 0, size, size);
      const found = jsQR(ctx.getImageData(0, 0, size, size).data, size, size, { inversionAttempts: 'dontInvert' });
      if (found?.data && found.data !== last) { last = found.data; await accept(found.data); }
    }
    setTimeout(tick, 120);
  };
  tick();
}

/* Connection codes: only the parts of the session description that differ */
const b64 = hex => btoa(String.fromCharCode(...hex.split(':').map(h => parseInt(h, 16)))).replace(/=+$/, '');
const unb64 = s => [...atob(s)].map(c => c.charCodeAt(0).toString(16).padStart(2, '0').toUpperCase()).join(':');
function pack(kind, id, sdp) {
  const get = re => sdp.match(re)[1].trim();
  const rank = ip => ip.endsWith('.local') ? 1 : ip.includes(':') ? 2 : 0;
  const c = [...sdp.matchAll(/a=candidate:\S+ 1 udp \d+ (\S+) (\d+) typ host/gi)].map(m => [m[1], m[2]])
    .sort((a, b) => rank(a[0]) - rank(b[0])).slice(0, 5);
  if (!c.length) throw new Error('This phone has no local network. Connect to the Wi-Fi or hotspot, then try again.');
  return ['CG1', kind, id, get(/a=ice-ufrag:(.+)/), get(/a=ice-pwd:(.+)/),
    b64(get(/a=fingerprint:sha-256 (.+)/i)), c.map(x => x.join(',')).join(';')].join('|');
}
function unpack(text, want) {
  const p = text.split('|');
  if (p[0] !== 'CG1' || p.length !== 7) throw new Error('That is not a code from this test. Scan the one on the other phone.');
  if (p[1] !== want) throw new Error(want === 'A'
    ? 'That is a host code. Scan the code on the joining player\'s phone.'
    : 'That is a player code. Scan the code on the host\'s phone.');
  const [, kind, id, ufrag, pwd, fp, cands] = p;
  if (![ufrag, pwd].every(s => /^[\w+/-]+$/.test(s)) || !/^[\w+/]+$/.test(fp) || !/^[\w.,:;-]+$/.test(cands))
    throw new Error('The code is damaged. Scan it again.');
  const sdp = ['v=0', 'o=- 1 1 IN IP4 127.0.0.1', 's=-', 't=0 0', 'a=group:BUNDLE 0',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0', 'a=ice-ufrag:' + ufrag, 'a=ice-pwd:' + pwd,
    'a=fingerprint:sha-256 ' + unb64(fp), 'a=setup:' + (kind === 'O' ? 'actpass' : 'active'), 'a=mid:0',
    'a=sctp-port:5000', 'a=max-message-size:262144',
    ...cands.split(';').map((c, i) => { const [ip, port] = c.split(','); return `a=candidate:${i + 1} 1 udp ${2122260223 - i * 512} ${ip} ${port} typ host`; }),
    'a=end-of-candidates', ''].join('\r\n');
  return { id, sdp: { type: kind === 'O' ? 'offer' : 'answer', sdp } };
}
const gathered = pc => new Promise(done => {
  if (pc.iceGatheringState === 'complete') return done();
  pc.addEventListener('icegatheringstatechange', () => pc.iceGatheringState === 'complete' && done());
  setTimeout(done, 4000);
});

function drawCode(text) {
  codeText = text;
  const q = qrcode(0, 'L');
  q.addData(text); q.make();
  const n = q.getModuleCount(), k = 8, m = 4, cv = $('qr'), g = cv.getContext('2d');
  cv.width = cv.height = (n + m * 2) * k;
  g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
  g.fillStyle = '#000';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) g.fillRect((x + m) * k, (y + m) * k, k, k);
}

/* Peers */
function makePeer(id) {
  const pc = new RTCPeerConnection({ iceServers: [] });
  const p = { id, pc, ch: null, name: '', rtt: null, worst: 0, heard: 0, since: 0, drops: 0, down: false, path: '' };
  pc.onconnectionstatechange = () => note(`${p.name || 'peer'} ${pc.connectionState}`);
  return p;
}
function useChannel(p, ch) {
  p.ch = ch;
  ch.onopen = async () => {
    p.heard = p.since = Date.now();
    peers.set(p.id, p);
    if (current === p) current = null;
    send(p, { t: 'hi', name: myName });
    note('channel open, internet ' + (internet ? 'on' : 'off'));
    closeCamera(); alertUser(''); keepAwake(); showTable();
    p.path = await pathOf(p.pc);
    note('route ' + p.path);
  };
  ch.onmessage = e => { try { receive(p, JSON.parse(e.data)); } catch (x) { note('message: ' + x.message); } };
  ch.onclose = () => {
    if (peers.get(p.id) !== p) return;
    p.closed = true; if (!p.down) { p.down = true; p.drops++; }
    note(`${p.name || 'peer'} closed`); shareRoster(); render();
  };
}
async function pathOf(pc) {
  try {
    const s = await pc.getStats(); let pair;
    s.forEach(r => { if (r.type === 'candidate-pair' && r.state === 'succeeded' && (r.nominated || r.selected)) pair = r; });
    const kind = c => !c ? '?' : (c.address || c.ip) ? c.candidateType + ' address' : c.candidateType + ' hidden';
    return pair ? `${kind(s.get(pair.localCandidateId))} to ${kind(s.get(pair.remoteCandidateId))}` : 'unknown';
  } catch { return 'unknown'; }
}
function send(p, m) { if (p.ch?.readyState === 'open') p.ch.send(JSON.stringify(m)); }
function receive(p, m) {
  p.heard = Date.now();
  if (p.down) { p.down = false; note(`${p.name} back`); shareRoster(); }
  if (m.t === 'ping') return send(p, { t: 'pong', at: m.at });
  if (m.t === 'pong') { p.rtt = Date.now() - m.at; p.worst = Math.max(p.worst, p.rtt); }
  if (m.t === 'hi') { p.name = String(m.name).slice(0, 16);
    // A player who comes back takes over their old, disconnected row.
    for (const [id, q] of peers) if (q !== p && q.down && q.name === p.name) { peers.delete(id); q.pc.close(); }
    note(p.name + ' joined'); shareRoster(); }
  if (m.t === 'roster' && role === 'guest') roster = m.list;
  if (m.t === 'card') { showCard(m.card); send(p, { t: 'got' }); }
  if (m.t === 'got') { p.cards = (p.cards || 0) + 1; }
  if (m.t === 'bye') { p.left = true; note(p.name + ' left'); peers.delete(p.id); p.pc.close(); shareRoster();
    if (role === 'guest') { reset(); alertUser('The host closed the table.'); return; } }
  render();
}
function shareRoster() {
  if (role !== 'host') return;
  const list = [{ name: myName + ' (host)', ok: true }, ...[...peers.values()].map(p => ({ name: p.name, ok: !p.down }))];
  for (const p of peers.values()) send(p, { t: 'roster', list });
}
setInterval(() => {
  for (const p of peers.values()) {
    send(p, { t: 'ping', at: Date.now() });
    if (!p.down && Date.now() - p.heard > 5000) { p.down = true; p.drops++; note(`${p.name} no reply`); shareRoster(); }
  }
  if (!$('table').hidden) render();
}, 1000);

/* Hosting: one code each way per player */
async function invite() {
  if (busy) return;
  busy = true;
  alertUser('');
  for (const b of ['host', 'join', 'add']) $(b).disabled = true;
  try {
    await openCamera();
    const id = Math.random().toString(36).slice(2, 7);
    const p = current = makePeer(id);
    useChannel(p, p.pc.createDataChannel('game'));
    await p.pc.setLocalDescription(await p.pc.createOffer());
    await gathered(p.pc);
    drawCode(pack('O', id, p.pc.localDescription.sdp));
    $('showTitle').textContent = `Player ${peers.size + 2}, scan this`;
    $('showText').textContent = 'They tap Join a table and scan it. A code then appears on their phone.';
    $('toScan').hidden = false; $('showWait').hidden = true;
    view('show');
  } catch (e) { note('host: ' + e.message); dropCurrent(); alertUser(e.message); if (peers.size) showTable(); else reset(); }
  finally { busy = false; for (const b of ['host', 'join', 'add']) $(b).disabled = false; }
}
$('toScan').onclick = () => scan('Scan the player\'s code', 'Point the camera at the code on their phone.', async raw => {
  const { id, sdp } = unpack(raw, 'A');
  const p = current;
  if (!p || p.id !== id) throw new Error('That code answers an older invite. Cancel, then add the player again.');
  await p.pc.setRemoteDescription(sdp);
  $('scanText').textContent = 'Code read. Connecting.';
  note('answer read');
  setTimeout(() => {
    if (current !== p) return;
    note('connection timed out, state ' + p.pc.iceConnectionState);
    dropCurrent(); closeCamera();
    if (peers.size) showTable(); else { role = 'host'; showTable(); }
    alertUser('These two phones could not connect. Check that both are on the same Wi-Fi or hotspot, then try again. Tap Copy results to keep the details.');
  }, 20000);
});

/* Joining */
async function join() {
  if (busy) return;
  alertUser('');
  await scan('Scan the host\'s code', 'Point the camera at the code on the host\'s phone.', async raw => {
    const { id, sdp } = unpack(raw, 'O');
    const p = current = makePeer(id);
    p.name = 'Host';
    p.pc.ondatachannel = e => useChannel(p, e.channel);
    try {
      await p.pc.setRemoteDescription(sdp);
      await p.pc.setLocalDescription(await p.pc.createAnswer());
      await gathered(p.pc);
      drawCode(pack('A', id, p.pc.localDescription.sdp));
    } catch (e) { dropCurrent(); throw e; }
    note('answer made');
    $('showTitle').textContent = 'Show this to the host';
    $('showText').textContent = 'The host taps Scan their code and points the camera here.';
    $('toScan').hidden = true; $('showWait').hidden = false;
    $('showWait').textContent = 'Waiting for the host. If nothing happens within 20 seconds of the scan, tap Cancel and try again.';
    view('show');
  });
}
function dropCurrent() { if (current) { current.pc.close(); current = null; } }
function cancel() {
  dropCurrent(); closeCamera(); alertUser('');
  if (role === 'host' && peers.size) showTable(); else reset();
}
$('cancelShow').onclick = $('cancelScan').onclick = cancel;

/* Table */
function showTable() { view('table'); render(); }
function status(ok, text) { const s = document.createElement('span'); s.textContent = text; if (!ok) s.className = 'bad'; return s; }
function mins(ms) { const s = Math.floor(ms / 1000); return s < 60 ? s + 's' : Math.floor(s / 60) + 'm ' + (s % 60) + 's'; }
function render() {
  const live = [...peers.values()].filter(p => !p.down);
  $('tableTitle').textContent = live.length ? 'Connected' : 'Nobody connected';
  $('tableText').textContent = role === 'host'
    ? 'Keep this screen open. The table runs on your phone.'
    : live.length ? 'You are at the table.' : 'The host is not answering. Leave the table and join again if it does not come back.';
  const rows = role === 'host'
    ? [[myName + ' (you, host)', true, 'Hosting'], ...[...peers.values()].map(p => [p.name || 'Player', !p.down,
      p.closed ? 'Disconnected' : p.down ? 'No reply' : `${p.rtt ?? '...'} ms, ${mins(Date.now() - p.since)}`])]
    : roster.map(r => {
      const host = r.name.endsWith('(host)'), p = [...peers.values()][0];
      if (host && p) return [r.name, !p.down, p.down ? 'No reply' : `${p.rtt ?? '...'} ms, ${mins(Date.now() - p.since)}`];
      return [r.name, r.ok, r.ok ? 'Connected' : 'No reply'];
    });
  $('players').replaceChildren(...rows.map(([n, ok, text]) => {
    const li = document.createElement('li'), b = document.createElement('b');
    b.textContent = n; li.append(b, status(ok, text)); return li;
  }));
  $('add').hidden = role !== 'host' || live.length >= MAX_PLAYERS - 1;
  $('deal').hidden = role !== 'host' || !live.length;
}
function showCard(c) {
  $('cardArea').hidden = false;
  $('card').textContent = c;
  $('card').className = /[♦♥]/.test(c) ? 'red' : '';
}
$('deal').onclick = () => {
  const deck = [];
  for (const s of '♦♥♠♣') for (const v of ['A', 2, 3, 4, 5, 6, 7, 8, 9, 10, 'J', 'Q', 'K']) deck.push(v + s);
  const draw = () => deck.splice(crypto.getRandomValues(new Uint32Array(1))[0] % deck.length, 1)[0];
  for (const p of peers.values()) send(p, { t: 'card', card: draw() });
  showCard(draw());
  note('dealt');
};
$('add').onclick = invite;

async function copyText(text, button, box) {
  const label = button.textContent;
  try { await navigator.clipboard.writeText(text); button.textContent = 'Copied'; setTimeout(() => { button.textContent = label; }, 1500); }
  catch { box.hidden = false; box.value = text; box.focus(); box.select(); alertUser('Copying is blocked here. Select the text and copy it yourself.'); }
}
$('copyCode').onclick = () => {
  let box = $('codeBox');
  if (!box) { box = document.createElement('textarea'); box.id = 'codeBox'; box.readOnly = true; box.rows = 4; box.hidden = true; box.setAttribute('aria-label', 'Code as text'); $('copyCode').after(box); }
  copyText(codeText, $('copyCode'), box);
};
$('copy').onclick = () => copyText([
  'Card Game connection test v1', `${role}, ${myName}, ${installed ? 'installed' : 'in browser'}, internet ${internet ? 'on' : 'off'}`,
  navigator.userAgent, '',
  ...[...peers.values()].map(p => `${p.name}: ${p.closed ? 'disconnected' : p.down ? 'no reply' : 'ok'}, ${p.rtt} ms now, ${p.worst} ms worst, ${p.drops} drops, ${mins(Date.now() - p.since)}, ${p.path}${role === 'host' ? `, ${p.cards || 0} cards received` : ''}`),
  '', ...log].join('\n'), $('copy'), $('resultText'));

function reset() {
  for (const p of peers.values()) p.pc.close();
  peers.clear(); dropCurrent(); closeCamera(); roster = []; role = null;
  $('cardArea').hidden = true; $('resultText').hidden = true;
  wake?.release?.().catch(() => {}); wake = null;
  view('home');
}
$('leave').onclick = () => {
  for (const p of peers.values()) send(p, { t: 'bye' });
  note('left'); alertUser('');
  setTimeout(reset, 200);
};
function begin(as) {
  myName = $('name').value.trim();
  if (!myName) { alertUser('Type your name first, so the others know who joined.'); $('name').focus(); return; }
  try { localStorage.setItem('cg-name', myName); } catch {}
  role = as;
  as === 'host' ? invite() : join();
}
$('host').onclick = () => begin('host');
$('join').onclick = () => begin('guest');

async function keepAwake() {
  if (!peers.size || document.hidden || (wake && !wake.released)) return;
  try { wake = await navigator.wakeLock.request('screen'); } catch (e) { note('screen lock not held: ' + (e.name || 'unsupported')); }
}
document.addEventListener('visibilitychange', () => {
  note(document.hidden ? 'page hidden' : 'page visible');
  if (!document.hidden) { keepAwake(); checkInternet(); }
});

try { $('name').value = localStorage.getItem('cg-name') || ''; } catch {}
if (!window.RTCPeerConnection || !window.isSecureContext) alertUser('This browser cannot connect phones directly. Open the https link in Chrome or Safari.');
setupOffline();
checkInternet();
setInterval(checkInternet, 15000);
