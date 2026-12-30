// The Windows panel. Timing and linking are the shared core.js, lan.js and link.js; Stint.cs draws the taskbar button.
import * as C from './core.js';
import {Link, newCode, parseCode, serverAddress, offerPin, claimPin} from './link.js';
import {Lan} from './lan.js';

const KEY = 'stint', LINK_KEY = 'stint-link';
const $ = id => document.getElementById(id);
const host = window.chrome?.webview;
const send = (...parts) => host?.postMessage(parts.join('\t'));
let s = C.load(localStorage.getItem(KEY) ?? '{}');
let memo = {};
try { memo = JSON.parse(localStorage.getItem(LINK_KEY)) ?? {}; } catch (_e) { /* not linked */ }
let linkStatus = '', offering = false, timer = 0, tip = '';

const save = () => localStorage.setItem(KEY, JSON.stringify(s));
const remember = () => localStorage.setItem(LINK_KEY, JSON.stringify(memo));

// Chime, booked on the audio clock so it lands on the exact second.
let audio = null, chime = [];
function bookChime() {
    chime.forEach(o => { try { o.stop(); } catch (_e) { /* already ended */ } });
    chime = [];
    if (!s.sound || !s.running) return;
    audio ??= new AudioContext();
    if (audio.state !== 'running') audio.resume();
    const at = audio.currentTime + C.remaining(s, Date.now()) / 1000;
    [660, 880, 990].forEach((freq, i) => {
        const osc = audio.createOscillator(), gain = audio.createGain(), t = at + i * 0.22;
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
        osc.connect(gain).connect(audio.destination);
        osc.start(t);
        osc.stop(t + 0.65);
        chime.push(osc);
    });
}

function render() {
    const idle = s.mode === 'idle';
    const ms = idle ? s.workMin * 60000 : C.remaining(s, Date.now());
    const time = C.clock(ms);
    const name = idle ? 'Ready' : `${s.mode === 'work' ? 'Work' : 'Break'}${s.running ? '' : ', paused'}`;
    $('time').textContent = time;
    $('phase').textContent = s.mode === 'break' ? 'Break' : 'Work';
    $('until').textContent = idle ? 'minutes' : s.running ? `until ${new Date(s.endAt).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'})}` : 'paused';
    $('done').textContent = `${C.today(s, Date.now()) || 'None'} done today`;
    $('time').classList.toggle('long', time.length > 5);
    for (const b of document.querySelectorAll('.presets button')) b.classList.toggle('on', +b.dataset.min === s[`${b.parentNode.dataset.mode}Min`]);
    document.body.classList.toggle('idle', idle);
    const share = idle || !s.totalMs ? 1 : Math.min(1, ms / s.totalMs);
    $('arc').style.strokeDashoffset = share - 1;
    document.body.classList.toggle('break', s.mode === 'break');
    document.body.classList.toggle('paused', !idle && !s.running);
    $('playIcon').setAttribute('d', s.running ? 'M7 5h4v14H7zM13 5h4v14h-4z' : 'M8 5v14l11-7z');
    $('play').setAttribute('aria-label', s.running ? 'Pause' : idle ? 'Start' : 'Resume');
    for (const b of document.querySelectorAll('#restart,#skip,#stop')) b.disabled = idle;
    const next = ['face', time, share.toFixed(3), s.mode, s.running || idle ? '0' : '1', idle ? 'Stint, ready' : `Stint, ${name.toLowerCase()} ${time}`].join('\t');
    if (next !== tip) { tip = next; send(next); }
}

function update() {
    clearTimeout(timer);
    const due = s.endAt;
    const event = C.tick(s, Date.now());
    if (event === 'break' && s.notify) send('notify', 'Work block done', `Take ${s.breakMin} minutes.`);
    if (event === 'work' && s.notify) send('notify', 'Break over', s.autoWork ? 'Work has started.' : 'Press play when you are ready.');
    if (event) {
        save();
        link.changed(due);
        lan.changed(due);
        setTimeout(bookChime, 1500);   // let the chime that is sounding finish
    }
    render();
    if (s.running) timer = setTimeout(update, C.nextDelay(s, Date.now()) + 5);
}

// Every user change goes through here, so it is saved and sent to linked devices.
function act(change) {
    change(Date.now());
    save();
    link.changed();
    lan.changed();
    bookChime();
    update();
}

function buildPresets() {
    for (const row of document.querySelectorAll('.presets')) {
        const {mode, key} = row.dataset, min = `${mode}Min`;
        row.replaceChildren(...s[key].map(m => {
            const b = document.createElement('button');
            b.type = 'button';
            b.textContent = m;
            b.title = `${m} minutes. Right-click to remove.`;
            b.dataset.min = m;
            b.onclick = () => act(() => { s[min] = m; });
            b.oncontextmenu = e => { e.preventDefault(); act(() => C.deletePreset(s, key, m)); buildPresets(); };
            return b;
        }));
    }
    render();
}

