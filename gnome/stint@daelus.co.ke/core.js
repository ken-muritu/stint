// Stint timing core, shared by the web app and the GNOME extension.
// Time is kept in milliseconds against the wall clock, so pausing and resuming never drifts.

const STALE_MS = 60 * 60 * 1000;   // a phase that ended over an hour ago is closed quietly
const LATE_MS = 2000;              // within this, the next phase starts from the exact end time

export const defaults = () => ({mode: 'idle', running: false, endAt: 0, leftMs: 0, totalMs: 0,
    workMin: 25, breakMin: 5, sessions: 0, autoBreak: true, autoWork: false, sound: true,
    notify: true, showTitle: true, keepAwake: false, workPresets: [25, 30], breakPresets: [5, 10]});

export function load(json) {
    const s = defaults();
    let raw;
    try { raw = JSON.parse(json); } catch (_e) { return s; }
    if (!raw || typeof raw !== 'object') return s;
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

function advance(s, from) {
    if (s.mode === 'work') {
        s.sessions += 1;
        phase(s, 'break', s.autoBreak, from);
    } else {
        phase(s, 'work', s.autoWork, from);
    }
}

export function skip(s, now) {
    if (s.mode !== 'idle') advance(s, now);
}

// Call on every timer wake-up. Returns 'break' or 'work' when that phase has just begun,
// 'expired' when an old phase was closed, otherwise null.
export function tick(s, now) {
    if (!s.running || now < s.endAt) return null;
    const late = now - s.endAt;
    if (late > STALE_MS) {
        if (s.mode === 'work') s.sessions += 1;
        clear(s);
        return 'expired';
    }
    advance(s, late <= LATE_MS ? s.endAt : now);
    return s.mode;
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
    Object.assign(s, load(JSON.stringify(next)));
}
