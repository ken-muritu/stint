import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as C from '../web/core.js';
import {Lan, sha256, hmac, power} from '../web/lan.js';

test('hashes match a known implementation', () => {
    for (const t of ['', 'abc', 'é–😀', 'x'.repeat(200)]) assert.equal(sha256(t), crypto.createHash('sha256').update(t).digest('hex'));
    for (const k of ['00'.repeat(16), 'ab'.repeat(32)]) assert.equal(hmac(k, 'hello'), crypto.createHmac('sha256', Buffer.from(k, 'hex')).update('hello').digest('hex'));
    const x = BigInt('0x' + '5a'.repeat(32)), y = BigInt('0x' + 'c3'.repeat(32));
    assert.equal(power(BigInt('0x' + power(2n, x)), y), power(BigInt('0x' + power(2n, y)), x));
});

// A network that loses, repeats and delays packets, and devices whose clocks are wrong.
function network(loss = 0.4) {
    const net = {t: 1_800_000_000_000, all: [], flying: [], cut: new Set()};
    let seed = 7;
    const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    net.device = (name, clock = 0, memo = {}) => {
        const d = {s: C.defaults(), at: `10.0.0.${net.all.length + 1}`, saved: memo, told: 0};
        d.now = () => net.t + clock;
        d.lan = new Lan({name, memo, now: d.now, random: n => crypto.randomBytes(n).toString('hex'), state: () => d.s,
            applied: () => { d.told += 1; }, save: m => { d.saved = m; },
            send: (text, to) => { for (const o of net.all) if (o !== d && (!to || to === o.at) && !net.cut.has(d) && !net.cut.has(o)) for (let i = rnd() < 0.1 ? 2 : 1; i; i--) if (rnd() >= loss) net.flying.push({o, text, from: d.at, due: net.t + 2 + rnd() * 150}); }});
        d.do = (fn, ...a) => { fn(d.s, ...a, d.now()); d.lan.changed(); };
        net.all.push(d);
        return d;
    };
    net.run = seconds => {
        for (let i = 0; i < seconds * 20; i++) {
            net.t += 50;
            const now = net.flying.filter(f => f.due <= net.t);
            net.flying = net.flying.filter(f => f.due > net.t);
            for (const f of now) f.o.lan.receive(f.text, f.from);
            if (i % 20 === 0) for (const d of net.all) d.lan.tick();
        }
    };
    net.link = (a, b) => {
        a.lan.look(true); b.lan.look(true); net.run(6);
        a.lan.ask(b.lan.id); net.run(12);
        assert.equal(a.lan.pair?.phase, 'check'); assert.equal(b.lan.pair?.phase, 'check');
        assert.match(a.lan.pair.digits, /^\d{4}$/); assert.equal(a.lan.pair.digits, b.lan.pair.digits);
        a.lan.confirm(); net.run(3); assert.notEqual(a.lan.pair?.phase, 'done', 'one yes is not enough'); b.lan.confirm(); net.run(8);
        assert.ok(a.lan.key); assert.equal(a.lan.key, b.lan.key);
        a.lan.look(false); b.lan.look(false); net.run(10);
        assert.equal(a.lan.pair, null);
    };
    return net;
}
const together = (net, ...ds) => ds.every(d => d.s.mode === ds[0].s.mode && d.s.running === ds[0].s.running && Math.abs((d.s.endAt - d.now()) - (ds[0].s.endAt - ds[0].now())) < 400);

test('three devices link and follow each other on a bad network with wrong clocks', () => {
    const net = network(), a = net.device('Laptop'), b = net.device('Phone', -7_200_000), c = net.device('PC', 95_000);
    a.do(C.toggle);
    net.link(a, b);
    assert.ok(b.s.running, 'the joining device shows the timer'); assert.ok(together(net, a, b));
    net.link(c, b);                                            // the new one asks, the linked one hands over the key
    assert.equal(c.lan.key, a.lan.key); net.run(50); assert.ok(together(net, a, b, c));
    b.do(C.toggle); net.run(4); assert.ok(!a.s.running && !c.s.running, 'pause from the device with a slow clock');
    c.do(C.toggle); net.run(4); assert.ok(together(net, a, b, c)); assert.ok(a.s.running);
    assert.deepEqual(a.lan.peers().map(p => p.near), [true, true]);
});

test('linking never loses a running timer, whoever asks', () => {
    for (const [first, second] of [[0, 1], [1, 0]]) {
        const net = network(0.2), d = [net.device('A'), net.device('B')];
        d[1].do(C.toggle);
        net.link(d[first], d[second]);
        assert.ok(d[0].s.running && d[1].s.running); assert.ok(together(net, ...d));
        assert.equal(d[0].lan.near.size, 0);
    }
});

test('offline changes arrive later and a restart keeps the link', () => {
    const net = network(0.2), a = net.device('A'), b = net.device('B');
    net.link(a, b);
    net.cut.add(b); b.do(C.toggle); net.run(100); assert.equal(a.s.mode, 'idle'); assert.equal(a.lan.peers()[0].near, false);
    net.cut.clear(); net.run(60); assert.ok(a.s.running); assert.ok(together(net, a, b));
    const again = net.device('A2', 0, {...a.saved, n: 0}); net.all.splice(net.all.indexOf(a), 1); again.lan.wake(); net.run(50);
    assert.ok(again.s.running);
});

test('strangers and tampering get nowhere', () => {
    const net = network(0), a = net.device('A'), b = net.device('B'), x = net.device('X'), seen = [];
    net.link(a, b);
    const send = a.lan._send; a.lan._send = (t, to) => { seen.push(t); send(t, to); };
    a.do(C.toggle); net.run(4); assert.ok(b.s.running);
    const doc = JSON.parse(seen[0]), body = JSON.parse(doc.b);
    b.lan.receive(JSON.stringify({...doc, b: JSON.stringify({...body, n: body.n + 9, s: {...body.s, mode: 'break'}})}), 'x'); assert.equal(b.s.mode, 'work');
    a.do(C.toggle); net.run(4); b.lan.receive(seen[0], 'x'); assert.ok(!b.s.running, 'an old packet changes nothing');
    x.lan.look(true); x.lan.near.set(b.lan.id, {name: 'B', at: b.at, seen: x.now()}); x.lan.ask(b.lan.id); net.run(4);
    assert.equal(b.lan.pair, null, 'a device that is not looking cannot be asked');
    for (const junk of ['', '{', 'null', '[]', '{"v":1}', `{"v":1,"i":"${'a'.repeat(16)}","t":"doc"}`, 'x'.repeat(9000)]) b.lan.receive(junk, 'x');
});

test('someone in the middle shows up as different numbers', () => {
    const net = network(0), a = net.device('A'), b = net.device('B'), m1 = net.device('M1'), m2 = net.device('M2');
    m1.lan.look(true); m2.lan.look(true); a.lan.look(true); b.lan.look(true); net.run(4);
    a.lan.ask(m1.lan.id); m2.lan.ask(b.lan.id); net.run(5);
    assert.notEqual(a.lan.pair.digits + a.lan.pair.s, b.lan.pair.digits + b.lan.pair.s);
    a.lan.cancel(); net.run(2); assert.equal(m1.lan.pair, null, 'cancel tells the other side');
});