function typed() {
    const m = C.parseMinutes($('minutes').value);
    if (m === null) { $('minutes').value = ''; $('minutes').focus(); }
    return m;
}

function syncBoxes() {
    for (const box of document.querySelectorAll('[data-set]')) box.checked = s[box.dataset.set];
}

$('play').onclick = () => act(now => C.toggle(s, now));
$('restart').onclick = () => act(now => C.restart(s, now));
$('skip').onclick = () => act(now => C.skip(s, now));
$('stop').onclick = () => act(() => C.clear(s));
for (const b of document.querySelectorAll('[data-add]')) b.onclick = () => act(now => C.nudge(s, +b.dataset.add, now));
for (const box of document.querySelectorAll('[data-set]')) box.onchange = () => { act(() => { s[box.dataset.set] = box.checked; }); };
$('autostart').onchange = () => send('autostart', $('autostart').checked ? '1' : '0');
$('custom').onsubmit = e => {
    e.preventDefault();
    const m = typed();
    if (m === null) return;
    const mode = e.submitter?.value ?? 'work';
    $('minutes').value = '';
    act(() => { s[`${mode}Min`] = m; C.savePreset(s, `${mode}Presets`, m); });
    buildPresets();
};

// Tell the window how big the panel is.
let size = '';
function fit() {
    const box = $('root').getBoundingClientRect();
    const next = [Math.ceil(box.width), Math.ceil(box.height)].join('\t');
    if (next !== size) { size = next; send('size', next); }
}
new ResizeObserver(fit).observe($('root'));

// Keys work whatever was clicked last; only text boxes keep their own.
addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); return send('close'); }
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.matches('input:not([type=checkbox])')) return;
    const keys = {' ': 'play', r: 'restart', s: 'skip', delete: 'stop'};
    const id = keys[e.key.toLowerCase()];
    if (id) { e.preventDefault(); $(id).click(); }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); act(now => C.nudge(s, e.key === 'ArrowUp' ? 1 : -1, now)); }
});
// A mouse click must not leave a button holding the keyboard, or Space would press it again.
addEventListener('mouseup', e => { if (e.target.closest('button, summary')) document.activeElement?.blur(); });

// Player controls for whatever is playing on this PC.
let player = {has: false, playing: false, title: ''};
function renderMedia() {
    $('media').hidden = !player.has;
    $('mediaIcon').setAttribute('d', player.playing ? 'M7 5h4v14H7zM13 5h4v14h-4z' : 'M8 5v14l11-7z');
    $('track').textContent = $('track').title = player.title || 'Playing';
}
for (const b of document.querySelectorAll('[data-media]')) b.onclick = () => send('media', b.dataset.media);

// Linked devices.
const openSocket = (url, on) => {
    const ws = new WebSocket(url);
    ws.onopen = () => on.open();
    ws.onmessage = e => on.message(e.data);
    ws.onclose = ws.onerror = () => on.close();
    return {send: text => { if (ws.readyState === 1) ws.send(text); }, close: () => ws.close()};
};

const applied = () => { save(); buildPresets(); syncBoxes(); bookChime(); update(); };
if (!serverAddress(memo.server)) delete memo.code;
const link = new Link({
    relay: memo.server,
    open: openSocket,
    state: () => s,
    applied,
    status: text => { linkStatus = text; showLinked(); },
    pendingAt: memo.pending ?? null,
    savePending: at => { memo.pending = at; remember(); },
});
const lan = new Lan({
    name: memo.name ?? 'Windows PC',
    memo: memo.lan ?? {},
    random: n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2, '0')).join(''),
    state: () => s,
    applied,
    changed: () => showLinked(),
    save: m => { memo.lan = m; remember(); },
    send: (text, to) => send('udp', to ?? '', text),
});
// The network is used only while linked, or while the list of devices is on screen.
let air = false, panelOpen = false;
function listen() {
    const want = !!lan.key || lan.looking || !!lan.pair;
    if (want || air) send('air', want ? '1' : '0');
    air = want;
}
function look() {
    const on = panelOpen && $('devices').open;
    if (on === lan.looking) return;
    lan.looking = on;
    listen();
    lan.look(on);
}
$('devices').ontoggle = look;

