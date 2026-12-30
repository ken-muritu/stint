// Linking over the same Wi-Fi or hotspot: no server, no internet. Same protocol as linux/stint_lan.py and android Lan.java.
//
// UDP port 47815, one JSON object per packet, sent to everyone on the network and to devices already known.
//   here  who is looking for devices (only while the list is open)
//   ask, key, open, yes  pairing: a Diffie-Hellman exchange whose first half is promised in advance, so the four digits
//         both screens show can only match when nobody sits in between. Both people say yes, then one hands over the link key.
//   doc   the timer, signed with the link key. The highest (n, u) wins everywhere. n is the clock in ms, but always above
//         the last n seen, so a device with a wrong clock still takes part. w is the sender's clock, to carry endAt across.
// Packets get lost, so every step repeats until it is answered. Nothing here is secret from the network except the keys.
import {toShared, adopt} from './core.js';

export const PORT = 47815;
const P = BigInt('0xFFFFFFFFFFFFFFFFC90FDAA22168C234C4C6628B80DC1CD129024E088A67CC74020BBEA63B139B22514A08798E3404DDEF9519B3CD3A431B302B0A6DF25F14374FE1356D6D51C245E485B576625E7EC6F44C42E9A637ED6B0BFF5CB6F406B7EDEE386BFB5A899FA5AE9F24117C4B1FE649286651ECE45B3DC2007CB8A163BF0598DA48361C55D39A69163FA8FD24CF5F83655D23DCA3AD961C62F356208552BB9ED529077096966D670C354E4ABC9804F1746C08CA18217C32905E462E36CE3BE39E772C180E86039B2783A2EC07A28FB5C55DF06F4C52C9DE2BCBF6955817183995497CEA956AE515D2261898FA051015728E5A8AACAA68FFFFFFFFFFFFFFFF');

const K = [], H0 = [];
for (let n = 2; K.length < 64; n++) {
    let prime = true;
    for (let i = 2; i * i <= n; i++) if (n % i === 0) { prime = false; break; }
    if (!prime) continue;
    const frac = x => Math.floor((x - Math.floor(x)) * 2 ** 32);
    if (H0.length < 8) H0.push(frac(Math.sqrt(n)));
    K.push(frac(Math.cbrt(n)));
}
const utf8 = t => Array.from(unescape(encodeURIComponent(t)), c => c.charCodeAt(0));
const hex = a => a.map(b => b.toString(16).padStart(2, '0')).join('');
const unhex = t => t.match(/../g).map(x => parseInt(x, 16));

function digest(input) {
    const h = H0.slice(), w = new Array(64), m = input.concat(0x80), r = (x, n) => x >>> n | x << 32 - n;
    while (m.length % 64 !== 56) m.push(0);
    const bits = input.length * 8;
    for (let i = 7; i >= 0; i--) m.push(Math.floor(bits / 2 ** (8 * i)) & 255);
    for (let o = 0; o < m.length; o += 64) {
        for (let i = 0; i < 16; i++) w[i] = m[o + 4 * i] << 24 | m[o + 4 * i + 1] << 16 | m[o + 4 * i + 2] << 8 | m[o + 4 * i + 3];
        for (let i = 16; i < 64; i++) {
            const a = w[i - 15], b = w[i - 2];
            w[i] = w[i - 16] + (r(a, 7) ^ r(a, 18) ^ a >>> 3) + w[i - 7] + (r(b, 17) ^ r(b, 19) ^ b >>> 10) | 0;
        }
        const v = h.slice();
        for (let i = 0; i < 64; i++) {
            const t1 = v[7] + (r(v[4], 6) ^ r(v[4], 11) ^ r(v[4], 25)) + (v[4] & v[5] ^ ~v[4] & v[6]) + K[i] + w[i] | 0;
            const t2 = (r(v[0], 2) ^ r(v[0], 13) ^ r(v[0], 22)) + (v[0] & v[1] ^ v[0] & v[2] ^ v[1] & v[2]) | 0;
            v.pop(); v.unshift(t1 + t2 | 0); v[4] = v[4] + t1 | 0;
        }
        for (let i = 0; i < 8; i++) h[i] = h[i] + v[i] | 0;
    }
    return h.flatMap(x => [x >>> 24, x >>> 16 & 255, x >>> 8 & 255, x & 255]);
}
export const sha256 = text => hex(digest(utf8(text)));
// Keys here are always 32 bytes or shorter, given in hex.
export function hmac(key, text) {
    const k = unhex(key).concat(new Array(64).fill(0)).slice(0, 64);
    return hex(digest(k.map(b => b ^ 0x5c).concat(digest(k.map(b => b ^ 0x36).concat(utf8(text))))));
}
export function power(base, exponent) {
    let r = 1n, b = base % P;
    for (let e = exponent; e; e >>= 1n) { if (e & 1n) r = r * b % P; b = b * b % P; }
    return r.toString(16).padStart(512, '0');
}
const xor = (a, b) => hex(unhex(a).map((x, i) => x ^ unhex(b)[i]));

