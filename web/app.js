import * as C from './core.js';
import {Link, newCode, parseCode, linkFor, serverAddress, offerPin, claimPin} from './link.js';
import qrcode from './qrcode.js';

const KEY = 'stint';
const $ = id => document.getElementById(id);
let s = C.load(localStorage.getItem(KEY) ?? '{}');

// A worker timer keeps good time when the tab is in the background.
const worker = new Worker('timer-worker.js');
worker.onmessage = () => update();

let audio = null, chime = [];
function unlockAudio() {
    const Ctx = window.AudioContext ?? window.webkitAudioContext;
    if (!Ctx) return;
    audio ??= new Ctx();
    if (audio.state !== 'running') audio.resume();
}

// The chime is booked on the audio clock ahead of time, so it lands on the exact second.
function bookChime() {
    chime.forEach(o => { try { o.stop(); } catch (_e) { /* already ended */ } });
    chime = [];
    if (!audio || !s.sound || !s.running) return;
    const at = audio.currentTime + C.remaining(s, Date.now()) / 1000;
    [660, 880, 990].forEach((freq, i) => {
        const osc = audio.createOscillator(), gain = audio.createGain();
        const t = at + i * 0.22;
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

async function notify(title, body) {
    if (!s.notify || window.Notification?.permission !== 'granted') return;
    const options = {body, icon: 'icons/icon-192.png', tag: 'stint'};
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) reg.showNotification(title, options); else new Notification(title, options);
}

let wakeLock = null;
async function keepAwake() {
    const want = s.keepAwake && s.running && document.visibilityState === 'visible';
    try {
        if (want && (!wakeLock || wakeLock.released)) wakeLock = await navigator.wakeLock?.request('screen');
        if (!want && wakeLock) { await wakeLock.release(); wakeLock = null; }
    } catch (_e) { /* not supported or refused */ }
}

const save = () => localStorage.setItem(KEY, JSON.stringify(s));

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
    $('arc').style.strokeDashoffset = idle || !s.totalMs ? 0 : Math.min(1, ms / s.totalMs) - 1;
    document.body.classList.toggle('break', s.mode === 'break');
    document.body.classList.toggle('paused', !idle && !s.running);
    document.title = idle ? 'Stint · focus timer' : `${time} · Stint`;
    $('playIcon').setAttribute('d', s.running ? 'M7 5h4v14H7zM13 5h4v14h-4z' : 'M8 5v14l11-7z');
    $('play').setAttribute('aria-label', s.running ? 'Pause' : idle ? 'Start' : 'Resume');
    for (const b of document.querySelectorAll('#restart,#skip,#stop')) b.disabled = idle;
}

function update() {
    const due = s.endAt;
    const event = C.tick(s, Date.now());
    if (event === 'break') notify('Work block done', `Take ${s.breakMin} minutes.`);
    if (event === 'work') notify('Break over', s.autoWork ? 'Work has started.' : 'Press play when you are ready.');
    if (event) {
        save();
        link.changed(due);
        // Leave the chime that is sounding now alone; book the next one after it.
        setTimeout(bookChime, 1500);
    }
    render();
    if (s.running) worker.postMessage(C.nextDelay(s, Date.now()) + 5);
    keepAwake();
}

// Every user action goes through here.
function act(change) {
    unlockAudio();
    if (s.notify && window.Notification?.permission === 'default') Notification.requestPermission();
    change(Date.now());
    save();
    link.changed();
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

$('play').onclick = () => act(now => C.toggle(s, now));
$('restart').onclick = () => act(now => C.restart(s, now));
$('skip').onclick = () => act(now => C.skip(s, now));
$('stop').onclick = () => act(() => C.clear(s));
for (const b of document.querySelectorAll('[data-add]')) b.onclick = () => act(now => C.nudge(s, +b.dataset.add, now));
$('custom').onsubmit = e => {
    e.preventDefault();
    const m = typed();
    if (m === null) return;
    const mode = e.submitter?.value ?? 'work';
    $('minutes').value = '';
    act(() => { s[`${mode}Min`] = m; C.savePreset(s, `${mode}Presets`, m); });
    buildPresets();
};
function syncBoxes() {
    for (const box of document.querySelectorAll('[data-set]')) box.checked = s[box.dataset.set];
}
syncBoxes();
for (const box of document.querySelectorAll('[data-set]')) {
    box.onchange = () => act(() => { s[box.dataset.set] = box.checked; });
}

// A mouse click must not leave a control focused, or Space would press it again.
// Keyboard users tabbing through keep their focus.
addEventListener('mousedown', e => {
    if (!e.target.closest('button, summary, label, input[type=checkbox]')) return;
    e.preventDefault();
    document.activeElement?.blur();
});
addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.matches('input, button, summary, a')) return;
    const keys = {' ': 'play', r: 'restart', s: 'skip', Escape: 'stop'};
    if (keys[e.key]) { e.preventDefault(); $(keys[e.key]).click(); }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); act(now => C.nudge(s, e.key === 'ArrowUp' ? 1 : -1, now)); }
});
// Another tab or window changed the timer.
addEventListener('storage', e => { if (e.key === KEY) { s = C.load(e.newValue ?? '{}'); buildPresets(); bookChime(); update(); } });
document.addEventListener('visibilitychange', update);

