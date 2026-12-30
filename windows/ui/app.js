// The Windows bar and card. Timing and linking are the web app's own core.js and link.js.
import * as C from './core.js';
import {Link, newCode, parseCode, offerPin, claimPin} from './link.js';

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
    $('pilltime').hidden = idle;
    $('pilltime').textContent = time;
    for (const id of ['ring', 'arc']) $(id).style.strokeDashoffset = idle || !s.totalMs ? 0 : Math.min(1, ms / s.totalMs) - 1;
    $('devstate').textContent = memo.code ? linkStatus.toLowerCase() : '';
    document.body.classList.toggle('break', s.mode === 'break');
    document.body.classList.toggle('paused', !idle && !s.running);
    $('playIcon').setAttribute('d', s.running ? 'M7 5h4v14H7zM13 5h4v14h-4z' : 'M8 5v14l11-7z');
    $('play').setAttribute('aria-label', s.running ? 'Pause' : idle ? 'Start' : 'Resume');
    for (const b of document.querySelectorAll('#restart,#skip,#stop')) b.disabled = idle;
    const next = idle ? 'Stint: ready' : `Stint: ${name} ${time}`;
    if (next !== tip) { tip = next; send('tip', tip); }
    fit();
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
for (const box of document.querySelectorAll('[data-set]')) box.onchange = () => { act(() => { s[box.dataset.set] = box.checked; }); renderMedia(); };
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

// Open and close the card, and tell the window how big to be.
let open = false, size = '';
function fit() {
    const box = $('root').getBoundingClientRect();
    const next = [Math.ceil(box.width), Math.ceil(box.height), open ? '1' : '0'].join('\t');
    if (next !== size) { size = next; send('size', next); }
}
function setOpen(value) {
    open = value;
    document.documentElement.style.setProperty('--fit', `${screen.availHeight - 20}px`);
    $('card').hidden = !open;
    $('root').classList.toggle('open', open);
    render();
}
new ResizeObserver(fit).observe($('root'));

// The pill: click opens, drag moves, middle-click starts or pauses, scroll adds or removes a minute.
let press = null;
$('face').onpointerdown = e => {
    if (e.button !== 0) return;
    press = {x: e.screenX, y: e.screenY};
    send('press', Math.round(e.clientX * devicePixelRatio), Math.round(e.clientY * devicePixelRatio));
    $('face').setPointerCapture(e.pointerId);   // a quick flick can leave the button before it moves 4 px
};
$('face').onpointermove = e => {
    if (press && e.buttons === 1 && Math.hypot(e.screenX - press.x, e.screenY - press.y) > 4) { press = null; send('drag'); }
};
$('face').onclick = e => { if (press || e.detail === 0) setOpen(!open); press = null; };
$('face').onmousedown = e => { if (e.button === 1) e.preventDefault(); };
$('face').onauxclick = e => { if (e.button === 1) act(now => C.toggle(s, now)); };
let wheel = 0;
$('pill').onwheel = e => {
    wheel += e.deltaY;
    if (Math.abs(wheel) < 50) return;
    act(now => C.nudge(s, wheel < 0 ? 1 : -1, now));
    wheel = 0;
};

// Keys work whatever was clicked last; only text boxes keep their own.
addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); return setOpen(false); }
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.matches('input:not([type=checkbox])')) return;
    const keys = {' ': 'play', r: 'restart', s: 'skip', delete: 'stop'};
    const id = keys[e.key.toLowerCase()];
    if (id) { e.preventDefault(); $(id).click(); }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); act(now => C.nudge(s, e.key === 'ArrowUp' ? 1 : -1, now)); }
});
// A mouse click must not leave a button holding the keyboard, or Space would press it again.
addEventListener('mouseup', e => { if (e.target.closest('button, summary')) document.activeElement?.blur(); });

// Player controls for whatever is playing on this PC.
let player = {has: false, playing: false, title: ''}, room = 0;
function renderMedia() {
    // Too little taskbar left for player buttons: keep the timer, drop the rest.
    $('media').hidden = !player.has || (room > 0 && room < 170);
    document.documentElement.style.setProperty('--room', room > 0 ? `${room}px` : '420px');
    $('mediaIcon').setAttribute('d', player.playing ? 'M7 5h4v14H7zM13 5h4v14h-4z' : 'M8 5v14l11-7z');
    $('track').textContent = player.title;
    $('track').title = player.title;
    $('track').hidden = !s.showTitle || !player.title;
    fit();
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

const link = new Link({
    open: openSocket,
    state: () => s,
    applied: () => { save(); buildPresets(); syncBoxes(); bookChime(); update(); },
    status: text => { linkStatus = text; render(); },
    pendingAt: memo.pending ?? null,
    savePending: at => { memo.pending = at; remember(); },
});

function showLinked() {
    $('unlink').hidden = !memo.code;
    $('join').hidden = !!memo.code;
}

function join(code) {
    memo = {code};
    remember();
    link.join(code);
    showLinked();
    render();
}

$('show').onclick = async () => {
    if (offering) return;
    offering = true;
    $('note').textContent = '';
    const code = memo.code ?? newCode();
    try {
        const {pin, ttl} = await offerPin(openSocket, code);   // link only once a code really exists
        if (!memo.code) join(code);
        else if (memo.code !== code) return;
        $('pin').textContent = `${pin.slice(0, 3)} ${pin.slice(3)}`;
        $('pin').hidden = false;
        $('note').textContent = 'Type it on the other device within 5 minutes.';
        setTimeout(() => { $('pin').hidden = true; $('note').textContent = ''; }, ttl);
    } catch (_e) {
        $('note').textContent = 'Could not get a code. Check your connection and try again.';
    } finally {
        offering = false;
    }
};
$('join').onsubmit = async e => {
    e.preventDefault();
    const text = $('code').value;
    const digits = text.replace(/\s/g, '');
    let code = parseCode(text);
    if (!code && /^\d{6}$/.test(digits)) {
        try { code = await claimPin(openSocket, digits); }
        catch (_e) { $('note').textContent = 'Could not check the code. Try again in a minute.'; return; }
    }
    if (!code) { $('note').textContent = 'That code is wrong or has expired.'; return; }
    $('code').value = '';
    $('note').textContent = 'Linked.';
    join(code);
};
$('unlink').onclick = () => {
    link.stop();
    memo = {};
    remember();
    linkStatus = '';
    $('pin').hidden = true;
    $('note').textContent = '';
    showLinked();
    render();
};

host?.addEventListener('message', e => {
    const [type, ...rest] = String(e.data).split('\t');
    if (type === 'room') { room = +rest[0]; renderMedia(); }
    if (type === 'collapse') setOpen(false);
    if (type === 'toggle') act(now => C.toggle(s, now));
    if (type === 'autostart') $('autostart').checked = rest[0] === '1';
    if (type === 'media') { player = {has: rest[0] === '1', playing: rest[1] === '1', title: rest[2] ?? ''}; renderMedia(); }
});
addEventListener('online', () => link.wake());

buildPresets();
syncBoxes();
showLinked();
if (parseCode(memo.code)) link.start(memo.code);
bookChime();
update();
send('ready');
