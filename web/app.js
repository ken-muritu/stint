import * as C from './core.js';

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
    $('phase').textContent = s.sessions ? `${name} · ${s.sessions} done` : name;
    $('arc').style.strokeDashoffset = idle || !s.totalMs ? 1 : 1 - Math.min(1, ms / s.totalMs);
    document.body.classList.toggle('break', s.mode === 'break');
    document.body.classList.toggle('paused', !idle && !s.running);
    document.title = idle ? 'Stint · focus timer' : `${time} · Stint`;
    $('playIcon').setAttribute('d', s.running ? 'M7 5h4v14H7zM13 5h4v14h-4z' : 'M8 5v14l11-7z');
    $('play').setAttribute('aria-label', s.running ? 'Pause' : idle ? 'Start' : 'Resume');
    for (const b of document.querySelectorAll('#restart,#skip,#stop,#adjust button')) b.disabled = idle;
}

function update() {
    const event = C.tick(s, Date.now());
    if (event === 'break') notify('Time for a break', `Session ${s.sessions} done. Rest ${s.breakMin} min.`);
    if (event === 'work') notify('Break over', s.autoWork ? 'Work has started.' : 'Press play when you are ready.');
    if (event) {
        save();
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
    bookChime();
    update();
}

function buildPresets() {
    for (const row of document.querySelectorAll('.presets')) {
        const {mode, key} = row.dataset;
        const label = document.createElement('span');
        label.textContent = mode === 'work' ? 'Work' : 'Break';
        row.replaceChildren(label);
        for (const m of s[key]) {
            const b = document.createElement('button');
            b.textContent = m;
            b.onclick = () => act(now => C.start(s, mode, m, now));
            b.oncontextmenu = e => { e.preventDefault(); C.deletePreset(s, key, m); save(); buildPresets(); };
            row.append(b);
        }
        const add = document.createElement('button');
        add.textContent = '+';
        add.title = 'Save the typed minutes as a preset';
        add.onclick = () => {
            const m = typed();
            if (m === null) return;
            C.savePreset(s, key, m);
            $('minutes').value = '';
            save();
            buildPresets();
        };
        row.append(add);
    }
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
$('reset').onclick = () => act(() => { s.sessions = 0; });
for (const b of document.querySelectorAll('[data-add]')) b.onclick = () => act(now => C.addMinutes(s, +b.dataset.add, now));
$('custom').onsubmit = e => {
    e.preventDefault();
    const m = typed();
    if (m === null) return;
    const mode = e.submitter?.value ?? 'work';
    $('minutes').value = '';
    act(now => C.start(s, mode, m, now));
};
for (const box of document.querySelectorAll('[data-set]')) {
    box.checked = s[box.dataset.set];
    box.onchange = () => act(() => { s[box.dataset.set] = box.checked; });
}

addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.matches('input, button, summary')) return;
    const keys = {' ': 'play', r: 'restart', s: 'skip', Escape: 'stop'};
    if (keys[e.key]) { e.preventDefault(); $(keys[e.key]).click(); }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); act(now => C.addMinutes(s, e.key === 'ArrowUp' ? 1 : -1, now)); }
});
// Another tab or window changed the timer.
addEventListener('storage', e => { if (e.key === KEY) { s = C.load(e.newValue ?? '{}'); buildPresets(); bookChime(); update(); } });
document.addEventListener('visibilitychange', update);

let installEvent = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; $('install').hidden = false; });
$('install').onclick = async () => { await installEvent?.prompt(); $('install').hidden = true; };

navigator.serviceWorker?.register('sw.js');
buildPresets();
update();
