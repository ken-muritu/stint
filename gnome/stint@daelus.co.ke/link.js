// Linking through a server of your own (sync/), for devices that are apart. Shared by the web, Windows and GNOME versions.
// Stint has no server of its own: devices on the same Wi-Fi link directly, with lan.js.
// The newest action wins; an action made offline is sent when the connection returns.
import {toShared, adopt} from './core.js';

export const SITE = 'https://focus.daelus.co.ke';
export const newCode = () => Array.from({length: 32}, () => Math.floor(Math.random() * 16).toString(16)).join('');
export const parseCode = text => String(text).toLowerCase().match(/(?:^|link=)([a-f0-9]{32})\s*$/)?.[1] ?? null;
export const linkFor = (code, server) => `${SITE}/#server=${server.replace('wss://', '')}&link=${code}`;
// An address as typed, made into wss://host, or null.
export const serverAddress = text => {
    const host = String(text ?? '').trim().toLowerCase().match(/^(?:(?:https|wss):\/\/)?([a-z0-9.-]+\.[a-z]{2,}(?::\d+)?)\/?$/)?.[1];
    return host ? `wss://${host}` : null;
};

export class Link {
    // open(url, {open, message, close}) returns {send(text), close()}.
    // state() is the live timer object; applied() runs after a remote change; status(text) reports.
    constructor({open, state, applied, status, pendingAt = null, savePending, relay = ''}) {
        Object.assign(this, {_open: open, _state: state, _applied: applied, _status: status,
            _pending: pendingAt, _savePending: savePending, _relay: relay});
        this._socket = null;
        this._offset = 0;
        this._ready = false;
        this._seen = null;
        this._retry = 0;
    }

    start(code) {
        this.stop();
        this._code = code;
        this._seen = JSON.stringify(toShared(this._state(), 0));
        this._connect();
    }

    // Link to a room. Nothing done before this moment may override what the room holds.
    join(code, relay = this._relay) {
        this._relay = relay;
        this._setPending(null);
        this.start(code);
    }

    get active() { return !!this._code; }

    stop() {
        this._code = null;
        this._drop();
        clearTimeout(this._again);
    }

    // The user acted here (or a phase ended here) at this local time.
    changed(at = Date.now()) {
        if (!this._code) return;
        const now = JSON.stringify(toShared(this._state(), 0));
        if (now === this._seen) return;
        this._seen = now;
        // It builds on the state before it, so it is always the later one, even within one millisecond or with clocks slightly apart.
        this._last = Math.max(at, (this._last ?? 0) + 1, (this._at ?? 0) - this._offset + 1);
        this._setPending(this._last);
        this._flush();
    }

    // Call when the screen or network comes back.
    wake() {
        if (!this._code) return;
        if (this._ready) this._ping(); else { clearTimeout(this._again); this._drop(); this._connect(); }
    }

    _setPending(at) { this._pending = at; this._savePending?.(at); }

    _connect() {
        this._status('Connecting');
        const socket = this._open(`${this._relay}/r/${this._code}`, {
            open: () => { if (this._socket === socket) this._ping(); },
            message: text => { if (this._socket === socket) this._receive(text); },
            close: () => { if (this._socket === socket) this._lost(); },
        });
        this._socket = socket;
        this._await();
    }

    _drop() {
        const socket = this._socket;
        this._socket = null;
        this._ready = false;
        clearTimeout(this._beat);
        clearTimeout(this._deadline);
        socket?.close();
    }

    _lost() {
        this._drop();
        if (!this._code) return;
        this._status('Offline, will retry');
        clearTimeout(this._again);
        this._again = setTimeout(() => this._connect(), Math.min(30000, 1000 * 2 ** this._retry++));
    }

    _await() {
        clearTimeout(this._deadline);
        this._deadline = setTimeout(() => this._lost(), 15000);
    }

    _ping() {
        clearTimeout(this._beat);
        this._socket.send(JSON.stringify({type: 'hello', t0: Date.now()}));
        this._await();
        this._beat = setTimeout(() => this._ping(), 30000);
    }

    _flush() {
        if (!this._ready || this._pending === null) return;
        this._socket.send(JSON.stringify({type: 'put', at: this._pending + this._offset,
            state: toShared(this._state(), this._offset)}));
    }

    _receive(text) {
        let m;
        try { m = JSON.parse(text); } catch (_e) { return; }
        if (m.type === 'hello') {
            clearTimeout(this._deadline);
            this._offset = Math.round(m.now - (m.t0 + Date.now()) / 2);
            const first = !this._ready;
            this._ready = true;
            this._retry = 0;
            this._status('Linked');
            if (!m.doc) {
                // Empty room: offer what we have. Time 1 means any real action replaces it.
                if (this._pending === null) this._setPending(1 - this._offset);
                this._flush();
            } else if (this._pending !== null && this._pending + this._offset > m.doc.at) {
                this._flush();
            } else if (first || m.doc.at !== this._at) {
                this._take(m.doc);
            }
        } else if (m.type === 'ok') {
            this._at = m.at;
            if (this._pending !== null && this._pending + this._offset === m.at) this._setPending(null);
        } else if (m.type === 'doc') {
            if (this._pending === null || this._pending + this._offset <= m.doc.at) this._take(m.doc);
        }
    }

    _take(doc) {
        this._at = doc.at;
        this._setPending(null);
        adopt(this._state(), doc.state, this._offset);
        this._seen = JSON.stringify(toShared(this._state(), 0));
        this._applied();
    }
}

// One question, one answer, on the pairing socket. On a poor connection it keeps asking on fresh sockets; the first answer counts.
export function ask(open, message, relay, every = 6000, giveUp = 48000) {
    return new Promise((resolve, reject) => {
        const sockets = [];
        let done = false;
        const finish = (fn, value) => {
            if (done) return;
            done = true;
            clearInterval(again);
            clearTimeout(timer);
            for (const x of sockets) x.close();
            fn(value);
        };
        const attempt = () => {
            const socket = open(`${relay}/pair`, {
                open: () => { if (!done) socket.send(JSON.stringify(message)); },
                message: text => { try { finish(resolve, JSON.parse(text)); } catch (_e) { /* the next attempt */ } },
                close: () => {},
            });
            sockets.push(socket);
        };
        const again = setInterval(attempt, every);
        const timer = setTimeout(() => finish(reject, new Error('offline')), giveUp);
        attempt();
    });
}

// Returns {pin, ttl} to read out to the other device.
export async function offerPin(open, code, relay) {
    const answer = await ask(open, {type: 'offer', code}, relay);
    if (answer.type !== 'pin') throw new Error(answer.type);
    return answer;
}

// Returns the link code, or null when the digits are wrong or expired.
export async function claimPin(open, pin, relay) {
    const answer = await ask(open, {type: 'claim', pin}, relay);
    if (answer.type === 'code') return parseCode(answer.code);
    if (answer.type === 'nope') return null;
    throw new Error(answer.type);
}
