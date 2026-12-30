// Stint sync relay: one Durable Object per link code holds the latest timer and passes changes on.
// It stores timer numbers only and forgets a link after 90 days without a change.
// Run your own: no public Stint app uses anyone else's. Set the secret ROOMS to your link codes, separated by commas, to
// keep it to your devices; without it, anyone who has the address can link through it.
const allowed = (env, code) => !env.ROOMS || env.ROOMS.split(',').includes(code);
const KEEP_MS = 90 * 24 * 60 * 60 * 1000;

export default {
    fetch(request, env) {
        const path = new URL(request.url).pathname;
        const who = request.headers.get('CF-Connecting-IP') ?? '';
        if (path === '/pair' && request.headers.get('Upgrade') === 'websocket') {
            return env.PAIR.get(env.PAIR.idFromName('pair')).fetch(new Request(request, {headers: {...Object.fromEntries(request.headers), 'X-Who': who}}));
        }
        const code = path.match(/^\/r\/([a-f0-9]{32})$/)?.[1];
        if (!code) return new Response('Stint sync relay\n', {status: 404});
        if (!allowed(env, code)) return new Response('This server is private\n', {status: 403});
        if (request.headers.get('Upgrade') !== 'websocket') return new Response('WebSocket only\n', {status: 426});
        return env.ROOM.get(env.ROOM.idFromName(code)).fetch(request);
    },
};

export class Room {
    constructor(ctx) { this.ctx = ctx; }

    fetch() {
        if (this.ctx.getWebSockets().length >= 10) return new Response('Too many devices\n', {status: 429});
        const [client, server] = Object.values(new WebSocketPair());
        this.ctx.acceptWebSocket(server);
        return new Response(null, {status: 101, webSocket: client});
    }

    async webSocketMessage(ws, text) {
        if (typeof text !== 'string' || text.length > 1500) return ws.close(1009, 'Too large');
        let m;
        try { m = JSON.parse(text); } catch (_e) { return; }
        const now = Date.now();
        if (m?.type === 'hello') {
            const doc = await this.ctx.storage.get('doc') ?? null;
            ws.send(JSON.stringify({type: 'hello', t0: m.t0, now, doc}));
        } else if (m?.type === 'put' && Number.isFinite(m.at) && m.at <= now + 5000 && m.state && typeof m.state === 'object') {
            const old = await this.ctx.storage.get('doc');
            if (old && m.at <= old.at) return ws.send(JSON.stringify({type: 'doc', doc: old}));
            const doc = {at: m.at, state: m.state};
            await this.ctx.storage.put('doc', doc);
            await this.ctx.storage.setAlarm(now + KEEP_MS);
            ws.send(JSON.stringify({type: 'ok', at: m.at}));
            for (const other of this.ctx.getWebSockets()) {
                if (other !== ws) try { other.send(JSON.stringify({type: 'doc', doc})); } catch (_e) { /* closing */ }
            }
        }
    }

    webSocketClose(ws) { try { ws.close(1000); } catch (_e) { /* already closed */ } }

    async alarm() { await this.ctx.storage.deleteAll(); }
}

// Six-digit codes for linking: valid for five minutes, for as many of your devices as you like in that time.
// Each address gets 10 wrong guesses in five minutes, and all of them together 300.
const PIN_MS = 5 * 60 * 1000;

export class Pairing {
    constructor(ctx, env) { this.ctx = ctx; this.env = env; }

    fetch(request) {
        const [client, server] = Object.values(new WebSocketPair());
        this.ctx.acceptWebSocket(server);
        server.serializeAttachment(request.headers.get('X-Who'));
        return new Response(null, {status: 101, webSocket: client});
    }

    async webSocketMessage(ws, text) {
        if (typeof text !== 'string' || text.length > 200) return ws.close(1009, 'Too large');
        let m;
        try { m = JSON.parse(text); } catch (_e) { return; }
        const now = Date.now(), store = this.ctx.storage;
        const reply = body => { ws.send(JSON.stringify(body)); ws.close(1000, 'Done'); };
        if (m?.type === 'offer' && /^[a-f0-9]{32}$/.test(m.code)) {
            if (!allowed(this.env, m.code)) return reply({type: 'closed'});
            const pins = await store.list({prefix: 'pin:', limit: 500});
            for (const [key, v] of pins) {
                if (v.until < now) { await store.delete(key); pins.delete(key); }
                // Asked again because the answer got lost: the same code, not another one.
                else if (v.code === m.code && v.until - now > PIN_MS / 2) return reply({type: 'pin', pin: key.slice(4), ttl: v.until - now});
            }
            if (pins.size >= 400) return reply({type: 'busy'});
            let pin;
            do pin = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
            while (pins.has(`pin:${pin}`));
            await store.put(`pin:${pin}`, {code: m.code, until: now + PIN_MS});
            await store.setAlarm(now + PIN_MS * 2);
            reply({type: 'pin', pin, ttl: PIN_MS});
        } else if (m?.type === 'claim' && /^\d{6}$/.test(m.pin)) {
            // Counted in memory: a restart only forgets a few guesses, and strangers cannot fill the storage.
            const slot = Math.floor(now / PIN_MS), who = ws.deserializeAttachment() ?? '';
            if (this.slot !== slot) { this.slot = slot; this.wrong = new Map(); this.total = 0; }
            if ((this.wrong.get(who) ?? 0) >= 10 || this.total >= 300) return reply({type: 'busy'});
            const found = await store.get(`pin:${m.pin}`);
            if (found && found.until >= now) return reply({type: 'code', code: found.code});
            this.wrong.set(who, (this.wrong.get(who) ?? 0) + 1);
            this.total += 1;
            reply({type: 'nope'});
        }
    }

    async alarm() { await this.ctx.storage.deleteAll(); }
}
