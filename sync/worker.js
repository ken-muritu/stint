// Stint sync relay: one Durable Object per link code holds the latest timer and passes changes on.
// It stores timer numbers only and forgets a link after 90 days without a change.
const KEEP_MS = 90 * 24 * 60 * 60 * 1000;

export default {
    fetch(request, env) {
        const path = new URL(request.url).pathname;
        if (path === '/pair' && request.headers.get('Upgrade') === 'websocket') {
            return env.PAIR.get(env.PAIR.idFromName('pair')).fetch(request);
        }
        const code = new URL(request.url).pathname.match(/^\/r\/([a-f0-9]{32})$/)?.[1];
        if (!code) return new Response('Stint sync relay\n', {status: 404});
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

// Six-digit codes for linking a second device: valid for five minutes, usable once,
// and at most 20 wrong guesses a minute are answered.
const PIN_MS = 5 * 60 * 1000;

export class Pairing {
    constructor(ctx) { this.ctx = ctx; }

    fetch() {
        const [client, server] = Object.values(new WebSocketPair());
        this.ctx.acceptWebSocket(server);
        return new Response(null, {status: 101, webSocket: client});
    }

    async webSocketMessage(ws, text) {
        if (typeof text !== 'string' || text.length > 200) return ws.close(1009, 'Too large');
        let m;
        try { m = JSON.parse(text); } catch (_e) { return; }
        const now = Date.now(), store = this.ctx.storage;
        const reply = body => { ws.send(JSON.stringify(body)); ws.close(1000, 'Done'); };
        if (m?.type === 'offer' && /^[a-f0-9]{32}$/.test(m.code)) {
            const pins = await store.list({prefix: 'pin:', limit: 500});
            for (const [key, v] of pins) if (v.until < now) { await store.delete(key); pins.delete(key); }
            if (pins.size >= 400) return reply({type: 'busy'});
            let pin;
            do pin = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
            while (pins.has(`pin:${pin}`));
            await store.put(`pin:${pin}`, {code: m.code, until: now + PIN_MS});
            await store.setAlarm(now + PIN_MS * 2);
            reply({type: 'pin', pin, ttl: PIN_MS});
        } else if (m?.type === 'claim' && /^\d{6}$/.test(m.pin)) {
            const minute = Math.floor(now / 60000);
            const fails = await store.get('fails');
            if (fails?.minute === minute && fails.n >= 20) return reply({type: 'busy'});
            const found = await store.get(`pin:${m.pin}`);
            if (found && found.until >= now) {
                await store.delete(`pin:${m.pin}`);
                return reply({type: 'code', code: found.code});
            }
            await store.put('fails', {minute, n: fails?.minute === minute ? fails.n + 1 : 1});
            reply({type: 'nope'});
        }
    }

    async alarm() { await this.ctx.storage.deleteAll(); }
}
