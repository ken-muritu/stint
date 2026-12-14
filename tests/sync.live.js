// End-to-end check against the deployed relay: node tests/sync.live.js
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
const wait = ms => new Promise(r => setTimeout(r, ms));
function device() {
    const d = {s: C.defaults()};
    d.link = new Link({open, state: () => d.s, applied: () => {}, status: t => { d.status = t; }});
    d.do = (fn, ...a) => { fn(d.s, ...a, Date.now()); d.link.changed(); };
    return d;
}

const code = newCode(), laptop = device(), phone = device();
laptop.link.start(code);
await wait(1500);
assert.equal(laptop.status, 'Linked');

const {pin} = await offerPin(open, code);
assert.match(pin, /^\d{6}$/);
assert.equal(await claimPin(open, pin === '000000' ? '000001' : '000000'), null);
assert.equal(await claimPin(open, pin), code);
assert.equal(await claimPin(open, pin), null, 'a pin works once');

laptop.do(C.start, 'work', 25);
await wait(500);
phone.link.start(await Promise.resolve(code));
await wait(1500);
assert.equal(phone.s.mode, 'work', 'joining device adopts the running timer');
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
await wait(1500);
assert.equal(phone.s.running, true, 'rejoining device catches up');

laptop.do(C.clear);
await wait(500);
assert.equal(phone.s.mode, 'idle');
laptop.link.stop();
phone.link.stop();
console.log('sync checks passed');
process.exit(0);