let installEvent = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; $('install').hidden = false; });
$('install').onclick = async () => { await installEvent?.prompt(); $('install').hidden = true; };

// Linked devices
const LINK_KEY = 'stint-link';
let memo = {}, offering = false;
try { memo = JSON.parse(localStorage.getItem(LINK_KEY)) ?? {}; } catch (_e) { /* start unlinked */ }
const remember = () => localStorage.setItem(LINK_KEY, JSON.stringify(memo));

const openSocket = (url, on) => {
    const ws = new WebSocket(url);
    ws.onopen = () => on.open();
    ws.onmessage = e => on.message(e.data);
    ws.onclose = ws.onerror = () => on.close();
    return {send: text => { if (ws.readyState === 1) ws.send(text); }, close: () => ws.close()};
};

if (!serverAddress(memo.server)) memo = {};
const link = new Link({
    relay: memo.server,
    open: openSocket,
    state: () => s,
    applied: () => { save(); buildPresets(); syncBoxes(); bookChime(); update(); },
    status: text => { $('linked').textContent = text; $('linked').hidden = !memo.code; },
    pendingAt: memo.pending ?? null,
    savePending: at => { memo.pending = at; remember(); },
});

function showLinked() {
    $('unlinked').hidden = !!memo.code;
    $('paired').hidden = !memo.code;
    if (!memo.code) { $('linked').hidden = true; $('offer').hidden = true; }
}

function join(code, server) {
    memo = {code, server};
    remember();
    link.join(code, server);
    showLinked();
}

// The address of the person's own server; asks for it when missing.
function server() {
    const at = memo.server ?? serverAddress($('server').value);
    if (!at) { $('note').textContent = 'Enter the address of your server first.'; $('server').focus(); }
    return at;
}
const why = e => e.message === 'closed' ? 'This server is private.' : 'Could not reach the server. Check the address and your connection.';

async function showCode() {
    if (offering) return;
    const at = server();
    if (!at) return;
    offering = true;
    $('note').textContent = '';
    const code = memo.code ?? newCode();
    try {
        const {pin, ttl} = await offerPin(openSocket, code, at);
        // Link only once there is a code to give out, so being offline leaves nothing behind.
        if (!memo.code) join(code, at);
        else if (memo.code !== code) return;
        $('pin').textContent = `${pin.slice(0, 3)} ${pin.slice(3)}`;
        drawQr(linkFor(memo.code, at));
        $('offer').hidden = false;
        clearTimeout(showCode.timer);
        showCode.timer = setTimeout(() => { $('offer').hidden = true; }, ttl);
    } catch (e) {
        $('note').textContent = why(e);
    } finally {
        offering = false;
    }
}

function drawQr(text) {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount(), cell = 5, quiet = 4, canvas = $('qr');
    canvas.width = canvas.height = (n + quiet * 2) * cell;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000';
    for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++)
            if (qr.isDark(y, x)) ctx.fillRect((x + quiet) * cell, (y + quiet) * cell, cell, cell);
}

$('show').onclick = showCode;
$('another').onclick = showCode;
$('unlink').onclick = () => { link.stop(); memo = {}; remember(); showLinked(); };
$('copy').onclick = async () => {
    try { await navigator.clipboard.writeText(linkFor(memo.code, memo.server)); $('note').textContent = 'Link copied.'; }
    catch (_e) { $('note').textContent = linkFor(memo.code, memo.server); }
};
$('join').onsubmit = async e => {
    e.preventDefault();
    const at = server();
    if (!at) return;
    const typed = $('code').value;
    const digits = typed.replace(/\s/g, '');
    let code = parseCode(typed);
    if (!code && /^\d{6}$/.test(digits)) {
        try { code = await claimPin(openSocket, digits, at); }
        catch (e2) { $('note').textContent = why(e2); return; }
    }
    if (!code) { $('note').textContent = 'That code is wrong or has expired.'; return; }
    $('code').value = '';
    $('note').textContent = '';
    join(code, at);
};

// Opened from a QR code or a copied link.
const invited = parseCode(location.hash), host = serverAddress(location.hash.match(/server=([^&]+)/)?.[1]);
if (invited && host) {
    history.replaceState(null, '', location.pathname);
    if (invited !== memo.code && confirm(`Link this device to that timer through ${host.slice(6)}? Both will show and control the same one.`)) join(invited, host);
}
// A link just accepted has already started.
if (memo.code && !link.active) link.start(memo.code);
showLinked();
addEventListener('online', () => link.wake());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') link.wake(); });

// Point each visitor at the instructions for their device.
const ua = navigator.userAgent;
const os = /iPhone|iPad/.test(ua) ? 'ios' : /Android/.test(ua) ? 'android' : /Mac/.test(ua) ? 'mac' : /CrOS/.test(ua) ? 'desktop' : /Linux/.test(ua) ? 'linux' : /Windows/.test(ua) ? 'windows' : 'desktop';
document.querySelector(`[data-os="${os}"]`)?.classList.add('mine');

navigator.serviceWorker?.register('sw.js');
buildPresets();
update();
