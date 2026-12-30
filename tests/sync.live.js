// End-to-end check against a running relay: node tests/sync.live.js wss://your-server [code]
// Give one of its codes if it is private (ROOMS).
import assert from 'node:assert/strict';
import * as C from '../web/core.js';
import {Link, newCode, offerPin, claimPin} from '../web/link.js';

const open = (url, on) => {
    const ws = new WebSocket(url);
    ws.onopen = () => on.open();
    ws.onmessage = e => on.message(e.data);
    ws.onclose = ws.onerror = () => on.close();
    return {send: t => ws.readyState === 1 && ws.send(t), close: () => ws.close()};
};
const server = process.argv[2] ?? assert.fail('which server? node tests/sync.live.js wss://your-server [code]');
const wait = ms => new Promise(r => setTimeout(r, ms));
// Networks differ, so wait for the result instead of a fixed time.
async function until(ok, what) {
    for (const end = Date.now() + 15000; !ok(); await wait(20)) assert.ok(Date.now() < end, `timed out: ${what}`);
}
function device() {
    const d = {s: C.defaults()};
    d.link = new Link({open, relay: server, state: () => d.s, applied: () => {}, status: t => { d.status = t; }});
    d.do = (fn, ...a) => { fn(d.s, ...a, Date.now()); d.link.changed(); };
    return d;
}

const code = process.argv[3] ?? newCode(), laptop = device(), phone = device();
laptop.link.start(code);
await until(() => laptop.status === 'Linked', 'first device linked');

const {pin} = await offerPin(open, code, server);
assert.match(pin, /^\d{6}$/);
assert.equal(await claimPin(open, pin === '000000' ? '000001' : '000000', server), null);
assert.equal(await claimPin(open, pin, server), code);
assert.equal(await claimPin(open, pin, server), code, 'the same code links a third device');
assert.equal((await offerPin(open, code, server)).pin, pin, 'asking again shows the same code');

laptop.do(C.start, 'work', 25);
await wait(1500);
// Buttons pressed before linking must not override the running timer.
phone.do(C.start, 'work', 5);
phone.do(C.clear);
phone.link.join(code);
await until(() => phone.s.mode === 'work', 'joining device adopts the running timer');
assert.equal(laptop.s.mode, 'work');
assert.ok(Math.abs(phone.s.endAt - laptop.s.endAt) < 300);

let t = Date.now();
phone.do(C.toggle);
while (laptop.s.running && Date.now() - t < 3000) await wait(10);
console.log('pause reached the other device in', Date.now() - t, 'ms');
assert.equal(laptop.s.running, false);
assert.ok(Math.abs(laptop.s.leftMs - phone.s.leftMs) <= 1);

// Offline action is delivered on return.
phone.link.stop();
laptop.do(C.toggle);
await wait(800);
phone.link.start(code);
await until(() => phone.s.running, 'rejoining device catches up');
// A preset change travels without any timer action.
laptop.do((s, k) => C.deletePreset(s, k, s[k][0]), 'workPresets');
laptop.do(C.savePreset, 'workPresets', 42);
await until(() => phone.s.workPresets.includes(42), 'preset reaches the other device');

laptop.do(C.clear);
await until(() => phone.s.mode === 'idle', 'clear reaches the other device');
laptop.link.stop();
phone.link.stop();
console.log('sync checks passed');
process.exit(0);
