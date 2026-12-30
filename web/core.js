// Stint timing core, shared by the web app and the GNOME extension.
// Time is kept in milliseconds against the wall clock, so pausing and resuming never drifts.

const STALE_MS = 60 * 60 * 1000;   // a phase that ended over an hour ago is closed quietly
const LATE_MS = 2000;              // within this, the next phase starts from the exact end time

export const defaults = () => ({mode: 'idle', running: false, endAt: 0, leftMs: 0, totalMs: 0,
    workMin: 25, breakMin: 5, sessions: 0, day: '', autoBreak: true, autoWork: false, sound: true,
    notify: true, showTitle: true, keepAwake: false, workPresets: [15, 25, 45, 60, 90], breakPresets: [3, 5, 10, 15]});

export function load(json) {
    const s = defaults();
    let raw;
    try { raw = JSON.parse(json); } catch (_e) { return s; }
    if (!raw || typeof raw !== 'object') return s;
    // The lengths before 2.0, never changed by hand, give way to today's.
    if (`${raw.workPresets}|${raw.breakPresets}` === '25,30|5,10') raw = {...raw, workPresets: s.workPresets, breakPresets: s.breakPresets};
    for (const key of Object.keys(s)) {
        const v = raw[key];
        if (Array.isArray(s[key])) {
            if (Array.isArray(v)) s[key] = v.filter(validMinutes).slice(0, 5);
        } else if (typeof v === typeof s[key] && (typeof v !== 'number' || Number.isFinite(v))) {
            s[key] = v;
        }
    }
    if (!['idle', 'work', 'break'].includes(s.mode)) s.mode = 'idle';
    if (!validMinutes(s.workMin)) s.workMin = 25;
    if (!validMinutes(s.breakMin)) s.breakMin = 5;
    // Version 1 stored whole seconds.
    if (!s.leftMs && raw.left > 0) s.leftMs = raw.left * 1000;
    if (!s.totalMs && raw.total > 0) s.totalMs = raw.total * 1000;
    if (s.mode !== 'idle' && !s.totalMs) s.totalMs = length(s, s.mode);
    return s;
}

export const validMinutes = m => typeof m === 'number' && m >= 0.1 && m <= 600;
export const parseMinutes = str => {
    const m = Number(String(str).trim().replace(',', '.'));
    return validMinutes(m) ? m : null;
};

const length = (s, mode) => Math.round((mode === 'work' ? s.workMin : s.breakMin) * 60) * 1000;
export const remaining = (s, now) => s.running ? Math.max(0, s.endAt - now) : s.leftMs;
export const clock = ms => {
    const t = Math.ceil(ms / 1000);
    return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};
// Milliseconds until the displayed second changes.
export const nextDelay = (s, now) => remaining(s, now) % 1000 || 1000;

function phase(s, mode, running, from) {
    const ms = length(s, mode);
    Object.assign(s, {mode, running, leftMs: ms, totalMs: ms, endAt: from + ms});
}

export function start(s, mode, minutes, now) {
    if (mode === 'work') s.workMin = minutes; else s.breakMin = minutes;
    phase(s, mode, true, now);
}

export function toggle(s, now) {
    if (s.mode === 'idle') return start(s, 'work', s.workMin, now);
    if (s.running) {
        s.leftMs = remaining(s, now);
        s.running = false;
    } else {
        if (s.leftMs <= 0) phase(s, s.mode, false, now);
        s.running = true;
        s.endAt = now + s.leftMs;
    }
}

export function restart(s, now) {
    if (s.mode !== 'idle') phase(s, s.mode, s.running, now);
}

export function addMinutes(s, minutes, now) {
    if (s.mode === 'idle') return;
    const ms = remaining(s, now) + minutes * 60000;
    if (ms <= 0) return;
    s.totalMs = Math.max(ms, s.totalMs + minutes * 60000);
    s.leftMs = ms;
    if (s.running) s.endAt = now + ms;
}

export function clear(s) {
    Object.assign(s, {mode: 'idle', running: false, endAt: 0, leftMs: 0, totalMs: 0});
}

const date = at => { const d = new Date(at), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
export const today = (s, now) => s.day === date(now) ? s.sessions : 0;
function count(s, at) {
    s.sessions = s.day === date(at) ? s.sessions + 1 : 1;
    s.day = date(at);
}

// Only a finished work block counts, not a skipped one.
function advance(s, from, done) {
    if (s.mode === 'work') {
        if (done) count(s, from);
        phase(s, 'break', s.autoBreak, from);
    } else {
        phase(s, 'work', s.autoWork, from);
    }
}

export function skip(s, now) {
    if (s.mode !== 'idle') advance(s, now, false);
}

// Call on every timer wake-up. Returns 'break' or 'work' when that phase has just begun,
// 'expired' when an old phase was closed, otherwise null.
export function tick(s, now) {
    if (!s.running || now < s.endAt) return null;
    const late = now - s.endAt;
    if (late > STALE_MS) {
        if (s.mode === 'work') count(s, s.endAt);
        clear(s);
        return 'expired';
    }
    advance(s, late <= LATE_MS ? s.endAt : now, true);
    return s.mode;
}

const STEPS = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 75, 90, 120, 180];
// − and +: a minute while a block is on, the next usual length before it starts.
export function nudge(s, way, now) {
    if (s.mode !== 'idle') return addMinutes(s, way, now);
    const near = STEPS.filter(m => way > 0 ? m > s.workMin : m < s.workMin);
    if (near.length) s.workMin = way > 0 ? near[0] : near[near.length - 1];
}

export function savePreset(s, key, minutes) {
    if (s[key].includes(minutes) || s[key].length >= 5) return;
    s[key] = [...s[key], minutes].sort((a, b) => a - b);
}

export function deletePreset(s, key, minutes) {
    s[key] = s[key].filter(x => x !== minutes);
}

// What linked devices share. Sound, notification and display choices stay on each device.
const SHARED = ['mode', 'running', 'leftMs', 'totalMs', 'workMin', 'breakMin', 'sessions',
    'autoBreak', 'autoWork', 'workPresets', 'breakPresets'];

// offset is (relay clock - this device's clock), so devices with wrong clocks still agree.
export function toShared(s, offset) {
    const wire = {};
    for (const key of SHARED) wire[key] = s[key];
    wire.endAt = s.running ? s.endAt + offset : 0;
    return wire;
}

export function adopt(s, wire, offset) {
    const next = {...s};
    for (const key of SHARED) if (wire?.[key] !== undefined) next[key] = wire[key];
    next.endAt = wire?.running ? wire.endAt - offset : 0;
    if (next.sessions !== s.sessions) next.day = date(Date.now());
    Object.assign(s, load(JSON.stringify(next)));
}