let drawn = '';
function showLinked() {
    const {pair, key, near} = lan, busy = pair && pair.phase !== 'done', own = !!memo.code, check = busy && pair.phase === 'check';
    $('devstate').textContent = own ? linkStatus.toLowerCase() : key ? 'linked' : '';
    $('note').textContent = busy ? `${pair.name}: ${check ? pair.mine ? 'now tap the same on the other device.' : 'does it show the same number?' : 'connecting…'}`
        : own ? 'Linked through your server.' : key ? lan.peers().map(p => `${p.name}, ${p.near ? 'nearby' : 'not on this network'}`).join('\n') || 'Waiting for the other device'
            : near.size ? 'Choose one to link it.' : 'Open Stint on another device on this Wi-Fi or hotspot. It appears here.';
    $('pin').hidden = !check;
    $('pin').textContent = check ? pair.digits : '';
    $('answer').hidden = !busy;
    $('yes').hidden = !check || pair.mine;
    $('unlink').hidden = busy || !own && !key;
    $('own').hidden = !!busy;
    $('join').hidden = own;
    const list = busy || own ? [] : [...near].map(([id, d]) => [id, d.name]), next = JSON.stringify(list);
    if (next !== drawn) {
        drawn = next;
        $('nearby').replaceChildren(...list.map(([id, name]) => {
            const b = document.createElement('button');
            b.textContent = name;
            b.className = 'strong';
            b.onclick = () => lan.ask(id);
            return b;
        }));
    }
}
$('yes').onclick = () => lan.confirm();
$('no').onclick = () => lan.cancel();
$('unlink').onclick = () => {
    link.stop();
    memo = {name: memo.name, lan: memo.lan};
    remember();
    lan.unlink();
    linkStatus = '';
    $('ownpin').hidden = true;
    $('ownnote').textContent = '';
    showLinked();
};

// Through a server of the person's own.
function join(code, server) {
    lan.unlink();
    memo = {name: memo.name, lan: memo.lan, code, server};
    remember();
    link.join(code, server);
    showLinked();
}
function server() {
    const at = serverAddress($('server').value);
    if (!at) $('ownnote').textContent = "Enter the server's address first, such as stint.example.com.";
    return at;
}
const why = e => e.message === 'closed' ? 'This server is private.' : 'Could not reach the server. Check the address and your connection.';
$('server').value = (memo.server ?? '').replace('wss://', '');
$('show').onclick = async () => {
    const at = server();
    if (!at || offering) return;
    offering = true;
    $('ownnote').textContent = 'Getting a code…';
    const code = memo.code && memo.server === at ? memo.code : newCode();
    try {
        const {pin, ttl} = await offerPin(openSocket, code, at);   // link only once a code really exists
        if (memo.code !== code) join(code, at);
        $('ownpin').textContent = `${pin.slice(0, 3)} ${pin.slice(3)}`;
        $('ownpin').hidden = false;
        $('ownnote').textContent = 'Type it on your other devices within 5 minutes.';
        setTimeout(() => { $('ownpin').hidden = true; $('ownnote').textContent = ''; }, ttl);
    } catch (e) {
        $('ownnote').textContent = why(e);
    } finally {
        offering = false;
    }
};
$('join').onsubmit = async e => {
    e.preventDefault();
    const at = server(), digits = $('code').value.replace(/\s/g, '');
    if (!at) return;
    if (!/^\d{6}$/.test(digits)) { $('ownnote').textContent = 'Type the 6 digits shown on the other device.'; return; }
    $('ownnote').textContent = 'Checking…';
    try {
        const code = await claimPin(openSocket, digits, at);
        $('ownnote').textContent = code ? '' : 'No such code. It may have expired, or a digit is off.';
        if (code) { $('code').value = ''; join(code, at); }
    } catch (e2) { $('ownnote').textContent = why(e2); }
};

host?.addEventListener('message', e => {
    const [type, ...rest] = String(e.data).split('\t');
    if (type === 'tick') { update(); if (air || lan.key) { listen(); lan.tick(); } }
    if (type === 'udp') lan.receive(rest[1], rest[0]);
    if (type === 'wake') { link.wake(); lan.wake(); update(); }
    if (type === 'open') { panelOpen = true; document.body.tabIndex = -1; document.body.focus(); document.documentElement.style.setProperty('--fit', `${screen.availHeight - 24}px`); look(); lan.wake(); link.wake(); }
    if (type === 'closed') { panelOpen = false; look(); }
    if (type === 'toggle') act(now => C.toggle(s, now));
    if (type === 'nudge') act(now => C.nudge(s, +rest[0], now));
    if (type === 'autostart') $('autostart').checked = rest[0] === '1';
    if (type === 'name' && rest[0]) { memo.name = lan.name = rest[0]; remember(); }
    if (type === 'media') { player = {has: rest[0] === '1', playing: rest[1] === '1', title: rest[2] ?? ''}; renderMedia(); }
});
addEventListener('online', () => link.wake());

buildPresets();
syncBoxes();
renderMedia();
showLinked();
if (parseCode(memo.code)) link.start(memo.code);
bookChime();
update();
send('ready');