const isHex = (v, n) => typeof v === 'string' && v.length === n && /^[0-9a-f]+$/.test(v);
const same = (a, b) => a.n === b.n && a.u === b.u;
const newer = (a, b) => a.n > b.n || a.n === b.n && a.u > b.u;
const clean = v => String(v ?? '').replace(/[^\p{L}\p{N} .,'()_-]/gu, '').slice(0, 40) || 'Device';

export class Lan {
    // send(text, address): address null means everyone nearby. random(bytes) gives hex. The host calls tick() every second.
    constructor({send, random, name, state, applied, changed = () => {}, save = () => {}, now = Date.now, memo = {}}) {
        Object.assign(this, {_send: send, _random: random, name: clean(name), _state: state, _applied: applied, _changed: changed, _save: save, _now: now});
        this.id = isHex(memo.id, 16) ? memo.id : random(8);
        this.key = isHex(memo.key, 32) ? memo.key : null;
        this.n = Number.isSafeInteger(memo.n) ? memo.n : 0;
        this.u = isHex(memo.u, 8) ? memo.u : '';
        this.known = Array.isArray(memo.known) ? memo.known.slice(0, 8) : [];   // [{id, name, at: address}]
        this.near = new Map();      // id: {name, at, seen}, devices looking for others
        this.live = new Map();      // id: {seen, clocks}, linked devices heard from
        this.pair = null;           // {phase: ask | check | done, name, digits, mine}
        this.looking = false;
        this._repeat = [];
        this._quiet = 0;
        this._seen = this._look();
        this._store();
    }

    _store() { this._save({id: this.id, key: this.key, n: this.n, u: this.u, known: this.known}); }
    _look() { return JSON.stringify(toShared(this._state(), 0)); }
    get tag() { return hmac(this.key, 'group').slice(0, 12); }

    // Linked devices, with whether each has been heard in the last minute and a half.
    peers() { return this.known.map(p => ({...p, near: this._now() - (this.live.get(p.id)?.seen ?? 0) < 90000})); }

    look(on) {
        this.looking = on;
        this.near.clear();
        if (on) this._here(); else if (this.pair?.phase !== 'done') this.pair = null;
        this._changed();
    }

    // The timer changed here; at is when, for a block that ended while nobody looked.
    changed(at = this._now()) {
        if (this._look() === this._seen) return;
        this._seen = this._look();
        this.n = Math.max(this.n + 1, Math.round(at));
        this.u = this._random(4);
        this._store();
        this._burst();
    }

    wake() { this._burst(); }
    _burst() {
        if (!this.key) return;
        this._doc(null);
        const t = this._now();
        this._repeat = [t + 900, t + 2900];
    }

    unlink() {
        this.key = null; this.n = 0; this.u = ''; this.known = []; this.live.clear(); this._repeat = [];
        this._store();
        this._changed();
    }

    _packet(m, to = null) { this._send(JSON.stringify({v: 1, i: this.id, ...m}), to); }
    _here() { this._packet({t: 'here', name: this.name}); }
    _doc(to) {
        const body = JSON.stringify({i: this.id, name: this.name, w: this._now(), n: this.n, u: this.u, s: toShared(this._state(), 0)});
        const m = {t: 'doc', g: this.tag, b: body, m: hmac(this.key, body)};
        this._packet(m, to);
        if (!to) for (const p of this.known) if (p.at) this._packet(m, p.at);   // some routers drop messages to everyone
    }

    tick() {
        const t = this._now();
        if (this.looking && !(Math.floor(t / 1000) % 2)) this._here();
        for (const [id, d] of this.near) if (t - d.seen > 8000) { this.near.delete(id); this._changed(); }
        const p = this.pair;
        if (p) {
            if (t > p.until) { this.pair = null; this._changed(); } else p.say?.();
        }
        if (!this.key) return;
        if (this._repeat.length && t >= this._repeat[0]) { this._repeat.shift(); this._doc(null); }
        const every = this.looking || this._state().running ? 15000 : 45000;
        if (t - this._quiet >= every) { this._quiet = t; this._doc(null); }
    }

    // ---- pairing
    _begin(peer, at, name, role) {
        const secret = BigInt('0x' + this._random(32));
        this.pair = {phase: 'ask', role, peer, at, name: clean(name), mine: false, theirs: false, has: !!this.key, on: this._state().mode !== 'idle', secret, p: power(2n, secret), r: this._random(16), until: this._now() + 90000, say: null};
        return this.pair;
    }
    ask(id) {
        const d = this.near.get(id);
        if (!d) return;
        const p = this._begin(id, d.at, d.name, 'A');
        p.say = () => this._packet({t: 'ask', to: id, name: this.name, c: sha256(p.p + p.r)}, p.at);
        p.say();
        this._changed();
    }
    cancel() {
        if (this.pair) this._packet({t: 'no', to: this.pair.peer}, this.pair.at);
        this.pair = null;
        this._changed();
    }
    _agree(p, m) {
        const n = BigInt('0x' + m.p);
        if (n < 2n || n > P - 2n) return false;
        const a = p.role === 'A' ? [p.p, m.p, p.r, m.r] : [m.p, p.p, m.r, p.r];
        p.s = sha256([power(n, p.secret), ...a].join(''));
        p.digits = String(parseInt(sha256('show' + p.s).slice(0, 12), 16) % 10000).padStart(4, '0');
        // The linked one hands over the key; when neither is, the one with a timer going, so that a link never loses it.
        p.gives = p.role === 'A' ? p.has || !m.has && (p.on || !m.on) : !m.has && (p.has || p.on && !m.on);
        p.phase = 'check';
        return true;
    }
    confirm() {
        const p = this.pair;
        if (p?.phase !== 'check' || p.mine) return;
        p.mine = true;
        if (p.gives && !this.key) { this.key = this._random(16); this.n = this._now(); this.u = this._random(4); this._store(); }
        const k = p.gives ? xor(this.key, hmac(p.s, 'wrap').slice(0, 32)) : '', say = p.say;
        p.say = () => { if (!p.theirs) say?.(); this._packet({t: 'yes', to: p.peer, k, m: hmac(p.s, `yes${this.id}${k}`)}, p.at); };
        p.say();
        this._finish();
        this._changed();
    }
    _finish() {
        const p = this.pair;
        if (!p.mine || !p.theirs || p.phase === 'done') return;
        p.phase = 'done';
        p.until = this._now() + 8000;           // keep saying yes for a while: the other side may have missed it
        if (!p.gives) { this.key = xor(p.k, hmac(p.s, 'wrap').slice(0, 32)); this.n = 0; this.u = ''; this.known = []; this.live.clear(); }
        this.near.delete(p.peer);
        this.known = [{id: p.peer, name: p.name, at: p.at}, ...this.known.filter(x => x.id !== p.peer)].slice(0, 8);
        this._store();
        this._burst();
        this._changed();
    }

    receive(text, from) {
        if (text.length > 4000) return;
        let m;
        try { m = JSON.parse(text); } catch (_e) { return; }
        if (m?.v !== 1 || !isHex(m.i, 16) || m.i === this.id || m.to && m.to !== this.id) return;
        if (m.t === 'doc') return this._heard(m, from);
        const p = this.pair, ours = p && p.peer === m.i;
        if (m.t === 'here' && this.looking) {
            if (this.key && this.known.some(x => x.id === m.i)) return;
            const old = this.near.get(m.i);
            if (this.near.size < 20 || old) this.near.set(m.i, {name: clean(m.name), at: from, seen: this._now()});
            if (!old) { this._here(); this._changed(); }
        } else if (m.t === 'ask' && this.looking && isHex(m.c, 64)) {
            // Both tapped at once: the one with the lower id leads.
            if (p && !(ours && p.role === 'A' && p.phase === 'ask' && m.i < this.id)) return;
            const q = this._begin(m.i, from, m.name, 'B');
            q.c = m.c;
            q.say = () => this._packet({t: 'key', to: q.peer, p: q.p, r: q.r, has: q.has, on: q.on}, q.at);
            q.say();
            this._changed();
        } else if (!ours) {
            return;
        } else if (m.t === 'key' && p.role === 'A' && p.phase === 'ask' && isHex(m.p, 512) && isHex(m.r, 32)) {
            if (!this._agree(p, m)) return;
            p.say = () => this._packet({t: 'open', to: p.peer, p: p.p, r: p.r, has: p.has, on: p.on}, p.at);
            p.say();
            this._changed();
        } else if (m.t === 'open' && p.role === 'B' && p.phase === 'ask' && isHex(m.p, 512) && isHex(m.r, 32)) {
            if (sha256(m.p + m.r) !== p.c || !this._agree(p, m)) { this.pair = null; return this._changed(); }
            p.say = null;
            this._changed();
        } else if (m.t === 'yes' && p.s && !p.theirs && m.m === hmac(p.s, `yes${m.i}${m.k}`) && (p.gives ? m.k === '' : isHex(m.k, 32))) {
            p.theirs = true;
            p.k = m.k;
            this._finish();
        } else if (m.t === 'no' && p.phase !== 'done') {
            this.pair = null;
            this._changed();
        }
    }

    _heard(m, from) {
        if (!this.key || m.g !== this.tag || typeof m.b !== 'string' || m.m !== hmac(this.key, m.b)) return;
        let d;
        try { d = JSON.parse(m.b); } catch (_e) { return; }
        if (d.i !== m.i || !Number.isSafeInteger(d.n) || !Number.isFinite(d.w) || typeof d.u !== 'string') return;
        const t = this._now(), live = this.live.get(m.i) ?? {clocks: []}, was = t - (live.seen ?? 0) < 90000;
        live.seen = t;
        // Delays only ever add, so the smallest difference seen lately is the closest to the truth.
        live.clocks = [...live.clocks.slice(-9), t - d.w];
        this.live.set(m.i, live);
        const at = this.known.find(x => x.id === m.i), name = clean(d.name);
        if (!at || at.at !== from || at.name !== name) {
            this.known = [{id: m.i, name, at: from}, ...this.known.filter(x => x.id !== m.i)].slice(0, 8);
            this._store();
        }
        if (newer(d, this)) {
            adopt(this._state(), d.s, -Math.min(...live.clocks));
            this.n = d.n;
            this.u = d.u;
            this._seen = this._look();
            this._store();
            this._applied();
        } else if (!same(d, this) && t - (live.told ?? 0) > 400) {
            live.told = t;
            this._doc(from);
        }
        if (!was) this._changed();
    }
}
